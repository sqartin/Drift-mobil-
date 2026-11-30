// Handling acceptance test: the 10-scenario physics test track (src/sim/scenarios.ts) for every car.
// Default mode (driver aids on, touch-style on/off throttle) must drive like a well-sorted road car and
// drift on demand; raw physics (aids off, skilled analog driver) must be stable and drift-capable too.
import { describe, it, expect } from 'vitest';
import { runScenarios } from './scenarios';
import { CAR_SPECS } from './specs';

const n = (x: unknown) => x as number;

describe('handling acceptance (aids on, default)', () => {
  for (const spec of CAR_SPECS) {
    it(spec.id, () => {
      const R = runScenarios(spec, { assists: true });
      // normal driving: accelerates straight, brakes straight, corners without sliding
      expect(n(R.accel.t0_100)).toBeLessThan(9);
      expect(n(R.accel.maxSlideDeg)).toBeLessThan(2);
      expect(n(R.braking.distM)).toBeGreaterThan(28);
      expect(n(R.braking.distM)).toBeLessThan(45);
      expect(n(R.braking.headingChangeDeg)).toBeLessThan(3);
      expect(n(R.lowSpeedCorner.maxSlideDeg)).toBeLessThan(10);
      expect(R.highSpeedCorner.spun).toBe(false);
      expect(n(R.highSpeedCorner.maxSlideDeg)).toBeLessThan(6);
      expect(n(R.highSpeedCorner.latG)).toBeGreaterThan(0.6); // 35 % steering input, not the grip limit
      // a sudden full swipe with the gas held: no spin, settles quickly
      expect(R.suddenSteer.spun).toBe(false);
      expect(n(R.suddenSteer.peakSlideDeg)).toBeLessThan(18);
      expect(n(R.suddenSteer.settleS)).toBeGreaterThan(0);
      expect(n(R.suddenSteer.settleS)).toBeLessThan(1.6);
      // full throttle mid-corner does not throw the car sideways without the player asking for a drift
      expect(n(R.powerOversteer.slideOnPowerDeg)).toBeLessThan(15);
      // E-BRAKE starts a drift that can be held at a steady angle and released cleanly
      expect(R.handbrake.spun).toBe(false);
      expect(n(R.handbrake.slideAfter1sDeg)).toBeGreaterThan(15);
      expect(R.driftHold.spun).toBe(false);
      expect(n(R.driftHold.meanAngleDeg)).toBeGreaterThan(20);
      expect(n(R.driftHold.meanAngleDeg)).toBeLessThan(45);
      expect(n(R.driftHold.stdDeg)).toBeLessThan(12);
      expect(n(R.recovery.secondsToGrip)).toBeGreaterThan(0);
      expect(n(R.recovery.secondsToGrip)).toBeLessThan(2);
      // rough road: stays planted and straight
      expect(n(R.bumps.airbornePct)).toBeLessThan(2);
      expect(n(R.bumps.maxPitchDeg)).toBeLessThan(6);
      expect(n(R.bumps.headingDriftDeg)).toBeLessThan(5);
    });
  }
});

describe('handling acceptance (raw physics, aids off)', () => {
  for (const spec of CAR_SPECS) {
    it(spec.id, () => {
      const R = runScenarios(spec, { assists: false });
      expect(n(R.braking.headingChangeDeg)).toBeLessThan(3);
      expect(n(R.braking.maxSlideDeg)).toBeLessThan(3);
      expect(R.highSpeedCorner.spun).toBe(false);
      expect(n(R.highSpeedCorner.latG)).toBeGreaterThan(0.9);
      expect(n(R.bumps.headingDriftDeg)).toBeLessThan(5);
      // a skilled driver can hold a handbrake-initiated drift without spinning (the low-power AE86 is a
      // momentum car and is only required not to spin)
      expect(R.driftHold.spun).toBe(false);
      if (spec.id !== 'ae86') expect(n(R.driftHold.meanAngleDeg)).toBeGreaterThan(20);
    });
  }
});
