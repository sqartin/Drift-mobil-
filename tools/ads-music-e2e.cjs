// Ads and music, end to end on the dev server (stand-in ads, ?ads=mock is the default there):
// node tools/ads-music-e2e.cjs [outdir] [w] [h] [lang]
// store: free yen for an ad (paid once, count goes down); results: "watch an ad" adds the run money once;
// leaving the results after enough runs shows an interstitial, never with Remove ads; settings: menu / driving
// music, listen to a track; a run starts its driving music with the "now playing" line.
const { chromium } = require('playwright');
(async () => {
  const [out = 'ads-shots', w = 915, h = 412, lang = 'tr'] = process.argv.slice(2);
  require('fs').mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [], fail = (m) => { console.log('FAIL', m); errors.push(m); };
  const p = await b.newPage({ viewport: { width: +w, height: +h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  await p.addInitScript((lang) => {
    const s = JSON.parse(localStorage.getItem('touge-drift-settings-v3') || '{}');
    Object.assign(s, { language: lang, quality: 'perf', car: 's13', gfxVersion: 2, map: 'lot' });
    localStorage.setItem('touge-drift-settings-v3', JSON.stringify(s));
    if (!localStorage.getItem('kaze-profile-v1')) localStorage.setItem('kaze-profile-v1', JSON.stringify({ tutorialDone: true, money: 5000 }));
  }, lang);
  await p.goto('http://localhost:5173/');
  await p.waitForSelector('.tap-start', { timeout: 120000 });
  await p.tap('.tap-start'); await p.waitForTimeout(2500);
  const money = () => p.evaluate(() => window.__app.profile().money);
  const waitFor = async (fn, ms, label) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await p.evaluate(fn)) return true; await p.waitForTimeout(250); } fail('timeout: ' + label); return false; };
  const closeAd = async () => {
    if (!(await p.$('.mock-ad'))) { fail('no ad on screen'); return; }
    await p.waitForSelector('.mock-ad button:not([disabled])', { timeout: 6000 });
    await p.tap('.mock-ad button'); await p.waitForTimeout(400);
  };

  // menu music
  await waitFor(() => window.__app.audio.musicTrack === 'kaze', 30000, 'menu theme');
  console.log('menu music', await p.evaluate(() => window.__app.audio.musicTrack));

  // store: free yen
  await p.tap('#menu nav button[data-go=store]'); await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/a1-store-free.png` });
  const m0 = await money();
  await p.tap('#store [data-m=freeyen]'); await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/a2-mock-ad.png` });
  const silentDuringAd = await p.evaluate(() => window.__app.audio.context?.state);
  await closeAd();
  const m1 = await money();
  console.log('free yen', m0, '->', m1, '| audio during ad:', silentDuringAd, '| card:', await p.textContent('#store .shop-card.free .d'));
  if (m1 - m0 !== 5000) fail('free yen paid ' + (m1 - m0));
  await p.tap('#store .back'); await p.waitForTimeout(400);

  // results: double the run money
  await p.evaluate(() => {
    const rw = { xp: 300, money: 4200, premiumBonus: 0, levelUps: 0, newLevel: 1, missions: [], achievements: [], daily: [], weeklyTiers: [], record: false };
    window.__app.menus.showResults({ score: 50400, best: 12000, maxAngle: 48, distance: 900, time: 95 }, false, rw);
  });
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/a3-results-ad.png` });
  const r0 = await money();
  await p.tap('#results [data-m=double]'); await p.waitForTimeout(400);
  await closeAd();
  const r1 = await money();
  console.log('double', r0, '->', r1, '|', await p.textContent('#results [data-m=addouble]'));
  if (r1 - r0 < 4200) fail('double paid ' + (r1 - r0));
  if (await p.$('#results [data-m=double]')) fail('double offered twice');
  await p.screenshot({ path: `${out}/a4-results-doubled.png` });

  // interstitial when leaving the results, once enough runs were driven
  await p.evaluate(() => { const a = window.__app; a.profile().stats.runs = 10; a.ads.lastShown = 0; for (let i = 0; i < 3; i++) a.ads.noteRun(90); });
  await p.tap('#results [data-a=menu]'); await p.waitForTimeout(500);
  const inter = !!(await p.$('.mock-ad'));
  console.log('interstitial on leaving results:', inter);
  if (!inter) fail('no interstitial'); else await closeAd();
  await p.waitForTimeout(300);
  if ((await p.evaluate(() => window.__app.menus.current)) !== 'menu') fail('not back in the menu after the ad');
  // right after: none
  await p.evaluate(() => { window.__app.menus.showResults({ score: 0, best: 0, maxAngle: 0, distance: 0, time: 10 }, false); for (let i = 0; i < 3; i++) window.__app.ads.noteRun(90); });
  await p.waitForTimeout(300);
  await p.tap('#results [data-a=menu]'); await p.waitForTimeout(500);
  if (await p.$('.mock-ad')) { fail('interstitial again right after one'); await closeAd(); }
  // with Remove ads: never
  await p.evaluate(() => { const a = window.__app; a.profile().iap.noAds = true; a.ads.lastShown = 0; for (let i = 0; i < 6; i++) a.ads.noteRun(90); a.menus.showResults({ score: 0, best: 0, maxAngle: 0, distance: 0, time: 10 }, false); });
  await p.waitForTimeout(300);
  await p.tap('#results [data-a=menu]'); await p.waitForTimeout(500);
  if (await p.$('.mock-ad')) { fail('interstitial with Remove ads'); await closeAd(); }
  await p.evaluate(() => { window.__app.profile().iap.noAds = false; });

  // settings: soundtrack
  await p.tap('#menu nav button[data-go=settings]'); await p.waitForTimeout(400);
  await p.tap('#settings .cats button[data-k=audio]'); await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelector('#settings .tracks')?.scrollIntoView());
  await p.screenshot({ path: `${out}/a5-settings-music.png` });
  await p.tap('#settings [data-listen=rush]');
  await waitFor(() => window.__app.audio.musicTrack === 'rush', 60000, 'preview rush');
  await p.tap('#settings [data-seg=musicMenu][data-v=garage]'); await p.waitForTimeout(300);
  await p.tap('#settings .back');
  await waitFor(() => window.__app.audio.musicTrack === 'garage', 60000, 'menu music garage');
  console.log('menu music now', await p.evaluate(() => window.__app.audio.musicTrack));

  // a run: the driving music and its name
  await p.evaluate(() => window.__app.startGame('lot', 's13'));
  await waitFor(() => window.__app.mode === 'game', 120000, 'run started');
  await waitFor(() => ['rush', 'wangan', 'phonk'].includes(window.__app.audio.musicTrack), 60000, 'driving music');
  await p.waitForTimeout(300);
  const np = await p.evaluate(() => document.querySelector('.nowplaying')?.textContent);
  console.log('driving music', await p.evaluate(() => window.__app.audio.musicTrack), '| now playing:', np);
  if (!np) fail('no now-playing line');
  await p.screenshot({ path: `${out}/a6-drive-nowplaying.png` });
  await p.evaluate(() => window.__app.setPaused(true)); await p.waitForTimeout(400);
  await p.evaluate(() => window.__app.setPaused(false));
  await p.evaluate(() => window.__app.endRun()); await p.waitForTimeout(800);
  await waitFor(() => window.__app.audio.musicTrack === 'garage', 30000, 'menu music after the run');

  console.log(errors.length ? `${errors.length} ERRORS:\n` + errors.join('\n') : 'OK - no errors');
  await b.close();
  process.exit(errors.length ? 1 : 0);
})();
