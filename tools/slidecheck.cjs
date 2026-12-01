// node tools/slidecheck.cjs [base] [map] [car] — a scripted driver laps the course (touch input path, full gas,
// braking assist) and reports how much the car really slides (rear-axle slip) and how fast it gets round
const { chromium } = require('playwright');
(async () => {
  const [base = 'http://localhost:5173/', map = 'touge', car = 's15'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 320, height: 160 } });
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  await p.goto(`${base}dev/play.html?quality=low&map=${map}&car=${car}`);
  await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
  console.log(base, map, car, await p.evaluate(() => {
    window.manual = true; const g = window.game; g.simOnly = true; g.restart(); g.rig.reset(); const v = g.vehicle, V = v.position.constructor, Q = v.quaternion.constructor, path = g.track.path, t = g.input.touch;
    let pi = 0; for (let i = 0, b = 1e9; i < path.length; i++) { const d = path[i].distanceToSquared(v.position); if (d < b) { b = d; pi = i; } }
    const sl = [], ca = []; const cam = g.r.camera; let dist = 0, prev = v.position.clone(), over6 = 0, over12 = 0, n = 0, maxS = 0, resp = 0;
    for (let f = 0; f < 60 * 90; f++) {
      let best = 1e9; for (let k = -20; k <= 20; k++) { const i = (pi + k + path.length) % path.length; const d = path[i].distanceToSquared(v.position); if (d < best) { best = d; pi = i; } }
      const tg = path[(pi + Math.round((8 + Math.abs(v.speed) * 0.5) / 2)) % path.length];
      const l = new V().subVectors(tg, v.position).applyQuaternion(new Q().copy(v.quaternion).invert());
      t.steer = Math.max(-1, Math.min(1, Math.atan2(l.x, l.z) * 2.4)); t.throttle = 1;
      g.frame(1 / 60);
      const d = v.position.distanceTo(prev); if (d > 8) resp++; else dist += d; prev.copy(v.position);
      if (Math.abs(v.speed) > 8) {
        // how far the camera view is turned away from the car's heading (what the player sees as "sideways")
        const cf = new V(0, 0, -1).applyQuaternion(cam.quaternion), hf = new V(0, 0, 1).applyQuaternion(v.quaternion);
        const a = Math.abs(Math.atan2(cf.x * hf.z - cf.z * hf.x, cf.x * hf.x + cf.z * hf.z)) * 57.3;
        if (Math.abs(v.rearSlip) * 57.3 < 4) ca.push(a); // only while the car is NOT sliding
        const s = Math.abs(v.rearSlip) * 57.3; n++; if (s > 6) over6++; if (s > 12) over12++; maxS = Math.max(maxS, s); sl.push(s); }
    }
    sl.sort((a, b) => a - b); ca.sort((a, b) => a - b);
    return JSON.stringify({ km: +(dist / 1000).toFixed(2), rearSlipP50: +sl[Math.floor(sl.length * 0.5)].toFixed(1), p95: +sl[Math.floor(sl.length * 0.95)].toFixed(1), max: +maxS.toFixed(0), pctOver6deg: +(over6 / n * 100).toFixed(1), pctOver12deg: +(over12 / n * 100).toFixed(1), respawns: resp, camTurnedWhileGrippingP50: +ca[Math.floor(ca.length * 0.5)].toFixed(1), camTurnedP95: +ca[Math.floor(ca.length * 0.95)].toFixed(1) });
  }));
  await b.close();
})();
