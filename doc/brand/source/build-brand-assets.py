#!/usr/bin/env python3
"""Derive every committed brand asset from the regular symbol master.

Input:  doc/public/img/brand/zdtp-symbol.svg (written by trace-gp18.py)
        doc/public/fonts/jost-600.woff2 (outlined lettering)
Output: logo.svg, symbol black/white, lockups, favicon.svg/.ico/.png,
        source/social-card.svg and img/social-card.png.

Needs: fontTools + brotli (WOFF2), uharfbuzz (kerning), Pillow, resvg-py. None of these are build
dependencies of the docs site; normal builds use the committed files.
"""

import io
import pathlib
import re

import resvg_py
import uharfbuzz as hb
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from PIL import Image

HERE = pathlib.Path(__file__).resolve().parent
PUBLIC = HERE.parent.parent / "public"
BRAND = PUBLIC / "img" / "brand"
FONT = PUBLIC / "fonts" / "jost-600.woff2"

NAME = "Zudo Token Panel"
# Lockup proportions, in symbol units (the symbol is 866 x 820).
CAP_RATIO = 0.42  # wordmark cap height / symbol height
GAP_RATIO = 0.30  # space between symbol and wordmark / symbol height

master = (BRAND / "zdtp-symbol.svg").read_text()
VB_W, VB_H = (int(v) for v in re.search(r'viewBox="0 0 (\d+) (\d+)"', master).groups())
D = re.search(r' d="([^"]+)"', master).group(1)


def svg(view_box: str, body: str, w: float, h: float, extra: str = "") -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view_box}" '
        f'width="{w:g}" height="{h:g}"{extra}>{body}</svg>\n'
    )


def mark(fill: str, transform: str = "") -> str:
    t = f' transform="{transform}"' if transform else ""
    return f'<path fill="{fill}" fill-rule="evenodd"{t} d="{D}"/>'


def wordmark(size: float, x: float, baseline: float) -> tuple[str, float]:
    """Outline NAME in Jost 600, shaped (kerned) like live text.

    Returns (path data, right edge of the last glyph's ink).
    """
    font = TTFont(FONT)
    glyphs = font.getGlyphSet()
    order = font.getGlyphOrder()
    scale = size / font["head"].unitsPerEm
    # HarfBuzz reads the TrueType tables, so feed it the decompressed font.
    sfnt = io.BytesIO()
    font.flavor = None
    font.save(sfnt)
    hb_font = hb.Font(hb.Face(sfnt.getvalue()))
    buf = hb.Buffer()
    buf.add_str(NAME)
    buf.guess_segment_properties()
    hb.shape(hb_font, buf, {"kern": True, "liga": True})
    pen = SVGPathPen(glyphs, ntos=lambda v: f"{round(v, 1):g}")
    bounds = BoundsPen(glyphs)
    cursor = 0.0
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        name = order[info.codepoint]
        transform = (scale, 0, 0, -scale, x + (cursor + pos.x_offset) * scale, baseline)
        glyphs[name].draw(TransformPen(pen, transform))
        glyphs[name].draw(TransformPen(bounds, transform))
        cursor += pos.x_advance
    return pen.getCommands(), bounds.bounds[2]


def lockup(mark_fill: str, text_fill: str) -> tuple[str, float, float]:
    font = TTFont(FONT)
    cap = font["OS/2"].sCapHeight / font["head"].unitsPerEm
    size = VB_H * CAP_RATIO / cap
    text_x = VB_W + VB_H * GAP_RATIO
    baseline = VB_H / 2 + VB_H * CAP_RATIO / 2  # caps centred on the symbol
    text_d, ink_right = wordmark(size, text_x, baseline)
    width = round(ink_right)
    body = mark(mark_fill) + f'<path fill="{text_fill}" d="{text_d}"/>'
    return body, width, VB_H


def render(svg_text: str, width: int, height: int, backing: str | None) -> Image.Image:
    png = bytes(resvg_py.svg_to_bytes(svg_string=svg_text, width=width, height=height))
    img = Image.open(io.BytesIO(png)).convert("RGBA")
    if backing is None:
        return img
    flat = Image.new("RGBA", img.size, backing)
    flat.alpha_composite(img)
    return flat.convert("RGB")


def main() -> None:
    (PUBLIC / "img" / "logo.svg").write_text(master)
    (BRAND / "zdtp-symbol-black.svg").write_text(master.replace("currentColor", "#000000"))
    (BRAND / "zdtp-symbol-white.svg").write_text(master.replace("currentColor", "#ffffff"))

    # README lockups: displayed at 64 px tall.
    for fill, out in (("#000000", "zdtp-lockup.svg"), ("#ffffff", "zdtp-lockup-white.svg")):
        body, w, h = lockup(fill, fill)
        disp_h = 64
        disp_w = round(w * disp_h / h)
        (BRAND / out).write_text(svg(f"0 0 {w} {h}", body, disp_w, disp_h))

    # Square favicon canvas: pad top and bottom, never stretch.
    side = max(VB_W, VB_H)
    square_vb = f"{(VB_W - side) / 2:g} {(VB_H - side) / 2:g} {side} {side}"
    fav_style = (
        "<style>path{fill:#111111}@media (prefers-color-scheme: dark){path{fill:#ffffff}}</style>"
    )
    (PUBLIC / "favicon.svg").write_text(svg(square_vb, fav_style + f'<path fill-rule="evenodd" d="{D}"/>', 32, 32))
    black_square = svg(square_vb, mark("#000000"), side, side)
    frames = {s: render(black_square, s, s, "#ffffff") for s in (16, 32, 48)}
    frames[16].save(PUBLIC / "favicon-16x16.png", optimize=True)
    frames[32].save(PUBLIC / "favicon-32x32.png", optimize=True)
    frames[48].save(PUBLIC / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)],
                    append_images=[frames[16], frames[32]])

    # Social card: 1200 x 630, opaque black, white lockup centred.
    body, w, h = lockup("#ffffff", "#ffffff")
    card_w, card_h = 1200, 630
    target_w = card_w - 2 * 110
    scale = min(target_w / w, 220 / h)
    ox, oy = (card_w - w * scale) / 2, (card_h - h * scale) / 2
    card = svg(
        f"0 0 {card_w} {card_h}",
        f'<rect width="{card_w}" height="{card_h}" fill="#000000"/>'
        f'<g transform="translate({ox:.1f} {oy:.1f}) scale({scale:.5f})">{body}</g>',
        card_w,
        card_h,
    )
    (HERE / "social-card.svg").write_text(card)
    render(card, card_w, card_h, "#000000").save(PUBLIC / "img" / "social-card.png", optimize=True)


if __name__ == "__main__":
    main()
