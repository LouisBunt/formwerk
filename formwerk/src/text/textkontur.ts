// Text → Kontur2D (Text zu Objekt) – rein, ohne Kern und ohne DOM.
// Satz mit fontkit (Kerning aus GPOS bzw. kern, Ligaturen, variable Schriften über getVariation), Umrisse je Glyph
// als Pfadbefehle in Schrift-Einheiten (y nach oben). Daraus:
// - Größe: `hoehe` ist die Versalhöhe in mm (OS/2 sCapHeight, sonst die Höhe von „H“, sonst 0,7 em) – ein „H“ ist
//   also genau so hoch, unabhängig von der Schrift. skala = hoehe / Versalhöhe (mm je Schrift-Einheit).
// - Laufweite: `laufweite` mm zusätzlich nach jedem Zeichen außer dem letzten der Zeile (Vorschub = advance +
//   Kerning aus dem Satz, dazu die Laufweite).
// - Zeilen: getrennt an Zeilenumbrüchen und an „\n“ (zwei Zeichen, für das einzeilige Textfeld); Abstand der
//   Grundlinien = zeilenabstand × (ascent − descent + lineGap) der Schrift. Erste Grundlinie bei y = 0, weitere
//   darunter; Ausrichtung links/mitte/rechts je Zeile um x = 0.
// - Kursiv-Neigung: Scherung x += tan(kursiv) · (y − Grundlinie) je Zeile (für Schriften ohne Kursivschnitt).
// - Kurven: quadratische (TrueType) und kubische (CFF) Bézier gleichmäßig unterteilt, Teilzahl aus der Schranke des
//   Sehnenfehlers (|B''| ≤ 2·|P0 − 2P1 + P2| bzw. 6·max(…)): Abweichung ≤ toleranz (Standard SEHNEN_TOLERANZ) – auch
//   nach der Scherung.
// - Füllen: je Glyph NonZero (Regel von TrueType und CFF; Überlappungen variabler Schriften verschmelzen, Löcher
//   bleiben Löcher), danach alle Glyphen VEREINIGT – so macht eine Schrift mit uneinheitlich umlaufenden Glyphen
//   keine Löcher, wo sich Zeichen berühren (negative Laufweite).
// Fehlende Zeichen (Glyph 0 „.notdef“) werden nicht gezeichnet, behalten ihren Vorschub und stehen in `fehlend`.

import type { Font, Glyph, GlyphRun, PfadBefehl } from "fontkit";
import { ausRingen, grenzen, type Kontur2D, type P2, type Ring, runden, SEHNEN_TOLERANZ, vereinigen } from "../geometrie/kontur2d.ts";
import { tr } from "../sprache/sprache.ts";

export type Ausrichtung = "links" | "mitte" | "rechts";
export const AUSRICHTUNGEN: readonly Ausrichtung[] = ["links", "mitte", "rechts"];

export interface TextOptionen {
  hoehe: number; // Versalhöhe in mm
  laufweite?: number; // mm zusätzlich zwischen zwei Zeichen (negativ = enger)
  zeilenabstand?: number; // × natürliche Zeilenhöhe der Schrift
  kursiv?: number; // Neigung in Grad (positiv = nach rechts)
  ausrichtung?: Ausrichtung;
  toleranz?: number; // größte Sehnenabweichung in mm
  kerning?: boolean; // Standard an (GPOS „kern“ bzw. kern-Tabelle); aus: nur die Vorschübe (Prüfung, Sonderfälle)
  ebenen?: (glyph: number) => readonly number[]; // Farbschriften: Ebenen-Glyphen eines Glyphs ohne eigenen Umriss
}

export interface GlyphLage {
  zeichen: string;
  glyph: number; // Glyph-Id
  zeile: number;
  x: number; // Ursprung des Glyphs in mm (Grundlinie)
  y: number;
  vorschub: number; // mm bis zum nächsten Zeichen (ohne Laufweite)
  leer: boolean; // ohne Umriss (Leerzeichen)
  fehlt: boolean; // nicht in der Schrift (.notdef)
}
export interface Zeile {
  text: string;
  breite: number; // mm von der ersten Glyph-Grundlinie bis nach dem letzten Vorschub
  x0: number; // Beginn nach der Ausrichtung
  grundlinie: number; // y in mm
}
export interface TextErgebnis {
  kontur: Kontur2D; // Normalform
  skala: number; // mm je Schrift-Einheit
  versal: number; // Versalhöhe in Schrift-Einheiten
  groesse: number; // Schriftgröße (1 em) in mm
  zeilenhoehe: number; // Grundlinienabstand in mm
  zeilen: Zeile[];
  glyphen: GlyphLage[];
  fehlend: string[]; // Zeichen ohne Glyph (je Zeichen einmal)
  grenzen: { min: P2; max: P2 } | null;
  ohneSatz: string | null; // Satz ohne OpenType-Features, weil fontkit an der Schrift scheiterte (Grund)
}

