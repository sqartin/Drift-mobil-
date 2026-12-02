// Medal calibration: the AI driver runs each path course with cars from every class (physics only, no
// rendering, 240 Hz), reporting lap time and the drift score it makes in the challenge time.
// node tools/calibrate.cjs [map...]   (dev server on :5173)
const { chromium } = require('playwright');
(async () => {
  const maps = process.argv.slice(2).length ? process.argv.slice(2) : ['touge', 'usui', 'night', 'akagi', 'canyon', 'circuit'];
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } });
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  await p.goto('http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
  await p.evaluate(() => window.__app.updateSettings({ quality: 'low', playMode: 'tandem' }));
  for (const m of maps) {
    await p.evaluate((m) => window.__app.startGame(m, 'ae86'), m);
    await p.waitForFunction(() => window.__app.game && window.__app.mode === 'game', null, { timeout: 300000 });
    await p.evaluate(() => { window.__app.game.paused = true; });
    for (const car of (process.env.CARS || 'ae86,s13,s15,r34,jza80').split(',')) {
      const r = await p.evaluate(async ({ car, m }) => {
        const g = window.__app.game, A = g.ai.constructor;
        const ai = new A(car, '#fff', g.track, g.allowedSpeed); await ai.load();
        const n = g.track.path.length;
        // start at the spawn
        let si = 0, bd = Infinity; g.track.path.forEach((q, i) => { const d = q.distanceToSquared(g.track.spawn.pos); if (d < bd) { bd = d; si = i; } });
        ai.placeAt(si, 0);
        const sc = new g.scorer.constructor();
        const DT = 1 / 240; let t = 0, prog = 0, last = ai.pathIndex, lap = null, score = null;
        const limit = { touge: 150, usui: 150, night: 120, circuit: 120, akagi: 300, canyon: 320 }[m];
        while (t < 400) {
          ai.drive(1 / 60, 0);
          for (let k = 0; k < 4; k++) { ai.step(DT); t += DT; }
          sc.update(1 / 60, ai.vehicle);
          let d = ai.pathIndex - last; if (d > n / 2) d -= n; if (d < -n / 2) d += n; last = ai.pathIndex; prog += d;
          if (lap === null && prog >= n - 2) lap = t;
          if (score === null && t >= limit) { sc.finalize(); score = sc.total; }
          if (lap !== null && score !== null) break;
        }
        ai.dispose();
        return { lap: lap && +lap.toFixed(1), score, maxAngle: Math.round(sc.maxAngle), km: +(sc.driftDistance / 1000).toFixed(2) };
      }, { car, m });
      console.log(m, car, JSON.stringify(r));
    }
  }
  await b.close();
})();
