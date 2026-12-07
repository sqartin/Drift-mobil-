// A small offline synthesiser for the game's music: every track is made by code at run time (no audio files),
// rendered once into a stereo loop. Instruments write their sound into loop "buses" that wrap at the end, and
// the effects (reverb, delay, tape wobble) run twice around the loop, so the tail of the last bar is already
// under the first and the loop has no seam.
//
// Everything here works at one sample rate (setRate) and is deterministic (seeded noise): a track sounds the same
// on every phone and every start.

export let SR = 24000;
export function setRate(sr: number) { SR = sr; }

export interface Bus { L: Float32Array; R: Float32Array; n: number }
export const bus = (n: number): Bus => ({ L: new Float32Array(n), R: new Float32Array(n), n });
export const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** deterministic noise in -1..1 */
export function rng(seed: number) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1; }

const NAMES: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
/** "C#4" -> 61 */
export function note(s: string) {
  const m = /^([A-G][#b]?)(-?\d)$/.exec(s);
  if (!m) throw new Error('bad note ' + s);
  return 12 * (+m[2] + 1) + NAMES[m[1]];
}
export type Note = [beat: number, midi: number, beats: number];
/** A melody as text: "E5:1 D5:.5 -:.5 G5:2" (note:beats, "-" a rest), starting at `from` beats. */
export function melody(text: string, from = 0): Note[] {
  const out: Note[] = [];
  let b = from;
  for (const tok of text.trim().split(/\s+/)) {
    const [n, l] = tok.split(':');
    const len = l === undefined ? 1 : +l;
    if (n !== '-') out.push([b, note(n), len]);
    b += len;
  }
  return out;
}
/** chord from a root note name and intervals */
export const chord = (root: string, iv: number[]) => iv.map((i) => note(root) + i);

/** add a sound into a loop bus at `at` seconds (wrapping); pan -1..1, equal power, 1 in the middle */
export function put(b: Bus, at: number, l: Float32Array, r: Float32Array | null, gain = 1, pan = 0) {
  const a = (pan + 1) * Math.PI / 4;
  const gl = gain * Math.cos(a) * Math.SQRT2, gr = gain * Math.sin(a) * Math.SQRT2;
  const rr = r ?? l, n = b.n, L = b.L, R = b.R;
  let o = ((Math.round(at * SR) % n) + n) % n;
  for (let i = 0; i < l.length; i++) { L[o] += l[i] * gl; R[o] += rr[i] * gr; if (++o === n) o = 0; }
}
/** the same sound into several buses (dry + effect sends) */
export function send(targets: [Bus, number][], at: number, s: [Float32Array, Float32Array | null], pan = 0) {
  for (const [b, g] of targets) if (g) put(b, at, s[0], s[1], g, pan);
}

// ---------------- building blocks ----------------
/** state-variable filter (Zavalishin TPT): low / band / high pass, cutoff changes per call */
export class SVF {
  private ic1 = 0; private ic2 = 0; private g = 0; private k = 1; private a1 = 1;
  set(fc: number, q = 0.707) {
    const f = Math.min(fc, SR * 0.45);
    this.g = Math.tan(Math.PI * f / SR); this.k = 1 / q; this.a1 = 1 / (1 + this.g * (this.g + this.k));
  }
  low = 0; band = 0; high = 0;
  run(x: number) {
    const v1 = (this.ic1 + this.g * (x - this.ic2)) * this.a1;
    const v2 = this.ic2 + this.g * v1;
    this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2;
    this.low = v2; this.band = v1; this.high = x - this.k * v1 - v2;
    return v2;
  }
}
const blep = (t: number, dt: number) => {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
};

export type Wave = 'saw' | 'square' | 'tri' | 'sine';
export interface SynthOpt {
  wave?: Wave;
  /** unison voices and their spread in cents (supersaw: 7 voices, 25 cents) */
  voices?: number; detune?: number;
  /** stereo width of the unison voices 0..1 */
  width?: number;
  /** amplitude envelope (seconds, sustain 0..1) */
  a?: number; d?: number; s?: number; r?: number;
  /** low-pass: base cutoff Hz, envelope amount Hz, envelope decay s, resonance */
  cut?: number; env?: number; fd?: number; q?: number;
  /** vibrato depth (cents), rate (Hz), delay before it starts (s) */
  vib?: number; vibRate?: number; vibDelay?: number;
  /** slide from this note into the played one, over glideT seconds */
  from?: number; glideT?: number;
  /** a sine one octave below, level */
  sub?: number;
  /** soft saturation amount (0 = clean) */
  drive?: number;
  seed?: number;
}
/** a subtractive synth note: unison oscillators -> low-pass with its envelope -> amplitude envelope */
export function synth(midi: number, dur: number, vel: number, o: SynthOpt): [Float32Array, Float32Array] {
  const a = o.a ?? 0.005, d = o.d ?? 0.2, s = o.s ?? 0.7, r = o.r ?? 0.15;
  const len = Math.max(1, Math.round((dur + r) * SR));
  const L = new Float32Array(len), R = new Float32Array(len);
  const V = o.voices ?? 1, det = o.detune ?? 0, width = o.width ?? 0.6, wave = o.wave ?? 'saw';
  const rand = rng(o.seed ?? (midi * 7919 + Math.round(dur * 1000)));
  const f0 = hz(midi), from = o.from !== undefined ? hz(o.from) : f0, gT = o.glideT ?? 0.06;
  const ph = new Float64Array(V), ratio = new Float64Array(V), pl = new Float64Array(V), pr = new Float64Array(V);
  for (let v = 0; v < V; v++) {
    ph[v] = (rand() + 1) / 2;
    const x = V === 1 ? 0 : v / (V - 1) * 2 - 1; // -1..1
    ratio[v] = Math.pow(2, x * det / 1200);
    const p = x * width, ang = (p + 1) * Math.PI / 4;
    pl[v] = Math.cos(ang) * Math.SQRT2 / Math.sqrt(V); pr[v] = Math.sin(ang) * Math.SQRT2 / Math.sqrt(V);
  }
  const fl = new SVF(), fr = new SVF();
  const cut = o.cut ?? 6000, envA = o.env ?? 0, fd = o.fd ?? 0.2, q = o.q ?? 0.8;
  const vib = o.vib ?? 0, vibRate = o.vibRate ?? 5.5, vibDelay = o.vibDelay ?? 0.25;
  const sub = o.sub ?? 0, drive = o.drive ?? 0;
  let subPh = 0;
  const relStart = dur, endEnv = (t: number) => (t < a ? t / a : t < a + d ? 1 - (1 - s) * (t - a) / d : s);
  const relLevel = endEnv(relStart);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    if ((i & 7) === 0) {
      const c = cut + envA * Math.exp(-t / fd);
      fl.set(c, q); fr.set(c, q);
    }
    let f = from === f0 ? f0 : f0 + (from - f0) * Math.exp(-t / gT * 3);
    if (vib && t > vibDelay) f *= Math.pow(2, vib / 1200 * Math.sin(2 * Math.PI * vibRate * t) * Math.min(1, (t - vibDelay) / 0.3));
    let l = 0, rr = 0;
    for (let v = 0; v < V; v++) {
      const dt = f * ratio[v] / SR;
      let p = ph[v] + dt; if (p >= 1) p -= 1; ph[v] = p;
      let x: number;
      if (wave === 'saw') x = 2 * p - 1 - blep(p, dt);
      else if (wave === 'square') { x = (p < 0.5 ? 1 : -1) + blep(p, dt); let q2 = p + 0.5; if (q2 >= 1) q2 -= 1; x -= blep(q2, dt); }
      else if (wave === 'tri') x = 1 - 4 * Math.abs(p - 0.5);
      else x = Math.sin(2 * Math.PI * p);
      l += x * pl[v]; rr += x * pr[v];
    }
    if (sub) { subPh += f / 2 / SR; if (subPh >= 1) subPh -= 1; const sv = Math.sin(2 * Math.PI * subPh) * sub; l += sv; rr += sv; }
    l = fl.run(l); rr = fr.run(rr);
    if (drive) { l = Math.tanh(l * (1 + drive)) / (1 + drive * 0.5); rr = Math.tanh(rr * (1 + drive)) / (1 + drive * 0.5); }
    const env = t < relStart ? endEnv(t) : relLevel * Math.max(0, 1 - (t - relStart) / r);
    const click = i < 48 ? i / 48 : 1;
    L[i] = l * env * vel * click; R[i] = rr * env * vel * click;
  }
  return [L, R];
}

/** FM electric piano (the city-pop / lo-fi keys): a bell-like attack that mellows, stereo tremolo */
export function epiano(midi: number, dur: number, vel: number, o: { bright?: number; trem?: number } = {}): [Float32Array, Float32Array] {
  const f = hz(midi), rel = 0.35, len = Math.round((dur + rel) * SR);
  const L = new Float32Array(len), R = new Float32Array(len);
  const bright = o.bright ?? 1, trem = o.trem ?? 0.18;
  const decay = 0.6 + Math.max(0, (72 - midi)) * 0.03;
  let pc = 0, pm = 0, pt = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    pm += f / SR; if (pm >= 1) pm -= 1;
    pc += f / SR; if (pc >= 1) pc -= 1;
    pt += f * 14 / SR; if (pt >= 1) pt -= 1;
    const idx = (1.8 * vel * bright) * Math.exp(-t * 5) + 0.35 * bright;
    const m = Math.sin(2 * Math.PI * pm) * idx;
    const c = Math.sin(2 * Math.PI * pc + m);
    const tine = Math.sin(2 * Math.PI * pt) * Math.exp(-t * 35) * 0.25 * vel * bright;
    const amp = Math.min(1, t / 0.002) * Math.exp(-t / (decay * 1.6)) * (t > dur ? Math.max(0, 1 - (t - dur) / rel) : 1) * vel;
    const tr = Math.sin(2 * Math.PI * 4.2 * t) * trem;
    const x = (c + tine) * amp;
    L[i] = x * (1 + tr); R[i] = x * (1 - tr);
  }
  return [L, R];
}

