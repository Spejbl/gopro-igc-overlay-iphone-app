// Live, free, worldwide map data: ground heights (AWS Terrain Tiles), map pictures
// (Sentinel-2 cloudless, OpenTopoMap) and place names (Wikidata). No keys, no accounts.
(function (root) {
  const SIZE = 256;
  const world = z => SIZE * 2 ** z;
  const px = (lon, z) => (lon + 180) / 360 * world(z);
  const py = (lat, z) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * world(z);
  const metresPerPixel = (lat, z) => 40075016.7 * Math.cos(lat * Math.PI / 180) / world(z);

  const HEIGHTS = (z, x, y) => `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${z}/${x}/${y}.png`;
  const STYLES = {
    satellite: { name: 'Satelit', what: 'satelitní snímky', failed: 'Satelitní snímky se nenačetly', top: 14, side: 3000, names: true,
      url: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/${z}/${y}/${x}.jpg`,
      credit: '<a href="https://cloudless.eox.at">EOxCloudless</a> od EOX IT Services GmbH (obsahuje upravená data Copernicus Sentinel 2024), CC BY-NC-SA 4.0' },
    topo: { name: 'Topo', what: 'topo mapu', failed: 'Topo mapa se nenačetla', top: 15, side: 2100, names: false,
      url: (z, x, y) => `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`,
      credit: 'Mapová data © přispěvatelé <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, SRTM; styl mapy © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)' },
    relief: { name: 'Reliéf', what: 'reliéf', names: true, credit: '' },
  };

  // Exact values: reading them back through a canvas is not safe, as Safari may add noise.
  async function decode(buf) {
    const v = new DataView(buf), parts = [];
    let o = 8, w = 0, h = 0, n = 0;
    while (o + 8 <= buf.byteLength) {
      const len = v.getUint32(o), type = v.getUint32(o + 4);
      if (type === 0x49484452) {
        w = v.getUint32(o + 8); h = v.getUint32(o + 12);
        n = { 2: 3, 6: 4 }[v.getUint8(o + 17)];
        if (v.getUint8(o + 16) !== 8 || !n || v.getUint8(o + 20)) throw new Error('Neznámý formát terénu');
      }
      if (type === 0x49444154) parts.push(new Uint8Array(buf, o + 8, len));
      o += len + 12;
    }
    const d = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const out = new Float32Array(w * h), row = w * n;
    let up = new Uint8Array(row), cur = new Uint8Array(row);
    for (let y = 0; y < h; y++) {
      const s = y * (row + 1), f = d[s];
      for (let i = 0; i < row; i++) {
        const a = i >= n ? cur[i - n] : 0, b = up[i], c = i >= n ? up[i - n] : 0;
        let p = 0;
        if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
        else if (f === 4) { const e = a + b - c, pa = Math.abs(e - a), pb = Math.abs(e - b), pc = Math.abs(e - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        cur[i] = d[s + 1 + i] + p;
      }
      for (let x = 0; x < w; x++) out[y * w + x] = cur[x * n] * 256 + cur[x * n + 1] + cur[x * n + 2] / 256 - 32768;
      [up, cur] = [cur, up];
    }
    return out;
  }

  const cubic = t => [-0.5 * t + t * t - 0.5 * t ** 3, 1 - 2.5 * t * t + 1.5 * t ** 3, 0.5 * t + 2 * t * t - 1.5 * t ** 3, -0.5 * t * t + 0.5 * t ** 3];
  class Grid { // a rectangle of the world, in pixels of zoom z
    constructor(z, x0, y0, w, h, data) { Object.assign(this, { z, x0, y0, w, h, data }); }
    cell(x, y) { return this.data[Math.max(0, Math.min(this.h - 1, y)) * this.w + Math.max(0, Math.min(this.w - 1, x))]; }
    height(X, Y) { // smooth
      const x = X - this.x0 - 0.5, y = Y - this.y0 - 0.5, i = Math.floor(x), j = Math.floor(y), wx = cubic(x - i), wy = cubic(y - j);
      let s = 0;
      for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) s += wx[a] * wy[b] * this.cell(i - 1 + a, j - 1 + b);
      return s;
    }
    at(lat, lon) { return this.height(px(lon, this.z), py(lat, this.z)); }
  }

  async function get(url) {
    for (let k = 0; ; k++) {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw Object.assign(new Error(`mapový server vrátil chybu ${r.status}`), { refused: r.status < 500 });
        return r;
      } catch (e) { if (k || e.refused) throw e; await new Promise(f => setTimeout(f, 600)); }
    }
  }
  async function pool(jobs, n, work) {
    let i = 0;
    await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) await work(jobs[i++]); }));
  }
  const tiles = (x0, y0, x1, y1) => {
    const out = [];
    for (let y = Math.floor(y0 / SIZE); y * SIZE < y1; y++) for (let x = Math.floor(x0 / SIZE); x * SIZE < x1; x++) out.push([x, y]);
    return out;
  };

  // box in degrees
  async function heights(box, progress) {
    let z = 13;
    while (z > 4 && Math.max(px(box.e, z) - px(box.w, z), py(box.s, z) - py(box.n, z)) > 1300) z--;
    const x0 = Math.floor(px(box.w, z)), x1 = Math.ceil(px(box.e, z)), y0 = Math.floor(py(box.n, z)), y1 = Math.ceil(py(box.s, z));
    const w = x1 - x0, h = y1 - y0, data = new Float32Array(w * h), jobs = tiles(x0, y0, x1, y1);
    let done = 0;
    await pool(jobs, 6, async ([tx, ty]) => {
      const b = await decode(await (await get(HEIGHTS(z, tx, ty))).arrayBuffer());
      const ax = Math.max(x0, tx * SIZE), ex = Math.min(x1, (tx + 1) * SIZE), ay = Math.max(y0, ty * SIZE), ey = Math.min(y1, (ty + 1) * SIZE);
      for (let y = ay; y < ey; y++) { const s = (y - ty * SIZE) * SIZE + ax - tx * SIZE; data.set(b.subarray(s, s + ex - ax), (y - y0) * w + ax - x0); }
      progress && progress(++done / jobs.length);
    });
    return new Grid(z, x0, y0, w, h, data);
  }

  // The map picture for exactly the grid's rectangle, as a canvas.
  async function picture(style, grid, progress) {
    const S = STYLES[style];
    let z = S.top;
    const k = () => 2 ** (z - grid.z);
    while (Math.max(grid.w, grid.h) * k() > S.side) z--;
    const x0 = grid.x0 * k(), y0 = grid.y0 * k(), W = grid.w * k(), H = grid.h * k();
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(W), height: Math.round(H) }), c = canvas.getContext('2d');
    const jobs = tiles(x0, y0, x0 + W, y0 + H);
    let done = 0, missing = 0;
    await pool(jobs, 6, async ([x, y]) => {
      if (missing > 5 && missing === done) return; // nothing is arriving: give up early
      try {
        const bmp = await createImageBitmap(await (await get(S.url(z, x, y))).blob());
        c.drawImage(bmp, x * SIZE - x0, y * SIZE - y0, SIZE, SIZE); bmp.close();
      } catch { missing++; }
      progress && progress(++done / jobs.length);
    });
    if (missing > jobs.length * 0.2 || missing === done) throw new Error(S.failed);
    return canvas;
  }

  async function names(box) {
    const area = `SERVICE wikibase:box { ?i wdt:P625 ?c . bd:serviceParam wikibase:cornerSouthWest "Point(${box.w} ${box.s})"^^geo:wktLiteral . bd:serviceParam wikibase:cornerNorthEast "Point(${box.e} ${box.n})"^^geo:wktLiteral . }`;
    const ask = async (kind, what, few) => {
      const q = `SELECT ?c ?v ?l ?n ?en WHERE { hint:Query hint:optimizer "None" . ${area} ${what} ?i wikibase:sitelinks ?l . FILTER(?l>=${few}) OPTIONAL { ?i rdfs:label ?cs . FILTER(lang(?cs)="cs") } OPTIONAL { ?i rdfs:label ?en . FILTER(lang(?en)="en") } BIND(COALESCE(?cs, ?en) AS ?n) FILTER(BOUND(?n)) } ORDER BY DESC(?l) LIMIT 500`;
      const r = await get('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q));
      return (await r.json()).results.bindings.map(b => {
        const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.c.value);
        return m && { kind, lon: +m[1], lat: +m[2], value: Math.round(+b.v.value), rank: +b.l.value, name: b.n.value, en: b.en ? b.en.value : '' };
      }).filter(Boolean);
    };
    const all = await Promise.allSettled([
      ask('p', '?i wdt:P31 wd:Q8502 ; wdt:P2044 ?v .', 1),
      ask('t', '?i wdt:P1082 ?v . FILTER(?v>=100) FILTER NOT EXISTS { ?i wdt:P300 [] }', 1)]);
    const seen = new Set();
    return all.flatMap(a => a.status === 'fulfilled' ? a.value : []).filter(n => {
      const k = n.kind + n.name;
      if (seen.has(k) || /\b(district|region|county|canton|province|arrondissement|voivodeship|municipality|division|tehsil|taluk|department|community|metropolitan|okres|kraj|obec|provincie|departement|region|distrikt)\b/i.test(n.name + ' | ' + n.en)) return false;
      return seen.add(k);
    });
  }

  root.Terrain = { heights, picture, names, decode, px, py, metresPerPixel, STYLES };
  if (typeof module === 'object') module.exports = root.Terrain;
})(typeof self !== 'undefined' ? self : globalThis);
