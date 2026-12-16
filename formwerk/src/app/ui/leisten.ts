// Anordnungen der Oberfläche (baut auf der Kontextleiste auf): rein datengetrieben. Eine Anordnung sagt, welche Elemente an
// welchem Ort stehen und wie das Raster aussieht; die Oberfläche (App2.tsx) rendert sie aus diesen Daten, die Elemente
// selbst (Titel, Band, Szenenbaum …) sind einmal gebaut und stehen in allen Anordnungen. Die Werkzeuge kommen aus den
// Befehlsdaten (typ, kategorie, kontext), nie aus eigenen Listen.
//
//   werkstatt (Standard)  Menüband mit Reitern, Szenenbaum links, Eigenschaften rechts, Verlauf unten, Statusleiste
//   werkbank              randlos, alle Bedienelemente schweben als Inseln über dem Modell
//   gefuehrt              Alltagssprache, große Suche, Hinweise am Modell
//   klassisch             wie 0.8: links alle Werkzeuge nach Kategorien, oben die Kontextleiste
//
// Gespeichert im Oberflächen-Fach `layout` ({ v: 3, daten: { anordnung, reiter?, panels? } }). v1 kannte { variante }:
// „getrennt“ war nur der Standard und wird Werkstatt, „klassisch“ bleibt, Unbekanntes wird Werkstatt. v2 kannte noch keine
// Panels (1.0): sie gelten dann als Standard. `panels` hält je Anordnung das eigene Panel-Layout (panels.ts liest es).

import type { Einstellungen, JsonWert } from "../../daten/schema.ts";
import { type Befehl, inAnordnung, type Kategorie, KATEGORIEN } from "../../befehle/register.ts";
import { FREIFORM_BEFEHL_IDS } from "../../freiform/befehle.ts";
import { tr } from "../../sprache/sprache.ts";

export const LAYOUT_VERSION = 3;
export type Anordnung = "werkstatt" | "werkbank" | "gefuehrt" | "klassisch";
export const ANORDNUNG_STANDARD: Anordnung = "werkstatt";

// Rahmen-Orte liegen im Raster; die Inseln schweben über der Ansicht (ol = oben links, om = oben Mitte, or = oben rechts,
// lm = links Mitte, ro = rechts oben, um = unten Mitte, ul = unten links, ur = unten rechts)
export type Rahmenort = "kopf" | "reiter" | "band" | "links" | "rechts" | "verlauf" | "status";
export type Inselort = "ol" | "om" | "or" | "lm" | "ro" | "um" | "ul" | "ur";
export type Ort = Rahmenort | Inselort;
export const RAHMENORTE: readonly Rahmenort[] = ["kopf", "reiter", "band", "links", "rechts", "verlauf", "status"];
export const INSELORTE: readonly Inselort[] = ["ol", "om", "or", "lm", "ro", "um", "ul", "ur"];

