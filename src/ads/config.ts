// AdMob ad units and the rules for when the game shows an ad.
//
// The ids below are Google's own sample units: they always show TEST ads and pay nothing. Before the game goes
// live, create the app and two ad units in AdMob (apps.admob.com) and put your ids here, and the app id in
// android/app/build.gradle (manifestPlaceholders admobAppId). See PLAY_CONSOLE.md, "Reklamlar (AdMob)".
export const ADMOB_UNITS = {
  /** full-screen ad between runs (Interstitial) */
  interstitial: 'ca-app-pub-3940256099942544/1033173712',
  /** "watch an ad for a reward" (Rewarded) */
  rewarded: 'ca-app-pub-3940256099942544/5224354917',
};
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
