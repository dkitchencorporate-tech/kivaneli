#!/usr/bin/env python3
"""
Render 15 Full HD 1080x1920 Meta-compliant vertical UGC-style AI videos
(5 Muse angles x 3 KIVANELI Beauty products) + 3 lightweight 720x1280
landing MP4s in GitHub Actions.

Features:
- Smooth Ken Burns motion + xfade transitions over photorealistic AI plates
- Calm Spanish commercial voiceover via edge-tts (es-ES-ElviraNeural, -6%)
- Word-by-word karaoke ASS subtitles safely inside horizontal margins (MarginL/R=110)
- Angle 03 (Sin sonido): pure visual storytelling with kinetic on-screen captions
- Subtle persistent "Contenido generado con IA" badge in safe top zone
- STRICT Meta compliance: zero before/after, zero medical/dermatological claims
"""

import asyncio
import json
import math
import os
import subprocess
import sys
from pathlib import Path
import edge_tts

ROOT = Path(__file__).resolve().parent.parent
IMG_ROOT = ROOT / "assets" / "images" / "cod"
HOOK_ROOT = IMG_ROOT / "_video_hooks"
OUT_ADS = ROOT / "dist_ads_1080x1920"
OUT_WEB = ROOT / "assets" / "videos" / "cod"
WORK = ROOT / "_tmp_render"

VOICE = "es-ES-ElviraNeural"
VOICE_RATE = "-6%"

