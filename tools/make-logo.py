#!/usr/bin/env python3
"""KAZE logo (wordmark, app icon, icon foreground) as plain SVG files: a vermilion sun cut by wind streaks,
the brush kanji 風 (kaze = wind) and the name. Every letter is converted to an outline, so the SVGs need no
font. Needs: pip install fonttools brotli, and the font packages in node_modules (npm install).

  python3 tools/make-logo.py [outdir=src/ui/brand]      then: node tools/make-icons.mjs && node tools/android-icons.mjs
"""
import math, os, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
FS = os.path.join(ROOT, 'node_modules', '@fontsource')
BONE, RED, INK = '#f3ecdd', '#f0392b', '#0b0a0d'


def font(name, sub):
    return TTFont(os.path.join(FS, name, 'files', f'{name}-{sub}-400-normal.woff2'))


BRUSH = font('yuji-boku', 'japanese')
DISP = font('reggae-one', 'latin')
DISP_JP = font('reggae-one', 'japanese')


def text_path(f, text, x, y, size, spacing=0.0, vertical=False):
    """SVG path data of `text` set in font `f` with its baseline origin at (x, y); returns (d, advance)."""
    gs, cmap, upm = f.getGlyphSet(), f.getBestCmap(), f['head'].unitsPerEm
    s = size / upm
    out, pos = [], 0.0
    for ch in text:
        g = cmap.get(ord(ch))
        if g is None:
            raise SystemExit(f'glyph missing: {ch}')
        pen = SVGPathPen(gs, lambda v: ('%.1f' % v).rstrip('0').rstrip('.'))
        if vertical:
            gs[g].draw(TransformPen(pen, (s, 0, 0, -s, x, y + pos + size * 0.88)))
            pos += size * (1 + spacing)
        else:
            gs[g].draw(TransformPen(pen, (s, 0, 0, -s, x + pos, y)))
            pos += gs[g].width * s + size * spacing
        out.append(pen.getCommands())
    return ''.join(out), pos


def sun(cx, cy, r, cuts):
    """a disc with horizontal wind streaks cut out of it: list of (y offset from centre, thickness)"""
    rects, y0 = [], cy - r - 1
    for cy_off, th in sorted(cuts):
        top = cy + cy_off - th / 2
        if top > y0:
            rects.append((y0, top - y0))
        y0 = cy + cy_off + th / 2
    rects.append((y0, cy + r + 1 - y0))
    return rects


def sun_svg(cid, cx, cy, r, cuts, fill=RED):
    clip = ''.join(f'<rect x="{cx - r - 1:.1f}" y="{y:.1f}" width="{2 * r + 2:.1f}" height="{h:.1f}"/>' for y, h in sun(cx, cy, r, cuts))
    return f'<clipPath id="{cid}">{clip}</clipPath><circle cx="{cx}" cy="{cy}" r="{r}" fill="{fill}" clip-path="url(#{cid})"/>'


def streak(x0, x1, y, th, fill, op=1.0):
    """a wind streak: a band with a pointed tail on the left"""
    return f'<path d="M{x0} {y}L{x0 + th * 3:.1f} {y - th / 2:.1f}H{x1}V{y + th / 2:.1f}H{x0 + th * 3:.1f}Z" fill="{fill}" opacity="{op}"/>'


def wordmark():
    # sun + kanji on the left, the name on the right
    kz, _ = text_path(BRUSH, '風', 38, 160, 158)
    name, w = text_path(DISP, 'KAZE', 214, 118, 112, 0.02)
    sub, w2 = text_path(DISP, 'DRIFT', 218, 160, 30, 0.42)
    kana, _ = text_path(DISP_JP, 'ドリフト', 218 + w2 + 26, 159, 24, 0.12)
    W = 214 + w + 14
    cuts = [(18, 8), (38, 6), (56, 4)]
    s = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-34 0 {W + 34:.0f} 184" role="img" aria-label="KAZE Drift">'
    s += sun_svg('kz-sun', 88, 80, 78, cuts)
    # the wind blows the streaks out of the sun to the left
    s += streak(-32, 12, 98, 8, RED) + streak(-8, 14, 118, 6, RED, .8) + streak(-24, 22, 136, 4, RED, .55)
    s += f'<path d="{kz}" fill="{BONE}" stroke="{BONE}" stroke-width="1.6" stroke-linejoin="round"/>'
    s += f'<path d="{name}" fill="{BONE}"/>'
    s += f'<path d="M216 128H{W - 4:.0f}V131H216Z" fill="{RED}"/>'
    s += f'<path d="{sub}" fill="{BONE}"/><path d="{kana}" fill="{RED}"/>'
    return s + '</svg>'


def icon(bg=True, scale=1.0):
    kz, _ = text_path(BRUSH, '風', 112, 404, 340)
    s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
    if bg:
        s += f'<defs><radialGradient id="bg" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="#1c1920"/><stop offset="1" stop-color="{INK}"/></radialGradient></defs><rect width="512" height="512" fill="url(#bg)"/>'
    s += f'<g transform="translate(256 256) scale({scale}) translate(-256 -256)">'
    s += sun_svg('ic-sun', 236, 222, 178, [(46, 17), (90, 13), (128, 9)])
    s += streak(-6, 62, 268, 17, RED) + streak(34, 68, 312, 13, RED, .8) + streak(6, 84, 350, 9, RED, .55)
    s += f'<path d="{kz}" fill="{BONE}" stroke="{BONE}" stroke-width="4" stroke-linejoin="round"/>'
    return s + '</g></svg>'


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'src', 'ui', 'brand')
    w = wordmark()
    open(os.path.join(out, 'logo.svg'), 'w', encoding='utf-8').write(w)
    open(os.path.join(out, 'icon.svg'), 'w', encoding='utf-8').write(icon(True))
    open(os.path.join(out, 'icon-foreground.svg'), 'w', encoding='utf-8').write(icon(False, 0.6))
    print(len(w), 'bytes')
