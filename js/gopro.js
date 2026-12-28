// GoPro MP4: finds the telemetry (GPMF) track and reads the GPS samples and UTC time from it.
// Reads only the index and the telemetry samples, so a 4 GB file costs a few MB.
(function (root) {
  const EPOCH_1904 = 2082844800;
  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

  const read = async (file, a, b) => new DataView(await file.slice(a, b).arrayBuffer());
  const cc = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  const u64 = (v, o) => v.getUint32(o) * 4294967296 + v.getUint32(o + 4);

  function boxes(v, from, to, out) {
    let o = from;
    while (o + 8 <= to) {
      let size = v.getUint32(o), head = 8;
      const type = cc(v, o + 4);
      if (size === 1) { size = u64(v, o + 8); head = 16; }
      if (size === 0) size = to - o;
      if (size < head || o + size > to) break;
      const b = { type, a: o + head, b: o + size, kids: [] };
      if (CONTAINERS.has(type)) boxes(v, b.a, b.b, b.kids);
      out.push(b);
      o += size;
    }
    return out;
  }

  async function findMoov(file) {
    let o = 0;
    while (o + 8 <= file.size) {
      const v = await read(file, o, Math.min(o + 16, file.size));
      let size = v.getUint32(0);
      if (size === 1 && v.byteLength >= 16) size = u64(v, 8);
      if (size === 0) size = file.size - o;
      if (size < 8) return null;
      if (cc(v, 4) === 'moov') return read(file, o, o + size);
      o += size;
    }
    return null;
  }

  const kid = (b, ...path) => path.reduce((x, p) => x && x.kids.find(k => k.type === p), b);

  function sampleTable(v, trak) {
    const stbl = kid(trak, 'mdia', 'minf', 'stbl'), mdhd = kid(trak, 'mdia', 'mdhd');
    const box = n => kid(stbl, n);
    const scale = v.getUint32(mdhd.a + (v.getUint8(mdhd.a) === 1 ? 20 : 12));
    const sz = box('stsz').a, fixed = v.getUint32(sz + 4), count = v.getUint32(sz + 8);
    const co = box('stco') || box('co64'), wide = co.type === 'co64';
    const chunks = v.getUint32(co.a + 4);
    const sc = box('stsc').a, runs = v.getUint32(sc + 4);
    const tt = box('stts').a, tRuns = v.getUint32(tt + 4);
    const out = [];
    let s = 0;
    for (let r = 0; r < runs && s < count; r++) {
      const first = v.getUint32(sc + 8 + r * 12), per = v.getUint32(sc + 12 + r * 12);
      const next = r + 1 < runs ? v.getUint32(sc + 20 + r * 12) : chunks + 1;
      for (let c = first; c < next && s < count; c++) {
        let off = wide ? u64(v, co.a + 8 + (c - 1) * 8) : v.getUint32(co.a + 8 + (c - 1) * 4);
        for (let k = 0; k < per && s < count; k++, s++) {
          const size = fixed || v.getUint32(sz + 12 + s * 4);
          out.push({ off, size, t: 0, d: 0 });
          off += size;
        }
      }
    }
    let i = 0, t = 0;
    for (let r = 0; r < tRuns; r++) {
      const n = v.getUint32(tt + 8 + r * 8), d = v.getUint32(tt + 12 + r * 8);
      for (let k = 0; k < n && i < out.length; k++, i++) { out[i].t = t / scale; out[i].d = d / scale; t += d; }
    }
    return out;
  }

  const SIZES = { b: 1, B: 1, c: 1, s: 2, S: 2, l: 4, L: 4, f: 4, d: 8, j: 8, J: 8, F: 4, G: 16, U: 16, q: 4, Q: 8 };
  function num(v, o, ty) {
    switch (ty) {
      case 'b': return v.getInt8(o);
      case 'B': return v.getUint8(o);
      case 's': return v.getInt16(o);
      case 'S': return v.getUint16(o);
      case 'l': return v.getInt32(o);
      case 'L': return v.getUint32(o);
      case 'f': return v.getFloat32(o);
      case 'd': return v.getFloat64(o);
      case 'q': return v.getInt32(o) / 65536;
      default: return NaN;
    }
  }

  // GPMF is nested key / type / size / count records padded to 4 bytes.
  function klv(v, from, to, visit) {
    let o = from;
    while (o + 8 <= to) {
      const key = cc(v, o), ty = v.getUint8(o + 4), size = v.getUint8(o + 5), n = v.getUint16(o + 6);
      if (v.getUint32(o) === 0) { o += 4; continue; }
      const a = o + 8, len = size * n;
      if (a + len > to) break;
      visit({ key, type: ty === 0 ? null : String.fromCharCode(ty), size, n, a, b: a + len });
      o = a + ((len + 3) & ~3);
    }
  }

  function numbers(v, r) {
    const w = SIZES[r.type], out = [];
    if (w) for (let o = r.a; o + w <= r.b; o += w) out.push(num(v, o, r.type));
    return out;
  }

  const text = (v, r) => { let s = ''; for (let o = r.a; o < r.b; o++) { const c = v.getUint8(o); if (c) s += String.fromCharCode(c); } return s; };

  function gpsu(s) { // yymmddhhmmss.sss
    const m = /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d(?:\.\d+)?)/.exec(s);
    return m ? Date.UTC(2000 + +m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0) + Math.round(+m[6] * 1000) : null;
  }

  function payload(v, t0, dur, out) {
    const stream = (a, b) => {
      const s = {};
      klv(v, a, b, r => { s[r.key] = r; });
      if (!s.GPS5 && !s.GPS9) return;
      const scal = s.SCAL ? numbers(v, s.SCAL) : [1];
      const div = i => scal[scal.length > 1 ? i : 0] || 1;
      if (s.GPS9) {
        const types = (s.TYPE ? text(v, s.TYPE) : 'lllllllSS').replace(/(.)\[(\d+)\]/g, (_, c, n) => c.repeat(+n));
        const g = s.GPS9;
        for (let k = 0; k < g.n; k++) {
          let o = g.a + k * g.size;
          const c = [...types].map((ty, i) => { const x = num(v, o, ty) / div(i); o += SIZES[ty]; return x; });
          out.gps.push({ t: t0 + dur * k / g.n, lat: c[0], lon: c[1], alt: c[2], speed: c[3],
            utc: Date.UTC(2000, 0, 1) + c[5] * 86400000 + c[6] * 1000, dop: c[7], fix: c[8], own: true });
        }
      } else if (!out.nine) {
        const g = s.GPS5, all = numbers(v, g), w = 5;
        const fix = s.GPSF ? numbers(v, s.GPSF)[0] : 0;
        const dop = s.GPSP ? numbers(v, s.GPSP)[0] / 100 : 99;
        const utc = s.GPSU ? gpsu(text(v, s.GPSU)) : null;
        for (let k = 0; k < g.n; k++) {
          const c = all.slice(k * w, k * w + w).map((x, i) => x / div(i));
          // GPSU stamps the whole one-second payload, so only its first sample carries it.
          out.gps.push({ t: t0 + dur * k / g.n, lat: c[0], lon: c[1], alt: c[2], speed: c[3], utc: k === 0 ? utc : null, dop, fix });
        }
      }
    };
    klv(v, 0, v.byteLength, r => {
      if (r.key !== 'DEVC') return;
      klv(v, r.a, r.b, q => {
        if (q.key === 'DVNM') out.camera = out.camera || text(v, q).trim();
        if (q.key === 'STRM') klv(v, q.a, q.b, z => { if (z.key === 'GPS9') out.nine = true; });
      });
      klv(v, r.a, r.b, q => { if (q.key === 'STRM') stream(q.a, q.b); });
    });
  }

  async function readTelemetry(file) {
    const out = { camera: null, created: null, hasTelemetry: false, gps: [], nine: false };
    const v = await findMoov(file);
    if (!v) return out;
    const moov = boxes(v, 0, v.byteLength, [])[0];
    const mvhd = kid(moov, 'mvhd');
    if (mvhd) {
      const c = v.getUint8(mvhd.a) === 1 ? u64(v, mvhd.a + 4) : v.getUint32(mvhd.a + 4);
      if (c > EPOCH_1904) out.created = (c - EPOCH_1904) * 1000;
    }
    const trak = moov.kids.filter(k => k.type === 'trak').find(t => {
      const stsd = kid(t, 'mdia', 'minf', 'stbl', 'stsd');
      return stsd && stsd.b - stsd.a >= 16 && cc(v, stsd.a + 12) === 'gpmd';
    });
    if (!trak) return out;
    out.hasTelemetry = true;
    for (const s of sampleTable(v, trak)) {
      if (s.size < 8 || s.size > 5e6) continue;
      payload(await read(file, s.off, s.off + s.size), s.t, s.d, out);
    }
    return out;
  }

  root.GoPro = { readTelemetry, payload };
  if (typeof module === 'object') module.exports = root.GoPro;
})(typeof self !== 'undefined' ? self : globalThis);
