import { describe, it, expect } from 'vitest';
import { renderTheme, pluck, MUSIC_RATE, MUSIC_SECONDS } from './music';

/** pitch of a signal by autocorrelation around the expected period (parabolic peak) */
function pitch(x: Float32Array, expect: number) {
  const p0 = MUSIC_RATE / expect, lo = Math.floor(p0 * 0.9), hi = Math.ceil(p0 * 1.1), n = 6000, from = 2000;
  const ac = (lag: number) => { let s = 0; for (let i = from; i < from + n; i++) s += x[i] * x[i + lag]; return s; };
  let best = lo, bv = -Infinity; for (let l = lo; l <= hi; l++) { const v = ac(l); if (v > bv) { bv = v; best = l; } }
  const a = ac(best - 1), b = bv, c = ac(best + 1);
  return MUSIC_RATE / (best + 0.5 * (a - c) / (a - 2 * b + c));
}
const cents = (f: number, ref: number) => 1200 * Math.log2(f / ref);

describe('menu theme', () => {
  it('every string is in tune (within 6 cents) from the bass to the top note', () => {
    let seed = 7; const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1;
    for (const midi of [38, 45, 50, 57, 62, 63, 67, 69, 70, 74, 75]) {
      const f = 440 * Math.pow(2, (midi - 69) / 12);
      const L = new Float32Array(MUSIC_RATE * 2), R = new Float32Array(MUSIC_RATE * 2);
      pluck(L, R, 0, f, 1.5, 1, 0, 0.7, 1.5, rand);
      expect(Math.abs(cents(pitch(L, f), f)), 'midi ' + midi).toBeLessThan(6);
    }
  });

  it('the loop is clean: no clipping, no silence, no click at the seam, both sides alive', () => {
    const { left, right } = renderTheme();
    const n = left.length;
    expect(n).toBe(Math.round(MUSIC_SECONDS * MUSIC_RATE));
    let peak = 0, sl = 0, sr = 0, dc = 0, maxStep = 0, bad = 0;
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(left[i]) || !Number.isFinite(right[i])) bad++;
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      sl += left[i] * left[i]; sr += right[i] * right[i]; dc += left[i];
      if (i) maxStep = Math.max(maxStep, Math.abs(left[i] - left[i - 1]));
    }
    expect(bad).toBe(0);
    expect(peak).toBeLessThanOrEqual(0.801);
    const rmsL = Math.sqrt(sl / n), rmsR = Math.sqrt(sr / n);
    expect(rmsL).toBeGreaterThan(0.04); expect(rmsL).toBeLessThan(0.3);
    expect(rmsR / rmsL).toBeGreaterThan(0.5); expect(rmsR / rmsL).toBeLessThan(2);
    expect(Math.abs(dc / n)).toBeLessThan(0.01);
    // the jump from the last sample back to the first is no bigger than the steps inside the piece
    expect(Math.abs(left[0] - left[n - 1])).toBeLessThan(maxStep);
    expect(Math.abs(right[0] - right[n - 1])).toBeLessThan(maxStep);
    // no second of the piece is silent, none is far louder than the rest
    for (let s = 0; s + MUSIC_RATE <= n; s += MUSIC_RATE) {
      let e = 0; for (let i = s; i < s + MUSIC_RATE; i++) e += left[i] * left[i] + right[i] * right[i];
      const r = Math.sqrt(e / (2 * MUSIC_RATE));
      expect(r, 'second ' + s / MUSIC_RATE).toBeGreaterThan(0.01);
      expect(r, 'second ' + s / MUSIC_RATE).toBeLessThan(0.4);
    }
  });
});