// ---------------- drums ----------------
export function kick(vel: number, o: { f0?: number; f1?: number; pd?: number; decay?: number; click?: number; drive?: number } = {}): [Float32Array, null] {
  const f0 = o.f0 ?? 160, f1 = o.f1 ?? 48, pd = o.pd ?? 0.03, decay = o.decay ?? 0.3, click = o.click ?? 0.4, drive = o.drive ?? 1.2;
  const len = Math.round((decay * 4) * SR), out = new Float32Array(len);
  const rand = rng(77);
  let ph = 0, hp = 0, prev = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    ph += 2 * Math.PI * (f1 + (f0 - f1) * Math.exp(-t / pd)) / SR;
    const n = rand(); hp = 0.6 * (hp + n - prev); prev = n;
    let x = Math.sin(ph) * Math.exp(-t / decay) + hp * click * Math.exp(-t * 400);
    x = Math.tanh(x * (1 + drive)) / Math.tanh(1 + drive);
    out[i] = x * vel * Math.min(1, i / 8);
  }
  return [out, null];
}
export function snare(vel: number, o: { tone?: number; decay?: number; noise?: number; nd?: number; bright?: number; seed?: number } = {}): [Float32Array, Float32Array] {
  const tone = o.tone ?? 185, decay = o.decay ?? 0.08, noise = o.noise ?? 0.9, nd = o.nd ?? 0.16, bright = o.bright ?? 3500;
  const len = Math.round(nd * 5 * SR), L = new Float32Array(len), R = new Float32Array(len);
  const ra = rng(o.seed ?? 11), rb = rng((o.seed ?? 11) + 1);
  const fa = new SVF(), fb = new SVF(); fa.set(bright, 0.6); fb.set(bright, 0.6);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    ph += 2 * Math.PI * tone * (1 + 0.4 * Math.exp(-t * 60)) / SR;
    const body = Math.sin(ph) * Math.exp(-t / decay) * 0.8;
    const ne = Math.exp(-t / nd) * noise;
    fa.run(ra()); fb.run(rb());
    const a = Math.min(1, i / 6);
    L[i] = (body + (fa.high * 0.7 + fa.band) * ne) * vel * a;
    R[i] = (body + (fb.high * 0.7 + fb.band) * ne) * vel * a;
  }
  return [L, R];
}
export function clap(vel: number, o: { decay?: number; tone?: number; seed?: number } = {}): [Float32Array, Float32Array] {
  const decay = o.decay ?? 0.14, tone = o.tone ?? 1300, len = Math.round((decay * 5 + 0.03) * SR);
  const L = new Float32Array(len), R = new Float32Array(len);
  const ra = rng(o.seed ?? 21), rb = rng((o.seed ?? 21) + 5);
  const fa = new SVF(), fb = new SVF(); fa.set(tone, 1.4); fb.set(tone * 1.08, 1.4);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    // three quick hands, then the room
    const burst = t < 0.03 ? Math.exp(-((t % 0.01) / 0.0025)) : Math.exp(-(t - 0.03) / decay);
    fa.run(ra()); fb.run(rb());
    L[i] = fa.band * burst * vel * 2.2; R[i] = fb.band * burst * vel * 2.2;
  }
  return [L, R];
}
/** 808-style metallic hat: six detuned squares, high-passed */
const HAT_F = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0];
export function hat(vel: number, open = false, o: { decay?: number; tone?: number } = {}): [Float32Array, Float32Array] {
  const decay = o.decay ?? (open ? 0.22 : 0.035), len = Math.round(decay * 5 * SR);
  const L = new Float32Array(len), R = new Float32Array(len);
  const ph = HAT_F.map(() => 0), mul = (o.tone ?? 1) * 1.7;
  const fa = new SVF(), fb = new SVF(); fa.set(Math.min(9000, SR * 0.4), 0.9); fb.set(Math.min(7800, SR * 0.38), 0.9);
  const rand = rng(31);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    let x = 0;
    for (let k = 0; k < 6; k++) { ph[k] += HAT_F[k] * mul / SR; if (ph[k] >= 1) ph[k] -= 1; x += ph[k] < 0.5 ? 1 : -1; }
    x = x / 6 + rand() * 0.5;
    fa.run(x); fb.run(x);
    const e = Math.exp(-t / decay) * vel * Math.min(1, i / 4);
    L[i] = fa.high * e; R[i] = fb.high * e;
  }
  return [L, R];
}
/** a crash / ride swell: noise and the hat metal, long */
export function crash(vel: number, decay = 1.4): [Float32Array, Float32Array] {
  const len = Math.round(decay * 3 * SR), L = new Float32Array(len), R = new Float32Array(len);
  const ra = rng(41), rb = rng(43);
  const fa = new SVF(), fb = new SVF(); fa.set(Math.min(6500, SR * 0.3), 0.7); fb.set(Math.min(7000, SR * 0.32), 0.7);
  const ph = HAT_F.map(() => 0);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    let m = 0; for (let k = 0; k < 6; k++) { ph[k] += HAT_F[k] * 2.3 / SR; if (ph[k] >= 1) ph[k] -= 1; m += ph[k] < 0.5 ? 1 : -1; }
    fa.run(ra() + m * 0.08); fb.run(rb() + m * 0.08);
    const e = Math.exp(-t / decay) * vel * Math.min(1, i / 30);
    L[i] = fa.high * e; R[i] = fb.high * e;
  }
  return [L, R];
}
/** the 808 cowbell, tuned: two squares a fifth-ish apart through a band-pass (the drift-phonk lead) */
export function cowbell(midi: number, vel: number, decay = 0.28): [Float32Array, Float32Array] {
  const f1 = hz(midi), f2 = f1 * 1.4814, len = Math.round(decay * 4 * SR);
  const L = new Float32Array(len), R = new Float32Array(len);
  const bp = new SVF(); bp.set(Math.min(f2 * 1.6, SR * 0.4), 1.8);
  let p1 = 0, p2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    p1 += f1 / SR; if (p1 >= 1) p1 -= 1; p2 += f2 / SR; if (p2 >= 1) p2 -= 1;
    const x = ((p1 < 0.5 ? 1 : -1) + (p2 < 0.5 ? 1 : -1)) * 0.5;
    bp.run(x);
    // a sharp hit, then a ringing tail
    const e = (0.65 * Math.exp(-t / 0.018) + 0.45 * Math.exp(-t / decay)) * vel * Math.min(1, i / 6);
    const y = (bp.band * 1.3 + bp.low * 0.35) * e;
    L[i] = y; R[i] = y;
  }
  return [L, R];
}
/** 808 bass: a sine with a falling attack, saturated, optional slide from another note */
export function bass808(midi: number, dur: number, vel: number, o: { from?: number; drive?: number; slide?: number } = {}): [Float32Array, null] {
  const f = hz(midi), from = o.from !== undefined ? hz(o.from) : f, drive = o.drive ?? 2.2, slide = o.slide ?? 0.12;
  const rel = 0.08, len = Math.round((dur + rel) * SR), out = new Float32Array(len);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    let fr = from === f ? f : f + (from - f) * Math.max(0, 1 - t / slide);
    fr *= 1 + 0.6 * Math.exp(-t / 0.012);
    ph += 2 * Math.PI * fr / SR;
    let x = Math.sin(ph);
    x = Math.tanh(x * (1 + drive)) / Math.tanh(1 + drive);
    const env = Math.min(1, i / 20) * (0.75 + 0.25 * Math.exp(-t / 0.25)) * (t > dur ? Math.max(0, 1 - (t - dur) / rel) : 1);
    out[i] = x * env * vel;
  }
  return [out, null];
}
/** a rising noise sweep into a new section */
export function riser(seconds: number, vel: number): [Float32Array, Float32Array] {
  const len = Math.round(seconds * SR), L = new Float32Array(len), R = new Float32Array(len);
  const ra = rng(51), rb = rng(53), fa = new SVF(), fb = new SVF();
  for (let i = 0; i < len; i++) {
    const x = i / len;
    if ((i & 7) === 0) { const c = 300 * Math.pow(SR * 0.4 / 300, x * x); fa.set(c, 2.5); fb.set(c * 1.05, 2.5); }
    fa.run(ra()); fb.run(rb());
    const e = x * x * vel;
    L[i] = fa.band * e; R[i] = fb.band * e;
  }
  return [L, R];
}

