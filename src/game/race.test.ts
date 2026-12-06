import { describe, it, expect, beforeEach } from 'vitest';
import { LapTracker, RaceSession, BotDriftJudge, BOT_SKILL, DIFFICULTIES, botSpec, racingLine, lineCurvature, winPrize, placePrize, firstWinBonus, RaceResult } from './race';
import { perfIndex } from './challenge';
import { CAR_SPECS, specById } from '../sim/specs';
import { profile, dev, finishRun, raceWins, RunResult } from './profile';

/** drive every racer forward by `steps[i]` path steps per second for `sec` seconds */
function drive(R: RaceSession, pos: number[], steps: number[], sec: number, scores = pos.map(() => 0), dt = 0.1) {
  for (let t = 0; t < sec - 1e-9; t += dt) {
    for (let i = 0; i < pos.length; i++) pos[i] += steps[i] * dt;
    R.update(dt, pos.map((p) => ((Math.floor(p) % R.n) + R.n) % R.n), scores);
  }
}

describe('lap tracker', () => {
  it('counts laps across the start line and takes reversing away', () => {
    const t = new LapTracker(100);
    for (const i of [98, 99, 0, 1, 2]) t.update(i);
    expect(t.prog).toBe(4);
    for (const i of [1, 0, 99, 98]) t.update(i);
    expect(t.prog).toBe(0);
    // a respawn a few points ahead only adds those points
    t.update(3);
    expect(t.prog).toBe(5);
  });
  it('starts from its grid slot', () => {
    const t = new LapTracker(100, 7);
    t.update(20); t.update(25);
    expect(t.prog).toBe(12);
  });
});

describe('race session', () => {
  it('race: first across the line wins, the order follows the progress until then', () => {
    const R = new RaceSession('race', 'medium', 2, 100);
    R.add('me', 'ae86', true, 0); R.add('a', 's13', false, 4); R.add('b', 's15', false, 7);
    const pos = [0, 4, 7];
    drive(R, pos, [10, 6, 9], 5);
    expect(R.order()).toEqual([2, 0, 1]);
    expect(R.playerPos()).toBe(2);
    expect(R.lapOf(R.racers[0])).toBe(1);
    drive(R, pos, [10, 6, 9], 8);
    expect(R.lapOf(R.racers[0])).toBe(2);
    expect(R.over).toBe(false);
    drive(R, pos, [10, 6, 9], 10);
    // the player (10 steps/s) passes the bot that started 7 steps ahead at 9 steps/s and wins after 20 s
    expect(R.over).toBe(true);
    expect(R.playerPos()).toBe(1);
    expect(R.racers[0].finish).toBeCloseTo(20, 0);
    const st = R.standings();
    expect(st.map((s) => s.name)).toEqual(['me', 'b', 'a']);
    expect(st[1].gapM).toBeLessThan(0);
    // nothing changes after the flag
    const t = R.time; drive(R, pos, [10, 6, 9], 3);
    expect(R.time).toBe(t);
  });

  it('race: a bot that finishes first stays first, a slow player gets a grace time and is classified last', () => {
    const R = new RaceSession('race', 'hard', 1, 100);
    R.add('me', 'ae86', true); R.add('a', 's13', false, 3); R.add('b', 's15', false, 6);
    const pos = [0, 3, 6];
    drive(R, pos, [1, 10, 8], 13);
    expect(R.racers[1].finish).not.toBeNull();
    expect(R.racers[2].finish).not.toBeNull();
    expect(R.over).toBe(false);
    expect(R.playerPos()).toBe(3);
    drive(R, pos, [1, 10, 8], RaceSession.DNF_GRACE + 1);
    expect(R.over).toBe(true);
    expect(R.racers[0].finish).toBeNull();
    expect(R.standings().map((s) => s.name)).toEqual(['a', 'b', 'me']);
  });

  it('drift battle: ends on the clock, the most points win', () => {
    const R = new RaceSession('battle', 'easy', 60, 100);
    R.add('me', 'ae86', true); R.add('a', 's13', false, 3);
    const pos = [0, 3], sc = [0, 0];
    drive(R, pos, [5, 9], 30, sc);
    expect(R.clock).toBeCloseTo(30, 0);
    sc[0] = 5200; sc[1] = 4100;
    drive(R, pos, [5, 9], 31, sc);
    expect(R.over).toBe(true);
    expect(R.clock).toBe(0);
    expect(R.playerPos()).toBe(1); // behind on the road, ahead on points
    expect(R.standings()[0].score).toBe(5200);
  });
});

