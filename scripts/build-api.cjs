'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function wrap(file, imports = '') {
    return `(() => { const module = { exports: {} }; ${imports}\n${fs.readFileSync(path.join(root, file), 'utf8')}\nreturn module.exports; })()`;
}
const runtime = fs.readFileSync(path.join(root, 'backend/worker-runtime.mjs'), 'utf8');
const source = `// Generated from the tested gallery records, topic policy and API service.\n` +
    `const records = ${wrap('public/assets/js/data/heroines.js')};\n` +
    `const topicPolicy = ${wrap('public/assets/js/chat-policy.js')};\n` +
    `const service = ${wrap('backend/services/chat-service.cjs', `const require = name => name.endsWith('heroines.js') ? records : topicPolicy;`)};\n` +
    `const simpleBiographies = ${wrap('public/assets/js/data/simple-biographies.js')};\n` +
    `const simplification = ${wrap('backend/services/simplify-service.cjs', `const require = name => name.endsWith('heroines.js') ? records : simpleBiographies;`)};\n` +
    `const speechService = ${wrap('backend/services/speech-service.cjs', 'const require = () => records;')};\n` +
    runtime + '\nexport default createWorker({ answerChat: service.answerChat, simplify: simplification.simplify, speech: speechService.speech });\n';
function buildApi(output = path.join(root, 'dist/api/worker.mjs')) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, source);
    return output;
}
if (require.main === module) console.log(`API Worker built: ${buildApi(process.argv[2] ? path.resolve(process.argv[2]) : undefined)}`);
module.exports = { buildApi };
