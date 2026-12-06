// Finds places where the terrain shows through the road surface: rays straight down on a grid of points
// across the road (all path points, lateral offsets inside the paved width). node tools/roadpoke.cjs [map...]
const { chromium } = require('playwright');
(async () => {
  const maps = process.argv.slice(2).length ? process.argv.slice(2) : ['touge', 'night'];
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 800, height: 400 } });
  await p.goto('http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
  for (const q of ['low', 'ultra']) {
    await p.evaluate((q) => window.__app.updateSettings({ quality: q }), q);
    for (const m of maps) {
      await p.evaluate((m) => window.__app.startGame(m, 'ae86'), m);
      await p.waitForFunction(() => window.__app.game && window.__app.mode === 'game', null, { timeout: 300000 });
      const r = await p.evaluate(async () => {
        const THREE = await import('/node_modules/.vite/deps/three.js');
        const g = window.__app.game, T = g.track, path = T.path, n = path.length;
        const terrain = [], road = []; T.group.traverse((o) => { if (o.name === 'terrain' || o.name === 'roadside') terrain.push(o); if (o.name === 'road') road.push(o); });
        const rc = new THREE.Raycaster(); rc.far = 200;
        const hw = T.roadHalfWidth;
        let bad = 0, worst = 0, total = 0; const where = [];
        for (let i = 0; i < n; i++) {
          const a = path[i], c = path[(i + 1) % n];
          const tx = c.x - a.x, tz = c.z - a.z, L = Math.hypot(tx, tz) || 1, lx = -tz / L, lz = tx / L;
          for (const off of [-1, -0.66, -0.33, 0, 0.33, 0.66, 1]) {
            const x = a.x + lx * off * (hw + 0.8), z = a.z + lz * off * (hw + 0.8);
            rc.set(new THREE.Vector3(x, a.y + 50, z), new THREE.Vector3(0, -1, 0));
            const rh = rc.intersectObjects(road, true)[0]; if (!rh) continue;
            const ry = rh.point.y;
            const hit = rc.intersectObjects(terrain, false)[0];
            total++;
            if (hit) { const d = hit.point.y - ry; if (d > -0.002) { bad++; if (d > worst) worst = d; if (where.length < 8) where.push([i, off, d.toFixed(3)]); } }
          }
        }
        return { total, bad, worst: worst.toFixed(3), where };
      });
      console.log(q, m, JSON.stringify(r));
    }
  }
  await b.close();
})();
