import {pdfBlock,pdfHashes,blockHash} from './pdfs.mjs';
// QR only. Keep the file exchange format independent of this transport.
import {openPacket,seal} from './protocol.mjs';
import {fingerprint} from './fields.mjs';

const MiB=1024*1024;
export const maxFrame=32*MiB+28;
export const maxManifest=64*MiB;
export const maxTransfer=1024*MiB;
const invalid=reason=>{throw Error('分割受信データが不正です（'+reason+'）。再接続してください。');};
const keyFor=(bytes,usage)=>crypto.subtle.importKey('raw',bytes,'AES-GCM',false,[usage]);
const options=(iv,index)=>({name:'AES-GCM',iv,additionalData:new TextEncoder().encode('RadExam/images/1/'+index)});

function layout(msg){
    if(msg.format!=='radexam-sync-2'||!Array.isArray(msg.changes)||msg.changes.length>200000) invalid('同期情報');
    let total=0,group;
    const groups=[];
    for(const [index,[key,item]] of msg.changes.entries()){
        const kind=JSON.parse(key)[0];
        if(kind==='pdfs'){
            if(msg.appendix!==1||item.type!=='application/pdf'||!Number.isSafeInteger(item.size)||
                item.size<=0||item.size>maxTransfer||!Array.isArray(item.parts)||
                item.parts.length!==Math.ceil(item.size/pdfBlock)) invalid('PDF情報');
            total+=item.size;
            if(total>maxTransfer) throw Error('1回のQR同期の上限は1 GiBです。');
            for(const [part,hash] of item.parts.entries()){
                if(typeof hash!=='string'||hash.length!==44)invalid('PDF照合情報');
                const offset=part*pdfBlock,size=Math.min(pdfBlock,item.size-offset);
                groups.push({size,rows:[{index,key,type:item.type,size,offset,hash,part}]});
            }
            group=null;
            continue;
        }
        if(kind!=='images') continue;
        const {size,type}=item;
        if(!Number.isSafeInteger(size)||size<1||size>32*MiB) throw Error('同期できる画像は1枚32 MiBまでです。');
        if(typeof type!=='string'||!/^image\/[a-z0-9.+-]{1,80}$/.test(type)||typeof msg.hashes[key]!=='string') invalid('画像情報');
        total+=size;
        if(total>maxTransfer) throw Error('1回のQR同期の上限は1 GiBです。');
        if(!group||group.size+size>4*MiB||group.rows.length>=128){
            group={size:0,rows:[]};groups.push(group);
        }
        group.rows.push({index,key,size,type,hash:msg.hashes[key]});
        group.size+=size;
    }
    return {total,groups};
}

export async function prepareBulk(msg,password){
    const changes=[];
    for(const [k,v] of msg.changes){
        const desc=v instanceof Blob?{type:v.type,size:v.size}:v;
        if(JSON.parse(k)[0]==='pdfs') desc.parts=await pdfHashes(v);
        changes.push([k,desc]);
    }
    const {total,groups}=layout({...msg,changes});
    const bytes=crypto.getRandomValues(new Uint8Array(32));
    const key=await keyFor(bytes,'encrypt');
    // Each transfer gets a fresh key carried only inside the authenticated manifest.
    const manifest=await seal({...msg,imageKey:btoa(String.fromCharCode(...bytes)),
        changes},password);
    if(manifest.size>maxManifest||manifest.size+total+groups.length*28>maxTransfer)
        throw Error('QR同期は画像・PDFを除く情報64 MiB、合計1 GiBまでです。');
    return {manifest,total,groups,async frame(index){
        // Read IndexedDB-backed blobs individually. Do not rely on composing
        // slices of different backing files into one virtual Blob on WebKit.
        const group=groups[index];
        const block=new Uint8Array(group.size);
        let offset=0;
        for(const row of group.rows){
            const source=msg.changes[row.index][1];
            const piece=row.part==null?source:source.slice(row.offset,row.offset+row.size);
            const bytes=new Uint8Array(await piece.arrayBuffer());
            if(bytes.length!==row.size) throw Error(`送信元のブロック ${index+1} 読み込みエラー（${bytes.length}/${row.size} B）。`);
            block.set(bytes,offset);
            offset+=bytes.length;
        }
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const encrypted=await crypto.subtle.encrypt(options(iv,index),key,block);
        const frame=new Uint8Array(group.size+28);
        frame.set(iv);
        frame.set(new Uint8Array(encrypted),12);
        return new Blob([frame]);
    }};
}

