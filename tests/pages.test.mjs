import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { mobileBasePath, mobileSite } from '../src/lib/mobileSite.mjs';

test('Pages export uses the desktop installation URL and namespaced PDF worker', async () => {
    process.env.APP_TARGET = 'mobile';
    process.env.RADEXAM_PAGES = '1';
    const { default: config } = await import('../next.config.mjs?pages');
    assert.equal(config.output, 'export');
    assert.equal(config.headers, undefined);
    assert.equal(config.trailingSlash, true);
    assert.equal(config.basePath, mobileBasePath);
    assert.equal(new URL(mobileSite).pathname, config.basePath + '/');
    process.env.NEXT_PUBLIC_BASE_PATH = config.env.NEXT_PUBLIC_BASE_PATH;
    const { pdfJsWorkerUrl } = await import('../src/lib/pdfJsWorker.mjs');
    assert.equal(pdfJsWorkerUrl('6'), '/RadExam/pdf.worker.min.mjs?v=6');
});

test('Pages worker serves scoped navigation and HEAD offline, bypasses API and external requests', async () => {
    const handlers = {};
    const self = {
        registration: { scope: mobileSite },
        addEventListener: (name, handler) => { handlers[name] = handler; },
    };
    const caches = { match: async url => new Response(url) };
    vm.runInNewContext(readFileSync(new URL('../scripts/pages-worker.js', import.meta.url), 'utf8'), {
        self, caches, URL, Response, FILES: ['quiz/'], VERSION: 'test',
    });
    const request = async (url, method = 'GET') => {
        let response;
        handlers.fetch({ request: { url, method }, respondWith: promise => { response = promise; } });
        return response;
    };
    const quiz = mobileSite + 'quiz/';
    assert.equal(await (await request(quiz + '?exam=123')).text(), quiz);
    assert.equal(await (await request(quiz, 'HEAD')).text(), '');
    assert.equal(await request(quiz, 'POST'), undefined);
    assert.equal(await request(mobileSite + 'api/'), undefined);
    assert.equal(await request('https://graph.microsoft.com/quiz/'), undefined);
});
