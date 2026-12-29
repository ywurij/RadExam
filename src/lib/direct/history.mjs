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
