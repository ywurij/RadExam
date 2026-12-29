import {proof,verify} from './trust.mjs';
import {limit} from './protocol.mjs';
import isLabAddress from '../../../electron/direct/address.cjs';

const delay = ms => new Promise(resolve => setTimeout(resolve,ms));

async function description(pc) {
    await pc.setLocalDescription();
    for (let i=0; i<150 && pc.iceGatheringState !== 'complete'; i++) await delay(100);
    if (pc.iceGatheringState !== 'complete' || !pc.localDescription.sdp.includes('a=candidate:')) {
        throw Error('LAN候補を取得できません');
    }
    return pc.localDescription.toJSON();
}

function restoreOffer(packed, host, decode) {
    const match = /^D3\.(\d{1,5})\.([a-zA-Z0-9+/]{4,256})\.([a-zA-Z0-9+/]{22,256})\.([\w-]{43})$/.exec(packed);
    if (!match || +match[1] > 65535 || +match[1] < 1) throw Error('接続用QRが不正です');
    const [,port,ufrag,password,hash] = match;
    const fingerprint = Array.from(decode(hash),x=>x.toString(16).padStart(2,'0')).join(':').toUpperCase();
    const sdp = [
        'v=0','o=- 1 1 IN IP4 127.0.0.1','s=-','t=0 0','a=group:BUNDLE 0',
        'm=application 9 UDP/DTLS/SCTP webrtc-datachannel','c=IN IP4 0.0.0.0',
        'a=ice-ufrag:'+ufrag,'a=ice-pwd:'+password,'a=fingerprint:sha-256 '+fingerprint,
        'a=setup:actpass','a=mid:0','a=sctp-port:5000',
        'a=candidate:1 1 udp 2122260223 '+host+' '+port+' typ host','a=end-of-candidates',''
    ].join('\r\n');
    return {type:'offer',sdp};
}

export async function photograph(file){
    const {default:jsQR}=await import('jsqr');
    const bitmap=await createImageBitmap(file);
    try {
        const canvas=document.createElement('canvas');
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        for(const scale of [1,.72,.5]){
            const side=Math.floor(Math.min(bitmap.width,bitmap.height)*scale);
            const size=Math.min(1500,side);
            canvas.width=canvas.height=size;
            ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,size,size);
            const result=jsQR(ctx.getImageData(0,0,size,size).data,size,size);
            if(result) return result.data;
        }
        throw Error('QR全体を中央に大きく写してください。');
    } finally { bitmap.close(); }
}

