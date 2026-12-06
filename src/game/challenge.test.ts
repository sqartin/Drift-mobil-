import { describe, it, expect, beforeEach } from 'vitest';
import { perfIndex, classOf, challengeFor, medalFor, CLASSES, fmtTime } from './challenge';
import { CAR_SPECS, specById } from '../sim/specs';
import { applyUpgrades, dev, finishRun, profile, RunResult } from './profile';

const run = (o: Partial<RunResult> = {}): RunResult => ({ map: 'circuit', car: 's15', score: 0, bestCombo: 0, maxAngle: 0, driftKm: 0, time: 60, stars: [], conesHit: 0, tandemSec: 0, transitions: 0, zonesDone: 0, quit: true, ...o });

describe('car classes', () => {
  it('stock cars fall into the expected classes', () => {
    const cls = Object.fromEntries(CAR_SPECS.map((c) => [c.id, classOf(perfIndex(c))]));
    expect(cls).toEqual({ ae86: 'D', z33: 'C', fc: 'C', s13: 'C', s15: 'B', fd: 'B', s180: 'B', r34: 'A', jza80: 'A' });
  });
  it('a full build moves a car up', () => {
    const full = { engine: 3, turbo: 3, tires: 3, diff: 3, suspension: 3, weight: 3 };
    for (const c of CAR_SPECS) expect(perfIndex(applyUpgrades(c, full))).toBeGreaterThan(perfIndex(c));
    expect(classOf(perfIndex(applyUpgrades(specById('s180'), full)))).toBe('S');
  });
});

describe('medal challenges', () => {
  it('every course has a challenge for every class, harder in faster classes', () => {
    for (const m of ['touge', 'usui', 'night', 'akagi', 'canyon', 'circuit', 'industrial', 'parking']) {
      let prev = challengeFor(m, 'D')!;
      for (const c of CLASSES.slice(1)) {
        const ch = challengeFor(m, c)!;
        if (ch.kind === 'score') expect(ch.targets[2]).toBeGreaterThan(prev.targets[2]); else expect(ch.targets[2]).toBeLessThan(prev.targets[2]);
        prev = ch;
      }
    }
  });
  it('medals from points and lap times', () => {
    const s = challengeFor('touge', 'D')!, t = challengeFor('akagi', 'D')!;
    expect(medalFor(s, s.targets[0] - 1)).toBe(0);
    expect(medalFor(s, s.targets[1])).toBe(2);
    expect(medalFor(t, t.targets[2] - 1)).toBe(3);
    expect(medalFor(t, t.targets[0] + 1)).toBe(0);
    expect(medalFor(t, null)).toBe(0);
  });
  beforeEach(() => dev.reset());
  it('a better medal pays once, the best value is kept', () => {
    const ch = challengeFor('circuit', 'B')!;
    const a = finishRun(run({ score: ch.targets[1], challenge: { map: 'circuit', cls: 'B', kind: 'score', value: ch.targets[1], medal: 2, targets: ch.targets } }));
    expect(a.medal?.reward).toBeGreaterThan(0);
    const b = finishRun(run({ score: ch.targets[0], challenge: { map: 'circuit', cls: 'B', kind: 'score', value: ch.targets[0], medal: 1, targets: ch.targets } }));
    expect(b.medal?.reward).toBe(0);
    expect(profile().medals.circuit.B).toEqual({ medal: 2, best: ch.targets[1] });
    const tl = challengeFor('akagi', 'C')!;
    finishRun(run({ map: 'akagi', challenge: { map: 'akagi', cls: 'C', kind: 'time', value: 140, medal: 1, targets: tl.targets } }));
    finishRun(run({ map: 'akagi', challenge: { map: 'akagi', cls: 'C', kind: 'time', value: 150, medal: 0, targets: tl.targets } }));
    expect(profile().medals.akagi.C!.best).toBe(140);
  });

  it('lap times never show 60 seconds', () => {
    expect(fmtTime(59.96)).toBe('1:00.0');
    expect(fmtTime(119.97)).toBe('2:00.0');
    expect(fmtTime(61.24)).toBe('1:01.2');
    expect(fmtTime(9.04)).toBe('0:09.0');
  });
});
