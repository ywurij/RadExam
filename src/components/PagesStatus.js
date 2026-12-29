'use client';

import {useEffect,useState,useRef} from 'react';
import {createPortal} from 'react-dom';
import {usePathname} from 'next/navigation';
import {version} from '../../package.json';

function release(worker,show){
    if(!worker) return;
    const channel=new MessageChannel();
    const timeout=setTimeout(()=>channel.port1.close(),4000);
    channel.port1.onmessage=event=>{
        clearTimeout(timeout);
        channel.port1.close();
        show(event.data);
    };
    worker.postMessage('release',[channel.port2]);
}

export default function PagesStatus(){
    const path=usePathname();
    const [home,setHome]=useState(null);
    const [status,setStatus]=useState('オフライン利用の準備中…');
    const [current,setCurrent]=useState(null);
    const [update,setUpdate]=useState(null);
    const [message,setMessage]=useState('');
    const [checked,setChecked]=useState('');
    const [later,setLater]=useState(false);
    const check=useRef(null);
    useEffect(()=>{
        const frame=requestAnimationFrame(()=>setHome(document.getElementById('app-updates')));
        return ()=>cancelAnimationFrame(frame);
    },[path]);
    useEffect(()=>{
        const sw=navigator.serviceWorker;
        let registration,disposed=false,running=false;
        const fail=()=>{if(!disposed)setMessage('更新を確認できません。通信環境と空き容量を確認して再試行してください。');};
        function waiting(worker){
            setUpdate({worker});
            release(worker,info=>{if(!disposed)setUpdate({worker,...info});});
            setLater(false);
            setMessage('新版を利用できます');
        }
        const watch=()=>{
            const worker=registration.installing;
            if(!worker) return;
            const changed=()=>{
                if(disposed) return;
                if(worker.state==='installed' && registration.active) waiting(worker);
                if(worker.state==='redundant') fail();
            };
            worker.addEventListener('statechange',changed);
            changed();
        };
        const refresh=async()=>{
            if(running||disposed||document.hidden) return;
            running=true;
            setMessage('更新を確認中…');
            try{
                if(!navigator.onLine) throw Error();
                await registration.update();
                if(disposed) return;
                const time=new Date().toLocaleString('ja-JP');
                setChecked(time);
                try{localStorage.setItem('radexam.lastCheck',time);}catch{}
                if(registration.waiting) waiting(registration.waiting);
                else setMessage(registration.installing?'新版を準備中…':'最新の状態です');
            }catch{fail();}finally{running=false;}
        };
        async function start(){
            try{
                try{setChecked(localStorage.getItem('radexam.lastCheck')||'');}catch{}
                registration=await sw.register(process.env.NEXT_PUBLIC_BASE_PATH+'/sw.js',{updateViaCache:'none'});
                if(disposed) return;
                registration.addEventListener('updatefound',watch);
                watch();
                if(registration.waiting && registration.active) waiting(registration.waiting);
                check.current=refresh;
                document.addEventListener('visibilitychange',refresh);
                window.addEventListener('online',refresh);
                const active=await sw.ready;
                if(disposed) return;
                setStatus('オフライン利用可能');
                release(sw.controller||active.active,setCurrent);
                if(!registration.waiting) refresh();
            }catch{
                if(!disposed)setStatus('オフライン準備に失敗しました。再読み込みしてください。');
                fail();
            }
        }
        start();
        return ()=>{
            disposed=true;
            registration?.removeEventListener('updatefound',watch);
            document.removeEventListener('visibilitychange',refresh);
            window.removeEventListener('online',refresh);
        };
    },[]);
    const retry=()=>{
        if(check.current) return check.current();
        if(document.getElementById('app-updates') && !document.documentElement.dataset.cloudSync &&
            window.confirm('ホームを再読み込みして更新を確認しますか？')) location.reload();
        else setMessage('ホームに戻り、通信を確認してから再試行してください。');
    };
    const apply=()=>{
        const state=document.documentElement.dataset;
        if(!document.getElementById('app-updates')||state.directSync||state.cloudSync){
            setMessage('同期や演習を終えてホームから更新してください。');
            return;
        }
        if(!window.confirm('編集を保存し、ほかのRadExamタブを閉じてください。更新して再読み込みしますか？'))return;
        navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});
        update.worker.postMessage('activate');
    };
    const prompt=update && <div role="status">
        <strong>新しいバージョンがあります</strong>
        <p>{update.notes} {update.build}</p>
        {home ? <button type="button" onClick={apply}>新版に更新する</button> : 'ホームから更新できます。'}
        {home && !later && <button type="button" onClick={()=>setLater(true)}>あとで</button>}
    </div>;
    const panel=<section className="releasePanel">
        <span role="status">{status}</span>
        {!later && prompt}
        <details>
            <summary>アプリ情報・更新　v{version} {current?.build}</summary>
            {checked && <p>最終確認　{checked}</p>}
            <p>{current?.notes}</p>
            <button type="button" onClick={retry}>アップデートを確認</button>
            <p role="status">{message}</p>
            {later && prompt}
        </details>
    </section>;
    return home ? createPortal(panel,home) : panel;
}
