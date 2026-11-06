// F5 Gehäuse – Parameter (rein, ohne Kern): Schema, Vorgaben (Startwerte), Ableitungen und Prüfungen
// (entwurf/funktionen/F05 Endfassung §3, §4.0–4.6; Plan „Ideen 1–10“ W2-4: D1 + v1; F13 D2: v2 ohne Drucker).
//
// v1: Boden + Schraubdeckel auf 4 Eck-Domen (Einschmelzmutter ruthex oder direkt eingedreht, Senkkopf ISO 10642 oder
// aufliegender Zylinderkopf ISO 4762), Öffnungsliste bis 24 (rund, Kabelverschraubung, Einbauteil, Kerbe, Rechteck),
// Lüftungsschlitze (Seiten mit 45°-Dach, Deckel ohne), Platinen-Säulen nach Rechteck-Lochbild (Pi-4/5-Vorbelegung).
// Alle v1-Felder haben `.default(…)`: gespeicherte D1-Gehäuse bleiben lesbar (gleiche Version 1).
//
// Lokales System (§4.0): Ursprung in der Mitte des Innengrundrisses auf dem Boden (Z = 0), X = Breite, Y = Tiefe (−Y = vorne),
// Z = Druckrichtung des Bodens. Ba = Bi + 2w, Ta = Ti + 2w, Hb = b + Hi.
//
// v2 (F13 D2, druckerfrei): Spiel, Bodenfase und die Zugaben (Loch, Senkung, Einschmelz, Kernloch) sind Parameter mit
// Startwert (daten/startwerte.ts); Boden und Deckel gelten ungerundet; „0 = auto“ bleiben Wand (2,0), Deckeldicke
// (max(2; Senkungstiefe + Restboden)), Restboden (0,6), Schlitz-Steg und -Länge. Kein Bauraum mehr.
// Alle Zahlen hier sind Konstruktionsregeln aus F5 mit Quelle; Normmaße aus daten/normteile.ts, Bauteile aus
// daten/{einbauteile,durchfuehrungen,platinen}.ts, feste Grenzen (Mindestwand 0,9 = zwei Linien) aus startwerte.ts.
//
// Öffnungsliste (§1.3 Nr. 3, G7): `oeffnungen` ist der versionierte JSON-Text {"liste":[…],"v":1} – die Wahrheit. Die
// Felder typ/seite/teil/u/v/d/ob/oh zeigen die ZULETZT gesetzte Öffnung (F5 §2.2: „u, v, Ø bzw. B/H ändern die zuletzt
// gesetzte Öffnung“), bei leerer Liste die Vorlage der nächsten. `oeffnung` = neu | weg ist eine Aktion (neu: Kopie der
// letzten daneben; weg: die letzte entfernen, Rücktaste), `oref` der Fingerabdruck der Öffnung, aus der die Felder
// stammen. Der Abgleich (oeffnungenAbgleichen, vor dem Schema) entscheidet eindeutig: Stimmt die letzte Öffnung noch mit
// `oref` überein, hat sich ein Feld geändert → die letzte Öffnung übernimmt es; hat sich die Liste geändert (Fern,
// JSON-Feld) → die Liste gilt, die Felder folgen ihr.

import { z } from "zod";
import type { InfoZeile } from "../../befehle/rahmen.ts";
import { DURCHFUEHRUNG_IDS, durchfuehrung, istDurchfuehrungId, ringwulst } from "../../daten/durchfuehrungen.ts";
import { EINBAUTEIL_IDS, einbauteil, istEinbauteilId, randFrei } from "../../daten/einbauteile.ts";
import { altRaster, altSchichtMax, altWert, altZRaster, altZugabe, type MigrationsKontext, uebernommenJson, uebernommenListe } from "../../daten/migration.ts";
import { type Groesse, groesseText, type LochMasse, lochMasse, NORMTEILE, type Zugabe, zahl as mm } from "../../daten/normteile.ts";
import { EIGEN_DICKE, EIGEN_RAND, type Platine, PLATINEN } from "../../daten/platinen.ts";
import { kanonischesJson, listenJson } from "../../daten/schema.ts";
import { STARTWERTE, startZugabe } from "../../daten/startwerte.ts";
import { type ListenDef, listenParam, listeLesen } from "../param.ts";
import type { Parameter } from "../typen.ts";

// ── Wahlwerte ─────────────────────────────────────────────────────────────────────────────────────────────

export const SCHRAUBEN = ["M2.5", "M3", "M4"] as const satisfies readonly Groesse[];
export type Schraube = (typeof SCHRAUBEN)[number];
export const BEFESTIGUNGEN = ["einschmelz", "eindrehen"] as const; // ruthex-Einschmelzmutter bzw. direkt eingedreht
export type Befestigung = (typeof BEFESTIGUNGEN)[number];
export const KOEPFE = ["senk", "zylinder"] as const; // Senkkopf ISO 10642 bzw. Zylinderkopf ISO 4762 aufliegend
export type Kopf = (typeof KOEPFE)[number];
export const MASSBEZUEGE = ["innen", "aussen"] as const;
export type Massbezug = (typeof MASSBEZUEGE)[number];
export const LUEFTUNGEN = ["aus", "seiten", "deckel", "beide"] as const; // F5 §3: aus / Seiten / Deckel / beide
export type Lueftung = (typeof LUEFTUNGEN)[number];
export const LOCHBILDER = ["aus", "eigen", "pi"] as const; // F5 §3: aus / eigenes Rechteck / Pi-4/5-Vorbelegung
export type Lochbild = (typeof LOCHBILDER)[number];
export const PLATINEN_GEWINDE = ["M2.5", "M3"] as const satisfies readonly Groesse[];
export const DREHUNGEN = ["0", "90"] as const;

export const OEFFNUNGS_TYPEN = ["rund", "verschraubung", "einbauteil", "kerbe", "rechteck"] as const;
export type OeffnungsTyp = (typeof OEFFNUNGS_TYPEN)[number];
export const WAENDE = ["vorne", "hinten", "links", "rechts"] as const;
export type Wand = (typeof WAENDE)[number];
export const SEITEN = [...WAENDE, "deckel"] as const;
export type Seite = (typeof SEITEN)[number];
export const TEILE = [...DURCHFUEHRUNG_IDS, ...EINBAUTEIL_IDS] as const; // Verschraubungen und Einbauteile
export type Teil = (typeof TEILE)[number];
export const OEFFNUNG_AKTIONEN = ["", "neu", "weg"] as const;
export const OEFFNUNGEN_MAX = 24; // F5 §3
export const TYP_NAMEN: Readonly<Record<OeffnungsTyp, string>> = { rund: "Rund", verschraubung: "Kabelverschraubung", einbauteil: "Einbauteil", kerbe: "Kerbe", rechteck: "Rechteck" };
export const SEITEN_NAMEN: Readonly<Record<Seite, string>> = { vorne: "vorne", hinten: "hinten", links: "links", rechts: "rechts", deckel: "Deckel" };

// ── Öffnungsliste (G7) ────────────────────────────────────────────────────────────────────────────────────

const LAGE_MAX = 400;
const ZahlLage = z.number().min(-LAGE_MAX).max(LAGE_MAX);
export const OEFFNUNG_D = [1, 60] as const; // Ø rund/Kerbe
export const OEFFNUNG_BH = [1, 200] as const; // Rechteck B × H

const Eintrag = z
  .object({
    typ: z.enum(OEFFNUNGS_TYPEN),
    seite: z.enum(SEITEN),
    u: ZahlLage, // längs der Wand (von außen gesehen nach rechts), im Deckel x
    v: ZahlLage.optional(), // Höhe der Mitte über dem Innenboden, im Deckel y
    d: z.number().min(OEFFNUNG_D[0]).max(OEFFNUNG_D[1]).optional(),
    b: z.number().min(OEFFNUNG_BH[0]).max(OEFFNUNG_BH[1]).optional(),
    h: z.number().min(OEFFNUNG_BH[0]).max(OEFFNUNG_BH[1]).optional(),
    teil: z.enum(TEILE).optional(),
  })
  .strict();
