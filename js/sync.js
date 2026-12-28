// Works out which UTC moment the first video frame belongs to.
(function (root) {
  const IGC = root.IGC || require('./igc.js');
  const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };

  const good = g => g.fix >= 2 && g.dop < 10 && (g.lat || g.lon);

  // From GPS: each stamped sample says "video second t was UTC u"; the median ignores the odd bad one.
  function fromGps(gps) {
    const starts = gps.filter(g => good(g) && g.utc).map(g => g.utc - g.t * 1000);
    if (starts.length < 2) return null;
    const m = median(starts);
    const near = starts.filter(s => Math.abs(s - m) < 3000);
    return near.length >= starts.length / 2 ? m : null;
  }

  // How far the camera's GPS was from the logged track at the matched time, in metres.
  function mismatch(track, gps, start) {
    const d = [];
    for (const g of gps) {
      const t = start + g.t * 1000;
      if (!good(g) || t < track.start || t > track.end) continue;
      const p = track.at(t);
      d.push(IGC.dist(p.lat, p.lon, g.lat, g.lon));
    }
    return d.length >= 5 ? median(d) : null;
  }

  const overlap = (track, start, dur) =>
    Math.max(0, Math.min(track.end, start + dur * 1000) - Math.max(track.start, start)) / (dur * 1000);

  // From the camera clock: it is set to local time but stored as if it were UTC, so take the
  // phone's zone on that date first, then UTC as written, then any whole-hour zone that fits.
  function fromClock(track, created, dur, tzMinutes) {
    const zones = [tzMinutes(created), 0];
    for (let h = 1; h <= 14; h++) zones.push(h * 60, -h * 60);
    for (const z of zones) {
      const s = created - z * 60000;
      if (overlap(track, s, dur) > 0) return { start: s, zone: z, guessed: z !== zones[0] };
    }
    return null;
  }

  function solve(track, tel, dur, tzMinutes) {
    tzMinutes = tzMinutes || (ms => -new Date(ms).getTimezoneOffset());
    const g = fromGps(tel.gps);
    if (g !== null) {
      const cover = overlap(track, g, dur);
      return { method: 'gps', start: g, cover, apart: cover > 0 ? mismatch(track, tel.gps, g) : null };
    }
    if (tel.created) {
      const c = fromClock(track, tel.created, dur, tzMinutes);
      if (c) return { method: 'clock', cover: overlap(track, c.start, dur), ...c };
    }
    return { method: 'none', start: track.t[track.takeoff], cover: overlap(track, track.t[track.takeoff], dur) };
  }

  root.Sync = { solve, fromGps, fromClock, mismatch, overlap };
  if (typeof module === 'object') module.exports = root.Sync;
})(typeof self !== 'undefined' ? self : globalThis);
