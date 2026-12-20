import { execFileSync } from 'node:child_process';

process.env.RADEXAM_PAGES = '1';
execFileSync(process.execPath, ['scripts/run-next-target.mjs', 'mobile', 'build', '--webpack'], { stdio: 'inherit' });
await import('./prepare-pages.mjs');