export type OeffnungEintrag = z.infer<typeof Eintrag>;

// Welche Angaben je Typ dazugehören (genau diese – so bleibt der JSON-Text kanonisch)
export const FELDER_JE_TYP: Readonly<Record<OeffnungsTyp, readonly ("v" | "d" | "b" | "h" | "teil")[]>> = {
  rund: ["v", "d"],
  verschraubung: ["v", "teil"],
  einbauteil: ["v", "teil"],
  kerbe: ["d"], // von der Oberkante, ohne Höhe
  rechteck: ["v", "b", "h"],
};
const ANGABEN = ["v", "d", "b", "h", "teil"] as const;

const Liste = z
  .object({ liste: z.array(Eintrag).max(OEFFNUNGEN_MAX, `höchstens ${OEFFNUNGEN_MAX} Öffnungen`) })
  .strict()
  .superRefine((l, ctx) => {
    l.liste.forEach((e, i) => {
      const was = `Öffnung ${i + 1} (${TYP_NAMEN[e.typ]})`;
      const fehler = (message: string) => ctx.addIssue({ code: "custom", message: `${was}: ${message}`, path: ["liste", i] });
      for (const k of ANGABEN) {
        const soll = FELDER_JE_TYP[e.typ].includes(k);
        if (soll && e[k] === undefined) fehler(`„${k}“ fehlt`);
        if (!soll && e[k] !== undefined) fehler(`„${k}“ gehört nicht dazu`);
      }
      if ((e.typ === "kerbe" || e.typ === "verschraubung") && e.seite === "deckel") fehler("nur in einer Seitenwand");
      if (e.typ === "verschraubung" && e.teil !== undefined && !istDurchfuehrungId(e.teil)) fehler(`Verschraubung ${DURCHFUEHRUNG_IDS.join(", ")}`);
      if (e.typ === "einbauteil" && e.teil !== undefined && !istEinbauteilId(e.teil)) fehler(`Einbauteil ${EINBAUTEIL_IDS.join(", ")}`);
    });
  });
export const OEFFNUNGS_LISTE: ListenDef<{ liste: OeffnungEintrag[] }> = { version: 1, schema: Liste as unknown as z.ZodType<{ liste: OeffnungEintrag[] }> };
export const LEERE_LISTE = listenJson({ liste: [], v: 1 });

// Die Öffnungen eines (geprüften) Parametersatzes
export function oeffnungenVon(p: Pick<GehaeuseParameter, "oeffnungen">): OeffnungEintrag[] {
  const r = listeLesen(OEFFNUNGS_LISTE, p.oeffnungen);
  if (!r.ok) throw new Error(r.grund);
  return r.wert.liste;
}
export const oeffnungenText = (liste: readonly OeffnungEintrag[]): string => listenJson({ liste: [...liste], v: OEFFNUNGS_LISTE.version });

// ── Schema ─────────────────────────────────────────────────────────────────────────────────────────────────

export const GEHAEUSE_VERSION = 2;
const zugabeZahl = (start: number) => z.number().min(-1).max(2).default(start);
// Bereiche wie F5 §3; was von anderen Werten abhängt (B ≥ 2·D + 10, Eckradius …), prüft masseAbleiten mit Feld
const GehaeuseObjekt = z.object({
  breite: z.number().min(10).max(400), // innen (Maßbezug „aussen“: außen)
  tiefe: z.number().min(10).max(400),
  hoehe: z.number().min(3).max(400), // innen Hi bzw. außen zusammengebaut Hb + d
  massbezug: z.enum(MASSBEZUEGE),
  wand: z.number().min(0).max(8), // 0 = auto: 2,0
  boden: z.number().min(1).max(6), // wie eingegeben (v1: auf das Schichtraster gerundet)
  eckradius: z.number().min(0).max(100),
  deckel: z.number().min(0).max(8), // 0 = auto: Mindestdicke
  randhoehe: z.number().min(2).max(15), // Zentrierrand f
  spiel: z.number().min(0.1).max(1), // je Seite Deckelrand ↔ Boden (v1: 0 = Profilwert)
  // v2 (F13 D2): Bodenfase (0 = aus), Restboden (0 = auto 0,6), Zugaben, „aus 0.8 übernommen“ (Migration)
  bodenfase: z.number().min(0).max(2).default(STARTWERTE.fase.bodenfaseGehaeuse),
  restboden: z.number().min(0).max(5).default(0),
  zugabeLoch: zugabeZahl(STARTWERTE.zugabe.loch),
  zugabeKopf: zugabeZahl(STARTWERTE.zugabe.kopf),
  zugabeEinschmelz: zugabeZahl(STARTWERTE.zugabe.einschmelz),
  zugabeKernloch: zugabeZahl(STARTWERTE.zugabe.kernloch),
  uebernommen: z.string().max(500).default(""),
  // Mindestwand (Dome, Zentrierrand, Stege, Säulen): 0 = Startwert 0,9; nur die Migration setzt den Wert eines alten
  // Profils (2 × Linie), wenn er die Maße ändert (F13 Review „Geometrie bleibt“)
  minWand: z.number().min(0).max(5).default(0),
  schraube: z.enum(SCHRAUBEN),
  befestigung: z.enum(BEFESTIGUNGEN),
  kopf: z.enum(KOEPFE),
  // v1: Lüftung (F5 §3)
  lueftung: z.enum(LUEFTUNGEN).default("aus"),
  schlitzBreite: z.number().min(1).max(5).default(2), // Nennbreite, gebaut + Bohrzugabe
  schlitzSteg: z.number().min(0).max(10).default(0), // 0 = auto: max(2,0; 2·Linie)
  schlitzLaenge: z.number().min(0).max(100).default(0), // 0 = auto: min(20; 0,5·Hi)
  // v1: Öffnungen (G7-Liste + Felder der letzten Öffnung)
  oeffnungen: listenParam(OEFFNUNGS_LISTE).default(LEERE_LISTE),
  typ: z.enum(OEFFNUNGS_TYPEN).default("rund").meta({ intern: true }),
  seite: z.enum(SEITEN).default("vorne").meta({ intern: true }),
  teil: z.enum(TEILE).default("klinke").meta({ intern: true }),
  u: ZahlLage.default(0).meta({ intern: true }),
  v: ZahlLage.default(15).meta({ intern: true }),
  d: z.number().min(OEFFNUNG_D[0]).max(OEFFNUNG_D[1]).default(8).meta({ intern: true }),
  ob: z.number().min(OEFFNUNG_BH[0]).max(OEFFNUNG_BH[1]).default(10).meta({ intern: true }),
  oh: z.number().min(OEFFNUNG_BH[0]).max(OEFFNUNG_BH[1]).default(5).meta({ intern: true }),
  oeffnung: z.enum(OEFFNUNG_AKTIONEN).default("").meta({ intern: true }),
  oref: z.string().max(2000).default("").meta({ intern: true }),
  // v1: Platinen-Säulen (F5 §3)
  lochbild: z.enum(LOCHBILDER).default("aus"),
  lochB: z.number().min(5).max(300).default(58), // eigenes Lochbild (Lochmitten)
  lochT: z.number().min(5).max(300).default(49),
  saeule: z.number().min(2).max(30).default(5), // Säulenhöhe über dem Innenboden
  platineX: z.number().min(-200).max(200).default(0), // Mitte des Platinenumrisses im Innenraum
  platineY: z.number().min(-200).max(200).default(0),
  gewinde: z.enum(PLATINEN_GEWINDE).default("M2.5"),
  drehung: z.enum(DREHUNGEN).default("0"),
});

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

// Felder der zuletzt gesetzten Öffnung
export interface OeffnungsFelder {
  typ: OeffnungsTyp;
  seite: Seite;
  teil: Teil;
  u: number;
  v: number;
  d: number;
  ob: number;
  oh: number;
}
const FELD_VORGABE: OeffnungsFelder = { typ: "rund", seite: "vorne", teil: "klinke", u: 0, v: 15, d: 8, ob: 10, oh: 5 };

