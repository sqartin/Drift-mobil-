// node tools/accelcam.cjs [base] — camera while accelerating hard on a long straight (phone-like frame times):
// distance pumping, FOV changes, car shake on screen, gear shifts
const { chromium } = require('playwright');
(async () => {
  const [base = 'http://localhost:5173/'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 400, height: 200 } });
  await p.goto(`${base}dev/play.html?quality=low&map=industrial&car=jza80`); await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
  console.log(await p.evaluate(() => {
    window.manual = true; const g = window.game; g.simOnly = true; const v = g.vehicle, V = v.position.constructor, cam = g.r.camera, t = g.input.touch;
    v.reset(new V(-140, 0.05, -30), Math.PI / 2); g.rig.mode = 'chase'; g.rig.reset();
    let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const rows = [], d = [], fov = [], sh = []; let lastGear = v.gear, shifts = 0; const W = 1600, H = 720; const pts = [];
    for (let f = 0; f < 60 * 11; f++) {
      t.throttle = 1; t.steer = 0; g.frame(0.013 + rnd() * 0.009); cam.updateMatrixWorld();
      const dist = Math.hypot(cam.position.x - g.view.root.position.x, cam.position.z - g.view.root.position.z);
      d.push(dist); fov.push(cam.fov);
      const c = g.view.root.position.clone().add(new V(0, 0.6, 0)).project(cam); pts.push([c.x * W / 2, c.y * H / 2]);
      if (v.gear !== lastGear && v.gear > 0) { shifts++; lastGear = v.gear; }
      if (f % 60 === 0) rows.push(`${(f / 60).toFixed(0)}s ${Math.round(v.speed * 3.6)}kmh g${v.gear} dist ${dist.toFixed(2)} fov ${cam.fov.toFixed(1)}`);
    }
    // pumping: max distance swing within any 1 s window; jitter: 2nd difference of screen position
    let swing = 0; for (let i = 0; i + 60 < d.length; i++) { const w = d.slice(i, i + 60); swing = Math.max(swing, Math.max(...w) - Math.min(...w)); }
    let s = 0, mx = 0, big = 0; for (let i = 2; i < pts.length; i++) { const a = Math.hypot(pts[i][0] - 2 * pts[i - 1][0] + pts[i - 2][0], pts[i][1] - 2 * pts[i - 1][1] + pts[i - 2][1]); s += a; mx = Math.max(mx, a); if (a > 3) big++; }
    return rows.join('\n') + `\nshifts ${shifts} | distance swing in 1 s: ${swing.toFixed(2)} m | car shake mean ${(s / (pts.length - 2)).toFixed(2)} px max ${mx.toFixed(1)} frames>3px ${big}`;
  }));
  await b.close();
})();
