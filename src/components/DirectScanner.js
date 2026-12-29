'use client';

import { useEffect, useRef, useState } from 'react';
import { photograph } from '@/lib/direct/rtc.mjs';

export default function DirectScanner({onCode}) {
    const video=useRef(null);
    const active=useRef(null);
    const [running,setRunning]=useState(false);
    const [hint,setHint]=useState('');

    function stop(){
        const session=active.current;
        active.current=null;
        session?.stream?.getTracks().forEach(track=>track.stop());
        if(video.current) video.current.srcObject=null;
        setRunning(false);
    }
    useEffect(()=>{
        function hide(){if(document.hidden) stop();}
        document.addEventListener('visibilitychange',hide);
        window.addEventListener('pagehide',stop);
        return ()=>{
            document.removeEventListener('visibilitychange',hide);
            window.removeEventListener('pagehide',stop);
            stop();
        };
    },[]);
    async function scan(){
        if(active.current) return;
        const session={};
        active.current=session;
        const current=()=>active.current===session;
        setRunning(true);
        setHint('PCのQRコードを枠の中央に映してください。');
        try{
            const stream=await navigator.mediaDevices.getUserMedia({
                video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false
            });
            if(!current()){stream.getTracks().forEach(t=>t.stop());return;}
            session.stream=stream;
            const source=video.current;
            source.srcObject=stream;
            await source.play();
            const canvas=document.createElement('canvas');
            const ctx=canvas.getContext('2d',{willReadFrequently:true});
            const {default:jsQR}=await import('jsqr');
            let detector;
            try{if(window.BarcodeDetector) detector=new window.BarcodeDetector({formats:['qr_code']});}catch{}
            let frame=0;
            while(current()){
                if(!stream.active) throw Error();
                const side=Math.min(source.videoWidth,source.videoHeight);
                const size=Math.min(side,frame++%2?960:640);
                if(size){
                    canvas.width=canvas.height=size;
                    ctx.drawImage(source,(source.videoWidth-side)/2,(source.videoHeight-side)/2,side,side,0,0,size,size);
                    let code;
                    if(detector){
                        try{code=(await detector.detect(canvas))[0]?.rawValue;}catch{detector=null;}
                    }
                    if(!current()) return;
                    if(!code) code=jsQR(ctx.getImageData(0,0,size,size).data,size,size,{inversionAttempts:'dontInvert'})?.data;
                    if(code?.startsWith('radexam-sync:1:')){
                        stop();
                        onCode(code);
                        return;
                    }
                    if(code) setHint('「端末間共有」の接続用QRコードを映してください。');
                    else if(frame===18) setHint('少し距離を変えてください。白い余白まで映すと読み取りやすくなります。');
                }
                await new Promise(resolve=>setTimeout(resolve,180));
            }
        }catch(error){
            if(!current()) return;
            stop();
            setHint(error.name==='NotAllowedError'?'カメラの許可を確認するか、写真から読み取ってください。':'カメラを利用できません。写真から読み取ってください。');
        }
    }
    return <>
        <button type="button" onClick={running?stop:scan}>{running?'カメラを停止':'カメラで読み取る'}</button>
        <video ref={video} hidden={!running} muted playsInline autoPlay aria-label="QRコード読み取り"/>
        <p role="status">{hint}</p>
        {!running && <label>写真から読み取る
            <input type="file" accept="image/*" capture="environment" onChange={async e=>{
                const input=e.target,file=input.files[0];
                if(!file) return;
                const session={};
                active.current=session;
                try{
                    const code=await photograph(file);
                    if(active.current===session) onCode(code);
                }catch(error){if(active.current===session)setHint(error.message);}
                finally{if(active.current===session)stop();input.value='';}
            }}/>
        </label>}
    </>;
}