function felderLesen(r: Record<string, unknown>): OeffnungsFelder | null {
  const f: OeffnungsFelder = { ...FELD_VORGABE };
  const text = <K extends "typ" | "seite" | "teil">(k: K, erlaubt: readonly string[]) => {
    if (r[k] === undefined) return true;
    if (typeof r[k] !== "string" || !erlaubt.includes(r[k] as string)) return false;
    (f as unknown as Record<string, unknown>)[k] = r[k];
    return true;
  };
  const zahl = (k: "u" | "v" | "d" | "ob" | "oh") => {
    if (r[k] === undefined) return true;
    if (typeof r[k] !== "number" || !Number.isFinite(r[k])) return false;
    f[k] = r[k] as number;
    return true;
  };
  const ok = text("typ", OEFFNUNGS_TYPEN) && text("seite", SEITEN) && text("teil", TEILE) && zahl("u") && zahl("v") && zahl("d") && zahl("ob") && zahl("oh");
  return ok ? f : null;
}

// Felder → Eintrag (nur die Angaben des Typs; ein Teil, das nicht zum Typ passt, wird dessen Vorgabe)
export function eintragAus(f: OeffnungsFelder): OeffnungEintrag {
  const basis = { typ: f.typ, seite: f.seite, u: f.u };
  switch (f.typ) {
    case "rund":
      return { ...basis, v: f.v, d: f.d };
    case "kerbe":
      return { ...basis, d: f.d };
    case "rechteck":
      return { ...basis, v: f.v, b: f.ob, h: f.oh };
    case "verschraubung":
      return { ...basis, v: f.v, teil: istDurchfuehrungId(f.teil) ? f.teil : "M16" };
    case "einbauteil":
      return { ...basis, v: f.v, teil: istEinbauteilId(f.teil) ? f.teil : "klinke" };
  }
}
// Eintrag → Felder (Angaben, die der Typ nicht hat, behalten ihren Wert als Vorlage)
export function felderAus(e: OeffnungEintrag, alt: OeffnungsFelder): OeffnungsFelder {
  return {
    ...alt,
    typ: e.typ,
    seite: e.seite,
    u: e.u,
    ...(e.v !== undefined && { v: e.v }),
    ...(e.d !== undefined && { d: e.d }),
    ...(e.b !== undefined && { ob: e.b }),
    ...(e.h !== undefined && { oh: e.h }),
    ...(e.teil !== undefined && { teil: e.teil }),
  };
}

// Ungefähre Breite einer Öffnung längs u – ohne Profil (nur Daten), für den Abstand einer neuen Öffnung
export function naeherungsBreite(e: OeffnungEintrag): number {
  try {
    switch (e.typ) {
      case "rund":
      case "kerbe":
        return (e.d ?? FELD_VORGABE.d) + 1;
      case "rechteck":
        return (e.b ?? FELD_VORGABE.ob) + 1;
      case "verschraubung":
        return ringwulst(durchfuehrung(e.teil ?? "M16")).ringD;
      case "einbauteil": {
        const t = einbauteil(e.teil ?? "klinke");
        return 2 * Math.max(randFrei(t), Math.hypot(t.koerper.b / 2, Math.max(t.koerper.oben, t.koerper.unten)) + 1);
      }
    }
  } catch {
    return 10;
  }
}
export const NEU_ABSTAND = 3; // zusätzlich zur Näherungsbreite

// Nächster freier Platz neben der letzten Öffnung (derselben Wand): zuerst in Richtung der Mitte, dann zur anderen Seite,
// je Schritt Näherungsbreite + NEU_ABSTAND. Liegt nichts frei, bleibt es beim Schritt zur Mitte (das Schema meldet die
// Überlappung). So landet die dritte Öffnung nicht wieder auf der ersten (Befund GPT: u 0 → 12 → 0).
function freierPlatz(liste: readonly OeffnungEintrag[], letzte: OeffnungEintrag): number {
  const gleich = liste.filter((x) => x.seite === letzte.seite);
  const breite = naeherungsBreite(letzte);
  const frei = (u: number) => gleich.every((x) => Math.abs(x.u - u) >= (naeherungsBreite(x) + breite) / 2 + NEU_ABSTAND);
  const schritt = breite + NEU_ABSTAND;
  const richtung = letzte.u > 0 ? -1 : 1;
  for (let k = 1; k <= 48; k++)
    for (const s of [richtung, -richtung]) {
      const u = r6(letzte.u + s * k * schritt);
      if (Math.abs(u) <= LAGE_MAX && frei(u)) return u;
    }
  return r6(letzte.u + richtung * schritt);
}

// Abgleich Liste ↔ Felder ↔ Aktion (vor dem Schema). Ungültiges lässt er stehen – das Schema meldet es dann.
export function oeffnungenAbgleichen(roh: unknown): unknown {
  if (!istObjekt(roh)) return roh;
  let liste: OeffnungEintrag[] = [];
  if (roh.oeffnungen !== undefined) {
    if (typeof roh.oeffnungen !== "string") return roh;
    const l = listeLesen(OEFFNUNGS_LISTE, roh.oeffnungen);
    if (!l.ok) return roh;
    liste = [...l.wert.liste];
  }
  let f = felderLesen(roh);
  if (!f) return roh;
  const ref = typeof roh.oref === "string" ? roh.oref : "";
  const letzteJson = liste.length ? kanonischesJson(liste[liste.length - 1]) : "";
  // 1. Felder geändert (die letzte Öffnung ist noch die, aus der sie stammen) → die letzte Öffnung übernimmt sie
  if (liste.length && letzteJson === ref) {
    const neu = eintragAus(f);
    if (kanonischesJson(neu) !== letzteJson) liste[liste.length - 1] = neu;
  }
  // 2. Aktion
  if (roh.oeffnung === "neu") {
    // über 24 lehnt das Schema ab („höchstens 24 Öffnungen“) – die Antwort kommt dann nicht an
    const letzte = liste.at(-1);
    if (!letzte) liste.push(eintragAus(f));
    else liste.push({ ...letzte, u: freierPlatz(liste, letzte) });
  } else if (roh.oeffnung === "weg" && liste.length) {
    const weg = liste.pop()!;
    if (!liste.length) f = felderAus(weg, f); // die entfernte bleibt als Vorlage
  }
  // 3. Felder folgen der letzten Öffnung
  const letzte = liste.at(-1);
  if (letzte) f = felderAus(letzte, f);
  return { ...roh, ...f, oeffnungen: oeffnungenText(liste), oref: letzte ? kanonischesJson(letzte) : "", oeffnung: "" };
}

export const GehaeuseSchema = z.preprocess(oeffnungenAbgleichen, GehaeuseObjekt);
export type GehaeuseParameter = z.output<typeof GehaeuseObjekt>;


// ── Konstruktionsregeln (F5, mit Quelle) ───────────────────────────────────────────────────────────────────

