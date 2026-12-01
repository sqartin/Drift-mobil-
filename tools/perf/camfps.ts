// camera frame-rate independence: same car motion, rig updated at 30 vs 60 vs 120 fps
import { Vector3, PerspectiveCamera } from 'three';
import { makeCar, groundWorld } from '../../src/sim/scenarios';
import { specById } from '../../src/sim/specs';
import { CameraRig } from '../../src/game/cameraRig';
const w = groundWorld(0);
const MODE = (process.argv[2] || 'chase') as any;
const run = (fps: number) => {
  const v = makeCar(specById('s15')); v.arcade = 1; v.reset(new Vector3(0, 0.03, 0), 0);
  const rig = new CameraRig(new PerspectiveCamera(60, 2, 0.1, 1000)); rig.mode = MODE;
  const out: Vector3[] = []; const sub = 240 / fps;
  for (let f = 0; f < fps * 6; f++) {
    for (let k = 0; k < sub; k++) { const t = (f * sub + k) / 240; v.step(1 / 240, { throttle: 1, brake: 0, handbrake: t > 3 && t < 3.4 ? 1 : 0, steer: t > 2.8 ? 0.4 : 0, shiftUp: false, shiftDown: false, clutch: 0 }, w); }
    rig.update(1 / fps, v, v.position, v.quaternion, new Vector3(1.8, 1.2, 4.4));
    if (f % (fps / 2) === 0) out.push(rig.camera.position.clone().sub(v.position));
  }
  return out;
};
const a = run(30), b = run(60), c = run(120);
let m1 = 0, m2 = 0; for (let i = 0; i < a.length; i++) { m1 = Math.max(m1, a[i].distanceTo(b[i])); m2 = Math.max(m2, b[i].distanceTo(c[i])); }
console.log(MODE, 'max camera offset diff 30vs60', m1.toFixed(3), 'm, 60vs120', m2.toFixed(3), 'm');
if (process.argv[3]) for (let i = 0; i < a.length; i += 2) console.log((i / 2).toFixed(1), 'off30', a[i].toArray().map((x) => x.toFixed(2)).join(','), 'off60', b[i].toArray().map((x) => x.toFixed(2)).join(','));
