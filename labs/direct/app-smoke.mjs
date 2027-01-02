// Run from repo root after build:pages and build:desktop. Isolated browser profiles only.
import {chromium} from 'playwright-core';
import {statSync,readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {signal,addresses} from '../../electron/direct/signal.mjs';
import pack from '../../electron/direct/compact.cjs';
const ip=addresses()[0];
const ipadCamera=process.argv.includes('--ipad-camera');
const ipadPermission=process.argv.includes('--ipad-permission');
const largeFile=process.argv.includes('--large-file');
const pdfFile=process.argv.includes('--pdf-file');
const pdfUpgrade=process.argv.includes('--pdf-upgrade');
let session;
const browser=await chromium.launch({channel:'chrome'});
try{
    const pages=[];
    for(const desktop of (process.argv.includes("--three")?[true,false,false]:[true,false])){
        const page=await browser.newPage({serviceWorkers:'block'});
        pages.push(page);
        page.setDefaultTimeout(largeFile?180000:6000);
        page.on('pageerror',e=>console.error(e.message));
        const root=desktop?'.next/standalone':'out';
        await page.route('**/*',async route=>{
            const u=new URL(route.request().url());
            if(u.hostname!=='test.invalid')return route.abort();
            let path=u.pathname.replace(/^\/RadExam/,'');
            if(!desktop && path==='/quiz/') path='/quiz/index.html';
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
        if(!desktop && ipadPermission){
            await page.addInitScript(()=>{
                Object.defineProperty(navigator,'maxTouchPoints',{value:5});
                Object.defineProperty(navigator,'userAgent',{value:'Macintosh'});
                navigator.permissions.query=async()=>Object.assign(new EventTarget(),{state:'prompt'});
                window.open=url=>{window.attempted=url;return null;};
            });
        }else if(!desktop && ipadCamera){
            await page.addInitScript(()=>{
                Object.defineProperty(navigator,'maxTouchPoints',{value:5});
                Object.defineProperty(navigator,'userAgent',{value:'Macintosh'});
                navigator.permissions.query=async()=>Object.assign(new EventTarget(),{state:'granted'});
                const open=window.open.bind(window);
                window.open=(url,target)=>{
                    if(url!=='about:blank'||!navigator.userActivation.isActive) return null;
                    const popup=open(url,target);
                    popup.navigator.mediaDevices.getUserMedia=()=>navigator.mediaDevices.getUserMedia();
                    window.scannerPopup=popup;
                    return popup;
                };
            });
            await page.context().route('http://**/reply/**',async route=>{
                const url=new URL(route.request().url());
                assert.equal(url.hostname,ip);
                assert.equal(route.request().headers().referer,undefined);
                url.hostname='127.0.0.1';
                const response=await fetch(url);
                assert.equal(response.status,200);
                await route.fulfill({contentType:'text/html',body:await response.text()});
            });
        }else if(!desktop) await page.addInitScript(()=>{window.open=url=>{window.attempted=url;return null;};});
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
        if(pages.length===3)continue;
        await page.locator('summary').filter({hasText:'名前を編集'}).click();
        await page.getByLabel('この端末の名前').fill(desktop?'検証Mac':'勉強用タブレット');
        await page.getByText('名前を保存',{exact:true}).first().click();
        await page.locator('summary').filter({hasText:desktop?'検証Mac':'勉強用タブレット'}).click();
        await page.getByText('ファイル共有',{exact:true}).click();
        await page.locator('input[autocomplete=off][type=password]').first().fill('only-for-this-test');
    }
    const c=pages.length===3?pages.pop():null;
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
    async function seedAppendix(includeFile){
        const tmp=await browser.newPage();
        await tmp.setContent('<style>@page {size:200px 200px;margin:0}body{margin:0}div{height:200px;background:red;break-after:page}section{height:200px;background:blue}</style><div></div><section></section>');
        const bytes=await tmp.pdf({preferCSSPageSize:true,printBackground:true});
        await tmp.close();
        await a.evaluate(async ({includeFile,bytes,largeFile})=>{
            const open=indexedDB.open('RadTestLocal');
            const db=await new Promise(resolve=>{open.onsuccess=()=>resolve(open.result);});
            const tx=db.transaction(['custom_exams','exam_pdfs'],'readwrite');
            const exams=tx.objectStore('custom_exams');
            const get=exams.get('r');
            get.onsuccess=()=>{
                const exam=get.result;
                exam.questions[0].year=2026;
                exam.questions[0].questionNumber=1;
                exam.questions[0].sourcePages=[{sourceType:'nuclear-appendix',pdfName:'appendix.pdf',pdfYear:2026,pageNumber:2,rotation:0}];
                exams.put(exam,'r');
            };
            if(includeFile){
                const extra=largeFile?Array(65).fill(new Blob([new Uint8Array(4*1024*1024)])):[];
                const blob=new Blob([Uint8Array.from(bytes),...extra],{type:'application/pdf'});
                for(const name of ['appendix.pdf','unrelated.pdf']){
                    tx.objectStore('exam_pdfs').put({examId:'r',year:2026,name,blob},'r::2026::'+name);
                }
            }
            await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject;});
            db.close();
        },{includeFile,largeFile,bytes:Array.from(bytes)});
    }
    if(pdfFile||pdfUpgrade) await seedAppendix(pdfFile);
    async function records(p){
        const toggle=p.getByText('問題・演習状況の照合',{exact:true});
        await toggle.click();
        await p.getByRole('button',{name:'問題・演習の照合コードを作成'}).click();
        await p.getByText('中断履歴　0件',{exact:true}).waitFor();
        const codes=await p.locator('#direct-sync details').filter({hasText:'問題・演習状況の照合'}).locator('code').allTextContents();
        assert.equal(codes.length,3);
        await toggle.click();
        return codes;
    }
    let desktopCodes;
    async function checkInventory(p,missing){
        const toggle=p.getByText('画像・巻末図PDFの保存状況',{exact:true});
        await toggle.click();
        await p.getByRole('button',{name:'この端末を確認'}).click();
        await p.getByText(missing?'要確認 1件':'不足はありません。',{exact:true}).waitFor();
        await p.getByText('問題画像　1 / 1件',{exact:true}).waitFor();
        await p.getByText('巻末図PDF　'+(missing?0:1)+' / 1件',{exact:true}).waitFor();
        if(missing) await p.getByText(/appendix.pdf（未保存）/).waitFor();
        await p.getByRole('button',{name:'照合コードを作成'}).click();
        const codes=p.locator('#direct-sync details').filter({hasText:'画像・巻末図PDFの保存状況'}).locator('code');
        await codes.first().waitFor();
        const values=await codes.allTextContents();
        assert.equal(values.length,missing?1:2);
        if(p===a) desktopCodes=values;
        else assert.deepEqual(values,desktopCodes.slice(0,values.length));
        console.log('PASS comparison codes',missing?'missing PDF excluded':'both categories');
        await toggle.click();
    }
    async function checkAppendix(){
        if(pdfUpgrade){
            assert.deepEqual(await records(a),await records(b));
            console.log('PASS record codes match after QR');
            await checkInventory(b,false);
            console.log('PASS media inventory after PDF backfill');
        }
        const keys=await b.evaluate(async()=>{
            const open=indexedDB.open('RadTestLocal');
            const db=await new Promise(resolve=>{open.onsuccess=()=>resolve(open.result);});
            const query=db.transaction('exam_pdfs').objectStore('exam_pdfs').getAllKeys();
            return new Promise(resolve=>{query.onsuccess=()=>{db.close();resolve(query.result);};});
        });
        assert.deepEqual(keys,['r::2026::appendix.pdf']);
        if(largeFile){
            const size=await b.evaluate(async()=>{
                const open=indexedDB.open('RadTestLocal');
                const db=await new Promise(resolve=>{open.onsuccess=()=>resolve(open.result);});
                const req=db.transaction('exam_pdfs').objectStore('exam_pdfs').get('r::2026::appendix.pdf');
                return new Promise(resolve=>{req.onsuccess=()=>{db.close();resolve(req.result.blob.size);};});
            });
            assert.ok(size>260*1024*1024);
            console.log('PASS 260 MiB file persisted and subsequent QR skipped unchanged PDF');
            return;
        }
        await b.goto('https://test.invalid/RadExam/quiz/?exam=r&year=all&count=1');
        await b.getByText('巻末図（別紙）',{exact:true}).waitFor();
        await b.waitForFunction(()=>Array.from(document.querySelectorAll('canvas')).some(canvas=>{
            const [r,g,b]=canvas.getContext('2d').getImageData(50,50,1,1).data;
            return r<10 && g<10 && b>240;
        }));
        console.log('PASS only referenced PDF stored and page 2 rendered in mobile quiz');
    }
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
        if(largeFile && from===a){
            const path=await downloaded.path();
            const size=statSync(path).size;
            assert.ok(size>256*1024*1024 && size<262*1024*1024);
            console.log('PASS binary download size',size);
            await to.locator('label').filter({hasText:'依頼・返信ファイル'}).locator('input').setInputFiles(path);
            await to.getByText(button,{exact:true}).click();
            return;
        }
        const file={name:downloaded.suggestedFilename(),mimeType:'application/octet-stream',buffer:readFileSync(await downloaded.path())};
        const select=p=>p.locator('label').filter({hasText:'依頼・返信ファイル'}).locator('input');
        if(process.argv.includes('--recovery') && from===a){
            await select(a).setInputFiles(file);
            await a.getByText(/この端末で作った依頼です/).waitFor();
            await a.getByText(/依頼（request）/).waitFor();
            const password=b.locator('input[type=password]').first();
            await password.fill('wrong-password-123');
            await select(b).setInputFiles(file);
            await b.getByText('同じファイルで再試行',{exact:true}).waitFor();
            await password.fill('only-for-this-test');
            await b.getByText('同じファイルで再試行',{exact:true}).click();
            console.log('PASS own-file warning and password retry');
        }else await select(to).setInputFiles(file);
        await to.getByText(button,{exact:true}).click();
    }
    try{
        for(const p of [a,b]){
            const input=p.locator('#direct-password');
            await p.getByRole('button',{name:'表示',exact:true}).click();
            assert.equal(await input.getAttribute('type'),'text');
            assert.equal(await input.inputValue(),'only-for-this-test');
            await p.getByRole('button',{name:'隠す',exact:true}).click();
            assert.equal(await input.getAttribute('type'),'password');
            await p.getByRole('button',{name:'表示',exact:true}).click();
            await p.evaluate(()=>window.dispatchEvent(new Event('blur')));
            await p.locator('#direct-password[type=password]').waitFor();
        }
        console.log('PASS password visibility and remasking');
        await a.getByText('依頼ファイルを作成',{exact:true}).click();
        await send(a,b,'反映して返信を作成');
        await send(b,a,'反映して完了');
        await a.getByText('同期が完了しました。',{exact:true}).waitFor();
        for(const page of pages)assert.deepEqual(await db(page),['設問',true,5]);
        console.log('PASS file round trip and IndexedDB');
        if(pdfUpgrade) await seedAppendix(true);
        if(!process.argv.includes('--large')) await db(b,'edit');
        if(!ip)throw Error('No private IP for local RTC test');
        for(const p of pages)await p.getByText('同じLANでQR接続',{exact:true}).click();
        if(pdfUpgrade){
            const mac=await records(a),mobile=await records(b);
            assert.deepEqual(mac.slice(0,2),mobile.slice(0,2));
            assert.notEqual(mac[2],mobile[2]);
            console.log('PASS record codes isolate unsynced progress');
            await checkInventory(a,false);
            await checkInventory(b,true);
            console.log('PASS missing PDF identified before QR');
        }
        await a.getByText('QRコードを表示',{exact:true}).click();
        if(process.argv.includes('--recovery')){
            const first=await a.locator('svg:has(path)').filter({visible:true}).first().screenshot();
            await b.locator('input[capture]').setInputFiles({name:'old.png',mimeType:'image/png',buffer:first});
            await b.getByText('QRを読み取り直す',{exact:true}).click();
            await a.getByText('新しいQRを表示',{exact:true}).click();
            await b.getByText('カメラで読み取る',{exact:true}).waitFor();
            console.log('PASS QR restart before connection');
        }
        const image=await a.locator('svg:has(path)').filter({visible:true}).first().screenshot();
        if(ipadCamera||ipadPermission||process.argv.includes('--camera')){
            if(ipadPermission){
                await b.evaluate(()=>{
                    navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{window.grant=resolve;});
                });
                const start=b.getByText('カメラで読み取る',{exact:true});
                await start.click();
                await b.getByText('キャンセル',{exact:true}).waitFor();
                assert.equal(await b.evaluate(()=>window.attempted),undefined);
                await b.getByText('キャンセル',{exact:true}).click();
                await b.evaluate(()=>{
                    window.grant({getTracks:()=>[{stop:()=>{window.released=true;}}]});
                });
                await b.waitForFunction(()=>window.released);
                await b.evaluate(()=>{
                    navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied','NotAllowedError');};
                });
                await start.click();
                await b.getByText(/カメラの利用が許可されませんでした/).waitFor();
                console.log('PASS pending permission cancellation, late stream release and retry after denial');
            }
            await b.evaluate(async bytes=>{
                const bitmap=await createImageBitmap(new Blob([Uint8Array.from(bytes)],{type:'image/png'}));
                const canvas=document.createElement('canvas');
                canvas.width=canvas.height=bitmap.width;
                const ctx=canvas.getContext('2d');
                navigator.mediaDevices.getUserMedia=async()=>{
                    Object.defineProperty(document,'hidden',{configurable:true,value:true});
                    document.dispatchEvent(new Event('visibilitychange'));
                    setTimeout(()=>{
                        delete document.hidden;
                        document.dispatchEvent(new Event('visibilitychange'));
                    },100);
                    const stream=canvas.captureStream(10);
                    window.testStream=stream;
                    setTimeout(()=>ctx.drawImage(bitmap,0,0),200);
                    return stream;
                };
            },Array.from(image));
            await b.getByText(ipadCamera?'別画面で読み取り自動接続を試す':'カメラで読み取る',{exact:true}).click();
            await b.waitForFunction(()=>window.testStream && !window.testStream.active);
            console.log('PASS camera stopped after automatic scan');
        }else await b.locator('input[capture]').setInputFiles({name:'code.png',mimeType:'image/png',buffer:image});
        if(ipadCamera){
            await b.waitForFunction(()=>window.scannerPopup?.closed);
            console.log('PASS camera tap, automatic answer navigation and scanner close');
        }else{
            const address=await b.locator('a').filter({hasText:'接続する（'}).getAttribute('href');
            assert.equal(await b.evaluate(()=>window.attempted),address);
            const url=new URL(address);
            url.hostname='127.0.0.1';
            assert.equal((await fetch(url)).status,200);
        }
        await a.getByText(/接続先　勉強用タブレット/).waitFor();
        assert.match(await a.locator('select').filter({hasText:'初回・全件'}).inputValue(),/^[0-9a-f-]{36}$/);
        if(process.argv.includes('--large')){
            await largeRoundTrip(a,b,pages,db);
        }else await normalRoundTrip();
        async function normalRoundTrip(){
            await a.getByText('接続先に送信',{exact:true}).click();
            await b.getByText(pdfUpgrade?/依頼 1件/:/依頼 0件/).waitFor();
            await b.getByText('反映して返信を作成',{exact:true}).click();
            await a.getByText(/返信 1件/).waitFor();
            await a.getByText('反映して完了',{exact:true}).click();
            await b.getByText('両端末で同期が完了しました。',{exact:true}).waitFor();
            await a.waitForTimeout(300);
            await a.getByText('同期が完了しました。',{exact:true}).waitFor();
            for(const page of pages)assert.deepEqual(await db(page),['設問',false,5]);
            console.log('PASS QR + WebRTC delta');
            for(const p of [a,b]){
                const toggle=p.locator('summary').filter({hasText:'最終同期'});
                await toggle.click();
                const row=p.locator('#direct-sync li').filter({hasText:'QR　送信'}).first();
                await row.getByText('送受信の内訳',{exact:true}).click();
                assert.ok((await row.innerText()).includes((p===a?'受信':'送信')+'　演習状況 1件、画像・PDFなし'));
                if(pdfUpgrade) assert.ok((await row.innerText()).includes((p===a?'送信':'受信')+'　巻末図PDF 1件'));
                await toggle.click();
            }
            console.log('PASS QR history shows mirrored send and receive counts');
            if(pdfUpgrade||pdfFile) return checkAppendix();
            for(const p of pages){
                await p.getByRole('button',{name:/との自動同期を許可/}).click();
                await p.getByText(/この端末で許可しました/).waitFor();
            }
            if(process.argv.includes('--restart')){
                for(const p of [a,b]){
                    await p.reload();
                    const saved=await p.evaluate(()=>new Promise((resolve,reject)=>{
                        const req=indexedDB.open('RadExamDirect');
                        req.onsuccess=()=>{
                            const db=req.result;
                            const get=db.transaction('peers').objectStore('peers').get('local-scan');
                            get.onsuccess=()=>{resolve(get.result);db.close();};
                            get.onerror=()=>reject(get.error);
                        };
                    }));
                    assert.ok(JSON.parse(saved.body).length);
                    await p.getByRole('button',{name:'同じLANでQR接続',pressed:true}).waitFor();
                }
                console.log('PASS local comparison index survived both reloads');
            }
            await b.exposeFunction('postAnswer',async address=>{
                const endpoint=new URL(address);
                endpoint.hostname='127.0.0.1';
                assert.equal((await fetch(endpoint)).status,200);
            });
            await b.evaluate(()=>{window.open=url=>window.postAnswer(url);});
            async function scan(phone=b){
                await a.getByText('QRコードを表示',{exact:true}).click();
                const next=await a.locator('svg:has(path)').filter({visible:true}).first().screenshot();
                await phone.locator('input[capture]').setInputFiles({name:'next.png',mimeType:'image/png',buffer:next});
            }
            await db(b,'progress');
            await scan();
            await b.getByText('両端末で同期が完了しました。',{exact:true}).waitFor();
            for(const p of pages)assert.deepEqual(await db(p),['設問',true,5]);
            console.log('PASS trusted QR auto sync without send/apply taps');
            if(process.argv.includes('--history')){
                await scan();
                await a.locator('#direct-sync li').first().getByText('変更なし',{exact:true}).waitFor({state:'attached'});
                await b.locator('#direct-sync li').first().getByText('変更なし',{exact:true}).waitFor({state:'attached'});
                console.log('PASS zero-delta history');
            }
            if(c){
                await c.exposeFunction('postAnswer',async address=>{
                    const endpoint=new URL(address);
                    endpoint.hostname='127.0.0.1';
                    assert.equal((await fetch(endpoint)).status,200);
                });
                await c.evaluate(()=>{window.open=url=>window.postAnswer(url);});
                await scan(c);
                await a.getByText('接続先に送信',{exact:true}).click();
                await c.getByText('反映して返信を作成',{exact:true}).click();
                await a.getByText('反映して完了',{exact:true}).click();
                await c.getByText('両端末で同期が完了しました。',{exact:true}).waitFor();
                assert.deepEqual(await db(c),['設問',true,5]);
                for(const p of [a,c]){
                    await p.getByRole('button',{name:/との自動同期を許可/}).click();
                    await p.getByText(/この端末で許可しました/).waitFor();
                }
                await db(c,'edit');
                for(const mobile of [c,b]){
                    await scan(mobile);
                    await a.getByText('QRコードを表示',{exact:true}).waitFor();
                    await mobile.getByText('両端末で同期が完了しました。',{exact:true}).waitFor();
                }
                for(const p of [a,b,c])assert.deepEqual(await db(p),['設問',false,5]);
                await a.reload();
                await a.locator('summary').filter({hasText:'最終同期'}).click();
                const history=a.locator('#direct-sync details').filter({hasText:'直近10回分'});
                assert.equal(await history.locator('section').count(),2);
                assert.ok(await history.locator('li').filter({hasText:/QR.*秒/}).count()>=5);
                assert.equal(await history.locator('li').filter({hasText:'ファイル'}).count(),1);
                console.log('PASS 3 profiles, two-way relay and persistent per-peer QR/file history');
                return;
            }
            for(const p of pages)await p.evaluate(async text=>{
                const open=indexedDB.open('RadTestLocal');
                const db=await new Promise(resolve=>{open.onsuccess=()=>resolve(open.result);});
                const tx=db.transaction('custom_exams','readwrite');
                const exams=tx.objectStore('custom_exams');
                const get=exams.get('r');
                get.onsuccess=()=>{
                    const exam=get.result;
                    exam.questions[0].explanation=text;
                    exams.put(exam,'r');
                };
                await new Promise(resolve=>{tx.oncomplete=resolve;});
                db.close();
            },p===a?'desktop':'mobile');
            await scan();
            await b.getByText(/競合 1件/).waitFor();
            await b.locator('article').first().getByRole('radio').first().click();
            await b.getByText('反映して返信を作成',{exact:true}).click();
            await b.getByText('両端末で同期が完了しました。',{exact:true}).waitFor();
            console.log('PASS automatic sync pauses for mobile conflict and resumes');
            await a.locator('summary').filter({hasText:'最終同期'}).click();
            await a.getByText('自動同期を解除',{exact:true}).click();
            await a.getByText('自動同期を解除しました。',{exact:true}).waitFor();
            await scan();
            await a.getByText('接続先に送信',{exact:true}).waitFor();
            console.log('PASS one-sided revocation restores manual send');
            for(const page of pages){
                await page.getByText('ファイル共有',{exact:true}).click();
                await page.locator('input[autocomplete=off][type=password]').first().fill('only-for-this-test');
                await page.evaluate(async word=>{
                    const store=indexedDB.open('RadTestLocal');
                    const db=await new Promise(resolve=>{store.onsuccess=()=>resolve(store.result);});
                    const tx=db.transaction('custom_exams','readwrite');
                    const exams=tx.objectStore('custom_exams');
                    const get=exams.get('r');
                    get.onsuccess=()=>exams.put({...get.result,questions:Array.from({length:12},(_,i)=>({
                        id:String(2026001+i),question:'設問',explanation:'共通の説明'+word,year:2026,questionNumber:i+1,
                        ...(i===0?{images:get.result.questions[0].images}:{})
                    }))},'r');
                    await new Promise(resolve=>{tx.oncomplete=resolve;});
                    db.close();
                },page===a?'Mac':'タブレット');
            }
            await a.getByText('依頼ファイルを作成',{exact:true}).click();
            const download=a.waitForEvent('download');
            await a.getByText('保存する',{exact:true}).first().click();
            await b.locator('label').filter({hasText:'依頼・返信ファイル'}).locator('input').setInputFiles(await (await download).path());
            await b.getByText(/競合 12件/).waitFor();
            assert.equal(await b.locator('article').count(),8);
            await b.locator('article').first().getByRole('radio').first().click();
            b.on('dialog',dialog=>dialog.accept());
            await b.getByText(/未選択11件に検証Mac/).click();
            await b.getByText('直前の一括選択を取り消す').click();
            await b.getByText(/未選択11件に検証Mac/).click();
            await b.evaluate(async()=>{
                const store=indexedDB.open('RadTestLocal');
                const db=await new Promise(resolve=>{store.onsuccess=()=>resolve(store.result);});
                const tx=db.transaction('custom_exams','readwrite');
                const exams=tx.objectStore('custom_exams');
                const get=exams.get('r');
                get.onsuccess=()=>{
                    const exam=get.result;
                    exam.questions[1].explanation='確認中に変更';
                    exams.put(exam,'r');
                };
                await new Promise(resolve=>{tx.oncomplete=resolve;});
                db.close();
            });
            await b.getByText('反映して返信を作成',{exact:true}).click();
            await b.getByText(/確認中の変更を再比較/).waitFor();
            await b.getByText(/未選択1件に検証Mac/).click();
            await b.getByText('反映して返信を作成',{exact:true}).click();
            await b.getByText(/反映済みです。返信/).waitFor();
            console.log('PASS conflict review, pagination and undo');
        }
    }finally{
        for(const page of pages)console.log(await page.locator('[role=status]').allTextContents());
    }
}finally{session?.close();await browser.close();}

