import sharp from 'sharp';
const svg = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 512 512">
<rect width="512" height="512" fill="#08090b"/>
<path d="M60 380 C 180 380, 200 150, 330 150 S 470 250, 470 250" stroke="#ecebe6" stroke-width="26" fill="none" stroke-linecap="round"/>
<path d="M60 380 C 180 380, 200 150, 330 150 S 470 250, 470 250" stroke="#08090b" stroke-width="4" fill="none" stroke-dasharray="18 18"/>
<text x="256" y="300" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-style="italic" font-size="170" fill="#ff2238" text-anchor="middle">K</text>
</svg>`;
for (const s of [192, 512]) await sharp(Buffer.from(svg(s))).png().toFile(`public/icons/icon-${s}.png`);
