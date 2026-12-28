// Needs internet. Behind a proxy: NODE_USE_ENV_PROXY=1 node --test test/*.test.js
const test = require('node:test'), assert = require('node:assert');
const T = require('../js/terrain.js');
const box = (lat, lon, d = 0.03) => ({ w: lon - d, e: lon + d, s: lat - d, n: lat + d });
for (const [name, lat, lon, h, tol] of [['Innsbruck airport', 47.2602, 11.344, 581, 8], ['Prague airport', 50.1008, 14.26, 365, 20], ['Lysá hora', 49.546, 18.4475, 1323, 25],
  ['Lake Annecy', 45.86, 6.17, 447, 6], ['Queenstown airport', -45.0211, 168.7392, 357, 10], ['La Paz airport', -16.5133, -68.1922, 4061, 35]])
  test('height at ' + name, async () => { const v = (await T.heights(box(lat, lon))).at(lat, lon); assert.ok(Math.abs(v - h) <= tol, String(v)); });
test('the seam between tiles is continuous', async () => {
  const lon = 2181 / 4096 * 360 - 180, g = await T.heights(box(47.25, lon));
  for (let k = 0; k < 40; k++) assert.ok(Math.abs(g.at(47.23 + k / 1000, lon - 0.00005) - g.at(47.23 + k / 1000, lon + 0.00005)) < 15);
});
test('a long flight uses coarser tiles', async () => { const g = await T.heights({ w: 10, e: 12.5, s: 46.4, n: 47.9 }); assert.ok(Math.max(g.w, g.h) <= 1302, `${g.w} ${g.h}`); });
