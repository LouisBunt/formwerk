// Regler-Panel: die rechte Spalte des laufenden Befehls – Felder mit ort:"seite" nach Abschnitten,
// Gruppen mit ort:"seite", Ablehnung und die vollständige Zusatzinfo. Eine eigene Komponente, damit sie später ein
// andockbares Panel wird; Farben nur über Tokens (app2.css). Dazu die Bedienelemente, die Befehlsleiste und
// Panel teilen: Optionen und Gruppen (Chips, Ausklappliste) und die Feldarten des Rahmens (zahl, text, regler, schalter,
// datei) – nur Zahlenfelder und das erste Textfeld der Leiste baut Kopf.tsx selbst (Enter schickt „werte“/„text“).
//
// Antworten ohne Enter (Zusage des Rahmens, rahmen.ts FeldArt): Felder der Seite antworten mit { art: "feld" } –
// Zahl, Text und Datei beim Übernehmen (Enter, Tab, Fokus weg), Regler bei jeder Bewegung, Schalter beim Umschalten.
// Die Frage endet damit, der Befehl rechnet und fragt neu. Was in dieser Lücke („rechnet …“) kommt – Regler
// weitergezogen, nächstes Feld übernommen, Klick auf eine Option, OK –, wartet hier und geht mit der nächsten Frage
// hinaus: je Feld bzw. Gruppe nur der neueste Wert („neueste gewinnt“), eine Antwort je Frage.
// Der Stand gehört dem Befehlslauf; ferngesteuert schickt die Oberfläche nichts (nur der Client antwortet).
//
// Tasten im Panel – das Panel selbst, nicht tastatur.ts: Enter übernimmt das Feld, ohne Änderung ist es OK
// wie in der Leiste; Tab/⇧Tab übernehmen und springen zum nächsten/vorigen Feld; Esc verwirft Getipptes, ohne
// Getipptes bricht es den Befehl ab (tastatur.ts); ↑/↓ ändern Zahlen mit `schritt` (⇧ ×10). Alle anderen Tasten
// gehören dem Feld: tastatur.ts lässt Eingabefelder außerhalb der Zahlenfelder der Leiste in Ruhe – „gross“ tippen
// startet nichts und schaltet keine Gruppe, Ziffern landen nicht im ersten Zahlenfeld der Leiste.

import { signal } from "@preact/signals";
import { Fragment } from "preact";
import { useEffect } from "preact/hooks";
import {
  aktiv,
  type Anforderung,
  anforderung,
  type Antwort,
  antworten,
  erweitertTeilen,
  type Feld,
  feldArt,
  feldId,
  feldSchluessel,
  type FeldWert,
  infoZeilen,
  leistenText,
  type WahlGruppe,
  type WahlOption,
  kommaHinweis,
  zahlLesen,
} from "../../befehle/rahmen.ts";
import { befehl, befehlAnmelden, type Befehl } from "../../befehle/register.ts";
import { normieren, tasteName, tastenFuer } from "../../befehle/tasten.ts";
import { EINKLAPPBAR } from "../../befehle/zugaben.ts";
import { belegung, einstellen, einstellungen } from "../../zustand/einstellungen.ts";
import { testmodus } from "../../diagnose/testschnittstelle.ts";
import { plattform } from "../../plattform.ts";
import { bestaetigen, offeneListe } from "../tastatur.ts";
import { anordnungAktiv } from "./anordnung.ts";
import { formelTextFuerBindung } from "../../parameter/parameter.ts";
import { komma, tr } from "../../sprache/sprache.ts";

// ── Anzeige ────────────────────────────────────────────────────────────────────────────────────────────

// Zahl wie getippt: deutsches Komma, höchstens 6 Nachkommastellen (keine 0,30000000000000004)
export const zahlText = (v: number) => komma(String(Math.round(v * 1e6) / 1e6));
const wertText = (w: FeldWert) => (typeof w === "number" ? zahlText(w) : String(w));

// Was ein Feld ohne Eingabe zeigt
export function feldAnzeige(x: Feld): string {
  const art = feldArt(x);
  if (art === "zahl" || art === "regler") return x.wert !== undefined ? zahlText(x.wert) : "";
  if (art === "schalter") return x.an ? tr("an") : tr("aus");
  return x.text ?? "";
}

// Tooltip: Bereich, Schritt und Startwert
export function bereichText(x: Feld): string | undefined {
  const e = x.einheit ? ` ${x.einheit}` : "";
  const teile: string[] = [];
  if (x.min !== undefined && x.max !== undefined) teile.push(tr`${zahlText(x.min)} bis ${zahlText(x.max)}${e}`);
  else if (x.min !== undefined) teile.push(`ab ${zahlText(x.min)}${e}`);
  else if (x.max !== undefined) teile.push(tr`bis ${zahlText(x.max)}${e}`);
  if (x.schritt) teile.push(tr`Schritt ${zahlText(x.schritt)} (↑/↓, ⇧ ×10)`);
  if (x.endungen?.length) teile.push(x.endungen.join(", "));
  if (x.startwert !== undefined) teile.push(tr`Startwert ${zahlText(x.startwert)}${e}`);
  return teile.length ? teile.join(" · ") : undefined;
}

// Taste für <kbd>: Buchstaben groß, benannte Tasten ausgeschrieben („Rücktaste“, nicht „RÜCKTASTE“),
// Umschalt als ⇧ (wie in der Befehlssuche). Eine Taste, die sich nicht normieren lässt („+“, „Strg++“), steht
// roh da: sie geht ohnehin nicht (optionsTasten warnt), die Leiste darf daran aber nicht zerbrechen.
export function tasteAnzeige(taste: string): string {
  let norm: string;
  try {
    norm = normieren(taste);
  } catch {
    return taste.trim();
  }
  const teile = norm.split("+");
  const haupt = teile.pop()!;
  const name = haupt === "Escape" ? tr("Esc") : haupt.length === 1 ? haupt.toUpperCase() : tasteName(haupt);
  return [...teile.map((m) => (m === "Umschalt" ? "⇧" : `${tasteName(m)}+`)), name].join("");
}

