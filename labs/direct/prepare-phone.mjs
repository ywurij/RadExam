import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const out = process.argv.includes('--pages') ? '../../out/direct-test' : 'dist';
mkdirSync(out,{recursive:true});
copyFileSync('scan.js',out+'/scan.js');
copyFileSync('lab.css',out+'/lab.css');
copyFileSync('address.cjs',out+'/address.js');
copyFileSync('peer.js',out+'/peer-v3.js');
const html = readFileSync('phone.html','utf8');
writeFileSync(out+'/index.html',process.argv.includes('--pages') ?
    html.replace('connect-src http:',"connect-src 'none'") : html);
copyFileSync(require.resolve('jsqr'),out+'/jsQR.js');
copyFileSync('node_modules/jsqr/LICENSE',out+'/LICENSE');
