// The game's soundtrack: original pieces written as code (see synth.ts), rendered once into stereo loops.
//
//   Kaze no Michi    koto theme of the main menu (music.ts)
//   Garage Lights    lo-fi keys for the menus, 80 BPM
//   Touge Rush       high-energy euro-style dance for the road, 156 BPM
//   Midnight Wangan  synthwave / city-pop night drive, 104 BPM
//   Phonk Slide      drift phonk: cowbell riff and 808, 130 BPM
import { renderTheme, MUSIC_RATE } from './music';
import {
  SR, setRate, bus, Bus, note, melody, Note, send, put, synth, epiano, kick, snare, clap, hat, crash, cowbell, bass808, riser,
  reverb, delay, sidechain, applyGain, mixInto, lowpass, wow, vinyl, master, SynthOpt,
} from './synth';

export type TrackId = 'kaze' | 'garage' | 'rush' | 'wangan' | 'phonk';
/** bump when any track changes: the copies kept on the device are made again */
export const MUSIC_VERSION = '1.35-1';
export interface TrackInfo { id: TrackId; title: string; style: string; kind: 'menu' | 'drive'; /** evens out the loudness between tracks */ gain: number }
export const TRACKS: TrackInfo[] = [
  { id: 'kaze', title: 'Kaze no Michi', style: 'Koto', kind: 'menu', gain: 1 },
  { id: 'garage', title: 'Garage Lights', style: 'Lo-fi', kind: 'menu', gain: 0.7 },
  { id: 'rush', title: 'Touge Rush', style: 'Euro dance', kind: 'drive', gain: 0.6 },
  { id: 'wangan', title: 'Midnight Wangan', style: 'Synthwave', kind: 'drive', gain: 0.62 },
  { id: 'phonk', title: 'Phonk Slide', style: 'Drift phonk', kind: 'drive', gain: 0.62 },
];
export const DRIVE_TRACKS = TRACKS.filter((t) => t.kind === 'drive').map((t) => t.id);
export const trackInfo = (id: string) => TRACKS.find((t) => t.id === id);

export interface Rendered { left: Float32Array; right: Float32Array; rate: number }
export function renderTrack(id: TrackId): Rendered {
  switch (id) {
    case 'kaze': { const r = renderTheme(); return { left: r.left, right: r.right, rate: MUSIC_RATE }; }
    case 'garage': return garage();
    case 'rush': return rush();
    case 'wangan': return wangan();
    case 'phonk': return phonk();
  }
}

/** the frame of a track: tempo, length, the buses everything is mixed into */
function frame(bpm: number, bars: number, rate = 24000) {
  setRate(rate);
  const beat = 60 / bpm, n = Math.round(bars * 4 * beat * SR);
  return {
    beat, n, at: (b: number) => b * beat,
    drums: bus(n), bass: bus(n), music: bus(n), lead: bus(n), rev: bus(n), dly: bus(n),
  };
}
type F = ReturnType<typeof frame>;
function finish(f: F, o: { room?: number; damp?: number; revWet?: number; delayBeats?: number; fb?: number; pump?: Float32Array; pumpBass?: boolean; rms?: number; post?: (b: Bus) => void }) {
  const out = bus(f.n);
  if (o.pump) { applyGain(f.music, o.pump); if (o.pumpBass) applyGain(f.bass, o.pump); }
  mixInto(out, f.drums); mixInto(out, f.bass); mixInto(out, f.music); mixInto(out, f.lead);
  if (o.delayBeats) delay(f.dly, out, o.delayBeats * f.beat, { fb: o.fb ?? 0.35, wet: 0.9 });
  reverb(f.rev, out, { room: o.room ?? 0.84, damp: o.damp ?? 0.3, wet: o.revWet ?? 1 });
  o.post?.(out);
  master(out, o.rms ?? 0.15);
  return { left: out.L, right: out.R, rate: SR };
}
/** a melody line played by one synth, with sends */
function line(f: F, notes: Note[], vel: number, o: SynthOpt, dst: [Bus, number][], pan = 0, legato = 0.92) {
  let prev: Note | null = null;
  for (const n of notes) {
    // a note straight after another slides in from it (a lead that sings, not a keyboard)
    const tied = prev && Math.abs(prev[0] + prev[2] - n[0]) < 1e-6;
    const s = synth(n[1], n[2] * f.beat * legato, vel, { ...o, from: tied && o.glideT ? prev![1] : undefined, seed: Math.round(n[0] * 97 + n[1]) });
    send(dst, f.at(n[0]), s, pan);
    prev = n;
  }
}

