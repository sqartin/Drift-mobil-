// Ads (Google AdMob, @capacitor-community/admob): a full-screen ad now and then between runs, and ads the player
// chooses to watch for a reward (double the run's money, free yen in the store).
//
//  - native: the Android app. Asks for consent where the law needs it (EEA / UK, Google's UMP form), then loads one
//    ad of each kind in advance so showing one is instant.
//  - mock: the dev server, or any build opened with ?ads=mock: a stand-in "TEST AD" screen (tests, screenshots).
//  - none: the browser / PWA build: no ads, the reward buttons are hidden.
//
// Never while driving: interstitials only when the player leaves the results screen (see AD_RULES), never for
// Premium / Remove ads. Rewarded ads stay available to everyone - they are the player's choice.
import { Capacitor } from '@capacitor/core';
import { adsRemoved, profile } from '../game/profile';
import { ADMOB_UNITS, SAMPLE_UNITS, AD_RULES } from './config';
import { ADS_LIVE } from '../store/catalog';

export type AdsMode = 'native' | 'mock' | 'none';
type Listener = () => void;

class Ads {
  mode: AdsMode = 'none';
  /** consent given (or not needed) and the SDK is up */
  ready = false;
  interReady = false;
  rewardReady = false;
  /** the player can change the ad consent (EEA): the settings show a "Privacy choices" button */
  privacyOptions = false;
  /** an ad is on screen */
  showing = false;
  /** where the ads are at, for the test build's settings line: off, starting, loading, ready, or the last error */
  status = 'off';
  lastError = '';
  /** game audio off while an ad plays, back after */
  onAdOpen: () => void = () => {};
  onAdClose: () => void = () => {};
  private admob: typeof import('@capacitor-community/admob') | null = null;
  private listeners = new Set<Listener>();
  private runsSince = 0;
  private lastShown = 0;
  private loadingInter = false;
  private loadingReward = false;
  private retryTimer = 0;

  constructor() {
    const q = new URLSearchParams(location.search).get('ads');
    if (!ADS_LIVE || q === 'none') this.mode = 'none';
    else if (q === 'mock' || import.meta.env.DEV) this.mode = 'mock';
    else if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') this.mode = 'native';
  }

  on(fn: Listener) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit() { for (const l of this.listeners) { try { l(); } catch (e) { console.warn(e); } } }

  /** at start-up (after the first frame): consent, SDK, first ads */
  async start() {
    if (this.mode === 'mock') { this.ready = this.interReady = this.rewardReady = true; this.status = 'ready'; this.emit(); return; }
    if (this.mode !== 'native') return;
    this.status = 'starting'; this.emit();
    try {
      const m = this.admob = await import('@capacitor-community/admob');
      const { AdMob } = m;
      await AdMob.initialize({ initializeForTesting: SAMPLE_UNITS, tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false, maxAdContentRating: m.MaxAdContentRating.Teen });
      AdMob.addListener(m.InterstitialAdPluginEvents.Dismissed, () => this.closed('inter'));
      AdMob.addListener(m.InterstitialAdPluginEvents.FailedToShow, () => this.closed('inter'));
      AdMob.addListener(m.RewardAdPluginEvents.Rewarded, () => { this.earned = true; });
      AdMob.addListener(m.RewardAdPluginEvents.Dismissed, () => this.closed('reward'));
      AdMob.addListener(m.RewardAdPluginEvents.FailedToShow, () => this.closed('reward'));
      // consent (GDPR): the form only appears where it is required, and only until the player has answered.
      // A consent error must not switch the ads off: Google's consent service always fails for Google's sample
      // app id (the test-ads build: "publisher misconfiguration"), and can fail offline. The ads are then
      // requested anyway - the Mobile Ads SDK itself serves only what the player's consent state allows.
      let canRequest = true;
      try {
        let info = await AdMob.requestConsentInfo();
        if (!info.canRequestAds && info.isConsentFormAvailable && info.status === m.AdmobConsentStatus.REQUIRED) info = await AdMob.showConsentForm();
        this.privacyOptions = String(info.privacyOptionsRequirementStatus) === 'REQUIRED';
        // hold back only where consent is required and was not given (EEA / UK player who closed the form)
        canRequest = info.canRequestAds || SAMPLE_UNITS || info.status !== m.AdmobConsentStatus.REQUIRED;
      } catch (e) { this.fail('consent', e); }
      this.ready = canRequest;
      this.status = canRequest ? 'loading' : 'no consent';
      this.preload();
    } catch (e) { this.fail('start', e); }
    this.emit();
  }

  /** the ad consent form again (settings, EEA players) */
  async privacyForm() {
    if (this.mode !== 'native' || !this.admob) return;
    try {
      await this.admob.AdMob.showPrivacyOptionsForm();
      const info = await this.admob.AdMob.requestConsentInfo();
      this.ready = info.canRequestAds; this.preload();
    } catch (e) { console.warn('[ads] privacy', e); }
    this.emit();
  }

