import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { mobileBasePath } from '../src/lib/mobileSite.mjs';

process.env.APP_TARGET = 'mobile';
process.env.RADEXAM_PAGES = '1';

const { securityHeaders } = await import('../next.config.mjs');
const [{ headers }] = await securityHeaders();
const policy = headers.find(h => h.key === 'Content-Security-Policy').value.replace("; frame-ancestors 'none'", '');
const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">`;

// Next copies all of public/, including the Vercel worker. Fail closed on unexpected files.
const manifest = JSON.parse(readFileSync('public/manifest.json'));
for (const key of ['id', 'start_url', 'scope']) manifest[key] = mobileBasePath + '/';
manifest.share_target = {
    action: mobileBasePath + '/receive/', method: 'POST', enctype: 'multipart/form-data',
    params: { files: [{ name: 'sync', accept: ['.radexamsync', 'application/octet-stream', 'text/plain', '.txt'] }] },
};
for (const icon of manifest.icons) icon.src = mobileBasePath + icon.src;
writeFileSync('out/manifest.json', JSON.stringify(manifest, null, 2));

const files = [];
const digest = createHash('sha256');
const worker = readFileSync('scripts/pages-worker.js', 'utf8');
digest.update(worker);
for (const entry of readdirSync('out', { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    const file = path.slice(4).replaceAll('\\', '/');
    if (!entry.isFile() || /\.(pdf|radexam|map|env|pem|zip)$/i.test(file)) throw Error('Unexpected export: ' + file);
    if (entry.name === '.DS_Store' || /^(sw\.js|workbox-.*\.js|\w+\.svg)$/.test(file)) {
        unlinkSync(path);
        continue;
    }
    const asset = /^(assets\/images\/(icon-[\w-]+\.png|radexam-(explanation-editor|practice)-demo\.jpg)|cmaps\/([\w-]+\.bcmap|LICENSE)|standard_fonts\/[\w.-]+|manifest\.json|icon\.png|pdf\.worker\.min\.mjs|openjpeg\.wasm)$/;
    if (!asset.test(file) && !file.startsWith('_next/') && !/^([\w-]+\/)?(index|404|__next[.\w-]*)\.(html|txt)$/.test(file)) {
        throw Error('Unexpected export: ' + file);
    }
    if (file.endsWith('.html')) {
        writeFileSync(path, readFileSync(path, 'utf8').replace('<head>', '<head>' + meta));
    }
    digest.update(file).update(readFileSync(path));
    files.push(file.replace(/index\.html$/, '') || './');
}
const version = digest.digest('hex');
writeFileSync('out/sw.js', `const VERSION = "${version}", FILES = ${JSON.stringify(files)};\n${worker}`);
writeFileSync('out/.nojekyll', '');
console.log(`Pages: ${files.length} offline resources, release ${version.slice(0, 12)}`);
