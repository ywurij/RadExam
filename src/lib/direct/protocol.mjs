import {stable, digest, fingerprint, fieldPlan, resolveFields} from './fields.mjs';
import { unpackFile } from './share.mjs';
import { encryptBackupBlob, decryptBackupBlob } from '../backupEncryption.mjs';

export const limit = 256 * 1024 * 1024;
const invalid = () => { throw Error('直接同期データの形式または内容が不正です。'); };
const safe = k => typeof k === 'string' && k.length && k.length <= 4096 &&
    !['__proto__','constructor','prototype'].includes(k);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const uuid = s => typeof s === 'string' && /^[a-f0-9-]{36}$/.test(s);
export async function snapshot(data,report) {
    const values = {};
    function add(parts, value) {
        const key = JSON.stringify(parts);
        if (!parts.every(safe) || Object.hasOwn(values,key)) invalid();
        values[key] = value;
    }
    for (const [id,exam] of Object.entries(data.exams)) {
        add(['exam',id],{id:exam.id ?? id,name:exam.name ?? id});
        for (const q of exam.questions) add(['question',id,String(q.id)],q);
    }
    for (const type of ['images','progress']) {
        for (const [id,value] of Object.entries(data[type])) add([type,id],value);
    }
    for (const s of data.sessions) add(['session',String(s.id)],s);
    const hashes = {}, fields = {};
    const keys=Object.keys(values);
    const blobs=keys.filter(k=>values[k] instanceof Blob);
    const rest=keys.filter(k=>!(values[k] instanceof Blob));
    for(let i=0;i<rest.length;i+=32){
        await Promise.all(rest.slice(i,i+32).map(async key=>{
            const fp=await fingerprint(JSON.parse(key)[0],values[key]);
            hashes[key]=fp.hash;
            fields[key]=fp.fields;
        }));
    }
    for(const [i,key] of blobs.entries()){
        const fp=await fingerprint('images',values[key]);
        hashes[key]=fp.hash;fields[key]=fp.fields;
        if(i%20===0||i===blobs.length-1) report?.('画像の差分を確認中 '+(i+1)+' / '+blobs.length+' 枚');
    }
    return {values,hashes,fields};
}

export function packet(local, from, to, base = {}, replyTo = null, name = '') {
    const hashes=base.hashes||base;
    const changes=Object.entries(local.values).filter(([k])=>local.hashes[k]!==hashes[k]);
    // Baselines travel only for changed records. A reply uses the saved pending request.
    const prior=Object.fromEntries(changes.filter(([key])=>!replyTo && base.fields?.[key])
        .map(([key])=>[key,base.fields[key]]));
    return {format:'radexam-sync-2',id:crypto.randomUUID(),from,to,replyTo,name,
        hashes:local.hashes,base:replyTo ? {} : hashes,prior,changes};
}

export async function legacyReply(result,from,msg){
    const hashes={};
    for(const [key,v] of Object.entries(result.values)) hashes[key]=await digest(JSON.stringify(v));
    const reply=packet({...result,hashes},from,msg.from,msg.hashes,msg.id);
    return {...reply,format:'radexam-sync-1'};
}

export async function seal(message, password) {
    const plain = new Blob([JSON.stringify(message)]);
    if (plain.size > limit-65536) throw Error('同期データが大きすぎます（上限256 MiB）。');
    return encryptBackupBlob(plain,password);
}

export async function openPacket(blob,password) {
    if (blob.size>limit) invalid();
    const plain = await decryptBackupBlob(await unpackFile(blob),password);
    return JSON.parse(await plain.text(), (key,value)=>{
        if (key && !safe(key)) invalid();
        return value;
    });
}

