/*
  roadbook.js — อ่านไฟล์ roadbook และจัดรายการช่วง (ไม่มี DOM)
  - .json  : ไฟล์สำรองจากแอป Rally Roadbook (ตัวทำเล่ม) ใช้ได้ตรงๆ
  - .gpx / .kml / .kmz : track แต่ละเส้น = 1 ช่วง, waypoint ที่ใกล้เส้นกลายเป็นจุด
  - กลุ่ม (เล่ม): เปลี่ยนเลข SS / TC ในชื่อและรหัสตามลำดับที่กลุ่มนั้นวิ่ง (เหมือนแอปทำเล่ม)
  ใช้ window.RB จาก core.js
  Author: Patsin · 2026-11-29
*/

const RB = window.RB;
const KINDS = ['ss', 'liaison', 'service', 'pf', 'evac'];
export const KIND_COLOR = { ss: '#D0021B', liaison: '#0050B3', service: '#0050B3', pf: '#0050B3', evac: '#E6B800' };
const MAX_OFF_WPT = 40; // waypoint ห่างเส้นไม่เกินนี้ (m) ถึงจะกลายเป็นจุดบนเส้น
const TYPES = ['START', 'TULIP', 'TC', 'PC', 'CP', 'DANGER', 'INFO', 'FINISH', 'SVCIN', 'SVCOUT', 'PFIN', 'PFOUT', 'RGIN', 'RGOUT'];
const TEXT_KEYS = ['th', 'en', 'note', 'code', 'time', 'place'];
const clampInt = (v, lo, hi) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; };
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** ทำความสะอาดจุดจากไฟล์ (ไฟล์มาจากคนอื่น เชื่อไม่ได้): ชนิดต้องอยู่ในรายการ, ตัวเลขต้องเป็นตัวเลข, array ต้องเป็น array */
function cleanPoint(p) {
  const q = Object.assign({}, p);
  delete q.ph; delete q.photos; // รูปไม่ใช้ในการนำทาง
  q.id = String(p.id || uid());
  q.type = TYPES.includes(p.type) ? p.type : 'INFO';
  q.d = +p.d; q.lat = +p.lat; q.lon = +p.lon;
  q.danger = clampInt(p.danger == null ? 1 : p.danger, 1, 3);
  q.warn = clampInt(p.warn || 0, 0, 3);
  q.angle = p.angle == null || !Number.isFinite(Number(p.angle)) ? null : Number(p.angle);
  q.branches = Array.isArray(p.branches) ? p.branches.map(Number).filter(Number.isFinite) : [];
  q.sym = Array.isArray(p.sym) ? p.sym.map(String) : [];
  if (!Array.isArray(p.stk)) delete q.stk;
  if (!Array.isArray(p.draw)) delete q.draw;
  if (p.shape && !(Array.isArray(p.shape.pts))) { delete q.shape; q.curve = 'sharp'; }
  TEXT_KEYS.forEach((k) => { q[k] = p[k] == null ? '' : String(p[k]); });
  return q;
}

export function kindOf(st) { return st && KINDS.includes(st.kind) ? st.kind : 'ss'; }
export function uid() { return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4); }

// ---------- ระยะสะสมของ track (cache ตาม array) ----------
const cumCache = new WeakMap();
export function cumOf(st) { let c = cumCache.get(st.track); if (!c) { c = RB.buildCum(st.track); cumCache.set(st.track, c); } return c; }
export function lenOf(st) { const c = cumOf(st); return c.length ? c[c.length - 1] : 0; }
export function fac(st) { return st && st.factor > 0 ? st.factor : 1; }
export function kmOf(st) { return lenOf(st) * fac(st) / 1000; }
const ptsCache = new WeakMap();
/** จุดของช่วง เรียงตามระยะ (cache ตาม array points) */
export function pts(st) { let p = ptsCache.get(st.points); if (!p) { p = RB.sortedPoints(st); ptsCache.set(st.points || [], p); } return p; }

