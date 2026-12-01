// node tools/jitter.cjs [base] [mode] — camera jitter under realistic phone frame-time variation (13-22 ms):
// frame-to-frame shake of the car on screen (2nd difference of its projected position, px) while driving
const { chromium } = require('playwright');
(async () => {
  const [base = 'http://localhost:5173/', mode = 'chase'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 400, height: 200 } });
  await p.goto(`${base}dev/play.html?quality=low&map=touge&car=s15`); await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
  console.log(mode, await p.evaluate((mode) => { window.__vmax = 140;
    window.manual = true; const g = window.game; g.simOnly = true; g.restart(); g.rig.mode = mode; g.rig.reset();
    const v = g.vehicle, V = v.position.constructor, Q = v.quaternion.constructor, cam = g.r.camera, t = g.input.touch, path = g.track.path;
    let pi = 0; for (let i = 0, bb = 1e9; i < path.length; i++) { const d = path[i].distanceToSquared(v.position); if (d < bb) { bb = d; pi = i; } }
    let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const W = 1600, H = 720; // phone-like screen in px
    const pts = [], rot = [], pit = [], hy = []; let pf = null;
    for (let f = 0; f < 60 * 25; f++) {
      let best = 1e9; for (let k = -20; k <= 20; k++) { const i = (pi + k + path.length) % path.length; const d = path[i].distanceToSquared(v.position); if (d < best) { best = d; pi = i; } }
      const tg = path[(pi + Math.round((8 + Math.abs(v.speed) * 0.5) / 2)) % path.length];
      const l = new V().subVectors(tg, v.position).applyQuaternion(new Q().copy(v.quaternion).invert());
      t.steer = Math.max(-1, Math.min(1, Math.atan2(l.x, l.z) * 2.4)); t.throttle = Math.abs(v.speed) * 3.6 < (window.__vmax || 75) ? 1 : 0;
      const dt = 0.013 + rnd() * 0.009;
      g.frame(dt);
      cam.updateMatrixWorld();
      const c = g.view.root.position.clone().add(new V(0, 0.6, 0)).project(cam);
      pts.push([c.x * W / 2, c.y * H / 2]);
      const fw = new V(0, 0, -1).applyQuaternion(cam.quaternion); pit.push(Math.asin(fw.y) * 57.3); hy.push(cam.position.y - g.view.root.position.y); if (pf) rot.push(Math.acos(Math.min(1, fw.dot(pf))) * 57.3 / dt); pf = fw;
    }
    let s = 0, mx = 0, n = 0, big = 0;
    for (let i = 2; i < pts.length; i++) { const ax = pts[i][0] - 2 * pts[i - 1][0] + pts[i - 2][0], ay = pts[i][1] - 2 * pts[i - 1][1] + pts[i - 2][1]; const a = Math.hypot(ax, ay); s += a; mx = Math.max(mx, a); n++; if (a > 3) big++; }
    let rj = 0; for (let i = 1; i < rot.length; i++) rj += Math.abs(rot[i] - rot[i - 1]); 
    const j2 = (a) => { let m = 0, sum = 0; for (let i = 2; i < a.length; i++) { const x = Math.abs(a[i] - 2 * a[i - 1] + a[i - 2]); m = Math.max(m, x); sum += x; } return +(sum / (a.length - 2)).toFixed(4); };
    let hs = 0; for (let i = 60; i < hy.length; i++) { const w = hy.slice(i - 60, i); hs = Math.max(hs, Math.max(...w) - Math.min(...w)); }
    return JSON.stringify({ horizonJerkDeg: j2(pit), camHeightJerkM: j2(hy), camHeightSwing1sM: +hs.toFixed(2), carShakePxMean: +(s / n).toFixed(2), carShakePxMax: +mx.toFixed(1), framesShakeOver3px: big, viewRotJitterDegS: +(rj / rot.length).toFixed(1), kmhEnd: Math.round(v.speed * 3.6) });
  }, mode));
  await b.close();
})();