export type Element =
  | "titel" // Titelleiste mit Schnellknöpfen (Klassisch)
  | "kopf" // Kopf der Werkstatt: Wortmarke, Menü, Projekt, Suche, Fensterknöpfe
  | "reiter" // Werkzeug-Reiter
  | "band" // Menüband des gewählten Reiters + Name und Hinweis des Werkzeugs
  | "befehlsleiste" // Befehls-/Kontextleiste als Zeile (Klassisch)
  | "werkzeuge" // alle Werkzeuge nach Kategorien (Klassisch)
  | "outliner" // Szene als Liste (Klassisch)
  | "szene" // Szenenbaum mit Merkmalen (Werkstatt)
  | "rechte-spalte" // Eigenschaften bzw. Reiter „Befehl“ mit dem Regler-Panel
  | "export" // „Exportieren“ unten in der rechten Spalte
  | "rezepte" // Rezept-Regal: Rezepte des Projekts und Vorlagen im Nutzerordner
  | "messen" // 1.1: Panel „Messen“ – letzter Messwert und gemerkte Maße
  | "verlauf"
  | "status"
  | "modus" // Auswahl-Modus als Chips über der Ansicht
  | "ansichten" // Iso/Vorne/Oben/Rechts
  | "schnitt-etikett"
  | "schnittregler"
  | "befehlskarte" // der laufende Befehl mit Feldern als Karte über der Ansicht
  // Werkbank: Inseln über dem randlosen Modell
  | "kopf-insel" // Logo · Projekt ● · ↶ ↷ · ☰ (Menüleiste klappt aus)
  | "suche" // Suchfeld als Insel
  | "fenster-insel" // Minimieren · Maximieren · Schließen
  | "werkzeugleiste" // Reiter-Symbole 42 px + ausklappbare Gruppe 210 px
  | "objektkarte" // Name, Maße, Volumen – oder das Regler-Panel, wenn der Befehl Seitenfelder hat
  | "kontext-insel" // „Passt zur Auswahl:“ (nur ohne Befehl)
  | "status-chip" // ● Kern bereit · Raster · Fang, Klick klappt den Szenenbaum auf
  | "maushilfe" // „Links drehen · Rechts verschieben · Rad zoomen“
  // Geführt: Alltagssprache, große Suche, Hinweise am Modell
  | "kopf-gefuehrt" // Wortmarke + Projekt · große Suche · ☰ Menü · ↶ Rückgängig · ? Hilfe · Fenster
  | "naechster-schritt" // Karte mit dem ersten Hinweis, der einen Knopf hat
  | "tun" // „Was möchtest du tun?“: passende Werkzeuge mit Alltagsnamen
  | "fertige-teile" // Grundkörper und Vorlagen als Chips
  | "dein-teil" // Name, Maße, Volumen der Auswahl
  | "hinweise" // Liste der Hinweise mit „Beheben“
  | "befehl-panel" // das Regler-Panel des laufenden Befehls
  | "status-gefuehrt" // Maushilfe · Einheit
  | "pins"; // Hinweis-Pins am Modell

export interface Raster {
  spalten: string;
  zeilen: string;
  flaechen: readonly string[]; // eine Zeile je Rasterzeile, Namen = Rahmenorte und „ansicht“
  schmal?: { spalten: string }; // unter 1360 px Fensterbreite
}
export interface AnordnungDef {
  id: Anordnung;
  name: string;
  text: string;
  raster: Raster | null; // null = randlos (alles Inseln)
  orte: Readonly<Partial<Record<Ort, readonly Element[]>>>;
}

const KLASSISCH_RASTER: Raster = { spalten: "232px minmax(0, 1fr) 288px", zeilen: "36px minmax(42px, auto) minmax(0, 1fr) 24px", flaechen: ["kopf kopf kopf", "band band band", "links ansicht rechts", "status status status"] }; // sprache: fest
const KLASSISCH_ORTE: AnordnungDef["orte"] = {
  kopf: ["titel"],
  band: ["befehlsleiste"],
  links: ["werkzeuge", "outliner", "rezepte"],
  rechts: ["rechte-spalte", "messen"],
  status: ["status"],
  ol: ["modus"],
  or: ["ansichten"],
};