# 15 videos = 3 products x 5 Muse angles
# STRICT Meta policy check: NO antes/despues, NO antiarrugas, NO antiacne,
# NO rejuvenecer, NO eliminar manchas, NO resultados garantizados.
JOBS = [
    # ================= ESPEJO LED RECARGABLE (32057) =================
    {
        "product": "espejo",
        "angle": "01_frena_pulgar",
        "label": "Espejo_01_FrenaElPulgar",
        "is_landing_hero": True,
        "silent": False,
        "slides": [
            (HOOK_ROOT / "espejo-hook-9x16.jpg", "zoom_in"),
            (IMG_ROOT / "espejo" / "imagen-1-hero.jpg", "pan_right"),
            (IMG_ROOT / "espejo" / "imagen-4-detalle.jpg", "zoom_out"),
            (IMG_ROOT / "espejo" / "imagen-3-escena.jpg", "zoom_in"),
            (IMG_ROOT / "espejo" / "imagen-2-beneficios.jpg", "zoom_in"),
        ],
        "script": (
            "¿Cansada de retocarte a oscuras en el coche? "
            "Toca una vez y enciende una luz LED uniforme con tres tonos regulables: cálida, neutra y fría. "
            "Es ultrafino, se sujeta al parasol en segundos y se recarga por USB C sin pilas. "
            "Envío en 24 horas en Península. Pídelo en KIVANELI contra reembolso por 29 con 99, o ahorra 2 euros con tarjeta."
        ),
    },
    {
        "product": "espejo",
        "angle": "02_duele_antes",
        "label": "Espejo_02_DueleAntesDeVender",
        "silent": False,
        "slides": [
            (HOOK_ROOT / "espejo-hook-9x16.jpg", "zoom_in"),
            (IMG_ROOT / "espejo" / "imagen-4-detalle.jpg", "pan_left"),
            (IMG_ROOT / "espejo" / "imagen-1-hero.jpg", "zoom_in"),
            (IMG_ROOT / "espejo" / "imagen-3-escena.jpg", "zoom_out"),
        ],
        "script": (
            "Salir con prisa y no ver nada en el espejo del coche arruina cualquier retoque rápido. "
            "Con el Espejo LED recargable de KIVANELI tienes luz clara y suave en cualquier momento del día. "
            "Solo toca el botón táctil, elige tu tono de luz y listo. "
            "Cero euros hoy contra reembolso y envío en 24 horas desde España."
        ),
    },
    {
        "product": "espejo",
        "angle": "03_sin_sonido",
        "label": "Espejo_03_SinSonido",
        "silent": True,
        "slides": [
            (HOOK_ROOT / "espejo-hook-9x16.jpg", "zoom_in"),
            (IMG_ROOT / "espejo" / "imagen-1-hero.jpg", "zoom_out"),
            (IMG_ROOT / "espejo" / "imagen-2-beneficios.jpg", "pan_right"),
            (IMG_ROOT / "espejo" / "imagen-3-escena.jpg", "zoom_in"),
        ],
        "visual_cards": [
            (0.2, 3.3, "¿Retocarte sin luz en el coche?"),
            (3.4, 7.0, "1 toque: 3 tonos LED regulables"),
            (7.1, 10.6, "Carga USB-C · Ultrafino · Sin pilas"),
            (10.7, 14.5, "29,99 € contra reembolso · -2 € tarjeta · 24h GLS"),
        ],
    },
    {
        "product": "espejo",
        "angle": "08_mata_duda",
        "label": "Espejo_08_MataLaDuda",
        "silent": False,
        "slides": [
            (IMG_ROOT / "espejo" / "imagen-1-hero.jpg", "zoom_in"),
            (IMG_ROOT / "espejo" / "imagen-2-beneficios.jpg", "zoom_out"),
            (IMG_ROOT / "espejo" / "imagen-4-detalle.jpg", "pan_right"),
            (IMG_ROOT / "espejo" / "imagen-3-escena.jpg", "zoom_in"),
        ],
        "script": (
            "¿Lleva pilas? No, se recarga por USB C en el propio coche o en casa. "
            "¿Vale para mi parasol? Mide 25 por 12 con 7 centímetros y se ajusta con correas en tres segundos, sin herramientas. "
            "Tres tonos de luz táctil, dos años de garantía y 14 días de devolución. "
            "Pídelo hoy en KIVANELI y paga al recibirlo en 24 horas."
        ),
    },
    {
        "product": "espejo",
        "angle": "10_vende_despues",
        "label": "Espejo_10_VendeElDespues",
        "silent": False,
        "slides": [
            (IMG_ROOT / "espejo" / "imagen-3-escena.jpg", "zoom_in"),
            (IMG_ROOT / "espejo" / "imagen-1-hero.jpg", "pan_left"),
            (IMG_ROOT / "espejo" / "imagen-2-beneficios.jpg", "zoom_in"),
            (IMG_ROOT / "espejo" / "imagen-4-detalle.jpg", "zoom_out"),
        ],
        "script": (
            "Imagina retocarte tranquila, con luz suave y sin sombras justo antes de entrar a una reunión o una cena. "
            "Así de cómodo es llevar el Espejo LED recargable de KIVANELI siempre listo en el coche o en tu bolsa de viaje. "
            "Envío 24 horas incluido desde España. Paga al recibir o ahorra 2 euros con tarjeta."
        ),
    },

    # ================= ORGANIZADOR MAQUILLAJE 2 CAJONES (8865) =================
    {
        "product": "organizador",
        "angle": "01_frena_pulgar",
        "label": "Organizador_01_FrenaElPulgar",
        "is_landing_hero": True,
        "silent": False,
        "slides": [
            (HOOK_ROOT / "organizador-hook-9x16.jpg", "zoom_in"),
            (IMG_ROOT / "organizador" / "imagen-1-hero.jpg", "zoom_out"),
            (IMG_ROOT / "organizador" / "imagen-3-escena.jpg", "pan_right"),
            (IMG_ROOT / "organizador" / "imagen-2-beneficios.jpg", "zoom_in"),
        ],
        "script": (
            "De un cajón imposible de cerrar a un tocador despejado en cinco minutos. "
            "El organizador acrílico de KIVANELI combina dos cajones con base antideslizante y una bandeja superior para brochas y labiales. "
            "Todo queda a la vista y fácil de limpiar. "
            "Envío 24 horas incluido por 34 con 99 contra reembolso, o 32 con 99 con tarjeta."
        ),
    },
    {
        "product": "organizador",
        "angle": "02_duele_antes",
        "label": "Organizador_02_DueleAntesDeVender",
        "silent": False,
        "slides": [
            (HOOK_ROOT / "organizador-hook-9x16.jpg", "zoom_in"),
            (IMG_ROOT / "organizador" / "imagen-2-beneficios.jpg", "pan_left"),
            (IMG_ROOT / "organizador" / "imagen-1-hero.jpg", "zoom_in"),
            (IMG_ROOT / "organizador" / "imagen-3-escena.jpg", "zoom_out"),
        ],
        "script": (
            "Perder diez minutos cada mañana buscando un labial o una brocha entre botes sueltos agota antes de empezar el día. "
            "Con dos cajones transparentes y compartimentos superiores, cada cosmético y cada joya tiene su sitio exacto. "
            "Recíbelo en 24 horas en Península y págalo al recibir en KIVANELI."
        ),
    },
    {
        "product": "organizador",
        "angle": "03_sin_sonido",
        "label": "Organizador_03_SinSonido",
        "silent": True,
        "slides": [
            (HOOK_ROOT / "organizador-hook-9x16.jpg", "zoom_in"),
            (IMG_ROOT / "organizador" / "imagen-1-hero.jpg", "zoom_out"),
            (IMG_ROOT / "organizador" / "imagen-2-beneficios.jpg", "pan_right"),
            (IMG_ROOT / "organizador" / "imagen-3-escena.jpg", "zoom_in"),
        ],
        "visual_cards": [
            (0.2, 3.3, "¿Maquillaje y brochas repartidos por todo el baño?"),
            (3.4, 7.0, "2 cajones antideslizantes + bandeja superior"),
            (7.1, 10.6, "Acrílico transparente · 19 × 11,2 × 16 cm"),
            (10.7, 14.5, "34,99 € contra reembolso · -2 € tarjeta · 24h GLS"),
        ],
    },
    {
        "product": "organizador",
        "angle": "08_mata_duda",
        "label": "Organizador_08_MataLaDuda",
        "silent": False,
        "slides": [
            (IMG_ROOT / "organizador" / "imagen-1-hero.jpg", "zoom_in"),
            (IMG_ROOT / "organizador" / "imagen-2-beneficios.jpg", "zoom_out"),
            (IMG_ROOT / "organizador" / "imagen-3-escena.jpg", "pan_left"),
        ],
        "script": (
            "¿Cabe en un lavabo o tocador pequeño? Sí, mide 19 por 11 con 2 y 16 de alto, pensado para aprovechar la altura sin ocupar media encimera. "
            "Sus dos cajones traen malla negra antideslizante y se limpia en segundos con un paño húmedo. "
            "Envío 24 horas desde España y pago contra reembolso en KIVANELI."
        ),
    },
    {
        "product": "organizador",
        "angle": "10_vende_despues",
        "label": "Organizador_10_VendeElDespues",
        "silent": False,
        "slides": [
            (IMG_ROOT / "organizador" / "imagen-3-escena.jpg", "zoom_in"),
            (IMG_ROOT / "organizador" / "imagen-1-hero.jpg", "pan_right"),
            (IMG_ROOT / "organizador" / "imagen-2-beneficios.jpg", "zoom_out"),
        ],
        "script": (
            "Qué gusto da empezar el día con un tocador limpio, luminoso y cada cosa en su lugar. "
            "Brochas arriba, maquillaje y joyas ordenados en sus cajones transparentes, listos al primer vistazo. "
            "Llévate uno por 34 con 99 o ahorra 14 con 99 en el pack de dos con envío 24 horas incluido."
        ),
    },

    # ================= LIMPIADOR FACIAL DE POROS RECARGABLE (31508) =================
    {
        "product": "limpiador",
        "angle": "01_frena_pulgar",
        "label": "Limpiador_01_FrenaElPulgar",
        "is_landing_hero": True,
        "silent": False,
        "slides": [
            (HOOK_ROOT / "limpiador-hook-9x16.jpg", "zoom_in"),
            (IMG_ROOT / "limpiador" / "imagen-1-hero.jpg", "zoom_out"),
            (IMG_ROOT / "limpiador" / "imagen-3-escena.jpg", "pan_right"),
            (IMG_ROOT / "limpiador" / "imagen-2-beneficios.jpg", "zoom_in"),
            (IMG_ROOT / "limpiador" / "imagen-4-detalles.jpg", "zoom_out"),
        ],
        "script": (
            "Dale un extra de comodidad a tu rutina facial diaria en solo tres minutos desde casa. "
            "Este limpiador facial recargable por USB es ligero, sin cables y con intensidad regulable para deslizarlo con suavidad sobre la piel húmeda. "
            "Envío en 24 horas en Península por 29 con 99 contra reembolso, o ahorra 2 euros con tarjeta en KIVANELI."
        ),
    },
    {
        "product": "limpiador",
        "angle": "02_duele_antes",
        "label": "Limpiador_02_DueleAntesDeVender",
        "silent": False,
        "slides": [
            (HOOK_ROOT / "limpiador-hook-9x16.jpg", "zoom_in"),
            (IMG_ROOT / "limpiador" / "imagen-3-escena.jpg", "pan_left"),
            (IMG_ROOT / "limpiador" / "imagen-1-hero.jpg", "zoom_in"),
            (IMG_ROOT / "limpiador" / "imagen-4-detalles.jpg", "zoom_out"),
        ],
        "script": (
            "Cuando llegas cansada a casa, hacer una rutina facial completa suele quedarse a medias por falta de tiempo. "
            "Con el limpiador facial recargable de KIVANELI solo humedeces el rostro, pulsas un botón y dedicas tres minutos cómodos a tu cuidado diario. "
            "Pídelo hoy sin pagar nada por adelantado y recíbelo en 24 horas."
        ),
    },
    {
        "product": "limpiador",
        "angle": "03_sin_sonido",
        "label": "Limpiador_03_SinSonido",
        "silent": True,
        "slides": [
            (HOOK_ROOT / "limpiador-hook-9x16.jpg", "zoom_in"),
            (IMG_ROOT / "limpiador" / "imagen-1-hero.jpg", "zoom_out"),
            (IMG_ROOT / "limpiador" / "imagen-2-beneficios.jpg", "pan_right"),
            (IMG_ROOT / "limpiador" / "imagen-3-escena.jpg", "zoom_in"),
        ],
        "visual_cards": [
            (0.2, 3.3, "Tu rutina facial diaria en 3 minutos"),
            (3.4, 7.0, "Recargable por USB · Intensidad regulable"),
            (7.1, 10.6, "Ligero (130 g) · Cómodo en casa o de viaje"),
            (10.7, 14.5, "29,99 € contra reembolso · -2 € tarjeta · 24h GLS"),
        ],
    },
    {
        "product": "limpiador",
        "angle": "08_mata_duda",
        "label": "Limpiador_08_MataLaDuda",
        "silent": False,
        "slides": [
            (IMG_ROOT / "limpiador" / "imagen-2-beneficios.jpg", "zoom_in"),
            (IMG_ROOT / "limpiador" / "imagen-4-detalles.jpg", "zoom_out"),
            (IMG_ROOT / "limpiador" / "imagen-3-escena.jpg", "pan_right"),
        ],
        "script": (
            "¿Duele o molesta? No, tiene varios niveles regulables para empezar siempre en el modo suave sobre la piel húmeda. "
            "¿Usa pilas? Tampoco: se recarga por USB y pesa solo 130 gramos, ideal para guardar en cualquier cajón o llevar de viaje. "
            "Garantía de dos años y envío 24 horas en KIVANELI."
        ),
    },
    {
        "product": "limpiador",
        "angle": "10_vende_despues",
        "label": "Limpiador_10_VendeElDespues",
        "silent": False,
        "slides": [
            (IMG_ROOT / "limpiador" / "imagen-3-escena.jpg", "zoom_in"),
            (IMG_ROOT / "limpiador" / "imagen-1-hero.jpg", "pan_left"),
            (IMG_ROOT / "limpiador" / "imagen-4-detalles.jpg", "zoom_in"),
        ],
        "script": (
            "Tu momento de calma al final del día: baño ordenado, tres minutos sin prisas y una rutina facial cómoda en casa. "
            "El limpiador facial recargable de KIVANELI se guarda limpio en segundos y siempre está listo por USB. "
            "Paga cero euros hoy contra reembolso o ahorra 2 euros con tarjeta."
        ),
    },
]

