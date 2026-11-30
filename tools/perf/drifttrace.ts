import { runScenarios, setTrace } from '../../src/sim/scenarios';
import { specById } from '../../src/sim/specs';
const car = process.argv[2] || 's15', assists = process.argv[3] !== 'raw';
const from = +(process.argv[4] || 0), to = +(process.argv[5] || 99), step = +(process.argv[6] || 0.25);
let active = false, k = 0;
// the handbrake scenario starts with launchAt 70 km/h gear 2: detect by marker
setTrace((t, v, inp) => {
  if (t === 0) { k++; }
  active = k === 7; // 7th run() call = handbrake/drift scenario
  if (!active || t < from || t > to) return;
  if (Math.abs(t / step - Math.round(t / step)) > 1e-6) return;
  const W = v.wheels;
  console.log(t.toFixed(2), 'b', (v.slipAngle * 57.3).toFixed(1), 'rb', (v.rearSlip * 57.3).toFixed(1), 'ft', (v.frontTravel * 57.3).toFixed(1), 'wa', (v.steerAngle * 57.3).toFixed(1), 'yaw', v.yawRate.toFixed(2), 'kmh', (v.speed * 3.6).toFixed(0), 'g', v.gear, 'rpm', v.rpm.toFixed(0), 'st', inp.steer.toFixed(2), 'thr', inp.throttle.toFixed(1), '->', v.aidInput.throttle.toFixed(2), 'hb', inp.handbrake, 'sr', W[2].slipRatio.toFixed(2), W[3].slipRatio.toFixed(2), 'ra', (W[2].slipAngle * 57.3).toFixed(0), 'fa', (W[0].slipAngle * 57.3).toFixed(0), 'latch', v.driftLatch.toFixed(2), 'cl', v.aidInput.clutch, 'Te', v.engineTorqueOut.toFixed(0), 'bst', v.boost.toFixed(2), 'cs', v.clutchSlip ? 1 : 0, 'thrA', v.throttleApplied.toFixed(2), 'ld', (W[2].load/1000).toFixed(1), (W[3].load/1000).toFixed(1), 'fx', (W[2].fx/1000).toFixed(1), (W[3].fx/1000).toFixed(1));
});
runScenarios(specById(car), { assists });
