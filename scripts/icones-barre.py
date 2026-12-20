#!/usr/bin/env python3
"""Icônes de la barre d'état de l'application de bureau (lot D3, RG_37_55).

Le logo du cockpit (planète, orbite, lune) en trois états, avec le nombre de tâches en cours en pastille :
  repos          gris : aucune tâche de l'utilisateur ne tourne ;
  actif-N        couleurs du logo et pastille verte N (1 à 9, puis « 9+ ») ;
  alerte[-N]     un runner de l'utilisateur est hors ligne : point rouge à la place de la lune, pastille si des tâches tournent.

Rendu en 64 × 64 (le système réduit) dans desktop/src-tauri/icons/barre/. Les PNG sont versionnés : ce script ne sert
qu'à les refaire. Dépendance : pip install cairocffi (et une police sans empattement grasse, Fira Sans ou DejaVu Sans).
"""
import math
import pathlib
import sys

import cairocffi as cairo

S = 64
OUT = pathlib.Path(__file__).resolve().parent.parent / "desktop" / "src-tauri" / "icons" / "barre"
CYAN, VIOLET = (0x4C / 255, 0xC9 / 255, 0xF0 / 255), (0x7C / 255, 0x6C / 255, 0xFF / 255)
GRIS_A, GRIS_B = (0x9A / 255, 0xA3 / 255, 0xB4 / 255), (0x6E / 255, 0x78 / 255, 0x8C / 255)
LUNE = (0xE7 / 255, 0xEC / 255, 0xFF / 255)
VERT, VERT_TEXTE = (0x34 / 255, 0xD3 / 255, 0x99 / 255), (0x05 / 255, 0x2E / 255, 0x1F / 255)
ROUGE = (0xEF / 255, 0x44 / 255, 0x44 / 255)
CONTOUR = (0x0B / 255, 0x12 / 255, 0x20 / 255)


def gradient(a, b):
    g = cairo.LinearGradient(0, 0, S, S)
    g.add_color_stop_rgb(0, *a)
    g.add_color_stop_rgb(1, *b)
    return g


def logo(ctx, couleurs, lune):
    k = S / 32  # le logo du cockpit est dessiné dans 32 × 32 : planète, puis orbite par-dessus, puis lune
    paint = gradient(*couleurs)
    ctx.arc(16 * k, 16 * k, 7.4 * k, 0, 2 * math.pi)
    ctx.set_source(paint)
    ctx.fill()
    ctx.save()
    ctx.translate(16 * k, 16 * k)
    ctx.rotate(math.radians(-24))
    ctx.scale(14 * k, 5.5 * k)
    ctx.arc(0, 0, 1, 0, 2 * math.pi)
    ctx.restore()
    ctx.set_line_width(2.4 * k)
    ctx.set_source(paint)
    ctx.stroke()
    if lune:
        ctx.arc(28 * k, 10.7 * k, 2.4 * k, 0, 2 * math.pi)
        ctx.set_source_rgb(*LUNE)
        ctx.fill()


def point(ctx, x, y, r, couleur):
    ctx.arc(x, y, r + 3, 0, 2 * math.pi)  # liseré sombre : le point reste net sur une barre claire comme sombre
    ctx.set_source_rgb(*CONTOUR)
    ctx.fill()
    ctx.arc(x, y, r, 0, 2 * math.pi)
    ctx.set_source_rgb(*couleur)
    ctx.fill()


def pastille(ctx, texte):
    r, w = 12.5, (0 if len(texte) == 1 else 9)  # « 9+ » : pastille allongée de w
    x, y = S - r - 3.5 - w / 2, S - r - 3.5
    for rayon, couleur in ((r + 3, CONTOUR), (r, VERT)):  # liseré sombre, puis la pastille
        ctx.new_path()
        ctx.arc(x - w / 2, y, rayon, math.pi / 2, 3 * math.pi / 2)
        ctx.arc(x + w / 2, y, rayon, -math.pi / 2, math.pi / 2)
        ctx.close_path()
        ctx.set_source_rgb(*couleur)
        ctx.fill()
    ctx.select_font_face(police(), cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
    ctx.set_font_size(19 if len(texte) == 1 else 17)
    xb, yb, tw, th, _, _ = ctx.text_extents(texte)
    ctx.move_to(x - tw / 2 - xb, y - th / 2 - yb)
    ctx.set_source_rgb(*VERT_TEXTE)
    ctx.show_text(texte)


_POLICE = None


def police():
    global _POLICE
    if _POLICE is None:
        import subprocess

        familles = subprocess.run(["fc-list", ":", "family"], capture_output=True, text=True).stdout
        _POLICE = next((f for f in ("Fira Sans", "Inter", "DejaVu Sans") if f in familles), "sans-serif")
    return _POLICE


def icone(nom, couleurs, lune, alerte, texte):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, S, S)
    ctx = cairo.Context(surf)
    ctx.set_antialias(cairo.ANTIALIAS_BEST)
    logo(ctx, couleurs, lune)
    if alerte:
        point(ctx, S - 10, 10, 7, ROUGE)
    if texte:
        pastille(ctx, texte)
    surf.write_to_png(str(OUT / f"{nom}.png"))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    comptes = [str(n) for n in range(1, 10)] + ["9+"]
    icone("repos", (GRIS_A, GRIS_B), True, False, None)
    icone("alerte", (GRIS_A, GRIS_B), False, True, None)
    for c in comptes:
        n = c.replace("+", "plus")
        icone(f"actif-{n}", (CYAN, VIOLET), True, False, c)
        icone(f"alerte-{n}", (CYAN, VIOLET), False, True, c)
    print(f"{2 + 2 * len(comptes)} icônes dans {OUT} (police des pastilles : {police()})", file=sys.stderr)


if __name__ == "__main__":
    main()
