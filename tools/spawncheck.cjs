const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 640, height: 300 } });
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  await p.goto('http://localhost:5173/dev/play.html?quality=low&map=' + (process.argv[2] || 'touge'));
  await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
  const r = await p.evaluate(() => {
    window.manual = true; const g = window.game; const out = [];
    const sp = g.track.spawn; out.push('spawn ' + sp.pos.toArray().map((x) => x.toFixed(1)) + ' h ' + sp.heading.toFixed(2));
    g.spawnOffset = 10; g.restart();
    out.push('guest start ' + g.vehicle.position.toArray().map((x) => x.toFixed(1)));
    for (let i = 0; i < 6; i++) { g.input.touch.throttle = 1; window.stepFrames(30, 1 / 30); const v = g.vehicle; out.push(`t${i} kmh ${(v.speed * 3.6).toFixed(0)} pos ${v.position.toArray().map((x) => x.toFixed(1))} wall ${v.wallContact} gear ${v.gear} ground ${v.groundedWheels} rpm ${v.rpm.toFixed(0)}`); }
    return out;
  });
  console.log(r.join('\n')); await b.close();
})();
