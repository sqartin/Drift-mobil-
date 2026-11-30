// Prints the physics test-track results for every car (assists on and off).
// npx tsx tools/physics-report.ts [assists|raw|both]
import { runAll } from '../src/sim/scenarios';
const which = process.argv[2] || 'both';
for (const assists of which === 'both' ? [true, false] : [which === 'assists']) {
  const res = runAll(assists);
  console.log(`\n=== ${assists ? 'ASSISTS ON (default)' : 'RAW PHYSICS (assists off)'} ===`);
  const scen = Object.keys(Object.values(res)[0]);
  for (const sc of scen) {
    console.log(sc.padEnd(16), Object.entries(res).map(([car, r]) => `${car}: ${Object.entries(r[sc]).map(([k, v]) => `${k}=${v}`).join(' ')}`).join(' | '));
  }
}