// ======================================================================================================
// Touge Rush - 156 BPM, A minor. Intro, verse, climb, chorus twice; octave bass, off-beat stabs, a big lead.
// ======================================================================================================
function rush(): Rendered {
  const f = frame(156, 32);
  const C: Record<string, { v: string[]; r: string }> = {
    Am: { v: ['A3', 'C4', 'E4'], r: 'A1' }, F: { v: ['A3', 'C4', 'F4'], r: 'F1' }, G: { v: ['B3', 'D4', 'G4'], r: 'G1' },
    Em: { v: ['B3', 'E4', 'G4'], r: 'E1' }, E: { v: ['B3', 'E4', 'G#4'], r: 'E1' }, Dm: { v: ['A3', 'D4', 'F4'], r: 'D2' },
  };
  const prog = ['Am', 'Am', 'F', 'G', 'Am', 'F', 'G', 'Em', 'Am', 'F', 'G', 'E', 'Dm', 'Em', 'F', 'G',
    'Am', 'F', 'G', 'Em', 'Am', 'F', 'G', 'E', 'Am', 'F', 'G', 'Em', 'Am', 'F', 'G', 'E'];
  const kicks: number[] = [];
  const stab: SynthOpt = { wave: 'saw', voices: 5, detune: 22, width: 0.9, a: 0.002, d: 0.12, s: 0.15, r: 0.06, cut: 1400, env: 4200, fd: 0.07, q: 1.1 };
  const pad: SynthOpt = { wave: 'saw', voices: 6, detune: 26, width: 1, a: 0.08, d: 0.6, s: 0.75, r: 0.3, cut: 2600, env: 800, fd: 0.5 };
  const bassO: SynthOpt = { wave: 'saw', voices: 2, detune: 8, a: 0.002, d: 0.09, s: 0.55, r: 0.03, cut: 600, env: 2200, fd: 0.07, q: 1.2, sub: 0.2, drive: 0.6 };
  for (let bar = 0; bar < 32; bar++) {
    const b0 = bar * 4, ch = C[prog[bar]];
    const chorus = bar >= 16, intro = bar < 4;
    // drums
    for (let q = 0; q < 4; q++) {
      kicks.push(f.at(b0 + q));
      put(f.drums, f.at(b0 + q), ...kick(0.6, { f0: 170, f1: 52, decay: 0.17, click: 0.7, drive: 1.6 }));
      const oh = hat(intro && bar < 2 ? 0.16 : 0.26, true, { decay: 0.1 });
      put(f.drums, f.at(b0 + q + 0.5), oh[0], oh[1], 1, 0.15);
      if (!intro || bar >= 2) for (const s of [0.25, 0.75]) { const ch2 = hat(0.09, false); put(f.drums, f.at(b0 + q + s), ch2[0], ch2[1], 1, -0.3); }
    }
    if (!intro || bar >= 2) for (const q of [1, 3]) { const sn = snare(0.55, { tone: 200, nd: 0.13, bright: 4200 }), cl = clap(0.35); send([[f.drums, 1], [f.rev, 0.35]], f.at(b0 + q), sn); send([[f.drums, 1], [f.rev, 0.3]], f.at(b0 + q), cl); }
    if (bar === 0 || bar === 4 || bar === 16 || bar === 24) send([[f.drums, 0.55], [f.rev, 0.2]], f.at(b0), crash(0.6, 1.3));
    if (bar === 15 || bar === 31) for (let s = 0; s < 16; s++) put(f.drums, f.at(b0 + s / 4), ...snare(0.12 + 0.35 * s / 16, { nd: 0.08 }), 1, 0.1);
    if (bar === 14 || bar === 2) send([[f.music, 0.5], [f.rev, 0.2]], f.at(b0), riser(8 * f.beat, 0.6));
    // octave bass: low, high on every eighth
    const r = note(ch.r);
    for (let e = 0; e < 8; e++) send([[f.bass, 0.32]], f.at(b0 + e / 2), synth(e % 2 ? r + 12 : r, f.beat * 0.42, e % 2 ? 0.75 : 1, bassO));
    // stabs on the off-beats (the intro opens its filter bar by bar)
    const v = ch.v.map(note);
    for (let q = 0; q < 4; q++) for (const m of v) {
      const s = synth(m + 12, f.beat * 0.3, 0.55, intro ? { ...stab, cut: 400 + bar * 350, env: 1500 + bar * 700 } : stab);
      send([[f.music, chorus ? 0.24 : 0.32], [f.rev, 0.14]], f.at(b0 + q + 0.5), s);
    }
    // chorus: the held chord under the lead
    if (chorus) for (const m of v) send([[f.music, 0.2], [f.rev, 0.14]], f.at(b0), synth(m, f.beat * 3.8, 0.5, pad));
    // verse / chorus: a sixteenth arpeggio over the chord
    if (!intro) {
      const tones = [v[0] + 12, v[1] + 12, v[2] + 12, v[0] + 24];
      const pat = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 1, 2];
      for (let s = 0; s < 16; s++) send([[f.music, 0.11], [f.dly, 0.08]], f.at(b0 + s / 4), synth(tones[pat[s]], f.beat * 0.2, 0.6, { wave: 'square', a: 0.001, d: 0.08, s: 0.2, r: 0.04, cut: 2800, env: 2500, fd: 0.05 }), s % 2 ? 0.45 : -0.45);
    }
  }
  // the lead
  const verseA = melody(`E5:.5 E5:.5 D5:.5 C5:.5 D5:1 E5:1  C5:1 A4:1 -:1 A4:.5 C5:.5  D5:.5 D5:.5 C5:.5 B4:.5 C5:1 D5:1  B4:2 G4:1 -:1
    E5:.5 E5:.5 D5:.5 C5:.5 D5:1 E5:1  F5:1 E5:.5 D5:.5 C5:1 A4:1  B4:.5 C5:.5 D5:1 E5:1 D5:1  G#4:2 B4:1 -:1`, 16);
  const climb = melody(`F5:1 E5:.5 D5:.5 A4:2  G5:1 F5:.5 E5:.5 B4:2  A5:1 G5:.5 F5:.5 C5:1 F5:1  G5:1 A5:.5 B5:.5 D6:2`, 48);
  const hook = (from: number) => melody(`E5:1 E5:.5 D5:.5 E5:1 G5:1  A5:1 G5:.5 F5:.5 E5:1 C5:1  D5:1 D5:.5 E5:.5 F5:1 E5:.5 D5:.5  E5:1.5 B4:.5 G4:1 B4:1
    E5:1 E5:.5 D5:.5 E5:1 G5:1  A5:1 G5:.5 A5:.5 C6:1 A5:1  B5:1 A5:.5 G5:.5 F5:1 D5:1  E5:2 G#5:1 B5:1`, from);
  const leadO: SynthOpt = { wave: 'saw', voices: 5, detune: 16, width: 0.5, a: 0.006, d: 0.25, s: 0.8, r: 0.1, cut: 2400, env: 3200, fd: 0.25, q: 0.9, vib: 16, vibDelay: 0.22, glideT: 0.03 };
  line(f, verseA, 0.6, { ...leadO, voices: 3, cut: 1800, env: 2200 }, [[f.lead, 1], [f.dly, 0.2], [f.rev, 0.15]], -0.1);
  line(f, climb, 0.7, leadO, [[f.lead, 1], [f.dly, 0.2], [f.rev, 0.2]]);
  line(f, hook(64), 0.8, leadO, [[f.lead, 1], [f.dly, 0.18], [f.rev, 0.2]]);
  line(f, hook(96), 0.8, leadO, [[f.lead, 1], [f.dly, 0.18], [f.rev, 0.2]]);
  // the second chorus doubles the hook an octave down
  line(f, hook(96).map(([b, m, l]) => [b, m - 12, l] as Note), 0.4, { ...leadO, voices: 3 }, [[f.lead, 1], [f.rev, 0.15]], 0.2);
  return finish(f, { room: 0.8, delayBeats: 0.75, fb: 0.3, pump: sidechain(f.n, kicks, 0.45, 0.12), rms: 0.1 });
}

