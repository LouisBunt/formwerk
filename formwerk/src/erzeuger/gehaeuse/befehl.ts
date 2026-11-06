// F5 Gehäuse – Befehle (Plan „Ideen 1–10“ §2.2 G1, W2-4; entwurf/funktionen/F05 Endfassung §2):
// - „Gehäuse“ (erzeuger.gehaeuse): Erzeuger über den Rahmen G1 (Pilot) – Boden + Schraubdeckel, Öffnungen, Lüftung,
//   Platinen-Säulen. Bearbeiten-Einstieg (a): genau ein Teil eines Gehäuses gewählt → der Befehl bearbeitet es (beide
//   Teile rechnen mit); (b) Umschalt+E, (c)/(d) Eigenschaften/Outliner über erzeuger.bearbeiten (R2).
//   Seit F13 (0.8.6) ohne Gehäuse-Probe und ohne Druckerprofil: Spiel und Bodenfase stehen unter „Passung“, die Zugaben
//   unter „Zugaben“ (beide eingeklappt), v1-Gehäuse migrieren beim Laden (gehaeuseMigrieren).
//
// Das Paket schreibt nur Plan, Bau und Fragen; neu/bearbeiten, Vorschau („neueste gewinnt“), Teil-Cache, Übernehmen als
// EIN Schritt, Satz (Boden + Deckel), Duplizieren und Fern erzeuger.setzen macht der Rahmen.
//
// Fragen (eine Anforderung in Schleife, §2.2): Leiste Breite/Tiefe/Höhe (Enter übernimmt, Enter unverändert legt an),
// Maßbezug (M); rechte Spalte in Abschnitten: Maße (Wand, Boden, Eckradius, Restboden) · Deckel (Dicke, Randhöhe,
// Schraube S, Befestigung E, Kopf K) · Passung (Spiel, Bodenfase) · Zugaben (Loch, Senkung, Einschmelz, Kernloch) ·
// Lüftung (L, Schlitzbreite/-steg/-länge) · Öffnungen (N neu, Rücktaste weg, Typ O, Seite W, Teil T, u, v, Ø, B, H,
// Liste als JSON) · Platine (Lochbild P, Gewinde G, Drehung R, Säule, Lage).
// Keine globale Taste in v1 (§2.1). Katalog-Eintrag (Integrator, befehle/katalog.ts) und Anmelden (app/start.tsx)
// siehe GEHAEUSE_KATALOG und gehaeuseAnmelden.

import { type Feld, type WahlGruppe, type WahlOption } from "../../befehle/rahmen.ts";
import { ausfuehrungSetzen, type Befehl, befehl, skriptSetzen } from "../../befehle/register.ts";
import { spielFeld, zugabeFeld } from "../../befehle/zugaben.ts";
import { DURCHFUEHRUNG_IDS, DURCHFUEHRUNGEN } from "../../daten/durchfuehrungen.ts";
import { EINBAUTEIL_IDS, EINBAUTEILE } from "../../daten/einbauteile.ts";
import { groesseText, lochMasse, zahl as mm } from "../../daten/normteile.ts";
import { PLATINEN } from "../../daten/platinen.ts";
import { STARTWERTE } from "../../daten/startwerte.ts";
import { erzeugerAusfuehrung } from "../ablauf.ts";
import { erzeugerAnmelden, erzeugerDef } from "../registry.ts";
import type { BeliebigerErzeuger, ErzeugerDef, Fragen } from "../typen.ts";
import { gehaeuseBauen } from "./bauen.ts";
import {
  domDurchmesser, eckradiusMax, GEHAEUSE_VERSION, gehaeuseMigrieren, type GehaeuseParameter, GehaeuseSchema, gehaeuseVorgaben, gehaeuseZugabe, LUEFTUNGEN, mindestwand,
  OEFFNUNGS_TYPEN, SCHRAUBEN, SEITEN, SEITEN_NAMEN, SPIEL_MIN, SPIEL_VORGABE, TYP_NAMEN, WAND_VORGABE,
} from "./parameter.ts";
import { GEHAEUSE_SKRIPT, type GehaeusePlan, gehaeusePlan } from "./plan.ts";

export const GEHAEUSE_ART = "gehaeuse";
export const GEHAEUSE_BEFEHL = "erzeuger.gehaeuse";