FORBIDDEN_WORDS = [
    "antes y después", "antes/después", "antiarrugas", "antiacné", "antiacne",
    "rejuvenecer", "eliminar manchas", "resultados garantizados"
]


def check_meta_compliance():
    for job in JOBS:
        text_blobs = [job.get("script", "")] + [c[2] for c in job.get("visual_cards", [])]
        joined = " ".join(text_blobs).lower()
        for bad in FORBIDDEN_WORDS:
            if bad in joined:
                raise RuntimeError(f"META COMPLIANCE VIOLATION ({bad}) in {job['label']}")


def ass_time(sec: float) -> str:
    sec = max(0.0, sec)
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    cs = int(round((sec - math.floor(sec)) * 100))
    if cs >= 100:
        s += 1
        cs = 0
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def esc_ass(s: str) -> str:
    return s.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")


def build_ass_header() -> str:
    return (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        "PlayResX: 1080\n"
        "PlayResY: 1920\n"
        "WrapStyle: 2\n"
        "ScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding\n"
        # Karaoke style: Active yellow/amber highlight (&H0038BDF8 -> warm amber &H001673F9), clean white secondary, crisp black border, wide safe margins L/R=110, V=300
        "Style: Karaoke,DejaVu Sans,62,&H0016A3FF,&H00FFFFFF,&H000A0A0A,&H96000000,-1,0,0,0,100,100,0,0,1,4.5,1.5,2,110,110,300,1\n"
        # Silent visual card style: bold white text in dark translucent box, safe L/R=110
        "Style: Card,DejaVu Sans,60,&H00FFFFFF,&H00FFFFFF,&H00111827,&HB40E1116,-1,0,0,0,100,100,0,0,3,18,0,2,110,110,340,1\n"
        # AI disclosure badge top-left safe zone
        "Style: AIBadge,DejaVu Sans,28,&H00F8FAFC,&H00F8FAFC,&H000E1116,&HA00E1116,-1,0,0,0,100,100,0.5,0,3,10,0,7,54,54,88,1\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )


async def synth_voice_with_words(text: str, mp3_path: Path):
    communicate = edge_tts.Communicate(text, VOICE, rate=VOICE_RATE, boundary="WordBoundary")
    words = []
    with open(mp3_path, "wb") as f:
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                start = chunk["offset"] / 10_000_000.0
                dur = chunk["duration"] / 10_000_000.0
                words.append({"text": chunk["text"], "start": start, "end": start + dur})
    return words


def get_audio_duration(mp3_path: Path) -> float:
    out = subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(mp3_path)
    ]).decode().strip()
    return float(out)