export const ANORDNUNGEN: Readonly<Record<Anordnung, AnordnungDef>> = Object.freeze({
  werkstatt: {
    id: "werkstatt",
    name: tr("Werkstatt"),
    text: tr("Menüband mit beschrifteten Werkzeugen, Szenenbaum links, Eigenschaften rechts, Verlauf unten"),
    raster: {
      spalten: "260px minmax(0, 1fr) 300px",
      zeilen: "36px 34px 84px minmax(0, 1fr) 62px 26px",
      flaechen: ["kopf kopf kopf", "reiter reiter reiter", "band band band", "links ansicht rechts", "verlauf verlauf verlauf", "status status status"], // sprache: fest
      schmal: { spalten: "220px minmax(0, 1fr) 260px" },
    },
    orte: {
      kopf: ["kopf"],
      reiter: ["reiter"],
      band: ["band"],
      links: ["szene", "rezepte"],
      rechts: ["rechte-spalte", "export", "messen"],
      verlauf: ["verlauf"],
      status: ["status"],
      ol: ["schnitt-etikett"],
      or: ["ansichten"],
      ro: ["schnittregler"],
      um: ["befehlskarte"],
    },
  },
  werkbank: {
    id: "werkbank",
    name: tr("Werkbank"),
    text: tr("Modell randlos, alle Bedienelemente schweben als Inseln darüber"),
    raster: null,
    orte: {
      ol: ["kopf-insel"],
      om: ["modus"],
      or: ["suche", "ansichten", "fenster-insel"],
      lm: ["werkzeugleiste"],
      ro: ["objektkarte", "rezepte", "pins"],
      um: ["befehlskarte", "kontext-insel"],
      ul: ["status-chip"],
      ur: ["maushilfe"],
    },
  },
  gefuehrt: {
    id: "gefuehrt",
    name: tr("Geführt"),
    text: tr("Werkzeuge in Alltagssprache, große Suche, Hinweise am Modell"),
    raster: {
      spalten: "320px minmax(0, 1fr) 340px",
      zeilen: "56px minmax(0, 1fr) 30px",
      flaechen: ["kopf kopf kopf", "links ansicht rechts", "status status status"], // sprache: fest
      schmal: { spalten: "260px minmax(0, 1fr) 300px" },
    },
    orte: {
      kopf: ["kopf-gefuehrt"],
      links: ["naechster-schritt", "tun", "fertige-teile", "rezepte", "szene"],
      rechts: ["dein-teil", "hinweise", "befehl-panel", "export", "messen"],
      status: ["status-gefuehrt"],
      ol: ["modus"],
      or: ["ansichten"],
      ro: ["pins"],
      um: ["befehlskarte"],
    },
  },
  klassisch: {
    id: "klassisch",
    name: tr("Klassisch"),
    text: tr("Links alle Werkzeuge nach Kategorien (wie 0.8), oben die Werkzeuge zur Auswahl"),
    raster: KLASSISCH_RASTER,
    orte: KLASSISCH_ORTE,
  },
});
export const ANORDNUNG_LISTE: readonly AnordnungDef[] = [ANORDNUNGEN.werkstatt, ANORDNUNGEN.werkbank, ANORDNUNGEN.gefuehrt, ANORDNUNGEN.klassisch];

const istAnordnung = (x: unknown): x is Anordnung => typeof x === "string" && Object.hasOwn(ANORDNUNGEN, x);
const schlicht = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

