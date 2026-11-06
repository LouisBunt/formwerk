// Farben der 3D-Ansicht als Tokens (greifen-synthese.md §3.2, Gr1) und die Tönung der Körper.
// - Tokens: `--ansicht-*` aus dem CSS (fehlt einer, gilt der Akzent bzw. der Standard). Ansicht2.farbenSetzen färbt
//   damit Gizmo, Bettachsen, Kanten, Töne und Umriss neu; das spätere Themen-Paket setzt nur die Variablen.
// - Tönung: Hover und Auswahl eines ganzen Körpers laufen nur über Uniforms (Materialfarbe als Faktor auf die
//   Eckpunktfarbe, dazu etwas emissive; Kantenfarbe und -breite). Der Eckpunkt-Farbpuffer gehört allein den
//   Flächen (Flächenauswahl, Flächen-Hover) und wird nur geschrieben und hochgeladen, wenn sich deren Färbung
//   ändert – bei einem Flächenwechsel nur die beiden betroffenen Bereiche. Ein Hover über einen Körper mit
//   5000 Flächen lädt also nichts hoch (greifen-test.ts misst das an der Version des Puffers).

import * as THREE from "three";
import type { Tag } from "../../kern2/protokoll.ts";
import type { AuswahlModus } from "../zustand.ts";

export interface AnsichtFarben {
  achseX: number; // Gizmo-Pfeile und Bettachsen (0xRRGGBB, sRGB wie im CSS)
  achseY: number;
  achseZ: number;
  griffAktiv: number; // überfahrener oder gegriffener Griff
  hover: number; // Kanten beim Hover (Standard: Akzent hell)
  auswahl: number; // Kanten der Auswahl (Standard: Akzent)
  hoverTon: number; // Tönung des ganzen Körpers bzw. der Fläche beim Hover
  auswahlTon: number; // Tönung der Auswahl
  umrissHover: number;
  umrissAuswahl: number;
  beruehrung: number; // für Fang/Ablegen (G10), Vorschau-Ziel und -Werkzeug (G5b)
  ziel: number;
  werkzeug: number;
  fang: number; // F11 A1: Fangsymbol am Zeiger, u/v-Hilfslinien
  ebene: number; // F11 A2: Konstruktionsebenen (Füllung 10 %, Rahmen 70 %)
  // F14 (Farbwelten): bisher fest eingebaut
  koerper: number; // Grundfarbe eines Körpers ohne eigene Farbe
  kante: number; // Kanten ohne Hervorhebung
  rasterFein: number;
  rasterGrob: number;
  licht: number; // Fülllicht (gegenüber der Sonne)
  region: number; // Regionen (Flächen aus geschlossenen Kurven)
  vorschau: number; // Kanten der Vorschau
  hilfe: number; // Hilfslinien
  kurve: number;
  skizzeFrei: number; // F11 B1: Skizzenelemente im Skizzenmodus – unterbestimmt
  skizzeFest: number; // … voll bestimmt
  fehler: number; // … Konflikt; Trimmen-Hervorhebung
  schnitt: number; // F14 B5: Schnittfläche des Schnittreglers
  lichtStaerke: number; // Zahl, kein Farbwert (--ansicht-licht-staerke)
}

export const STANDARD_FARBEN: Readonly<AnsichtFarben> = Object.freeze({
  achseX: 0xe5484d,
  achseY: 0x46c46e,
  achseZ: 0x4a8cf0,
  griffAktiv: 0xffe066,
  hover: 0xc084fc,
  auswahl: 0xa855f7,
  hoverTon: 0xd8c4f5,
  auswahlTon: 0xa855f7,
  umrissHover: 0xc084fc,
  umrissAuswahl: 0xa855f7,
  beruehrung: 0xf59e0b,
  ziel: 0x38bdf8,
  werkzeug: 0xf87171,
  fang: 0xc084fc,
  ebene: 0x2dd4bf,
  koerper: 0xb8bfcc,
  kante: 0x1a1e24,
  rasterFein: 0x4a5462,
  rasterGrob: 0x7f8a99,
  licht: 0xc9b6e8,
  region: 0xa855f7,
  vorschau: 0xa855f7,
  hilfe: 0xc084fc,
  kurve: 0xcdd3dc,
  skizzeFrei: 0x7dd3fc,
  skizzeFest: 0xe6e8eb,
  fehler: 0xf87171,
  schnitt: 0x7c3aed,
  lichtStaerke: 0.35,
});

