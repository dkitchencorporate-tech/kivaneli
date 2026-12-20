#!/usr/bin/env python3
"""
Generate 1600x1600 commercial .webp hero cards for the 3 new KIVANELI Beauty products
following the EXACT graphic editing line of the first 3 products (bolsas, cepillo, perchas):
- Bold tilted 2-line uppercase headline (Deep Navy #0B2545 + vibrant accent)
- Navy rounded subtitle pill
- Top-right bright golden-yellow scalloped starburst price sticker (29,99 € / 34,99 €)
- Clean bright product photo seamlessly blended underneath
- Solid Deep Navy (#0B2545) bottom trust bar with crisp white icons & uppercase copy
"""

import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
IMG_DIR = ROOT / "assets" / "images" / "cod"
FONT_DIR = Path("/tmp/kiv_fonts")

NAVY = (11, 37, 69)
WHITE = (255, 255, 255)
YELLOW = (250, 204, 21)
YELLOW_LIGHT = (254, 240, 138)

CARDS = [
    {
        "product": "espejo",
        "source": IMG_DIR / "espejo" / "imagen-1-hero.jpg",
        "dest": IMG_DIR / "espejo" / "imagen-0-portada-comercial.webp",
        "line1": "LUZ PERFECTA",
        "line2": "SIN SOMBRAS.",
        "accent": (225, 29, 72),      # Rose-coral matching bolsas/belleza energy
        "pill": "Espejo LED recargable USB-C · 3 tonos",
        "price_int": "29",
        "price_dec": ",99 €",
        "bar_right": "3 TONOS LED USB-C",
        "top_bg": (244, 246, 249),
    },
    {
        "product": "organizador",
        "source": IMG_DIR / "organizador" / "imagen-1-hero.jpg",
        "dest": IMG_DIR / "organizador" / "imagen-0-portada-comercial.webp",
        "line1": "TOCADOR",
        "line2": "EN ORDEN.",
        "accent": (236, 72, 153),     # Vibrant pink matching bolsas
        "pill": "Organizador acrílico · 2 cajones",
        "price_int": "34",
        "price_dec": ",99 €",
        "bar_right": "2 CAJONES ACRÍLICO",
        "top_bg": (248, 246, 243),
    },
    {
        "product": "limpiador",
        "source": IMG_DIR / "limpiador" / "imagen-1-hero.jpg",
        "dest": IMG_DIR / "limpiador" / "imagen-0-portada-comercial.webp",
        "line1": "RUTINA FACIAL",
        "line2": "EN 3 MINUTOS.",
        "accent": (13, 148, 136),     # Crisp teal matching perchas/cepillo
        "pill": "Limpiador de poros recargable USB",
        "price_int": "29",
        "price_dec": ",99 €",
        "bar_right": "RECARGABLE USB",
        "top_bg": (245, 247, 248),
    },
]


def load_font(name: str, size: int):
    candidates = [
        FONT_DIR / name,
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
        Path("/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"),
    ]
    for p in candidates:
        if p.exists():
            return ImageFont.truetype(str(p), size)
    return ImageFont.load_default()


def draw_starburst(size: int, points: int = 18):
    """Draw bright golden scalloped starburst price sticker matching bolsas/cepillo/perchas."""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    cx, cy = size / 2, size / 2
    r_outer = size * 0.44
    r_inner = size * 0.39

    def poly_pts(ro, ri):
        pts = []
        steps = points * 12
        for i in range(steps):
            ang = 2 * math.pi * i / steps
            wave = 0.5 * (1 + math.cos(points * ang))
            r = ri + (ro - ri) * (wave ** 0.75)
            pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
        return pts

    # Soft shadow layer
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.polygon(poly_pts(r_outer + 8, r_inner + 8), fill=(11, 37, 69, 65))
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    canvas.alpha_composite(shadow, (6, 12))

    # White outer rim + golden yellow fill + inner subtle highlight
    d = ImageDraw.Draw(canvas)
    d.polygon(poly_pts(r_outer + 9, r_inner + 9), fill=(255, 255, 255, 245))
    d.polygon(poly_pts(r_outer, r_inner), fill=YELLOW + (255,))
    d.ellipse((cx - r_inner * 0.72, cy - r_inner * 0.78, cx + r_inner * 0.55, cy - r_inner * 0.15), fill=(255, 247, 173, 120))
    return canvas


