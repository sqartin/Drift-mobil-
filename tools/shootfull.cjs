const { chromium } = require('playwright');
(async () => {
  const [out, url] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1200, height: 600 } });
  p.on('pageerror', (e) => console.log('pageerror:', e.message));
  await p.goto(url); await p.waitForFunction(() => window.ready, null, { timeout: 90000 });
  await p.screenshot({ path: out, fullPage: true }); await b.close();
})();