// ======================================================================================================
// Midnight Wangan - 104 BPM, A flat major / F minor. The night-drive chords (IV V iii vi), gated snare,
// a running bass, keys, an arpeggio through the echo and a singing lead.
// ======================================================================================================
function wangan(): Rendered {
  const f = frame(104, 32);
  const C = [
    { v: ['F3', 'Ab3', 'C4', 'Eb4'], r: 'Db2' }, { v: ['G3', 'Bb3', 'Db4', 'F4'], r: 'Eb2' },
    { v: ['G3', 'Bb3', 'D4', 'Eb4'], r: 'C2' }, { v: ['Ab3', 'C4', 'Eb4', 'G4'], r: 'F2' },
  ];
  const kicks: number[] = [];
  const padO: SynthOpt = { wave: 'saw', voices: 6, detune: 20, width: 1, a: 0.45, d: 1, s: 0.8, r: 0.5, cut: 1700, env: 400, fd: 1, q: 0.7 };
  const bassO: SynthOpt = { wave: 'saw', voices: 2, detune: 6, a: 0.003, d: 0.12, s: 0.5, r: 0.04, cut: 520, env: 1500, fd: 0.09, q: 1.3, sub: 0.2, drive: 0.4 };
  for (let bar = 0; bar < 32; bar++) {
    const b0 = bar * 4, ch = C[bar % 4], v = ch.v.map(note), r = note(ch.r);
    const drop = bar >= 24 && bar < 28, chorus = bar >= 16 && bar < 24, light = bar < 4;
    // drums
    if (!drop) {
      for (const k of chorus ? [0, 1.5, 2] : [0, 2]) { kicks.push(f.at(b0 + k)); put(f.drums, f.at(b0 + k), ...kick(0.6, { f0: 140, f1: 48, decay: 0.22, click: 0.45 })); }
      if (!light) for (const q of [1, 3]) { const sn = snare(0.5, { tone: 180, nd: 0.22, bright: 3000 }); send([[f.drums, 0.8], [f.rev, 0.9]], f.at(b0 + q), sn); }
    }
    for (let e = 0; e < 8; e++) { const hh = hat(e % 2 ? 0.08 : 0.13, e === 7, { decay: e === 7 ? 0.16 : 0.03 }); put(f.drums, f.at(b0 + e / 2), hh[0], hh[1], 1, 0.25); }
    if (bar % 8 === 0) send([[f.drums, 0.45], [f.rev, 0.3]], f.at(b0), crash(0.55, 1.8));
    if (bar === 30 || bar === 31) for (let s = 0; s < 8; s++) put(f.drums, f.at(b0 + s / 2), ...snare(0.15 + 0.05 * s + (bar === 31 ? 0.15 : 0), { nd: 0.1 }), 1, -0.1);
    if (bar === 30) send([[f.music, 0.4], [f.rev, 0.3]], f.at(b0), riser(8 * f.beat, 0.6));
    // running bass: eighths on the root, the last two up an octave
    if (!drop || bar >= 26) for (let e = 0; e < 8; e++) send([[f.bass, 0.36]], f.at(b0 + e / 2), synth(e >= 6 ? r + 12 : r, f.beat * 0.4, e % 2 ? 0.7 : 1, bassO));
    // pad
    for (const m of v) send([[f.music, 0.17], [f.rev, 0.22]], f.at(b0), synth(m, f.beat * 3.9, 0.5, { ...padO, seed: bar * 31 + m }));
    // keys: 1, the "and" of 2, 4 - a little strum
    for (const [beat, len] of [[0, 1.2], [1.5, 0.8], [3, 0.7]] as const) {
      v.forEach((m, i) => send([[f.music, 0.24], [f.rev, 0.2]], f.at(b0 + beat) + i * 0.012, epiano(m + 12, len * f.beat, 0.55, { bright: 0.8 })));
    }
    // arpeggio from bar 8, through the echo
    if (bar >= 8) {
      const tones = [v[0] + 12, v[1] + 12, v[2] + 12, v[3] + 12];
      for (let s = 0; s < 16; s++) send([[f.music, 0.09], [f.dly, 0.14]], f.at(b0 + s / 4), synth(tones[s % 4] + (s >= 8 ? 12 : 0), f.beat * 0.2, 0.6, { wave: 'square', a: 0.001, d: 0.1, s: 0.25, r: 0.05, cut: 2200, env: 2000, fd: 0.06 }), s % 2 ? 0.5 : -0.5);
    }
  }
  const leadO: SynthOpt = { wave: 'saw', voices: 2, detune: 7, width: 0.3, a: 0.03, d: 0.4, s: 0.75, r: 0.18, cut: 1500, env: 1400, fd: 0.3, q: 1.1, vib: 22, vibRate: 5.2, vibDelay: 0.3, glideT: 0.05 };
  const verse = (from: number) => melody(`Ab4:1.5 C5:.5 Eb5:1 C5:1  Bb4:2 -:1 G4:.5 Ab4:.5  Bb4:1 G4:1 Eb4:1 G4:.5 Bb4:.5  C5:3 -:1
    Ab4:1.5 C5:.5 Eb5:1 F5:1  G5:2 F5:.5 Eb5:.5 Db5:1  C5:1 Bb4:1 G4:1 Bb4:1  Ab4:3 -:1`, from);
  const chorusM = melody(`F5:1 Eb5:.5 F5:.5 Ab5:1 F5:1  G5:1.5 Eb5:.5 Bb4:2  Eb5:1 D5:.5 Eb5:.5 G5:1 Bb5:1  Ab5:2 G5:1 F5:1
    F5:1 Eb5:.5 F5:.5 Ab5:1 C6:1  Bb5:1.5 G5:.5 Eb5:2  G5:1 F5:.5 Eb5:.5 D5:1 Eb5:1  F5:4`, 64);
  line(f, verse(32), 0.75, leadO, [[f.lead, 1], [f.dly, 0.18], [f.rev, 0.3]]);
  line(f, chorusM, 0.85, { ...leadO, voices: 3 }, [[f.lead, 1], [f.dly, 0.2], [f.rev, 0.32]]);
  // the break: the verse's second half an octave up, softer
  line(f, verse(96).filter(([b]) => b >= 112).map(([b, m, l]) => [b, m + 12, l] as Note), 0.55, leadO, [[f.lead, 1], [f.dly, 0.25], [f.rev, 0.35]]);
  return finish(f, { room: 0.88, damp: 0.25, delayBeats: 0.75, fb: 0.4, pump: sidechain(f.n, kicks, 0.3, 0.18), rms: 0.095 });
}

