// node tools/camview.cjs outdir [mode] [base] — screenshots + camera height/pitch in 5 situations
const { chromium } = require('playwright');
(async () => {
  const [out, mode = 'chase', base = 'http://localhost:5173/'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const map of ['touge', 'industrial']) {
    const p = await b.newPage({ viewport: { width: 800, height: 370 } });
    await p.goto(`${base}dev/play.html?quality=low&map=${map}&car=s15`); await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
    const shots = await p.evaluate(({ mode, map }) => {
      window.manual = true; document.getElementById('info').style.display = 'none';
      const g = window.game, v = g.vehicle, V = v.position.constructor, Q = v.quaternion.constructor, cam = g.r.camera, t = g.input.touch, path = g.track.path;
      g.restart(); if (g.rig.setMode) { g.rig.mode = mode; } else g.rig.mode = mode; g.rig.reset();
      let pi = 0; for (let i = 0, bb = 1e9; i < path.length; i++) { const d = path[i].distanceToSquared(v.position); if (d < bb) { bb = d; pi = i; } }
      const follow = () => { let best = 1e9; for (let k = -20; k <= 20; k++) { const i = (pi + k + path.length) % path.length; const d = path[i].distanceToSquared(v.position); if (d < best) { best = d; pi = i; } } const tg = path[(pi + Math.round((8 + Math.abs(v.speed) * 0.5) / 2)) % path.length]; const l = new V().subVectors(tg, v.position).applyQuaternion(new Q().copy(v.quaternion).invert()); return Math.max(-1, Math.min(1, Math.atan2(l.x, l.z) * 2.4)); };
      const info = (name) => {
        const f = new V(0, 0, -1).applyQuaternion(cam.quaternion);
        const roof = v.position.y + g.view.meta.size[1];
        return { name, camAboveRoofM: +(cam.position.y - roof).toFixed(2), pitchDownDeg: +(-Math.asin(f.y) * 57.3).toFixed(1), distM: +Math.hypot(cam.position.x - v.position.x, cam.position.z - v.position.z).toFixed(2), kmh: Math.round(v.speed * 3.6), slip: Math.round(v.rearSlip * 57.3), img: (window.stepFrames(1, 1 / 60), document.querySelector('canvas').toDataURL('image/jpeg', 0.8)) };
      };
      const res = [];
      const run = (secs, drive) => { for (let i = 0; i < secs * 60; i++) { drive(i / 60); g.simOnly = true; g.frame(1 / 60); } g.simOnly = false; };
      if (map === 'touge') {
        run(1, () => { t.throttle = 0; t.steer = 0; }); res.push(info('1-stationary'));
        run(3, () => { t.throttle = 1; t.steer = follow(); }); res.push(info('2-straight'));
        run(6, () => { t.throttle = 1; t.steer = follow(); }); res.push(info('3-speed'));
        run(6, () => { t.throttle = Math.abs(v.speed) * 3.6 < 60 ? 1 : 0; t.steer = follow(); }); res.push(info('4-corner'));
      } else {
        v.reset(new V(-10, 0.05, 0), 0); const s = 60 / 3.6; v.velocity.set(0, 0, s); for (const w of v.wheels) w.omega = s / w.radius; v.gear = 2; v.pendingGear = 2; g.rig.reset();
        run(1.5, (tt) => { t.throttle = 1; t.handbrake = tt > 0.3 && tt < 0.8 ? 1 : 0; t.steer = tt < 0.8 ? 0.8 : 0.35; }); res.push(info('5-drift'));
      }
      return res;
    }, { mode, map });
    for (const s of shots) { require('fs').writeFileSync(`${out}/${mode}-${s.name}.jpg`, Buffer.from(s.img.split(',')[1], 'base64')); delete s.img; console.log(mode, JSON.stringify(s)); }
    await p.close();
  }
  await b.close();
})();