// Die Einträge für befehle/katalog.ts (Integrator) – hier zum Nachschlagen und für Tests
export const GEHAEUSE_KATALOG: Befehl = {
  typ: "baustein",
  kategorie: "vorlagen",
  id: GEHAEUSE_BEFEHL,
  name: "Gehäuse",
  suchbegriffe: ["gehäuse", "box", "kiste", "dose", "case", "enclosure", "deckel", "projektbox", "schraubdeckel"],
  gruppe: "erzeuger",
  symbol: "▣",
  beschreibung: "Boden und Schraubdeckel aus Innenmaßen – 4 Dome mit Einschmelzmutter oder eingedreht, Öffnungen, Lüftung, Platinen-Säulen; in Drucklage, Deckel umgedreht daneben",
};

const MASSE = "Maße";
const DECKEL = "Deckel";
const LUEFTUNG = "Lüftung";
const OEFFNUNGEN = "Öffnungen";
const PLATINE = "Platine";

// Größter Eckradius für die aktuelle Wahl (Feld-max); fällt die Rechnung aus, gilt das Schema
function eckradiusGrenze(p: GehaeuseParameter): number {
  try {
    const w = p.wand > 0 ? p.wand : WAND_VORGABE;
    const z = gehaeuseZugabe(p);
    const loch = p.befestigung === "einschmelz" ? lochMasse(p.schraube, "einschmelz", { passung: "normal" }, z) : lochMasse(p.schraube, "gewinde", { gewindeArt: "eindrehen" }, z);
    return Math.floor(eckradiusMax(w, domDurchmesser(p.schraube, p.befestigung, loch, mindestwand(p)) / 2) * 100) / 100;
  } catch {
    return 100;
  }
}

const seite = (abschnitt: string, f: Feld): Feld => ({ ort: "seite", abschnitt, einheit: "mm", ...f });

// Grundfragen (Leiste + Maße + Deckel + Passung + Zugaben)
function grundFragen(p: GehaeuseParameter): { felder: Feld[]; gruppen: WahlGruppe[] } {
  const felder: Feld[] = [
    { id: "breite", name: "Breite", einheit: "mm", min: 10, max: 400 },
    { id: "tiefe", name: "Tiefe", einheit: "mm", min: 10, max: 400 },
    { id: "hoehe", name: "Höhe", einheit: "mm", min: 3, max: 400 },
    seite(MASSE, { id: "wand", name: "Wand (0 = auto)", min: 0, max: 8, schritt: 0.1 }),
    seite(MASSE, { id: "boden", name: "Boden", min: 1, max: 6, schritt: 0.1 }),
    seite(MASSE, { id: "eckradius", name: "Eckradius", min: 0, max: eckradiusGrenze(p), schritt: 0.5 }),
    seite(MASSE, { id: "restboden", name: "Restboden (0 = auto)", min: 0, max: 5, schritt: 0.05 }),
    seite(DECKEL, { id: "deckel", name: "Deckeldicke (0 = auto)", min: 0, max: 8, schritt: 0.1 }),
    seite(DECKEL, { id: "randhoehe", name: "Randhöhe", min: 2, max: 15, schritt: 0.5 }),
    spielFeld("spiel", "Spiel je Seite", SPIEL_VORGABE, SPIEL_MIN, 1),
    spielFeld("bodenfase", "Bodenfase (0 = aus)", STARTWERTE.fase.bodenfaseGehaeuse, 0, 2),
    zugabeFeld("loch"),
    zugabeFeld("kopf"),
    zugabeFeld("einschmelz"),
    zugabeFeld("kernloch"),
  ];
  const gruppen: WahlGruppe[] = [
    { id: "massbezug", name: "Maßbezug", taste: "m", optionen: [{ wert: "innen", name: "innen" }, { wert: "aussen", name: "außen" }] },
    { id: "schraube", name: "Schraube", taste: "s", ort: "seite", abschnitt: DECKEL, optionen: SCHRAUBEN.map((g) => ({ wert: g, name: groesseText(g) })) },
    {
      id: "befestigung", name: "Befestigung", taste: "e", ort: "seite", abschnitt: DECKEL,
      optionen: [{ wert: "einschmelz", name: "Einschmelzmutter", hinweis: "ruthex-Gewindeeinsatz im Dom" }, { wert: "eindrehen", name: "eingedreht", hinweis: "Schraube direkt ins Kernloch (Zugabe Kernloch)" }],
    },
    {
      id: "kopf", name: "Kopf", taste: "k", ort: "seite", abschnitt: DECKEL,
      optionen: [{ wert: "senk", name: "Senkkopf", hinweis: "ISO 10642, bündig im Deckel" }, { wert: "zylinder", name: "Zylinderkopf", hinweis: "ISO 4762, liegt auf dem Deckel auf" }],
    },
  ];
  return { felder, gruppen };
}

