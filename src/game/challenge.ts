// Car classes and medal challenges.
// Every car gets a performance index (PI) from its tuned spec - power-to-weight and tyre grip - and a class
// D / C / B / A / S. Upgrades raise the PI, so a fully built car can move up a class.
// Each course has a medal challenge per class:
//  - score challenge (touge, circuit, drift areas): drift as many points as you can before the clock runs out;
//    bronze / silver / gold need more points on bigger, faster courses and in faster classes;
//  - time attack (gravel rally stages): one lap from a standing start; faster classes must be quicker.
import type { CarSpec } from '../sim/specs';

export type CarClass = 'D' | 'C' | 'B' | 'A' | 'S';
export const CLASSES: CarClass[] = ['D', 'C', 'B', 'A', 'S'];
export const CLASS_COLOR: Record<CarClass, string> = { D: '#9aa3ad', C: '#5fc46a', B: '#3fa3ff', A: '#c06cff', S: '#ff4a5a' };

/** performance index: peak power (kW, at full boost) per tonne, scaled by rear tyre grip */
export function perfIndex(s: CarSpec) {
  let kw = 0;
  for (const p of s.torqueCurve) kw = Math.max(kw, p.nm * p.rpm / 9549);
  return Math.round(kw / s.mass * 1000 * (s.gripRear / 1.5));
}
const LIMITS: [CarClass, number][] = [['D', 150], ['C', 200], ['B', 240], ['A', 300], ['S', Infinity]];
export function classOf(pi: number): CarClass { return LIMITS.find(([, l]) => pi < l)![0]; }

export interface Challenge {
  kind: 'score' | 'time';
  /** score: time limit (s). time attack: time after which the run is a DNF (s) */
  seconds: number;
  /** bronze, silver, gold: points to reach (score) or lap time to beat in seconds (time) */
  targets: [number, number, number];
}

/** class D baselines per course */
const BASE: Record<string, Challenge> = {
  touge: { kind: 'score', seconds: 150, targets: [6000, 14000, 26000] },
  usui: { kind: 'score', seconds: 150, targets: [6000, 14000, 26000] },
  night: { kind: 'score', seconds: 120, targets: [5000, 12000, 22000] },
  circuit: { kind: 'score', seconds: 120, targets: [7000, 16000, 30000] },
  industrial: { kind: 'score', seconds: 90, targets: [4500, 10000, 19000] },
  parking: { kind: 'score', seconds: 90, targets: [4000, 9000, 17000] },
  akagi: { kind: 'time', seconds: 300, targets: [150, 128, 112] },
  canyon: { kind: 'time', seconds: 320, targets: [160, 136, 118] },
};
const SCORE_MUL: Record<CarClass, number> = { D: 1, C: 1.2, B: 1.4, A: 1.6, S: 1.85 };
// lap times are mostly set by corner speed on gravel, so faster classes gain less than in a straight line
const TIME_MUL: Record<CarClass, number> = { D: 1, C: 0.97, B: 0.94, A: 0.91, S: 0.88 };

export function challengeFor(map: string, cls: CarClass): Challenge | null {
  const b = BASE[map];
  if (!b) return null;
  if (b.kind === 'score') {
    const m = SCORE_MUL[cls], r = (x: number) => Math.round(x * m / 500) * 500;
    return { kind: 'score', seconds: b.seconds, targets: [r(b.targets[0]), r(b.targets[1]), r(b.targets[2])] };
  }
  const m = TIME_MUL[cls], r = (x: number) => Math.round(x * m);
  return { kind: 'time', seconds: b.seconds, targets: [r(b.targets[0]), r(b.targets[1]), r(b.targets[2])] };
}

/** medal for a result: 0 none, 1 bronze, 2 silver, 3 gold. value = points (score) or lap seconds (time) */
export function medalFor(c: Challenge, value: number | null): number {
  if (value === null) return 0;
  let m = 0;
  for (let i = 0; i < 3; i++) if (c.kind === 'score' ? value >= c.targets[i] : value <= c.targets[i]) m = i + 1;
  return m;
}
export const MEDAL_NAME = ['', 'Bronze', 'Silver', 'Gold'];
export const MEDAL_ICON = ['—', '🥉', '🥈', '🥇'];
/** m:ss.t - rounded to tenths first, so 59.96 s reads 1:00.0 and not 0:60.0 */
export const fmtTime = (s: number) => { const r = Math.round(Math.max(0, s) * 10) / 10; return `${Math.floor(r / 60)}:${(r % 60).toFixed(1).padStart(4, '0')}`; };
