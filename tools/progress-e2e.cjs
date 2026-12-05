// Progression / retention features on an emulated landscape phone. node tools/progress-e2e.cjs <outdir> [baseUrl]
const { chromium, devices } = require('playwright');
(async () => {
  const [out, base = 'http://localhost:4173/'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('console.error', m.text().slice(0, 200)); } });
  p.on('pageerror', (e) => { errors.push(e.message); console.log('pageerror', e.message); });
  const shot = (n) => p.screenshot({ path: `${out}/${n}.png` });
  await p.goto(base);
  await p.waitForFunction(() => window.__ready, null, { timeout: 120000 });
  await p.evaluate(() => window.__app.updateSettings({ quality: 'low' }));
  await p.tap('.tap-start'); await p.waitForTimeout(1200);
  await shot('p01-menu-toast');
  console.log('pchip', await p.textContent('#menu [data-m=pchip]'), '| toast', await p.textContent('#menu [data-m=toast]'));
  // events
  await p.tap('#menu nav button[data-go=events]'); await p.waitForTimeout(500); await shot('p02-events-daily');
  for (const k of ['weekly', 'missions', 'ach', 'records']) { await p.tap(`#events .cats button[data-k=${k}]`); await p.waitForTimeout(300); await shot('p03-events-' + k); }
  await p.tap('#events .back'); await p.waitForTimeout(400);
  // car select: locked car
  await p.tap('#menu nav button[data-go=cars]'); await p.waitForTimeout(1200);
  for (let i = 0; i < 2; i++) { await p.tap('#cars [data-m=next]'); await p.waitForTimeout(1200); }
  await shot('p04-cars-locked');
  console.log('lock', await p.textContent('#cars [data-m=lock]'));
  await p.tap('#cars .back'); await p.waitForTimeout(500);
  // settings -> developer: money + unlock
  await p.tap('#menu nav button[data-go=settings]'); await p.waitForTimeout(500);
  await p.tap('#settings .cats button[data-k=dev]'); await p.waitForTimeout(300);
  await p.tap('#settings [data-dev=m100k]'); await p.tap('#settings [data-dev=cars]'); await p.waitForTimeout(300);
  await shot('p05-dev');
  // controls: layout editor
  await p.tap('#settings .cats button[data-k=controls]'); await p.waitForTimeout(300);
  await p.tap('#settings [data-m=editLayout]'); await p.waitForTimeout(500);
  await shot('p06-edit-layout');
  const eb = await p.locator('[data-c=ebrake]').boundingBox();
  await p.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2); await p.mouse.down();
  await p.mouse.move(eb.x + eb.width / 2 - 60, eb.y + eb.height / 2 - 40, { steps: 6 }); await p.mouse.up();
  await p.locator('.editbar [data-e=size]').fill('1.4'); await p.waitForTimeout(200);
  await shot('p07-edit-moved');
  await p.tap('.editbar [data-e=done]'); await p.waitForTimeout(400);
  console.log('layout saved', JSON.stringify(await p.evaluate(() => window.__app.settings().controlLayout.ebrake)));
  // reset layout to the default for the drive
  await p.evaluate(() => window.__app.updateSettings({ controlLayout: {} }));
  await p.tap('#settings .back'); await p.waitForTimeout(400);
  // garage upgrades
  await p.tap('#menu nav button[data-go=garage]'); await p.waitForTimeout(1200);
  await p.tap('#garage .tabs button[data-t=tune]'); await p.waitForTimeout(300);
  await p.tap('#garage [data-part=engine]'); await p.waitForTimeout(300);
  await shot('p08-garage-upgrades');
  await p.tap('#garage [data-m=done]'); await p.waitForTimeout(600);
  // maps: tandem
  await p.tap('#menu nav button.primary'); await p.waitForTimeout(800);
  await p.tap('#maps [data-m=mode]'); await p.waitForTimeout(200); await p.tap('#maps .modeseg [data-mode=tandem]'); await p.waitForTimeout(200);
  await shot('p09-maps');
  await p.tap('#maps [data-m=go]');
  await p.waitForFunction(() => window.__app.game && document.getElementById('hud').classList.contains('active'), null, { timeout: 240000 });
  await p.waitForTimeout(800);
  await shot('p10-game-tutorial');
  const gas = await p.locator('[data-c=gas]').boundingBox();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: gas.x + gas.width / 2, y: gas.y + gas.height / 2, id: 1 }] });
  await p.waitForTimeout(5000);
  await shot('p11-tandem');
  console.log('game', JSON.stringify(await p.evaluate(() => { const g = window.__app.game; return { kmh: g.hud.kmh.toFixed(0), ai: !!g.ai, aiKmh: g.ai ? (Math.abs(g.ai.vehicle.speed) * 3.6).toFixed(0) : null, zones: g.zones?.zones.length, tandem: g.hud.tandem, tut: document.querySelector('.tutorial .tt')?.textContent }; })));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.tap('[data-q=pauseBtn]'); await p.waitForTimeout(600);
  await p.tap('#pause [data-a=photo]'); await p.waitForTimeout(600);
  await p.mouse.move(600, 200); await p.mouse.down(); await p.mouse.move(400, 260, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(500);
  await shot('p12-photo');
  await p.tap('.photobar [data-p=exit]'); await p.waitForTimeout(500);
  await p.tap('#pause [data-a=quit]'); await p.waitForTimeout(900);
  await shot('p13-results');
  console.log('rewards', await p.textContent('#results [data-m=rewards]'));
  console.log('errors', errors.length);
  await b.close();
})();
