// F4 Gridfinity – Erzeuger-Parameter (entwurf/funktionen/F04 Endfassung §4; Plan „Ideen 1–10“ W3-4, §1.3 Nr. 3/13).
// Gespeichert wird, was Louis wählt; die abgeleiteten Maße (Wand, Krone, Sockelversatz …) entstehen im Plan aus der
// Anpassung (daten/gridfinity.ts anpassungMasse) – Regelstand = `version` des Erzeugers. `hoehe` ist die getippte
// Zahl in `einheit` (u oder mm): so bleibt „45 u – meintest du mm? U“ eine reine Umdeutung ohne Umrechnen.
// v2 (F13 D2, druckerfrei): Anpassung „druckfreundlich“ (feste Tabelle) | „spec“ | „fest“ (Maße eines 0.8-Teils als
// JSON in `masse`, damit es unverändert neu rechnet); Magnetloch als Parameter; Grundplatte kachelt nach Zellen je
// Kachel (kachelX × kachelY, gedreht erlaubt) statt aufs Bett.

import { z } from "zod";
import { anpassungMasse, type GridfinityMasse, MAGNETLOCH_BEREICH, MAGNETLOCH_VORGABE } from "../../daten/gridfinity.ts";
import { altWert, altZugabe, altRaster, altSchichtGrenze, type MigrationsKontext } from "../../daten/migration.ts";
import type { Parameter } from "../typen.ts";

export const GRIDFINITY_VERSION = 2;
export const ANPASSUNGEN = ["druckfreundlich", "spec", "fest"] as const; // F04 §2; „fest“ nur aus der Migration
export const EINHEITEN = ["u", "mm"] as const;
export const LEISTEN = ["aus", "voll"] as const; // Etikett-Leiste
export const MAGNETE = ["aus", "alle", "ecken"] as const;
export const MODI = ["zellen", "schublade"] as const; // Grundplatte: Zellen tippen | Schubladen-Innenmaß
export const PLATTEN_ARTEN = ["duenn", "boden"] as const;
export const LAGEN_X = ["links", "mitte", "rechts"] as const; // Schublade: wohin das Raster rückt (Rand gegenüber)
export const LAGEN_Y = ["vorn", "mitte", "hinten"] as const;
export const TEILUNGEN = ["kacheln", "ganz"] as const; // in Kacheln ≤ kachelX × kachelY Zellen | ein Stück
export const KACHEL_VORGABE: readonly [number, number] = [5, 4]; // Zellen je Kachel (passt auf 250 × 210 mit Rand)

export type Anpassung = (typeof ANPASSUNGEN)[number];

const zellen = z.number().int().min(1).max(100);
const magnetLoch = z.number().min(MAGNETLOCH_BEREICH[0]).max(MAGNETLOCH_BEREICH[1]);
const masseText = z.string().max(2000); // JSON einer GridfinityMasse (nur „fest“), sonst leer

