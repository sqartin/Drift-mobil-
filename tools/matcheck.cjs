const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto('http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 }); await p.tap('.tap-start');
  for (const m of ['touge', 'parking']) {
    await p.evaluate((m) => window.__app.startGame(m, 's15'), m);
    await p.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 300000 });
    const res = await p.evaluate(() => {
      const byMat = new Map();
      window.__app.renderer.scene.traverse((o) => { if (!o.isMesh && !o.isPoints && !o.isSprite) return; const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const mat of ms) { let e = byMat.get(mat); if (!e) { e = { name: mat.name || mat.type, recv: new Set(), inst: new Set(), color: new Set(), n: 0 }; byMat.set(mat, e); } e.recv.add(o.receiveShadow); e.inst.add(!!o.isInstancedMesh); e.color.add(!!o.instanceColor); e.n++; } });
      return [...byMat.values()].filter((e) => e.recv.size > 1 || e.inst.size > 1 || e.color.size > 1).map((e) => ({ name: e.name, n: e.n, recv: [...e.recv], inst: [...e.inst], color: [...e.color] }));
    });
    // count program re-evaluations per frame by wrapping material.onBeforeCompile is not enough; count getParameters via renderer.info.programs churn
    console.log(m, JSON.stringify(res));
    await p.evaluate(() => window.__app.endRun());
  }
  await b.close();
})();
