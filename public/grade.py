#!/usr/bin/env python3
"""Generate a colour-graded version of a purchased photo.
Usage: grade.py <original> <graded-out>
Requires Pillow. Grade: clean whites, deep blacks, slight blue lean,
natural skin, vivid kit/pitch — ALWANI PHOTO sports look.
"""
import sys
from PIL import Image, ImageEnhance, ImageOps

def main():
    src, out = sys.argv[1], sys.argv[2]
    im = Image.open(src).convert("RGB")
    im = ImageOps.autocontrast(im, cutoff=1)
    # Slight blue lean: cool the reds a touch, lift blues a touch
    r, g, b = im.split()
    r = r.point(lambda v: int(v * 0.97))
    b = b.point(lambda v: min(255, int(v * 1.04)))
    im = Image.merge("RGB", (r, g, b))
    im = ImageEnhance.Contrast(im).enhance(1.10)
    im = ImageEnhance.Color(im).enhance(1.12)
    im = ImageEnhance.Brightness(im).enhance(1.02)
    im = ImageEnhance.Sharpness(im).enhance(1.25)
    im.save(out, "JPEG", quality=92)

if __name__ == "__main__":
    main()
