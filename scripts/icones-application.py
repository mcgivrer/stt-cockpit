#!/usr/bin/env python3
"""Icônes de l'application de bureau : le logo du cockpit (planète, orbite, lune), le même que l'interface web
(LOGO dans web/app.js) et la barre d'état (scripts/icones-barre.py), sur une tuile sombre aux coins arrondis.

Écrit dans desktop/src-tauri/icons/ :
  32x32.png, 48x48.png, 64x64.png, 128x128.png, 256x256.png, icon.png (512) : Linux (hicolor), fenêtre (la 256), AppImage ;
  128x128@2x.png : macOS ;
  icon.ico : Windows (16 à 256) ;  icon.icns : macOS (16 à 1024).
Chaque taille est dessinée à sa résolution (vectoriel), pas réduite d'une grande image : les petites restent nettes.
Les fichiers sont versionnés : ce script ne sert qu'à les refaire. Dépendances : pip install cairocffi pillow.
"""
import io
import math
import pathlib

import cairocffi as cairo
from PIL import Image

OUT = pathlib.Path(__file__).resolve().parent.parent / "desktop" / "src-tauri" / "icons"
CYAN, VIOLET = (0x4C / 255, 0xC9 / 255, 0xF0 / 255), (0x7C / 255, 0x6C / 255, 0xFF / 255)
LUNE = (0xE7 / 255, 0xEC / 255, 0xFF / 255)
FOND_HAUT, FOND_BAS = (0x1D / 255, 0x29 / 255, 0x50 / 255), (0x0A / 255, 0x0F / 255, 0x1E / 255)  # --surface-3, --bg
BORD = (0x2F / 255, 0x3E / 255, 0x6E / 255)  # --border-2


def tuile(ctx, s):
    """Carré aux coins arrondis (22 %), dégradé du thème sombre du cockpit, liseré discret."""
    m, r = s * 0.06, s * 0.22  # marge : la grille des icônes macOS, et de l'air dans les menus Linux
    x0, y0, x1, y1 = m, m, s - m, s - m
    ctx.new_path()
    ctx.arc(x1 - r, y0 + r, r, -math.pi / 2, 0)
    ctx.arc(x1 - r, y1 - r, r, 0, math.pi / 2)
    ctx.arc(x0 + r, y1 - r, r, math.pi / 2, math.pi)
    ctx.arc(x0 + r, y0 + r, r, math.pi, 3 * math.pi / 2)
    ctx.close_path()
    g = cairo.LinearGradient(0, y0, 0, y1)
    g.add_color_stop_rgb(0, *FOND_HAUT)
    g.add_color_stop_rgb(1, *FOND_BAS)
    ctx.set_source(g)
    ctx.fill_preserve()
    ctx.set_line_width(max(1.0, s * 0.012))
    ctx.set_source_rgb(*BORD)
    ctx.stroke()


def logo(ctx, s, part):
    """Le logo, dessiné dans 32 × 32 comme le SVG de l'interface, occupant `part` de la tuile."""
    k = s * part / 32
    o = (s - 32 * k) / 2
    paint = cairo.LinearGradient(o, o, o + 32 * k, o + 32 * k)
    paint.add_color_stop_rgb(0, *CYAN)
    paint.add_color_stop_rgb(1, *VIOLET)
    c = lambda v: o + v * k  # noqa: E731
    ctx.arc(c(16), c(16), 6.5 * k, 0, 2 * math.pi)
    ctx.set_source(paint)
    ctx.fill()
    ctx.save()
    ctx.translate(c(16), c(16))
    ctx.rotate(math.radians(-24))
    ctx.scale(14 * k, 5.5 * k)
    ctx.arc(0, 0, 1, 0, 2 * math.pi)
    ctx.restore()
    ctx.set_line_width(max(1.6 * k, 1.2))  # l'orbite garde au moins un pixel et demi aux petites tailles
    ctx.set_source(paint)
    ctx.stroke()
    ctx.arc(c(28.2), c(10.6), max(1.8 * k, 1.1), 0, 2 * math.pi)
    ctx.set_source_rgb(*LUNE)
    ctx.fill()


def rendu(s):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, s, s)
    ctx = cairo.Context(surf)
    ctx.set_antialias(cairo.ANTIALIAS_BEST)
    tuile(ctx, s)
    # Aux petites tailles, le logo prend plus de place dans la tuile pour rester lisible.
    logo(ctx, s, 0.80 if s <= 32 else 0.76 if s <= 64 else 0.72)
    buf = io.BytesIO()
    surf.write_to_png(buf)
    return Image.open(io.BytesIO(buf.getvalue())).convert("RGBA")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, s in (("32x32.png", 32), ("48x48.png", 48), ("64x64.png", 64), ("128x128.png", 128), ("256x256.png", 256), ("128x128@2x.png", 256), ("icon.png", 512)):
        rendu(s).save(OUT / name)
    ico = [16, 24, 32, 48, 64, 128, 256]
    rendu(256).save(OUT / "icon.ico", sizes=[(n, n) for n in ico], append_images=[rendu(n) for n in ico[:-1]])
    rendu(1024).save(OUT / "icon.icns")
    print(f"icônes écrites dans {OUT}")


if __name__ == "__main__":
    main()
