import { describe, it, expect, vi } from 'vitest';

// The Android app, with Google's consent service failing the way it always does for Google's sample app id
// (the test-ads build): the ads must still load.
vi.stubGlobal('location', { search: '' });
vi.stubEnv('DEV', false);
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } }));
const calls: string[] = [];
let consent: () => Promise<unknown> = () => Promise.reject(new Error('Publisher misconfiguration'));
vi.mock('@capacitor-community/admob', () => ({
  MaxAdContentRating: { Teen: 'Teen' },
  AdmobConsentStatus: { REQUIRED: 'REQUIRED', NOT_REQUIRED: 'NOT_REQUIRED', OBTAINED: 'OBTAINED' },
  InterstitialAdPluginEvents: { Dismissed: 'iDismissed', FailedToShow: 'iFailed' },
  RewardAdPluginEvents: { Rewarded: 'rRewarded', Dismissed: 'rDismissed', FailedToShow: 'rFailed' },
  AdMob: {
    initialize: async () => { calls.push('init'); },
    addListener: () => ({ remove() {} }),
    requestConsentInfo: () => consent(),
    showConsentForm: async () => ({ canRequestAds: true }),
    prepareInterstitial: async (o: { adId: string }) => { calls.push('inter ' + o.adId); },
    prepareRewardVideoAd: async (o: { adId: string }) => { calls.push('reward ' + o.adId); },
  },
}));

describe('ads on the phone', () => {
  it('a consent error does not switch the ads off', async () => {
    const { ads } = await import('./ads');
    expect(ads.mode).toBe('native');
    await ads.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(ads.ready).toBe(true);
    expect(calls.some((c) => c.startsWith('inter '))).toBe(true);
    expect(calls.some((c) => c.startsWith('reward '))).toBe(true);
    expect(ads.interReady && ads.rewardReady).toBe(true);
    expect(ads.canReward()).toBe(true);
    expect(ads.lastError).toContain('Publisher misconfiguration');
  });
  it('an EEA player who has not given consent gets no ads requested', async () => {
    vi.resetModules(); calls.length = 0;
    consent = async () => ({ canRequestAds: false, isConsentFormAvailable: false, status: 'REQUIRED', privacyOptionsRequirementStatus: 'REQUIRED' });
    const { ads } = await import('./ads');
    await ads.start();
    expect(ads.ready).toBe(false);
    expect(calls.filter((c) => c !== 'init')).toEqual([]);
  });
});
