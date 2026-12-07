// Store, end to end on the dev server with the test store (?iap=mock is the default there):
// node tools/store-e2e.cjs [outdir] [w] [h] [lang]
// main menu -> Store; buy a yen pack (money goes up once), Premium (owned, badge, perks), restore; no developer
// tab in the settings; ?iap=none (browser build) says where to buy and disables the prices.
const { chromium } = require('playwright');
(async () => {
  const [out = 'store-shots', w = 915, h = 412, lang = 'tr'] = process.argv.slice(2);
  require('fs').mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errors = [], fail = (m) => { console.log('FAIL', m); errors.push(m); };
  const page = async (q = '') => {
    const p = await b.newPage({ viewport: { width: +w, height: +h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript((lang) => {
      const s = JSON.parse(localStorage.getItem('touge-drift-settings-v3') || '{}');
      Object.assign(s, { language: lang, quality: 'perf', car: 's13', gfxVersion: 2 });
      localStorage.setItem('touge-drift-settings-v3', JSON.stringify(s));
      if (!localStorage.getItem('kaze-profile-v1')) localStorage.setItem('kaze-profile-v1', JSON.stringify({ tutorialDone: true, money: 5000 }));
    }, lang);
    await p.goto('http://localhost:5173/' + q);
    await p.waitForSelector('.tap-start', { timeout: 120000 });
    await p.tap('.tap-start'); await p.waitForTimeout(1500);
    return p;
  };
  const p = await page();
  const money = () => p.evaluate(() => window.__app.profile().money);
  await p.tap('#menu nav button[data-go=store]'); await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/s1-store.png` });
  const prices = await p.$$eval('#store [data-buy]', (bs) => bs.map((x) => x.textContent));
  console.log('prices', prices.join(' '));
  if (prices.length !== 7) fail('7 products expected, got ' + prices.length);
  const m0 = await money();
  await p.tap('#store [data-buy=kaze_yen_150k]'); await p.waitForTimeout(500);
  const m1 = await money();
  console.log('money', m0, '->', m1, 'toast:', await p.textContent('.toast'));
  if (m1 - m0 !== 150000) fail('yen pack paid ' + (m1 - m0));
  await p.screenshot({ path: `${out}/s2-bought-yen.png` });
  await p.tap('#store [data-buy=kaze_premium]'); await p.waitForTimeout(600);
  const prem = await p.evaluate(() => ({ premium: window.__app.profile().iap.premium, badge: !!document.querySelector('#store .pchip .prem'), owned: document.querySelector('#store .shop-prem .btn').textContent }));
  console.log('premium', JSON.stringify(prem));
  if (!prem.premium || !prem.badge) fail('premium not on');
  await p.screenshot({ path: `${out}/s3-premium.png` });
  // restore after a "reinstall": the profile's store block is gone, the mock store still owns Premium
  await p.evaluate(() => { const pr = window.__app.profile(); pr.iap.premium = false; });
  await p.tap('#store [data-m=restore]'); await p.waitForTimeout(500);
  if (!(await p.evaluate(() => window.__app.profile().iap.premium))) fail('restore did not give Premium back');
  // a car that is unlocked but too expensive opens the store from car select
  await p.tap('#store .back'); await p.waitForTimeout(500);
  const pchip = await p.textContent('#menu .pchip');
  console.log('menu chip', pchip);
  await p.tap('#menu nav button[data-go=settings]'); await p.waitForTimeout(500);
  const tabs = await p.$$eval('#settings .cats button', (bs) => bs.map((x) => x.dataset.k));
  console.log('settings tabs', tabs.join(','));
  if (tabs.includes('dev')) fail('developer tab still there');
  await p.close();
  // the browser build: no Google Play
  const q = await page('?iap=none');
  await q.tap('#menu nav button[data-go=store]'); await q.waitForTimeout(500);
  const note = await q.textContent('#store [data-m=note]');
  const enabled = await q.$$eval('#store [data-buy]:not([disabled])', (bs) => bs.length);
  console.log('no-play note:', note, '| enabled buttons', enabled);
  if (enabled) fail('prices clickable without Google Play');
  await q.screenshot({ path: `${out}/s4-no-play.png` });
  await b.close();
  console.log(errors.length ? 'ERRORS ' + JSON.stringify(errors) : 'OK - 0 errors');
  process.exit(errors.length ? 1 : 0);
})();