// ---------- ตรวจและทำความสะอาด roadbook ----------
/**
 * ตรวจ object roadbook (จาก .json) ให้ใช้ได้: ตัดรูป, ตัดช่วงที่ track เสีย
 * คืน { name, stages, books, places, mySym, event } หรือ throw Error('notRoadbook' | 'noStage')
 */
export function normalize(o, fname) {
  if (!o || typeof o !== 'object' || !Array.isArray(o.stages)) throw new Error('notRoadbook');
  const stages = o.stages.map((st) => {
    const track = Array.isArray(st.track) ? st.track.filter((p) => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])).map((p) => [+p[0], +p[1]]) : [];
    const points = (Array.isArray(st.points) ? st.points : []).filter((p) => p && isFinite(p.d) && isFinite(p.lat) && isFinite(p.lon)).map(cleanPoint);
    const seen = new Set(); points.forEach((p) => { if (seen.has(p.id)) p.id = uid(); seen.add(p.id); }); // id ซ้ำ = เสียงเตือนหาย
    return {
      id: String(st.id || uid()), name: String(st.name || ''), kind: kindOf(st), track, points,
      factor: num(st.factor, 1) > 0 ? num(st.factor, 1) : 1,
      tsd: Array.isArray(st.tsd) ? st.tsd.filter((x) => x && num(x.kmh, 0) > 0 && Number.isFinite(Number(x.fromKm))).map((x) => ({ fromKm: Number(x.fromKm), kmh: Number(x.kmh) })) : []
    };
  }).filter((st) => st.track.length >= 2);
  if (!stages.length) throw new Error('noStage');
  const ids = new Set(stages.map((s) => s.id));
  const books = (Array.isArray(o.books) ? o.books : []).filter((b) => b && b.id).map((b) => ({
    id: String(b.id), name: String(b.name || ''), order: Array.isArray(b.order) ? b.order.map(Number) : [], legs: (b.legs || []).filter((id) => ids.has(id))
  })).filter((b) => b.legs.length);
  const places = (Array.isArray(o.places) ? o.places : []).filter((p) => p && isFinite(p.lat) && isFinite(p.lon))
    .map((p) => ({ id: String(p.id || uid()), lat: +p.lat, lon: +p.lon, icon: /^[a-z]{1,12}$/.test(p.icon) ? p.icon : 'other', name: String(p.name || ''), note: String(p.note || '') }));
  const ev = o.event && typeof o.event === 'object' ? { title: String(o.event.title || ''), date: String(o.event.date || ''), place: String(o.event.place || '') } : null;
  return { v: 1, name: String(o.name || (ev && ev.title) || fname || 'Roadbook'), stages, books, places, mySym: (Array.isArray(o.mySym) ? o.mySym : []).filter((m) => m && m.id && Array.isArray(m.strokes)), event: ev };
}

// ---------- GPX / KML / KMZ ----------
function guessType(name) {
  let n = (name || '').toUpperCase().trim();
  const own = /#\d+\s+(.+)$/.exec(n); if (own) n = own[1];
  if (/^TULIP\b/.test(n)) return 'TULIP';
  if (/FINISH|\bFIN\b|STOP/.test(n)) return 'FINISH';
  if (/START|^SS\s*\d+$/.test(n)) return 'START';
  if (/\bTC/.test(n)) return 'TC'; if (/\bPC/.test(n)) return 'PC'; if (/\bCP/.test(n)) return 'CP';
  if (/DANGER|!/.test(n)) return 'DANGER';
  return 'INFO';
}

