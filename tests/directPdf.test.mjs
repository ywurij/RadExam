import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshot,packet,seal,openPacket,inspect,merge} from '../src/lib/direct/protocol.mjs';
import {appendixRefs,pdfBlock} from '../src/lib/direct/pdfs.mjs';
import {prepareBulk,startBulk,retryCache} from '../src/lib/direct/bulk.mjs';

const pc=crypto.randomUUID(),phone=crypto.randomUUID(),password='appendix-only-test';
const key='custom::2025::別紙.pdf';
const page={pdfYear:2025,pdfName:'別紙.pdf',sourceType:'nuclear-appendix',pageNumber:2};
const fixture={exams:{custom:{id:'custom',name:'任意の試験名',questions:[1,2].map(id=>({id,sourcePages:[page]}))},
    other:{id:'other',name:'診断',questions:[{id:3,sourcePages:[{pdfYear:2025,pdfName:'other.pdf'}]}]}},
    sessions:[],progress:{},images:{}};
const pdf=part=>new Blob(['%PDF-1.7\n',part,'\n%%EOF'],{type:'application/pdf'});
const withPdf=blob=>({...fixture,directPdfs:{[key]:blob,'other::2025::other.pdf':pdf('excluded')}});
test('only the nuclear appendix referenced by questions is included, once',async()=>{
    assert.deepEqual([...appendixRefs(fixture.exams).keys()],[key]);
    const snap=await snapshot(withPdf(pdf('one')));
    assert.equal(Object.keys(snap.values).filter(k=>k.startsWith('["pdfs"')).length,1);
    await assert.rejects(snapshot(withPdf(new Blob(['bad'],{type:'application/pdf'}))),/PDF/);
});
test('QR upgrade fills a missing PDF on unchanged questions, resumes multi-block and skips next time',async()=>{
    const prior=await snapshot(fixture);
    const blob=pdf(new Uint8Array(pdfBlock+50));
    const sender=await snapshot(withPdf(blob));
    const tx=await prepareBulk(packet(sender,pc,phone,prior),password);
    assert.equal(tx.groups.length,2);
    const cache=retryCache();
    const receive=()=>startBulk(tx.manifest,password,pc,phone,cache);
    const first=await receive();
    await first.accept(await tx.frame(0));
    assert.throws(()=>first.finish());
    const second=await receive();
    assert.equal(second.advance().reused,pdfBlock);
    await second.accept(await tx.frame(1));
    const msg=second.finish();
    assert.equal(msg.changes.length,1);
    const plan=await inspect(prior,msg,phone);
    assert.equal(plan.conflicts.length,0);
    const result=merge(fixture,prior,plan,{});
    assert.deepEqual(await result.directPdfs[key].arrayBuffer(),await blob.arrayBuffer());
    assert.equal(packet(await snapshot(result),phone,pc,sender).changes.length,0);
    cache.clear();
});
test('encrypted file exchange supports PDF-only replacement and protects simultaneous changes',async()=>{
    const prior=await snapshot(withPdf(pdf('original')));
    const current=withPdf(pdf('edited'));
    const msg=await openPacket(await seal(packet(await snapshot(current),pc,phone,prior),password),password);
    const local=withPdf(pdf('local'));
    const snap=await snapshot(local);
    const plan=await inspect(snap,msg,phone);
    assert.equal(plan.conflicts.length,1);
    const result=merge(local,snap,plan,{[plan.conflicts[0]]:'remote'});
    assert.equal(await result.directPdfs[key].text(),await current.directPdfs[key].text());
    assert.equal(Object.keys(result.directPdfs).length,1);
});
