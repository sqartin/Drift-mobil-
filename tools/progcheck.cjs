// Counts per-material shader-program re-evaluations per rendered frame (should be 0 in steady state).
const { chromium, devices } = require('playwright');
(async () => {
  const map = process.argv[2] || 'touge';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto('http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 }); await p.tap('.tap-start');
  await p.evaluate((m) => window.__app.startGame(m, 's15'), map);
  await p.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 300000 });
  const res = await p.evaluate(() => {
    const g = window.__app.game; let mat = null;
    g.r.scene.traverse((o) => { if (!mat && o.material && !Array.isArray(o.material)) mat = o.material; });
    let proto = Object.getPrototypeOf(mat); while (proto && !Object.prototype.hasOwnProperty.call(proto, 'customProgramCacheKey')) proto = Object.getPrototypeOf(proto);
    const counts = new Map(); const orig = proto.customProgramCacheKey;
    const wrap = function () { const k = `${this.type}:${this.name}`; counts.set(k, (counts.get(k) || 0) + 1); return orig.call(this); };
    proto.customProgramCacheKey = wrap;
    // also wrap own-property overrides (materials with onBeforeCompile set customProgramCacheKey directly)
    const own = []; g.r.scene.traverse((o) => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) if (Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') && !own.includes(m)) { own.push(m); const f = m.customProgramCacheKey; m.customProgramCacheKey = function () { const k = `${this.type}:${this.name}(own)`; counts.set(k, (counts.get(k) || 0) + 1); return f.call(this); }; } });
    for (let i = 0; i < 5; i++) g.frame(1 / 60);
    counts.clear();
    for (let i = 0; i < 10; i++) g.frame(1 / 60);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${(v / 10).toFixed(1)}/frame ${k}`);
  });
  console.log(map, res.length ? res.join('\n') : 'no program re-evaluations');
  await b.close();
})();
