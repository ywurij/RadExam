import {maxManifest,maxFrame,startBulk,progress} from './bulk.mjs';
import {proof,verify} from './trust.mjs';
import {limit} from './protocol.mjs';
import isLabAddress from '../../../electron/direct/address.cjs';

const delay = ms => new Promise(resolve => setTimeout(resolve,ms));

export async function waitForForeground(page,signal){
    if(signal.aborted || !page.hidden) return;
    await new Promise(resolve=>{
        function resume(){
            if(page.hidden && !signal.aborted) return;
            page.removeEventListener('visibilitychange',resume);
            signal.removeEventListener('abort',resume);
            resolve();
        }
        page.addEventListener('visibilitychange',resume);
        signal.addEventListener('abort',resume);
    });
}

// Use the existing encrypted answer endpoint when the browser permits LAN requests.
export async function postAnswer(url,send=fetch){
    const target=new URL(url);
    if(target.protocol!=='http:' || !isLabAddress(target.hostname) || !/^\/reply\/[\w-]+$/.test(target.pathname)) return false;
    try{
        const response=await send(target.origin+'/answer',{
            method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
            signal:AbortSignal.timeout(1800),body:Uint8Array.from(atob(target.pathname.slice(7).replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
        });
        return response.ok;
    }catch{return false;}
}

// Keep encrypted mobile replies on one ordered text path, including the
// frame boundary. The byte offset resets at each manifest/frame.
export function encodeSegment(bytes,offset){
    return 'seg:'+offset+':'+btoa(String.fromCharCode(...bytes));
}
export function decodeSegment(text,expected){
    const match=/^seg:(\d{1,8}):([A-Za-z0-9+/]{1,16384}={0,2})$/.exec(text);
    if(!match || Number(match[1])!==expected) throw Error('返信の分割順序が不正です（受信済み '+expected+' B）。');
    return Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0)).buffer;
}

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