export class TextFehler extends Error {
  code = "ungueltige_eingabe" as const;
  constructor(text: string) {
    super(text);
    this.name = "TextFehler";
  }
}

const MAX_TEILE = 4096; // je Kurvenstück; feiner ist auf dem Kontur-Raster (1e-4 mm) sinnlos
export const MAX_ZEICHEN = 2000;

/** Zeilen: echte Zeilenumbrüche oder „\n“ als zwei Zeichen (einzeiliges Textfeld). */
export const zeilenTeilen = (text: string): string[] => text.split(/\r\n|\r|\n|\\n/);

/** Versalhöhe in Schrift-Einheiten: OS/2 sCapHeight, sonst Höhe von „H“ (bzw. „I“, „E“), sonst 0,7 em. */
export function versalEinheiten(f: Pick<Font, "unitsPerEm" | "capHeight" | "hasGlyphForCodePoint" | "glyphForCodePoint">): number {
  const em = f.unitsPerEm;
  const cap = f.capHeight;
  if (typeof cap === "number" && cap > 0 && cap <= 2 * em) return cap;
  for (const cp of [0x48, 0x49, 0x45]) {
    if (!f.hasGlyphForCodePoint(cp)) continue;
    const b = f.glyphForCodePoint(cp).bbox;
    if (b.maxY > 0 && b.maxY <= 2 * em) return b.maxY;
  }
  return 0.7 * em;
}

/** Natürliche Zeilenhöhe (ascent − descent + lineGap) in Schrift-Einheiten; unbrauchbare Werte → 1,2 em. */
export function zeilenEinheiten(f: Pick<Font, "ascent" | "descent" | "lineGap" | "unitsPerEm">): number {
  const h = f.ascent - f.descent + Math.max(0, f.lineGap || 0);
  return Number.isFinite(h) && h > 0 && h < 10 * f.unitsPerEm ? h : 1.2 * f.unitsPerEm;
}

/** Pfadbefehle (Schrift-Einheiten) → geschlossene Ringe, Kurven unterteilt mit Sehnenfehler ≤ tol (Einheiten). */
export function pfadRinge(befehle: readonly PfadBefehl[], abbild: (x: number, y: number) => P2, tol: number): Ring[] {
  const ringe: Ring[] = [];
  let ring: P2[] = [];
  let sx = 0, sy = 0, cx = 0, cy = 0;
  const schliessen = () => {
    if (ring.length >= 3) ringe.push(ring);
    ring = [];
  };
  const hin = (x: number, y: number) => {
    ring.push(abbild(x, y));
    cx = x;
    cy = y;
  };
  const teile = (fehler: number) => Math.min(MAX_TEILE, Math.max(1, Math.ceil(Math.sqrt(fehler / tol))));
  for (const b of befehle) {
    const a = b.args;
    switch (b.command) {
      case "moveTo":
        schliessen();
        sx = a[0];
        sy = a[1];
        hin(a[0], a[1]);
        break;
      case "lineTo":
        hin(a[0], a[1]);
        break;
      case "quadraticCurveTo": {
        const [x1, y1, x2, y2] = a;
        const x0 = cx, y0 = cy;
        const n = teile(Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2) / 4);
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          hin(u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2);
        }
        break;
      }
      case "bezierCurveTo": {
        const [x1, y1, x2, y2, x3, y3] = a;
        const x0 = cx, y0 = cy;
        const m = Math.max(Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3));
        const n = teile((3 * m) / 4);
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          hin(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
        }
        break;
      }
      case "closePath":
        schliessen();
        cx = sx;
        cy = sy;
        break;
    }
  }
  schliessen();
  // Ein wiederholter Startpunkt (lineTo zurück zum Anfang vor closePath) ist für die Kontur gleichgültig
  return ringe;
}

const zeichenVon = (g: Glyph) => (g.codePoints?.length ? String.fromCodePoint(...g.codePoints) : "");

