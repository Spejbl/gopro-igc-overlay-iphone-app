const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const T = require('../js/terrain.js'), dir = path.join(__dirname, '..');
const disk = { height: async (x, y) => { const b = fs.readFileSync(`${dir}/terrain/${x}_${y}.png`); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }, names: async () => JSON.parse(fs.readFileSync(`${dir}/names.json`)) };
// Known heights; 100 m pixels round sharp summits down, so summits get a wide margin.
for (const [name, lat, lon, h, tol] of [['Innsbruck airport', 47.2602, 11.344, 581, 12], ['Prague airport', 50.1008, 14.26, 365, 20], ['Lysá hora', 49.546, 18.4475, 1323, 40], ['Gerlachovský štít', 49.164, 20.134, 2655, 160], ['Annecy lake', 45.86, 6.17, 447, 8], ['Kössen', 47.669, 12.404, 590, 25]])
  test(name, async () => { const r = await T.load({ w: lon - 0.05, e: lon + 0.05, s: lat - 0.04, n: lat + 0.04 }, null, disk); const v = r.grid.at(lat, lon); assert.ok(Math.abs(v - h) <= tol, `${v}`); });
test('seam between blocks is continuous', async () => {
  const lon = 137 / 256 * 360 - 180, r = await T.load({ w: lon - 0.05, e: lon + 0.05, s: 47.2, n: 47.3 }, null, disk);
  let j = 0; for (let k = 0; k < 40; k++) j = Math.max(j, Math.abs(r.grid.at(47.21 + k / 500, lon - 0.0002) - r.grid.at(47.21 + k / 500, lon + 0.0002))); assert.ok(j < 40, String(j));
});
test('outside the packed area', async () => { assert.equal(await T.load({ w: 86, e: 86.2, s: 28, n: 28.2 }, null, disk), null); });
