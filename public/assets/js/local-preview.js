(function () {
    'use strict';
    if (location.protocol !== 'file:') return;
    const page = location.pathname.split('/').pop();
    const pages = new Set(['index.html', 'gallery.html', 'ar-surface.html', 'ar-instructions.html', 'education.html', 'map.html']);
    const target = pages.has(page) ? page : 'index.html';
    const banner = document.createElement('aside'); banner.className = 'local-preview-notice'; banner.setAttribute('aria-label', 'Запуск локальной версии');
    const title = document.createElement('strong'); title.textContent = 'Для ИИ и нейроголоса запустите приложение';
    const text = document.createElement('p'); text.textContent = 'Сейчас открыт HTML-файл. Запустите Start-local.cmd в папке проекта — он откроет сайт в браузере. Если сервер уже запущен, нажмите кнопку ниже.';
    const link = document.createElement('a'); link.className = 'heritage-button'; link.href = 'http://127.0.0.1:4173/' + target + location.search + location.hash; link.textContent = 'Открыть работающий сайт';
    banner.append(title, text, link); document.body.prepend(banner);
})();
