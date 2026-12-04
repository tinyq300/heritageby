'use strict';
const heroines = require('../../public/assets/js/data/heroines.js');
const DEFAULT_MODEL = 'heygen/heygen-voice-1-turbo:free';
const PROFILES = {
    calm: { voice: 'nadine', label: 'Спокойная рассказчица' },
    warm: { voice: 'meredith', label: 'Мягкий голос' },
    bright: { voice: 'noelle', label: 'Живой голос' }
};
const MODELS = new Set([DEFAULT_MODEL, 'heygen/heygen-voice-1-turbo', 'heygen/heygen-voice-1']);
const MAX_BYTES = 8 * 1024 * 1024;
function profileFor(id, choice = 'auto') {
    if (Object.hasOwn(PROFILES, choice)) return choice;
    return heroines[id]?.birthYear < 1800 ? 'calm' : ['marina', 'darya'].includes(id) ? 'bright' : 'warm';
}
function pcmToWav(pcm, rate = 44100) {
    if (!(pcm instanceof Uint8Array) || !pcm.length || pcm.length % 2 || ![16000, 22050, 24000, 44100, 48000].includes(rate)) throw new Error('Invalid PCM audio');
    const bytes = new Uint8Array(44 + pcm.length), data = new DataView(bytes.buffer);
    const tag = (offset, value) => { for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i); };
    tag(0, 'RIFF'); data.setUint32(4, 36 + pcm.length, true); tag(8, 'WAVE'); tag(12, 'fmt ');
    data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true);
    data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
    tag(36, 'data'); data.setUint32(40, pcm.length, true); bytes.set(pcm, 44); return bytes;
}
async function boundedAudio(response) {
    if (Number(response.headers.get('Content-Length') || 0) > MAX_BYTES) throw new Error('Audio too large');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing audio');
    const chunks = []; let total = 0;
    try {
        while (true) {
            const { value, done } = await reader.read(); if (done) break;
            total += value.length; if (total > MAX_BYTES) throw new Error('Audio too large'); chunks.push(value);
        }
    } catch (error) { await reader.cancel().catch(() => {}); throw error; }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
}
function createSpeechService() {
    const cache = new Map(); let size = 0;
    return async function speech(body, { apiKey = '', ttsModel = DEFAULT_MODEL, fetchImpl = fetch, signal } = {}) {
        const error = (message, status) => ({ status, body: { error: message } });
        if (!body || !Object.hasOwn(heroines, body.heroineId || '') || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 900 ||
            !['auto', ...Object.keys(PROFILES)].includes(body.profile || 'auto')) return error('Выберите героиню и текст до 900 символов.', 400);
        if (body.lang && body.lang !== 'ru-RU') return error('Для этого языка используйте голос устройства.', 422);
        if (!apiKey) return error('Нейросетевая озвучка пока не настроена.', 503);
        if (!MODELS.has(ttsModel)) return error('Модель озвучки не поддерживается этой настройкой.', 503);
        const profile = profileFor(body.heroineId, body.profile), voice = PROFILES[profile].voice;
        // Strip markup and provider control tags: only text, never user voice references or model IDs.
        const text = body.text.replace(/<[^>]*>|\[[^\]]*\]/g, '').replace(/https?:\/\/\S+/g, '').trim();
        if (!text) return error('Нет текста для озвучивания.', 400);
        const key = JSON.stringify([ttsModel, voice, text]);
        const saved = cache.get(key);
        if (saved && Date.now() - saved.at < 3600000) return { status: 200, audio: saved.audio, contentType: 'audio/wav', profile, cached: true };
        if (saved) { size -= saved.audio.length; cache.delete(key); }
        try {
            const timeout = AbortSignal.timeout(35000);
            const response = await fetchImpl('https://openrouter.ai/api/v1/audio/speech', {
                method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-OpenRouter-Title': 'Heritage Belarus Voice' },
                body: JSON.stringify({ model: ttsModel, input: text, voice, response_format: 'pcm', provider: { options: { heygen: { language: 'ru' } } } }),
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout
            });
            if (!response.ok) return error('Нейросетевой голос сейчас недоступен. Можно использовать голос устройства.', response.status === 429 ? 429 : 503);
            const type = response.headers.get('Content-Type') || '';
            if (!type.startsWith('audio/pcm')) return error('Сервис вернул неподдерживаемое аудио.', 502);
            const rate = Number(type.match(/rate=(\d+)/i)?.[1] || 44100);
            const audio = pcmToWav(await boundedAudio(response), rate);
            if (signal?.aborted) return error('Озвучивание отменено.', 499);
            while (size + audio.length > 16 * 1024 * 1024 || cache.size >= 24) {
                const first = cache.keys().next().value; if (first === undefined) break;
                size -= cache.get(first).audio.length; cache.delete(first);
            }
            cache.set(key, { audio, at: Date.now() }); size += audio.length;
            return { status: 200, audio, contentType: 'audio/wav', profile, cached: false };
        } catch { return error('Не удалось подготовить голос. Можно использовать голос устройства.', 503); }
    };
}
const speech = createSpeechService();
module.exports = { speech, createSpeechService, pcmToWav, profileFor, PROFILES, DEFAULT_MODEL };
