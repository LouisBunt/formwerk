// Befehlsregister: jeder Befehl einmal beschrieben – Name (deutsch), Suchbegriffe (auch englisch, wie in
// Plasticity/Fusion), Gruppe (für Fern), Symbol, was er als Auswahl braucht. Die Ausführung meldet das jeweilige
// Werkzeug-Modul an (registrieren); Tasten stehen zentral in tasten.ts, die Skript-Hilfe für Terminal/MCP in skript.ts.
// F13 A2: Jeder Befehl ist ein Baustein (erzeugt etwas Neues: Grundkörper, Vorlagen) oder ein Werkzeug (arbeitet an der
// Auswahl), steht in einer Kategorie und sagt mit `kontext`, zu welcher Auswahl er in der Kontextleiste erscheint
// (befehle/kontext.ts). Die Leisten links und oben baut app/ui/leisten.ts daraus – ohne eigene Listen.

import type { SkriptHilfe } from "../fern/protokoll.ts";
import { ALLTAG } from "./alltag.ts";
import type { Ausfuehrung } from "./rahmen.ts";

// „erzeuger“ (Plan §1.3 Nr. 1, G1): Gehäuse, Eurorack, Drehknopf, Gridfinity, Magnet, Scharnier, Inlay …
// „konstruktion“ (F11 A2): Konstruktionsebenen, zwischen Kurven und Körper. Die Gruppe „druck“ gibt es seit F13 nicht
// mehr; die Leisten ordnen nach `kategorie`, `gruppe` bleibt für Fern (befehle.liste, F12).
// („druck“ steht nur noch im Typ, damit er dem Fern-Typ BefehlGruppe gleicht – kein Befehl nutzt es, F12 streicht es)
export type Gruppe = "kurven" | "konstruktion" | "koerper" | "flaechen" | "bearbeiten" | "transform" | "messen" | "druck" | "datei" | "ansicht" | "auswahl" | "erzeuger";

export const GRUPPEN: { id: Gruppe; name: string }[] = [
  { id: "kurven", name: "Kurven" },
  { id: "konstruktion", name: "Konstruktion" },
  { id: "koerper", name: "Körper" },
  { id: "flaechen", name: "Flächen" },
  { id: "bearbeiten", name: "Bearbeiten" },
  { id: "transform", name: "Transformieren" },
  { id: "messen", name: "Messen" },
  { id: "erzeuger", name: "Erzeuger" },
];

// ── F13 A2: Bausteine und Werkzeuge ────────────────────────────────────────────────────────────────────────
// `typ` heißt nicht `art`, weil BefehlBeschreibung.art im Fern-Protokoll schon belegt ist.
export type BefehlTyp = "baustein" | "werkzeug";
export type Kategorie =
  | "grundkoerper" | "vorlagen" // Bausteine
  | "zeichnen" | "konstruktion" | "formen" | "kanten" | "kombinieren" | "anordnen" | "verbinden" | "netz" | "messen" // Werkzeuge
  | "datei" | "bearbeiten" | "ansicht"; // nur Suche und Menü
export const KATEGORIEN: readonly { id: Kategorie; name: string; typ: BefehlTyp }[] = [
  { id: "grundkoerper", name: "Grundkörper", typ: "baustein" },
  { id: "vorlagen", name: "Vorlagen", typ: "baustein" },
  { id: "zeichnen", name: "Zeichnen", typ: "werkzeug" },
  { id: "konstruktion", name: "Konstruktion", typ: "werkzeug" },
  { id: "formen", name: "Formen", typ: "werkzeug" },
  { id: "kanten", name: "Kanten", typ: "werkzeug" },
  { id: "kombinieren", name: "Kombinieren", typ: "werkzeug" },
  { id: "anordnen", name: "Anordnen", typ: "werkzeug" },
  { id: "verbinden", name: "Verbinden", typ: "werkzeug" },
  { id: "netz", name: "Netz", typ: "werkzeug" },
  { id: "messen", name: "Messen", typ: "werkzeug" },
  { id: "datei", name: "Datei", typ: "werkzeug" },
  { id: "bearbeiten", name: "Bearbeiten", typ: "werkzeug" },
  { id: "ansicht", name: "Ansicht", typ: "werkzeug" },
];
// Lage der Auswahl, zu der ein Werkzeug in der Kontextleiste erscheint (befehle/kontext.ts auswahlLage):
// leer = nichts gewählt · koerper = genau ein Körper · mehrere = mindestens zwei Körper · eben/rund = ebene bzw. runde
// Fläche(n) · kante = Kante(n) · kurve = Kurve oder Region · netz = Netzkörper · erzeuger = ein Körper mit Erzeuger
export type KontextLage = "leer" | "koerper" | "mehrere" | "eben" | "rund" | "kante" | "kurve" | "netz" | "erzeuger";
export interface KontextRegel {
  rang: number; // kleiner = weiter vorn
  wenn?: KontextLage[]; // fehlt: aus `braucht` (koerper → koerper, flaeche → eben, kante → kante, kurve/region → kurve)
}

