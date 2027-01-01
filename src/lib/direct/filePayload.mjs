// Binary payload is entirely inside the existing authenticated backup envelope.
// Keep small exchanges in the original JSON format.
const MiB=1024*1024;
export const fileLimit=1024*MiB;
const metadataLimit=64*MiB;
const marker='RadExam-File-1\n';
const invalid=()=>{throw Error('同期ファイルの形式またはサイズが不正です。');};
function validate(type,size,mime){
    if(!Number.isSafeInteger(size)||size<=0||typeof mime!=='string') invalid();
    if(type==='images'){
        if(!/^image\/[a-z0-9.+-]{1,80}$/.test(mime)) invalid();
        if(size>32*MiB) throw Error('同期できる画像は1枚32 MiBまでです。');
    }else if(type!=='pdfs'||mime!=='application/pdf') invalid();
}
export function binaryPayload(message){
    const total=message.changes.reduce((n,[,value])=>n+(value instanceof Blob?value.size:0),0);
    if(total<=8*MiB) return null;
    if(total>=fileLimit) throw Error('同期ファイルの上限は1 GiBです。差分同期を利用してください。');
    const files=[];
    const changes=message.changes.map(([key,value])=>{
        if(!(value instanceof Blob)) return [key,value];
        validate(JSON.parse(key)[0],value.size,value.type);
        files.push(value);
        return [key,{size:value.size,mime:value.type}];
    });
    const header=new Blob([JSON.stringify({...message,changes})]);
    if(header.size>metadataLimit) throw Error('画像・PDFを除く同期情報は64 MiBまでです。');
    const length=new Uint8Array(4);
    new DataView(length.buffer).setUint32(0,header.size);
    const body=new Blob([marker,length,header,...files]);
    if(body.size>fileLimit-65536) throw Error('同期ファイルの上限は1 GiBです。差分同期を利用してください。');
    return body;
}
export async function filePayload(plain,legacyLimit){
    if(await plain.slice(0,marker.length).text()!==marker){
        if(plain.size>legacyLimit) invalid();
        return {json:await plain.text()};
    }
    const start=marker.length+4;
    if(plain.size<start) invalid();
    const size=new DataView(await plain.slice(marker.length,start).arrayBuffer()).getUint32(0);
    if(!size||size>metadataLimit||start+size>plain.size) invalid();
    let pos=start+size;
    return {
        json:await plain.slice(start,pos).text(),
        restore(changes){
            for(const pair of changes){
                const kind=JSON.parse(pair[0])[0];
                if(kind!=='images' && kind!=='pdfs') continue;
                const {size,mime}=pair[1]||{};
                validate(kind,size,mime);
                if(size>plain.size-pos) invalid();
                pair[1]=plain.slice(pos,pos+size,mime);
                pos+=size;
            }
            if(pos!==plain.size) invalid();
        },
    };
}