def write_karaoke_ass(ass_path: Path, words: list, total_dur: float):
    lines = [build_ass_header()]
    # Persistent subtle AI disclosure badge
    lines.append(f"Dialogue: 2,{ass_time(0)},{ass_time(total_dur)},AIBadge,,0,0,0,,Contenido generado con IA\n")

    # Group words into chunks of max 4 words / 26 chars so subtitles NEVER clip horizontally
    chunks = []
    cur = []
    cur_len = 0
    for w in words:
        t = w["text"].strip()
        if not t:
            continue
        if cur and (len(cur) >= 4 or cur_len + len(t) + 1 > 26 or (w["start"] - cur[-1]["end"]) > 0.45):
            chunks.append(cur)
            cur = []
            cur_len = 0
        cur.append(w)
        cur_len += len(t) + 1
    if cur:
        chunks.append(cur)

    for ch in chunks:
        c_start = ch[0]["start"]
        c_end = max(ch[-1]["end"] + 0.12, c_start + 0.35)
        parts = []
        prev_t = c_start
        for w in ch:
            gap_cs = max(0, int(round((w["start"] - prev_t) * 100)))
            dur_cs = max(8, int(round((w["end"] - w["start"]) * 100)))
            if gap_cs > 0:
                parts.append(f"{{\\k{gap_cs}}}")
            parts.append(f"{{\\kf{dur_cs}}}{esc_ass(w['text'])} ")
            prev_t = w["end"]
        line_txt = "".join(parts).strip()
        lines.append(f"Dialogue: 1,{ass_time(c_start)},{ass_time(c_end)},Karaoke,,0,0,0,,{line_txt}\n")

    ass_path.write_text("".join(lines), encoding="utf-8")


