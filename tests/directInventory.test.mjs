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
