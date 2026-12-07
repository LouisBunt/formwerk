// Stempel-Maker (seit 0.95) – die Logik: Motiv → gespiegeltes Relief auf einer
// Grundplatte mit Griff, als B-Rep-Körper über den Kern (Erzeuger-Rahmen, Befehl in befehl.ts).
//
// Motiv (lesbar, so wie der Abdruck auf dem Papier aussehen soll; x rechts, y oben, mm, mittig um (0, 0)):
// - Text: Textkontur aus src/text (Schrift, Versalhöhe) – dieselbe Satz-Logik wie „Text“.
// - Bild: Graubild (src/relief/bild.ts) → Schwellwert → Umriss per Marching Squares auf den Pixelmitten (bilineare
//   Iso-Linie, Sattel nach dem Mittelwert der vier Ecken). Rand des Bildes = Hintergrund, darum schließt jeder Umriss
//   genau am Bildrand. Danach Krümel unter 2 × 2 Pixel weg (Bildrauschen) und Punkte auf 0,02 mm vereinfacht.
// - Kontur: SVG-Datei (src/import/svgdatei.ts), geschlossene Pfade/Formen, Füllung even-odd (Inseln bleiben Inseln).
// Spiegeln GENAU EINMAL (zweimal gespiegelt wäre der Abdruck seitenverkehrt): in 2D x ↦ −x, danach Ringe neu
// orientiert (außen CCW, Löcher CW) – ein Spiegel kehrt die Umlaufrichtung um. Die Oberseite des Reliefs zeigt in
// Drucklage (Relief oben) also das Spiegelbild; umgedreht aufs Papier gedrückt liest sich der Abdruck richtig.
// Aufbau in Drucklage (Griff unten auf dem Bett, Stempelfläche oben):
//   z 0 … g        Griff (Knauf: Stiel Ø d – höchstens so breit wie die Platte –, oben ein 45°-Kragen bis knapp unter
//                  den Plattenrand; „ohne“ bzw. Platte zu klein: g = 0)
//   z g … g+t      Grundplatte (Rechteck mit Eckradius oder rund), Motiv-Hülle + Rand je Seite
//   z g+t … g+t+h  Relief (Motiv gespiegelt), 0,01 mm in die Platte versenkt (keine koplanaren Booleans)
// Volumen V = A_Platte·t + A_Motiv·h + V_Griff mit V_Griff = π·r²·h_Stiel + π·h_Kragen·(r² + r·R + R²)/3 – exakt für
// B-Rep aus Polygonen, Zylinder und Kegel (scripts/stempel-test.ts rechnet nach).
// Steg- und Spaltprüfung (druckerfrei): Grenzen aus der Linienbreite der Startwerte –
// STARTWERTE.grenze.wand ist 2 × Linie 0,45. Steg (erhabener Strich) unter 2 Linien = zu fein (hart, fällt im Druck
// weg), unter 1,2 mm = Warnung (druckbar, im Abdruck zart – stamp3d „Striche ≥ 1,2 mm“); Spalt (Luft zwischen
// Reliefteilen und zum Plattenrand) unter 2 Linien = Warnung (läuft beim Drucken bzw. Stempeln zu). Beide Grenzen
// sind Parameter (minSteg, minSpalt) mit diesem Startwert.
// Windung außen: stempelNetzPruefen tesselliert den Körper wie der Export und prüft das Netz mit src/netz
// (verschweißt, jede Kante genau zweimal gegensinnig, vorzeichenbehaftetes Volumen > 0).

import { z } from "zod";
import type { InfoZeile } from "../befehle/rahmen.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import { abziehen, ausRingen, flaeche, grenzen, type Kontur2D, kreis, normalisieren, orientieren, type P2, type Ring, ringAnzahl, splitterEntfernen, vereinfachen, vereinigen } from "../geometrie/kontur2d.ts";
import { breitePruefen, machbarkeit } from "../geometrie/machbarkeit.ts";
import { BETT, konturHochziehen } from "../geometrie/profilbau.ts";
import { svgDokumentLesen } from "../import/svgdatei.ts";
import type { Ebene, Handle, KernV2, Vec3 } from "../kern2/protokoll.ts";
import { aufbereiten, pruefen } from "../netz/netz.ts";
import type { NetzPruefung } from "../netz/typen.ts";
import { glaetten, umrechnen } from "../relief/bild.ts";
import type { Graubild } from "../relief/stand.ts";
import { rundquaderBauen, rundrechteckFlaeche, rundrechteckPunkte } from "../werkzeuge/rundrechteck.ts";
import type { BauHilfe, Gebaut } from "../werkzeuge/werkzeugbau.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

