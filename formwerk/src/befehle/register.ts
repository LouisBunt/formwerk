// Befehlsregister: jeder Befehl einmal beschrieben – Name (deutsch), Suchbegriffe (auch englisch, wie in
// Plasticity/Fusion), Gruppe (für Fern), Symbol, was er als Auswahl braucht. Die Ausführung meldet das jeweilige
// Werkzeug-Modul an (registrieren); Tasten stehen zentral in tasten.ts, die Skript-Hilfe für Terminal/MCP in skript.ts.
// Jeder Befehl ist ein Baustein (erzeugt etwas Neues: Grundkörper, Vorlagen) oder ein Werkzeug (arbeitet an der
// Auswahl), steht in einer Kategorie und sagt mit `kontext`, zu welcher Auswahl er in der Kontextleiste erscheint
// (befehle/kontext.ts). Die Leisten links und oben baut app/ui/leisten.ts daraus – ohne eigene Listen.

import { signal } from "@preact/signals";
import type { Anordnung } from "../app/ui/leisten.ts";
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { ALLTAG, ALLTAG_BESCHREIBUNG } from "./alltag.ts";
import type { Ausfuehrung } from "./rahmen.ts";
import { tr } from "../sprache/sprache.ts";

// „erzeuger“: Gehäuse, Eurorack, Drehknopf, Gridfinity, Magnet, Scharnier, Inlay …
// „konstruktion“: Konstruktionsebenen, zwischen Kurven und Körper. Die Gruppe „druck“ gibt es seit 0.8.6 nicht
// mehr; die Leisten ordnen nach `kategorie`, `gruppe` bleibt für Fern (befehle.liste).
// („druck“ steht nur noch im Typ, damit er dem Fern-Typ BefehlGruppe gleicht – kein Befehl nutzt es)
export type Gruppe = "kurven" | "konstruktion" | "koerper" | "flaechen" | "bearbeiten" | "transform" | "messen" | "druck" | "datei" | "ansicht" | "auswahl" | "erzeuger";

export const GRUPPEN: { id: Gruppe; name: string }[] = [
  { id: "kurven", name: tr("Kurven") },
  { id: "konstruktion", name: tr("Konstruktion") },
  { id: "koerper", name: tr("Körper") },
  { id: "flaechen", name: tr("Flächen") },
  { id: "bearbeiten", name: tr("Bearbeiten") },
  { id: "transform", name: tr("Transformieren") },
  { id: "messen", name: tr("Messen") },
  { id: "erzeuger", name: tr("Erzeuger") },
];

// ── Bausteine und Werkzeuge ────────────────────────────────────────────────────────────────────────────────
// `typ` heißt nicht `art`, weil BefehlBeschreibung.art im Fern-Protokoll schon belegt ist.
export type BefehlTyp = "baustein" | "werkzeug";
export type Kategorie =
  | "grundkoerper" | "vorlagen" // Bausteine
  | "zeichnen" | "konstruktion" | "formen" | "kanten" | "kombinieren" | "anordnen" | "verbinden" | "netz" | "messen" // Werkzeuge
  | "datei" | "bearbeiten" | "ansicht"; // nur Suche und Menü
export const KATEGORIEN: readonly { id: Kategorie; name: string; typ: BefehlTyp }[] = [
  { id: "grundkoerper", name: tr("Grundkörper"), typ: "baustein" },
  { id: "vorlagen", name: tr("Vorlagen"), typ: "baustein" },
  { id: "zeichnen", name: tr("Zeichnen"), typ: "werkzeug" },
  { id: "konstruktion", name: tr("Konstruktion"), typ: "werkzeug" },
  { id: "formen", name: tr("Formen"), typ: "werkzeug" },
  { id: "kanten", name: tr("Kanten"), typ: "werkzeug" },
  { id: "kombinieren", name: tr("Kombinieren"), typ: "werkzeug" },
  { id: "anordnen", name: tr("Anordnen"), typ: "werkzeug" },
  { id: "verbinden", name: tr("Verbinden"), typ: "werkzeug" },
  { id: "netz", name: tr("Netz"), typ: "werkzeug" },
  { id: "messen", name: tr("Messen"), typ: "werkzeug" },
  { id: "datei", name: tr("Datei"), typ: "werkzeug" },
  { id: "bearbeiten", name: tr("Bearbeiten"), typ: "werkzeug" },
  { id: "ansicht", name: tr("Ansicht"), typ: "werkzeug" },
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
  typ: BefehlTyp;
  kategorie: Kategorie;
  kontext?: KontextRegel; // in der Kontextleiste; fehlt = nur Suche und Menü
  symbol: string; // ein Zeichen/Glyph für Leiste und Suche
  alltag?: string; // Name in Alltagssprache („Kanten weicher machen“, Anordnung Geführt); fehlt er, gilt `name` – befehle/alltag.ts
  beschreibung: string; // Wortlaut der Werkstatt (auch Werkbank, Klassisch, Terminal und KI)
  beschreibungAlltag?: string; // dieselbe Beschreibung für „Geführt“, wo die obige ein Fachwort trägt – befehle/alltag.ts
  braucht?: Braucht[];
  nichtInLeiste?: boolean; // nur über Suche/Tasten (Rückgängig, Kopieren …), nicht in der Werkzeugleiste
  // Nur in diesen Anordnungen steht der Befehl in Leisten, Werkzeuglisten und Kontextvorschlägen (Band, Werkzeugleiste,
  // „Was möchtest du tun?“, Kontextmenü, Vorschläge der Suche); die Suche selbst stellt ihn in anderen Anordnungen hinter alle
  // übrigen Treffer, Menü und Fern bleiben unberührt. Fehlt das Feld, steht er in allen.
  nurAnordnung?: readonly Anordnung[];
  leistenName?: string; // Anzeige in der schmalen Werkzeugleiste, z. B. mit weichem Trennstrich (\u00ad) in langen Wörtern
  ausfuehren?: Ausfuehrung; // fehlt = noch nicht gebaut (Suche zeigt „kommt bald“)
  direkt?: () => void; // Rahmen-Aktion ohne Befehlsablauf (Rückgängig, Neu …): bricht Laufendes ab, dann sofort
  // Intern (z. B. Ziehen mit der Maus): nicht in Suche, Vorschlägen, „zuletzt“ und befehle.liste, nicht per Fern
  // startbar; nur die Oberfläche startet ihn (starten(id, { parameter }))
  intern?: boolean;
  // Für Terminal/MCP: Antwortfolge und Beispiele – oder fern: false mit der Fern-Methode, die stattdessen gilt
  skript?: SkriptHilfe;
  parameterSchema?: import("zod").z.ZodType;
}