/** KMZ = zip ที่มี .kml ข้างใน: แกะด้วย DecompressionStream ของ browser */
function kmzText(buf) {
  const v = new DataView(buf), n = buf.byteLength; let eocd = -1;
  for (let i = n - 22; i >= Math.max(0, n - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return Promise.reject(new Error('zip'));
  const cnt = v.getUint16(eocd + 10, true), dec = new TextDecoder(); let off = v.getUint32(eocd + 16, true);
  for (let k = 0; k < cnt; k++) {
    const meth = v.getUint16(off + 10, true), csz = v.getUint32(off + 20, true), nl = v.getUint16(off + 28, true), xl = v.getUint16(off + 30, true), cl = v.getUint16(off + 32, true), lho = v.getUint32(off + 42, true);
    const name = dec.decode(new Uint8Array(buf, off + 46, nl));
    if (/\.kml$/i.test(name)) {
      const start = lho + 30 + v.getUint16(lho + 26, true) + v.getUint16(lho + 28, true), data = new Uint8Array(buf, start, csz);
      if (meth === 0) return Promise.resolve(dec.decode(data));
      if (meth !== 8 || !window.DecompressionStream) return Promise.reject(new Error('inflate'));
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    off += 46 + nl + xl + cl;
  }
  return Promise.reject(new Error('nokml'));
}

/** แปลง track + waypoint เป็น roadbook (ไม่มี tulip วาดเอง ใช้มุมจากเส้นทาง) */
function fromRoute(g, fname) {
  const base = fname.replace(/\.(gpx|kml|kmz)$/i, '');
  const stages = [];
  g.tracks.forEach((tk, i) => {
    const track = RB.cleanTrack(tk.pts, 2);
    if (track.length < 2) return;
    const st = { id: uid(), name: tk.name || (base + (g.tracks.length > 1 ? ' ' + (i + 1) : '')), kind: 'ss', track, points: [], factor: 1, tsd: [] };
    if (tk.name && /free\s*run|liaison|\bto\b|\s(?:ไป)\s/i.test(tk.name) && !/^SS\s*\d+(?:\s+SS\s*\d+)*\s+(?!to\b)/i.test(tk.name)) st.kind = 'liaison';
    const cum = cumOf(st);
    g.waypoints.forEach((w) => {
      if (!isFinite(w.lat) || !isFinite(w.lon)) return;
      const r = RB.project(track, cum, w.lat, w.lon);
      if (!r || r.off > MAX_OFF_WPT) return;
      const ty = guessType(w.name);
      let an = RB.angleAt(track, cum, r.d, 30);
      an = ty === 'START' ? null : Math.abs(an) < 12 ? 0 : Math.round(an / 5) * 5;
      const pre = ty === 'TULIP' ? RB.nearestPreset(an) : null;
      const m = /\b(TC|PC|CP)\s*\d+[A-Z]?/i.exec(w.name || '');
      st.points.push({ id: uid(), d: r.d, lat: r.lat, lon: r.lon, type: ty, danger: 1, angle: an, branches: [], th: pre ? pre.th : '', en: pre ? pre.en : '',
        note: ty === 'TULIP' ? '' : (w.name || ''), code: m ? m[0].replace(/\s+/g, '').toUpperCase() : (ty === 'START' || ty === 'FINISH' ? ty : ''), time: '' });
    });
    stages.push(st);
  });
  if (!stages.length) throw new Error('noStage');
  return { v: 1, name: base, stages, books: [], places: [], mySym: [], event: null };
}

/**
 * อ่านไฟล์ (File / Blob ที่มี name) เป็น roadbook ที่ตรวจแล้ว
 * ดูเนื้อไฟล์ ไม่เชื่อนามสกุลอย่างเดียว (ไฟล์ที่แชร์จาก LINE มักไม่มีนามสกุล)
 */
export async function readFile(f) {
  const name = f.name || 'roadbook';
  if (/\.kmz$/i.test(name)) return fromRoute(RB.parseKML(await kmzText(await f.arrayBuffer())), name);
  const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) return fromRoute(RB.parseKML(await kmzText(await f.arrayBuffer())), name + '.kmz'); // zip = kmz
  const text = await f.text();
  return parseText(text, name);
}

/** แปลงข้อความ (json / gpx / kml) เป็น roadbook */
export function parseText(text, name) {
  const s = text.replace(/^﻿/, '').trimStart();
  if (s[0] === '{') {
    let o; try { o = JSON.parse(s); } catch (e) { throw new Error('badJson'); }
    return normalize(o, name.replace(/\.json$/i, ''));
  }
  if (/<kml[\s>]/i.test(s.slice(0, 3000))) return fromRoute(RB.parseKML(s), name);
  if (/<gpx[\s>]/i.test(s.slice(0, 3000))) return fromRoute(RB.parseGPX(s), name);
  throw new Error('unknownFile');
}

// ---------- กลุ่ม (เล่ม) ----------
function bookMap(b) { const m = {}; (b && b.order || []).forEach((n, i) => { m[n] = i + 1; }); return m; }
export function mapText(s, m) {
  if (!s || !m) return s;
  return String(s).replace(/\b(SS|TC)(\s*)(\d+)/gi, (all, k, sp, n) => k + sp + (m[+n] != null ? m[+n] : n));
}
function viewStage(st, m) {
  const keys = ['code', 'place', 'th', 'en'];
  return Object.assign({}, st, {
    name: mapText(st.name, m), points: (st.points || []).map((p) => {
      let q = null; keys.forEach((k) => { if (p[k] && /\b(SS|TC)\s*\d/i.test(p[k])) { q = q || Object.assign({}, p); q[k] = mapText(p[k], m); } });
      return q || p;
    })
  });
}
/** เรียงช่วงตามลำดับที่วิ่ง จากเลข SS ในชื่อ (เหมือนแอปทำเล่ม) */
function driveOrder(list) {
  const num = (x) => { const m = /SS\s*(\d+)/i.exec(x || ''); return m ? +m[1] : null; };
  const keyed = list.map((st, i) => {
    const n = st.name || '', parts = n.split(/\s+(?:to|ไป|→|->)\s+/i); let k = null;
    if (parts.length > 1) {
      const a = num(parts[0]), b = num(parts.slice(1).join(' '));
      k = a != null && b != null ? a + 0.5 : a != null ? a + 0.3 : b != null ? b - 0.3 : null;
    } else k = num(n);
    return { st, i, k };
  });
  const out = keyed.filter((x) => x.k != null).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.st);
  keyed.filter((x) => x.k == null).forEach((x) => {
    const s0 = x.st.track[0]; let best = -1, bd = 2000;
    out.forEach((o, j) => { if (!s0 || !o.track.length) return; const d = RB.hav(o.track[o.track.length - 1], s0); if (d < bd) { bd = d; best = j; } });
    if (best < 0) {
      const e0 = x.st.track[x.st.track.length - 1]; let bi = -1, be = 2000;
      out.forEach((o, j) => { if (!e0 || !o.track.length) return; const d = RB.hav(e0, o.track[0]); if (d < be) { be = d; bi = j; } });
      if (bi >= 0) { out.splice(bi, 0, x.st); return; }
      out.push(x.st); return;
    }
    out.splice(best + 1, 0, x.st);
  });
  return out;
}

/** รายการช่วงที่จะวิ่ง: ถ้าเลือกกลุ่ม ใช้ช่วงของกลุ่มนั้น (เลขตามกลุ่ม) ไม่งั้นทุกช่วงตามลำดับในไฟล์ */
export function stageList(P, groupId) {
  const b = groupId ? (P.books || []).find((x) => x.id === groupId) : null;
  if (!b) return P.stages;
  const m = bookMap(b), ids = new Set(b.legs);
  return driveOrder(P.stages.filter((st) => ids.has(st.id)).map((st) => viewStage(st, m)));
}
export function groupOf(P, groupId) { return groupId ? (P.books || []).find((x) => x.id === groupId) || null : null; }

/** ช่วงไหนเป็นช่วงที่ GPS อยู่บนเส้น (นอกจาก exceptId) คืน { st, d, off } หรือ null */
export function findStageAt(list, lat, lon, maxOff, exceptId) {
  let best = null;
  list.forEach((st) => {
    if (st.id === exceptId || st.track.length < 2) return;
    const r = RB.project(st.track, cumOf(st), lat, lon);
    if (r.off <= maxOff && (!best || r.off < best.off)) best = { st, d: r.d, off: r.off };
  });
  return best;
}

/** ขนาดคร่าวๆ ของ roadbook สำหรับแสดงในคลัง */
export function summary(P) {
  return { stages: P.stages.length, km: P.stages.reduce((a, st) => a + kmOf(st), 0), points: P.stages.reduce((a, st) => a + (st.points || []).length, 0), groups: (P.books || []).length };
}
