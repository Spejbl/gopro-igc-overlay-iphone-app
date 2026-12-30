// The user's own flights, kept in this browser (IndexedDB). Nothing leaves the device.
// 'flights' holds what the list shows, 'files' the IGC text, so listing stays quick with many flights.
(function (root) {
  let opening = null;
  const db = () => opening || (opening = new Promise((ok, no) => {
    const r = indexedDB.open('letova-data', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('flights', { keyPath: 'id' }); r.result.createObjectStore('files'); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; r.result.onclose = () => { opening = null; }; ok(r.result); };
    r.onerror = () => no(r.error);
  }).catch(e => { opening = null; throw e; }));
  // Runs work(flights, files) in one transaction and gives the result of the request it returns.
  const run = async (mode, work) => {
    const t = (await db()).transaction(['flights', 'files'], mode);
    return new Promise((ok, no) => {
      const out = work(t.objectStore('flights'), t.objectStore('files'));
      t.oncomplete = () => ok(out && out.result); t.onerror = t.onabort = () => no(t.error || new Error('Uložení se nepovedlo.'));
    });
  };

  const idOf = t => [t.start, t.end, t.n].join('-'); // the same flight added twice is one flight
  const list = async () => (await run('readonly', f => f.getAll())).sort((a, b) => b.start - a.start);
  const text = id => run('readonly', (f, files) => files.get(id));
  const remove = id => run('readwrite', (f, files) => { f.delete(id); files.delete(id); });
  async function save(track, name, igc) {
    const id = idOf(track), old = await run('readonly', f => f.get(id));
    let top = -Infinity;
    for (const v of track.altGps) if (v > top) top = v;
    await run('readwrite', (f, files) => {
      f.put({ id, name, start: track.start, end: track.end, airtime: track.t[track.landing] - track.t[track.takeoff], top, videos: old ? old.videos : {} });
      files.put(igc, id);
    });
    try { navigator.storage.persist().catch(() => {}); } catch {}
    return id;
  }
  // Where a video was placed by hand in this flight; start null forgets it.
  const place = (id, video, start) => run('readwrite', f => {
    const r = f.get(id);
    r.onsuccess = () => { const v = r.result; if (!v) return; if (start === null) delete v.videos[video]; else v.videos[video] = start; f.put(v); };
  });
  const placed = async (id, video) => { const v = await run('readonly', f => f.get(id)); return v && v.videos[video]; };

  root.Flights = { idOf, list, text, save, remove, place, placed };
})(self);
