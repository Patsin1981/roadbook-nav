/*
  app.js — Rally Roadbook Nav: หน้าจอนำทาง roadbook ด้วย GPS
  แนวคิดเดียวกับโหมด "นำทาง" ของแอปทำเล่ม แต่เปิดไฟล์อย่างเดียว ไม่มีปุ่มแก้เล่ม
  สิ่งที่เพิ่มจากบทเรียนของแอปคล้ายกัน:
    - เก็บตำแหน่ง / ค่า sync ทุกช่วง ปิดแอปแล้วเปิดใหม่วิ่งต่อได้ (แตะปุ่มเดียว)
    - ปุ่มใหญ่ กดค้างเพื่อยืนยันปุ่มที่เปลี่ยนระยะ (กันโดนเองตอนรถสั่น)
    - แตะระยะรวมเพื่อพิมพ์ km ให้ตรงป้าย, Sync จุด, ±10 m, รีโมต Bluetooth แบบคีย์บอร์ด
    - บอกเมื่อจบช่วง / อยู่บนเส้นช่วงอื่น ให้สลับได้ด้วยปุ่มเดียว
    - โหมดจำลองการวิ่ง ลองที่บ้านได้, โหลดแผนที่ offline ตามแนวเส้น
    - ปุ่มย้อนกลับของ Android ไม่ปิดแอปกลางทาง
  Author: Patsin · 2026-11-29
*/
import { kv, readJson, writeJson, listBooks, getBook, putBook, putMeta, delBook, libIsMemory, getLog, putLog, getState, putState } from './store.js';
import * as K from './roadbook.js';
import { I18N } from './i18n.js';
import { LAYERS, corridorUrls, capUrls, prefetch, countTiles, MAX_TILES, TILE_CACHE } from './tiles.js';

// ---------- ค่าคงที่ ----------
const APP_VER = '1.2.1';
const RB = window.RB, RBS = window.RBS, L = window.L;
const K_CFG = 'rbn.cfg.v1', K_CUR = 'rbn.cur', K_STATE = 'rbn.st.';
const LOG_MAX = 20000;          // จุดเส้นที่วิ่งสูงสุดที่เก็บ
const LOG_GAP_M = 3;            // เก็บจุดใหม่เมื่อห่างจุดเดิมเกินนี้
const OTHER_CHECK_MS = 4000;    // ตรวจว่าอยู่บนเส้นช่วงอื่นทุกกี่ ms
const END_NEAR_M = 40;          // เหลือระยะถึงปลายเส้นไม่เกินนี้ = จบช่วง
const GO_FAR_M = 300;           // ห่างจุดเริ่มเกินนี้ แสดงแถบ "นำทางไปจุดเริ่ม"
const HOLD_MS = 500;
const GPS_STALE_MS = 5000;      // ไม่มีตำแหน่งใหม่นานกว่านี้ = แสดงว่า GPS ค้าง
const CAP_MIN_SPEED = 1.5;      // m/s — ช้ากว่านี้ทิศจาก GPS เชื่อไม่ได้ ไม่แสดง CAP
const CAP_LOOK_M = 40;          // ทิศที่ควรออกจากจุด = ทิศของเส้นช่วง 3..40 m หลังจุด
const STRIP_BACK_MS = 5000;     // เลื่อนเล่มดูเองแล้ว เด้งกลับจุดปัจจุบันหลังกี่ ms
const SIM_SPEEDS = [30, 60, 90, 120];
const DEF = {
  lang: null, theme: 'royal', night: 'off', navDec: 2, alerts: [300, 100, 50], sound: true, vib: true, voice: false,
  map: true, rec: true, offRoute: 40, navAcc: 50, clockOffset: 0, tsdFmt: 's', partial: 'point', hold: true,
  navApp: 'gmaps', layer: 'osm', simSpeed: 60, view: 'box'
};
const THEMES = { royal: { mark: '#4169E1', night: '#5A7DC7', ink: '#000' }, sun: { mark: '#FFE14D', night: '#E0B400', ink: '#000' } };
const TYPE_LBL = { SVCIN: 'Service IN', SVCOUT: 'Service OUT', PFIN: 'Parc fermé IN', PFOUT: 'Parc fermé OUT', RGIN: 'Regroup IN', RGOUT: 'Regroup OUT' };
const PLACE_TAG = { hq: 'HQ', service: 'SVC', parc: 'PF', fuel: 'FUEL', hospital: 'H', ambulance: '+', marshal: 'MAR', spectator: 'VIEW', hotel: 'HOTEL', parking: 'P', other: '•' };

const $ = (id) => document.getElementById(id);
const Q = new URLSearchParams(location.search);  // อ่านครั้งเดียวตอนเริ่ม แล้วล้างออกจากลิงก์ (กันเปิดไฟล์ซ้ำตอนรีโหลด)
const DEBUG = Q.has('debug');

// ---------- ค่าตั้ง ----------
let CFG = Object.assign({}, DEF, readJson(K_CFG, {}));
function saveCfg() { writeJson(K_CFG, CFG); }

// ---------- ภาษา ----------
let LANG = CFG.lang || ((navigator.language || 'th').slice(0, 2) === 'th' ? 'th' : 'en');
if (!I18N[LANG]) LANG = 'th';
/** ข้อความตามภาษา; v = ค่าแทน {ชื่อ} */
function t(k, v) {
  let s = (I18N[LANG] && I18N[LANG][k]) || I18N.th[k] || k;
  if (v) Object.keys(v).forEach((n) => { s = s.split('{' + n + '}').join(v[n]); });
  return s;
}
function applyI18n() {
  document.documentElement.lang = LANG;
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
  $('hLang').textContent = LANG === 'th' ? 'English' : 'ภาษาไทย';
  $('hVer').textContent = 'v' + APP_VER;
}
function setLang(l) { LANG = l; CFG.lang = l; saveCfg(); applyI18n(); renderAll(); if (!$('home').hidden) renderHome(); }