export const INNEN_VORGABE = [100, 60, 40] as const; // §3 „zuletzt benutzt, sonst 100 × 60 × 40“
export const WAND_VORGABE = 2.0; // §3: Hubs ≥ 2 mm (auto)
export const MIN_WAND = STARTWERTE.grenze.wand; // zwei Linien 0,45 (Startwert-Grenze; Dome, Rand, Stege)
export const mindestwand = (p: Pick<GehaeuseParameter, "minWand">): number => (p.minWand > 0 ? p.minWand : MIN_WAND);
export const WAND_MIN = 1.2; // §3: Bereich max(2·Linie; 1,2) … 8
export const BODEN_VORGABE = 2.0; // §3
export const DECKEL_MIN = 2.0; // §3: d = max(2,0; Senkungstiefe + Restboden)
export const RESTBODEN_VORGABE = STARTWERTE.hoehe.restboden; // 0,6: Restboden unter Domloch und Senkung (war 2·schichtMax)
export const ECKRADIUS_VORGABE = 3; // §3 (Hubs)
export const RAND_HOEHE = 4; // §3: Zentrierrand f
export const RAND_DICKE_MIN = 1.5; // §3: tl = max(1,5; 2·Linie) → 1,5 / 2,1
export const SPIEL_MIN = 0.1; // §3: Spiel 0,1 … 1 je Seite
export const SPIEL_VORGABE = STARTWERTE.spiel.gehaeuse; // 0,2 je Seite
export const SCHRAUBEN_LAENGEN = [6, 8, 10, 12, 16, 20] as const; // §3: Normlängen
export const EINSCHRAUB_EINSATZ = 0.8; // §3: e ≥ 0,8·L_E (Einschmelzmutter)
export const EINSCHRAUB_EINDREHEN = 2; // §3: e ≥ 2·d (EJOT)
export const DOM_FAKTOR_EINSATZ = 2; // §3: Dom-Ø = 2·D1 (SPIROL), mindestens Loch + 2·ruthex-Wand
export const DOM_FAKTOR_EINDREHEN = 2.5; // §3: Dom-Ø = 2,5·d (EJOT 2·d, für FDM 2,5·d)
export const DOM_ABSTAND = 10; // §4.6: Dome passen nur bei B, T ≥ 2·D + 10
export const DOM_IN_WAND = 0.5; // §4.0 Regel 3 / §4.1: Dom-Mitte D/2 − 0,5 von beiden Innenwänden
// Zwickel-Quader füllt die Ecke zwischen Dom und Wänden. F5 §4.1 sagt „bis 0,5 in die Ecke“ – bei 0,5 läge aber die
// Quaderkante genau auf dem Dom-Mantel (der Dom reicht ebenfalls 0,5 in die Wand: tangential, §1.3 Nr. 10). 0,25
// reicht in die Wand und schneidet den Mantel quer; das Volumen im Innenraum ändert sich nicht.
export const ZWICKEL_IN_WAND = 0.25;
export const VERSENKT = 0.01; // §4.0 Regel 3: Anbauten 0,01 versenkt (Dom/Zwickel im Boden, Rand in der Platte)
export const UEBERSTAND = 0.5; // §1.3 Nr. 10: offene Enden 0,5 nach außen
export const LOCH_ZUSCHLAG_EINSATZ = 0.5; // §4.1: T = max(L_E + 0,8; e + 0,5) – L_E + 0,8 ist die Einsatztiefe
export const LOCH_ZUSCHLAG_EINDREHEN = 1; // §4.1: Kernloch T = e + 1
export const KANTE_SICHER = 0.1; // Abstand, ab dem zwei Flächen sicher nicht mehr „fast tangential“ sind (§4.6 ≥ 0,1)
// Lüftung (F5 §3, §4.1, §4.2)
export const SCHLITZ_LAENGE_MAX = 20; // min(20; 0,5·H)
export const SCHLITZ_LAENGE_MIN = 4;
export const SCHLITZ_AB_BODEN = 3; // z ab b + 3
export const SCHLITZ_DOM_ZUSCHLAG = 3; // L_frei = Innenlänge − 2·(D/2 + 3)
export const DECKEL_SCHLITZ_ABSTAND = 2; // Deckel: Abstand ≥ tl + s + 2 zu den Wänden
// Randzone (F5 §4.3): Seitenöffnungen samt Wulst und Freistich enden unterhalb der obersten f + 1 mm
export const RANDZONE_ZUSCHLAG = 1;
// Platinen-Säulen (F5 §3)
export const SAEULE_D_MIN = 6; // eindrehen: max(6; Kernloch + 4·Linie)
export const SAEULE_ZUSCHLAG = STARTWERTE.linie.saeuleZuschlag; // 4 Linien 0,45 = 1,8
export const MASSHALTIG_MIN = STARTWERTE.linie.masshaltigMin; // Kernloch ab 3 Linien (1,35) eindrehen, darunter Einschmelzmutter
export const SAEULE_D_MAX = 12;
export const PLATINE_BUND = 1.0; // Säule > Auflage → Bund Ø Auflage × 1,0, Einsatz 1,0 tiefer
export const PLATINE_EINDREHEN_TIEFE = 2; // Einschraubtiefe ≥ 2·d (EJOT)

// ── Vorgaben ──────────────────────────────────────────────────────────────────────────────────────────────

export function gehaeuseVorgaben(): GehaeuseParameter {
  return {
    breite: INNEN_VORGABE[0],
    tiefe: INNEN_VORGABE[1],
    hoehe: INNEN_VORGABE[2],
    massbezug: "innen",
    wand: 0,
    boden: BODEN_VORGABE,
    eckradius: ECKRADIUS_VORGABE,
    deckel: 0,
    randhoehe: RAND_HOEHE,
    spiel: SPIEL_VORGABE,
    bodenfase: STARTWERTE.fase.bodenfaseGehaeuse,
    restboden: 0,
    zugabeLoch: STARTWERTE.zugabe.loch,
    zugabeKopf: STARTWERTE.zugabe.kopf,
    zugabeEinschmelz: STARTWERTE.zugabe.einschmelz,
    zugabeKernloch: STARTWERTE.zugabe.kernloch,
    uebernommen: "",
    minWand: 0,
    schraube: "M3",
    befestigung: "einschmelz",
    kopf: "senk",
    lueftung: "aus",
    schlitzBreite: 2,
    schlitzSteg: 0,
    schlitzLaenge: 0,
    oeffnungen: LEERE_LISTE,
    ...FELD_VORGABE,
    oeffnung: "",
    oref: "",
    lochbild: "aus",
    lochB: 58,
    lochT: 49,
    saeule: 5,
    platineX: 0,
    platineY: 0,
    gewinde: "M2.5",
    drehung: "0",
  };
}

// ── Ableitungen ───────────────────────────────────────────────────────────────────────────────────────────

export interface LueftungMasse {
  seiten: boolean;
  deckel: boolean;
  breite: number; // Schlitzbreite im Modell (Nenn + Bohrzugabe)
  steg: number;
  laenge: number; // Seitenschlitz: Höhe des Rechtecks (ohne Dach)
  deckelLaenge: number; // Deckelschlitz: Länge (0 = keine Deckellüftung)
  z0: number; // Unterkante der Seitenschlitze
}

export interface PlatinenMasse {
  art: "eigen" | "pi";
  daten: Readonly<Platine> | null;
  lochbild: [number, number]; // Lochmitten-Abstand, ungedreht
  umriss: [number, number];
  lochMitte: [number, number]; // Lochbild-Mitte relativ zur Umrissmitte, ungedreht
  drehung: 0 | 90;
  mitte: [number, number]; // Umrissmitte im Innenraum
  dicke: number;
  bauteilhoehe: number;
  gewinde: Groesse;
  befestigung: Befestigung;
  saeuleD: number;
  saeuleH: number; // wirksame Säulenhöhe (ggf. angehoben)
  auflage: number | null; // Ø der Auflage (Pi: Lötfreifläche)
  bund: number; // Bundhöhe (0 = ohne)
  loch: LochMasse; // Kernloch bzw. Einsatz (mit Durchgang als Schaft)
  lochTiefe: number; // ab Säulenoberkante bis Restboden über der Bodenunterseite
}