// Beschreibung, wie die Anordnung sie zeigt: „Geführt“ in Alltagssprache, die übrigen im Wortlaut des Katalogs
export const beschreibungIn = (b: Pick<Befehl, "beschreibung" | "beschreibungAlltag">, a?: Anordnung): string => (a === "gefuehrt" && b.beschreibungAlltag) || b.beschreibung;

// Steht der Befehl in dieser Anordnung in Leisten, Listen und Kontextvorschlägen? Ohne Angabe der Anordnung wird nicht gewählt.
export const inAnordnung = (b: Pick<Befehl, "nurAnordnung">, a?: Anordnung): boolean => a === undefined || !b.nurAnordnung || b.nurAnordnung.includes(a);

const register = new Map<string, Befehl>();
// Zählt jede An- und Abmeldung: wer befehl()/alleBefehle() beim Zeichnen oder in einem computed liest, rechnet neu,
// wenn ein Plugin später lädt, nachlädt oder entladen wird (Leisten, Reiter, Seiten, Tastenbelegung)
export const befehleStand = signal(0);

export function befehlAnmelden(b: Befehl) {
  if (register.has(b.id)) throw new Error(tr`Befehl doppelt angemeldet: ${b.id}`);
  if (!b.typ || !KATEGORIEN.some((k) => k.id === b.kategorie)) throw new Error(tr`Befehl ${b.id}: typ und kategorie fehlen`);
  if (KATEGORIEN.find((k) => k.id === b.kategorie)!.typ !== b.typ) throw new Error(tr`Befehl ${b.id}: Kategorie „${b.kategorie}“ passt nicht zu ${b.typ}`);
  if (b.alltag === undefined && ALLTAG[b.id]) b.alltag = ALLTAG[b.id];
  if (b.beschreibungAlltag === undefined && ALLTAG_BESCHREIBUNG[b.id]) b.beschreibungAlltag = ALLTAG_BESCHREIBUNG[b.id];
  register.set(b.id, b);
  befehleStand.value++;
}
// Für Plugins (plugins/anmeldung.ts): der Befehl verschwindet aus Suche, Leiste und Fern
export function befehlAbmelden(id: string): void {
  if (register.delete(id)) befehleStand.value++;
}

export function ausfuehrungSetzen(id: string, f: Ausfuehrung) {
  const b = register.get(id);
  if (!b) throw new Error(tr`Unbekannter Befehl: ${id}`);
  b.ausfuehren = f;
}

export function direktSetzen(id: string, f: () => void) {
  const b = register.get(id);
  if (!b) throw new Error(tr`Unbekannter Befehl: ${id}`);
  b.direkt = f;
}

export function skriptSetzen(id: string, s: SkriptHilfe) {
  const b = register.get(id);
  if (!b) throw new Error(tr`Unbekannter Befehl: ${id}`);
  b.skript = s;
}

export const befehl = (id: string) => (void befehleStand.value, register.get(id));
// Ohne interne Befehle (Suche, Leiste, Vorschläge, befehle.liste); `mitIntern` für Prüfungen über alle
export const alleBefehle = (mitIntern = false) => (void befehleStand.value, [...register.values()].filter((b) => mitIntern || !b.intern));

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

