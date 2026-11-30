// Allocation sampling profile while driving (CDP HeapProfiler). node tools/alloc.cjs [map] [secs]
const { chromium, devices } = require('playwright');
(async () => {
  const [map = 'touge', secs = '8'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto('http://localhost:5173/');
  await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
  await p.tap('.tap-start');
  await p.evaluate((m) => window.__app.startGame(m, 's15'), map);
  await p.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 300000 });
  // drive in sim-only mode at 60 Hz equivalent so allocation counts are per simulated frame (rendering included every frame)
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.startSampling', { samplingInterval: 1024, includeObjectsCollectedByMinorGC: true, includeObjectsCollectedByMajorGC: true });
  const frames = await p.evaluate(async (secs) => {
    const g = window.__app.game, inp = window.__app.input; let n = 0;
    window.__app.game.paused = false;
    for (let f = 0; f < secs * 60; f++) { inp.touch.throttle = 1; inp.touch.steer = Math.sin(f / 50) * 0.7; inp.touch.handbrake = f % 120 < 10 ? 1 : 0; g.frame(1 / 60); n++; }
    return n;
  }, +secs);
  const { profile } = await cdp.send('HeapProfiler.stopSampling');
  const agg = new Map();
  const callers = new Map();
  const walk = (node, stack) => {
    const cf = node.callFrame; const key = `${cf.functionName || '(anon)'} ${cf.url.split('/').slice(-2).join('/')}:${cf.lineNumber + 1}`;
    if (node.selfSize) { agg.set(key, (agg.get(key) || 0) + node.selfSize); const ck = key + '  <=  ' + stack.slice(-7).join(' < '); callers.set(ck, (callers.get(ck) || 0) + node.selfSize); }
    for (const c of node.children) walk(c, stack.concat(`${cf.functionName || '(anon)'}:${cf.lineNumber + 1}`));
  };
  walk(profile.head, []);
  const total = [...agg.values()].reduce((a, b) => a + b, 0);
  console.log(`frames ${frames}, sampled allocations ${(total / 1024).toFixed(0)} KB => ~${(total / frames / 1024).toFixed(1)} KB/frame`);
  [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 22).forEach(([k, v]) => console.log((v / 1024).toFixed(0).padStart(7), 'KB ', k));
  if (process.env.CALLERS) [...callers.entries()].filter(([k]) => new RegExp(process.env.CALLERS).test(k.split('  <=  ')[0])).sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([k, v]) => console.log('C', (v / 1024).toFixed(0).padStart(6), 'KB', k));
  await b.close();
})();