const LUEFTUNG_NAMEN: Readonly<Record<(typeof LUEFTUNGEN)[number], string>> = { aus: "aus", seiten: "Seiten", deckel: "Deckel", beide: "beide" };

// Teile je Öffnungstyp (Wahlgruppe T)
function teilOptionen(typ: GehaeuseParameter["typ"]): WahlOption[] {
  if (typ === "verschraubung") return DURCHFUEHRUNG_IDS.map((id) => ({ wert: id, name: DURCHFUEHRUNGEN[id].name, hinweis: `${DURCHFUEHRUNGEN[id].modell}, Kabel Ø ${DURCHFUEHRUNGEN[id].klemm.map(mm).join("–")}` }));
  return EINBAUTEIL_IDS.map((id) => ({ wert: id, name: EINBAUTEILE[id].name, hinweis: EINBAUTEILE[id].modell }));
}

export function gehaeuseFragen(p: GehaeuseParameter): Fragen {
  const { felder, gruppen } = grundFragen(p);
  // Lüftung
  gruppen.push({ id: "lueftung", name: "Lüftung", taste: "l", ort: "seite", abschnitt: LUEFTUNG, optionen: LUEFTUNGEN.map((w) => ({ wert: w, name: LUEFTUNG_NAMEN[w] })) });
  if (p.lueftung !== "aus") {
    felder.push(
      seite(LUEFTUNG, { id: "schlitzBreite", name: "Schlitzbreite", min: 1, max: 5, schritt: 0.1 }),
      seite(LUEFTUNG, { id: "schlitzSteg", name: "Steg (0 = auto)", min: 0, max: 10, schritt: 0.1 }),
      seite(LUEFTUNG, { id: "schlitzLaenge", name: "Schlitzlänge (0 = auto)", min: 0, max: 100, schritt: 1 }),
    );
  }
  // Öffnungen: Aktion, Typ, Seite, Teil, Lage und Maße der zuletzt gesetzten Öffnung, die ganze Liste als JSON
  gruppen.push(
    {
      id: "oeffnung", name: "Öffnung", ort: "seite", abschnitt: OEFFNUNGEN,
      optionen: [
        { wert: "neu", name: "+ neu", taste: "n", hinweis: "Kopie der letzten Öffnung daneben (leer: aus den Feldern)" },
        { wert: "weg", name: "− letzte", taste: "Rücktaste", hinweis: "Die zuletzt gesetzte Öffnung entfernen" },
      ],
    },
    { id: "typ", name: "Typ", taste: "o", ort: "seite", abschnitt: OEFFNUNGEN, optionen: OEFFNUNGS_TYPEN.map((t) => ({ wert: t, name: TYP_NAMEN[t] })) },
    {
      id: "seite", name: "Seite", taste: "w", ort: "seite", abschnitt: OEFFNUNGEN,
      optionen: SEITEN.map((s) => ({ wert: s, name: SEITEN_NAMEN[s], ...((p.typ === "kerbe" || p.typ === "verschraubung") && s === "deckel" && { gesperrt: true, hinweis: "nur in einer Seitenwand" }) })),
    },
  );
  if (p.typ === "verschraubung" || p.typ === "einbauteil") gruppen.push({ id: "teil", name: p.typ === "verschraubung" ? "Verschraubung" : "Bauteil", taste: "t", kompakt: true, ort: "seite", abschnitt: OEFFNUNGEN, optionen: teilOptionen(p.typ) });
  const deckel = p.seite === "deckel";
  felder.push(seite(OEFFNUNGEN, { id: "u", name: deckel ? "x" : "u (längs)", min: -400, max: 400, schritt: 0.5 }));
  if (p.typ !== "kerbe") felder.push(seite(OEFFNUNGEN, { id: "v", name: deckel ? "y" : "v (Höhe)", min: -400, max: 400, schritt: 0.5 }));
  if (p.typ === "rund" || p.typ === "kerbe") felder.push(seite(OEFFNUNGEN, { id: "d", name: p.typ === "kerbe" ? "Kabel-Ø" : "Ø", min: 1, max: 60, schritt: 0.5 }));
  if (p.typ === "rechteck") felder.push(seite(OEFFNUNGEN, { id: "ob", name: "B", min: 1, max: 200, schritt: 0.5 }), seite(OEFFNUNGEN, { id: "oh", name: "H", min: 1, max: 200, schritt: 0.5 }));
  felder.push({ id: "oeffnungen", name: "Liste (JSON)", art: "text", ort: "seite", abschnitt: OEFFNUNGEN });
  // Platine
  gruppen.push({
    id: "lochbild", name: "Lochbild", taste: "p", ort: "seite", abschnitt: PLATINE,
    optionen: [{ wert: "aus", name: "aus" }, { wert: "eigen", name: "eigenes Rechteck" }, { wert: "pi", name: PLATINEN.pi45.name, hinweis: "Lochbild 58 × 49, M2,5 – nur Lochbild, Ports über die Öffnungen" }],
  });
  if (p.lochbild !== "aus") {
    gruppen.push(
      { id: "gewinde", name: "Gewinde", taste: "g", ort: "seite", abschnitt: PLATINE, optionen: [{ wert: "M2.5", name: "M2,5" }, { wert: "M3", name: "M3", ...(p.lochbild === "pi" && { gesperrt: true, hinweis: "Pi-Löcher Ø 2,7: nur M2,5" }) }] },
      { id: "drehung", name: "Drehung", taste: "r", ort: "seite", abschnitt: PLATINE, optionen: [{ wert: "0", name: "0°" }, { wert: "90", name: "90°" }] },
    );
    if (p.lochbild === "eigen") felder.push(seite(PLATINE, { id: "lochB", name: "Lochbild B", min: 5, max: 300, schritt: 0.5 }), seite(PLATINE, { id: "lochT", name: "Lochbild T", min: 5, max: 300, schritt: 0.5 }));
    felder.push(
      seite(PLATINE, { id: "saeule", name: "Säulenhöhe", min: 2, max: 30, schritt: 0.5 }),
      seite(PLATINE, { id: "platineX", name: "Platine x", min: -200, max: 200, schritt: 0.5 }),
      seite(PLATINE, { id: "platineY", name: "Platine y", min: -200, max: 200, schritt: 0.5 }),
    );
  }
  return { hinweis: "Gehäuse – Maße tippen, Enter übernimmt; Öffnungen: N neu, Rücktaste entfernt die letzte", felder, gruppen };
}

