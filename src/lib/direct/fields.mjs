import {pdfHashes,blockHash} from './pdfs.mjs';
// Only storage bookkeeping is ignored. Session timestamps and array order are significant.
export const stable = value => JSON.stringify(value, (_,item) =>
    item && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]])) : item);

export async function digest(text) {
    const bytes = new TextEncoder().encode(text);
    return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))));
}

export const labels = {
    pdfs:'巻末図PDF', exam:'試験名', question:'問題文', answer:'正解', options:'選択肢', optionLayout:'選択肢の配置',
    images:'画像・レジェンド', explanation:'解説', genre:'ジャンル', isLiked:'お気に入り',
    status:'回答の正誤', session:'中断履歴', year:'年度', questionNumber:'問題番号',
    sourcePages:'参照ページ', choices:'選択肢・正解', progress:'演習履歴', name:'試験名',
};

export function fieldsOf(type, value) {
    if (type !== 'progress' && type !== 'question') return {[type]:value};
    const groups = new Map();
    for(const key of Object.keys(value)){
        if(key==='updatedAt'||key==='id'&&type==='question'||value[key]===undefined) continue;
        const group=type==='question' && ['options','answer','optionLayout'].includes(key) ? 'choices' : key;
        if(!groups.has(group)) groups.set(group,[]);
        groups.get(group).push([key,value[key]]);
    }
    return Object.fromEntries([...groups].map(([k,pairs])=>[k,Object.fromEntries(pairs)]));
}

// Preserve hashes of existing file/QR baselines without retaining every data URL.
const fingerprints=new WeakMap();
async function imageFingerprint(blob){
    if(blob.size>32*1024*1024) throw Error('同期できる画像は1枚32 MiBまでです。');
    let url;
    if(typeof FileReader!=='undefined'){
        url=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result);
            reader.onerror=()=>reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }else{
        const data=new Uint8Array(await blob.arrayBuffer());
        url='data:'+blob.type+';base64,';
        for(let i=0;i<data.length;i+=24576) url+=btoa(String.fromCharCode(...data.subarray(i,i+24576)));
    }
    return fingerprint('images',url);
}
// Local snapshots only. Never trust a filename, size or timestamp as a content key.
// Bump the version if fieldsOf, canonicalization or the wire fingerprint changes.
const cacheKey='local-scan', version=2, maxChars=4*1024*1024, maxEntries=20000;
export function createScanCache(store){
    let previous;
    async function restore(){
        if(!store) return new Map();
        try{
            const saved=await store.getItem(cacheKey);
            if(saved?.version===version && typeof saved.body==='string' && saved.body.length<=maxChars &&
                await digest(saved.body)===saved.checksum){
                const rows=JSON.parse(saved.body);
                const valid=s=>typeof s==='string' && /^[A-Za-z0-9+/]{43}=$/.test(s);
                if(Array.isArray(rows) && rows.length<=maxEntries && rows.every(([id,fp])=>
                    typeof id==='string' && valid(fp.hash) && fp.fields && typeof fp.fields==='object' &&
                    !Array.isArray(fp.fields) && Object.values(fp.fields).every(valid))) return new Map(rows);
            }
        }catch{ /* Missing or damaged cache: recompute from local records. */ }
        return new Map();
    }
    return async function start(){
        const prior=previous??await restore(), next=new Map();
        let changed=false;
        return {
            async read(type,value){
                let id;
                if(type==='images' && value instanceof Blob){
                    if(value.size>32*1024*1024) throw Error('同期できる画像は1枚32 MiBまでです。');
                    id='images:'+value.type+':'+await blockHash(value);
                }else if(type==='question'||type==='progress'){
                    id=type+':'+await digest(stable(fieldsOf(type,value)));
                }else return fingerprint(type,value);
                const old=prior.get(id);
                const result=old??await fingerprint(type,value);
                if(next.size<maxEntries){
                    next.set(id,result);
                    if(!old) changed=true;
                }
                return {hash:result.hash,fields:{...result.fields}};
            },
            async finish(){
                previous=next;
                if(!store || (!changed && prior.size===next.size)) return;
                try{
                    const body=JSON.stringify([...next]);
                    if(body.length<=maxChars){
                        await store.setItem(cacheKey,{version,body,checksum:await digest(body)});
                    }else await store.removeItem(cacheKey);
                }catch{ /* Cache writes are optional, including when storage is full. */ }
            },
        };
    };
}
export const localScan=createScanCache();

export async function fingerprint(type,value) {
    if(type==='images' && value instanceof Blob){
        if(!fingerprints.has(value)) fingerprints.set(value,imageFingerprint(value));
        return fingerprints.get(value);
    }
    if(type==='pdfs'){
        const fields={pdfs:await digest(stable(await pdfHashes(value)))};
        return {fields,hash:await digest(stable(fields))};
    }
    const groups=fieldsOf(type,value);
    const list=await Promise.all(Object.entries(groups).map(async ([k,v])=>[k,await digest(stable(v))]));
    const fields=Object.fromEntries(list);
    return {fields,hash:await digest(stable(fields))};
}

function applyField(type, current, incoming, field){
    if(type!=='question' && type!=='progress') return incoming;
    const value={...current};
    for(const key of Object.keys(fieldsOf(type,current)[field]||{})) delete value[key];
    return {...value,...fieldsOf(type,incoming)[field]};
}

export function fieldPlan(key,local,value,remote,previous,base){
    const [type]=JSON.parse(key);
    const here=local.fields[key], there=remote.fields;
    const before=local.values[key];
    const diffs=[];
    let combined=before;
    for(const field of new Set([...Object.keys(here||{}),...Object.keys(there)])){
        if(here?.[field]===there[field]) continue;
        const side=!here || local.hashes[key]===previous ? 'remote'
            : remote.hash===previous ? 'local'
            : !base ? null
            : here[field]===base[field] ? 'remote'
            : there[field]===base[field] ? 'local' : null;
        const id=JSON.stringify([key,field]);
        diffs.push({key,field,id,side,unknown:!side&&!base});
        if(side==='remote' && here) combined=applyField(type,combined,value,field);
    }
    return {diffs,combined:here?combined:value};
}

export function resolveFields(type,record,choices) {
    let value=record.combined;
    for(const item of record.diffs){
        if(item.side) continue;
        const side=choices[item.id];
        if(side!=='local'&&side!=='remote') throw Error('競合の選択が必要です。');
        if(side==='remote') value=applyField(type,value,record.value,item.field);
    }
    return value;
}
