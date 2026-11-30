import { Vector3 } from 'three';
import { makeCar, groundWorld } from '../../src/sim/scenarios';
import { specById } from '../../src/sim/specs';
const v = makeCar(specById('s15')); v.arcade = 0;
const w = groundWorld(0.06, 6);
v.reset(new Vector3(0, 0.03, 0), 0); const s = 90 / 3.6; v.velocity.set(0, 0, s); for (const x of v.wheels) x.omega = s / x.radius; v.setRearOmega(s / 0.311); v.gear = 4; v.pendingGear = 4;
const inp = { throttle: 0.3, brake: 0, handbrake: 0, steer: 0, shiftUp: false, shiftDown: false, clutch: 0 };
for (let i = 0; i < 240 * 2.5; i++) {
  v.step(1 / 240, inp, w);
  if (i % 24 === 0) { const f = new Vector3(0, 0, 1).applyQuaternion(v.quaternion); console.log((i / 240).toFixed(2), 'y', v.position.y.toFixed(3), 'vy', v.velocity.y.toFixed(2), 'pitch', (Math.asin(f.y) * 57.3).toFixed(1), 'comp', v.wheels.map((x) => x.compression.toFixed(3)).join('/'), 'F', v.wheels.map((x) => (x.suspForce / 1000).toFixed(1)).join('/'), 'contact', v.wheels.map((x) => (x.contact ? 1 : 0)).join(''), 'travel', v.wheels[0].travel, 'rate', v.wheels.map((x) => x.compRate.toFixed(2)).join('/'), 'yaw', v.yawRate.toFixed(2)); }
}
