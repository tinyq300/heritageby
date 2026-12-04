'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createVoice, chooseBrowserVoice, splitText, createPlayer } = require('../public/assets/js/voice-chat.js');
const { createSpeechService, pcmToWav, profileFor, DEFAULT_MODEL } = require('../backend/services/speech-service.cjs');
const { createServer } = require('../backend/server.cjs');
const { once } = require('node:events');

function harness(extra = {}) {
    const instances = [], commits = [], statuses = [], transcripts = [], spoken = [];
    class Recognition { constructor() { instances.push(this); } start() { this.onstart(); } abort() {} stop() { this.onend(); } }
    class Utterance { constructor(text) { this.text = text; } }
    const controller = createVoice({ Recognition, synth: { cancel() {}, getVoices: () => [], speak: u => spoken.push(u) }, Utterance,
        onCommit: t => commits.push(t), onStatus: t => statuses.push(t), onTranscript: t => transcripts.push(t), ...extra });
    function result(index, text, final = true) { const row = [{ transcript: text }]; row.isFinal = final; instances[index].onresult({ results: [row] }); }
    return { controller, instances, commits, statuses, transcripts, spoken, result };
}
test('автоотправка: промежуточная речь, ошибка и отмена не создают вопрос', () => {
    const h = harness();
    h.controller.startRecording(); h.result(0, 'Промежуточная фраза', false); h.instances[0].onend(); assert.deepEqual(h.commits, []);
    h.controller.startRecording(); h.result(1, 'Фраза до ошибки'); h.instances[1].onerror({ error: 'network' }); h.instances[1].onend(); assert.deepEqual(h.commits, []);
    h.controller.startRecording(); h.result(2, 'Отменённый вопрос'); h.controller.stopRecording(); h.instances[2].onend(); assert.deepEqual(h.commits, []);
    h.controller.close();
});
test('автоотправка: превышение длины не отправляет обрезанный вопрос', () => {
    const h = harness(); h.controller.startRecording(); h.result(0, 'я'.repeat(1201)); h.instances[0].onend();
    assert.equal(h.commits.length, 0); assert.equal(h.transcripts.at(-1).length, 1201); assert.match(h.statuses.at(-1), /1200/); h.controller.close();
});
test('автоотправка: пауза завершает распознавание и отправляет вопрос без кнопки', async () => {
    const h = harness(); h.controller.startRecording(); h.result(0, 'Расскажи о Полоцке');
    await new Promise(resolve => setTimeout(resolve, 850)); assert.deepEqual(h.commits, ['Расскажи о Полоцке']); h.controller.close();
});
test('нейроголос: отменённая генерация не воспроизводится и не включает запасной голос', async () => {
    let complete, plays = 0, signal;
    const h = harness({ neuralSpeech: (text, options) => { signal = options.signal; return new Promise(resolve => { complete = resolve; }); }, player: { stop() {}, async play() { plays++; } } });
    const pending = h.controller.speak('История Полоцка.'); h.controller.close(); complete(new ArrayBuffer(4)); await pending;
    assert.equal(signal.aborted, true); assert.equal(plays, 0); assert.equal(h.spoken.length, 0);
});
test('файловый запуск: показывает причину и не маскирует её браузерным голосом', async () => {
    const h = harness({ neuralSpeech: async () => { const error = new Error('Start local server'); error.name = 'LocalServerRequired'; throw error; }, player: { stop() {} } });
    await h.controller.speak('Рассказ.'); assert.match(h.statuses.at(-1), /Start-local.cmd/); assert.equal(h.spoken.length, 0); h.controller.close();
});
test('нейроголос: запрашивает выбранную героиню и профиль, сбой возвращает голос устройства', async () => {
    let request, plays = 0;
    const h = harness({ neuralSpeech: async (text, options) => { request = { text, ...options }; return new ArrayBuffer(4); }, player: { stop() {}, async play() { plays++; return true; } } });
    await h.controller.speak('Рассказ.', 'ru-RU', { heroineId: 'euphrosyne', profile: 'calm', rate: .9 });
    assert.equal(request.heroineId, 'euphrosyne'); assert.equal(request.profile, 'calm'); assert.equal(plays, 1); assert.equal(h.spoken.length, 0); h.controller.close();
    const fail = harness({ neuralSpeech: async () => { throw new Error('offline'); }, player: { stop() {} } });
    await fail.controller.speak('Рассказ.'); assert.equal(fail.spoken.length, 1); assert.match(fail.statuses.at(-1), /голос устройства/); fail.controller.close();
});
test('браузерный голос: выбирает подходящий язык и естественный женский голос', () => {
    const old = { name: 'Old Russian', lang: 'ru-RU', voiceURI: 'old' }, natural = { name: 'Microsoft Svetlana Online Natural', lang: 'ru-RU', voiceURI: 'natural' };
    assert.equal(chooseBrowserVoice([old, { name: 'Google English', lang: 'en-US' }, natural], 'ru-RU'), natural);
    assert.equal(chooseBrowserVoice([old, natural], 'ru-RU', 'old'), old);
    const text = 'Одна мысль. '.repeat(180); const chunks = splitText(text); assert.ok(chunks.every(c => c.length <= 700)); assert.equal(chunks.join(' '), text.trim());
});
test('плеер: остановка во время декодирования исключает запоздавшее воспроизведение', async () => {
    let decode, decoding, starts = 0;
    const started = new Promise(resolve => { decoding = resolve; });
    class Context { constructor() { this.state = 'running'; } decodeAudioData() { return new Promise(resolve => { decode = resolve; decoding(); }); } createBufferSource() { return { playbackRate: {}, connect() {}, start() { starts++; } }; } }
    const player = createPlayer({ AudioContext: Context });
    const pending = player.play(new ArrayBuffer(4), { rate: 1, onEnded() {}, onError() {} });
    await started; player.stop(); decode({}); assert.equal(await pending, false); assert.equal(starts, 0);
});

