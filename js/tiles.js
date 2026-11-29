/*
  tiles.js — โหลดแผนที่ตามแนวเส้นทางเก็บไว้ใช้ตอนไม่มีสัญญาณ
  เก็บเฉพาะแนวกว้าง ~300 m ตามเส้น ที่ซูม 12–16 (นโยบาย OSM ห้ามโหลดซูม 17+ จำนวนมาก)
  ใช้ cache ชื่อ rb-tiles ร่วมกับแอปทำเล่ม (origin เดียวกัน) แผนที่ที่โหลดจากแอปไหนก็ใช้ได้ทั้งคู่
  Author: Patsin · 2026-11-29
*/

export const TILE_CACHE = 'rb-tiles';
export const LAYERS = {
  osm: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  sat: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
};
const ZOOMS = [12, 13, 14, 15, 16];
const HALF_WIDTH_M = 150;   // ครึ่งความกว้างของแนวที่เก็บ
const STEP_M = 120;         // ระยะห่างจุดสุ่มตามเส้น
const PARALLEL = 4;         // โหลดพร้อมกันกี่ภาพ
export const MAX_TILES = 2500;  // ไม่ให้แต่ละคนโหลดจาก OSM มากเกิน (นโยบายการใช้ tile ของ OSM)

function tileXY(lat, lon, z) {
  const n = 2 ** z, r = lat * Math.PI / 180;
  return [Math.floor((lon + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)];
}

/** รายการ URL ของ tile ตามแนวเส้นทุกช่วงที่ให้มา */
export function corridorUrls(stages, layerKeys) {
  const RB = window.RB, set = new Set();
  stages.forEach((st) => {
    const tr = st.track, cum = RB.buildCum(tr), L = cum[cum.length - 1] || 0;
    for (let d = 0; d <= L + STEP_M; d += STEP_M) {
      const p = RB.pointAt(tr, cum, Math.min(d, L));
      const dLat = HALF_WIDTH_M / 111320, dLon = HALF_WIDTH_M / (111320 * Math.cos(p[0] * Math.PI / 180));
      const corners = [[p[0] - dLat, p[1] - dLon], [p[0] - dLat, p[1] + dLon], [p[0] + dLat, p[1] - dLon], [p[0] + dLat, p[1] + dLon]];
      ZOOMS.forEach((z) => corners.forEach((c) => {
        const [x, y] = tileXY(c[0], c[1], z);
        layerKeys.forEach((k) => set.add(LAYERS[k].replace('{z}', z).replace('{x}', x).replace('{y}', y)));
      }));
    }
  });
  return [...set];
}

/** ถ้าเกินเพดาน ตัดซูม 16 ออกก่อน (ไม่ตัดช่วงท้ายทิ้งทั้งช่วง) แล้วค่อยตัดส่วนเกิน */
export function capUrls(urls) {
  if (urls.length <= MAX_TILES) return { urls, capped: false };
  const z15 = urls.filter((u) => !/\/16\/\d+\/\d+|tile\/16\//.test(u));
  return { urls: z15.slice(0, MAX_TILES), capped: true };
}

/**
 * โหลด tile ที่ยังไม่มีใน cache
 * onProgress(done, total, failed) ถูกเรียกเรื่อยๆ; signal.stop = true เพื่อหยุดกลางทาง
 * คืน { done, failed, skipped }
 */
export async function prefetch(urls, onProgress, signal) {
  if (!window.caches) throw new Error('noCache');
  const cache = await caches.open(TILE_CACHE);
  let i = 0, done = 0, failed = 0, skipped = 0;
  const total = urls.length;
  async function worker() {
    while (i < urls.length && !signal.stop) {
      const url = urls[i++];
      try {
        const hit = await cache.match(url, { ignoreVary: true });
        if (hit) skipped++;
        else {
          const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
          // มี service worker คุมอยู่ = SW เก็บลง cache ให้แล้ว ไม่ต้องเก็บซ้ำ
          if (!res.ok) failed++; else if (!(navigator.serviceWorker && navigator.serviceWorker.controller)) await cache.put(url, res);
        }
      } catch (e) { failed++; }
      done++;
      onProgress(done, total, failed);
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return { done, failed, skipped };
}

/** จำนวน tile ที่มีใน cache ตอนนี้ */
export async function countTiles() {
  if (!window.caches) return 0;
  try { return (await (await caches.open(TILE_CACHE)).keys()).length; } catch (e) { return 0; }
}
