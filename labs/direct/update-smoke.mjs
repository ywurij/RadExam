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
}finally{
    await browser.close();
    server.close();
}
