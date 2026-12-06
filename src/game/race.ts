// Races against AI drivers (pure logic, no rendering): two modes on the looped courses
//  - 'race'   : circuit race over N laps, the first car across the line wins (grid start)
//  - 'battle' : drift battle, everyone drives for a fixed time, the most drift points wins
// The opponents come in three difficulty levels; the prize money grows with the difficulty, the distance
// and the finishing position.
import type { CarSpec } from '../sim/specs';
import { perfIndex } from './challenge';

export type RaceKind = 'race' | 'battle';
export type Difficulty = 'easy' | 'medium' | 'hard' | 'oni';
export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard', 'oni'];
export const DIFF_NAME: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard', oni: 'Oni' };
/** the Japanese grades shown next to the names: beginner / intermediate / advanced / demon */
export const DIFF_KANJI: Record<Difficulty, string> = { easy: '初級', medium: '中級', hard: '上級', oni: '鬼' };
export const DIFF_COLOR: Record<Difficulty, string> = { easy: '#5fc46a', medium: '#ffb21a', hard: '#ff5a3c', oni: '#c77dff' };
/** race length setting 1..3 -> laps (race) / seconds (drift battle) */
export const RACE_LAPS = [1, 2, 3];
export const BATTLE_SECONDS = [60, 90, 120];
export const OPPONENTS = 3;
export const isRaceMode = (m: string): m is RaceKind => m === 'race' || m === 'battle';

/** how the AI drivers of a difficulty level drive */
export interface BotSkill {
  /** multiplier on the corner-speed model (1 = the speed the braking assist plans with) */
  pace: number;
  /** how far the driver pushes the gas pedal (0..1) */
  gas: number;
  /** performance index of the bot's car relative to the player's car */
  power: number;
  /** rubber band 0..1: how much a bot pushes when it is far behind the player */
  catchUp: number;
  /** rubber band 0..1: how much a bot eases off when it is far ahead of the player (0 = it never waits) */
  ease: number;
  /** how much of the racing line the driver uses (0 = the middle of the road, 1 = out-in-out through every corner) */
  line: number;
  /** braking the driver plans with (m/s2): the good ones brake late */
  brake: number;
  /** tyre grip of the bot's car relative to stock (the top levels get a little more than the player) */
  grip: number;
  /** extra engine power (fraction) a bot gets while it is far behind the player, so it comes back */
  chase: number;
  /** drift battle: corner-speed multiplier and the heading change (rad over ~30 m) from which it drifts a corner */
  driftPace: number;
  driftTurn: number;
  /** drift battle judge: how much angle the driver carries (0..1 of the best angle score) */
  angle: number;
  /** drift battle judge: how long (s) the driver holds a combo before a mistake ends it */
  hold: number;
  /** drift battle judge: seconds the driver keeps sliding down a straight to link two corners */
  link: number;
  /** drift battle judge: share of the running combo that survives a wall touch (0..1) */
  keep: number;
}
export const BOT_SKILL: Record<Difficulty, BotSkill> = {
  easy: { pace: 0.82, gas: 0.9, power: 0.97, catchUp: 0.9, ease: 1, line: 0.3, brake: 6.2, grip: 1, chase: 0, driftPace: 0.84, driftTurn: 0.46, angle: 0.7, hold: 7, link: 0.8, keep: 0.5 },
  medium: { pace: 0.98, gas: 1, power: 1, catchUp: 0.6, ease: 0.6, line: 0.65, brake: 7.2, grip: 1, chase: 0.03, driftPace: 0.88, driftTurn: 0.4, angle: 0.9, hold: 16, link: 2.5, keep: 0.65 },
  hard: { pace: 1.08, gas: 1, power: 1.1, catchUp: 0.5, ease: 0.2, line: 1, brake: 8.6, grip: 1.03, chase: 0.07, driftPace: 0.9, driftTurn: 0.36, angle: 1.05, hold: 30, link: 5, keep: 0.8 },
  oni: { pace: 1.16, gas: 1, power: 1.26, catchUp: 0.5, ease: 0, line: 1, brake: 9.6, grip: 1.12, chase: 0.12, driftPace: 0.92, driftTurn: 0.34, angle: 1.4, hold: 70, link: 10, keep: 0.94 },
};
/** metres the bots' racing line stays away from the edge of the road */
export const BOT_TUNE = { margin: 2.3 };
/** loose surfaces (gravel rally stages): the corner-speed model is optimistic there, everyone backs off */
export const LOOSE_PACE = 0.7;
/** per-bot spread inside a level so the three opponents don't drive as a train (fastest first) */
export const BOT_SPREAD = [1.02, 1, 0.975];