// ── Reiter (aus dem Katalog) ────────────────────────────────────────────────────────────────────────────────────
export type ReiterId = "modellieren" | "bearbeiten" | "anordnen" | "messen" | "erzeuger";
export interface ReiterAbschnitt {
  name: string;
  kategorien?: readonly Kategorie[];
  ids?: readonly string[]; // zusätzlich zu den Kategorien
  ohne?: readonly string[]; // aus den Kategorien ausgenommen (steht in einem anderen Abschnitt)
  auswahl?: true; // die Modus-Chips (Körper, Fläche, Kante, Kurve)
}
export interface Reiter {
  id: ReiterId;
  name: string;
  symbol: string;
  abschnitte: readonly ReiterAbschnitt[];
}
export const REITER: readonly Reiter[] = [
  {
    id: "modellieren", name: tr("Modellieren"), symbol: "◧",
    abschnitte: [
      { name: tr("Grundkörper"), kategorien: ["grundkoerper"] },
      { name: tr("Zeichnen"), kategorien: ["zeichnen"] },
      {
        name: tr("Formen"),
        kategorien: ["formen"],
        ohne: [
          "bearbeiten.versatz",
          "bearbeiten.flaecheEntfernen",
          "bearbeiten.rundungAendern",
          "bearbeiten.flaecheTeilen",
          "bearbeiten.verdicken",
          "bearbeiten.schraege",
          "blech.basis",
          "blech.flansch",
          "blech.abwickeln",
          "normteil.einfuegen",
          ...FREIFORM_BEFEHL_IDS,
        ],
      },
      { name: tr("Freiform"), ids: [...FREIFORM_BEFEHL_IDS] },
      { name: tr("Blech"), ids: ["blech.basis", "blech.flansch", "blech.abwickeln"] },
      { name: tr("Konstruktion"), kategorien: ["konstruktion"] },
    ],
  },
  {
    id: "bearbeiten", name: tr("Bearbeiten"), symbol: "◜",
    abschnitte: [
      { name: tr("Kanten & Flächen"), kategorien: ["kanten"], ids: ["bearbeiten.versatz"] },
      { name: tr("Direktbearbeitung"), ids: ["bearbeiten.flaecheEntfernen", "bearbeiten.rundungAendern", "bearbeiten.flaecheTeilen", "bearbeiten.verdicken", "bearbeiten.schraege"] },
      { name: tr("Körper"), ids: ["bearbeiten.duplizieren", "bearbeiten.loeschen"] },
      { name: tr("Netz"), kategorien: ["netz"] },
      { name: tr("Auswahl"), auswahl: true },
    ],
  },
  {
    id: "anordnen", name: tr("Anordnen"), symbol: "✥",
    abschnitte: [
      { name: tr("Bewegen"), ids: ["transform.verschieben", "transform.drehen", "transform.skalieren", "transform.aufBett"] },
      { name: tr("Vervielfältigen"), ids: ["transform.spiegeln", "transform.muster"] },
      { name: tr("Kombinieren"), kategorien: ["kombinieren"] },
      { name: tr("Baugruppe"), ids: ["baugruppe.komponente", "baugruppe.instanz", "baugruppe.aufloesen", "baugruppe.gelenk", "baugruppe.bewegen", "baugruppe.koppeln", "baugruppe.gelenkLoeschen", "baugruppe.explosion"] },
    ],
  },
  { id: "messen", name: tr("Messen"), symbol: "↔", abschnitte: [{ name: tr("Messen"), kategorien: ["messen"] }] },
  {
    id: "erzeuger", name: tr("Erzeuger"), symbol: "◈",
    abschnitte: [
      { name: tr("Vorlagen"), kategorien: ["vorlagen"] },
      { name: tr("Verbinden"), kategorien: ["verbinden"] },
      { name: tr("Normteile"), ids: ["normteil.einfuegen"] },
    ],
  },
];
export const REITER_STANDARD: ReiterId = "modellieren";
export const istReiter = (x: unknown): x is ReiterId => typeof x === "string" && REITER.some((r) => r.id === x);

// Kategorien, die nie in einer Leiste stehen (nur Suche und Menü)
const NUR_SUCHE: readonly Kategorie[] = ["datei", "bearbeiten", "ansicht"];
const inLeiste = (b: Befehl, a?: Anordnung) => !b.intern && !b.nichtInLeiste && inAnordnung(b, a);

// Die Werkzeuge eines Reiters, nach Abschnitten; leere Abschnitte entfallen (Modus-Chips bleiben). Reihenfolge der
// Kategorien, dann der `ids`. Mit `anordnung` entfallen Befehle, die dort nicht stehen sollen (Befehl.nurAnordnung).
export function reiterInhalt(r: Reiter, befehle: readonly Befehl[], anordnung?: Anordnung): { name: string; befehle: Befehl[]; auswahl?: true }[] {
  return r.abschnitte.flatMap((a) => {
    if (a.auswahl) return [{ name: a.name, befehle: [], auswahl: true as const }];
    const aus: Befehl[] = [];
    for (const k of a.kategorien ?? []) aus.push(...befehle.filter((b) => b.kategorie === k && inLeiste(b, anordnung) && !a.ohne?.includes(b.id) && !NUR_SUCHE.includes(b.kategorie)));
    for (const id of a.ids ?? []) {
      const b = befehle.find((x) => x.id === id);
      if (b && inLeiste(b, anordnung) && !aus.includes(b)) aus.push(b);
    }
    return aus.length ? [{ name: a.name, befehle: aus }] : [];
  });
}

