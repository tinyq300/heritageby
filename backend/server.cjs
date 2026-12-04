'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream');

const { answerChat: answerCore, cleanAnswer } = require('./services/chat-service.cjs');
const { simplify } = require('./services/simplify-service.cjs');
const { speech } = require('./services/speech-service.cjs');
function answerChat(body, options = {}) {
    return answerCore(body, { apiKey: process.env.OPENROUTER_API_KEY, model: process.env.OPENROUTER_MODEL || 'openrouter/free', ...options });
}

function json(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
}

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.glb': 'model/gltf-binary', '.usdz': 'model/vnd.usdz+zip', '.patt': 'application/octet-stream', '.json': 'application/json', '.woff2': 'font/woff2' };
function createServer(options = {}) {
    const root = path.resolve(options.staticRoot || path.join(__dirname, '../public'));
    const basePath = (options.basePath || process.env.PAGES_BASE_PATH || '').replace(/\/$/, '');
    if (basePath && !/^\/(?:[a-zA-Z0-9_-]+\/?)+$/.test(basePath)) throw new Error('Invalid preview base path');
    // Bound per-address traffic and concurrent upstream calls. Keys and provider errors are never returned.
    const clients = new Map();
    let upstream = 0;
    return http.createServer(async (req, res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        let pathname;
        try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
        catch { json(res, 400, { error: 'Некорректный адрес.' }); return; }
        if (basePath && pathname === basePath) { res.writeHead(302, { Location: basePath + '/' }).end(); return; }
        if (basePath && pathname.startsWith(basePath + '/')) pathname = pathname.slice(basePath.length);
        else if (basePath && !pathname.startsWith('/api/') && pathname !== '/health') { res.writeHead(404).end(); return; }
        const sameOrigin = !req.headers.origin || req.headers.origin === `http://${req.headers.host}` || req.headers.origin === `https://${req.headers.host}`;
        const allowedOrigins = String(process.env.ALLOWED_ORIGINS || 'https://tinyq300.github.io').split(',').map(s => s.trim());
        const allowedOrigin = sameOrigin || allowedOrigins.includes(req.headers.origin);
        if (req.headers.origin && allowedOrigin) { res.setHeader('Access-Control-Allow-Origin', req.headers.origin); res.setHeader('Vary', 'Origin'); }
        if (pathname === '/api/status' || pathname === '/health') {
            if (!['GET', 'HEAD'].includes(req.method)) { json(res, 405, { error: 'Используйте GET.' }); return; }
            json(res, 200, { service: 'heritageby-chat', ready: Boolean(process.env.OPENROUTER_API_KEY?.trim()), protocolVersion: 2, capabilities: ['chat', 'simplify', 'speech'], basePath });
            return;
        }
        if (['/api/chat', '/api/simplify', '/api/speech'].includes(pathname)) {
            if (!allowedOrigin) { json(res, 403, { error: 'Недопустимый источник запроса.' }); return; }
            if (req.method === 'OPTIONS') {
                if (!req.headers.origin || req.headers['access-control-request-method'] !== 'POST') { json(res, 403, { error: 'Недопустимый запрос.' }); return; }
                res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' }).end(); return;
            }
            if (req.method !== 'POST') { json(res, 405, { error: 'Используйте POST.' }); return; }
            if (!(req.headers['content-type'] || '').startsWith('application/json')) { json(res, 415, { error: 'Ожидается JSON.' }); return; }
            const now = Date.now(), address = req.socket.remoteAddress;
            for (const [key, value] of clients) if (now - value.start > 60000) clients.delete(key);
            const client = clients.get(address) || { start: now, count: 0 };
            if (clients.size >= 10000 || ++client.count > 20 || upstream >= 8) { json(res, 429, { error: 'Подождите немного перед следующим вопросом.' }); return; }
            clients.set(address, client);
            const chunks = [];
            let bytes = 0;
            try {
                for await (const chunk of req) {
                    bytes += chunk.length;
                    if (bytes > 24000) { json(res, 413, { error: 'Слишком большой запрос.' }); return; }
                    chunks.push(chunk);
                }
                const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                upstream++;
                const audioController = new AbortController();
                const cancelAudio = () => { if (!res.writableEnded) audioController.abort(); };
                if (pathname === '/api/speech') res.once('close', cancelAudio);
                try {
                    const runtimeOptions = { apiKey: process.env.OPENROUTER_API_KEY, model: process.env.OPENROUTER_MODEL || 'openrouter/free', ttsModel: process.env.OPENROUTER_TTS_MODEL || undefined, ...options, signal: audioController.signal };
                    const result = pathname === '/api/speech' ? await speech(body, runtimeOptions)
                        : pathname === '/api/simplify' ? await simplify(body, runtimeOptions) : await answerChat(body, options);
                    if (res.destroyed) return;
                    if (result.audio) {
                        res.writeHead(200, { 'Content-Type': result.contentType, 'Cache-Control': 'no-store', 'Content-Length': result.audio.length });
                        res.end(Buffer.from(result.audio));
                    } else json(res, result.status, result.body);
                }
                finally { res.removeListener('close', cancelAudio); upstream--; }
            } catch { if (!res.headersSent) json(res, 400, { error: 'Некорректный JSON.' }); }
            return;
        }
        if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
        const parts = pathname.split('/').filter(Boolean);
        const extension = path.extname(pathname === '/' ? 'index.html' : pathname).toLowerCase();
        if (parts.some(part => part.startsWith('.') || /[\\:]/.test(part)) || !mime[extension] ||
            (parts.length > 1 && parts[0] !== 'assets')) {
            res.writeHead(404).end(); return;
        }
        const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
        if (!file.startsWith(root + path.sep)) { res.writeHead(404).end(); return; }
        try {
            const stat = await fs.promises.stat(file);
            if (!stat.isFile()) { res.writeHead(404).end(); return; }
            const headers = { 'Content-Type': mime[extension], 'Content-Length': stat.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
            let start = 0, end = stat.size - 1, status = 200;
            if (req.headers.range) {
                const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
                if (!range || (!range[1] && !range[2])) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end(); return; }
                start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
                end = range[1] && range[2] ? Math.min(Number(range[2]), end) : end;
                if (start > end || start >= stat.size) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end(); return; }
                status = 206; headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`; headers['Content-Length'] = end - start + 1;
            }
            res.writeHead(status, headers);
            if (req.method === 'HEAD') res.end();
            else pipeline(fs.createReadStream(file, { start, end }), res, () => {});
        } catch { res.writeHead(404).end(); }
    });
}

if (require.main === module) {
    const port = Number(process.env.PORT || 3000), host = process.env.HOST || '127.0.0.1';
    let previewUrl = `http://127.0.0.1:${port}${(process.env.PAGES_BASE_PATH || '').replace(/\/$/, '')}/gallery.html`;
    function openBrowser() {
        if (!process.argv.includes('--open-browser') || process.platform !== 'win32') return;
        const browser = require('node:child_process').spawn('cmd.exe', ['/d', '/c', 'start', '', previewUrl], { windowsHide: true, stdio: 'ignore' });
        browser.on('error', () => console.log(`Откройте сайт вручную: ${previewUrl}`));
    }
    const server = createServer();
    server.on('error', async error => {
        if (error.code === 'EADDRINUSE' && process.argv.includes('--open-browser')) {
            try {
                const response = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(2000) });
                const status = await response.json();
                if (status.service === 'heritageby-chat' && status.capabilities?.includes('speech')) {
                    const prefix = typeof status.basePath === 'string' && /^\/(?:[a-zA-Z0-9_-]+\/?)+$/.test(status.basePath) ? status.basePath.replace(/\/$/, '') : '';
                    previewUrl = `http://127.0.0.1:${port}${prefix}/gallery.html`;
                    console.log(`Приложение уже запущено: ${previewUrl}`); openBrowser(); return;
                }
            } catch {}
        }
        console.error(error.code === 'EADDRINUSE' ? `Порт ${port} занят. Закройте прежнее окно сервера и повторите запуск.` : 'Не удалось запустить локальный сервер.');
        process.exitCode = 1;
    });
    server.listen(port, host, () => {
        console.log(`Heritage Belarus: http://${host}:${port}/gallery.html`);
        console.log(process.env.OPENROUTER_API_KEY ? 'ИИ подключён через сервер.' : 'Ключ ИИ не задан: доступны ответы из исторической справки.');
        openBrowser();
    });
}
module.exports = { createServer, answerChat, cleanAnswer };
