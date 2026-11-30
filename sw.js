/*
  sw.js — Service worker ของ Rally Roadbook Nav: เปิดแบบ offline, เก็บแผนที่ที่เคยดู, รับไฟล์ที่แชร์เข้ามา
  อัปเดตเวอร์ชัน: เปลี่ยน VER ทุกครั้งที่แก้ไฟล์ (ให้ตรง APP_VER ใน js/app.js)
  ข้อควรระวัง: อยู่ origin เดียวกับแอปทำเล่ม (patsin1981.github.io) จึงลบเฉพาะ cache ที่ขึ้นต้น rbn- ของตัวเอง
  Author: Patsin · 2026-11-29
*/
const VER = '1.2.1';
const SHELL_CACHE = 'rbn-' + VER;
const SHARE_CACHE = 'rbn-share';
const TILES = 'rb-tiles';      // ใช้ร่วมกับแอปทำเล่ม
const TILE_MAX = 6000;       // เท่ากับแอปทำเล่ม (ใช้ cache ร่วมกัน)
const SHELL = ['./', 'css/nav.css', 'js/app.js', 'js/store.js', 'js/roadbook.js', 'js/tiles.js', 'js/i18n.js', 'js/core.js', 'js/symbols.js',
  'manifest.webmanifest', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png', 'vendor/leaflet/images/marker-icon.png', 'vendor/leaflet/images/marker-icon-2x.png', 'vendor/leaflet/images/marker-shadow.png',
  'fonts/barlow-condensed-latin-500-normal.woff2', 'fonts/barlow-condensed-latin-700-normal.woff2', 'fonts/barlow-condensed-latin-800-normal.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];

/** โหลดไฟล์แอปทั้งหมดเก็บใน cache (cache: reload = ข้าม HTTP cache ของ GitHub Pages) */
function fillShell() {
  return caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))));
}
/** response ที่ผ่าน redirect มา ใช้ตอบการเปิดหน้าไม่ได้ (Chrome ปฏิเสธ) — สร้างใหม่ให้เป็นของตรง */
function plain(res) {
  return res && res.redirected ? new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers }) : res;
}
self.addEventListener('install', (e) => { e.waitUntil(fillShell()); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('rbn-') && k !== SHELL_CACHE && k !== SHARE_CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => {
  if (e.data === 'skip') self.skipWaiting();
  // หน้าแอปขอให้ตรวจ: ถ้า cache ของแอปหาย (โดนล้าง) ให้โหลดเก็บใหม่
  if (e.data === 'ensure') e.waitUntil(caches.has(SHELL_CACHE).then((ok) => (ok ? null : fillShell())).catch(() => {}));
});

function isTile(url) { return /tile\.openstreetmap\.org|server\.arcgisonline\.com/.test(url.hostname); }
let trimming = false;
function trimTiles() {
  if (trimming) return; trimming = true;
  caches.open(TILES).then((c) => c.keys().then((ks) => Promise.all(ks.slice(0, Math.max(0, ks.length - TILE_MAX)).map((k) => c.delete(k)))))
    .then(() => { trimming = false; }, () => { trimming = false; });
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  // ไฟล์ที่แชร์มาจากแอปอื่น (LINE, Files, Drive): เก็บไว้ให้หน้าแอปอ่าน แล้วเปิดแอป
  if (req.method === 'POST' && /\/share-target\/?$/.test(url.pathname)) {
    e.respondWith(req.formData().then((fd) => {
      const files = fd.getAll('file').filter((f) => f && f.size);
      return caches.open(SHARE_CACHE).then((c) => Promise.all(files.map((f, i) => c.put('./share-in/' + i,
        new Response(f, { headers: { 'x-name': encodeURIComponent(f.name || ('shared-' + i)), 'content-type': f.type || 'application/octet-stream' } })))));
    }).catch(() => {}).then(() => Response.redirect('./?shared=1', 303)));
    return;
  }
  if (req.method !== 'GET') return;
  if (isTile(url)) {
    // แผนที่: ใช้ที่เก็บไว้ก่อน (ใช้ได้ไม่มีเน็ต) ไม่มีค่อยโหลด
    e.respondWith(caches.open(TILES).then((c) => c.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type !== 'opaque') { c.put(req, res.clone()); if (Math.random() < 0.02) trimTiles(); }
      return res;
    }))));
    return;
  }
  if (url.origin !== location.origin) return;
  // roadbook จากลิงก์ (events/*.json): ใช้ของใหม่จากเน็ตก่อน ไม่มีเน็ตค่อยใช้ที่เคยโหลด
  if (/\/events\//.test(url.pathname)) {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok && req.method === 'GET') { const cp = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(req, cp)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || Response.error())));
    return;
  }
  // ไฟล์แอป: cache ก่อน (เปิดได้ทันทีแม้ไม่มีเน็ต); ไม่มีใน cache → โหลดแล้วเก็บ (ซ่อมตัวเองถ้า cache ถูกลบ)
  // (โฮสต์ใหม่ส่ง /index.html ต่อไป / เอง จึงใช้ ./ เป็นหน้าแอปตัวเดียว)
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => (hit && !hit.redirected ? hit : fetch(req).then((res) => {
    res = plain(res);
    if (res.ok) { const cp = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(req, cp)); }
    return res;
  }))).catch(() => (req.mode === 'navigate' ? caches.match('./').then((h) => h || Response.error()) : Response.error())));
});
