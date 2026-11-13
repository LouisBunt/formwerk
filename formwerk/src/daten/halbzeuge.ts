// Halbzeug-Katalog (F9 Armierung, Plan §2.1 G17 „halbzeuge.ts F9“): Stäbe, Rohre und Gewindestangen, die als Armierung
// durch Großrequisiten laufen. Rein und tief eingefroren; jede Zeile mit Quelle und `eingemessen: false` – Nennmaße sind
// Startwerte (CFK und Holz streuen ±0,1–0,3 mm, darum misst Louis den Ø mit dem Messschieber, Feld „Ø gemessen“).
// Genutzt von Armierung (werkzeuge/armierung-plan.ts), später Rohr-/Stativadapter (#30) und Scharnier (#17).
//
// Werte (Spezifikation F09 §parameter, Recherche 2026-11-03 Abschnitt (a)):
// - E-Modul und Dichte: CFK pultrudiert E ≈ 140 GPa, ρ 1,55 g/cm³; Alu EN AW-6060 E 70 GPa, ρ 2,7; GFK E ≈ 40 GPa,
//   ρ ≈ 2,0 [Annahme]; Buche E ≈ 14 GPa, ρ ≈ 0,72 [Annahme]; Stahl (Gewindestange DIN 976) E 210 GPa, ρ 7,85.
// - Gewindestangen rechnen Masse und Steifigkeit mit dem Spannungsquerschnitt As (ISO 898-1: M6 20,1 · M8 36,6 ·
//   M10 58,0 mm²) über einen Ersatz-Ø dS = √(4·As/π) – M8 ≈ 0,29 kg/m (F09: „≈ 0,31 kg/m“, Größenordnung passt).
// - Klebespalt radial s: 0,20 mm (Clearwater 0,13–0,25 je Seite, MDPI 0,2), Gewindestange 0,30 (Gewindegänge).
// - Handelslängen: CFK, Alu, GFK, Gewindestange 1000/2000, Buche 1000 (übliche Lieferlängen, DIN 976 1 m).
// - 1.1: CFK Ø3/Ø4 und Buche Ø6 – die kleinen Stufen, auf die der STL-Zerleger bei schmalen Flächen ausweicht.

export type HalbzeugArt = "stab" | "rohr" | "gewinde";
export type Werkstoff = "cfk" | "alu" | "gfk" | "buche" | "stahl";

export interface Halbzeug {
  id: string; // „cfk-8“, „alu-rohr-12x1“, „m8“, „eigen“
  name: string; // „CFK-Stab Ø8“
  art: HalbzeugArt;
  werkstoff: Werkstoff;
  d: number; // Außen-Ø (Nennmaß) in mm – bei Gewinde der Nenn-Ø
  di: number; // Innen-Ø (Rohr), sonst 0
  dTrag?: number; // Ersatz-Ø für Masse und Steifigkeit (Gewinde: aus dem Spannungsquerschnitt)
  E: number; // E-Modul in GPa
  rho: number; // Dichte in g/cm³
  handelslaengen: readonly number[]; // mm, aufsteigend
  klebespalt: number; // radial, mm (gehört zum Halbzeug, nicht zum Drucker)
  quelle: string;
  hinweis?: string;
  eingemessen: false;
}

export const WERKSTOFFE: Readonly<Record<Werkstoff, { name: string; E: number; rho: number; quelle: string }>> = Object.freeze({
  cfk: Object.freeze({ name: "CFK", E: 140, rho: 1.55, quelle: "F09: CFK pultrudiert E ≈ 140 GPa, ρ 1,55" }),
  alu: Object.freeze({ name: "Alu", E: 70, rho: 2.7, quelle: "F09: EN AW-6060 E 70 GPa, ρ 2,7" }),
  gfk: Object.freeze({ name: "GFK", E: 40, rho: 2.0, quelle: "F09: GFK E ≈ 40 GPa; ρ 2,0 Annahme" }),
  buche: Object.freeze({ name: "Buche", E: 14, rho: 0.72, quelle: "F09: Buche E ≈ 14 GPa; ρ 0,72 Annahme" }),
  stahl: Object.freeze({ name: "Stahl", E: 210, rho: 7.85, quelle: "Stahl E 210 GPa, ρ 7,85 (DIN 976)" }),
});

const KLEBESPALT = 0.2; // radial, mm
const KLEBESPALT_GEWINDE = 0.3;
const SPANNUNGSQUERSCHNITT: Readonly<Record<number, number>> = Object.freeze({ 6: 20.1, 8: 36.6, 10: 58.0 }); // mm², ISO 898-1

function zeile(id: string, name: string, art: HalbzeugArt, werkstoff: Werkstoff, d: number, di: number, laengen: number[], quelle: string, hinweis?: string): Halbzeug {
  const w = WERKSTOFFE[werkstoff];
  const h: Halbzeug = {
    id, name, art, werkstoff, d, di, E: w.E, rho: w.rho, handelslaengen: Object.freeze(laengen),
    klebespalt: art === "gewinde" ? KLEBESPALT_GEWINDE : KLEBESPALT, quelle: `${quelle}; ${w.quelle}`, eingemessen: false,
    ...(art === "gewinde" && { dTrag: Math.sqrt((4 * SPANNUNGSQUERSCHNITT[d]) / Math.PI) }),
    ...(hinweis && { hinweis }),
  };
  return Object.freeze(h);
}

