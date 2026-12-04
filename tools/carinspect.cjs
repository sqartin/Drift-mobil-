// node tools/carinspect.cjs outdir [cars] — per-car contact sheet: exterior angles, interior cams, steering lock, drift, braking, night lights
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [out, carsArg = 'ae86,s13,fc,s180,s15,fd,z33,r34,jza80'] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const car of carsArg.split(',')) for (const map of ['industrial', 'night']) {
    const p = await (await b.newContext({ viewport: { width: 640, height: 300 }, deviceScaleFactor: 1 })).newPage();
    p.on('pageerror', (e) => console.log('pageerror', e.message));
    await p.goto(`http://localhost:5173/dev/play.html?quality=medium&map=${map}&car=${car}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
    const shots = await p.evaluate(({ map }) => {
      window.manual = true; document.getElementById('info').style.display = 'none';
      const g = window.game, v = g.vehicle, V = v.position.constructor, cam = g.r.camera, t = g.input.touch;
      const res = {};
      const run = (secs, drive) => { for (let i = 0; i < secs * 60; i++) { drive(i / 60); g.frame(1 / 60); } };
      const snap = (name) => { res[name] = document.querySelector('canvas').toDataURL('image/jpeg', 0.85); };
      // free camera around the car (local offset), look at car centre
      const free = (name, lx, ly, lz, lookY = 0.6) => {
        const r = g.view.root; const o = new V(lx, ly, lz).applyQuaternion(r.quaternion).add(r.position);
        cam.position.copy(o); cam.up.set(0, 1, 0); cam.lookAt(r.position.x, r.position.y + lookY, r.position.z); cam.updateMatrixWorld();
        g.r.render(); snap(name);
      };
      g.restart(); g.rig.mode = 'chase'; g.rig.reset();
      if (map === 'industrial') { v.reset(new V(-10, 0.05, 0), 0); g.rig.reset(); }
      run(1.5, () => { t.throttle = 0; t.steer = 0; t.handbrake = 0; t.brake = 0; });
      if (map === 'night') { free('night-front', 0, 1.0, 6.5); free('night-rear', 0, 1.2, -6.5); return res; }
      free('a-front34', 3.6, 1.3, 4.2); free('b-side', 5.2, 0.8, 0); free('c-rear34', -3.6, 1.4, -4.4);
      free('d-front-low', 0, 0.35, 5.0, 0.4); free('e-top', 0.01, 7, 0.01, 0);
      free('f-wheel-close', 1.9, 0.45, 1.6, 0.3);
      run(0.6, () => { t.steer = 1; }); free('g-steer-front', 0.6, 1.0, 5.0, 0.4); free('g-steer-top', 0.01, 6, 0.6, 0);
      g.rig.mode = 'hood'; g.rig.reset(); run(0.3, () => { t.steer = 0.6; }); snap('h-hood');
      g.rig.mode = 'cockpit'; g.rig.reset(); run(0.3, () => { t.steer = 0.6; }); snap('i-cockpit');
      g.rig.mode = 'chase'; g.rig.reset(); run(0.5, () => { t.steer = 0; });
      // braking
      const s = 70 / 3.6; v.velocity.set(0, 0, s); for (const w of v.wheels) w.omega = s / w.radius; v.gear = 3; v.pendingGear = 3;
      run(0.6, () => { t.throttle = 0; t.brake = 1; }); free('j-brake-rear', -1.5, 1.4, -6, 0.5);
      // drift
      v.reset(new V(-10, 0.05, 0), 0); const s2 = 60 / 3.6; v.velocity.set(0, 0, s2); for (const w of v.wheels) w.omega = s2 / w.radius; v.gear = 2; v.pendingGear = 2;
      run(1.4, (tt) => { t.brake = 0; t.throttle = 1; t.handbrake = tt > 0.3 && tt < 0.8 ? 1 : 0; t.steer = tt < 0.8 ? 0.8 : -0.4; });
      g.rig.reset(); g.frame(1 / 60); snap('k-drift-chase'); free('l-drift-side', 0, 1.0, 6, 0.4);
      g.rig.mode = 'cockpit'; g.rig.reset(); g.frame(1 / 60); snap('m-drift-cockpit');
      return res;
    }, { map });
    for (const [n, img] of Object.entries(shots)) fs.writeFileSync(`${out}/${car}-${n}.jpg`, Buffer.from(img.split(',')[1], 'base64'));
    console.log(car, map, Object.keys(shots).length);
    await p.close();
  }
  await b.close();
})();