// ---------- ตัวช่วย DOM / รูปแบบ ----------
/** สร้าง element: h('div', {class:'x'}, 'text', child) — ข้อความใส่ผ่าน textContent เสมอ */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v == null || v === false) return;
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  });
  kids.flat().forEach((c) => { if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c))); });
  return el;
}
/** svg ที่สร้างจาก core.js / symbols.js (สร้างเอง escape แล้ว) */
function svgEl(html, cls) { const s = h('span', { class: cls || 'svgwrap' }); s.innerHTML = html; return s; }
/** วาด tulip; ถ้าข้อมูลจุดเสีย คืนว่าง (หน้าปัดต้องไม่พังเพราะจุดเดียว) */
function tulip(p, opts) { try { return RB.tulipOf(p, opts); } catch (e) { console.warn('วาด tulip จุด', p.id, 'ไม่ได้:', e.message); return ''; } }
function fmtKm(km, dec) { dec = dec == null ? 3 : dec; return km == null || !isFinite(km) ? '--.' + '---'.slice(0, dec) : km.toFixed(dec); }
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function rallyNow() { return Date.now() + (CFG.clockOffset || 0); }
function fmtTod(ms) { const d = new Date(ms); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
function fmtClock(s) { s = Math.max(0, Math.floor(s)); const hh = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (hh ? hh + ':' : '') + (m < 10 && hh ? '0' : '') + m + ':' + (x < 10 ? '0' : '') + x; }
function fmtDist(m) { return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m'; }
function typeName(type) { return type === 'TULIP' ? 'Tulip' : type === 'DANGER' ? t('type.danger') : type === 'INFO' ? 'Info' : TYPE_LBL[type] || type; }
function instr(p) { const a = LANG === 'th' ? [p.th, p.en] : [p.en, p.th]; return { main: a[0] || a[1] || '', sub: a[0] ? a[1] : '' }; }
function isNight() {
  if (CFG.night === 'on') return true;
  if (CFG.night === 'auto') { const hr = new Date().getHours(); return hr >= 18 || hr < 6; }
  return false;
}
function applyLook() {
  const th = THEMES[CFG.theme] || THEMES.royal, root = document.documentElement.style;
  root.setProperty('--mark', th.mark); root.setProperty('--nightMark', th.night);
  document.body.classList.toggle('night', isNight());
  document.body.classList.toggle('nomap', !CFG.map);
  document.body.classList.toggle('view-strip', CFG.view === 'strip');
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', isNight() ? '#000000' : th.mark);
}

// ---------- toast / กล่องถาม ----------
function topDialog() { const d = document.querySelectorAll('dialog[open]'); return d.length ? d[d.length - 1] : null; }
function toast(msg, ms, onTap) {
  const el = $('toast'), host = topDialog() || document.body;
  if (el.parentNode !== host) host.appendChild(el);
  el.textContent = msg; el.hidden = false; el.onclick = onTap ? () => { el.hidden = true; onTap(); } : () => { el.hidden = true; };
  clearTimeout(toast.tm); toast.tm = setTimeout(() => { el.hidden = true; }, ms || 2600);
}
let askState = null;
/**
 * กล่องถามแทน confirm/prompt: o = {title, body, ok, cancel, danger, input, label, inputmode, choices:[{label, note, v, primary}]}
 * คืน Promise: true / ข้อความที่พิมพ์ / ค่า v ที่เลือก / null ถ้ายกเลิก
 */
function ask(o) {
  if (askState) { askState.resolve(null); askState = null; }
  $('askTitle').textContent = o.title || '';
  $('askBody').textContent = o.body || ''; $('askBody').hidden = !o.body;
  $('askField').hidden = o.input == null;
  if (o.input != null) { $('askLbl').textContent = o.label || ''; $('askIn').value = o.input; $('askIn').setAttribute('inputmode', o.inputmode || 'text'); }
  $('askOk').textContent = o.ok || t('common.ok'); $('askNo').textContent = o.cancel || t('common.cancel');
  $('askOk').className = o.danger ? 'danger-fill' : 'primary';
  $('askOk').hidden = !!o.choices;
  const old = $('askForm').querySelector('.choices'); if (old) old.remove();
  if (o.choices) {
    const box = h('div', { class: 'choices' }, o.choices.map((c) => h('button', { type: 'button', class: c.primary ? 'primary' : '', onclick: () => askDone(c.v) }, c.label, c.note ? h('small', null, c.note) : null)));
    $('askForm').insertBefore(box, $('askForm').querySelector('.dlg-foot'));
  }
  return new Promise((resolve) => {
    askState = { resolve, input: o.input != null };
    $('askDlg').showModal();
    if (o.input != null) setTimeout(() => { $('askIn').focus(); $('askIn').select(); }, 60);
  });
}
function askDone(v) { const st = askState; askState = null; if ($('askDlg').open) $('askDlg').close(); if (st) st.resolve(v); }
$('askForm').addEventListener('submit', (e) => { e.preventDefault(); askDone(askState && askState.input ? $('askIn').value : true); });
$('askNo').onclick = () => askDone(null);
$('askDlg').addEventListener('cancel', (e) => { e.preventDefault(); askDone(null); });
document.querySelectorAll('dialog [data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
// แตะพื้นหลังนอกแผ่นเพื่อปิด (เฉพาะแผ่นล่าง)
document.querySelectorAll('dialog.sheet').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

/** ปุ่มที่เปลี่ยนระยะ / เวลา: ถ้าเปิด "กดค้าง" ต้องกดค้างครึ่งวินาที (กันโดนเองตอนรถสั่น) */
function act(el, fn, holdable) {
  let timer = null, fired = false;
  const need = () => holdable && CFG.hold;
  el.addEventListener('click', (e) => {
    if (!need() || e.detail === 0) { fn(e); return; } // e.detail 0 = กดจากคีย์บอร์ด/รีโมต
    if (!fired) toast(t('hold.hint'), 1500);
    fired = false;
  });
  el.addEventListener('pointerdown', () => {
    if (!need()) return;
    fired = false; el.classList.remove('holding'); void el.offsetWidth; el.classList.add('holding');
    timer = setTimeout(() => { fired = true; el.classList.remove('holding'); if (navigator.vibrate) navigator.vibrate(40); fn(); }, HOLD_MS);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => el.addEventListener(ev, () => { clearTimeout(timer); el.classList.remove('holding'); }));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---------- สถานะ ----------
let BOOK = null;      // { meta, P }
let LIST = [];        // ช่วงที่วิ่ง (ตามกลุ่มที่เลือก)
let ST = null;        // สถานะของ roadbook นี้ (เก็บใน localStorage)
let LOG = [];         // เส้นที่วิ่งจริง
const N = { on: false, watch: null, matcher: null, d: null, fix: null, match: null, follow: true, alerted: {}, lastOther: 0, other: null };
const SIM = { on: false, timer: null, d: 0 };

function newState() { return { stageId: null, group: undefined, offset: {}, tsdStart: {}, zero: {}, lastD: {}, wasOn: false, ts: 0 }; }
// เก็บแบบ throttle (ไม่ใช่ debounce) จะได้เก็บจริงระหว่างวิ่ง ไม่ใช่รอรถหยุด
// เก็บทั้ง localStorage (เร็ว ทันก่อนแอปโดนปิด) และ IndexedDB (ไม่ชนโควตากับแอปทำเล่ม) ตอนเปิดใช้อันที่ใหม่กว่า
let saveT = null, lsWarned = false;
function flushState() {
  clearTimeout(saveT); saveT = null;
  if (!BOOK || !ST) return;
  ST.ts = Date.now();
  if (!writeJson(K_STATE + BOOK.meta.id, ST) && !lsWarned) { lsWarned = true; console.warn('localStorage เต็ม ใช้ IndexedDB อย่างเดียว'); }
  putState(BOOK.meta.id, ST).catch((e) => { console.warn('เก็บสถานะไม่ได้:', e); if (lsWarned) toast(t('err.store'), 5000); });
}
function saveState() { if (!saveT) saveT = setTimeout(flushState, 1500); }
let logT = null;
function flushLog() {
  clearTimeout(logT); logT = null;
  if (!BOOK) return;
  putLog(BOOK.meta.id, LOG.slice()).catch((e) => console.warn('เก็บเส้นที่วิ่งไม่ได้:', e));
}
function saveLog() { if (!logT) logT = setTimeout(flushLog, 10000); }
// แอปถูกพับ / ปิด: เก็บทันที (Android อาจฆ่าแอปตอนอยู่เบื้องหลัง)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { flushState(); flushLog(); } });
window.addEventListener('pagehide', () => { flushState(); flushLog(); });

function stage() { return LIST.find((s) => s.id === (ST && ST.stageId)) || null; }
function stageIdx() { const st = stage(); return st ? LIST.indexOf(st) : -1; }
function active() { return N.on || SIM.on; }

// ---------- แผนที่ ----------
const map = L.map('map', { zoomControl: false, preferCanvas: true, attributionControl: true }).setView([13.75, 100.5], 6);
const tiles = {
  osm: L.tileLayer(LAYERS.osm, { maxZoom: 19, crossOrigin: 'anonymous', attribution: '&copy; OpenStreetMap' }),
  sat: L.tileLayer(LAYERS.sat, { maxZoom: 20, maxNativeZoom: 18, crossOrigin: 'anonymous', attribution: 'Imagery &copy; Esri' })
};
let curLayer = CFG.layer === 'sat' ? 'sat' : 'osm';
tiles[curLayer].addTo(map);
const gOther = L.layerGroup().addTo(map), gTrack = L.layerGroup().addTo(map), gArrows = L.layerGroup().addTo(map),
  gPlaces = L.layerGroup().addTo(map), gPins = L.layerGroup().addTo(map), gNav = L.layerGroup().addTo(map);
let trail = null, gpsMarker = null, accCircle = null;

function setLayer(k) {
  if (k === curLayer) return;
  map.removeLayer(tiles[curLayer]); curLayer = k; tiles[k].addTo(map);
  CFG.layer = k; saveCfg(); $('fLayer').textContent = k === 'sat' ? t('fab.map') : t('fab.sat');
}
$('fLayer').onclick = () => setLayer(curLayer === 'sat' ? 'osm' : 'sat');
$('fFit').onclick = () => { fitStage(); setFollow(false); };
$('fFollow').onclick = () => { setFollow(true); if (N.fix) map.setView([N.fix.lat, N.fix.lon], Math.max(map.getZoom(), 16)); };
function setFollow(on) { N.follow = on; $('fFollow').setAttribute('aria-pressed', String(on)); }
map.on('dragstart', () => setFollow(false));
function fitStage() { const st = stage(); if (st && st.track.length) map.fitBounds(L.latLngBounds(st.track), { padding: [24, 24] }); }

/** วาดเส้นทุกช่วง (ช่วงอื่นจางๆ) + ช่วงที่เลือกหนาๆ + ลูกศรทิศ + จุด + สถานที่ */
function drawMap() {
  gOther.clearLayers(); gTrack.clearLayers();
  const cur = stage();
  LIST.forEach((st) => {
    if (cur && st.id === cur.id) return;
    L.polyline(st.track, { color: K.KIND_COLOR[K.kindOf(st)], weight: 3, opacity: 0.35, interactive: false }).addTo(gOther);
  });
  if (cur) {
    L.polyline(cur.track, { color: '#fff', weight: 10, opacity: 0.95, interactive: false }).addTo(gTrack);
    L.polyline(cur.track, { color: K.KIND_COLOR[K.kindOf(cur)], weight: 6, interactive: false }).addTo(gTrack);
  }
  drawArrows(); drawPins(); drawPlaces(); drawTrail();
}
/** ลูกศรเล็กตามเส้นทุก ~90 px ให้รู้ทิศที่วิ่ง */
function drawArrows() {
  gArrows.clearLayers();
  const st = stage(); if (!st || st.track.length < 2) return;
  const z = map.getZoom(), c = map.getCenter(), mpp = 156543.03392 * Math.cos(c.lat * Math.PI / 180) / 2 ** z;
  const cum = K.cumOf(st), L0 = cum[cum.length - 1]; let step = Math.max(30, 90 * mpp);
  if (L0 / step > 300) step = L0 / 300;
  const view = map.getBounds().pad(0.2);
  const svg = '<svg viewBox="0 0 20 20" width="18" height="18"><path d="M10 2 L17 16 L10 12 L3 16 Z" fill="#fff" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  for (let d = step / 2; d < L0; d += step) {
    const p = RB.pointAt(st.track, cum, d); if (!view.contains(p)) continue;
    const brg = RB.bearing(RB.pointAt(st.track, cum, Math.max(0, d - 6)), RB.pointAt(st.track, cum, Math.min(L0, d + 6)));
    L.marker(p, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'tarr', html: '<div style="transform:rotate(' + brg.toFixed(0) + 'deg)">' + svg + '</div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(gArrows);
  }
}
/** จุด roadbook ของช่วงนี้: จุดควบคุมเป็นป้ายรหัส, จุดอื่นเป็นวงกลมเลข (ซ่อนตอนซูมออกไกล) */
function drawPins() {
  gPins.clearLayers();
  const st = stage(); if (!st) return;
  const showSmall = map.getZoom() >= 14;
  K.pts(st).forEach((p, i) => {
    let html;
    if (RB.isControl(p)) html = '<div class="mtag ' + RB.esc(p.type) + '">' + RB.esc(p.code || p.type) + '</div>';
    else if (!showSmall) return;
    else html = '<div class="pin ' + RB.esc(p.type) + (RB.warnOf(p) ? ' warn' : '') + '">' + (i + 1) + '</div>';
    L.marker([p.lat, p.lon], { interactive: false, keyboard: false, zIndexOffset: RB.isControl(p) ? 600 : RB.warnOf(p) ? 300 : 0, icon: L.divIcon({ className: 'pinwrap', html, iconSize: [0, 0], iconAnchor: [0, 0] }) }).addTo(gPins);
  });
}
/** สถานที่นอกเส้นทาง (HQ, รพ., ปั๊ม ...) แตะแล้วนำทางไปได้ */
function drawPlaces() {
  gPlaces.clearLayers();
  if (!BOOK) return;
  (BOOK.P.places || []).forEach((pl) => {
    const tag = PLACE_TAG[pl.icon] || PLACE_TAG.other;
    const m = L.marker([pl.lat, pl.lon], { keyboard: false, icon: L.divIcon({ className: 'pinwrap', html: '<div class="ptag ' + RB.esc(pl.icon) + '">' + RB.esc(tag) + '</div>', iconSize: [0, 0], iconAnchor: [0, 0] }) }).addTo(gPlaces);
    m.on('click', () => {
      ask({ title: pl.name || tag, body: pl.note || '', ok: t('go.here'), cancel: t('common.close') }).then((ok) => { if (ok) openDirections(pl.lat, pl.lon); });
    });
  });
}
function drawTrail() {
  gNav.clearLayers(); gpsMarker = accCircle = null;
  trail = L.polyline(LOG.slice(-3000).map((p) => [p[0], p[1]]), { color: '#000', weight: 2, dashArray: '4 4', interactive: false }).addTo(gNav);
  if (N.fix) showFix(N.fix);
}
function dotIcon(sim) { return L.divIcon({ className: '', html: '<div class="gpsdot' + (sim ? ' sim' : '') + '"></div>', iconSize: [22, 22] }); }
function showFix(f) {
  const ll = [f.lat, f.lon];
  if (!gpsMarker) {
    accCircle = L.circle(ll, { radius: f.acc, color: '#0050B3', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(gNav);
    gpsMarker = L.marker(ll, { icon: dotIcon(f.sim), interactive: false, zIndexOffset: 1000 }).addTo(gNav);
  } else { gpsMarker.setLatLng(ll); accCircle.setLatLng(ll).setRadius(f.acc); }
  if (N.follow && CFG.map) map.setView(ll, Math.max(map.getZoom(), 16), { animate: false });
}
map.on('zoomend', () => { drawPins(); drawArrows(); });
let arrowsAt = 0;
map.on('moveend', () => { if (!N.follow || Date.now() - arrowsAt > 3000) { arrowsAt = Date.now(); drawArrows(); } });

// ---------- เปิด roadbook ----------
/** ตั้ง id ของ roadbook จากชื่อ: ไฟล์ชื่อเดิม (ผู้จัดส่งฉบับแก้มา) จะแทนที่ของเดิม และเก็บค่าการวิ่งไว้ */
function bookId(name) {
  let x = 0; const s = String(name).trim().toLowerCase();
  for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0;
  return 'b' + (x >>> 0).toString(36);
}
/** เพิ่มไฟล์เข้าคลังแล้วเปิดเลย */
async function importFiles(files) {
  const f = files && files[0]; if (!f) return;
  let P;
  try { P = await K.readFile(f); } catch (e) { console.warn('อ่านไฟล์ไม่ได้:', e); return fileError(e); }
  await addAndOpen(P);
}
function fileError(e) {
  const code = e && e.message;
  const msg = code === 'noStage' ? t('err.noStage') : code === 'badJson' ? t('err.badJson') : code === 'notRoadbook' ? t('err.notRoadbook') : t('err.unknownFile');
  ask({ title: t('err.fileTitle'), body: msg, ok: t('common.ok'), cancel: t('common.close') });
}
async function addAndOpen(P) {
  const id = bookId(P.name), sum = K.summary(P);
  const old = (await listBooks()).find((b) => b.id === id);
  const meta = { id, name: P.name, added: old ? old.added : Date.now(), updated: Date.now(), opened: Date.now(), ...sum };
  try { await putBook(meta, P); } catch (e) { console.warn('เก็บ roadbook ไม่ได้:', e); toast(t('err.store'), 5000); }
  await openBook(id, P, meta);
  toast(old ? t('toast.updated', { name: P.name }) : t('toast.opened', { name: P.name }), 3500);
}
async function openBook(id, P, meta) {
  if (active()) stopAll();
  flushState(); flushLog(); $('resume').hidden = true;
  if (!P) P = await getBook(id);
  if (!P) { toast(t('err.missing'), 4000); kv.del(K_CUR); showHome(); return; }
  if (!meta) meta = (await listBooks()).find((b) => b.id === id) || { id, name: P.name };
  meta.opened = Date.now(); putMeta(meta).catch(() => {});
  BOOK = { meta, P };
  kv.set(K_CUR, id);
  const lsSt = readJson(K_STATE + id, null), dbSt = await getState(id).catch(() => null);
  ST = Object.assign(newState(), (dbSt && (!lsSt || (dbSt.ts || 0) > (lsSt.ts || 0))) ? dbSt : (lsSt || {}));
  ['offset', 'tsdStart', 'zero', 'lastD'].forEach((k) => { if (!ST[k] || typeof ST[k] !== 'object') ST[k] = {}; });
  LOG = await getLog(id).catch(() => []);
  try { RB.setMySym(P.mySym || []); } catch (e) { console.warn('สัญลักษณ์ของผู้จัดเสีย ข้ามไป:', e); RB.setMySym([]); }
  buildList();
  hideHome();
  N.follow = true; navResetMatch();
  renderAll(); fitStage();
  if ((P.books || []).length && ST.group === undefined) chooseGroup();
  else if (ST.wasOn) offerResume();
}
function buildList() {
  LIST = K.stageList(BOOK.P, ST.group);
  if (!LIST.some((s) => s.id === ST.stageId)) ST.stageId = LIST[0] ? LIST[0].id : null;
}
function selectStage(id, fit) {
  ST.stageId = id; delete ST.zero[id]; saveState(); navResetMatch();
  N.other = null; renderAll();
  if (fit || !N.fix) fitStage();
  // เปลี่ยนช่วงระหว่างจำลอง: เริ่มต้นเส้นใหม่
  if (SIM.on) { SIM.d = 0; if (!SIM.timer) SIM.timer = setInterval(simTick, 1000); }
}

// ---------- กลุ่ม ----------
function chooseGroup() {
  const P = BOOK.P, box = $('gdList'); box.replaceChildren();
  (P.books || []).forEach((b) => {
    const n = K.stageList(P, b.id).length;
    box.append(h('button', { type: 'button', class: ST.group === b.id ? 'primary' : '', onclick: () => pickGroup(b.id) }, b.name, h('small', null, t('group.legs', { n }))));
  });
  box.append(h('button', { type: 'button', class: ST.group === null ? 'primary' : '', onclick: () => pickGroup(null) }, t('group.all'), h('small', null, t('group.legs', { n: P.stages.length }))));
  $('groupDlg').showModal();
}
function pickGroup(id) {
  ST.group = id; ST.stageId = null; buildList(); saveState(); navResetMatch();
  $('groupDlg').close(); renderAll(); fitStage();
  const g = K.groupOf(BOOK.P, id);
  toast(g ? t('group.on', { g: g.name }) : t('group.off'), 2500);
}
$('groupDlg').addEventListener('cancel', (e) => { if (ST && ST.group === undefined) { e.preventDefault(); } });

// ---------- หน้าแรก / คลัง ----------
function showHome() { renderHome(); $('home').hidden = false; $('hClose').hidden = !BOOK; document.body.classList.toggle('no-book', !BOOK); }
function hideHome() { $('home').hidden = true; document.body.classList.remove('no-book'); }
$('hClose').onclick = hideHome;
$('inFile').onchange = function () { const f = [...(this.files || [])]; this.value = ''; importFiles(f); };
$('hLang').onclick = () => setLang(LANG === 'th' ? 'en' : 'th');
async function renderHome() {
  const box = $('hList'), list = await listBooks();
  box.replaceChildren();
  if (!list.length) box.append(h('p', { class: 'note' }, t('home.empty')));
  list.forEach((b) => {
    const d = new Date(b.updated || b.added);
    const sub = t('home.item', { n: b.stages || 0, km: (b.km || 0).toFixed(1) }) + ' · ' + d.toLocaleDateString(LANG === 'th' ? 'th-TH' : 'en-GB');
    box.append(h('div', { class: 'lib-item' + (BOOK && BOOK.meta.id === b.id ? ' cur' : '') },
      h('button', { type: 'button', class: 'lib-open', onclick: () => openBook(b.id) }, h('b', null, b.name), h('small', null, sub)),
      h('button', { type: 'button', class: 'lib-del', 'aria-label': t('home.delete'), onclick: () => deleteBook(b) }, '✕')));
  });
  if (await libIsMemory()) box.append(h('p', { class: 'note warn' }, t('home.memOnly')));
  // ตัวอย่าง: ถ้ามีไฟล์ events/demo.json ใน repo
  fetch('events/demo.json', { method: 'HEAD', cache: 'no-store' }).then((r) => { $('hDemo').hidden = !r.ok; }).catch(() => { $('hDemo').hidden = true; });
}
function deleteBook(b) {
  ask({ title: t('home.delTitle'), body: t('home.delBody', { name: b.name }), ok: t('home.delete'), danger: true }).then(async (ok) => {
    if (!ok) return;
    await delBook(b.id).catch(() => {}); kv.del(K_STATE + b.id);
    if (BOOK && BOOK.meta.id === b.id) { stopAll(); BOOK = null; LIST = []; ST = null; kv.del(K_CUR); renderAll(); document.body.classList.add('no-book'); $('hClose').hidden = true; }
    renderHome();
  });
}
$('hDemo').onclick = async () => {
  await openUrl('events/demo.json');
  if (!BOOK) return;
  const ok = await ask({ title: t('demo.title'), body: t('demo.body'), ok: t('sim.start') });
  if (ok) startSim();
};
// ---------- ติดตั้งเป็นแอป ----------
// เบราว์เซอร์ในแอป LINE / Facebook / Instagram ติดตั้งเว็บเป็นแอปไม่ได้ ต้องพาไปเปิดใน Chrome
const UA = navigator.userAgent || '';
const IN_APP = /\bLine\/|FBAN|FBAV|FB_IAB|FBIOS|Instagram|MicroMessenger|BytedanceWebview|musical_ly|; wv\)/i.test(UA);
const IS_IOS = /iPhone|iPad|iPod/i.test(UA);
const IS_ANDROID = /Android/i.test(UA);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installEvt = null;
// ไม่เรียก preventDefault: ให้ Chrome แสดงแถบ "ติดตั้ง" ของตัวเองได้ด้วย และเก็บ event ไว้ให้ปุ่มของแอปใช้ซ้ำ
window.addEventListener('beforeinstallprompt', (e) => { installEvt = e; renderInstall(); });
window.addEventListener('appinstalled', () => { installEvt = null; renderInstall(); toast(t('install.done'), 4000); });
/** เปิดหน้านี้ใน Chrome (ออกจากเบราว์เซอร์ในแอป) */
function openInChrome() {
  const url = location.origin + location.pathname;
  if (/\bLine\//i.test(UA)) { location.href = url + '?openExternalBrowser=1'; return; } // LINE รองรับเปิดเบราว์เซอร์นอกเอง
  if (IS_ANDROID) { location.href = 'intent://' + location.host + location.pathname + '#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent(url) + ';end'; return; }
  ask({ title: t('inapp.title'), body: t('inapp.ios'), ok: t('common.ok'), cancel: t('common.close') });
}
/** กดติดตั้ง: ใช้หน้าต่างติดตั้งของ Chrome ถ้ามี ไม่งั้นบอกวิธีกดเอง */
async function installApp() {
  if (IN_APP) { openInChrome(); return; }
  if (installEvt) {
    const ev = installEvt; installEvt = null;
    ev.prompt();
    try { const r = await ev.userChoice; if (r && r.outcome !== 'accepted') toast(t('install.later'), 4000); } catch (e) { /* ignore */ }
    renderInstall(); return;
  }
  ask({ title: t('home.install'), body: IS_IOS ? t('install.ios') : t('install.manual'), ok: t('common.ok'), cancel: t('common.close') });
}
/** ปุ่ม / คำแนะนำติดตั้งในหน้าแรก */
function renderInstall() {
  const done = standalone();
  $('hInApp').hidden = !IN_APP;
  $('hInstallBox').hidden = done || IN_APP;
  $('hInstall').hidden = !installEvt;
  $('hInstallHint').textContent = installEvt ? '' : IS_IOS ? t('install.ios') : t('install.manual');
  // มือถือจีนบล็อกไอคอน / การเปิดแอปจากไอคอน ถ้าไม่ให้สิทธิ์ Chrome (เจอจริงบน Xiaomi)
  $('hInstallOem').hidden = !IS_ANDROID;
  $('hInstallOem').textContent = t('install.xiaomi');
}
$('hInstall').onclick = installApp;
$('hOpenChrome').onclick = openInChrome;

/** เปิด roadbook จากลิงก์ (?rb=events/xxx.json) — ผู้จัดส่งลิงก์เดียว */
async function openUrl(url) {
  toast(t('toast.loading'), 20000);
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error('http ' + r.status);
    const name = decodeURIComponent(url.split('/').pop().split('?')[0] || 'roadbook');
    const P = K.parseText(await r.text(), name);
    $('toast').hidden = true;
    await addAndOpen(P);
  } catch (e) {
    console.warn('เปิดลิงก์ไม่ได้:', url, e);
    $('toast').hidden = true;
    if (/^(noStage|badJson|notRoadbook|unknownFile)$/.test(e.message)) fileError(e);
    else ask({ title: t('err.fileTitle'), body: t('err.url'), ok: t('common.ok'), cancel: t('common.close') });
  }
}

// ---------- เลือกช่วง ----------
$('bStage').onclick = () => { if (!BOOK) return showHome(); openStageDlg(); };
function openStageDlg() {
  const P = BOOK.P, g = K.groupOf(P, ST.group), box = $('sdList');
  $('sdTitle').textContent = P.name;
  $('sdSub').textContent = P.event && (P.event.date || P.event.place) ? [P.event.date, P.event.place].filter(Boolean).join(' · ') : '';
  $('sdGroup').hidden = !(P.books || []).length;
  $('sdGroup').textContent = t('group.btn', { g: g ? g.name : t('group.all') });
  box.replaceChildren();
  LIST.forEach((st, i) => {
    const k = K.kindOf(st), cur = st.id === ST.stageId;
    box.append(h('button', { type: 'button', class: 'stage-row k-' + k + (cur ? ' cur' : ''), onclick: () => { $('stageDlg').close(); selectStage(st.id, true); } },
      h('span', { class: 'no' }, String(i + 1)),
      h('span', { class: 'nm' }, h('b', null, st.name), h('small', null, t('stage.sub', { n: K.pts(st).length, k: k === 'ss' ? 'SS' : t('kind.road') }))),
      h('span', { class: 'km' }, K.kmOf(st).toFixed(2), h('small', null, 'km'))));
  });
  $('stageDlg').showModal();
  const c = box.querySelector('.cur'); if (c) c.scrollIntoView({ block: 'center' });
}
$('sdGroup').onclick = () => { $('stageDlg').close(); chooseGroup(); };
$('sdHome').onclick = () => { $('stageDlg').close(); showHome(); };
$('sdTiles').onclick = () => { $('stageDlg').close(); downloadTiles(); };

// ---------- นำทาง ----------
function navResetMatch() { N.matcher = null; N.d = null; N.match = null; N.alerted = {}; }
function matcher() {
  const st = stage(); if (!st) return null;
  if (!N.matcher) {
    N.matcher = new RB.Matcher(st.track, K.cumOf(st), { maxOff: CFG.offRoute, maxAcc: CFG.navAcc });
    // นำทางต่อหลังเปิดแอปใหม่: เริ่มค้นจากตำแหน่งเดิม กันจับผิดรอบบนเส้นที่วิ่งทับทางเดิม
    if (N.seed != null) { N.matcher.d = N.seed; N.seed = null; }
  }
  return N.matcher;
}
function offOf() { return (ST && ST.offset[ST.stageId]) || 0; }
function rawPos() { return N.d == null ? null : N.d + offOf(); }

/** ตำแหน่งตอนนี้บนช่วง: จุดถัดไป / ถัดจากนั้น / km รวม */
function navState() {
  const st = stage(); if (!st) return null;
  const f = K.fac(st), ps = K.pts(st), x = rawPos();
  let next = null, then = null, prev = null;
  if (x != null) {
    for (let i = 0; i < ps.length; i++) { if (ps[i].d > x + 5) { next = ps[i]; then = ps[i + 1] || null; prev = ps[i - 1] || null; break; } }
    if (!next && ps.length) prev = ps[ps.length - 1];
  } else { next = ps[0] || null; then = ps[1] || null; }
  return { st, f, ps, x, next, then, prev, km: x == null ? null : x * f / 1000 };
}

$('bGps').onclick = () => { if (N.on) { stopGps(); return; } startGps(); };
function startGps() {
  if (!stage()) { toast(t('err.needStage')); return; }
  if (!navigator.geolocation) { toast(t('err.noGps'), 4000); return; }
  if (location.protocol === 'http:' && !/^(localhost|127\.)/.test(location.hostname)) { toast(t('err.https'), 4000); return; }
  if (SIM.on) stopSim();
  unlockAudio();
  N.on = true; ST.wasOn = true; saveState();
  N.watch = navigator.geolocation.watchPosition(onFix, onGpsErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  keepAwake(); renderNav();
}
function stopGps() {
  if (N.watch != null) navigator.geolocation.clearWatch(N.watch);
  N.on = false; N.watch = null; if (ST) { ST.wasOn = false; saveState(); }
  releaseAwake(); renderNav(); flushLog(); reofferUpdate();
}
function reofferUpdate() { if (swReg && swReg.waiting && !active()) offerUpdate(swReg.waiting); }
function stopAll() { if (SIM.on) stopSim(); if (N.on) stopGps(); }
function onGpsErr(e) {
  if (e.code === 1) {
    stopGps();
    ask({ title: t('err.permTitle'), body: t('err.perm'), ok: t('common.ok'), cancel: t('common.close') });
  } else { N.gpsErr = e.code === 3 ? 'wait' : 'err'; renderNav(); }
}
/** ได้ตำแหน่งใหม่ (จาก GPS จริงหรือจำลอง) */
function onFix(pos) {
  const c = pos.coords, ts = pos.timestamp || Date.now(), prev = N.fix;
  const spd = c.speed != null && c.speed >= 0 ? c.speed : (prev ? RB.hav([prev.lat, prev.lon], [c.latitude, c.longitude]) / Math.max(0.5, (ts - prev.t) / 1000) : 0);
  N.fix = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, spd, t: ts, sim: !!pos.sim }; N.gpsErr = null;
  // CAP: ทิศที่รถวิ่ง ใช้ heading ของ GPS ถ้ามี ไม่งั้นคำนวณจากตำแหน่งก่อนหน้า (เฉพาะตอนเคลื่อนที่)
  if (spd < CAP_MIN_SPEED) N.cap = null;
  else if (c.heading != null && isFinite(c.heading)) N.cap = c.heading;
  else if (prev && RB.hav([prev.lat, prev.lon], [c.latitude, c.longitude]) >= 5) N.cap = RB.bearing([prev.lat, prev.lon], [c.latitude, c.longitude]);
  if (CFG.rec && !pos.sim && c.accuracy <= CFG.navAcc) {
    const last = LOG[LOG.length - 1];
    if (!last || RB.hav([last[0], last[1]], [c.latitude, c.longitude]) >= LOG_GAP_M) {
      LOG.push([+c.latitude.toFixed(7), +c.longitude.toFixed(7), ts]);
      if (LOG.length > LOG_MAX) LOG.splice(0, LOG.length - LOG_MAX);
      if (trail) { trail.addLatLng([c.latitude, c.longitude]); if (trail.getLatLngs().length > 4000) trail.setLatLngs(trail.getLatLngs().slice(-3000)); }
      saveLog();
    }
  }
  const m = matcher(), r = m ? m.update(c.latitude, c.longitude, c.accuracy, spd) : null;
  if (r) { N.d = r.d; N.match = r; if (!pos.sim && r.d != null) { ST.lastD[ST.stageId] = Math.round(r.d); saveState(); } }
  showFix(N.fix);
  checkOther();
  checkAlerts(); renderNav();
}
/** ห่างจากเส้นปัจจุบัน: ดูว่าอยู่บนเส้นช่วงอื่นไหม (เช่น วิ่งเข้า SS ถัดไปแล้วแต่ลืมสลับ) */
function checkOther() {
  const now = Date.now(); if (now - N.lastOther < OTHER_CHECK_MS) return;
  N.lastOther = now;
  const lost = N.d == null || (N.match && N.match.offRoute);
  N.other = lost && N.fix ? K.findStageAt(LIST, N.fix.lat, N.fix.lon, CFG.offRoute, ST.stageId) : null;
}
function checkAlerts() {
  const s = navState(); if (!s || !s.next || s.x == null || (N.match && N.match.offRoute)) return;
  const dist = (s.next.d - s.x) * s.f, A = alerts();
  for (let i = A.length - 1; i >= 0; i--) {
    const th = A[i], k = s.next.id + ':' + th;
    if (dist <= th && !N.alerted[k]) {
      A.forEach((t2) => { if (t2 >= th) N.alerted[s.next.id + ':' + t2] = true; });
      const lvl = Math.min(3, A.length - i), close = i === A.length - 1;
      beep([800, 1100, 1400][lvl - 1], lvl);
      const wl = RB.warnOf(s.next);
      if (wl && (close || i === 0)) setTimeout(() => beep(1900, wl), lvl * 220 + 180);
      if (CFG.vib && navigator.vibrate) navigator.vibrate(lvl === 3 ? [200, 80, 200, 80, 200] : lvl === 2 ? [150, 80, 150] : [150]);
      if (CFG.voice) say(s.next, close ? null : th);
      const box = CFG.view === 'strip' ? document.querySelector('#strip .sr.next') : $('dNext');
      if (box) { box.classList.remove('flash'); void box.offsetWidth; if (close) box.classList.add('flash'); }
      break;
    }
  }
}
function alerts() { return (CFG.alerts || []).map(Number).filter((x) => x > 0).sort((a, b) => b - a); }

// ---------- เสียง ----------
let audio = null;
function beep(freq, n) {
  if (!CFG.sound) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state !== 'running') audio.resume().catch(() => {}); // Chrome พักเสียงหลังรับสาย / สลับแอป
    for (let i = 0; i < n; i++) {
      const o = audio.createOscillator(), g = audio.createGain(), tt = audio.currentTime + i * 0.22;
      o.frequency.value = freq; o.type = 'square'; g.gain.setValueAtTime(0.25, tt); g.gain.setValueAtTime(0, tt + 0.14);
      o.connect(g); g.connect(audio.destination); o.start(tt); o.stop(tt + 0.16);
    }
  } catch (e) { console.warn('beep:', e.message); }
}
function unlockAudio() {
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) { /* ไม่มีเสียงก็นำทางได้ */ }
  if (CFG.voice && window.speechSynthesis) { try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch (e) { /* ignore */ } }
}
/** พูดคำสั่ง: "อีก 300 เมตร เลี้ยวซ้าย" / "เลี้ยวซ้าย" */
function say(p, meters) {
  if (!window.speechSynthesis) return;
  const ins = instr(p), w = RB.warnOf(p);
  let txt = ins.main || (RB.isControl(p) ? (p.code || typeName(p.type)) : typeName(p.type));
  if (w) txt = t('voice.danger', { n: w }) + ' ' + txt;
  if (meters) txt = t('voice.in', { m: meters }) + ' ' + txt;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(txt); u.lang = LANG === 'th' ? 'th-TH' : 'en-US'; u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch (e) { console.warn('speech:', e.message); }
}

// ---------- จอไม่ดับ ----------
let wakeLock = null;
function keepAwake() { if (!('wakeLock' in navigator) || !active()) return; navigator.wakeLock.request('screen').then((w) => { wakeLock = w; }).catch(() => {}); }
function releaseAwake() { if (!active() && wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !active()) return;
  keepAwake();
  try { if (audio && audio.state !== 'running') audio.resume(); } catch (e) { /* ignore */ }
});

// ---------- ปุ่มปรับระยะ ----------
act($('partialCell'), () => {
  const s = navState(); if (!s || s.km == null) { toast(t('err.noPos')); return; }
  ST.zero[ST.stageId] = s.km; saveState(); renderNav(); toast(t('toast.partialZero'));
}, true);
act($('bSync'), syncPoint, true);
function syncPoint() {
  const s = navState(); if (!s || N.d == null) { toast(t('err.noPos')); return; }
  let best = null; s.ps.forEach((p) => { const dd = Math.abs(p.d - s.x); if (!best || dd < best.dd) best = { p, dd }; });
  if (!best || best.dd * s.f > 400) { toast(t('err.noNearPoint')); return; }
  ST.offset[ST.stageId] = best.p.d - N.d; delete ST.zero[ST.stageId]; N.alerted = {}; saveState(); renderNav();
  toast(t('toast.synced', { n: s.ps.indexOf(best.p) + 1, km: fmtKm(best.p.d * s.f / 1000) }));
}
function nudge(m) { const st = stage(); if (!st) return; ST.offset[ST.stageId] = offOf() + m / K.fac(st); saveState(); renderNav(); }
act($('bMinus'), () => nudge(-10), true);
act($('bPlus'), () => nudge(10), true);
$('totalCell').onclick = setKm;
$('oKm').onclick = () => { $('moreDlg').close(); setKm(); };
/** พิมพ์ km ให้ตรงป้าย / odometer ของผู้จัด */
function setKm() {
  const s = navState(); if (!s) return;
  if (N.d == null) { toast(t('err.noPos')); return; }
  ask({ title: t('km.title'), body: t('km.body'), input: fmtKm(s.km, 3), label: t('nav.total'), inputmode: 'decimal', ok: t('km.ok') }).then((v) => {
    if (v == null) return;
    const km = parseFloat(String(v).replace(',', '.'));
    if (!isFinite(km) || km < 0 || km > 2000) { toast(t('km.bad')); return; }
    ST.offset[ST.stageId] = km * 1000 / s.f - N.d; delete ST.zero[ST.stageId]; N.alerted = {}; saveState(); renderNav();
    toast(t('km.done', { km: fmtKm(km) }));
  });
}
act($('bTsd'), () => {
  const id = ST.stageId; if (!id) return;
  if (ST.tsdStart[id]) { toast(t('toast.tsdAlready')); return; }
  ST.tsdStart[id] = Date.now(); saveState(); renderNav(); beep(1000, 1); toast(t('toast.tsdStarted'));
}, true);

// ---------- แถบแจ้ง ----------
function stageStart(st) { const p = K.pts(st)[0]; return p && p.d < 50 ? [p.lat, p.lon] : st.track[0]; }
function compass(b) { return ['↑ N', '↗ NE', '→ E', '↘ SE', '↓ S', '↙ SW', '← W', '↖ NW'][Math.round(((b % 360) + 360) % 360 / 45) % 8]; }
/** เปิดแอปนำทางไปพิกัด: Google Maps / Waze หรือ geo: (Android ให้เลือกแอป เช่น OsmAnd, Petal Maps) */
function openDirections(lat, lon, label) {
  const ll = (+lat).toFixed(6) + ',' + (+lon).toFixed(6);
  if (CFG.navApp === 'geo') {
    const name = String(label || '').replace(/[()]/g, ' ').trim();
    location.href = 'geo:' + ll + '?q=' + ll + (name ? '(' + encodeURIComponent(name) + ')' : '');
    return;
  }
  window.open(CFG.navApp === 'waze' ? 'https://waze.com/ul?ll=' + ll + '&navigate=yes' : 'https://www.google.com/maps/dir/?api=1&destination=' + ll + '&travelmode=driving', '_blank');
}
function navAppName() { return CFG.navApp === 'waze' ? 'Waze' : CFG.navApp === 'geo' ? t('set.navAskApp') : 'Google Maps'; }
/** นำทางไปจุดใน roadbook (ถามก่อน กันกดโดนตอนรถสั่น) — n = เลขช่องที่เห็นในเล่ม */
function goPoint(p, n, f) {
  if (!p || !isFinite(p.lat) || !isFinite(p.lon)) { toast(t('pt.noPos')); return; }
  const km = fmtKm(p.d * (f || 1) / 1000, CFG.navDec);
  ask({ title: t('pt.goTitle', { n }), body: t('pt.goBody', { app: navAppName(), n, km }), ok: t('pt.go'), cancel: t('common.cancel') })
    .then((ok) => { if (ok) openDirections(p.lat, p.lon, '#' + n + ' ' + (p.place || p.code || '')); });
}
$('bOffGo').onclick = () => { const s = navState(); if (s && s.next) goPoint(s.next, s.ps.indexOf(s.next) + 1, s.f); };
$('bGo').onclick = () => { const st = stage(); if (st) { const a = stageStart(st); openDirections(a[0], a[1]); } };
$('bEndGo').onclick = () => { const nx = LIST[stageIdx() + 1]; if (nx) { selectStage(nx.id); toast(t('toast.stage', { name: nx.name })); } };
$('bOtherGo').onclick = () => { const o = N.other; if (o) { selectStage(o.st.id); toast(t('toast.stage', { name: o.st.name })); } };

// ---------- วาดหน้าปัด ----------
function tagEls(p) {
  const out = [];
  if (p.type !== 'DANGER' && p.warn) out.push(h('span', { class: 'tag WARN' }, '!'.repeat(p.warn)));
  if (p.type === 'DANGER') out.push(h('span', { class: 'tag DANGER' }, t('type.danger') + ' ' + '!'.repeat(p.danger || 1)));
  else if (p.type !== 'TULIP') out.push(h('span', { class: 'tag ' + p.type }, RB.isControl(p) ? (p.code || p.type) + (p.time ? '  ' + p.time : '') : typeName(p.type)));
  return out;
}
function symsEl(p, size) {
  const a = (p.sym || []).filter((id) => RBS.BY[id]);
  return a.length ? svgEl(a.map((id) => RBS.svg(id, size)).join(''), 'syms-inline') : null;
}
/** เติมกล่องจุด (ถัดไป / ถัดจากนั้น) */
function boxFill(p, s, ids, big) {
  const km = $(ids.km), tu = $(ids.tulip), tx = $(ids.text);
  if (!p) { tu.replaceChildren(); tx.replaceChildren(big ? h('span', null, t('nav.noNext')) : ''); km.textContent = ''; if (ids.in) $(ids.in).textContent = '--'; return; }
  const ink = isNight() && !big ? '#fff' : '#000', ins = instr(p);
  km.textContent = '#' + (s.ps.indexOf(p) + 1) + '  ' + fmtKm(p.d * s.f / 1000);
  tu.innerHTML = tulip(p, { size: big ? 84 : 52, ink });
  const n = s.ps.indexOf(p) + 1;
  const goBtn = big ? h('button', { type: 'button', class: 'pt-go', 'aria-label': t('pt.goTo', { n }) }, t('pt.go')) : '';
  if (goBtn) goBtn.onclick = () => goPoint(p, n, s.f);
  tx.replaceChildren(...tagEls(p), p.place ? h('b', null, p.place) : '', ins.main ? h('span', null, ins.main) : '', p.note ? h('span', { class: 'en' }, p.note) : '', symsEl(p, big ? 34 : 24) || '', goBtn);
  if (ids.in) {
    const dist = s.x == null ? null : (p.d - s.x) * s.f;
    const [v, u] = dist == null ? ['--', ''] : dist >= 1000 ? [(dist / 1000).toFixed(2), 'km'] : [String(Math.max(0, Math.round(dist / 10) * 10)), 'm'];
    $(ids.in).replaceChildren(v, u ? h('small', null, u) : '');
  }
}
function renderHeader() {
  const st = stage();
  $('hKind').textContent = st ? (K.kindOf(st) === 'ss' ? 'SS' : t('kind.roadShort')) : '';
  $('hKind').className = 'stage-kind' + (st ? ' k-' + K.kindOf(st) : '');
  $('hName').textContent = st ? st.name : BOOK ? t('stage.pick') : t('home.open');
  $('hKm').textContent = st ? K.kmOf(st).toFixed(2) + ' km' : '';
}
function renderNav() {
  applyLook();
  const s = navState(), dec = CFG.navDec;
  $('bGps').textContent = N.on ? t('nav.gpsStop') : t('nav.gpsStart');
  $('bGps').classList.toggle('primary', !N.on);
  $('bGps').classList.toggle('on', N.on);
  document.body.classList.toggle('active', active());
  $('dTotal').textContent = fmtKm(s ? s.km : null, dec);
  let base = 0;
  if (s && s.x != null) s.ps.forEach((p) => { if (p.d <= s.x + 5 && (CFG.partial !== 'ctrl' || RB.isControl(p))) base = p.d * s.f / 1000; });
  const z = ST && ST.zero[ST.stageId]; if (z != null && s && s.km != null && z <= s.km && z > base) base = z;
  $('dPartial').textContent = fmtKm(s && s.km != null ? Math.max(0, s.km - base) : null, dec);
  // GPS
  const g = $('dGps'), gt = $('dGpsTxt');
  if (SIM.on) { gt.textContent = t('gps.sim'); g.className = 'gps sim'; }
  else if (!N.on) { gt.textContent = t('gps.off'); g.className = 'gps off'; }
  else if (N.gpsErr === 'err') { gt.textContent = t('gps.err'); g.className = 'gps bad'; }
  else if (!N.fix) { gt.textContent = t('gps.wait'); g.className = 'gps wait'; }
  else if (Date.now() - N.fix.t > GPS_STALE_MS || N.gpsErr) { gt.textContent = t('gps.stale', { s: Math.round((Date.now() - N.fix.t) / 1000) }); g.className = 'gps bad'; }
  else { gt.textContent = 'GPS ±' + Math.round(N.fix.acc) + ' m'; g.className = 'gps ' + (N.fix.acc > 20 ? 'wait' : 'ok'); }
  $('dSpeed').textContent = N.fix && active() ? Math.round(N.fix.spd * 3.6) + ' km/h' : '-- km/h';
  // ระยะเหลือถึงปลายช่วง (นับแบบเดียวกับระยะรวม: รวม + เหลือ = ความยาวช่วง)
  const stL = stage();
  $('dLeft').textContent = stL ? t('nav.left', { km: fmtKm(Math.max(0, (K.lenOf(stL) - (s && s.x != null ? s.x : 0)) * K.fac(stL) / 1000), dec) }) : '';
  $('dCap').textContent = N.cap != null && active() ? fmtCap(N.cap) : '---°';
  $('bView').textContent = CFG.view === 'strip' ? t('view.box') : t('view.strip');
  // แถบแจ้ง
  const stg = stage(), off = active() && N.match && N.match.offRoute && N.fix;
  let go = null;
  if (active() && N.fix && stg && (N.d == null || (N.match && N.match.offRoute && N.match.off > GO_FAR_M))) {
    const a0 = stageStart(stg), dist = RB.hav([N.fix.lat, N.fix.lon], a0);
    if (dist > GO_FAR_M) go = { km: (dist / 1000).toFixed(1), dir: compass(RB.bearing([N.fix.lat, N.fix.lon], a0)) };
  }
  const other = active() && N.other && !(s && s.x != null && !(N.match && N.match.offRoute)) ? N.other : null;
  const nx = LIST[stageIdx() + 1];
  const atEnd = !!(s && s.x != null && nx && !(N.match && N.match.offRoute) && (K.lenOf(stg) - N.d < END_NEAR_M || (!s.next && s.ps.length && s.x > s.ps[s.ps.length - 1].d + 100)));
  $('bnOther').hidden = !other; if (other) $('bnOtherTxt').textContent = t('other.txt', { name: other.st.name });
  $('bnEnd').hidden = !atEnd || !!other; if (atEnd) $('bnEndTxt').textContent = t('end.txt', { name: nx.name });
  $('bnGo').hidden = !go || !!other; if (go) $('bnGoTxt').textContent = t('go.far', go);
  $('bnOff').hidden = !off || !!go || !!other; if (off) $('bnOffM').textContent = Math.round(N.match.off) + ' m';
  const offNext = off && s && s.next ? s.ps.indexOf(s.next) + 1 : 0;
  $('bOffGo').hidden = !offNext; if (offNext) $('bOffGo').textContent = t('pt.goTo', { n: offNext });
  $('bnSim').hidden = !SIM.on;
  if (SIM.on) { $('bnSimTxt').textContent = t('sim.on'); $('bSimSpeed').textContent = CFG.simSpeed + ' km/h'; }
  renderClock(s);
  renderWp(s, off);
  if (!s) {
    boxFill(null, null, { km: 'dNextKm', tulip: 'dNextTulip', text: 'dNextText', in: 'dNextIn' }, true);
    boxFill(null, null, { km: 'dThenKm', tulip: 'dThenTulip', text: 'dThenText' });
    $('dThen').hidden = true; $('dTsd').hidden = true; renderStrip(null); return;
  }
  boxFill(s.next, s, { km: 'dNextKm', tulip: 'dNextTulip', text: 'dNextText', in: 'dNextIn' }, true);
  boxFill(s.then, s, { km: 'dThenKm', tulip: 'dThenTulip', text: 'dThenText' });
  $('dThen').hidden = !s.then;
  renderStrip(s);
  renderTsd(s);
}
/**
 * ลูกศรชี้ไปจุดถัดไป + ระยะเป็นเส้นตรง (แบบ RallyTab) — ช่วยตอนหลง / ก่อนถึงจุดเริ่ม
 * ลูกศรหมุนเทียบทิศที่รถวิ่ง (CAP); ถ้ารถจอด/ช้า ไม่มี CAP ให้แสดงทิศเข็มทิศแทน
 * แสดงเฉพาะตอนยังไม่อยู่บนเส้น / ออกนอกเส้นทาง (บนเส้นปกติ กล่องจุดถัดไปบอกระยะตามถนนอยู่แล้ว และไม่กินที่บรรทัด)
 */
function renderWp(s, off) {
  const el = $('dWp'), fx = N.fix, tg = s && s.next, lost = N.d == null || !!(N.match && N.match.offRoute);
  if (!active() || !fx || !lost || !tg || !isFinite(tg.lat) || !isFinite(tg.lon)) { el.hidden = true; return; }
  const a = [fx.lat, fx.lon], b = [tg.lat, tg.lon], dist = RB.hav(a, b), brg = RB.bearing(a, b), n = s.ps.indexOf(tg) + 1;
  el.hidden = false; el.classList.toggle('off', !!off);
  const arr = $('dWpArr');
  if (N.cap != null) { arr.style.display = ''; arr.style.transform = 'rotate(' + Math.round(brg - N.cap) + 'deg)'; $('dWpDir').textContent = ''; }
  else { arr.style.display = 'none'; $('dWpDir').textContent = compass(brg); }
  $('dWpTxt').textContent = '#' + n + ' ' + fmtDist(dist);
  el.setAttribute('aria-label', t('wp.aria', { n, d: fmtDist(dist) }));
}
function renderTsd(s) {
  const tsd = s.st.tsd && s.st.tsd.length, t0 = ST.tsdStart[s.st.id];
  $('dTsd').hidden = !tsd; if (!tsd) return;
  $('bTsd').textContent = t0 ? t('nav.tsdRunning') : t('nav.tsdStart');
  $('bTsd').disabled = !!t0;
  const sp = s.km != null ? RB.tsdSpeedAt(s.st.tsd, s.km) : null;
  $('dTsdSpeed').textContent = t('nav.target') + ' ' + (sp ? sp + ' km/h' : '--');
  const el = $('dTsdDelta');
  if (t0 && s.km != null) {
    const elapsed = (Date.now() - t0) / 1000, dlt = elapsed - RB.tsdIdeal(s.st.tsd, s.km);
    el.textContent = (dlt >= 0 ? '+' : '−') + (CFG.tsdFmt === 'cmin' ? (Math.abs(dlt) / 60).toFixed(2) + ' min' : Math.abs(dlt).toFixed(1) + ' s');
    el.className = 'tsd-d ' + (dlt > 0.5 ? 'late' : dlt < -0.5 ? 'early' : '');
    $('dTsdElapsed').textContent = (dlt > 0.5 ? t('nav.late') : dlt < -0.5 ? t('nav.early') : t('nav.onTime')) + '  ' + fmtClock(elapsed);
  } else { el.textContent = '--'; el.className = 'tsd-d'; $('dTsdElapsed').textContent = t('nav.tsdHint'); }
}
/** นาฬิกาแรลลี่ + นับถอยหลังถึงจุดควบคุมที่มีเวลา */
function renderClock(s) {
  $('dClock').textContent = fmtTod(rallyNow());
  const due = $('dDue'); let nx = null;
  if (s) s.ps.forEach((p) => { if (!nx && RB.isControl(p) && /^\d{1,2}:\d{2}/.test(p.time || '') && (s.x == null || p.d > s.x + 5)) nx = p; });
  if (!nx) { due.hidden = true; return; }
  const hm = nx.time.split(':'), now = new Date(rallyNow()), d = new Date(now);
  d.setHours(+hm[0], +hm[1], +(hm[2] || 0), 0);
  let left = Math.round((d - now) / 1000);
  if (left < -43200) left += 86400; else if (left > 43200) left -= 86400;
  due.hidden = false;
  due.textContent = (nx.code || nx.type) + ' ' + nx.time + '  ' + (left >= 0 ? t('clock.in') + ' ' + fmtClock(left) : t('clock.over') + ' ' + fmtClock(-left));
  due.className = 'due' + (left < 0 ? ' late' : left <= 60 ? ' soon' : '');
}
setInterval(() => {
  if (!BOOK) return;
  const s = navState();
  if (s && ST.tsdStart[s.st.id]) renderTsd(s);
  if (N.on && N.fix && Date.now() - N.fix.t > GPS_STALE_MS) renderNav();
  renderClock(s);
  if (CFG.night === 'auto') applyLook();
}, 500);

function renderAll() {
  applyLook(); renderHeader(); drawMap(); renderNav();
  $('fLayer').textContent = curLayer === 'sat' ? t('fab.map') : t('fab.sat');
  setTimeout(() => map.invalidateSize(), 60);
}

// ---------- โหมดเล่ม: แถวกระดาษเลื่อนเองตามระยะ ----------
function fmtCap(b) { return String(Math.round(((b % 360) + 360) % 360) % 360).padStart(3, '0') + '°'; }
const capCache = new WeakMap();
/** ทิศที่ควรออกจากจุด (องศา) จากรูปเส้นทางหลังจุด; null ถ้าเส้นสั้นเกิน */
function capOut(st, p) {
  let m = capCache.get(st.points); if (!m) { m = new Map(); capCache.set(st.points, m); }
  if (!m.has(p.id)) {
    const cum = K.cumOf(st), L0 = cum[cum.length - 1];
    const a = RB.pointAt(st.track, cum, Math.min(L0, p.d + 3)), b = RB.pointAt(st.track, cum, Math.min(L0, p.d + CAP_LOOK_M));
    m.set(p.id, RB.hav(a, b) > 5 ? RB.bearing(a, b) : null);
  }
  return m.get(p.id);
}
const STRIP = { key: null, rows: [], target: -1, userAt: 0, progUntil: 0 };
function goBtnFor(p, n, f) {
  const b = h('button', { type: 'button', class: 'pt-go', 'aria-label': t('pt.goTo', { n }) }, t('pt.go'));
  b.onclick = () => goPoint(p, n, f);
  return b;
}
/** สร้างแถวของช่วงนี้ (ทำใหม่เมื่อเปลี่ยนช่วง / ภาษา / จอกลางคืน) */
function buildStrip(st, s) {
  const box = $('strip'); box.replaceChildren(); STRIP.rows = []; STRIP.target = -1;
  if (!st) return;
  if (!s.ps.length) { box.append(h('p', { class: 'note' }, t('list.empty'))); return; }
  const L0 = K.lenOf(st), ink = isNight() ? '#fff' : '#000';
  let prev = 0;
  s.ps.forEach((p, i) => {
    const km = p.d * s.f / 1000, ins = instr(p), cap = capOut(st, p), inEl = h('span', { class: 'sr-in' });
    const el = h('div', { class: 'sr' + (RB.warnOf(p) ? ' danger' : '') + (RB.isControl(p) ? ' ctrl' : ''), role: 'listitem' },
      h('div', { class: 'sr-k' }, inEl, h('span', { class: 'sr-tot' }, fmtKm(km)),
        h('span', { class: 'sr-par' }, '↓' + fmtKm(km - prev), h('i', null, '#' + (i + 1))),
        h('span', { class: 'sr-left' }, t('strip.left', { km: fmtKm(Math.max(0, (L0 - p.d) * s.f / 1000), 2) }))),
      svgEl(tulip(p, { size: 64, ink }), 'sr-tu'),
      h('div', { class: 'sr-tx' }, ...tagEls(p), p.place ? h('b', null, p.place) : '', ins.main ? h('span', null, ins.main) : '',
        ins.sub ? h('span', { class: 'en' }, ins.sub) : '', p.note ? h('span', { class: 'en' }, p.note) : '', symsEl(p, 26) || '',
        cap != null && p.type !== 'FINISH' ? h('span', { class: 'sr-cap' }, fmtCap(cap)) : '',
        isFinite(p.lat) && isFinite(p.lon) ? goBtnFor(p, i + 1, s.f) : ''));
    box.append(el); STRIP.rows.push({ p, el, inEl });
    prev = km;
  });
}
/** อัปเดตแถว: ผ่านแล้ว / ถัดไป / ระยะถึงจุด แล้วเลื่อนให้แถวที่เพิ่งผ่านอยู่บนสุด */
function renderStrip(s) {
  if (CFG.view !== 'strip') return;
  const st = s ? s.st : null, key = st ? st.id + '|' + LANG + '|' + isNight() + '|' + st.points.length : null;
  if (key !== STRIP.key) { STRIP.key = key; buildStrip(st, s); }
  if (!st) return;
  let nextIdx = -1;
  STRIP.rows.forEach((r, i) => {
    const passed = s.x != null && r.p.d <= s.x + 5, isNext = r.p === s.next;
    r.el.classList.toggle('passed', passed); r.el.classList.toggle('next', isNext);
    if (isNext) {
      nextIdx = i;
      const dist = s.x == null ? null : (r.p.d - s.x) * s.f;
      r.inEl.textContent = dist == null ? '' : t('strip.in', { d: fmtDist(Math.max(0, Math.round(dist / 10) * 10)) });
    } else if (r.inEl.textContent) r.inEl.textContent = '';
  });
  const target = nextIdx < 0 ? (s.x != null ? STRIP.rows.length - 1 : 0) : Math.max(0, nextIdx - 1);
  if (Date.now() - STRIP.userAt > STRIP_BACK_MS && (target !== STRIP.target || $('strip').dataset.drift === '1')) scrollStripTo(target);
}
function scrollStripTo(i) {
  const r = STRIP.rows[i]; if (!r) return;
  STRIP.target = i; STRIP.progUntil = Date.now() + 400; $('strip').dataset.drift = '0';
  $('strip').scrollTop = r.el.offsetTop;
}
// นิ้วปัด / รีโมตเลื่อนเล่มเอง: ไม่ดึงกลับจนกว่าจะปล่อยไว้ 5 วินาที
$('strip').addEventListener('scroll', () => { if (Date.now() > STRIP.progUntil) { STRIP.userAt = Date.now(); $('strip').dataset.drift = '1'; } }, { passive: true });
setInterval(() => { if (CFG.view === 'strip' && BOOK && $('strip').dataset.drift === '1' && Date.now() - STRIP.userAt > STRIP_BACK_MS) renderNav(); }, 1000);
function stripStep(dir) {
  const box = $('strip'), r = STRIP.rows[0]; if (!r) return;
  STRIP.userAt = Date.now(); box.dataset.drift = '1';
  box.scrollBy({ top: dir * r.el.offsetHeight, behavior: 'smooth' });
}
$('bView').onclick = () => {
  CFG.view = CFG.view === 'strip' ? 'box' : 'strip'; saveCfg(); STRIP.key = null;
  renderAll(); toast(CFG.view === 'strip' ? t('view.toStrip') : t('view.toBox'), 1800);
};

// ---------- จำลองการวิ่ง ----------
function startSim() {
  const st = stage(); if (!st) { toast(t('err.needStage')); return; }
  if (N.on) stopGps();
  unlockAudio();
  const L0 = K.lenOf(st);
  SIM.d = N.d != null && N.d < L0 - 20 ? N.d : 0;
  SIM.on = true; N.follow = true; setFollow(true); delete ST.zero[ST.stageId];
  clearInterval(SIM.timer); SIM.timer = setInterval(simTick, 1000);
  keepAwake(); simTick(); renderNav();
}
function simTick() {
  const st = stage(); if (!st) { stopSim(); return; }
  const cum = K.cumOf(st), L0 = cum[cum.length - 1], v = CFG.simSpeed / 3.6;
  const p = RB.pointAt(st.track, cum, SIM.d), j = () => (Math.random() - 0.5) * 0.00003; // คลาด ~±1.5 m เหมือน GPS จริง
  onFix({ sim: true, timestamp: Date.now(), coords: { latitude: p[0] + j(), longitude: p[1] + j(), accuracy: 5, speed: SIM.d >= L0 ? 0 : v } });
  if (SIM.d >= L0) { clearInterval(SIM.timer); SIM.timer = null; return; } // ถึงปลายเส้น: หยุดนิ่งให้เห็นแถบจบช่วง
  SIM.d = Math.min(L0, SIM.d + v);
}
function stopSim() { clearInterval(SIM.timer); SIM.timer = null; SIM.on = false; N.fix = null; navResetMatch(); delete ST.zero[ST.stageId]; releaseAwake(); drawTrail(); renderNav(); reofferUpdate(); }
$('bSimStop').onclick = stopSim;
$('bSimSpeed').onclick = () => { const i = SIM_SPEEDS.indexOf(CFG.simSpeed); CFG.simSpeed = SIM_SPEEDS[(i + 1) % SIM_SPEEDS.length]; saveCfg(); renderNav(); };

// ---------- เพิ่มเติม ----------
function moreToggles() {
  const box = $('moreToggles'); box.replaceChildren();
  const tg = (key, label) => h('button', { type: 'button', 'aria-pressed': String(!!CFG[key]), onclick: () => { CFG[key] = !CFG[key]; saveCfg(); if (key === 'voice' && CFG.voice) unlockAudio(); cfgChanged(key); moreToggles(); } }, label);
  const nightLbl = t('more.night') + ': ' + t('night.' + CFG.night);
  box.append(tg('sound', t('more.sound')), tg('vib', t('more.vib')), tg('voice', t('more.voice')), tg('map', t('more.map')),
    h('button', { type: 'button', 'aria-pressed': String(CFG.night !== 'off'), onclick: () => { CFG.night = { off: 'on', on: 'auto', auto: 'off' }[CFG.night] || 'off'; saveCfg(); applyLook(); moreToggles(); renderNav(); } }, nightLbl),
    tg('rec', t('more.rec')));
  $('oSim').textContent = SIM.on ? t('sim.stop') : t('sim.start');
}
$('bMore').onclick = () => { moreToggles(); $('moreDlg').showModal(); };
$('oSim').onclick = () => { $('moreDlg').close(); if (SIM.on) stopSim(); else startSim(); };
$('oSet').onclick = () => { $('moreDlg').close(); openSettings(); };
act($('oTsdReset'), () => { if (!ST) return; delete ST.tsdStart[ST.stageId]; saveState(); renderNav(); toast(t('toast.tsdReset')); }, true);
act($('oOffReset'), () => { if (!ST) return; delete ST.offset[ST.stageId]; delete ST.zero[ST.stageId]; N.alerted = {}; saveState(); renderNav(); toast(t('toast.offReset')); }, true);
$('oLog').onclick = exportLog;
$('oLogClear').onclick = () => {
  ask({ title: t('confirm.logClear'), body: t('confirm.logClearBody', { n: LOG.length }), ok: t('more.logClear'), danger: true }).then((ok) => {
    if (!ok) return; LOG = []; if (BOOK) putLog(BOOK.meta.id, LOG).catch(() => {}); drawTrail(); toast(t('toast.logCleared'));
  });
};
function exportLog() {
  if (!LOG.length) { toast(t('err.noLog')); return; }
  const d = new Date(), nm = (BOOK ? BOOK.P.name : 'run') + '_' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes());
  const safe = nm.replace(/[\\/:*?"<>|]+/g, '_').trim();
  const blob = new Blob([RB.logGPX(nm, LOG)], { type: 'application/gpx+xml' });
  const file = new File([blob], safe + '.gpx', { type: 'application/gpx+xml' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: nm }).catch(() => {}); return; }
  const a = h('a', { href: URL.createObjectURL(blob), download: safe + '.gpx' }); document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

// ---------- ตั้งค่า ----------
function seg(key, opts) {
  return h('div', { class: 'seg', role: 'group' }, opts.map(([v, lbl]) => h('button', { type: 'button', 'aria-pressed': String(String(CFG[key]) === String(v)), onclick: () => { CFG[key] = v; saveCfg(); cfgChanged(key); renderSettings(); } }, lbl)));
}
function chk(key, label) {
  const inp = h('input', { type: 'checkbox' }); inp.checked = !!CFG[key];
  inp.onchange = () => { CFG[key] = inp.checked; saveCfg(); cfgChanged(key); };
  return h('label', { class: 'check' }, inp, h('span', null, label));
}
function num(key, label, unit, min, max) {
  const inp = h('input', { inputmode: 'numeric', value: String(CFG[key]) });
  inp.onchange = () => {
    const v = parseFloat(inp.value);
    if (!(v >= min && v <= max)) { toast(t('set.range', { a: min, b: max })); inp.value = CFG[key]; return; }
    CFG[key] = Math.round(v); saveCfg(); cfgChanged(key);
  };
  return h('label', { class: 'field num' }, h('span', null, label), h('span', null, inp, ' ' + unit));
}
const row = (label, ctl) => h('div', { class: 'set-row' }, h('span', { class: 'set-lbl' }, label), ctl);
const grp = (title, body, note) => h('section', { class: 'group' }, h('h4', null, title), ...body, note ? h('p', { class: 'note' }, note) : '');
function renderSettings() {
  const A = CFG.alerts || DEF.alerts, off = CFG.clockOffset || 0;
  const alertIns = [0, 1, 2].map((i) => {
    const inp = h('input', { inputmode: 'numeric', value: A[i] ? String(A[i]) : '', 'aria-label': t('set.alerts') + ' ' + (i + 1) });
    inp.onchange = () => {
      const a = (CFG.alerts || DEF.alerts).slice(), v = parseFloat(inp.value);
      a[i] = v > 0 && v <= 2000 ? Math.round(v) : 0;
      if (!a.some((x) => x > 0)) { toast(t('set.alertNeed')); inp.value = (CFG.alerts || [])[i] || ''; return; }
      CFG.alerts = a; saveCfg(); cfgChanged('alerts');
    };
    return inp;
  });
  const clockIn = h('input', { type: 'time', step: '1' });
  const body = $('setBody'); body.replaceChildren(
    grp(t('set.general'), [
      row(t('set.lang'), h('div', { class: 'seg', role: 'group' }, Object.keys(I18N).map((k) => h('button', { type: 'button', 'aria-pressed': String(k === LANG), onclick: () => { setLang(k); renderSettings(); } }, I18N[k]._name)))),
      row(t('set.view'), seg('view', [['box', t('view.boxName')], ['strip', t('view.stripName')]])),
      row(t('set.theme'), seg('theme', [['royal', t('theme.royal')], ['sun', t('theme.sun')]])),
      row(t('more.night'), seg('night', [['off', t('night.off')], ['on', t('night.on')], ['auto', t('night.auto')]])),
      row(t('set.navDec'), seg('navDec', [[2, '0.00'], [3, '0.000']]))
    ], t('set.themeNote')),
    grp(t('set.clock'), [
      h('div', { class: 'clock-set' }, h('b', { id: 'sClock' }, fmtTod(rallyNow())), h('span', null, t('set.offset') + ' ' + (off >= 0 ? '+' : '−') + (Math.abs(off) / 1000).toFixed(0) + ' s')),
      h('div', { class: 'row2' }, h('label', { class: 'field' }, h('span', null, t('set.clockIn')), clockIn), h('button', { type: 'button', class: 'primary', onclick: () => setClock(clockIn.value) }, t('set.clockSet'))),
      h('div', { class: 'row3' }, ...[[-1000, '−1 s'], [1000, '+1 s'], [0, t('set.clockClear')]].map(([d, lbl]) => h('button', { type: 'button', onclick: () => { CFG.clockOffset = d ? (CFG.clockOffset || 0) + d : 0; saveCfg(); renderSettings(); } }, lbl))),
      row(t('set.tsdFmt'), seg('tsdFmt', [['s', t('set.sec')], ['cmin', t('set.cmin')]]))
    ], t('set.clockNote')),
    grp(t('set.nav'), [
      h('div', { class: 'alerts' }, h('span', { class: 'set-lbl' }, t('set.alerts')), h('div', { class: 'row3' }, ...alertIns)),
      chk('sound', t('more.sound')), chk('vib', t('more.vib')), chk('voice', t('more.voice')), chk('rec', t('more.rec')), chk('hold', t('set.hold')),
      row(t('set.partial'), seg('partial', [['point', t('set.partialPoint')], ['ctrl', t('set.partialCtrl')]])),
      num('offRoute', t('set.offRoute'), 'm', 15, 200), num('navAcc', t('set.navAcc'), 'm', 10, 200)
    ], t('set.navNote')),
    grp(t('set.map'), [
      chk('map', t('more.map')),
      row(t('set.layer'), seg('layer', [['osm', t('fab.map')], ['sat', t('fab.sat')]])),
      row(t('set.navApp'), seg('navApp', [['gmaps', 'Google Maps'], ['waze', 'Waze'], ['geo', t('set.navAsk')]])),
      h('div', { class: 'set-row' }, h('span', { class: 'set-lbl', id: 'sTiles' }, t('set.tilesCounting')), h('button', { type: 'button', onclick: () => { $('setDlg').close(); downloadTiles(); } }, t('tiles.btn'))),
      h('button', { type: 'button', onclick: clearTiles }, t('set.tilesClear'))
    ]),
    grp(t('set.remote'), [h('p', { class: 'note' }, t('set.remoteNote'))]),
    grp(t('set.about'), [
      h('div', { class: 'kv' }, h('span', null, t('set.version')), h('b', null, APP_VER)),
      standalone() ? '' : h('button', { type: 'button', class: 'primary', onclick: () => { $('setDlg').close(); installApp(); } }, IN_APP ? t('inapp.btn') : t('home.install')),
      h('button', { type: 'button', onclick: checkUpdate }, t('set.checkUpdate')),
      h('p', { class: 'note', id: 'sUpd', role: 'status' }),
      h('button', { type: 'button', onclick: resetSettings }, t('set.reset'))
    ])
  );
  countTiles().then((n) => { const el = $('sTiles'); if (el) el.textContent = t('set.tiles', { n }); });
}
function setClock(v) {
  if (!v) { toast(t('set.clockNeed')); return; }
  const hm = v.split(':'), now = new Date(), d = new Date(now);
  d.setHours(+hm[0], +hm[1], +(hm[2] || 0), 0);
  let o = d - now; if (o > 43200000) o -= 86400000; else if (o < -43200000) o += 86400000;
  CFG.clockOffset = o; saveCfg(); renderSettings(); toast(t('set.clockDone', { t: fmtTod(rallyNow()) }));
}
function cfgChanged(k) {
  if (k === 'layer') setLayer(CFG.layer);
  if ((k === 'offRoute' || k === 'navAcc') && N.matcher) { N.matcher.maxOff = CFG.offRoute; N.matcher.maxAcc = CFG.navAcc; }
  if (k === 'map' || k === 'view') setTimeout(() => map.invalidateSize(), 60);
  if (k === 'view') { STRIP.key = null; applyLook(); renderAll(); }
  if (k === 'alerts') N.alerted = {};
  applyLook(); renderNav();
}
function openSettings() { renderSettings(); $('setDlg').showModal(); }
$('bSet').onclick = openSettings;
function resetSettings() {
  ask({ title: t('set.reset'), body: t('set.resetConfirm'), ok: t('set.reset') }).then((ok) => {
    if (!ok) return;
    CFG = Object.assign({}, DEF, { lang: CFG.lang, clockOffset: CFG.clockOffset }); saveCfg();
    setLayer(CFG.layer); applyLook(); renderAll(); renderSettings(); toast(t('set.resetDone'));
  });
}
setInterval(() => { const el = $('sClock'); if (el && $('setDlg').open) el.textContent = fmtTod(rallyNow()); }, 500);

// ---------- แผนที่ offline ----------
async function downloadTiles() {
  if (!BOOK) return;
  if (!window.caches) { toast(t('tiles.noCache'), 4000); return; }
  if (navigator.onLine === false) { toast(t('tiles.offline'), 4000); return; }
  const which = await ask({ title: t('tiles.title'), body: t('tiles.body'), choices: [
    { label: t('tiles.thisStage'), note: stage() ? stage().name : '', v: 'one', primary: true },
    { label: t('tiles.allStages'), note: t('group.legs', { n: LIST.length }), v: 'all' }] });
  if (!which) return;
  const lay = await ask({ title: t('tiles.layerTitle'), choices: [
    { label: t('fab.map'), v: ['osm'], primary: true }, { label: t('fab.sat'), v: ['sat'] }, { label: t('tiles.both'), v: ['osm', 'sat'] }] });
  if (!lay) return;
  const cap = capUrls(corridorUrls(which === 'one' ? [stage()].filter(Boolean) : LIST, lay)), urls = cap.urls;
  if (cap.capped) toast(t('tiles.tooMany', { n: MAX_TILES }), 4000);
  const sig = { stop: false };
  const show = (d, tot, f) => toast(t('tiles.progress', { d, t: tot, f }), 600000, () => { sig.stop = true; toast(t('tiles.stopped')); });
  show(0, urls.length, 0);
  try {
    const r = await prefetch(urls, (d, tot, f) => { if (d % 10 === 0 || d === tot) show(d, tot, f); }, sig);
    if (!sig.stop) toast(r.failed ? t('tiles.doneFail', { n: r.done - r.failed, f: r.failed }) : t('tiles.done', { n: r.done }), 6000);
  } catch (e) { console.warn('โหลดแผนที่ไม่ได้:', e); toast(t('tiles.err'), 4000); }
}
function clearTiles() {
  if (!window.caches) return;
  ask({ title: t('set.tilesClear'), body: t('set.tilesConfirm'), ok: t('set.tilesClear'), danger: true }).then((ok) => {
    if (ok) caches.delete(TILE_CACHE).then(() => { renderSettings(); toast(t('set.tilesCleared')); });
  });
}

// ---------- นำทางต่อหลังเปิดแอปใหม่ ----------
function offerResume() {
  const st = stage(); if (!st) return;
  $('bResume').textContent = t('resume.go', { name: st.name });
  $('resume').hidden = false;
}
$('bResume').onclick = () => {
  $('resume').hidden = true;
  const ld = ST.lastD && ST.lastD[ST.stageId]; navResetMatch(); if (ld != null) N.seed = ld;
  startGps();
};
$('bResumeNo').onclick = () => { $('resume').hidden = true; ST.wasOn = false; saveState(); };

// ---------- รีโมต Bluetooth / คีย์บอร์ด ----------
// โหมดกล่อง: ↑ → PageUp + : +10 m   ↓ ← PageDown − : −10 m
// โหมดเล่ม:  ↑ ↓ PageUp PageDown : เลื่อนเล่ม   → + : +10 m   ← − : −10 m
// ทั้งสองโหมด: S / Enter : Sync จุด   Z : ตั้งศูนย์ช่วง
document.addEventListener('keydown', (e) => {
  if (!BOOK || topDialog() || /^(INPUT|SELECT|TEXTAREA)$/.test((e.target && e.target.tagName) || '')) return;
  const k = e.key, strip = CFG.view === 'strip';
  if (strip && ['ArrowUp', 'PageUp'].includes(k)) stripStep(-1);
  else if (strip && ['ArrowDown', 'PageDown'].includes(k)) stripStep(1);
  else if (['ArrowUp', 'ArrowRight', 'PageUp', '+', '='].includes(k)) { nudge(10); flashKey('bPlus'); }
  else if (['ArrowDown', 'ArrowLeft', 'PageDown', '-', '_'].includes(k)) { nudge(-10); flashKey('bMinus'); }
  else if (k === 's' || k === 'S' || k === 'Enter') { syncPoint(); flashKey('bSync'); }
  else if (k === 'z' || k === 'Z') { $('partialCell').dispatchEvent(new MouseEvent('click', { detail: 0 })); }
  else return;
  e.preventDefault();
});
function flashKey(id) { const b = $(id); b.classList.add('keyed'); setTimeout(() => b.classList.remove('keyed'), 200); }

// ---------- ปุ่มย้อนกลับ Android: ไม่ปิดแอปกลางทาง ----------
history.replaceState({ rbn: 0 }, '', location.pathname); history.pushState({ rbn: 1 }, '');
let backAt = 0;
window.addEventListener('popstate', () => {
  const d = topDialog();
  if (d) { if (d.id === 'askDlg') askDone(null); else d.close(); history.pushState({ rbn: 1 }, ''); return; }
  if (!$('home').hidden && BOOK) { hideHome(); history.pushState({ rbn: 1 }, ''); return; }
  if (active() && Date.now() - backAt > 2500) { backAt = Date.now(); toast(t('back.again'), 2500); history.pushState({ rbn: 1 }, ''); return; }
  history.back();
});

// ---------- ไฟล์ที่แชร์เข้ามา (LINE / Files / Drive) และลิงก์ ?rb= ----------
async function takeShared() {
  if (!window.caches) return false;
  try {
    const c = await caches.open('rbn-share'), keys = await c.keys();
    const files = await Promise.all(keys.map(async (k) => { const r = await c.match(k), b = await r.blob(); return new File([b], decodeURIComponent(r.headers.get('x-name') || 'shared'), { type: b.type }); }));
    await caches.delete('rbn-share');
    if (!files.length) { toast(t('share.none'), 4000); return false; }
    await importFiles(files); return true;
  } catch (e) { console.warn('รับไฟล์ที่แชร์ไม่ได้:', e); toast(t('share.none'), 4000); return false; }
}

// ---------- Service worker ----------
let swReg = null;
function checkUpdate() {
  const msg = (m) => { const el = $('sUpd'); if (el) el.textContent = m; };
  if (!swReg) { msg(t('set.noUpdate')); return; }
  msg(t('set.checking'));
  swReg.update().then(() => setTimeout(() => {
    if (swReg.waiting) { msg(t('set.updateReady')); offerUpdate(swReg.waiting); } else msg(t('set.upToDate', { v: APP_VER }));
  }, 1500)).catch(() => msg(t('set.updateFail')));
}
function offerUpdate(w) {
  if (!w || !navigator.serviceWorker.controller) return;
  if (active()) return; // ไม่รีโหลดระหว่างวิ่ง เสนอใหม่ตอนหยุด GPS
  toast(t('toast.update'), 600000, () => w.postMessage('skip'));
}
if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    swReg = reg;
    if (reg.waiting) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => { const nw = reg.installing; if (nw) nw.addEventListener('statechange', () => { if (nw.state === 'installed') offerUpdate(nw); }); });
    const check = () => reg.update().catch(() => {});
    check(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !active()) check(); });
    // ถ้า cache ของแอปหาย (เช่น ถูกล้าง) ให้ SW โหลดเก็บใหม่ตอนมีเน็ต จะได้เปิดแบบ offline ได้
    navigator.serviceWorker.ready.then((r) => { if (r.active) r.active.postMessage('ensure'); });
  }).catch((e) => console.warn('SW:', e));
  // รีโหลดเฉพาะตอนเปลี่ยนเวอร์ชัน (มี SW เดิมอยู่แล้ว) ไม่ใช่ตอนติดตั้งครั้งแรก ไม่งั้นหน้าเด้งกลางการเปิดไฟล์จากลิงก์
  const hadCtrl = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtrl && !reloaded && !active()) { reloaded = true; location.reload(); } });
}

// ---------- เริ่มแอป ----------
async function init() {
  applyI18n(); applyLook(); renderInstall();
  if (IN_APP) setTimeout(() => toast(t('inapp.toast'), 9000, openInChrome), 1500);
  $('fLayer').textContent = curLayer === 'sat' ? t('fab.map') : t('fab.sat');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const rbUrl = Q.get('rb'), shared = Q.get('shared') === '1';
  if (shared && await takeShared()) return;
  if (rbUrl) { await openUrl(rbUrl); if (BOOK) return; }
  const cur = kv.get(K_CUR);
  if (cur && await getBook(cur)) { await openBook(cur); return; }
  renderAll(); showHome();
}
init();

// สำหรับทดสอบ: เปิดด้วย ?debug
if (DEBUG) window.__rbn = { get N() { return N; }, get ST() { return ST; }, get LIST() { return LIST; }, get BOOK() { return BOOK; }, map, startSim, stopSim, selectStage: (id) => selectStage(id), onFix };
