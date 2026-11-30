const { chromium } = require('playwright');
(async () => { const b = await chromium.launch(); const p = await b.newPage(); p.on('pageerror', (e) => console.log('pageerror', e.message)); p.on('console', (m) => { if (m.text().startsWith('A ')) console.log(m.text()); });
  await p.goto('http://localhost:5173/dev/accel.html'); await p.waitForFunction(() => window.result, null, { timeout: 300000 });
  console.log(JSON.stringify(await p.evaluate(() => window.result))); await b.close(); })();
