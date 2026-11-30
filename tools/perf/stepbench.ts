import { Vector3 } from 'three';
import { Vehicle } from '../../src/sim/vehicle';
import { specById } from '../../src/sim/specs';
const flat: any = { raycast(o: any, d: any, max: number, hit: any) { const t = -o.y / d.y; if (d.y >= 0 || t > max) return false; hit.dist = t; hit.normal.set(0, 1, 0); hit.grip = 1; hit.surface = 0; return true; }, wallPenetration() { return 0; } };
const wheels = [[0.73, 1.25], [-0.73, 1.25], [0.73, -1.15], [-0.73, -1.15]].map(([x, z]) => ({ x, y: 0.31, z, radius: 0.31, width: 0.25 }));
const v = new Vehicle(specById('s15'), wheels, new Vector3(1.8, 1.25, 4.4));
v.arcade = 1;
const inp = { throttle: 1, brake: 0, handbrake: 0, steer: 0.3, shiftUp: false, shiftDown: false, clutch: 0 };
for (let i = 0; i < 20000; i++) v.step(1 / 240, inp, flat); // warm up
(globalThis as any).gc?.();
const h0 = process.memoryUsage().heapUsed; const t0 = performance.now();
const N = 100000;
for (let i = 0; i < N; i++) { inp.steer = Math.sin(i / 500) * 0.5; inp.handbrake = i % 2000 < 50 ? 1 : 0; v.step(1 / 240, inp, flat); }
const t1 = performance.now();
console.log('us/step', ((t1 - t0) * 1000 / N).toFixed(2), 'heap delta KB (no gc)', ((process.memoryUsage().heapUsed - h0) / 1024).toFixed(0));

// allocation sampling (include objects collected by GC) to find hot allocation lines
import { Session } from 'node:inspector/promises';
const session = new Session(); session.connect();
await session.post('HeapProfiler.enable');
await session.post('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMinorGC: true, includeObjectsCollectedByMajorGC: true });
for (let i = 0; i < 50000; i++) { inp.steer = Math.sin(i / 500) * 0.5; v.step(1 / 240, inp, flat); }
const { profile } = await session.post('HeapProfiler.stopSampling') as any;
const agg = new Map<string, number>();
const walk = (n: any) => { if (n.selfSize) { const k = `${n.callFrame.functionName} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}:${n.callFrame.columnNumber}`; agg.set(k, (agg.get(k) || 0) + n.selfSize); } n.children.forEach(walk); };
walk(profile.head);
console.log('alloc bytes/step ~', ([...agg.values()].reduce((a, b) => a + b, 0) / 50000).toFixed(0));
[...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([k, b]) => console.log((b / 1024).toFixed(0).padStart(6), 'KB', k));