// ── Grenzen und Startwerte ─────────────────────────────────────────────────────────────────────────────────

export const LINIE = STARTWERTE.grenze.wand / 2; // 0,45 mm – Startwert-Tabelle: wand = 2 × Linie 0,45
export const STEG_MIN = 2 * LINIE; // 0,9 – schmaler fällt ein Strich im Druck weg (2 × Linienbreite)
export const STEG_WARNUNG = 1.2; // mm – stamp3d: Striche ≥ 1,2 mm (FDM 0,4er), darunter zart im Abdruck
export const SPALT_MIN = 2 * LINIE; // 0,9 – engere Spalte laufen beim Drucken und Stempeln zu
export const RELIEF_BEREICH: readonly [number, number] = [0.6, 3]; // mm, sonst Warnung
export const RAND_MIN = 2; // mm Rand Motiv ↔ Plattenkante, darunter Warnung
export const VERSENKT = 0.01; // Relief und Griff tauchen so tief in die Platte (keine koplanaren Booleans)
export const KRAGEN_ABSTAND = 1; // mm: der Griff-Kragen endet so weit innerhalb der Platte
export const GRIFF_MIN = 4; // mm Ø: dünner wird kein Griff (Schema-Minimum)
export const VEREINFACHEN = 0.02; // mm: größte Abweichung beim Ausdünnen der Bild-Umrisse
export const MAX_PUNKTE = 40_000; // mehr Umrisspunkte baut der Kern nur sehr langsam – dann gröbere Auflösung
const MACHBARKEIT_PUNKTE = 60_000; // darüber keine Steg-/Spaltprüfung (wie Text)

export const QUELLEN = ["text", "bild", "kontur"] as const;
export const FORMEN = ["rechteck", "rund"] as const;
export const GRIFFE = ["knauf", "ohne"] as const;
export type StempelQuelle = (typeof QUELLEN)[number];
export type PlattenForm = (typeof FORMEN)[number];
export type GriffArt = (typeof GRIFFE)[number];
export const TESTBILD = "testbild:"; // „testbild:schachbrett“ – die eingebauten Bilder des Reliefs

export const StempelSchema = z.object({
  quelle: z.enum(QUELLEN),
  text: z.string().max(2000),
  suche: z.string().max(200),
  schrift: z.string().max(300),
  hoehe: z.number().min(1).max(300), // Versalhöhe des Texts in mm
  bild: z.string().max(4096), // Pfad oder testbild:…
  schwelle: z.number().min(0.01).max(0.99), // Grauwert 0 … 1: dunkler wird Relief
  invertieren: z.boolean(), // hell wird Relief
  glaetten: z.number().min(0).max(5), // mm (σ), 0 = aus
  aufloesung: z.number().min(1).max(40), // Pixel je mm höchstens (größere Bilder werden gemittelt)
  kontur: z.string().max(4096), // Pfad einer SVG-Datei
  breite: z.number().min(1).max(500), // mm, Bild/Kontur auf diese Breite
  relief: z.number().min(0.1).max(20), // mm Relief über der Platte
  platte: z.number().min(0.4).max(50), // mm Plattendicke
  rand: z.number().min(0).max(100), // mm um das Motiv
  form: z.enum(FORMEN),
  ecke: z.number().min(0).max(100), // mm Eckradius (rechteck)
  griff: z.enum(GRIFFE),
  griffDurchmesser: z.number().min(4).max(200),
  griffHoehe: z.number().min(3).max(300),
  minSteg: z.number().min(0).max(10),
  minSpalt: z.number().min(0).max(10),
});
export type StempelParameter = z.infer<typeof StempelSchema>;

export function stempelVorgaben(schrift = ""): StempelParameter {
  return {
    quelle: "text", text: "STEMPEL", suche: "", schrift, hoehe: 8, bild: "", schwelle: 0.5, invertieren: false, glaetten: 0, aufloesung: 10, kontur: "", breite: 40,
    // Relief 2 mm (Tinte TPU 1,5–2, Wachs/Seife 2–3), Platte 3, Rand 3 (≥ 2)
    relief: 2, platte: 3, rand: 3, form: "rechteck", ecke: 2, griff: "knauf", griffDurchmesser: 20, griffHoehe: 30,
    minSteg: STEG_MIN, minSpalt: SPALT_MIN,
  };
}

