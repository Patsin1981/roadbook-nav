# แก้ sw.js ของ repo Roadbook (แอปทำเล่ม) — 1 บรรทัด

แอปทำเล่มและแอปนำทางอยู่โดเมนเดียวกัน (patsin1981.github.io) ใช้ที่เก็บ cache ร่วมกัน
ตอนนี้ `sw.js` ของแอปทำเล่ม ลบ **ทุก** cache ที่ไม่ใช่ของตัวเองตอนอัปเดต รวมถึงไฟล์ของแอปนำทาง (`rbn-…`)
ผล: คนที่เคยเปิดทั้งสองแอป ถ้าแอปทำเล่มอัปเดต แอปนำทางจะเปิดแบบไม่มีเน็ตไม่ได้ จนกว่าจะเปิดตอนมีเน็ตอีกครั้ง

## แก้

`sw.js` บรรทัด 17 เดิม:

```js
    return Promise.all(ks.filter(function (k) { return k !== VER && k !== TILES; }).map(function (k) { return caches.delete(k); }));
```

เปลี่ยนเป็น (ลบเฉพาะ cache เวอร์ชันของตัวเอง ซึ่งชื่อเป็นเลขเวอร์ชัน เช่น 2.10.1, และ rb-share ของตัวเอง):

```js
    return Promise.all(ks.filter(function (k) { return k !== VER && (/^\d+\.\d+\.\d+$/.test(k) || k === 'rb-share'); }).map(function (k) { return caches.delete(k); }));
```

แล้วเลื่อนเวอร์ชันตามปกติ (`VER` ใน sw.js และ `APP_VER` ใน app.js เช่น 2.10.2)