// ── Klassisch: die Kategorien links ────────────────────────────────────────────────────────────────────────────
const ALLE = KATEGORIEN.filter((k) => !NUR_SUCHE.includes(k.id)).map((k) => k.id);
// Die Kategorien mit ihren Befehlen (ohne interne, ohne nichtInLeiste und ohne die der Anordnung fremden); leere entfallen
export function kategorienInhalt(befehle: readonly Befehl[], kategorien: readonly Kategorie[] = ALLE, anordnung?: Anordnung): { kategorie: Kategorie; name: string; befehle: Befehl[] }[] {
  return kategorien.flatMap((k) => {
    const bs = befehle.filter((x) => x.kategorie === k && inLeiste(x, anordnung));
    return bs.length ? [{ kategorie: k, name: KATEGORIEN.find((x) => x.id === k)!.name, befehle: bs }] : [];
  });
}

// ── Gespeicherte Wahl (Fach `layout`) ───────────────────────────────────────────────────────────────────────────
function layoutDaten(e: Pick<Einstellungen, "oberflaeche">): { v: number; daten: Record<string, unknown> } | null {
  const f = e.oberflaeche.layout;
  return f && schlicht(f.daten) ? { v: f.v, daten: f.daten } : null;
}
// Gewählte Anordnung; ein fremdes Fach (andere Version, Unbekanntes) gilt als Werkstatt, v1 „getrennt“ ebenso
export function anordnung(e: Pick<Einstellungen, "oberflaeche">): Anordnung {
  const l = layoutDaten(e);
  if (!l) return ANORDNUNG_STANDARD;
  if (l.v === 1) return l.daten.variante === "klassisch" ? "klassisch" : ANORDNUNG_STANDARD;
  if (l.v !== 2 && l.v !== LAYOUT_VERSION) return ANORDNUNG_STANDARD;
  return istAnordnung(l.daten.anordnung) ? l.daten.anordnung : ANORDNUNG_STANDARD;
}
// Zuletzt gewählter Werkzeug-Reiter (Werkstatt)
export function reiterGemerkt(e: Pick<Einstellungen, "oberflaeche">): ReiterId {
  const l = layoutDaten(e);
  return l && (l.v === 2 || l.v === LAYOUT_VERSION) && istReiter(l.daten.reiter) ? l.daten.reiter : REITER_STANDARD;
}
// Gespeicherte Panel-Layouts je Anordnung (roh, panels.ts prüft sie); v1/v2 hatten keine: alles Standard
export function panelsRoh(e: Pick<Einstellungen, "oberflaeche">): Record<string, unknown> {
  const l = layoutDaten(e);
  return l && l.v === LAYOUT_VERSION && schlicht(l.daten.panels) ? { ...l.daten.panels } : {};
}
export function layoutFach(a: Anordnung, reiter: ReiterId = REITER_STANDARD, panels: Record<string, unknown> = {}): { v: number; daten: { [k: string]: JsonWert } } {
  const daten: { [k: string]: JsonWert } = { anordnung: a, reiter };
  if (Object.keys(panels).length) daten.panels = panels as { [k: string]: JsonWert };
  return { v: LAYOUT_VERSION, daten };
}

// ── Vorschläge in einer Zeile (1.1, Klassisch bei 1280 × 720) ───────────────────────────────────────────────────────
// Die Leiste ohne Befehl („Passt zur Auswahl:“) bleibt eine Zeile in derselben Höhe wie die Befehlsleiste – sonst springt
// die 3D-Ansicht beim Befehlsstart. Was nicht passt, wandert hinter den Knopf „+N ▾“. Wie viele der Reihe nach passen:
// Breiten der Vorschläge in px, `frei` = Platz für sie (ohne Suche und Titel), `abstand` = Lücke, `mehr` = Breite des
// Knopfs. Alle passen ohne Knopf; sonst so viele, dass der Knopf noch daneben passt (mindestens 0).
export function vorschlaegePassend(breiten: readonly number[], frei: number, abstand: number, mehr: number): number {
  const summe = (n: number) => breiten.slice(0, n).reduce((a, b) => a + b, 0) + Math.max(0, n - 1) * abstand;
  if (summe(breiten.length) <= frei) return breiten.length;
  let n = breiten.length - 1;
  while (n > 0 && summe(n) + abstand + mehr > frei) n--;
  return n;
}
