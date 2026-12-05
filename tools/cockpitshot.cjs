// node tools/cockpitshot.cjs outdir [cars] — in-game cockpit view at phone aspect (straight, full left, full right)
// in-game cockpit view at phone aspect: straight, steering left, steering right, looking left
const { chromium } = require('playwright');
const [out, cars = 'ae86'] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const car of cars.split(',')) {
    const p = await b.newPage({ viewport: { width: 915, height: 412 } });
    p.on('pageerror', (e) => console.log('pageerror', e.message));
    await p.goto(`http://localhost:5173/dev/play.html?quality=${process.env.Q || 'high'}&map=${process.env.MAP || 'touge'}&car=${car}&cam=cockpit`);
    await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
    const imgs = await p.evaluate(async () => {
      window.manual = true; document.getElementById('info').style.display = 'none';
      const g = window.game, t = g.input.touch; g.restart(); g.countdown = 0; g.rig.mode = 'cockpit';
      const out = {}; const snap = (n) => { out[n] = document.querySelector('canvas').toDataURL('image/jpeg', 0.85); };
      for (let i = 0; i < 90; i++) { t.throttle = 0.7; t.steer = 0; g.frame(1 / 60); } snap('a-straight');
      for (let i = 0; i < 40; i++) { t.throttle = 0.5; t.steer = 1; g.frame(1 / 60); } snap('b-left');
      for (let i = 0; i < 60; i++) { t.throttle = 0.5; t.steer = -1; g.frame(1 / 60); } snap('c-right');
      for (let i = 0; i < 40; i++) { t.steer = 0; t.throttle = 0.4; g.rig.orbit = 0.75; g.rig.sinceDrag = 0; g.frame(1 / 60); } snap('d-look-left');
      g.rig.mode = 'close';
      for (let i = 0; i < 50; i++) { t.steer = 0; t.throttle = 0.4; g.rig.orbit = -1.25; g.rig.sinceDrag = 0; g.frame(1 / 60); } snap('e-outside');
      return out;
    });
    const fs = require('fs');
    for (const [n, u] of Object.entries(imgs)) fs.writeFileSync(`${out}/${car}-${n}.jpg`, Buffer.from(u.split(',')[1], 'base64'));
    console.log(car, 'ok'); await p.close();
  }
  await b.close();
})();
