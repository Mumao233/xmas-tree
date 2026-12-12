"""把 public/img/mail/*.png 量化为 256 色 PNG（libimagequant，带抖动，渐变区不出现色带）。
依赖：pip install imagequant pillow

信纸底色 #fffaf0 强制作为调色板里的一个精确颜色，并把底部两行像素指向它，
保证图片底边和 HTML 背景逐像素一致。用法：python3 scripts/mail-art/optimize.py
"""
import glob, os
import imagequant
from PIL import Image

PAPER = (255, 250, 240)

for path in sorted(glob.glob("public/img/mail/*.png")):
    src = Image.open(path).convert("RGB")
    q = imagequant.quantize_pil_image(src.convert("RGBA"), dithering_level=1.0, max_colors=255, min_quality=70, max_quality=100)
    pal = q.getpalette()[: 255 * 3] + list(PAPER)
    q.putpalette(pal + [0] * (768 - len(pal)))
    px = q.load()
    w, h = q.size
    # 和信纸色几乎相同的像素直接指向精确的信纸色，底部两行强制为信纸色
    near = [i for i in range(255) if sum(abs(pal[i * 3 + k] - PAPER[k]) for k in range(3)) <= 3]
    for y in range(h):
        for x in range(w):
            if y >= h - 2 or px[x, y] in near:
                px[x, y] = 255
    q.save(path, optimize=True)
    print(f"{os.path.basename(path):24} {w}x{h}  {os.path.getsize(path) // 1024} KB")
