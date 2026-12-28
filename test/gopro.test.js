const test = require('node:test'), assert = require('node:assert');
const { payload } = require('../js/gopro.js');
const rec = (key, type, size, n, bytes) => { const b = Buffer.alloc(8 + Math.ceil(size * n / 4) * 4); b.write(key, 0, 'latin1'); b[4] = type ? type.charCodeAt(0) : 0; b[5] = size; b.writeUInt16BE(n, 6); Buffer.from(bytes).copy(b, 8); return b; };
const nest = (key, ...k) => { const d = Buffer.concat(k); return rec(key, '', 1, d.length, d); };
test('GPS9 (HERO11, HERO13): per-sample time, precision and fix', () => {
  const scal = Buffer.alloc(36); [1e7, 1e7, 1000, 1000, 100, 1, 1000, 100, 1].forEach((v, i) => scal.writeInt32BE(v, i * 4));
  const g = Buffer.alloc(64), days = (Date.UTC(2026, 6, 18) - Date.UTC(2000, 0, 1)) / 864e5;
  for (let k = 0; k < 2; k++) { [471234567, 115000000, 1850500, 9100, 910, days, 36000000 + k * 500].forEach((v, i) => g.writeInt32BE(v, k * 32 + i * 4)); g.writeUInt16BE(180, k * 32 + 28); g.writeUInt16BE(3, k * 32 + 30); }
  for (const type of ['lllllllSS', 'l[7]S[2]']) {
    const b = nest('DEVC', rec('DVNM', 'c', 1, 6, 'Hero13'), nest('STRM', rec('SCAL', 'l', 4, 9, scal), rec('TYPE', 'c', 1, type.length, type), rec('GPS9', '?', 32, 2, g)));
    const out = { gps: [] }; payload(new DataView(b.buffer, b.byteOffset, b.length), 4, 1, out);
    assert.equal(out.camera, 'Hero13'); assert.equal(out.gps.length, 2);
    const s = out.gps[1]; assert.equal(s.t, 4.5); assert.equal(s.utc, Date.UTC(2026, 6, 18, 10, 0, 0, 500));
    assert.ok(Math.abs(s.lat - 47.1234567) < 1e-9); assert.equal(s.alt, 1850.5); assert.equal(s.dop, 1.8); assert.equal(s.fix, 3);
  }
});
