import { describe, it, expect } from 'vitest';
import { DriftScorer } from './drift';

// a minimal stand-in for the vehicle fields the scorer reads
const car = (angleDeg: number, kmh: number, speedSign = 1) => ({
  velocity: { x: 0, z: kmh / 3.6 }, slipAngle: angleDeg * Math.PI / 180, groundedWheels: 4, speed: speedSign * kmh / 3.6,
  yawRate: 0, position: { x: 0, z: 0 }, wallContact: false, lastImpact: 0,
}) as any;

const drift = (sc: DriftScorer, secs: number, ang = 40) => { for (let t = 0; t < secs; t += 1 / 60) sc.update(1 / 60, car(ang, 70)); };

describe('drift scoring', () => {
  it('keeps the combo points when the car spins out', () => {
    const sc = new DriftScorer();
    drift(sc, 3);
    const combo = sc.comboValue;
    expect(combo).toBeGreaterThan(0);
    sc.update(1 / 60, car(130, 40));            // spun past 105 deg
    expect(sc.total).toBe(combo);
    expect(sc.events.some((e) => e.kind === 'lost')).toBe(true);
    // still spinning: no new combo starts and the score doesn't change
    for (let i = 0; i < 30; i++) sc.update(1 / 60, car(150, 30));
    expect(sc.current).toBe(0);
    expect(sc.total).toBe(combo);
  });

  it('banks a drift still running when the run ends', () => {
    const sc = new DriftScorer();
    drift(sc, 2);
    const combo = sc.comboValue;
    sc.finalize();
    expect(sc.total).toBe(combo);
    expect(sc.current).toBe(0);
  });

  it('scores again after recovering from a spin', () => {
    const sc = new DriftScorer();
    drift(sc, 2); sc.update(1 / 60, car(130, 40));
    const t0 = sc.total;
    for (let i = 0; i < 60; i++) sc.update(1 / 60, car(0, 50));   // straight again
    drift(sc, 2); sc.finalize();
    expect(sc.total).toBeGreaterThan(t0);
  });

  it('the max angle is an angle that was held, not the peak of a flick or a spin', () => {
    const sc = new DriftScorer();
    drift(sc, 2, 30);
    for (let i = 0; i < 12; i++) sc.update(1 / 60, car(75, 70));   // 0.2 s through 75 deg
    drift(sc, 1, 30);
    expect(sc.maxAngle).toBeGreaterThan(28);
    expect(sc.maxAngle).toBeLessThan(35);
    drift(sc, 1, 58);                                              // a second at 58 deg counts
    expect(sc.maxAngle).toBeCloseTo(58, 0);
    drift(sc, 1, 100);                                             // beyond 90 it is a spin: capped
    expect(sc.maxAngle).toBeLessThanOrEqual(90);
  });
});
