// node tools/dragshot.cjs outdir [cars] — cockpit view and the cigarette drag animation (rest, hand coming up,
// drawing, breathing out) from inside and outside. env Q=<tier> (default low), MAP, INTERIOR=0 for the plain kit
const { chromium } = require('playwright');
const [out, cars = 'ae86'] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const car of cars.split(',')) {
    const p = await b.newPage({ viewport: { width: 915, height: 412 } });
    p.on('pageerror', (e) => console.log('pageerror', e.message));
    await p.goto(`http://localhost:5173/dev/play.html?quality=${process.env.Q || 'low'}&map=${process.env.MAP || 'touge'}&car=${car}&cam=cockpit&interior=${process.env.INTERIOR || 1}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
    const imgs = await p.evaluate(async () => {
      window.manual = true; document.getElementById('info').style.display = 'none';
      const g = window.game, t = g.input.touch; g.restart(); g.countdown = 0; g.rig.mode = 'cockpit';
      const arms = g.cockpit.arms; arms.nextDrag = 1e9;
      const out = {}; const snap = (n) => { out[n] = document.querySelector('canvas').toDataURL('image/jpeg', 0.88); };
      const run = (n, thr = 0.5, steer = 0) => { for (let i = 0; i < n; i++) { t.throttle = thr; t.steer = steer; g.frame(1 / 60); } };
      run(60, 0.7); snap('a-rest');
      if (!window.FAST) { run(25, 0.5, 1); snap('b-steer-left'); run(30, 0.5, -1); snap('c-steer-right'); run(20, 0.4, 0); }
      arms.nextDrag = 0; run(20, 0.3); snap('d-up');
      run(50, 0.3); snap('e-draw');
      run(62, 0.3); snap('f-down');
      run(30, 0.3); snap('g-exhale');
      g.rig.mode = 'close'; arms.dragT = -1; arms.nextDrag = 0;
      for (let i = 0; i < 70; i++) { t.steer = 0; t.throttle = 0.3; g.rig.orbit = -1.25; g.rig.sinceDrag = 0; g.frame(1 / 60); } snap('h-outside-draw');
      return out;
    });
    const fs = require('fs');
    for (const [n, u] of Object.entries(imgs)) fs.writeFileSync(`${out}/${car}-${n}.jpg`, Buffer.from(u.split(',')[1], 'base64'));
    console.log(car, 'ok'); await p.close();
  }
  await b.close();
})();
