// Reports V8 optimization status of hot functions after driving (needs --allow-natives-syntax).
const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--allow-natives-syntax --trace-deopt-verbose=false'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto('http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 }); await p.tap('.tap-start');
  await p.evaluate(() => window.__app.startGame('touge', 's15'));
  await p.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 300000 });
  const r = await p.evaluate(() => {
    const g = window.__app.game, inp = window.__app.input;
    for (let f = 0; f < 600; f++) { inp.touch.throttle = 1; inp.touch.steer = Math.sin(f / 50) * 0.7; inp.touch.handbrake = f % 120 < 10 ? 1 : 0; g.simOnly = true; g.frame(1 / 60); }
    g.simOnly = false;
    const V = Object.getPrototypeOf(g.vehicle);
    const names = ['step', 'collideBody', 'integrateRearAxle', 'updateDrivetrain', 'stabilityControl', 'antiTip', 'updateTelemetry', 'applyForceAt', 'pointVelocity', 'localToWorld', 'integrateWheel'];
    const out = {};
    // bit 4 (16) = TurboFan optimized, bit 5 (32) = interpreted, 1<<11 = baseline (Sparkplug)
    for (const n of names) { const st = new Function('f', 'return %GetOptimizationStatus(f)')(V[n]); out[n] = { status: st, turbofan: !!(st & 16), interpreted: !!(st & 32), maglev: !!(st & (1 << 15)) }; }
    return out;
  });
  for (const [k, v] of Object.entries(r)) console.log(k.padEnd(18), JSON.stringify(v));
  await b.close();
})();
