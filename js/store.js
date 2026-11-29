/*
  store.js — เก็บข้อมูลในเครื่อง
  - คลัง roadbook (ไฟล์ใหญ่) เก็บใน IndexedDB: store 'meta' (รายการ เบา) + 'data' (ตัว roadbook เต็ม)
  - ค่าตั้ง / สถานะการวิ่ง (เล็ก) เก็บใน localStorage
  ทุก key ขึ้นต้น rbn. / DB ชื่อ rbnav เพื่อไม่ชนกับแอปทำเล่ม (อยู่ origin เดียวกันบน github.io)
  ถ้าเครื่องไม่ให้เก็บ (โหมดไม่ระบุตัวตน) จะใช้หน่วยความจำแทน แอปยังใช้ได้แต่ปิดแล้วหาย
  Author: Patsin · 2026-11-29
*/

const DB_NAME = 'rbnav';
const DB_VER = 1;

// ---------- localStorage (สำรองเป็น memory ถ้าใช้ไม่ได้) ----------
export const kv = (() => {
  try {
    localStorage.setItem('rbn.t', '1'); localStorage.removeItem('rbn.t');
    return { get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v), del: (k) => localStorage.removeItem(k), mem: false };
  } catch (e) {
    console.warn('localStorage ใช้ไม่ได้ ใช้หน่วยความจำแทน:', e.message);
    const m = new Map();
    return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, String(v)), del: (k) => m.delete(k), mem: true };
  }
})();

/** อ่าน JSON จาก localStorage; คืน fallback ถ้าไม่มีหรือเสีย */
export function readJson(key, fallback) {
  try { const s = kv.get(key); return s ? JSON.parse(s) : fallback; } catch (e) { console.warn('อ่าน', key, 'ไม่ได้:', e.message); return fallback; }
}
/** เขียน JSON ลง localStorage; คืน false ถ้าเต็ม / เขียนไม่ได้ */
export function writeJson(key, val) {
  try { kv.set(key, JSON.stringify(val)); return true; } catch (e) { console.warn('เขียน', key, 'ไม่ได้:', e.message); return false; }
}

// ---------- IndexedDB: คลัง roadbook ----------
let dbp = null;
const memLib = { meta: new Map(), data: new Map(), mem: true };

function openDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    if (!('indexedDB' in window)) { resolve(null); return; }
    let rq;
    try { rq = indexedDB.open(DB_NAME, DB_VER); } catch (e) { console.warn('เปิด IndexedDB ไม่ได้:', e.message); resolve(null); return; }
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('data')) db.createObjectStore('data');
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => { console.warn('IndexedDB error:', rq.error); resolve(null); };
    rq.onblocked = () => resolve(null);
  });
  return dbp;
}

function tx(db, stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let out;
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('abort'));
    out = fn(t);
  });
}
/** true ถ้าคลังเก็บในหน่วยความจำ (ปิดแอปแล้วหาย) */
export async function libIsMemory() { return !(await openDb()); }

/** รายการ roadbook ที่เก็บไว้ (เฉพาะ meta) เรียงล่าสุดก่อน */
export async function listBooks() {
  const db = await openDb();
  const list = db ? await getAllMeta(db) : [...memLib.meta.values()];
  return list.sort((a, b) => (b.opened || b.added) - (a.opened || a.added));
}
function getAllMeta(db) {
  return new Promise((resolve) => {
    const rq = db.transaction(['meta'], 'readonly').objectStore('meta').getAll();
    rq.onsuccess = () => resolve(rq.result || []);
    rq.onerror = () => { console.warn('อ่านรายการไม่ได้:', rq.error); resolve([]); };
  });
}

/** อ่าน roadbook เต็มตาม id; คืน null ถ้าไม่มี */
export async function getBook(id) {
  const db = await openDb();
  if (!db) return memLib.data.get(id) || null;
  return new Promise((resolve) => {
    const rq = db.transaction(['data'], 'readonly').objectStore('data').get(id);
    rq.onsuccess = () => resolve(rq.result || null);
    rq.onerror = () => { console.warn('อ่าน roadbook ไม่ได้:', rq.error); resolve(null); };
  });
}

/** บันทึก / แทนที่ roadbook (meta + data) */
export async function putBook(meta, data) {
  const db = await openDb();
  if (!db) { memLib.meta.set(meta.id, meta); memLib.data.set(meta.id, data); return; }
  await tx(db, ['meta', 'data'], 'readwrite', (t) => { t.objectStore('meta').put(meta); t.objectStore('data').put(data, meta.id); });
}

/** อัปเดตเฉพาะ meta (เช่น เวลาเปิดล่าสุด) */
export async function putMeta(meta) {
  const db = await openDb();
  if (!db) { memLib.meta.set(meta.id, meta); return; }
  await tx(db, ['meta'], 'readwrite', (t) => { t.objectStore('meta').put(meta); });
}

/** ลบ roadbook ออกจากคลัง (รวมเส้นที่วิ่ง) */
export async function delBook(id) {
  const db = await openDb();
  if (!db) { memLib.meta.delete(id); memLib.data.delete(id); memLib.data.delete('log:' + id); memLib.data.delete('st:' + id); return; }
  await tx(db, ['meta', 'data'], 'readwrite', (t) => { t.objectStore('meta').delete(id); t.objectStore('data').delete(id); t.objectStore('data').delete('log:' + id); t.objectStore('data').delete('st:' + id); });
}

/** สถานะการวิ่ง (สำรองของ localStorage ซึ่งใช้โควตาร่วมกับแอปทำเล่ม) */
export async function getState(id) { const v = await getBook('st:' + id); return v && typeof v === 'object' ? v : null; }
export async function putState(id, st) {
  const db = await openDb();
  if (!db) { memLib.data.set('st:' + id, JSON.parse(JSON.stringify(st))); return; }
  await tx(db, ['data'], 'readwrite', (t) => { t.objectStore('data').put(JSON.parse(JSON.stringify(st)), 'st:' + id); });
}

/** เส้นที่วิ่งจริงของ roadbook นี้ [[lat, lon, time], ...] — เก็บแยกเพราะอาจใหญ่ */
export async function getLog(id) {
  const v = await getBook('log:' + id);
  return Array.isArray(v) ? v : [];
}
export async function putLog(id, log) {
  const db = await openDb();
  if (!db) { memLib.data.set('log:' + id, log); return; }
  await tx(db, ['data'], 'readwrite', (t) => { t.objectStore('data').put(log, 'log:' + id); });
}
