import test from 'node:test';
import assert from 'node:assert/strict';
import {newKeys,proof,verify,canApply} from '../src/lib/direct/trust.mjs';

test('QR identity is bound to sender, fresh session and both DTLS endpoints',async()=>{
    const keys=await newKeys();
    assert.equal(keys.privateKey.extractable,false);
    const info={id:'phone',...await proof(keys,'phone','session','mobile','desktop')};
    assert.ok(await verify(info,'session','desktop','mobile'));
    assert.equal(await verify(info,'next','desktop','mobile'),false);
    assert.equal(await verify(info,'session','desktop','other'),false);
    assert.equal(await verify({...info,id:'other'},'session','desktop','mobile'),false);
});

test('auto apply excludes full, conflict, restore, manual, legacy and changed sender',()=>{
    const msg={to:'tablet',base:{a:'a'}};
    const plan={conflicts:[],restored:0};
    const data={msg,plan};
    assert.ok(canApply(data,true,true));
    assert.equal(canApply(data,false,true),false);
    for(const patch of [{legacy:true},{conflicts:['a']},{restored:1}]){
        assert.equal(canApply({...data,plan:{...plan,...patch}},true,true),false);
    }
    assert.equal(canApply({...data,msg:{...msg,base:{}}},true,true),false);
    const reply={...data,msg:{to:'desktop',replyTo:'req'},pending:{hashes:{a:'a'}},local:{hashes:{a:'a'}}};
    assert.ok(canApply(reply,true,false));
    assert.equal(canApply({...reply,local:{hashes:{a:'b'}}},true,false),false);
});
