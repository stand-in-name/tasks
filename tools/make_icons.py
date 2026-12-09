"""Generate the app's icons: the Tandem mark, two rings for the two founders
and, filled, the part they share, which is the organization.

Android will not offer 'Install app' without a 192px and a 512px PNG, and it
crops a non-maskable icon into a circle, so a maskable variant with a safe
centre is generated too. The badge is the small mark in the status bar and on
a notification: Android draws only its shape, so it is white on transparent.

Run: python tools/make_icons.py"""

from pathlib import Path
from PIL import Image, ImageChops, ImageDraw

BG = (154, 52, 18)        # #9a3412, the rust of the mark
MARK = (255, 255, 255)
OUT = Path(__file__).resolve().parent.parent / "icons"
SS = 4  # draw large, then shrink: smooth edges without an SVG renderer


def mark(size: int, scale: float, color, bg=None) -> Image.Image:
    """The mark on a square of `size`, drawn in a 48-unit box that takes up
    `scale` of the square, centred."""
    S = size * SS
    u = S * scale / 48            # one unit of the 48-unit design
    ox = oy = (S - 48 * u) / 2
    P = lambda x, y: (ox + x * u, oy + y * u)
    shape = Image.new("L", (S, S), 0)
    d = ImageDraw.Draw(shape)
    r, w = 11 * u, 3 * u
    for cx in (19, 29):
        x, y = P(cx, 24)
        d.ellipse([x - r - w / 2, y - r - w / 2, x + r + w / 2, y + r + w / 2], outline=255, width=round(w))
    # The lens: where the two discs overlap.
    discs = []
    for cx in (19, 29):
        m = Image.new("L", (S, S), 0)
        x, y = P(cx, 24)
        ImageDraw.Draw(m).ellipse([x - r, y - r, x + r, y + r], fill=255)
        discs.append(m)
    shape = ImageChops.lighter(shape, ImageChops.multiply(*discs))
    out = Image.new("RGBA", (S, S), (bg + (255,)) if bg else (0, 0, 0, 0))
    out.paste(Image.new("RGBA", (S, S), color + (255,)), (0, 0), shape)
    return out.resize((size, size), Image.LANCZOS)


def small(img: Image.Image) -> Image.Image:
    """A few shades are all the mark has: a palette keeps each file a few KB."""
    return img.quantize(colors=24, method=Image.FASTOCTREE) if img.mode == "RGBA" else img.quantize(colors=24)


def main():
    OUT.mkdir(exist_ok=True)
    small(mark(192, 0.72, MARK, BG)).save(OUT / "icon-192.png")
    small(mark(512, 0.72, MARK, BG)).save(OUT / "icon-512.png")
    small(mark(512, 0.56, MARK, BG)).save(OUT / "icon-maskable-512.png")  # inside the 80% safe circle
    small(mark(180, 0.72, MARK, BG).convert("RGB")).save(OUT / "apple-touch-icon.png")  # iOS: no transparency
    small(mark(96, 0.95, MARK)).save(OUT / "badge-96.png")
    print("wrote", ", ".join(sorted(p.name for p in OUT.glob("*.png"))))


if __name__ == "__main__":
    main()
