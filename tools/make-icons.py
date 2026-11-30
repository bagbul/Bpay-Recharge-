#!/usr/bin/env python3
"""Makes every app icon from ONE logo file: src/brand/logo.png (square icon, 512x512 or bigger, transparent corners allowed).
The horizontal logo (header, receipt, close-day print, offline page) is src/brand/logo-horizontal.svg.
To change the logo: replace those two files, run `python3 tools/make-icons.py`, then `node tools/build.mjs`."""
from PIL import Image, ImageDraw
import os
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
b = os.path.join(root, 'src', 'brand')
logo = Image.open(os.path.join(b, 'logo.png')).convert('RGBA')
logo.resize((512, 512), Image.LANCZOS).save(os.path.join(b, 'icon-512.png'), optimize=True)
logo.resize((192, 192), Image.LANCZOS).save(os.path.join(b, 'icon-192.png'), optimize=True)
# full-bleed version (brand gradient behind the icon, no transparent corners): Android maskable icon and the iPhone home-screen icon
S = 512; grad = Image.new('RGBA', (S, S)); px = grad.load(); a, z = (0x4F, 0x46, 0xE5), (0x7C, 0x3A, 0xED)
for y in range(S):
    for x in range(S):
        t = (x + y) / (2 * S - 2); px[x, y] = tuple(int(a[i] + (z[i] - a[i]) * t) for i in range(3)) + (255,)
full = grad.copy(); l = logo.resize((S, S), Image.LANCZOS); full.paste(l, (0, 0), l)
full.save(os.path.join(b, 'icon-maskable-512.png'), optimize=True)
full.convert('RGB').resize((180, 180), Image.LANCZOS).save(os.path.join(b, 'apple-touch-icon.png'), optimize=True)
full.convert('RGB').resize((32, 32), Image.LANCZOS).save(os.path.join(b, 'favicon-32.png'), optimize=True)
print('icons written to', b)