export class StempelFehler extends Error {
  code = "ungueltige_eingabe" as const;
  feld?: string;
  constructor(text: string, feld?: string) {
    super(text);
    this.name = "StempelFehler";
    this.feld = feld;
  }
}

// ── Spiegeln ───────────────────────────────────────────────────────────────────────────────────────────────

/** Spiegelt an der y-Achse (x ↦ −x) und richtet die Ringe neu aus: außen CCW, Löcher CW. Fläche und Punkte bleiben,
 *  nur die Seiten tauschen. Zweimal gespiegelt = das Original. */
export function spiegeln(k: Kontur2D): Kontur2D {
  const sp = (r: Ring): Ring => r.map(([x, y]): P2 => [x === 0 ? 0 : -x, y]);
  return orientieren(k.map((t) => ({ aussen: sp(t.aussen), loecher: t.loecher.map(sp) })));
}

/** Verschiebt die Kontur so, dass ihre Hülle mittig um (0, 0) liegt. */
export function mittig(k: Kontur2D): Kontur2D {
  const g = grenzen(k);
  if (!g) return k;
  const dx = (g.min[0] + g.max[0]) / 2, dy = (g.min[1] + g.max[1]) / 2;
  if (dx === 0 && dy === 0) return k;
  const v = (r: Ring): Ring => r.map(([x, y]): P2 => [x - dx, y - dy]);
  return k.map((t) => ({ aussen: v(t.aussen), loecher: t.loecher.map(v) }));
}

// ── Bild → Umriss ──────────────────────────────────────────────────────────────────────────────────────────

export interface BildOptionen {
  breite: number; // mm des ganzen Bildes
  schwelle: number; // 0 … 1
  invertieren: boolean;
  glaetten?: number; // mm (σ)
  aufloesung?: number; // Pixel je mm höchstens
}
export interface BildUmriss {
  kontur: Kontur2D; // lesbar, Bildmitte = (0, 0) (NICHT auf die Motiv-Hülle gemittelt)
  pixel: number; // mm je Pixel des Rasters
  px: number; // Raster (nach dem Mitteln)
  py: number;
  kruemel: number; // entfernte Teile/Löcher unter 2 × 2 Pixel
}

/** Graubild → Umriss des Materials (dunkel, bzw. hell bei `invertieren`). Iso-Linie der bilinearen Interpolation
 *  zwischen den Pixelmitten auf Höhe `schwelle`; außerhalb des Bildes liegt Hintergrund (weiß bzw. schwarz), damit
 *  ein Umriss am Bildrand genau auf der Bildkante schließt. */