// ---------------- effects (run around the loop twice: no seam) ----------------
const COMBS = [1116, 1188, 1277, 1356, 1422, 1491], APS = [556, 441, 341, 225];
/** Freeverb-style hall: wet signal of `inp` added to `out` */
export function reverb(inp: Bus, out: Bus, o: { room?: number; damp?: number; wet?: number; pre?: number } = {}) {
  const room = o.room ?? 0.84, damp = o.damp ?? 0.35, wet = o.wet ?? 1, n = inp.n, sc = SR / 44100;
  const pre = Math.round((o.pre ?? 0.015) * SR);
  for (const side of [0, 1] as const) {
    const src = side ? inp.R : inp.L, dst = side ? out.R : out.L, spread = side ? 23 : 0;
    const cb = COMBS.map((c) => new Float32Array(Math.max(2, Math.round((c + spread) * sc))));
    const ci = cb.map(() => 0), cf = cb.map(() => 0);
    const ab = APS.map((c) => new Float32Array(Math.max(2, Math.round((c + spread) * sc))));
    const ai = ab.map(() => 0);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        let j = i - pre; if (j < 0) j += n;
        const x = src[j] * 0.015;
        let y = 0;
        for (let k = 0; k < cb.length; k++) {
          const b = cb[k], p = ci[k], v = b[p];
          cf[k] = v * (1 - damp) + cf[k] * damp;
          b[p] = x + cf[k] * room;
          y += v;
          ci[k] = p + 1 === b.length ? 0 : p + 1;
        }
        for (let k = 0; k < ab.length; k++) {
          const b = ab[k], p = ai[k], v = b[p];
          b[p] = y + v * 0.5;
          y = v - y;
          ai[k] = p + 1 === b.length ? 0 : p + 1;
        }
        if (pass) dst[i] += y * wet;
      }
    }
  }
}
/** stereo ping-pong echo (tempo-synced time), darker on each repeat; wet added to `out` */
export function delay(inp: Bus, out: Bus, seconds: number, o: { fb?: number; tone?: number; wet?: number } = {}) {
  const n = inp.n, d = Math.max(1, Math.round(seconds * SR)), fb = o.fb ?? 0.38, wet = o.wet ?? 1, tone = o.tone ?? 0.35;
  const bl = new Float32Array(n), br = new Float32Array(n);
  let lpL = 0, lpR = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const j = (i - d + n) % n;
      // left echoes come back on the right and the other way round
      lpL += tone * (br[j] - lpL); lpR += tone * (bl[j] - lpR);
      bl[i] = inp.L[i] * 0.5 + inp.R[i] * 0.5 + lpL * fb;
      br[i] = lpR * fb;
      if (pass) { out.L[i] += bl[i] * wet; out.R[i] += br[i] * wet; }
    }
  }
}
/** the pump of dance music: a gain curve that dips on every kick and comes back */
export function sidechain(n: number, kicks: number[], depth = 0.6, release = 0.16): Float32Array {
  const g = new Float32Array(n).fill(1);
  const ts = kicks.map((k) => ((Math.round(k * SR) % n) + n) % n).sort((a, b) => a - b);
  if (!ts.length) return g;
  for (let k = 0; k < ts.length; k++) {
    const s = ts[k], e = k + 1 < ts.length ? ts[k + 1] : ts[0] + n;
    // a 6 ms dip (no click on held chords), then the release
    for (let i = s; i < e; i++) { const t = (i - s) / SR; g[i % n] = 1 - depth * (t < 0.006 ? t / 0.006 : Math.exp(-(t - 0.006) / release)); }
  }
  return g;
}
export function applyGain(b: Bus, g: Float32Array) { for (let i = 0; i < b.n; i++) { b.L[i] *= g[i]; b.R[i] *= g[i]; } }
/** add one bus into another */
export function mixInto(dst: Bus, src: Bus, gain = 1) { for (let i = 0; i < dst.n; i++) { dst.L[i] += src.L[i] * gain; dst.R[i] += src.R[i] * gain; } }
/** one-pole low-pass over a whole bus (twice around: no seam) */
export function lowpass(b: Bus, fc: number) {
  const a = 1 - Math.exp(-2 * Math.PI * fc / SR);
  for (const ch of [b.L, b.R]) {
    const src = ch.slice(); let y = 0;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < b.n; i++) { y += a * (src[i] - y); if (pass) ch[i] = y; }
  }
}
/** tape wow: the pitch wanders slowly (whole cycles per loop, so the seam lines up) */
export function wow(b: Bus, cycles: number, depthMs: number) {
  const n = b.n, base = depthMs * 1.2 / 1000 * SR, dep = depthMs / 1000 * SR;
  for (const ch of [b.L, b.R]) {
    const src = ch.slice();
    for (let i = 0; i < n; i++) {
      const p = i - base - dep * Math.sin(2 * Math.PI * cycles * i / n);
      const j = Math.floor(p), f = p - j;
      const a = src[((j % n) + n) % n], c = src[(((j + 1) % n) + n) % n];
      ch[i] = a + (c - a) * f;
    }
  }
}
/** record crackle and hiss (lo-fi) */
export function vinyl(b: Bus, level: number, seed = 99) {
  const rand = rng(seed); let hs = 0;
  for (let i = 0; i < b.n; i++) {
    hs += 0.15 * (rand() - hs);
    let x = hs * 0.25;
    if (rand() > 0.9993) x += rand() * 2.5;
    b.L[i] += x * level; b.R[i] += x * level * 0.9;
  }
}

/** Finish a track: remove DC, bring it to a common loudness, soft-limit below 0.8. The loudness is measured
 *  above 180 Hz - what a phone speaker actually plays - so a heavy bass line does not make a track quiet. */
export function master(b: Bus, targetRms = 0.1) {
  const n = b.n;
  for (const ch of [b.L, b.R]) { let m = 0; for (let i = 0; i < n; i++) m += ch[i]; m /= n; for (let i = 0; i < n; i++) ch[i] -= m; }
  let e = 0;
  const hp = new SVF(); hp.set(180, 0.7);
  for (let i = 0; i < n; i++) { hp.run((b.L[i] + b.R[i]) * 0.5); e += hp.high * hp.high; }
  const rms = Math.sqrt(e / n) || 1, g = targetRms / rms;
  for (const ch of [b.L, b.R]) for (let i = 0; i < n; i++) ch[i] = 0.8 * Math.tanh(ch[i] * g / 0.8);
}