// Was ein Befehl vorab ausgewählt haben möchte – daraus entstehen die Vorschläge („Auswahl schlägt Werkzeug vor“)
export type Braucht = "koerper" | "flaeche" | "kante" | "kurve" | "region";

export interface Befehl {
  id: string;
  name: string;
  suchbegriffe: string[];
  gruppe: Gruppe;
  typ: BefehlTyp; // F13 A2
  kategorie: Kategorie; // F13 A2
  kontext?: KontextRegel; // F13 A2: in der Kontextleiste; fehlt = nur Suche und Menü
  symbol: string; // ein Zeichen/Glyph für Leiste und Suche
  alltag?: string; // F14: Name in Alltagssprache („Kanten weicher machen“, Anordnung Geführt); fehlt er, gilt `name` – befehle/alltag.ts
  beschreibung: string;
  braucht?: Braucht[];
  nichtInLeiste?: boolean; // nur über Suche/Tasten (Rückgängig, Kopieren …), nicht in der Werkzeugleiste
  leistenName?: string; // Anzeige in der schmalen Werkzeugleiste, z. B. mit weichem Trennstrich (\u00ad) in langen Wörtern
  ausfuehren?: Ausfuehrung; // fehlt = noch nicht gebaut (Suche zeigt „kommt bald“)
  direkt?: () => void; // Rahmen-Aktion ohne Befehlsablauf (Rückgängig, Neu …): bricht Laufendes ab, dann sofort
  // Intern (Gr2, z. B. Ziehen mit der Maus): nicht in Suche, Vorschlägen, „zuletzt“ und befehle.liste, nicht per Fern
  // startbar; nur die Oberfläche startet ihn (starten(id, { parameter }))
  intern?: boolean;
  // Für Terminal/MCP: Antwortfolge und Beispiele – oder fern: false mit der Fern-Methode, die stattdessen gilt
  skript?: SkriptHilfe;
  parameterSchema?: import("zod").z.ZodType;
}

const register = new Map<string, Befehl>();

export function befehlAnmelden(b: Befehl) {
  if (register.has(b.id)) throw new Error(`Befehl doppelt angemeldet: ${b.id}`);
  if (!b.typ || !KATEGORIEN.some((k) => k.id === b.kategorie)) throw new Error(`Befehl ${b.id}: typ und kategorie fehlen (F13 A2)`);
  if (KATEGORIEN.find((k) => k.id === b.kategorie)!.typ !== b.typ) throw new Error(`Befehl ${b.id}: Kategorie „${b.kategorie}“ passt nicht zu ${b.typ}`);
  if (b.alltag === undefined && ALLTAG[b.id]) b.alltag = ALLTAG[b.id];
  register.set(b.id, b);
}

export function ausfuehrungSetzen(id: string, f: Ausfuehrung) {
  const b = register.get(id);
  if (!b) throw new Error(`Unbekannter Befehl: ${id}`);
  b.ausfuehren = f;
}

export function direktSetzen(id: string, f: () => void) {
  const b = register.get(id);
  if (!b) throw new Error(`Unbekannter Befehl: ${id}`);
  b.direkt = f;
}

export function skriptSetzen(id: string, s: SkriptHilfe) {
  const b = register.get(id);
  if (!b) throw new Error(`Unbekannter Befehl: ${id}`);
  b.skript = s;
}

export const befehl = (id: string) => register.get(id);
// Ohne interne Befehle (Suche, Leiste, Vorschläge, befehle.liste); `mitIntern` für Prüfungen über alle
export const alleBefehle = (mitIntern = false) => [...register.values()].filter((b) => mitIntern || !b.intern);