def draw_cash_icon(d: ImageDraw.Draw, x: int, y: int, s: int = 52):
    d.rounded_rectangle((x, y + 6, x + s, y + s - 8), radius=8, outline=WHITE, width=4)
    d.ellipse((x + s // 2 - 10, y + s // 2 - 10, x + s // 2 + 10, y + s // 2 + 10), outline=WHITE, width=3)


def draw_truck_icon(d: ImageDraw.Draw, x: int, y: int, s: int = 56):
    d.rounded_rectangle((x, y + 10, x + 36, y + 38), radius=5, outline=WHITE, width=4)
    d.polygon([(x + 36, y + 18), (x + 50, y + 18), (x + 56, y + 28), (x + 56, y + 38), (x + 36, y + 38)], outline=WHITE, width=4)
    d.ellipse((x + 8, y + 34, x + 20, y + 46), fill=NAVY, outline=WHITE, width=4)
    d.ellipse((x + 38, y + 34, x + 50, y + 46), fill=NAVY, outline=WHITE, width=4)


def draw_shield_icon(d: ImageDraw.Draw, x: int, y: int, s: int = 46):
    pts = [
        (x + s // 2, y + 2),
        (x + s, y + 12),
        (x + s - 4, y + 32),
        (x + s // 2, y + 48),
        (x + 4, y + 32),
        (x, y + 12),
    ]
    d.polygon(pts, outline=WHITE, width=4)
    d.line([(x + 13, y + 25), (x + 21, y + 33), (x + 34, y + 17)], fill=WHITE, width=4)


def make_card(cfg: dict):
    W, H = 1600, 1600
    BAR_H = 122
    TOP_HEADER_H = 470

    base = Image.new("RGBA", (W, H), cfg["top_bg"] + (255,))

    # Place clean product photo in lower ~1160px with seamless top fade into clean studio header
    src = Image.open(cfg["source"]).convert("RGBA")
    photo_h = H - BAR_H - 320
    scale = max(W / src.width, photo_h / src.height)
    nw, nh = int(round(src.width * scale)), int(round(src.height * scale))
    src_resized = src.resize((nw, nh), Image.Resampling.LANCZOS)
    cx = (nw - W) // 2
    cy = max(0, (nh - photo_h) // 2)
    cropped = src_resized.crop((cx, cy, cx + W, cy + photo_h))
    base.paste(cropped, (0, H - BAR_H - photo_h))

    # Smooth vertical wash on top so tilted bold typography pops cleanly with zero busy noise
    grad = Image.new("RGBA", (W, TOP_HEADER_H + 160), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad)
    r0, g0, b0 = cfg["top_bg"]
    for y in range(TOP_HEADER_H + 160):
        if y < 340:
            alpha = 250
        else:
            t = (y - 340) / (TOP_HEADER_H + 160 - 340)
            alpha = int(round(250 * ((1 - t) ** 1.6)))
        gd.line([(0, y), (W, y)], fill=(r0, g0, b0, alpha))
    base.alpha_composite(grad, (0, 0))

    # Render tilted top-left bold headline + subtitle pill onto transparent layer
    hdr = Image.new("RGBA", (1180, 520), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hdr)
    f_big1 = load_font("Montserrat-Black.ttf", 124)
    f_big2 = load_font("Montserrat-Black.ttf", 118)
    f_pill = load_font("Montserrat-Bold.ttf", 38)

    # Slight white halo for maximum legibility
    hd.text((44, 34), cfg["line1"], font=f_big1, fill=NAVY)
    hd.text((44, 166), cfg["line2"], font=f_big2, fill=cfg["accent"])

    # Accent underline stroke under line2 (matching bolsas/perchas graphic signature)
    hd.rounded_rectangle((46, 298, 360, 309), radius=5, fill=cfg["accent"])

    # Rounded pill with subtitle
    pill_bbox = hd.textbbox((0, 0), cfg["pill"], font=f_pill)
    pw = pill_bbox[2] - pill_bbox[0] + 64
    ph = 72
    hd.rounded_rectangle((44, 326, 44 + pw, 326 + ph), radius=36, fill=NAVY)
    hd.text((76, 339), cfg["pill"], font=f_pill, fill=WHITE)

    hdr_rot = hdr.rotate(2.2, resample=Image.Resampling.BICUBIC, expand=True)
    base.alpha_composite(hdr_rot, (28, 22))

    # Top-right golden starburst price sticker
    sb = draw_starburst(470, points=18)
    sd = ImageDraw.Draw(sb)
    f_int = load_font("Montserrat-Black.ttf", 126)
    f_dec = load_font("Montserrat-Black.ttf", 66)

    ib = sd.textbbox((0, 0), cfg["price_int"], font=f_int)
    db = sd.textbbox((0, 0), cfg["price_dec"], font=f_dec)
    iw, ih = ib[2] - ib[0], ib[3] - ib[1]
    dw = db[2] - db[0]
    total_w = iw + dw + 2
    sx = (470 - total_w) / 2 - 4
    sy = (470 - ih) / 2 - 22
    sd.text((sx, sy), cfg["price_int"], font=f_int, fill=NAVY)
    sd.text((sx + iw + 2, sy + 18), cfg["price_dec"], font=f_dec, fill=NAVY)
    # Crisp white underline accent inside yellow badge (matching cepillo)
    sd.rounded_rectangle((128, 316, 342, 326), radius=5, fill=WHITE)

    sb_rot = sb.rotate(4.0, resample=Image.Resampling.BICUBIC, expand=True)
    base.alpha_composite(sb_rot, (W - sb_rot.width - 24, 18))

    # Bottom solid Deep Navy trust bar (exact signature of bolsas/cepillo/perchas)
    d = ImageDraw.Draw(base)
    bar_y = H - BAR_H
    d.rectangle((0, bar_y, W, H), fill=NAVY)

    f_bar = load_font("Montserrat-ExtraBold.ttf", 31)
    # 3 balanced slots across 1600px
    # Slot 1: PAGO CONTRA REEMBOLSO
    draw_cash_icon(d, 58, bar_y + 34)
    d.text((130, bar_y + 24), "PAGO CONTRA", font=f_bar, fill=WHITE)
    d.text((130, bar_y + 62), "REEMBOLSO", font=f_bar, fill=WHITE)

    # Divider 1
    d.line([(520, bar_y + 26), (520, H - 26)], fill=(120, 150, 185), width=3)

    # Slot 2: ENVÍO 24H
    draw_truck_icon(d, 585, bar_y + 34)
    d.text((662, bar_y + 24), "ENVÍO", font=f_bar, fill=WHITE)
    d.text((662, bar_y + 62), "24H", font=f_bar, fill=WHITE)

    # Divider 2
    d.line([(915, bar_y + 26), (915, H - 26)], fill=(120, 150, 185), width=3)

    # Slot 3: Product highlight
    draw_shield_icon(d, 968, bar_y + 36)
    parts = cfg["bar_right"].split(" ", 2)
    if len(parts) == 3:
        top_t = parts[0] + " " + parts[1]
        bot_t = parts[2]
    else:
        top_t = cfg["bar_right"]
        bot_t = "GARANTÍA 2 AÑOS"
    d.text((1036, bar_y + 24), top_t, font=f_bar, fill=WHITE)
    d.text((1036, bar_y + 62), bot_t, font=f_bar, fill=WHITE)

    out = base.convert("RGB")
    cfg["dest"].parent.mkdir(parents=True, exist_ok=True)
    out.save(cfg["dest"], format="WEBP", quality=92, method=6)
    print(f"GENERATED {cfg['dest']} ({cfg['dest'].stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    for c in CARDS:
        make_card(c)
