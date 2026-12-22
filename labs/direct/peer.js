/* global jsQR, isLabAddress */
const statusBox = document.querySelector('#status');
const desktop = !!window.lab;
const pc = new RTCPeerConnection({ iceServers: [] });
const log = line => { statusBox.textContent += '\n' + line; };
const fail = error => {
    log('ERROR ' + error.message);
    pc.close();
};
pc.oniceconnectionstatechange = () => log('ICE ' + pc.iceConnectionState);
pc.onicecandidate = e => { if(e.candidate) log(e.candidate.type + ' ' + (e.candidate.address.endsWith('.local')?'mDNS':'IP')); };
pc.onconnectionstatechange = () => log(pc.connectionState);
pc.onicecandidateerror = e=>log('ICE error ' + e.errorCode);
setTimeout(async()=>{
    for (const entry of (await pc.getStats()).values()) {
        if (entry.type==='candidate-pair') log([entry.state,entry.requestsSent,entry.requestsReceived].join('/'));
    }
},5500);
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));

async function description() {
    await pc.setLocalDescription();
    for (let i=0; i<150 && pc.iceGatheringState !== 'complete'; i++) await delay(100);
    if (pc.iceGatheringState !== 'complete' || !pc.localDescription.sdp.includes('a=candidate:')) {
        throw Error('LAN候補を取得できません');
    }
    return pc.localDescription.toJSON();
}

function transfer(channel) {
    const size = 16384;
    const count = 4096;
    const chunk = new Uint8Array(size);
    channel.binaryType = 'arraybuffer';
    let received = 0, start, finished = false;
    const salt = desktop ? 71 : 19;
    function pattern(view, n, seed) {
        const words = new Uint32Array(view.buffer);
        for (let i=0;i<words.length;i++) words[i] = (n * words.length + i) ^ seed;
    }
    async function send() {
        for(let i=0;i<count;i++){
            while(channel.bufferedAmount > 512*1024) {
                if (channel.readyState !== 'open') throw Error('送信中断');
                await delay(5);
            }
            pattern(chunk,i,salt);
            channel.send(chunk);
        }
    }
    channel.onopen = async () => {
        const stats = await pc.getStats();
        const pair = [...stats.values()].find(s=>s.type==='candidate-pair' && s.state==='succeeded');
        if(pair) log([pair.localCandidateId,pair.remoteCandidateId].map(id=>stats.get(id)?.candidateType).join(' ↔ '));
        start = performance.now();
        if (desktop) send().catch(fail);
    };
    channel.onclose = () => { if (!finished) log('中断・未完了'); };
    channel.onmessage = ({data}) => {
        if (data === 'ack' && !desktop && received === count) {
            finished=true;
            log('PASS');
            return;
        }
        if (data.byteLength !== size) return fail(Error('サイズ不一致'));
        pattern(chunk,received,desktop ? 19 : 71);
        const bytes = new Uint8Array(data);
        for(let i=0;i<size;i++) if(bytes[i]!==chunk[i]) return fail(Error('内容不一致'));
        if(++received % 1024 === 0) log('受信検証済み ' + received/64 + ' MiB');
        if(received === count) {
            log('経過 ' + Math.round(performance.now()-start) + ' ms');
            if(!desktop) send().catch(fail);
            else {
                channel.send('ack');
                finished=true;
                log('PASS');
            }
        }
    };
}

async function startDesktop() {
    transfer(pc.createDataChannel('test'));
    const svg = await window.lab.publish(await description());
    const img = document.querySelector('#qr');
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    img.hidden = false;
    log('QR表示中');
    window.lab.visible();
    for(let i=0;i<900;i++) {
        const answer = await window.lab.answer();
        if(answer) {
            img.hidden = true;
            log('応答受信');
            return pc.setRemoteDescription(answer);
        }
        await delay(200);
    }
    throw Error('期限切れ');
}

async function connect(file) {
    if (!window.isSecureContext) throw Error('HTTPS が必要です');
    const img = new Image();
    img.src = URL.createObjectURL(file);
    await img.decode();
    URL.revokeObjectURL(img.src);
    const canvas = document.createElement('canvas');
    const scale = Math.min(1,1800/Math.max(img.width,img.height));
    canvas.width = img.width*scale;
    canvas.height = img.height*scale;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const pixels = ctx.getImageData(0,0,canvas.width,canvas.height);
    const code = jsQR(pixels.data,pixels.width,pixels.height)?.data || '';
    log('QR文字数 ' + code.length);
    const match = /^radexam-lab:1:([0-9.]+):(\d{1,5}):([A-Za-z0-9_-]{43})(?::([A-Za-z0-9_-]{1,2000}))?$/.exec(code);
    if(!match) throw Error('QRを認識できません。再読み込みして再撮影してください');
    const [,host,port,secret,packed] = match;
    const published = location.hostname === 'ywurij.github.io';
    if (published && (!packed || host === '127.0.0.1')) throw Error('Macの実機試験用QRを撮影してください');
    const base = new URL('http://' + host + ':' + port);
    if (base.hostname !== host || (!isLabAddress(host) && host !== '127.0.0.1')) throw Error('対象外のIP');
    log('QR読取成功');
    const decode = value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
    const raw = decode(secret);
    const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
    const params = (iv,tag) => ({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(tag)});
    const request = async (path,options) => {
        const res = await fetch(new URL(path,base),{
            credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
            signal:AbortSignal.timeout(20000),...options,
        });
        if (!res.ok) throw Error('接続情報 HTTP ' + res.status);
        return res;
    };
    let offer;
    if (packed) {
        const stream = new Blob([decode(packed)]).stream().pipeThrough(new DecompressionStream('deflate'));
        offer = await new Response(stream).arrayBuffer();
    } else {
        const bytes = new Uint8Array(await (await request('/offer')).arrayBuffer());
        offer = await crypto.subtle.decrypt(params(bytes.slice(0,12),'offer'),key,bytes.slice(12));
    }
    const remote = JSON.parse(new TextDecoder().decode(offer));
    if (remote.type !== 'offer' || remote.sdp.length > 16384) throw Error('接続情報が不正です');
    if (packed) {
        remote.sdp = remote.sdp.split('\r\n').filter(line =>
            !line.startsWith('a=candidate:') || line.split(' ')[4] === host
        ).join('\r\n');
        if (!remote.sdp.includes('a=candidate:')) throw Error('MacのWi-Fiアドレスを確認してください');
    }
    pc.ondatachannel = e => transfer(e.channel);
    await pc.setRemoteDescription(remote);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const answer = new TextEncoder().encode(JSON.stringify(await description()));
    const encrypted = await crypto.subtle.encrypt(params(iv,'answer'),key,answer);
    if (packed) {
        const payload = btoa(String.fromCharCode(...iv,...new Uint8Array(encrypted)))
            .replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
        const link = document.querySelector('#reply');
        link.href = new URL('/reply/'+payload,base);
        link.textContent = '② 接続する（' + host + '）';
        link.hidden = false;
        log('接続をタップしてください');
        return;
    }
    await request('/answer',{method:'POST',body:new Blob([iv,encrypted])});
    log('応答送信完了');
}

if(desktop) startDesktop().catch(fail);
else document.querySelector('input').onchange = e => {
    if (!e.target.files.length) return;
    e.target.disabled=true;
    connect(e.target.files[0]).catch(fail);
};