export function bildUmriss(bild: Pick<Graubild, "breite" | "hoehe" | "grau">, o: BildOptionen): BildUmriss {
  if (!(bild.breite > 0 && bild.hoehe > 0)) throw new StempelFehler(tr("Das Bild ist leer"), "bild");
  if (!(o.breite > 0)) throw new StempelFehler(tr("Die Breite muss größer als 0 sein"), "breite");
  // Raster: höchstens `aufloesung` Pixel je mm (Flächenmittel), kleiner wird nichts vergrößert
  const ppm = bild.breite / o.breite;
  const max = o.aufloesung ?? Infinity;
  const f = ppm > max ? max / ppm : 1;
  const W = Math.max(2, Math.round(bild.breite * f)), H = Math.max(2, Math.round((bild.hoehe * W) / bild.breite));
  const s = o.breite / W; // mm je Pixel waagrecht
  const hoehe = (o.breite * bild.hoehe) / bild.breite; // Seitenverhältnis exakt – senkrecht gilt hoehe / H je Pixel
  const sy = hoehe / H;
  let werte: Float64Array = W === bild.breite && H === bild.hoehe ? Float64Array.from(bild.grau) : umrechnen(bild, W, H);
  if (o.glaetten && o.glaetten > 0) werte = glaetten(werte, W, H, o.glaetten / s, o.glaetten / sy);
  const sw = o.schwelle;
  // d < 0 = Material; Rand = Hintergrund (weiß, invertiert schwarz) – so liegt die Kante bei Ton 0/1 genau auf dem Bildrand
  const d = (g: number) => (o.invertieren ? sw - g : g - sw);
  const rand = o.invertieren ? sw : 1 - sw;
  const wert = (i: number, j: number) => (i < 0 || j < 0 || i >= W || j >= H ? rand : d(werte[j * W + i]));
  // Punkt auf der Gitterkante zwischen Pixelmitte (i, j) und der nächsten: x/y in Pixeln, j nach unten
  const EPS = 1e-6;
  const anteil = (a: number, b: number) => Math.min(1 - EPS, Math.max(EPS, a / (a - b)));
  const nx = W + 2;
  // Kanten-Schlüssel: waagrechte Kante (i, j)–(i+1, j) gerade, senkrechte (i, j)–(i, j+1) ungerade
  const schluessel = (i: number, j: number, senkrecht: boolean) => (((j + 1) * nx + (i + 1)) << 1) | (senkrecht ? 1 : 0);
  const punkte = new Map<number, P2>();
  const nachbarn = new Map<number, number[]>();
  const kantenPunkt = (i: number, j: number, senkrecht: boolean): number => {
    const k = schluessel(i, j, senkrecht);
    if (!punkte.has(k)) {
      const a = wert(i, j), b = senkrecht ? wert(i, j + 1) : wert(i + 1, j);
      const t = anteil(a, b);
      const xp = i + 0.5 + (senkrecht ? 0 : t), yp = j + 0.5 + (senkrecht ? t : 0);
      punkte.set(k, [xp * s - o.breite / 2, hoehe / 2 - yp * sy]);
    }
    return k;
  };
  const strecke = (a: number, b: number) => {
    (nachbarn.get(a) ?? nachbarn.set(a, []).get(a)!).push(b);
    (nachbarn.get(b) ?? nachbarn.set(b, []).get(b)!).push(a);
  };
  for (let j = -1; j < H; j++)
    for (let i = -1; i < W; i++) {
      const va = wert(i, j), vb = wert(i + 1, j), vc = wert(i + 1, j + 1), vd = wert(i, j + 1); // oben l/r, unten r/l
      const a = va < 0, b = vb < 0, c = vc < 0, dd = vd < 0;
      const fall = (a ? 1 : 0) | (b ? 2 : 0) | (c ? 4 : 0) | (dd ? 8 : 0);
      if (fall === 0 || fall === 15) continue;
      const oben = () => kantenPunkt(i, j, false), rechts = () => kantenPunkt(i + 1, j, true);
      const unten = () => kantenPunkt(i, j + 1, false), links = () => kantenPunkt(i, j, true);
      if (fall === 5 || fall === 10) {
        // Sattel: Mitte wie a und c → a/c verbunden, b und d werden abgetrennt (sonst umgekehrt)
        const mitte = (va + vb + vc + vd) / 4 < 0;
        if (mitte === a) {
          strecke(oben(), rechts());
          strecke(unten(), links());
        } else {
          strecke(oben(), links());
          strecke(rechts(), unten());
        }
        continue;
      }
      const kanten: number[] = [];
      if (a !== b) kanten.push(oben());
      if (b !== c) kanten.push(rechts());
      if (c !== dd) kanten.push(unten());
      if (dd !== a) kanten.push(links());
      strecke(kanten[0], kanten[1]);
    }
  // Strecken zu Ringen verketten (jeder Kantenpunkt hat genau zwei Nachbarn)
  const ringe: Ring[] = [];
  const besucht = new Set<number>();
  for (const start of nachbarn.keys()) {
    if (besucht.has(start)) continue;
    const ring: P2[] = [];
    let vor = -1, jetzt = start;
    while (!besucht.has(jetzt)) {
      besucht.add(jetzt);
      ring.push(punkte.get(jetzt)!);
      const n = nachbarn.get(jetzt)!;
      const weiter = n[0] !== vor ? n[0] : n[1];
      vor = jetzt;
      jetzt = weiter;
    }
    if (ring.length >= 3) ringe.push(ring);
  }
  // Ringe berühren sich nie (Kantenpunkte liegen echt zwischen den Pixelmitten): even-odd ergibt Teile und Löcher
  const roh = ausRingen(ringe, "evenodd");
  const minFlaeche = 4 * s * sy;
  const kontur = splitterEntfernen(vereinfachen(roh, Math.min(VEREINFACHEN, Math.min(s, sy) / 4)), { minFlaeche });
  return { kontur, pixel: s, px: W, py: H, kruemel: Math.max(0, ringAnzahl(roh) - ringAnzahl(kontur)) };
}

// ── SVG → Umriss ───────────────────────────────────────────────────────────────────────────────────────────