describe('prizes', () => {
  it('grow with difficulty, distance and position; giving up pays nothing', () => {
    const e = winPrize('race', 'easy', 2.4, 0), m = winPrize('race', 'medium', 2.4, 0), h = winPrize('race', 'hard', 2.4, 0), o = winPrize('race', 'oni', 2.4, 0);
    expect(m).toBeGreaterThan(e); expect(h).toBeGreaterThan(m); expect(o).toBeGreaterThan(h);
    expect(winPrize('race', 'easy', 7.2, 0)).toBeGreaterThan(e);
    expect(winPrize('battle', 'hard', 0, 120)).toBeGreaterThan(winPrize('battle', 'hard', 0, 60));
    const p = [1, 2, 3, 4].map((pos) => placePrize(h, pos, true));
    expect(p[0]).toBe(h);
    for (let i = 1; i < 4; i++) expect(p[i]).toBeLessThan(p[i - 1]);
    expect(p[3]).toBeGreaterThan(0);
    expect(placePrize(h, 1, false)).toBe(0);
    expect(firstWinBonus(h)).toBeGreaterThan(0);
    // a win pays in the range of the shop prices (a part, not a car)
    expect(e).toBeGreaterThanOrEqual(1000); expect(winPrize('race', 'hard', 7.2, 0)).toBeLessThan(10000);
  });
});

