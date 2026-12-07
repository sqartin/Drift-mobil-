#!/usr/bin/env python3
"""KAZE logo (wordmark, app icon, icon foreground) as plain SVG files. Minimal: the name in Barlow Condensed
ExtraBold Italic, one thin signal-red rule under it and DRIFT spaced out in JetBrains Mono; the app icon is
the K with the red rule on near-black. Every letter is converted to an outline, so the SVGs need no font.
Needs: pip install fonttools brotli, and the font packages in node_modules (npm install).

  python3 tools/make-logo.py [outdir=src/ui/brand]      then: node tools/make-icons.mjs && node tools/android-icons.mjs
"""
import os, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
FS = os.path.join(ROOT, 'node_modules', '@fontsource')
BONE, RED, INK = '#ecebe6', '#ff2238', '#08090b'

DISP = TTFont(os.path.join(FS, 'barlow-condensed', 'files', 'barlow-condensed-latin-800-italic.woff2'))
MONO = TTFont(os.path.join(FS, 'jetbrains-mono', 'files', 'jetbrains-mono-latin-600-normal.woff2'))


def fmt(v):
    return ('%.1f' % v).rstrip('0').rstrip('.')


def text_path(f, text, x, y, size, spacing=0.0):
    """SVG path data of `text` set in font `f` with its baseline origin at (x, y); returns (d, advance, ink box)."""
    gs, cmap, upm = f.getGlyphSet(), f.getBestCmap(), f['head'].unitsPerEm
    s = size / upm
    out, pos = [], 0.0
    bp = BoundsPen(gs)
    for ch in text:
        g = cmap[ord(ch)]
        pen = SVGPathPen(gs, fmt)
        gs[g].draw(TransformPen(pen, (s, 0, 0, -s, x + pos, y)))
        gs[g].draw(TransformPen(bp, (s, 0, 0, -s, x + pos, y)))
        pos += gs[g].width * s + size * spacing
        out.append(pen.getCommands())
    return ''.join(out), pos - size * spacing, bp.bounds


def wordmark():
    name, w, (x0, y0, x1, y1) = text_path(DISP, 'KAZE', 0, 100, 132, 0.01)
    sub, w2, (sx0, sy0, sx1, sy1) = text_path(MONO, 'DRIFT', 0, 0, 22, 0.62)
    left, right = x0, x1
    rule_y = 116
    # DRIFT right-aligned under the name, below the rule
    sub, _, (sx0, sy0, sx1, sy1) = text_path(MONO, 'DRIFT', right - (sx1 - sx0) - sx0 - 7, 148, 22, 0.62)
    W, H = right - left, 152
    s = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{fmt(left - 2)} 0 {fmt(W + 4)} {H}" role="img" aria-label="KAZE Drift">'
    s += f'<path d="{name}" fill="{BONE}"/>'
    s += f'<path d="M{fmt(left + 6)} {rule_y}H{fmt(right)}V{rule_y + 4}H{fmt(left + 6)}Z" fill="{RED}"/>'
    s += f'<path d="{sub}" fill="{BONE}" opacity=".72"/>'
    return s + '</svg>'


def icon(bg=True, scale=1.0):
    k, w, (x0, y0, x1, y1) = text_path(DISP, 'K', 0, 0, 330)
    dx, dy = 256 - (x0 + x1) / 2, 250 - (y0 + y1) / 2
    k, _, (x0, y0, x1, y1) = text_path(DISP, 'K', dx, dy, 330)
    s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
    if bg:
        s += f'<rect width="512" height="512" fill="{INK}"/>'
    s += f'<g transform="translate(256 256) scale({scale}) translate(-256 -256)">'
    s += f'<path d="{k}" fill="{BONE}"/>'
    s += f'<path d="M{fmt(x0 + 18)} {fmt(y1 + 22)}H{fmt(x1)}V{fmt(y1 + 36)}H{fmt(x0 + 18)}Z" fill="{RED}"/>'
    return s + '</g></svg>'


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'src', 'ui', 'brand')
    w = wordmark()
    open(os.path.join(out, 'logo.svg'), 'w', encoding='utf-8').write(w)
    open(os.path.join(out, 'icon.svg'), 'w', encoding='utf-8').write(icon(True))
    open(os.path.join(out, 'icon-foreground.svg'), 'w', encoding='utf-8').write(icon(False, 0.62))
    print(len(w), 'bytes')
