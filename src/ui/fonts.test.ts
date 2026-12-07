import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// The Japanese fonts are cut down to the characters the game uses (tools/make-fonts.py). A kanji added to
// the interface without running the tool again would be drawn in a fallback font - this test catches it.
const ROOT = join(__dirname, '..', '..');
const CJK = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/g;

function sources(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|css)$/.test(f) && !/\.test\.ts$/.test(f) && !p.includes(join('ui', 'fonts'))) out.push(p);
  }
  return out;
}

describe('bundled fonts', () => {
  const glyphs = new Set([...readFileSync(join(ROOT, 'src', 'ui', 'fonts', 'glyphs.txt'), 'utf8')]);
  it('contain every Japanese character of the interface', () => {
    const missing = new Map<string, string>();
    for (const p of [join(ROOT, 'index.html'), ...sources(join(ROOT, 'src'))]) {
      for (const ch of readFileSync(p, 'utf8').match(CJK) ?? []) if (!glyphs.has(ch) && ch.trim()) missing.set(ch, p.slice(ROOT.length + 1));
    }
    expect([...missing].map(([c, p]) => `${c} (${p})`), 'run: python3 tools/make-fonts.py').toEqual([]);
  });
  it('are all in the stylesheet and on disk', () => {
    const css = readFileSync(join(ROOT, 'src', 'ui', 'fonts', 'fonts.css'), 'utf8');
    const files = [...css.matchAll(/url\(['"]?\.\/([^'")]+)['"]?\)/g)].map((m) => m[1]);
    expect(files.length).toBeGreaterThanOrEqual(6);
    for (const f of files) expect(existsSync(join(ROOT, 'src', 'ui', 'fonts', f)), f).toBe(true);
    for (const fam of ['Barlow Condensed', 'JetBrains Mono', 'KAZE JP']) expect(css).toContain(fam);
  });
});
