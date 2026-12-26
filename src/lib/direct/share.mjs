// A text representation of the encrypted file, not the underlying exam data.
const marker = 'RadExam-Sync-Base64-v1\n';
const block = 3 * 8192;
export const textLimit = 32 * 1024 * 1024;

export async function textFile(file) {
    if (file.size > textLimit) throw Error('テキスト共有の上限は32 MiBです。保存して送ってください。');
    const parts = [marker];
    for (let i = 0; i < file.size; i += block) {
        const bytes = new Uint8Array(await file.slice(i, i + block).arrayBuffer());
        parts.push(btoa(String.fromCharCode(...bytes)), '\n');
    }
    return new File(parts, file.name.replace(/\.radexamsync$/i, '') + '.txt', {type:'text/plain'});
}

export async function unpackFile(blob) {
    if ((await blob.slice(0, marker.length).text()) !== marker) return blob;
    if (blob.size > Math.ceil(textLimit * 1.34)) throw Error('共有ファイルのサイズが上限を超えています。');
    const parts = [];
    let total = 0;
    for (const line of (await blob.text()).slice(marker.length).split('\n')) {
        if (!line) continue;
        if (line.length > 4 * block / 3) throw Error('共有ファイルの行が長すぎます。');
        const decoded = atob(line);
        total += decoded.length;
        if (total > textLimit) throw Error('共有ファイルのサイズが上限を超えています。');
        parts.push(Uint8Array.from(decoded, c => c.charCodeAt(0)));
    }
    return new Blob(parts);
}
