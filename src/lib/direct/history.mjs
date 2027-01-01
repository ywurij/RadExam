// Only totals are retained. Counts are records (including images), not questions.
export function exchangeSummary(sent,received,viaQR,startedAt,now=Date.now()){
    return {
        via:viaQR?'QR':'ファイル',
        sent,
        received,
        seconds:viaQR && startedAt && now>=startedAt ? Math.round((now-startedAt)/100)/10 : null,
    };
}

export function confirmedInfo(previous,name,summary,time=Date.now()){
    const history=previous?.history||[];
    return {name,time,history:summary?[{time,...summary},...history].slice(0,10):history};
}

// Count the actual delta records, not the complete manifest or the merge plan.
// Keep no question IDs, filenames or content in the history.
export function breakdown(changes){
    const counts={exam:0,question:0,progress:0,session:0,images:0,pdfs:0,mediaBytes:0};
    for(const [key,value] of changes){
        const [type]=JSON.parse(key);
        counts[type]++;
        if(type!=='images' && type!=='pdfs') continue;
        if(value instanceof Blob) counts.mediaBytes+=value.size;
        else {
            // File-mode images use padded base64 data URLs. Avoid decoding them again.
            const length=value.length-value.indexOf(',')-1;
            counts.mediaBytes+=Math.floor(length*3/4)-(value.endsWith('==')?2:value.endsWith('=')?1:0);
        }
    }
    return counts;
}

export function describeCounts(counts){
    if(!counts) return '内訳なし';
    const labels={exam:'試験情報',question:'問題',progress:'演習状況',session:'中断履歴',images:'画像',pdfs:'巻末図PDF'};
    const parts=Object.entries(labels).filter(([type])=>counts[type]>0)
        .map(([type,label])=>label+' '+counts[type]+'件');
    if(!parts.length) return '変更なし';
    if(!counts.images && !counts.pdfs) parts.push('画像・PDFなし');
    else {
        const n=counts.mediaBytes;
        parts.push('画像・PDF計 '+(n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB'));
    }
    return parts.join('、');
}

// A prepared reply is not confirmation. Older peers may lack per-transfer counts.
export function homeHistory(peers){
    const devices=peers.filter(p=>p.time||p.unconfirmed?.time)
        .sort((a,b)=>(b.time||0)-(a.time||0))
        .map(p=>({
            id:p.id,name:p.alias||p.name||'未命名',time:p.time||null,
            last:p.time && p.history?.[0]?.time===p.time?p.history[0]:null,
            pending:p.unconfirmed||null,
        }));
    return {devices,latest:devices.find(p=>p.time),pending:devices.filter(p=>p.pending).length};
}
