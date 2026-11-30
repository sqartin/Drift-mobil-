// node tools/blackframes.cjs quality [frames] [map] — renders frames one by one, reports dark/black frames
const { chromium } = require('playwright');
(async () => {
  const [q = 'ultra', N = '240', map = 'touge'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 640, height: 300 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true })).newPage();
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text().slice(0, 160)); });
  await p.goto(`http://localhost:5173/dev/play.html?quality=${q}&map=${map}&auto=1`);
  await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
  const res = await p.evaluate(async (N) => {
    window.manual = true;
    const c = document.querySelector('canvas'), t = document.createElement('canvas'); t.width = 64; t.height = 32; const x = t.getContext('2d', { willReadFrequently: true });
    const lum = []; for (let i = 0; i < N; i++) { window.stepFrames(1, 1 / 30); x.drawImage(c, 0, 0, 64, 32); const d = x.getImageData(0, 0, 64, 32).data; let s = 0; for (let k = 0; k < d.length; k += 4) s += d[k] + d[k + 1] + d[k + 2]; lum.push(s / (d.length / 4) / 3); if (i % 20 === 0) await new Promise((r) => setTimeout(r, 0)); }
    return { lum, lost: window.game.r?.contextLost };
  }, +N);
  const med = [...res.lum].sort((a, b) => a - b)[res.lum.length >> 1];
  const dark = res.lum.map((l, i) => [i, l]).filter(([, l]) => l < med * 0.35);
  console.log(q, 'median lum', med.toFixed(1), 'dark frames', dark.length, JSON.stringify(dark.slice(0, 20).map(([i, l]) => [i, +l.toFixed(1)])), 'lost', res.lost);
  await b.close();
})();
