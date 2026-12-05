// Races against AI drivers (pure logic, no rendering): two modes on the looped courses
//  - 'race'   : circuit race over N laps, the first car across the line wins (grid start)
//  - 'battle' : drift battle, everyone drives for a fixed time, the most drift points wins
// The opponents come in three difficulty levels; the prize money grows with the difficulty, the distance
// and the finishing position.
import type { CarSpec } from '../sim/specs';
import { perfIndex } from './challenge';

export type RaceKind = 'race' | 'battle';
export type Difficulty = 'easy' | 'medium' | 'hard';
export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard'];
export const DIFF_NAME: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
export const DIFF_COLOR: Record<Difficulty, string> = { easy: '#5fc46a', medium: '#ffb21a', hard: '#ff4a5a' };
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
  /** rubber band 0..1: how much a bot eases off when it is far ahead of the player / pushes when far behind */
  catchUp: number;
  /** drift battle: corner-speed multiplier and the heading change (rad over ~30 m) from which it drifts a corner */
  driftPace: number;
  driftTurn: number;
  /** drift battle judge: how much angle the driver carries (0..1 of the best angle score) */
  angle: number;
  /** drift battle judge: how long (s) the driver holds a combo before a mistake ends it */
  hold: number;
  /** drift battle judge: seconds the driver keeps sliding down a straight to link two corners */
  link: number;
}
export const BOT_SKILL: Record<Difficulty, BotSkill> = {
  easy: { pace: 0.66, gas: 0.8, power: 0.95, catchUp: 1, driftPace: 0.8, driftTurn: 0.5, angle: 0.45, hold: 3, link: 0 },
  medium: { pace: 0.81, gas: 0.9, power: 1, catchUp: 0.6, driftPace: 0.86, driftTurn: 0.42, angle: 0.75, hold: 7, link: 1 },
  hard: { pace: 1.04, gas: 1, power: 1.04, catchUp: 0.25, driftPace: 0.9, driftTurn: 0.36, angle: 1, hold: 11, link: 2 },
};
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
  /** the bots' combos stop growing a little earlier than a perfect human run (x8) */
  static readonly MAX_MULT = 5;
  constructor(private skill: BotSkill, private rnd: () => number = Math.random) {}
  reset() { this.total = 0; this.current = 0; this.mult = 1; this.best = 0; this.comboT = 0; this.grace = 0; this.limit = 0; }
  get combo() { return Math.round(this.current * this.mult); }
  get score() { return this.total + this.combo; }
  /** @param radius corner radius at the car (m) @param crashed hit something hard / was put back on the road */
  update(dt: number, kmh: number, radius: number, crashed: boolean) {
    // a wall touch ends the combo; the bots only keep half of it (the player loses all of it, but a bot's
    // contacts are mostly small scrapes the path follower can't avoid)
    if (crashed) { this.current *= 0.5; this.bank(); return; }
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
export function botSpec(base: CarSpec, targetPI: number): CarSpec {
  const k = Math.max(0.6, Math.min(2.4, targetPI / Math.max(1, perfIndex(base))));
  return { ...base, torqueCurve: base.torqueCurve.map((p) => ({ rpm: p.rpm, nm: p.nm * k })), diff: { ...base.diff }, turbo: base.turbo ? { ...base.turbo } : null };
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
}
export interface Standing { name: string; car: string; player: boolean; pos: number; finish: number | null; score: number; gapM: number; lap: number }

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
      r.tracker.update(idx[i]);
      r.score = scores[i];
      if (this.kind === 'race' && r.finish === null && r.tracker.prog >= this.goal) {
        r.finish = this.time;
        if (!r.player) this.lastBotFinish = this.time;
      }
    }
    if (this.kind === 'race') {
      const p = this.player;
      const botsDone = this.racers.every((r) => r.player || r.finish !== null);
      if (p.finish !== null || (botsDone && this.time > this.lastBotFinish + RaceSession.DNF_GRACE)) this.over = true;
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
      return { name: r.name, car: r.car, player: r.player, pos: k + 1, finish: r.finish, score: Math.round(r.score), gapM: Math.round((r.tracker.prog - p.tracker.prog) * this.stepM), lap: this.lapOf(r) };
    });
  }
}

/** share of the winner's prize paid for 1st..4th */
export const PLACE_SHARE = [1, 0.5, 0.25, 0.1];
export const DIFF_PAY: Record<Difficulty, number> = { easy: 1, medium: 1.6, hard: 2.4 };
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
}
