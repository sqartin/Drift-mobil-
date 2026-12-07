// Google Play store listing images from the running game (dev server on :5173):
//   node tools/store-listing.cjs [outdir=release/play-listing] [lang=tr]
// feature graphic 1024x500, phone screenshots 1920x1080 (Play: 16:9, sides 320-3840 px, at most 2:1).
const { chromium } = require('playwright');
(async () => {
  const [out = 'release/play-listing', lang = 'tr'] = process.argv.slice(2);
  require('fs').mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const open = async (w, h, dpr, settings = {}) => {
    const p = await b.newPage({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: dpr });
    await p.addInitScript(([lang, extra]) => {
      const s = JSON.parse(localStorage.getItem('touge-drift-settings-v3') || '{}');
      Object.assign(s, { language: lang, quality: 'high', car: 's15', gfxVersion: 2, adaptiveRes: false }, extra);
      localStorage.setItem('touge-drift-settings-v3', JSON.stringify(s));
      localStorage.setItem('kaze-profile-v1', JSON.stringify({ tutorialDone: true, money: 248000, xp: 52000, level: 6, owned: ['ae86', 's13', 's15', 'fd', 'r34'] }));
    }, [lang, settings]);
    await p.goto('http://localhost:5173/');
    await p.waitForSelector('.tap-start', { timeout: 180000 });
    await p.tap('.tap-start'); await p.waitForTimeout(2500);
    await p.evaluate(() => window.__app.menus.clearToasts());
    return p;
  };
  // feature graphic: the showroom car, the logo, one line
  let p = await open(1024, 500, 1);
  await p.addStyleTag({ content: `#menu .side nav, #menu .tag, #menu .pchip, #menu .langpick, #menu .carline, #menu .stamp, .toast { display: none !important; }
    #menu .side { justify-content: center !important; } #menu .logo .mark { height: 150px !important; }
    #menu .side::after { content: 'TOUGE DRIFT'; font-family: 'JetBrains Mono'; font-weight: 600; letter-spacing: .5em; color: #ecebe6; opacity: .7; font-size: 15px; margin-top: 14px; }` });
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${out}/feature-graphic-1024x500.png` });
  await p.close();
  // screenshots
  p = await open(960, 540, 2);
  const shot = async (n) => { await p.evaluate(() => window.__app.menus.clearToasts()); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/${n}.png` }); };
  await shot('1-menu');
  await p.tap('#menu nav button.primary'); await p.waitForTimeout(800); await shot('2-modes');
  await p.evaluate(() => window.__app.menus.show('garage')); await p.waitForTimeout(2000); await shot('3-garage');
  await p.evaluate(() => window.__app.menus.show('store')); await p.waitForTimeout(800);
  await p.addStyleTag({ content: '#store [data-m=note] { visibility: hidden; }' });
  await shot('4-store');
  await p.evaluate(() => window.__app.startGame('touge', 's15'));
  await p.waitForFunction(() => window.__app.mode === 'game' && window.__app.game && window.__app.game.countdown <= 0, null, { timeout: 180000 });
  // up to the first corner, then a handbrake entry; the picture is taken in the slide
  await p.keyboard.down('w');
  await p.waitForFunction(() => Math.abs(window.__app.game.vehicle.speed) * 3.6 > 60, null, { timeout: 60000 }).catch(() => {});
  await p.keyboard.down('d'); await p.keyboard.down('Space'); await p.waitForTimeout(350); await p.keyboard.up('Space'); await p.waitForTimeout(700);
  await shot('5-drive');
  await p.keyboard.up('d'); await p.keyboard.up('w');
  await b.close();
})();