// ── Suche ─────────────────────────────────────────────────────────────────
// Klein, ohne Umlaute/ß, ohne Satzzeichen: „Größe“ findet „groesse“, „grosse“ und „größe“
export function normal(s: string): string {
  return s
    .toLowerCase()
    .replaceAll("ä", "ae").replaceAll("ö", "oe").replaceAll("ü", "ue").replaceAll("ß", "ss")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const ohneUmlautE = (s: string) => s.replaceAll("ae", "a").replaceAll("oe", "o").replaceAll("ue", "u");

// Punkte: Wortanfang im Namen > Teilwort im Namen > Suchbegriff > Buchstabenfolge (Abkürzung wie „hz“)
function punkte(anfrage: string, b: Befehl): number {
  const q = normal(anfrage);
  if (!q) return 1;
  const name = normal(b.name);
  const begriffe = [...b.suchbegriffe, ...(b.alltag ? [b.alltag] : [])].map(normal);
  const varianten = [q, ohneUmlautE(q)];
  let best = 0;
  for (const v of varianten) {
    if (name === v) best = Math.max(best, 100);
    if (name.split(" ").some((w) => w.startsWith(v))) best = Math.max(best, 80 - name.length / 100);
    else if (name.includes(v)) best = Math.max(best, 60);
    for (const s of begriffe) {
      if (s === v) best = Math.max(best, 70);
      else if (s.split(" ").some((w) => w.startsWith(v))) best = Math.max(best, 50);
      else if (s.includes(v)) best = Math.max(best, 35);
    }
    if (best === 0 && v.length >= 2) {
      // Buchstaben in Reihenfolge, z. B. „hzi“ → „HochZIehen“
      let i = 0;
      for (const c of name) if (c === v[i]) i++;
      if (i === v.length) best = Math.max(best, 20 - (name.length - v.length) / 50);
    }
  }
  return best;
}

// Wortsuche (F14 §3.6): Eine Anfrage mit Leerzeichen („Loch für M3-Schraube“) wird Wort für Wort gewertet; die Wertung ist
// die Summe der besten Wortpunkte (Teil-Wörter am Bindestrich zählen einzeln, `normal` macht daraus Wörter), mindestens
// aber die der ganzen Anfrage. Füllwörter zählen nicht. Eine Anfrage ohne Leerzeichen bleibt wie sie war.
export const FUELLWOERTER: ReadonlySet<string> = new Set(["fuer", "ein", "eine", "einen", "mit", "der", "die", "das", "von", "zu", "machen", "moechte"]);
export function suchWoerter(anfrage: string): string[] {
  const q = normal(anfrage);
  return q.includes(" ") ? q.split(" ").filter((w) => w && !FUELLWOERTER.has(w)) : [];
}
function bewerten(anfrage: string, b: Befehl): number {
  const ganz = punkte(anfrage, b);
  const w = suchWoerter(anfrage);
  if (w.length === 0) return ganz;
  if (w.length === 1) return Math.max(ganz, punkte(w[0], b));
  const summe = w.reduce((a, x) => a + punkte(x, b), 0);
  return ganz >= 70 ? ganz + summe : Math.max(ganz, summe); // genau der Name bzw. Suchbegriff geht vor
}

export function suchen(anfrage: string, befehle: Befehl[] = alleBefehle(), zuletzt: string[] = []): Befehl[] {
  return befehle
    .filter((b) => !b.intern)
    .map((b) => {
      const p = bewerten(anfrage, b);
      const r = zuletzt.indexOf(b.id);
      const bonus = p > 0 && r >= 0 ? (zuletzt.length - r) * 0.5 : 0; // zuletzt benutzt leicht nach oben
      const gebaut = b.ausfuehren || b.direkt ? 1 : 0; // Fertiges vor „kommt bald“
      return { b, p: p + bonus + gebaut };
    })
    .filter((x) => x.p > 1 || !normal(anfrage))
    .sort((x, y) => y.p - x.p || x.b.name.localeCompare(y.b.name, "de"))
    .map((x) => x.b);
}

// Auswahl schlägt Werkzeug vor (Plasticity SelectionCommandManager)
export function vorschlaege(auswahl: Braucht[], befehle: Befehl[] = alleBefehle()): Befehl[] {
  if (auswahl.length === 0) return [];
  const arten = new Set(auswahl);
  return befehle.filter((b) => b.ausfuehren && !b.intern && b.braucht?.some((x) => arten.has(x)));
}
