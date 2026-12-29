// Sign both DTLS endpoints and the fresh QR session, with the sender first.
const curve={name:'ECDSA',namedCurve:'P-256'};
const algorithm={name:'ECDSA',hash:'SHA-256'};
const encode=buffer=>btoa(String.fromCharCode(...new Uint8Array(buffer)));
const decode=str=>Uint8Array.from(atob(str),c=>c.charCodeAt(0));
const payload=(id,session,local,remote)=>new TextEncoder().encode(
    JSON.stringify(['RadExam/direct/1',id,session,local,remote]));

export const newKeys=()=>crypto.subtle.generateKey(curve,false,['sign','verify']);
export async function proof(keys,id,session,local,remote){
    if(!local||!remote||!session) throw Error('接続情報が不足しています。');
    const key=encode(await crypto.subtle.exportKey('raw',keys.publicKey));
    const signature=encode(await crypto.subtle.sign(algorithm,keys.privateKey,payload(id,session,local,remote)));
    return {key,signature};
}
export async function verify(info,session,local,remote){
    if(!local||!remote||!session||typeof info.key!=='string'||typeof info.signature!=='string') return false;
    const pub=await crypto.subtle.importKey('raw',decode(info.key),curve,false,['verify']);
    return crypto.subtle.verify(algorithm,pub,decode(info.signature),payload(info.id,session,remote,local));
}
export function canApply(next,automatic,mobile){
    const {msg,plan,pending,local}=next;
    if(!automatic||plan.legacy||plan.conflicts.length||plan.restored||!msg.to) return false;
    if(mobile) return !msg.replyTo && Object.keys(msg.base).length>0;
    if(!msg.replyTo||!pending) return false;
    const baseline=Object.keys(pending.hashes);
    return baseline.length>0 && baseline.length===Object.keys(local.hashes).length &&
        baseline.every(k=>pending.hashes[k]===local.hashes[k]);
}
