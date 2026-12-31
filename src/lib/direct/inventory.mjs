import {collectReferencedImageKeys} from '../backupData.mjs';
import {dataUrlToBlob} from '../dataUrl.mjs';
import {appendixRefs} from './pdfs.mjs';

async function probe(read,key,pdf){
    try{
        const value=await read(key);
        if(value==null) return {reason:'未保存'};
        const blob=typeof value==='string'?dataUrlToBlob(value):
            value instanceof ArrayBuffer||ArrayBuffer.isView(value)?new Blob([value]):value;
        if(!(blob instanceof Blob)||!blob.size) return {reason:'空または形式不明'};
        if(pdf && !(await blob.slice(0,1024).text()).includes('%PDF-')) return {reason:'PDF形式を確認できません'};
        return {bytes:blob.size};
    }catch{
        return {reason:'読み取りエラー'};
    }
}

// Count each referenced local file once. Never enumerate unrelated original PDFs.
export async function inventory(exams,readImage,readPdf){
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
        const entries=[...refs],issues=[];
        let bytes=0;
        for(let i=0;i<entries.length;i+=4){
            const batch=entries.slice(i,i+4);
            const results=await Promise.all(batch.map(([key])=>probe(read,key,pdf)));
            results.forEach((result,j)=>{
                if(result.reason) issues.push({location:batch[j][1],reason:result.reason});
                else bytes+=result.bytes;
            });
        }
        return {total:entries.length,bytes,issues};
    }
    return {images:await inspect(images,readImage,false),pdfs:await inspect(pdfs,readPdf,true)};
}
