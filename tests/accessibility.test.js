'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../public/assets/js/accessibility.js'), 'utf8');
const oldVoice = { name: 'Microsoft Pavel', lang: 'ru-RU' };
const naturalVoice = { name: 'Microsoft Svetlana Online (Natural)', lang: 'ru-RU' };

function page({ text = 'История Беларуси без точки', voices = [oldVoice, naturalVoice], paragraphs, segmenter = true } = {}) {
    const spoken = [], timers = new Map(), listeners = new Set(), nodes = new Map();
    let timerId = 0;
    const classes = new Set();
    const button = { innerHTML: '', classList: {
        add: value => classes.add(value), remove: value => classes.delete(value)
    } };
    nodes.set('a11y-toolbar', { querySelectorAll: () => [], querySelector: selector => selector === '#a11y-speech-btn' ? button : null });
    const main = { querySelectorAll: () => (paragraphs || []).map(innerText => ({ innerText, closest: () => null })) };
    const document = {
        readyState: 'loading', addEventListener() {},
        getElementById: id => nodes.get(id), querySelector: selector => selector === 'main' ? main : null,
        createElement: () => ({ setAttribute() {}, style: {} }),
        body: { appendChild: el => nodes.set(el.id, el), classList: { remove() {} } }
    };
    const synth = { getVoices: () => voices, speak: utterance => spoken.push(utterance), cancel() {},
        addEventListener: (event, fn) => listeners.add(fn), removeEventListener: (event, fn) => listeners.delete(fn) };
    const window = { speechSynthesis: synth, addEventListener() {}, getSelection: () => ({ toString: () => text }) };
    vm.runInNewContext(source, { window, document, console, Intl: segmenter ? Intl : {},
        localStorage: { getItem: () => null, setItem() {} }, SpeechSynthesisUtterance: class { constructor(value) { this.text = value; } },
        setTimeout: (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId; }, clearTimeout: id => timers.delete(id)
    });
    return { spoken, timers, listeners, button, nodes, synth, classes, api: window.a11y,
        setVoices(value) { voices = value; for (const listener of [...listeners]) listener(); },
        tick() { const [id, timer] = timers.entries().next().value || []; if (timer) { timers.delete(id); timer.fn(); } },
        finish() { let guard = 1000; while (classes.has('active') && --guard) { if (timers.size) this.tick(); else spoken.at(-1).onend(); } assert.ok(guard); }
    };
}

test('доступность: естественный русский голос и спокойный темп без изменения высоты', () => {
    const p = page({ voices: [{ name: 'Natural English', lang: 'en-US' }, oldVoice, naturalVoice] });
    p.api.toggleSpeech();
    assert.equal(p.spoken[0].voice, naturalVoice);
    assert.equal(p.spoken[0].rate, .92);
    assert.equal(p.spoken[0].pitch, 1);
    assert.equal(p.spoken[0].text, 'История Беларуси без точки');
    p.finish(); assert.equal(p.spoken.length, 1);
});

test('доступность: длинный текст и незавершённое последнее предложение читаются без потерь', () => {
    const text = 'История Полоцка. Здесь жили известные женщины. '.repeat(30) + 'Последняя фраза без точки';
    for (const segmenter of [true, false]) {
        const p = page({ text, segmenter }); p.api.toggleSpeech(); p.finish();
        assert.equal(p.spoken.map(u => u.text).join(' '), text);
        assert.ok(p.spoken.every(u => u.text.length <= 220));
        assert.ok(p.spoken.every(u => u.text.includes(' ')));
    }
});

test('доступность: читает основное содержимое и сохраняет паузы между абзацами', () => {
    const p = page({ text: '', paragraphs: ['Заголовок', 'Первый рассказ. Продолжение рассказа.'] });
    p.api.toggleSpeech(); assert.equal(p.spoken[0].text, 'Заголовок');
    p.spoken[0].onend(); assert.equal([...p.timers.values()][0].delay, 160);
    p.tick(); assert.equal(p.spoken[1].text, 'Первый рассказ. Продолжение рассказа.'); p.finish();
});

test('доступность: ожидает загрузку голосов, выбирает голос один раз на чтение', () => {
    const p = page({ voices: [], text: 'Первый абзац\nВторой абзац' });
    p.api.toggleSpeech(); assert.equal(p.spoken.length, 0);
    p.setVoices([naturalVoice]); assert.equal(p.spoken[0].voice, naturalVoice);
    assert.equal(p.listeners.size, 0); assert.equal(p.timers.size, 0);
    p.setVoices([oldVoice]); p.spoken[0].onend(); p.tick();
    assert.equal(p.spoken[1].voice, naturalVoice); p.finish();
});

test('доступность: пустой список голосов не блокирует чтение бесконечно', () => {
    const p = page({ voices: [] }); p.api.toggleSpeech(); p.tick();
    assert.equal(p.spoken.length, 1); assert.equal(p.spoken[0].lang, 'ru-RU');
    assert.equal(p.listeners.size, 0); p.finish();
});

test('доступность: отмена загрузки и паузы не возобновляет чтение', () => {
    const waiting = page({ voices: [] }); waiting.api.toggleSpeech(); waiting.api.toggleSpeech();
    waiting.setVoices([naturalVoice]); waiting.tick();
    assert.equal(waiting.spoken.length, 0); assert.equal(waiting.listeners.size, 0);
    const p = page({ text: 'Первый абзац\nВторой абзац' }); p.api.toggleSpeech(); p.spoken[0].onend();
    p.api.toggleSpeech(); p.tick(); assert.equal(p.spoken.length, 1); assert.equal(p.timers.size, 0);
});

test('доступность: события старого чтения не вмешиваются в повторный запуск', () => {
    const p = page({ text: 'Первый абзац\nВторой абзац' });
    p.api.toggleSpeech(); const old = p.spoken[0]; p.api.toggleSpeech(); p.api.toggleSpeech();
    old.onend(); old.onerror(); assert.equal(p.spoken.length, 2); assert.equal(p.timers.size, 0);
    assert.ok(p.classes.has('active')); p.finish(); assert.equal(p.spoken.length, 3);
});

test('доступность: ошибка останавливает чтение, не пропускает текст молча', () => {
    const p = page({ text: 'Первый абзац\nВторой абзац' }); p.api.toggleSpeech(); p.spoken[0].onerror();
    assert.equal(p.spoken.length, 1); assert.equal(p.classes.has('active'), false);
    assert.match(p.nodes.get('a11y-live-announcer').textContent, /Не удалось/);
});
