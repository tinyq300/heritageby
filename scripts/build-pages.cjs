'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { checkPages, walk } = require('./check-pages.cjs');
const root = path.resolve(__dirname, '..');
function buildPages() {
    const source = path.join(root, 'public'), output = path.join(root, 'dist/pages');
    checkPages(source);
    // Delete only the generated Pages directory, after checking its absolute location.
    if (output !== path.resolve(root, 'dist', 'pages') || !output.startsWith(root + path.sep)) throw new Error('Unsafe output directory');
    fs.rmSync(output, { recursive: true, force: true }); fs.mkdirSync(path.dirname(output), { recursive: true }); fs.cpSync(source, output, { recursive: true });
    const configured = process.env.HERITAGE_API_BASE_URL?.trim();
    if (configured) {
        const url = new URL(configured); if (url.protocol !== 'https:' || url.username || url.password) throw new Error('HERITAGE_API_BASE_URL must be a public HTTPS origin');
        fs.writeFileSync(path.join(output, 'assets/js/chat-config.js'), 'globalThis.HeritageChatConfig = Object.freeze(' + JSON.stringify({ apiBaseUrl: url.origin }) + ');\n');
    }
    for (const file of walk(output).filter(f => f.endsWith('.html'))) {
        const html = fs.readFileSync(file, 'utf8').replace(/((?:src|href)=["'])(assets\/[^"'?]+\.(?:js|css))(?:\?[^"']*)?(["'])/g, (all, before, asset, after) => {
            const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(output, asset))).digest('hex').slice(0, 12);
            return before + asset + '?v=' + hash + after;
        });
        fs.writeFileSync(file, html);
    }
    const result = checkPages(output); console.log('GitHub Pages build: ' + output); console.log(JSON.stringify(result)); return { output, ...result };
}
if (require.main === module) { try { buildPages(); } catch (error) { console.error(error.message); process.exitCode = 1; } }
module.exports = { buildPages };
