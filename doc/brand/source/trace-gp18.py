#!/usr/bin/env python3
"""Trace gp18-original.png into the regular symbol master.

Writes doc/public/img/brand/zdtp-symbol.svg (currentColor, transparent) and,
with --check, prints the pixel agreement against the cropped source.

Needs: Pillow, numpy, potracer (pure-Python potrace port). --check also needs
resvg-py. None of these are build dependencies of the docs site.
"""

import argparse
import io
import pathlib

import numpy as np
import potrace
from PIL import Image, ImageFilter

HERE = pathlib.Path(__file__).resolve().parent
SOURCE = HERE / "gp18-original.png"
MASTER = HERE.parent.parent / "public" / "img" / "brand" / "zdtp-symbol.svg"

# Dark-pixel bounding box of the mark in the 1254 x 1254 source. The "GP18"
# candidate label (rows 1153-1193) lies outside it and is not traced.
X0, Y0, X1, Y1 = 216, 234, 1081, 1053
WIDTH, HEIGHT = X1 - X0 + 1, Y1 - Y0 + 1  # 866 x 820, the natural ratio
PAD = 8
SCALE = 4  # trace a 4x Lanczos upsample so curves follow the anti-aliased edge
THRESHOLD = 128  # removes the white background and the faint JPEG-like texture


def trace() -> str:
    crop = Image.open(SOURCE).convert("L").crop((X0 - PAD, Y0 - PAD, X1 + 1 + PAD, Y1 + 1 + PAD))
    big = crop.resize((crop.width * SCALE, crop.height * SCALE), Image.LANCZOS)
    big = big.filter(ImageFilter.GaussianBlur(SCALE * 0.6))
    ink = np.array(big) < THRESHOLD
    # potracer treats False as foreground; pass the inverted mask.
    curves = potrace.Bitmap(~ink).trace(turdsize=200, alphamax=1.0, opticurve=True, opttolerance=0.2)

    def pt(p) -> str:
        return f"{round(p.x / SCALE - PAD, 1):g} {round(p.y / SCALE - PAD, 1):g}"

    out = []
    for curve in curves:
        out.append("M" + pt(curve.start_point))
        for seg in curve.segments:
            if seg.is_corner:
                out.append("L" + pt(seg.c) + "L" + pt(seg.end_point))
            else:
                out.append("C" + pt(seg.c1) + " " + pt(seg.c2) + " " + pt(seg.end_point))
        out.append("Z")
    return "".join(out)


def symbol_svg(d: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" '
        f'width="{WIDTH}" height="{HEIGHT}" fill="currentColor">'
        f'<path fill-rule="evenodd" d="{d}"/></svg>\n'
    )


def check(svg: str) -> None:
    import resvg_py

    png = bytes(resvg_py.svg_to_bytes(svg_string=svg.replace("currentColor", "#000")))
    layer = Image.open(io.BytesIO(png)).convert("RGBA")
    flat = Image.new("RGBA", layer.size, "white")
    flat.alpha_composite(layer)
    vec = np.array(flat.convert("L")) < THRESHOLD
    src = np.array(Image.open(SOURCE).convert("L").crop((X0, Y0, X0 + WIDTH, Y0 + HEIGHT))) < THRESHOLD
    iou = (src & vec).sum() / (src | vec).sum()
    print(f"source ink {src.sum()} px, vector ink {vec.sum()} px, differing {(src ^ vec).sum()} px, IoU {iou:.4f}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="compare the written master with the source")
    args = ap.parse_args()
    svg = symbol_svg(trace())
    MASTER.write_text(svg)
    print(f"wrote {MASTER}")
    if args.check:
        check(svg)


if __name__ == "__main__":
    main()
