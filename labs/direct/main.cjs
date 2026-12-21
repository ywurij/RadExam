const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { QRCodeSVG } = require('qrcode.react');
const path = require('node:path');
app.whenReady().then(async () => {
    const { signal, addresses } = await import('./signal.mjs');
    if (process.argv.includes('--lan-test')) {
        const ips = [...new Set(addresses())];
        if (!ips.length) {
            dialog.showErrorBox('Wi-Fiを確認してください','プライベートIPv4がありません。Macとスマートフォンを同じ家庭用Wi-Fiにつないで再起動してください。');
            return app.quit();
        }
        const { response } = await dialog.showMessageBox({
            message:'同じWi-Fiの端末から接続するMacのIPを選択',
            detail:'信頼できるWi-Fiでのみ使用してください。3分間、または1台の応答を受け取るまで接続を待ちます。',
            buttons:[...ips,'キャンセル'],cancelId:ips.length,
        });
        if(!ips[response]) return app.quit();
        process.env.LAB_IP = ips[response];
    }
    const session = await signal(process.env.LAB_IP || '127.0.0.1', process.env.LAB_ORIGIN || 'https://radexam.test');
    app.on('before-quit',session.close);
    const win = new BrowserWindow({width:600,height:870,webPreferences:{
        sandbox:true,contextIsolation:true,preload:path.join(__dirname,'bridge.cjs')
    }});
    win.webContents.session.setPermissionCheckHandler(()=>false);
    win.webContents.session.setPermissionRequestHandler((_wc,_perm,cb)=>cb(false));
    ipcMain.handle('offer',(_event,value)=>{
        // Add the selected PC interface alongside mDNS for networks without multicast.
        const ip = process.env.LAB_IP || '127.0.0.1';
        if (ip && !value.sdp.includes(' '+ip+' ')) value.sdp = value.sdp.replace(/^a=candidate:.*? [\w-]+\.local \d+ typ host.*$/gm,
            line => line + '\r\n' + line.replace(/[\w-]+\.local/,ip));
        session.publish(value);
        const tap = process.env.LAB_TAP === '1';
        const payload = tap ? ':' + require('node:zlib').deflateSync(JSON.stringify(value)).toString('base64url') : '';
        return renderToStaticMarkup(createElement(QRCodeSVG,{xmlns:'http://www.w3.org/2000/svg',value:session.qr+payload,size:tap ? 510 : 360,marginSize:4,level:'M'}));
    });
    ipcMain.handle('answer',()=>session.answer);
    await win.loadFile(path.join(__dirname,'desktop.html'));
}).catch(e=>{ console.error(e);app.exit(1); });
app.on('window-all-closed',()=>app.quit());
