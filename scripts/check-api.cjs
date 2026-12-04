'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
async function checkApi() {
    const config = { globalThis: {} }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/assets/js/chat-config.js'), 'utf8'), config);
    const base = process.env.HERITAGE_API_BASE_URL || config.globalThis.HeritageChatConfig.apiBaseUrl;
    if (new URL(base).protocol !== 'https:') throw new Error('API requires HTTPS');
    const health = await fetch(new URL('/health', base), { signal: AbortSignal.timeout(15000) });
    const status = await health.json();
    const missing = ['chat', 'simplify', 'speech'].filter(feature => !status.capabilities?.includes(feature));
    console.log(JSON.stringify({ api: base, online: health.ok, ready: status.ready, protocolVersion: status.protocolVersion, missingCapabilities: missing }, null, 2));
    if (!health.ok || !status.ready || missing.length) throw new Error('Update the backend Worker and its server-side secret before publishing Pages.');
    // A browser must be able to send requests from the real Pages origin.
    for (const route of ['chat', 'simplify', 'speech']) {
        const response = await fetch(new URL('/api/' + route, base), { method: 'OPTIONS', headers: { Origin: 'https://tinyq300.github.io', 'Access-Control-Request-Method': 'POST' }, signal: AbortSignal.timeout(15000) });
        if (response.status !== 204 || response.headers.get('Access-Control-Allow-Origin') !== 'https://tinyq300.github.io') throw new Error('CORS is not ready for ' + route);
    }
}
if (require.main === module) checkApi().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { checkApi };