/** SVG-Dokument → Kontur (mm, y oben): geschlossene Pfade und Formen, even-odd; offene Linien zählen nicht. */
export function svgUmriss(text: string, wo = "SVG"): { kontur: Kontur2D; offen: number; warnungen: string[] } {
  const r = svgDokumentLesen(text, wo);
  // Je Element (path, rect, circle …) für sich even-odd füllen, dann vereinigen: getrennte Formen überdecken sich wie in
  // SVG, statt sich gegenseitig Löcher zu schneiden
  const jeElement = new Map<number, Ring[]>();
  let offen = 0;
  r.kurven.forEach((k, i) => {
    const ring = k.art === "kreis" ? kreis(k.mitte, k.radius) : k.art === "polylinie" && k.geschlossen ? k.punkte : null;
    if (!ring) return void offen++;
    const nr = r.elemente[i] ?? i;
    (jeElement.get(nr) ?? jeElement.set(nr, []).get(nr)!).push(ring);
  });
  const kontur = jeElement.size ? vereinigen(...[...jeElement.values()].map((ringe) => ausRingen(ringe, "evenodd"))) : [];
  if (!kontur.length) throw new StempelFehler(tr`„${wo}“ enthält keine geschlossene Form – Linien allein ergeben kein Relief`, "kontur");
  return { kontur, offen, warnungen: r.warnungen };
}

/** Kontur gleichmäßig auf `breite` mm skalieren (Hülle), mittig. */
export function aufBreite(k: Kontur2D, breite: number): Kontur2D {
  const g = grenzen(k);
  if (!g) return k;
  const f = breite / (g.max[0] - g.min[0]);
  if (!Number.isFinite(f) || !(f > 0)) throw new StempelFehler(tr("Die Kontur hat keine Breite"), "kontur");
  const v = (r: Ring): Ring => r.map(([x, y]): P2 => [x * f, y * f]);
  return mittig(normalisieren(k.map((t) => ({ aussen: v(t.aussen), loecher: t.loecher.map(v) }))));
}

// ── Prüfung: Stege und Spalte ──────────────────────────────────────────────────────────────────────────────

export interface StempelBefund {
  art: "steg" | "spalt" | "zart";
  hart: boolean; // zu feiner Steg (fällt weg); Spalt und „zart“ sind Warnungen
  breite: number; // gemessen, mm
  grenze: number;
  ort: P2; // im lesbaren Motiv
  text: string;
}
export interface StempelPruefung {
  stufe: "ok" | "warnung" | "zu_fein";
  befunde: StempelBefund[];
  info: InfoZeile[];
  hinweise: string[];
  uebersprungen?: boolean;
}

const mm = (v: number) => Number(v.toFixed(2)).toLocaleString(gebiet());
const punkteZahl = (k: Kontur2D) => k.reduce((s, t) => s + t.aussen.length + t.loecher.reduce((l, r) => l + r.length, 0), 0);

