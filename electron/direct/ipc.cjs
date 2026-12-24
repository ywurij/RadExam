const pack=require('./compact.cjs');
function register(ipcMain,check){
    let active;
    const stop=()=>{active?.close();active=null;};
    ipcMain.handle('direct:signal',async (event,op,ip,offer)=>{
        check(event);
        if (event.senderFrame!==event.sender.mainFrame) throw Error('メイン画面で操作してください。');
        const {addresses,signal}=await import('./signal.mjs');
        if(op==='list') return [...new Set(addresses())];
        if(op==='close') return stop();
        if(op==='answer') return active?.answer;
        if(op!=='start'||!addresses().includes(ip)||typeof offer?.sdp!=='string'||offer.sdp.length>65536) throw Error('接続設定が不正です。');
        const sdp=offer.sdp.replace(/^a=candidate:.*? [\w-]+\.local \d+ typ host.*$/gm,
            line=>line+'\r\n'+line.replace(/[\w-]+\.local/,ip));
        const compact=pack(sdp,ip);
        if (!compact) throw Error('選択したネットワークで接続できません。');
        stop();
        active=await signal(ip,'https://ywurij.github.io');
        active.publish({type:'offer',sdp});
        return active.qr+':'+compact;
    });
    return stop;
}
module.exports=register;
