'use client';

import {useState,useEffect,useRef,useEffectEvent} from 'react';
import { textFile, textLimit } from '@/lib/direct/share.mjs';
import {inspectDirectMedia,inspectDirectRecords} from '@/lib/localDb';
import DirectScanner from './DirectScanner';
import DirectReview from './DirectReview';
import {QRCodeSVG} from 'qrcode.react';
import {isMobileTarget} from '@/lib/appTarget';
import {canApply} from "@/lib/direct/trust.mjs";
import {signingKeys,trusted,allowAuto,request,preview,applyPreview,peers,identity,rename,cleanName,confirmTransfer} from '@/lib/direct/service';
import {fileRecovery,syncStep} from '@/lib/direct/guidance.mjs';
import {describeCounts} from '@/lib/direct/history.mjs';
import {retryCache} from '@/lib/direct/bulk.mjs';
import {connection,postAnswer} from '@/lib/direct/rtc.mjs';
import styles from './DirectSync.module.scss';

function InventoryCheck({disabled,records=false,onChecking}){
    const [result,setResult]=useState(null);
    const [message,setMessage]=useState('');
    const [checking,setChecking]=useState(false);
    const active=useRef(null);
    useEffect(()=>()=>active.current?.abort(),[]);
    async function check(verify){
        const controller=new AbortController();
        active.current=controller;
        onChecking(true);
        setChecking(true);
        setResult(null);
        setMessage('この端末の保存状況を確認中…');
        try{
            const data=await (records?inspectDirectRecords:inspectDirectMedia)({
                verify,signal:controller.signal,
                progress:(type,n,total)=>setMessage(type+'を確認中 '+n+' / '+total+'件'),
            });
            if(controller.signal.aborted) return;
            if(records){
                setResult(data);
                setMessage('照合が完了しました。両端末の件数とコードを比較してください。');
                return;
            }
            const missing=data.images.issues.length+data.pdfs.issues.length;
            setResult(data);
            setMessage(!data.images.total&&!data.pdfs.total?'対象の画像・PDFがありません。':
                missing?'要確認 '+missing+'件':'不足はありません。');
        }catch{
            if(controller.signal.aborted) return;
            setMessage('問題データを読み取れませんでした。再起動してお試しください。');
        }finally{
            active.current=null;
            if(controller.signal.aborted) setMessage('確認を中止しました。');
            setChecking(false);
            onChecking(false);
        }
    }
    return <details className={styles.history}>
        <summary>{records?'問題・演習状況の照合':'画像・巻末図PDFの保存状況'}</summary>
        {records?<small>問題には正解・解説・画像の参照先を含みます。お気に入りや正誤は演習状況に含みます。画像・PDF本体は別途確認してください。</small>:
        <small>この端末の問題が参照するファイルを重複なしで数えます。内容も確認する場合は両端末で照合コードを作成し、種類ごとに比較してください。ファイルの保存キーと全データを端末内で読み取ります。</small>}
        <div>{!records && <button type="button" disabled={disabled||checking} onClick={()=>check(false)}>この端末を確認</button>}
            <button type="button" disabled={disabled||checking} onClick={()=>check(true)}>{records?'問題・演習の照合コードを作成':'照合コードを作成'}</button>
            {checking && <button type="button" onClick={()=>active.current?.abort()}>確認を中止</button>}
        </div>
        <strong role="status">{message}</strong>
        {result && records && [['exam','試験情報'],['question','問題'],['progress','演習状況'],['session','中断履歴']].map(([key,title])=>
            <section key={key}>
                <strong>{title}　{result[key].total}件</strong>
                {result[key].code && <div>照合コード　<code>{result[key].code}</code></div>}
            </section>)}
        {result && !records && [['images','問題画像'],['pdfs','巻末図PDF']].map(([key,title])=>{
            const {total,bytes,issues}=result[key];
            return <section key={key}>
                <strong>{title}　{total-issues.length} / {total}件</strong>
                <div>確認できた容量　{bytes.toLocaleString('ja-JP')} バイト</div>
                {result[key].code && <div>照合コード　<code>{result[key].code}</code></div>}
                {!!issues.length && <>
                    <ol>{issues.map(({location,reason},i)=><li key={i}>{location}（{reason}）</li>)}</ol>
                    <small>各ファイルの参照先を1問ずつ表示しています。{key==='pdfs'?'未保存の場合は元PDFのあるPCと同期し、再確認してください。':'画像を表示できる端末でバックアップを保存してください。'}</small>
                </>}
            </section>;
        })}
    </details>;
}

