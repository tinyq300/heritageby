'use strict';
const fs = require('node:fs'), path = require('node:path');
const project = path.resolve(__dirname, '..');
function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) throw new Error('Public files must not be symlinks: ' + file);
        return entry.isDirectory() ? walk(file) : [file];
    });
}
function checkPages(root = path.join(project, 'public')) {
    root = path.resolve(root); const errors = [], files = walk(root), checked = new Set();
    function checkRef(value, base, owner) {
        value = value.replace(/&amp;/g, '&').trim();
        if (!value || /^(?:[a-z]+:|\/\/|#)/i.test(value) || value.includes('${') || value.includes('URL_')) return;
        if (value.startsWith('/')) { errors.push(`${owner}: absolute path breaks project Pages: ${value}`); return; }
        const clean = decodeURIComponent(value.split(/[?#]/)[0]); if (!clean) return;
        const target = path.resolve(base, clean), key = owner + ':' + clean;
        if (checked.has(key)) return; checked.add(key);
        if (!target.startsWith(root + path.sep)) { errors.push(`${owner}: path leaves public directory: ${clean}`); return; }
        let cursor = root;
        for (const part of path.relative(root, target).split(path.sep)) {
            if (!fs.existsSync(cursor) || !fs.readdirSync(cursor).includes(part)) { errors.push(`${owner}: missing file or wrong letter case: ${clean}`); return; }
            cursor = path.join(cursor, part);
        }
        if (!fs.statSync(target).isFile()) errors.push(`${owner}: link is not a file: ${clean}`);
    }
    for (const file of files) {
        const rel = path.relative(root, file).replaceAll('\\', '/');
        if (/(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|backend\/|server\.(?:js|cjs))/.test(rel)) errors.push('Private file in public directory: ' + rel);
        if (!/\.(?:html|js|css|json|md|txt)$/.test(file)) continue;
        let text = fs.readFileSync(file, 'utf8');
        if (/sk-or-[A-Za-z0-9_-]{25,}/.test(text)) errors.push('Provider credential in public file: ' + rel);
        if (rel.includes('/vendor/')) continue;
        if (file.endsWith('.html')) {
            text = text.replace(/<!--[\s\S]*?-->/g, '');
            for (const match of text.matchAll(/\b(?:src|href|poster|url)\s*=\s*["']([^"']+)["']/gi)) checkRef(match[1], path.dirname(file), rel);
            const markup = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''), ids = new Set();
            for (const match of markup.matchAll(/\bid=["']([^"']+)["']/g)) { if (ids.has(match[1])) errors.push(`${rel}: duplicate element id ${match[1]}`); ids.add(match[1]); }
        }
        for (const match of text.matchAll(/url\(\s*["']?([^\s"')]+)/g)) checkRef(match[1], path.dirname(file), rel);
        if (file.endsWith('.js') || file.endsWith('.html')) for (const match of text.matchAll(/["'`](assets\/[^\s"'`<>?]+)/g)) checkRef(match[1], root, rel);
    }
    if (!fs.existsSync(path.join(root, 'index.html'))) errors.push('Missing index.html');
    if (errors.length) throw new Error(errors.join('\n'));
    return { pages: files.filter(f => f.endsWith('.html')).length, files: files.length, checkedReferences: checked.size, bytes: files.reduce((n, f) => n + fs.statSync(f).size, 0) };
}
if (require.main === module) {
    try { console.log(JSON.stringify(checkPages(process.argv[2]), null, 2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { checkPages, walk };