// Maße einer festen Anpassung (JSON) lesen – null, wenn ungültig
const MasseSchema = z.object({
  wand: z.number(), trennwand: z.number(), magnetDurchmesser: z.number(), magnetTiefe: z.number(), magnetFase: z.number(), krone: z.number(),
  sockelversatz: z.number(), kachelFase: z.number(), taschenboden: z.number(), plattenboden: z.number(), leistenTiefe: z.number(), leistenWinkel: z.number(),
});
export function festeMasse(text: string): GridfinityMasse | null {
  try {
    const r = MasseSchema.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
// Maße zur Anpassung (wirft bei ungültigen Werten)
export function masseVon(p: { anpassung: (typeof ANPASSUNGEN)[number]; magnetLoch: number; masse: string }): GridfinityMasse {
  if (p.anpassung !== "fest") return anpassungMasse(p.anpassung, p.magnetLoch);
  const m = festeMasse(p.masse);
  if (!m) throw new Error("Gespeicherte Maße (aus 0.8) sind ungültig – Anpassung „druckfreundlich“ oder „spec“ wählen");
  return m;
}

export const BehaelterSchema = z.object({
  anpassung: z.enum(ANPASSUNGEN),
  nx: zellen, // Rasterzellen 42 mm
  ny: zellen,
  hoehe: z.number().gt(0).max(2000), // in `einheit`; Bereich je Drucker prüft der Plan (Bauraum)
  einheit: z.enum(EINHEITEN),
  lippe: z.boolean(), // Stapelrand
  faecherX: zellen, // Fächer je Richtung; die Obergrenze (Fachbreite ≥ 5) klemmt der Plan
  faecherY: zellen,
  leiste: z.enum(LEISTEN),
  mulde: z.boolean(), // Griffmulde vorn
  magnete: z.enum(MAGNETE),
  magnetLoch,
  masse: masseText,
});
export type BehaelterWerte = z.output<typeof BehaelterSchema>;

export const PlatteSchema = z.object({
  anpassung: z.enum(ANPASSUNGEN),
  modus: z.enum(MODI),
  nx: zellen,
  ny: zellen,
  breite: z.number().min(42).max(2000), // Schubladen-Innenmaß
  tiefe: z.number().min(42).max(2000),
  spiel: z.number().min(0).max(3), // je Seite zur Schubladenwand
  lageX: z.enum(LAGEN_X),
  lageY: z.enum(LAGEN_Y),
  art: z.enum(PLATTEN_ARTEN),
  magnete: z.boolean(), // nur mit Boden
  teilen: z.enum(TEILUNGEN),
  kachelX: zellen, // Zellen je Kachel (gedreht erlaubt)
  kachelY: zellen,
  magnetLoch,
  masse: masseText,
});
export type PlattenWerte = z.output<typeof PlatteSchema>;

// Vorgaben (F04 §3.1: letzte Größe, sonst 2 × 1; Louis hat keine Magnete – §9 Frage 11 – darum aus). Die Zahlen der
// Skript-Beispiele weichen bewusst davon ab: getippte Werte gleich den angezeigten sind Enter (Gleichheitsregel §1.3 Nr. 4).
export function behaelterVorgaben(): BehaelterWerte {
  return { anpassung: "druckfreundlich", nx: 2, ny: 1, hoehe: 3, einheit: "u", lippe: true, faecherX: 1, faecherY: 1, leiste: "aus", mulde: true, magnete: "aus", magnetLoch: MAGNETLOCH_VORGABE, masse: "" };
}

export function platteVorgaben(): PlattenWerte {
  return {
    anpassung: "druckfreundlich", modus: "zellen", nx: 2, ny: 2, breite: 400, tiefe: 300, spiel: 0.5, lageX: "mitte", lageY: "mitte", art: "duenn", magnete: false,
    teilen: "kacheln", kachelX: KACHEL_VORGABE[0], kachelY: KACHEL_VORGABE[1], magnetLoch: MAGNETLOCH_VORGABE, masse: "",
  };
}

// ── Migration v1 → v2 (F13 §D2) ─────────────────────────────────────────────────────────────────────────────
// 0.8 rechnete die Druckanpassung aus dem Profil „wie gebaut“: Lochzugabe, Mindestwand (2 Linien), Linie, Schicht und
// erste Schicht. Diese Maße frieren als „fest“ ein (gleiche Geometrie beim Neurechnen); spec bleibt spec. Ohne
// Schnappschuss gilt die Tabelle „druckfreundlich“.
export function altDruckanpassung(k: MigrationsKontext | undefined): GridfinityMasse | null {
  const r = altRaster(k);
  if (!k?.profil || !r) return null;
  const linie = altWert(k, "linienbreite", 0.45), minWand = altWert(k, "minWand", 2 * linie);
  const schicht = (x: number) => altSchichtGrenze(x, r, "oben");
  const d = 6.3 + altZugabe(k, "bohrung", 0.2), zb = schicht(Math.max(0.8, 2 * r.schicht));
  return {
    wand: Math.max(0.95, minWand), trennwand: Math.max(1, minWand), magnetDurchmesser: d, magnetTiefe: schicht(2.3),
    magnetFase: Math.max(0, Math.floor((Math.min(0.4, 17.8 - 13 - d / 2 - linie) + 1e-9) * 20) / 20),
    krone: linie, sockelversatz: linie > 0.8 ? 0.15 : 0.05, kachelFase: r.erste + 0.2, taschenboden: zb, plattenboden: schicht(zb + 2.3), leistenTiefe: 12, leistenWinkel: 45,
  };
}
function anpassungMigrieren(alt: Parameter, k: MigrationsKontext | undefined): Parameter {
  if (alt.anpassung === "spec") return { ...alt, magnetLoch: MAGNETLOCH_VORGABE, masse: "" };
  const m = altDruckanpassung(k);
  return m ? { ...alt, anpassung: "fest", magnetLoch: m.magnetDurchmesser, masse: JSON.stringify(m) } : { ...alt, anpassung: "druckfreundlich", magnetLoch: MAGNETLOCH_VORGABE, masse: "" };
}
export const behaelterMigrieren = (alt: Parameter, _von: number, k?: MigrationsKontext): Parameter => anpassungMigrieren(alt, k);
// Grundplatte: „aufs Bett“ wird „kacheln“ mit dem größten Raster aufs alte Bett (Bettrand 5, Toleranz 0,5) –
// Bett 250 × 210 → 5 × 4; dieselbe Kachelung wie in 0.8
export function plattenMigrieren(alt: Parameter, _von: number, k?: MigrationsKontext): Parameter {
  const n = (bett: number) => Math.min(100, Math.max(1, Math.floor((bett - 10 + 0.5) / 42 + 1e-9)));
  const a = n(altWert(k, "bett.0", 250)), b = n(altWert(k, "bett.1", 210));
  return { ...anpassungMigrieren(alt, k), teilen: alt.teilen === "ganz" ? "ganz" : "kacheln", kachelX: Math.max(a, b), kachelY: Math.min(a, b) };
}
