// Sprache der Oberfläche (1.3): Deutsch ist Quelle und Standard, Englisch kommt aus dem Katalog en.json. Schlüssel ist
// der deutsche Text selbst (wie bei gettext): tr("Rechteck") bzw. tr`${n} Teile gewählt` – im Katalog steht dafür
// "{0} Teile gewählt": "{0} parts selected". Die Platzhalter {0}, {1} … zählen die Ausdrücke der Vorlage in ihrer
// Reihenfolge; die Übersetzung darf sie umstellen. Bezeichner, Befehls-Ids und Fern-Namen bleiben deutsch.
//
// Die Sprache gilt für die ganze Sitzung: sie steht fest, bevor das erste Modul einen Text liest (Konstanten wie der
// Befehlskatalog übersetzen beim Laden). Ein Wechsel in den Einstellungen wirkt nach einem Neustart.
//   Electron: der Hauptprozess bestimmt sie (gespeicherte Wahl, sonst die Systemsprache) und reicht sie über das
//             Preload als window.formwerkSprache herein (electron/sprache.cjs).
//   Browser (npm run web): gespeicherte Wahl im localStorage („formwerk.sprache“), sonst die Browsersprache.
//   Node (Tests, Skripte, Worker ohne Fenster): FORMWERK_SPRACHE=en, sonst Deutsch. Worker setzen sie mit spracheSetzen.
// Jede Systemsprache außer Deutsch ergibt Englisch.
//
// Neue Texte: einfach deutsch in tr(…) schreiben und die Übersetzung in en.json eintragen; `npm run test:sprache`
// meldet fehlende Einträge und deutsche Texte ohne tr (Anleitung: docs oder skills/formwerk-oberflaeche).

import EN from "./en.json" with { type: "json" };

export type Sprache = "de" | "en";
export const SPRACHEN: readonly Sprache[] = ["de", "en"];
export const SPRACH_NAMEN: Readonly<Record<Sprache, string>> = { de: "Deutsch", en: "English" };
export const SPRACH_SCHLUESSEL = "formwerk.sprache"; // localStorage im reinen Browser

export const spracheAus = (s: unknown): Sprache | null => (s === "de" || s === "en" ? s : null);
// Systemsprache („de-AT“, „en_US.UTF-8“, „fr“) → Formwerk-Sprache
export const systemSprache = (locale: string | undefined | null): Sprache => (/^de\b|^de[-_]/i.test(String(locale ?? "").trim()) ? "de" : "en");

function ermitteln(): Sprache {
  const g = globalThis as { formwerkSprache?: unknown; localStorage?: Storage; navigator?: { language?: string }; window?: unknown; process?: { env?: Record<string, string | undefined> } };
  const vorgegeben = spracheAus(g.formwerkSprache);
  if (vorgegeben) return vorgegeben;
  // Worker: das Fenster gibt die Sprache im Namen mit (workerName), bevor ein Modul des Workers Text liest
  const imName = /\bsprache=(de|en)\b/.exec(String((globalThis as { name?: unknown }).name ?? ""));
  if (typeof g.window === "undefined" && imName) return imName[1] as Sprache;
  if (typeof g.window !== "undefined") {
    try {
      const gespeichert = spracheAus(g.localStorage?.getItem(SPRACH_SCHLUESSEL));
      if (gespeichert) return gespeichert;
    } catch { /* kein Speicher */ }
    return systemSprache(g.navigator?.language);
  }
  return spracheAus(g.process?.env?.FORMWERK_SPRACHE) ?? "de";
}

let aktiv: Sprache = ermitteln();
const katalog: Readonly<Record<string, string>> = EN as Record<string, string>;

export const sprache = (): Sprache => aktiv;
// Für Worker (die Anfrage bringt die Sprache des Fensters mit) und Tests. Die Oberfläche wechselt nur per Neustart.
export function spracheSetzen(s: Sprache): void {
  aktiv = s;
}
// Name für new Worker(…, { type: "module", name: workerName("kern") }): trägt die Sprache in den Worker
export const workerName = (wofuer: string): string => `formwerk-${wofuer} sprache=${aktiv}`;
// Zahlen und Daten im Format der Sprache: „12,5“ bzw. „12.5“
export const gebiet = (): string => (aktiv === "en" ? "en-US" : "de-DE");

// Texte, die im Katalog fehlen (für Tests und die Fehlersuche; die Oberfläche zeigt dann den deutschen Text)
export const fehlend = new Set<string>();