function InventoryChecks({disabled}){
    const [checking,setChecking]=useState(false);
    return <>
        <InventoryCheck records disabled={disabled||checking} onChecking={setChecking}/>
        <InventoryCheck disabled={disabled||checking} onChecking={setChecking}/>
    </>;
}

function endpoint(peer){
    return (peer.alias||peer.name||'未命名')+'（'+peer.id.slice(0,8)+'）';
}
function NameForm({peer,save,local=false}){
    const [name,setName]=useState(peer.alias||peer.name||'');
    return <div>
        <label>{local?'この端末の名前':'この端末での表示名　'+endpoint(peer)}
            <input type="text" maxLength={36} value={name} placeholder={local?'例　勉強用Mac':'相手の名前を使用'}
                onChange={e=>setName(e.target.value)}/>
        </label>
        <button type="button" disabled={local&&!cleanName(name)} onClick={()=>save(peer.id,name)}>名前を保存</button>
    </div>;
}
function Download({file,report}){
    const anchor=useRef(null);
    const [shared,setShared]=useState(null);
    const [hint,setHint]=useState('共有の準備中…');
    const native=Boolean(window.radexamDirect?.share);
    const saveOnly=native && file.size>256*1024*1024;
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
        {saveOnly?<p>256 MiBを超えるため「保存する」で保存し、FinderからAirDropで送信してください。受信側では「依頼・返信ファイルを読み込む」から選びます。</p>:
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
        }}>{window.radexamDirect?.share?'共有する（AirDropなど）':'共有する'}</button>}
        <a download={file.name} ref={anchor}>保存する</a>
    </div>;
}
export default function DirectSync(){
    const link=useRef(null);
    const [cache]=useState(retryCache);
    const verified=useRef(null);
    const [completed,setCompleted]=useState(false);
    const [manual,setManual]=useState(false);
    const [tryOpen,setTryOpen]=useState(true);
    const [auto,setAuto]=useState(false);
    const [mode,setMode]=useState('qr');
    const [busy,setBusy]=useState(false);
    const [notice,setNotice]=useState('');
    const [addresses,setAddresses]=useState([]);
    const [ip,setIp]=useState('');
    const [known,setKnown]=useState([]);
    const [self,setSelf]=useState(null);
    const [peer,setPeer]=useState(null);
    const receipt=useRef(null);
    const [target,setTarget]=useState('');
    const [password,setPassword]=useState('');
    const [reveal,setReveal]=useState(false);
    useEffect(()=>{
        const hide=()=>setReveal(false);
        window.addEventListener('blur',hide);
        document.addEventListener('visibilitychange',hide);
        return ()=>{
            window.removeEventListener('blur',hide);
            document.removeEventListener('visibilitychange',hide);
        };
    },[]);
    const [code,setCode]=useState('');
    const [ready,setReady]=useState(false);
    const [output,setOutput]=useState(null);
    const [entry,setEntry]=useState(null);
    const [choices,setChoices]=useState({});
    const [incoming,setIncoming]=useState(null);
    const [recovery,setRecovery]=useState(null);
    const [waiting,setWaiting]=useState(false);
    const [sent,setSent]=useState(false);
    useEffect(()=>{
        if(isMobileTarget && location.hash.startsWith('#receive-')){
            const token=location.hash.slice(9);
            history.replaceState(history.state,'',location.pathname+location.search);
            const channel=new MessageChannel();
            const finish=file=>{
                channel.port1.close();
                setMode('file');
                setIncoming(file);
                setNotice(file?'共有ファイルを受け取りました。':'受信できませんでした。同期ファイルを手動で選択してください。');
                document.getElementById('direct-sync')?.scrollIntoView();
            };
            const timer=setTimeout(()=>finish(null),5000);
            channel.port1.onmessage=e=>{clearTimeout(timer);finish(e.data);};
            navigator.serviceWorker.controller?.postMessage({takeSync:token},[channel.port2]);
        }
        peers().then(list=>{setKnown(list);setSelf(identity());}).catch(e=>setNotice(e.message));
        window.radexamDirect?.signal('list').then(list=>{
            setAddresses(list);setIp(list[0]||'');
        }).catch(e=>setNotice(e.message));
        const end=()=>{link.current?.close();link.current=null;cache.clear();};
        window.addEventListener('pagehide',end);
        return ()=>{end();window.removeEventListener('pagehide',end);};
    },[cache]);
    const openInboxFile=useEffectEvent(bytes=>run(()=>receive(new Blob([bytes]),password,null,waiting)));
    useEffect(()=>{
        if(!waiting || busy || entry) return;
        let stopped=false,timer;
        async function poll(){
            try{
                const bytes=await window.radexamDirect.inbox('poll');
                if(stopped) return;
                if(!bytes){timer=setTimeout(poll,1200);return;}
                setWaiting(false);
                await openInboxFile(bytes);
            }catch(e){
                if(!stopped){setWaiting(false);setNotice(e.message);}
            }
        }
        timer=setTimeout(poll,1000);
        return ()=>{stopped=true;clearTimeout(timer);};
    },[waiting,busy,entry,password]);
    useEffect(()=>{
        if(!(busy||ready||code||waiting||entry||output||incoming)) return;
        document.documentElement.dataset.directSync='active';
        return ()=>{delete document.documentElement.dataset.directSync;};
    },[busy,ready,code,waiting,entry,output,incoming]);
    function reset(keepImages=false){
        setRecovery(null);
        if(keepImages!==true) cache.clear();
        setWaiting(false);setIncoming(null);verified.current=null;setAuto(false);setCompleted(false);
        link.current?.close();link.current=null;setPeer(null);receipt.current=null;
        setReady(false);setCode('');setNotice('');setEntry(null);setOutput(null);
        setReveal(false);setPassword('');setChoices({});setSent(false);setTarget('');
    }
    async function run(fn){
        setReveal(false);setBusy(true);
        setRecovery(null);
        setNotice('処理中…');
        try{await fn();}catch(e){setNotice(e.message);}
        finally{setBusy(false);}
    }
    async function commit(next,selected){
        const reply=await applyPreview(next,selected,(revised,kept)=>{
            setEntry({...revised,revision:(next.revision||0)+1});
            setChoices(kept);
        });
        if(reply) receipt.current=next.msg.id;
        setEntry(null);setKnown(await peers());
        if(!reply)setTarget(next.msg.from);
        await deliver(reply,true);
    }
    async function receive(blob,key,connected,kind){
        setWaiting(false);setCompleted(false);
        setBusy(true);setNotice('受信内容を確認中…');
        try{
            let next;
            try{
                next=await preview(blob,key,connected,setNotice);
            }catch(error){
                if(!connected){
                    const help=fileRecovery(error.message);
                    if(help){
                        setRecovery({...help,file:help.retry?blob:null,kind});
                        if(help.retry) throw Error('同期パスワードが異なるか、ファイルが破損しています。');
                    }
                }
                throw error;
            }
            if(connected){
                if(connected!==verified.current?.id || !!next.msg.replyTo===isMobileTarget) throw Error('同期相手または送信方向が一致しません。');
                if(canApply(next,verified.current.automatic,isMobileTarget)){
                    setNotice('変更を自動で反映しています…');
                    try{await commit(next,{});}catch(error){
                        setNotice(error.message);
                        if(!error.rechecked) throw error;
                    }
                    return;
                }
            }
            if(kind && Boolean(next.msg.replyTo)!==(kind==='reply')) throw Error('依頼・返信の種類が違います。');
            setCompleted(false);setIncoming(null);
            setEntry(next);setChoices({});setOutput(null);setNotice('内容を確認して反映してください。');
        }finally{setBusy(false);}
    }
    async function saveName(id,value){
        await rename(id,value);
        setSelf(identity());setKnown(await peers());setNotice('表示名を保存しました。');
    }
    async function connect(scanned,scanner){
        reset(true);
        if(document.documentElement.dataset.cloudSync) throw Error('クラウド同期の確認が終わってから接続してください。');
        const keys=await signingKeys().catch(()=>null);
        const rtc=connection({
            cache,keys,trusted:other=>!manual && trusted(other),
            receive,status:setNotice,self:identity(),
            ready:other=>{
                if(link.current!==rtc) return;
                verified.current=other;
                setAuto(other.automatic);
                if(!other.automatic && known.some(p=>p.id===other.id && p.automatic)){
                    setNotice('今回は手動同期です。両端末の許可と同期履歴を確認してください。');
                }
                if(other.automatic){
                    setNotice('登録済みの端末を確認しました。差分を同期しています…');
                    if(!isMobileTarget) run(async()=>{
                        try{
                            const blob=await request(other.id,rtc.key,other.id,true,other.bulk,setNotice,other.appendix);
                            if(link.current===rtc) await deliver(blob,false);
                        }catch(error){
                            rtc.close();setReady(false);setCode('');throw error;
                        }
                    });
                }
                setPeer({...other,name:cleanName(other.name)});
                setTarget(known.some(p=>p.id===other.id && p.paired)?other.id:'');
                setReady(true);setCode('');
            },
            confirmed:async other=>{
                const id=receipt.current;
                if(id) await confirmTransfer(other.id,id);
                setKnown(await peers());
                setReady(false);setCompleted(true);
            },
            fail:e=>{if(link.current!==rtc)return;setEntry(null);setReady(false);setCode('');setNotice(e.message+'　この画面のままQRを再表示して再接続すると、検証済みの画像を含むデータを最大10分間再利用できます。');}
        });
        link.current=rtc;
        try{
            setNotice('接続準備中…');
            const result=scanned?await rtc.join(scanned):await rtc.host(ip);
            if(link.current!==rtc || !result) return;
            const appleMobile=/iPad|iPhone|iPod/.test(navigator.userAgent) ||
                (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints>1);
            if(scanned && tryOpen && scanner){
                try{
                    if(!scanner.popup.closed && scanner.popup.document===scanner.doc){
                        scanner.popup.location.replace(result);
                        scanner.navigated=true;
                        setCode(result);
                        setNotice('接続中です。読み取り画面が残った場合は閉じて戻ってください。');
                        return;
                    }
                }catch{/* Continue with the normal in-page fallback. */}
            }
            if(scanned && tryOpen && appleMobile){
                const posted=await postAnswer(result);
                if(link.current!==rtc || verified.current) return;
                if(posted){
                    setNotice('接続応答を送信しました。PCの確認を待っています。');
                    setCode(result);
                    return;
                }
            }
            setCode(result);
            if(scanned && tryOpen){
                // Never replace the PWA document holding the live RTCPeerConnection.
                try{window.open(result,'_blank','noopener,noreferrer');}catch{/* manual link below */}
            }
            if(scanned && tryOpen && appleMobile){
                setNotice('自動で開かない場合は「接続する」を1回押し、同期画面に戻ってください。登録済みならその後は自動で同期します。');
                return;
            }
            setNotice(scanned?'接続が進まない場合は「接続する」を押してください。タブが残った場合は閉じて戻ってください。':'3分以内に自分の端末だけで読み取ってください。');
        }catch(e){rtc.close();throw e;}
    }
    async function deliver(blob,reply){
        if(mode==='qr'){
            await link.current.send(blob);
            if(!blob){
                setNotice('同期が完了しました。');setReady(false);setCompleted(true);
            }else if(verified.current?.automatic) setNotice('相手の処理を待っています。確認画面が表示された端末では内容を確認してください。');
            else setNotice(reply?'返信しました。PCで反映してください。':'送信しました。相手の端末で反映してください。');
            setSent(true);
        }else if(blob){
            setOutput(new File([blob],'RadExam-'+(reply?'reply':'request')+'-'+Date.now()+'.radexamsync',{type:'application/octet-stream'}));
            setNotice(reply?'反映済みです。返信ファイルを相手に渡してください。':'依頼を相手に渡し、返信を下から読み込んでください。');
        }else {setCompleted(true);setNotice('同期が完了しました。');}
    }
    const fileMode=mode==='file';
    const [step,guide]=syncStep({file:fileMode,mobile:isMobileTarget,review:entry,complete:completed,
        waiting,output,incoming,code,ready,automatic:auto,sent});
    const candidates=known.filter(p=>p.paired && (fileMode||p.id===peer?.id))
        .map(p=>!fileMode && peer?.name?{...p,name:peer.name}:p);
    const displayPeer=p=>endpoint({...p,alias:known.find(k=>k.id===p.id)?.alias});
    const destination=<label>送信先
        <select value={target} onChange={e=>setTarget(e.target.value)}>
            <option value="">初回・全件</option>
             {candidates.map(p=><option key={p.id} value={p.id}>
                差分　{endpoint(p)}　{p.time?'最終同期 '+new Date(p.time).toLocaleString('ja-JP'):'旧履歴・初回は再比較'}
            </option>)}
        </select>
    </label>;
    async function permission(id,key){
        await allowAuto(id,key);
        setKnown(await peers());
        setNotice(key?'この端末で許可しました。相手側でも許可すると次回から自動同期します。':'自動同期を解除しました。');
    }
    return <section id="direct-sync" className={styles.box}>
        <h2>直接同期</h2>
        <small>自分の端末同士で使用してください。核医学の巻末図が参照するPDFも同期します。初回はバックアップを保存し、同期中は編集やクラウド同期を控えてください。</small>
        {known.some(p=>p.time||p.unconfirmed) && <details className={styles.history}>
            <summary>最終同期　{known.find(p=>p.time) ? new Date(known.find(p=>p.time).time).toLocaleString('ja-JP') : '完了未確認'}　／　同期履歴</summary>
            <small>各端末の直近10回分。件数は送受信した項目数です。画像・PDFの容量は元データの合計です。QRの所要時間は依頼作成から返信の反映までです。</small>
            {known.filter(p=>p.time||p.unconfirmed).map(p=><section key={p.id}>
                <strong>{endpoint(p)}</strong>
                <p>{p.automatic?'この端末で自動同期を許可済み':'手動確認'}　{p.time && new Date(p.time).toLocaleString('ja-JP')}</p>
                {p.unconfirmed && <p className={styles.pending}>{new Date(p.unconfirmed.time).toLocaleString('ja-JP')}　{p.unconfirmed.via}・返信作成済み（相手の反映は未確認）</p>}
                {!!p.history?.length && <ol>{p.history.map((item,i)=><li key={item.time+'-'+i}>
                    <time>{new Date(item.time).toLocaleString('ja-JP')}</time>
                    <span>{item.via}　送信 {item.sent??'—'}件 ／ 受信 {item.received}件{item.seconds!=null && '　'+item.seconds+'秒'}</span>
                    {item.sent===0 && item.received===0 ? <small className={styles.breakdown}>変更なし</small> :
                        item.incoming && <details className={styles.breakdown}>
                            <summary>送受信の内訳</summary>
                            <div>送信　{describeCounts(item.outgoing)}</div>
                            <div>受信　{describeCounts(item.incoming)}</div>
                        </details>}
                </li>)}</ol>}
                {p.automatic && <button type="button" disabled={busy||ready||!!code||!!entry} onClick={()=>run(()=>permission(p.id,null))}>自動同期を解除</button>}
            </section>)}
        </details>}
        <div>{[['qr','同じLANでQR接続'],['file','ファイル共有']].map(([id,name])=>
            <button key={id} type="button" disabled={busy||id===mode} aria-pressed={mode===id}
                onClick={()=>{reset();setMode(id);}}>{name}</button>)}</div>
        <div className={styles.step}><strong>{step}</strong><div>{guide}</div></div>
        {!entry && !ready && !completed && <details className={styles.help}>
            <summary>{fileMode?'ファイルを開けないとき':'QRで接続できないとき'}</summary>
            {fileMode?<ol>
                <li>依頼元では相手から届いた返信を選びます。新しい依頼を作る前に、前の返信を確認してください。</li>
                <li>共有できない場合は「保存する」で保存し、端末のファイルアプリから共有します。</li>
                <li>パスワードが分からない場合は両端末で新しいものを決め、依頼からやり直します。</li>
            </ol>:<ol>
                <li>同じWi-Fiに接続し、端末同士の通信が許可されているか確認してください。</li>
                <li>別タブにエラーが出たら閉じてアプリに戻り、PCで新しいQRを表示して読み取り直します。VPNやファイアウォールの接続設定も確認してください。</li>
                <li>接続できない場合は「ファイル共有」で同期できます。</li>
            </ol>}
        </details>}
        <fieldset disabled={busy}>
        {!entry && (fileMode ? <>
            <p>依頼は片方の端末だけで作成してください。新しい依頼を作ると前の返信は無効になります。</p>
            <label htmlFor="direct-password">同期パスワード（12文字以上）</label>
            <div className={styles.password}>
                <input id="direct-password" type={reveal?'text':'password'} disabled={!!waiting} autoComplete="off"
                    autoCapitalize="none" autoCorrect="off" spellCheck={false} value={password} onChange={e=>setPassword(e.target.value)}/>
                <button type="button" disabled={!!waiting} aria-controls="direct-password" aria-pressed={reveal}
                    onClick={()=>setReveal(v=>!v)}>{reveal?'隠す':'表示'}</button>
            </div>
            <small>大容量のファイルは両端末を更新し、「保存する」で保存して送信してください。受信側は下のファイル選択から読み込めます（最大1 GiB）。</small>
            {incoming && !recovery?.retry && <button type="button" disabled={password.length<12}
                onClick={()=>run(()=>receive(incoming,password))}>受信内容を確認　{incoming.name}</button>}
            {recovery && <div role="alert" className={styles.recovery}>
                <strong>{notice}</strong>
                <div>{recovery.text}</div>
                {recovery.retry && <button type="button" disabled={password.length<12}
                    onClick={()=>run(()=>receive(recovery.file,password,null,recovery.kind))}>同じファイルで再試行</button>}
            </div>}
            {destination}
            <button type="button" disabled={!!waiting||!!incoming||password.length<12} onClick={()=>run(async()=>{
                setCompleted(false);setOutput(null);await deliver(await request(target,password,null,false,false,setNotice),false);
            })}>依頼ファイルを作成</button>
            {output && <Download key={output.name} file={output} report={setNotice}/>}
            {!isMobileTarget && typeof window!=='undefined' && window.radexamDirect?.inbox && <div>
                <p>待機中の3分間、「ダウンロード」に届いた256 MiB以下の同期ファイルを自動で開きます。画面に表示中の依頼への返信は、依頼作成後かつ直近3分以内に届いたものも確認します。反映前に内容をご確認ください。</p>
                {waiting ? <button type="button" onClick={()=>{setWaiting(false);setNotice('待機を停止しました。');}}>受信待機を停止</button> :
                    ['request','reply'].map(kind=><button key={kind} type="button" disabled={password.length<12}
                        onClick={()=>run(async()=>{
                            const since=output?.name.startsWith('RadExam-request-') ? output.lastModified : undefined;
                            await window.radexamDirect.inbox(kind,since);
                            setWaiting(kind);setNotice(kind==='reply'?'AirDropの返信を待機中…':'AirDropの依頼を待機中…');
                        })}>{kind==='request'?'依頼':'返信'}の受信を待つ</button>)}
            </div>}
            {isMobileTarget && <p>Androidで受信したファイルの共有先にRadExamがあれば、直接ここに渡せます。</p>}
            <p>ファイル選択は受信用です。依頼は相手の端末で、返信は依頼を作った端末で読み込みます。</p>
            <label>依頼・返信ファイルを読み込む
                <input type="file" disabled={!!waiting||password.length<12} onChange={e=>{
                    const input=e.target,file=input.files[0];
                    if(file)run(()=>receive(file,password).finally(()=>{input.value='';}));
                }}/>
            </label>
        </> : <>
            {!ready && !code && <details>
                <summary>QR接続の設定</summary>
                {isMobileTarget && <label><input type="checkbox" checked={tryOpen} onChange={e=>setTryOpen(e.target.checked)}/>読み取り後に自動接続を試す</label>}
                <label><input type="checkbox" checked={manual} onChange={e=>setManual(e.target.checked)}/>登録済みでも今回は手動で確認する</label>
            </details>}
            {!ready && !code && (isMobileTarget ? <DirectScanner autoOpen={tryOpen} onCode={(value,scanner)=>run(()=>connect(value,scanner))}/> : <>
                <p>複数のIPがある場合は、スマホと同じネットワークのIPを選びます。</p>
                {addresses.length>0 ? <><select aria-label="PCのIP" value={ip} onChange={e=>setIp(e.target.value)}>
                    {addresses.map(value=><option key={value}>{value}</option>)}
                </select>
                <button type="button" onClick={()=>run(()=>connect())}>QRコードを表示</button></>:
                <p>利用できるLANがありません。ファイル共有も利用できます。</p>}
            </>)}
            {code && (isMobileTarget?<a href={code} target="_blank" rel="noopener noreferrer">接続する（{new URL(code).hostname}）</a>:
                <QRCodeSVG value={code} size={440} marginSize={5} level="Q"/>)}
            {code && !ready && <button type="button" onClick={()=>isMobileTarget?reset(true):run(()=>connect())}>
                {isMobileTarget?'QRを読み取り直す':'新しいQRを表示'}
            </button>}
            {ready && peer && <p>接続先　{displayPeer(peer)}</p>}
            {completed && !peer?.key && <p>自動同期を利用するには、両端末の更新と端末内の保存設定を確認してください。</p>}
            {completed && peer?.key && !known.find(p=>p.id===peer.id)?.automatic && <div>
                <p>自分の端末であることを確認してください。両端末で許可すると、競合のない差分は次回から自動で反映されます。</p>
                <button type="button" onClick={()=>run(()=>permission(peer.id,peer.key))}>{displayPeer(peer)} との自動同期を許可</button>
            </div>}
            {ready && peer && !peer.appendix && <p>巻末図PDFを同期するには両端末を更新してください。</p>}
            {ready && !auto && !sent && !isMobileTarget && <>{destination}
                {!target && <p>全件を送ります。接続した端末の名前とIDを確認してください。</p>}
                <button type="button" onClick={()=>run(async()=>deliver(await request(target,link.current.key,peer.id,false,peer.bulk,setNotice,peer.appendix),false))}>接続先に送信</button>
                {target && peer.bulk && <button type="button" onClick={()=>run(async()=>deliver(await request(target,link.current.key,peer.id,false,true,setNotice,peer.appendix,true),false))}>画像・PDFをすべて再送して同期</button>}
            </>}
        </>)}
        </fieldset>
        {/^画像・PDF(送信|受信)中/.test(notice) && <progress aria-label="画像・PDF転送" max="100" value={Number(notice.match(/(\d+)%/)?.[1]||0)} style={{width:'100%'}}/>}
        {!recovery && <p role="status">{notice}</p>}
        {entry && <DirectReview key={entry.msg.id+'-'+(entry.revision||0)} entry={entry} choices={choices} setChoices={setChoices}
            localName={endpoint(self||identity())} remoteName={displayPeer({id:entry.msg.from,name:cleanName(entry.msg.name)})}
            busy={busy} onApply={()=>run(()=>commit(entry,choices))}/>}
        <button type="button" disabled={busy} onClick={reset}>閉じてリセット</button>
         {self && <details className={styles.names}>
            <summary>この端末　{endpoint(self)}　／　名前を編集</summary>
            <fieldset disabled={busy||ready||!!entry||!!code}>
                <NameForm local peer={self} save={(id,value)=>run(()=>saveName(id,value))}/>
                {known.map(p=><NameForm key={p.id} peer={p} save={(id,value)=>run(()=>saveName(id,value))}/>)}
            </fieldset>
            <small>名前は接続相手に表示されます。同名の場合はIDも確認してください。</small>
        </details>}
        {!busy && !ready && !code && !entry && <>
            <InventoryChecks disabled={!!(waiting||incoming||output)}/>
        </>}
        <details><summary>転送上限とバックアップ</summary><small>新版同士のQR同期と保存・手動読み込みは片道1 GiBまで（画像1枚32 MiB、大容量形式の画像・PDF以外の情報64 MiB）。PCのアプリ内共有・自動受信とAndroidの共有先からの受信は256 MiBまで、モバイルの共有ボタンは変換前32 MiBまで。</small>
        </details>
        <details><summary>同期範囲と注意点</summary><p>問題・画像・正解・解説・演習履歴・中断履歴を双方向で共有します。核医学の巻末図を表示するため、参照先のPDFはファイル全体を送ります。削除は伝わらず、相手に残った項目が復元されることがあります。</p></details>
    </section>;
}
