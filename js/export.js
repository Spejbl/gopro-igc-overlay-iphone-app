// Decodes the video, draws the overlay on every frame, re-encodes, and copies the original
// sound across untouched. All on the device; output goes to disk where the browser allows it.
(function (root) {
  const M = root.Mediabunny;
  const NAME = 'flight-overlay.mp4';

  const WRITER = `let h;
onmessage = async e => {
  const m = e.data;
  try {
    if (m.op === 'open') {
      const f = await (await navigator.storage.getDirectory()).getFileHandle(m.name, { create: true });
      h = await f.createSyncAccessHandle(); h.truncate(0);
    } else if (m.op === 'write') {
      if (h.write(m.data, { at: m.at }) !== m.data.byteLength) throw new Error('V telefonu došlo místo.');
    } else if (m.op === 'close') { h.flush(); h.close(); }
    postMessage({ id: m.id });
  } catch (x) { postMessage({ id: m.id, error: x.message || String(x) }); }
};`;

  async function diskSink() {
    const dir = await navigator.storage.getDirectory(); // the page must reach it too, to hand the file over
    const url = URL.createObjectURL(new Blob([WRITER], { type: 'text/javascript' }));
    const w = new Worker(url), wait = new Map();
    let id = 0, ended = false;
    w.onmessage = e => { const p = wait.get(e.data.id); wait.delete(e.data.id); e.data.error ? p.no(new Error(e.data.error)) : p.ok(); };
    w.onerror = e => { e.preventDefault(); for (const p of wait.values()) p.no(new Error('Ukládání selhalo.')); wait.clear(); };
    const call = (m, move) => new Promise((ok, no) => { if (ended) return no(new Error('Úložiště je zavřené.')); m.id = ++id; wait.set(m.id, { ok, no }); w.postMessage(m, move || []); });
    const end = () => {
      if (ended) return;
      ended = true; w.terminate(); URL.revokeObjectURL(url);
      for (const p of wait.values()) p.no(new Error('Úložiště je zavřené.'));
      wait.clear();
    };
    try { await call({ op: 'open', name: NAME }); } catch (e) { end(); throw e; }
    return {
      kind: 'disk',
      write: (data, at) => call({ op: 'write', data, at }),
      async finish() {
        await call({ op: 'close' }); end();
        return (await dir.getFileHandle(NAME)).getFile();
      },
      async discard() { try { await call({ op: 'close' }); } catch {} end(); clear(); },
    };
  }

  // Without private file storage: keep the pieces as blobs, and splice in the few late corrections.
  function memorySink() {
    const parts = [], patches = [];
    let size = 0;
    return {
      kind: 'memory',
      async write(data, at) {
        const over = Math.min(data.byteLength, Math.max(0, size - at));
        if (at > size) { parts.push(new Blob([new Uint8Array(at - size)])); size = at; }
        if (over) patches.push({ at, data: data.slice(0, over) });
        if (over < data.byteLength) { parts.push(new Blob([data.subarray(over)])); size += data.byteLength - over; }
      },
      async finish() {
        let b = new Blob(parts);
        for (const p of patches) b = new Blob([b.slice(0, p.at), p.data, b.slice(p.at + p.data.byteLength)]);
        return new File([b], NAME, { type: 'video/mp4' });
      },
      async discard() { parts.length = 0; },
    };
  }

  async function clear() {
    try { await (await navigator.storage.getDirectory()).removeEntry(NAME); } catch {}
  }

  function frameSize(w, h, short) {
    const k = Math.min(1, short / Math.min(w, h));
    const even = v => Math.max(2, Math.round(v * k / 2) * 2);
    return { w: even(w), h: even(h) };
  }

  const bitrate = (w, h, fps) => Math.round(Math.min(80e6, w * h * 7.7 * (fps > 35 ? 1.5 : 1)));

  async function inspect(file) {
    const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error('V souboru není žádné video.');
    const stats = await video.computePacketStats(120);
    return { w: await video.getDisplayWidth(), h: await video.getDisplayHeight(), fps: stats.averagePacketRate,
      codec: await video.getCodec(), duration: await video.computeDuration() };
  }

  // Ways to put the figures on a frame, fastest first. Not every phone's graphics keeps the order of
  // "video, then figures", so each is tried on one frame and read back from a real encoded file.
  const newCanvas = (w, h) => typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  function painter(way, w, h) {
    const slow = way === 'cpu' || way === 'pixels';
    const canvas = newCanvas(w, h), c = canvas.getContext('2d', { alpha: false, willReadFrequently: slow });
    const top = way === 'layer' ? newCanvas(w, h) : null, tc = top && top.getContext('2d');
    return (s, hud, time, stamp) => {
      s.draw(c, 0, 0, w, h);
      let marked = false;
      if (hud && top) {
        c.getImageData(0, 0, 1, 1); // the picture must be down before the figures go on
        tc.clearRect(0, 0, w, h); marked = hud.draw(tc, w, h, time); c.drawImage(top, 0, 0);
        c.getImageData(0, 0, 1, 1);
      } else if (hud) marked = hud.draw(c, w, h, time);
      const frame = way === 'pixels' ? new M.VideoSample(c.getImageData(0, 0, w, h).data, { format: 'RGBA', codedWidth: w, codedHeight: h, ...stamp }) : new M.VideoSample(canvas, stamp);
      return { frame, marked };
    };
  }

  const LOOK = 320;
  function look(s, w, h) { // a small copy of a frame, as pixels
    const lw = w >= h ? LOOK : Math.round(LOOK * w / h), lh = w >= h ? Math.round(LOOK * h / w) : LOOK;
    const c = newCanvas(lw, lh).getContext('2d', { alpha: false, willReadFrequently: true });
    s.draw(c, 0, 0, lw, lh);
    return c.getImageData(0, 0, lw, lh).data;
  }
  // Is `got` nearer to the frame with figures than to the one without? null: they look the same, no telling.
  function hasFigures(got, plain, full) {
    let n = 0, yes = 0;
    for (let i = 0; i < got.length; i += 4) {
      const g = got[i] + got[i + 1] + got[i + 2], p = plain[i] + plain[i + 1] + plain[i + 2], f = full[i] + full[i + 1] + full[i + 2];
      if (Math.abs(f - p) < 150) continue;
      n++; if (Math.abs(g - f) < Math.abs(g - p)) yes++;
    }
    return n < 25 ? null : yes / n > 0.6;
  }
  async function readBack(source, at, w, h) {
    const input = new M.Input({ source, formats: M.ALL_FORMATS });
    const s = await new M.VideoSampleSink(await input.getPrimaryVideoTrack()).getSample(at);
    if (!s) return null;
    try { return look(s, w, h); } finally { s.close(); }
  }
  // What one frame should look like, worked out without the graphics chip.
  function reference(s, hud, time, w, h) {
    const paint = painter('pixels', w, h), out = [null, hud].map(x => { const { frame } = paint(s, x, time, { timestamp: 0, duration: 0.04 }); try { return look(frame, w, h); } finally { frame.close(); } });
    return { plain: out[0], full: out[1] };
  }
  async function pickWay(s, job, time, w, h, codec, quality, ref) {
    for (const way of ['direct', 'layer', 'cpu', 'pixels']) {
      try {
        const target = new M.BufferTarget(), out = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
        const vs = new M.VideoSampleSource({ codec, quality, keyFrameInterval: 2 }), paint = painter(way, w, h);
        out.addVideoTrack(vs); await out.start();
        for (let k = 0; k < 3; k++) { const { frame } = paint(s, job.hud, time, { timestamp: k / 25, duration: 1 / 25 }); try { await vs.add(frame); } finally { frame.close(); } }
        await out.finalize();
        const got = await readBack(new M.BufferSource(target.buffer), 0.04, w, h);
        if (!got || hasFigures(got, ref.plain, ref.full) !== false) return way;
      } catch (e) { console.warn('Export way failed', way, e); }
    }
    return 'pixels';
  }

  // job: { file, hud, start (UTC ms of video second 0), from, to, short, onProgress, signal }
  async function run(job) {
    if (typeof VideoEncoder === 'undefined') throw new Error('Tenhle prohlížeč neumí vytvářet video. Aktualizuj telefon, nebo na iPhonu otevři stránku v Safari.');
    const input = new M.Input({ source: new M.BlobSource(job.file), formats: M.ALL_FORMATS });
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (!video) throw new Error('V souboru není žádné video.');
    if (!(await video.canDecode())) throw new Error(`Tenhle prohlížeč neumí video přečíst (${await video.getCodec()}).`);
    const { w, h } = frameSize(await video.getDisplayWidth(), await video.getDisplayHeight(), job.short);
    const fps = (await video.computePacketStats(120)).averagePacketRate;
    const quality = new M.Quality({ bitrate: bitrate(w, h, fps) });

    let codec = null;
    for (const c of ['avc', 'hevc']) if (!codec && await M.canEncodeVideo(c, { width: w, height: h, quality })) codec = c;
    if (!codec) throw new Error(`Telefon neumí vytvořit video ${w} \u00d7 ${h}. Zvol menší rozlišení.`);

    // Try it on a frame inside the flight first.
    const inside = Math.min(job.to, Math.max(job.from, (job.hud.track.start - job.start) / 1000)) + 0.05;
    let way = 'direct', ref = null;
    const probe = await new M.VideoSampleSink(video).getSample(inside);
    if (probe) {
      try {
        const time = job.start + probe.timestamp * 1000;
        ref = { at: Math.max(0, probe.timestamp - job.from), ...reference(probe, job.hud, time, w, h) };
        way = await pickWay(probe, job, time, w, h, codec, quality, ref);
      } catch (e) { console.warn('Export check failed', e); ref = null; } finally { probe.close(); }
    }
    if (job.signal.aborted) throw new DOMException('Cancelled', 'AbortError');

    let sink;
    try { sink = await diskSink(); } catch { sink = memorySink(); }
    const format = new M.Mp4OutputFormat({ fastStart: false });
    const target = new M.StreamTarget(new WritableStream({ write: c => sink.write(c.data, c.position) }), { chunked: true, chunkSize: 4 << 20 });
    const output = new M.Output({ format, target });
    const vs = new M.VideoSampleSource({ codec, quality, keyFrameInterval: 2 });
    output.addVideoTrack(vs);

    let as = null, sound = null, meta, next = null, silent = false;
    if (audio) {
      const ac = await audio.getCodec();
      if (ac && format.getSupportedCodecs().includes(ac)) {
        as = new M.EncodedAudioPacketSource(ac);
        output.addAudioTrack(as);
        meta = { decoderConfig: await audio.getDecoderConfig() };
        const ps = new M.EncodedPacketSink(audio);
        const first = (await ps.getPacket(job.from)) || (await ps.getFirstPacket());
        sound = ps.packets(first || undefined);
      } else silent = true;
    }
    const pull = async () => { const r = await sound.next(); next = r.done ? null : r.value; };
    const soundUpTo = async t => {
      while (as && next && next.timestamp < t) {
        const at = next.timestamp - job.from;
        if (at >= 0) { await as.add(next.clone({ timestamp: at }), meta); meta = undefined; }
        await pull();
      }
    };

    const paint = painter(way, w, h);
    let done = false, frames = 0, marked = 0, last = -1;
    try {
      await output.start();
      if (as) await pull();
      const began = performance.now();
      for await (const s of new M.VideoSampleSink(video).samples(job.from, job.to)) {
        try {
          if (job.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          const at = Math.max(0, s.timestamp - job.from);
          if (at <= last) continue;
          await soundUpTo(s.timestamp);
          const { frame, marked: on } = paint(s, job.hud, job.start + s.timestamp * 1000, { timestamp: at, duration: s.duration });
          if (on) marked++;
          try { await vs.add(frame); } finally { frame.close(); }
          last = at; frames++;
          const p = Math.min(1, (s.timestamp - job.from) / (job.to - job.from));
          job.onProgress(p, (performance.now() - began) / 1000);
        } finally { s.close(); }
      }
      if (!frames) throw new Error('Ve vybrané části videa nejsou žádné snímky.');
      await soundUpTo(job.to);
      await output.finalize();
      const file = await sink.finish();
      done = true;
      let seen = null; // the figures, read back from the finished file: true, false or no telling
      if (ref && marked) try { const got = await readBack(new M.BlobSource(file), ref.at + 0.001, w, h); if (got) seen = hasFigures(got, ref.plain, ref.full); } catch (e) { console.warn('Read-back failed', e); }
      return { way, seen, file, w, h, codec, frames, marked, silent, stored: sink.kind };
    } finally {
      if (sound) await sound.return();
      if (!done) { try { await output.cancel(); } catch {} await sink.discard(); }
    }
  }

  root.Exporter = { run, inspect, frameSize, bitrate, clear };
})(self);