// Je Farbe die CSS-Variablen in dieser Reihenfolge; die erste lesbare gewinnt, sonst der Standard
export const FARB_TOKENS: Readonly<Record<keyof AnsichtFarben, readonly string[]>> = Object.freeze({
  achseX: ["--ansicht-achse-x"],
  achseY: ["--ansicht-achse-y"],
  achseZ: ["--ansicht-achse-z"],
  griffAktiv: ["--ansicht-griff-aktiv"],
  hover: ["--ansicht-hover", "--accent-hi"],
  auswahl: ["--ansicht-auswahl", "--accent"],
  hoverTon: ["--ansicht-hover-ton"],
  auswahlTon: ["--ansicht-auswahl-ton", "--ansicht-auswahl", "--accent"],
  umrissHover: ["--ansicht-umriss-hover", "--ansicht-hover", "--accent-hi"],
  umrissAuswahl: ["--ansicht-umriss-auswahl", "--ansicht-auswahl", "--accent"],
  beruehrung: ["--ansicht-beruehrung"],
  ziel: ["--ansicht-ziel"],
  werkzeug: ["--ansicht-werkzeug"],
  fang: ["--ansicht-fang", "--accent-hi"],
  ebene: ["--ansicht-ebene"],
  koerper: ["--ansicht-koerper"],
  kante: ["--ansicht-kante"],
  rasterFein: ["--ansicht-raster-fein"],
  rasterGrob: ["--ansicht-raster-grob"],
  licht: ["--ansicht-licht"],
  region: ["--ansicht-region", "--accent"],
  vorschau: ["--ansicht-vorschau", "--accent"],
  hilfe: ["--ansicht-hilfe", "--accent-hi"],
  kurve: ["--ansicht-kurve", "--text-quiet"],
  skizzeFrei: ["--ansicht-skizze-frei"],
  skizzeFest: ["--ansicht-skizze-fest", "--text"],
  fehler: ["--ansicht-fehler"],
  schnitt: ["--ansicht-schnitt"],
  lichtStaerke: ["--ansicht-licht-staerke"],
});

const kanal = (s: string, max: number): number => {
  const prozent = s.endsWith("%");
  const v = Number.parseFloat(s);
  if (!Number.isFinite(v)) return Number.NaN;
  return Math.round(Math.min(1, Math.max(0, prozent ? v / 100 : v / max)) * 255);
};

function hslZuRgb(h: number, s: number, l: number): number {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return (Math.round(f(0) * 255) << 16) | (Math.round(f(8) * 255) << 8) | Math.round(f(4) * 255);
}

// CSS-Farbtext → 0xRRGGBB (sRGB), null wenn nicht lesbar. Kann #rgb/#rgba/#rrggbb/#rrggbbaa, rgb()/rgba() und
// hsl()/hsla() mit Kommas oder Leerzeichen (Alpha wird ignoriert) und die CSS-Farbnamen. Anderes (oklch, color-mix …)
// gilt als nicht lesbar – dann greift der nächste Token bzw. der Standard, statt still eine falsche Farbe zu zeigen.
export function farbeLesen(text: string | null | undefined): number | null {
  const t = (text ?? "").trim().toLowerCase();
  if (!t) return null;
  const hex = /^#([0-9a-f]+)$/.exec(t)?.[1];
  if (hex !== undefined) {
    if (hex.length === 3 || hex.length === 4) return Number.parseInt(hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2], 16);
    if (hex.length === 6 || hex.length === 8) return Number.parseInt(hex.slice(0, 6), 16);
    return null;
  }
  const fn = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(t);
  if (fn) {
    const teile = fn[2].split(/[\s,/]+/).filter(Boolean);
    if (teile.length < 3 || teile.length > 4) return null;
    if (fn[1].startsWith("rgb")) {
      const k = teile.slice(0, 3).map((s) => kanal(s, 255));
      return k.some(Number.isNaN) ? null : (k[0] << 16) | (k[1] << 8) | k[2];
    }
    const h = Number.parseFloat(teile[0].replace(/deg$/, ""));
    const s = Number.parseFloat(teile[1]) / 100, l = Number.parseFloat(teile[2]) / 100;
    if (![h, s, l].every(Number.isFinite) || !teile[1].endsWith("%") || !teile[2].endsWith("%")) return null;
    return hslZuRgb(((h % 360) + 360) % 360, Math.min(1, Math.max(0, s)), Math.min(1, Math.max(0, l)));
  }
  const name = (THREE.Color.NAMES as Record<string, number>)[t];
  return name ?? null;
}

