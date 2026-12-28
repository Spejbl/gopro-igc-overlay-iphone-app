// Ground heights packed with the page: 16-bit grey PNG blocks in web-mercator tiles at zoom 8,
// 1024 px a side (about 100 m a pixel in the Alps). Value = (metres + 500) / 2.
(function (root) {
  const COVER = { x0: 132, x1: 142, y0: 85, y1: 93 }, SIZE = 1024, WORLD = 256 * SIZE;
  const px = lon => (lon + 180) / 360 * WORLD;
  const py = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * WORLD;
  const metresPerPixel = lat => 40075016.7 * Math.cos(lat * Math.PI / 180) / WORLD;

  async function decode(buf) { // exact values: a canvas would give 8 bits, and Safari may add noise
    const v = new DataView(buf), parts = [];
    let o = 8, w = 0, h = 0;
    while (o < buf.byteLength) {
      const n = v.getUint32(o), type = v.getUint32(o + 4);
      if (type === 0x49484452) { w = v.getUint32(o + 8); h = v.getUint32(o + 12); }
      if (type === 0x49444154) parts.push(new Uint8Array(buf, o + 8, n));
      o += n + 12;
    }
    const d = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const out = new Float32Array(w * h), row = w * 2;
    let up = new Uint8Array(row), cur = new Uint8Array(row);
    for (let y = 0; y < h; y++) {
      const s = y * (row + 1), f = d[s];
      for (let i = 0; i < row; i++) {
        const a = i > 1 ? cur[i - 2] : 0, b = up[i], c = i > 1 ? up[i - 2] : 0;
        let p = 0;
        if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
        else if (f === 4) { const e = a + b - c, pa = Math.abs(e - a), pb = Math.abs(e - b), pc = Math.abs(e - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        cur[i] = d[s + 1 + i] + p;
      }
      for (let x = 0; x < w; x++) out[y * w + x] = (cur[x * 2] * 256 + cur[x * 2 + 1]) * 2 - 500;
      [up, cur] = [cur, up];
    }
    return out;
  }

  class Grid { // a rectangle of the world in zoom-8 pixels
    constructor(x0, y0, w, h, data) { Object.assign(this, { x0, y0, w, h, data }); }
    cell(x, y) { return this.data[Math.max(0, Math.min(this.h - 1, y)) * this.w + Math.max(0, Math.min(this.w - 1, x))]; }
    // Smooth (cubic) height at world pixel coordinates.
    height(X, Y) {
      const x = X - this.x0 - 0.5, y = Y - this.y0 - 0.5, i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j;
      const wx = cubic(f), wy = cubic(g);
      let s = 0;
      for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) s += wx[a] * wy[b] * this.cell(i - 1 + a, j - 1 + b);
      return s;
    }
    at(lat, lon) { return this.height(px(lon), py(lat)); }
  }
  const cubic = t => [-0.5 * t + t * t - 0.5 * t ** 3, 1 - 2.5 * t * t + 1.5 * t ** 3, 0.5 * t + 2 * t * t - 1.5 * t ** 3, -0.5 * t * t + 0.5 * t ** 3];

  const web = { height: async (x, y) => { const r = await fetch(`terrain/${x}_${y}.png`); if (!r.ok) throw new Error('Terrain did not load'); return r.arrayBuffer(); },
    names: async () => { const r = await fetch('names.json'); if (!r.ok) throw new Error('Names did not load'); return r.json(); } };
  let places = null;

  // box in degrees. Resolves null when the area is not covered; `progress` gets 0..1.
  async function load(box, progress, source = web) {
    const X0 = Math.floor(px(box.w)), X1 = Math.ceil(px(box.e)), Y0 = Math.floor(py(box.n)), Y1 = Math.ceil(py(box.s));
    const lim = { x0: COVER.x0 * SIZE, x1: (COVER.x1 + 1) * SIZE, y0: COVER.y0 * SIZE, y1: (COVER.y1 + 1) * SIZE };
    const x0 = Math.max(X0, lim.x0), x1 = Math.min(X1, lim.x1), y0 = Math.max(Y0, lim.y0), y1 = Math.min(Y1, lim.y1);
    if (x1 - x0 < 8 || y1 - y0 < 8) return null;
    const w = x1 - x0, h = y1 - y0, step = Math.max(1, Math.ceil(Math.max(w, h) / 2048));
    if (step > 4) return null;
    const jobs = [];
    for (let bx = Math.floor(x0 / SIZE); bx * SIZE < x1; bx++) for (let by = Math.floor(y0 / SIZE); by * SIZE < y1; by++) jobs.push([bx, by]);
    places = places || source.names().catch(() => { places = null; return []; });
    const data = new Float32Array(w * h), names = [];
    let done = 0;
    for (const [bx, by] of jobs) { // one at a time, to keep memory low on a phone
      const b = await decode(await source.height(bx, by));
      const ax = Math.max(x0, bx * SIZE), ex = Math.min(x1, (bx + 1) * SIZE), ay = Math.max(y0, by * SIZE), ey = Math.min(y1, (by + 1) * SIZE);
      for (let y = ay; y < ey; y++) {
        const s = (y - by * SIZE) * SIZE + ax - bx * SIZE;
        data.set(b.subarray(s, s + ex - ax), (y - y0) * w + ax - x0);
      }
      progress && progress(++done / jobs.length);
    }
    for (const n of await places) { const nx = px(n[2]), ny = py(n[1]); if (nx > x0 && nx < x1 && ny > y0 && ny < y1) names.push({ kind: n[0], lat: n[1], lon: n[2], value: n[3], rank: n[4], name: n[5] }); }
    return { grid: new Grid(x0, y0, w, h, data), names, whole: X0 >= lim.x0 && X1 <= lim.x1 && Y0 >= lim.y0 && Y1 <= lim.y1 };
  }

  root.Terrain = { load, px, py, metresPerPixel };
  if (typeof module === 'object') module.exports = root.Terrain;
})(typeof self !== 'undefined' ? self : globalThis);