// Alle Tasten der Befehlssuche aus der wirksamen Belegung, schon für die Anzeige – so liest sie auch der Tooltip der
// Suchknöpfe; in „Geführt“ fehlt die Leertaste, dort steht nur Strg+K
export const sucheTasten = (): string[] => tastenFuer(belegung.value, "befehle.suchen").map(tasteAnzeige);
// Die Taste, die Hinweise nennen („Leertaste“, in „Geführt“ „Strg+K“); leer, wenn die Suche keine Taste hat
export const sucheTaste = (): string => sucheTasten()[0] ?? "";

// ── Abschnitte ─────────────────────────────────────────────────────────────────────────────────────────

export interface Abschnitt {
  name: string | null; // null = ohne Überschrift (steht oben)
  felder: Feld[];
  gruppen: WahlGruppe[];
}

// Gruppen können (additiv, falls der Rahmen es anbietet) auch einen Abschnitt nennen
const abschnittVon = (x: { abschnitt?: string }) => x.abschnitt?.trim() || null;

// Felder und Gruppen der Seite nach Abschnitt: ohne Abschnitt zuerst, dann in der Reihenfolge des ersten Auftretens;
// je Abschnitt erst die Felder, dann die Gruppen
export function abschnitte(f: Pick<Anforderung, "felder" | "gruppen">): Abschnitt[] {
  const ohne: Abschnitt = { name: null, felder: [], gruppen: [] };
  const benannt: Abschnitt[] = [];
  const holen = (name: string | null) => {
    if (name === null) return ohne;
    let t = benannt.find((x) => x.name === name);
    if (!t) benannt.push((t = { name, felder: [], gruppen: [] }));
    return t;
  };
  for (const x of f.felder) if (x.ort === "seite") holen(abschnittVon(x)).felder.push(x);
  for (const g of f.gruppen ?? []) if (g.ort === "seite") holen(abschnittVon(g as WahlGruppe & { abschnitt?: string })).gruppen.push(g);
  return [ohne, ...benannt].filter((t) => t.felder.length > 0 || t.gruppen.length > 0);
}

// „Passung“ und „Zugaben“ sind eingeklappt (die Werte nennt die Info), aufgeklappt bleibt gemerkt
export const istEingeklappt = (name: string | null): boolean => name !== null && EINKLAPPBAR.includes(name) && !einstellungen.value.abschnitteOffen.includes(name);
export function abschnittUmschalten(name: string): void {
  const offen = einstellungen.peek().abschnitteOffen;
  einstellen("abschnitteOffen", offen.includes(name) ? offen.filter((x) => x !== name) : [...offen, name]);
}

// Hat die Frage etwas für die rechte Spalte?
export const hatPanel = (f: Pick<Anforderung, "felder" | "gruppen"> | null) => !!f && (f.felder.some((x) => x.ort === "seite") || !!f.gruppen?.some((g) => g.ort === "seite"));

// ── Antworten ohne Enter: Stand je Befehlslauf ──────────────────────────────────────────────────────────────

export type Ziel =
  | { art: "feld"; feld: string; wert: FeldWert; formel?: string }
  // Erstes Textfeld der Leiste: Enter (geht immer hinaus – unverändert macht der Rahmen „fertig“ daraus) bzw. Übernehmen
  // beim Verlassen (nur geändert)
  | { art: "text"; feld: string; text: string; enter: boolean }
  | { art: "wahl"; gruppe: string; wert: string }
  | { art: "option"; wert: string; nr: number }; // Option aus `wahl` (ohne Gruppe): jeder Klick zählt

export interface PanelStand {
  readonly entwuerfe: ReadonlyMap<string, string>; // Feld-Id → getippt, noch nicht übernommen
  readonly falsch: ReadonlyMap<string, string>; // Feld-Id → Grund (keine Zahl, vom Rahmen abgewiesen)
  readonly ausstehend: ReadonlyMap<string, Ziel>; // „feld:id“, „text:id“, „wahl:gruppe“, „option:nr“ → wartet auf die nächste Frage
  readonly gesendet: ReadonlyMap<string, FeldWert>; // Feld-Id → beantwortet; gilt, bis die nächste Frage ihn zeigt
  readonly nachher: boolean; // OK kam, während der Befehl rechnete: nach den ausstehenden Antworten bestätigen
}
type Veraenderbar = { entwuerfe: Map<string, string>; falsch: Map<string, string>; ausstehend: Map<string, Ziel>; gesendet: Map<string, FeldWert>; nachher: boolean };

const LEER: PanelStand = { entwuerfe: new Map(), falsch: new Map(), ausstehend: new Map(), gesendet: new Map(), nachher: false };
export const panelStand = signal<PanelStand>(LEER);

function aendern(f: (s: Veraenderbar) => void) {
  const s = panelStand.peek();
  const neu: Veraenderbar = { entwuerfe: new Map(s.entwuerfe), falsch: new Map(s.falsch), ausstehend: new Map(s.ausstehend), gesendet: new Map(s.gesendet), nachher: s.nachher };
  f(neu);
  panelStand.value = neu;
}

let optionNr = 0;
const zielSchluessel = (z: Ziel) => (z.art === "feld" || z.art === "text" ? `${z.art}:${z.feld}` : z.art === "wahl" ? `wahl:${z.gruppe}` : `option:${z.nr}`);
const zielAntwort = (z: Ziel): Antwort =>
  z.art === "feld"
    ? { art: "feld", feld: z.feld, wert: z.wert, ...(z.formel && { formel: z.formel }) }
    : z.art === "text"
      ? { art: "text", text: z.text }
      : z.art === "wahl"
        ? { art: "wahl", gruppe: z.gruppe, wert: z.wert }
        : { art: "wahl", wert: z.wert };
// Feld-Id und Wert, die ein Ziel im Feld zeigt (Feld- und Text-Antworten)
const zielFeld = (z: Ziel): [string, FeldWert] | null => (z.art === "feld" ? [z.feld, z.wert] : z.art === "text" ? [z.feld, z.text] : null);