export function connection({receive,status,fail,ready,self,confirmed,keys,trusted}){
    const pc=new RTCPeerConnection({iceServers:[]});
    let phase='hello',channel,secret,peer,closed=false,finished=false;
    const timeout=setTimeout(()=>abort(Error('接続期限切れ。Wi-Fiとファイアウォールを確認してください。')),180000);
    function close(){
        closed=true;
        clearTimeout(timeout);
        pc.close();
        window.radexamDirect?.signal('close');
    }
    function abort(error){
        if (!closed) {close();if(!finished)fail(error);}
    }
    function bind(dc){
        if(dc.label!=='radexam-sync-2') return abort(Error('両端末を最新版に更新してください。'));
        if (channel) return dc.close();
        channel=dc;
        dc.binaryType='arraybuffer';
        let chunks=[],length=0,agreed=false,allow=false;
        const fingerprint=description=>description?.sdp.match(/^a=fingerprint:sha-256 ([A-F0-9:]+)/im)?.[1].toUpperCase();
        const endpoints=()=>[secret,fingerprint(pc.localDescription),fingerprint(pc.remoteDescription)];
        let hello;
        dc.onopen=()=>{
            hello=(async()=>{
                const auth=keys ? await proof(keys,self.id,...endpoints()) : {};
                dc.send(JSON.stringify({version:2,...self,...auth}));
            })();
            hello.catch(abort);
        };
        function connected(){
            clearTimeout(timeout);
            phase='data';
            status(window.radexamDirect?'接続しました。送信を開始してください。':'接続しました。PCからの送信を待っています。');
            ready({...peer,automatic:agreed});
        };
        dc.onclose=()=>abort(Error('通信が終了しました。'));
        dc.onerror=()=>abort(Error('通信エラー。再接続してください。'));
        let queue=Promise.resolve();
        dc.onmessage=({data})=>{queue=queue.then(()=>onData(data)).catch(abort);};
        async function onData(data){
            if(closed || finished) return;
            if(phase==='hello'){
                try{
                    if(typeof data!=='string'||data.length>512) throw Error();
                    const info=JSON.parse(data);
                    if(info.version!==2 || typeof info.name!=='string'||info.name.length>36||
                        !/^[a-f0-9-]{36}$/.test(info.id)||info.id===self.id) throw Error();
                    peer={id:info.id,name:info.name};
                    await hello;
                    if(keys && info.key){
                        if(!await verify(info,...endpoints())) throw Error();
                        peer.key=info.key;
                        allow=await trusted(peer);
                        phase='consent';
                        dc.send(allow?'auto':'manual');
                    }else connected();
                }catch{abort(Error('端末を確認できません。両端末を最新版に更新してください。'));}
                return;
            }
            if(phase==='consent'){
                if(data!=='auto' && data!=='manual') throw Error('端末確認に失敗しました。');
                agreed=allow && data==='auto';
                connected();
                return;
            }
            if (data==='done' && phase==='receipt') {
                finished=true;
                try{await confirmed(peer);}catch(error){fail(error);dc.close();return;}
                status('両端末で同期が完了しました。');
                dc.close();
                return;
            }
            if(phase!=='data') throw Error('同期の順序が不正です。');
            if (data==='end' && length) {
                const blob=new Blob(chunks);
                chunks=[];length=0;
                phase='review';
                await receive(blob,secret,peer.id);
                return;
            }
            if (!(data instanceof ArrayBuffer)||!data.byteLength||(length+=data.byteLength)>limit) return abort(Error('受信データが不正です。'));
            chunks.push(data);
            if (chunks.length%128===0) status('受信中 '+Math.round(length/1048576)+' MiB');
        };
    }
    return {
        close,
        get key(){return secret;},
        async host(ip){
            bind(pc.createDataChannel('radexam-sync-2'));
            const code=await window.radexamDirect.signal('start',ip,await description(pc));
            if(closed) return;
            secret=code.split(':')[4];
            (async()=>{
                while(!closed){
                    await delay(500);
                    if(closed)return;
                    const answer=await window.radexamDirect.signal('answer');
                    if(answer){await pc.setRemoteDescription(answer);return;}
                }
            })().catch(abort);
            return code;
        },
        async join(code){
            const m=/^radexam-sync:1:([0-9.]+):(\d{1,5}):([\w-]{43}):(D3\..+)$/.exec(code);
            if(!m||!isLabAddress(m[1])||!+m[2]||+m[2]>65535) throw Error('RadExamの接続用QRを選んでください。');
            const [,ip,port,key,packed]=m;
            secret=key;
            const decode=value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
            pc.ondatachannel=e=>bind(e.channel);
            await pc.setRemoteDescription(restoreOffer(packed,ip,decode));
            const answer=await description(pc);
            const aes=await crypto.subtle.importKey('raw',decode(key),'AES-GCM',false,['encrypt']);
            const iv=crypto.getRandomValues(new Uint8Array(12));
            const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode('answer')},aes,new TextEncoder().encode(JSON.stringify(answer)));
            const payload=btoa(String.fromCharCode(...iv,...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
            return 'http://'+ip+':'+port+'/reply/'+payload;
        },
        async send(blob){
            if(channel?.readyState!=='open') throw Error('接続完了後に送信してください。');
            if(!blob){channel.send('done');finished=true;return;}
            for(let i=0;i<blob.size;i+=16384){
                while(channel.bufferedAmount>524288){
                    if(channel.readyState!=='open') throw Error('送信中断');
                    await delay(10);
                }
                channel.send(await blob.slice(i,i+16384).arrayBuffer());
                if(i%2097152===0) status('送信中 '+Math.floor(i*100/blob.size)+'%');
            }
            phase=window.radexamDirect?'data':'receipt';
            channel.send('end');
        },
    };
}