def write_visual_cards_ass(ass_path: Path, cards: list, total_dur: float):
    lines = [build_ass_header()]
    lines.append(f"Dialogue: 2,{ass_time(0)},{ass_time(total_dur)},AIBadge,,0,0,0,,Contenido generado con IA\n")
    for st, en, txt in cards:
        lines.append(f"Dialogue: 1,{ass_time(st)},{ass_time(en)},Card,,0,0,0,,{esc_ass(txt)}\n")
    ass_path.write_text("".join(lines), encoding="utf-8")


def render_slide_clip(img_path: Path, motion: str, dur: float, out_mp4: Path):
    fps = 30
    frames = max(30, int(round(dur * fps)))
    # Build vertical 1080x1920 background (blurred ambient fill) + crisp foreground photo with smooth Ken Burns motion
    # Works cleanly for both 9:16 vertical hooks and 1:1 square commercial graphics without cropping text!
    is_infographic = "beneficios" in img_path.name or "detalles" in img_path.name
    if is_infographic:
        vf = (
            f"split=2[bg][fg];"
            f"[bg]scale=540:960:force_original_aspect_ratio=increase,crop=540:960,boxblur=18:2,eq=brightness=0.06[bgb];"
            f"[fg]scale=510:510:force_original_aspect_ratio=decrease[fgs];"
            f"[bgb][fgs]overlay=(W-w)/2:(H-h)/2-45,"
            f"zoompan=z='min(1.06,1+0.0005*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=540x960:fps={fps},"
            f"scale=1080:1920:flags=lanczos,format=yuv420p"
        )
    else:
        if motion == "zoom_in":
            z_expr = "min(1.12,1+0.0009*on)"
            x_expr = "iw/2-(iw/zoom/2)"
            y_expr = "ih/2-(ih/zoom/2)"
        elif motion == "zoom_out":
            z_expr = "max(1.0,1.12-0.0009*on)"
            x_expr = "iw/2-(iw/zoom/2)"
            y_expr = "ih/2-(ih/zoom/2)"
        elif motion == "pan_right":
            z_expr = "1.10"
            x_expr = f"max(0,min(iw-iw/zoom,(iw-iw/zoom)*on/{frames}))"
            y_expr = "ih/2-(ih/zoom/2)"
        else:
            z_expr = "1.10"
            x_expr = f"max(0,min(iw-iw/zoom,(iw-iw/zoom)*(1-on/{frames})))"
            y_expr = "ih/2-(ih/zoom/2)"

        vf = (
            f"scale=620:1100:force_original_aspect_ratio=increase,crop=620:1100,"
            f"zoompan=z='{z_expr}':x='{x_expr}':y='{y_expr}':d={frames}:s=540x960:fps={fps},"
            f"scale=1080:1920:flags=lanczos,format=yuv420p"
        )

    subprocess.run([
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(img_path),
        "-vf", vf,
        "-frames:v", str(frames),
        "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
        str(out_mp4)
    ], check=True)


