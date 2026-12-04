(function (root) {
    'use strict';
    function createApi({ location, getConfig = () => ({}), fetchImpl }) {
        function endpoint(path) {
            if (!/^\/api\/[a-z-]+$/.test(path)) throw new Error('Invalid API path');
            if (location.protocol === 'file:') { const error = new Error('Запустите Start-local.cmd.'); error.name = 'LocalServerRequired'; throw error; }
            const config = getConfig();
            const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && config.useLocalApi !== false;
            if (local) return path;
            if (!config.apiBaseUrl) throw new Error('Не настроен адрес серверного API.');
            const origin = new URL(config.apiBaseUrl);
            if (origin.protocol !== 'https:' || origin.username || origin.password) throw new Error('Для внешнего API требуется HTTPS без пароля в URL.');
            return new URL(path, origin).href;
        }
        function request(path, body, { signal } = {}) {
            return fetchImpl(endpoint(path), { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body), signal, credentials: 'omit' });
        }
        return { endpoint, request };
    }
    if (typeof module === 'object' && module.exports) module.exports = { createApi };
    else root.HeritageAPI = createApi({ location: root.location, getConfig: () => root.HeritageChatConfig || {}, fetchImpl: (...args) => root.fetch(...args) });
})(globalThis);
