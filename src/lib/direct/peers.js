import localforage from 'localforage';

export const store=localforage.createInstance({name:'RadExamDirect',storeName:'peers'});
export async function peers(){
    const keys=await store.keys();
    const ids=new Set(keys.filter(k=>/^(peer|info):/.test(k)).map(k=>k.split(':')[1]));
    const records=await Promise.all([...ids].map(async id=>{
        const info=await store.getItem('info:'+id);
        return {id,...info,automatic:keys.includes('trusted:'+id),alias:await store.getItem('alias:'+id),paired:keys.includes('peer:'+id)};
    }));
    return records.sort((a,b)=>(b.time||0)-(a.time||0));
}
