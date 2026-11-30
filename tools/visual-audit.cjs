// Drives every map with a path-following bot inside the real app and screenshots mid-run.
const { chromium, devices } = require('playwright');
(async () => {
  const out = process.argv[2];
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => { errs.push(e.message); console.log('pageerror', e.message); });
  p.on('console', (m) => { if (m.type() === 'error') { errs.push(m.text()); console.log('console.error', m.text().slice(0, 160)); } });
  await p.goto('http://localhost:5173/');
  await p.waitForFunction(() => window.__ready, null, { timeout: 120000 });
  await p.tap('.tap-start'); await p.waitForTimeout(800);
  const maps = [['touge', 's15'], ['night', 'ae86'], ['industrial', 'fd'], ['parking', 'r34']];
  for (const [map, car] of maps) {
    await p.evaluate(([m, c]) => { window.__app.updateSettings({ map: m, car: c }); return window.__app.startGame(m, c); }, [map, car]);
    await p.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 240000 });
    for (const [i, secs] of [[1, 6], [2, 9]]) {
      const st = await p.evaluate(async (secs) => {
        const g = window.__app.game, inp = window.__app.input; g.simOnly = true;
        const path = g.track.path; const THREE_ = g.vehicle.position.constructor;
        let idx = 0, bd = Infinity; path.forEach((q, k) => { const d = (q.x - g.vehicle.position.x) ** 2 + (q.z - g.vehicle.position.z) ** 2; if (d < bd) { bd = d; idx = k; } });
        for (let f = 0; f < secs * 60; f++) {
          const v = g.vehicle; inp.touch.throttle = 1;
          if (path.length) {
            let best = idx, bdd = Infinity; for (let k = -20; k <= 40; k++) { const j = (idx + k + path.length) % path.length; const d = (path[j].x - v.position.x) ** 2 + (path[j].z - v.position.z) ** 2; if (d < bdd) { bdd = d; best = j; } } idx = best;
            const a = path[(idx + Math.round(8 + Math.abs(v.speed) * 0.55)) % path.length];
            const fx = 2 * (v.quaternion.x * v.quaternion.z + v.quaternion.w * v.quaternion.y), fz = 1 - 2 * (v.quaternion.x ** 2 + v.quaternion.y ** 2);
            let e = Math.atan2(a.x - v.position.x, a.z - v.position.z) - Math.atan2(fx, fz); while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI;
            inp.touch.steer = Math.max(-1, Math.min(1, e * 2.2));
          } else { inp.touch.steer = f % 240 < 120 ? 0.7 : -0.2; inp.touch.handbrake = f % 240 === 100 ? 1 : 0; }
          g.frame(1 / 60);
        }
        g.simOnly = false; inp.touch.handbrake = 0;
        return { kmh: Math.round(g.hud.kmh), gear: g.hud.gear, score: g.scorer.total };
      }, secs);
      await p.evaluate(() => { for (let k = 0; k < 3; k++) window.__app.game.frame(1 / 60); });
      await p.waitForTimeout(400);
      await p.screenshot({ path: `${out}/${map}-${i}.png` });
      console.log(map, i, JSON.stringify(st));
    }
    await p.evaluate(() => { window.__app.input.touch.throttle = 0; window.__app.input.touch.steer = 0; });
  }
  console.log('errors', errs.length);
  await b.close();
})();
