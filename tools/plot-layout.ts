// npx tsx tools/plot-layout.ts <out.png>  — plots LAYOUTS from src/world/maps/layouts.ts
import sharp from 'sharp';
import { LAYOUTS } from '../src/world/maps/layouts';
const out = process.argv[2];
const svgs: string[] = [];
for (const [name, L] of Object.entries(LAYOUTS)) {
  const pts = L.pts;
  const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z);
  const minX = Math.min(...xs) - 40, maxX = Math.max(...xs) + 40, minZ = Math.min(...zs) - 40, maxZ = Math.max(...zs) + 40;
  const sc = 560 / Math.max(maxX - minX, maxZ - minZ);
  const P = (p: any) => `${((maxX - p.x) * sc + 20).toFixed(1)},${((maxZ - p.z) * sc + 20).toFixed(1)}`; // flip so +X is left like a map viewed from above with +Z up
  const poly = pts.map(P).join(' ');
  svgs.push(`<g><rect width="600" height="620" fill="#1b1d22"/><polyline points="${poly}${L.closed ? ' ' + P(pts[0]) : ''}" fill="none" stroke="#ddd" stroke-width="${Math.max(1, 9 * sc)}"/><circle cx="${P(pts[0]).split(',')[0]}" cy="${P(pts[0]).split(',')[1]}" r="6" fill="red"/><text x="10" y="610" fill="#fff" font-size="14">${name} len≈${L.length.toFixed(0)}m closeErr=${L.error.toFixed(0)}</text></g>`);
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${600 * svgs.length}" height="620">${svgs.map((s, i) => `<g transform="translate(${i * 600},0)">${s}</g>`).join('')}</svg>`;
await sharp(Buffer.from(svg)).png().toFile(out);
