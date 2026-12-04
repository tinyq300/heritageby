(function () {
    'use strict';
    const viewer = document.getElementById('crossViewer'), status = document.getElementById('surfaceStatus');
    const launch = document.getElementById('surfaceLaunch'), reset = document.getElementById('surfaceReset');
    const prompt = document.getElementById('surfacePrompt'), progress = document.getElementById('surfaceProgress');
    let loaded = false;
    const loadingTimeout = setTimeout(() => { if (!loaded) status.textContent = 'Модель загружается дольше обычного. Проверьте соединение. Можно попробовать перезагрузить страницу или открыть прежний режим с маркером.'; }, 30000);
    function availability() {
        if (!loaded) return;
        launch.disabled = !viewer.canActivateAR;
        status.textContent = viewer.canActivateAR ? 'Модель готова. Можно запустить AR и найти поверхность стола.' : '3D-модель готова. AR не обнаружен на этом устройстве; используйте вращение и приближение.';
    }
    viewer.addEventListener('load', () => { loaded = true; clearTimeout(loadingTimeout); availability(); });
    viewer.addEventListener('progress', event => { const percentage = Math.round(event.detail.totalProgress * 100); progress.setAttribute('aria-valuenow', String(percentage)); progress.firstElementChild.style.width = percentage + '%'; progress.hidden = percentage >= 100; });
    viewer.addEventListener('error', () => { clearTimeout(loadingTimeout); status.textContent = 'Не удалось загрузить 3D-модель. Перезагрузите страницу или откройте прежний режим с маркером.'; launch.disabled = true; });
    launch.addEventListener('click', async () => {
        try { status.textContent = 'Запускаем AR… Разрешите доступ и наведите телефон на стол.'; await viewer.activateAR(); }
        catch { status.textContent = 'AR не запустился. Проверьте разрешения и поддержку устройства. Модель доступна в 3D.'; }
    });
    reset.addEventListener('click', () => { viewer.cameraOrbit = '90deg 75deg auto'; viewer.cameraTarget = 'auto auto auto'; viewer.fieldOfView = 'auto'; viewer.resetTurntableRotation?.(); });
    viewer.addEventListener('ar-status', event => {
        const state = event.detail.status;
        prompt.hidden = state !== 'session-started';
        if (state === 'object-placed') status.textContent = 'Модель размещена. Поворачивайте её и меняйте масштаб жестами.';
        if (state === 'failed') { prompt.hidden = true; status.textContent = 'Не удалось запустить AR. Попробуйте другой совместимый браузер. 3D-просмотр остаётся доступным.'; }
        if (state === 'not-presenting') { prompt.hidden = true; availability(); }
    });
    viewer.addEventListener('ar-tracking', event => { prompt.hidden = event.detail.status !== 'not-tracking'; if (!prompt.hidden) prompt.textContent = 'Поверхность потеряна. Медленно наведите телефон на освещённый стол.'; });
    if (!window.isSecureContext) status.textContent = 'AR требует HTTPS. Сейчас доступен обычный 3D-просмотр.';
})();
