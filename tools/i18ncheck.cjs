// node tools/i18ncheck.cjs [outdir] -> walks every menu screen and a short run in Turkish, prints English
// strings that were shown without a Turkish translation (window.__i18nMissing) and saves screenshots
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2];
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true });
  p.on('pageerror', (e) => console.log('pageerror:', e.message));
  await p.addInitScript(() => { const s = JSON.parse(localStorage.getItem('touge-drift-settings-v3') || '{}'); s.language = 'tr'; localStorage.setItem('touge-drift-settings-v3', JSON.stringify(s)); });
  await p.goto('http://localhost:5173/');
  await p.waitForSelector('.tap-start', { timeout: 60000 }); await p.tap('.tap-start'); await p.waitForTimeout(1200);
  const shot = async (n) => { if (out) await p.screenshot({ path: `${out}/${n}.png` }); };
  const tap = async (sel, w = 300) => { await p.tap(sel); await p.waitForTimeout(w); };
  await tap('#menu nav button[data-go=events]');
  for (const k of ['daily', 'medals', 'weekly', 'missions', 'ach', 'records']) { await tap(`#events .cats button[data-k=${k}]`); await shot('ev-' + k); }
  await tap('#events .back');
  await tap('#menu nav button[data-go=store]', 600); await shot('store'); await tap('#store .back');
  await tap('#menu nav button[data-go=online]', 600); await shot('online'); await tap('#online .back');
  await tap('#menu nav button[data-go=cars]', 1200); await shot('cars'); await tap('#cars .back', 500);
  await tap('#menu nav button[data-go=garage]', 1200);
  for (const k of ['paint', 'wheels', 'tune', 'specs']) { await tap(`#garage .tabs button[data-t=${k}]`); await shot('gar-' + k); }
  await tap('#garage [data-m=done]', 500);
  await tap('#menu nav button[data-go=settings]');
  for (const k of ['controls', 'camera', 'graphics', 'audio', 'gameplay', 'credits']) { await tap(`#settings .cats button[data-k=${k}]`); await shot('set-' + k); }
  await tap('#settings .back');
  await tap('#menu nav button.primary', 800);
  for (const m of ['challenge', 'tandem', 'race', 'battle', 'free']) {
    await tap(`#modes [data-mode=${m}]`);
    if (m === 'race' || m === 'battle') for (const d of ['easy', 'medium', 'oni', 'hard']) await tap(`#modes [data-d=${d}]`, 150);
    await shot('modes-' + m);
    await tap('#modes [data-m=next]', 500); await shot('maps-' + m);
    if (m !== 'free') await tap('#maps [data-m=mode]', 500);
  }
  await tap('#maps [data-m=go]', 500);
  await p.waitForFunction(() => document.querySelector('#hud')?.classList.contains('active') || document.querySelector('.tutorial'), null, { timeout: 90000 }).catch(() => {});
  await p.waitForTimeout(4000); await shot('run');
  await p.keyboard.down('w'); await p.waitForTimeout(2500); await p.keyboard.down('a'); await p.keyboard.down(' '); await p.waitForTimeout(1500); await p.keyboard.up(' '); await p.waitForTimeout(2500); await p.keyboard.up('a'); await p.keyboard.up('w');
  await shot('run2');
  await p.keyboard.press('Escape'); await p.waitForTimeout(600); await shot('pause');
  await p.tap('#pause [data-a=quit]').catch(() => {}); await p.waitForTimeout(1500); await shot('results');
  const miss = await p.evaluate(() => [...window.__i18nMissing]);
  console.log('missing', miss.length); for (const m of miss) console.log('  ', JSON.stringify(m));
  await b.close();
})();
