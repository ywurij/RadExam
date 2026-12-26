'use client';

import {useState,useEffect,useRef} from 'react';
import { textFile, textLimit } from '@/lib/direct/share.mjs';
import Image from 'next/image';
import {QRCodeSVG} from 'qrcode.react';
import {isMobileTarget} from '@/lib/appTarget';
import {request,preview,applyPreview,peers,device} from '@/lib/direct/service';
import {connection,photograph} from '@/lib/direct/rtc.mjs';
import styles from './DirectSync.module.scss';

const labels={exam:'試験',question:'問題',progress:'演習履歴',images:'画像',session:'中断履歴'};
function describe(value){
    if(typeof value==='string')return '画像 '+value.length+' 文字';
    return JSON.stringify(value,null,2);
}
function Conflict({item,entry,choose,choice}){
    const [kind,...parts]=JSON.parse(item);
    return <fieldset>
        <legend>{labels[kind]}　{parts.join(' / ')}</legend>
        {['local','remote'].map(side=>{
            const value=side==='local'?entry.local.values[item]:entry.plan.incoming.get(item);
            return <label key={side}>
                <input type="radio" checked={choice===side} onChange={()=>choose(side)}/>
                {side==='local'?'この端末':'相手の端末'}
                {kind==='images' ? <Image unoptimized width={320} height={320} alt="画像の比較" src={value}/> : <pre>{describe(value)}</pre>}
            </label>;
        })}
    </fieldset>;
}
function Download({file,report}){
    const anchor=useRef(null);
    const [shared,setShared]=useState(null);
    const [hint,setHint]=useState('共有の準備中…');
    const native=Boolean(window.radexamDirect?.share);
    useEffect(()=>{
        if(native) return;
        let active=true;
        async function prepare(){
            if(!navigator.share || !navigator.canShare) throw Error('この環境では保存してから共有してください。');
            // Android can report canShare=true before checking extension and MIME at share time.
            if(file.size>textLimit) throw Error('32 MiBを超えるため保存してから共有してください。');
            const text=await textFile(file);
            if(!active) return;
            if(!navigator.canShare({files:[text]})) throw Error('この環境では保存してから共有してください。');
            setShared(text);
            setHint('共有用の暗号化テキストを準備しました。受信側の「直接同期」で読み込んでください。');
        }
        prepare().catch(e=>{if(active)setHint(e.message);});
        return ()=>{active=false;};
    },[file,native]);
    useEffect(()=>{
        const href=URL.createObjectURL(file);
        anchor.current.href=href;
        return ()=>URL.revokeObjectURL(href);
    },[file]);
    return <div>
        <p>{file.name}（{Math.ceil(file.size/1024)} KB）</p>
        {!native && shared && <p>共有用　{shared.name}（{Math.ceil(shared.size/1024)} KB）</p>}
        {!native && <p role="status">{hint}</p>}
        <button type="button" disabled={!native && !shared} onClick={async()=>{
            const activated=navigator.userActivation?.isActive;
            try{
                if(window.radexamDirect?.share){
                    await window.radexamDirect.share(file.name,await file.arrayBuffer());
                    report('共有メニューでAirDropを選択してください。表示されない場合は保存してFinderから共有してください。');
                    return;
                }
                await navigator.share({files:[shared]});
                setHint('共有操作が終わりました。相手の端末で受信を確認してください。');
            }catch(e){
                const message=e.name==='AbortError'?'共有をキャンセルしました。':
                    '共有できませんでした（'+e.name+'）。保存後にファイルアプリから送ってください。';
                if(native)report(message);
                else if(e.name==='NotAllowedError'){
                    const gesture=activated===false?'タップ未検出':activated?'タップ検出済み':'タップ状態不明';
                    setHint('共有が拒否されました（NotAllowedError、'+gesture+'）。保存してファイルアプリから共有できます。');
                }else setHint(message);
            }
        }}>{window.radexamDirect?.share?'共有する（AirDropなど）':'共有する'}</button>
        <a download={file.name} ref={anchor}>保存する</a>
    </div>;
}
export default function DirectSync(){
    const link=useRef(null);
    const [mode,setMode]=useState('qr');
    const [busy,setBusy]=useState(false);
    const [notice,setNotice]=useState('');
    const [addresses,setAddresses]=useState([]);
    const [ip,setIp]=useState('');
    const [known,setKnown]=useState([]);
    const [self,setSelf]=useState('');
    const [target,setTarget]=useState('');
    const [password,setPassword]=useState('');
    const [code,setCode]=useState('');
    const [ready,setReady]=useState(false);
    const [output,setOutput]=useState(null);
    const [entry,setEntry]=useState(null);
    const [choices,setChoices]=useState({});
    const [sent,setSent]=useState(false);
    useEffect(()=>{
        peers().then(list=>{setKnown(list);setSelf(device().slice(0,8));}).catch(e=>setNotice(e.message));
        window.radexamDirect?.signal('list').then(list=>{
            setAddresses(list);setIp(list[0]||'');
        }).catch(e=>setNotice(e.message));
        const end=()=>link.current?.close();
        window.addEventListener('pagehide',end);
        return ()=>{end();window.removeEventListener('pagehide',end);};
    },[]);
    function reset(){
        link.current?.close();link.current=null;
        setReady(false);setCode('');setNotice('');setEntry(null);setOutput(null);
        setPassword('');setChoices({});setSent(false);
    }
    async function run(fn){
        setBusy(true);
        setNotice('処理中…');
        try{await fn();}catch(e){setNotice(e.message);}
        finally{setBusy(false);}
    }
    async function receive(blob,key){
        setBusy(true);setNotice('受信内容を確認中…');
        try{
            const next=await preview(blob,key);
            setEntry(next);setChoices({});setOutput(null);setNotice('内容を確認して反映してください。');
        }finally{setBusy(false);}
    }
    async function connect(photo){
        reset();
        const rtc=connection({receive,status:setNotice,ready:()=>{setReady(true);setCode('');},
            fail:e=>{setReady(false);setCode('');setNotice(e.message);}});
        link.current=rtc;
        try{
            setNotice('接続準備中…');
            const result=photo?await rtc.join(await photograph(photo)):await rtc.host(ip);
            setCode(result);
            setNotice(photo?'接続後、新しいタブを閉じて戻ってください。':'3分以内に自分の端末だけで読み取ってください。');
        }catch(e){rtc.close();throw e;}
    }
    async function deliver(blob,reply){
        if(mode==='qr'){
            await link.current.send(blob);
            if(!blob){
                setNotice('同期が完了しました。');setReady(false);
            }else setNotice(reply?'返信しました。PCで反映してください。':'送信しました。相手の端末で反映してください。');
            setSent(true);
        }else if(blob){
            setOutput(new File([blob],'RadExam-'+(reply?'reply':'request')+'-'+Date.now()+'.radexamsync',{type:'application/octet-stream'}));
            setNotice(reply?'反映済みです。返信ファイルを相手に渡してください。':'依頼を相手に渡し、返信を下から読み込んでください。');
        }else setNotice('同期が完了しました。');
    }
    const fileMode=mode==='file';
    const destination=<label>送信先
        <select value={target} onChange={e=>setTarget(e.target.value)}>
            <option value="">初回・全件</option>
            {known.map(id=><option key={id} value={id}>差分　{id.slice(0,8)}</option>)}
        </select>
    </label>;
    return <section className={styles.box}>
        <h2>直接同期 <small>ベータ</small></h2>
        <p>問題・画像・正解・解説・演習履歴・中断履歴を双方向で共有します。元のPDFは含みません。削除は伝わらず、相手に残った項目が復元されることがあります。</p>
        <p>この端末のID　{self} ／ 送信上限 256 MiB</p>
        <p>最初に両端末でバックアップを保存し、同期中は編集やクラウド同期を控えてください。</p>
        <div>{[['qr','同じLANでQR接続'],['file','ファイル共有']].map(([id,name])=>
            <button key={id} type="button" disabled={busy||id===mode} aria-pressed={mode===id}
                onClick={()=>{reset();setMode(id);}}>{name}</button>)}</div>
        <fieldset disabled={busy}>
        {!entry && (fileMode ? <>
            <p>両端末で同じパスワードを入力します。送信元だけで依頼を作成し、受信側で反映後に返信を送り返してください。新しい依頼を作ると前の返信は無効になります。</p>
            <label>同期パスワード（12文字以上）
                <input type="password" autoComplete="off" value={password} onChange={e=>setPassword(e.target.value)}/>
            </label>
            {destination}
            <button type="button" disabled={password.length<12} onClick={()=>run(async()=>{
                setOutput(null);await deliver(await request(target,password),false);
            })}>依頼ファイルを作成</button>
            {output && <Download key={output.name} file={output} report={setNotice}/>}
            <p>ファイル選択は受信用です。依頼は相手の端末で、返信は依頼を作った端末で読み込みます。</p>
            <label>依頼・返信ファイルを読み込む
                <input type="file" disabled={password.length<12} onChange={e=>{
                    const input=e.target,file=input.files[0];
                    if(file)run(()=>receive(file,password).finally(()=>{input.value='';}));
                }}/>
            </label>
        </> : <>
            {!ready && !code && (isMobileTarget ? <label>PCのQR全体を中央に撮影
                <input type="file" accept="image/*" capture="environment" onChange={e=>{
                    const input=e.target,file=input.files[0];
                    if(file)run(()=>connect(file).finally(()=>{input.value='';}));
                }}/>
            </label> : <>
                <p>信頼できるLANでデスクトップアプリを開き、モバイル版の直接同期から撮影してください。</p>
                {addresses.length>0 ? <><select aria-label="PCのIP" value={ip} onChange={e=>setIp(e.target.value)}>
                    {addresses.map(value=><option key={value}>{value}</option>)}
                </select>
                <button type="button" onClick={()=>run(()=>connect())}>QRコードを表示</button></>:
                <p>利用できるLANがありません。ファイル共有も利用できます。</p>}
            </>)}
            {code && (isMobileTarget?<a href={code} target="_blank" rel="noopener noreferrer">接続する（{new URL(code).hostname}）</a>:
                <QRCodeSVG value={code} size={440} marginSize={5} level="Q"/>)}
            {ready && !sent && !isMobileTarget && <>{destination}
                <button type="button" onClick={()=>run(async()=>deliver(await request(target,link.current.key),false))}>接続先に送信</button>
            </>}
        </>)}
        </fieldset>
        <p role="status">{notice}</p>
        {entry && <>
            <strong>相手 {entry.msg.from.slice(0,8)} ／ {entry.msg.replyTo?'返信':'依頼'} {entry.plan.incoming.size}件 ／ 競合 {entry.plan.conflicts.length}件</strong>
            <p>{entry.msg.replyTo?'返信内容を取り込みます。':'反映すると、この端末のデータも返信に含まれます。相手を確認してください。'}</p>
            {entry.plan.conflicts.map(k=><Conflict key={k} item={k} entry={entry} choice={choices[k]}
                choose={side=>setChoices({...choices,[k]:side})}/>)}
            <button type="button" disabled={busy||entry.plan.conflicts.some(k=>!choices[k])} onClick={()=>run(async()=>{
                const reply=await applyPreview(entry,choices);
                setEntry(null);setKnown(await peers());
                if(!reply)setTarget(entry.msg.from);
                await deliver(reply,true);
            })}>{entry.msg.replyTo?'反映して完了':'反映して返信を作成'}</button>
        </>}
        <button type="button" disabled={busy} onClick={reset}>閉じてリセット</button>
    </section>;
}
