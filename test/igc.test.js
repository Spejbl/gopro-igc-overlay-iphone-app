// node --test test/
const test = require('node:test'), assert = require('node:assert');
const IGC = require('../js/igc.js'), Sync = require('../js/sync.js');
const p = (n, w) => String(n).padStart(w, '0');
const B = (sec, lat, lon, pa, ga) => { const s = sec % 86400, d = (v, w) => { const a = Math.abs(v), g = Math.floor(a); return p(g, w) + p(Math.round((a - g) * 60000), 5); };
  return `B${p(Math.floor(s / 3600), 2)}${p(Math.floor(s / 60) % 60, 2)}${p(s % 60, 2)}${d(lat, 2)}${lat < 0 ? 'S' : 'N'}${d(lon, 3)}${lon < 0 ? 'W' : 'E'}A${p(pa, 5)}${p(ga, 5)}`; };
const flight = (s0, n, head = 'HFDTEDATE:180726,01') => [head, ...Array.from({ length: n }, (_, i) => B(s0 + i, 47 + i * 10 / 111195, 11, 1000 + 2 * i, 1040 + 2 * i))].join('\r\n');

test('position, date and derived values', () => {
  const t = IGC.parse(flight(36000, 60)), a = t.at(Date.UTC(2026, 6, 18, 10, 0, 30, 500));
  assert.equal(t.start, Date.UTC(2026, 6, 18, 10));
  assert.ok(Math.abs(a.alt - 1101) < 0.01); assert.ok(Math.abs(a.climb - 2) < 0.01);
  assert.ok(Math.abs(a.speed - 10) < 0.3, String(a.speed)); assert.ok(a.heading < 1 || a.heading > 359); assert.equal(a.glide, null);
  assert.ok(Math.abs(t.at(a.t, 'baro').alt - 1061) < 0.01);
});
test('old date header, south and west, midnight rollover', () => {
  assert.equal(IGC.parse(flight(0, 5, 'HFDTE180726')).start, Date.UTC(2026, 6, 18));
  const t = IGC.parse(flight(86390, 30)); assert.equal(t.end - t.start, 29000);
  const s = IGC.parse(['HFDTE010126', B(10, -33.5, -70.25, 1, 1), B(11, -33.5, -70.25, 1, 1)].join('\n'));
  assert.ok(Math.abs(s.lat[0] + 33.5) < 1e-6 && Math.abs(s.lon[0] + 70.25) < 1e-6);
});
test('no pressure sensor falls back to GPS altitude; glide when sinking', () => {
  const t = IGC.parse(['HFDTE180726', ...Array.from({ length: 40 }, (_, i) => B(i, 47 + i * 10 / 111195, 11, 0, 2000 - i))].join('\n'));
  assert.equal(t.hasPressure, false); assert.ok(Math.abs(t.at(t.start + 20000).climb + 1) < 0.01); assert.ok(Math.abs(t.at(t.start + 20000).glide - 10) < 0.2);
});
test('bad files are refused in words', () => {
  assert.throws(() => IGC.parse('hello'), /žádné body letu/); assert.throws(() => IGC.parse(flight(0, 9, '')), /chybí datum/);
});
test('a position spike is dropped', () => {
  const l = flight(0, 30).split('\r\n'); l[10] = B(9, 49, 11, 1000, 1000);
  assert.equal(IGC.parse(l.join('\n')).n, 29);
});
test('sync: GPS first, then clock in local time, then take-off', () => {
  const t = IGC.parse(flight(36000, 600)), at = t.start + 100000;
  const gps = Array.from({ length: 20 }, (_, i) => { const a = t.at(at + i * 1000); return { t: i, lat: a.lat, lon: a.lon, utc: at + i * 1000 + (i === 3 ? 9e6 : 0), dop: 2, fix: 3 }; });
  const g = Sync.solve(t, { gps, created: 1 }, 20); assert.equal(g.method, 'gps'); assert.equal(g.start, at); assert.ok(g.apart < 1); assert.equal(g.cover, 1);
  const c = Sync.solve(t, { gps: [], created: at + 7200000 }, 20, () => 120); assert.equal(c.method, 'clock'); assert.equal(c.start, at); assert.equal(c.guessed, false);
  assert.equal(Sync.solve(t, { gps: [], created: at + 7200000 }, 20, () => 540).guessed, true);
  assert.equal(Sync.solve(t, { gps: [], created: at + 9e9 }, 20).method, 'none');
});