/** Text → Kontur in mm (erste Grundlinie y = 0, Ausrichtung um x = 0). */
export function textKontur(f: Font, text: string, o: TextOptionen): TextErgebnis {
  if (!(Number.isFinite(o.hoehe) && o.hoehe > 0)) throw new TextFehler(tr("Die Höhe muss größer als 0 sein"));
  if ([...text].length > MAX_ZEICHEN) throw new TextFehler(tr`Höchstens ${MAX_ZEICHEN} Zeichen`);
  const versal = versalEinheiten(f);
  const s = o.hoehe / versal;
  const laufweite = o.laufweite ?? 0;
  const zeilenabstand = o.zeilenabstand ?? 1;
  const kursiv = o.kursiv ?? 0;
  if (![laufweite, zeilenabstand, kursiv].every(Number.isFinite) || Math.abs(kursiv) >= 80) throw new TextFehler(tr("Laufweite, Zeilenabstand und Neigung müssen endliche Zahlen sein (Neigung unter 80°)"));
  const tan = Math.tan((kursiv * Math.PI) / 180);
  const zeilenhoehe = zeilenabstand * zeilenEinheiten(f) * s;
  const tol = (o.toleranz ?? SEHNEN_TOLERANZ) / s / (1 + Math.abs(tan));
  const ausrichtung = o.ausrichtung ?? "links";

  const glyphen: GlyphLage[] = [];
  const zeilen: Zeile[] = [];
  const fehlend = new Set<string>();
  let ohneSatz: string | null = null;
  const laeufe = zeilenTeilen(text).map((t, nr) => {
    let lauf: Pick<GlyphRun, "glyphs" | "positions">;
    try {
      lauf = t ? f.layout(t, o.kerning === false ? { kern: false } : undefined) : { glyphs: [], positions: [] };
    } catch (e) {
      // Fehlerhafte OpenType-Tabellen (GSUB/GPOS) oder ein Satzfehler in fontkit: Zeichen für Zeichen mit den
      // Vorschüben der Schrift setzen – ohne Kerning und Ligaturen, aber mit Umrissen
      ohneSatz = e instanceof Error ? e.message : String(e);
      lauf = einfacherSatz(f, t);
    }
    let x = 0;
    const lage: { g: Glyph; x: number; y: number; vorschub: number }[] = [];
    lauf.glyphs.forEach((g, i) => {
      const p = lauf.positions[i];
      lage.push({ g, x: x + p.xOffset * s, y: p.yOffset * s, vorschub: p.xAdvance * s });
      x += p.xAdvance * s + (i < lauf.glyphs.length - 1 ? laufweite : 0);
    });
    const grundlinie = -nr * zeilenhoehe;
    const x0 = ausrichtung === "links" ? 0 : ausrichtung === "mitte" ? -x / 2 : -x;
    zeilen.push({ text: t, breite: x, x0, grundlinie });
    return { lage, x0, grundlinie, nr };
  });

  const stuecke: Kontur2D[] = [];
  for (const { lage, x0, grundlinie, nr } of laeufe) {
    for (const { g, x, y, vorschub } of lage) {
      const fehlt = g.id === 0;
      const zeichen = zeichenVon(g);
      if (fehlt) fehlend.add(zeichen || "?");
      let befehle = fehlt ? [] : g.path.commands;
      if (!befehle.length && !fehlt && o.ebenen) befehle = o.ebenen(g.id).flatMap((id) => f.getGlyph(id)?.path.commands ?? []);
      const gx = x0 + x, gy = grundlinie + y;
      glyphen.push({ zeichen, glyph: g.id, zeile: nr, x: gx, y: gy, vorschub, leer: befehle.length === 0, fehlt });
      if (!befehle.length) continue;
      // Scherung um die Grundlinie der Zeile: Glyph-y (Einheiten) + Versatz im Satz
      const abbild = (px: number, py: number): P2 => {
        const hy = py * s + y;
        return [gx + px * s + tan * hy, grundlinie + hy];
      };
      const ringe = pfadRinge(befehle, abbild, tol);
      if (ringe.length) stuecke.push(ausRingen(ringe, "nonzero"));
    }
  }
  const kontur = stuecke.length === 0 ? [] : stuecke.length === 1 ? stuecke[0] : vereinigen(...stuecke);
  return { kontur, skala: s, versal, groesse: f.unitsPerEm * s, zeilenhoehe, zeilen, glyphen, fehlend: [...fehlend], grenzen: grenzen(kontur), ohneSatz };
}

// Satz ohne OpenType-Features: je Zeichen das Glyph aus der cmap, Vorschub aus hmtx
function einfacherSatz(f: Font, t: string): Pick<GlyphRun, "glyphs" | "positions"> {
  const glyphs = [...t].map((c) => f.glyphForCodePoint(c.codePointAt(0)!));
  return { glyphs, positions: glyphs.map((g) => ({ xAdvance: g.advanceWidth, yAdvance: 0, xOffset: 0, yOffset: 0 })) };
}

/** Kontur verschieben, um ganze Rasterschritte (bleibt so in Normalform). */
export function verschieben(k: Kontur2D, dx: number, dy: number): Kontur2D {
  dx = runden(dx);
  dy = runden(dy);
  const r = (ring: Ring): Ring => ring.map(([x, y]): P2 => [x + dx, y + dy]);
  return k.map((t) => ({ aussen: r(t.aussen), loecher: t.loecher.map(r) }));
}
