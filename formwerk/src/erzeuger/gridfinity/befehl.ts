// F4 Gridfinity-Werkstatt – Befehle (Plan „Ideen 1–10“ W3-4, §1.3 Nr. 1/2/6, §5.6; entwurf/funktionen/F04 Endfassung):
// - „Gridfinity-Behälter“ (gridfinity.behaelter, Taste Umschalt+G laut §5.6/§9): Raster B × T, Höhe in u oder mm,
//   Fächer, Stapelrand, Magnete, Etikett-Leiste, Griffmulde; Maße druckfreundlich (feste Tabelle) oder spec-treu.
// - „Gridfinity-Grundplatte“ (gridfinity.grundplatte): Zellen oder Schubladen-Innenmaß, dünn oder mit Boden und
//   Magneten, in Kacheln bis kachelX × kachelY Zellen (je Kachel ein Körper, Satz + Gruppe).
// Beide sind G1-Erzeuger: Bearbeiten über den Befehl mit gewähltem Teil (a), Umschalt+E (b), „Parameter ändern“ (c)
// und den Outliner (d); Fern über erzeuger.setzen. Die Vorschau steuert vorschau.ts (nativ automatisch im Budget,
// WASM bzw. darüber nur Umriss bis V – F04 §3.2).
// Fragen: eine Anforderung in Schleife. Leiste: Zahlen (Behälter „B T H“, Platte „B T“) und die Gruppen mit Tasten im
// Befehl (Behälter U Einheit, L Stapelrand, M Magnete, B Leiste, G Griffmulde; Platte S Größe aus, A Art, M Magnete,
// T Teilen; beide V Vorschau rechnen); rechte Spalte: Fächer als Regler, Schublade, Kacheln, Maße (Anpassung) und
// Passung (Magnetloch).
// Katalog-Einträge, Taste und Anmelden trägt der Integrator ein (GRIDFINITY_KATALOG, gridfinityAnmelden).

import type { Feld, WahlGruppe, WahlOption } from "../../befehle/rahmen.ts";
import { ausfuehrungSetzen, type Befehl, befehl, skriptSetzen } from "../../befehle/register.ts";
import { spielFeld } from "../../befehle/zugaben.ts";
import { type GridfinityMasse, MAGNETLOCH_BEREICH, MAGNETLOCH_VORGABE } from "../../daten/gridfinity.ts";
import { erzeugerAnmelden, erzeugerDef } from "../registry.ts";
import type { ErzeugerDef, Fragen } from "../typen.ts";
import { behaelterTeile, behaelterUmriss, platteTeile, platteUmriss } from "./bauen.ts";
import { type BehaelterWerte, BehaelterSchema, behaelterMigrieren, behaelterVorgaben, GRIDFINITY_VERSION, masseVon, type PlattenWerte, PlatteSchema, plattenMigrieren, platteVorgaben } from "./parameter.ts";
import { BEHAELTER_SKRIPT, type BehaelterBauplan, behaelterPlanen, faecherMax, PLATTE_SKRIPT, plattePlanen, type PlattenBauplan, RASTER } from "./plan.ts";
import { vorschauGesteuert } from "./vorschau.ts";

export const BEHAELTER_ART = "gridfinity-behaelter";
export const BEHAELTER_BEFEHL = "gridfinity.behaelter";
export const PLATTE_ART = "gridfinity-grundplatte";
export const PLATTE_BEFEHL = "gridfinity.grundplatte";
export const BEHAELTER_TASTE = "Umschalt+g"; // Plan §5.6 / §9 Frage 8 (j ist dort das Scharnier)

