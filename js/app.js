{
  const $ = id => document.getElementById(id);
  const { Hud, DEFAULTS, dec, two } = self.Hud;
  const STORE = 'flight-overlay-options';
  const LABELS = { altitude: 'Výška', climb: 'Stoupání', speed: 'Rychlost, směr', glide: 'Klouzavost', map: 'Mapka trati', profile: 'Výškový profil', clock: 'Čas, doba letu' };

  let opts = { ...DEFAULTS, short: '1080', mapStyle: 'satellite', mapData: true, trail: 'flown' };
  try { opts = { ...opts, ...JSON.parse(localStorage.getItem(STORE) || '{}') }; } catch {}

  const video = $('video'), view = $('view'), line = $('line');
  const sample = self.Sample.flight();
  const SAMPLE_AT = sample.start + 880000;
  const S = { track: sample, own: false, file: null, info: null, tel: null, dur: 60, start: SAMPLE_AT, sync: null, moved: false, from: 0, to: 60, busy: null, result: null };
  let hud = new Hud(S.track, opts), sampleTime = 0, samplePlaying = false, dirty = true, url = null, loadId = 0;

  // The 3D map runs over the whole flight on its own clock; the video view over the video.
  const RATES = [1, 5, 10, 30, 100];
  const D = { on: false, view: null, track: null, sec: 0, play: false, rate: 30, note: '', begun: null, left: 0, auto: false };
  const now = () => S.file ? video.currentTime : sampleTime;
  const playing = () => D.on ? D.play : S.file ? !video.paused : samplePlaying;
  const mmss = s => { const v = Math.max(0, Math.floor(s)); return (v >= 3600 ? Math.floor(v / 3600) + ':' + two(Math.floor(v / 60) % 60) : Math.floor(v / 60)) + ':' + two(v % 60); };
  const when = t => new Date(t).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const timeOf = t => new Date(t).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const say = (el, msg, cls) => { el.hidden = !msg; el.textContent = msg || ''; el.className = cls || ''; };
  const metres = m => m < 1000 ? `${Math.round(m)} m` : `${dec(m / 1000, m < 10000 ? 1 : 0)} km`;
  // Browsers and libraries report in English.
  const why = m => /unsupported or unrecogni/i.test(m) ? 'Tenhle formát neznám.' : /fetch|load failed|network|timed? ?out|aborted/i.test(m) ? 'není spojení' : m;

  // ---- preview
  function draw() {
    if (D.on) return draw3d();
    const box = $('frame'), k = Math.min(2, devicePixelRatio || 1);
    const W = Math.round(box.clientWidth * k), H = Math.round(box.clientHeight * k);
    if (!W || !H) return;
    if (view.width !== W || view.height !== H) { view.width = W; view.height = H; }
    const c = view.getContext('2d'), t = S.start + now() * 1000;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H);
    if (!S.file) self.Sample.scene(c, W, H, S.track.at(t, opts.altSource));
    const showing = S.own || !S.file;
    const drawn = showing && hud.draw(c, W, H, t);
    const gap = !showing ? 'Přidej IGC záznam a uvidíš přístroje' : drawn ? '' : 'Pro tuhle chvíli v záznamu nejsou data';
    if ($('gap').textContent !== gap) $('gap').textContent = gap;
    $('gap').hidden = !gap;
    $('seek').value = now();
    $('clock').textContent = `${mmss(now())} / ${mmss(S.dur)}`;
    drawLine();
  }

  let prev = 0;
  function tick(ms) {
    if (D.on && D.play) {
      D.sec += Math.min(0.1, (ms - prev) / 1000) * D.rate;
      if (D.sec >= flightSecs()) { D.sec = flightSecs(); D.play = false; icon(); }
    } else if (samplePlaying && !S.file) { sampleTime = (sampleTime + Math.min(0.1, (ms - prev) / 1000)) % S.dur; dirty = true; }
    prev = ms;
    if ((D.on || dirty || playing()) && !S.busy) { dirty = false; draw(); }
    requestAnimationFrame(tick);
  }
  const redraw = () => { dirty = true; };

  // ---- 3D map
  const flightSecs = () => (S.track.end - S.track.start) / 1000;
  let lastSec = null, hud3 = null, roomKey = '';
  function data3d(W, H) { // the same instruments as on the video, less the flat map
    if (!opts.mapData) hud3 = null;
    else if (!hud3 || hud3.track !== S.track) hud3 = new Hud(S.track, { ...opts, map: false });
    const v = D.view, key = [W, H, hud3 ? JSON.stringify(hud3.o) : ''].join();
    if (key === roomKey) return;
    roomKey = key;
    const r = hud3 ? hud3.room(W / v.k, H / v.k) : { bottom: 0, boxes: [] };
    v.setRoom(r.bottom, r.boxes);
    $('now3d').hidden = !!hud3; $('data').setAttribute('aria-pressed', !!hud3);
  }
  function draw3d() {
    const box = $('frame'), v = D.view;
    if (!v || D.track !== S.track) return;
    v.size(box.clientWidth, box.clientHeight, Math.min(2, devicePixelRatio || 1));
    const W = Math.round(v.w * v.k), H = Math.round(v.h * v.k);
    if (view.width !== W || view.height !== H) { view.width = W; view.height = H; v.moved = true; }
    data3d(W, H);
    if (dirtySpan) { dirtySpan = false; v.setVideo(S.file ? S.start : null, S.start + S.dur * 1000); }
    if (lastSec !== D.sec) {
      lastSec = D.sec;
      const t = S.track.start + D.sec * 1000;
      v.setTime(t);
      const q = S.track.at(t, opts.altSource), U = self.Hud.UNITS[opts.units], up = v.at.above;
      const z = q.climb * U.climb[0];
      const w = new Date(t);
      $('now3d').textContent = [`${two(w.getHours())}:${two(w.getMinutes())}:${two(w.getSeconds())}`, `${self.Hud.group(q.alt * U.alt[0])} ${U.alt[1]}`, up === null ? '' : `${self.Hud.group(up * U.alt[0])} ${U.alt[1]} nad terénem`,
        `${z > 0 ? '+' : z < 0 ? '\u2212' : ''}${dec(Math.abs(z), U.climb[2])} ${U.climb[1]}`, `${Math.round(q.speed * U.speed[0])} ${U.speed[1]}`].filter(Boolean).join(' \u00b7 ');
      $('seek').value = D.sec; $('clock').textContent = `${mmss(D.sec)} / ${mmss(flightSecs())}`;
    }
    const c = view.getContext('2d');
    if (v.render(c) && hud3) { c.setTransform(1, 0, 0, 1, 0, 0); hud3.draw(c, W, H, S.track.start + D.sec * 1000, v.at.above); }
    if (dirty3 !== D.sec) { dirty3 = D.sec; drawLine(); }
  }
  let dirty3 = null;
  let dirtySpan = true;

  // A flight first plays from its take-off, on its own once the map is there.
  const launch = () => Math.max(0, (S.track.t[S.track.takeoff] - S.track.start) / 1000 - 5);
  function begin() { D.begun = S.track; D.sec = launch(); D.play = false; D.auto = true; }
  function follow(f) { D.view.setFollow(f); $('follow').setAttribute('aria-pressed', f); }

  async function show3d(on) {
    if (S.busy || on === D.on) return;
    if (on) {
      video.pause();
      if (D.begun !== S.track) begin();
      else if (Math.abs(now() - D.left) > 0.5) D.sec = Math.max(0, Math.min(flightSecs(), (S.start + now() * 1000 - S.track.start) / 1000)); // the video has moved on
    } else {
      D.play = D.auto = false;
      const t = (S.track.start + D.sec * 1000 - S.start) / 1000; // carry on from the same moment if the video has it
      if (t >= 0 && t < S.dur) { if (S.file) video.currentTime = t; else sampleTime = t; }
      D.left = now();
    }
    D.on = on; lastSec = null;
    $('asVideo').setAttribute('aria-pressed', !on); $('as3d').setAttribute('aria-pressed', on);
    document.querySelector('.stage').classList.toggle('three', on);
    $('land').hidden = $('mapbar').hidden = !on; video.hidden = on || !S.file;
    $('seek').max = on ? flightSecs() : S.dur; $('seek').step = on ? 1 : 0.01;
    $('gap').hidden = true; icon();
    view.getContext('2d').setTransform(1, 0, 0, 1, 0, 0); view.getContext('2d').clearRect(0, 0, view.width, view.height);
    redraw();
    if (on) load3d();
  }

  async function load3d() {
    const track = S.track, gap = m => { if (D.on) { $('gap').hidden = !m; $('gap').textContent = m; } };
    if (D.track === track && D.view.land) { gap(D.note); D.view.moved = true; return; }
    if (D.loading === track) return;
    D.loading = track; gap('Načítám mapu\u2026');
    try {
      await self.Flight3D.ready();
      D.view = D.view || new self.Flight3D.View3D($('land'));
      D.view.size($('frame').clientWidth, $('frame').clientHeight, Math.min(2, devicePixelRatio || 1));
      roomKey = ''; data3d($('frame').clientWidth * D.view.k, $('frame').clientHeight * D.view.k);
      const r = await D.view.load(track, opts.mapStyle, p => gap(`Načítám terén, ${Math.round(p * 100)} %`));
      if (!r || track !== S.track) return;
      D.track = track; lastSec = null; dirtySpan = true;
      D.note = r.land ? '' : `Terén se nenačetl (${why(r.why)}). Přepni na Video a zpět a zkusí se to znovu.`;
      D.view.setTrail(opts.trail); D.view.setTime(track.start + D.sec * 1000); follow(true);
      gap(D.note); redraw();
      if (r.land) await dress();
      if (D.on && D.auto && track === S.track && !matchMedia('(prefers-reduced-motion: reduce)').matches) { D.play = true; icon(); }
      D.auto = false;
    } catch (e) { gap(`3D mapu se nepodařilo spustit. ${why(e.message)}`); }
    finally { if (D.loading === track) D.loading = null; }
  }
  // Satellite, topo or relief
  const STYLES = self.Terrain.STYLES;
  $('styles').innerHTML = Object.entries(STYLES).map(([k, s]) => `<button id="map-${k}" data-s="${k}">${s.name}</button>`).join('');
  function showStyle() {
    for (const k in STYLES) $('map-' + k).setAttribute('aria-pressed', k === opts.mapStyle);
    $('mapCredit').innerHTML = STYLES[opts.mapStyle].credit ? `Podklad: ${STYLES[opts.mapStyle].credit}.` : '';
  }
  async function dress() {
    const want = opts.mapStyle, gap = m => { if (D.on && want === opts.mapStyle) { D.note = m; $('gap').hidden = !m; $('gap').textContent = m; } };
    try { if (await D.view.setStyle(want, p => gap(`Načítám ${STYLES[want].what}, ${Math.round(p * 100)} %`))) gap(''); }
    catch (e) { gap(`${why(e.message)}. Zobrazuju ${STYLES[D.view.style].what}.`); }
  }
  $('styles').onclick = e => {
    const k = e.target.dataset.s;
    if (!k) return;
    opts.mapStyle = k; showStyle();
    try { localStorage.setItem(STORE, JSON.stringify(opts)); } catch {}
    if (D.view && D.view.land && D.track === S.track) dress();
  };
  showStyle();
  function showTrail() { for (const b of $('trail').children) b.setAttribute('aria-pressed', b.dataset.t === opts.trail); }
  $('trail').onclick = e => {
    const k = e.target.dataset.t;
    if (!k) return;
    opts.trail = k; showTrail(); keep();
    if (D.view) D.view.setTrail(k);
  };
  showTrail();
  $('asVideo').onclick = () => show3d(false);
  $('as3d').onclick = () => show3d(true);
  $('follow').onclick = () => { if (D.view) follow(!D.view.follow); };
  $('home').onclick = () => { if (!D.view) return; follow(false); D.view.home(); };
  $('rate').onclick = () => { D.rate = RATES[(RATES.indexOf(D.rate) + 1) % RATES.length]; $('rate').textContent = `${D.rate}\u00d7`; $('rate').setAttribute('aria-label', `Rychlost přehrávání ${D.rate}\u00d7`); };
  $('data').onclick = () => { opts.mapData = !opts.mapData; keep(); if (D.view) D.view.dirty = true; };
  function keep() { try { localStorage.setItem(STORE, JSON.stringify(opts)); } catch {} }

  // ---- the flight strip, with the video as a block on it
  function drawLine() {
    const k = devicePixelRatio || 1, w = line.clientWidth, h = line.clientHeight, T = S.track;
    if (!w) return;
    if (line.width !== Math.round(w * k)) { line.width = Math.round(w * k); line.height = Math.round(h * k); }
    const c = line.getContext('2d'), css = getComputedStyle(line);
    c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, w, h);
    const a = opts.altSource === 'baro' ? T.altBaro : T.altGps;
    let lo = Infinity, hi = -Infinity;
    for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const X = t => (t - T.start) / (T.end - T.start) * w, Y = v => h - 12 - (v - lo) / Math.max(50, hi - lo) * (h - 34);
    c.fillStyle = css.color; c.globalAlpha = 0.32; c.beginPath(); c.moveTo(0, h);
    const st = Math.max(1, Math.floor(T.n / (w * 2)));
    for (let i = 0; i < T.n; i += st) c.lineTo(X(T.t[i]), Y(a[i]));
    c.lineTo(w, h); c.fill();
    c.globalAlpha = 1;
    const x0 = X(S.start), bw = Math.max(6, X(S.start + S.dur * 1000) - x0);
    c.fillStyle = '#ff5a36'; c.globalAlpha = 0.75; c.fillRect(x0 - (bw === 6 ? 3 : 0), 0, bw, h); c.globalAlpha = 1;
    c.fillStyle = css.color; c.fillRect(X(D.on ? T.start + D.sec * 1000 : S.start + now() * 1000) - 1, 0, 2, h);
    const at = (S.start - T.start) / (T.end - T.start) * 100;
    line.setAttribute('aria-valuenow', Math.max(0, Math.min(100, at)).toFixed(1));
    line.setAttribute('aria-valuetext', `Video začíná v ${timeOf(S.start)}`);
  }

  function move(start) {
    S.start = start; S.moved = true; dirtySpan = true; dropResult(); showSync(); redraw();
    if (!S.file || !S.own) return;
    const at = [S.flight, videoId(), start];
    clearTimeout(placing); placing = setTimeout(() => self.Flights.place(...at).catch(() => {}), 400);
  }
  let placing = 0;
  const videoId = () => `${S.file.name}|${S.file.size}`;
  let grab = null;
  line.addEventListener('pointerdown', e => { if (!S.busy) { grab = { x: e.clientX, start: S.start }; line.setPointerCapture(e.pointerId); } });
  line.addEventListener('pointermove', e => {
    if (!grab || Math.abs(e.clientX - grab.x) < 3) return;
    move(grab.start + (e.clientX - grab.x) / line.clientWidth * (S.track.end - S.track.start));
  });
  for (const n of ['pointerup', 'pointercancel']) line.addEventListener(n, () => { grab = null; });
  line.addEventListener('keydown', e => {
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -10, ArrowUp: 10 }[e.key];
    if (d && !S.busy) { e.preventDefault(); move(S.start + d * 1000); }
  });
  $('nudges').addEventListener('click', e => { const n = e.target.dataset.n; if (n) move(S.start + n * 1000); });
  $('atTakeoff').onclick = () => move(S.track.t[S.track.takeoff] - now() * 1000);
  $('atLanding').onclick = () => move(S.track.t[S.track.landing] - now() * 1000);
  $('auto').onclick = () => { clearTimeout(placing); self.Flights.place(S.flight, videoId(), null).catch(() => {}); match(true); redraw(); };

  // ---- matching
  function match(afresh) {
    dirtySpan = true; S.moved = false; dropResult();
    if (S.file && S.own) { S.sync = self.Sync.solve(S.track, S.tel, S.dur); S.start = S.sync.start; }
    else { S.sync = null; S.start = S.own ? S.track.t[S.track.takeoff] : SAMPLE_AT; }
    showSync();
    if (!S.sync || afresh) return;
    const id = S.flight, file = S.file; // a video placed by hand before goes back to its place
    self.Flights.placed(id, videoId()).then(at => {
      if (at === undefined || S.flight !== id || S.file !== file || S.moved || S.busy) return;
      S.start = at; S.moved = true; dirtySpan = true; showSync(); redraw();
    }).catch(() => {});
  }

  function showSync() {
    showCover();
    const y = S.sync, T = S.track, el = $('syncText');
    $('auto').hidden = !(y && S.moved);
    if (!y) return say(el, S.file ? 'Přidej IGC záznam a spáruje se s videem.' : S.own ? 'Přidej video a spáruje se se záznamem.' : 'Přidej oba soubory a spárují se podle času.');
    if (S.moved) {
      const d = (S.start - y.start) / 1000;
      return say(el, y.method === 'none' ? `Umístěno ručně. Video začíná v ${timeOf(S.start)}.`
        : `Umístěno ručně, o ${dec(Math.abs(d), 1)} s ${d < 0 ? 'dřív' : 'později'} než při automatickém spárování.`);
    }
    if (y.method === 'gps') {
      if (!y.cover) return say(el, `Podle GPS v GoPro video začíná ${when(y.start)}, ale let je od ${when(T.start)} do ${timeOf(T.end)}. Nejspíš je to záznam z jiného letu.`, 'bad');
      if (y.apart !== null && y.apart > 500) return say(el, `Časy se překrývají, ale kamera byla od trati ${metres(y.apart)} daleko. Zkontroluj, že je to správný let.`, 'bad');
      const part = y.cover < 0.98 ? ` Záznam pokrývá ${Math.round(y.cover * 100)} % videa.` : '';
      return say(el, `Spárováno podle času z GPS v GoPro.${y.apart !== null ? ` Kamera a trať jsou od sebe ${metres(y.apart)}.` : ''}${part}`, 'good');
    }
    const cause = S.tel.hasTelemetry ? 'GoPro v tomhle videu nemělo signál GPS' : 'V souboru nejsou data GPS z GoPro';
    if (y.method === 'clock') return say(el, `${cause}, takže je video spárované podle hodin v kameře${y.guessed ? ' a s odhadnutým časovým pásmem' : ''}. Může to být o sekundy až minuty vedle. Najdi ve videu start nebo přistání a klepni na tlačítko níž.`, 'bad');
    say(el, `${cause} a hodiny v kameře k tomuhle letu nesedí. Najdi ve videu start nebo přistání a klepni na tlačítko níž.`, 'bad');
  }

  // ---- files
  const fail = m => say($('fileError'), m, 'bad');

  // Opens one or more IGC files: all are kept, the latest flight is shown.
  async function loadTracks(files) {
    fail('');
    const good = [], bad = [];
    for (const f of files) {
      try { const text = await f.text(); good.push({ t: self.IGC.parse(text), name: f.name, text }); }
      catch (e) { bad.push(files.length > 1 ? `${f.name}: ${e.message}` : e.message); }
    }
    if (good.length) {
      const g = good.reduce((a, b) => b.t.start > a.t.start ? b : a);
      openTrack(g.t, g.name);
      for (const x of good) try { await self.Flights.save(x.t, x.name, x.text); } catch { bad.push('Let je otevřený, ale do prohlížeče se ho nepodařilo uložit.'); break; }
      remember(); listFlights();
      if (good.length > 1) findFlight();
    }
    if (bad.length) fail(bad.join(' '));
  }
  const loadTrack = f => loadTracks([f]);

  function openTrack(t, name) {
    S.track = t; S.own = true; S.flight = self.Flights.idOf(t);
    hud = new Hud(t, opts);
    $('pickTrack').classList.remove('need');
    $('pickTrack').firstChild.textContent = name;
    $('trackName').textContent = [`${when(t.start)} až ${timeOf(t.end)}`, t.meta.glider].filter(Boolean).join(', ');
    if (!S.file) { sampleTime = 0; samplePlaying = false; icon(); }
    ready(); match();
    if (D.on) { begin(); $('seek').max = flightSecs(); icon(); load3d(); }
  }

  // ---- saved flights
  const LAST = 'flight-overlay-last', FEW = 5;
  let showAll = false;
  const remember = () => { try { localStorage.setItem(LAST, S.flight); } catch {} };
  async function openSaved(f) {
    if (S.busy) return;
    fail('');
    try { openTrack(self.IGC.parse(await self.Flights.text(f.id)), f.name); remember(); }
    catch { fail('Uložený let se nepodařilo otevřít. Přidej IGC soubor znovu.'); }
    listFlights();
  }
  async function listFlights() {
    const all = await self.Flights.list().catch(() => []);
    $('saved').hidden = !all.length;
    $('flights').replaceChildren(...(showAll ? all : all.slice(0, FEW)).map(f => {
      const li = document.createElement('li'), open = document.createElement('button'), info = document.createElement('span'), del = document.createElement('button');
      const on = f.id === S.flight;
      li.className = on ? 'on' : ''; open.setAttribute('aria-current', on);
      open.append(when(f.start), info);
      info.textContent = `${mmss(f.airtime / 1000)} ve vzduchu, max. ${self.Hud.group(f.top)} m, ${f.name}`;
      open.onclick = () => openSaved(f);
      del.className = 'del'; del.textContent = '\u00d7'; del.setAttribute('aria-label', `Smazat let ${when(f.start)}`);
      del.onclick = async () => { // asks by changing into a second button for a moment
        if (S.busy) return;
        if (!del.classList.contains('sure')) {
          del.classList.add('sure'); del.textContent = 'Smazat?';
          setTimeout(() => { del.classList.remove('sure'); del.textContent = '\u00d7'; }, 4000);
          return;
        }
        try { await self.Flights.remove(f.id); } catch { fail('Let se nepodařilo smazat.'); }
        listFlights();
      };
      li.append(open, del);
      return li;
    }));
    $('more').hidden = all.length <= FEW;
    $('more').textContent = showAll ? 'Zobrazit méně' : `Zobrazit všechny (${all.length})`;
    return all;
  }
  $('more').onclick = () => { showAll = !showAll; listFlights(); };
  // A video opens the saved flight it belongs to: where it was placed by hand before, else by its time.
  async function findFlight() {
    const file = S.file;
    if (!file || !S.tel) return;
    const all = await self.Flights.list().catch(() => []), key = videoId();
    if (S.file !== file || S.busy || S.moved) return;
    const hand = all.filter(f => f.videos[key] !== undefined);
    let best = hand.find(f => f.id === S.flight) || hand[0];
    if (!best) {
      const gps = self.Sync.fromGps(S.tel.gps), start = gps !== null ? gps : S.tel.created ? S.tel.created + new Date(S.tel.created).getTimezoneOffset() * 60000 : null;
      if (start === null) return;
      const score = f => self.Sync.overlap(f, start, S.dur);
      if (S.own && score(S.track) > 0) return;
      best = all.filter(f => score(f) > 0).sort((a, b) => score(b) - score(a))[0];
    }
    if (best && best.id !== S.flight) await openSaved(best);
  }
  async function restore() {
    const all = await listFlights();
    let last = null; try { last = localStorage.getItem(LAST); } catch {}
    const f = all.find(x => x.id === last) || all[0];
    if (f && !S.own) await openSaved(f);
  }

  async function loadVideo(file) {
    fail('');
    const id = ++loadId;
    $('videoName').textContent = 'Načítám\u2026';
    try {
      const [info, tel] = await Promise.all([self.Exporter.inspect(file), self.GoPro.readTelemetry(file).catch(() => ({ gps: [], created: null, hasTelemetry: false }))]);
      if (id !== loadId) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(file);
      video.src = url; video.hidden = D.on; samplePlaying = false; icon();
      Object.assign(S, { file, info, tel, dur: info.duration, from: 0, to: info.duration });
      $('frame').style.setProperty('--ar', info.w / info.h);
      if (!D.on) $('seek').max = info.duration;
      $('pickVideo').classList.remove('need');
      $('pickVideo').firstChild.textContent = file.name;
      const g = tel.gps.some(x => x.fix >= 2);
      $('videoName').textContent = `${info.w} \u00d7 ${info.h}, ${Math.round(info.fps)} sn./s, ${mmss(info.duration)}. ` +
        (g ? 'Data GPS nalezena' : tel.hasTelemetry ? 'GPS nemělo signál' : 'Bez dat GPS. Jestli je z Fotek, zkus originál ze Souborů');
      for (const o of $('short').options) o.disabled = +o.value > 1080 && Math.min(info.w, info.h) < +o.value;
      if ($('short').selectedOptions[0].disabled) $('short').value = '1080';
      ready(); match(); part();
      findFlight();
    } catch (e) {
      if (id !== loadId) return;
      $('videoName').textContent = S.info ? 'Zůstává předchozí video' : 'Vyber ho ze Souborů, ne z Fotek';
      fail(`Soubor ${file.name} se nepodařilo přečíst. ${why(e.message)}`);
    }
  }
  // iPhones show no picture until the first play or seek.
  video.addEventListener('loadedmetadata', () => { video.currentTime = 0.01; });
  video.addEventListener('error', () => { if (S.file) fail('Tenhle prohlížeč video nepřehraje. Na iPhonu otevři stránku v Safari.'); });

  function pick(e) {
    const all = [...e.target.files], f = all[0]; e.target.value = '';
    if (!f || S.busy) return;
    /\.igc$/i.test(f.name) || (e.target.id === 'trackFile' && !/^video\//.test(f.type)) ? loadTracks(all) : loadVideo(f);
  }
  $('videoFile').onchange = $('trackFile').onchange = pick;
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => { e.preventDefault(); if (S.busy) return; const all = [...e.dataTransfer.files], igc = all.filter(f => /\.igc$/i.test(f.name)), v = all.find(f => !igc.includes(f)); if (igc.length) loadTracks(igc); if (v) loadVideo(v); });

  function ready() {
    $('sampleNote').hidden = S.own || !!S.file;
    $('export').disabled = !(S.file && S.own);
    part(); redraw();
  }

  // ---- playback
  const icon = () => {
    $('icon').setAttribute('d', playing() ? 'M4 2h4v16H4zM12 2h4v16h-4z' : 'M4 2l13 8-13 8z');
    $('play').setAttribute('aria-label', playing() ? 'Pozastavit' : 'Přehrát');
  };
  $('play').onclick = () => {
    if (D.on) { if (D.track !== S.track) return; D.auto = false; if (D.sec >= flightSecs()) D.sec = launch(); D.play = !D.play; icon(); return; }
    if (!S.file) { samplePlaying = !samplePlaying; icon(); return; }
    video.paused ? video.play().catch(() => {}) : video.pause();
  };
  for (const n of ['play', 'pause', 'ended']) video.addEventListener(n, () => { icon(); redraw(); });
  for (const n of ['seeked', 'loadeddata', 'timeupdate']) video.addEventListener(n, redraw);
  $('seek').max = S.dur;
  $('seek').oninput = e => { const v = +e.target.value; if (D.on) { D.auto = false; D.sec = v; return redraw(); } if (S.file) video.currentTime = v; else sampleTime = Math.min(v, S.dur - 0.01); redraw(); };

  // ---- instruments
  $('toggles').innerHTML = Object.entries(LABELS).map(([k, v]) => `<label><input type="checkbox" id="on-${k}">${v}</label>`).join('');
  function changed() {
    try { localStorage.setItem(STORE, JSON.stringify(opts)); } catch {}
    hud = new Hud(S.track, opts); hud3 = null; lastSec = null; if (D.view) D.view.dirty = true; dropResult(); showCover(); redraw();
  }
  for (const k of Object.keys(LABELS)) { const b = $('on-' + k); b.checked = !!opts[k]; b.onchange = () => { opts[k] = b.checked; changed(); }; }
  for (const k of ['units', 'altSource', 'short']) { $(k).value = opts[k]; $(k).onchange = () => { opts[k] = $(k).value; changed(); part(); }; }
  $('size').value = opts.size; $('size').oninput = () => { opts.size = +$('size').value; changed(); };

  // ---- export
  function part() {
    if (!S.file) return;
    const len = S.to - S.from, { w, h } = self.Exporter.frameSize(S.info.w, S.info.h, +$('short').value);
    const mb = len * self.Exporter.bitrate(w, h, S.info.fps) / 8e6;
    $('partText').textContent = `${mmss(S.from)} až ${mmss(S.to)}, ${w} \u00d7 ${h}, nejvýš asi ${mb > 950 ? dec(mb / 1000, 1) + ' GB' : Math.max(1, Math.round(mb)) + ' MB'}. ` +
      (S.own ? '' : 'Ještě přidej IGC záznam.');
    showCover();
  }
  // How much of the chosen part has flight data: 0 would give a video without any figures.
  const covered = () => self.Sync.overlap(S.track, S.start + S.from * 1000, Math.max(0.01, S.to - S.from));
  const shown = () => Object.keys(LABELS).some(k => opts[k]);
  function showCover() {
    const el = $('coverText');
    if (!S.file || !S.own) return say(el, '');
    const c = covered();
    say(el, !shown() ? 'Všechny přístroje jsou vypnuté, ve videu by nic nebylo. Zapni je v části Přístroje.'
      : c === 0 ? 'Video teď neleží v čase letu, takže by v něm nebyly žádné údaje. Otevři správný let, nebo video umísti ručně v části Spárování videa s letem.'
      : c < 0.98 ? `Údaje budou jen v ${Math.max(1, Math.round(c * 100))} % vybrané části. Zbytek je mimo čas letu.` : '', 'bad');
  }
  const cut = (a, b) => { if (!S.file) return; S.from = a; S.to = b; dropResult(); part(); };
  $('from').onclick = () => cut(now(), S.to > now() + 0.5 ? S.to : S.dur);
  $('to').onclick = () => cut(S.from < now() - 0.5 ? S.from : 0, now() > 0.5 ? now() : S.dur);
  $('whole').onclick = () => cut(0, S.dur);

  function dropResult() { S.result = null; $('save').hidden = true; say($('exportText'), ''); }

  function lock(on) {
    for (const e of document.querySelectorAll('main button:not(#cancel), main select, main input, .stage button, .tabs button, #seek')) {
      if (on) { e.dataset.was = e.disabled ? '1' : ''; e.disabled = true; } else e.disabled = e.dataset.was === '1';
    }
    $('working').hidden = !on; $('export').hidden = on;
  }

  $('export').onclick = async () => {
    if (S.busy) return;
    if (!shown() || covered() === 0) { showCover(); (shown() ? $('pairing') : $('coverText')).scrollIntoView({ block: 'center' }); return; }
    await show3d(false); dropResult(); video.pause();
    const ctl = new AbortController(); S.busy = ctl; lock(true);
    $('bar').value = 0; $('barText').textContent = 'Začínám\u2026';
    let wake = null; try { wake = await navigator.wakeLock.request('screen'); } catch {}
    try {
      await fonts();
      const r = await self.Exporter.run({ file: S.file, hud: new Hud(S.track, opts), start: S.start, from: S.from, to: S.to, short: +$('short').value, signal: ctl.signal,
        onProgress(p, secs) {
          $('bar').value = p;
          const left = p > 0.02 && secs > 2 ? secs / p - secs : null;
          $('barText').textContent = `${Math.floor(p * 100)} %${left !== null ? `, zbývá asi ${mmss(left + 1)}` : ''}`;
        } });
      S.result = r;
      const bare = r.frames - r.marked;
      say($('exportText'), `Hotovo: ${r.w} \u00d7 ${r.h}, ${(r.file.size / 1e6).toFixed(0)} MB.${r.silent ? ' Formát zvuku nešlo zkopírovat, takže je video bez zvuku.' : ''}${!r.marked ? ' Ve videu ale nejsou žádné údaje, zkontroluj spárování s letem.' : r.seen === false ? ` Údaje se ale do videa nezapsaly. Pošli mi prosím tuhle hlášku: zápis ${r.way}, ${r.codec}.` : bare > r.frames * 0.02 ? ` Údaje jsou v ${Math.round(r.marked / r.frames * 100)} % videa.` : ' Údaje jsou v celém videu.'}`, r.marked && r.seen !== false ? 'good' : 'bad');
      $('save').hidden = false;
    } catch (e) {
      say($('exportText'), e.name === 'AbortError' ? 'Zrušeno.' : `Video se nepodařilo vytvořit. ${why(String(e.message || e))}`, e.name === 'AbortError' ? 'note' : 'bad');
    } finally {
      try { await wake?.release(); } catch {}
      S.busy = null; lock(false); redraw();
    }
  };
  $('cancel').onclick = () => { S.busy?.abort(); $('barText').textContent = 'Ruším\u2026'; };
  addEventListener('beforeunload', e => { if (S.busy) e.preventDefault(); });

  const outName = () => S.file.name.replace(/\.[^.]*$/, '') + '-s-daty.mp4';
  const downloads = self.claude?.use ? self.claude.use('downloads').catch(() => null) : Promise.resolve(null);
  $('save').onclick = async () => {
    const file = new File([S.result.file], outName(), { type: 'video/mp4' }), out = $('exportText');
    try {
      if (self.claude?.use) {
        const d = await downloads;
        if (!d) return say(out, 'Tady nejde ukládat. Otevři stránku v aplikaci Claude nebo na claude.ai.', 'bad');
        await d.save({ filename: file.name, data: file });
        say(out, 'Předáno k uložení.', 'good');
        return;
      }
      // iPhones save through the share sheet. Elsewhere download: Chrome on Android refuses to share more than 50 MB.
      const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
      if (apple && navigator.canShare?.({ files: [file] })) {
        try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') throw e; }
      }
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 600000); // large files take a while to copy
      say(out, `Video ${file.name} se ukládá do stažených souborů.`, 'good');
    } catch (e) {
      if (e.code === 'declined' || e.name === 'AbortError') return say(out, 'Neuloženo. Video tu pořád je, můžeš to zkusit znovu.', 'note');
      say(out, `Uložení se nepovedlo. ${e.message || e.code || e} Video tu pořád je, můžeš to zkusit znovu.`, 'bad');
    }
  };

  // ---- start
  const fonts = () => Promise.race([
    Promise.all([500, 600, 700].map(w => document.fonts.load(`${w} 40px "Barlow Semi Condensed"`, '0+\u2212\u00b0\u011b\u0161\u010d'))).catch(() => {}),
    new Promise(r => setTimeout(r, 4000))]);
  fonts().then(() => { hud = new Hud(S.track, opts); hud3 = null; if (D.view) D.view.dirty = true; redraw(); });
  self.Exporter.clear();
  const resize = new ResizeObserver(redraw); resize.observe($('frame')); resize.observe(line);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) samplePlaying = true;
  icon(); requestAnimationFrame(tick);
  restore().catch(() => {});
  self.app = { S, D, loadTrack, loadVideo };
}