export const GEHAEUSE: ErzeugerDef<GehaeuseParameter, GehaeusePlan> = {
  art: GEHAEUSE_ART,
  version: GEHAEUSE_VERSION,
  befehl: GEHAEUSE_BEFEHL,
  name: "Gehäuse",
  schema: GehaeuseSchema,
  // F13 A5: Maße am Objekt – Δ 1:1 auf Breite, Tiefe, Höhe (gleich ob Innen- oder Außenbezug)
  masse: { x: { param: "breite", faktor: 1 }, y: { param: "tiefe", faktor: 1 }, z: { param: "hoehe", faktor: 1 } },
  vorgaben: gehaeuseVorgaben,
  migrieren: gehaeuseMigrieren,
  plan: gehaeusePlan,
  bauen: gehaeuseBauen,
  fragen: gehaeuseFragen,
};

// ── Anmelden ──────────────────────────────────────────────────────────────────────────────────────────────

let angemeldet = false;
// Einmal nach katalogAnmelden (der Katalog-Eintrag GEHAEUSE_KATALOG muss stehen): Erzeuger ins Register (G1),
// Ausführung und Skript-Hilfe an den Befehl
export function gehaeuseAnmelden(): void {
  if (angemeldet) return;
  if (!befehl(GEHAEUSE_BEFEHL)) throw new Error(`Befehl ${GEHAEUSE_BEFEHL} fehlt im Katalog (befehle/katalog.ts)`);
  angemeldet = true;
  if (!erzeugerDef(GEHAEUSE_ART)) erzeugerAnmelden(GEHAEUSE);
  ausfuehrungSetzen(GEHAEUSE_BEFEHL, erzeugerAusfuehrung(GEHAEUSE as unknown as BeliebigerErzeuger));
  skriptSetzen(GEHAEUSE_BEFEHL, GEHAEUSE_SKRIPT);
}