describe('bots', () => {
  it('bot cars are tuned to the asked performance index', () => {
    for (const c of CAR_SPECS) {
      const s = botSpec(c, 210);
      expect(Math.abs(perfIndex(s) - 210)).toBeLessThanOrEqual(2);
      expect(c.torqueCurve[0].nm).toBe(specById(c.id).torqueCurve[0].nm); // the stock spec is not touched
    }
  });
  it('a bot car can be given more tyre grip without touching the stock car', () => {
    const c = CAR_SPECS[0], s = botSpec(c, perfIndex(c), 1.1);
    expect(s.gripRear).toBeCloseTo(c.gripRear * 1.1, 6); expect(s.gripFront).toBeCloseTo(c.gripFront * 1.1, 6);
    expect(specById(c.id).gripRear).toBe(c.gripRear);
  });
  it('there are four levels and every one is at least as strong as the one before', () => {
    expect(DIFFICULTIES).toEqual(['easy', 'medium', 'hard', 'oni']);
    for (let i = 1; i < DIFFICULTIES.length; i++) {
      const a = BOT_SKILL[DIFFICULTIES[i - 1]], b = BOT_SKILL[DIFFICULTIES[i]];
      for (const k of ['pace', 'gas', 'power', 'line', 'brake', 'grip', 'chase', 'driftPace', 'angle', 'hold', 'link', 'keep'] as const) expect(b[k], k).toBeGreaterThanOrEqual(a[k]);
      // the better the driver, the less he waits for the player
      expect(b.ease, 'ease').toBeLessThanOrEqual(a.ease); expect(b.catchUp, 'catchUp').toBeLessThanOrEqual(a.catchUp);
      expect(b.pace).toBeGreaterThan(a.pace);
    }
    // Easy and Medium drive the player's class of car; Hard and Oni are stronger on purpose
    expect(BOT_SKILL.easy.power).toBeLessThanOrEqual(1); expect(BOT_SKILL.medium.power).toBe(1);
    expect(BOT_SKILL.hard.power).toBeGreaterThan(1); expect(BOT_SKILL.oni.power).toBeGreaterThan(BOT_SKILL.hard.power);
    expect(BOT_SKILL.oni.ease).toBe(0);
  });
  it('racing line: stays on the road, cuts the corners and bends less than the centre line', () => {
    // a square with rounded corners, about 2 m between the points: four 90-degree corners of 30 m radius
    // joined by 80 m straights
    const pts: { x: number; z: number }[] = [];
    const R = 30, C = 40;
    for (let k = 0; k < 4; k++) {
      const cx = C * [1, -1, -1, 1][k], cz = C * [1, 1, -1, -1][k], a0 = k * Math.PI / 2;
      for (let a = 0; a < Math.PI / 2 - 1e-6; a += 2 / R) pts.push({ x: cx + R * Math.cos(a0 + a), z: cz + R * Math.sin(a0 + a) });
      // the straight to the next corner
      const ex = cx + R * Math.cos(a0 + Math.PI / 2), ez = cz + R * Math.sin(a0 + Math.PI / 2), dx = -Math.sin(a0 + Math.PI / 2), dz = Math.cos(a0 + Math.PI / 2);
      for (let d = 0; d < 2 * C - 1e-6; d += 2) pts.push({ x: ex + dx * d, z: ez + dz * d });
    }
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThan(2.6); }
    const room = 4.5;
    const centre = lineCurvature(pts, new Float32Array(pts.length));
    const { off, curv } = racingLine(pts, room);
    let maxOff = 0, maxC = 0, maxLine = 0, inside = 0, outside = 0;
    for (let i = 0; i < pts.length; i++) { maxOff = Math.max(maxOff, Math.abs(off[i])); maxC = Math.max(maxC, centre[i]); maxLine = Math.max(maxLine, curv[i]); if (off[i] > 1) inside++; if (off[i] < -1) outside++; }
    expect(maxOff).toBeLessThanOrEqual(room + 1e-3);
    expect(maxOff).toBeGreaterThan(room * 0.8);          // uses the width of the road
    expect(inside).toBeGreaterThan(0); expect(outside).toBeGreaterThan(0); // out - in - out
    expect(maxC).toBeGreaterThan(1 / 34);                 // the centre line bends with the 30 m corners
    expect(maxLine).toBeLessThan(maxC * 0.9);             // the line opens the corner up: more speed
    // the curvature the bots brake for is the curvature of the line they drive
    const again = lineCurvature(pts, off);
    for (let i = 0; i < pts.length; i += 7) expect(again[i]).toBeCloseTo(curv[i], 5);
  });
  it('drift judge: better drivers score more on the same lap, a wall touch costs the weaker driver more', () => {
    // 90 s lap: 6 s corners (radius 30 m, 60 km/h) and 3 s straights
    const lap = (j: BotDriftJudge, crashAt = -1) => {
      for (let t = 0; t < 90; t += 1 / 60) { const corner = t % 9 < 6; j.update(1 / 60, corner ? 60 : 85, corner ? 30 : 1e6, Math.abs(t - crashAt) < 0.01); }
      j.finalize(); return j.total;
    };
    const rnd = () => 0.5;
    const [e, m, h, o] = DIFFICULTIES.map((d) => lap(new BotDriftJudge(BOT_SKILL[d], rnd)));
    expect(e).toBeGreaterThan(1200); expect(m).toBeGreaterThan(e * 1.5); expect(h).toBeGreaterThan(m * 1.3); expect(o).toBeGreaterThan(h * 1.15);
    // a clean Oni run is in the range of a very good player (the combo is capped at x8 like the player's)
    expect(o).toBeGreaterThan(60000); expect(o).toBeLessThan(140000);
    expect(lap(new BotDriftJudge(BOT_SKILL.oni, rnd), 40)).toBeLessThan(o);
    // a wall touch takes a share of the running combo; the multiplier never passes the cap
    const share = (d: (typeof DIFFICULTIES)[number]) => {
      const j = new BotDriftJudge(BOT_SKILL[d], rnd);
      for (let t = 0; t < 4; t += 1 / 60) j.update(1 / 60, 60, 30, false);
      const before = j.combo; expect(before).toBeGreaterThan(0);
      j.update(1 / 60, 60, 30, true);
      expect(j.combo).toBeLessThan(before); expect(j.total).toBe(0);
      return j.combo / before;
    };
    expect(share('easy')).toBeLessThan(share('hard')); expect(share('hard')).toBeLessThan(share('oni'));
    const long = new BotDriftJudge(BOT_SKILL.oni, () => 1);
    for (let t = 0; t < 60; t += 1 / 60) { long.update(1 / 60, 60, 30, false); expect(long.mult).toBeLessThanOrEqual(BotDriftJudge.MAX_MULT); }
    // out of the corner the combo is banked after the link + grace time
    const k = new BotDriftJudge(BOT_SKILL.easy, rnd);
    for (let t = 0; t < 1; t += 1 / 60) k.update(1 / 60, 60, 30, false);
    for (let t = 0; t < BOT_SKILL.easy.link + 1.4; t += 1 / 60) k.update(1 / 60, 80, 1e6, false);
    expect(k.total).toBeGreaterThan(0); expect(k.combo).toBe(0);
  });
});