// Liest die Tokens (über getComputedStyle, Variablen erben vom :root) – auch aus einem Stil-Objekt (Tests)
export type CssQuelle = Element | { getPropertyValue(name: string): string };
export function farbenAusCss(q: CssQuelle): AnsichtFarben {
  const stil = "getPropertyValue" in q ? q : getComputedStyle(q);
  const f: AnsichtFarben = { ...STANDARD_FARBEN };
  for (const k of Object.keys(FARB_TOKENS) as (keyof AnsichtFarben)[])
    for (const name of FARB_TOKENS[k]) {
      if (k === "lichtStaerke") {
        const z = Number.parseFloat(stil.getPropertyValue(name));
        if (Number.isFinite(z) && z >= 0 && z <= 10) {
          f[k] = z;
          break;
        }
        continue;
      }
      const v = farbeLesen(stil.getPropertyValue(name));
      if (v !== null) {
        f[k] = v;
        break;
      }
    }
  return f;
}

export const gleicheFarben = (a: AnsichtFarben, b: AnsichtFarben): boolean => (Object.keys(FARB_TOKENS) as (keyof AnsichtFarben)[]).every((k) => a[k] === b[k]);

// ── Hover ────────────────────────────────────────────────────────────────
// Was der Mauszeiger meint – dasselbe, was ein Klick wählen würde (bindung2.ts auswahlKlick): im Körper-Modus der
// ganze Körper, im Flächen-Modus die Fläche, im Kanten-Modus die Kante (eine Fläche wählt dort den Körper),
// im Kurven-Modus keine Körper. Kurven und Regionen sind in jedem Modus als Ganzes wählbar.
export interface Hover {
  objekt?: string;
  flaeche?: Tag;
  kante?: Tag;
}
export type HoverArt = "ganz" | "flaeche" | "kante";
export const hoverArt = (h: Hover): HoverArt | null => (!h.objekt ? null : h.kante !== undefined ? "kante" : h.flaeche !== undefined ? "flaeche" : "ganz");

export function hoverZiel(modus: AuswahlModus, t: { art: string; objekt?: string; flaeche?: Tag; kante?: Tag }): Hover {
  if (!t.objekt) return {};
  if (t.art === "ebene") return modus === "koerper" ? { objekt: t.objekt } : {}; // Konstruktionsebene (F11 A2)
  if (t.art !== "koerper") return t.art === "kurve" || t.art === "region" ? { objekt: t.objekt } : {};
  if (modus === "kurve") return {};
  if (modus === "flaeche" && t.flaeche !== undefined) return { objekt: t.objekt, flaeche: t.flaeche };
  if (modus === "kante" && t.kante !== undefined) return { objekt: t.objekt, kante: t.kante };
  return { objekt: t.objekt };
}

// ── Tönung eines Körpers ───────────────────────────────────────────────
export type Ton = "auswahl" | "hover" | null;

