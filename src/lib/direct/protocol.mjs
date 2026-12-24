import { unpackFile } from './share.mjs';
import { encryptBackupBlob, decryptBackupBlob } from '../backupEncryption.mjs';

export const limit = 256 * 1024 * 1024;
const invalid = () => { throw Error('直接同期データの形式または内容が不正です。'); };
const safe = k => typeof k === 'string' && k.length && k.length <= 4096 &&
    !['__proto__','constructor','prototype'].includes(k);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const uuid = s => typeof s === 'string' && /^[a-f0-9-]{36}$/.test(s);
const hash = async value => {
    const data = new TextEncoder().encode(JSON.stringify(value));
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return btoa(String.fromCharCode(...bytes));
};

export async function snapshot(data) {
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
    const hashes = {};
    for (const key of Object.keys(values)) hashes[key] = await hash(values[key]);
    return {values,hashes};
}

export function packet(local, from, to, base = {}, replyTo = null) {
    const changes = Object.entries(local.values).filter(([k])=>local.hashes[k]!==base[k]);
    return {format:'radexam-sync-1',id:crypto.randomUUID(),from,to,replyTo,
        hashes:local.hashes,base:replyTo ? {} : base,changes};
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
    if (format==='radexam-sync-1' && from===device) {
        throw Error(replyTo ? 'この端末で作った返信です。依頼元の端末で読み込んでください。' :
            'この端末で作った依頼です。相手の端末に送って読み込み、こちらでは届いた返信を選んでください。');
    }
    if (format!=='radexam-sync-1'||!uuid(id)||!uuid(from)||
        !object(hashes)||!object(base)||!Array.isArray(changes)||changes.length>200000) invalid();
    if (to!==null && to!==device) throw Error('別の端末宛てです。');
    if (replyTo!==null && (!uuid(replyTo)||to!==device||pending?.id!==replyTo||
        (pending.to && pending.to!==from))) throw Error('今回の依頼に対する返信ではありません。');
    const previous=replyTo ? pending.hashes : base;
    const incoming = new Map();
    const conflicts=[];
    for (const [key,value] of changes) {
        const parts=JSON.parse(key);
        if (!Array.isArray(parts)||!parts.every(safe)||JSON.stringify(parts)!==key) invalid();
        const [type,k,q]=parts;
        if (!['exam','question','images','progress','session'].includes(type)||
            parts.length!==(type==='question'?3:2)||incoming.has(key)) invalid();
        if (type==='images' ? !/^data:image\/[\w.+-]+;base64,/i.test(value) : !object(value)) invalid();
        if (type==='question' && (value.id==null||String(value.id)!==q)) invalid();
        if (type==='exam' && (String(value.id)!==k || typeof value.name!=='string')) invalid();
        if (type==='session' && (String(value.id)!==k||!value.interrupted||value.mode==='search')) invalid();
        const digest=await hash(value);
        if (digest!==hashes[key]) invalid();
        incoming.set(key,value);
        if (local.hashes[key] && local.hashes[key]!==digest && previous[key]!==local.hashes[key]) conflicts.push(key);
    }
    for (const [key,digest] of Object.entries(hashes)) {
        if (!incoming.has(key) && (previous[key]!==digest || !local.hashes[key])) {
            throw Error('前回のデータがありません。送信側で「全件」を選び直してください。');
        }
    }
    return {incoming,conflicts};
}

export function merge(data,local,plan,choices) {
    const exams={...data.exams}, progress={...data.progress}, images={...data.images};
    const sessions=new Map(data.sessions.map(s=>[String(s.id),s]));
    const touched=new Map();
    const conflicts=new Set(plan.conflicts);
    for (const [key,value] of plan.incoming) {
        if (conflicts.has(key)) {
            if (!['local','remote'].includes(choices[key])) throw Error('競合の選択が必要です。');
            if (choices[key]==='local') continue;
        }
        const [type,k,q]=JSON.parse(key);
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
