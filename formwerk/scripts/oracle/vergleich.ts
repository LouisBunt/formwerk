// Vergleich der Referenzteile-Prüfung: Messung je Kern gegen die Sollwerte (erwartet.json), Roundtrip gegen die
// Messung vor dem Export, die Kerne untereinander, Form gegen Formeln, Formabgleich und OpenSCAD gegen ihre Toleranzen.
// Rein.
//
// Toleranzen (erwartet.json „toleranz“): rel (Volumen, Fläche; Standard 1e-6), abs in mm (Schwerpunkt und Hülle je
// Koordinate; Standard 0,01 mm), oberflaeche (Formabgleich; Standard 2 × Sehnenfehler des Exports + Pfeilhöhe der
// Referenz + 0,001 mm), kerne (WASM gegen nativ, Volumen und Fläche relativ; Standard 1e-6). Körper- und Flächenzahl genau.

import type { Messung, RoundtripLauf } from "./arbeiter.ts";
import { type Bekannt, type BekanntArt, type Erwartet, type Format, GROESSEN, type Groesse, type Kern, type Vec3 } from "./fall.ts";

export type Status = "ok" | "abweichung" | "fehler" | "bekannt" | "uebersprungen";

// Wozu eine Abweichung gehört – ein bekannter Befund erklärt nur die Arten, die er nennt (bekannt.betrifft); „erwartet“
// (ein erwarteter Kernfehler blieb aus) und „openscad“ (der Fall selbst) erklärt er nie
export type AbweichungArt = BekanntArt | "erwartet" | "openscad";

export interface Abweichung {
  was: string;
  ist: string;
  soll: string;
  art: AbweichungArt;
}

// Zahlen im Bericht mit Dezimalkomma wie in Formwerks Meldungen
const f = (x: number, stellen = 6) => (Math.abs(x) >= 1e5 ? x.toFixed(2) : Number(x.toPrecision(stellen)).toString()).replace(".", ",");
const fv = (v: readonly number[] | null | undefined) => (v ? `(${v.map((x) => f(x, 5)).join("; ")})` : "–");

/** Messung gegen Sollwerte – nur die Größen aus `liste`; ungültige Körper sind immer eine Abweichung. */
export function messungPruefen(m: Messung, e: Erwartet, liste: readonly Groesse[]): Abweichung[] {
  const aus: Abweichung[] = [];
  if (!m.gueltig) aus.push({ was: "gültig", ist: "nein", soll: "ja (BRepCheck bzw. geschlossenes Netz)", art: "gueltig" });
  const rel = (was: string, art: Groesse, ist: number, soll: number) => {
    if (!(Math.abs(ist - soll) <= e.toleranz.rel * Math.abs(soll))) aus.push({ was, ist: f(ist, 10), soll: `${f(soll, 10)} ± ${f(e.toleranz.rel * 100, 3)} %`, art });
  };
  const absolut = (was: string, art: Groesse, ist: readonly number[] | null | undefined, soll: readonly number[] | undefined) => {
    if (!soll) return; // nicht verglichen (fall.ts verlangt den Sollwert, wenn er verglichen wird)
    if (!ist || ist.some((x, i) => !(Math.abs(x - soll[i]!) <= e.toleranz.abs))) aus.push({ was, ist: fv(ist), soll: `${fv(soll)} ± ${f(e.toleranz.abs, 3)}`, art });
  };
  for (const g of liste) {
    if (g === "koerper" && m.koerper !== e.koerper) aus.push({ was: "Körper", ist: String(m.koerper), soll: String(e.koerper), art: g });
    if (g === "volumen") rel("Volumen mm³", g, m.volumen, e.volumen);
    if (g === "flaeche") rel("Fläche mm²", g, m.flaeche, e.flaeche);
    if (g === "schwerpunkt") absolut("Schwerpunkt", g, m.schwerpunkt, e.schwerpunkt);
    if (g === "huelle") {
      absolut("Hülle min", g, m.huelle?.min, e.huelle?.min);
      absolut("Hülle max", g, m.huelle?.max, e.huelle?.max);
    }
    if (g === "flaechen" && e.flaechen !== undefined && m.flaechen !== e.flaechen) aus.push({ was: "Flächen", ist: m.flaechen === null ? "Netzkörper" : String(m.flaechen), soll: String(e.flaechen), art: g });
  }
  return aus;
}