  /** a run ended (its length in seconds): counts towards the next interstitial */
  noteRun(seconds: number) { if (seconds >= AD_RULES.minRunSec) this.runsSince++; }

  /** would an interstitial be shown at the next break */
  interDue() {
    if (this.mode === 'none' || !this.ready || adsRemoved() || this.showing) return false;
    if (profile().stats.runs < AD_RULES.firstRuns || this.runsSince < AD_RULES.everyRuns) return false;
    return Date.now() - this.lastShown >= AD_RULES.minGapSec * 1000;
  }

  /** a natural break (leaving the results): show an interstitial if one is due. Resolves when it is closed. */
  async adBreak(): Promise<boolean> {
    if (!this.interDue()) return false;
    if (!this.interReady) { this.preload(); return false; }
    this.interReady = false;
    const shown = await this.present('inter');
    if (shown) { this.runsSince = 0; this.lastShown = Date.now(); }
    this.preload();
    return shown;
  }

  /** can a rewarded ad be offered right now */
  canReward() { return this.mode !== 'none' && this.ready && this.rewardReady && !this.showing; }

  /** show a rewarded ad: true when the player watched it to the reward */
  async reward(): Promise<boolean> {
    if (!this.canReward()) return false;
    this.rewardReady = false; this.emit();
    this.earned = false;
    await this.present('reward');
    const got = this.earned;
    // a watched ad also resets the interstitial clock: no full-screen ad right after it
    if (got) this.lastShown = Date.now();
    this.preload();
    return got;
  }

  // ---------------- internals ----------------
  private earned = false;
  private waiting: { kind: 'inter' | 'reward'; done: (shown: boolean) => void } | null = null;

  private present(kind: 'inter' | 'reward'): Promise<boolean> {
    this.showing = true; this.onAdOpen(); this.emit();
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (shown: boolean) => {
        if (settled) return; settled = true; clearTimeout(guard);
        this.waiting = null; this.showing = false; this.onAdClose(); this.emit(); resolve(shown);
      };
      // never leave the game locked behind an ad that did not report back
      const guard = window.setTimeout(() => done(true), 120000);
      this.waiting = { kind, done };
      if (this.mode === 'mock') { mockAd(kind, () => { if (kind === 'reward') this.earned = true; done(true); }); return; }
      const A = this.admob!.AdMob;
      const p = kind === 'inter' ? A.showInterstitial() : A.showRewardVideoAd().then(() => { this.earned = true; });
      p.catch(() => done(false));
    });
  }

  private fail(where: string, e: unknown) {
    const msg = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e);
    console.warn('[ads] ' + where, e);
    this.lastError = `${where}: ${msg}`.slice(0, 160);
  }

  private closed(kind: 'inter' | 'reward') { if (this.waiting?.kind === kind) this.waiting.done(true); }

  /** keep one ad of each kind loaded; failures retry after a minute (no network, no fill) */
  private preload() {
    // the stand-in ads are always ready
    if (this.mode === 'mock') { this.interReady = this.rewardReady = true; return; }
    if (this.mode !== 'native' || !this.ready || !this.admob) return;
    const A = this.admob.AdMob;
    const fail = (e: unknown) => {
      this.fail('load', e); this.status = 'retry in 1 min';
      clearTimeout(this.retryTimer); this.retryTimer = window.setTimeout(() => this.preload(), 60000);
    };
    if (!this.interReady && !this.loadingInter && !adsRemoved()) {
      this.loadingInter = true;
      A.prepareInterstitial({ adId: ADMOB_UNITS.interstitial, isTesting: SAMPLE_UNITS, immersiveMode: true })
        .then(() => { this.interReady = true; this.status = 'ready'; }, fail).finally(() => { this.loadingInter = false; this.emit(); });
    }
    if (!this.rewardReady && !this.loadingReward) {
      this.loadingReward = true;
      A.prepareRewardVideoAd({ adId: ADMOB_UNITS.rewarded, isTesting: SAMPLE_UNITS, immersiveMode: true })
        .then(() => { this.rewardReady = true; this.status = 'ready'; }, fail).finally(() => { this.loadingReward = false; this.emit(); });
    }
  }
}

/** the stand-in ad of the test builds: a full-screen card with a countdown and a close button */
function mockAd(kind: 'inter' | 'reward', close: () => void) {
  const secs = kind === 'reward' ? 3 : 2;
  const el = document.createElement('div');
  el.className = 'mock-ad';
  el.innerHTML = `<div><b>TEST AD</b><span>${kind === 'reward' ? 'Rewarded' : 'Interstitial'} · AdMob</span><button disabled>${secs}</button></div>`;
  document.body.appendChild(el);
  const btn = el.querySelector('button')!;
  let left = secs;
  const tick = window.setInterval(() => {
    left--;
    if (left > 0) { btn.textContent = String(left); return; }
    clearInterval(tick); btn.disabled = false; btn.textContent = '✕';
  }, 1000);
  btn.addEventListener('click', () => { el.remove(); close(); });
}

export const ads = new Ads();