// ======================================================================================================
// Phonk Slide - 130 BPM, C sharp minor. The cowbell riff, a distorted 808 that slides between the roots,
// hard claps, rolling hats; a break in the middle.
// ======================================================================================================
function phonk(): Rendered {
  const f = frame(130, 32);
  // four bars: C#m C#m A G#
  const roots = ['C#1', 'C#1', 'A0', 'G#0'].map(note);
  const padV = [['C#3', 'E3', 'G#3'], ['C#3', 'E3', 'G#3'], ['C#3', 'E3', 'A3'], ['C3', 'D#3', 'G#3']].map((c) => c.map(note));
  const riff = [
    [[0, 'C#5'], [3, 'C#5'], [6, 'E5'], [8, 'C#5'], [10, 'G#5'], [12, 'F#5'], [14, 'E5']],
    [[0, 'E5'], [3, 'D5'], [6, 'C#5'], [8, 'B4'], [10, 'C#5'], [12, 'E5'], [13, 'D5'], [14, 'C#5']],
    [[0, 'C#5'], [3, 'C#5'], [6, 'E5'], [8, 'A5'], [10, 'G#5'], [12, 'E5'], [14, 'C#5']],
    [[0, 'D#5'], [3, 'C5'], [6, 'G#4'], [8, 'C5'], [10, 'D#5'], [12, 'F#5'], [14, 'D#5']],
  ] as [number, string][][];
  const kicks: number[] = [];
  for (let bar = 0; bar < 32; bar++) {
    const b0 = bar * 4, k4 = bar % 4;
    const intro = bar < 4, brk = bar >= 16 && bar < 20, drop2 = bar >= 20;
    const drums = !intro && !brk;
    // cowbell riff (filtered in the intro and the break)
    for (const [st, nm] of riff[k4]) {
      const cb = cowbell(note(nm), 0.6);
      send([[f.lead, intro || brk ? 0.4 : 0.62], [f.rev, 0.12], [f.dly, intro || brk ? 0.15 : 0.05]], f.at(b0 + st / 4), cb, -0.15);
      if (drop2) send([[f.lead, 0.2]], f.at(b0 + st / 4), cowbell(note(nm) + 12, 0.5, 0.18), 0.4);
    }
    // dark pad, under everything
    for (const m of padV[k4]) send([[f.music, 0.17], [f.rev, 0.15]], f.at(b0), synth(m, f.beat * 3.95, 0.5, { wave: 'saw', voices: 4, detune: 14, width: 1, a: 0.2, d: 1, s: 0.8, r: 0.3, cut: brk ? 600 : 900, env: 300, fd: 0.8, seed: bar * 13 + m }));
    if (drums) {
      // kick and 808 together: the 808 holds to the next kick and slides into a new root
      const ks = k4 % 2 ? [0, 6, 10, 14] : [0, 6, 10];
      ks.forEach((st, i) => {
        kicks.push(f.at(b0 + st / 4));
        put(f.drums, f.at(b0 + st / 4), ...kick(0.5, { f0: 180, f1: 56, decay: 0.12, click: 1, drive: 2.5 }));
        const nextSt = i + 1 < ks.length ? ks[i + 1] : 16;
        const prevRoot = roots[(k4 + 3) % 4];
        put(f.bass, f.at(b0 + st / 4), ...bass808(roots[k4] + 12, (nextSt - st) / 4 * f.beat * 0.95, 0.24, { from: i === 0 && st === 0 ? prevRoot + 12 : undefined, drive: 3 }));
      });
      for (const q of [1, 3]) { send([[f.drums, 1], [f.rev, 0.4]], f.at(b0 + q), clap(0.8, { decay: 0.16 })); put(f.drums, f.at(b0 + q), ...snare(0.4, { tone: 220, nd: 0.1 })); }
      // hats: eighths, a 32nd roll at the end of every second bar
      for (let e = 0; e < 8; e++) { const hh = hat(e % 2 ? 0.1 : 0.15, false); put(f.drums, f.at(b0 + e / 2), hh[0], hh[1], 1, 0.3); }
      if (k4 % 2 === 1) for (let s = 0; s < 6; s++) { const hh = hat(0.06 + s * 0.015, false, { decay: 0.02 }); put(f.drums, f.at(b0 + 3 + s / 8), hh[0], hh[1], 1, 0.3); }
    } else if (bar >= 2) {
      for (let e = 0; e < 8; e++) { const hh = hat(0.07, false); put(f.drums, f.at(b0 + e / 2), hh[0], hh[1], 1, 0.3); }
    }
    if (brk) put(f.bass, f.at(b0), ...bass808(roots[k4] + 12, f.beat * 3.8, 0.2, { drive: 1.5 }));
    if (bar === 4 || bar === 20) send([[f.drums, 0.5], [f.rev, 0.3]], f.at(b0), crash(0.6, 1.5));
    if (bar === 2 || bar === 18) send([[f.music, 0.45], [f.rev, 0.3]], f.at(b0), riser(8 * f.beat, 0.7));
  }
  return finish(f, { room: 0.82, damp: 0.4, delayBeats: 0.75, fb: 0.3, pump: sidechain(f.n, kicks, 0.65, 0.14), rms: 0.1 });
}

