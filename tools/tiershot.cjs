// node tools/tiershot.cjs outdir [maps] [tiers] — one screenshot per graphics tier (dev harness, a few seconds into a run)
const { chromium } = require('playwright');
const [out, maps = 'touge', tiers = 'perf,low,medium,high'] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const map of maps.split(',')) for (const q of tiers.split(',')) {
    const p = await b.newPage({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 1 });
    const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await p.goto(`http://localhost:5173/dev/play.html?map=${map}&car=s15&quality=${q}${process.argv[5] ? '&' + process.argv[5] : ''}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 240000 });
    await p.evaluate(() => { window.manual = true; document.getElementById('info').style.display = 'none'; const g = window.game; g.countdown = 0; const t = g.input.touch; for (let i = 0; i < 150; i++) { t.throttle = 0.6; g.frame(1 / 60); } });
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${out}/${map}-${q}.jpg`, quality: 85 });
    const info = await p.evaluate(() => { const r = window.game.r; return { calls: r.renderer.info.render.calls, tris: r.renderer.info.render.triangles, sh: r.shadowsActive, lite: r.liteWorld }; });
    console.log(map, q, JSON.stringify(info), errs.length ? 'ERR ' + errs.slice(0, 3).join(' | ') : '');
    await p.close();
  }
  await b.close();
})();
