# Zudo Token Panel brand: GP18

The mark pairs a DNA-like double helix (left) with a tilted panel holding three
filled sections (right). Every gap is transparent negative space, so each symbol
SVG works as a CSS mask and as a fixed-color image.

The public name is **Zudo Token Panel**; the repository (`zudo-design-token-panel`)
and package (`@takazudo/zdtp`) names are unchanged. Brand text is Jost SemiBold 600.

This identity belongs to this repository's README and the official docs site
only. Do not add it to the panel package, its README, the demos, or downstream
consumers.

## Source and provenance

| File | Contents |
| --- | --- |
| `source/gp18-original.png` | The user-selected artwork, bytes unchanged: PNG, 1254 × 1254, 1,012,759 bytes, SHA-256 `64993669c9ce1af7d6ec7acf5eb5388058e7498fdecdc7f78e624f9468827a9d` |
| `source/gp18-asset.json` | The metadata that accompanied the artwork |
| `source/trace-gp18.py` | Traces the PNG into the regular symbol master |
| `source/build-brand-assets.py` | Derives lockups and raster favicons from the master |
| `source/social-card.svg` | Approved 03-slider-faders social-card composition |
| `source/render-social-card.cjs` | Rasterizes the approved SVG to `img/social-card.png` |

The "GP18" candidate label in the source image is not part of the mark and
appears in no production asset.

The master is a potrace tracing of the mark's ink bounding box (866 × 820 px of
the source, its natural ratio), thresholded at 50% grey to drop the white
background and image texture. Its rendering matches the cropped source with
IoU 0.998 (642 differing edge pixels out of ~407,000 ink pixels). No raster is
embedded in any SVG.

## Regular only — no compact variant

The faithful symbol was rendered at 16, 20, 24 and 32 px. At 20 px and above the
helix crossings and all three panel sections stay distinct. At 16 px detail
softens but the silhouette (helix plus three dark bands) still reads, and the
docs header draws the mark in a 1.1em box (about 25 CSS px, measured at 1280 px wide).
That did not justify an optically adjusted variant, so `zdtp-symbol-small.svg`
does not exist and the header and favicons use the regular geometry.

## Files

All paths are under `doc/public/`.

| File | Contents |
| --- | --- |
| `img/brand/zdtp-symbol.svg` | `currentColor` master, transparent, 866 × 820; header mask via `headerBrand.icon` |
| `img/logo.svg` | Same bytes as the master; home hero mask via `logo` |
| `img/brand/zdtp-symbol-black.svg` | Fixed `#000000` |
| `img/brand/zdtp-symbol-white.svg` | Fixed `#ffffff` |
| `img/brand/zdtp-lockup.svg` | Black mark + outlined "Zudo Token Panel", transparent; README light mode (392 × 64) |
| `img/brand/zdtp-lockup-white.svg` | White version; README dark mode |
| `img/social-card.png` | 1200 × 630 opaque 03-slider-faders artwork (`og:image`, `twitter:image`) |
| `favicon.svg` | Square canvas (padded, not stretched); `#111111`, or `#ffffff` under `prefers-color-scheme: dark` |
| `favicon.ico` | Black mark on white backing, frames 16/32/48 |
| `favicon-16x16.png`, `favicon-32x32.png` | Black mark on white backing, exact sizes |
| `fonts/jost-600.woff2`, `fonts/OFL.txt` | Brand font and its license |

The core mark and lockups are monochrome `#000000` / `#ffffff`; the SVG favicon uses `#111111` on
light backgrounds. The white backing belongs to the raster favicons only; never
add a background to a mask SVG.

Lettering is outlined (with the font's kerning applied) only in the lockups and social card. Live site text (header
name, home title) stays text, styled in `src/styles/global.css`.

## Social card

[`source/social-card.svg`](source/social-card.svg) owns the approved 03-slider-faders
composition. It contains editable vector paths, including the centered, lowercase
Jost SemiBold wordmark `zudo-design-token-panel` and the original white GP18
symbol. It is self-contained and renders without fonts or external assets.

The background is charcoal `#191b1d`. The decorative slider faders use pale ivory
`#d4d2c9`, steel blue `#a6b8c9` and muted gray `#5d656c` tracks. The clipping at
the outer edges is intentional. This palette is specific to the social card.
Both site locales share the same PNG.

## Regenerating

Normal docs builds use the committed files and need none of these tools. Use a
throwaway virtualenv so nothing touches the workspace lockfile:

```sh
python3 -m venv /tmp/zdtp-brand && /tmp/zdtp-brand/bin/pip install pillow numpy potracer fonttools brotli uharfbuzz resvg-py
/tmp/zdtp-brand/bin/python doc/brand/source/trace-gp18.py --check   # master SVG + fidelity numbers
/tmp/zdtp-brand/bin/python doc/brand/source/build-brand-assets.py   # lockups and raster favicons
```

`build-brand-assets.py` leaves `favicon.svg`, `source/social-card.svg` and
`img/social-card.png` unchanged.

Both scripts are deterministic for a given set of tool versions (tested with
potracer 0.0.4, Pillow 13.0, fontTools 4.69, uharfbuzz 0.57, resvg-py 0.5).

### Social-card PNG

Use the repository’s Node version from `mise.toml`. From the repository root,
install the optional rendering tools into a temporary directory:

```sh
zdtp_social_tools="$(mktemp -d)"
npm install --prefix "$zdtp_social_tools" --no-save --package-lock=false \
  @resvg/resvg-js@2.6.2 sharp@0.35.6
NODE_PATH="$zdtp_social_tools/node_modules" node doc/brand/source/render-social-card.cjs
git diff --exit-code -- doc/public/img/social-card.png
```

The renderer reads the SVG, rasterizes it at 3600 px wide with resvg, then
uses sharp to remove the alpha channel, resize to 1200 px wide and encode
the opaque PNG at compression level 9. Rendering writes only
`doc/public/img/social-card.png`. Regenerating the approved SVG should
match the committed PNG byte for byte.

## Font provenance and license

`jost-600.woff2` is the Jost SemiBold file used by zudolab/zudo-doc
(`public/fonts/` at `6f72ad36e7e8caf39050aa8d8e57e9f013620605`) and
Takazudo/zudo-front-builder (`docs/public/fonts/` at
`1b5586f73fe04367c2fc31b07ab4d2138fee13c0`).

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `jost-600.woff2` | 19,900 | `fa418d4c46615b4e07e2011eed91a3e399f88bf67bd8bc39e3fee14a04e442b5` |
| `OFL.txt` | 4,385 | `b9c2ddb5e698b4287241ab26190c8e4c5e3a395d486ac80e96e8f979b44ed625` |

Jost is Copyright 2020 The Jost Project Authors, licensed under the SIL Open Font
License 1.1. Keep `OFL.txt` next to the font, unmodified.

## Evidence

`evidence/fidelity.png` (source crop, vector master, pixel overlay),
`evidence/small-sizes.png` (16/20/24/32 px renders) and `evidence/site.png`
(docs home, Japanese interior page in Dark, 390 px home, README lockups) were
captured when GP18 was adopted (#1150).
