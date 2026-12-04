'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { once } = require('node:events');
const { createApi } = require('../public/assets/js/api-client.js');
const { createServer } = require('../backend/server.cjs');
const { buildPages } = require('../scripts/build-pages.cjs');
const { checkPages, walk } = require('../scripts/check-pages.cjs');

test('Pages: все три API идут на сервер, независимо от префикса репозитория и домена', async () => {
    for (const hostname of ['tinyq300.github.io', 'heritage.example']) {
        const requests = [], api = createApi({ location: { protocol: 'https:', hostname, pathname: '/heritageby/gallery.html' }, getConfig: () => ({ apiBaseUrl: 'https://api.example' }), fetchImpl: async (...args) => { requests.push(args); return new Response('{}'); } });
        for (const route of ['chat', 'simplify', 'speech']) await api.request('/api/' + route, { heroineId: 'euphrosyne' });
        assert.deepEqual(requests.map(r => r[0]), ['https://api.example/api/chat', 'https://api.example/api/simplify', 'https://api.example/api/speech']);
        for (const [, options] of requests) { assert.equal(options.credentials, 'omit'); assert.equal(options.headers.Authorization, undefined); }
    }
});
test('Pages: локальный API и запрет файлового, небезопасного и постороннего маршрута', () => {
    const api = createApi({ location: { protocol: 'http:', hostname: '127.0.0.1' }, fetchImpl() {} });
    assert.equal(api.endpoint('/api/speech'), '/api/speech');
    assert.throws(() => api.endpoint('https://evil.example'), /Invalid API path/);
    const remote = url => createApi({ location: { protocol: 'https:', hostname: 'tinyq300.github.io' }, getConfig: () => ({ apiBaseUrl: url }) });
    assert.throws(() => remote('http://api.example').endpoint('/api/chat'), /HTTPS/);
    assert.throws(() => remote('https://user:password@api.example').endpoint('/api/chat'), /HTTPS/);
    const file = createApi({ location: { protocol: 'file:', hostname: '' } }); assert.throws(() => file.endpoint('/api/speech'), { name: 'LocalServerRequired' });
});
test('Pages build: все ресурсы доступны под /heritageby/, приватные файлы не публикуются', async () => {
    const build = buildPages(); assert.equal(build.pages, 10); assert.ok(build.checkedReferences > 100);
    for (const forbidden of ['.env', 'backend', 'source-assets', 'server.js', 'package.json', 'docs', '.git']) assert.equal(fs.existsSync(path.join(build.output, forbidden)), false, forbidden);
    const server = createServer({ staticRoot: build.output, basePath: '/heritageby', apiKey: '' }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    try {
        for (const file of walk(build.output).filter(f => /\.(html|css|js|jpg|jpeg|png|svg|glb|mp3|mp4|patt)$/.test(f))) {
            const url = origin + '/heritageby/' + path.relative(build.output, file).split(path.sep).join('/');
            const response = await fetch(url, { method: 'HEAD' }); assert.equal(response.status, 200, url); assert.ok(Number(response.headers.get('Content-Length')) > 0, url);
        }
        const status = await (await fetch(origin + '/api/status')).json(); assert.equal(status.basePath, '/heritageby');
        const page = await (await fetch(origin + '/heritageby/gallery.html')).text(); assert.match(page, /assets\/js\/api-client\.js\?v=[a-f0-9]+/);
        for (const url of ['/heritageby/.env', '/heritageby/backend/server.cjs', '/heritageby/source-assets/models/rocket.obj', '/gallery.html']) assert.equal((await fetch(origin + url)).status, 404, url);
        const range = await fetch(origin + '/heritageby/assets/models/sample.glb', { headers: { Range: 'bytes=0-15' } });
        assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 16); assert.match(range.headers.get('Content-Range'), /^bytes 0-15\//);
        const audio = await fetch(origin + '/api/speech', { method: 'OPTIONS', headers: { Origin: 'https://tinyq300.github.io', 'Access-Control-Request-Method': 'POST' } }); assert.equal(audio.status, 204);
    } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
test('Pages validator: проверяет регистр имён и отсутствие ключей в публичной сборке', () => {
    const report = checkPages(); assert.ok(report.files > report.pages); assert.ok(report.bytes < 45 * 1024 * 1024);
});
