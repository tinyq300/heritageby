(function (root) {
    'use strict';
    function splitText(text, limit = 700) {
        const words = text.replace(/\s+/g, ' ').trim().split(' '), chunks = []; let part = '';
        for (const word of words) {
            if (part && part.length + word.length + 1 > limit) { chunks.push(part); part = ''; }
            if (word.length > limit) { if (part) { chunks.push(part); part = ''; } for (let i = 0; i < word.length; i += limit) chunks.push(word.slice(i, i + limit)); }
            else part += (part ? ' ' : '') + word;
        }
        if (part) chunks.push(part); return chunks;
    }
    function chooseBrowserVoice(voices, lang, preferred = '') {
        const available = voices.filter(v => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
        const exact = available.find(v => v.voiceURI === preferred); if (exact) return exact;
        const score = v => (/natural|neural|premium|online/i.test(v.name) ? 30 : 0) + (/svetlana|irina|anna|dariya|tatiana|female|woman/i.test(v.name) ? 20 : 0) + (/google/i.test(v.name) ? 10 : 0);
        return available.sort((a, b) => score(b) - score(a))[0];
    }
    function createVoice({ Recognition, synth, Utterance, onTranscript, onStatus, onCommit = () => {}, onListening = () => {}, onSpeaking = () => {}, neuralSpeech, player, secure = true }) {
        let recognition = null, recording = false, generation = 0, timer = null, silence = null, grace = null;
        let speechVersion = 0, speechAbort = null;
        function clearRecordingTimers() { clearTimeout(timer); clearTimeout(silence); clearTimeout(grace); }
        function stopSpeech() { speechVersion++; speechAbort?.abort(); speechAbort = null; player?.stop(); synth?.cancel(); onSpeaking(false, 'idle'); }
        function stopRecording() {
            const old = recognition; recognition = null; generation++; recording = false; clearRecordingTimers();
            try { old?.abort(); } catch {} onListening(false);
        }
        function startRecording(base = '', lang = 'ru-RU') {
            if (!Recognition || !secure) { onStatus('Голосовой ввод недоступен. Напишите вопрос текстом.'); return; }
            if (recording) { try { recognition?.stop(); } catch {} return; }
            stopSpeech(); stopRecording();
            const current = ++generation; let resultText = '', hadError = false;
            const combined = () => [base.trim(), resultText.trim()].filter(Boolean).join(' ');
            function finish() {
                if (generation !== current) return;
                generation++; recording = false; recognition = null; clearRecordingTimers(); onListening(false);
                if (hadError || !resultText.trim()) { onStatus('Не расслышала фразу. Нажмите «Говорить», чтобы попробовать ещё раз.'); return; }
                const text = combined(); onTranscript(text);
                if (text.length > 1200) { onStatus('Фраза слишком длинная. Сократите вопрос до 1200 символов и отправьте его.'); return; }
                onStatus('Отправляю ваш вопрос…'); onCommit(text);
            }
            function stopAfterPause() {
                if (generation !== current) return;
                try { recognition?.stop(); } catch { finish(); }
                if (generation === current) grace = setTimeout(finish, 1000);
            }
            try {
                const instance = new Recognition(); recognition = instance;
                instance.lang = lang; instance.continuous = false; instance.interimResults = true; instance.maxAlternatives = 1;
                instance.onstart = () => { if (generation !== current) return; onStatus('Слушаю вас. После паузы вопрос отправится сам.'); };
                instance.onspeechstart = () => { if (generation === current) clearTimeout(silence); };
                instance.onspeechend = () => { if (generation === current) { clearTimeout(silence); silence = setTimeout(stopAfterPause, 800); } };
                instance.onresult = event => {
                    if (generation !== current) return;
                    clearTimeout(silence); let interim = ''; resultText = '';
                    for (let i = 0; i < event.results.length; i++) {
                        const words = event.results[i][0]?.transcript || '';
                        if (event.results[i].isFinal) resultText += words + ' '; else interim += words;
                    }
                    onTranscript([base.trim(), resultText.trim(), interim.trim()].filter(Boolean).join(' '));
                    if (resultText.trim() && !interim) silence = setTimeout(stopAfterPause, 800);
                };
                instance.onerror = event => {
                    if (generation !== current) return; hadError = true;
                    const errors = { 'not-allowed': 'Доступ к микрофону запрещён. Разрешите его в настройках браузера или напишите вопрос.', 'service-not-allowed': 'Браузер запретил распознавание. Напишите вопрос текстом.', 'audio-capture': 'Микрофон не найден или занят.', network: 'Не удалось связаться со службой распознавания. Текст вопроса не отправлен.', 'no-speech': 'Речь не обнаружена. Нажмите «Говорить» и попробуйте ещё раз.', 'language-not-supported': 'Этот язык недоступен в службе распознавания.' };
                    onTranscript(combined()); stopRecording(); onStatus(errors[event.error] || 'Не удалось распознать речь. Вопрос не отправлен.');
                };
                instance.onend = finish;
                recording = true; onListening(true); onStatus('Включаю микрофон…'); instance.start();
                if (generation === current) timer = setTimeout(stopAfterPause, 30000);
            } catch { stopRecording(); onStatus('Не удалось включить микрофон. Напишите вопрос или попробуйте ещё раз.'); }
        }
        function browserSpeak(text, lang, options, current, fallback = false) {
            if (!synth || !Utterance) { onSpeaking(false, 'idle'); onStatus('Озвучивание недоступно. Текст ответа остаётся в чате.'); return; }
            const voice = chooseBrowserVoice(synth.getVoices(), lang, options.deviceVoice);
            if (!voice && lang.startsWith('be')) { onSpeaking(false, 'idle'); onStatus('На устройстве нет белорусского голоса. Выберите другой язык озвучивания.'); return; }
            const parts = splitText(text, 220);
            function next() {
                if (current !== speechVersion) return;
                const part = parts.shift(); if (!part) { onSpeaking(false, 'idle'); onStatus('Ответ озвучен. Можно задать следующий вопрос.'); return; }
                const utterance = new Utterance(part); utterance.lang = lang; utterance.rate = options.rate || 1; utterance.pitch = 1;
                if (voice) utterance.voice = voice;
                utterance.onend = next;
                utterance.onerror = () => { if (current === speechVersion) { stopSpeech(); onStatus('Озвучивание прервано. Текст ответа доступен в чате.'); } };
                onSpeaking(true, 'speaking', 'device');
                onStatus(fallback ? 'Нейросетевой голос недоступен — читает голос устройства.' : 'Читает голос устройства…'); synth.speak(utterance);
            }
            next();
        }
        async function speak(text, lang = 'ru-RU', options = {}) {
            stopRecording(); stopSpeech(); const current = speechVersion;
            if (!neuralSpeech || !player || options.profile === 'device' || lang !== 'ru-RU') { browserSpeak(text, lang, options, current); return; }
            speechAbort = new AbortController(); const signal = speechAbort.signal; const parts = splitText(text);
            async function next() {
                if (current !== speechVersion) return;
                const part = parts.shift();
                if (!part) { speechAbort = null; onSpeaking(false, 'idle'); onStatus('Ответ озвучен. Можно задать следующий вопрос.'); return; }
                onSpeaking(true, 'loading', 'neural'); onStatus('Готовлю естественный голос…');
                try {
                    const audio = await neuralSpeech(part, { ...options, lang, signal });
                    if (current !== speechVersion) return;
                    const played = await player.play(audio, {
                        rate: options.rate || 1,
                        onEnded: () => { void next(); },
                        onError: () => { if (current === speechVersion) { stopSpeech(); onStatus('Не удалось воспроизвести звук. Нажмите «Озвучить» под ответом.'); } }
                    });
                    if (current !== speechVersion || played === false) return;
                    onSpeaking(true, 'speaking', 'neural'); onStatus('Говорит ваша собеседница…');
                } catch (error) {
                    if (current !== speechVersion || signal.aborted) return;
                    if (error?.name === 'LocalServerRequired') { stopSpeech(); onStatus('Открыт HTML-файл. Запустите Start-local.cmd и откройте http://127.0.0.1:4173/gallery.html — там доступен нейроголос.'); return; }
                    if (error?.name === 'NotAllowedError') { stopSpeech(); onStatus('Браузер ожидает нажатия. Нажмите «Озвучить» под ответом.'); return; }
                    browserSpeak([part, ...parts].join(' '), lang, options, current, true);
                }
            }
            await next();
        }
        return { startRecording, stopRecording, speak, stopSpeech, unlockAudio() { return player?.unlock(); }, close() { stopRecording(); stopSpeech(); } };
    }
    function createPlayer(host) {
        let context = null, source = null, version = 0;
        const Context = host.AudioContext || host.webkitAudioContext;
        if (!Context) return null;
        function stop() { version++; if (source) { source.onended = null; try { source.stop(); } catch {} source.disconnect(); source = null; } }
        async function unlock() { if (!context) context = new Context(); if (context.state === 'suspended') await context.resume(); }
        return { stop, unlock, async play(bytes, { rate, onEnded, onError }) {
            stop(); const current = version; let resumeTimer;
            try {
                await Promise.race([unlock(), new Promise((resolve, reject) => { resumeTimer = setTimeout(() => { const error = new Error('Audio gesture required'); error.name = 'NotAllowedError'; reject(error); }, 2000); })]);
            } finally { clearTimeout(resumeTimer); }
            if (current !== version) return false;
            if (context.state !== 'running') { const error = new Error('Audio gesture required'); error.name = 'NotAllowedError'; throw error; }
            const buffer = await context.decodeAudioData(bytes.slice(0)); if (current !== version) return false;
            source = context.createBufferSource(); source.buffer = buffer; source.playbackRate.value = rate;
            source.connect(context.destination); source.onended = () => { if (current === version) { source.disconnect(); source = null; onEnded(); } };
            try { source.start(); } catch { onError(); return false; } return true;
        } };
    }
    if (typeof module === 'object' && module.exports) { module.exports = { createVoice, chooseBrowserVoice, splitText, createPlayer }; return; }
    const mic = document.getElementById('voiceRecord'); if (!mic) return;
    const $ = id => document.getElementById(id), input = $('chatInput'), status = $('voiceStatus');
    const auto = $('voiceAuto'), stop = $('voiceStop'), language = $('voiceLanguage'), profile = $('voiceProfile'), rate = $('voiceRate');
    const panel = $('voicePanel'), cancel = $('voiceCancel'), badge = $('voiceEngine');
    const Recognition = root.SpeechRecognition || root.webkitSpeechRecognition;
    const supported = Boolean(Recognition && root.isSecureContext), player = createPlayer(root);
    let listening = false, busy = false, talking = false, heroineId = null;
    let settings = {}; try { settings = JSON.parse(localStorage.getItem('heritage_voice_settings') || '{}'); } catch {}
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) settings = {};
    root.speechSynthesis?.getVoices();
    auto.checked = settings.auto !== false; profile.value = ['auto', 'calm', 'warm', 'bright', 'device'].includes(settings.profile) ? settings.profile : 'auto';
    rate.value = ['0.9', '1', '1.08'].includes(settings.rate) ? settings.rate : '1';
    const idle = location.protocol === 'file:' ? 'Открыт HTML-файл. Для ИИ и нейроголоса запустите Start-local.cmd и перейдите на http://127.0.0.1:4173/gallery.html.' : supported ? 'Нажмите «Говорить». После окончания фразы вопрос отправится автоматически.' : 'Голосовой ввод недоступен в этом браузере. Можно написать вопрос текстом.';
    function remember() { try { localStorage.setItem('heritage_voice_settings', JSON.stringify({ auto: auto.checked, profile: profile.value, rate: rate.value })); } catch {} }
    function updateMic() {
        mic.disabled = !supported || busy; mic.setAttribute('aria-pressed', String(listening));
        $('voiceRecordLabel').textContent = listening ? 'Завершить фразу' : busy ? 'Ждём ответ' : 'Говорить';
        cancel.hidden = !listening; panel.dataset.state = listening ? 'listening' : busy ? 'waiting' : talking ? panel.dataset.state : 'idle';
    }
    const options = () => ({ heroineId, profile: profile.value, rate: Number(rate.value) });
    const spokenLanguage = text => /[іўІЎ]/.test(text) ? 'be-BY' : 'ru-RU';
    const controller = createVoice({ Recognition, synth: root.speechSynthesis, Utterance: root.SpeechSynthesisUtterance, player, secure: root.isSecureContext,
        onTranscript: text => { input.value = text; }, onStatus: text => { status.textContent = text; },
        onCommit: text => { input.value = text; if (!busy) void root.sendMessage({ fromVoice: true }); },
        onListening: on => { listening = on; input.readOnly = on; updateMic(); },
        onSpeaking: (on, phase, engine) => { talking = on; stop.disabled = !on; panel.dataset.state = on ? phase : listening ? 'listening' : busy ? 'waiting' : 'idle'; badge.textContent = on ? engine === 'neural' ? 'Нейроголос' : 'Голос устройства' : 'Голосовая беседа'; },
        neuralSpeech: async (text, { signal, ...settings }) => {
            const response = await root.HeritageAPI.request('/api/speech', { text, heroineId: settings.heroineId, profile: settings.profile, lang: settings.lang }, { signal });
            if (!response.ok || !response.headers.get('Content-Type')?.startsWith('audio/')) throw new Error('Neural speech unavailable');
            return response.arrayBuffer();
        }
    });
    const unlock = () => { Promise.resolve(controller.unlockAudio()).catch(() => {}); };
    mic.addEventListener('click', () => { unlock(); controller.startRecording(input.value, language.value); });
    cancel.addEventListener('click', () => { controller.stopRecording(); status.textContent = 'Запись отменена. Распознанный текст можно отредактировать.'; });
    stop.addEventListener('click', () => { controller.stopSpeech(); status.textContent = 'Озвучивание остановлено.'; });
    auto.addEventListener('change', () => { remember(); if (!auto.checked) controller.stopSpeech(); });
    profile.addEventListener('change', () => { controller.stopSpeech(); remember(); });
    rate.addEventListener('change', remember); language.addEventListener('change', () => controller.close());
    document.addEventListener('visibilitychange', () => { if (document.hidden) controller.close(); }); root.addEventListener('pagehide', () => controller.close());
    root.HeritageVoice = {
        open(id) { controller.close(); heroineId = id; busy = false; updateMic(); status.textContent = idle; },
        close() { controller.close(); busy = false; updateMic(); }, beforeSend() { unlock(); controller.close(); },
        setBusy(on) { busy = on; updateMic(); if (on) status.textContent = 'Вопрос отправлен. Собеседница готовит ответ…'; },
        onAnswer(text) { if (auto.checked && !listening) void controller.speak(text, spokenLanguage(text), options()); },
        addPlayback(container, text) {
            const button = document.createElement('button'); button.type = 'button'; button.className = 'message-speak';
            button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m5 9 4 0 5-4v14l-5-4H5z"/><path d="M17 8a6 6 0 0 1 0 8"/></svg><span>Озвучить</span>';
            button.setAttribute('aria-label', 'Озвучить это сообщение'); button.addEventListener('click', () => { unlock(); void controller.speak(text, spokenLanguage(text), options()); }); container.appendChild(button);
        }
    };
    updateMic();
})(globalThis);
