// Handling "feel" test: sudden full-lock flick at speed through the real input path, arcade vs sim.
import * as THREE from 'three';
import { Track, Surface } from '../src/world/track';
import { Vehicle } from '../src/sim/vehicle';
import { CAR_SPECS } from '../src/sim/specs';
import { InputManager } from '../src/game/input';
import { updateSettings } from '../src/settings';
import { loadGLTF } from '../src/render/assets';
const t = new Track();
const g = new THREE.PlaneGeometry(4000, 4000, 8, 8); g.rotateX(-Math.PI / 2); t.addGround(g, 1, Surface.Asphalt);
const out: any = {};
const FULLGAS = new URLSearchParams(location.search).has('fullgas');
for (const mode of ['sim', 'arcade'] as const) {
  updateSettings({ drivingMode: mode, steerAssist: 0.7, steerSensitivity: 0.85 });
  for (const spec of CAR_SPECS) {
    const scene = await loadGLTF(spec.model);
    const meta = (scene.getObjectByName('car') ?? scene).userData;
    const v = new Vehicle(spec, meta.wheels.map((w: any) => ({ x: w.center[0], y: w.center[1], z: w.center[2], radius: w.radius, width: w.width })), new THREE.Vector3(...meta.size));
    v.reset(new THREE.Vector3(0, 0.3, 0), 0); v.arcade = mode === 'arcade' ? 1 : 0;
    const speed = 80 / 3.6; v.velocity.set(0, 0, speed); for (const w of v.wheels) w.omega = speed / w.radius; v.axleOmega = speed / 0.31; v.gear = 3; v.pendingGear = 3;
    const input = new InputManager(); const DT = 1 / 240;
    let maxBeta = 0, finalYawRate = 0, spun = false;
    for (let i = 0; i < 240 * 5; i++) {
      const time = i * DT;
      input.touch.throttle = 1;
      input.touch.steer = time > 0.5 && time < 1.5 ? 1 : 0; // full lock flick, then let go (wheel springs back)
      const inp = input.update(DT, v.rearSlip, v.speed, spec.maxSteer * Math.PI / 180, v.frontTravel, v.slipRate);
      v.step(DT, inp, t);
      maxBeta = Math.max(maxBeta, Math.abs(v.slipAngle));
      if (Math.abs(v.slipAngle) > 1.4) spun = true;
      finalYawRate = v.yawRate;
    }
    // deliberate drift: handbrake flick, then hold gas and a little steering into the corner
    v.reset(new THREE.Vector3(0, 0.3, 0), 0); v.arcade = mode === 'arcade' ? 1 : 0;
    const sp2 = 70 / 3.6; v.velocity.set(0, 0, sp2); for (const w of v.wheels) w.omega = sp2 / w.radius; v.axleOmega = sp2 / 0.31; v.gear = 2; v.pendingGear = 2;
    const in2 = new InputManager(); let sum = 0, n = 0, dSpun = false;
    for (let i = 0; i < 240 * 5; i++) {
      const time = i * DT;
      in2.touch.throttle = 1;
      in2.touch.handbrake = time > 0.3 && time < 0.75 ? 1 : 0;
      in2.touch.steer = time > 0.3 && time < 0.9 ? 0.8 : time >= 0.9 ? 0.25 : 0;
      const inp = in2.update(DT, v.rearSlip, v.speed, spec.maxSteer * Math.PI / 180, v.frontTravel, v.slipRate);
      v.step(DT, inp, t);
      if (time > 1.5 && time < 4) { sum += Math.abs(v.slipAngle); n++; }
      if (Math.abs(v.slipAngle) > 1.4) dSpun = true;
    }
    const drift = { holdDriftDeg: Math.round(sum / n * 57.3), driftSpun: dSpun };
    // steady cornering: hold a firm turn at ~60 km/h; lateral grip (g) and slide angle
    v.reset(new THREE.Vector3(0, 0.3, 0), 0); v.arcade = mode === 'arcade' ? 1 : 0;
    const sp3 = 60 / 3.6; v.velocity.set(0, 0, sp3); for (const w of v.wheels) w.omega = sp3 / w.radius; v.axleOmega = sp3 / 0.31; v.gear = 2; v.pendingGear = 2;
    const in3 = new InputManager(); let latG = 0, slide = 0, m3 = 0;
    for (let i = 0; i < 240 * 5; i++) {
      const time = i * DT;
      in3.touch.throttle = FULLGAS ? 1 : (v.speed * 3.6 < 60 ? 0.6 : 0.15);
      in3.touch.steer = Math.min(1, time * 0.5); // ramp to full input over 2 s, then hold
      const inp = in3.update(DT, v.rearSlip, v.speed, spec.maxSteer * Math.PI / 180, v.frontTravel, v.slipRate);
      v.step(DT, inp, t);
      if (time > 3) { latG += Math.abs(v.yawRate * v.speed) / 9.81; slide += Math.abs(v.slipAngle); m3++; }
    }
    const corner = { cornerG: +(latG / m3).toFixed(2), cornerSlideDeg: Math.round(slide / m3 * 57.3) };
    out[mode + ':' + spec.id] = { ...corner, ...drift, maxSlideDeg: Math.round(maxBeta * 57.3), spun, settledYawRate: +finalYawRate.toFixed(2), kmhEnd: Math.round(v.speed * 3.6) };
  }
}
(window as any).result = out;
