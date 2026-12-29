const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const path = require('node:path');

const pattern = /^RadExam-(request|reply)-\d{13}(?: ?\(\d+\)| \d+)?\.(txt|radexamsync)$/i;
module.exports = async function inbox(folder, kind, requestedAt) {
    const list = async () => (await fs.readdir(folder)).filter(name => pattern.exec(name)?.[1].toLowerCase() === kind);
    const old = new Set(await list());
    // A reply can arrive while the user is still switching back from AirDrop.
    if (kind === 'reply' && Number.isSafeInteger(requestedAt) && requestedAt > 0) {
        const cutoff = Math.max(requestedAt, Date.now() - 180000);
        for (const name of old) {
            const stat = await fs.lstat(path.join(folder, name)).catch(e => {
                if (e.code !== 'ENOENT') throw e;
            });
            if (stat?.isFile() && stat.ctimeMs >= cutoff) old.delete(name);
        }
    }
    const sizes = new Map();
    return async () => {
        for (const name of await list()) {
            if (old.has(name)) continue;
            const file = path.join(folder, name);
            const stat = await fs.lstat(file).catch(e => {
                if (e.code !== 'ENOENT') throw e;
            });
            if (!stat) continue;
            if (!stat.isFile() || !stat.size || stat.size > 256 * 1024 * 1024) continue;
            if (sizes.get(name) !== stat.size) {
                sizes.set(name, stat.size);
                continue;
            }
            const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
            try {
                const current = await handle.stat();
                if (!current.isFile() || current.ino !== stat.ino || current.size !== stat.size) continue;
                const header = Buffer.alloc(23);
                await handle.read(header, 0, 23, 0);
                if (!header.toString().startsWith('RADEXAMBKENC\x01') && header.toString() !== 'RadExam-Sync-Base64-v1\n') continue;
                const bytes = new ArrayBuffer(stat.size);
                const {bytesRead} = await handle.read(Buffer.from(bytes), 0, stat.size, 0);
                if (bytesRead === stat.size) {
                    old.add(name);
                    return bytes;
                }
            } finally { await handle.close(); }
        }
        return null;
    };
};
