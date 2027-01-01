import test from 'node:test';
import assert from 'node:assert/strict';
import {homeHistory,confirmedInfo,exchangeSummary,breakdown,describeCounts} from '../src/lib/direct/history.mjs';

test('direct history keeps ten newest confirmations and replaces pending status',()=>{
    let info={name:'phone',time:2,unconfirmed:{time:3}};
    for(let i=1;i<=12;i++)info=confirmedInfo(info,'tablet',exchangeSummary(i,0,true,1000,16023),i);
    assert.equal(info.name,'tablet');
    assert.equal(info.unconfirmed,undefined);
    assert.equal(info.history.length,10);
    assert.equal(info.history.at(-1).time,3);
    assert.deepEqual(info.history[0],{time:12,via:'QR',sent:12,received:0,seconds:15});
});
test('no invented duration or counts for file receipts and previous app versions',()=>{
    assert.equal(exchangeSummary(1,2,false,100,500).seconds,null);
    assert.equal(exchangeSummary(null,2,true).seconds,null);
    assert.deepEqual(confirmedInfo({time:2},'phone',null,3).history,[]);
});
test('history retains only per-kind totals and original binary sizes',()=>{
    const row=(type,value)=>[JSON.stringify([type,'private-key']),value];
    const counts=breakdown([
        row('exam',{}),row('question',{text:'private'}),row('session',{}),row('progress',{}),
        row('images',new Blob(['123'])),row('pdfs',new Blob(['abcd'])),
        ...['YQ==','YWI=','YWJj'].map(s=>row('images','data:image/png;base64,'+s)),
    ]);
    assert.deepEqual(counts,{exam:1,question:1,session:1,progress:1,images:4,pdfs:1,mediaBytes:13});
    assert.match(describeCounts(counts),/画像 4件、巻末図PDF 1件、画像・PDF計 13 B/);
    assert.equal(describeCounts(breakdown([])),'変更なし');
    assert.equal(describeCounts(undefined),'内訳なし');
    assert.equal(describeCounts(breakdown([row('progress',{})])),'演習状況 1件、画像・PDFなし');
});

test('home status distinguishes pending replies from confirmed transfers and respects aliases',()=>{
    const latest={id:'mac',name:'Mac',alias:'自宅PC',time:30,history:[{time:30,sent:1,received:0,via:'QR'}]};
    const pending={id:'tablet',time:20,unconfirmed:{time:50,via:'ファイル'}};
    const source=[pending,latest,{id:'new'}];
    const status=homeHistory(source);
    assert.equal(status.latest.name,'自宅PC');
    assert.equal(status.latest.last.sent,1);
    assert.equal(status.pending,1);
    assert.equal(status.devices.length,2);
    assert.equal(status.devices[1].last,null);
    assert.equal(source[0],pending);
    assert.equal(homeHistory([{id:'phone',unconfirmed:{time:1}}]).latest,undefined);
    assert.equal(homeHistory([]).devices.length,0);
});
test('home never attaches stale counts to a newer confirmation',()=>{
    const p={id:'m',name:'Mac',time:1,history:[{time:1,sent:90}]};
    const next=confirmedInfo(p,'Mac',null,42);
    const status=homeHistory([{...next,id:'m'}]);
    assert.equal(status.latest.time,42);
    assert.equal(status.latest.last,null);
});