export const BEHAELTER_KATALOG: Befehl = {
  typ: "baustein",
  kategorie: "vorlagen",
  id: BEHAELTER_BEFEHL,
  name: "Gridfinity-Behälter",
  suchbegriffe: ["gridfinity", "behälter", "bin", "sortierkasten", "fach", "fächer", "stapelbar", "organizer", "schubladeneinsatz"],
  gruppe: "erzeuger",
  symbol: "▦",
  beschreibung: "Gridfinity-Behälter im 42-mm-Raster: Höhe in u, Fächer, Stapelrand, Magnete, Etikett-Leiste, Griffmulde – normgenau, in Drucklage",
};
export const PLATTE_KATALOG: Befehl = {
  typ: "baustein",
  kategorie: "vorlagen",
  id: PLATTE_BEFEHL,
  name: "Gridfinity-Grundplatte",
  suchbegriffe: ["gridfinity", "grundplatte", "baseplate", "platte", "schublade", "raster", "kachel", "kacheln", "magnetplatte"],
  gruppe: "erzeuger",
  symbol: "▩",
  beschreibung: "Gridfinity-Grundplatte aus Zellen oder Schubladenmaß, in Kacheln geteilt – dünn oder mit Boden und Magneten",
};
export const GRIDFINITY_KATALOG: readonly Befehl[] = [BEHAELTER_KATALOG, PLATTE_KATALOG];

const MASSE = "Maße";
const FAECHER = "Fächer";
const SCHUBLADE = "Schublade";
const KACHELN = "Kacheln";

const anAus = (id: string, name: string, taste?: string): WahlGruppe => ({
  id,
  name,
  ...(taste && { taste }),
  optionen: [
    { wert: "true", name: "an" },
    { wert: "false", name: "aus" },
  ],
});

const anpassungGruppe = (p: Pick<BehaelterWerte, "anpassung">): WahlGruppe => ({
  id: "anpassung",
  name: "Maße",
  ort: "seite",
  abschnitt: MASSE,
  optionen: [
    { wert: "druckfreundlich", name: "druckfreundlich", hinweis: "Wand 0,95 · Krone 0,45 · Sockelversatz 0,05 · Kachelfase 0,4 – gut druckbar, passt in fremde Gridfinity-Teile" },
    { wert: "spec", name: "spec-treu", hinweis: "Maße der Gridfinity-Referenz v5 ohne Anpassung" },
    // nur sichtbar, solange ein 0.8-Teil seine eingefrorenen Maße trägt
    ...(p.anpassung === "fest" ? [{ wert: "fest", name: "aus 0.8", hinweis: "Maße, mit denen das Teil in 0.8 gebaut wurde" }] : []),
  ],
});
// Magnetloch-Feld (Abschnitt „Passung“) – nur mit der Tabelle „druckfreundlich“ wirksam
const magnetLochFeld = (): Feld => spielFeld("magnetLoch", "Magnetloch Ø", MAGNETLOCH_VORGABE, MAGNETLOCH_BEREICH[0], MAGNETLOCH_BEREICH[1]);

function masseOderNull(p: Pick<BehaelterWerte, "anpassung" | "magnetLoch" | "masse">): GridfinityMasse | null {
  try {
    return masseVon(p);
  } catch {
    return null;
  }
}

export function behaelterFragen(p: BehaelterWerte): Fragen {
  const m = masseOderNull(p);
  const fx = m ? faecherMax(RASTER * p.nx - 0.5, m) : 100, fy = m ? faecherMax(RASTER * p.ny - 0.5, m) : 100;
  const u = p.einheit === "u";
  const felder: Feld[] = [
    { id: "nx", name: "Breite (Zellen)", min: 1, max: 100, schritt: 1 },
    { id: "ny", name: "Tiefe (Zellen)", min: 1, max: 100, schritt: 1 },
    { id: "hoehe", name: u ? "Höhe (u)" : "Höhe", ...(!u && { einheit: "mm" as const }), min: u ? 1 : 7, schritt: u ? 1 : 0.5 },
    { id: "faecherX", name: "Fächer X", art: "regler", ort: "seite", abschnitt: FAECHER, min: 1, max: Math.max(1, fx), schritt: 1, platzhalter: `max ${fx}` },
    { id: "faecherY", name: "Fächer Y", art: "regler", ort: "seite", abschnitt: FAECHER, min: 1, max: Math.max(1, fy), schritt: 1, platzhalter: `max ${fy}` },
    ...(p.magnete !== "aus" && p.anpassung === "druckfreundlich" ? [magnetLochFeld()] : []),
  ];
  const gruppen: WahlGruppe[] = [
    { id: "einheit", name: "Einheit", taste: "u", optionen: [{ wert: "u", name: "u", hinweis: "Höheneinheit 7 mm" }, { wert: "mm", name: "mm" }] },
    anAus("lippe", "Stapelrand", "l"),
    {
      id: "magnete",
      name: "Magnete",
      taste: "m",
      optionen: [
        { wert: "aus", name: "aus" },
        { wert: "alle", name: "alle", hinweis: "4 je Zelle, 6 × 2 mm" },
        { wert: "ecken", name: "nur Ecken", hinweis: "4 an den Außenecken" },
      ],
    },
    { id: "leiste", name: "Leiste", taste: "b", optionen: [{ wert: "aus", name: "aus" }, { wert: "voll", name: "voll", hinweis: "Etikett-Leiste hinten über die ganze Fachbreite" }] },
    anAus("mulde", "Griffmulde", "g"),
    anpassungGruppe(p),
  ];
  return { hinweis: "Gridfinity-Behälter – „B T H“ tippen (Zellen, Zellen, Höhe), Enter übernimmt", felder, gruppen };
}

