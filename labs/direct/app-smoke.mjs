// Run from repo root after build:pages and build:desktop. Isolated browser profiles only.
import {chromium} from 'playwright-core';
import {statSync,readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {signal,addresses} from '../../electron/direct/signal.mjs';
import pack from '../../electron/direct/compact.cjs';
const ip=addresses()[0];
let session;
const browser=await chromium.launch({channel:'chrome'});
try{
    const pages=[];
    for(const desktop of [true,false]){
        const page=await browser.newPage({serviceWorkers:'block'});
        pages.push(page);
        page.setDefaultTimeout(6000);
        page.on('pageerror',e=>console.error(e.message));
        const root=desktop?'.next/standalone':'out';
        await page.route('**/*',async route=>{
            const u=new URL(route.request().url());
            if(u.hostname!=='test.invalid')return route.abort();
            const path=u.pathname.replace(/^\/RadExam/,'');
            const file=root+(path.startsWith('/sync')?(desktop?'/.next/server/app/sync.html':'/sync/index.html'):desktop?path.replace('/_next/','/.next/'):path);
            if(!file.startsWith(root+'/')||!statSync(file,{throwIfNoEntry:false})?.isFile())return route.abort();
            return route.fulfill({path:file});
        });
        await page.addInitScript(()=>{
            const init=indexedDB.open('RadTestLocal');
            init.onupgradeneeded=()=>{for(const k of ['custom_exams','user_progress','exam_images','exam_pdfs'])init.result.createObjectStore(k);};
            init.onsuccess=()=>init.result.close();
        });
        if(desktop&&ip){
            await page.exposeFunction('bridge',async(op,host,offer)=>{
                if(op==='list')return [ip];
                if(op==='answer')return session?.answer;
                if(op==='close')return session?.close();
                const sdp=offer.sdp.replace(/[\w-]+\.local/g,ip);
                session=await signal('127.0.0.1','https://test.invalid');
                session.publish(offer);
                const compact=pack(sdp,ip);
                assert.ok(compact);
                return session.qr.replace('127.0.0.1',ip)+':'+compact;
            });
            await page.addInitScript(()=>{window.radexamDirect={signal:window.bridge};});
        }
        if (!desktop && process.argv.includes('--text-share')) {
            await page.addInitScript(()=>{
                // Mimic Chrome accepting a custom extension at preflight but rejecting it at share time.
                navigator.canShare=()=>true;
                navigator.share=async({files})=>{
                    if (files[0].type!=='text/plain' || !/^[^.]+\.txt$/.test(files[0].name)) {
                        throw new DOMException('File type denied','NotAllowedError');
                    }
                    if (!navigator.userActivation.isActive) throw Error('No user activation');
                    window.sharedFile={name:files[0].name,text:await files[0].text()};
                };
            });
        }
        await page.goto('https://test.invalid'+(desktop?'/sync':'/RadExam/sync/'));
        await page.getByText('ファイル共有',{exact:true}).click();
        await page.locator('input[autocomplete=off][type=password]').first().fill('only-for-this-test');
    }
    const [a,b]=pages;
    const db=(page,write)=>page.evaluate(async seed=>{
        const open=indexedDB.open('RadTestLocal');
        open.onupgradeneeded=()=>{for(const name of ['custom_exams','user_progress','exam_images'])open.result.createObjectStore(name);};
        const db=await new Promise((res,rej)=>{open.onsuccess=()=>res(open.result);open.onerror=rej;});
        const tx=db.transaction(['custom_exams','user_progress','exam_images'],'readwrite');
        if(seed==='exam'){
            tx.objectStore('exam_images').put(new Blob(['image'],{type:'image/png'}),'pic');
            tx.objectStore('custom_exams').put({name:'試験',id:'r',questions:[{id:'2026001',question:'設問',images:[{path:'local-image://pic'}]}]},'r');
        }
        if(seed==='edit')tx.objectStore('user_progress').put({favorite:false},'q');
        if(seed==='progress')tx.objectStore('user_progress').put({favorite:true},'q');
        const exam=tx.objectStore('custom_exams').get('r'), progress=tx.objectStore('user_progress').get('q'),img=tx.objectStore('exam_images').get('pic');
        await new Promise(res=>{tx.oncomplete=res;});
        db.close();
        return [exam.result?.questions[0]?.question,progress.result?.favorite,img.result?.size];
    },write);
    await db(a,'exam');await db(b,'progress');
    async function send(from,to,button){
        if(from===b && process.argv.includes('--text-share')){
            await from.getByText('共有する',{exact:true}).click();
            await from.waitForFunction(()=>window.sharedFile);
            const {name,text}=await from.evaluate(()=>window.sharedFile);
            assert.ok(name.endsWith('.txt'));
            await to.locator('label').filter({hasText:'依頼・返信ファイル'}).locator('input').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(text)});
            await to.getByText(button,{exact:true}).click();
            console.log('PASS text-only Web Share mock');
            return;
        }
        const event=from.waitForEvent('download');
        await from.getByText('保存する',{exact:true}).first().click();
        const downloaded=await event;
        const file={name:downloaded.suggestedFilename(),mimeType:'application/octet-stream',buffer:readFileSync(await downloaded.path())};
        await to.locator('label').filter({hasText:'依頼・返信ファイル'}).locator('input').setInputFiles(file);
        await to.getByText(button,{exact:true}).click();
    }
    try{
        await a.getByText('依頼ファイルを作成',{exact:true}).click();
        await send(a,b,'反映して返信を作成');
        await send(b,a,'反映して完了');
        await a.getByText('同期が完了しました。',{exact:true}).waitFor();
        for(const page of pages)assert.deepEqual(await db(page),['設問',true,5]);
        console.log('PASS file round trip and IndexedDB');
        await db(b,'edit');
        if(!ip)throw Error('No private IP for local RTC test');
        for(const p of pages)await p.getByText('同じLANでQR接続',{exact:true}).click();
        await a.getByText('QRコードを表示',{exact:true}).click();
        const image=await a.locator('svg:has(path)').filter({visible:true}).first().screenshot();
        await b.locator('input[capture]').setInputFiles({name:'code.png',mimeType:'image/png',buffer:image});
        const address=await b.locator('a').filter({hasText:'接続する（'}).getAttribute('href');
        const url=new URL(address);
        url.hostname='127.0.0.1';
        assert.equal((await fetch(url)).status,200);
        assert.match(await a.locator('select').filter({hasText:'初回・全件'}).inputValue(),/^[0-9a-f-]{36}$/);
        await a.getByText('接続先に送信',{exact:true}).click();
        await b.getByText(/依頼 0件/).waitFor();
        await b.getByText('反映して返信を作成',{exact:true}).click();
        await a.getByText(/返信 1件/).waitFor();
        await a.getByText('反映して完了',{exact:true}).click();
        await b.getByText('両端末で同期が完了しました。',{exact:true}).waitFor();
        await a.waitForTimeout(300);
        await a.getByText('同期が完了しました。',{exact:true}).waitFor();
        for(const page of pages)assert.deepEqual(await db(page),['設問',false,5]);
        console.log('PASS QR + WebRTC delta');
    }finally{
        for(const page of pages)console.log(await page.locator('[role=status]').allTextContents());
    }
}finally{session?.close();await browser.close();}
