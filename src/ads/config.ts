// AdMob ad units and the rules for when the game shows an ad.
//
// Two builds from the same code (tools/release.sh):
//  - live (default): KAZE Drift's own AdMob units. The app id is in android/app/build.gradle (admobAppId).
//  - test ads: VITE_ADS_TEST=1 (and gradle -PadsTest=true for the app id): Google's sample units, which only ever
//    serve "Test Ad" - safe to click, for testing on your own phone. PLAY_CONSOLE.md 4b.
const LIVE_UNITS = {
  /** full-screen ad between runs (Interstitial) */
  interstitial: 'ca-app-pub-9973251724023580/8786180218',
  /** "watch an ad for a reward" (Rewarded) */
  rewarded: 'ca-app-pub-9973251724023580/1119443181',
};
const TEST_UNITS = {
  interstitial: 'ca-app-pub-3940256099942544/1033173712',
  rewarded: 'ca-app-pub-3940256099942544/5224354917',
};
export const ADMOB_UNITS = import.meta.env.VITE_ADS_TEST === '1' ? TEST_UNITS : LIVE_UNITS;
/** Google's sample publisher: these units only ever serve test ads */
export const SAMPLE_UNITS = ADMOB_UNITS.interstitial.startsWith('ca-app-pub-3940256099942544/');

/** Interstitials are shown only at a natural break (leaving the results screen), never while driving, never to a
 *  player with Premium or Remove ads, and not too often. */
export const AD_RULES = {
  /** no ad until the player has finished this many runs (the first sessions are ad-free) */
  firstRuns: 3,
  /** at most one ad every this many finished runs */
  everyRuns: 3,
  /** and at least this many seconds between two ads (a rewarded ad counts too) */
  minGapSec: 180,
  /** runs shorter than this (a restart, a quick look at a course) do not count */
  minRunSec: 40,
};
