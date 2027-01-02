import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareBulk,startBulk,retryCache} from '../src/lib/direct/bulk.mjs';
import {snapshot,packet,inspect,merge} from '../src/lib/direct/protocol.mjs';
import {reviewRows,bulk} from '../src/lib/direct/review.mjs';
import {fingerprint} from '../src/lib/direct/fields.mjs';

const from=crypto.randomUUID(),to=crypto.randomUUID(),pass='bulk-test-only-01';
const empty={images:{},exams:{},sessions:[],progress:{}};
const image=byte=>new Blob([Uint8Array.of(byte)],{type:'image/png'});

test('binary image hashes match previous file format and delta omits unchanged images',async()=>{
    assert.deepEqual(await fingerprint('images',image(97)),await fingerprint('images','data:image/png;base64,YQ=='));
    const snap=await snapshot({...empty,images:{a:image(97),b:image(98)}});
    const local=await snapshot({...empty,images:{a:image(97),b:image(99)}});
    const msg=packet(local,from,to,snap);
    assert.deepEqual(msg.changes.map(([key])=>JSON.parse(key)[1]),['b']);
    const transfer=await prepareBulk(msg,pass);
    assert.equal(transfer.total,1);
    const rx=await startBulk(transfer.manifest,pass,from,to,retryCache());
    assert.throws(()=>rx.finish());
    await rx.accept(await transfer.frame(0));
    const result=rx.finish();
    const plan=await inspect(snap,result,to);
    assert.equal(plan.conflicts.length,0);
    assert.equal(await plan.incoming.get('["images","b"]').text(),'c');
});

test('damaged, incomplete, reordered and wrong-peer transfers cannot complete; retry reuses only verified data',async()=>{
    const images=Object.fromEntries(Array.from({length:130},(_,i)=>[String(i),image(i)]));
    const msg=packet(await snapshot({...empty,images}),from,to);
    const tx=await prepareBulk(msg,pass);
    const cache=retryCache();
    const open=()=>startBulk(tx.manifest,pass,from,to,cache);
    await assert.rejects(startBulk(tx.manifest,pass,to,from,cache));
    const rx=await open();
    const frame=await tx.frame(0);
    await assert.rejects(rx.accept(await tx.frame(1)));
    await assert.rejects(rx.accept(frame.slice(1)));
    const bytes=new Uint8Array(await frame.arrayBuffer());
    bytes[16]^=1;
    await assert.rejects(rx.accept(new Blob([bytes])));
    assert.equal(rx.advance().done,0);
    await rx.accept(frame);
    assert.throws(()=>rx.finish());
    const retry=await open();
    assert.equal(retry.advance().reused,128);
    await retry.accept(await tx.frame(1));
    assert.equal(retry.finish().changes.length,130);
    cache.clear();
    assert.equal((await open()).advance().reused,0);
});

test('image limits are checked before allocating transfer buffers',async()=>{
    const over={size:32*1024*1024+1,type:'image/png'};
    const key='["images","a"]';
    await assert.rejects(prepareBulk({format:'radexam-sync-2',changes:[[key,over]],hashes:{[key]:'hash'}},pass),/32 MiB/);
    await assert.rejects(prepareBulk({format:'radexam-sync-2',changes:Array(33).fill([key,{...over,size:over.size-1}]),hashes:{[key]:'hash'}},pass),/1 GiB/);
});

test('5000 edits, 1000 conflicts, bulk resolution preserves explicit choices',async()=>{
    const data=(side,n)=>({...empty,exams:{r:{id:'r',name:'試験',questions:Array.from({length:5000},(_,i)=>({
        id:String(i+1),question:'設問',explanation:i<n?side:'base'
    }))}}});
    const before=await snapshot(data('base',0));
    const localData=data('local',1000), local=await snapshot(localData);
    const msg=packet(await snapshot(data('remote',5000)),from,to,before);
    const plan=await inspect(local,msg,to);
    assert.equal(plan.incoming.size,5000);
    const rows=reviewRows({plan,local,data:localData});
    assert.equal(rows.length,1000);
    const choices=bulk(rows,{[rows[0].id]:'local'},'remote');
    const qs=merge(localData,local,plan,choices).exams.r.questions;
    assert.equal(qs.filter(q=>q.explanation==='remote').length,4999);
    assert.equal(qs[0].explanation,'local');
});

test('mobile reply with multiple media crosses send windows and checks offsets',async()=>{
    const {encodeSegment,decodeSegment}=await import('../src/lib/direct/rtc.mjs');
    const images={a:image(5),b:new Blob([new Uint8Array(300001)],{type:'image/png'})};
    const tx=await prepareBulk(packet(await snapshot({...empty,images}),from,to,{},crypto.randomUUID()),pass);
    const rx=await startBulk(tx.manifest,pass,from,to,retryCache());
    const frame=await tx.frame(0);
    const parts=[];
    let received=0;
    for(let i=0;i<frame.size;i+=262144){
        const bytes=new Uint8Array(await frame.slice(i,i+262144).arrayBuffer());
        for(let j=0;j<bytes.length;j+=12000){
            const text=encodeSegment(bytes.subarray(j,j+12000),i+j);
            const part=decodeSegment(text,received);
            received+=part.byteLength;
            assert.throws(()=>decodeSegment(text,received),/順序/);
            parts.push(part);
        }
    }
    await assert.rejects(rx.accept(new Blob(parts.slice(1))),/予定 300030 B/);
    await rx.accept(new Blob(parts));
    assert.equal(rx.finish().changes.length,2);
});

test('oversized iPad read requires a verified replacement and review, never a truncated reply',async()=>{
    const imageKey='["images","a"]';
    const original=new Blob([new Uint8Array(1139978)],{type:'image/png'});
    const bad=new Blob([original],{type:original.type});
    bad.arrayBuffer=async()=>new ArrayBuffer(4042515);
    const data={...empty,images:{a:bad}};
    const pc=await snapshot({...empty,images:{a:original}});
    const full=packet(pc,from,to);
    await assert.rejects(snapshot(data),/4042515\/1139978/);
    await assert.rejects(snapshot(data,null,{repairFrom:[]}),/すべて再送/);
    const local=await snapshot(data,null,{repairFrom:full.changes});
    assert.throws(()=>packet(local,to,from),/送信できません/);
    await assert.rejects(inspect(local,{...full,changes:[[imageKey,image(1)]]},to));
    const plan=await inspect(local,full,to);
    assert.equal(plan.restored,1);
    assert.equal(plan.repairs,1);
    const repaired=merge(data,local,plan,{});
    assert.equal(repaired.images.a,original);
    assert.deepEqual(packet(await snapshot(repaired),to,from,full.hashes,full.id).changes,[]);
});
