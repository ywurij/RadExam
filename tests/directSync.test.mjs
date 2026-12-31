import {createScanCache} from '../src/lib/direct/fields.mjs';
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

test('semantic hashes ignore only storage times and key ordering',async()=>{
    const left=sample(),right=sample();
    left.progress.q={status:'correct',updatedAt:1,isLiked:false};
    right.progress.q={isLiked:false,updatedAt:2,status:'correct'};
    right.exams.r.questions[0].updatedAt=42;
    const base=await snapshot(left),now=await snapshot(right);
    assert.deepEqual(base.hashes,now.hashes);
    assert.equal(packet(now,a,b,base).changes.length,0);
    const plan=await inspect(base,packet(now,b,a),a);
    assert.equal(plan.items.length,0);
    assert.deepEqual(merge(left,base,plan,{}),left);
    left.sessions=[{id:'s',interrupted:true,timestamp:1}];
    right.sessions=[{id:'s',interrupted:true,timestamp:2}];
    assert.notDeepEqual((await snapshot(left)).hashes,(await snapshot(right)).hashes);
});

test('independent edits merge, removed fields stay removed, only conflicting fields require choices',async()=>{
    const last=sample('base'), mine=sample('mine'), theirs=sample('theirs');
    last.progress.q={status:'incorrect',isLiked:false};
    mine.progress.q={status:'correct',isLiked:false};
    theirs.progress.q={status:'incorrect',isLiked:true};
    Object.assign(last.exams.r.questions[0],{genre:'old'});
    Object.assign(mine.exams.r.questions[0],{genre:'old',answer:['b']});
    const base=await snapshot(last),local=await snapshot(mine),other=await snapshot(theirs);
    const msg=packet(other,b,a,base);
    const plan=await inspect(local,msg,a);
    assert.deepEqual(plan.items.filter(d=>!d.side).map(d=>d.field),['explanation']);
    const data=merge(mine,local,plan,{[plan.conflicts[0]]:'remote'});
    assert.deepEqual(data.progress.q,{isLiked:true,status:'correct'});
    assert.deepEqual(data.exams.r.questions[0],{id:5,answer:['b'],explanation:'theirs'});
    const result=await snapshot(data);
    const reply=packet(result,a,b,msg.hashes,msg.id);
    const received=await inspect(other,reply,b,{...msg,fields:other.fields});
    assert.equal(received.conflicts.length,0);
    const synced=await snapshot(merge(theirs,other,received,{}));
    assert.equal(packet(synced,b,a,result).changes.length,0);
    msg.prior[Object.keys(msg.prior)[0]]={};
    await assert.rejects(inspect(local,msg,a));
});

test('two competing legends and pictures share one choice; options stay paired with answer',async()=>{
    const variants=['a','b','c'].map(x=>{
        const data=sample();
        data.images.pic='data:image/png;base64,'+btoa(x);
        Object.assign(data.exams.r.questions[0],{options:{a:x},answer:[x],images:[{path:'local-image://pic',legend:x}]});
        return data;
    });
    const [base,local,other]=await Promise.all(variants.map(snapshot));
    const plan=await inspect(local,packet(other,b,a,base),a);
    assert.equal(plan.conflicts.length,2);
    for(const [side,i] of [['remote',2],['local',1]]){
        assert.deepEqual(merge(variants[1],local,plan,Object.fromEntries(plan.conflicts.map(k=>[k,side]))),variants[i]);
    }
});

test('phase 4 full packet remains readable and an unknown baseline is explicit',async()=>{
    const {digest}=await import('../src/lib/direct/fields.mjs');
    const remote=await snapshot(sample('old')),local=await snapshot(sample('new'));
    const msg=packet(remote,a,b);
    msg.format='radexam-sync-1';
    for(const [key,value] of msg.changes) msg.hashes[key]=await digest(JSON.stringify(value));
    const plan=await inspect(local,msg,b);
    assert.equal(plan.conflicts.length,1);
    assert.equal(plan.items[0].unknown,true);
});

test('1000 edits, filtered bulk selection, manual choices, and a different field',async()=>{
    const {reviewRows,bulk}=await import('../src/lib/direct/review.mjs');
    function build(text){
        const data=sample();
        data.exams.r.questions=Array.from({length:1000},(_,id)=>({id,year:2025+id%2,explanation:text,genre:text}));
        return data;
    }
    const data=build('L'),local=await snapshot(data);
    const plan=await inspect(local,packet(await snapshot(build('R')),a,b,await snapshot(build('A'))),b);
    const rows=reviewRows({local,plan,data});
    assert.equal(rows.length,2000);
    const selection=rows.filter(r=>r.year==='2025' && r.field==='genre');
    const first=selection[0].id;
    const next=bulk(selection,{[first]:'local'},'remote');
    assert.equal(next[first],'local');
    assert.equal(Object.keys(next).length,500);
    assert.throws(()=>merge(data,local,plan,next));
    const result=merge(data,local,plan,bulk(rows,next,'local'));
    assert.equal(result.exams.r.questions[2].genre,'R');
    assert.equal(result.exams.r.questions[2].explanation,'L');
});