const speechBody = { heroineId: 'euphrosyne', text: 'История Полоцка.', profile: 'auto', lang: 'ru-RU' };
function pcmResponse() { return new Response(new Uint8Array([0, 0, 20, 0, 40, 0, 20, 0]), { headers: { 'Content-Type': 'audio/pcm;rate=44100;channels=1' } }); }
test('озвучка: PCM превращается в WAV с правильной частотой и длиной', () => {
    const wav = pcmToWav(new Uint8Array([0, 0, 1, 0]), 44100); const d = new DataView(wav.buffer);
    assert.equal(Buffer.from(wav).subarray(0, 4).toString(), 'RIFF'); assert.equal(d.getUint32(24, true), 44100); assert.equal(d.getUint32(40, true), 4); assert.equal(wav.length, 48);
    assert.throws(() => pcmToWav(new Uint8Array([1]))); assert.throws(() => pcmToWav(new Uint8Array(4), 99999));
});
test('озвучка: модель и голос определяются сервером, успешное аудио кешируется', async () => {
    let calls = 0;
    const service = createSpeechService(); const options = { apiKey: 'test-secret', fetchImpl: async (url, req) => {
        calls++; assert.equal(url, 'https://openrouter.ai/api/v1/audio/speech'); assert.doesNotThrow(() => new Headers(req.headers));
        const body = JSON.parse(req.body); assert.equal(body.model, DEFAULT_MODEL); assert.equal(body.voice, 'nadine'); assert.equal(body.response_format, 'pcm'); assert.equal(body.input, 'История Полоцка.');
        assert.equal(body.input_references, undefined); return pcmResponse();
    } };
    const result = await service({ ...speechBody, model: 'unauthorized-model', voice: 'unapproved' }, options);
    assert.equal(result.status, 200); assert.equal(result.contentType, 'audio/wav'); assert.equal(result.profile, 'calm');
    assert.equal((await service(speechBody, options)).cached, true); assert.equal(calls, 1);
    assert.equal(profileFor('marina'), 'bright'); assert.equal(profileFor('sofya'), 'warm');
    assert.ok(!Buffer.from(result.audio).toString().includes('test-secret'));
});
test('озвучка: отклоняет некорректные запросы, не переключается автоматически на платную модель', async () => {
    const speech = createSpeechService(); const options = { apiKey: 'test', fetchImpl: () => { throw new Error('Unexpected call'); } };
    assert.equal((await speech({ ...speechBody, heroineId: 'unknown' }, options)).status, 400);
    assert.equal((await speech({ ...speechBody, text: 'я'.repeat(901) }, options)).status, 400);
    assert.equal((await speech({ ...speechBody, profile: 'not-approved' }, options)).status, 400);
    assert.equal((await speech({ ...speechBody, lang: 'be-BY' }, options)).status, 422);
    assert.equal((await speech(speechBody, { ...options, ttsModel: 'paid-unknown' })).status, 503);
    assert.equal((await speech(speechBody)).status, 503);
});
test('озвучка: ошибка провайдера, чужой формат и отмена дают безопасный ответ', async () => {
    for (const fetchImpl of [async () => new Response('{}', { status: 402 }), async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }), async () => { throw new Error('secret-provider-error'); }]) {
        const result = await createSpeechService()(speechBody, { apiKey: 'test-secret', fetchImpl });
        assert.ok(result.status >= 400); assert.ok(!JSON.stringify(result).includes('test-secret')); assert.ok(!JSON.stringify(result).includes('secret-provider-error'));
    }
    const cancel = new AbortController(); cancel.abort();
    assert.equal((await createSpeechService()(speechBody, { apiKey: 'test', signal: cancel.signal, fetchImpl: async () => pcmResponse() })).status, 499);
});
test('HTTP и Worker: отдают WAV, сохраняют CORS и закрывают серверные файлы', async () => {
    const server = createServer({ apiKey: 'test', fetchImpl: async () => pcmResponse() }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
    try {
        const url = `http://127.0.0.1:${server.address().port}`;
        const status = await (await fetch(url + '/api/status')).json(); assert.equal(status.service, 'heritageby-chat'); assert.ok(status.capabilities.includes('speech')); assert.ok(!JSON.stringify(status).includes('test-secret'));
        const r = await fetch(url + '/api/speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(speechBody) });
        assert.equal(r.status, 200); assert.equal(r.headers.get('Content-Type'), 'audio/wav'); assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString(), 'RIFF');
        assert.equal((await fetch(url + '/api/speech-service.cjs')).status, 404);
    } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    require('../scripts/build-api.cjs').buildApi(); const fs = require('node:fs'), path = require('node:path');
    const source = fs.readFileSync(path.join(__dirname, '../dist/api/worker.mjs'), 'utf8');
    const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
    const r = await worker.fetch(new Request('https://api.example/api/speech', { method: 'POST', headers: { Origin: 'https://tinyq300.github.io', 'Content-Type': 'application/json' }, body: JSON.stringify(speechBody) }));
    assert.equal(r.status, 503); assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://tinyq300.github.io');
    const preflight = await worker.fetch(new Request('https://api.example/api/speech', { method: 'OPTIONS', headers: { Origin: 'https://tinyq300.github.io', 'Access-Control-Request-Method': 'POST' } })); assert.equal(preflight.status, 204);
    const { createWorker } = await import('../backend/worker-runtime.mjs');
    const configured = createWorker({ speech: createSpeechService(), fetchImpl: async () => pcmResponse() });
    const audio = await configured.fetch(new Request('https://api.example/api/speech', { method: 'POST', headers: { Origin: 'https://tinyq300.github.io', 'Content-Type': 'application/json' }, body: JSON.stringify(speechBody) }), { OPENROUTER_API_KEY: 'test-secret' });
    assert.equal(audio.headers.get('Content-Type'), 'audio/wav'); assert.equal(Buffer.from(await audio.arrayBuffer()).subarray(0, 4).toString(), 'RIFF');
});
