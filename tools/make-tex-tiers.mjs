// Builds the 512 px environment texture tier used by the LOW/MEDIUM presets.
import sharp from 'sharp';
import fs from 'node:fs';
fs.mkdirSync('public/env/tex512', { recursive: true });
let a = 0, b = 0;
for (const f of fs.readdirSync('public/env/tex')) {
  if (!f.endsWith('.jpg')) continue;
  const src = `public/env/tex/${f}`, dst = `public/env/tex512/${f}`;
  await sharp(src).resize(512, 512, { kernel: 'lanczos3' }).jpeg({ quality: 86, mozjpeg: true }).toFile(dst);
  a += fs.statSync(src).size; b += fs.statSync(dst).size;
}
console.log(`tex: ${(a / 1048576).toFixed(1)} MB -> tex512: ${(b / 1048576).toFixed(1)} MB`);