/** Steg (Motiv) und Spalt (Platte ohne Motiv) prüfen. `plattenKontur` = Umriss der Platte (lesbar wie das Motiv). */
export function stempelPruefen(motiv: Kontur2D, plattenKontur: Kontur2D | null, g: { minSteg: number; minSpalt: number }): StempelPruefung {
  if (punkteZahl(motiv) > MACHBARKEIT_PUNKTE)
    return { stufe: "warnung", befunde: [], info: [{ name: tr("Prüfung"), wert: tr("übersprungen (sehr viele Umrisspunkte)") }], hinweise: [tr("Stempel: Steg-/Spaltprüfung übersprungen (sehr viele Umrisspunkte) – feine Stellen selbst prüfen")], uebersprungen: true };
  const befunde: StempelBefund[] = [];
  const opt = { bahnen: false as const, kleinteil: false as const, ecken: false };
  if (g.minSteg > 0) {
    const r = machbarkeit({ steg: motiv }, undefined, { ...opt, stegMin: g.minSteg });
    for (const b of r.befunde)
      if (b.stufe === "hart") befunde.push({ art: "steg", hart: true, breite: b.breite, grenze: g.minSteg, ort: b.ort, text: tr`Strich zu fein: ${mm(b.breite)} mm < ${mm(g.minSteg)} mm (2 Linien) – fällt im Druck weg` });
    // Warnband bis 1,2 mm: Stellen, die das Steg-Maß halten (breiter als minSteg), aber dünner als 1,2 sind
    if (STEG_WARNUNG > g.minSteg)
      for (const f of breitePruefen(motiv, STEG_WARNUNG)) {
        if (!f.hart || f.breite < g.minSteg) continue;
        befunde.push({ art: "zart", hart: false, breite: f.breite, grenze: STEG_WARNUNG, ort: f.ort, text: tr`Strich ${mm(f.breite)} mm unter ${mm(STEG_WARNUNG)} mm – druckbar, im Abdruck aber zart` });
      }
  }
  if (g.minSpalt > 0 && plattenKontur) {
    const luft = abziehen(plattenKontur, motiv);
    const r = machbarkeit({ spalt: luft }, undefined, { ...opt, spaltMin: g.minSpalt });
    for (const b of r.befunde) befunde.push({ art: "spalt", hart: false, breite: b.breite, grenze: g.minSpalt, ort: b.ort, text: tr`Spalt zu eng: ${mm(b.breite)} mm < ${mm(g.minSpalt)} mm – läuft beim Drucken oder Stempeln zu` });
  }
  const hart = befunde.filter((b) => b.hart), weich = befunde.filter((b) => !b.hart);
  const info: InfoZeile[] = [];
  const hinweise: string[] = [];
  const zaehlen = (bs: StempelBefund[], art: StempelBefund["art"]) => bs.filter((b) => b.art === art).length;
  if (!befunde.length) info.push({ name: tr("Prüfung"), wert: tr`Striche ≥ ${mm(Math.max(g.minSteg, STEG_WARNUNG))} mm, Spalte ≥ ${mm(g.minSpalt)} mm – druckbar` });
  for (const b of [...hart, ...weich].slice(0, 3)) info.push({ name: b.hart ? tr("Zu fein") : tr("Warnung"), wert: b.text });
  if (befunde.length > 3) info.push({ name: tr("Prüfung"), wert: tr`… ${befunde.length - 3} weitere Stellen` });
  if (hart.length) hinweise.push(tr`Stempel: ${hart.length} Strich${hart.length === 1 ? "" : "e"} unter ${mm(g.minSteg)} mm fallen im Druck weg – größer, fetter oder Schwelle ändern`);
  const sp = zaehlen(weich, "spalt"), za = zaehlen(weich, "zart");
  if (sp) hinweise.push(tr`Stempel: ${sp} Spalt${sp === 1 ? "" : "e"} enger als ${mm(g.minSpalt)} mm – laufen vermutlich zu`);
  if (za) hinweise.push(tr`Stempel: ${za} Strich${za === 1 ? "" : "e"} unter ${mm(STEG_WARNUNG)} mm – im Abdruck zart`);
  return { stufe: hart.length ? "zu_fein" : weich.length ? "warnung" : "ok", befunde, info, hinweise };
}

// ── Geometrie (rein) ───────────────────────────────────────────────────────────────────────────────────────

export type StempelMasse = Pick<StempelParameter, "relief" | "platte" | "rand" | "form" | "ecke" | "griff" | "griffDurchmesser" | "griffHoehe" | "minSteg" | "minSpalt">;

export interface GriffGeometrie {
  radius: number; // Stiel
  stiel: number; // Höhe des Stiels
  kragen: number; // Höhe des 45°-Kragens
  kragenRadius: number; // oben am Kragen (an der Platte)
  volumen: number;
}
export interface PlattenGeometrie {
  form: PlattenForm;
  breite: number; // rund: Ø
  tiefe: number;
  ecke: number; // Eckradius (rund: Radius)
  dicke: number;
  flaeche: number;
  kontur: Kontur2D; // Umriss (für die Spaltprüfung)
}
export interface StempelGeometrie {
  motiv: Kontur2D; // lesbar, mittig
  gespiegelt: Kontur2D; // so steht es oben auf der Platte
  platte: PlattenGeometrie;
  griff: GriffGeometrie | null;
  z: { platte: number; relief: number; oben: number }; // Unterkante Platte, Oberkante Platte, Oberkante Relief
  flaecheMotiv: number;
  volumen: number; // analytisch
  info: InfoZeile[];
  hinweise: string[];
}

