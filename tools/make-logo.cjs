// Generates the KAZE logo (wordmark + app icon) as plain SVG files; the letters are polygons, no font needed.
// node tools/make-logo.cjs src/ui/brand   (then: node tools/make-icons.mjs && node tools/android-icons.mjs)
const fs = require('fs');
const P = (pts) => 'M' + pts.map((p) => p.join(' ')).join('L') + 'Z';
const K = [P([[0, 0], [27, 0], [27, 100], [0, 100]]), P([[27, 44], [62, 0], [96, 0], [46, 62]]), P([[40, 52], [61, 35], [99, 100], [66, 100]])];
const A = [P([[36, 0], [64, 0], [100, 100], [71, 100], [50, 36], [29, 100], [0, 100]])];
const Abar = P([[37, 64], [60, 64], [65, 80], [32, 80]]);
const Z = [P([[0, 0], [84, 0], [84, 23], [38, 77], [84, 77], [84, 100], [0, 100], [0, 77], [46, 23], [0, 23]])];
const E = [P([[0, 0], [76, 0], [76, 23], [0, 23]]), P([[0, 38.5], [62, 38.5], [62, 61.5], [0, 61.5]]), P([[0, 77], [76, 77], [76, 100], [0, 100]])];
const X = { K: 0, A: 104, Z: 214, E: 310 };
const g = (paths, x) => `<g transform="translate(${x} 0)">${paths.map((d) => `<path d="${d}"/>`).join('')}</g>`;
const dl = {
  D: 'M0 0H11Q20 0 20 10T11 20H0ZM5 5V15H10.5Q14.5 15 14.5 10T10.5 5Z',
  R: 'M0 0H12Q19 0 19 6.5Q19 11.5 14.5 12.6L20 20H13.8L9 13H5V20H0ZM5 4.6V8.6H11.5Q13.8 8.6 13.8 6.6T11.5 4.6Z',
  I: 'M0 0H5V20H0Z', F: 'M0 0H17V4.8H5V8.4H15V13H5V20H0Z', T: 'M0 0H19V4.8H12V20H7V4.8H0Z',
};
function drift(x, y, gap) {
  let s = '', cx = x;
  for (const c of 'DRIFT') { s += `<path transform="translate(${cx} ${y})" fill-rule="evenodd" d="${dl[c]}"/>`; cx += (c === 'I' ? 5 : c === 'F' ? 17 : c === 'T' ? 19 : 20) + gap; }
  return s;
}
const BONE = '#ecebe6', RED = '#ff2238';
const wordmark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-94 -8 534 172" role="img" aria-label="KAZE Drift">
<defs><linearGradient id="kz-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d4d2c9"/></linearGradient></defs>
<g transform="skewX(-14)">
<g fill="${BONE}"><path d="M-44 8H-12V17H-49Z" opacity=".9"/><path d="M-70 45.5H-21V54.5H-74Z" opacity=".55"/><path d="M-40 83H-30V92H-45Z" opacity=".3"/></g>
<g fill="url(#kz-g)">${g(K, X.K)}${g(A, X.A)}${g(Z, X.Z)}${g(E, X.E)}</g>
<path transform="translate(${X.A} 0)" d="${Abar}" fill="${RED}"/><path d="M396 77H412V100H396Z" fill="${RED}"/>
</g>
<path d="M-70 127C60 107 250 107 436 117C250 115 70 120 -70 127Z" fill="${RED}"/>
<g fill="${BONE}">${drift(243, 133, 14)}</g>
</svg>`;
const icon = (bg, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
${bg ? `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#191c22"/><stop offset="1" stop-color="#08090b"/></linearGradient></defs><rect width="512" height="512" fill="url(#bg)"/>` : ''}
<g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
<circle cx="330" cy="212" r="118" fill="${RED}"/>
<g transform="translate(150 132) skewX(-14) scale(2.25)" fill="${BONE}">${K.map((d) => `<path d="${d}"/>`).join('')}<path d="M-36 8H-10V17H-40Z" opacity=".9"/><path d="M-52 45.5H-14V54.5H-56Z" opacity=".55"/><path d="M-30 83H-16V92H-34Z" opacity=".3"/></g>
<path d="M52 418C170 384 340 384 468 402C340 398 180 404 52 418Z" fill="${BONE}"/>
</g></svg>`;
const out = process.argv[2] || __dirname + '/../src/ui/brand';
fs.writeFileSync(out + '/logo.svg', wordmark);
fs.writeFileSync(out + '/icon.svg', icon(true));
fs.writeFileSync(out + '/icon-foreground.svg', icon(false, 0.6));
console.log(wordmark.length, 'bytes');