def concat_with_xfade(clips: list, clip_durs: list, out_mp4: Path, fade: float = 0.35):
    if len(clips) == 1:
        subprocess.run(["cp", str(clips[0]), str(out_mp4)], check=True)
        return
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    for c in clips:
        cmd += ["-i", str(c)]
    filters = []
    cur = "[0:v]"
    offset = clip_durs[0] - fade
    for i in range(1, len(clips)):
        nxt = f"[{i}:v]"
        out_label = f"[v{i}]" if i < len(clips) - 1 else "[vout]"
        filters.append(f"{cur}{nxt}xfade=transition=fade:duration={fade:.2f}:offset={offset:.2f}{out_label}")
        cur = out_label
        offset += clip_durs[i] - fade
    cmd += [
        "-filter_complex", ";".join(filters),
        "-map", "[vout]",
        "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
        str(out_mp4)
    ]
    subprocess.run(cmd, check=True)


async def render_job(job: dict):
    label = job["label"]
    print(f"=== Rendering {label} ===", flush=True)
    job_dir = WORK / label
    job_dir.mkdir(parents=True, exist_ok=True)

    mp3_path = job_dir / "voice.mp3"
    ass_path = job_dir / "subs.ass"

    if job["silent"]:
        total_dur = 14.8
        write_visual_cards_ass(ass_path, job["visual_cards"], total_dur)
    else:
        words = await synth_voice_with_words(job["script"], mp3_path)
        audio_dur = get_audio_duration(mp3_path)
        total_dur = audio_dur + 0.7
        write_karaoke_ass(ass_path, words, total_dur)

    slides = job["slides"]
    fade = 0.35
    n = len(slides)
    per_slide = (total_dur + fade * (n - 1)) / n

    slide_clips = []
    slide_durs = []
    for idx, (img_p, motion) in enumerate(slides):
        if not img_p.exists():
            raise FileNotFoundError(f"Missing image plate: {img_p}")
        clip_p = job_dir / f"slide_{idx}.mp4"
        render_slide_clip(img_p, motion, per_slide, clip_p)
        slide_clips.append(clip_p)
        slide_durs.append(per_slide)

    base_vid = job_dir / "base.mp4"
    concat_with_xfade(slide_clips, slide_durs, base_vid, fade=fade)

    final_ad = OUT_ADS / job["product"] / f"{label}_1080x1920.mp4"
    final_ad.parent.mkdir(parents=True, exist_ok=True)

    ass_escaped = str(ass_path).replace("\\", "/").replace(":", "\\:")
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(base_vid)]
    if job["silent"]:
        # Include silent AAC track for universal Meta/TikTok player compatibility
        cmd += ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100"]
    else:
        cmd += ["-i", str(mp3_path)]

    cmd += [
        "-vf", f"ass='{ass_escaped}'",
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "libx264", "-profile:v", "high", "-level", "4.1",
        "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "44100",
        "-movflags", "+faststart",
        "-shortest",
        str(final_ad)
    ]
    subprocess.run(cmd, check=True)
    size_mb = final_ad.stat().st_size / (1024 * 1024)
    print(f"  -> AD READY: {final_ad.name} ({size_mb:.2f} MB)", flush=True)

    # Generate lightweight web version for the landing hero player
    if job.get("is_landing_hero"):
        OUT_WEB.mkdir(parents=True, exist_ok=True)
        web_mp4 = OUT_WEB / f"{job['product']}-principal.mp4"
        subprocess.run([
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(final_ad),
            "-vf", "scale=720:1280",
            "-c:v", "libx264", "-profile:v", "main", "-preset", "medium", "-crf", "24", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
            "-movflags", "+faststart",
            str(web_mp4)
        ], check=True)
        w_mb = web_mp4.stat().st_size / (1024 * 1024)
        print(f"  -> WEB LANDING READY: {web_mp4.name} ({w_mb:.2f} MB)", flush=True)


async def main():
    check_meta_compliance()
    only_product = None
    if len(sys.argv) >= 3 and sys.argv[1] == "--product":
        only_product = sys.argv[2].strip().lower()
    target_jobs = [j for j in JOBS if (not only_product or j["product"] == only_product)]
    OUT_ADS.mkdir(parents=True, exist_ok=True)
    WORK.mkdir(parents=True, exist_ok=True)
    for job in target_jobs:
        await render_job(job)
    print(f"RENDERED {len(target_jobs)} ADS SUCCESSFULLY (product={only_product or 'all'}).", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
