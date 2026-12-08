// Text overlays for the vertical promo video: transparent 1080x1920 PNGs in the game's look
// (ink, bone, signal red; Barlow Condensed + JetBrains Mono from site/assets/fonts):
//   node tools/reel-cards.cjs <lang tr|en> [outdir=release/reel/cards-<lang>]
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const T = {
  tr: {
    hook: ['Telefonda', 'gerçek drift.'], hookSub: 'Bu bir mobil oyun.',
    caps: { touge: 'Japon dağ yolları', night: 'Gece koşusu', rally: 'Çakıl ralisi', race: 'Yarış', tandem: 'Tandem drift', garage: 'Garaj ve parçalar', cine: 'Saniyede 240 fizik adımı' },
    end: ['Japon dağlarında', 'drift at.'], btn: 'Google Play\'den indir', endSub: 'Android · Ücretsiz',
  },
  en: {
    hook: ['Real drifting', 'on your phone.'], hookSub: 'Yes, this is a mobile game.',
    caps: { touge: 'Japanese mountain passes', night: 'The night run', rally: 'Gravel rally', race: 'Race', tandem: 'Tandem drift', garage: 'Garage and parts', cine: '240 physics steps a second' },
    end: ['Drift the', 'mountain roads.'], btn: 'Get it on Google Play', endSub: 'Android · Free',
  },
};
(async () => {
  const lang = process.argv[2] || 'tr', t = T[lang];
  const out = process.argv[3] || `release/reel/cards-${lang}`;
  fs.mkdirSync(out, { recursive: true });
  const fonts = path.resolve('site/assets/fonts'), icon = path.resolve('site/assets/img/icon-192.png');
  const css = `
  @font-face{font-family:B;font-style:italic;font-weight:800 900;src:url(file://${fonts}/barlow-condensed-latin-800-italic.woff2)}
  @font-face{font-family:B;font-style:italic;font-weight:800 900;src:url(file://${fonts}/barlow-condensed-latin-ext-800-italic.woff2);unicode-range:U+0100-02BA}
  @font-face{font-family:B;font-style:italic;font-weight:600 749;src:url(file://${fonts}/barlow-condensed-latin-700-italic.woff2)}
  @font-face{font-family:B;font-style:italic;font-weight:600 749;src:url(file://${fonts}/barlow-condensed-latin-ext-700-italic.woff2);unicode-range:U+0100-02BA}
  @font-face{font-family:M;src:url(file://${fonts}/jetbrains-mono-latin-400-normal.woff2)}
  @font-face{font-family:M;src:url(file://${fonts}/jetbrains-mono-latin-ext-400-normal.woff2);unicode-range:U+0100-02BA}
  html,body{margin:0;width:1080px;height:1920px;background:transparent;overflow:hidden}
  body{position:relative;color:#ecebe6;font-family:B}
  .shade{position:absolute;inset:0}
  .hook{position:absolute;left:80px;right:80px;top:300px}
  .hook h1{margin:0;font:italic 900 150px/0.9 B;letter-spacing:-1px;text-shadow:0 6px 40px rgba(0,0,0,.55)}
  .hook h1 span{display:block}
  .hook h1 span:last-child{border-bottom:14px solid #ff2238;width:max-content;padding-bottom:14px}
  .hook p{margin:36px 0 0;font:400 40px/1.2 M;color:#ecebe6;opacity:.9;text-shadow:0 2px 16px rgba(0,0,0,.8)}
  .cap{position:absolute;left:80px;bottom:330px;display:flex;flex-direction:column;align-items:flex-start;gap:18px}
  .cap b{display:block;font:italic 800 104px/0.95 B;text-shadow:0 4px 30px rgba(0,0,0,.6);max-width:920px}
  .cap i{display:block;width:150px;height:12px;background:#ff2238}
  .end{position:absolute;inset:0;background:#08090b;display:flex;flex-direction:column;justify-content:center;padding:0 90px}
  .end img{width:200px;height:200px;border-radius:44px;box-shadow:0 0 0 3px rgba(236,234,228,.18)}
  .end .wm{margin-top:70px;font:italic 900 300px/0.8 B;letter-spacing:-3px;border-bottom:20px solid #ff2238;width:max-content;padding-bottom:22px}
  .end .dr{font:400 64px/1 M;letter-spacing:.6em;margin-top:34px}
  .end h2{margin:110px 0 0;font:italic 800 112px/0.95 B}
  .end .btn{margin-top:56px;display:inline-flex;align-items:center;gap:26px;background:#ecebe6;color:#08090b;border-radius:26px;padding:30px 48px 30px 38px;width:max-content;font:italic 800 66px/1 B}
  .end .btn svg{width:54px;height:54px}
  .end p{margin:34px 0 0;font:400 38px/1 M;color:rgba(236,234,228,.66)}
  .logo{position:absolute;right:70px;top:150px;display:flex;align-items:center;gap:18px;font:italic 900 64px/1 B;text-shadow:0 2px 20px rgba(0,0,0,.6)}
  .logo img{width:72px;height:72px;border-radius:16px}`;
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
  const render = async (name, html) => {
    const f = path.resolve(out, '_card.html');
    fs.writeFileSync(f, `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${html}</body></html>`);
    await p.goto('file://' + f);
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(150);
    await p.screenshot({ path: `${out}/${name}.png`, omitBackground: true });
    console.log(name);
  };
  await render('hook', `<div class="shade" style="background:linear-gradient(180deg,rgba(8,9,11,.75) 0%,rgba(8,9,11,0) 45%)"></div><div class="hook"><h1><span>${t.hook[0]}</span><span>${t.hook[1]}</span></h1><p>${t.hookSub}</p></div>`);
  for (const [k, v] of Object.entries(t.caps)) await render('cap-' + k, `<div class="shade" style="background:linear-gradient(0deg,rgba(8,9,11,.7) 0%,rgba(8,9,11,0) 38%)"></div><div class="cap"><i></i><b>${v}</b></div>`);
  await render('logo', `<div class="logo"><img src="file://${icon}">KAZE</div>`);
  await render('end', `<div class="end"><img src="file://${icon}"><div class="wm">KAZE</div><div class="dr">DRIFT</div><h2>${t.end[0]}<br>${t.end[1]}</h2><div class="btn"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M5 3.2v17.6c0 .8.9 1.3 1.6.9l14.8-8.8c.7-.4.7-1.4 0-1.8L6.6 2.3C5.9 1.9 5 2.4 5 3.2z"/></svg>${t.btn}</div><p>${t.endSub}</p></div>`);
  fs.unlinkSync(path.resolve(out, '_card.html'));
  await b.close();
})();