/** Platte, Griff, Höhen und Soll-Volumen aus Motiv und Maßen (rein). Wirft StempelFehler mit Feld. */
export function stempelGeometrie(motivRoh: Kontur2D, p: StempelMasse, feld = "quelle"): StempelGeometrie {
  const motiv = mittig(normalisieren(motivRoh));
  const g = grenzen(motiv);
  if (!g || !motiv.length) throw new StempelFehler(tr("Das Motiv ist leer – nichts, was als Relief stehen könnte"), feld);
  const mb = g.max[0] - g.min[0], mt = g.max[1] - g.min[1];
  const info: InfoZeile[] = [];
  const hinweise: string[] = [];
  let platte: PlattenGeometrie;
  if (p.form === "rund") {
    let rMax = 0;
    for (const t of motiv) for (const [x, y] of t.aussen) rMax = Math.max(rMax, Math.hypot(x, y));
    const R = rMax + p.rand;
    platte = { form: "rund", breite: 2 * R, tiefe: 2 * R, ecke: R, dicke: p.platte, flaeche: Math.PI * R * R, kontur: [{ aussen: kreis([0, 0], R), loecher: [] }] };
  } else {
    const breite = mb + 2 * p.rand, tiefe = mt + 2 * p.rand;
    // Die Motiv-Hülle muss ganz auf der Platte liegen: Ecke (rand, rand) innerhalb des Eckbogens ⇔ rand ≥ e·(1 − 1/√2)
    const eckMax = Math.min(Math.min(breite, tiefe) / 2, p.rand / (1 - Math.SQRT1_2));
    const ecke = Math.min(p.ecke, eckMax);
    if (ecke < p.ecke) hinweise.push(tr`Eckradius auf ${mm(ecke)} mm begrenzt (${ecke === p.rand / (1 - Math.SQRT1_2) ? tr("sonst ragt das Motiv über die Plattenecke") : tr("halbe Plattenseite")})`);
    // Prüf-Umriss: das echte Rundrechteck – auch die Luft zwischen Motivecke und Eckbogen zählt als Spalt
    const umriss = { mitte: [0, 0] as P2, breite, tiefe, radius: ecke };
    platte = { form: "rechteck", breite, tiefe, ecke, dicke: p.platte, flaeche: rundrechteckFlaeche(umriss), kontur: normalisieren([{ aussen: rundrechteckPunkte(umriss, 16), loecher: [] }]) };
  }
  let griff: GriffGeometrie | null = null;
  const halb = (p.form === "rund" ? platte.breite / 2 : Math.min(platte.breite, platte.tiefe) / 2) - KRAGEN_ABSTAND;
  if (p.griff === "knauf" && halb < GRIFF_MIN / 2) hinweise.push(tr`Platte zu klein für einen Griff (unter Ø ${mm(GRIFF_MIN + 2 * KRAGEN_ABSTAND)} mm) – ohne Griff gebaut`);
  else if (p.griff === "knauf") {
    // Breiter als die Platte geht nicht: begrenzen statt ablehnen (sonst sperrte ein kleines Motiv jede Antwort)
    const r = Math.min(p.griffDurchmesser / 2, halb);
    if (r < p.griffDurchmesser / 2) hinweise.push(tr`Griff auf Ø ${mm(2 * r)} mm begrenzt (Platte ${mm(Math.min(platte.breite, platte.tiefe))} mm)`);
    const kragen = Math.min(halb - r, p.griffHoehe / 2);
    const R = r + kragen, stiel = p.griffHoehe - kragen;
    const volumen = Math.PI * r * r * stiel + (Math.PI * kragen * (r * r + r * R + R * R)) / 3;
    griff = { radius: r, stiel, kragen, kragenRadius: R, volumen };
    hinweise.push(tr("Druck: Griff unten auf dem Bett, Stempelfläche oben – unter den Plattenrand gehören Stützen (oder Griff „ohne“ und die Platte auf einen Klotz kleben)"));
  }
  const z0 = griff ? p.griffHoehe : 0;
  const flaecheMotiv = flaeche(motiv);
  const volumen = platte.flaeche * p.platte + flaecheMotiv * p.relief + (griff?.volumen ?? 0);
  if (p.relief < RELIEF_BEREICH[0] || p.relief > RELIEF_BEREICH[1]) hinweise.push(tr`Relief ${mm(p.relief)} mm liegt außerhalb ${mm(RELIEF_BEREICH[0])}–${mm(RELIEF_BEREICH[1])} mm (Tinte 1,5–2, Wachs/Seife 2–3)`);
  if (p.rand < RAND_MIN) hinweise.push(tr`Rand ${mm(p.rand)} mm – unter ${mm(RAND_MIN)} mm stempelt die Plattenkante mit`);
  info.push(
    { name: tr("Motiv"), wert: tr`${mm(mb)} × ${mm(mt)} mm · ${mm(flaecheMotiv)} mm² · gespiegelt (Abdruck liest sich richtig)` },
    { name: tr("Platte"), wert: p.form === "rund" ? tr`rund Ø ${mm(platte.breite)} × ${mm(p.platte)} mm` : `${mm(platte.breite)} × ${mm(platte.tiefe)} × ${mm(p.platte)} mm` },
    { name: tr("Höhe"), wert: tr`${mm(z0 + p.platte + p.relief)} mm gesamt (Relief ${mm(p.relief)} mm)${griff ? tr` · Knauf Ø ${mm(p.griffDurchmesser)} × ${mm(p.griffHoehe)} mm` : ""}` },
  );
  return { motiv, gespiegelt: spiegeln(motiv), platte, griff, z: { platte: z0, relief: z0 + p.platte, oben: z0 + p.platte + p.relief }, flaecheMotiv, volumen, info, hinweise };
}

