// The flight in 3D over real terrain. three.js draws land and track; place names, the glider
// and the compass are drawn on the flat canvas above it, so they stay sharp.
(function (root) {
  const { Terrain } = root, FONT = root.Hud.FONT;
  const LIFT = [0.78, 0.95, 0.3], SINK = [1, 0.42, 0.28], LEVEL = [1, 1, 1];
  const LIBS = ['three-0.147.0.min.js', 'three-extras/OrbitControls.js', 'three-extras/LineSegmentsGeometry.js', 'three-extras/LineGeometry.js', 'three-extras/LineMaterial.js', 'three-extras/LineSegments2.js', 'three-extras/Line2.js'];

  const RECENT = 5 * 60e3; // the part of the trail drawn in full: flight time, not replay time

  // Lets a line end at the glider and thin out behind it, without touching its points.
  function growing(m) {
    Object.assign(m.uniforms, { uHead: { value: -1 }, uOld: { value: 0 }, uDrop: { value: false }, uTip: { value: new root.THREE.Vector3() } });
    m.vertexShader = m.vertexShader
      .replace('void main() {', 'uniform int uHead, uOld; uniform bool uDrop; uniform vec3 uTip;\nvoid main() {\n bool old = gl_InstanceID < uOld; vec3 lineEnd = gl_InstanceID == uHead ? uTip : instanceEnd;')
      .replace('vec4( instanceEnd, 1.0 )', 'vec4( lineEnd, 1.0 )')
      .replace('offset *= linewidth;', 'offset *= linewidth * ( old ? 0.55 : 1.0 );')
      .replace('gl_Position = clip;', 'gl_Position = old && uDrop ? vec4( 2.0, 2.0, 2.0, 1.0 ) : clip;');
  }

  let libs = null;
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/' + src; s.onload = ok; s.onerror = () => no(new Error('The 3D library did not load.')); document.head.append(s); });
  const ready = () => libs || (libs = LIBS.reduce((p, l) => p.then(() => script(l)), Promise.resolve()).catch(e => { libs = null; throw e; }));

  // Colours from the lowest to the highest ground of the area shown, so low hills read as well as the Alps.
  const RAMP = [[0, 122, 166, 112], [0.2, 164, 190, 122], [0.42, 218, 210, 148], [0.64, 204, 168, 118], [0.84, 172, 142, 122], [1, 238, 234, 230]];
  function tint(f) {
    let i = 1; while (i < RAMP.length - 1 && RAMP[i][0] < f) i++;
    const a = RAMP[i - 1], b = RAMP[i], k = Math.max(0, Math.min(1, (f - a[0]) / (b[0] - a[0])));
    return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
  }

  class View3D {
    constructor(canvas) {
      const T = root.THREE;
      this.r = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
      this.r.setClearColor(0x0b3b45);
      this.scene = new T.Scene();
      this.cam = new T.PerspectiveCamera(42, 1, 10, 1e6);
      this.ctl = new T.OrbitControls(this.cam, canvas);
      Object.assign(this.ctl, { enableDamping: true, dampingFactor: 0.12, maxPolarAngle: 1.5, screenSpacePanning: false, zoomSpeed: 1.1 });
      this.ctl.addEventListener('change', () => { this.moved = true; });
      this.follow = false; this.time = 0; this.trail = 'flown'; this.dirty = true; this.moved = true; this.labels = []; this.shown = [];
      this.inset = 0; this.blocked = [];
      canvas.addEventListener('webglcontextlost', e => e.preventDefault());
      canvas.addEventListener('webglcontextrestored', () => { this.moved = true; });
    }

    clear() {
      for (const o of [...this.scene.children]) { this.scene.remove(o); o.geometry?.dispose(); for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); } }
      this.lines = []; this.block = null; this.seg = null;
    }

    async load(track, style, progress) {
      const id = this.loading = (this.loading || 0) + 1;
      const w = Math.min(...track.lon), e = Math.max(...track.lon), s = Math.min(...track.lat), n = Math.max(...track.lat);
      const mid = (s + n) / 2, kLat = 1 / 111195, kLon = kLat / Math.cos(mid * Math.PI / 180);
      const half = Math.max((e - w) / kLon, (n - s) / kLat) / 2, m = half + Math.max(3500, half * 0.35);
      const cLon = (w + e) / 2;
      const box = { w: cLon - m * kLon, e: cLon + m * kLon, s: mid - m * kLat, n: mid + m * kLat };
      let why = '';
      const land = await Terrain.heights(box, progress).catch(e => { why = e.message; return null; });
      if (id !== this.loading) return null;
      this.clear();
      this.track = track; this.land = land; this.style = null;
      const z = this.z = land ? land.z : 12;
      this.mpp = Terrain.metresPerPixel(mid, z);
      this.cx = Terrain.px(cLon, z); this.cy = Terrain.py(mid, z);
      this.radius = m;
      this.labels = [];
      if (land) this.buildLand(land); else this.buildPlain();
      this.buildTrack();
      this.home();
      if (land) Terrain.names(box).then(n => { if (id === this.loading) { this.labels = n; this.moved = true; } });
      return { land: !!land, why };
    }

    // Puts a map picture on the land. Resolves false if another choice overtook this one.
    async setStyle(style, progress) {
      if (!this.land || style === this.style) return true;
      const id = this.dressing = (this.dressing || 0) + 1, T = root.THREE, land = this.land;
      let tex;
      if (style === 'relief') tex = this.relief(land);
      else {
        const pic = await Terrain.picture(style, land, progress);
        if (id !== this.dressing || land !== this.land) return false;
        tex = new T.CanvasTexture(pic); tex.flipY = false;
      }
      this.skin.map?.dispose(); this.skin.map = this.smooth(tex); this.skin.needsUpdate = true;
      const dark = style === 'satellite';
      this.lift.value = dark ? 0.66 : 1;
      this.trace.color.set(dark ? 0xffffff : 0x10242b); this.trace.opacity = dark ? 0.6 : 0.45;
      this.style = style; this.named = Terrain.STYLES[style].names; this.moved = true;
      return true;
    }

    X(lon) { return (Terrain.px(lon, this.z) - this.cx) * this.mpp; }
    Z(lat) { return (Terrain.py(lat, this.z) - this.cy) * this.mpp; }
    ground(lat, lon) { return this.land ? this.land.at(lat, lon) : this.floor; }
    groundXZ(x, z) { return this.land ? this.land.height(x / this.mpp + this.cx, z / this.mpp + this.cy) : this.floor; }

    smooth(tex) {
      const T = root.THREE;
      return Object.assign(tex, { magFilter: T.LinearFilter, minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: Math.min(8, this.r.capabilities.getMaxAnisotropy()), needsUpdate: true });
    }

    relief(g) {
      const T = root.THREE, { w, h } = g, mpp = this.mpp, W = w * mpp, H = h * mpp;
      // Picture: height tint, light from the north-west, contour lines.
      const k = Math.min(4, 1700 / Math.max(w, h)), tw = Math.round(w * k), th = Math.round(h * k);
      const hs = new Float32Array(tw * th);
      for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) { const v = g.height(g.x0 + (i + 0.5) / k, g.y0 + (j + 0.5) / k); hs[j * tw + i] = v; }
      const sorted = Float32Array.from({ length: 4000 }, (_, i) => hs[Math.floor(i * hs.length / 4000)]).sort();
      const low = sorted[40], range = Math.max(250, sorted[3960] - low);
      const gap = [10, 20, 50, 100, 200, 500].find(s => s >= Math.max(range / 28, Math.max(W, H) / 900)) || 500; // contour step
      const cell = mpp / k, rgba = new Uint8Array(tw * th * 4);
      for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) {
        const p = j * tw + i, v = hs[p];
        const dx = (hs[j * tw + Math.min(tw - 1, i + 1)] - hs[j * tw + Math.max(0, i - 1)]) / (2 * cell);
        const dy = (hs[Math.min(th - 1, j + 1) * tw + i] - hs[Math.max(0, j - 1) * tw + i]) / (2 * cell);
        const q = Math.max(1.5, Math.min(2.6, 3200 / (range + 700))), len = Math.hypot(dx * q, dy * q, 1);
        const light = (dx * q * 0.55 + dy * q * 0.45 + 0.72) / len;
        const steep = Math.max(0, Math.min(1, (Math.hypot(dx, dy) - 0.65) / 0.5));
        let c = tint((v - low) / range);
        c = [c[0] + (148 - c[0]) * steep * 0.75, c[1] + (143 - c[1]) * steep * 0.75, c[2] + (138 - c[2]) * steep * 0.75];
        let s = 0.42 + 0.8 * Math.max(0, light);
        const slope = Math.hypot(dx, dy) * cell; // metres of height per texel
        for (const [step, dark] of [[gap, 0.26], [gap * 5, 0.34]]) {
          const d = Math.abs(v / step - Math.round(v / step)) * step;
          if (slope > gap / 250) s *= 1 - dark * Math.max(0, 1 - d / Math.max(slope * 0.75, 0.5)) * Math.min(1, step / (slope * 3.5));
        }
        rgba[p * 4] = Math.min(255, c[0] * s); rgba[p * 4 + 1] = Math.min(255, c[1] * s); rgba[p * 4 + 2] = Math.min(255, c[2] * s * 1.02); rgba[p * 4 + 3] = 255;
      }
      return new T.DataTexture(rgba, tw, th, T.RGBAFormat);
    }

    buildLand(g) {
      const T = root.THREE, { w, h } = g, mpp = this.mpp;
      const x0 = (g.x0 - this.cx) * mpp, z0 = (g.y0 - this.cy) * mpp, W = w * mpp, H = h * mpp;
      let lo = Infinity;
      for (const v of g.data) if (v < lo) lo = v;
      const n = Math.max(2, Math.min(480, Math.max(w, h) * 2)), nx = Math.max(2, Math.round(n * w / Math.max(w, h))), ny = Math.max(2, Math.round(n * h / Math.max(w, h)));
      const pos = new Float32Array((nx + 1) * (ny + 1) * 3), uv = new Float32Array((nx + 1) * (ny + 1) * 2), idx = new Uint32Array(nx * ny * 6);
      for (let j = 0, p = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, p++) {
        pos[p * 3] = x0 + W * i / nx; pos[p * 3 + 1] = g.height(g.x0 + w * i / nx, g.y0 + h * j / ny); pos[p * 3 + 2] = z0 + H * j / ny;
        uv[p * 2] = i / nx; uv[p * 2 + 1] = j / ny;
      }
      for (let j = 0, q = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + nx + 1; idx.set([a, b, a + 1, a + 1, b, b + 1], q); q += 6; }
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('uv', new T.BufferAttribute(uv, 2)); geo.setIndex(new T.BufferAttribute(idx, 1));
      this.skin = new T.MeshBasicMaterial({ map: this.smooth(this.relief(g)) });
      this.lift = { value: 1 }; // brightens the satellite picture, which is dark by nature
      this.skin.onBeforeCompile = s => {
        s.uniforms.lift = this.lift;
        s.fragmentShader = 'uniform float lift;\n' + s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb = pow(diffuseColor.rgb, vec3(lift));');
      };
      this.style = 'relief'; this.named = true;
      this.scene.add(new T.Mesh(geo, this.skin));

      // Cut sides, so the land reads as a block and not a sheet.
      const base = lo - Math.max(300, this.radius * 0.05), side = [];
      const V = (i, j) => { const p = (j * (nx + 1) + i) * 3; return [pos[p], pos[p + 1], pos[p + 2]]; };
      const wall = (a, b) => side.push(...a, a[0], base, a[2], ...b, ...b, a[0], base, a[2], b[0], base, b[2]);
      for (let i = 0; i < nx; i++) { wall(V(i, 0), V(i + 1, 0)); wall(V(i, ny), V(i + 1, ny)); }
      for (let j = 0; j < ny; j++) { wall(V(0, j), V(0, j + 1)); wall(V(nx, j), V(nx, j + 1)); }
      const sg = new T.BufferGeometry(); sg.setAttribute('position', new T.Float32BufferAttribute(side, 3));
      this.scene.add(new T.Mesh(sg, new T.MeshBasicMaterial({ color: 0x062a32, side: T.DoubleSide })));
      this.floor = lo;
    }

    buildPlain() {
      const T = root.THREE;
      this.floor = Math.min(...this.track.altGps) - 20;
      const g = new T.GridHelper(this.radius * 2, Math.max(4, Math.min(60, Math.round(this.radius / 500))), 0x5f9ab4, 0x2b5f6b);
      g.position.y = this.floor; this.scene.add(g);
    }

    // GPS altitude is often 40-50 m off map height. If the log includes standing on the ground, level it there.
    level(alts) {
      const t = this.track;
      if (!this.land) return 0;
      for (const i of [t.landing < t.n - 1 ? Math.min(t.n - 1, t.landing + 3) : -1, t.takeoff > 2 ? t.takeoff - 1 : -1]) {
        if (i < 0) continue;
        const d = this.ground(t.lat[i], t.lon[i]) - alts[i];
        if (Math.abs(d) < 120) return d;
      }
      return 0;
    }

    line(points, times, colours, width, opts) {
      const T = root.THREE, g = new T.LineGeometry();
      g.setPositions(points); if (colours) g.setColors(colours);
      const m = new T.LineMaterial({ linewidth: width, vertexColors: !!colours, color: 0xffffff, transparent: true, ...opts });
      growing(m); this.lines.push(m);
      const l = new T.Line2(g, m); m.line = l; m.times = times; l.frustumCulled = false; this.scene.add(l); this.sized = false;
      return l;
    }

    buildTrack() {
      const T = root.THREE, t = this.track;
      const alts = t.hasGps ? t.altGps : t.altBaro;
      this.alts = alts; this.shift = this.level(alts);
      const step = Math.max(1, Math.ceil(t.n / 6000)), idx = [];
      for (let i = 0; i < t.n; i += step) idx.push(i);
      if (idx[idx.length - 1] !== t.n - 1) idx.push(t.n - 1);
      const p = [], c = [], g = [], wall = [], when = idx.map(i => t.t[i]);
      this.hover = Math.max(6, this.radius * 0.001);
      let last = null;
      for (const i of idx) {
        const x = this.X(t.lon[i]), z = this.Z(t.lat[i]), y = alts[i] + this.shift, gy = this.ground(t.lat[i], t.lon[i]);
        const top = Math.max(y, gy + 4);
        p.push(x, top, z); g.push(x, gy + this.hover, z);
        const a = Math.max(0, t.index(t.t[i] - 10e3)), b = Math.min(t.n - 1, t.index(t.t[i] + 10e3)); // over 20 s: single fixes are noise
        const up = b > a ? (alts[b] - alts[a]) / (t.t[b] - t.t[a]) * 1000 : 0;
        c.push(...(up > 0.2 ? LIFT : up < -0.2 ? SINK : LEVEL));
        if (last) wall.push(...last[0], ...last[1], x, top, z, x, top, z, ...last[1], x, gy, z);
        last = [[x, top, z], [x, gy, z]];
      }
      const wg = new T.BufferGeometry(); wg.setAttribute('position', new T.Float32BufferAttribute(wall, 3));
      const wm = new T.Mesh(wg, new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, side: T.DoubleSide, depthWrite: false }));
      wm.renderOrder = 1; wm.frustumCulled = false; this.scene.add(wm); this.wall = { geo: wg, times: when };
      const trace = this.line(g, when, null, 2.5, { color: 0x10242b, opacity: 0.45, depthWrite: false });
      trace.renderOrder = 2; this.trace = trace.material; this.trace.low = true;
      this.line(p, when, null, 6, { color: 0x10242b, opacity: 0.75, depthWrite: false }).renderOrder = 3;
      this.line(p, when, c, 3.4, {}).renderOrder = 5;
      if (this.span) this.setVideo(...this.span);
    }

    // Marks the part of the flight that is on the video.
    setVideo(a, b) {
      this.span = [a, b];
      if (this.seg) { this.scene.remove(this.seg); this.lines = this.lines.filter(m => m !== this.seg.material); this.seg.geometry.dispose(); this.seg.material.dispose(); this.seg = null; }
      const t = this.track;
      if (!t || !this.lines || b <= t.start || a >= t.end || a === null) { this.dirty = true; return; }
      const p = [], when = [], n = 160, s = Math.max(a, t.start), e = Math.min(b, t.end);
      for (let k = 0; k <= n; k++) { const at = s + (e - s) * k / n, q = this.place(at); p.push(q.x, q.y, q.z); when.push(at); }
      this.seg = this.line(p, when, null, 13, { color: 0xffffff, opacity: 0.6, depthWrite: false }); this.seg.renderOrder = 4;
      this.grow();
    }

    // 'flown': from take-off to the glider, the last minutes in full. 'tail': those minutes alone. 'all': the whole flight.
    setTrail(mode) { this.trail = mode; this.grow(); }
    grow() {
      this.dirty = true;
      if (!this.at || !this.lines) return;
      const all = this.trail === 'all', ms = this.time, a = this.at;
      const index = (t, x) => { let lo = 0, hi = t.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (t[m] <= x) lo = m; else hi = m - 1; } return lo; };
      for (const m of this.lines) {
        const u = m.uniforms, t = m.times, n = t.length - 1, h = Math.min(n - 1, index(t, ms)), past = ms >= t[n];
        m.line.visible = all || ms > t[0];
        m.line.geometry.instanceCount = all ? n : h + 1;
        u.uHead.value = all || past ? -1 : h;
        u.uOld.value = all ? 0 : ms - RECENT >= t[n] ? n : index(t, ms - RECENT);
        u.uDrop.value = this.trail === 'tail' || !!m.low;
        u.uTip.value.set(a.x, m.low ? a.gy + this.hover : a.y, a.z);
      }
      const w = this.wall, h = index(w.times, ms), o = index(w.times, ms - RECENT);
      if (all) w.geo.setDrawRange(0, Infinity); else w.geo.setDrawRange(o * 6, (h - o) * 6);
    }

    place(ms) {
      const t = this.track, i = t.index(ms), j = Math.min(i + 1, t.n - 1), d = t.t[j] - t.t[i], f = d > 0 ? Math.max(0, Math.min(1, (ms - t.t[i]) / d)) : 0;
      const mix = a => a[i] + (a[j] - a[i]) * f, lat = mix(t.lat), lon = mix(t.lon), gy = this.ground(lat, lon), y = mix(this.alts) + this.shift;
      return { x: this.X(lon), y: Math.max(y, gy + 4), z: this.Z(lat), gy, above: this.land ? Math.max(0, y - gy) : null };
    }

    home() {
      const t = this.track, mid = (Math.max(...t.altGps) + Math.min(...t.altGps)) / 2, R = this.radius;
      this.ctl.target.set(0, mid * 0.6 + this.floor * 0.4, 0);
      this.ctl.minDistance = 250; this.ctl.maxDistance = R * 7;
      this.cam.near = Math.max(5, R / 2000); this.cam.far = R * 20;
      this.cam.updateProjectionMatrix();
      const pts = [], step = Math.max(1, Math.floor(t.n / 200));
      for (let i = 0; i < t.n; i += step) pts.push([this.X(t.lon[i]), this.alts[i] + this.shift, this.Z(t.lat[i])]);
      for (let d = R * 0.9; d < R * 6; d *= 1.07) { // back away until the whole flight is in view
        this.cam.position.set(d * 0.32, this.ctl.target.y + d * 0.62, d * 0.78);
        this.ctl.update(); this.cam.updateMatrixWorld();
        if (pts.every(p => { const s = this.project(...p); return s && s[0] > 26 && s[0] < this.w - 26 && s[1] > 50 && s[1] < this.h - this.inset - 26; })) break;
      }
      this.moved = true;
    }

    setTime(ms) {
      if (!this.track) return;
      const p = this.place(ms);
      if (this.follow) {
        const T = root.THREE, to = new T.Vector3(p.x, p.y, p.z), d = to.clone().sub(this.ctl.target);
        this.ctl.target.add(d); this.cam.position.add(d); this.moved = true;
      }
      this.time = ms; this.at = p; this.grow();
      if (this.follow && !this.visible(p.x, p.y + 5, p.z)) { // a mountain is in the way: look from higher up
        const T = root.THREE, o = new T.Spherical().setFromVector3(this.cam.position.clone().sub(this.ctl.target));
        if (o.phi > 0.35) { o.phi = Math.max(0.35, o.phi - 0.03); this.cam.position.setFromSpherical(o).add(this.ctl.target); }
      }
    }

    setFollow(on) {
      this.follow = on;
      if (on && this.at) {
        const d = this.cam.position.clone().sub(this.ctl.target), far = Math.max(1200, Math.min(d.length(), 3500));
        this.ctl.target.set(this.at.x, this.at.y, this.at.z);
        this.cam.position.copy(this.ctl.target).add(d.setLength(far)); this.moved = true;
      }
    }

    // Keeps clear of figures drawn over the map: `bottom` px at the foot, and these boxes for names.
    setRoom(bottom, boxes) {
      this.blocked = boxes;
      if (this.inset !== bottom) { this.inset = bottom; this.aim(); }
      this.moved = true;
    }
    aim() { // slides the picture up, so its middle is the middle of the free part
      if (this.inset) this.cam.setViewOffset(this.w, this.h, 0, this.inset / 2, this.w, this.h); else this.cam.clearViewOffset();
      this.cam.updateProjectionMatrix();
    }

    size(w, h, k) {
      if (this.w === w && this.h === h && this.k === k && this.sized) return;
      Object.assign(this, { w, h, k, sized: true });
      this.r.setPixelRatio(k); this.r.setSize(w, h, false);
      this.cam.aspect = w / h; this.aim();
      for (const m of this.lines || []) { m.resolution.set(w, h); }
      this.moved = true;
    }

    // Can the camera see this point, or is a mountain in the way?
    visible(x, y, z) {
      const c = this.cam.position, d = Math.hypot(x - c.x, y - c.y, z - c.z);
      for (let i = 1; i < 48; i++) { const f = i / 48; if ((1 - f) * d < this.radius * 0.012) break; const px = c.x + (x - c.x) * f, py = c.y + (y - c.y) * f, pz = c.z + (z - c.z) * f; if (Math.abs(px) < this.radius && Math.abs(pz) < this.radius && py < this.groundXZ(px, pz)) return false; }
      return true;
    }

    project(x, y, z) { const v = new root.THREE.Vector3(x, y, z).project(this.cam); return v.z > 1 || v.z < -1 ? null : [(v.x + 1) / 2 * this.w, (1 - v.y) / 2 * this.h]; }

    // Draws if anything changed. ctx is the flat canvas on top, in the same size.
    render(ctx) {
      if (!this.track) return false;
      this.ctl.update();
      if (!this.moved && !this.dirty) return false;
      const c = this.cam.position, under = this.groundXZ(c.x, c.z) + 40;
      if (Math.abs(c.x) < this.radius && Math.abs(c.z) < this.radius && c.y < under) { c.y = under; this.cam.lookAt(this.ctl.target); }
      this.cam.updateMatrixWorld();
      this.r.render(this.scene, this.cam);
      if (this.moved) this.pickLabels();
      this.moved = this.dirty = false;

      ctx.setTransform(this.k, 0, 0, this.k, 0, 0); ctx.clearRect(0, 0, this.w, this.h);
      ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
      const dark = this.style === 'satellite';
      for (const l of this.shown) {
        ctx.font = `600 ${l.peak ? 14 : 15}px ${FONT}`; ctx.textAlign = 'center'; ctx.lineWidth = 3.5;
        ctx.strokeStyle = l.peak && !dark ? 'rgba(255,255,255,.8)' : 'rgba(6,18,24,.75)'; ctx.fillStyle = l.peak && !dark ? '#10242b' : '#fff';
        ctx.strokeText(l.text, l.x, l.y - 9); ctx.fillText(l.text, l.x, l.y - 9);
        ctx.beginPath();
        if (l.peak) { ctx.moveTo(l.x, l.y - 6); ctx.lineTo(l.x + 4, l.y + 1); ctx.lineTo(l.x - 4, l.y + 1); ctx.closePath(); } else ctx.arc(l.x, l.y, 3, 0, 7);
        ctx.fill();
      }
      if (this.at) {
        const a = this.at, p = this.project(a.x, a.y, a.z), g = this.project(a.x, a.gy, a.z);
        if (p) {
          ctx.globalAlpha = this.visible(a.x, a.y + 5, a.z) ? 1 : 0.45;
          if (g) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...g); ctx.stroke(); }
          ctx.fillStyle = '#ff5a36'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(p[0], p[1], 8, 0, 7); ctx.fill(); ctx.stroke(); ctx.globalAlpha = 1;
        }
      }
      const o = this.ctl.getAzimuthalAngle(); // compass
      ctx.save(); ctx.translate(this.w - 30, 34); ctx.rotate(o);
      ctx.fillStyle = 'rgba(6,18,24,.55)'; ctx.beginPath(); ctx.arc(0, 0, 18, 0, 7); ctx.fill();
      ctx.fillStyle = '#ff5a36'; ctx.beginPath(); ctx.moveTo(0, -14); ctx.lineTo(4.5, 0); ctx.lineTo(-4.5, 0); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(0, 14); ctx.lineTo(4.5, 0); ctx.lineTo(-4.5, 0); ctx.fill();
      ctx.font = `700 13px ${FONT}`; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,18,24,.7)'; ctx.strokeText('N', 0, -19); ctx.fillText('N', 0, -19);
      ctx.restore();
      return true;
    }

    pickLabels() {
      const out = [], boxes = [], c = this.cam.position, want = Math.max(6, Math.round(this.w * this.h / 21000));
      const cand = [];
      if (this.named) for (const n of this.labels) {
        n.wx ??= this.X(n.lon); n.wz ??= this.Z(n.lat); n.wy ??= this.ground(n.lat, n.lon) + 15;
        const p = this.project(n.wx, n.wy, n.wz);
        if (!p || p[0] < 30 || p[0] > this.w - 30 || p[1] < 24 || p[1] > this.h - 6) continue;
        const d = Math.hypot(n.wx - c.x, n.wy - c.y, n.wz - c.z);
        const worth = n.kind === 'p' ? n.rank * 2.2 + n.value / 120 : n.rank * 0.5 + Math.log10(n.value) * 6;
        cand.push({ n, p, score: worth / (d / this.radius + 0.25) });
      }
      cand.sort((a, b) => b.score - a.score);
      let tried = 0;
      for (const { n, p } of cand) {
        if (out.length >= want || tried > 160) break;
        const peak = n.kind === 'p', text = peak ? `${n.name} ${n.value}` : n.name, hw = text.length * 3.6 + 6;
        if (p[0] < hw || p[0] > this.w - hw) continue;
        const b = [p[0] - hw, p[1] - 25, p[0] + hw, p[1] + 7];
        if (this.blocked.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) continue;
        if (boxes.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) continue;
        tried++;
        if (!this.visible(n.wx, n.wy + 25, n.wz)) continue;
        boxes.push(b); out.push({ text, peak, x: p[0], y: p[1] });
      }
      this.shown = out;
    }
  }

  root.Flight3D = { View3D, ready };
})(self);
