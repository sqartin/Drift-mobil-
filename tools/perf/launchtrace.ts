import { runScenarios, setTrace } from '../../src/sim/scenarios';
import { specById } from '../../src/sim/specs';
const car = process.argv[2] || 'r34';
let k = 0;
setTrace((t, v, inp) => {
  if (t === 0) k++;
  if (k !== 3 || t > 5 || Math.abs(t / 0.25 - Math.round(t / 0.25)) > 1e-6) return;
  const W = v.wheels;
  console.log(t.toFixed(2), 'kmh', (v.speed * 3.6).toFixed(0), 'g', v.gear, 'rpm', v.rpm.toFixed(0), 'thr', inp.throttle, '->', v.aidInput.throttle.toFixed(2), 'thrA', v.throttleApplied.toFixed(2), 'cs', v.clutchSlip ? 1 : 0, 'sr', W[2].slipRatio.toFixed(2), W[3].slipRatio.toFixed(2), 'bst', v.boost.toFixed(2), 'Te', v.engineTorqueOut.toFixed(0), 'rb', (v.rearSlip * 57.3).toFixed(1));
});
runScenarios(specById(car), { assists: process.argv[3] !== 'raw' });