function nachschlagen(schluessel: string): string | undefined {
  const x = Object.hasOwn(katalog, schluessel) ? katalog[schluessel] : undefined;
  if (x === undefined) fehlend.add(schluessel);
  return x;
}

// Schlüssel einer Vorlage: die festen Teile mit {0}, {1} … dazwischen (je Aufrufstelle einmal berechnet)
const vorlagen = new WeakMap<TemplateStringsArray, string>();
export function vorlagenSchluessel(teile: readonly string[]): string {
  let s = teile[0];
  for (let i = 1; i < teile.length; i++) s += `{${i - 1}}` + teile[i];
  return s;
}

// Übersetzen: tr("Text") oder als Vorlage tr`… ${x} …`. Auf Deutsch kommt der Text genau so zurück, wie er im Code
// steht (eine Vorlage wie ohne tr).
export function tr(text: string): string;
export function tr(teile: TemplateStringsArray, ...werte: unknown[]): string;
export function tr(a: string | TemplateStringsArray, ...werte: unknown[]): string {
  if (typeof a === "string") return aktiv === "de" ? a : (nachschlagen(a) ?? a);
  if (aktiv !== "de") {
    let schluessel = vorlagen.get(a);
    if (schluessel === undefined) vorlagen.set(a, (schluessel = vorlagenSchluessel(a)));
    const vorlage = nachschlagen(schluessel);
    if (vorlage !== undefined) return vorlage.replace(/\{(\d+)\}/g, (ganz, i: string) => (Number(i) < werte.length ? String(werte[Number(i)]) : ganz));
  }
  let s = a[0];
  for (let i = 1; i < a.length; i++) s += String(werte[i - 1]) + a[i];
  return s;
}

// Text, der als Wert von außen kommt (Plugin, Datei, älterer Speicherstand) und vielleicht im Katalog steht: übersetzt,
// wenn es einen Eintrag gibt, sonst unverändert – ohne ihn als fehlend zu melden.
export function trWenn(text: string): string {
  if (aktiv === "de" || !Object.hasOwn(katalog, text)) return text;
  return katalog[text];
}

// Rückweg für Eingaben, die deutsche Namen erwarten (Fern: „feld=wert“ mit dem Feldnamen): alle deutschen Schlüssel,
// deren Übersetzung dieser Text ist
let rueck: Map<string, string[]> | null = null;
// Der deutsche Schlüssel zu einem übersetzten Text (bei mehreren der erste), sonst der Text selbst
export const deutsch = (text: string): string => (aktiv === "de" ? text : (deutscheSchluessel(text)[0] ?? text));
export function deutscheSchluessel(text: string): readonly string[] {
  if (aktiv === "de") return [];
  if (!rueck) {
    rueck = new Map();
    for (const [de, en] of Object.entries(katalog)) {
      const l = rueck.get(en);
      if (l) l.push(de);
      else rueck.set(en, [de]);
    }
  }
  return rueck.get(text) ?? [];
}

// Muster für einen eigenen Text der App in der aktiven Sprache, z. B. um eine Meldung wiederzuerkennen:
// trMuster("Kanal in Teil „{0}“ geschlossen") trifft auch „Channel in part “Box” closed“. {0} … werden zu (.*?).
// Ohne `ganz` muss der Text nur darin vorkommen (bzw. mit `anfang` dort beginnen).
export function trMuster(schluessel: string, o: { ganz?: boolean; anfang?: boolean } = { ganz: true }): RegExp {
  const v = aktiv === "de" ? schluessel : (nachschlagen(schluessel) ?? schluessel);
  const kern = v.split(/\{\d+\}/).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.*?)");
  return new RegExp(o.ganz ? `^${kern}$` : o.anfang ? `^${kern}` : kern);
}

// Ein Text in allen Sprachen (Deutsch zuerst) – für Vergleiche mit Namen, die in einer anderen Sprache gespeichert
// sein können (Verlaufsschritte und Projektnamen älterer Dateien)
export function inAllenSprachen(schluessel: string): string[] {
  const en = Object.hasOwn(katalog, schluessel) ? katalog[schluessel] : undefined;
  return en && en !== schluessel ? [schluessel, en] : [schluessel];
}

// Dezimalzeichen der Sprache in einem schon formatierten Zahlentext: „12.5“ → „12,5“ (Deutsch), Englisch unverändert.
// komma ersetzt den ersten Punkt (wie .replace(".", ",")), kommaAlle jeden.
export const komma = (zahlText: string): string => (aktiv === "en" ? zahlText : zahlText.replace(".", ","));
export const kommaAlle = (zahlText: string): string => (aktiv === "en" ? zahlText : zahlText.replace(/\./g, ","));