export const KOERPER_GRUND = STANDARD_FARBEN.koerper; // Eckpunktfarbe eines Körpers ohne Hervorhebung (Runde 1; die Farbwelt setzt --ansicht-koerper)
export const KANTE_GRUND = STANDARD_FARBEN.kante;
export const KANTEN_BREITE = { grund: 1.4, hover: 2.2, auswahl: 2.6 } as const; // px
// anteil: so weit geht die Grundfarbe zum Ton (wie bisher: Hover 50 %, Auswahl 65 %); leuchten: emissive-Anteil des
// Tons, damit auch die Schattenseite sichtbar mitleuchtet („der Körper leuchtet als Ganzes“)
export const TON_STAERKE = { hover: { anteil: 0.5, leuchten: 0.06 }, auswahl: { anteil: 0.65, leuchten: 0.1 } } as const;

// Materialfarbe als Faktor auf die Eckpunktfarbe (three.js multipliziert beide): Grund · Faktor = Grund + (Ziel −
// Grund) · anteil, linear gerechnet wie Color.lerp. Werte über 1 sind erlaubt (Uniform, kein Klemmen im Shader).
export function tonFaktor(ziel: number, anteil: number, aus = new THREE.Color(), grundfarbe = KOERPER_GRUND): THREE.Color {
  const z = new THREE.Color(ziel);
  const g = new THREE.Color(grundfarbe);
  aus.r = 1 + (z.r / g.r - 1) * anteil;
  aus.g = 1 + (z.g / g.g - 1) * anteil;
  aus.b = 1 + (z.b / g.b - 1) * anteil;
  return aus;
}

// Flächenfärbung: gewählte Flächen in der Auswahl-Tönung, die überfahrene darüber in der Hover-Tönung
export interface FlaechenFarben {
  gewaehlt?: ReadonlySet<Tag>;
  hover?: Tag;
}

interface Kantenfarbe {
  color: THREE.Color;
  linewidth: number;
}

export class KoerperFaerbung {
  readonly material: THREE.MeshStandardMaterial;
  readonly farben: THREE.BufferAttribute;
  readonly kanten: Kantenfarbe;
  hochgeladen?: () => void; // nach jedem echten Hochladen des Puffers (Zähler der Ansicht)
  private bereiche: ReadonlyMap<Tag, readonly [number, number]>;
  private ton: Ton | undefined = undefined; // undefined: noch nie gesetzt
  private tonStand = -1;
  // So steht der Puffer: je getönter Fläche ihre Farbe (Tag → 0xRRGGBB); fehlt sie, trägt sie die Grundfarbe
  private gemalt = new Map<Tag, number>();
  private pufferStand = -1;
  // Was beim nächsten Hochladen ansteht: Teilbereiche, der ganze Puffer oder nichts. Mehrere Änderungen vor dem
  // nächsten Bild sammeln ihre Bereiche (three.js leert sie erst nach dem Hochladen); steht schon der ganze Puffer
  // an, darf kein Bereich ihn auf einen Teil verkürzen. Neu = ganz (das erste Zeichnen lädt alles).
  private ausstehend: "nichts" | "teil" | "ganz" = "ganz";
  private grundfarbe = KOERPER_GRUND; // so steht der Puffer
  private eigene: number | null = null; // eigene Objektfarbe; sonst gilt das Token „Körper“ der Farbwelt

  constructor(t: { material: THREE.MeshStandardMaterial; farben: THREE.BufferAttribute; kanten: Kantenfarbe; bereiche: ReadonlyMap<Tag, readonly [number, number]> }) {
    this.material = t.material;
    this.farben = t.farben;
    this.kanten = t.kanten;
    this.bereiche = t.bereiche;
    // Grundfarbe vor dem ersten Hochladen
    const a = this.farben.array as Float32Array;
    const c = new THREE.Color(KOERPER_GRUND);
    for (let i = 0; i + 2 < a.length; i += 3) c.toArray(a, i);
    // three.js ruft das nach bufferData (erstes Zeichnen) und nach bufferSubData; Bereiche sind danach erledigt
    this.farben.onUpload(() => {
      this.farben.clearUpdateRanges();
      this.ausstehend = "nichts";
      this.hochgeladen?.();
    });
  }