const fernLauf = () => aktiv.peek()?.quelle === "fern" || anforderung.peek()?.quelle === "fern";
const gleich = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

// Zeigt das Feld diesen Wert schon? (dann ist keine Antwort nötig)
function feldHat(x: Feld, wert: FeldWert): boolean {
  const art = feldArt(x);
  if (art === "zahl" || art === "regler") return typeof wert === "number" && x.wert !== undefined && gleich(x.wert, wert);
  if (art === "schalter") return wert === !!x.an;
  return wert === (x.text ?? "");
}

// Passt ein Ziel noch zur Frage? weg = Feld/Gruppe/Option gibt es nicht (mehr), gleich = steht schon so da
function zielPruefen(f: Anforderung, z: Ziel): "senden" | "gleich" | "weg" {
  if (z.art === "feld") {
    const x = f.felder.find((y) => feldId(y) === z.feld);
    return !x ? "weg" : feldHat(x, z.wert) && (x.formel ?? undefined) === (z.formel ?? undefined) ? "gleich" : "senden";
  }
  if (z.art === "text") {
    const t = leistenText(f);
    if (!t || feldId(t) !== z.feld) return "weg";
    return !z.enter && z.text === (t.text ?? "") ? "gleich" : "senden";
  }
  if (z.art === "wahl") {
    const g = f.gruppen?.find((y) => y.id === z.gruppe);
    if (!g || !g.optionen.some((o) => o.wert === z.wert)) return "weg";
    return g.optionen.find((o) => o.an)?.wert === z.wert ? "gleich" : "senden";
  }
  return f.wahl?.some((o) => o.wert === z.wert) ? "senden" : "weg";
}

// Eine Antwort jetzt schicken: true = beim Befehl angekommen (die Frage ist zu)
function jetztSenden(z: Ziel): boolean {
  const fw = zielFeld(z);
  aendern((s) => {
    s.ausstehend.delete(zielSchluessel(z));
    if (fw) {
      s.entwuerfe.delete(fw[0]);
      s.falsch.delete(fw[0]);
      s.gesendet.set(fw[0], fw[1]); // vor antworten(): „rechnet …“ zeigt schon den neuen Wert
    }
  });
  if (antworten(zielAntwort(z))) return true;
  // Vom Rahmen abgewiesen (min/max, Art): die Frage zeigt den Grund, das Feld behält den Wert rot zum Ändern
  if (fw)
    aendern((s) => {
      s.gesendet.delete(fw[0]);
      s.entwuerfe.set(fw[0], wertText(fw[1]));
      s.falsch.set(fw[0], anforderung.peek()?.abgelehnt?.grund ?? tr("passt nicht"));
    });
  return false;
}

// Antwort aus Panel, Leiste (Regler, Schalter, Datei, Optionen) oder Ausklappliste: steht eine Frage, sofort – sonst
// (der Befehl rechnet) vormerken, je Feld bzw. Gruppe nur das Neueste
export function zielSenden(z: Ziel): "gesendet" | "wartet" | "gleich" | "abgewiesen" {
  if (!aktiv.peek() || fernLauf()) return "abgewiesen";
  const f = anforderung.peek();
  const fw = zielFeld(z);
  if (!f) {
    aendern((s) => {
      const k = zielSchluessel(z);
      s.ausstehend.delete(k); // ans Ende: Reihenfolge der letzten Änderung
      s.ausstehend.set(k, z);
      if (fw) {
        s.entwuerfe.delete(fw[0]);
        s.falsch.delete(fw[0]);
      }
    });
    return "wartet";
  }
  const p = zielPruefen(f, z);
  if (p !== "senden") {
    aendern((s) => {
      s.ausstehend.delete(zielSchluessel(z));
      if (fw) {
        s.entwuerfe.delete(fw[0]);
        s.falsch.delete(fw[0]);
      }
    });
    return "gleich";
  }
  return jetztSenden(z) ? "gesendet" : "abgewiesen";
}

export const feldSenden = (x: Feld, wert: FeldWert, formel?: string) => zielSenden({ art: "feld", feld: feldId(x), wert, ...(formel && { formel }) });
export const wahlSenden = (wert: string, gruppe?: string) => zielSenden(gruppe !== undefined ? { art: "wahl", gruppe, wert } : { art: "option", wert, nr: ++optionNr });

