import test from 'node:test';
import assert from 'node:assert/strict';
import {inventory,recordInventory} from '../src/lib/direct/inventory.mjs';

const page={sourceType:'nuclear-appendix',pdfName:'図.pdf',pdfYear:2025,pageNumber:1};
const exams={r:{name:'試験',questions:[1,2].map(id=>({
    id,year:2025,questionNumber:id,images:[{path:'local-image://pic'},{storageKey:'pic'}],
    sourcePages:[page,{pdfYear:2025,pdfName:'別.pdf'}],
}))}};
test('reads only referenced local media once per unique file without modifying the exam',async()=>{
    const before=structuredClone(exams),seen=[];
    const result=await inventory(exams,key=>{seen.push(key);return 'data:image/png;base64,YQ==';},
        key=>{seen.push(key);return new Blob(['%PDF-1.7']);});
    assert.deepEqual(seen,['pic','r::2025::図.pdf']);
    assert.deepEqual(result.images,{total:1,bytes:1,issues:[]});
    assert.deepEqual(result.pdfs,{total:1,bytes:8,issues:[]});
    assert.deepEqual(exams,before);
});
test('lists missing, unreadable, empty and non-PDF data with the first affected question',async()=>{
    const result=await inventory(exams,()=>null,()=>new Blob(['bad']));
    assert.deepEqual(result.images.issues,[{location:'試験 2025年度 問1',reason:'未保存'}]);
    assert.match(result.pdfs.issues[0].location,/問1.*図.pdf/);
    assert.match(result.pdfs.issues[0].reason,/PDF形式/);
    const other=await inventory(exams,()=>new Blob(),()=>{throw Error('read failure');});
    assert.match(other.images.issues[0].reason,/空/);
    assert.equal(other.pdfs.issues[0].reason,'読み取りエラー');
    assert.equal(other.pdfs.bytes,0);
});
test('empty library does not request any files',async()=>{
    const data=await inventory({});
    assert.equal(data.images.total+data.pdfs.total,0);
});

test('verification detects same-size edits including the final PDF block, without exposing incomplete codes',async()=>{
    const check=(image,last)=>inventory(exams,()=>image,()=>new Blob(['%PDF-',new Uint8Array(4194304),last]),{verify:true});
    const first=await check(new Blob(['a']),'x');
    const changed=await check(new Blob(['b']),'y');
    for(const kind of ['images','pdfs']){
        assert.match(first[kind].code,/^[A-F0-9]{4}(-[A-F0-9]{4}){3}$/);
        assert.equal(first[kind].bytes,changed[kind].bytes);
        assert.notEqual(first[kind].code,changed[kind].code);
    }
    const missing=await inventory(exams,()=>'data:image/png;base64,YQ==',()=>null,{verify:true});
    assert.equal(missing.images.code,first.images.code);
    assert.equal(missing.pdfs.code,undefined);
});
test('verification is independent of insertion order but detects swapped image assignments',async()=>{
    const check=(keys,reverse)=>inventory({r:{questions:keys.map(storageKey=>({images:[{storageKey}]}))}},
        k=>new Blob([reverse?(k==='a'?'b':'a'):k]),()=>null,{verify:true});
    const first=await check(['a','b']);
    assert.equal(first.images.code,(await check(['b','a'])).images.code);
    assert.notEqual(first.images.code,(await check(['a','b'],true)).images.code);
});
test('cancellation stops before the next media read',async()=>{
    const controller=new AbortController();
    let pdfRead=false;
    await assert.rejects(inventory(exams,()=>new Blob(['a']),()=>{pdfRead=true;},
        {verify:true,signal:controller.signal,progress:()=>controller.abort()}),{name:'AbortError'});
    assert.equal(pdfRead,false);
});

test('record codes isolate edits, ignore update timestamps and preserve session time',async()=>{
    const check=(q={},p={},time=1)=>recordInventory({r:{name:'試験',questions:[{id:1,options:['a','b'],...q}]}},
        {k:{isLiked:true,...p}},[{id:'s',time}]);
    const original=await check();
    assert.deepEqual(await check({updatedAt:4},{updatedAt:5}),original);
    for(const edit of [{explanation:'追記'},{answer:'b'},{options:['b','a']},{genre:'胸部'}]){
        const result=await check(edit);
        assert.notEqual(result.question.code,original.question.code);
        assert.deepEqual({...result,question:original.question},original);
    }
    const liked=await check({},{isLiked:false});
    assert.notEqual(liked.progress.code,original.progress.code);
    assert.deepEqual(liked.question,original.question);
    assert.notEqual((await check({},{},2)).session.code,original.session.code);
});
test('record codes are independent of load order across batches and empty categories have no code',async()=>{
    const questions=Array.from({length:150},(_,id)=>({id,question:String(id)}));
    const check=()=>recordInventory({a:{questions}},{},[]);
    const first=await check();
    questions.reverse();
    assert.deepEqual(await check(),first);
    assert.equal(first.question.total,150);
    assert.deepEqual(first.session,{total:0,code:null});
    assert.match(first.exam.code,/^[A-F0-9]{4}(-[A-F0-9]{4}){3}$/);
    questions[0].question='変更';
    assert.notEqual((await check()).question.code,first.question.code);
});

test('mobile verification reads one file at a time in bounded slices and preserves Phase 6-6 codes',async()=>{
    const {blockHash,pdfBlock}=await import('../src/lib/direct/pdfs.mjs');
    const source=new Blob([new Uint8Array(pdfBlock+12345)]);
    const blocks=await Promise.all([source.slice(0,pdfBlock),source.slice(pdfBlock)].map(blockHash));
    const hash=await blockHash(new Blob([JSON.stringify([1,false,[['a',source.size,blocks],['b',source.size,blocks]]])]));
    const expected=Buffer.from(hash,'base64').subarray(0,8).toString('hex').toUpperCase().match(/.{4}/g).join('-');
    let max=0,active=0,peak=0;
    class Measured extends Blob{
        slice(...args){
            const piece=super.slice(...args);
            max=Math.max(max,piece.size);
            return piece;
        }
    }
    const files={r:{questions:[{images:[{storageKey:'a'},{storageKey:'b'}]}]}};
    const result=await inventory(files,async()=>{
        peak=Math.max(++active,peak);
        await Promise.resolve();
        active--;
        return new Measured([source]);
    },()=>null,{verify:true});
    assert.equal(peak,1);
    assert.ok(max>0 && max<=256*1024);
    assert.equal(result.images.code,expected);
});
