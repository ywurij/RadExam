'use client';

import { useEffect, useRef, useState } from 'react';
import { photograph } from '@/lib/direct/rtc.mjs';

function attachStream(element,stream){
    element.srcObject=stream;
}

// Open synchronously during the camera tap. The original page owns WebRTC
// throughout; only the scanner window navigates to the encrypted LAN answer.
function openScanner(){
    let popup;
    try{
        popup=window.open('about:blank','_blank');
        if(!popup || popup===window || popup.closed) return null;
        popup.opener=null;
        const doc=popup.document;
        const meta=(name,content)=>{
            const el=doc.createElement('meta');
            el.name=name;el.content=content;doc.head.append(el);
        };
        meta('referrer','no-referrer');
        meta('viewport','width=device-width,initial-scale=1');
        doc.title='RadExam QR接続';
        doc.body.style.cssText='margin:0;background:#11232b;color:white;text-align:center;font:18px system-ui;padding:5vh 16px';
        const hint=doc.createElement('p');
        hint.textContent='PCのQRコードを中央に映してください';
        const video=doc.createElement('video');
        video.muted=true;video.playsInline=true;video.autoplay=true;
        video.style.cssText='display:block;width:min(88vw,65vh);aspect-ratio:1;object-fit:cover;margin:24px auto;border:3px solid #70ded4;border-radius:16px';
        const cancel=doc.createElement('button');
        cancel.textContent='閉じて戻る';
        cancel.style.cssText='font:inherit;padding:12px 24px;border-radius:12px';
        cancel.onclick=()=>popup.close();
        doc.body.append(hint,video,cancel);
        if(!popup.navigator.mediaDevices?.getUserMedia) throw Error();
        return {popup,doc,video,hint};
    }catch{
        if(popup && popup!==window) popup.close();
        return null;
    }
}

export default function DirectScanner({onCode,autoOpen}) {
    const video=useRef(null);
    const active=useRef(null);
    const [running,setRunning]=useState(false);
    const [hint,setHint]=useState('');

    function stop(keep=false){
        const session=active.current;
        active.current=null;
        session?.stream?.getTracks().forEach(track=>track.stop());
        if(session?.scanner && keep!==true) session.scanner.popup.close();
        if(video.current) video.current.srcObject=null;
        setRunning(false);
    }
    useEffect(()=>{
        function hide(){if(document.hidden && !active.current?.scanner) stop();}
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
        const apple=/iPad|iPhone|iPod/.test(navigator.userAgent) ||
            (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints>1);
        const scanner=autoOpen && apple ? openScanner() : null;
        const session={scanner};
        active.current=session;
        const current=()=>active.current===session;
        if(scanner){
            scanner.popup.addEventListener('pagehide',()=>{if(current()) stop();},{once:true});
        }
        setRunning(true);
        setHint('PCのQRコードを枠の中央に映してください。');
        try{
            const stream=await (scanner?.popup.navigator||navigator).mediaDevices.getUserMedia({
                video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false
            });
            if(!current()){stream.getTracks().forEach(t=>t.stop());return;}
            session.stream=stream;
            const source=scanner?.video||video.current;
            attachStream(source,stream);
            await source.play();
            const canvas=document.createElement('canvas');
            const ctx=canvas.getContext('2d',{willReadFrequently:true});
            const {default:jsQR}=await import('jsqr');
            let detector;
            try{if(window.BarcodeDetector) detector=new window.BarcodeDetector({formats:['qr_code']});}catch{}
            let frame=0;
            while(current()){
                if(scanner?.popup.closed){stop();return;}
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
                        stop(true);
                        attachStream(source,null);
                        if(scanner){
                            scanner.video.hidden=true;
                            scanner.video.style.display='none';
                            scanner.hint.textContent='PCに接続しています。進まない場合は閉じて同期画面に戻ってください。';
                        }
                        try{await onCode(code,scanner);}
                        finally{if(scanner && !scanner.navigated) scanner.popup.close();}
                        return;
                    }
                    if(code) setHint('「端末間共有」の接続用QRコードを映してください。');
                    else if(frame===18) setHint('少し距離を変えてください。白い余白まで映すと読み取りやすくなります。');
                }
                await new Promise(resolve=>(scanner?.popup||window).setTimeout(resolve,180));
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
