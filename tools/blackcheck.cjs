// node tools/blackcheck.cjs — pause, raise graphics in Settings, check whether the game view behind the menu
// goes black (reads the canvas right after the next animation frames)
const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await (await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 })).newPage();
  await p.goto('http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 120000 });
  await p.evaluate(() => window.__app.updateSettings({ quality: 'low', ...{ resolutionScale: 0.8, shadows: true, postFx: false }, adaptiveRes: false }));
  await p.tap('.tap-start'); await p.waitForFunction(() => window.__app.menus.current === 'menu', null, { timeout: 60000 });
  await p.evaluate(() => window.__app.startGame('touge', 's15'));
  await p.waitForFunction(() => window.__app.mode === 'game', null, { timeout: 200000 });
  await p.waitForTimeout(1500);
  // brightness of the 3D canvas (drawn into a 2D canvas right after a frame)
  // brightness of what is on screen (screenshot), over the right half (the 3D view; menus are on the left)
  const sharp = require('sharp');
  const lum = async (name) => { const buf = await p.screenshot({ path: `/tmp/claude-0/e2e2/bc-${name}.png` }); const { data, info } = await sharp(buf).extract({ left: 520, top: 40, width: 320, height: 280 }).raw().toBuffer({ resolveWithObject: true }); let s = 0; for (let i = 0; i < data.length; i += info.channels) s += data[i] + data[i + 1] + data[i + 2]; return +(s / (data.length / info.channels) / 3).toFixed(1); };
  console.log('driving, brightness', await lum('drive'));
  await p.tap('#hud [aria-label=Pause]'); await p.waitForTimeout(600);
  console.log('paused, brightness', await lum('pause'));
  await p.tap('#pause [data-a=settings]'); await p.waitForTimeout(500);
  await p.tap('#settings [data-k=graphics]'); await p.waitForTimeout(500);
  console.log('settings open (before change), brightness', await lum('settings'));
  await p.tap('#settings [data-seg=quality][data-v=high]'); await p.waitForTimeout(2500);
  console.log('after raising graphics in settings, brightness', await lum('after'));
  await p.tap('#settings .back'); await p.waitForTimeout(800);
  console.log('back in pause menu, brightness', await lum('back'));
  await p.screenshot({ path: '/tmp/claude-0/e2e2/black-settings.png' });
  await b.close();
})();