// ── Bauen (Kern) ───────────────────────────────────────────────────────────────────────────────────────────

const auf = (z: number): Ebene => ({ ...BETT, ursprung: [0, 0, z] });

/** Stempel als EIN Körper in Drucklage (Griff unten bei z = 0, Relief oben). Gibt nichts frei. */
export async function stempelBauen(kern: KernV2, geo: StempelGeometrie, h: BauHilfe = {}): Promise<Gebaut> {
  const signal = h.signal;
  const zwischen: Handle[] = [];
  const neu = (x: Handle) => {
    h.belegen?.(x);
    return x;
  };
  const pl = geo.platte;
  let platte: Handle;
  if (pl.form === "rund") {
    platte = neu((await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, geo.z.platte], achse: [0, 0, 1], radius: pl.breite / 2, hoehe: pl.dicke } }, { signal })).koerper);
  } else {
    const q = await rundquaderBauen(kern, { ebene: auf(geo.z.platte), mitte: [0, 0], breite: pl.breite, tiefe: pl.tiefe, radius: pl.ecke, hoehe: pl.dicke }, { signal, belegen: h.belegen });
    zwischen.push(...q.zwischen);
    platte = q.handle;
  }
  let koerper = platte;
  if (geo.griff) {
    // Drehprofil in der XZ-Ebene (u = Radius, v = z): Stiel, 45°-Kragen, VERSENKT in die Platte
    const g = geo.griff, oben = geo.z.platte + VERSENKT;
    const profil: [number, number][] = g.kragen > 0
      ? [[0, 0], [g.radius, 0], [g.radius, g.stiel], [g.kragenRadius + VERSENKT, oben], [0, oben]]
      : [[0, 0], [g.radius, 0], [g.radius, oben], [0, oben]];
    const punkte: Vec3[] = profil.map(([u, v]) => [u, 0, v]);
    const kurve = neu((await kern.anfrage("kurve", { def: { art: "polylinie", punkte, geschlossen: true } }, { signal })).kurve);
    const regionen = (await kern.anfrage("regionen", { ebene: { ursprung: [0, 0, 0], normale: [0, -1, 0], xRichtung: [1, 0, 0] }, kurven: [kurve] }, { signal })).regionen;
    for (const r of regionen) neu(r);
    zwischen.push(kurve, ...regionen);
    if (regionen.length !== 1) throw new StempelFehler(tr`Griffprofil ergab ${regionen.length} Bereiche statt einem`);
    const dreh = neu((await kern.anfrage("drehen", { profil: regionen[0], achse: { punkt: [0, 0, 0], richtung: [0, 0, 1] } }, { signal })).koerper);
    const b = await kern.anfrage("boolean", { art: "vereinen", ziel: platte, werkzeuge: [dreh] }, { signal });
    zwischen.push(platte, dreh);
    koerper = neu(b.koerper);
  }
  const r = await konturHochziehen(kern, geo.gespiegelt, { ebene: auf(geo.z.relief - VERSENKT), hoehe: geo.z.oben - geo.z.relief + VERSENKT, boolean: { art: "vereinen", ziel: koerper }, signal, belegen: h.belegen });
  zwischen.push(koerper, ...r.zwischen);
  return { handle: r.koerper[0], zwischen };
}

/** Windung außen: tesselliert wie der Export, verschweißt und prüft das Netz (src/netz). Die Tessellierung eines
 *  Körpers ist je Fläche getrennt (offene Fächer) und wird darum voll verschweißt – aufgetrennte Kanten wie nach
 *  „Netz reparieren“ kommen hier nicht vor. */
export async function stempelNetzPruefen(kern: KernV2, handle: Handle, signal?: AbortSignal): Promise<NetzPruefung> {
  const n = await kern.anfrage("tessellieren", { handle, qualitaet: "export" }, { signal });
  return pruefen(aufbereiten(n.positionen, n.indizes).netz);
}
