// IGC flight log: parsing, and the values derived from it (speed, climb, heading, glide).
// Times are UTC milliseconds. Altitudes are metres, speeds m/s, headings degrees.
(function (root) {
  const RAD = Math.PI / 180;

  function dist(aLat, aLon, bLat, bLon) {
    const dLat = (bLat - aLat) * RAD, dLon = (bLon - aLon) * RAD;
    const h = Math.sin(dLat / 2) ** 2 +
      Math.cos(aLat * RAD) * Math.cos(bLat * RAD) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function headerDate(line) {
    // HFDTE280926 and HFDTEDATE:280926,01
    const m = /^H[FOP]DTE(?:DATE)?\s*:?\s*(\d{2})(\d{2})(\d{2})/i.exec(line);
    if (!m) return null;
    const yy = +m[3];
    const t = Date.UTC(yy >= 80 ? 1900 + yy : 2000 + yy, +m[2] - 1, +m[1]);
    return Number.isNaN(t) ? null : t;
  }

  function headerText(line, code) {
    const m = new RegExp('^H[FOP]' + code + '[^:]*:(.*)$', 'i').exec(line);
    const v = m && m[1].trim();
    return v || null;
  }

  function parse(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
    let day = null, dayAdd = 0, lastSec = null, tds = null;
    let pilot = null, glider = null;
    const raw = [];
    for (const line of lines) {
      const c = line[0];
      if (c === 'H') {
        const d = headerDate(line);
        if (d !== null && day === null) day = d;
        pilot = pilot || headerText(line, 'PLT');
        glider = glider || headerText(line, 'GTY');
      } else if (c === 'I') {
        const n = +line.slice(1, 3);
        for (let i = 0; i < n; i++) {
          const f = line.slice(3 + i * 7, 10 + i * 7);
          if (f.slice(4) === 'TDS') tds = [+f.slice(0, 2) - 1, +f.slice(2, 4)];
        }
      } else if (c === 'B') {
        const m = /^B(\d{2})(\d{2})(\d{2})(\d{2})(\d{5})([NS])(\d{3})(\d{5})([EW])([AV])([-\d]\d{4})([-\d]\d{4})/.exec(line);
        if (!m) continue;
        let sec = +m[1] * 3600 + +m[2] * 60 + +m[3];
        if (sec >= 86400) continue;
        if (tds) {
          const f = line.slice(tds[0], tds[1]);
          if (/^\d+$/.test(f)) sec += +f / 10 ** f.length;
        }
        // The date header covers the first fix only: a flight past midnight UTC wraps round.
        if (lastSec !== null && sec < lastSec - 43200) dayAdd += 86400;
        const lat = (+m[4] + +m[5] / 60000) * (m[6] === 'S' ? -1 : 1);
        const lon = (+m[7] + +m[8] / 60000) * (m[9] === 'W' ? -1 : 1);
        if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) continue;
        lastSec = sec;
        raw.push({ s: sec + dayAdd, lat, lon, pAlt: +m[11], gAlt: +m[12], valid: m[10] === 'A' });
      }
    }
    if (!raw.length) throw new Error('V souboru nejsou žádné body letu. Je to opravdu IGC záznam?');
    if (day === null) throw new Error('V IGC souboru chybí datum, takže ho nejde spárovat s videem.');

    // Drop repeated and backwards timestamps, and positions no aircraft here could reach.
    const fixes = [];
    let rejected = 0;
    for (const f of raw) {
      f.t = day + f.s * 1000;
      const p = fixes[fixes.length - 1];
      if (p) {
        const dt = (f.t - p.t) / 1000;
        if (dt <= 0) continue;
        if (dist(p.lat, p.lon, f.lat, f.lon) / dt > 150 && rejected < 10) { rejected++; continue; }
      }
      rejected = 0;
      fixes.push(f);
    }
    if (fixes.length < 2) throw new Error('V IGC souboru je jen jeden použitelný bod.');
    return new Track(fixes, { pilot, glider });
  }

  // Least-squares slope and mid value of ys against time, over the fixes within `half` seconds of i.
  function slope(ts, ys, i, half) {
    let a = i, b = i;
    while (a > 0 && ts[i] - ts[a - 1] <= half * 1000) a--;
    while (b < ts.length - 1 && ts[b + 1] - ts[i] <= half * 1000) b++;
    if (a === i && a > 0) a--;
    if (b === i && b < ts.length - 1) b++;
    let n = 0, st = 0, sy = 0, stt = 0, sty = 0;
    for (let k = a; k <= b; k++) {
      const t = (ts[k] - ts[i]) / 1000, y = ys[k];
      n++; st += t; sy += y; stt += t * t; sty += t * y;
    }
    const d = n * stt - st * st;
    return d > 0 ? (n * sty - st * sy) / d : 0;
  }

  class Track {
    constructor(fixes, meta) {
      this.meta = meta;
      this.n = fixes.length;
      this.t = fixes.map(f => f.t);
      this.lat = fixes.map(f => f.lat);
      this.lon = fixes.map(f => f.lon);
      const some = k => fixes.filter(f => f[k] !== 0).length > this.n / 2;
      this.hasPressure = some('pAlt');
      this.hasGps = some('gAlt');
      const p = fixes.map(f => f.pAlt), g = fixes.map(f => f.gAlt);
      this.altGps = this.hasGps ? g : p;
      this.altBaro = this.hasPressure ? p : g;
      this.start = this.t[0];
      this.end = this.t[this.n - 1];

      const lat0 = this.lat[0], kx = Math.cos(lat0 * RAD) * 111195, ky = 111195;
      this.x = this.lon.map(v => (v - this.lon[0]) * kx);
      this.y = this.lat.map(v => (v - lat0) * ky);
      this.vx = []; this.vy = []; this.vz = [];
      for (let i = 0; i < this.n; i++) {
        this.vx.push(slope(this.t, this.x, i, 2));
        this.vy.push(slope(this.t, this.y, i, 2));
        this.vz.push(slope(this.t, this.altBaro, i, 2));
      }
      this.findFlight();
      this.dist = [0];
      for (let i = 1; i < this.n; i++) {
        this.dist.push(this.dist[i - 1] + dist(this.lat[i - 1], this.lon[i - 1], this.lat[i], this.lon[i]));
      }
    }

    // Take-off is the start of the first 20 s spent moving, landing the end of the last.
    findFlight() {
      const moving = i => Math.hypot(this.vx[i], this.vy[i]) > 4 || Math.abs(this.vz[i]) > 1.2;
      let first = -1, last = -1, run = -1;
      for (let i = 0; i < this.n; i++) {
        if (!moving(i)) { run = -1; continue; }
        if (run < 0) run = i;
        if (this.t[i] - this.t[run] >= 20000) { if (first < 0) first = run; last = i; }
      }
      this.takeoff = first < 0 ? 0 : first;
      this.landing = last < 0 ? this.n - 1 : last;
    }

    index(t) {
      let a = 0, b = this.n - 1;
      if (t <= this.t[0]) return 0;
      if (t >= this.t[b]) return b;
      while (b - a > 1) { const m = (a + b) >> 1; if (this.t[m] <= t) a = m; else b = m; }
      return a;
    }

    at(t, altSource) {
      const inside = t >= this.start && t <= this.end;
      const i = this.index(t), j = Math.min(i + 1, this.n - 1);
      const gap = this.t[j] - this.t[i];
      const f = gap > 0 ? Math.min(1, Math.max(0, (t - this.t[i]) / gap)) : 0;
      const mix = a => a[i] + (a[j] - a[i]) * f;
      const vx = mix(this.vx), vy = mix(this.vy), vz = mix(this.vz);
      const alts = altSource === 'baro' ? this.altBaro : this.altGps;
      const speed = Math.hypot(vx, vy);
      const alt = mix(alts);
      const lat = mix(this.lat), lon = mix(this.lon);
      return {
        t, inside, i, f, lat, lon, alt, speed, climb: vz,
        x: mix(this.x), y: mix(this.y),
        heading: speed > 0.8 ? (Math.atan2(vx, vy) / RAD + 360) % 360 : null,
        glide: this.glide(t),
        aboveTakeoff: alt - alts[this.takeoff],
        flown: mix(this.dist) - this.dist[this.takeoff],
        fromTakeoff: dist(this.lat[this.takeoff], this.lon[this.takeoff], lat, lon),
        airtime: Math.min(this.t[this.landing], Math.max(this.t[this.takeoff], t)) - this.t[this.takeoff],
      };
    }

    // Ground glide ratio over the last 10 s; null while climbing or level.
    glide(t) {
      const a = this.index(t - 10000), b = this.index(t);
      const dt = (this.t[b] - this.t[a]) / 1000;
      if (dt <= 0) return null;
      const run = Math.hypot(this.x[b] - this.x[a], this.y[b] - this.y[a]);
      const drop = this.altBaro[a] - this.altBaro[b];
      if (drop / dt < 0.2) return null;
      const r = run / drop;
      return r < 60 ? r : null;
    }
  }

  root.IGC = { parse, dist, Track };
  if (typeof module === 'object') module.exports = root.IGC;
})(typeof self !== 'undefined' ? self : globalThis);
