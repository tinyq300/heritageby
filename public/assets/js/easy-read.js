(function (root) {
    'use strict';
    let enabled = false;
    try { enabled = localStorage.getItem('heritage_simple_mode') === 'true'; } catch {}
    const sessions = new Map();
    const memory = new Map();
    const targets = new Map();
    const labels = { prepared: 'Подготовленная простая версия.', ai: 'Текст упрощён ИИ. Возможны неточности; можно открыть оригинал.' };
    function syncSwitches() {
        document.documentElement.classList.toggle('simple-reading-mode', enabled);
        for (const button of document.querySelectorAll('[data-easy-toggle]')) {
            button.setAttribute('aria-pressed', String(enabled));
            button.textContent = enabled ? 'Простой текст: включён' : 'Простой текст';
        }
        for (const hint of document.querySelectorAll('[data-easy-hint]')) {
            hint.textContent = enabled ? 'Режим включён. Откройте биографию: она будет показана простыми словами. Режим сохраняется при переходе между страницами.' : 'Биографии простыми словами: короткие предложения и объяснения сложных терминов. Включите режим и откройте карточку героини.';
        }
    }
    function setEnabled(value, forceId = null) {
        enabled = value;
        try { localStorage.setItem('heritage_simple_mode', String(enabled)); } catch {}
        syncSwitches();
        for (const [id, personId] of targets) {
            const container = document.getElementById(id);
            if (id === forceId || container?.getClientRects().length || sessions.has(id)) show(id, personId);
            else {
                // Hidden biographies also reflect the switch; avoid background AI requests.
                cancel(id);
                const person = root.HeritageHeroines?.[personId];
                if (!person || !container) continue;
                const controls = document.querySelector(`[data-easy-for="${id}"]`);
                const button = controls?.querySelector('button');
                button?.setAttribute('aria-pressed', String(enabled));
                if (button) button.textContent = enabled ? 'Показать исходный текст' : 'Простой текст';
                container.classList.toggle('easy-reading', enabled);
                paint(container, enabled ? root.HeritageSimpleBiographies[personId] : person.bio);
                const status = controls?.querySelector('[role="status"]');
                if (status) status.textContent = enabled ? labels.prepared : '';
            }
        }
    }
    function paint(container, text) {
        container.replaceChildren();
        for (const line of text.split(/\n+/).filter(Boolean)) {
            const p = document.createElement('p');
            p.textContent = line;
            container.appendChild(p);
        }
    }
    function cancel(id) { sessions.get(id)?.controller?.abort(); sessions.delete(id); }
    async function show(id, personId) {
        cancel(id);
        const container = document.getElementById(id);
        const person = root.HeritageHeroines?.[personId];
        if (!container || !person) return;
        const controls = document.querySelector(`[data-easy-for="${id}"]`);
        const button = controls?.querySelector('button');
        const status = controls?.querySelector('[role="status"]');
        button?.setAttribute('aria-pressed', String(enabled));
        if (button) button.textContent = enabled ? 'Показать исходный текст' : 'Простой текст';
        container.classList.toggle('easy-reading', enabled);
        if (!enabled) { paint(container, person.bio); if (status) status.textContent = ''; return; }
        const saved = memory.get(personId);
        paint(container, saved?.text || root.HeritageSimpleBiographies[personId]);
        if (status) status.textContent = saved ? labels[saved.source] : 'Подготовленная простая версия. Запрашиваем упрощение ИИ…';
        if (saved) return;
        if (location.protocol === 'file:') { if (status) status.textContent = 'Подготовленная простая версия. Для упрощения ИИ запустите Start-local.cmd и откройте сайт по адресу http://127.0.0.1:4173/.'; return; }
        const session = { controller: new AbortController(), personId };
        sessions.set(id, session);
        const timer = setTimeout(() => session.controller.abort(), 28000);
        try {
            const response = await root.HeritageAPI.request('/api/simplify', { heroineId: personId }, { signal: session.controller.signal });
            if (!response.ok) throw new Error('Service unavailable');
            const data = await response.json();
            if (!['ai', 'prepared'].includes(data.source) || typeof data.text !== 'string' || !data.text.trim() || data.text.length > 2200) throw new Error('Invalid text');
            // Cache generated results only: a missing key or temporary outage can be retried.
            if (data.source === 'ai') memory.set(personId, data);
            if (enabled && sessions.get(id) === session) { paint(container, data.text); if (status) status.textContent = labels[data.source]; }
        } catch {
            if (enabled && sessions.get(id) === session && status) status.textContent = 'Подготовленная простая версия. ИИ сейчас недоступен.';
        } finally { clearTimeout(timer); if (sessions.get(id) === session) sessions.delete(id); }
    }
    function attach(id, personId) {
        const container = document.getElementById(id);
        if (!container) return;
        let controls = document.querySelector(`[data-easy-for="${id}"]`);
        if (!controls) {
            controls = document.createElement('div'); controls.className = 'easy-controls'; controls.dataset.easyFor = id;
            const button = document.createElement('button'); button.type = 'button'; button.className = 'heritage-button secondary';
            button.addEventListener('click', () => setEnabled(!enabled, id));
            const status = document.createElement('p'); status.className = 'feature-status'; status.setAttribute('role', 'status');
            controls.append(button, status); container.before(controls);
        }
        controls.dataset.personId = personId;
        targets.set(id, personId);
        show(id, personId);
    }
    for (const button of document.querySelectorAll('[data-easy-toggle]')) button.addEventListener('click', () => setEnabled(!enabled));
    syncSwitches();
    root.HeritageEasyRead = { attach, cancel, setEnabled };
})(globalThis);
