#!/usr/bin/env python3
"""KYSPC 수련회 갤러리 앱 아이콘 생성 (icon-512, icon-192, apple-touch-icon, icon-96).

실행: python3 work/kyspc-retreat/make_icons.py
입력: assets/kyspc-logo.png (흰색 로고), 시스템 NotoColorEmoji · NotoSansCJKkr
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "assets"
ICONS = ASSETS / "icons"
LOGO = ASSETS / "kyspc-logo.png"

EMOJI_FONT = "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf"
KR_FONT = "/usr/share/fonts/truetype/noto/NotoSansCJKkr-Regular.ttf"

NAVY_TOP = (27, 50, 92)      # #1b325c
NAVY_MID = (15, 31, 61)      # #0f1f3d
NAVY_BOT = (8, 18, 38)       # #081226
GOLD = (201, 162, 82)        # #c9a252
GOLD_LIGHT = (227, 205, 150)  # #e3cd96


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def make_background(size=512):
    img = Image.new("RGB", (size, size), NAVY_MID)
    px = img.load()
    for y in range(size):
        t = y / (size - 1)
        col = lerp(NAVY_TOP, NAVY_MID, t / 0.55) if t < 0.55 else lerp(NAVY_MID, NAVY_BOT, (t - 0.55) / 0.45)
        for x in range(size):
            px[x, y] = col
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((size * 0.50, -size * 0.32, size * 1.38, size * 0.50), fill=(201, 162, 82, 110))
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.12))
    img = Image.alpha_composite(img.convert("RGBA"), glow)
    halo = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    hd = ImageDraw.Draw(halo)
    hd.ellipse((size * 0.14, size * 0.12, size * 0.86, size * 0.84), fill=(255, 255, 255, 22))
    halo = halo.filter(ImageFilter.GaussianBlur(size * 0.09))
    img = Image.alpha_composite(img, halo)
    return img


def draw_rounded_shadow(img, box, radius, blur=18, offset=(0, 10), alpha=95):
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle((box[0] + offset[0], box[1] + offset[1], box[2] + offset[0], box[3] + offset[1]),
                         radius=radius, fill=(0, 0, 0, alpha))
    shadow = shadow.filter(ImageFilter.GaussianBlur(blur))
    return Image.alpha_composite(img, shadow)


def render_emoji(char, px=109):
    f = ImageFont.truetype(EMOJI_FONT, px)
    canvas = Image.new("RGBA", (px * 2, px * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(canvas)
    d.text((px // 2, px // 2), char, font=f, embedded_color=True)
    bbox = canvas.getbbox()
    return canvas.crop(bbox) if bbox else canvas


def build_icon(size=512):
    base = make_background(512)
    draw = ImageDraw.Draw(base)

    # 1) 교회 로고 (맨 위 가운데)
    logo = Image.open(LOGO).convert("RGBA")
    target_w = int(512 * 0.46)
    logo = logo.resize((target_w, int(logo.height * target_w / logo.width)), Image.LANCZOS)
    base.alpha_composite(logo, ((512 - logo.width) // 2, 30))

    # 2) 금색 테두리 포토카드
    tile = (140, 114, 372, 346)
    radius = 58
    base = draw_rounded_shadow(base, tile, radius)
    d = ImageDraw.Draw(base)
    d.rounded_rectangle(tile, radius=radius, fill=(250, 246, 239, 255))
    d.rounded_rectangle(tile, radius=radius, outline=GOLD, width=5)

    # 3) 카메라 이모지
    em = render_emoji("📸", 109)
    em_w = 142
    em = em.resize((em_w, int(em.height * em_w / em.width)), Image.LANCZOS)
    ex = (tile[0] + tile[2]) // 2 - em.width // 2
    ey = (tile[1] + tile[3]) // 2 - em.height // 2 + 2
    base.alpha_composite(em, (ex, ey))

    # 4) 라벨
    d = ImageDraw.Draw(base)
    label = "수련회 앨범"
    font = ImageFont.truetype(KR_FONT, 56)
    bbox = d.textbbox((0, 0), label, font=font, stroke_width=2)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (512 - tw) // 2 - bbox[0]
    ty = 428 - th // 2 - bbox[1]
    d.text((tx, ty), label, font=font, fill=(247, 250, 255, 255), stroke_width=2, stroke_fill=(247, 250, 255, 255))

    # 5) 아래 금색 포인트 라인
    line_w = int(512 * 0.17)
    lx = (512 - line_w) // 2
    d.rounded_rectangle((lx, 475, lx + line_w, 481), radius=3, fill=GOLD_LIGHT + (255,))

    out = base.convert("RGBA")
    if size != 512:
        out = out.resize((size, size), Image.LANCZOS)
    return out


def main():
    ICONS.mkdir(parents=True, exist_ok=True)
    big = build_icon(512)
    big.save(ICONS / "icon-512.png")
    big.resize((192, 192), Image.LANCZOS).save(ICONS / "icon-192.png")
    big.resize((180, 180), Image.LANCZOS).save(ICONS / "apple-touch-icon.png")
    big.resize((96, 96), Image.LANCZOS).save(ICONS / "icon-96.png")
    print("saved:", sorted(p.name for p in ICONS.iterdir()))


if __name__ == "__main__":
    main()