export interface GehaeuseMasse {
  bi: number; ti: number; hi: number; // innen
  ba: number; ta: number; hb: number; // außen, Boden (hb = b + hi)
  w: number; b: number; d: number; // Wand, Boden, Deckel
  ra: number; ri: number; // Eckradius außen, innen = max(0; ra − w) (≤ 0,01 → 0)
  fb: number; // Bodenfase (45°-Schenkel) am Boden unten und an der Deckel-Oberkante (0 = keine)
  s: number; // Spiel je Seite Rand ↔ Innenwand, Rand ↔ Dom
  f: number; tl: number; // Zentrierrand: Höhe, Dicke
  restboden: number; // unter Domloch, Senkung und Säulenloch (auto 0,6)
  minWand: number;
  randzone: number; // z-Grenze: Seitenöffnungen enden darunter (Hb − f − 1 − KANTE_SICHER)
  dom: {
    d: number; r: number;
    c: number; // Abstand Dom-Mitte ↔ beide Innenwände = r − DOM_IN_WAND
    mitten: [number, number][]; // vorne links, vorne rechts, hinten rechts, hinten links
  };
  schraube: {
    groesse: Schraube;
    laenge: number;
    e: number; // Einschraubtiefe unter der Deckel-Unterseite (Hb)
    eSoll: number;
    norm: string; // „ISO 10642“ / „ISO 4762“
  };
  domLoch: { masse: LochMasse; tiefe: number }; // Einsatz- bzw. Kernloch ab Hb
  deckelLoch: { masse: LochMasse }; // Senkung + Durchgang bzw. nur Durchgang
  lueftung: LueftungMasse | null;
  platine: PlatinenMasse | null;
  zugabe: Zugabe; // wirksam (Startwerte + Parameter)
  herkunft: { spiel: string; wand: string; deckel: string; restboden: string };
}

export type MasseErgebnis = { ok: true; masse: GehaeuseMasse; info: InfoZeile[]; hinweise: string[] } | { ok: false; fehler: string; feld?: string };

// Zugaben des Gehäuses: die vier Parameter, die übrigen (Mutter, Senkungstiefe) bleiben Startwerte (nicht benutzt)
export const gehaeuseZugabe = (p: Pick<GehaeuseParameter, "zugabeLoch" | "zugabeKopf" | "zugabeEinschmelz" | "zugabeKernloch">): Zugabe => ({
  ...startZugabe(), loch: p.zugabeLoch, kopf: p.zugabeKopf, einschmelz: p.zugabeEinschmelz, kernloch: p.zugabeKernloch,
});

// Dom-Ø je Befestigung (F5 §3): Einschmelz 2·D1, eindrehen 2,5·d – mindestens so groß, dass um das Loch die
// Mindestwand bleibt (ruthex-Wand bzw. 2·Linie)
export function domDurchmesser(groesse: Schraube, befestigung: Befestigung, loch: LochMasse, minWand: number): number {
  const zeile = NORMTEILE[groesse];
  if (befestigung === "eindrehen") return r6(Math.max(DOM_FAKTOR_EINDREHEN * zeile.d, loch.schaft.d + 2 * minWand));
  const e = loch.einsatz!;
  return r6(Math.max(DOM_FAKTOR_EINSATZ * e.aussenD, e.d + 2 * Math.max(e.wandMin, minWand)));
}

// Größter Eckradius, bei dem die Dome sauber in den Ecken sitzen (rein, für Prüfung und Feld-max):
// (1) die innere Eckrundung (Mitte (ri, ri) im Eck-System) liegt nicht fast tangential am Dom-Mantel:
//     √2·(c − ri) + ri − r ≥ KANTE_SICHER;
// (2) die Außenecke des Zwickel-Quaders bleibt KANTE_SICHER innerhalb der Außenrundung (Mitte ebenfalls (ri, ri)):
//     √2·(ra − w + z) ≤ ra − KANTE_SICHER, falls ra > w − z.
export function eckradiusMax(w: number, r: number): number {
  const c = r - DOM_IN_WAND;
  const k = Math.SQRT2 - 1;
  const riMax = (Math.SQRT2 * c - r - KANTE_SICHER) / k; // (1)
  const raZwickel = (Math.SQRT2 * (w - ZWICKEL_IN_WAND) - KANTE_SICHER) / k; // (2)
  return Math.max(0, Math.min(w + Math.max(0, riMax), Math.max(w - ZWICKEL_IN_WAND, raZwickel)));
}

// Freier Rand der Seitenschlitze zu den Ecken (F5 §4.1: D/2 + 3). Dazu die Sehne des Doms dort, wo das Schlitzwerkzeug
// 0,5 in den Innenraum ragt (c − 0,5 von der Dom-Mitte): Große Dome (Ø > 13) reichten sonst an den letzten Schlitz.
export function schlitzRand(dom: { r: number; c: number }): number {
  const a = dom.c - UEBERSTAND;
  const sehne = a < dom.r ? Math.sqrt(dom.r * dom.r - a * a) : 0;
  return r6(Math.max(dom.r + SCHLITZ_DOM_ZUSCHLAG, dom.c + sehne + KANTE_SICHER));
}

const fehler = (text: string, feld?: string): MasseErgebnis => ({ ok: false, fehler: text, ...(feld && { feld }) });

