// The website's hero picture: a drift on Kuroyama Pass without the HUD and the touch controls.
//   dev server on :5173, then: node tools/site-hero.cjs [outdir]
const { chromium } = require('playwright');
(async () => {
  const [out = 'site/assets/img'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await p.addInitScript(() => {
    const s = JSON.parse(localStorage.getItem('touge-drift-settings-v3') || '{}');
    Object.assign(s, { language: 'tr', quality: 'high', car: 's15', gfxVersion: 2, adaptiveRes: false, musicDrive: 'off' });
    localStorage.setItem('touge-drift-settings-v3', JSON.stringify(s));
    localStorage.setItem('kaze-profile-v1', JSON.stringify({ tutorialDone: true, money: 248000, xp: 52000, level: 6, owned: ['ae86', 's13', 's15', 'fd', 'r34'] }));
  });
  await p.goto('http://localhost:5173/?ads=none');
  await p.waitForSelector('.tap-start', { timeout: 180000 });
  await p.tap('.tap-start'); await p.waitForTimeout(2500);
  await p.evaluate(() => window.__app.startGame('touge', 's15'));
  await p.waitForFunction(() => window.__app.mode === 'game' && window.__app.game && window.__app.game.countdown <= 0, null, { timeout: 180000 });
  // everything but the 3D view out of sight
  const clean = () => p.evaluate(() => {
    const cvs = [...document.querySelectorAll('canvas')], main = cvs.sort((a, c) => c.width * c.height - a.width * a.height)[0];
    for (const el of document.body.querySelectorAll('*')) if (el !== main && !el.contains(main)) el.style.visibility = 'hidden';
  });
  await p.keyboard.down('w');
  await p.waitForFunction(() => Math.abs(window.__app.game.vehicle.speed) * 3.6 > 60, null, { timeout: 60000 }).catch(() => {});
  await p.keyboard.down('d'); await p.keyboard.down('Space'); await p.waitForTimeout(350); await p.keyboard.up('Space');
  for (let i = 0; i < 6; i++) { await p.waitForTimeout(i ? 200 : 500); await clean(); await p.screenshot({ path: `${out}/hero-${i}.png` }); }
  await p.keyboard.up('d'); await p.keyboard.up('w');
  await b.close();
})();
