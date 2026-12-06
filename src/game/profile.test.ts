import { describe, it, expect, beforeEach } from 'vitest';
import { mergeProfile, applyUpgrades, xpForLevel, levelFromXp, profile, dev, buyCar, buyPart, partLevel, finishRun, dailyCheck, claimDaily, recordStars, tunedSpec, completeTutorial, RunResult } from './profile';
import { specById } from '../sim/specs';

const run = (o: Partial<RunResult> = {}): RunResult => ({ map: 'touge', car: 'ae86', score: 0, bestCombo: 0, maxAngle: 0, driftKm: 0, time: 60, stars: [], conesHit: 0, tandemSec: 0, transitions: 0, zonesDone: 0, quit: true, ...o });

describe('profile', () => {
  beforeEach(() => dev.reset());

  it('starts with two owned cars and starter money', () => {
    expect(profile().owned).toEqual(['ae86', 's13']);
    expect(profile().money).toBe(5000);
    expect(profile().level).toBe(1);
  });

  it('levels are monotonic', () => {
    for (let l = 1; l < 30; l++) expect(xpForLevel(l + 1)).toBeGreaterThan(xpForLevel(l));
    expect(levelFromXp(0)).toBe(1);
    expect(levelFromXp(xpForLevel(5))).toBe(5);
    expect(levelFromXp(xpForLevel(5) - 1)).toBe(4);
  });

  it('stock spec is unchanged, upgrades change the right values', () => {
    const base = specById('s13');
    expect(applyUpgrades(base, {})).toBe(base);
    const t = applyUpgrades(base, { engine: 3, tires: 2, weight: 1 });
    expect(t.torqueCurve[2].nm).toBeCloseTo(base.torqueCurve[2].nm * 1.18, 5);
    expect(t.gripRear).toBeCloseTo(base.gripRear * 1.06, 5);
    expect(t.mass).toBeCloseTo(base.mass * 0.975, 5);
    // the base spec is not mutated
    expect(specById('s13').mass).toBe(base.mass);
  });

  it('car shop needs level and money', () => {
    expect(buyCar('fc')).toBe(false); // level 3 needed
    dev.addLevel(5);
    expect(buyCar('fc')).toBe(false); // not enough money
    dev.addMoney(20000);
    expect(buyCar('fc')).toBe(true);
    expect(profile().owned).toContain('fc');
    expect(buyCar('fc')).toBe(false); // already owned
  });

  it('parts: three stages, paid, applied to the tuned spec', () => {
    dev.addMoney(100000);
    const m0 = profile().money;
    expect(buyPart('ae86', 'engine')).toBe(true);
    expect(partLevel('ae86', 'engine')).toBe(1);
    expect(profile().money).toBe(m0 - 4000);
    buyPart('ae86', 'engine'); buyPart('ae86', 'engine');
    expect(buyPart('ae86', 'engine')).toBe(false);
    expect(tunedSpec('ae86').torqueCurve[0].nm).toBeCloseTo(specById('ae86').torqueCurve[0].nm * 1.18, 5);
    expect(buyPart('fd', 'engine')).toBe(false); // not owned
  });

  it('finishRun pays xp/money, completes missions and records', () => {
    const r = finishRun(run({ score: 16000, maxAngle: 50 }));
    expect(r.xp).toBeGreaterThan(0);
    expect(r.money).toBeGreaterThan(0);
    expect(r.missions.map((m) => m.id)).toEqual(expect.arrayContaining(['touge-1', 'touge-4']));
    expect(r.record).toBe(true);
    expect(profile().records.touge[0].score).toBe(16000);
    // same mission is not paid twice
    expect(finishRun(run({ score: 16000 })).missions.map((m) => m.id)).not.toContain('touge-1');
  });

  it('daily login and tasks', () => {
    const d = dailyCheck();
    expect(d?.streak).toBe(1);
    expect(d?.loginReward).toBe(1000);
    expect(dailyCheck()).toBeNull(); // once per day
    expect(profile().daily.tasks.length).toBe(3);
    dev.completeDaily();
    const t = profile().daily.tasks[0], m = profile().money;
    expect(claimDaily(t)).toBe(true);
    expect(profile().money).toBe(m + t.reward);
    expect(claimDaily(t)).toBe(false);
  });

  it('zone stars keep the best', () => {
    expect(recordStars('touge', 0, 2)).toBe(2);
    expect(recordStars('touge', 0, 1)).toBe(0);
    expect(recordStars('touge', 0, 3)).toBe(1);
    expect(profile().stars.touge[0]).toBe(3);
  });

  it('tutorial bonus once', () => {
    const m = profile().money;
    completeTutorial(); completeTutorial();
    expect(profile().money).toBe(m + 2000);
  });

  it('the turbo part adds torque at full boost and leaves the off-boost torque alone', () => {
    const base = specById('s13');
    const t = applyUpgrades(base, { turbo: 3 });
    const peak = (c: typeof base) => Math.max(...c.torqueCurve.map((p) => p.nm));
    expect(t.turbo!.maxBoost).toBeCloseTo(base.turbo!.maxBoost * 1.36, 5);
    expect(peak(t)).toBeGreaterThan(peak(base) * 1.08);
    expect(peak(t)).toBeLessThan(peak(base) * 1.3);
    // off boost the engine gives curve / (1 + maxBoost): unchanged
    expect(peak(t) / (1 + t.turbo!.maxBoost)).toBeCloseTo(peak(base) / (1 + base.turbo!.maxBoost), 5);
    // a naturally aspirated car gets its 4 % per stage as before
    const na = specById('ae86'), n3 = applyUpgrades(na, { turbo: 3 });
    expect(peak(n3)).toBeCloseTo(peak(na) * 1.12, 5);
  });

  it('starting and quitting at once is not a finished run', () => {
    finishRun(run({ time: 2, score: 0, map: 'usui' }));
    expect(profile().stats.runs).toBe(0);
    expect(profile().stats.maps).toEqual([]);
    expect(profile().achievements.first).toBeUndefined();
    finishRun(run({ time: 45, score: 0, map: 'usui' }));
    expect(profile().stats.runs).toBe(1);
    expect(profile().stats.maps).toEqual(['usui']);
    expect(profile().achievements.first).toBeGreaterThan(0);
  });

  it('course records take free and medal runs only', () => {
    finishRun(run({ score: 9000, mode: 'tandem' }));
    finishRun(run({ score: 8000, mode: 'battle' }));
    expect(profile().records.touge ?? []).toEqual([]);
    const r = finishRun(run({ score: 5000, mode: 'free' }));
    expect(r.record).toBe(true);
    expect(profile().records.touge.map((x) => x.score)).toEqual([5000]);
  });

  it('skipping the tutorial does not pay the starter bonus', () => {
    completeTutorial(false);
    expect(profile().tutorialDone).toBe(true);
    expect(profile().money).toBe(5000);
  });

  it('an old or damaged save is completed with the defaults, nested blocks too', () => {
    const p = mergeProfile({ money: 7000, owned: ['ae86', 's13', 'fc'], stats: { runs: 4 }, daily: null, race: 'x', xp: 'NaN' });
    expect(p.money).toBe(7000);
    expect(p.owned).toEqual(['ae86', 's13', 'fc']);
    expect(p.stats.runs).toBe(4);
    expect(p.stats.maps).toEqual([]);
    expect(p.stats.driftKm).toBe(0);
    expect(p.daily.tasks).toEqual([]);
    expect(p.race.wins).toEqual({});
    expect(p.xp).toBe(0);
    expect(mergeProfile({ owned: [] }).owned).toEqual(['ae86', 's13']);
  });
});
