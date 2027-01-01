import {sha256} from '@noble/hashes/sha2.js';
import {fieldsOf,stable,digest} from './fields.mjs';
import {collectReferencedImageKeys} from '../backupData.mjs';
import {dataUrlToBlob} from '../dataUrl.mjs';
import {appendixRefs,blockHash,pdfBlock} from './pdfs.mjs';

const shortCode=hash=>Array.from(atob(hash).slice(0,8),c=>c.charCodeAt(0).toString(16).padStart(2,'0'))
                .join('').toUpperCase().match(/.{4}/g).join('-');

// Preserve Phase 6-6's 4 MiB digest boundaries while reading at most 256 KiB
// per slice. Yield between batches so mobile browsers can repaint and cancel.
const sliceBytes=256*1024;
async function verifyBlocks(blob,signal){
    const blocks=[];
    for(let start=0;start<blob.size;start+=pdfBlock){
        const hash=sha256.create();
        const end=Math.min(blob.size,start+pdfBlock);
        try{
            for(let pos=start;pos<end;pos+=sliceBytes){
                signal?.throwIfAborted();
                const bytes=await blob.slice(pos,Math.min(end,pos+sliceBytes)).arrayBuffer();
                hash.update(new Uint8Array(bytes));
            }
            blocks.push(btoa(String.fromCharCode(...hash.digest())));
        }finally{hash.destroy();}
    }
    return blocks;
}

async function probe(read,key,pdf,verify,signal){
    try{
        const value=await read(key);
        if(value==null) return {reason:'未保存'};
        const blob=typeof value==='string'?dataUrlToBlob(value):
            value instanceof ArrayBuffer||ArrayBuffer.isView(value)?new Blob([value]):value;
        if(!(blob instanceof Blob)||!blob.size) return {reason:'空または形式不明'};
        if(pdf && !(await blob.slice(0,1024).text()).includes('%PDF-')) return {reason:'PDF形式を確認できません'};
        if(!verify) return {bytes:blob.size};
        return {bytes:blob.size,blocks:await verifyBlocks(blob,signal)};
    }catch{
        signal?.throwIfAborted();
        return {reason:'読み取りエラー'};
    }
}

// Count each referenced local file once. Never enumerate unrelated original PDFs.
export async function inventory(exams,readImage,readPdf,{verify=false,signal,progress}={}){
    const images=new Map(),pdfs=new Map();
    for(const [id,exam] of Object.entries(exams)){
        for(const q of exam.questions||[]){
            const single={[id]:{name:exam.name,questions:[q]}};
            const location=[exam.name||id,q.year && q.year+'年度',q.questionNumber?'問'+q.questionNumber:q.id].filter(Boolean).join(' ');
            for(const key of collectReferencedImageKeys(single)){
                if(!images.has(key)) images.set(key,location);
            }
            for(const [key,ref] of appendixRefs(single)){
                if(!pdfs.has(key)) pdfs.set(key,location+' ／ '+ref.name);
            }
        }
    }
    async function inspect(refs,read,pdf){
        const entries=[...refs],issues=[],rows=[];
        const width=verify?1:4;
        let bytes=0;
        for(let i=0;i<entries.length;i+=width){
            signal?.throwIfAborted();
            const batch=entries.slice(i,i+width);
            const results=await Promise.all(batch.map(([key])=>probe(read,key,pdf,verify,signal)));
            results.forEach((result,j)=>{
                if(result.reason) issues.push({location:batch[j][1],reason:result.reason});
                else {
                    bytes+=result.bytes;
                    if(verify) rows.push([batch[j][0],result.bytes,result.blocks]);
                }
            });
            const done=i+batch.length;
            if(done===entries.length || i===0 || done%16===0){
                progress?.(pdf?'巻末図PDF':'問題画像',done,entries.length);
                if(verify) await new Promise(resolve=>setTimeout(resolve,0));
            }
        }
        const summary={total:entries.length,bytes,issues};
        if(verify && rows.length && !issues.length){
            // Stable across insertion order, OS locales and Blob/data URL storage.
            rows.sort(([a],[b])=>a<b?-1:a>b?1:0);
            const hash=await blockHash(new Blob([JSON.stringify([1,pdf,rows])]));
            summary.code=shortCode(hash);
        }
        return summary;
    }
    return {images:await inspect(images,readImage,false),pdfs:await inspect(pdfs,readPdf,true)};
}

// Use the same record identities and field grouping as direct sync, without
// populating its cache or touching the media stores.
export async function recordInventory(exams,progress,sessions,options={}){
    const groups={exam:[],question:[],progress:[],session:[]};
    for(const [id,exam] of Object.entries(exams)){
        groups.exam.push([id,{id:exam.id??id,name:exam.name??id}]);
        for(const q of exam.questions) groups.question.push([JSON.stringify([id,String(q.id)]),q]);
    }
    groups.progress=Object.entries(progress);
    groups.session=sessions.map(item=>[String(item.id),item]);
    const results={};
    for(const [type,rows] of Object.entries(groups)){
        rows.sort(([a],[b])=>a<b?-1:a>b?1:0);
        const hashes=[];
        for(let i=0;i<rows.length;i+=64){
            options.signal?.throwIfAborted();
            const batch=rows.slice(i,i+64);
            hashes.push(await digest(stable(batch.map(([key,value])=>[key,fieldsOf(type,value)]))));
            options.progress?.({exam:'試験情報',question:'問題',progress:'演習状況',session:'中断履歴'}[type],i+batch.length,rows.length);
        }
        results[type]={total:rows.length,code:rows.length?shortCode(await digest(JSON.stringify([1,type,hashes]))):null};
    }
    return results;
}
