// node tools/interiorshots.cjs outdir [cars] [interior=1] — preview of the procedural interiors
const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const [out, cars = 'ae86,fc,s13,r34,jza80,z33,fd', on = '1'] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const car of cars.split(',')) {
    const p = await b.newPage({ viewport: { width: 640, height: 360 } });
    p.on('pageerror', (e) => console.log('pageerror', e.message));
    await p.goto(`http://localhost:5173/dev/play.html?quality=high&map=industrial&car=${car}&interior=${on}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
    const imgs = await p.evaluate(async () => {
      const T = await import('/node_modules/.vite/deps/three.js');
      window.manual = true; document.getElementById('info').style.display = 'none';
      const g = window.game, cam = g.r.camera, r = g.view.root, V = r.position.constructor, t = g.input.touch;
      g.restart(); r.updateMatrixWorld(); const V0 = new V(-10, 0.05, 0); g.vehicle.reset(V0, 0);
      for (let i = 0; i < 60; i++) { t.steer = 0.35; g.frame(1 / 60); }
      const out = {};
      const snap = (n) => { out[n] = document.querySelector('canvas').toDataURL('image/jpeg', 0.88); };
      const e = [0.36, g.viewSize.y * 0.82, -0.3]; // driver on the left (LHD)
      g.vehicle.rpm = 5200;
      g.rig.mode = 'cockpit'; g.rig.reset(); for (let i = 0; i < 20; i++) { t.throttle = 0.6; g.frame(1 / 60); } snap('1-cockpit');
      t.throttle = 0;
      const free = (n, from, to, fov = 70) => { cam.position.copy(new V(...from).applyQuaternion(r.quaternion).add(r.position)); cam.up.set(0, 1, 0); cam.lookAt(new V(...to).applyQuaternion(r.quaternion).add(r.position)); cam.fov = fov; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); g.r.render(); snap(n); };
      for (let i = 0; i < 40; i++) { t.steer = 0; t.throttle = 0.5; g.frame(1 / 60); }
      free('0a-wheel', [e[0], e[1] - 0.1, -0.3 + 0.1], [e[0], e[1] - 0.3, -0.3 + 0.46], 52);
      free('0b-gauges', [e[0], e[1] - 0.07, -0.3 + 0.4], [e[0], e[1] - 0.135, -0.3 + 0.725], 42);
      free('0-dash', [e[0], e[1] - 0.04, -0.12], [e[0], e[1] - 0.2, 0.6], 48);
      free('2-passenger', [-0.36, e[1], -0.2], [0.5, e[1] - 0.35, 0.3]);
      g.cockpit.update(g.vehicle, true); free('6-left', [e[0], e[1], e[2]], [e[0] + 1, e[1] - 0.3, e[2] + 0.6]);
      free('3-rear', [0, e[1] + 0.05, -1.15], [0, e[1] - 0.25, 0.6]);
      g.cockpit.update(g.vehicle, false); g.rig.mode = 'chase';
      free('4-window', [2.1, 1.25, -0.5], [0, 0.6, -0.1], 55);
      const ren = g.r.renderer; ren.clippingPlanes = [new T.Plane(new T.Vector3(0, -1, 0).applyQuaternion(r.quaternion), r.position.y + g.viewSize.y * 0.82 + 0.06)];
      free('5-top', [0.01, 5, -0.3], [0, 0, -0.29], 24); ren.clippingPlanes = [];
      return out;
    });
    for (const [n, u] of Object.entries(imgs)) fs.writeFileSync(`${out}/${car}-${n}.jpg`, Buffer.from(u.split(',')[1], 'base64'));
    console.log(car, 'ok');
    await p.close();
  }
  await b.close();
})();
