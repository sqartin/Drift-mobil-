// node tools/edgeprofile.cjs [map] — measures the road cross-section (centre -> barrier) around the course:
// deepest dip below the road plane and the largest step between 10 cm samples
const { chromium } = require('playwright');
(async () => {
  const map = process.argv[2] || 'touge';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 400, height: 200 } });
  await p.goto(`http://localhost:5173/dev/play.html?quality=low&map=${map}`);
  await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
  const r = await p.evaluate(() => {
    window.manual = true;
    const g = window.game, t = g.track, path = t.path, n = path.length, V = path[0].constructor;
    const hit = { dist: 0, normal: new V(), grip: 1, surface: 0 }, down = new V(0, -1, 0), o = new V();
    const hw = t.roadHalfWidth, reach = hw + 0.3; // road + shoulder, up to the guardrail line
    let worstDip = 0, worstStep = 0, where = '';
    for (let k = 0; k < 60; k++) {
      const i = Math.floor(k * n / 60), a = path[i], c = path[(i + 2) % n];
      const fx = c.x - a.x, fz = c.z - a.z, L = Math.hypot(fx, fz), lx = -fz / L, lz = fx / L;
      for (const side of [1, -1]) {
        const ys = [];
        for (let d = 0; d <= reach; d += 0.1) {
          const x = a.x + lx * d * side, z = a.z + lz * d * side;
          ys.push(t.raycast(o.set(x, a.y + 10, z), down, 30, hit) ? a.y + 10 - hit.dist : NaN);
        }
        // road plane (with camber) from the first 2 m
        const slope = (ys[20] - ys[0]) / 2;
        for (let j = 1; j < ys.length; j++) {
          const plane = ys[0] + slope * j * 0.1, dip = plane - ys[j], step = Math.abs(ys[j] - ys[j - 1]) - Math.abs(slope) * 0.1;
          if (dip > worstDip) { worstDip = dip; where = `station ${i} side ${side} at ${(j * 0.1).toFixed(1)} m`; }
          if (step > worstStep) worstStep = step;
        }
      }
    }
    return { roadHalfWidth: hw, worstDipCm: +(worstDip * 100).toFixed(1), worstStepCm: +(worstStep * 100).toFixed(1), where };
  });
  console.log(map, JSON.stringify(r)); await b.close();
})();
