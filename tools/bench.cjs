// Repeatable performance benchmark of the real app (headless Chromium, emulated Pixel 7 landscape).
// node tools/bench.cjs <out.json> [baseUrl] [preset]
// NOTE: WebGL here is SwiftShader (CPU rasteriser). CPU-side numbers (JS time, physics, allocations, GC,
// draw calls, triangles, memory, load times) are real measurements; frame times include software
// rasterisation and are only comparable run-to-run, not to a phone GPU.
const { chromium, devices } = require('playwright');
const fs = require('fs');

const BOT = `(() => {
  const app = window.__app;
  const st = { mode: 'drive', idx: -1, t: 0, frames: [], cpu: [], calls: [], tris: [], lastNow: 0 };
  window.__benchState = st;
  window.__bench = {
    beforeFrame(dt) {
      const r = app.renderer.renderer; r.info.autoReset = false; r.info.reset();
      const g = app.game; if (!g || app.mode !== 'game') return;
      st.t += dt; const inp = app.input, v = g.vehicle, path = g.track.path;
      inp.touch.throttle = 1;
      if (path.length) {
        if (st.idx < 0) { let bd = 1e18; path.forEach((q, k) => { const d = (q.x - v.position.x) ** 2 + (q.z - v.position.z) ** 2; if (d < bd) { bd = d; st.idx = k; } }); }
        let best = st.idx, bdd = 1e18; for (let k = -20; k <= 40; k++) { const j = (st.idx + k + path.length) % path.length; const d = (path[j].x - v.position.x) ** 2 + (path[j].z - v.position.z) ** 2; if (d < bdd) { bdd = d; best = j; } } st.idx = best;
        const a = path[(st.idx + Math.round(8 + Math.abs(v.speed) * 0.55)) % path.length];
        const q = v.quaternion; const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y);
        let e = Math.atan2(a.x - v.position.x, a.z - v.position.z) - Math.atan2(fx, fz); while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI;
        inp.touch.steer = Math.max(-1, Math.min(1, e * 2.2));
        inp.touch.handbrake = st.mode === 'drift' && Math.abs(e) > 0.3 && Math.abs(v.slipAngle) < 0.2 && Math.abs(v.speed) > 11 ? 1 : 0;
      } else {
        const ph = st.t % 4; inp.touch.steer = st.mode === 'drift' ? 0.75 : (ph < 2 ? 0.35 : -0.35);
        inp.touch.handbrake = st.mode === 'drift' && ph > 0.5 && ph < 0.8 ? 1 : 0;
      }
    },
    afterFrame(now, cpuMs) {
      const r = app.renderer.renderer;
      if (st.lastNow) st.frames.push(now - st.lastNow); st.lastNow = now;
      st.cpu.push(cpuMs); st.calls.push(r.info.render.calls); st.tris.push(r.info.render.triangles);
    },
  };
})()`;

function stats(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
  const p99 = s[Math.min(s.length - 1, Math.floor(s.length * 0.99))];
  return { avg: +avg.toFixed(2), p50: +s[Math.floor(s.length / 2)].toFixed(2), p99: +p99.toFixed(2), max: +s[s.length - 1].toFixed(2), n: arr.length };
}

