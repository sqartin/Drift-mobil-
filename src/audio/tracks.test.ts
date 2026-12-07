import { describe, it, expect } from 'vitest';
import { TRACKS, DRIVE_TRACKS, renderTrack } from './tracks';
import { melody, note } from './synth';

describe('soundtrack', () => {
  it('note names and melodies', () => {
    expect(note('A4')).toBe(69); expect(note('C#5')).toBe(73); expect(note('Bb3')).toBe(58);
    expect(melody('E5:1 -:.5 D5:.5 C5', 4)).toEqual([[4, 76, 1], [5.5, 74, 0.5], [6, 72, 1]]);
  });
  it('three driving tracks, two for the menus', () => {
    expect(DRIVE_TRACKS).toEqual(['rush', 'wangan', 'phonk']);
    expect(TRACKS.filter((t) => t.kind === 'menu').map((t) => t.id)).toEqual(['kaze', 'garage']);
  });

  for (const tr of TRACKS) {
    it(`${tr.title}: a clean loop - no clipping, no silence, no click at the seam, both sides alive`, () => {
      const { left, right, rate } = renderTrack(tr.id);
      const n = left.length;
      expect(n / rate).toBeGreaterThan(40);
      let peak = 0, bad = 0, maxStep = 0, sl = 0, sr = 0;
      for (let i = 0; i < n; i++) {
        if (!Number.isFinite(left[i]) || !Number.isFinite(right[i])) bad++;
        peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
        sl += left[i] * left[i]; sr += right[i] * right[i];
        if (i) maxStep = Math.max(maxStep, Math.abs(left[i] - left[i - 1]), Math.abs(right[i] - right[i - 1]));
      }
      expect(bad).toBe(0);
      expect(peak).toBeLessThanOrEqual(0.8001);
      expect(peak).toBeGreaterThan(0.3);
      expect(Math.sqrt(sr / sl)).toBeGreaterThan(0.6); expect(Math.sqrt(sr / sl)).toBeLessThan(1.6);
      expect(Math.abs(left[0] - left[n - 1])).toBeLessThan(maxStep);
      expect(Math.abs(right[0] - right[n - 1])).toBeLessThan(maxStep);
      for (let s = 0; s + rate <= n; s += rate) {
        let e = 0; for (let i = s; i < s + rate; i++) e += left[i] * left[i] + right[i] * right[i];
        expect(Math.sqrt(e / (2 * rate)), `second ${s / rate}`).toBeGreaterThan(0.01);
      }
    }, 20000);
  }
});