// Ersatzwörter: deutsche Wörter, die man statt des Befehlsnamens sagt („vereinigen“ für Vereinen, „bohren“ für
// Bohrung/Loch). Je Zeile: Wortstämme der Anfrage (normal() geschrieben: ae/oe/ue, klein) → Wörter, nach denen
// zusätzlich gesucht wird. Ein Stamm trifft, wenn das Wort so beginnt („vereinigen“, „vereinigt“) oder – ab vier
// Buchstaben – die Anfrage der Anfang des Stamms ist („vereinig“). Treffer über ein Ersatzwort zählen weniger als
// direkte (ERSATZ_GEWICHT: unter Namen und Suchbegriffen, die das getippte Wort selbst trifft) – ein Befehl, der unter dem getippten Wort schon vorn steht, bleibt vorn.
// „durchbohren“ fehlt mit Absicht: dieses Wort tippt die Übungskarte „Loch“ und soll nur das runde Loch finden.
export const ERSATZWOERTER: readonly (readonly [readonly string[], readonly string[]])[] = Object.freeze([
  [["vereinig", "verbind", "zusammenfueg", "verschmelz", "fusionier", "addier", "verknuepf", "union", "unite"], ["vereinen", "union"]],
  [["subtrahier", "abzieh", "abzug", "wegnehm", "heraus", "differenz", "ausschneid", "wegschneid"], ["abziehen", "subtract"]],
  [["verschneid", "schnittmenge", "durchschnitt"], ["schneiden", "intersect"]],
  [["bohr", "bohrloch", "loch", "loecher", "durchgangsloch"], ["bohrung", "loch"]],
  [["runden", "verrund", "abrund", "rundung", "kantenradius"], ["rundung", "fillet"]],
  [["fasen", "anfas", "abschraeg", "kantenbruch"], ["fase", "chamfer"]],
  [["aushoehl", "ausschal", "wandstaerke", "hohlkoerper"], ["schale", "shell"]],
  [["bewegen", "versetz", "verschieb"], ["verschieben", "move"]],
  [["rotier", "kippen"], ["drehen", "rotate"]],
  [["vervielfaeltig", "kopier", "wiederhol"], ["muster", "pattern"]],
  [["vergroesser", "verkleiner", "streck", "stauch"], ["skalieren", "scale"]],
]);
const ERSATZ_GEWICHT = 0.45; // Name über Ersatzwort ≈ 45, Suchbegriff ≈ 31 – unter jedem direkten Treffer außer der Buchstabenfolge
export function ersatzwoerter(anfrage: string): string[] {
  const w = normal(anfrage);
  if (!w || w.includes(" ")) return []; // ganze Sätze werden Wort für Wort gewertet (bewerten → punkte je Wort)
  const aus = new Set<string>();
  for (const [staemme, ersatz] of ERSATZWOERTER)
    if (staemme.some((s) => w.startsWith(s) || (w.length >= 4 && s.startsWith(w)))) for (const e of ersatz) if (e !== w) aus.add(e);
  return [...aus];
}

function punkte(anfrage: string, b: Befehl): number {
  const direkt = punkteDirekt(anfrage, b);
  let best = direkt;
  for (const e of ersatzwoerter(anfrage)) best = Math.max(best, ERSATZ_GEWICHT * punkteDirekt(e, b));
  return best;
}

// Punkte: Wortanfang im Namen > Teilwort im Namen > Suchbegriff > Buchstabenfolge (Abkürzung wie „hz“)
function punkteDirekt(anfrage: string, b: Befehl): number {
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

// Wortsuche: Eine Anfrage mit Leerzeichen („Loch für M3-Schraube“) wird Wort für Wort gewertet; die Wertung ist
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

// Mit `anordnung` stehen Befehle, die nur in anderen Anordnungen gelten (Befehl.nurAnordnung), hinter allen übrigen Treffern:
// sie bleiben findbar, verdrängen aber nichts, was dort gewohnt ist.
export function suchen(anfrage: string, befehle: Befehl[] = alleBefehle(), zuletzt: string[] = [], anordnung?: Anordnung): Befehl[] {
  return befehle
    .filter((b) => !b.intern)
    .map((b) => {
      const p = bewerten(anfrage, b);
      const r = zuletzt.indexOf(b.id);
      const bonus = p > 0 && r >= 0 ? (zuletzt.length - r) * 0.5 : 0; // zuletzt benutzt leicht nach oben
      const gebaut = b.ausfuehren || b.direkt ? 1 : 0; // Fertiges vor „kommt bald“
      return { b, p: p + bonus + gebaut, hinten: !inAnordnung(b, anordnung) };
    })
    .filter((x) => x.p > 1 || !normal(anfrage))
    .sort((x, y) => Number(x.hinten) - Number(y.hinten) || y.p - x.p || x.b.name.localeCompare(y.b.name, "de"))
    .map((x) => x.b);
}

// Auswahl schlägt Werkzeug vor (Plasticity SelectionCommandManager)
// Mit `anordnung` entfallen Befehle, die dort nicht gelten (Befehl.nurAnordnung).
export function vorschlaege(auswahl: Braucht[], befehle: Befehl[] = alleBefehle(), anordnung?: Anordnung): Befehl[] {
  if (auswahl.length === 0) return [];
  const arten = new Set(auswahl);
  return befehle.filter((b) => b.ausfuehren && !b.intern && inAnordnung(b, anordnung) && b.braucht?.some((x) => arten.has(x)));
}
