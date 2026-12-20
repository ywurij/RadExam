'use client';

import { useEffect, useState } from 'react';

export default function PagesStatus() {
    const [status, setStatus] = useState('オフライン利用の準備中…');
    const [update, setUpdate] = useState(null);

    useEffect(() => {
        const sw = navigator.serviceWorker;
        let disposed = false;
        let registration;
        const failed = () => setStatus('オフライン準備に失敗しました。接続と空き容量を確認し、再読み込みしてください。');
        if (!sw) {
            Promise.resolve().then(failed);
            return;
        }
        const watch = () => {
            const worker = registration.installing;
            if (!worker) return;
            const check = () => {
                if (disposed) return;
                if (worker.state === 'installed' && registration.active) setUpdate(worker);
                if (worker.state === 'redundant') {
                    if (registration.active) setStatus('更新に失敗しました。旧版を利用中です。');
                    else failed();
                }
            };
            worker.addEventListener('statechange', check);
            check();
        };
        sw.register(`${process.env.NEXT_PUBLIC_BASE_PATH}/sw.js`, { updateViaCache: 'none' }).then(reg => {
            if (disposed) return;
            registration = reg;
            if (reg.waiting && reg.active) setUpdate(reg.waiting);
            reg.addEventListener('updatefound', watch);
            watch();
            return sw.ready.then(() => {
                if (!disposed) setStatus('オフライン利用可能');
            });
        }).catch(failed);
        return () => {
            disposed = true;
            registration?.removeEventListener('updatefound', watch);
        };
    }, []);

    const apply = () => {
        if (!window.confirm('編集中の内容を保存し、ほかのRadExamタブを閉じてください。更新して再読み込みしますか？')) return;
        navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
        update.postMessage('activate');
    };
    return update ? <button type="button" onClick={apply}>新版に更新する</button> : <span role="status">{status}</span>;
}
