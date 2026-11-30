// Repeated load/exit cycles: GL textures/geometries/programs and JS heap must not grow.
const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto(process.argv[2] || 'http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 }); await p.tap('.tap-start');
  const snap = () => p.evaluate(() => { window.gc(); const i = window.__app.renderer.renderer.info; return `tex ${i.memory.textures} geo ${i.memory.geometries} programs ${i.programs.length} heap ${(performance.memory.usedJSHeapSize / 1048576).toFixed(1)}MB`; });
  console.log('menu        ', await snap());
  for (let k = 0; k < 3; k++) for (const m of ['touge', 'parking']) {
    await p.evaluate((m) => window.__app.startGame(m, 's15'), m);
    await p.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 300000 });
    const inGame = await snap();
    await p.evaluate(() => { window.__app.endRun(); window.__app.menus.show('menu'); });
    await p.waitForTimeout(1500);
    console.log(`cycle ${k} ${m.padEnd(8)} in-game: ${inGame} | after exit: ${await snap()}`);
  }
  await b.close();
})();
