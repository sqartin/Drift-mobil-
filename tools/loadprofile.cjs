// Per-stage load timings for every map (+ long tasks). node tools/loadprofile.cjs
const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto(process.argv[2] || 'http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 }); await p.tap('.tap-start');
  for (const m of ['touge', 'night', 'industrial', 'parking']) {
    await p.evaluate(() => { window.__lt = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask' }); });
    const t0 = Date.now();
    await p.evaluate((m) => window.__app.startGame(m, 's15'), m);
    await p.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 300000 });
    const prof = await p.evaluate(() => ({ stages: window.__loadProfile, lt: window.__lt.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s, d]) => `${d}ms@${s}`) }));
    console.log(m, 'total', Date.now() - t0, 'ms | longest tasks', prof.lt.join(','), '|', prof.stages.map((s) => `${s.name}:${s.ms}@${s.at}`).join(' '));
    await p.evaluate(() => window.__app.endRun());
  }
  await b.close();
})();
