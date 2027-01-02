import test from 'node:test';
import assert from 'node:assert/strict';
import {waitForForeground,postAnswer} from '../src/lib/direct/rtc.mjs';

test('hidden PWA delays automatic consent until return or cancellation',async()=>{
    const page=new EventTarget();
    const controller=new AbortController();
    page.hidden=true;
    let resumed=false;
    const wait=waitForForeground(page,controller.signal).then(()=>{resumed=true;});
    page.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    assert.equal(resumed,false);
    page.hidden=false;
    page.dispatchEvent(new Event('visibilitychange'));
    await wait;
    assert.equal(resumed,true);
    page.hidden=true;
    const pending=waitForForeground(page,controller.signal);
    controller.abort();
    await pending;
});

test('LAN answer uses binary POST and permits manual fallback',async()=>{
    const url='http://192.168.1.3:32100/reply/-_8';
    const send=async (dest,options)=>{
        assert.equal(dest,'http://192.168.1.3:32100/answer');
        assert.equal(options.method,'POST');
        assert.equal(options.redirect,'error');
        assert.deepEqual([...options.body],[251,255]);
        return {ok:true};
    };
    assert.ok(await postAnswer(url,send));
    assert.equal(await postAnswer(url,async()=>{throw Error();}),false);
    assert.equal(await postAnswer(url.replace('192.168.1.3','example.com'),send),false);
});
