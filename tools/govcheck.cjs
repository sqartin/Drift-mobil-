// node tools/govcheck.cjs outdir [quality] [map] — forces every rung of the performance governor on the dev harness and
// screenshots the PAGE (so the CSS-stretched canvas is what is checked): no black frame, picture fills the screen.
const { chromium } = require('playwright');
const [out, quality = 'medium', map = 'touge'] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 1 });
  const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(`http://localhost:5173/dev/play.html?map=${map}&car=s15&quality=${quality}&gov=1`);
  await p.waitForFunction(() => window.ready, null, { timeout: 240000 });
  await p.evaluate(() => { window.manual = true; document.getElementById('info').style.display = 'none'; const g = window.game; g.countdown = 0; for (let i = 0; i < 120; i++) { g.input.touch.throttle = 0.6; g.frame(1 / 60); } });
  const n = await p.evaluate(() => window.game.r.gov.ladder.length);
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const info = await p.evaluate((i) => {
      const g = window.game, r = g.r; r.gov.level = i; r.applyRung();
      const t0 = performance.now(); g.frame(1 / 60); const first = performance.now() - t0; g.frame(1 / 60);
      const c = r.canvas, gl = r.renderer.getContext();
      // mean colour of the frame inside the drawn area (black-frame check)
      const px = new Uint8Array(4); let sum = 0;
      for (let k = 0; k < 9; k++) { gl.readPixels(Math.floor(r.subW * (0.2 + 0.3 * (k % 3))), Math.floor(r.subH * (0.2 + 0.3 * Math.floor(k / 3))), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); sum += px[0] + px[1] + px[2]; }
      return { rung: r.gov.ladder[i], buf: [c.width, c.height], drawn: [r.subW, r.subH], css: [c.style.width, c.style.height], sum, firstMs: Math.round(first), sh: r.shadowsActive, calls: r.renderer.info.render.calls };
    }, i);
    await p.screenshot({ path: `${out}/gov-${quality}-${i}.jpg`, quality: 85 });
    if (!info.sum) bad++;
    console.log(i, JSON.stringify(info));
  }
  console.log('black frames:', bad, 'errors:', errs.length, errs.slice(0, 3).join(' | '));
  await b.close();
})();
