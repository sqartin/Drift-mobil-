import { describe, it, expect, beforeEach, vi } from 'vitest';
import { dev, profile, grantPurchase, adFreeLeft, grantAdYen, adDoubleAmount, grantAdDouble, AD_FREE_YEN, AD_FREE_PER_DAY, AD_DOUBLE_CAP } from '../game/profile';
import { AD_RULES } from './config';

// the ad module reads ?ads= from the page address: run it as the test build (stand-in ads)
vi.stubGlobal('location', { search: '?ads=mock' });
const { ads } = await import('./ads');

describe('rewarded ads pay', () => {
  beforeEach(() => dev.reset());
  it('free yen in the store, a few times a day', () => {
    const m0 = profile().money;
    for (let i = 0; i < AD_FREE_PER_DAY; i++) expect(grantAdYen()).toBe(AD_FREE_YEN);
    expect(adFreeLeft()).toBe(0);
    expect(grantAdYen()).toBe(0);
    expect(profile().money).toBe(m0 + AD_FREE_PER_DAY * AD_FREE_YEN);
    // a new day: the count starts again
    profile().ads.day = '2000-1-1';
    expect(adFreeLeft()).toBe(AD_FREE_PER_DAY);
  });
  it('"double the run" adds the run money once more, without the Premium part, capped', () => {
    expect(adDoubleAmount({ money: 9000, premiumBonus: 3000 })).toBe(6000);
    expect(adDoubleAmount({ money: 500000, premiumBonus: 0 })).toBe(AD_DOUBLE_CAP);
    expect(adDoubleAmount({ money: 0, premiumBonus: 0 })).toBe(0);
    const m0 = profile().money;
    expect(grantAdDouble({ money: 4000, premiumBonus: 0 })).toBe(4000);
    expect(profile().money).toBeGreaterThanOrEqual(m0 + 4000);
  });
  it('an old save without the ads block loads', async () => {
    const { mergeProfile } = await import('../game/profile');
    expect(mergeProfile({ v: 1 }).ads).toEqual({ day: '', free: 0 });
  });
});

describe('interstitial rules', () => {
  beforeEach(async () => { dev.reset(); await ads.start(); (ads as any).runsSince = 0; (ads as any).lastShown = 0; });
  const finishRuns = (n: number, sec = 90) => { for (let i = 0; i < n; i++) { profile().stats.runs++; ads.noteRun(sec); } };

  it('none in the first runs, then one every few runs', () => {
    expect(ads.mode).toBe('mock');
    finishRuns(AD_RULES.firstRuns - 1);
    expect(ads.interDue()).toBe(false);
    finishRuns(1);
    expect(ads.interDue()).toBe(true);
  });
  it('short runs do not count', () => {
    profile().stats.runs = 10;
    for (let i = 0; i < 10; i++) ads.noteRun(AD_RULES.minRunSec - 5);
    expect(ads.interDue()).toBe(false);
  });
  it('not again right after one', () => {
    finishRuns(AD_RULES.everyRuns + AD_RULES.firstRuns);
    (ads as any).lastShown = Date.now() - 10_000;
    expect(ads.interDue()).toBe(false);
    (ads as any).lastShown = Date.now() - AD_RULES.minGapSec * 1000 - 1;
    expect(ads.interDue()).toBe(true);
  });
  it('never with Premium or Remove ads', () => {
    finishRuns(10);
    grantPurchase('kaze_no_ads', 't1');
    expect(ads.interDue()).toBe(false);
    dev.reset(); finishRuns(10);
    grantPurchase('kaze_premium', 't2');
    expect(ads.interDue()).toBe(false);
    // the reward ads are the player's choice: still offered
    expect(ads.canReward()).toBe(true);
  });
});
