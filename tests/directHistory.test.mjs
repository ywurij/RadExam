import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedInfo,exchangeSummary} from '../src/lib/direct/history.mjs';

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
