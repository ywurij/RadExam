import isLabAddress from './address.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {signal} from './signal.mjs';

const origin = 'https://radexam.test';
test('restrict the temporary listener and reject forged replies', async t=>{
    await assert.rejects(signal('0.0.0.0',origin));
    await assert.rejects(signal('127.0.0.1','http://example.org'));
    const lab = await signal('127.0.0.1',origin);
    t.after(lab.close);
    const [, ,host,port] = lab.qr.split(':');
    const base = 'http://' + host + ':' + port;
    const headers = {origin};
    lab.publish({type:'offer',sdp:'sensitive-test-string'});
    assert.equal((await fetch(base+'/offer')).status,403);
    assert.equal((await fetch(base+'/offer',{headers:{origin:'https://other.test'}})).status,403);
    const response = await fetch(base+'/offer',{headers});
    assert.equal(response.status,200);
    assert.equal((await response.text()).includes('sensitive-test-string'),false);
    assert.equal((await fetch(base+'/reply/invalid')).status,400);
    assert.equal((await fetch(base+'/answer',{headers,method:'POST',body:'x'.repeat(66000)})).status,413);
    assert.equal(lab.answer,undefined);
});

test('shared Wi-Fi addresses stay within 100.64.0.0/10', () => {
    for (const ip of ['100.64.0.1', '100.127.255.254', '10.1.1.2', '192.168.1.2', '172.31.1.1']) {
        assert.equal(isLabAddress(ip), true, ip);
    }
    for (const ip of ['100.63.255.255','100.128.0.0','100.64.1.256','100.064.1.1','127.0.0.1','8.8.8.8','localhost']) {
        assert.equal(isLabAddress(ip), false, ip);
    }
});
