'use client';
import {useMemo,useState,useEffect} from 'react';
import Image from 'next/image';
import {sanitizeRichHtml} from '@/lib/sanitizeRichHtml.mjs';
import {labels,stable} from '@/lib/direct/fields.mjs';
import {bulk,excerpt,reviewRows} from '@/lib/direct/review.mjs';
import styles from './DirectSync.module.scss';

function display(value){
    if(value==null||value==='') return '未設定';
    if(Array.isArray(value)) return value.map(display).join('、')||'なし';
    if(typeof value==='boolean') return value?'オン':'オフ';
    if(typeof value==='object') return Object.entries(value).map(([k,v])=>(labels[k]||k)+'　'+display(v)).join('\n');
    return value==='correct'?'正解':value==='incorrect'?'不正解':String(value);
}

function TextDiff({value,other}){
    const render=source=>{
        const template=document.createElement('template');
        template.innerHTML=sanitizeRichHtml(display(source)).replace(/<img\b[^>]*>/gi,'［画像］').replace(/<br\s*\/?>|<\/p>/gi,'\n');
        return template.content.textContent;
    };
    const a=render(value),b=render(other);
    const [before,diff,after]=excerpt(a,b);
    return <>
        {a===b?<span>書式・構造に違いがあります</span>:<span>{before}<mark>{diff}</mark>{after}</span>}
        <details><summary>全文を表示</summary>
            <div className="richTextContent" dangerouslySetInnerHTML={{__html:sanitizeRichHtml(display(value))
                .replace(/<img\b[^>]*>/gi,'［画像］').replace(/<\/?a\b[^>]*>/gi,'')}}/>
        </details>
    </>;
}
function Picture({src}){
    const [url,setUrl]=useState('');
    useEffect(()=>{
        if(!(src instanceof Blob)) return;
        const value=URL.createObjectURL(src);
        const frame=requestAnimationFrame(()=>setUrl(value));
        return ()=>{cancelAnimationFrame(frame);URL.revokeObjectURL(value);};
    },[src]);
    if(src instanceof Blob) return url?<Image unoptimized width={220} height={180} alt="比較する画像" src={url}/>:null;
    return typeof src==='string' && src.startsWith('data:image/')?
        <Image unoptimized width={220} height={180} alt="比較する画像" src={src}/>:<span>プレビューなし</span>;
}
function Difference({entry,row,side}){
    const here=side==='local'?row.here:row.there;
    const other=side==='local'?row.there:row.here;
    if(row.type==='pdfs')return <p>{JSON.parse(row.key)[1].split('::').slice(2).join('::')}<br/>
        {(here.size/1048576).toFixed(2)} MiB　識別番号 {(side==='local'?entry.local.hashes:entry.msg.hashes)[row.key].slice(0,10)}</p>;
    if(row.type==='images')return <Picture src={here}/>;
    if(row.type==='exam')return <TextDiff value={here.name} other={other.name}/>;
    if(row.type==='session')return Object.keys({...here,...other}).filter(k=>stable(here[k])!==stable(other[k])).map(k=>
        <p key={k}>{k==='timestamp'?new Date(here[k]).toLocaleString('ja-JP'):(labels[k]||k)+'　'+display(here[k])}</p>);
    return row.fields.map(field=>{
        const a=here[field], b=other[field];
        if(field==='images')return <div key={field}>
            {!a?.length && '画像なし'}
            {a?.map((image,index)=>{
                const id=image.path?.replace(/^local-image:\/\//,'');
                const src=(side==='remote' && entry.plan.incoming.get(JSON.stringify(['images',id])))||entry.data.images[id]||image.path;
                const alt=b?.[index];
                if(stable(image)===stable(alt))return null;
                return <div key={index}>図 {index+1}
                    <Picture src={src}/>
                    {image.legend!==alt?.legend && <TextDiff value={image.legend} other={alt?.legend}/>}
                    {stable(image.legendLayout)!==stable(alt?.legendLayout) && <p>{display(image.legendLayout)}</p>}
                </div>;
            })}
        </div>;
        if(field==='options')return <div key={field}>{Object.keys({...a,...b}).filter(k=>a?.[k]!==b?.[k]).map(k=>
            <div key={k}>{k}　<TextDiff value={a?.[k]} other={b?.[k]}/></div>)}</div>;
        if(['question','explanation'].includes(field)) return <TextDiff key={field} value={a} other={b}/>;
        return <div key={field}>{labels[field]||field}　{display(a)}</div>;
    });
}

export default function DirectReview({entry,choices,setChoices,localName,remoteName,busy,onApply}){
    const rows=useMemo(()=>reviewRows(entry),[entry]);
    const [filters,setFilters]=useState({exam:'',year:'',label:''});
    const [pending,setPending]=useState(true);
    const [undo,setUndo]=useState(null);
    const [page,setPage]=useState(0);
    const {plan,msg,data}=entry;
    const remaining=rows.filter(row=>!choices[row.id]).length;
    const filtered=rows.filter(row=>Object.entries(filters).every(([key,v])=>!v||v===row[key])
        &&(!pending||!choices[row.id]));
    const unresolved=filtered.filter(row=>!choices[row.id]);
    const pages=Math.max(1,Math.ceil(filtered.length/8));
    const index=Math.min(page,pages-1);
    const names={local:localName,remote:remoteName};
    const sides=['local','remote'];
    const totals=useMemo(()=>{
        const counts=new Map();
        for(const item of plan.items) if(item.side) counts.set(item.field,(counts.get(item.field)||0)+1);
        return counts;
    },[plan]);
    const outgoing=useMemo(()=>msg.replyTo?0:Object.keys(entry.local.hashes).filter(key=>
        !plan.incoming.has(key) && entry.local.hashes[key]!==msg.hashes[key]).length,[entry,msg,plan]);
    function chooseAll(side){
        if(!window.confirm('絞り込み中の未選択 '+unresolved.length+' 件に「'+names[side]+'」を採用しますか？'))return;
        setUndo({ids:unresolved.map(r=>r.id),side});
        setChoices(bulk(unresolved,choices,side));
    }
    function rollback(){
        const next={...choices};
        for(const id of undo.ids)if(next[id]===undo.side) delete next[id];
        setChoices(next);setUndo(null);
    }
    return <section className={styles.review}>
        <strong>相手 {remoteName} ／ {msg.replyTo?'返信':'依頼'} {plan.incoming.size}件 ／ 競合 {rows.length}件</strong>
        <p>変更 {plan.items.length}項目　自動統合 {plan.items.length-rows.length}項目　未選択 {remaining}件</p>
        {totals.size>0 && <details><summary>自動統合の内訳</summary>
            {[...totals].map(([k,count])=><div key={k}>{labels[k]||k}　{count}件</div>)}
        </details>}
        {outgoing>0 && <p>このほか、相手にないデータやこの端末だけで更新されたデータ {outgoing}件を返信します。</p>}
        {plan.repairs>0 && <p>読み込みサイズが一致しない画像・PDF {plan.repairs}件を送信元のデータで置き換えます。送信元で正しく表示できることを確認してから反映してください。</p>}
        {plan.restored>plan.repairs && <p>端末にないデータ {plan.restored-plan.repairs}件が再登録されます。</p>}
        {rows.length>0 && <fieldset disabled={busy}>
            <div className={styles.filters}>
                {Object.entries({exam:'試験',year:'年度',label:'項目'}).map(([key,label])=>
                    <label key={key}>{label}
                        <select value={filters[key]} onChange={e=>{setFilters({...filters,[key]:e.target.value});setPage(0);}}>
                            <option value="">すべて</option>
                            {[...new Set(rows.map(r=>r[key]).filter(Boolean))].sort().map(v=>
                                <option key={v} value={v}>{key==='exam'?data.exams[v]?.name||v:v}</option>)}
                        </select>
                    </label>)}
            </div>
            <label><input type="checkbox" checked={pending} onChange={e=>{setPending(e.target.checked);setPage(0);}}/> 未選択だけ表示</label>
            {sides.map(side=><button type="button" key={side} disabled={!unresolved.length} onClick={()=>chooseAll(side)}>
                未選択{unresolved.length}件に{names[side]}を採用</button>)}
            {undo && <button type="button" onClick={rollback}>直前の一括選択を取り消す</button>}
            {!filtered.length && <p>該当する競合はありません。表示条件を変更すると選択済みの内容も確認できます。</p>}
            {filtered.slice(index*8,index*8+8).map(row=><article key={row.id}>
                <h3>{row.title}　{row.label}</h3>
                {row.unknown && <small>前回の比較情報なし</small>}
                <div className={styles.compare}>{sides.map(side=><div key={side} data-selected={choices[row.id]===side}>
                    <label><input type="radio" name={row.id} checked={choices[row.id]===side}
                        onChange={()=>setChoices({...choices,[row.id]:side})}/>
                        {side==='local'?'この端末':'相手'}（{names[side]}）</label>
                    <Difference entry={entry} row={row} side={side}/>
                </div>)}</div>
            </article>)}
            {pages>1 && <div>
                <button type="button" disabled={!index} onClick={()=>setPage(index-1)}>前へ</button>
                {index+1} / {pages}
                <button type="button" disabled={index===pages-1} onClick={()=>setPage(index+1)}>次へ</button>
            </div>}
            <p>この端末を採用 {rows.filter(r=>choices[r.id]==='local').length}件 ／ 相手を採用 {rows.filter(r=>choices[r.id]==='remote').length}件</p>
        </fieldset>}
        <p>{msg.replyTo?'この端末に返信を反映します。':'この端末に反映し、相手にないデータも返信に含めます。'}</p>
        <button type="button" disabled={busy||remaining>0} onClick={onApply}>{msg.replyTo?'反映して完了':'反映して返信を作成'}</button>
    </section>;
}
