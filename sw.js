/* Service Worker: при установке кладёт все файлы приложения в кэш,
   дальше отвечает из кэша (cache-first) — приложение работает без сети.
   При обновлении файлов увеличьте номер версии в CACHE. */
const CACHE = 'anchor-v102'; // разом із APP_VERSION в app.js
/* Прослухані записи «Радіо» (es, it, ro) живуть окремо й переживають оновлення.
   Якщо самі записи зміняться — збільшити номер тут і вписати їх у RADIO_REDONE. */
const RADIO_CACHE = 'anchor-radio-3';
// Записи, змінені для anchor-radio-3 (усі стиснені до 80 кбіт/с):
// їхні старі копії не переносимо, решту радіо переносимо, щоб не качати знову
const RADIO_REDONE = /\/audio\/radio-(es|it|ro)\//;
const isRadio = (url) => /\/audio\/radio-(es|it|ro)\//.test(url);
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './privacy.html',
  './manifest.json',
  './manifest-bright.json',
  './manifest-calm.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-bright-192.png',
  './icons/icon-bright-512.png',
  './icons/icon-calm-192.png',
  './icons/icon-calm-512.png',
  './fonts/nunito-cyrillic-wght-normal.woff2',
  './fonts/nunito-cyrillic-ext-wght-normal.woff2',
  './fonts/nunito-latin-wght-normal.woff2',
  './fonts/nunito-latin-ext-wght-normal.woff2',
];

// «Оновити зараз» у Налаштуваннях: нова версія не чекає закриття застосунку
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

const fresh = (url) => new Request(url, { cache: 'reload' });

/* Записаний голос: якщо в audio/index.json перелічено MP3-файли, вони теж
   кешуються при встановленні, щоб звучати без інтернету. Помилка окремого
   файлу не зриває встановлення застосунку. */
async function cacheVoiceClips(cache) {
  try {
    const res = await fetch(fresh('./audio/index.json'));
    const { files = [] } = await res.clone().json();
    await cache.put('./audio/index.json', res);
    // Записи «Радіо» іспанською, італійською й румунською — ~28 МБ: на сайті їх
    // не тягнемо при кожному оновленні, вони кешуються, коли вперше прозвучать.
    // (У застосунку з Google Play усі файли й так лежать усередині.)
    const now = files.filter((f) => !/^radio-(es|it|ro)\//.test(f));
    await Promise.all(now.map((f) => cache.add(fresh('./audio/' + f)).catch(() => {})));
  } catch (e) { /* голосових файлів немає */ }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map(fresh)).then(() => cacheVoiceClips(cache)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(async (keys) => {
        const old = keys.filter((k) => k !== CACHE && k !== RADIO_CACHE);
        // радіо, збережене старими версіями, переносимо, а не завантажуємо знову
        const radio = await caches.open(RADIO_CACHE);
        for (const k of old) {
          try {
            const cache = await caches.open(k);
            for (const req of await cache.keys()) {
              if (!isRadio(req.url) || RADIO_REDONE.test(req.url) || await radio.match(req)) continue;
              const res = await cache.match(req);
              if (res) await radio.put(req, res);
            }
          } catch (e) { /* мало місця — запис завантажиться, коли знову прозвучить */ }
          await caches.delete(k);
        }
      })
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(isRadio(req.url) ? RADIO_CACHE : CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()));
    })
  );
});