test('a legacy reply uses the original wire hash and old pending requests work',async()=>{
    const {digest}=await import('../src/lib/direct/fields.mjs');
    const {legacyReply}=await import('../src/lib/direct/protocol.mjs');
    const local=await snapshot(sample('original'));
    const sent=packet(local,a,b);
    for(const [key,value] of sent.changes) sent.hashes[key]=await digest(JSON.stringify(value));
    const reply=await legacyReply(await snapshot(sample('modified')),b,sent);
    const plan=await inspect(local,reply,a,{id:sent.id,to:b,hashes:sent.hashes});
    assert.equal(plan.conflicts.length,0);
    assert.equal(merge(sample('original'),local,plan,{}).exams.r.questions[0].explanation,'modified');
});

test('reply merges an independent edit made after request; changing the same item asks',async()=>{
    const original=await snapshot(sample('first'));
    const pending={id:crypto.randomUUID(),to:b,hashes:original.hashes,fields:original.fields};
    const reply=packet(await snapshot(sample('peer edit')),b,a,original.hashes,pending.id);
    const mine=sample('first');
    mine.exams.r.questions[0].genre='追加';
    const now=await snapshot(mine);
    const plan=await inspect(now,reply,a,pending);
    assert.equal(plan.conflicts.length,0);
    assert.deepEqual(merge(mine,now,plan,{}).exams.r.questions[0],
        {id:5,explanation:'peer edit',genre:'追加'});
    assert.equal((await inspect(await snapshot(sample('mine')),reply,a,pending)).conflicts.length,1);
});

test('warm delta checks content even with identical image size and unchanged timestamps',async()=>{
    const data=sample();
    const image=(bytes,type='image/png')=>new Blob([bytes],{type});
    data.images.pic=image('abc');
    data.progress.q={status:'ok',updatedAt:1};
    const first=await snapshot(data);
    const delta=async()=>packet(await snapshot(structuredClone(data)),a,b,first).changes.map(([key])=>JSON.parse(key)[0]).sort();
    data.progress.q.updatedAt++;
    assert.deepEqual(await delta(),[]);
    data.images.pic=image('abc','image/jpeg');
    assert.deepEqual(await delta(),['images']);
    data.images.pic=image('abd');
    data.exams.r.questions[0].explanation='B';
    data.progress.q.status='ng';
    assert.deepEqual(await delta(),['images','progress','question']);
    data.images.pic=image('abc');
    assert.deepEqual(await delta(),['progress','question']);
});

test('cached local field hashes remain independent of previously returned snapshots',async()=>{
    const before=await snapshot(sample());
    const key=JSON.stringify(['question','r','5']);
    const original=before.fields[key].explanation;
    before.fields[key].explanation='changed';
    assert.equal((await snapshot(sample())).fields[key].explanation,original);
});

test('QR comparison cache survives restart without storing question text or image bytes',async()=>{
    let saved,writes=0;
    const store={
        getItem:async()=>structuredClone(saved),
        setItem:async(_,value)=>{saved=structuredClone(value);writes++;},
    };
    const data=sample('private explanation');
    data.images.pic=new Blob(['private image'],{type:'image/png'});
    const restart=()=>snapshot(structuredClone(data),null,{startScan:createScanCache(store)});
    const first=await restart();
    assert.equal(writes,1);
    assert.doesNotMatch(saved.body,/private|設問|pic|試験/);
    assert.deepEqual((await restart()).hashes,first.hashes);
    assert.equal(writes,1);
    data.images.pic=new Blob(['private IMAGE'],{type:'image/png'});
    data.exams.r.questions[0].explanation='another explanation';
    const updated=await restart();
    assert.equal(packet(updated,a,b,first).changes.length,2);
    assert.equal(writes,2);
    saved.body=saved.body.replace('images','broken');
    assert.deepEqual((await restart()).hashes,updated.hashes);
    assert.equal(writes,3);
    saved.version=0;
    assert.deepEqual((await restart()).hashes,updated.hashes);
    assert.equal(writes,4);
    store.getItem=store.setItem=async()=>{throw Error('storage unavailable');};
    assert.deepEqual((await restart()).hashes,updated.hashes);
});
