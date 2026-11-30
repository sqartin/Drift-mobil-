// hard cornering at 100 km/h with full steering input (aids on): loads, lift-off, roll, slide
import { Vector3 } from 'three';
import { makeCar, groundWorld } from '../../src/sim/scenarios';
import { CAR_SPECS } from '../../src/sim/specs';
import { InputManager } from '../../src/game/input';
import { updateSettings } from '../../src/settings';
updateSettings({ drivingMode: 'arcade', steerAssist: 0.7, steerSensitivity: 0.85 });
const w = groundWorld(0);
for (const spec of CAR_SPECS) {
  const v = makeCar(spec); v.arcade = 1;
  v.reset(new Vector3(0, 0.03, 0), 0); const s = 100 / 3.6; v.velocity.set(0, 0, s); for (const x of v.wheels) x.omega = s / x.radius; v.gear = 4; v.pendingGear = 4;
  const im = new InputManager(); let minLoad = 1e9, lifted = 0, n = 0, maxRoll = 0, maxSlip = 0, g = 0;
  for (let i = 0; i < 240 * 4; i++) {
    im.touch.steer = 1; im.touch.throttle = i > 240 * 2 ? 0 : 1; im.touch.brake = i > 240 * 2 && i < 240 * 2.6 ? 1 : 0; // corner, then trail-brake
    const inp = im.update(1 / 240, v.rearSlip, v.speed, spec.maxSteer * Math.PI / 180, v.frontTravel, v.slipRate);
    v.step(1 / 240, inp, w);
    if (i > 120) { n++; minLoad = Math.min(minLoad, ...v.wheels.map((x) => x.load)); if (v.groundedWheels < 4) lifted++; const roll = Math.asin(new Vector3(1, 0, 0).applyQuaternion(v.quaternion).y) * 57.3; maxRoll = Math.max(maxRoll, Math.abs(roll)); maxSlip = Math.max(maxSlip, Math.abs(v.rearSlip) * 57.3); if (i < 480) g = Math.max(g, Math.abs(v.yawRate * v.speed) / 9.81); }
  }
  console.log(spec.id, 'peakG', g.toFixed(2), 'minWheelLoad N', minLoad.toFixed(0), 'liftedPct', (lifted / n * 100).toFixed(1), 'maxRollDeg', maxRoll.toFixed(1), 'maxRearSlipDeg', maxSlip.toFixed(1));
}
