'use client';

import {useEffect,useState} from 'react';
import {peers} from '@/lib/direct/peers';
import {homeHistory} from '@/lib/direct/history.mjs';
import styles from './HomeSyncStatus.module.scss';

const when=time=>new Date(time).toLocaleString('ja-JP',{
    year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',
});

export default function HomeSyncStatus(){
    const [status,setStatus]=useState(null);
    useEffect(()=>{
        let generation=0;
        async function refresh(){
            if(document.hidden) return;
            const current=++generation;
            try{
                const info=homeHistory(await peers());
                if(current===generation) setStatus(info);
            }catch{
                if(current===generation) setStatus(null);
            }
        }
        refresh();
        window.addEventListener('pageshow',refresh);
        window.addEventListener('focus',refresh);
        document.addEventListener('visibilitychange',refresh);
        return ()=>{
            generation++;
            window.removeEventListener('pageshow',refresh);
            window.removeEventListener('focus',refresh);
            document.removeEventListener('visibilitychange',refresh);
        };
    },[]);
    if(!status?.devices.length) return null;
    const {devices,latest,pending}=status;
    return <details className={styles.status}>
        <summary>
            最終直接同期　{latest ? <><strong>{latest.name}</strong>　{when(latest.time)}</> : '完了未確認'}
            {pending>0 && <span>反映未確認 {pending}台</span>}
        </summary>
        <ul>{devices.map(({id,name,time,last,pending:reply})=><li key={id}>
            <strong>{name}（{id.slice(0,8)}）</strong>
            <div>{time ? when(time) : '完了未確認'}
                {last && <>　{last.via}　送信 {last.sent??'—'}件 ／ 受信 {last.received}件{last.seconds!=null && '　'+last.seconds+'秒'}</>}
            </div>
            {reply && <p>{when(reply.time)}　{reply.via}の返信作成済み・相手の反映未確認</p>}
        </li>)}</ul>
        <small>最後に完了を確認した時点の記録です。その後の変更やクラウド同期は含みません。ファイル返信の受領は次回の同期で確認します。</small>
    </details>;
}