// Alle Maße aus den Parametern – oder der erste Fehler mit dem Feld, an dem er liegt (Plan-Fehler sperren Enter)
export function masseAbleiten(p: GehaeuseParameter): MasseErgebnis {
  const zugabe = gehaeuseZugabe(p);
  const hinweise: string[] = [];
  const mw = mindestwand(p);
  const minWand = Math.max(WAND_MIN, mw);
  const rest = p.restboden > 0 ? p.restboden : RESTBODEN_VORGABE;

  // Wand
  const w = p.wand > 0 ? p.wand : WAND_VORGABE;
  if (w < minWand - 1e-9) return fehler(`Wand mindestens ${mm(minWand)} mm`, "wand");

  // Boden und Deckel wie eingegeben
  const b = p.boden;
  const g: Schraube = p.schraube;
  let deckelLochMasse: LochMasse;
  let senkTiefe = 0;
  try {
    deckelLochMasse = lochMasse(g, p.kopf === "senk" ? "senkkopf" : "durchgang", { passung: "normal" }, zugabe);
    if (p.kopf === "senk") senkTiefe = deckelLochMasse.kopf!.tiefe;
  } catch (e) {
    return fehler(e instanceof Error ? e.message : String(e), "schraube");
  }
  const dMin = r6(Math.max(DECKEL_MIN, senkTiefe + rest));
  let d = dMin;
  let deckelHerkunft = "auto";
  if (p.deckel > 0) {
    d = p.deckel;
    deckelHerkunft = "von Hand";
    if (d < dMin - 1e-9) {
      hinweise.push(`Deckel auf ${mm(dMin)} mm angehoben (Mindestdicke${p.kopf === "senk" ? ` für die Senkung ${mm(senkTiefe)} + Restboden ${mm(rest)}` : ""})`);
      d = dMin;
      deckelHerkunft = "angehoben";
    }
  }

  // Innen- und Außenmaße
  let bi: number, ti: number, hi: number;
  if (p.massbezug === "aussen") {
    bi = r6(p.breite - 2 * w);
    ti = r6(p.tiefe - 2 * w);
    hi = r6(p.hoehe - b - d);
  } else {
    [bi, ti, hi] = [p.breite, p.tiefe, p.hoehe];
  }
  const ba = r6(bi + 2 * w), ta = r6(ti + 2 * w), hb = r6(b + hi);
  if (!(hi > 0)) return fehler(`Höhe reicht nicht für Boden ${mm(b)} und Deckel ${mm(d)}`, "hoehe");

  // Dom
  let domMasse: LochMasse;
  try {
    domMasse = p.befestigung === "einschmelz" ? lochMasse(g, "einschmelz", { passung: "normal" }, zugabe) : lochMasse(g, "gewinde", { gewindeArt: "eindrehen" }, zugabe);
  } catch (e) {
    return fehler(e instanceof Error ? e.message : String(e), "befestigung");
  }
  const domD = domDurchmesser(g, p.befestigung, domMasse, mw);
  const domR = domD / 2;
  const domC = r6(domR - DOM_IN_WAND);
  const lochD = p.befestigung === "einschmelz" ? domMasse.einsatz!.d : domMasse.schaft.d;
  const domWand = (domD - lochD) / 2; // Wand um das Loch (die 0,3-Einführfase oben ausgenommen)
  const domWandMin = p.befestigung === "einschmelz" ? Math.max(domMasse.einsatz!.wandMin, mw) : mw;
  if (domWand < domWandMin - 1e-9) return fehler(`Dom-Wand ${mm(domWand)} mm < ${mm(domWandMin)} mm`, "schraube");
  const domMin = r6(2 * domD + DOM_ABSTAND);
  if (bi < domMin - 1e-9) return fehler(`Breite innen mindestens ${mm(domMin)} mm (2 × Dom-Ø ${mm(domD)} + ${DOM_ABSTAND})`, "breite");
  if (ti < domMin - 1e-9) return fehler(`Tiefe innen mindestens ${mm(domMin)} mm (2 × Dom-Ø ${mm(domD)} + ${DOM_ABSTAND})`, "tiefe");

  // Eckradius: Bodenfase braucht ra = 0 oder ra ≥ fb + 0,1; die Dome begrenzen ihn nach oben
  const ra = p.eckradius;
  const fb = p.bodenfase;
  if (fb > 0 && ra > 0 && ra < fb + KANTE_SICHER - 1e-9) return fehler(`Eckradius 0 oder mindestens ${mm(fb + KANTE_SICHER)} mm (Bodenfase ${mm(fb)})`, "eckradius");
  if (fb > 0 && fb > w - KANTE_SICHER + 1e-9) return fehler(`Bodenfase höchstens ${mm(w - KANTE_SICHER)} mm (Wand ${mm(w)})`, "bodenfase");
  const raMax = eckradiusMax(w, domR);
  if (ra > raMax + 1e-9) return fehler(`Eckradius höchstens ${mm(Math.floor(raMax * 100) / 100)} mm – sonst sitzen die Dome (Ø ${mm(domD)}) nicht sauber in den Ecken`, "eckradius");
  const riRoh = r6(ra - w);
  const ri = riRoh > 0.01 ? riRoh : 0; // §4.1: Innenrundung nur, falls ri > 0,01

  // Spiel, Zentrierrand
  const s = p.spiel;
  if (!(s >= SPIEL_MIN - 1e-9 && s <= 1 + 1e-9)) return fehler(`Spiel ${mm(SPIEL_MIN)} … 1 mm je Seite`, "spiel");
  const spielHerkunft = Math.abs(s - SPIEL_VORGABE) < 1e-9 ? "Startwert" : "von Hand";
  const f = p.randhoehe;
  const tl = r6(Math.max(RAND_DICKE_MIN, mw));
  if (f > hi - 1 + 1e-9) return fehler(`Randhöhe höchstens ${mm(hi - 1)} mm (Innenhöhe ${mm(hi)} − 1)`, "randhoehe");

  // Schraube: kleinste Normlänge mit e ≥ eSoll; Restboden unter dem Domloch ≥ rest, sonst kürzer (§4.1)
  const zeile = NORMTEILE[g];
  const eSoll = r6(p.befestigung === "einschmelz" ? EINSCHRAUB_EINSATZ * domMasse.einsatz!.laenge : EINSCHRAUB_EINDREHEN * zeile.d);
  const lochTiefe = (e: number) => r6(p.befestigung === "einschmelz" ? Math.max(domMasse.einsatz!.tiefe, e + LOCH_ZUSCHLAG_EINSATZ) : e + LOCH_ZUSCHLAG_EINDREHEN);
  const restMin = rest;
  const passt = (L: number) => L - d > 1e-9 && hb - lochTiefe(L - d) >= restMin - 1e-9;
  const langGenug = SCHRAUBEN_LAENGEN.find((L) => L - d >= eSoll - 1e-9);
  let laenge = langGenug !== undefined && passt(langGenug) ? langGenug : undefined;
  if (laenge === undefined) {
    const kuerzer = [...SCHRAUBEN_LAENGEN].reverse().find((L) => (langGenug === undefined || L < langGenug) && passt(L));
    if (kuerzer === undefined) {
      const tMin = lochTiefe(Math.max(eSoll, 0));
      return fehler(`Gehäuse zu niedrig für die Dome: Innenhöhe mindestens ${mm(Math.ceil((tMin + restMin - b) * 100) / 100)} mm (Loch ${mm(tMin)} + Restboden ${mm(restMin)})`, "hoehe");
    }
    laenge = kuerzer;
    hinweise.push(`Schraube ${groesseText(g)} × ${laenge}: Einschraubtiefe nur ${mm(laenge - d)} mm (Soll ${mm(eSoll)}) – Gehäuse flach`);
  }
  const e = r6(laenge - d);
  const domTiefe = lochTiefe(e);

  const mitten: [number, number][] = [
    [-(bi / 2 - domC), -(ti / 2 - domC)],
    [bi / 2 - domC, -(ti / 2 - domC)],
    [bi / 2 - domC, ti / 2 - domC],
    [-(bi / 2 - domC), ti / 2 - domC],
  ].map(([x, y]) => [r6(x), r6(y)] as [number, number]);
  const randzone = r6(hb - f - RANDZONE_ZUSCHLAG - KANTE_SICHER);

  // Lüftung (§3, §4.1, §4.2)
  let lueftung: LueftungMasse | null = null;
  if (p.lueftung !== "aus") {
    const seiten = p.lueftung === "seiten" || p.lueftung === "beide";
    const deckel = p.lueftung === "deckel" || p.lueftung === "beide";
    const breite = r6(p.schlitzBreite + zugabe.loch);
    const steg = p.schlitzSteg > 0 ? p.schlitzSteg : WAND_VORGABE;
    if (steg < mw - 1e-9) return fehler(`Steg zwischen den Schlitzen mindestens ${mm(mw)} mm (2 Linien)`, "schlitzSteg");
    const z0 = r6(b + SCHLITZ_AB_BODEN);
    const laengeMax = r6(randzone - z0 - breite / 2); // Dach-Spitze unter der Randzone
    let laenge = 0;
    if (seiten) {
      laenge = p.schlitzLaenge > 0 ? p.schlitzLaenge : r6(Math.min(SCHLITZ_LAENGE_MAX, 0.5 * hi, laengeMax));
      if (p.schlitzLaenge > 0 && laenge > laengeMax + 1e-9) return fehler(`Schlitzlänge höchstens ${mm(Math.floor(laengeMax * 100) / 100)} mm – sonst reichen die Schlitze in die Randzone (oberste ${mm(f + RANDZONE_ZUSCHLAG)} mm)`, "schlitzLaenge");
      if (laenge < SCHLITZ_LAENGE_MIN - 1e-9) return fehler(`Gehäuse zu niedrig für Lüftungsschlitze (Schlitz ${mm(laenge)} < ${SCHLITZ_LAENGE_MIN} mm)`, p.schlitzLaenge > 0 ? "schlitzLaenge" : "lueftung");
    }
    let deckelLaenge = 0;
    if (deckel) {
      const randY = Math.max(tl + s + DECKEL_SCHLITZ_ABSTAND, domC + domR + s + mw);
      deckelLaenge = r6(Math.min(p.schlitzLaenge > 0 ? p.schlitzLaenge : SCHLITZ_LAENGE_MAX, ti - 2 * randY));
      if (deckelLaenge < SCHLITZ_LAENGE_MIN - 1e-9) return fehler(`Deckel zu schmal für Lüftungsschlitze (Schlitz ${mm(deckelLaenge)} < ${SCHLITZ_LAENGE_MIN} mm)`, "lueftung");
    }
    lueftung = { seiten, deckel, breite, steg, laenge, deckelLaenge, z0 };
  }

  // Platine (§3, §4.1, §4.6)
  let platine: PlatinenMasse | null = null;
  if (p.lochbild !== "aus") {
    const r = platineAbleiten(p, zugabe, { b, hi, f, rest, minWand: mw });
    if (!r.ok) return r;
    platine = r.platine;
    hinweise.push(...r.hinweise);
  }

  const masse: GehaeuseMasse = {
    bi, ti, hi, ba, ta, hb, w, b, d, ra, ri, fb, s, f, tl, restboden: rest, minWand: mw, randzone,
    dom: { d: domD, r: domR, c: domC, mitten },
    schraube: { groesse: g, laenge, e, eSoll, norm: p.kopf === "senk" ? "ISO 10642" : "ISO 4762" },
    domLoch: { masse: domMasse, tiefe: domTiefe },
    deckelLoch: { masse: deckelLochMasse },
    lueftung,
    platine,
    zugabe,
    herkunft: { spiel: spielHerkunft, wand: p.wand > 0 ? "von Hand" : "auto", deckel: deckelHerkunft, restboden: p.restboden > 0 ? "von Hand" : "auto" },
  };
  // Norm-Hinweise der Löcher; die ruthex-Wand erfüllt der Dom schon (oben geprüft)
  for (const h of [...domMasse.hinweise, ...deckelLochMasse.hinweise]) if (!/^Einsatz .*Wand ringsum/.test(h) && !hinweise.includes(h)) hinweise.push(h);
  return { ok: true, masse, info: masseInfo(masse, p), hinweise };
}

