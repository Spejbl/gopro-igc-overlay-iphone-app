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

    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const c = canvas.getContext('2d', { alpha: false });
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
          s.draw(c, 0, 0, w, h);
          if (job.hud.draw(c, w, h, job.start + s.timestamp * 1000)) marked++;
          await soundUpTo(s.timestamp);
          const f = new M.VideoSample(canvas, { timestamp: at, duration: s.duration });
          try { await vs.add(f); } finally { f.close(); }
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
      return { file, w, h, codec, frames, marked, silent, stored: sink.kind };
    } finally {
      if (sound) await sound.return();
      if (!done) { try { await output.cancel(); } catch {} await sink.discard(); }
    }
  }

  root.Exporter = { run, inspect, frameSize, bitrate, clear };
})(self);
