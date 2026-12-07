// The menu theme. It is not a file: the game makes it at start-up - a slow koto piece in the In scale
// (miyako-bushi: D Eb G A Bb), low plucked bass strings, a soft drum on the phrase starts and wind under it
// (kaze = wind). Everything is written into a loop modulo its length, so the loop has no seam.
//
// The strings are Karplus-Strong plucks (a noise burst in a delay line with a gentle low-pass), tuned with
// an all-pass so that every note is in tune at this sample rate.

import { setRate, synth } from './synth';

export const MUSIC_RATE = 22050;
const BPM = 66, BEAT = 60 / BPM, BARS = 16;
export const MUSIC_SECONDS = BARS * 4 * BEAT;

// note names of the piece (MIDI numbers)
const D2 = 38, G2 = 43, A2 = 45, Bb2 = 46, D3 = 50, A3 = 57, Bb3 = 58, D4 = 62, Eb4 = 63, G4 = 67, A4 = 69, Bb4 = 70, D5 = 74, Eb5 = 75;
type Note = [beat: number, midi: number, beats: number, vel: number];

/** the melody: four phrases of four bars (A, B, A', C) */
const MELODY: Note[] = [
  // A - the theme rises D Eb G and settles back on D
  [0, D4, 2, .8], [1.5, Eb4, .5, .5], [2, G4, 2, .85], [4, A4, 1, .7], [5, Bb4, .5, .75], [5.5, A4, .5, .55], [6, G4, 2, .7],
  [8, Eb4, 1, .6], [9, D4, 3, .75], [12, A3, 1, .55], [13, Bb3, 1, .6], [14, D4, 2, .7],
  // B - up to the high D, the half-step Eb5 D5 as the peak
  [16, G4, 1, .7], [17, A4, 1, .7], [18, D5, 2, .9], [20, Bb4, .5, .7], [20.5, A4, .5, .6], [21, G4, 1, .65], [22, A4, 2, .75],
  [24, Eb5, 1, .9], [25, D5, 1, .8], [26, Bb4, 1, .7], [27, A4, 1, .65], [28, G4, 1, .65], [29, Eb4, 1, .55], [30, D4, 2, .7],
  // A' - the theme again, answered a little higher, left open on Eb
  [32, D4, 1, .8], [33, G4, 1, .7], [34, A4, 2, .8], [36, Bb4, .5, .75], [36.5, D5, .5, .8], [37, Bb4, 1, .65], [38, A4, 2, .7],
  [40, G4, 1, .65], [41, Eb4, 1, .6], [42, D4, 2, .7], [44, A3, 1, .55], [45, D4, 1, .6], [46, Eb4, 2, .65],
  // C - the descent home
  [48, D5, 1.5, .9], [49.5, Eb5, .5, .7], [50, D5, 1, .8], [51, Bb4, 1, .7], [52, A4, 2, .75], [54, G4, 1, .6], [55, A4, 1, .6],
  [56, Bb4, 1, .7], [57, A4, 1, .65], [58, G4, 1, .6], [59, Eb4, 1, .55], [60, D4, 4, .75],
];
/** low strings: root on the first beat of a bar, its fifth (or a colour note) on the third */
const BASS_BARS: [number, number][] = [
  [D2, A2], [D2, A2], [D2, A2], [D2, D3], [G2, D3], [G2, D3], [A2, D3], [A2, Bb2],
  [D2, A2], [D2, A2], [D2, A2], [D2, Bb2], [Bb2, D3], [G2, D3], [A2, D3], [D2, A2],
];
/** soft drum: phrase starts, and a pick-up into the last phrase */
const DRUM: [beat: number, vel: number][] = [[0, .5], [16, .7], [24, .45], [32, .5], [47, .35], [48, .8], [56, .45]];

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** small deterministic noise source (the piece is the same on every start) */
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1; }

/** One plucked string added into the loop buffers (wrapping at the end): `bright` 0..1 is the hardness of
 *  the pluck, `ring` the seconds it takes to fall to about a third. */
export function pluck(L: Float32Array, R: Float32Array, at: number, freq: number, seconds: number, vel: number, pan: number, bright: number, ring: number, rand: () => number) {
  const sr = MUSIC_RATE, n = L.length;
  const period = sr / freq;
  // loop delay = N samples + half a sample (the two-point average) + d (all-pass)
  let N = Math.floor(period - 0.5 - 0.1); let d = period - N - 0.5;
  if (d < 0.1) { N--; d += 1; }
  const C = (1 - d) / (1 + d);
  const buf = new Float32Array(N);
  // excitation: noise, low-passed by the softness of the pluck, with a notch where the string is plucked
  let lp = 0; const a = 0.25 + 0.7 * bright;
  for (let i = 0; i < N; i++) { lp += a * (rand() - lp); buf[i] = lp; }
  const pos = Math.max(1, Math.round(N * 0.18));
  for (let i = N - 1; i >= pos; i--) buf[i] -= buf[i - pos] * 0.6;
  let mean = 0; for (let i = 0; i < N; i++) mean += buf[i]; mean /= N;
  let peak = 1e-6; for (let i = 0; i < N; i++) { buf[i] -= mean; peak = Math.max(peak, Math.abs(buf[i])); }
  for (let i = 0; i < N; i++) buf[i] /= peak;
  // loss per trip around the loop for the wanted ring time
  const rho = Math.pow(0.35, 1 / (ring * freq));
  const len = Math.min(n, Math.round((seconds + ring * 2.2) * sr));
  const gl = vel * Math.cos((pan + 1) * Math.PI / 4), gr = vel * Math.sin((pan + 1) * Math.PI / 4);
  let prev = 0, apIn = 0, apOut = 0, idx = 0, start = Math.round(at * sr) % n;
  const rel0 = Math.round(seconds * sr), relLen = Math.max(1, len - rel0);
  for (let i = 0; i < len; i++) {
    const x = buf[idx];
    const avg = 0.5 * (x + prev) * rho; prev = x;
    const y = C * avg + apIn - C * apOut; apIn = avg; apOut = y;
    buf[idx] = y; if (++idx === N) idx = 0;
    // the finger leaves the string to ring; the tail is faded so the note ends cleanly
    const env = (i < 32 ? i / 32 : 1) * (i > rel0 ? 1 - (i - rel0) / relLen : 1);
    let o = start + i; if (o >= n) o -= n;
    L[o] += x * gl * env; R[o] += x * gr * env;
  }
}

