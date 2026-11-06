#!/usr/bin/env python3
# Wortmarke „FORMWERK“ als Vektorbild (src/stil/bild/wortmarke.svg): die Glyphen einer frei lizenzierten Schrift
# (OFL oder Apache-2.0, kommerziell frei) werden zu Pfaden; ausgeliefert wird nur der gesetzte Schriftzug, nie die
# Schriftdatei. Darunter liegen versetzte Schattenlagen wie bei der früheren CSS-Wortmarke (21 px).
#
#   python3 scripts/wortmarke-svg.py SCHRIFT.(ttf|otf|woff|woff2) [--ziel DATEI] [--text FORMWERK] [--groesse 21]
#           [--sperrung 1] [--fuellung "#c0bfbc"] [--schatten "3:#0e00c9,2:#4d4d9f,1:#330066"]
#
# Die Lizenz der gewählten Schrift gehört neben die Datei (src/stil/bild/wortmarke-schrift-LIZENZ.txt) und in
# formwerk/NOTICE. Braucht fontTools (für .woff2 zusätzlich brotli).
import argparse
import pathlib

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

STANDARD_ZIEL = pathlib.Path(__file__).resolve().parent.parent / "src/stil/bild/wortmarke.svg"


def schatten_lesen(text: str) -> list[tuple[float, str]]:
    lagen = []
    for teil in filter(None, (t.strip() for t in text.split(","))):
        versatz, farbe = teil.split(":", 1)
        lagen.append((float(versatz), farbe))
    return sorted(lagen, key=lambda l: -l[0])  # hinten (größter Versatz) zuerst


def wortmarke(schrift: str, text: str, groesse: float, sperrung: float, fuellung: str, schatten: list[tuple[float, str]]) -> str:
    font = TTFont(schrift)
    glyphen, cmap = font.getGlyphSet(), font.getBestCmap()
    s = groesse / font["head"].unitsPerEm
    hmtx = font["hmtx"]
    zahl = lambda v: f"{v:.2f}".rstrip("0").rstrip(".")
    pfad, grenzen, x = SVGPathPen(glyphen, ntos=zahl), BoundsPen(glyphen), 0.0
    for z in text:
        name = cmap.get(ord(z))
        if name is None:
            raise SystemExit(f"Zeichen {z!r} fehlt in {schrift}")
        t = (s, 0, 0, -s, x, 0)  # y nach unten (SVG), Grundlinie bei 0
        glyphen[name].draw(TransformPen(pfad, t))
        glyphen[name].draw(TransformPen(grenzen, t))
        x += hmtx[name][0] * s + sperrung
    x0, y0, x1, y1 = grenzen.bounds
    versatz = max((v for v, _ in schatten), default=0)
    x0, y0, x1, y1 = x0 - 0.5, y0 - 0.5, x1 + versatz + 0.5, y1 + versatz + 0.5
    lagen = "".join(f'<use href="#z" x="{zahl(v)}" y="{zahl(v)}" fill="{f}"/>' for v, f in schatten)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.2f} {y0:.2f} {x1 - x0:.2f} {y1 - y0:.2f}" '
            f'width="{x1 - x0:.1f}" height="{y1 - y0:.1f}"><defs><path id="z" d="{pfad.getCommands()}"/></defs>{lagen}'
            f'<use href="#z" fill="{fuellung}"/></svg>\n')


def main() -> None:
    a = argparse.ArgumentParser(description="Wortmarke als SVG aus einer frei lizenzierten Schrift")
    a.add_argument("schrift")
    a.add_argument("--ziel", default=str(STANDARD_ZIEL))
    a.add_argument("--text", default="FORMWERK")
    a.add_argument("--groesse", type=float, default=21.0)
    a.add_argument("--sperrung", type=float, default=1.0)
    a.add_argument("--fuellung", default="#c0bfbc")
    a.add_argument("--schatten", default="3:#0e00c9,2:#4d4d9f,1:#330066")
    o = a.parse_args()
    svg = wortmarke(o.schrift, o.text, o.groesse, o.sperrung, o.fuellung, schatten_lesen(o.schatten))
    ziel = pathlib.Path(o.ziel)
    ziel.write_text(svg)
    print(f"{ziel}: {len(svg)} Bytes")


if __name__ == "__main__":
    main()