/**
 * Drift battle judge for the AI drivers. A bot's points come from the corners it really drives through, at
 * the speed it really has there, with the same point rate, combo multiplier and grace time as the player's
 * scorer (drift.ts); how much angle it carries and how long it keeps a combo alive come from its skill.
 * (Scoring the bots' physical slide angle directly gave 5-10x less than a human and huge differences
 * between courses - the path-following driver is no drifter.)
 */
export class BotDriftJudge {
  total = 0; current = 0; mult = 1; best = 0;
  private comboT = 0; private grace = 0; private limit = 0;
  /** the combo multiplier is capped like the player's (x8) */
  static readonly MAX_MULT = 8;
  constructor(private skill: BotSkill, private rnd: () => number = Math.random) {}
  reset() { this.total = 0; this.current = 0; this.mult = 1; this.best = 0; this.comboT = 0; this.grace = 0; this.limit = 0; }
  get combo() { return Math.round(this.current * this.mult); }
  get score() { return this.total + this.combo; }
  /** @param radius corner radius at the car (m) @param crashed hit something hard / was put back on the road */
  update(dt: number, kmh: number, radius: number, crashed: boolean) {
    // a wall touch costs a share of the running combo and of its multiplier - the better the driver, the
    // smaller (the player loses the whole combo, but a bot's contacts are mostly small scrapes the path
    // follower can't avoid)
    if (crashed) { const k = this.skill.keep; this.current *= k; this.comboT *= k; this.mult = Math.min(BotDriftJudge.MAX_MULT, 1 + Math.floor(this.comboT / 2) * 0.5); return; }
    const sliding = radius < 75 && kmh > 28;
    if (sliding) {
      if (this.current === 0) this.limit = this.skill.hold * (0.6 + 0.8 * this.rnd());
      this.grace = 0;
      this.current += this.skill.angle * Math.min(2.2, kmh / 60) * 140 * dt * 0.9;
      this.comboT += dt;
      this.mult = Math.min(BotDriftJudge.MAX_MULT, 1 + Math.floor(this.comboT / 2) * 0.5);
      if (this.comboT > this.limit) this.bank(); // straightened up / small mistake: the combo is banked
    } else if (this.current > 0) {
      // out of the corner: a good driver keeps the car sliding down the straight (half the points) to link
      // the next corner, then the usual grace time runs
      this.grace += dt;
      if (this.grace < this.skill.link && kmh > 28) { this.current += this.skill.angle * Math.min(2.2, kmh / 60) * 140 * dt * 0.45; this.comboT += dt; }
      else if (this.grace > this.skill.link + 1.25) this.bank();
    }
  }
  finalize() { if (this.current > 0) this.bank(); }
  private bank() { const v = this.combo; this.total += v; this.best = Math.max(this.best, v); this.current = 0; this.end(); }
  private end() { this.mult = 1; this.comboT = 0; this.grace = 0; }
}
export const BOT_NAMES = ['Kenji', 'Haruto', 'Daichi', 'Ren', 'Sota', 'Akira', 'Shun', 'Riku', 'Kaito', 'Yuto', 'Hiro', 'Taiga'];
export const BOT_PAINTS = ['#f2f2f0', '#1f6fd6', '#f0b400', '#18a058', '#d83a2e', '#7a3fd0', '#ff7a1a', '#20b8c8'];

/** a bot's car: the stock car with its engine scaled so its performance index matches `targetPI` */
export function botSpec(base: CarSpec, targetPI: number, grip = 1): CarSpec {
  const k = Math.max(0.6, Math.min(2.4, targetPI / Math.max(1, perfIndex(base))));
  return { ...base, gripFront: base.gripFront * grip, gripRear: base.gripRear * grip, torqueCurve: base.torqueCurve.map((p) => ({ rpm: p.rpm, nm: p.nm * k })), diff: { ...base.diff }, turbo: base.turbo ? { ...base.turbo } : null };
}

/**
 * Racing line on a closed road: how far left (+) / right (-) of the centre line a fast driver is at every
 * path point. The line with the least bending inside the road (out - in - out through a corner) is found by
 * relaxing every `coarse`-th point towards the spot that straightens its four neighbours, clamped to
 * `room` metres either side. Returns the offsets and the curvature (1/m) of the resulting line.
 */