export function platteFragen(p: PlattenWerte): Fragen {
  const felder: Feld[] =
    p.modus === "zellen"
      ? [
          { id: "nx", name: "Breite (Zellen)", min: 1, max: 100, schritt: 1 },
          { id: "ny", name: "Tiefe (Zellen)", min: 1, max: 100, schritt: 1 },
        ]
      : [
          { id: "breite", name: "Schublade B", einheit: "mm", min: 42, max: 2000, schritt: 1 },
          { id: "tiefe", name: "Schublade T", einheit: "mm", min: 42, max: 2000, schritt: 1 },
          { id: "spiel", name: "Spiel je Seite", einheit: "mm", ort: "seite", abschnitt: SCHUBLADE, min: 0, max: 3, schritt: 0.1 },
        ];
  if (p.teilen === "kacheln")
    felder.push(
      { id: "kachelX", name: "Kachel X (Zellen)", ort: "seite", abschnitt: KACHELN, min: 1, max: 100, schritt: 1 },
      { id: "kachelY", name: "Kachel Y (Zellen)", ort: "seite", abschnitt: KACHELN, min: 1, max: 100, schritt: 1 },
    );
  if (p.magnete && p.art === "boden" && p.anpassung === "druckfreundlich") felder.push(magnetLochFeld());
  const magnetOptionen: WahlOption[] = [
    { wert: "true", name: "an", ...(p.art === "duenn" && { gesperrt: true, hinweis: "nur mit Plattenboden (A)" }) },
    { wert: "false", name: "aus" },
  ];
  const gruppen: WahlGruppe[] = [
    { id: "modus", name: "Größe aus", taste: "s", optionen: [{ wert: "zellen", name: "Zellen" }, { wert: "schublade", name: "Schublade", hinweis: "Innenmaß tippen – Zellen und Rand ergeben sich" }] },
    { id: "art", name: "Art", taste: "a", optionen: [{ wert: "duenn", name: "dünn" }, { wert: "boden", name: "mit Boden", hinweis: "Boden für Magnete, steifer" }] },
    { id: "magnete", name: "Magnete", taste: "m", optionen: magnetOptionen },
    { id: "teilen", name: "Teilen", taste: "t", optionen: [{ wert: "kacheln", name: "in Kacheln", hinweis: `Kacheln mit höchstens ${p.kachelX} × ${p.kachelY} Zellen (gedreht erlaubt)` }, { wert: "ganz", name: "ein Stück" }] },
  ];
  if (p.modus === "schublade")
    gruppen.push(
      // Wohin das Raster rückt – der Rand liegt gegenüber (daten/gridfinity.ts schublade: „links“ = Rand rechts)
      { id: "lageX", name: "Raster X", ort: "seite", abschnitt: SCHUBLADE, optionen: [{ wert: "links", name: "links", hinweis: "Rand rechts" }, { wert: "mitte", name: "mittig", hinweis: "Rand beidseitig" }, { wert: "rechts", name: "rechts", hinweis: "Rand links" }] },
      { id: "lageY", name: "Raster Y", ort: "seite", abschnitt: SCHUBLADE, optionen: [{ wert: "vorn", name: "vorn", hinweis: "Rand hinten" }, { wert: "mitte", name: "mittig", hinweis: "Rand beidseitig" }, { wert: "hinten", name: "hinten", hinweis: "Rand vorn" }] },
    );
  gruppen.push(anpassungGruppe(p));
  return {
    hinweis: p.modus === "zellen" ? "Gridfinity-Grundplatte – „B T“ in Zellen tippen, Enter übernimmt; S Schubladenmaß, A Art, M Magnete, T Teilen" : "Gridfinity-Grundplatte – Schubladen-Innenmaß „B T“ (mm) tippen, Enter übernimmt; S Zellen, A Art, M Magnete, T Teilen",
    felder,
    gruppen,
  };
}

