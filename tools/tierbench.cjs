// FPS per quality tier on the dev harness (SwiftShader: only comparable run-to-run, fill-rate bound like a weak phone GPU).
// node tools/tierbench.cjs [map] [tiers,comma] [seconds]
const { chromium } = require('playwright');
(async () => {
  const map = process.argv[2] || 'touge', tiers = (process.argv[3] || 'low,medium,high').split(','), secs = +(process.argv[4] || 6);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const q of tiers) {
    const p = await b.newPage({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 2 });
    const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await p.goto(`${process.env.BASE || 'http://localhost:5173'}/dev/play.html?map=${map}&car=s15&quality=${q.split('+')[0]}&auto=1${q.includes('+') ? '&' + q.split('+').slice(1).join('&') : ''}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 240000 });
    await p.waitForTimeout(4000);
    const r = await p.evaluate((secs) => new Promise((res) => {
      let n = 0; const t0 = performance.now();
      const f = () => { n++; if (performance.now() - t0 > secs * 1000) { const i = window.game.r.renderer.info.render; res({ fps: +(n / ((performance.now() - t0) / 1000)).toFixed(2), calls: i.calls, tris: i.triangles }); } else requestAnimationFrame(f); };
      requestAnimationFrame(f);
    }), secs);
    console.log(q.padEnd(8), JSON.stringify(r), errs.length ? 'ERR ' + errs.slice(0, 2).join(' | ') : '');
    await p.close();
  }
  await b.close();
})();