/** Roundtrip gegen die Messung vor dem Export: Körperzahl, Volumen, Hülle (STL mit Sehnen-Toleranz), B-Rep-Flächen. */
export function roundtripPruefen(r: RoundtripLauf, vorher: Messung, e: Erwartet, sehne: number): Abweichung[] {
  if (!r.ok || !r.mass) return [{ was: r.format.toUpperCase(), ist: r.fehler ?? "kein Ergebnis", soll: "Datei lässt sich wieder laden", art: "roundtrip" }];
  const m = r.mass;
  const aus: Abweichung[] = [];
  const netz = r.format === "stl";
  // STL: das Netz liegt innerhalb der Sehne an der Fläche – Volumen bis Sehne × Fläche (dreifach), Hülle bis 2 × Sehne
  const rel = netz ? Math.max(e.toleranz.rel, (3 * sehne * vorher.flaeche) / Math.max(vorher.volumen, 1e-9)) : 1e-6;
  const abs = netz ? e.toleranz.abs + 2 * sehne : Math.min(e.toleranz.abs, 1e-4);
  const name = r.format === "3mf" ? "3MF-Projekt" : r.format.toUpperCase();
  const art = "roundtrip" as const;
  if (!m.gueltig) aus.push({ was: `${name} gültig`, ist: "nein", soll: "ja", art });
  if (m.koerper !== vorher.koerper) aus.push({ was: `${name} Körper`, ist: String(m.koerper), soll: String(vorher.koerper), art });
  if (!(Math.abs(m.volumen - vorher.volumen) <= rel * Math.abs(vorher.volumen))) aus.push({ was: `${name} Volumen`, ist: f(m.volumen), soll: `${f(vorher.volumen)} ± ${f(rel * 100, 3)} %`, art });
  for (const [w, ist, soll] of [["min", m.huelle?.min, vorher.huelle?.min], ["max", m.huelle?.max, vorher.huelle?.max]] as const) {
    if (!ist || !soll || ist.some((x, i) => !(Math.abs(x - soll[i]!) <= abs))) aus.push({ was: `${name} Hülle ${w}`, ist: fv(ist), soll: `${fv(soll)} ± ${f(abs, 3)}`, art });
  }
  if (!netz && vorher.flaechen !== null && m.flaechen !== vorher.flaechen) aus.push({ was: `${name} Flächen`, ist: String(m.flaechen), soll: String(vorher.flaechen), art });
  return aus;
}

// Kerne untereinander: die Hülle kommt aus dem B-Rep (beide Kerne genau gleich), der Schwerpunkt aus dem feinen Netz
export const HUELLE_KERNE = 1e-4; // mm

/** Was die Kerne untereinander vergleichen: alle Größen – unabhängig davon, ob der Fall einen Sollwert hat –, außer
 *  denen, die eine Kern-Einschränkung (kerne.<kern>.vergleich) ausnimmt oder ein bekannter Befund eines Kerns betrifft. */
export function kernListe(e: Erwartet, bekannt: readonly (Bekannt | undefined)[] = []): Groesse[] {
  const eigen = (["wasm", "nativ"] as Kern[]).flatMap((k) => (e.kerne[k]?.vergleich ? [e.kerne[k]!.vergleich!] : []));
  return GROESSEN.filter((g) => eigen.every((l) => l.includes(g)) && !bekannt.some((b) => b?.betrifft.includes(g)));
}

