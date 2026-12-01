// Camera test track: 10 scripted scenarios through the real game loop (dev/play.html, rendering off),
// measuring framing, smoothness, clipping and frame-rate independence.
// node tools/camtest.cjs [modes=chase,close,far,hood,cockpit,cinematic] [base]
const { chromium } = require('playwright');
(async () => {
  const modes = (process.argv[2] || 'chase,close,far,hood,cockpit,cinematic').split(',');
  const base = process.argv[3] || 'http://localhost:5173/';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const results = {};
  for (const map of ['touge', 'industrial']) {
    const p = await b.newPage({ viewport: { width: 480, height: 220 } });
    p.on('pageerror', (e) => console.log('pageerror', e.message));
    await p.goto(`${base}dev/play.html?quality=low&map=${map}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
    const r = await p.evaluate(({ modes, map }) => {
      window.manual = true;
      const g = window.game, v = g.vehicle, V = v.position.constructor, Q = v.quaternion.constructor, cam = g.r.camera;
      g.simOnly = true;
      const touch = g.input.touch;
      const path = g.track.path;
      const setMode = (m) => { if (g.rig.setMode) g.rig.setMode(m); else { g.rig.mode = m; g.rig.reset(); } };
      const clearInput = () => { touch.throttle = 0; touch.brake = 0; touch.handbrake = 0; touch.steer = 0; };
      // path follower for road scenarios
      let pi = 0;
      const follow = (gain = 2.4) => {
        if (!path.length) return 0;
        let best = 1e9; for (let k = -30; k <= 30; k++) { const i = (pi + k + path.length) % path.length; const d = path[i].distanceToSquared(v.position); if (d < best) { best = d; pi = i; } }
        if (best > 100) for (let i = 0; i < path.length; i++) { const d = path[i].distanceToSquared(v.position); if (d < best) { best = d; pi = i; } }
        const la = Math.round((8 + Math.abs(v.speed) * 0.5) / 2);
        const t = path[(pi + la) % path.length];
        const l = new V().subVectors(t, v.position).applyQuaternion(new Q().copy(v.quaternion).invert());
        return Math.max(-1, Math.min(1, Math.atan2(l.x, l.z) * gain));
      };
      const place = (pos, heading, kmh, gear = 2) => {
        v.reset(pos, heading); const s = kmh / 3.6; v.velocity.set(Math.sin(heading) * s, 0, Math.cos(heading) * s);
        for (const w of v.wheels) w.omega = s / w.radius; v.gear = gear; v.pendingGear = gear; g.rig.reset();
      };
      const fwdOf = (o) => new V(0, 0, -1).applyQuaternion(o.quaternion);
      // measurement
      const measure = (secs, dt, drive) => {
        const n = Math.round(secs / dt); let prevF = null, prevW = 0, prevP = v.position.clone();
        const m = { teleports: 0, frames: 0, offscreen: 0, maxX: 0, maxY: 0, sumX: 0, maxW: 0, ws: [], snaps: 0, wallClip: 0, groundClip: 0, carClip: 0, minDist: 99 };
        const nn = new V();
        for (let i = 0; i < n; i++) {
          drive(i * dt);
          g.frame(dt);
          if (i % 60 === 0) (window.__trace = window.__trace || []).push(`${(i * dt).toFixed(0)}s ${v.position.x.toFixed(0)},${v.position.z.toFixed(0)} ${Math.round(v.speed * 3.6)}kmh slip ${Math.round(v.rearSlip * 57.3)} wall ${v.wallContact}`);
          // respawn (auto-recovery teleport): the camera is meant to cut there - skip that frame
          if (v.position.distanceTo(prevP) > 8) { m.teleports++; prevP.copy(v.position); prevF = null; continue; }
          prevP.copy(v.position);
          const interior = g.rig.mode === 'hood' || g.rig.mode === 'cockpit';
          cam.updateMatrixWorld(); // rendering is off in the test: refresh the view matrix before projecting
          const c = new V(v.position.x, v.position.y + 0.6, v.position.z).project(cam);
          m.frames++;
          if (!interior) {
            if (Math.abs(c.x) > 1 || Math.abs(c.y) > 1 || c.z > 1) m.offscreen++;
            m.maxX = Math.max(m.maxX, Math.abs(c.x)); m.maxY = Math.max(m.maxY, Math.abs(c.y)); m.sumX += Math.abs(c.x);
          } else m.interior = (m.interior || 0) + 1;
          const f = fwdOf(cam);
          if (prevF) {
            const w = Math.acos(Math.max(-1, Math.min(1, f.dot(prevF)))) / dt * 57.3; // deg/s
            m.maxW = Math.max(m.maxW, w); m.ws.push(w);
            if (Math.abs(w - prevW) / dt > 4000) m.snaps++; // > 4000 deg/s^2 = a visible snap
            prevW = w;
          }
          prevF = f;
          const cp = cam.position;
          const gy0 = g.track.heightAt(cp.x, cp.z, cp.y + 50);
          // inside a wall: within its thickness band and below its visual top (low rails don't count when above them)
          for (const sg of g.track.segs) {
            const px = cp.x - sg.ax, pz = cp.z - sg.az, t = (px * (sg.bx - sg.ax) + pz * (sg.bz - sg.az)) / (sg.len * sg.len);
            if (t < 0 || t > 1) continue;
            const d = px * sg.nx + pz * sg.nz;
            if (d < 0.1 && d > -Math.min(sg.thick, 1.0) && cp.y - gy0 < Math.min(sg.vis, 50)) { m.wallClip++; break; }
          }
          const gy = g.track.heightAt(cp.x, cp.z, cp.y + 50);
          if (cp.y < gy + 0.25) m.groundClip++;
          const dc = Math.hypot(cp.x - v.position.x, cp.z - v.position.z);
          if (!interior) m.minDist = Math.min(m.minDist, dc);
          // inside the car body box?
          const l = new V().subVectors(cp, v.position).applyQuaternion(new Q().copy(v.quaternion).invert());
          if (Math.abs(l.x) < v.bodyHalf.x * 0.9 && Math.abs(l.z) < v.bodyHalf.z * 0.95 && l.y > 0 && l.y < v.bodyHalf.y * 1.6 && (g.rig.mode !== 'cockpit')) m.carClip++;
        }
        m.ws.sort((a, b) => a - b);
        const p95 = m.ws[Math.floor(m.ws.length * 0.95)] || 0;
        const vis = m.frames - (m.interior || 0);
        return { tp: m.teleports, framing: `x ${(m.sumX / Math.max(1, vis)).toFixed(2)}/${m.maxX.toFixed(2)} y ${m.maxY.toFixed(2)} off ${m.offscreen}`, rotDegS: `p95 ${p95.toFixed(0)} max ${m.maxW.toFixed(0)}`, snaps: m.snaps, clip: `wall ${m.wallClip} ground ${m.groundClip} car ${m.carClip}`, minDist: +m.minDist.toFixed(2), kmhEnd: Math.round(v.speed * 3.6) };
      };
      const out = {};
      const sp = g.track.spawn;
      for (const mode of modes) {
        const R = {}; out[mode] = R;
        setMode(mode); g.rig.reset();
        if (map === 'touge') {
          g.restart(); setMode(mode); g.rig.reset();
          R['1 stationary'] = measure(3, 1 / 60, () => clearInput());
          g.restart(); setMode(mode); g.rig.reset(); pi = 0;
          R['2 accel'] = measure(6, 1 / 60, () => { touch.throttle = 1; touch.steer = follow(); });
          R['3 high speed'] = measure(8, 1 / 60, () => { touch.throttle = 1; touch.steer = follow(); });
          R['4 tight corners'] = measure(10, 1 / 60, () => { touch.throttle = Math.abs(v.speed) * 3.6 < 70 ? 1 : 0; touch.steer = follow(3); });
          // 9 reverse
          g.restart(); setMode(mode); g.rig.reset();
          R['9 reverse'] = measure(5, 1 / 60, (t) => { touch.throttle = 0; touch.brake = 1; touch.steer = t > 2.5 ? 0.6 : 0; });
          clearInput();
          // frame-rate independence: same accel run at 30 fps vs 60 fps, compare camera offset in the car frame
          const rel = () => new V().subVectors(cam.position, v.position).applyQuaternion(new Q().copy(v.quaternion).invert());
          const runAt = (dt) => { g.restart(); setMode(mode); g.rig.reset(); pi = 0; const pts = []; for (let i = 0; i < Math.round(4 / dt); i++) { touch.throttle = 1; touch.steer = 0; g.frame(dt); if (Math.abs(i * dt * 4 - Math.round(i * dt * 4)) < 1e-6) pts.push(rel()); } return pts; };
          const a30 = runAt(1 / 30), a60 = runAt(1 / 60);
          let maxd = 0; for (let i = 0; i < Math.min(a30.length, a60.length); i++) maxd = Math.max(maxd, a30[i].distanceTo(a60[i]));
          R['fps 30 vs 60'] = { maxOffsetDiffM: +maxd.toFixed(3) };
        } else {
          // open pad: drift scenarios + collisions + mode switching
          const center = new V(-10, 0.05, 0);
          window.__trace = []; place(center.clone(), 0, 60);
          R['5 sustained drift'] = measure(8, 1 / 60, (t) => { touch.throttle = 1; touch.handbrake = t > 0.3 && t < 0.8 ? 1 : 0; touch.steer = t < 0.8 ? 0.8 : 0.35; });

          place(center.clone(), 0, 60);
          R['6 countersteer/transition'] = measure(8, 1 / 60, (t) => { touch.throttle = 1; touch.handbrake = (t > 0.3 && t < 0.8) || (t > 3.5 && t < 3.9) ? 1 : 0; touch.steer = t < 3.4 ? (t < 0.8 ? 0.8 : 0.3) : (t < 3.9 ? -0.9 : -0.3); });
          place(center.clone(), 0, 70);
          R['7 handbrake entry'] = measure(3, 1 / 60, (t) => { touch.throttle = 0.6; touch.handbrake = t > 0.2 && t < 0.7 ? 1 : 0; touch.steer = t > 0.1 && t < 0.9 ? 0.8 : 0; });
          clearInput();
          // collision: drive into the container stacks / boundary wall
          place(new V(40, 0.05, -20), Math.PI / 2, 55);
          R['8 collision'] = measure(5, 1 / 60, () => { touch.throttle = 1; touch.steer = 0; touch.handbrake = 0; });
          clearInput();
          // mode switching while drifting: cycle through every mode
          place(center.clone(), 0, 60);
          const all = ['chase', 'close', 'far', 'hood', 'cockpit', 'cinematic'];
          setMode(mode);
          R['10 mode switching'] = measure(7, 1 / 60, (t) => { touch.throttle = 1; touch.handbrake = t > 0.3 && t < 0.7 ? 1 : 0; touch.steer = t < 0.8 ? 0.8 : 0.35; const k = Math.floor(t / 1); if (Math.abs(t - k) < 1 / 120) setMode(all[(all.indexOf(mode) + k) % all.length]); });
          setMode(mode);
        }
      }
      return out;
    }, { modes, map });
    for (const [mode, R] of Object.entries(r)) results[mode] = { ...(results[mode] || {}), ...R };
    await p.close();
  }
  for (const [mode, R] of Object.entries(results)) {
    console.log(`\n=== ${mode} ===`);
    for (const [k, m] of Object.entries(R).sort()) console.log(k.padEnd(26), JSON.stringify(m));
  }
  await b.close();
})();
