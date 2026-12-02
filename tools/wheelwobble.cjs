// Rolls each car's wheels through a full turn and measures how much the tyre's side face moves (wobble).
// node tools/wheelwobble.cjs  (needs the dev server on :5173)
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 800, height: 400 } });
  await p.goto('http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
  for (const car of ['ae86', 's13', 'fc', 's180', 's15', 'fd', 'z33', 'r34', 'jza80']) {
    await p.evaluate((c) => window.__app.studio.showCar(c), car);
    const r = await p.evaluate(async () => {
      const THREE = await import('/node_modules/.vite/deps/three.js');
      const view = window.__app.studio.view, out = [];
      for (let i = 0; i < 4; i++) {
        const spin = view.wheelSpin[i], node = view.wheels[i];
        node.quaternion.identity(); node.updateMatrixWorld(true);
        // tyre axle in the spin frame (thinnest direction of the disc). Rolling spins about X, so any angle
        // between the axle and X makes the wheel wobble (its face sweeps a cone) instead of rolling true.
        spin.updateMatrixWorld(true);
        const inv = spin.matrixWorld.clone().invert(), pts = [], v = new THREE.Vector3();
        spin.traverse((o) => { if (o.isMesh) { const pa = o.geometry.attributes.position, M = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld); for (let k = 0; k < pa.count; k += Math.max(1, Math.floor(pa.count / 3000))) pts.push(v.fromBufferAttribute(pa, k).applyMatrix4(M).clone()); } });
        const c = new THREE.Vector3(); pts.forEach((q) => c.add(q)); c.divideScalar(pts.length);
        const C = [0,0,0,0,0,0,0,0,0]; for (const q of pts) { const d = [q.x-c.x, q.y-c.y, q.z-c.z]; for (let a = 0; a < 3; a++) for (let bb = 0; bb < 3; bb++) C[a*3+bb] += d[a]*d[bb]; }
        const tr = C[0]+C[4]+C[8]; let e = [1, 0.05, 0.05];
        for (let it = 0; it < 100; it++) { const n = [0,1,2].map((a) => tr*e[a] - (C[a*3]*e[0]+C[a*3+1]*e[1]+C[a*3+2]*e[2])); const L = Math.hypot(...n); e = n.map((x) => x / L); }
        const lo = 0, hi = Math.acos(Math.min(1, Math.abs(e[0]))) * 180 / Math.PI / 100;
        // off-centre: disc centre distance from the axle (y/z)
        out.push(((hi - lo) * 100).toFixed(1));
      }
      return out;
    });
    console.log(car, 'axle tilt vs spin axis (deg) FL FR RL RR:', r.join(' '));
  }
  await b.close();
})();
