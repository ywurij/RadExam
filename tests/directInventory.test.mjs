import test from 'node:test';
import assert from 'node:assert/strict';
import {inventory} from '../src/lib/direct/inventory.mjs';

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
