// node tools/cabinprobe.cjs [cars] — raycasts each car body from the driver's seat: roof lining height, windshield, floor
const { chromium } = require('playwright');
(async () => {
  const cars = (process.argv[2] || 'ae86,s13,fc,s180,s15,fd,z33,r34,jza80').split(',');
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const car of cars) {
    const p = await b.newPage({ viewport: { width: 320, height: 200 } });
    await p.goto(`http://localhost:5173/dev/play.html?quality=low&map=parking&car=${car}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
    const r = await p.evaluate(async () => {
      const T = await import('/node_modules/.vite/deps/three.js').catch(() => null) || await import('/node_modules/three/build/three.module.js');
      window.manual = true; const g = window.game; g.restart(); for (let i = 0; i < 60; i++) g.frame(1 / 60);
      const root = g.view.root; root.updateMatrixWorld(true);
      const body = []; root.traverse((o) => { if (o.isMesh && o.visible) { let p = o, ok = true; while (p && p !== root) { if (g.cockpit && p === g.cockpit.group) ok = false; p = p.parent; } if (ok) body.push(o); } });
      const rc = new T.Raycaster(); const inv = new T.Matrix4().copy(root.matrixWorld);
      const cast = (o, d) => { const O = new T.Vector3(...o).applyMatrix4(inv), D = new T.Vector3(...d).transformDirection(inv); rc.set(O, D); rc.far = 5; const h = rc.intersectObjects(body, false)[0]; return h ? +h.distance.toFixed(3) : null; };
      const s = g.view.meta.size; const out = { size: s.map((x) => +x.toFixed(2)) };
      const x = -0.36;
      out.roof = {}; for (const z of [-0.9, -0.6, -0.3, 0, 0.3]) { const d = cast([x, 0.35, z], [0, 1, 0]); out.roof[z] = d == null ? null : +(0.35 + d).toFixed(2); }
      out.floor = {}; for (const z of [-0.6, -0.3, 0]) { const d = cast([x, 0.9, z], [0, -1, 0]); out.floor[z] = d == null ? null : +(0.9 - d).toFixed(2); }
      out.fwd = {}; for (const y of [0.8, 0.9, 1.0, 1.1]) out.fwd[y] = cast([x, y, -0.3], [0, 0, 1]);
      out.side = cast([x, 0.95, -0.3], [1, 0, 0]);
      out.eyeY = +(s[1] * 0.82).toFixed(2);
      return out;
    });
    console.log(car, JSON.stringify(r));
    await p.close();
  }
  await b.close();
})();
