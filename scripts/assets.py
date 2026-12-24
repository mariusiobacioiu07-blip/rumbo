"""Genera la ilustración de inicio a partir del PNG original: python3 scripts/assets.py original.png"""
import sys
from PIL import Image

im = Image.open(sys.argv[1]).convert('RGBA')
im.putalpha(im.getchannel('A').point(lambda a: 0 if a < 24 else (255 if a > 238 else a)))
im = im.crop(im.getbbox())
im.thumbnail((1200, 1200), Image.LANCZOS)
im.save('assets/furgoneta.webp', quality=88, method=6)
print(im.size)
