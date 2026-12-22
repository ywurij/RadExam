import { _electron, chromium, webkit } from 'playwright-core';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const safari = process.argv.includes('--webkit');
const tap = process.argv.includes('--tap');
const require = createRequire(import.meta.url);
const app = await _electron.launch({
    executablePath:require('electron'), args:[resolve('main.cjs')],
    env:{...process.env,LAB_TAP:tap?'1':'0',LAB_IP:'127.0.0.1',LAB_ORIGIN:'https://radexam.test'},
    timeout:25000,
});
let browser, pc, phone;
try {
    pc = await app.firstWindow();
    pc.on('pageerror',e=>console.error(e.message));
    await pc.waitForFunction(()=>document.querySelector('#qr').naturalWidth>0);
    const image = await pc.locator('#qr').screenshot({timeout:18000});

    browser = await (safari ? webkit.launch() : chromium.launch({channel:'chrome'}));
    const ctx = await browser.newContext();
    phone = await ctx.newPage();
    let cdp;
    if (!safari) {
    cdp = await ctx.newCDPSession(phone);
    const {targetInfo} = await cdp.send('Target.getTargetInfo');
    await cdp.send('Browser.setPermission',{permission:{name:'loopback-network'},setting:'granted',origin:'https://radexam.test',browserContextId:targetInfo.browserContextId});
    await cdp.send('Browser.setPermission',{permission:{name:'local-network'},setting:'granted',origin:'https://radexam.test',browserContextId:targetInfo.browserContextId});
    }
    phone.on('pageerror',e=>console.error(e.message));
    phone.on('console',m=>console.log(m.text().slice(0,220)));
    await phone.route('https://radexam.test/**',route=>{
        const name = new URL(route.request().url()).pathname.slice(1);
        if(!['phone.html','jsQR.js','peer-v3.js','address.js','scan.js','lab.css'].includes(name)) return route.abort();
        const path = name==='jsQR.js' ? require.resolve('jsqr') : ({'address.js':'address.cjs','peer-v3.js':'peer.js'}[name] || name);
        const body = tap && name==='phone.html' ? readFileSync(path,'utf8').replace('connect-src http:',"connect-src 'none'") : readFileSync(path);
        return route.fulfill({body,
            contentType:name.endsWith('.css')?'text/css':name.endsWith('.js')?'application/javascript':'text/html'});
    });
    await phone.goto('https://radexam.test/phone.html');
    console.log(safari?'WebKit':'Chrome',browser.version());
    // Intercept a synthetic private-address request before it can leave the browser.
    let intercepted = false;
    await phone.route('http://192.168.42.42/**',route=>{
        intercepted=true;
        return route.fulfill({body:'probe',headers:{'Access-Control-Allow-Origin':'https://radexam.test'}});
    });
    const result = await phone.evaluate(async()=>{
        try {return await (await fetch('http://192.168.42.42/probe')).text();}
        catch(e) {return e.message;}
    });
    console.log('Mock LAN (no network)',result,intercepted);
    if (process.argv.includes('--camera')) {
        // Synthetic camera stream with a rotated, slightly blurred QR and a wide background.
        await phone.evaluate(async bytes => {
            const img = await createImageBitmap(new Blob([bytes],{type:'image/png'}));
            const canvas = document.createElement('canvas');
            canvas.width = 1280;
            canvas.height = 720;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#bdbdbd';
            ctx.fillRect(0,0,1280,720);
            ctx.translate(650,370);
            ctx.rotate(0.14);
            ctx.filter = 'blur(1px)';
            ctx.drawImage(img,-190,-190,380,380);
            const stream = canvas.captureStream(10);
            navigator.mediaDevices.getUserMedia = async () => {
                setInterval(()=>stream.getVideoTracks()[0]?.requestFrame(),100);
                return stream;
            };
        },new Uint8Array(image));
        await phone.locator('#scan').click();
    } else {
        await phone.locator('input').setInputFiles({name:'qr.png',mimeType:'image/png',buffer:image});
    }
    if (tap) {
        await phone.getByText(/接続をタップ|ERROR/).waitFor({timeout:18000});
        if (await phone.locator('#reply').isVisible()) {
            const opened = ctx.waitForEvent('page',{timeout:8000});
            await phone.locator('#reply').click();
            const tab = await opened;
            await tab.waitForLoadState();
            console.log('Reply accepted:',(await tab.locator('body').innerText()).includes('接続情報を受信'));
            await tab.close();
        }
    }
    if (process.argv.includes('--interrupt')) {
        await phone.getByText(/受信検証済み 16/).waitFor({timeout:15000});
        await phone.close();
        await pc.getByText(/中断|ERROR|disconnected/).waitFor({timeout:30000});
        if ((await pc.locator('#status').innerText()).includes('PASS')) throw Error('False success');
        console.log('Interruption detected');
    } else {
    if (process.argv.includes('--freeze')) {
        await phone.getByText(/受信検証済み 16/).waitFor({timeout:15000});
        await cdp.send('Page.setWebLifecycleState',{state:'frozen'});
        await new Promise(resolve=>setTimeout(resolve,3000));
        await cdp.send('Page.setWebLifecycleState',{state:'active'});
        console.log('Resumed after 3s freeze');
    }
    await phone.locator('#status').filter({hasText:/PASS|ERROR|ICE failed/}).waitFor({timeout:25000});
    for(const page of [pc,phone]) {
        if(!(await page.locator('#status').innerText()).includes('PASS')) process.exitCode=1;
    }
    }
} finally {
    for(const p of [pc,phone]) if(p && !p.isClosed()) console.log(await p.locator('#status').innerText({timeout:2000}).catch(()=>'-'));
    await browser?.close();
    await app.close();
}
