// Run with Node 22 from the project root. Synthetic data only, no network or device storage.
import {snapshot,packet} from '../../src/lib/direct/protocol.mjs';
import {createScanCache} from '../../src/lib/direct/fields.mjs';
import assert from 'node:assert/strict';

const questions=Array.from({length:2500},(_,id)=>({
    id,question:'例題'+id,options:['A','B','C'],answer:'A',genre:'test',year:2025,images:[],explanation:'解説'+id,
}));
const bytes=new Uint8Array(128*1024);
const images=Object.fromEntries(Array.from({length:256},(_,i)=>{
    bytes[0]=i;
    return [i,new Blob([bytes],{type:'image/png'})];
}));
const data={exams:{a:{questions}},images,progress:{},sessions:[]};
let previous,saved;
const store={getItem:async()=>structuredClone(saved),setItem:async(_,v)=>{saved=structuredClone(v);}};
const restart=process.argv.includes('--restart');
for(let i=0;i<3;i++){
    questions[3].explanation='変更'+i;
    const copy=structuredClone(data);
    const start=performance.now();
    const current=await snapshot(copy,null,restart?{startScan:createScanCache(store)}:undefined);
    console.log('snapshot',i+1,Math.round(performance.now()-start),'ms');
    if(previous){
        const msg=packet(current,crypto.randomUUID(),crypto.randomUUID(),previous);
        assert.deepEqual(msg.changes.map(([key])=>JSON.parse(key)),[['question','a','3']]);
    }
    previous=current;
}
