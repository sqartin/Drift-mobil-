// Straight-line acceleration through the real game input path on a flat 4 km strip.
import * as THREE from 'three';
import { Track, Surface } from '../src/world/track';
import { Vehicle } from '../src/sim/vehicle';
import { CAR_SPECS } from '../src/sim/specs';
import { InputManager } from '../src/game/input';
import { updateSettings } from '../src/settings';
import { loadGLTF } from '../src/render/assets';
updateSettings({ launchAssist: true, autoShift: true });
const t = new Track();
const g = new THREE.PlaneGeometry(200, 4000, 4, 40); g.rotateX(-Math.PI / 2); g.translate(0, 0, 1900);
t.addGround(g, 1, Surface.Asphalt);
const out: any = {};
for (const spec of CAR_SPECS) {
  const scene = await loadGLTF(spec.model);
  const meta = (scene.getObjectByName('car') ?? scene).userData;
  const v = new Vehicle(spec, meta.wheels.map((w: any) => ({ x: w.center[0], y: w.center[1], z: w.center[2], radius: w.radius, width: w.width })), new THREE.Vector3(...meta.size));
  v.reset(new THREE.Vector3(0, 0.3, 0), 0);
  const input = new InputManager();
  const DT = 1 / 240; let tcs = 1; const marks: Record<string, number> = {};
  for (let i = 0; i < 240 * 25; i++) {
    const time = i * DT;
    input.touch.throttle = time > 0.5 ? 1 : 0;
    const inp = input.update(DT, v.rearSlip, v.speed, spec.maxSteer * Math.PI / 180, v.frontTravel, v.slipRate);
    // same launch assist as Game
    const sr = Math.max(v.wheels[2].slipRatio, v.wheels[3].slipRatio);
    const launching = Math.abs(v.speed) < 13 && Math.abs(v.slipAngle) < 0.12 && v.gear === 1 && !v.clutchSlip;
    const target = launching && sr > 0.18 ? Math.max(0.45, 1 - (sr - 0.18) * 1.2) : 1;
    tcs += (target - tcs) * Math.min(1, DT * 6); inp.throttle *= tcs;
    v.step(DT, inp, t);
    const kmh = v.speed * 3.6;
    if (spec.id === 's15' && i % 48 === 0 && time < 5) console.log('A', time.toFixed(1), 'kmh', kmh.toFixed(1), 'rpm', v.rpm.toFixed(0), 'g', v.gear, 'slipR', sr.toFixed(2), 'tcs', tcs.toFixed(2), 'clutchSlip', v.clutchSlip, 'Tout', v.engineTorqueOut.toFixed(0), 'boost', v.boost.toFixed(2), 'fx', (v.wheels[2].fx + v.wheels[3].fx).toFixed(0), 'rearLoad', (v.wheels[2].load + v.wheels[3].load).toFixed(0));
    for (const m of [60, 100, 150]) if (!marks['0-' + m] && kmh >= m) marks['0-' + m] = +(time - 0.5).toFixed(2);
  }
  out[spec.id] = { ...marks, top25s: Math.round(v.speed * 3.6), gear: v.gear };
}
(window as any).result = out;
