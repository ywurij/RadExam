import {createScanCache} from './fields.mjs';
import {breakdown,exchangeSummary,confirmedInfo} from './history.mjs';
import {prepareBulk} from './bulk.mjs';
import {store} from './peers';
import { exportAllLocalData, prepareDirectData, commitDirectData } from '../localDb';
import { refreshLocalExamData } from '../data';
import { snapshot, packet, inspect, merge, seal, openPacket, legacyReply } from './protocol.mjs';
import { isMobileTarget } from '../appTarget';

export {peers} from './peers';
// Files and modern QR use Blob reads. Legacy QR and v1 replies still require data URLs.
const qrOptions={startScan:createScanCache(store)};
const read=(directBlobs,directPdfs)=>exportAllLocalData({includePdfs:false,directBlobs,directPdfs});
export const device=()=>{
    const key='radexam.direct.id';
    if (!localStorage.getItem(key)) localStorage.setItem(key,crypto.randomUUID());
    return localStorage.getItem(key);
};

export const cleanName=value=>typeof value==='string'
    ? value.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,36) : '';
export function identity(){
    const ua=navigator.userAgent;
    const fallback=isMobileTarget
        ? /iPad/.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1)?'iPad'
            : /Android/.test(ua)?'Android':/iPhone/.test(ua)?'iPhone':'モバイル'
        : /Macintosh/.test(ua)?'Mac':'PC';
    return {id:device(),name:cleanName(localStorage.getItem('radexam.direct.name'))||fallback};
}
export async function rename(id,value){
    const name=cleanName(value);
    if(id===device()) localStorage.setItem('radexam.direct.name',name);
    else await store.setItem('alias:'+id,name);
}
const lock=fn=>navigator.locks ? navigator.locks.request('radexam-direct',fn) : fn();

export function request(to,password,connected=null,automatic=false,bulk=false,report,appendix=!connected,resendMedia=false){
    return lock(async()=>{
        const startedAt=Date.now();
        const local=await snapshot(await read(bulk||!connected,appendix),report,bulk?qrOptions:undefined);
        const saved=to ? await store.getItem('peer:'+to) : null;
        if(automatic && (saved?.version!==2 || !Object.keys(saved.hashes).length)){
            throw Error('同期履歴がありません。手動で全件を確認してください。');
        }
        if(connected && to && connected!==to) throw Error('接続先と送信先が異なります。');
        const msg=packet(local,device(),connected||to||null,saved?.version===2?saved:{},null,identity().name);
        if(resendMedia && bulk && to && !automatic){
            // Preserve the shared baseline for edits and conflicts during media repair.
            const changed=new Set(msg.changes.map(([key])=>key));
            for(const [key,value] of Object.entries(local.values)){
                if(!changed.has(key) && value instanceof Blob) msg.changes.push([key,value]);
            }
        }
        if(saved?.receipt) msg.receipt=saved.receipt;
        const blob=bulk?await prepareBulk(msg,password):await seal(msg,password,report);
        await store.setItem('pending',{startedAt,outgoing:breakdown(msg.changes),count:msg.changes.length,id:msg.id,to:msg.to,hashes:msg.hashes,fields:local.fields});
        return blob;
    });
}
function reviewOptions(bulk,msg){
    return bulk && !msg.replyTo ? {...qrOptions,repairFrom:msg.changes} : bulk?qrOptions:undefined;
}
export async function preview(blob,password,connected=null,report){
    const viaQR=!!connected;
    const bulk=viaQR && !(blob instanceof Blob);
    const msg=bulk?blob:await openPacket(blob,password,report);
    if(connected && msg.from!==connected) throw Error('接続相手が一致しません。');
    if (await store.getItem('seen:'+msg.id)) throw Error('このデータは反映済みです。新しい依頼を作成してください。');
    const data=await read(bulk||(!viaQR && msg.format==='radexam-sync-2'),msg.appendix===1);
    const local=await snapshot(data,report,reviewOptions(bulk,msg));
    const pending=msg.replyTo ? await store.getItem('pending') : null;
    const plan=await inspect(local,msg,device(),pending);
    return {msg,data,local,plan,password,pending,bulk,report,viaQR};
}

