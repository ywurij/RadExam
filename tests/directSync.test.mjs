import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshot, packet, seal, openPacket, inspect, merge} from '../src/lib/direct/protocol.mjs';

const a=crypto.randomUUID(), b=crypto.randomUUID();
const sample=(explanation='A')=>({
    exams:{r:{id:'r',name:'試験',questions:[{id:5, explanation}]}},
    progress:{},images:{pic:'data:image/png;base64,YQ=='},sessions:[],
});
const empty={exams:{},progress:{},images:{},sessions:[]};
test('direct sync full round trip, delta and unrelated local edits',async()=>{
    const first=await snapshot(sample());
    const msg=packet(first,a,null);
    const other={...empty,progress:{q:{favorite:true}}};
    const local=await snapshot(other);
    const result=merge(other,local,await inspect(local,msg,b),{});
    const next=await snapshot(result);
    const reply=packet(next,b,a,msg.hashes,msg.id);
    assert.equal(reply.changes.length,1);
    const end=merge(sample(),first,await inspect(first,reply,a,msg),{});
    assert.deepEqual(end.progress,other.progress);
    assert.deepEqual(end.images,sample().images);
    const delta=packet(await snapshot({...end,exams:sample('edited').exams}),a,b,next.hashes);
    assert.equal(delta.changes.length,1);
    const plan=await inspect(next,delta,b);
    assert.equal(plan.conflicts.length,0);
    assert.equal(merge(result,next,plan,{}).exams.r.questions[0].explanation,'edited');
    await assert.rejects(inspect(next,delta,crypto.randomUUID()));
    await assert.rejects(inspect(first,reply,a,null));
    await assert.rejects(inspect(await snapshot(empty),delta,b));
});
test('concurrent edits require explicit choice and retain the original object',async()=>{
    const base=await snapshot(sample());
    const msg=packet(await snapshot(sample('new')),a,b,base.hashes);
    const other=sample('local');
    const local=await snapshot(other);
    const plan=await inspect(local,msg,b);
    assert.equal(plan.conflicts.length,1);
    assert.throws(()=>merge(other,local,plan,{}));
    const key=plan.conflicts[0];
    assert.deepEqual(merge(other,local,plan,{[key]:'local'}),other);
    assert.deepEqual(merge(other,local,plan,{[key]:'remote'}),sample('new'));
    assert.equal(other.exams.r.questions[0].explanation,'local');
});
test('authenticated file rejects a wrong password, modified bytes and altered records',async()=>{
    const msg=packet(await snapshot(sample()),a,null);
    const password='このテストだけのパスワード';
    const file=await seal(msg,password);
    assert.deepEqual(await openPacket(file,password),msg);
    await assert.rejects(openPacket(file,password+'x'));
    const data=new Uint8Array(await file.arrayBuffer());
    data[data.length-1]^=1;
    await assert.rejects(openPacket(new Blob([data]),password));
    msg.changes[0][1].name='altered';
    await assert.rejects(inspect(await snapshot(empty),msg,b));
});

test('own request and reply show the right receiving device',async()=>{
    const local=await snapshot(sample());
    const request=packet(local,a,null);
    await assert.rejects(inspect(local,request,a),/相手の端末/);
    await assert.rejects(inspect(local,packet(local,b,a,{},request.id),b),/依頼元/);
});

test('text-only share keeps encrypted bytes intact across blocks and reads back',async()=>{
    const {textFile,unpackFile}=await import('../src/lib/direct/share.mjs');
    const password='phase4-test-only';
    const message=packet(await snapshot(sample('解説'.repeat(23000))),a,null);
    const binary=new File([await seal(message,password)],'RadExam-request-123.radexamsync');
    const text=await textFile(binary);
    assert.equal(text.type,'text/plain');
    assert.equal(text.name,'RadExam-request-123.txt');
    assert.equal((await text.text()).includes('解説'),false);
    assert.deepEqual(await (await unpackFile(text)).arrayBuffer(),await binary.arrayBuffer());
    assert.deepEqual(await openPacket(text,password),message);
    await assert.rejects(openPacket(text.slice(0,-12),password));
    await assert.rejects(openPacket(text,password+'!'));
});
