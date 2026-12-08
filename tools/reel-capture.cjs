// Vertical (9:16) gameplay clips for social video, frame by frame on a virtual clock (dev server on :5173):
//   node tools/reel-capture.cjs '<json shot>' [outdir]
// shot: { map, car, playMode, camera, warm (s before recording), secs, fps, drift (auto handbrake entries), w, h, ui,
//         slow (slow motion factor), actions ([[frame, js], ...] on a menu), probe (print speed/angle while warming) }
// The page's clock (performance.now + requestAnimationFrame) is taken over once the run has started, so every
// frame advances the game by exactly 1/fps whatever the (slow, software) renderer manages: smooth footage.
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const shot = Object.assign({ map: 'touge', car: 's15', playMode: 'free', camera: 'chase', warm: 3, secs: 6, fps: 30, drift: true, w: 540, h: 960, ui: false, quality: 'high' }, JSON.parse(process.argv[2] || '{}'));
  const out = process.argv[3] || 'release/reel/raw';
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: shot.w, height: shot.h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  await p.addInitScript(([s]) => {
    const st = JSON.parse(localStorage.getItem('touge-drift-settings-v3') || '{}');
    Object.assign(st, { language: s.lang || 'en', quality: s.quality, car: s.car, gfxVersion: 2, adaptiveRes: false, playMode: s.playMode, camera: s.camera, fpsCap: 120, showGhost: false, guideLine: false, raceDifficulty: 'hard' }, s.settings || {});
    localStorage.setItem('touge-drift-settings-v3', JSON.stringify(st));
    localStorage.setItem('kaze-profile-v1', JSON.stringify({ tutorialDone: true, money: 248000, xp: 52000, level: 6, owned: ['ae86', 's13', 's15', 'fd', 'r34'] }));
    // virtual clock
    const rp = performance.now.bind(performance), rRAF = window.requestAnimationFrame.bind(window);
    let virt = false, vt = 0, q = [];
    performance.now = () => (virt ? vt : rp());
    window.requestAnimationFrame = (cb) => { if (virt) { q.push(cb); return q.length; } return rRAF(cb); };
    window.__virt = () => { vt = rp(); virt = true; };
    window.__step = (ms) => { if (window.__drive) window.__drive(ms / 1000); vt += ms; const cbs = q; q = []; for (const c of cbs) c(vt); };
  }, [shot]);
  await p.goto('http://localhost:5173/?ads=none');
  await p.addStyleTag({ content: `#rotate{display:none!important}` });
  await p.waitForSelector('.tap-start', { timeout: 180000 });
  await p.tap('.tap-start'); await p.waitForTimeout(2000);
  if (shot.menu) {
    // a menu screen (the garage studio): the virtual clock turns the car
    await p.evaluate((m) => window.__app.menus.show(m), shot.menu); await p.waitForTimeout(3000);
    // the start-up flow can put the main menu back on a slow machine: make sure the screen asked for is up
    if (await p.evaluate((m) => window.__app.menus.current !== m, shot.menu)) { await p.evaluate((m) => window.__app.menus.show(m), shot.menu); await p.waitForTimeout(2500); }
    console.log('screen', await p.evaluate(() => window.__app.menus.current));
  } else {
    await p.evaluate(([m, c]) => window.__app.startGame(m, c), [shot.map, shot.car]);
    await p.waitForFunction(() => window.__app.mode === 'game' && window.__app.game && window.__app.game.countdown <= 0, null, { timeout: 300000, polling: 500 });
    await p.evaluate(() => window.__app.menus.clearToasts());
  }
  if (!shot.ui) await p.addStyleTag({ content: `body *:not(canvas){visibility:hidden!important} canvas{visibility:visible!important} canvas.minimap,#hud canvas{visibility:hidden!important}` });
  else if (shot.uiCss) await p.addStyleTag({ content: shot.uiCss });
  await p.evaluate((s) => {
    window.__virt();
    if (s.menu) return;
    // the driver: full gas along the road; tight corners get a handbrake entry and the drift is held on throttle
    const g = window.__app.game, inp = window.__app.input, P = g.track.path, n = P.length;
    let hbT = -9, tRun = 0, sliding = false;
    const ang = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
    const hd = (i, k) => { const a = P[(i + n) % n], c = P[(i + k + n) % n]; return Math.atan2(c.x - a.x, c.z - a.z); };
    window.__drive = (dt) => {
      if (!window.__app.game || window.__app.mode !== 'game') return;
      if (!n) {
        // open area (car park, port yard): a straight run-up, a handbrake pull into the turn, then the slide is
        // held in a wide circle on the throttle (re-entered whenever it grips up)
        const v = g.vehicle, kmh = Math.abs(v.speed) * 3.6, dir = s.dir ?? 1;
        hbT -= dt; tRun += dt;
        if (!sliding && (kmh > (s.entry ?? 75) || tRun > (s.runUp ?? 5))) { sliding = true; hbT = s.hb ?? 0.45; }
        if (sliding && kmh > 30 && Math.abs(v.slipAngle) < 0.12 && hbT < -1.0) hbT = 0.3;
        inp.touch.throttle = 1; inp.touch.handbrake = hbT > 0 ? 1 : 0;
        inp.touch.steer = !sliding ? 0 : hbT > 0 ? dir : dir * (s.hold ?? 0);
        return;
      }
      g.distanceToRoad();
      const v = g.vehicle, spd = Math.abs(v.speed), kmh = spd * 3.6, i = g.pathIdx;
      const la = Math.round((7 + spd * 0.45) / 2), t = P[(i + la) % n];
      const q = v.quaternion, h = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
      const err = ang(Math.atan2(t.x - v.position.x, t.z - v.position.z) - h);
      const turn = ang(hd(i + 6, 8) - hd(i, 4));
      hbT -= dt;
      if (s.drift && Math.abs(turn) > (s.turn ?? 0.5) && kmh > (s.minKmh ?? 45) && Math.abs(v.rearSlip) < 0.15 && hbT < -1.2) hbT = s.hb ?? 0.35;
      inp.touch.throttle = 1;
      inp.touch.handbrake = hbT > 0 ? 1 : 0;
      const st = hbT > 0 ? Math.sign(err || turn) * 0.8 : err * 2.2 * (v.driftLatch > 0 ? 0.6 : 1);
      inp.touch.steer = Math.max(-1, Math.min(1, st));
    };
  }, shot);
  // slow: the game runs `slow` times slower than the video (smooth slow motion: the clock is ours)
  const dtMs = 1000 / shot.fps / (shot.slow || 1);
  const t0 = Date.now();
  // getting there: bigger steps (the physics sub-steps them), every one still drawn
  for (let f = 0; f < shot.warm * 20; f++) {
    const i = await p.evaluate((ms) => { window.__step(ms); const g = window.__app.game; return g ? { t: +(g.sessionTime ?? 0).toFixed(1), kmh: Math.round(Math.abs(g.vehicle.speed) * 3.6), slip: +(g.vehicle.slipAngle * 57.3).toFixed(0) } : {}; }, 50);
    if (shot.probe && f % 5 === 0) console.log('P', JSON.stringify(i));
  }
  console.log('warm', ((Date.now() - t0) / 1000).toFixed(1) + 's');
  const N = Math.round(shot.secs * shot.fps), t1 = Date.now();
  const log = [];
  const actions = shot.actions || [];
  for (let f = 0; f < N; f++) {
    // scripted taps on a menu: [frame, js]
    for (const [at, js] of actions) if (at === f) await p.evaluate(js).catch((e) => console.log('action', at, e.message));
    const info = await p.evaluate((ms) => { window.__step(ms); const g = window.__app.game; return g ? { kmh: Math.round(Math.abs(g.vehicle.speed) * 3.6), slip: +(g.vehicle.slipAngle * 57.3).toFixed(0), score: g.scorer?.total ?? 0 } : {}; }, dtMs);
    await p.screenshot({ path: `${out}/f${String(f).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 92 });
    log.push(info);
    if (f % 30 === 0) console.log(f, JSON.stringify(info), ((Date.now() - t1) / (f + 1) / 1000).toFixed(2) + 's/frame');
  }
  fs.writeFileSync(`${out}/log.json`, JSON.stringify(log));
  await b.close();
})();