// F13 A5: Breite und Tiefe am Objekt in ganzen Rasterzellen (42 mm) – +40 ergibt eine Zelle mehr
const RASTER_MASSE = { x: { param: "nx", faktor: 1 / 42, schritt: 42 }, y: { param: "ny", faktor: 1 / 42, schritt: 42 } } as const;

const BEHAELTER_BASIS: ErzeugerDef<BehaelterWerte, BehaelterBauplan> = {
  art: BEHAELTER_ART,
  version: GRIDFINITY_VERSION,
  befehl: BEHAELTER_BEFEHL,
  name: "Gridfinity-Behälter",
  schema: BehaelterSchema,
  masse: RASTER_MASSE, // F13 A5
  vorgaben: behaelterVorgaben,
  migrieren: behaelterMigrieren,
  plan: behaelterPlanen,
  bauen: behaelterTeile,
  fragen: behaelterFragen,
};

const PLATTE_BASIS: ErzeugerDef<PlattenWerte, PlattenBauplan> = {
  art: PLATTE_ART,
  version: GRIDFINITY_VERSION,
  befehl: PLATTE_BEFEHL,
  name: "Gridfinity-Grundplatte",
  schema: PlatteSchema,
  masse: RASTER_MASSE, // F13 A5 (im Zellen-Modus; die Höhe bleibt bei der Wand-Regel)
  vorgaben: platteVorgaben,
  migrieren: plattenMigrieren,
  plan: plattePlanen,
  bauen: platteTeile,
  fragen: platteFragen,
  mehrteilVorschau: true, // G4: Kacheln einzeln, ohne Vereinen nur für die Vorschau
};

const behaelter = vorschauGesteuert(BEHAELTER_BASIS, { imBudget: (pl) => pl.auto, umriss: behaelterUmriss });
const platte = vorschauGesteuert(PLATTE_BASIS, { imBudget: (pl) => pl.auto, umriss: platteUmriss });
export const GRIDFINITY_BEHAELTER = behaelter.def;
export const GRIDFINITY_GRUNDPLATTE = platte.def;

let angemeldet = false;
// Einmal nach katalogAnmelden (die Einträge aus GRIDFINITY_KATALOG müssen stehen): Erzeuger ins Register (G1),
// Ausführungen und Skript-Hilfen an die Befehle
export function gridfinityAnmelden(): void {
  if (angemeldet) return;
  for (const b of GRIDFINITY_KATALOG) if (!befehl(b.id)) throw new Error(`Befehl ${b.id} fehlt im Katalog (befehle/katalog.ts)`);
  angemeldet = true;
  if (!erzeugerDef(BEHAELTER_ART)) erzeugerAnmelden(GRIDFINITY_BEHAELTER);
  if (!erzeugerDef(PLATTE_ART)) erzeugerAnmelden(GRIDFINITY_GRUNDPLATTE);
  ausfuehrungSetzen(BEHAELTER_BEFEHL, behaelter.ausfuehrung);
  ausfuehrungSetzen(PLATTE_BEFEHL, platte.ausfuehrung);
  skriptSetzen(BEHAELTER_BEFEHL, BEHAELTER_SKRIPT);
  skriptSetzen(PLATTE_BEFEHL, PLATTE_SKRIPT);
}