export function racingLine(pts: { x: number; z: number }[], room: number, coarse = 3, iterations = 700): { off: Float32Array; curv: Float32Array } {
  const n = pts.length, off = new Float32Array(n), curv = new Float32Array(n);
  const m = Math.max(8, Math.floor(n / coarse));
  const cx = new Float64Array(m), cz = new Float64Array(m), nx = new Float64Array(m), nz = new Float64Array(m), o = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const i = Math.floor(k * n / m), a = pts[(i - 2 + n) % n], b = pts[(i + 2) % n];
    const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
    cx[k] = pts[i].x; cz[k] = pts[i].z; nx[k] = dz / L; nz[k] = -dx / L; // left normal
  }
  const X = (k: number) => cx[k] + nx[k] * o[k], Z = (k: number) => cz[k] + nz[k] * o[k];
  for (let it = 0; it < iterations; it++) {
    for (let k = 0; k < m; k++) {
      const a = (k - 2 + m) % m, b = (k - 1 + m) % m, c = (k + 1) % m, d = (k + 2) % m;
      const tx = (-X(a) + 4 * X(b) + 4 * X(c) - X(d)) / 6, tz = (-Z(a) + 4 * Z(b) + 4 * Z(c) - Z(d)) / 6;
      o[k] = Math.max(-room, Math.min(room, (tx - cx[k]) * nx[k] + (tz - cz[k]) * nz[k]));
    }
  }
  for (let i = 0; i < n; i++) { const f = i * m / n, k = Math.floor(f) % m, u = f - Math.floor(f); off[i] = o[k] * (1 - u) + o[(k + 1) % m] * u; }
  curv.set(lineCurvature(pts, off));
  return { off, curv };
}
/** curvature (1/m) of the path shifted sideways by `off` (same stencil as the game's corner-speed model) */
export function lineCurvature(pts: { x: number; z: number }[], off: ArrayLike<number> | null): Float32Array {
  const n = pts.length, px = new Float64Array(n), pz = new Float64Array(n), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n], dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1, o = off ? off[i] : 0;
    px[i] = pts[i].x + dz / L * o; pz[i] = pts[i].z - dx / L * o;
  }
  for (let i = 0; i < n; i++) {
    const a = (i - 3 + n) % n, c = (i + 3) % n;
    const h1 = Math.atan2(px[i] - px[a], pz[i] - pz[a]), h2 = Math.atan2(px[c] - px[i], pz[c] - pz[i]);
    let d = h2 - h1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    out[i] = Math.abs(d) / (Math.hypot(px[i] - px[a], pz[i] - pz[a]) + Math.hypot(px[c] - px[i], pz[c] - pz[i])) * 2;
  }
  return out;
}

/** distance along a closed path in path steps: signed steps are accumulated, so driving backwards over the
 *  line takes progress away and a respawn onto the road keeps it */
export class LapTracker {
  prog = 0;
  private last = -1;
  constructor(private n: number, start = 0) { this.prog = start; }
  update(idx: number) {
    if (this.last < 0) { this.last = idx; return; }
    let d = idx - this.last;
    if (d > this.n / 2) d -= this.n; else if (d < -this.n / 2) d += this.n;
    this.last = idx; this.prog += d;
  }
}

export interface Racer {
  name: string; car: string; player: boolean;
  tracker: LapTracker;
  /** race: finishing time (s), null while still driving */
  finish: number | null;
  /** drift battle: points (banked + running combo) */
  score: number;
  /** online: a friend's car - its phone reports progress, time and points (setRemote), nothing is measured here */
  remote?: boolean;
  /** online: the friend left the room during the race */
  out?: boolean;
  /** online: the player's colour */
  color?: string;
}
export interface Standing { name: string; car: string; player: boolean; pos: number; finish: number | null; score: number; gapM: number; lap: number; color?: string }

export class RaceSession {
  time = 0;
  /** the race is decided for the player (finished / time up) */
  over = false;
  readonly racers: Racer[] = [];
  private lastBotFinish = -1;
  /** seconds the player still gets after the last opponent has finished */
  static readonly DNF_GRACE = 30;

  /** @param length laps (race) or seconds (drift battle) @param n points of the closed path @param stepM metres per path step */
  constructor(readonly kind: RaceKind, readonly difficulty: Difficulty, readonly length: number, readonly n: number, readonly stepM = 2) {}