// Keep only authenticated images in the current page. No exam records are written here.
export function retryCache(){
    let images=new Map(),timer,owner;
    function clear(){clearTimeout(timer);images.clear();}
    return {clear,begin(id,groups){
        if(owner!==id) clear();
        owner=id;
        const retained=new Map();
        for(const group of groups) for(const row of group.rows){
            const blob=images.get(row.hash);
            if(blob?.type===row.type && blob.size===row.size) retained.set(row.hash,blob);
        }
        images=retained;
        function touch(){
            clearTimeout(timer);
            timer=setTimeout(clear,600000);
            timer.unref?.();
        }
        touch();
        return {get:hash=>retained.get(hash),put(hash,blob){
            if(retained===images){retained.set(hash,blob);touch();}
        }};
    }};
}

export async function startBulk(manifest,password,from,to,cache){
    if(manifest.size>maxManifest) invalid('同期情報の容量');
    const msg=await openPacket(manifest,password);
    if(msg.from!==from||msg.to!==to||typeof msg.imageKey!=='string') invalid('送受信端末または転送鍵');
    const key=await keyFor(Uint8Array.from(atob(msg.imageKey),c=>c.charCodeAt(0)),'decrypt');
    delete msg.imageKey;
    const {groups,total}=layout(msg);
    if(manifest.size+total+groups.length*28>maxTransfer) invalid('合計容量');
    const saved=cache.begin(from,groups);
    let index=0,done=0,reused=0;
    const documents=new Map();
    function assign(row,blob){
        if(row.part==null) msg.changes[row.index][1]=blob;
        else{
            if(!documents.has(row.index)) documents.set(row.index,[]);
            documents.get(row.index)[row.part]=blob;
        }
    }
    function advance(){
        while(index<groups.length){
            const {rows,size}=groups[index];
            if(!rows.every(row=>saved.get(row.hash))) break;
            for(const row of rows) assign(row,saved.get(row.hash));
            index++;done+=size;reused+=size;
        }
        return {index,done,reused,total};
    }
    return {advance,async accept(frame){
        const group=groups[index];
        if(!group) invalid(`予定外のブロック ${index+1}`);
        if(frame.size!==group.size+28) invalid(`ブロック ${index+1} 受信 ${frame.size} B／予定 ${group.size+28} B`);
        const iv=await frame.slice(0,12).arrayBuffer();
        const plain=await crypto.subtle.decrypt(options(iv,index),key,await frame.slice(12).arrayBuffer());
        const block=new Uint8Array(plain);
        let pos=0;
        for(const row of group.rows){
            // Persist each image with its own backing bytes, never a view of the whole group.
            const blob=new Blob([block.slice(pos,pos+row.size)],{type:row.type});
            const hash=row.part==null?(await fingerprint('images',blob)).hash:await blockHash(blob);
            if(hash!==row.hash) invalid(`ブロック ${index+1} の内容照合`);
            assign(row,blob);
            saved.put(row.hash,blob);
            pos+=row.size;
        }
        done+=group.size;index++;
        return advance();
    },finish(){
        if(index!==groups.length) invalid(`受信未完了 ${index}/${groups.length}`);
        for(const [position,parts] of documents)
            msg.changes[position][1]=new Blob(parts,{type:'application/pdf'});
        return msg;
    }};
}

export function progress(direction,done,total,reused,start){
    const elapsed=(performance.now()-start)/1000;
    const seconds=elapsed*(total-done)/(done-reused);
    const eta=elapsed>=1&&Number.isFinite(seconds)&&seconds>0?' ／ 残り約'+Math.ceil(seconds)+'秒':'';
    const mib=n=>(n/MiB).toFixed(1);
    return direction+' '+(done===total?100:Math.floor(100*done/total))+'%　'+mib(done)+' / '+mib(total)+' MiB'+
        (reused?'（再利用 '+mib(reused)+' MiB）':'')+eta;
}
