import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const out = process.argv.includes('--pages') ? '../../out/direct-test' : 'dist';
mkdirSync(out,{recursive:true});
for (const name of ['peer.js','lab.css']) copyFileSync(name,out+'/'+name);
const html = readFileSync('phone.html','utf8');
writeFileSync(out+'/index.html',process.argv.includes('--pages') ?
    html.replace('connect-src http:',"connect-src 'none'") : html);
copyFileSync(require.resolve('jsqr'),out+'/jsQR.js');
copyFileSync('node_modules/jsqr/LICENSE',out+'/LICENSE');