const Q_STAB = "Nennmaß, übliche Lieferlängen 1 m / 2 m";
const H_STREUT = "Nennmaß – Ø mit dem Messschieber nachmessen (streut ±0,1–0,3)";
const H_PASSSTIFT = "Klein – als Passstift für dünne Teile (STL-Zerleger: Mittelebene, schmale Schnittflächen)";
export const HALBZEUGE: Readonly<Record<string, Halbzeug>> = Object.freeze(Object.fromEntries([
  zeile("cfk-3", "CFK-Stab Ø3", "stab", "cfk", 3, 0, [1000, 2000], Q_STAB, H_PASSSTIFT),
  zeile("cfk-4", "CFK-Stab Ø4", "stab", "cfk", 4, 0, [1000, 2000], `${Q_STAB}; Maw-Projekt Passstifte Ø4`, H_PASSSTIFT),
  zeile("cfk-6", "CFK-Stab Ø6", "stab", "cfk", 6, 0, [1000, 2000], Q_STAB, H_STREUT),
  zeile("cfk-8", "CFK-Stab Ø8", "stab", "cfk", 8, 0, [1000, 2000], `${Q_STAB}; Maw-Projekt Ø8`, H_STREUT),
  zeile("cfk-10", "CFK-Stab Ø10", "stab", "cfk", 10, 0, [1000, 2000], Q_STAB, H_STREUT),
  zeile("cfk-rohr-10x8", "CFK-Rohr 10×8", "rohr", "cfk", 10, 8, [1000, 2000], Q_STAB, H_STREUT),
  zeile("cfk-rohr-12x10", "CFK-Rohr 12×10", "rohr", "cfk", 12, 10, [1000, 2000], Q_STAB, H_STREUT),
  zeile("alu-8", "Alu-Stab Ø8", "stab", "alu", 8, 0, [1000, 2000], Q_STAB),
  zeile("alu-10", "Alu-Stab Ø10", "stab", "alu", 10, 0, [1000, 2000], Q_STAB),
  zeile("alu-rohr-10x1", "Alu-Rohr 10×1", "rohr", "alu", 10, 8, [1000, 2000], Q_STAB),
  zeile("alu-rohr-12x1", "Alu-Rohr 12×1", "rohr", "alu", 12, 10, [1000, 2000], Q_STAB),
  zeile("gfk-8", "GFK-Stab Ø8", "stab", "gfk", 8, 0, [1000, 2000], Q_STAB, H_STREUT),
  zeile("buche-6", "Buche Ø6", "stab", "buche", 6, 0, [1000], "Rundstab 1 m", "Holzstäbe sind oft krumm und haben Untermaß – nachmessen"),
  zeile("buche-8", "Buche Ø8", "stab", "buche", 8, 0, [1000], "Rundstab 1 m", "Holzstäbe sind oft krumm und haben Untermaß – nachmessen"),
  zeile("buche-10", "Buche Ø10", "stab", "buche", 10, 0, [1000], "Rundstab 1 m", "Holzstäbe sind oft krumm und haben Untermaß – nachmessen"),
  zeile("buche-12", "Buche Ø12", "stab", "buche", 12, 0, [1000], "Rundstab 1 m", "Holzstäbe sind oft krumm und haben Untermaß – nachmessen"),
  zeile("m6", "Gewindestange M6", "gewinde", "stahl", 6, 0, [1000, 2000], "DIN 976, Spannungsquerschnitt 20,1 mm²"),
  zeile("m8", "Gewindestange M8", "gewinde", "stahl", 8, 0, [1000, 2000], "DIN 976, Spannungsquerschnitt 36,6 mm²"),
  zeile("m10", "Gewindestange M10", "gewinde", "stahl", 10, 0, [1000, 2000], "DIN 976, Spannungsquerschnitt 58,0 mm²"),
].map((h) => [h.id, h])));
export const HALBZEUG_IDS: readonly string[] = Object.freeze(Object.keys(HALBZEUGE));
export const HALBZEUG_VORGABE = "cfk-8";

export const istHalbzeugId = (id: string): boolean => Object.hasOwn(HALBZEUGE, id);

/** Eigener Stab (Wahl „Eigener“): Ø 3–20 mm, Werkstoff wählbar (Vorgabe CFK). */
export function eigenesHalbzeug(d: number, werkstoff: Werkstoff = "cfk"): Halbzeug {
  if (!(Number.isFinite(d) && d >= 3 && d <= 20)) throw new Error("Eigener Stab: Ø 3 … 20 mm");
  const w = WERKSTOFFE[werkstoff];
  return Object.freeze({
    id: "eigen", name: `Eigener Stab Ø${String(d).replace(".", ",")}`, art: "stab", werkstoff, d, di: 0, E: w.E, rho: w.rho,
    handelslaengen: Object.freeze([1000, 2000]), klebespalt: KLEBESPALT, quelle: `Nutzereingabe; ${w.quelle}`, hinweis: "Maße und Werkstoff vor Verwendung prüfen", eingemessen: false,
  } satisfies Halbzeug);
}

/** Querschnitt des Halbzeugs (mm²) und Flächenmoment I (mm⁴) – aus dTrag bzw. d und di. */
export function querschnitt(h: Halbzeug): { A: number; I: number } {
  const d = h.dTrag ?? h.d, di = h.di;
  return { A: (Math.PI / 4) * (d * d - di * di), I: (Math.PI / 64) * (d ** 4 - di ** 4) };
}

/** Masse (g) eines Stücks der Länge L (mm) und Biegesteifigkeit EI (N·m²). */
export function stabKennwerte(h: Halbzeug, L: number): { masse: number; EI: number } {
  const { A, I } = querschnitt(h);
  return { masse: (A * L * h.rho) / 1000, EI: h.E * I * 1e-3 }; // ρ g/cm³ = 1e-3 g/mm³; E GPa = 1e9 N/m², I mm⁴ = 1e-12 m⁴
}

/** Kleinste Handelslänge ≥ L, sonst null (Stoß/Muffe nötig). */
export const handelslaenge = (h: Halbzeug, L: number): number | null => h.handelslaengen.find((x) => x >= L) ?? null;
