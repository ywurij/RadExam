import {appendixRefs} from './pdfs.mjs';
import {labels,stable} from './fields.mjs';

export function reviewRows(entry){
    const {plan,local,data}=entry;
    const pdfs=appendixRefs(data.exams);
    const progress=new Map(), images=new Map();
    for(const [key,value] of Object.entries(local.values)){
        const [type,exam,qid]=JSON.parse(key);
        if(type!=='question') continue;
        const location={exam,qid,year:value.year,number:value.questionNumber};
        progress.set('test_'+exam+'_'+qid,location);
        for(const image of value.images||[]) images.set(image.path?.replace(/^local-image:\/\//,''),location);
    }
    return plan.items.filter(item=>!item.side).map(item=>{
        const [type,k,qid]=JSON.parse(item.key);
        const here=local.values[item.key], there=plan.incoming.get(item.key);
        const loc=type==='pdfs'?{exam:pdfs.get(k)?.examId,year:pdfs.get(k)?.year}:type==='progress'?progress.get(k):type==='images'?images.get(k):
            {exam:type==='session'?here.examId:k,year:here.year,number:here.questionNumber,qid};
        const exam=loc?.exam||'';
        const year=String(loc?.year||'');
        const number=loc?.number || loc?.qid;
        const title=[data.exams[exam]?.name||exam,year && year+'年度',number && '第'+number+'問'].filter(Boolean).join('　');
        const fields=item.field==='choices' ? ['options','optionLayout','answer'].filter(key=>
            stable(here[key])!==stable(there[key])) : [item.field];
        return {...item,type,exam,year,title:title||k,label:fields.map(key=>labels[key]||key).join('・'),
            fields,here,there};
    });
}

export function bulk(rows,choices,side){
    const next={...choices};
    for(const row of rows) if(!next[row.id]) next[row.id]=side;
    return next;
}

export function excerpt(value,other){
    const a=Array.from(value),b=Array.from(other);
    const length=Math.min(a.length,b.length);
    let start=0,end=0;
    while(start<length && a[start]===b[start]) start++;
    while(end<length-start && a[a.length-1-end]===b[b.length-1-end]) end++;
    return [
        (start>36?'…':'')+a.slice(Math.max(0,start-36),start).join(''),
        a.slice(start,a.length-end).join('')||'（削除）',
        a.slice(a.length-end,a.length-end+36).join('')+(end>36?'…':''),
    ];
}
