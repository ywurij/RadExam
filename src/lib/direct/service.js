import localforage from 'localforage';
import { exportAllLocalData, prepareDirectData, commitDirectData } from '../localDb';
import { refreshLocalExamData } from '../data';
import { snapshot, packet, inspect, merge, seal, openPacket } from './protocol.mjs';

const store=localforage.createInstance({name:'RadExamDirect',storeName:'peers'});
const read=()=>exportAllLocalData({includePdfs:false});
export const device=()=>{
    const key='radexam.direct.id';
    if (!localStorage.getItem(key)) localStorage.setItem(key,crypto.randomUUID());
    return localStorage.getItem(key);
};
export async function peers(){
    return (await store.keys()).filter(k=>k.startsWith('peer:')).map(k=>k.slice(5));
}
export async function request(to,password){
    const local=await snapshot(await read());
    const base=to ? await store.getItem('peer:'+to) : {};
    const msg=packet(local,device(),to||null,base||{});
    const blob=await seal(msg,password);
    // Only the latest outbound request can be answered.
    await store.setItem('pending',{id:msg.id,to:msg.to,hashes:msg.hashes});
    return blob;
}
export async function preview(blob,password){
    const msg=await openPacket(blob,password);
    if (await store.getItem('seen:'+msg.id)) throw Error('このデータは反映済みです。新しい依頼を作成してください。');
    const data=await read();
    const local=await snapshot(data);
    const plan=await inspect(local,msg,device(),await store.getItem('pending'));
    return {msg,data,local,plan,password};
}
export async function applyPreview({msg,data,local,plan,password},choices){
    const apply=async()=>{
        if (await store.getItem('seen:'+msg.id) ||
            (msg.replyTo && (await store.getItem('pending'))?.id!==msg.replyTo)) throw Error('この同期は終了しています。');
        const after=prepareDirectData(merge(data,local,plan,choices));
        const result=await snapshot(after);
        const reply=msg.replyTo ? null : await seal(packet(result,device(),msg.from,msg.hashes,msg.id),password);
        const current=await snapshot(await read());
        if (Object.keys(current.hashes).length!==Object.keys(local.hashes).length ||
            Object.keys(local.hashes).some(key=>current.hashes[key]!==local.hashes[key])) throw Error('編集中の変更があります。再度読み込んでください。');
        await commitDirectData(data,after);
        await store.setItem('seen:'+msg.id,true);
        // Only a received reply proves the peer's final state.
        if (msg.replyTo) {
            await store.setItem('peer:'+msg.from,msg.hashes);
            await store.removeItem('pending');
        }
        await refreshLocalExamData();
        return reply;
    };
    return navigator.locks ? navigator.locks.request('radexam-direct',apply) : apply();
}
