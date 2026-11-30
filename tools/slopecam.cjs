// node tools/slopecam.cjs out.jpg [map] [drag] — chase camera on the steepest downhill of the course
const { chromium } = require('playwright');
(async () => {
  const [out, map = 'touge', drag = ''] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 800, height: 380 } });
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  await p.goto(`http://localhost:5173/dev/play.html?quality=low&map=${map}`);
  await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
  const r = await p.evaluate((drag) => {
    window.manual = true; document.getElementById('info').style.display = 'none';
    const g = window.game, v = g.vehicle, path = g.track.path, n = path.length, V = v.position.constructor;
    let best = 0, bi = 0;
    for (let i = 0; i < n; i++) { const a = path[i], c = path[(i + 6) % n]; const d = Math.hypot(c.x - a.x, c.z - a.z); const sl = (c.y - a.y) / d; if (sl < best) { best = sl; bi = i; } }
    const a = path[(bi - 12 + n) % n], c = path[(bi - 6 + n) % n];
    v.reset(new V(a.x, a.y + 0.3, a.z), Math.atan2(c.x - a.x, c.z - a.z));
    const s = 60 / 3.6; v.velocity.set(Math.sin(v.slipAngle) * 0, 0, 0);
    g.rig.reset();
    for (let i = 0; i < 75; i++) { g.input.touch.throttle = 0.35; window.stepFrames(1, 1 / 30); if (drag && i > 50) g.rig.drag(14, 3); }
    const cam = g.r.camera.position, gy = g.rig.ground ? g.rig.ground(cam.x, cam.z, cam.y) : null;
    return { slopePct: Math.round(best * 100), camAboveCar: +(cam.y - v.position.y).toFixed(2), camAboveGround: gy === null ? null : +(cam.y - gy).toFixed(2), kmh: Math.round(v.speed * 3.6), shot: document.querySelector('canvas').toDataURL('image/jpeg', 0.85) };
  }, drag);
  console.log(JSON.stringify({ ...r, shot: undefined }));
  require('fs').writeFileSync(out, Buffer.from(r.shot.split(',')[1], 'base64'));
  await b.close();
})();
