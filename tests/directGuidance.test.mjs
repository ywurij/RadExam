import test from 'node:test';
import assert from 'node:assert/strict';
import {syncStep,fileRecovery} from '../src/lib/direct/guidance.mjs';

test('recovery offers same-file retry only for decryption failure',()=>{
    assert.equal(fileRecovery('バックアップパスワードが異なるか、ファイルが破損しています。').retry,true);
    for(const message of ['この端末で作った依頼です。','今回の依頼に対する返信ではありません。','別の端末宛てです。','このデータは反映済みです。','形式が不正です。']){
        assert.ok(fileRecovery(message).text);
        assert.ok(!fileRecovery(message).retry);
    }
    assert.equal(fileRecovery('容量が不足しています。'),null);
});
test('guide follows scan, connection, review and completion in order',()=>{
    assert.equal(syncStep({code:true,mobile:true})[0],'接続待ち');
    assert.equal(syncStep({code:true})[0],'読み取り待ち');
    assert.equal(syncStep({ready:true,automatic:true})[0],'自動同期中');
    assert.equal(syncStep({ready:true,automatic:true,review:true})[0],'内容を確認');
    assert.equal(syncStep({ready:true,sent:true})[0],'相手の反映待ち');
    assert.equal(syncStep({complete:true,sent:true})[0],'同期完了');
});
test('file sender and respondent get distinct next actions',()=>{
    const next=name=>syncStep({file:true,output:{name}})[0];
    assert.equal(next('RadExam-request-1.radexamsync'),'依頼を渡す');
    assert.equal(next('RadExam-reply-1.radexamsync'),'返信を渡す');
    assert.equal(syncStep({file:true,waiting:'reply'})[0],'ファイルを待機中');
});