async function confirmed(id,name,hashes,fields,receipt=null,summary=null){
    await store.setItem('peer:'+id,{version:2,hashes,fields,receipt});
    const prev=await store.getItem('info:'+id);
    await store.setItem('info:'+id,confirmedInfo(prev,cleanName(name),summary));
}
export async function confirmTransfer(id,requestId){
    await lock(async()=>{
        const sent=await store.getItem('sent:'+id);
        if(!sent || sent.id!==requestId) return;
        await confirmed(id,sent.name,sent.hashes,sent.fields,null,sent.summary);
        await store.removeItem('sent:'+id);
    });
}
export function applyPreview({msg,data,local,plan,password,pending,bulk,report,viaQR},choices,onRecheck){
    return lock(async()=>{
        if (await store.getItem('seen:'+msg.id) ||
            (msg.replyTo && (await store.getItem('pending'))?.id!==msg.replyTo)) throw Error('この同期は終了しています。');
        const after=prepareDirectData(merge(data,local,plan,choices),data);
        // An empty merge leaves the preview intact. Still reread storage below before confirming.
        const result=plan.records.size ? await snapshot(after,undefined,bulk?qrOptions:undefined) : local;
        const response=msg.replyTo ? null : plan.legacy ? await legacyReply(result,device(),msg)
            : packet(result,device(),msg.from,msg.hashes,msg.id,identity().name);
        const reply=response ? await (bulk?prepareBulk:seal)(response,password,report) : null;
        const fresh=await read(bulk||(!viaQR && msg.format==='radexam-sync-2'),msg.appendix===1);
        const current=await snapshot(fresh,report,reviewOptions(bulk,msg));
        const differs=(a,b)=>Object.keys(a).length!==Object.keys(b).length ||
            Object.keys(a).some(key=>a[key]!==b[key]);
        if (differs(current.hashes,local.hashes)) {
            const revised=await inspect(current,msg,device(),pending);
            const kept={};
            for(const item of revised.items){
                if(!item.side && choices[item.id] && local.fields[item.key]?.[item.field]===current.fields[item.key]?.[item.field]
                    && item.field!=='images' && item.field!=='pdfs') kept[item.id]=choices[item.id];
            }
            onRecheck?.({data:fresh,local:current,plan:revised,msg,password,pending,bulk,report,viaQR},kept);
            throw Object.assign(Error('確認中の変更を再比較しました。未選択の項目と反映内容をご確認ください。'),{rechecked:true});
        }
        if (differs(result.hashes,local.hashes)) {
            await commitDirectData(data,after);
            await refreshLocalExamData();
        }
        await store.setItem('seen:'+msg.id,true);
        if (msg.replyTo) {
            // The reply describes the peer, even if local edits occurred during transit.
            if(!plan.legacy) await confirmed(msg.from,msg.name,msg.hashes,{...pending.fields,...plan.peerFields},msg.replyTo,
                {...exchangeSummary(pending.count??null,msg.changes.length,viaQR,pending.startedAt),
                    outgoing:pending.outgoing,incoming:breakdown(msg.changes)});
            else await store.setItem('peer:'+msg.from,msg.hashes);
            await store.removeItem('pending');
        } else {
            // A subsequent addressed file can confirm the previous reply without a third file.
            const sent=msg.receipt && await store.getItem('sent:'+msg.from);
            if(sent && sent.id===msg.receipt && !differs(sent.hashes,msg.base)){
                await confirmed(msg.from,msg.name,sent.hashes,sent.fields,null,sent.summary);
                await store.removeItem('sent:'+msg.from);
            }
            const info=await store.getItem('info:'+msg.from);
            const summary={...exchangeSummary(response.changes.length,msg.changes.length,viaQR),
                outgoing:breakdown(response.changes),incoming:breakdown(msg.changes)};
            await store.setItem('info:'+msg.from,{...info,name:cleanName(msg.name),
                unconfirmed:{time:Date.now(),...summary}});
            // QR receipt is explicit. A file export alone is not a receipt.
            if(!plan.legacy) await store.setItem('sent:'+msg.from,{
                id:msg.id,summary,name:cleanName(msg.name),hashes:result.hashes,fields:result.fields,
            });
        }
        return reply;
    });
}

export async function signingKeys(){
    return lock(async()=>{
        const saved=await store.getItem('signing');
        if(saved) return saved;
        const {newKeys}=await import('./trust.mjs');
        const keys=await newKeys();
        await store.setItem('signing',keys);
        return keys;
    });
}
export async function allowAuto(id,key){
    if(!key) return store.removeItem('trusted:'+id);
    await store.setItem('trusted:'+id,key);
}
export async function trusted(peer){
    const saved=await store.getItem('peer:'+peer.id);
    return saved?.version===2 && Object.keys(saved.hashes).length>0 &&
        !!peer.key && await store.getItem('trusted:'+peer.id)===peer.key;
}