// Ein Feld der Frage ist rot (keine Zahl, vom Rahmen abgewiesen)? Dann wartet OK, bis es geändert oder mit Esc
// verworfen ist – sonst endete der Befehl still mit dem alten Wert. Liefert die Feld-Id.
export function feldFehler(f: Pick<Anforderung, "felder"> | null): string | null {
  const s = panelStand.peek();
  if (!f || s.falsch.size === 0) return null;
  return f.felder.map(feldId).find((id) => s.falsch.has(id)) ?? null;
}
function fehlerZeigen(id: string) {
  if (typeof document === "undefined") return;
  const q = id.replace(/["\\]/g, "\\$&"); // Wert im Attribut-Selektor in Anführungszeichen
  // beim Regler die Zahl neben dem Schieber (dort steht das Rote), sonst das Feld selbst
  (document.querySelector<HTMLInputElement>(`[data-testid="feldzahl-${q}"]`) ?? document.querySelector<HTMLInputElement>(`[data-testid="feld-${q}"]`))?.focus();
}

// OK (Knopf, Enter ohne Änderung): sofort, wenn eine Frage steht und nichts mehr wartet – sonst nach den
// ausstehenden Antworten (sonst ginge ein OK verloren, das kurz nach dem Übernehmen eines Feldes kommt). Nicht bei
// einem roten Feld: dann springt der Fokus dorthin.
export function okDruecken() {
  const fehler = feldFehler(anforderung.peek() ?? letzteFrage.peek());
  if (fehler !== null) return void fehlerZeigen(fehler);
  if (anforderung.peek() && panelStand.peek().ausstehend.size === 0) return void bestaetigen();
  if (aktiv.peek() && !fernLauf()) aendern((s) => void (s.nachher = true));
}

export function entwurfSetzen(id: string, text: string) {
  aendern((s) => {
    s.entwuerfe.set(id, text);
    s.falsch.delete(id);
  });
}

export function entwurfVerwerfen(id: string) {
  aendern((s) => {
    s.entwuerfe.delete(id);
    s.falsch.delete(id);
  });
}

// Getipptes übernehmen (Enter, Tab, Fokus weg). „gleich“ = nichts getippt bzw. unverändert, „falsch“ = keine Zahl
// (bleibt rot stehen), sonst wie zielSenden. Leer gilt `leer`; ohne `leer` zurück zum angezeigten Wert.
export function uebernehmen(x: Feld): "gesendet" | "wartet" | "gleich" | "abgewiesen" | "falsch" {
  const id = feldId(x);
  const text = panelStand.peek().entwuerfe.get(id);
  if (text === undefined) return "gleich";
  const art = feldArt(x);
  let wert: FeldWert;
  let formel: string | undefined;
  if (art === "zahl" || art === "regler") {
    if (!text.trim()) {
      if (x.leer === undefined) {
        entwurfVerwerfen(id);
        return "gleich";
      }
      wert = x.leer;
    } else {
      const v = zahlLesen(text);
      if (v === null) {
        aendern((s) => void s.falsch.set(id, tr`„${text.trim()}“ ist keine Zahl`));
        return "falsch";
      }
      wert = v;
      formel = formelTextFuerBindung(text);
    }
  } else if (art === "schalter") return "gleich"; // Schalter tippt man nicht
  else wert = text;
  return feldSenden(x, wert, formel);
}

// Erstes Textfeld der Leiste: Enter schickt den Text immer als „text“ (unverändert macht der Rahmen „fertig“ daraus,
// Gleichheitsregel), Verlassen (Tab, Fokus weg) nur, wenn er geändert ist – wie die Felder des Panels
export function textUebernehmen(x: Feld, enter: boolean): "gesendet" | "wartet" | "gleich" | "abgewiesen" {
  const id = feldId(x);
  const s = panelStand.peek();
  const entwurf = s.entwuerfe.get(id);
  if (!enter && entwurf === undefined) return "gleich";
  const steht = stehenderWert(s, x);
  return zielSenden({ art: "text", feld: id, text: entwurf ?? (typeof steht === "string" ? steht : ""), enter });
}

// ↑/↓: um `schritt` (⇧ ×10), auf 6 Stellen gerundet, in min/max
export function schrittWert(x: Pick<Feld, "min" | "max" | "schritt">, basis: number, richtung: 1 | -1, faktor = 1): number {
  let v = Math.round((basis + richtung * (x.schritt ?? 1) * faktor) * 1e6) / 1e6;
  if (x.min !== undefined) v = Math.max(x.min, v);
  if (x.max !== undefined) v = Math.min(x.max, v);
  return v;
}

// Wert, den das Feld gerade zeigt (ohne Getipptes): vorgemerkt, gesendet, sonst der des Befehls
export function stehenderWert(s: PanelStand, x: Feld): FeldWert | undefined {
  const id = feldId(x);
  const z = s.ausstehend.get(`feld:${id}`) ?? s.ausstehend.get(`text:${id}`);
  if (z?.art === "feld") return z.wert;
  if (z?.art === "text") return z.text;
  if (s.gesendet.has(id)) return s.gesendet.get(id);
  const art = feldArt(x);
  return art === "zahl" || art === "regler" ? x.wert : art === "schalter" ? !!x.an : x.text;
}

// Neue Frage: was beantwortet war, zeigt jetzt der Befehl. Eine andere Frage (anderer Feldschlüssel: Hinweis, Felder,
// Gruppenwahl – rahmen.ts feldSchluessel) räumt Getipptes und rote Felder: dieselbe Feld-Id kann dort etwas anderes
// meinen. Dieselbe Frage (Ablehnung, neuer Wert aus der Maus oder vom Befehl) lässt Getipptes stehen.
// Dann die nächste vorgemerkte Antwort (eine je Frage) bzw. das vorgemerkte OK – in einer Mikroaufgabe, nicht mitten
// im Signal-Effekt, der die Frage gerade meldet.
let frageSchluessel = "";
function frageKam(f: Anforderung) {
  const s = panelStand.peek();
  const schluessel = feldSchluessel(f);
  const andere = schluessel !== frageSchluessel;
  frageSchluessel = schluessel;
  if (s.gesendet.size || (andere && (s.entwuerfe.size || s.falsch.size)))
    aendern((x) => {
      x.gesendet.clear();
      if (andere) {
        x.entwuerfe.clear();
        x.falsch.clear();
      }
    });
  if (s.ausstehend.size || s.nachher) queueMicrotask(() => nachreichen(f));
}

function nachreichen(f: Anforderung) {
  if (anforderung.peek() !== f || fernLauf()) return; // inzwischen beantwortet oder anders
  let abgewiesen = false;
  for (const [k, z] of panelStand.peek().ausstehend) {
    const p = zielPruefen(f, z);
    if (p !== "senden") {
      aendern((s) => void s.ausstehend.delete(k));
      continue;
    }
    if (jetztSenden(z)) return; // die Frage ist zu – der Rest geht mit der nächsten
    if (anforderung.peek() === null) return;
    abgewiesen = true;
    f = anforderung.peek()!; // abgewiesen: dieselbe Frage mit Grund – weiter mit dem Nächsten
  }
  if (panelStand.peek().nachher) {
    aendern((s) => void (s.nachher = false));
    // Wurde Vorgemerktes abgewiesen oder ist ein Feld rot, steht der Grund am Feld – erst ändern, dann OK (nicht still
    // ohne den Wert fertig)
    if (!abgewiesen && feldFehler(f) === null) bestaetigen();
  }
}

// Letzte Frage des laufenden Befehls: zwischen zwei Fragen („rechnet …“) bleibt sie stehen – Panel und Felder der
// Leiste verschwänden sonst bei jeder Kern-Rechnung kurz, die Spalte spränge, und ein gezogener Regler risse ab
export const letzteFrage = signal<Anforderung | null>(null);

// „Mehr“ aufgeklappt (nur „Geführt“): Felder und Gruppen mit `erweitert` in Leiste und rechter Spalte – ein Knopf für
// beide, je Lauf wieder zu
export const mehrOffen = signal(false);

// Neuer Lauf (oder Ende): nichts von vorher gilt
aktiv.subscribe(() => {
  if (panelStand.peek() !== LEER) panelStand.value = LEER;
  if (letzteFrage.peek()) letzteFrage.value = null;
  if (mehrOffen.peek()) mehrOffen.value = false;
  frageSchluessel = "";
});
anforderung.subscribe((f) => {
  if (!f) return;
  letzteFrage.value = f;
  frageKam(f);
});

// ── Tasten in Feldern ──────────────────────────────────────────────────────────────────────────────────

const halten = (e: Event) => (e.preventDefault(), e.stopPropagation());
const ohneMod = (e: KeyboardEvent) => !e.ctrlKey && !e.altKey && !e.metaKey;

// Tab/⇧Tab: nächstes bzw. voriges Feld im selben Bereich (Panel oder Leiste), im Kreis
export function weiter(von: HTMLElement, richtung: 1 | -1) {
  const bereich = von.closest(".befehl-panel, .befehlsleiste");
  if (!bereich) return;
  const liste = [...bereich.querySelectorAll<HTMLInputElement>(bereich.classList.contains("befehlsleiste") ? ".feld input, [data-eingabe]" : "[data-eingabe]")].filter((x) => !x.disabled);
  if (liste.length === 0) return;
  const i = liste.indexOf(von as HTMLInputElement);
  const ziel = liste[(i + richtung + liste.length) % liste.length];
  ziel.focus();
  if (ziel.type === "text") ziel.select();
}

// Text-, Zahl- und Datei-Eingabe (Panel; in der Leiste alles außer Zahlenfeldern und dem ersten Textfeld)
function eingabeTaste(e: KeyboardEvent, x: Feld, fern: boolean) {
  if (fern || !ohneMod(e)) return; // ferngesteuert: tastatur.ts (nur Esc bricht ab)
  const el = e.currentTarget as HTMLInputElement;
  const id = feldId(x);
  if (e.key === "Enter") {
    halten(e);
    if (uebernehmen(x) === "gleich") okDruecken();
  } else if (e.key === "Tab") {
    halten(e);
    if (uebernehmen(x) !== "falsch") weiter(el, e.shiftKey ? -1 : 1);
  } else if (e.key === "Escape") {
    const s = panelStand.peek();
    if (s.entwuerfe.has(id) || s.falsch.has(id)) {
      halten(e);
      entwurfVerwerfen(id);
    } // sonst weiter zu tastatur.ts: offene Liste zu bzw. Befehl abbrechen
  } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && x.schritt && (feldArt(x) === "zahl" || feldArt(x) === "regler")) {
    halten(e);
    const s = panelStand.peek();
    const t = s.entwuerfe.get(id);
    const steht = stehenderWert(s, x);
    const basis = (t?.trim() ? zahlLesen(t) : null) ?? (typeof steht === "number" ? steht : (x.leer ?? x.min ?? 0));
    entwurfSetzen(id, zahlText(schrittWert(x, basis, e.key === "ArrowUp" ? 1 : -1, e.shiftKey ? 10 : 1)));
    uebernehmen(x);
  }
}

// Erstes Textfeld der Leiste: Enter schickt „text“ – unverändert ist es OK (der Rahmen macht „fertig“ daraus), dann
// gilt wie bei OK: kein Abschluss, solange ein Feld rot ist; Tab übernimmt nur Geändertes; Esc wie im Panel
function textTaste(e: KeyboardEvent, x: Feld, fern: boolean) {
  if (fern || !ohneMod(e)) return;
  const el = e.currentTarget as HTMLInputElement;
  const id = feldId(x);
  const s = panelStand.peek();
  if (e.key === "Enter") {
    halten(e);
    const entwurf = s.entwuerfe.get(id);
    const fehler = entwurf !== undefined && entwurf !== (x.text ?? "") ? null : feldFehler(anforderung.peek() ?? letzteFrage.peek());
    if (fehler !== null) return void fehlerZeigen(fehler);
    textUebernehmen(x, true);
  } else if (e.key === "Tab") {
    halten(e);
    textUebernehmen(x, false);
    weiter(el, e.shiftKey ? -1 : 1);
  } else if (e.key === "Escape" && (s.entwuerfe.has(id) || s.falsch.has(id))) {
    halten(e);
    entwurfVerwerfen(id);
  }
}

// Schieber und Schalter: Enter = OK, Tab = nächstes Feld; Pfeile und Leertaste macht der Browser (→ onInput/onChange)
function steuerTaste(e: KeyboardEvent, fern: boolean) {
  if (fern || !ohneMod(e)) return;
  if (e.key === "Enter") {
    halten(e);
    okDruecken();
  } else if (e.key === "Tab") {
    halten(e);
    weiter(e.currentTarget as HTMLElement, e.shiftKey ? -1 : 1);
  }
}

// ── Bedienelemente ─────────────────────────────────────────────────────────────────────────────────────

function platzhalter(x: Feld): string | undefined {
  if (x.platzhalter) return x.platzhalter;
  return feldArt(x) === "datei" ? (x.endungen?.length ? tr`Pfad (${x.endungen.join(", ")})` : tr("Pfad")) : undefined;
}

function Eingabe({ x, fern, testid }: { x: Feld; fern: boolean; testid?: string }) {
  const s = panelStand.value;
  const id = feldId(x);
  const art = feldArt(x);
  const entwurf = s.entwuerfe.get(id);
  const steht = stehenderWert(s, x);
  const text = entwurf ?? (steht === undefined ? "" : wertText(steht));
  const wartet = entwurf === undefined && s.ausstehend.has(`feld:${id}`);
  return (
    <>
      {x.formel && (
        <span class="p-fx" title={`= ${x.formel}`} data-testid={`feld-fx-${id}`}>
          fx
        </span>
      )}
      <input
        class={`p-eingabe${s.falsch.has(id) ? " falsch" : ""}${wartet ? " wartet" : ""}`}
        data-testid={testid ?? `feld-${id}`}
        data-eingabe=""
        aria-label={x.name}
        aria-invalid={s.falsch.has(id) ? "true" : undefined}
        value={text}
        readOnly={fern}
        spellcheck={false}
        autocomplete="off"
        inputMode={art === "zahl" || art === "regler" ? "decimal" : undefined}
        placeholder={platzhalter(x)}
        title={s.falsch.get(id) ?? (x.formel ? `= ${x.formel}` : art === "datei" && text ? text : undefined)}
        onFocus={() => {
          if (!fern && x.formel && entwurf === undefined) entwurfSetzen(id, x.formel);
        }}
        onInput={(e) => entwurfSetzen(id, (e.target as HTMLInputElement).value)}
        onKeyDown={(e) => eingabeTaste(e, x, fern)}
        onBlur={() => void (!fern && uebernehmen(x))}
      />
    </>
  );
}

function Regler({ x, fern }: { x: Feld; fern: boolean }) {
  const s = panelStand.value;
  const id = feldId(x);
  const schieber = x.min !== undefined && x.max !== undefined && x.max > x.min;
  const steht = stehenderWert(s, x);
  const v = typeof steht === "number" ? steht : x.min;
  return (
    <span class="p-regler">
      {schieber && (
        <input
          type="range"
          class="p-schieber"
          data-testid={`feld-${id}`}
          data-eingabe=""
          aria-label={x.name}
          min={x.min}
          max={x.max}
          step={x.schritt ?? "any"}
          value={v}
          disabled={fern}
          onInput={(e) => feldSenden(x, Number((e.target as HTMLInputElement).value))}
          onKeyDown={(e) => steuerTaste(e, fern)}
        />
      )}
      <Eingabe x={x} fern={fern} testid={schieber ? `feldzahl-${id}` : undefined} />
    </span>
  );
}

function Schalter({ x, fern }: { x: Feld; fern: boolean }) {
  const steht = stehenderWert(panelStand.value, x);
  const an = typeof steht === "boolean" ? steht : !!x.an;
  return (
    <label class={`p-schalter${an ? " an" : ""}`}>
      <input
        type="checkbox"
        role="switch"
        data-testid={`feld-${feldId(x)}`}
        data-eingabe=""
        aria-label={x.name}
        checked={an}
        disabled={fern}
        onChange={(e) => feldSenden(x, (e.target as HTMLInputElement).checked)}
        onKeyDown={(e) => steuerTaste(e, fern)}
      />
      <span class="p-bahn" aria-hidden="true" />
      <span class="p-schalter-text">{an ? tr("an") : tr("aus")}</span>
    </label>
  );
}

// Erstes Textfeld der Leiste (Kopf.tsx): Getipptes im Panel-Stand wie die Felder des Panels – übersteht „rechnet …“,
// Verlassen übernimmt Geändertes (ein OK-Klick verliert den Text nicht), Enter schickt „text“ (textTaste)
export function LeistenText({ x, fern }: { x: Feld; fern: boolean }) {
  const s = panelStand.value;
  const id = feldId(x);
  const entwurf = s.entwuerfe.get(id);
  const steht = stehenderWert(s, x);
  const wartet = entwurf === undefined && s.ausstehend.has(`text:${id}`);
  return (
    <input
      class={`p-eingabe${s.falsch.has(id) ? " falsch" : ""}${wartet ? " wartet" : ""}`}
      data-testid={`feld-${id}`}
      data-eingabe=""
      aria-label={x.name}
      aria-invalid={s.falsch.has(id) ? "true" : undefined}
      value={entwurf ?? (typeof steht === "string" ? steht : "")}
      readOnly={fern}
      spellcheck={false}
      autocomplete="off"
      placeholder={x.platzhalter}
      title={s.falsch.get(id)}
      onInput={(e) => entwurfSetzen(id, (e.target as HTMLInputElement).value)}
      onKeyDown={(e) => textTaste(e, x, fern)}
      onBlur={() => void (!fern && textUebernehmen(x, false))}
    />
  );
}

// Ein Feld außer Zahlenfeld und erstem Textfeld der Leiste (die baut Kopf.tsx): Eingabe, Regler oder Schalter
export function FeldSteuerung({ x, fern }: { x: Feld; fern: boolean }) {
  const art = feldArt(x);
  if (art === "schalter") return <Schalter x={x} fern={fern} />;
  if (art === "regler") return <Regler x={x} fern={fern} />;
  if (art === "datei" && x.dialog && plattform.istDesktop) return <DateiWahl x={x} fern={fern} />;
  return <Eingabe x={x} fern={fern} />;
}

// Dateifeld mit „Wählen …“ (Feld.dialog, Stempel 0.95): Dialog mit den Endungen des Feldes, der Pfad geht als Antwort
function DateiWahl({ x, fern }: { x: Feld; fern: boolean }) {
  const waehlen = async () => {
    try {
      const d = x.dialog && (await plattform.dateiMitEndungenWaehlen(x.dialog.endungen, x.dialog.titel));
      if (d?.pfad) feldSenden(x, d.pfad);
    } catch (e) {
      aendern((s) => void s.falsch.set(feldId(x), e instanceof Error ? e.message : String(e)));
    }
  };
  return (
    <span class="p-datei">
      <Eingabe x={x} fern={fern} />
      <button class="chip" data-testid={`waehlen-${feldId(x)}`} disabled={fern} title={x.dialog?.titel} onClick={() => void waehlen()}>
        {tr("Wählen …")}
      </button>
    </span>
  );
}

// Tooltip einer Option: Erklärung des Befehls, bei gesperrten zuerst der Hinweis, dass sie nicht geht
const optionTitel = (o: WahlOption) => (o.gesperrt ? tr`Nicht wählbar${o.hinweis ? `: ${o.hinweis}` : ""}` : o.hinweis);

// Tooltip des Tasten-Kennzeichens einer Option: sagt in Worten, was die Taste tut (ein einzelner Buchstabe allein erklärt nichts)
const tasteTitel = (o: WahlOption, taste: string) => tr`Taste ${taste} wählt „${o.name}“${o.gesperrt ? tr(" – geht gerade nicht") : ""}`;

// Option als Chip. Gesperrte bleiben anklickbar: der Befehl erfährt so, was gewollt war, und sagt, warum es nicht
// geht. `an`: Anzeige (auch vorgemerkt, während der Befehl rechnet).
export function OptionKnopf({ o, gruppe, fern, testid, an = !!o.an }: { o: WahlOption; gruppe?: string; fern: boolean; testid: string; an?: boolean }) {
  return (
    <button
      class={`chip${an ? " an" : ""}${o.gesperrt ? " gesperrt" : ""}`}
      data-testid={testid}
      aria-pressed={an}
      aria-disabled={o.gesperrt ? "true" : undefined}
      disabled={fern}
      title={optionTitel(o)}
      onClick={() => wahlSenden(o.wert, gruppe)}
    >
      {o.name}
      {o.taste && <kbd title={tasteTitel(o, tasteAnzeige(o.taste))}>{tasteAnzeige(o.taste)}</kbd>}
    </button>
  );
}

// Vorgemerkte Wahl einer Gruppe (Klick, während der Befehl rechnet)
const vorgemerkt = (g: WahlGruppe): string | undefined => {
  const z = panelStand.value.ausstehend.get(`wahl:${g.id}`);
  return z?.art === "wahl" ? z.wert : undefined;
};

// Kompakte Gruppe: nur die gewählte Option als Knopf ▾, die Liste klappt darunter auf. Escape schließt sie
// zuerst (tastatur.ts), ein Klick daneben ebenfalls.
function Ausklappliste({ g, fern }: { g: WahlGruppe; fern: boolean }) {
  const offen = offeneListe.value === g.id && !fern;
  useEffect(() => {
    if (!offen) return;
    const zu = (e: Event) => !(e.target as Element | null)?.closest?.(`[data-liste="${g.id}"]`) && (offeneListe.value = null);
    document.addEventListener("pointerdown", zu, true);
    return () => document.removeEventListener("pointerdown", zu, true);
  }, [offen, g.id]);
  const vor = vorgemerkt(g);
  const istAn = (o: WahlOption) => (vor !== undefined ? o.wert === vor : !!o.an);
  const gewaehlt = g.optionen.find(istAn);
  return (
    <span class="ausklapp" data-liste={g.id}>
      <button
        class="chip an ausklapp-knopf"
        data-testid={`liste-${g.id}`}
        aria-haspopup="listbox"
        aria-expanded={offen}
        disabled={fern}
        title={gewaehlt && optionTitel(gewaehlt)}
        onClick={() => (offeneListe.value = offen ? null : g.id)}
      >
        {gewaehlt?.name ?? "–"} <span class="pfeil">▾</span>
      </button>
      {offen && (
        <ul class="ausklapp-liste" role="listbox" aria-label={g.name}>
          {g.optionen.map((o) => (
            <li key={o.wert} role="option" aria-selected={istAn(o)}>
              <button
                class={`a-zeile${istAn(o) ? " an" : ""}${o.gesperrt ? " gesperrt" : ""}`}
                data-testid={`wahl-${g.id}-${o.wert}`}
                aria-disabled={o.gesperrt ? "true" : undefined}
                title={optionTitel(o)}
                onClick={() => {
                  offeneListe.value = null;
                  wahlSenden(o.wert, g.id);
                }}
              >
                <span class="a-name">{o.name}</span>
                {o.hinweis && !o.gesperrt && <span class="a-hinweis">{o.hinweis}</span>}
                {o.taste && <kbd title={tasteTitel(o, tasteAnzeige(o.taste))}>{tasteAnzeige(o.taste)}</kbd>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

// Eine Optionsgruppe (Leiste oder rechte Spalte): Name, Optionen als Chips oder kompakt, Gruppen-Taste.
// `fern`: die Fernsteuerung bedient – zeigen, aber nicht beantworten.
export function GruppeAuswahl({ g, fern = false }: { g: WahlGruppe; fern?: boolean }) {
  const t = g.taste ? tasteAnzeige(g.taste) : null;
  const vor = vorgemerkt(g);
  return (
    <span class={`gruppe${g.kompakt ? " kompakt" : ""}${g.liste ? " liste" : ""}`} data-testid={`gruppe-${g.id}`} role="group" aria-label={g.name}>
      <span class="g-name">{g.name}</span>
      {g.kompakt ? (
        <Ausklappliste g={g} fern={fern} />
      ) : (
        <span class="g-optionen">
          {g.optionen.map((o) => (
            <OptionKnopf key={o.wert} o={o} gruppe={g.id} fern={fern} testid={`wahl-${g.id}-${o.wert}`} an={vor !== undefined ? o.wert === vor : !!o.an} />
          ))}
        </span>
      )}
      {t && (
        <kbd class="g-taste" title={tr`${t}: nächste Option · ⇧${t}: vorige`}>
          {t}
        </kbd>
      )}
    </span>
  );
}

// ── Panel ──────────────────────────────────────────────────────────────────────────────────────────────

// „◇ Startwert 0,2“ – ein Klick setzt das Feld auf seinen Startwert zurück; Leiste und Panel
export function StartwertKnopf({ x, fern, testid, klasse, kurz = false }: { x: Feld; fern: boolean; testid: string; klasse: string; kurz?: boolean }) {
  const s = x.startwert!;
  const text = tr`Startwert ${zahlText(s)}${x.einheit ? ` ${x.einheit}` : ""}`;
  return (
    <button type="button" class={klasse} data-testid={testid} disabled={fern} title={tr`${text} – Klick setzt zurück`} onClick={() => feldSenden(x, s)}>
      ◇{kurz ? "" : ` ${text}`}
    </button>
  );
}

function PanelFeld({ x, fern }: { x: Feld; fern: boolean }) {
  const id = feldId(x);
  const art = feldArt(x);
  const fehler = panelStand.value.falsch.get(id);
  const entwurf = panelStand.value.entwuerfe.get(id);
  const komma = (art === "zahl" || art === "regler") && entwurf ? kommaHinweis(entwurf) : null;
  return (
    <div class={`p-feld art-${art}`} data-testid={`pzeile-${id}`} data-feld={id} title={bereichText(x)}>
      <span class="p-name">{x.name}</span>
      <span class="p-wert">
        <FeldSteuerung x={x} fern={fern} />
        {x.einheit && <span class="feld-einheit">{x.einheit}</span>}
      </span>
      {x.startwert !== undefined && <StartwertKnopf x={x} fern={fern} testid={`startwert-${id}`} klasse="p-herkunft" />}
      {fehler && (
        <span class="p-fehler" role="alert">
          {fehler}
        </span>
      )}
      {komma && !fehler && (
        <span class="p-hinweis" role="note" data-testid={`komma-${id}`}>
          {komma}
        </span>
      )}
    </div>
  );
}

// `f`: die Frage fürs Panel (Seiten.tsx panelAnforderung – zwischen zwei Fragen bleibt die letzte stehen; dann ist
// `wartet`: Felder bleiben tippbar, Übernommenes und Klicks warten auf die nächste Frage)
export function ReglerPanel({ f }: { f: Anforderung }) {
  const a = aktiv.value;
  const fern = a?.quelle === "fern";
  const info = infoZeilen(f.info);
  const wartet = anforderung.value !== f;
  // Felder und Gruppen mit `erweitert` stehen nur in „Geführt“ hinter „Mehr“ (Werkstatt und Klassisch zeigen alles)
  const einklappen = anordnungAktiv.value === "gefuehrt";
  const felder = erweitertTeilen(f.felder.filter((x) => x.ort === "seite"), einklappen);
  const gruppen = erweitertTeilen((f.gruppen ?? []).filter((g) => g.ort === "seite"), einklappen);
  const mehrDa = felder.mehr.length > 0 || gruppen.mehr.length > 0;
  const mehrAuf = mehrOffen.value;
  const teile = abschnitte({ felder: felder.sofort, gruppen: gruppen.sofort });
  const mehrTeile = mehrDa && mehrAuf ? abschnitte({ felder: felder.mehr, gruppen: gruppen.mehr }) : [];
  // Ein Abschnitt kann oben und unter „Mehr“ stehen – der untere trägt „mehr-“ vor Schlüssel und Test-Id
  const abschnittZeigen = (t: Abschnitt, mehrTeil: boolean) => {
    const zu = istEingeklappt(t.name);
    const klappbar = t.name !== null && EINKLAPPBAR.includes(t.name);
    return (
      <div key={`${mehrTeil ? "mehr:" : ""}${t.name ?? ""}`} class={`p-abschnitt${zu ? " zu" : ""}`} data-testid={`${mehrTeil ? "mehr-" : ""}${t.name === null ? "abschnitt" : `abschnitt-${t.name}`}`} role="group" aria-label={t.name ?? undefined}>
        {t.name !== null &&
          (klappbar ? (
            <button type="button" class="p-abschnitt-titel klappbar" aria-expanded={!zu} data-testid={`abschnitt-klappe-${t.name}`} onClick={() => abschnittUmschalten(t.name!)}>
              {zu ? "▸" : "▾"} {t.name}
            </button>
          ) : (
            <div class="p-abschnitt-titel">{t.name}</div>
          ))}
        {!zu && t.felder.length > 0 && (
          <div class="p-felder">
            {t.felder.map((x) => (
              <PanelFeld key={feldId(x)} x={x} fern={fern} />
            ))}
          </div>
        )}
        {!zu && t.gruppen.length > 0 && (
          <div class="p-gruppen">
            {t.gruppen.map((g) => (
              <GruppeAuswahl key={g.id} g={g} fern={fern} />
            ))}
          </div>
        )}
      </div>
    );
  };
  return (
    <section class={`befehl-panel${wartet ? " wartet" : ""}${fern ? " fern" : ""}`} data-testid="befehl-panel">
      <div class="w-titel">
        {(a?.name ?? tr("Befehl")).toUpperCase()}
        {fern && <span class="zahl">· ferngesteuert</span>}
        {wartet && <span class="zahl">· rechnet …</span>}
      </div>
      {teile.map((t) => abschnittZeigen(t, false))}
      {mehrDa && (
        <button type="button" class="mehr-knopf" data-testid="mehr" aria-expanded={mehrAuf} onClick={() => (mehrOffen.value = !mehrAuf)}>
          {mehrAuf ? tr("Weniger ▴") : tr("Mehr ▾")}
        </button>
      )}
      {mehrTeile.map((t) => abschnittZeigen(t, true))}
      {f.abgelehnt && (
        <div class="p-abgelehnt" role="alert">
          ✕ {f.abgelehnt.grund}
        </div>
      )}
      {info.length > 0 && (
        <dl class="e-liste befehl-info" data-testid="befehl-info">
          {info.map((z, i) => (
            <Fragment key={i}>
              {z.name ? <dt>{z.name}</dt> : null}
              <dd class={z.name ? undefined : "frei"}>{z.wert}</dd>
            </Fragment>
          ))}
        </dl>
      )}
    </section>
  );
}

// ── Testmodus ──────────────────────────────────────────────────────────────────────────────────────────
// e2e/panel.spec.ts meldet einen Prüfbefehl mit Seitenfeldern aller Arten an – ohne Katalog-Eintrag, nur mit
// FORMWERK_TEST=1 (wie window.__fwImportVorgeben in datei.ts)
declare global {
  interface Window {
    __fwBefehlAnmelden?: (b: Befehl) => void;
  }
}
if (testmodus()) window.__fwBefehlAnmelden = (b) => void (befehl(b.id) ?? befehlAnmelden(b));
