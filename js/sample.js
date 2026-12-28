// The flight and the scenery shown before you load your own files.
(function (root) {
  function flight() {
    const fixes = [], start = Date.UTC(2026, 6, 18, 11, 42, 0);
    let lat = 47.426, lon = 11.774, alt = 1860, head = 200, i = 0; // above Achensee, clear of the real ground
    const TURN = 60;
    const kx = 1 / (111195 * Math.cos(lat * Math.PI / 180)), ky = 1 / 111195;
    const step = (v, z, turn) => {
      head += turn; alt += z;
      lon += Math.sin((head + TURN) * Math.PI / 180) * v * kx; lat += Math.cos((head + TURN) * Math.PI / 180) * v * ky;
      fixes.push({ t: start + i++ * 1000, lat, lon, pAlt: Math.round(alt - 38), gAlt: Math.round(alt), valid: true });
    };
    const wob = k => Math.sin(i / k) * 0.35 + Math.sin(i / (k * 2.7)) * 0.3;
    for (let k = 0; k < 40; k++) step(0, 0, 0);
    const legs = [[70, 0, 10, -1.1], [260, 15, 9, 2.1], [330, -0.35, 11.4, -1.3], [340, -17, 9, 2.6], [420, 0.22, 12, -1.2],
      [210, 16, 9, 1.7], [480, 0.3, 11.2, -1.4], [180, -16, 9, 1.4], [560, 0.12, 10.8, -1.6]];
    for (const [n, turn, v, z] of legs) for (let k = 0; k < n; k++) {
      const drift = Math.abs(turn) > 5 ? Math.sin(head * Math.PI / 180) * 2.6 : 0;
      step(v + drift + wob(9), z + wob(7) * (Math.abs(turn) > 5 ? 2 : 1), turn + wob(13));
    }
    for (let k = 0; k < 30; k++) step(0, 0, 0);
    return new root.IGC.Track(fixes, { pilot: null, glider: null });
  }

  const ridge = (x, seed) => Math.sin(x * 1.3 + seed) * 0.5 + Math.sin(x * 2.9 + seed * 2.1) * 0.27 + Math.sin(x * 6.7 + seed * 3.7) * 0.13 + Math.sin(x * 15.1 + seed) * 0.05;

  function scene(c, W, H, s) {
    const look = (s.heading === null ? 200 : s.heading) * Math.PI / 180, up = (s.alt - 1500) / 3000;
    c.save();
    const sky = c.createLinearGradient(0, 0, 0, H * 0.6);
    sky.addColorStop(0, '#1767b0'); sky.addColorStop(1, '#a9dcec');
    c.fillStyle = sky; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,255,255,.85)';
    for (let k = 0; k < 7; k++) {
      const x = (((k * 0.9 - look) / (Math.PI * 2) * 3.2) % 3.2 + 3.2) % 3.2 * W - W * 0.6, y = H * (0.2 + (k * 37 % 17) / 90), r = H * (0.03 + (k * 13 % 7) / 170);
      c.beginPath();
      for (const [dx, dy, f] of [[-1.7, 0.25, 0.75], [-0.7, -0.15, 1.1], [0.5, -0.3, 1.25], [1.7, 0.2, 0.8]]) { c.moveTo(x + dx * r + r * f, y + dy * r); c.arc(x + dx * r, y + dy * r, r * f, 0, 7); }
      c.rect(x - 2.2 * r, y, 4.4 * r, r * 0.95); c.fill();
    }
    // Far to near: hazy blue giving way to forest.
    const bands = [['#8dbfd6', 0.44, 0.13, 1.1, 4], ['#5f9ab4', 0.5, 0.15, 1.7, 9], ['#3c7580', 0.6, 0.15, 2.5, 2], ['#2c6150', 0.74, 0.16, 3.6, 6], ['#1c4a37', 0.93, 0.15, 5.2, 11]];
    bands.forEach(([col, y, amp, k, seed], n) => {
      const top = px => H * (y + up * 0.16 * (n + 1) / 3) - ridge(px / H * k * 0.75 + Math.sin(look / 2) * k * 2.6, seed) * H * amp;
      c.fillStyle = col; c.beginPath(); c.moveTo(0, H);
      for (let x = 0; x <= W + 8; x += 8) c.lineTo(x, top(x));
      c.lineTo(W, H); c.fill();
      if (n < 2) { // snow on the far ridges
        c.fillStyle = n ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.8)'; c.beginPath();
        const line = H * (y - amp * 0.36);
        for (let x = 0; x <= W; x += 4) { const t = top(x); if (t < line) c.rect(x, t, 4.5, Math.min(line - t, H * 0.05) * (0.7 + 0.3 * Math.sin(x / 9))); }
        c.fill();
      }
    });
    // The wing above, with its lines.
    const cx = W / 2, sway = Math.sin(s.t / 1900) * W * 0.012, wy = -H * 0.05;
    c.strokeStyle = 'rgba(20,30,40,.55)'; c.lineWidth = Math.max(1, H / 700);
    c.beginPath();
    for (const d of [-0.24, -0.17, -0.1, 0.1, 0.17, 0.24]) { c.moveTo(cx + sway + W * d, H * (0.1 - Math.abs(d) * 0.1)); c.lineTo(cx + Math.sign(d) * W * 0.07, H * 1.02); }
    c.stroke();
    c.fillStyle = '#ff5a36'; c.beginPath();
    c.moveTo(cx + sway - W * 0.29, H * 0.09); c.quadraticCurveTo(cx + sway, wy - H * 0.02, cx + sway + W * 0.29, H * 0.09);
    c.quadraticCurveTo(cx + sway, H * 0.15, cx + sway - W * 0.29, H * 0.09); c.fill();
    c.strokeStyle = 'rgba(120,20,0,.35)'; c.beginPath();
    for (let d = -0.24; d <= 0.25; d += 0.04) { c.moveTo(cx + sway + W * d, H * (0.035 + d * d * 0.35)); c.lineTo(cx + sway + W * d, H * (0.118 - d * d * 0.2)); }
    c.stroke();
    c.restore();
  }

  root.Sample = { flight, scene };
})(self);
