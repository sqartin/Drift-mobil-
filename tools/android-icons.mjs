// Launcher icons for the Android project from the KAZE icon design.
import sharp from 'sharp';
import fs from 'node:fs';
const svg = (bg) => `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
${bg ? '<rect width="512" height="512" fill="#08090b"/>' : ''}
<g transform="translate(76 76) scale(0.703)"><path d="M60 380 C 180 380, 200 150, 330 150 S 470 250, 470 250" stroke="#ecebe6" stroke-width="26" fill="none" stroke-linecap="round"/>
<text x="256" y="300" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-style="italic" font-size="170" fill="#ff2238" text-anchor="middle">K</text></g></svg>`;
const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const fg = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };
for (const [d, s] of Object.entries(sizes)) {
  const dir = `android/app/src/main/res/mipmap-${d}`; fs.mkdirSync(dir, { recursive: true });
  await sharp(Buffer.from(svg(true))).resize(s, s).png().toFile(`${dir}/ic_launcher.png`);
  await sharp(Buffer.from(svg(true))).resize(s, s).png().toFile(`${dir}/ic_launcher_round.png`);
  await sharp(Buffer.from(svg(false))).resize(fg[d], fg[d]).png().toFile(`${dir}/ic_launcher_foreground.png`);
}
