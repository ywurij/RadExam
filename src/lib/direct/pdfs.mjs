import {buildExamPdfKey} from '../backupData.mjs';

// A page can be referenced by many questions. Never export the entire PDF store.
export function appendixRefs(exams){
    const refs=new Map();
    for(const [id,exam] of Object.entries(exams)){
        for(const q of exam.questions||[]){
            for(const page of Array.isArray(q.sourcePages)?q.sourcePages:[]){
                if(!page || (page.sourceType!=='nuclear-appendix' &&
                    (page.sourceType || !(id==='nuclear'||exam.name?.includes('核医学'))))) continue;
                const key=buildExamPdfKey(id,page);
                if(!key?.startsWith(id+'::')) continue;
                const suffix=key.slice(id.length+2);
                const name=(typeof page.pdfName==='string' && page.pdfName)||suffix.slice(suffix.indexOf('::')+2);
                refs.set(key,{examId:id,name,year:Number(page.pdfYear)||Number(suffix.split('::')[0])||null});
            }
        }
    }
    return refs;
}

export const pdfBlock=4*1024*1024;
const cache=new WeakMap();
export async function exactBytes(blob){
    const bytes=await blob.arrayBuffer();
    if(bytes.byteLength!==blob.size){
        throw Object.assign(Error(`保存データの読み込みサイズが一致しません（${bytes.byteLength}/${blob.size} B）。PCで手動確認を有効にして「画像・PDFをすべて再送して同期」を選択してください。`),
            {code:'DIRECT_SIZE',actual:bytes.byteLength,expected:blob.size});
    }
    return bytes;
}
export async function blockHash(blob){
    const hash=await crypto.subtle.digest('SHA-256',await exactBytes(blob));
    return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
export function pdfHashes(blob){
    if(!(blob instanceof Blob)||blob.type!=='application/pdf'||!blob.size||blob.size>1024**3)
        throw Error('巻末図PDFの形式またはサイズが不正です。');
    if(!cache.has(blob)) cache.set(blob,(async()=>{
        if(!(await blob.slice(0,1024).text()).includes('%PDF-')) throw Error('巻末図PDFを読み取れません。');
        const hashes=[];
        for(let pos=0;pos<blob.size;pos+=pdfBlock)
            hashes.push(await blockHash(blob.slice(pos,pos+pdfBlock)));
        return hashes;
    })());
    return cache.get(blob);
}

export async function mediaDataUrl(blob){
    const parts=['data:'+blob.type+';base64,'];
    for(let pos=0;pos<blob.size;pos+=24576*32){
        const bytes=new Uint8Array(await blob.slice(pos,pos+24576*32).arrayBuffer());
        for(let i=0;i<bytes.length;i+=24576) parts.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))));
    }
    return parts.join('');
}