  // Setzt Ton und Flächenfärbung; `stand` zählt die Farbtabellen (farbenSetzen) – ein neuer Stand färbt neu.
  // Liefert, ob der Puffer neu hochgeladen werden muss.
  setzen(ton: Ton, flaechen: FlaechenFarben, f: AnsichtFarben, stand: number): boolean {
    const grund = this.eigene ?? f.koerper;
    const neuGemalt = grund !== this.grundfarbe;
    if (neuGemalt) this.grundAnwenden(grund);
    if (ton !== this.ton || stand !== this.tonStand) {
      this.ton = ton;
      this.tonStand = stand;
      const m = this.material;
      if (ton === null) {
        m.color.setRGB(1, 1, 1);
        m.emissive.setRGB(0, 0, 0);
      } else {
        const ziel = ton === "auswahl" ? f.auswahlTon : f.hoverTon;
        tonFaktor(ziel, TON_STAERKE[ton].anteil, m.color, f.koerper);
        m.emissive.setHex(ziel).multiplyScalar(TON_STAERKE[ton].leuchten);
      }
      this.kanten.color.setHex(ton === "auswahl" ? f.auswahl : ton === "hover" ? f.hover : f.kante);
      this.kanten.linewidth = ton === null ? KANTEN_BREITE.grund : KANTEN_BREITE[ton];
    }
    return this.flaechenMalen(flaechen, f, stand) || neuGemalt;
  }

  // Objektfarbe bleibt auch nach Hover und Flächenauswahl erhalten (F8); null = die Grundfarbe der Farbwelt. Wirkt im
  // nächsten setzen().
  grundfarbeSetzen(farbe: number | null) {
    this.eigene = farbe;
  }

  private grundAnwenden(farbe: number) {
    this.grundfarbe = farbe;
    const c = new THREE.Color(farbe), a = this.farben.array as Float32Array;
    for (let i = 0; i + 2 < a.length; i += 3) c.toArray(a, i);
    this.gemalt.clear();
    this.pufferStand = -1;
    this.ausstehend = "ganz";
    this.farben.clearUpdateRanges();
    this.farben.needsUpdate = true;
  }

  private flaechenMalen(fl: FlaechenFarben, f: AnsichtFarben, stand: number): boolean {
    const soll = new Map<Tag, number>();
    for (const t of fl.gewaehlt ?? []) if (this.bereiche.has(t)) soll.set(t, f.auswahlTon);
    if (fl.hover !== undefined && this.bereiche.has(fl.hover)) soll.set(fl.hover, f.hoverTon);
    const neuerStand = stand !== this.pufferStand;
    this.pufferStand = stand;
    const aendern = new Set<Tag>();
    for (const [t, c] of soll) if (this.gemalt.get(t) !== c || neuerStand) aendern.add(t);
    for (const t of this.gemalt.keys()) if (!soll.has(t)) aendern.add(t);
    if (aendern.size === 0) return false;
    const a = this.farben.array as Float32Array;
    const c = new THREE.Color();
    // Viele Bereiche (Auswahl wechselt ganz) → einmal den ganzen Puffer, sonst nur die geänderten Bereiche
    const ganz = aendern.size > 64;
    if (ganz) {
      c.setHex(this.grundfarbe);
      for (let i = 0; i + 2 < a.length; i += 3) c.toArray(a, i);
      this.farben.clearUpdateRanges(); // leer = ganzer Puffer
      this.ausstehend = "ganz";
    }
    for (const t of ganz ? soll.keys() : aendern) {
      const r = this.bereiche.get(t)!;
      c.setHex(soll.get(t) ?? this.grundfarbe);
      for (let i = r[0]; i < r[1]; i++) c.toArray(a, i * 3);
      if (this.ausstehend !== "ganz") this.farben.addUpdateRange(r[0] * 3, (r[1] - r[0]) * 3);
    }
    if (this.ausstehend === "nichts") this.ausstehend = "teil";
    this.gemalt = soll;
    this.farben.needsUpdate = true;
    return true;
  }

  get aktuellerTon(): Ton {
    return this.ton ?? null;
  }
}
