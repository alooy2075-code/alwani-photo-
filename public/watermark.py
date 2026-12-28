#!/usr/bin/env python3
"""Generate a watermarked, downscaled preview from an original photo.
Usage: watermark.py <original> <preview-out>
Requires Pillow (pip install Pillow). If unavailable the server falls back
to serving the original as preview with a CSS watermark overlay in the UI.
"""
import sys
from PIL import Image, ImageDraw, ImageFont

def main():
    src, out = sys.argv[1], sys.argv[2]
    im = Image.open(src).convert("RGB")
    im.thumbnail((1000, 1000))
    w, h = im.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    text = "ALWANI PHOTO"
    size = max(28, w // 14)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", size)
    except Exception:
        font = ImageFont.load_default()
    # diagonal repeated watermark
    step_x, step_y = w // 2 + 80, h // 3 + 60
    for y in range(-step_y, h + step_y, step_y):
        for x in range(-step_x, w + step_x, step_x):
            d.text((x, y), text, font=font, fill=(255, 255, 255, 110),
                   stroke_width=2, stroke_fill=(0, 0, 0, 110))
    im = Image.alpha_composite(im.convert("RGBA"), overlay).convert("RGB")
    im.save(out, "JPEG", quality=78)

if __name__ == "__main__":
    main()