/** a soft low drum: a falling sine and a short thud */
function drum(L: Float32Array, R: Float32Array, at: number, vel: number, rand: () => number) {
  const sr = MUSIC_RATE, n = L.length, len = Math.round(0.9 * sr);
  let ph = 0, lp = 0;
  const start = Math.round(at * sr) % n;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    ph += 2 * Math.PI * (52 + 46 * Math.exp(-t * 22)) / sr;
    lp += 0.08 * (rand() - lp);
    const v = (Math.sin(ph) * Math.exp(-t * 5.5) + lp * 1.6 * Math.exp(-t * 40)) * vel * Math.min(1, i / 40);
    let o = start + i; if (o >= n) o -= n;
    L[o] += v * 0.7; R[o] += v * 0.7;
  }
}

/** Render the whole loop (stereo, MUSIC_RATE). Takes some tens of milliseconds. */
export function renderTheme(): { left: Float32Array; right: Float32Array } {
  const sr = MUSIC_RATE, n = Math.round(MUSIC_SECONDS * sr);
  const L = new Float32Array(n), R = new Float32Array(n);
  const rand = rng(8613);
  for (const [b, m, len, v] of MELODY) {
    // the koto answers itself an octave below on the long notes
    pluck(L, R, b * BEAT, hz(m), len * BEAT, v * 0.5, -0.25, 0.75, 1.5, rand);
    if (len >= 2) pluck(L, R, (b + 0.5) * BEAT, hz(m - 12), (len - 0.5) * BEAT, v * 0.16, 0.35, 0.35, 1.8, rand);
  }
  BASS_BARS.forEach(([a, b], bar) => {
    pluck(L, R, bar * 4 * BEAT, hz(a), 2 * BEAT, 0.42, 0.2, 0.3, 2.4, rand);
    pluck(L, R, (bar * 4 + 2) * BEAT, hz(b), 2 * BEAT, 0.3, 0.3, 0.3, 2.2, rand);
  });
  for (const [b, v] of DRUM) drum(L, R, b * BEAT, v * 0.5, rand);
  // v1.35: a soft bowed pad under the strings, an open fifth / fourth on each bar's root (in the In scale)
  setRate(sr);
  const PAD: Record<number, number[]> = { [D2]: [A3, D4], [G2]: [G2 + 12, D4], [A2]: [A3, D4], [Bb2]: [Bb3, D4] };
  BASS_BARS.forEach(([root], bar) => {
    for (const m of PAD[root] ?? [A3, D4]) {
      const [pl, pr] = synth(m, 4 * BEAT * 0.98, 0.07, { wave: 'tri', voices: 3, detune: 9, width: 0.9, a: 1.1, d: 1, s: 0.85, r: 1.4, cut: 1500, env: 0, seed: bar * 17 + m });
      let o = Math.round(bar * 4 * BEAT * sr) % n;
      for (let i = 0; i < pl.length; i++) { L[o] += pl[i]; R[o] += pr[i]; if (++o === n) o = 0; }
    }
  });

  // room: two cross-fed echoes, darker on each return; run twice around the loop so the tail of the end is
  // already under the start
  const dl = Math.round(0.31 * sr), dr = Math.round(0.43 * sr);
  const wl = new Float32Array(n), wr = new Float32Array(n);
  let fl = 0, fr = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const il = wr[(i - dl + n) % n], ir = wl[(i - dr + n) % n];
      fl += 0.35 * (il - fl); fr += 0.35 * (ir - fr);
      wl[i] = L[i] * 0.3 + fl * 0.42; wr[i] = R[i] * 0.3 + fr * 0.42;
    }
  }
  // wind: slow swells of soft noise, a different rhythm on each side (periods that divide the loop)
  let nl = 0, nr = 0, nl2 = 0, nr2 = 0;
  const w1 = 2 * Math.PI * 3 / n, w2 = 2 * Math.PI * 5 / n;
  for (let i = 0; i < n; i++) {
    nl += 0.02 * (rand() - nl); nl2 += 0.25 * (nl - nl2);
    nr += 0.02 * (rand() - nr); nr2 += 0.25 * (nr - nr2);
    // both swells are silent at the loop point
    const sl = 0.5 - 0.5 * Math.cos(i * w1), sr2 = 0.5 - 0.5 * Math.cos(i * w2);
    L[i] += wl[i] + nl2 * 0.9 * sl * sl; R[i] += wr[i] + nr2 * 0.9 * sr2 * sr2;
  }
  // level: peak at 0.8
  let peak = 1e-6;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const g = 0.8 / peak;
  for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g; }
  return { left: L, right: R };
}