describe('race rewards', () => {
  beforeEach(() => dev.reset());
  const run = (race: Partial<RaceResult>): RunResult => ({
    map: 'touge', car: 'ae86', score: 0, bestCombo: 0, maxAngle: 0, driftKm: 0, time: 100, stars: [], conesHit: 0, tandemSec: 0, transitions: 0, zonesDone: 0, quit: true,
    race: { kind: 'race', difficulty: 'medium', map: 'touge', pos: 1, racers: 4, finished: true, km: 2.4, seconds: 0, time: 100, standings: [], ...race },
  });
  it('a win pays the prize, the first win of a course and level a bonus once', () => {
    const win = winPrize('race', 'medium', 2.4, 0);
    const m0 = profile().money;
    const a = finishRun(run({}));
    expect(a.race!.prize).toBe(win); expect(a.race!.bonus).toBe(firstWinBonus(win));
    expect(a.achievements).toContain('Checkered flag');
    expect(profile().money).toBe(m0 + win + firstWinBonus(win) + 1500 * a.achievements.length);
    const b = finishRun(run({}));
    expect(b.race!.bonus).toBe(0); expect(b.money).toBe(win);
    expect(raceWins(profile(), 'race')).toBe(2); expect(raceWins(profile(), 'battle')).toBe(0);
    // another level has its own first win
    expect(finishRun(run({ difficulty: 'hard' })).race!.bonus).toBeGreaterThan(0);
    expect(raceWins(profile(), '', 'hard')).toBe(1);
    // Oni is its own level with its own achievement
    const oni = finishRun(run({ difficulty: 'oni' }));
    expect(oni.race!.bonus).toBeGreaterThan(0); expect(oni.achievements).toContain('Oni slayer');
    expect(raceWins(profile(), '', 'oni')).toBe(1);
  });
  it('places pay less, a race that was given up pays nothing and is no win', () => {
    const win = winPrize('battle', 'easy', 0, 90);
    const third = finishRun(run({ kind: 'battle', difficulty: 'easy', pos: 3, seconds: 90, km: 0 }));
    expect(third.race!.prize).toBe(placePrize(win, 3, true)); expect(third.race!.bonus).toBe(0);
    const quit = finishRun(run({ pos: 4, finished: false }));
    expect(quit.race!.prize).toBe(0); expect(quit.money).toBe(0);
    expect(raceWins(profile())).toBe(0);
    expect(profile().race.starts).toBe(2);
  });
});

describe('online race against friends', () => {
  it('takes the friends\' progress, finish and points from their phones', () => {
    const R = new RaceSession('race', 'easy', 1, 100);
    R.add('me', 'ae86', true);
    const a = R.addRemote('Can', 'fc', '#ff5d8f'), b = R.addRemote('Ece', 's13', '#7ee08a');
    R.setRemote(a, 50, null, 0); R.setRemote(b, 20, null, 0);
    drive(R, [0, 0, 0], [10, 0, 0], 3); // me: 30 steps; the friends' trackers are not driven here
    expect(R.racers[a].tracker.prog).toBe(50);
    expect(R.standings().map((s) => s.name)).toEqual(['Can', 'me', 'Ece']);
    R.setRemote(a, 100, 9.5, 0);
    expect(R.racers[a].finish).toBe(9.5);
    expect(R.over).toBe(false);
  });
  it('a friend who left does not hold the race open, and alone the race goes on until the flag', () => {
    const R = new RaceSession('race', 'easy', 1, 100);
    R.add('me', 'ae86', true);
    const a = R.addRemote('Can', 'fc', '#ff5d8f');
    R.racers[a].out = true;
    drive(R, [0, 0], [1, 0], 60); // everyone else gone: no 30 s cut-off
    expect(R.over).toBe(false);
    drive(R, [60, 0], [10, 0], 5);
    expect(R.over).toBe(true); expect(R.racers[0].finish).not.toBeNull();
  });
  it('the last friend over the line starts the 30 s for the player', () => {
    const R = new RaceSession('race', 'easy', 1, 100);
    R.add('me', 'ae86', true);
    const a = R.addRemote('Can', 'fc', '#ff5d8f');
    drive(R, [0, 0], [1, 0], 5);
    R.setRemote(a, 100, 5, 0);
    drive(R, [5, 0], [1, 0], 29);
    expect(R.over).toBe(false);
    drive(R, [34, 0], [1, 0], 2);
    expect(R.over).toBe(true); expect(R.racers[0].finish).toBeNull();
  });
  it('pays the easy prize by position only with a friend to race, and keeps the bot records clean', () => {
    const base = { kind: 'race' as const, difficulty: 'medium' as const, map: 'touge', finished: true, km: 2, seconds: 0, time: 90, standings: [], online: true };
    const run = (race: RaceResult): RunResult => ({ map: 'touge', car: 'ae86', mode: 'race', score: 0, bestCombo: 0, maxAngle: 0, driftKm: 0, time: 90, stars: [], conesHit: 0, tandemSec: 0, transitions: 0, zonesDone: 0, quit: false, race });
    const starts = profile().race.starts, wins = raceWins(profile());
    const r1 = finishRun(run({ ...base, pos: 1, racers: 3 }));
    expect(r1.race!.prize).toBe(placePrize(winPrize('race', 'easy', 2, 0), 1, true));
    expect(r1.race!.bonus).toBe(0);
    expect(finishRun(run({ ...base, pos: 1, racers: 1 })).race!.prize).toBe(0);
    expect(profile().race.starts).toBe(starts); expect(raceWins(profile())).toBe(wins);
  });
});
