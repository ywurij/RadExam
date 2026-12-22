/* global jsQR */
const scanButton = document.querySelector('#scan');
const preview = document.querySelector('video');
const fileInput = document.querySelector('input');
const hint = document.querySelector('#hint');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d',{willReadFrequently:true});
let detector;
try {
    if ('BarcodeDetector' in window) detector = new window.BarcodeDetector({formats:['qr_code']});
} catch { /* jsQR works without native support. */ }

async function readFrame(source, width, height, fraction, limit) {
    const side = Math.round(Math.min(width,height)*fraction);
    canvas.width = canvas.height = Math.min(limit,side);
    context.drawImage(source,(width-side)/2,(height-side)/2,side,side,0,0,canvas.width,canvas.height);
    if (detector) {
        try {
            const hits = await detector.detect(canvas);
            if (hits.length) return hits[0].rawValue;
        } catch { detector = null; }
    }
    const pixels = context.getImageData(0,0,canvas.width,canvas.height);
    return jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'dontInvert'})?.data;
}

function stopCamera() {
    preview.srcObject?.getTracks().forEach(track=>track.stop());
    preview.srcObject = null;
    preview.hidden = true;
    scanButton.textContent = '① カメラで読み取る';
    fileInput.disabled = false;
}

function readQr(onCode) {
    const accept = code => {
        if (!code?.startsWith('radexam-lab:1:')) return false;
        stopCamera();
        fileInput.disabled = scanButton.disabled = true;
        hint.textContent = '読み取り成功。接続情報を準備しています。';
        onCode(code);
        return true;
    };
    window.addEventListener('pagehide',stopCamera);
    document.addEventListener('visibilitychange',()=>{
        if (document.hidden && preview.srcObject) stopCamera();
    });
    scanButton.onclick = async () => {
        if (preview.srcObject) {
            stopCamera();
            hint.textContent = 'カメラを停止しました。';
            return;
        }
        try {
            scanButton.disabled = fileInput.disabled = true;
            preview.srcObject = await navigator.mediaDevices.getUserMedia({
                video:{ facingMode:{ideal:'environment'}, width:{ideal:1920}, height:{ideal:1080} }
            });
            preview.hidden = false;
            await preview.play();
            scanButton.disabled = false;
            scanButton.textContent = 'カメラを停止';
            hint.textContent = '白い余白を含めてQR全体を中央に映してください。';
            const stream = preview.srcObject;
            let frame = 0;
            while (stream && preview.srcObject === stream) {
                const code = await readFrame(preview,preview.videoWidth,preview.videoHeight,1,frame++%2 ? 960 : 640);
                if (preview.srcObject !== stream || accept(code)) break;
                if (frame === 14) hint.textContent = '少し距離を変え、Macの画面に正面から向けてください。';
                await new Promise(resolve=>setTimeout(resolve,180));
            }
        } catch {
            stopCamera();
            scanButton.disabled = false;
            hint.textContent = 'カメラを開けません。下の「写真を撮って読み取る」をお試しください。';
        }
    };
    fileInput.onchange = async () => {
        const file = fileInput.files[0];
        if (!file) return;
        fileInput.value = '';
        fileInput.disabled = scanButton.disabled = true;
        hint.textContent = '写真を解析中…';
        const image = new Image();
        image.src = URL.createObjectURL(file);
        try {
            await image.decode();
            for (const [fraction,limit] of [[1,1024],[1,640],[0.68,1440],[1,1800]]) {
                if (accept(await readFrame(image,image.naturalWidth,image.naturalHeight,fraction,limit))) return;
                await new Promise(resolve=>setTimeout(resolve,0));
            }
            hint.textContent = '読み取れませんでした。QR全体が写真の中央に大きく入るように再撮影してください。';
        } catch {
            hint.textContent = '写真を開けませんでした。カメラでの読み取りをお試しください。';
        } finally {
            URL.revokeObjectURL(image.src);
        }
        fileInput.disabled = scanButton.disabled = false;
    };
}