/** WASM gegen nativ (Kern-Vertrag: beide rechnen gleich): Körper und Flächen genau, Volumen und Fläche relativ
 *  ± toleranz.kerne, Schwerpunkt ± toleranz.abs, Hülle ± HUELLE_KERNE – je Größe aus `liste`. ist = WASM, soll = nativ. */
export function kernePruefen(w: Messung, n: Messung, liste: readonly Groesse[], tol: { kerne: number; abs: number }): Abweichung[] {
  const aus: Abweichung[] = [];
  if (liste.includes("koerper") && w.koerper !== n.koerper) aus.push({ was: "Körper", ist: String(w.koerper), soll: String(n.koerper), art: "koerper" });
  for (const [g, was] of [["volumen", "Volumen mm³"], ["flaeche", "Fläche mm²"]] as const) {
    if (liste.includes(g) && !(Math.abs(w[g] - n[g]) <= tol.kerne * Math.max(Math.abs(n[g]), 1e-9))) aus.push({ was: `${was} (± ${f(tol.kerne * 100, 2)} %)`, ist: f(w[g], 10), soll: f(n[g], 10), art: g });
  }
  const nah = (a: readonly number[] | null | undefined, b: readonly number[] | null | undefined, t: number) => !!a && !!b && a.every((x, i) => Math.abs(x - b[i]!) <= t);
  if (liste.includes("schwerpunkt") && !nah(w.schwerpunkt, n.schwerpunkt, tol.abs)) aus.push({ was: `Schwerpunkt (± ${f(tol.abs, 3)})`, ist: fv(w.schwerpunkt), soll: fv(n.schwerpunkt), art: "schwerpunkt" });
  if (liste.includes("huelle"))
    for (const s of ["min", "max"] as const) if (!nah(w.huelle?.[s], n.huelle?.[s], HUELLE_KERNE)) aus.push({ was: `Hülle ${s} (± ${f(HUELLE_KERNE, 3)})`, ist: fv(w.huelle?.[s]), soll: fv(n.huelle?.[s]), art: "huelle" });
  if (liste.includes("flaechen") && w.flaechen !== n.flaechen) aus.push({ was: "Flächen", ist: w.flaechen === null ? "Netzkörper" : String(w.flaechen), soll: n.flaechen === null ? "Netzkörper" : String(n.flaechen), art: "flaechen" });
  return aus;
}

export interface FormBefund {
  gegen: "form" | "openscad";
  max: number;
  mittel: number;
  wo: Vec3;
  toleranz: number;
  ok: boolean;
}

export interface KernBefund {
  kern: Kern;
  status: Status;
  abweichungen: Abweichung[]; // Messung, Formabgleich, Roundtrip – alles, was rot ist
  roundtrip: { format: Format; ok: boolean; ms: number; bytes?: number }[];
  form: FormBefund[];
  ms: number;
  mass?: Messung;
  fehler?: string;
  absturz?: true; // der Arbeiter stürzte bei diesem Fall ab, hing oder kam nicht dazu – erklärt kein bekannter Befund
  bekannt?: Bekannt;
  notiz?: string; // Begründung einer Kern-Einschränkung (erwartet.json kerne)
  erwarteterFehler?: string; // dieser Kern kann es nicht und meldete den erwarteten Fehler
  vergleich: readonly Groesse[];
  bekanntBestanden?: true; // als bekannt eingetragen, aber was er betrifft, ist jetzt grün
}

/** Erklärt der bekannte Befund diese Abweichung? */
export const erklaert = (a: Pick<Abweichung, "art">, bekannt: Bekannt | undefined) => !!bekannt && (bekannt.betrifft as readonly string[]).includes(a.art);

/** Status aus Fehler, Abweichungen und dem Eintrag „bekannt“: bekannt ist nur, was der Befund betrifft – jede andere
 *  Abweichung, ein Fehler ohne „fehler“ in betrifft und jeder Absturz bleiben rot. */
