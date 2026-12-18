// Кэшируем ТОЛЬКО оболочку (код, стили, иконки, шрифты). Заявки, события
// и задачи — персональные данные, на диск устройства они не попадают (152-ФЗ).
//
// Стратегия — «сначала кэш» из ОДНОЙ версии оболочки: приложение открывается
// мгновенно, без ожидания сети. Обновление приходит только целиком — новой
// версией этого файла (CACHE ниже меняется при каждой выкладке). Браузер
// проверяет sw.js при каждом запуске (updateViaCache: 'none' в main.js),
// ставит новую версию в фоне, и страница один раз перезагружается.
// Так нет ни «неделями старой версии», ни смеси старых и новых файлов.
const CACHE = 'dashboard-shell-v59';
const FONTS = 'dashboard-fonts-v1';
const FONTS_MAX = 30;
// Код библиотеки Firebase (версия в адресе, файлы неизменны). Данных в нём нет.
const FIREBASE_SDK = 'dashboard-firebase-sdk-v1';
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'theme.css',
  'manifest.webmanifest',
  'js/main.js',
  'js/ui.js',
  'js/api.js',
  'js/auth.js',
  'js/store.js',
  'js/status.js',
  'js/planner.js',
  'js/event-editor.js',
  'js/tasks.js',
  'js/task-editor.js',
  'js/tasks-view.js',
  'js/settings.js',
  'js/lock.js',
  'js/home.js',
  'js/sheet-swipe.js',
  'js/students.js',
  'js/student-actions.js',
  'js/cloud-monitor.js',
  'js/push.js',
  'icons/icon.svg',
  'icons/logo.svg',
  'icons/apple-touch-icon-v4.png',
  'icons/icon-192-v4.png',
  'icons/icon-512-v4.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE && key !== FONTS && key !== FIREBASE_SDK && key !== 'dashboard-badge').map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Шрифты Google: неизменны, держим в отдельном кэше.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(caches.open(FONTS).then(async (cache) => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') {
        await cache.put(req, res.clone());
        // Держим не больше FONTS_MAX файлов: самые старые удаляем.
        const keys = await cache.keys();
        await Promise.all(keys.slice(0, Math.max(0, keys.length - FONTS_MAX)).map((k) => cache.delete(k)));
      }
      return res;
    }));
    return;
  }

  // Модули Firebase SDK — только код библиотеки, без персональных данных.
  if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    event.respondWith(caches.open(FIREBASE_SDK).then(async (cache) => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    }));
    return;
  }

  // Всё остальное чужое (API, Firebase) — мимо кэша: там персональные данные.
  if (url.origin !== self.location.origin) return;

  // Иконки и описание приложения Safari берёт сам при «На экран Домой» / «Добавить в Dock» —
  // отдаём их напрямую из сети, без участия этого обработчика.
  if (/\.(png|webmanifest)$/.test(url.pathname) || url.pathname.endsWith('/apple-touch-icon.png')) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Запуск приложения (навигация) всегда отдаём из оболочки.
    const hit = await cache.match(req.mode === 'navigate' ? './' : req, { ignoreSearch: req.mode === 'navigate' })
      || await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch {
      return Response.error();
    }
  })());
});

// Web Push о новой заявке (шлёт пушер, см. pusher/). В пуше только тип заявки — без личных данных.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(Promise.all([
    self.registration.showNotification(data.title || 'Новая заявка', {
      body: data.body || '',
      tag: data.tag || 'order',
      icon: 'icons/icon-192-v4.png',
      data: { view: 'orders' },
    }),
    bumpBadge(),
  ]));
});

// Бейдж на иконке: +1 к последнему известному числу новых заявок.
// Приложение при открытии выставит точное число само.
async function bumpBadge() {
  try {
    if (!self.navigator.setAppBadge) return;
    const cache = await caches.open('dashboard-badge');
    const hit = await cache.match('badge-count');
    const n = (parseInt(hit ? await hit.text() : '0', 10) || 0) + 1;
    await cache.put('badge-count', new Response(String(n)));
    await self.navigator.setAppBadge(n);
  } catch { /* без бейджа пуш всё равно показан */ }
}

// Нажатие на пуш — открыть дашборд сразу на «Заявках».
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = all[0];
    if (client) {
      client.postMessage({ type: 'open-view', view: 'orders' });
      return client.focus();
    }
    return self.clients.openWindow('./?view=orders');
  })());
});