  /** @param startProg grid offset in path steps relative to the start line */
  add(name: string, car: string, player: boolean, startProg = 0) {
    this.racers.push({ name, car, player, tracker: new LapTracker(this.n, startProg), finish: null, score: 0 });
    return this.racers.length - 1;
  }
  /** online: a friend on the grid; their phone measures their race */
  addRemote(name: string, car: string, color: string) {
    const i = this.add(name, car, false);
    this.racers[i].remote = true; this.racers[i].color = color;
    return i;
  }
  /** online: what a friend's phone reports (progress in path steps, finishing time or null, points) */
  setRemote(i: number, prog: number, finish: number | null, score: number) {
    const r = this.racers[i];
    if (!r?.remote || r.out) return;
    r.tracker.prog = prog; r.score = score;
    if (finish !== null && r.finish === null) { r.finish = finish; this.lastBotFinish = Math.max(this.lastBotFinish, this.time); }
  }
  get player() { return this.racers.find((r) => r.player)!; }
  /** race distance in path steps */
  get goal() { return this.kind === 'race' ? this.length * this.n : Infinity; }
  /** race clock: elapsed (race) or remaining (drift battle) seconds */
  get clock() { return this.kind === 'race' ? this.time : Math.max(0, this.length - this.time); }

  /** once per frame while the race runs. idx: path index of every racer, scores: live drift points */
  update(dt: number, idx: number[], scores: number[]) {
    if (this.over) return;
    this.time += dt;
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      if (r.remote) continue;
      r.tracker.update(idx[i]);
      r.score = scores[i];
      if (this.kind === 'race' && r.finish === null && r.tracker.prog >= this.goal) {
        r.finish = this.time;
        if (!r.player) this.lastBotFinish = this.time;
      }
    }
    if (this.kind === 'race') {
      const p = this.player;
      // everyone else is through (a friend who left counts as through) and at least one of them finished:
      // the player gets a last half minute (alone on the road after everyone left, the race goes on)
      const botsDone = this.racers.every((r) => r.player || r.finish !== null || r.out);
      if (p.finish !== null || (botsDone && this.lastBotFinish >= 0 && this.time > this.lastBotFinish + RaceSession.DNF_GRACE)) this.over = true;
    } else if (this.time >= this.length) { this.time = this.length; this.over = true; }
  }

  /** racer indexes, leader first */
  order(): number[] {
    const rs = this.racers;
    const ix = rs.map((_, i) => i);
    if (this.kind === 'battle') return ix.sort((a, b) => rs[b].score - rs[a].score || a - b);
    return ix.sort((a, b) => {
      const fa = rs[a].finish, fb = rs[b].finish;
      if (fa !== null || fb !== null) return fa === null ? 1 : fb === null ? -1 : fa - fb || a - b;
      return rs[b].tracker.prog - rs[a].tracker.prog || a - b;
    });
  }
  /** 1-based position of the player */
  playerPos() { return this.order().findIndex((i) => this.racers[i].player) + 1; }
  /** 1-based lap of a racer, capped to the race length */
  lapOf(r: Racer) { return this.kind === 'race' ? Math.max(1, Math.min(this.length, Math.floor(Math.max(0, r.tracker.prog) / this.n) + 1)) : 1; }

  standings(): Standing[] {
    const p = this.player;
    return this.order().map((i, k) => {
      const r = this.racers[i];
      return { name: r.name, car: r.car, player: r.player, pos: k + 1, finish: r.finish, score: Math.round(r.score), gapM: Math.round((r.tracker.prog - p.tracker.prog) * this.stepM), lap: this.lapOf(r), color: r.color };
    });
  }
}

/** share of the winner's prize paid for 1st..4th */
export const PLACE_SHARE = [1, 0.5, 0.25, 0.1];
export const DIFF_PAY: Record<Difficulty, number> = { easy: 1, medium: 1.6, hard: 2.4, oni: 3.4 };
/** prize for winning: grows with the race distance (km) or the battle time (s) and the difficulty */
export function winPrize(kind: RaceKind, difficulty: Difficulty, km: number, seconds: number) {
  // (a good free drift run pays about ¥1,500-2,000: a win is worth 1-3 of those, depending on the level)
  const base = kind === 'race' ? 500 + 350 * km : 500 + 9 * seconds;
  return Math.round(base * DIFF_PAY[difficulty] / 50) * 50;
}
/** prize for finishing in position `pos` (1-based); a run that was given up pays nothing */
export function placePrize(win: number, pos: number, finished: boolean) {
  return finished ? Math.round(win * (PLACE_SHARE[pos - 1] ?? 0) / 10) * 10 : 0;
}
/** paid once per course, mode and difficulty for the first win */
export const firstWinBonus = (win: number) => Math.round(win * 0.5 / 50) * 50;

export interface RaceResult {
  kind: RaceKind; difficulty: Difficulty; map: string;
  pos: number; racers: number;
  /** the player reached the flag / the buzzer (false = gave up) */
  finished: boolean;
  /** race distance in km (race) / duration in s (battle) for the prize */
  km: number; seconds: number;
  time: number;
  standings: Standing[];
  /** against friends online (no difficulty level, no bot win records) */
  online?: boolean;
}