async function largeRoundTrip(a,b,pages,db){
    const count=Number(process.env.RADEXAM_TEST_IMAGES||65);
    for(const p of pages) {
        await p.exposeFunction('reportStatus',text=>console.log(p===a?'PC':'mobile',text));
        await p.evaluate(()=>{
            let prev='';
            new MutationObserver(()=>{
                const text=document.querySelector('#direct-sync > [role=status]')?.textContent;
                if(text!==prev && !text?.includes('画像送信中') && !text?.includes('画像受信中')){
                    prev=text;window.reportStatus(text);
                }
            }).observe(document.body,{subtree:true,childList:true,characterData:true});
        });
    }
    for(const p of pages)p.setDefaultTimeout(180000);
    await a.evaluate(async n=>{
        const open=indexedDB.open('RadTestLocal');
        const db=await new Promise(resolve=>{open.onsuccess=()=>resolve(open.result);});
        const tx=db.transaction(['custom_exams','exam_images'],'readwrite');
        const exams=tx.objectStore('custom_exams');
        const get=exams.get('r');
        get.onsuccess=()=>{
            const exam=get.result, bytes=new Uint8Array(4*1024*1024);
            for(let i=0;i<n;i++){
                bytes[0]=i;
                const id='bulk'+i;
                tx.objectStore('exam_images').put(new Blob([bytes],{type:'image/png'}),id);
                exam.questions[0].images.push({path:'local-image://'+id});
            }
            exams.put(exam,'r');
        };
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject;});
        db.close();
    },count);
    await b.evaluate(()=>{
        const send=RTCDataChannel.prototype.send;
        RTCDataChannel.prototype.send=function(value){
            if(value==='next:3'){
                RTCDataChannel.prototype.send=send;
                this.close();
                return;
            }
            if(typeof value==='string' && value.startsWith('next:'))window.lastAck=value;
            return send.call(this,value);
        };
    });
    const started=Date.now();
    await a.locator('select').filter({hasText:'初回・全件'}).selectOption('');
    await a.getByText('接続先に送信',{exact:true}).click();
    await b.getByText(/検証済みの画像を/).waitFor();
    await a.getByText('QRコードを表示',{exact:true}).waitFor();
    const size=()=>b.evaluate(async()=>{
        const open=indexedDB.open('RadTestLocal');
        const db=await new Promise(resolve=>{open.onsuccess=()=>resolve(open.result);});
        const tx=db.transaction('exam_images');
        const result=tx.objectStore('exam_images').count();
        await new Promise(resolve=>{tx.oncomplete=resolve;});
        db.close();return result.result;
    });
    assert.equal(await size(),1);
    console.log('PASS interrupted transfer left IndexedDB unchanged');
    await b.evaluate(()=>{
        const send=RTCDataChannel.prototype.send;
        RTCDataChannel.prototype.send=function(value){
            if(typeof value==='string' && value.startsWith('next:'))window.firstAck??=value;
            return send.call(this,value);
        };
    });
    await a.getByText('QRコードを表示',{exact:true}).click();
    const again=await a.locator('svg:has(path)').filter({visible:true}).first().screenshot();
    await b.locator('input[capture]').setInputFiles({name:'retry.png',mimeType:'image/png',buffer:again});
    const retry=new URL(await b.locator('a').filter({hasText:'接続する（'}).getAttribute('href'));
    retry.hostname='127.0.0.1';
    assert.equal((await fetch(retry)).status,200);
    await a.getByText('接続先に送信',{exact:true}).waitFor();
    await a.locator('select').filter({hasText:'初回・全件'}).selectOption('');
    await a.getByText('接続先に送信',{exact:true}).click();
    await b.getByText('反映して返信を作成',{exact:true}).waitFor();
    assert.equal(await b.evaluate(()=>window.firstAck),'next:3');
    // A full import over an existing question needs explicit image replacement.
    if(await b.locator('article').count()){
        b.once('dialog',d=>d.accept());
        await b.getByText(/未選択.+件に検証Mac/).click();
    }
    await b.getByText('反映して返信を作成',{exact:true}).click();
    await a.getByText('反映して完了',{exact:true}).click();
    await b.getByText('両端末で同期が完了しました。',{exact:true}).waitFor();
    assert.equal(await size(),count+1);
    console.log('PASS',count*4,'MiB resumed and committed',Date.now()-started,'ms');
    // A subsequent progress change must not transfer any image frames in either direction.
    await db(b,'edit');
    for(const p of pages){
        await p.getByRole('button',{name:/との自動同期を許可/}).click();
        await p.getByText(/この端末で許可しました/).waitFor();
        await p.evaluate(()=>{
            window.framesSent=0;
            const send=RTCDataChannel.prototype.send;
            RTCDataChannel.prototype.send=function(value){
                if(value==='frame')window.framesSent++;
                return send.call(this,value);
            };
        });
    }
    const deltaStart=Date.now();
    await a.getByText('QRコードを表示',{exact:true}).click();
    const code=await a.locator('svg:has(path)').filter({visible:true}).first().screenshot();
    await b.locator('input[capture]').setInputFiles({name:'delta.png',mimeType:'image/png',buffer:code});
    const endpoint=new URL(await b.locator('a').filter({hasText:'接続する（'}).getAttribute('href'));
    endpoint.hostname='127.0.0.1';
    assert.equal((await fetch(endpoint)).status,200);
    await b.getByText('両端末で同期が完了しました。',{exact:true}).waitFor();
    for(const p of pages){
        assert.equal(await p.evaluate(()=>window.framesSent),0);
        assert.deepEqual(await db(p),['設問',false,5]);
    }
    console.log('PASS progress-only delta, zero image frames',Date.now()-deltaStart,'ms');
}