(async () => {
  const [out, base = 'http://localhost:5173/', preset = 'medium'] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const ctx = await browser.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const R = { preset, env: 'headless Chromium + SwiftShader (CPU WebGL), Pixel 7 landscape viewport @1x', scenarios: {} };
  const heap = () => page.evaluate(() => { window.gc && window.gc(); return Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10; });
  const gpuMem = () => page.evaluate(() => {
    const app = window.__app; const seen = new Set(); let bytes = 0, count = 0;
    const scenes = [app.renderer.scene, app.studio.scene];
    for (const sc of scenes) sc.traverse((o) => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) for (const k in m) { const t = m[k]; if (t && t.isTexture && !seen.has(t.uuid)) { seen.add(t.uuid); const img = t.image; const w = (img && (img.width || img.videoWidth)) || 0, h = (img && (img.height || img.videoHeight)) || 0; const bpp = t.isDataTexture ? (t.type === 1016 ? 8 : 16) : 4; bytes += w * h * bpp * (t.generateMipmaps !== false ? 1.33 : 1); count++; } } });
    const info = app.renderer.renderer.info.memory;
    return { texturesMB: Math.round(bytes / 1048576), uniqueTextures: count, glTextures: info.textures, glGeometries: info.geometries };
  });
  const measure = async (name, ms, mode) => {
    await page.evaluate((m) => { const st = window.__benchState; st.mode = m; st.frames = []; st.cpu = []; st.calls = []; st.tris = []; st.lastNow = 0; if (window.__app.game) Object.assign(window.__app.game.perf, { physics: 0, logic: 0, render: 0, frames: 0, steps: 0 }); }, mode || 'drive');
    await browser.startTracing(page, { categories: ['disabled-by-default-v8.gc', 'v8', 'devtools.timeline'] });
    await page.waitForTimeout(ms);
    const trace = JSON.parse((await browser.stopTracing()).toString());
    const gcEv = trace.traceEvents.filter((e) => /^(MinorGC|MajorGC|V8\.GC_SCAVENGER|V8\.GC_MARK_COMPACTOR|V8\.GCScavenger|V8\.GCFinalizeMC)$/.test(e.name) && e.ph === 'X');
    const minor = gcEv.filter((e) => /Minor|SCAVENGER|Scavenger/.test(e.name)), major = gcEv.filter((e) => /Major|MARK_COMPACTOR|FinalizeMC/.test(e.name));
    const d = await page.evaluate(() => { const st = window.__benchState; const g = window.__app.game; const pf = g ? g.perf : null; return { frames: st.frames, cpu: st.cpu, calls: st.calls, tris: st.tris, perf: pf && pf.frames ? { physicsMs: +(pf.physics / pf.frames).toFixed(3), logicMs: +(pf.logic / pf.frames).toFixed(3), renderSubmitMs: +(pf.render / pf.frames).toFixed(3), substepsPerFrame: +(pf.steps / pf.frames).toFixed(1) } : null, kmh: g ? Math.round(g.hud.kmh) : 0, score: g ? g.scorer.total : 0 }; });
    const ft = stats(d.frames);
    R.scenarios[name] = {
      frameMs: ft, fpsAvg: ft ? +(1000 / ft.avg).toFixed(1) : 0, fps1Low: ft ? +(1000 / ft.p99).toFixed(1) : 0,
      cpuFrameMs: stats(d.cpu), drawCalls: stats(d.calls)?.avg, triangles: Math.round(stats(d.tris)?.avg || 0),
      gc: { minor: minor.length, major: major.length, totalMs: +(gcEv.reduce((a, e) => a + (e.dur || 0), 0) / 1000).toFixed(1), perSecond: +(gcEv.length / (ms / 1000)).toFixed(2) },
      breakdown: d.perf, heapMB: await heap(), endKmh: d.kmh, score: d.score,
    };
    console.log(name, JSON.stringify({ fps: R.scenarios[name].fpsAvg, low: R.scenarios[name].fps1Low, cpu: R.scenarios[name].cpuFrameMs?.avg, calls: R.scenarios[name].drawCalls, tris: R.scenarios[name].triangles, gc: R.scenarios[name].gc, br: d.perf }));
  };

  let t0 = Date.now();
  await page.addInitScript((p) => { try { const k = Object.keys(localStorage).find((x) => x.startsWith('touge-drift-settings')) || 'touge-drift-settings-v3'; const s = JSON.parse(localStorage.getItem(k) || '{}'); s.quality = p; s.adaptiveRes = false; s.fpsCap = 120; localStorage.setItem(k, JSON.stringify(s)); } catch (e) {} }, preset);
  await page.goto(base);
  await page.waitForFunction(() => window.__ready, null, { timeout: 180000 });
  R.bootMs = Date.now() - t0;
  // apply the preset through the real settings path
  await page.evaluate((p) => { const a = window.__app; a.updateSettings({ quality: p, adaptiveRes: false, fpsCap: 120 }); }, preset);
  await page.evaluate(BOT);
  R.bootHeapMB = await heap();
  await page.tap('.tap-start'); await page.waitForTimeout(500);
  await measure('menu', 4000);
  // car switching in car select
  await page.tap('#menu nav button[data-go=cars]'); await page.waitForTimeout(500);
  const switches = [];
  for (let i = 0; i < 5; i++) { const s0 = Date.now(); await page.tap('#cars [data-m=next]'); await page.waitForFunction(() => window.__app.studio.view, null); await page.waitForTimeout(50); switches.push(Date.now() - s0); }
  R.carSwitchMs = switches;
  await measure('carSelect', 3000);
  R.menuMem = { heapMB: await heap(), ...(await gpuMem()) };
  await page.tap('#cars .back'); await page.waitForTimeout(400);
  R.maps = {};
  for (const [map, car] of [['touge', 's15'], ['night', 'ae86'], ['industrial', 'fd'], ['parking', 'r34']]) {
    // long-task (freeze) detection during loading
    await page.evaluate(() => { window.__longTasks = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push(e.duration); }).observe({ type: 'longtask', buffered: false }); } catch (e) {} });
    const l0 = Date.now();
    await page.evaluate(([m, c]) => { window.__app.updateSettings({ map: m, car: c }); window.__benchState.idx = -1; window.__benchState.t = 0; return window.__app.startGame(m, c); }, [map, car]);
    await page.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 300000 });
    const loadMs = Date.now() - l0;
    const longTasks = await page.evaluate(() => window.__longTasks.slice());
    await page.waitForTimeout(1500);
    await measure(map + ':drive', 8000, 'drive');
    await measure(map + ':drift', 8000, 'drift');
    R.maps[map] = { loadMs, longestFreezeMs: Math.round(Math.max(0, ...longTasks)), freezesOver200ms: longTasks.filter((d) => d > 200).length, heapMB: await heap(), ...(await gpuMem()) };
    console.log(map, JSON.stringify(R.maps[map]));
    const q0 = Date.now();
    await page.evaluate(() => window.__app.endRun());
    await page.waitForTimeout(100);
    R.maps[map].exitMs = Date.now() - q0;
    await page.evaluate(() => window.__app.menus.show('menu'));
    await page.waitForTimeout(300);
  }
  R.afterAllMapsHeapMB = await heap();
  R.afterAllMapsMem = await gpuMem();
  R.errors = errors.slice(0, 10);
  fs.writeFileSync(out, JSON.stringify(R, null, 2));
  console.log('boot', R.bootMs, 'carSwitch', R.carSwitchMs, 'menuMem', JSON.stringify(R.menuMem), 'afterAll heap', R.afterAllMapsHeapMB, JSON.stringify(R.afterAllMapsMem), 'errors', errors.length);
  await browser.close();
})();