// „Loch Ø3,6 (3,4 + 0,2) · Senkung Ø7,19 (6,94 + 0,25)“ – wirksame Lochmaße mit Norm und Zugabe
function zugabenText(m: GehaeuseMasse): string {
  const plus = (x: number) => (x < 0 ? ` − ${mm(-x)}` : ` + ${mm(x)}`);
  const dl = m.deckelLoch.masse, teile = [`Loch Ø${mm(dl.schaft.d)} (${mm(dl.schaft.norm)}${plus(m.zugabe.loch)})`];
  if (dl.kopf) teile.push(`Senkung Ø${mm(dl.kopf.d)} (${mm(dl.kopf.norm)}${plus(m.zugabe.kopf)})`);
  const e = m.domLoch.masse.einsatz;
  teile.push(e ? `Einsatz Ø${mm(e.d)} (${mm(e.norm)}${plus(m.zugabe.einschmelz)})` : `Kernloch Ø${mm(m.domLoch.masse.schaft.d)} (${mm(m.domLoch.masse.schaft.norm)}${plus(m.zugabe.kernloch)})`);
  return teile.join(" · ");
}

// Säulen der Platine: Befestigung nach dem Kernloch (unter 3 Linien = 1,35 → Einschmelzmutter, F5 §3), Säulen-Ø, Bund
// unter der Auflage, Lochtiefe; die Säule wird angehoben, wenn das Loch sonst nicht passt
function platineAbleiten(
  p: GehaeuseParameter,
  zugabe: Zugabe,
  k: { b: number; hi: number; f: number; rest: number; minWand: number },
): { ok: true; platine: PlatinenMasse; hinweise: string[] } | { ok: false; fehler: string; feld?: string } {
  const hinweise: string[] = [];
  const daten = p.lochbild === "pi" ? PLATINEN.pi45 : null;
  const g: Groesse = daten ? daten.gewinde : p.gewinde;
  if (daten && p.gewinde !== daten.gewinde) return { ok: false, fehler: `${daten.name}: Löcher Ø ${mm(daten.lochD)} – nur ${groesseText(daten.gewinde)}`, feld: "gewinde" };
  let kern: LochMasse;
  try {
    kern = lochMasse(g, "gewinde", { gewindeArt: "eindrehen" }, zugabe);
  } catch (e) {
    return { ok: false, fehler: e instanceof Error ? e.message : String(e), feld: "gewinde" };
  }
  // aus 0.8 (minWand gesetzt): 3 bzw. 4 Linien wie damals, Linie = Mindestwand / 2
  const masshaltig = p.minWand > 0 ? 1.5 * k.minWand : MASSHALTIG_MIN, zuschlag = p.minWand > 0 ? 2 * k.minWand : SAEULE_ZUSCHLAG;
  const befestigung: Befestigung = kern.schaft.d >= masshaltig - 1e-9 ? "eindrehen" : "einschmelz";
  let loch = kern;
  if (befestigung === "einschmelz") {
    try {
      loch = lochMasse(g, "einschmelz", { passung: "normal" }, zugabe);
    } catch (e) {
      return { ok: false, fehler: e instanceof Error ? e.message : String(e), feld: "gewinde" };
    }
  }
  const saeuleD =
    befestigung === "eindrehen"
      ? r6(Math.max(SAEULE_D_MIN, kern.schaft.d + zuschlag))
      : r6(loch.einsatz!.d + 2 * Math.max(loch.einsatz!.wandMin, k.minWand));
  if (saeuleD > SAEULE_D_MAX + 1e-9) return { ok: false, fehler: `Säulen-Ø ${mm(saeuleD)} > ${SAEULE_D_MAX} mm`, feld: "gewinde" };
  const auflage = daten ? daten.auflage : null;
  const bund = auflage !== null && saeuleD > auflage + 1e-9 ? PLATINE_BUND : 0;
  // Lochtiefe ab Säulenoberkante bis Restboden über der Bodenunterseite – nie durch (§4.1)
  const rest = k.rest;
  const tiefeMin = befestigung === "eindrehen" ? PLATINE_EINDREHEN_TIEFE * NORMTEILE[g].d : bund + loch.einsatz!.tiefe;
  const hMin = r6(Math.max(bund + KANTE_SICHER, tiefeMin + rest - k.b));
  let saeuleH = p.saeule;
  if (saeuleH < hMin - 1e-9) {
    saeuleH = Math.ceil(hMin * 100) / 100;
    hinweise.push(`Säule auf ${mm(saeuleH)} mm angehoben (${befestigung === "eindrehen" ? `Einschraubtiefe ${mm(tiefeMin)}` : `Einschmelzmutter ${mm(loch.einsatz!.laenge)}${bund ? " + Bund" : ""}`} + Restboden ${mm(rest)})`);
  }
  const lochTiefe = r6(k.b + saeuleH - rest);
  const [lx, ly] = daten ? daten.lochbild : [p.lochB, p.lochT];
  const umriss: [number, number] = daten ? [daten.umriss[0], daten.umriss[1]] : [r6(p.lochB + 2 * EIGEN_RAND), r6(p.lochT + 2 * EIGEN_RAND)];
  const dicke = daten ? daten.dicke : EIGEN_DICKE;
  const bauteilhoehe = daten ? daten.bauteilhoehe : 0;
  // Höhe (§4.6): Säule + Platine + Bauteile ≤ Hi − f
  const oben = r6(saeuleH + dicke + bauteilhoehe);
  if (oben > k.hi - k.f + 1e-9) return { ok: false, fehler: `Platine zu hoch: Säule ${mm(saeuleH)} + Platine ${mm(dicke)} + Bauteile ${mm(bauteilhoehe)} = ${mm(oben)} > ${mm(k.hi - k.f)} mm (Innenhöhe − Randhöhe)`, feld: "saeule" };
  if (bund) hinweise.push(`Säulen-Ø ${mm(saeuleD)} > Auflage Ø ${mm(auflage!)}: Bund Ø ${mm(auflage!)} × ${mm(bund)}, Einsatz durch den Bund einschmelzen`);
  return {
    ok: true,
    hinweise,
    platine: {
      art: daten ? "pi" : "eigen",
      daten,
      lochbild: [lx, ly],
      umriss,
      lochMitte: daten ? [daten.lochMitte[0], daten.lochMitte[1]] : [0, 0],
      drehung: p.drehung === "90" ? 90 : 0,
      mitte: [p.platineX, p.platineY],
      dicke,
      bauteilhoehe,
      gewinde: g,
      befestigung,
      saeuleD,
      saeuleH,
      auflage,
      bund,
      loch,
      lochTiefe,
    },
  };
}

