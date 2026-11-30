// node tools/play-shot.cjs out.png "query" frames [w h]
const { chromium } = require('playwright');
(async () => {
  const [out, query, frames = '120', w = '960', h = '540'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning' || /load ms/.test(m.text())) console.log(m.type(), m.text().slice(0, 300)); });
  p.on('pageerror', (e) => console.log('pageerror:', e.message));
  await p.goto('http://localhost:5173/dev/play.html?' + query);
  await p.waitForFunction(() => window.ready, null, { timeout: 180000 });
  await p.evaluate((n) => { window.manual = true; window.stepFrames(n); }, +frames);
  if (process.env.EVAL) { const r = await p.evaluate(process.env.EVAL); console.log('eval', JSON.stringify(r)); await p.evaluate(() => window.stepFrames(1)); }
  await p.waitForTimeout(300);
  const info = await p.evaluate(() => document.getElementById('info').textContent);
  console.log(info);
  await p.screenshot({ path: out });
  await b.close();
})();
