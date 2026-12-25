/* Service Worker: при встановленні кладе файли застосунку в кеш, далі
   відповідає з кешу (cache-first) — застосунок працює без мережі.

   Три кеші, усі з префіксом «anchor-». Інші кеші не чіпаємо й не читаємо:
   адреса yulianachera-del.github.io спільна для всіх сайтів акаунта.
   • CACHE — код, стилі, шрифти, іконки, перелік записів. Новий на кожну версію.
   • VOICE_CACHE — записаний голос uk/en/ru. Живе між версіями: оновлення
     докачує лише те, чого бракує, а не ~17 МБ щоразу.
   • RADIO_CACHE — записи «Радіо». pt кешується при встановленні (4,7 МБ),
     es/it/ro/fr/ja (~43 МБ) — коли вперше прозвучать або кнопкою «Радіо без інтернету».

   Нова версія застосунку вмикається лише тоді, коли в кеші є ВСІ потрібні
   записи. Якщо зв'язок обірвався, встановлення не вдається, а стара версія
   працює далі з повним голосом; браузер спробує ще раз пізніше, і докачає
   лише те, чого бракує. */
const CACHE = 'anchor-v127'; // разом із APP_VERSION в app.js
// Якщо самі записи голосу зміняться — збільшити номер (усі завантажаться знову)
const VOICE_CACHE = 'anchor-voice-1';
/* Якщо самі записи «Радіо» зміняться — збільшити номер тут, у RADIO_STORE
   в app.js і вписати їх у RADIO_REDONE. */
const RADIO_CACHE = 'anchor-radio-4';
// Записи, змінені для anchor-radio-4 (fr і ja перенарізано з коротшими паузами):
// їхні старі копії не переносимо, решту радіо переносимо, щоб не качати знову
const RADIO_REDONE = /\/audio\/radio-(fr|ja)\//;
const OWN = (name) => name.startsWith('anchor-');
const KEEP = [CACHE, VOICE_CACHE, RADIO_CACHE];
/* До v109 голос і radio-pt лежали в кеші версії. З v100 ці записи вже такі,
   як зараз, тож з кешів anchor-v100…v109 їх переносимо, а не качаємо знову. */
const LEGACY = (name) => { const m = /^anchor-v(\d+)$/.exec(name); return !!m && +m[1] >= 100 && +m[1] <= 109; };
const PARALLEL = 6; // одночасних завантажень: слабкий зв'язок не захлинається

const isRadio = (url) => /\/audio\/radio-[a-z]+\//.test(url);
const isVoice = (url) => /\/audio\/(uk|en|ru)\//.test(url);
const storeFor = (url) => (isRadio(url) ? RADIO_CACHE : isVoice(url) ? VOICE_CACHE : CACHE);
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

const fresh = (url) => new Request(url, { cache: 'reload' });
const abs = (path) => new URL(path, self.registration.scope).href;

/* Записи, які мають бути в телефоні ще до першого використання:
   голос uk/en/ru і radio-pt. es/it/ro/fr/ja не тягнемо — ~43 МБ. */
const preload = (files) => files.filter((f) => !/^radio-(es|it|ro|fr|ja)\//.test(f)).map((f) => abs('./audio/' + f));

async function fetchOk(url) {
  for (let i = 0; i < 2; i++) { // друга спроба — на випадок короткого обриву
    try {
      const res = await fetch(fresh(url));
      if (res.ok) return res;
    } catch (e) { /* мережа обірвалась */ }
  }
  return null;
}

/* Докачує записи, яких ще немає у VOICE_CACHE / RADIO_CACHE. Повертає список
   тих, що так і не завантажились. */
async function fillMedia(urls) {
  const stores = {}, legacy = [];
  for (const name of [VOICE_CACHE, RADIO_CACHE]) stores[name] = await caches.open(name);
  for (const name of (await caches.keys()).filter(LEGACY)) legacy.push(await caches.open(name));
  const todo = [];
  for (const url of urls) {
    const store = stores[storeFor(url)];
    if (await store.match(url)) continue;
    let old = null;
    for (const c of legacy) if ((old = await c.match(url))) break;
    if (old) await store.put(url, old); else todo.push(url);
  }
  const failed = [];
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const url = todo[next++];
      const res = await fetchOk(url);
      if (!res) { failed.push(url); continue; }
      try { await stores[storeFor(url)].put(url, res); } catch (e) { failed.push(url); } // місце скінчилось
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return failed;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ASSETS.map(fresh)); // без коду застосунку встановлення не має сенсу
    const res = await fetch(fresh('./audio/index.json'));
    if (!res.ok) throw new Error('audio/index.json: ' + res.status);
    const { files = [] } = await res.clone().json();
    await cache.put('./audio/index.json', res);
    const failed = await fillMedia(preload(files));
    // Оновлення не замінює робочу версію неповною: стара працює далі, браузер
    // спробує знову. Перше встановлення не зриваємо — частина краща, ніж нічого,
    // а решта докачається під час наступного оновлення чи прослуховування.
    if (failed.length && self.registration.active) {
      await caches.delete(CACHE);
      throw new Error(`не завантажено записів: ${failed.length}`);
    }
    // Нова версія береться одразу; «Оновити зараз» у Налаштуваннях лише
    // перезавантажує сторінку, щоб показати її
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => OWN(k) && !KEEP.includes(k));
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
    // записи, яких більше немає в переліку, прибираємо з довгоживучих кешів
    try {
      const idx = await (await caches.open(CACHE)).match('./audio/index.json');
      const { files = [] } = idx ? await idx.json() : {};
      if (files.length) {
        const want = new Set(files.map((f) => abs('./audio/' + f)));
        for (const name of [VOICE_CACHE, RADIO_CACHE]) {
          const c = await caches.open(name);
          for (const req of await c.keys()) if (!want.has(req.url.split('?')[0])) await c.delete(req);
        }
      }
    } catch (e) { /* не вдалося — приберемо наступного разу */ }
    await self.clients.claim();
  })());
});

/* Шукаємо лише у власних кешах «Якоря». Запис — у своєму кеші й за точною
   адресою (застосунок не додає до неї «?…»): так швидко навіть для 30 МБ радіо,
   яке зберігається поштучно. Сторінка й код — у кеші версії, без «?…». */
async function fromCache(req) {
  const name = storeFor(req.url);
  const c = await caches.open(name);
  return (await c.match(req, name === CACHE ? { ignoreSearch: true } : undefined)) || null;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cached = await fromCache(req);
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res.ok) {
        const copy = res.clone();
        caches.open(storeFor(req.url)).then((cache) => cache.put(req, copy)).catch(() => {});
      }
      return res;
    } catch (e) {
      if (req.mode === 'navigate') {
        const page = await (await caches.open(CACHE)).match('./index.html');
        if (page) return page;
      }
      return Response.error();
    }
  })());
});
