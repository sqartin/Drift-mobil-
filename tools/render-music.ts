// Renders the game's soundtrack to 16-bit WAV (promo videos): npx vite-node tools/render-music.ts phonk,rush,wangan release/reel
import { renderTrack } from '../src/audio/tracks';
import { writeFileSync } from 'fs';
for (const id of (process.argv[2] || 'phonk').split(',')) {
  const r = renderTrack(id as any);
  const n = r.left.length, buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(r.rate, 24); buf.writeUInt32LE(r.rate * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(r.left[i] * 32767))), 44 + i * 4); buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(r.right[i] * 32767))), 46 + i * 4); }
  writeFileSync(`${process.argv[3]}/${id}.wav`, buf); console.log(id, r.rate, (n / r.rate).toFixed(1) + 's');
}
