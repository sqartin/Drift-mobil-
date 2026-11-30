// What does one frame draw? Wraps renderer.renderBufferDirect and aggregates triangles/draws per object
// category, split into main pass vs shadow pass. node tools/frameprofile.cjs [map]
const { chromium, devices } = require('playwright');
(async () => {
  const map = process.argv[2] || 'touge';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto('http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 }); await p.tap('.tap-start');
  await p.evaluate((m) => window.__app.startGame(m, 's15'), map);
  await p.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 300000 });
  const res = await p.evaluate(() => {
    const g = window.__app.game, r = g.r.renderer; const mainCam = g.r.camera;
    for (let i = 0; i < 90; i++) { window.__app.input.touch.throttle = 1; g.frame(1 / 30); }
    const agg = {}; const orig = r.renderBufferDirect.bind(r);
    r.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
      const pass = camera === mainCam ? 'main' : camera.isOrthographicCamera && camera.isCamera && camera !== mainCam && camera.parent == null && camera.left !== -1 ? 'shadow' : 'post';
      const tris = Math.round(((group ? group.count : geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3) * (object.isInstancedMesh ? object.count : 1));
      let name = object.name || material.name || material.type;
      if (object.userData.shadowClass) name = object.userData.shadowClass + ':' + name;
      if (object.isInstancedMesh) name = 'inst:' + name;
      const k = pass + ' | ' + name;
      agg[k] = agg[k] || { draws: 0, tris: 0 }; agg[k].draws++; agg[k].tris += tris;
      return orig(camera, scene, geometry, material, object, group);
    };
    g.frame(1 / 30);
    r.renderBufferDirect = orig;
    return Object.entries(agg).sort((a, b) => b[1].tris - a[1].tris);
  });
  const tot = {}; for (const [k, v] of res) { const pass = k.split(' | ')[0]; tot[pass] = tot[pass] || { draws: 0, tris: 0 }; tot[pass].draws += v.draws; tot[pass].tris += v.tris; }
  console.log(map, 'totals', JSON.stringify(tot));
  res.slice(0, 18).forEach(([k, v]) => console.log(String(v.tris).padStart(8), 'tris', String(v.draws).padStart(4), 'draws ', k));
  await b.close();
})();
