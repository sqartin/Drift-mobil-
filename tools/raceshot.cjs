// node tools/raceshot.cjs outdir [race|battle] [map] [difficulty]  (dev server on :5173)
// Walks the race flow in Turkish on a phone-sized screen: course select in the race mode, the mode sheet,
// the grid + countdown, the race with an autopilot on the player's car, the flag and the results.
// Prints page errors, untranslated strings and the outcome. env Q (quality, default low), LEN (1..3), REAL=1
const { chromium } = require('playwright');
(async () => {
  const [out, kind = 'race', map = 'touge', diff = 'easy'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  let errors = 0;
  p.on('pageerror', (e) => { errors++; console.log('pageerror:', e.message); });
  await p.addInitScript(({ q, kind, diff, len }) => {
    if (sessionStorage.getItem('rs')) return; sessionStorage.setItem('rs', '1');
    const s = JSON.parse(localStorage.getItem('touge-drift-settings-v3') || '{}');
    Object.assign(s, { language: 'tr', quality: q, playMode: kind, raceDifficulty: diff, raceLength: len, car: 's13', gfxVersion: 2, shadows: q !== 'perf', postFx: false, playerName: 'Sen' });
    localStorage.setItem('touge-drift-settings-v3', JSON.stringify(s));
    localStorage.setItem('kaze-profile-v1', JSON.stringify({ tutorialDone: true, money: 5000 }));
  }, { q: process.env.Q || 'low', kind, diff, len: +(process.env.LEN || 1) });
  await p.goto('http://localhost:5173/');
  await p.waitForSelector('.tap-start', { timeout: 120000 });
  await p.screenshot({ path: `${out}/1-boot.png` });
  await p.tap('.tap-start'); await p.waitForTimeout(2500);
  await p.screenshot({ path: `${out}/2-menu.png` });
  await p.tap('#menu nav button.primary'); await p.waitForTimeout(700);
  await p.tap(`#modes [data-mode=${kind}]`); await p.waitForTimeout(300);
  await p.screenshot({ path: `${out}/4-modes.png` });
  await p.tap('#modes [data-m=next]'); await p.waitForTimeout(700);
  await p.evaluate((map) => { const cards = [...document.querySelectorAll('#maps .mapcard')]; const i = ['touge', 'usui', 'night', 'akagi', 'canyon', 'circuit', 'industrial', 'parking'].indexOf(map); cards[i].click(); }, map);
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${out}/3-maps.png` });
  await p.tap('#maps [data-m=go]');
  await p.waitForFunction(() => window.__app.game && window.__app.mode === 'game', null, { timeout: 300000 });
  await p.waitForTimeout(1200);
  await p.screenshot({ path: `${out}/5-grid.png` });
  // autopilot for the player's car: full gas (the braking assist handles the corners), steer at the path ahead
  await p.evaluate(() => {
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
  const state = () => p.evaluate(() => { const g = window.__app.game; return g && g.race ? { t: +g.race.time.toFixed(1), pos: g.race.playerPos(), st: g.race.standings().map((s) => [s.name, s.gapM, s.score, s.finish && +s.finish.toFixed(1)]), kmh: Math.round(g.vehicle.speed * 3.6), over: g.race.over, fps: g.hud.fps } : null; });
  for (let i = 0; i < 4; i++) { await p.waitForTimeout(i ? 6000 : 4500); await p.screenshot({ path: `${out}/6-race-${i}.png` }); console.log(JSON.stringify(await state())); }
  // skip to the end of the race: put the player on the last metres (race) / the last seconds (battle)
  // (REAL=1: drive the whole race instead)
  if (!process.env.REAL) await p.evaluate(() => { const R = window.__app.game.race; if (R.kind === 'race') R.racers[0].tracker.prog = R.goal - 12; else R.time = R.length - 3; });
  await p.waitForFunction(() => !window.__app.game || window.__app.game.race.over, null, { timeout: 400000 });
  console.log(JSON.stringify(await state()));
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${out}/7-flag.png` });
  await p.waitForFunction(() => document.querySelector('#results.active'), null, { timeout: 30000 });
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/8-results.png` });
  console.log('results:', await p.evaluate(() => document.querySelector('#results [data-m=rewards]').innerText.replace(/\n/g, ' | ')));
  console.log('profile:', await p.evaluate(() => { const P = JSON.parse(localStorage.getItem('kaze-profile-v1')); return JSON.stringify({ money: P.money, race: P.race }); }));
  console.log('untranslated:', JSON.stringify(await p.evaluate(() => [...(window.__i18nMissing || [])])));
  console.log('errors', errors);
  await b.close();
})();
