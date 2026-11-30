// node tools/shoot.cjs out.png "url" [w h]
const { chromium } = require('playwright');
(async () => {
  const [out, url, w = 900, h = 500] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  p.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  p.on('pageerror', (e) => console.log('pageerror:', e.message));
  await p.goto(url);
  await p.waitForFunction(() => window.ready, null, { timeout: 60000 });
  const mats = await p.evaluate(() => window.mats);
  if (mats) console.log(JSON.stringify(mats));
  await p.screenshot({ path: out });
  await b.close();
})();
