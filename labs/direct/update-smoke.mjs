// Run from the repository root after build:pages. No external deployment.
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFileSync,statSync} from 'node:fs';
import assert from 'node:assert/strict';

let updated=false;
const server=createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    const path='out'+url.pathname.slice('/RadExam'.length).replace(/\/$/,'/index.html');
    if(!url.pathname.startsWith('/RadExam/')||path.includes('..')||!statSync(path,{throwIfNoEntry:false})?.isFile()){
        res.writeHead(404);res.end();return;
    }
    res.setHeader('Content-Type',path.endsWith('.js')?'text/javascript':path.endsWith('.html')?'text/html':
        path.endsWith('.css')?'text/css':'application/octet-stream');
    res.end(updated&&path==='out/sw.js' ? readFileSync(path,'utf8').replace(/VERSION = "[a-f0-9]+"/,'VERSION = "123456abc999"') : readFileSync(path));
});
const browser=await chromium.launch({channel:'chrome'});
try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const page=await browser.newPage({viewport:{width:820,height:1040}});
    if(process.argv.includes('--media'))await page.addInitScript(()=>{
        const open=indexedDB.open('RadTestLocal');
        open.onupgradeneeded=()=>{for(const name of ['custom_exams','user_progress','exam_images','exam_pdfs'])open.result.createObjectStore(name);};
        open.onsuccess=()=>open.result.close();
    });
    page.setDefaultTimeout(15000);
    page.on('dialog',d=>d.accept());
    await page.goto('http://127.0.0.1:'+server.address().port+'/RadExam/');
    await page.getByText('オフライン利用可能',{exact:true}).waitFor();
    await page.locator('#app-updates summary').click();
    await page.getByText('最新の状態です',{exact:true}).waitFor();
    await page.evaluate(()=>localStorage.setItem('radexam.test','saved'));
    updated=true;
    await page.getByText('アップデートを確認',{exact:true}).click();
    await page.getByText('あとで',{exact:true}).click();
    await Promise.all([page.waitForEvent('load'),page.getByText('新版に更新する',{exact:true}).click()]);
    await page.getByText(/アプリ情報・更新.*123456abc999/).waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('radexam.test')),'saved');
    await page.context().setOffline(true);
    await page.getByText('端末間同期',{exact:true}).click();
    await page.getByText('カメラで読み取る',{exact:true}).waitFor();
    console.log('PASS update, defer, local storage and offline sync page');
    if(process.argv.includes('--media')){
        await page.evaluate(async()=>{
            const open=indexedDB.open('RadTestLocal');
            const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
            const tx=db.transaction(['custom_exams','exam_images','exam_pdfs'],'readwrite');
            const chunk=new Uint8Array(1024*1024);
            const images=Array.from({length:96},(_,i)=>{
                chunk[0]=i;
                tx.objectStore('exam_images').put(new Blob([chunk],{type:'image/png'}),'pic'+i);
                return {storageKey:'pic'+i};
            });
            const blob=new Blob(['%PDF-1.7',...Array(32).fill(chunk)],{type:'application/pdf'});
            tx.objectStore('exam_pdfs').put({blob},'r::2025::appendix.pdf');
            const sourcePages=[{sourceType:'nuclear-appendix',pdfName:'appendix.pdf',pdfYear:2025,pageNumber:1}];
            for(const id of ['r','t','u','v'])tx.objectStore('custom_exams').put({id,name:'試験'+id,questions:[{id:1,year:2025,question:'設問',images,sourcePages:id==='r'?sourcePages:[]}]},id);
            await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
            db.close();
        });
        await page.reload();
        await page.getByText('画像・巻末図PDFの保存状況',{exact:true}).click();
        let codes;
        for(let i=0;i<2;i++){
            await page.getByRole('button',{name:'照合コードを作成',exact:true}).click();
            await page.getByText('問題画像　96 / 96件',{exact:true}).waitFor({timeout:60000});
            const next=await page.locator('#direct-sync code').allTextContents();
            assert.equal(next.length,2);
            if(codes)assert.deepEqual(next,codes);
            codes=next;
        }
        console.log('PASS offline reload and repeated 128 MiB verification');
        const home=page.getByRole('link',{name:'ホームへ戻る'}).first();
        await home.click();
        await page.locator('[data-exam-id]').first().waitFor();
        const status=page.locator('summary').filter({hasText:'最終直接同期'});
        assert.equal(await status.count(),0);
        await page.evaluate(async()=>{
            const open=indexedDB.open('RadExamDirect');
            const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
            const tx=db.transaction('peers','readwrite');
            const store=tx.objectStore('peers'),time=Date.now();
            store.put({name:'Mac',time,history:[{time,via:'QR',sent:2,received:3,seconds:4.2}]},'info:11111111');
            store.put('自宅PC','alias:11111111');
            store.put({name:'iPad',unconfirmed:{time:time+10,via:'ファイル'}},'info:22222222');
            await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
            db.close();
        });
        await page.reload();
        await status.waitFor();
        assert.match(await status.innerText(),/自宅PC.*反映未確認 1台/s);
        await status.click();
        await page.getByText(/送信 2件.*受信 3件.*4.2秒/).waitFor();
        await page.getByText(/ファイルの返信作成済み・相手の反映未確認/).waitFor();
        console.log('PASS offline home sync status, aliases and pending file receipt');
        for(const width of [390,640,641,700,744,779,780,1100,1200]){
            await page.setViewportSize({width,height:900});
            const columns=await page.locator('[data-exam-id]').first().evaluate(el=>getComputedStyle(el.parentNode).gridTemplateColumns.split(' ').length);
            assert.equal(columns,width>=1120?4:2);
        }
        console.log('PASS responsive exam columns');
        const base=page.url().split('/RadExam/')[0]+'/RadExam/';
        for(const route of ['usage','data','search','direct','privacy','terms','contact']){
            await page.goto(base+route+'/');
            await home.click();
            await page.locator('[data-exam-id]').first().waitFor();
        }
        console.log('PASS offline home links');
    }
}finally{
    await browser.close();
    server.close();
}
