import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,symlink,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import inbox from '../electron/direct/inbox.cjs';

test('AirDrop watches only stable new files of requested kind, excludes links and unrelated text',async t=>{
    const dir=await mkdtemp(join(tmpdir(),'radexam-inbox-'));
    t.after(()=>rm(dir,{force:true,recursive:true}));
    const name=i=>join(dir,'RadExam-reply-170000000000'+i+'.txt');
    const data='RadExam-Sync-Base64-v1\nAAAA';
    await writeFile(name(0),data);
    const poll=await inbox(dir,'reply');
    await writeFile(name(1),'unrelated');
    await writeFile(name(2).replace('reply','request'),data);
    if(process.platform!=='win32') await symlink(name(0),name(3));
    await poll();
    assert.equal(await poll(),null);
    await writeFile(name(4),data);
    assert.equal(await poll(),null);
    assert.equal(new TextDecoder().decode(await poll()),data);
    assert.equal(await poll(),null);
});

test('Pages share target only hands off a valid sync attachment once',async()=>{
    const scope='https://example.org/RadExam/';
    const handlers={};
    const self={registration:{scope},addEventListener:(name,fn)=>{handlers[name]=fn;}};
    vm.runInNewContext(await readFile('scripts/pages-worker.js','utf8'),{
        self,URL,Response,crypto,FILES:[],VERSION:'test',setTimeout:()=>{}
    });
    async function post(data){
        const body=new FormData();
        body.append('sync',new Blob([data]),'RadExam-request-1700000000000.radexamsync');
        let reply;
        handlers.fetch({request:new Request(scope+'receive/',{method:'POST',body}),respondWith:p=>{reply=p;}});
        assert.equal((await reply).status,303);
        return (await reply).headers.get('location');
    }
    assert.equal(await post('invalid'),scope+'data/#receive-invalid');
    const data='RADEXAMBKENC\x01test';
    const url=await post(data);
    const token=url.split('#receive-')[1];
    function take(takeSync){
        let file;
        handlers.message({data:{takeSync},ports:[{postMessage:f=>{file=f;}}]});
        return file;
    }
    assert.equal(take('wrong'),null);
    assert.equal(await take(token).text(),data);
    assert.equal(take(token),null);
});

test('Mac detects numbered AirDrop retries and replies received before waiting for this request',async t=>{
    const dir=await mkdtemp(join(tmpdir(),'radexam-inbox-'));
    t.after(()=>rm(dir,{force:true,recursive:true}));
    const file=suffix=>join(dir,'RadExam-reply-1798514639547'+suffix+'.txt');
    const data='RadExam-Sync-Base64-v1\nAAAA';
    await writeFile(file(''),data);
    const old=await inbox(dir,'reply',Date.now()+1000);
    assert.equal(await old(),null);
    assert.equal(await old(),null);
    const recent=await inbox(dir,'reply',Date.now()-10000);
    assert.equal(await recent(),null);
    assert.equal(new TextDecoder().decode(await recent()),data);
    for(const suffix of [' 2',' 10',' (3)']){
        await writeFile(file(suffix),data);
        assert.equal(await recent(),null);
        assert.equal(new TextDecoder().decode(await recent()),data);
        assert.equal(await recent(),null);
    }
});
