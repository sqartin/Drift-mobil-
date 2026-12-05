// node tools/govflow.cjs outdir [quality] — real app: race with the governor running (SwiftShader is slow, so it walks down the
// ladder), back to the menu (full resolution again), second race (the reached rung is baked behind the loading screen).
const { chromium } = require('playwright');
const [out, quality = 'medium'] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 1, hasTouch: true });
  const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(process.env.BASE || 'http://localhost:5173');
  await p.waitForFunction(() => window.__ready, null, { timeout: 240000 });
  const state = () => p.evaluate(() => { const a = window.__app, r = a.renderer, c = r.canvas; return { mode: a.mode, level: r.governorLevel, scale: r.dynScale, shadows: r.shadowsActive, baked: [r.bakedPost, r.bakedShadows], buf: [c.width, c.height], drawn: [r.subW, r.subH], css: [c.style.width, c.style.height], fps: +r.measuredFps.toFixed(1), q: a.settings().quality, saved: localStorage.getItem('kaze-governor-v1') }; });
  await p.evaluate((q) => { const a = window.__app; localStorage.removeItem('kaze-governor-v1'); a.updateSettings({ quality: q, resolutionScale: 0.9, shadows: q !== 'perf', postFx: q === 'medium' || q === 'high', adaptiveRes: true, fpsCap: 60 }); a.renderer.applySettings(a.settings()); }, quality);
  console.log('menu     ', JSON.stringify(await state()));
  await p.evaluate(() => window.__app.startGame('touge', 's15'));
  await p.waitForFunction(() => window.__app.mode === 'game', null, { timeout: 300000 });
  console.log('race start', JSON.stringify(await state()));
  for (let i = 0; i < 9; i++) { await p.waitForTimeout(6000); const s = await state(); console.log('t+' + (i + 1) * 6 + 's   ', JSON.stringify({ level: s.level, scale: s.scale, shadows: s.shadows, fps: s.fps, css: s.css })); if (i === 1 || i === 8) await p.screenshot({ path: `${out}/flow-${quality}-race1-${i}.jpg`, quality: 80 }); }
  await p.evaluate(() => window.__app.endRun()); await p.waitForTimeout(1500);
  await p.evaluate(() => window.__app.menus.show('menu')); await p.waitForTimeout(2500);
  console.log('menu     ', JSON.stringify(await state()));
  await p.screenshot({ path: `${out}/flow-${quality}-menu.jpg`, quality: 80 });
  await p.evaluate(() => window.__app.startGame('touge', 's15'));
  await p.waitForFunction(() => window.__app.mode === 'game', null, { timeout: 300000 });
  await p.waitForTimeout(5000);
  console.log('race 2   ', JSON.stringify(await state()));
 
  await p.screenshot({ path: `${out}/flow-${quality}-race2.jpg`, quality: 80 });
  console.log('errors:', errs.length, errs.slice(0, 4).join(' | '));
  await b.close();
})();
