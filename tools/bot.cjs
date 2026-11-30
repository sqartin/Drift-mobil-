// node tools/bot.cjs "map=touge&car=s15&secs=60" ... (multiple query strings)
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const qs of process.argv.slice(2)) {
    const p = await b.newPage();
    p.on('pageerror', (e) => console.log('pageerror', e.message));
    p.on('console', (m) => { if (m.text().startsWith('L ')) console.log(m.text()); });
    await p.goto('http://localhost:5173/dev/bot.html?' + qs);
    await p.waitForFunction(() => window.result, null, { timeout: 600000 });
    console.log(JSON.stringify(await p.evaluate(() => window.result)));
    await p.close();
  }
  await b.close();
})();
