// node tools/camshots.cjs outdir [map] [car] — screenshots of every camera mode while driving (straight + drift)
const { chromium } = require('playwright');
(async () => {
  const [out, map = 'touge', car = 's15', cams = 'chase,close,hood,cockpit'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const cam of cams.split(',')) {
    const p = await (await b.newContext({ viewport: { width: 880, height: 400 }, deviceScaleFactor: 1 })).newPage();
    p.on('pageerror', (e) => console.log('pageerror', e.message));
    await p.goto(`http://localhost:5173/dev/play.html?quality=low&map=${map}&car=${car}&auto=1&cam=${cam}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
    await p.evaluate(() => { window.manual = true; document.getElementById('info').style.display = 'none'; });
    const shot = async (n, name) => {
      const url = await p.evaluate((n) => { window.stepFrames(n, 1 / 30); return document.querySelector('canvas').toDataURL('image/jpeg', 0.85); }, n);
      require('fs').writeFileSync(`${out}/${car}-${cam}-${name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
    };
    await shot(70, '1'); await shot(30, '2-drift');
    await p.close();
  }
  await b.close();
})();