// ======================================================================================================
// Garage Lights - 80 BPM, C major with borrowed chords. Swung boom-bap, keys, a round bass, a few notes on
// top; tape wobble, record crackle, a soft top end.
// ======================================================================================================
function garage(): Rendered {
  const f = frame(80, 16, 22050);
  const C = [
    { v: ['F3', 'A3', 'C4', 'E4'], r: 'D2' }, { v: ['F3', 'A3', 'B3', 'E4'], r: 'G2' }, { v: ['E3', 'G3', 'B3', 'D4'], r: 'C2' }, { v: ['G3', 'Bb3', 'C#4', 'E4'], r: 'A2' },
    { v: ['F3', 'A3', 'C4', 'E4'], r: 'D2' }, { v: ['F3', 'A3', 'B3', 'E4'], r: 'G2' }, { v: ['G3', 'B3', 'D4', 'E4'], r: 'E2' }, { v: ['G3', 'C#4', 'E4', 'A4'], r: 'A2' },
    { v: ['E3', 'A3', 'C4', 'G4'], r: 'F2' }, { v: ['Ab3', 'C4', 'D4', 'F4'], r: 'F2' }, { v: ['G3', 'B3', 'D4', 'E4'], r: 'E2' }, { v: ['G3', 'C#4', 'E4', 'A4'], r: 'A2' },
    { v: ['F3', 'A3', 'C4', 'E4'], r: 'D2' }, { v: ['F3', 'A3', 'B3', 'E4'], r: 'G2' }, { v: ['E3', 'G3', 'B3', 'D4'], r: 'C2' }, { v: ['E3', 'G3', 'B3', 'D4'], r: 'C2' },
  ];
  const sw = (b: number) => (b % 1 === 0.5 ? b + 0.08 : b); // swung eighths
  for (let bar = 0; bar < 16; bar++) {
    const b0 = bar * 4, ch = C[bar], v = ch.v.map(note), r = note(ch.r), next = note(C[(bar + 1) % 16].r);
    // drums: kick 1 and the swung "and" of 3, a soft snare on 2 and 4, lazy hats
    for (const k of bar % 2 ? [0, 2.5, 3.25] : [0, 2.5]) put(f.drums, f.at(b0 + sw(k)), ...kick(0.38, { f0: 110, f1: 50, decay: 0.18, click: 0.4, drive: 0.6 }));
    for (const q of [1, 3]) send([[f.drums, 0.8], [f.rev, 0.25]], f.at(b0 + q) + 0.012, snare(0.45, { tone: 170, nd: 0.12, bright: 2200 }));
    for (let e = 0; e < 8; e++) { const hh = hat(e % 2 ? 0.05 : 0.09, false, { decay: 0.03, tone: 0.8 }); put(f.drums, f.at(b0 + sw(e / 2)), hh[0], hh[1], 1, 0.35); }
    // round bass: root, fifth, a step into the next chord
    const bO: SynthOpt = { wave: 'tri', a: 0.01, d: 0.3, s: 0.6, r: 0.08, cut: 900, env: 400, fd: 0.2, sub: 0.15 };
    send([[f.bass, 0.26]], f.at(b0), synth(r, f.beat * 1.4, 0.9, bO));
    send([[f.bass, 0.26]], f.at(b0 + 2), synth(r + 7, f.beat * 0.9, 0.7, bO));
    send([[f.bass, 0.26]], f.at(b0 + sw(3.5)), synth(next + (next > r ? -1 : 1), f.beat * 0.4, 0.6, bO));
    // keys: a strummed chord on 1, a shorter one on the "and" of 2
    v.forEach((m, i) => send([[f.music, 0.22], [f.rev, 0.25]], f.at(b0) + i * 0.018, epiano(m, f.beat * 1.7, 0.6, { bright: 0.7, trem: 0.25 })));
    if (bar % 4 !== 3) v.forEach((m, i) => send([[f.music, 0.15], [f.rev, 0.25]], f.at(b0 + sw(1.5)) + i * 0.014, epiano(m, f.beat * 0.9, 0.45, { bright: 0.6, trem: 0.25 })));
  }
  const top = melody(`-:1 A4:.5 C5:.5 E5:1 D5:1  B4:2 -:1 G4:1  E5:1.5 D5:.5 C5:1 B4:1  A4:3 -:1`, 16)
    .concat(melody(`-:1 C5:.5 E5:.5 G5:1 F5:1  E5:1.5 D5:.5 B4:2  C5:1 A4:1 G4:1 E4:1  G4:4`, 48));
  for (const [b, m, l] of top) send([[f.lead, 0.26], [f.rev, 0.35], [f.dly, 0.15]], f.at(sw(b)), epiano(m + 12, l * f.beat, 0.5, { bright: 0.45, trem: 0.1 }), 0.2);
  return finish(f, {
    room: 0.86, damp: 0.5, delayBeats: 1.5, fb: 0.3, rms: 0.085,
    post: (b) => { wow(b, 4, 2.5); lowpass(b, 5200); vinyl(b, 0.05); },
  });
}
