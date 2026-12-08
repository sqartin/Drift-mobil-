// Google Play phone screenshots, 1920x1080 PNG, 8 per language, from the running game (dev server on :5173):
//   node tools/store-shots.cjs [lang=en] [outdir=release/play-listing/<lang>]
// menu, game modes, roads, garage, a drift on Kuroyama Pass, a race on Usui, the night run, a rally stage.
const { chromium } = require('playwright');
(async () => {
  const lang = process.argv[2] || 'en';
  const out = process.argv[3] || `release/play-listing/${lang}`;
  require('fs').mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const open = async (extra = {}) => {
    const p = await b.newPage({ viewport: { width: 960, height: 540 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await p.addInitScript(([lang, extra]) => {
      const s = JSON.parse(localStorage.getItem('touge-drift-settings-v3') || '{}');
      Object.assign(s, { language: lang, quality: 'high', car: 's15', gfxVersion: 2, adaptiveRes: false, playMode: 'free' }, extra);
      localStorage.setItem('touge-drift-settings-v3', JSON.stringify(s));
      localStorage.setItem('kaze-profile-v1', JSON.stringify({ tutorialDone: true, money: 248000, xp: 52000, level: 6, owned: ['ae86', 's13', 's15', 'fd', 'r34'] }));
    }, [lang, extra]);
    await p.goto('http://localhost:5173/?ads=none');
    await p.waitForSelector('.tap-start', { timeout: 180000 });
    await p.tap('.tap-start'); await p.waitForTimeout(2500);
    return p;
  };
  const shot = async (p, n) => { await p.evaluate(() => window.__app.menus.clearToasts()); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/${n}.png` }); console.log(lang, n); };
  const drive = async (p, map, { auto = true, slide = true, kmh = 60 } = {}) => {
    await p.evaluate((m) => window.__app.startGame(m, 's15'), map);
    await p.waitForFunction(() => window.__app.mode === 'game' && window.__app.game && window.__app.game.countdown <= 0, null, { timeout: 240000 });
    await p.evaluate(() => window.__app.menus.clearToasts());
    if (auto) await p.evaluate(() => {
      // follow the road at full throttle (the braking assist slows for the corners)
      const g = window.__app.game, inp = window.__app.input, P = g.track.path, n = P.length;
      window.__auto = setInterval(() => {
        if (!window.__app.game || window.__app.mode !== 'game') return;
        g.distanceToRoad();
        const v = g.vehicle, la = Math.round((7 + Math.abs(v.speed) * 0.45) / 2), t = P[(g.pathIdx + la) % n];
        const q = v.quaternion, h = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
        let d = Math.atan2(t.x - v.position.x, t.z - v.position.z) - h; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        inp.touch.steer = Math.max(-1, Math.min(1, d * 2.2)); inp.touch.throttle = 1;
      }, 16);
    });
    await p.keyboard.down('w');
    // the headless browser runs slower than real time: wait for a speed, not a time
    await p.waitForFunction((k) => Math.abs(window.__app.game.vehicle.speed) * 3.6 > k, kmh, { timeout: 120000 }).catch(() => {});
    if (slide) { await p.keyboard.down('Space'); await p.waitForTimeout(300); await p.keyboard.up('Space'); await p.waitForTimeout(600); }
  };

  let p;
  if (!process.env.ONLY) {
  p = await open();
  await shot(p, '1-menu');
  await p.tap('#menu nav button.primary'); await p.waitForTimeout(800); await shot(p, '2-modes');
  await p.tap('#modes [data-m=next]'); await p.waitForTimeout(900); await shot(p, '3-roads');
  await p.evaluate(() => window.__app.menus.show('garage')); await p.waitForTimeout(2200); await shot(p, '4-garage');
  // the drift: up to the first corner, then a handbrake entry (as in store-listing.cjs)
  await p.evaluate(() => window.__app.startGame('touge', 's15'));
  await p.waitForFunction(() => window.__app.mode === 'game' && window.__app.game && window.__app.game.countdown <= 0, null, { timeout: 240000 });
  await p.keyboard.down('w');
  await p.waitForFunction(() => Math.abs(window.__app.game.vehicle.speed) * 3.6 > 60, null, { timeout: 60000 }).catch(() => {});
  await p.keyboard.down('d'); await p.keyboard.down('Space'); await p.waitForTimeout(350); await p.keyboard.up('Space'); await p.waitForTimeout(700);
  await shot(p, '5-drift');
  await p.keyboard.up('d'); await p.keyboard.up('w');
  await p.close();
  }

  const only = process.env.ONLY ? process.env.ONLY.split(',') : null, want = (n) => !only || only.includes(n);
  if (want('race')) { p = await open({ playMode: 'race' }); await drive(p, 'usui', { slide: false, kmh: 45 }); await shot(p, '6-race'); await p.close(); }
  if (want('night')) { p = await open(); await drive(p, 'night', { kmh: 65 }); await shot(p, '7-night'); await p.close(); }
  if (want('rally')) { p = await open(); await drive(p, 'akagi', { kmh: 65 }); await shot(p, '8-rally'); await p.close(); }
  await b.close();
})();
