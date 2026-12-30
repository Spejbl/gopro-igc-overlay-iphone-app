// Draws the flight instruments. The preview and the export call the same function,
// so what you see is what is burned in. Everything scales from the short side of the frame.
(function (root) {
  const FONT = '"Barlow Semi Condensed", "Avenir Next Condensed", "Roboto Condensed", system-ui, sans-serif';
  const LIFT = '#c6f24e', SINK = '#ff7a59', ACCENT = '#ffffff';
  const UNITS = {
    metric: { alt: [1, 'm'], speed: [3.6, 'km/h'], climb: [1, 'm/s', 1], full: 5 },
    imperial: { alt: [3.28084, 'ft'], speed: [2.23694, 'mph'], climb: [196.85, 'ft/min', 0], full: 5 },
  };
  const POINTS = ['S', 'SV', 'V', 'JV', 'J', 'JZ', 'Z', 'SZ'];
  const DEFAULTS = { altitude: true, climb: true, speed: true, glide: true, map: true, profile: true, clock: true,
    units: 'metric', altSource: 'gps', size: 1 };

  const group = n => String(Math.round(n)).replace(/^-/, '\u2212').replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009');
  const signed = (n, d) => { const r = +n.toFixed(d); return (r > 0 ? '+' : r < 0 ? '\u2212' : '') + (d ? dec(Math.abs(r), d) : group(Math.abs(r))); };
  const dec = (n, d) => n.toFixed(d).replace('.', ',');
  const two = n => String(n).padStart(2, '0');
  const hms = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 3600) + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60); };
  const canvas = (w, h) => {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(Math.ceil(w), Math.ceil(h));
    const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c;
  };

  class Hud {
    constructor(track, options) {
      this.track = track;
      this.o = { ...DEFAULTS, ...options };
      const step = Math.max(1, Math.floor(track.n / 1200));
      this.idx = [];
      for (let i = 0; i < track.n; i += step) this.idx.push(i);
      if (this.idx[this.idx.length - 1] !== track.n - 1) this.idx.push(track.n - 1);
      this.key = '';
    }

    text(c, s, x, y, size, weight, colour, align) {
      c.font = `${weight} ${size}px ${FONT}`;
      c.textAlign = align || 'left';
      c.textBaseline = 'alphabetic';
      c.lineJoin = 'round';
      c.lineWidth = Math.max(1, size * 0.11);
      c.strokeStyle = 'rgba(6,18,24,.5)';
      c.strokeText(s, x, y);
      c.fillStyle = colour || '#fff';
      c.fillText(s, x, y);
      return c.measureText(s).width;
    }

    // Size and place of the map and the altitude profile for this frame size, drawn once.
    prepare(W, H) {
      const key = W + 'x' + H;
      if (key === this.key) return;
      this.key = key;
      const o = this.o, T = this.track, u = Math.min(W, H) / 1080 * o.size, pad = 50 * u;
      this.u = u; this.pad = pad;

      const base = canvas(W, H), b = base.getContext('2d');
      const shade = (y0, y1, a) => {
        const g = b.createLinearGradient(0, y0, 0, y1);
        g.addColorStop(0, `rgba(6,18,24,${a})`); g.addColorStop(1, 'rgba(6,18,24,0)');
        b.fillStyle = g; b.fillRect(0, Math.min(y0, y1), W, Math.abs(y1 - y0));
      };
      if (o.altitude || o.climb || o.speed || o.glide || o.profile) shade(H, H - 480 * u, 0.55);
      if (o.clock || o.map) shade(0, 300 * u, 0.3);

      if (o.map) {
        const S = 330 * u;
        const xs = this.idx.map(i => T.x[i]), ys = this.idx.map(i => T.y[i]);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        const k = S / Math.max(x1 - x0, y1 - y0, 200);
        const w = (x1 - x0) * k, left = W - pad - 12 * u - w, top = pad + 12 * u;
        this.map = { x: v => left + (v - x0) * k, y: v => top + (y1 - v) * k };
        b.lineJoin = b.lineCap = 'round';
        const path = () => { b.beginPath(); this.idx.forEach((i, n) => b[n ? 'lineTo' : 'moveTo'](this.map.x(T.x[i]), this.map.y(T.y[i]))); };
        path(); b.strokeStyle = 'rgba(6,18,24,.35)'; b.lineWidth = 9 * u; b.stroke();
        path(); b.strokeStyle = 'rgba(255,255,255,.5)'; b.lineWidth = 3.5 * u; b.stroke();
        this.trail = canvas(W, H);
        this.trailAt = 0;
      }

      if (o.profile) {
        const alts = o.altSource === 'baro' ? T.altBaro : T.altGps;
        const hs = this.idx.map(i => alts[i]);
        const lo = Math.min(...hs), hi = Math.max(...hs, lo + 50);
        const h = 104 * u, bottom = H - pad, left = pad, w = W - 2 * pad;
        const X = t => left + (t - T.start) / (T.end - T.start) * w;
        const Y = a => bottom - 10 * u - (a - lo) / (hi - lo) * (h - 10 * u);
        const area = new Path2D();
        area.moveTo(left, bottom);
        this.idx.forEach((i, n) => area.lineTo(X(T.t[i]), Y(hs[n])));
        area.lineTo(left + w, bottom); area.closePath();
        b.fillStyle = 'rgba(255,255,255,.3)'; b.fill(area);
        this.prof = { X, Y, area, left, top: bottom - h, bottom, h };
      }
      this.base = base;
    }

    grow(i) { // extends the flown part of the map, coloured by climb
      const T = this.track, m = this.map, c = this.trail.getContext('2d');
      const step = this.idx[1] - this.idx[0];
      if (i < this.trailAt) { c.clearRect(0, 0, this.trail.width, this.trail.height); this.trailAt = 0; }
      c.lineWidth = 6.5 * this.u; c.lineCap = 'round';
      for (let a = this.trailAt; a + step <= i; a += step) {
        const z = T.vz[a];
        c.strokeStyle = z > 0.3 ? LIFT : z < -0.3 ? SINK : ACCENT;
        c.beginPath(); c.moveTo(m.x(T.x[a]), m.y(T.y[a])); c.lineTo(m.x(T.x[a + step]), m.y(T.y[a + step])); c.stroke();
        this.trailAt = a + step;
      }
    }

    // How much of the frame the figures take at the bottom, and where they are, so a map can keep clear.
    room(W, H) {
      const o = this.o, u = Math.min(W, H) / 1080 * o.size, pad = 50 * u, tall = W < H * 1.25;
      const base = pad + (o.profile ? 150 * u : 0), rows = (o.altitude ? 1 : 0) + (o.speed ? 1 : 0);
      const left = rows ? base + (tall ? rows : 1) * 190 * u : 0, right = o.climb ? base + 330 * u : o.glide ? base + 60 * u : 0;
      const boxes = [];
      if (o.profile) boxes.push([0, H - base, W, H]);
      if (left) boxes.push([0, H - left, pad + (tall || rows < 2 ? 440 : 860) * u, H]);
      if (right) boxes.push([W - pad - 430 * u, H - right, W, H]);
      if (o.clock) boxes.push([0, 0, pad + 340 * u, pad + 115 * u]);
      return { bottom: Math.max(left, o.climb ? base + 190 * u : right, o.profile ? base : 0), boxes };
    }

    // Returns false, drawing nothing, when the track has no data for this moment.
    // `ground` is the height above ground, where it is known: shown in place of the height above take-off.
    draw(c, W, H, t, ground) {
      const T = this.track, o = this.o;
      if (t < T.start - 2000 || t > T.end + 2000) return false;
      this.prepare(W, H);
      const u = this.u, pad = this.pad, U = UNITS[o.units];
      const s = T.at(t, o.altSource);
      const q = T.at(Math.floor(t / 250) * 250, o.altSource); // figures change 4 times a second, to stay readable
      c.save();
      c.drawImage(this.base, 0, 0);

      if (o.clock) {
        const d = new Date(t);
        this.text(c, `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`, pad, pad + 50 * u, 62 * u, 600);
        this.text(c, `${hms(q.airtime)} ve vzduchu`, pad, pad + 98 * u, 34 * u, 500);
      }

      if (o.map) {
        this.grow(s.i);
        c.drawImage(this.trail, 0, 0);
        const x = this.map.x(s.x), y = this.map.y(s.y), r = 17 * u;
        c.save(); c.translate(x, y);
        c.fillStyle = '#fff'; c.strokeStyle = '#06121a'; c.lineWidth = 4 * u; c.lineJoin = 'round';
        c.beginPath();
        if (s.heading === null) c.arc(0, 0, r * 0.7, 0, 7);
        else { c.rotate(s.heading * Math.PI / 180); c.moveTo(0, -r * 1.25); c.lineTo(r * 0.9, r); c.lineTo(0, r * 0.45); c.lineTo(-r * 0.9, r); }
        c.closePath(); c.stroke(); c.fill(); c.restore();
      }

      let floor = H - pad;
      if (o.profile) {
        const p = this.prof, x = p.X(Math.min(T.end, Math.max(T.start, t)));
        c.save();
        c.beginPath(); c.rect(p.left, p.top - 8 * u, x - p.left, p.h + 8 * u); c.clip();
        c.fillStyle = 'rgba(255,255,255,.9)'; c.fill(p.area);
        c.restore();
        c.beginPath(); c.arc(x, p.Y(s.alt), 11 * u, 0, 7);
        c.fillStyle = '#fff'; c.strokeStyle = '#06121a'; c.lineWidth = 4 * u; c.stroke(); c.fill();
        floor = p.top - 46 * u;
      }

      const tall = W < H * 1.25;
      let x = pad, y = floor;
      if (o.altitude) {
        this.text(c, ground == null ? `${signed(q.aboveTakeoff * U.alt[0], 0)} ${U.alt[1]} od startu` : `${group(ground * U.alt[0])} ${U.alt[1]} nad terénem`, x, y, 34 * u, 500);
        const w = this.text(c, group(q.alt * U.alt[0]), x, y - 48 * u, 124 * u, 700);
        this.text(c, U.alt[1], x + w + 14 * u, y - 48 * u, 46 * u, 600);
        if (tall) y -= 190 * u; else x += 430 * u * (o.units === 'imperial' ? 1.12 : 1);
      }
      if (o.speed) {
        const h = q.heading;
        this.text(c, h === null ? 'Bez směru' : `${POINTS[Math.round(h / 45) % 8]} ${Math.round(h) % 360}\u00b0`, x, y, 34 * u, 500);
        const w = this.text(c, group(q.speed * U.speed[0]), x, y - 48 * u, 124 * u, 700);
        this.text(c, U.speed[1], x + w + 14 * u, y - 48 * u, 46 * u, 600);
      }

      let right = W - pad;
      if (o.climb) {
        const h = 320 * u, w = 22 * u, mid = floor - h / 2 + 8 * u;
        const f = Math.max(-1, Math.min(1, s.climb / U.full));
        c.fillStyle = 'rgba(6,18,24,.45)'; c.fillRect(right - w - 4 * u, mid - h / 2 - 4 * u, w + 8 * u, h + 8 * u);
        c.fillStyle = 'rgba(255,255,255,.28)'; c.fillRect(right - w, mid - h / 2, w, h);
        c.fillStyle = f >= 0 ? LIFT : SINK; c.fillRect(right - w, f >= 0 ? mid - f * h / 2 : mid, w, Math.abs(f) * h / 2);
        c.fillStyle = '#fff'; c.fillRect(right - w - 10 * u, mid - 2 * u, w + 10 * u, 4 * u);
        right -= w + 34 * u;
        const v = q.climb * U.climb[0];
        c.font = `600 ${46 * u}px ${FONT}`;
        const uw = c.measureText(U.climb[1]).width;
        this.text(c, U.climb[1], right, floor - 48 * u, 46 * u, 600, '#fff', 'right');
        this.text(c, signed(v, U.climb[2]), right - uw - 14 * u, floor - 48 * u, 124 * u, 700, q.climb > 0.1 ? LIFT : q.climb < -0.1 ? SINK : '#fff', 'right');
      }
      if (o.glide) this.text(c, q.glide === null ? 'Klouzavost \u2013' : `Klouzavost ${dec(q.glide, 1)}`, right, floor, 34 * u, 500, '#fff', 'right');
      c.restore();
      return true;
    }
  }

  root.Hud = { Hud, DEFAULTS, UNITS, FONT, group, dec, hms, two };
})(self);