export function connection({receive,status,fail,ready,self,confirmed,keys,trusted,cache}){
    const pc=new RTCPeerConnection({iceServers:[]});
    let phase='hello',channel,secret,peer,closed=false,finished=false;
    let waiting,watchdog,checkpoint;
    let stage='端末確認',sentBytes=0,receivedBytes=0;
    function transportError(reason){
        return Error(`${reason}（${stage}、送信 ${sentBytes} B、受信 ${receivedBytes} B、ICE ${pc.iceConnectionState}）。`);
    }
    const lifetime=new AbortController();
    function heartbeat(){
        clearTimeout(watchdog);
        watchdog=setTimeout(()=>abort(Error('転送が停止しました。QRを再表示して再接続してください。')),120000);
    }
    const timeout=setTimeout(()=>abort(Error('接続期限切れ。Wi-Fiとファイアウォールを確認してください。')),180000);
    function close(cause){
        closed=true;
        lifetime.abort();
        clearTimeout(watchdog);
        const error=cause || Error('転送が中断されました。');
        checkpoint?.reject(error);
        waiting?.reject(error);
        clearTimeout(timeout);
        if(channel) channel.onmessage=null;
        pc.close();
        window.radexamDirect?.signal('close');
    }
    function abort(error){
        if (!closed) {close(error);if(!finished)fail(error);}
    }
    function bind(dc){
        if(dc.label!=='radexam-sync-2') return abort(Error('両端末を最新版に更新してください。'));
        if (channel) return dc.close();
        channel=dc;
        dc.binaryType='arraybuffer';
        let chunks=[],length=0,agreed=false,allow=false,stream,started;
        function nextFrame(state){
            heartbeat();
            status(progress('画像・PDF受信中',state.done,state.total,state.reused,started));
            dc.send('next:'+state.index);
        }
        const fingerprint=description=>description?.sdp.match(/^a=fingerprint:sha-256 ([A-F0-9:]+)/im)?.[1].toUpperCase();
        const endpoints=()=>[secret,fingerprint(pc.localDescription),fingerprint(pc.remoteDescription)];
        let hello;
        dc.onopen=()=>{
            hello=(async()=>{
                const auth=keys ? await proof(keys,self.id,...endpoints()) : {};
                dc.send(JSON.stringify({version:2,...self,...auth,bulk:1,appendix:1,segments:1,pace:1}));
            })();
            hello.catch(abort);
        };
        function connected(){
            clearTimeout(timeout);
            phase='data';
            status(window.radexamDirect?'接続しました。送信を開始してください。':'接続しました。PCからの送信を待っています。');
            ready({...peer,automatic:agreed});
        };
        dc.onclose=()=>abort(transportError('通信が終了しました'));
        dc.onerror=e=>abort(transportError('通信エラー '+(e.error?.errorDetail||e.error?.name||'')));
        let queue=Promise.resolve();
        let queued=0;
        dc.onmessage=({data})=>{
            // A reply can be sent from inside receive(); acknowledgements must not wait behind it.
            if(checkpoint && data===checkpoint.expected){
                checkpoint.resolve();
                return;
            }
            if(waiting && typeof data==='string' && /^next:\d{1,6}$/.test(data)){
                waiting.resolve(Number(data.slice(5)));
                return;
            }
            const size=typeof data==='string'?data.length:data.byteLength;
            if((queued+=size)>limit) return abort(Error('受信処理が追いつきません。再接続してください。'));
            queue=queue.then(()=>{queued-=size;return onData(data);}).catch(abort);
        };
        async function onData(data){
            if(closed || finished) return;
            if(phase==='hello'){
                try{
                    if(typeof data!=='string'||data.length>512) throw Error();
                    const info=JSON.parse(data);
                    if(info.version!==2 || typeof info.name!=='string'||info.name.length>36||
                        !/^[a-f0-9-]{36}$/.test(info.id)||info.id===self.id) throw Error();
                    peer={id:info.id,name:info.name,bulk:info.bulk===1,appendix:info.appendix===1,segments:info.segments===1,pace:info.pace===1};
                    await hello;
                    if(keys && info.key){
                        if(!await verify(info,...endpoints())) throw Error();
                        peer.key=info.key;
                        allow=await trusted(peer);
                        // The answer tab can suspend the PWA. Withhold consent until it resumes.
                        if(allow && !window.radexamDirect){
                            await waitForForeground(document,lifetime.signal);
                            if(closed) return;
                        }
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
                cache.clear();
                status('両端末で同期が完了しました。');
                dc.close();
                return;
            }
            if(phase!=='data') throw Error('同期の順序が不正です。');
            if(peer.pace && typeof data==='string' && data==='check:'+receivedBytes && length){
                dc.send('ok:'+receivedBytes);
                return;
            }
            if(peer.bulk && (data==='manifest'||data==='frame') && length){
                const part=new Blob(chunks);
                chunks=[];length=0;
                if(data==='manifest' && !stream){
                    status('同期内容と空き容量を確認中…');
                    stream=await startBulk(part,secret,peer.id,self.id,cache);
                    const state=stream.advance();
                    const storage=await navigator.storage?.estimate?.().catch(()=>null);
                    if(storage?.quota && state.total>storage.quota-storage.usage)
                        throw Error('受信側の保存容量が不足しています。空き容量を確保してください。');
                    started=performance.now();
                    nextFrame(state);
                }else if(data==='frame' && stream) nextFrame(await stream.accept(part));
                else throw Error('転送順序が不正です。');
                return;
            }
            if(peer.bulk && data==='complete' && stream && !length){
                const msg=stream.finish();
                clearTimeout(watchdog);
                stream=null;phase='review';
                stage='内容確認・反映';
                await receive(msg,secret,peer.id);
                return;
            }
            if (!peer.bulk && data==='end' && length) {
                const blob=new Blob(chunks);
                chunks=[];length=0;
                clearTimeout(watchdog);phase='review';
                await receive(blob,secret,peer.id);
                return;
            }
            if(peer.segments && typeof data==='string' && data.startsWith('seg:')){
                data=decodeSegment(data,length);
            }
            const max=peer.bulk?(stream?maxFrame:maxManifest):limit;
            if (!(data instanceof ArrayBuffer)||!data.byteLength||(length+=data.byteLength)>max) return abort(Error('受信データが不正です。'));
            stage=stream?'画像・PDF受信':'同期情報受信';
            receivedBytes+=data.byteLength;
            chunks.push(data);
            if(chunks.length===1 || chunks.length%128===0) heartbeat();
            if (!stream && chunks.length%128===0) status('受信中 '+Math.round(length/1048576)+' MiB');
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
            if(!blob){channel.send('done');finished=true;cache.clear();return;}
            const sendPart=async part=>{
                heartbeat();
                // Read a bounded window instead of scheduling one Blob read per SCTP message.
                const step=peer.pace?98304:262144;
                for(let i=0;i<part.size;i+=step){
                    const bytes=new Uint8Array(await part.slice(i,i+step).arrayBuffer());
                    while(channel.bufferedAmount>524288){
                        if(channel.readyState!=='open') throw Error('送信中断');
                        await delay(10);
                    }
                    if(bytes.length!==Math.min(step,part.size-i)) throw Error('送信データの読み込みが途中で終了しました。');
                    if(peer.segments && !window.radexamDirect){
                        for(let j=0;j<bytes.length;j+=12000)
                            channel.send(encodeSegment(bytes.subarray(j,j+12000),i+j));
                    }else{
                        for(let j=0;j<bytes.length;j+=16384) channel.send(bytes.buffer.slice(j,j+16384));
                    }
                    sentBytes+=bytes.length;
                    // Bound in-flight data even when bufferedAmount drains before
                    // the receiver processes a burst. Do not queue ACKs behind receive().
                    if(peer.pace){
                        await new Promise((resolve,reject)=>{
                            checkpoint={expected:'ok:'+sentBytes,resolve,reject};
                            channel.send('check:'+sentBytes);
                        }).finally(()=>{checkpoint=null;});
                        heartbeat();
                    }else if(i%2097152===0) heartbeat();
                }
            };
            const exchange=async(part,marker)=>{
                stage=marker==='manifest'?'同期情報送信':'画像・PDF送信';
                await sendPart(part);
                const index=await new Promise((resolve,reject)=>{
                    waiting={resolve,reject};
                    channel.send(marker);
                }).finally(()=>{waiting=null;});
                return index;
            };
            if(peer.bulk){
                status('同期情報を送信中…');
                let index=await exchange(blob.manifest,'manifest');
                let count=0,done=0,reused=0;
                const started=performance.now();
                for(;;){
                    if(index<count||index>blob.groups.length) throw Error('受信確認が不正です。');
                    while(count<index){
                        const size=blob.groups[count++].size;
                        reused+=size;done+=size;
                    }
                    status(progress('画像・PDF送信中',done,blob.total,reused,started));
                    if(index===blob.groups.length) break;
                    const encrypted=await blob.frame(index);
                    const next=await exchange(encrypted,'frame');
                    done+=blob.groups[index].size;
                    count=index+1;
                    index=next;
                }
            }else await sendPart(blob);
            clearTimeout(watchdog);
            phase=window.radexamDirect?'data':'receipt';
            stage=window.radexamDirect?'返信待ち':'反映確認待ち';
            channel.send(peer.bulk?'complete':'end');
        },
    };
}
