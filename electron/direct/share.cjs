const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = function registerShare({ app, BrowserWindow, ShareMenu, ipcMain }, check) {
    let session;
    ipcMain.handle('direct:inbox', async (event, action, requestedAt) => {
        check(event);
        if (event.senderFrame !== event.sender.mainFrame) throw Error('受信できません。');
        if (action === 'request' || action === 'reply') {
            const poll = await require('./inbox.cjs')(app.getPath('downloads'), action, requestedAt);
            session = {poll, owner:event.sender, until:Date.now()+180000};
            return;
        }
        if (action !== 'poll' || session?.owner !== event.sender || Date.now() >= session.until)
            throw Error('受信待機を終了しました。もう一度開始するかファイルを選択してください。');
        return session.poll();
    });
    const menus = new Set();
    ipcMain.handle('direct:share', async (event, name, bytes) => {
        check(event);
        if (event.senderFrame !== event.sender.mainFrame ||
            typeof name !== 'string' || !/^RadExam-(request|reply)-\d{13}\.radexamsync$/.test(name) ||
            !(bytes instanceof ArrayBuffer) || bytes.byteLength > 256 * 1024 * 1024 ||
            !Buffer.from(bytes, 0, Math.min(bytes.byteLength, 13)).equals(Buffer.from('RADEXAMBKENC\x01'))) {
            throw Error('共有できるのは暗号化された同期ファイルだけです。');
        }
        const dir = await fs.mkdtemp(path.join(app.getPath('temp'), 'radexam-share-'));
        const file = path.join(dir, name);
        let menu;
        const clean = async () => {
            menus.delete(menu);
            await fs.unlink(file).catch(() => {});
            await fs.rmdir(dir).catch(() => {});
        };
        try {
            await fs.writeFile(file, Buffer.from(bytes), {mode: 0o600, flag: 'wx'});
            const win = BrowserWindow.fromWebContents(event.sender);
            if (!win) throw Error('共有画面を開けません。');
            menu = new ShareMenu({filePaths: [file]});
            menus.add(menu);
            menu.popup({window: win});
            setTimeout(clean, 15 * 60 * 1000).unref();
        } catch (error) {
            await clean();
            throw error;
        }
    });
};