// Info-Zeilen (F5 §2.2; F13: wirksame Werte, z. B. „Spiel 0,2 je Seite · Loch Ø3,6 (3,4 + 0,2)“)
function masseInfo(m: GehaeuseMasse, p: GehaeuseParameter): InfoZeile[] {
  const g = groesseText(m.schraube.groesse);
  const einsatz = m.domLoch.masse.einsatz;
  const spiel = `${mm(m.s)} mm je Seite (${m.herkunft.spiel})`;
  const zeilen: InfoZeile[] = [
    { name: "Außen", wert: `${mm(m.ba)} × ${mm(m.ta)} × ${mm(m.hb + m.d)} mm (Boden ${mm(m.hb)} + Deckel ${mm(m.d)})` },
    { name: "Innen", wert: `${mm(m.bi)} × ${mm(m.ti)} × ${mm(m.hi)} mm` },
    { name: "Wand · Boden · Deckel", wert: `${mm(m.w)} (${m.herkunft.wand}) · ${mm(m.b)} · ${mm(m.d)} (${m.herkunft.deckel}) · Restboden ${mm(m.restboden)}` },
    { name: "Schraube", wert: `4 × ${g} × ${m.schraube.laenge} ${m.schraube.norm} (${p.kopf === "senk" ? "Senkkopf" : "Zylinderkopf aufliegend"}) · Einschraubtiefe ${mm(m.schraube.e)}` },
    p.befestigung === "einschmelz"
      ? { name: "Einsatz", wert: `${einsatz!.quelle} · Loch Ø${mm(einsatz!.d)} × ${mm(m.domLoch.tiefe)} · Dom Ø${mm(m.dom.d)}` }
      : { name: "Eindrehen", wert: `Kernloch Ø${mm(m.domLoch.masse.schaft.d)} × ${mm(m.domLoch.tiefe)} · Dom Ø${mm(m.dom.d)}` },
    { name: "Spiel", wert: spiel },
    { name: "Zentrierrand", wert: `${mm(m.f)} hoch · ${mm(m.tl)} dick · Bodenfase ${m.fb > 0 ? mm(m.fb) : "aus"}` },
    { name: "Zugaben", wert: zugabenText(m) },
  ];
  const alt = uebernommenText(p);
  if (alt) zeilen.push({ name: "aus 0.8 übernommen", wert: alt });
  const pl = m.platine;
  if (pl) {
    const was = pl.daten ? `${pl.daten.name} (nur Lochbild)` : `Lochbild ${mm(pl.lochbild[0])} × ${mm(pl.lochbild[1])}`;
    const bef = pl.befestigung === "eindrehen" ? `eingedreht (Kernloch Ø${mm(pl.loch.schaft.d)})` : `${pl.loch.einsatz!.quelle}${pl.bund ? ` · Bund Ø${mm(pl.auflage!)}` : ""}`;
    zeilen.push({ name: "Platine", wert: `${was} · 4 Säulen ${groesseText(pl.gewinde)} Ø${mm(pl.saeuleD)} × ${mm(pl.saeuleH)} ${bef} · Höhe ${mm(pl.saeuleH + pl.dicke + pl.bauteilhoehe)} ≤ ${mm(m.hi - m.f)}` });
  }
  return zeilen;
}

// „Deckel 2,45 · Restboden 0,7“ – eingefrorene Werte aus 0.8, solange sie unverändert sind
const UEBERNOMMEN_NAMEN: Readonly<Record<string, string>> = { deckel: "Deckel", restboden: "Restboden", wand: "Wand", schlitzSteg: "Schlitz-Steg", minWand: "Mindestwand" };
export const uebernommenText = (p: GehaeuseParameter): string =>
  uebernommenListe(p.uebernommen, p).map(([k, v]) => `${UEBERNOMMEN_NAMEN[k] ?? k} ${mm(v)}`).join(" · ");

// ── Migration v1 → v2 (F13 §D2, „Geometrie bleibt“) ──────────────────────────────────────────────────────────
// Profilwerte → Parameter: spiel 0 → passung.spielGehaeuse, bodenfase ← bettfase.gehaeuse, Zugaben ← zugabe.*
// („Druckzugaben aus“ → 0). Auf das Schichtraster gerundet: boden ← zRaster(boden). Auto-Werte, die anders würden,
// frieren ein: Restboden (war 2·schichtMax, jetzt 0,6), Deckeldicke (war zRaster(max(2; Senkung + 2·schichtMax))),
// Wand und Schlitz-Steg (war max(2; 2·Linie)), die Mindestwand 2·Linie (Dome, Zentrierrand, Säulen), wenn sie die Maße
// ändert. Ohne Schnappschuss gelten die Startwerte.
export function gehaeuseMigrieren(alt: Parameter, _von: number, k?: MigrationsKontext): Parameter {
  const zahl = (x: unknown, sonst: number) => (typeof x === "number" && Number.isFinite(x) ? x : sonst);
  const neu: Parameter = {
    ...alt,
    spiel: zahl(alt.spiel, 0) > 0 ? zahl(alt.spiel, SPIEL_VORGABE) : altWert(k, "passung.spielGehaeuse", SPIEL_VORGABE),
    bodenfase: altWert(k, "bettfase.gehaeuse", STARTWERTE.fase.bodenfaseGehaeuse),
    restboden: 0,
    zugabeLoch: altZugabe(k, "bohrung", STARTWERTE.zugabe.loch),
    zugabeKopf: altZugabe(k, "kopf", STARTWERTE.zugabe.kopf),
    zugabeEinschmelz: altZugabe(k, "einschmelz", STARTWERTE.zugabe.einschmelz),
    zugabeKernloch: altZugabe(k, "kernloch", STARTWERTE.zugabe.kernloch),
    uebernommen: "",
    minWand: 0,
  };
  const frei: Record<string, number> = {};
  // Mindestwand des Profils: nur einfrieren, wenn die Maße damit anders wären (0,5er-Düse mit 1,0: meist gleich – Dome und Rand
  // kommen dort aus Faktor bzw. 1,5); zuletzt geprüft, mit allen übrigen migrierten Werten
  const fertig = () => {
    const mwAlt = r6(altWert(k, "minWand", MIN_WAND));
    if (Math.abs(mwAlt - MIN_WAND) > 1e-9) {
      const kern = (minWand: number) => {
        try {
          const m = masseAbleiten(GehaeuseSchema.parse({ ...neu, minWand }));
          return JSON.stringify(m.ok ? { ...m.masse, minWand: 0, herkunft: null } : { fehler: m.fehler });
        } catch (e) {
          return `ungültig: ${e instanceof Error ? e.message : e}`;
        }
      };
      if (kern(mwAlt) !== kern(0)) neu.minWand = frei.minWand = mwAlt;
    }
    neu.uebernommen = uebernommenJson(frei);
    return neu;
  };
  const r = altRaster(k), smax = altSchichtMax(k);
  if (!r || !smax) return fertig();
  neu.boden = altZRaster(zahl(alt.boden, BODEN_VORGABE), r);
  const rest = r6(2 * smax);
  if (Math.abs(rest - RESTBODEN_VORGABE) > 1e-9) neu.restboden = frei.restboden = rest;
  const autoWand = r6(Math.max(WAND_VORGABE, altWert(k, "minWand", MIN_WAND)));
  if (zahl(alt.wand, 0) === 0 && Math.abs(autoWand - WAND_VORGABE) > 1e-9) neu.wand = frei.wand = autoWand;
  if (zahl(alt.schlitzSteg, 0) === 0 && Math.abs(autoWand - WAND_VORGABE) > 1e-9) neu.schlitzSteg = frei.schlitzSteg = autoWand;
  let senk = 0;
  if (alt.kopf === "senk")
    try {
      senk = lochMasse(String(alt.schraube) as Schraube, "senkkopf", { passung: "normal" }, gehaeuseZugabe(neu as GehaeuseParameter)).kopf!.tiefe;
    } catch {
      /* ungültige Schraube: das Schema meldet es */
    }
  const dMinAlt = altZRaster(Math.max(DECKEL_MIN, senk + rest), r);
  const deckel = zahl(alt.deckel, 0);
  const dAlt = deckel > 0 ? Math.max(altZRaster(deckel, r), dMinAlt) : dMinAlt;
  if (deckel > 0) neu.deckel = dAlt;
  else if (Math.abs(dAlt - r6(Math.max(DECKEL_MIN, senk + rest))) > 1e-9) neu.deckel = frei.deckel = dAlt;
  return fertig();
}
