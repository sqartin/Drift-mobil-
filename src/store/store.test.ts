import { describe, it, expect, beforeEach } from 'vitest';
import { dev, profile, grantPurchase, syncOwned, isPremium, adsRemoved, ownsProduct, carLevel, canBuyCar, finishRun, dailyCheck, RunResult, mergeProfile } from '../game/profile';
import { PRODUCTS, productById } from './catalog';

const run = (o: Partial<RunResult> = {}): RunResult => ({ map: 'touge', car: 's13', score: 24000, bestCombo: 0, maxAngle: 0, driftKm: 0, time: 120, stars: [], conesHit: 0, tandemSec: 0, transitions: 0, zonesDone: 0, quit: false, ...o });

describe('store catalog', () => {
  it('ids are valid Play Console product ids and unique', () => {
    const ids = PRODUCTS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9][a-z0-9_.]{0,138}$/);
  });
  it('yen packs are consumable, the rest one-time; bigger packs give more yen per dollar', () => {
    const yen = PRODUCTS.filter((p) => p.kind === 'yen');
    expect(yen.every((p) => p.consumable)).toBe(true);
    expect(PRODUCTS.filter((p) => p.kind !== 'yen').every((p) => !p.consumable)).toBe(true);
    for (let i = 1; i < yen.length; i++) expect(yen[i].yen / yen[i].usd).toBeGreaterThan(yen[i - 1].yen / yen[i - 1].usd);
  });
});

describe('purchases', () => {
  beforeEach(() => dev.reset());
  it('a yen pack is paid once per purchase token', () => {
    const m0 = profile().money;
    expect(grantPurchase('kaze_yen_150k', 'tok-a')!.yen).toBe(150000);
    expect(grantPurchase('kaze_yen_150k', 'tok-a')).toBeNull(); // the same purchase again (crash, restart)
    expect(profile().money).toBe(m0 + 150000);
    grantPurchase('kaze_yen_150k', 'tok-b'); // bought again: a new token
    expect(profile().money).toBe(m0 + 300000);
  });
  it('unknown products and empty tokens give nothing', () => {
    const m0 = profile().money;
    expect(grantPurchase('nope', 't')).toBeNull();
    expect(grantPurchase('kaze_yen_50k', '')).toBeNull();
    expect(profile().money).toBe(m0);
  });
  it('the starter pack gives money and the FD once', () => {
    const m0 = profile().money;
    const g = grantPurchase('kaze_starter', 's1')!;
    // (+ an achievement's reward for a new car)
    expect(g.car).toBe('fd'); expect(profile().owned).toContain('fd'); expect(profile().money).toBeGreaterThanOrEqual(m0 + 75000);
    const m1 = profile().money;
    expect(grantPurchase('kaze_starter', 's2')).toBeNull();
    expect(profile().money).toBe(m1);
    expect(ownsProduct('kaze_starter')).toBe(true);
  });
  it('Premium removes ads; Remove ads alone does not give Premium', () => {
    grantPurchase('kaze_no_ads', 'n1');
    expect(adsRemoved()).toBe(true); expect(isPremium()).toBe(false);
    grantPurchase('kaze_premium', 'p1');
    expect(isPremium()).toBe(true); expect(ownsProduct('kaze_no_ads')).toBe(true);
  });
  it('restore gives one-time products back and takes refunded ones away', () => {
    syncOwned(['kaze_premium']);
    expect(isPremium()).toBe(true);
    syncOwned([]);
    expect(isPremium()).toBe(false); expect(adsRemoved()).toBe(false);
    // consumables in the owned list (paid, not yet consumed) do not turn anything on
    syncOwned(['kaze_yen_1m']);
    expect(isPremium()).toBe(false);
  });
  it('an old save without the store block loads with nothing bought', () => {
    const p = mergeProfile({ v: 1, money: 1234 });
    expect(p.iap).toEqual({ premium: false, noAds: false, starter: false, granted: [] });
  });
});

describe('premium perks', () => {
  beforeEach(() => dev.reset());
  it('x1.5 money and XP from a run, shown as the premium bonus', () => {
    const base = finishRun(run());
    dev.reset();
    grantPurchase('kaze_premium', 'p');
    const prem = finishRun(run());
    expect(base.premiumBonus).toBe(0);
    expect(prem.money).toBe(Math.round(base.money * 1.5));
    expect(prem.premiumBonus).toBe(prem.money - base.money);
    expect(prem.xp).toBe(Math.round(base.xp * 1.5));
  });
  it('every car from level 1, still paid with yen', () => {
    expect(carLevel('jza80')).toBe(16);
    grantPurchase('kaze_premium', 'p');
    expect(carLevel('jza80')).toBe(1);
    expect(canBuyCar('jza80')).toBe(false); // ¥ 110,000 needed
    grantPurchase('kaze_yen_150k', 'y');
    expect(canBuyCar('jza80')).toBe(true);
  });
  it('double daily login bonus', () => {
    grantPurchase('kaze_premium', 'p');
    const d = dailyCheck()!;
    expect(d.loginReward).toBe(2000);
  });
  it('catalog lookup', () => { expect(productById('kaze_premium')!.kind).toBe('premium'); });
});