export function statusVon(fehler: string | undefined, abweichungen: readonly Abweichung[], bekannt: Bekannt | undefined, absturz = false): { status: Status; bekanntBestanden?: true } {
  if (fehler && (absturz || !erklaert({ art: "fehler" }, bekannt))) return { status: "fehler" };
  if (abweichungen.some((a) => !erklaert(a, bekannt))) return { status: "abweichung" };
  if (fehler || abweichungen.length) return { status: "bekannt" };
  return bekannt ? { status: "ok", bekanntBestanden: true } : { status: "ok" };
}

export interface ScadBefund {
  status: Status;
  grund?: string; // übersprungen bzw. Fehler
  volumen?: number;
  toleranzRel?: number;
  abweichungen: Abweichung[];
  ms: number;
  ausCache?: boolean;
}

/** Relativer Flächen-Fehlbetrag eines eingeschriebenen n-Ecks gegenüber dem Kreis: 1 − sin(2π/n)/(2π/n). */
export const vieleckFehlbetrag = (n: number) => 1 - Math.sin((2 * Math.PI) / n) / ((2 * Math.PI) / n);

/** Referenznetz der Form gegen die Formeln: das Netz weicht höchstens um seine Schranke (je gekrümmtem Grundkörper
 *  Spalt × Fläche, form.ts) vom genauen Volumen ab, dazu 1e-6 für die Rechnung. Ist es weiter weg, passen Form und
 *  Formeln nicht zusammen – der Fall ist falsch, nicht Formwerk. */
export function formFormelnPruefen(r: { volumen: number; schranke: number }, e: Pick<Erwartet, "volumen">): { ok: boolean; toleranz: number; unterschied: number } {
  const toleranz = r.schranke + 1e-6 * Math.abs(e.volumen);
  const unterschied = Math.abs(r.volumen - e.volumen);
  return { ok: unterschied <= toleranz, toleranz, unterschied };
}

/** OpenSCAD-Netz gegen die Sollwerte. Volumen: mit der Schranke der Form für $fn (eingeschriebene Vielecke: je gekrümmtem
 *  Grundkörper Spalt × Fläche, form.ts) plus 1e-5 für die Zahlen im STL (OpenSCAD schreibt 6 Stellen); ohne Form (teil.scad
 *  von Hand) 3 × n-Eck-Fehlbetrag + 1e-4 relativ. Hülle mit der doppelten Pfeilhöhe. */
export function scadPruefen(m: { volumen: number; huelle: { min: Vec3; max: Vec3 } }, e: Erwartet, fn: number, pfeil: number, schranke?: number): { abweichungen: Abweichung[]; toleranzRel: number } {
  const toleranzRel = schranke !== undefined ? schranke / Math.max(Math.abs(e.volumen), 1e-9) + 1e-5 : Math.max(e.toleranz.rel, 3 * vieleckFehlbetrag(fn) + 1e-4);
  const aus: Abweichung[] = [];
  const art = "openscad" as const;
  if (!(Math.abs(m.volumen - e.volumen) <= toleranzRel * Math.abs(e.volumen))) aus.push({ was: "OpenSCAD Volumen", ist: f(m.volumen), soll: `${f(e.volumen)} ± ${f(toleranzRel * 100, 3)} %`, art });
  if (e.huelle) {
    const abs = e.toleranz.abs + 2 * pfeil;
    for (const [w, ist, soll] of [["min", m.huelle.min, e.huelle.min], ["max", m.huelle.max, e.huelle.max]] as const) {
      if (ist.some((x, i) => !(Math.abs(x - soll[i]!) <= abs))) aus.push({ was: `OpenSCAD Hülle ${w}`, ist: fv(ist), soll: `${fv(soll)} ± ${f(abs, 3)}`, art });
    }
  }
  return { abweichungen: aus, toleranzRel };
}

export { f as zahlKurz, fv as vecKurz };
