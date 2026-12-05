// node tools/menushot.cjs outdir [lang]  -> main menu + settings at several phone sizes (and Android text zoom)
const { chromium } = require('playwright');
(async () => {
  const [out, lang = ''] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [w, hgt, zoom] of [[915, 412, 1], [740, 360, 1], [800, 360, 1.3], [640, 320, 1]]) {
    const p = await b.newPage({ viewport: { width: w, height: hgt }, hasTouch: true, isMobile: true });
    p.on('pageerror', (e) => console.log('pageerror:', e.message));
    await p.addInitScript((l) => { if (l) { const s = JSON.parse(localStorage.getItem('touge-drift-settings-v3') || '{}'); s.language = l; localStorage.setItem('touge-drift-settings-v3', JSON.stringify(s)); } }, lang);
    await p.goto('http://localhost:5173/');
    if (zoom !== 1) await p.addStyleTag({ content: `html{font-size:${zoom * 100}%} body{zoom:${zoom}}` });
    await p.waitForSelector('.tap-start', { timeout: 60000 }); await p.tap('.tap-start'); await p.waitForTimeout(1500);
    const tag = `${w}x${hgt}${zoom !== 1 ? 'z' + zoom : ''}`;
    await p.screenshot({ path: `${out}/menu-${tag}.png` });
    const r = await p.evaluate(() => { const e = document.querySelector('#menu nav button[data-go=settings]').getBoundingClientRect(); return [Math.round(e.top), Math.round(e.bottom), innerHeight]; });
    console.log(tag, 'settings btn top/bottom/viewport', r.join(' '));
    await p.tap('#menu nav button[data-go=settings]'); await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/settings-${tag}.png` });
    await p.close();
  }
  await b.close();
})();