export async function inspect(local, message, device, pending) {
    const {format,id,from,to,replyTo,hashes,base,changes}=message;
    const legacy=format==='radexam-sync-1';
    if(!legacy && format!=='radexam-sync-2') throw Error('同期形式に対応していません。両端末を更新してください。');
    if (from===device) {
        throw Error(replyTo ? 'この端末で作った返信です。依頼元の端末で読み込んでください。' :
            'この端末で作った依頼です。相手の端末に送って読み込み、こちらでは届いた返信を選んでください。');
    }
    if (!uuid(id)||!uuid(from)||
        !object(hashes)||!object(base)||!Array.isArray(changes)||changes.length>200000) invalid();
    if (to!==null && to!==device) throw Error('別の端末宛てです。');
    if (replyTo!==null && (!uuid(replyTo)||to!==device||pending?.id!==replyTo||
        (pending.to && pending.to!==from))) throw Error('今回の依頼に対する返信ではありません。');
    const previous=replyTo ? pending.hashes : base;
    const incoming = new Map(), records=new Map();
    const items=[];
    let restored=0;
    const prior=replyTo ? pending.fields : message.prior;
    const peerFields={};
    if(replyTo && Boolean(pending.fields||pending.prior)===legacy) invalid();
    for (const [key,value] of changes) {
        const parts=JSON.parse(key);
        if (!Array.isArray(parts)||!parts.every(safe)||JSON.stringify(parts)!==key) invalid();
        const [type,k,q]=parts;
        if (!['exam','question','images','progress','session'].includes(type)||
            parts.length!==(type==='question'?3:2)||incoming.has(key)) invalid();
        if (type==='images' ? !(value instanceof Blob) && (typeof value!=='string'||!/^data:image\/[\w.+-]+;base64,/i.test(value)) : !object(value)) invalid();
        if (type==='question' && (value.id==null||String(value.id)!==q||
            (value.images!=null && (!Array.isArray(value.images)||value.images.some(image=>!object(image)))))) invalid();
        if (type==='exam' && (String(value.id)!==k || typeof value.name!=='string')) invalid();
        if (type==='session' && (String(value.id)!==k||!value.interrupted||value.mode==='search')) invalid();
        const remote=await fingerprint(type,value);
        const checksum=legacy ? await digest(JSON.stringify(value)) : remote.hash;
        if(checksum!==hashes[key]) invalid();
        incoming.set(key,value);
        peerFields[key]=remote.fields;
        if(local.hashes[key]===remote.hash) continue;
        const baseline=legacy?null:prior?.[key];
        if(baseline && (!object(baseline)||await digest(stable(baseline))!==previous[key])) invalid();
        let common=previous[key];
        if(legacy) common=local.values[key] && await digest(JSON.stringify(local.values[key]))===previous[key]
            ? local.hashes[key] : null;
        const record=fieldPlan(key,local,value,remote,common,baseline);
        if(!local.hashes[key] && previous[key]) restored++;
        records.set(key,{...record,value});
    }
    for (const [key,digest] of Object.entries(hashes)) {
        if (!incoming.has(key) && (previous[key]!==digest || !local.hashes[key])) {
            throw Error('前回のデータがありません。送信側で「全件」を選び直してください。');
        }
    }
    // Image bytes and legends for the same storage key must follow one decision.
    for(const [key,record] of records){
        if(JSON.parse(key)[0]!=='question') continue;
        const group=record.diffs.find(d=>d.field==='images');
        if(!group) continue;
        const paths=new Set((local.values[key]?.images||[]).map(i=>i.path));
        const related=[];
        for(const image of record.value.images||[]){
            if(!paths.has(image.path)||!image.path?.startsWith('local-image://')) continue;
            const imageKey=JSON.stringify(['images',image.path.slice('local-image://'.length)]);
            const blob=records.get(imageKey);
            if(!blob||!local.hashes[imageKey]) continue;
            related.push(blob);
            if(blob.diffs[0]?.side!==group.side || !group.side){
                group.side=null;
                record.combined={...record.combined,images:local.values[key].images};
            }
        }
        if(!group.side) for(const blob of related) blob.linked=group.id;
    }
    for(const record of records.values()) if(!record.linked) items.push(...record.diffs);
    const conflicts=items.filter(item=>!item.side).map(item=>item.id);
    return {incoming,conflicts,items,records,peerFields,legacy,restored};
}

export function merge(data,local,plan,choices) {
    const exams={...data.exams}, progress={...data.progress}, images={...data.images};
    const sessions=new Map(data.sessions.map(s=>[String(s.id),s]));
    const touched=new Map();
    for (const [key,record] of plan.records) {
        const [type,k,q]=JSON.parse(key);
        if(record.linked && choices[record.linked]==='local') continue;
        const value=record.linked ? record.value : resolveFields(type,record,choices);
        if (type==='session') sessions.set(k,value);
        if (type==='progress') progress[k]=value;
        if (type==='images') images[k]=value;
        if (type==='exam') exams[k]={...exams[k],id:value.id,name:value.name,questions:exams[k]?.questions||[]};
        if (type==='question') {
            if (!touched.has(k)) touched.set(k,new Map((exams[k]?.questions||[]).map(v=>[String(v.id),v])));
            touched.get(k).set(q,value);
        }
    }
    for (const [k,questions] of touched) {
        if (!exams[k]) invalid();
        exams[k]={...exams[k],questions:[...questions.values()]};
    }
    if (sessions.size>4) throw Error('中断履歴が合計4件を超えます。不要な履歴を整理してください。');
    return {...data,exams,progress,images,sessions:[...sessions.values()]};
}
