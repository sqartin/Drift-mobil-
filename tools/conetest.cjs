// node tools/conetest.cjs outdir — drives into the cone circle on the industrial map
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2] || '.';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 800, height: 380 } });
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  await p.goto('http://localhost:5173/dev/play.html?quality=low&map=industrial');
  await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
  const res = await p.evaluate(() => {
    window.manual = true; document.getElementById('info').style.display = 'none';
    const g = window.game, v = g.vehicle, V = v.position.constructor;
    const c0 = g.track.cones.cones.map((c) => c.p.clone());
    v.reset(new V(-22, 0.05, 9), -Math.PI / 2); // facing -X toward the cone circle centred at (-42, 9)
    const s = 50 / 3.6; v.velocity.set(-s, 0, 0); for (const w of v.wheels) w.omega = s / w.radius; v.gear = 2; v.pendingGear = 2;
    const log = [];
    for (let i = 0; i < 90; i++) {
      g.input.touch.throttle = 0.3; window.stepFrames(1, 1 / 30);
      if (i % 15 === 14) { const moved = g.track.cones.cones.filter((c, k) => c.p.distanceTo(c0[k]) > 0.3); log.push(`t${((i + 1) / 30).toFixed(1)} kmh ${(v.speed * 3.6).toFixed(0)} hits ${g.track.cones.hits} moving ${moved.length} awake ${g.track.cones.cones.filter((c) => c.awake).length} maxH ${Math.max(...g.track.cones.cones.map((c) => c.p.y)).toFixed(2)}`); }
      if (i === 24) window.__shot1 = document.querySelector('canvas').toDataURL('image/jpeg', 0.85);
    }
    const lying = g.track.cones.cones.filter((c) => c.tip > 1).length;
    const below = g.track.cones.cones.filter((c) => c.p.y < c.ground - 0.01).length;
    log.push(`after 3 s: lying ${lying}, below ground ${below}, awake ${g.track.cones.cones.filter((c) => c.awake).length}`);
    g.restart();
    log.push('after restart moved: ' + g.track.cones.cones.filter((c, k) => c.p.distanceTo(c0[k]) > 0.01).length);
    return { log, shot1: window.__shot1, shot2: document.querySelector('canvas').toDataURL('image/jpeg', 0.85) };
  });
  console.log(res.log.join('\n'));
  require('fs').writeFileSync(out + '/cones1.jpg', Buffer.from(res.shot1.split(',')[1], 'base64'));
  await b.close();
})();
