// Rezepte auswerten, rein und DOM-frei: Parameterwerte prüfen, ${…} einsetzen, jeden Schritt gegen
// StapelSchritt prüfen und die Regel „abgeschlossen“ durchsetzen (Schritte greifen nur auf Objekte zu, die das Rezept
// selbst anlegt). Alles hier läuft ohne Kern – scheitert etwas, wird nichts abgespielt.

import { REZEPT_GRENZEN, type Rezept, rezeptLesbar, startWerte } from "../daten/rezept.ts";
import { ALIAS_BEZUG, StapelSchritt } from "../fern/protokoll.ts";
import { AusdruckFehler, aehnlichster, ausdruckNamen, hatAusdruck, KONSTANTEN, wertAuswerten, wertNamen } from "./ausdruck.ts";
import { tr } from "../sprache/sprache.ts";

export type RezeptFehlerKuerzel = "params" | "verboten" | "nicht_gefunden" | "zu_gross" | "befehl_fehler";
export interface Problem {
  pfad: string;
  text: string;
}

// Fehler mit Kürzel wie die der Fernsteuerung (fern/verteiler.ts macht daraus FernFehler)
export class RezeptFehler extends Error {
  readonly kuerzel: RezeptFehlerKuerzel;
  readonly daten: Record<string, unknown>;
  constructor(kuerzel: RezeptFehlerKuerzel, text: string, daten: Record<string, unknown> = {}) {
    super(text);
    this.name = "RezeptFehler";
    this.kuerzel = kuerzel;
    this.daten = daten;
  }
}
const paramsFehler = (text: string, probleme: Problem[]) => new RezeptFehler("params", text, { probleme });

// ── Parameterwerte ───────────────────────────────────────────────────────────────────────────────────────

// Startwerte der Definition, darüber die gegebenen (Zahl oder ${ausdruck} über die anderen Werte). Prüft Namen und
// min/max; ein Wert außerhalb ist ein params-Fehler mit dem Parameternamen.
export function werteBilden(r: Pick<Rezept, "name" | "parameter">, gegeben: Readonly<Record<string, unknown>> = {}, basis: Readonly<Record<string, number>> = startWerte(r)): Record<string, number> {
  const bekannt = r.parameter.map((p) => p.name);
  const probleme: Problem[] = [];
  const werte: Record<string, number> = { ...basis };
  for (const [name, roh] of Object.entries(gegeben)) {
    if (!bekannt.includes(name)) {
      const v = aehnlichster(name, bekannt);
      probleme.push({ pfad: `parameter.${name}`, text: tr`„${name}“ ist kein Parameter von Rezept „${r.name}“${v ? tr` – meintest du „${v}“?` : bekannt.length ? ` (${bekannt.join(", ")})` : ""}` });
      continue;
    }
    let w: unknown = roh;
    if (typeof w === "object" && w !== null && !Array.isArray(w) && "wert" in w) w = (w as { wert: unknown }).wert; // {wert: 85} wie bei der Definition
    if (typeof w === "string") {
      const t = w.trim();
      if (hatAusdruck(t)) {
        try {
          w = wertAuswerten(t, werte);
        } catch (e) {
          if (!(e instanceof AusdruckFehler)) throw e;
          probleme.push({ pfad: `parameter.${name}`, text: e.message });
          continue;
        }
      } else if (/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(t)) w = Number.parseFloat(t);
    }
    if (typeof w !== "number" || !Number.isFinite(w)) {
      probleme.push({ pfad: `parameter.${name}`, text: tr`„${name}“ braucht eine Zahl, nicht ${JSON.stringify(roh)}` });
      continue;
    }
    werte[name] = w;
  }
  for (const p of r.parameter) {
    const w = werte[p.name]!;
    if (p.min !== undefined && w < p.min) probleme.push({ pfad: `parameter.${p.name}`, text: tr`„${p.name}“ = ${w} liegt unter dem Minimum ${p.min}${p.einheit ? ` ${p.einheit}` : ""}` });
    if (p.max !== undefined && w > p.max) probleme.push({ pfad: `parameter.${p.name}`, text: tr`„${p.name}“ = ${w} liegt über dem Maximum ${p.max}${p.einheit ? ` ${p.einheit}` : ""}` });
  }
  if (probleme.length) throw paramsFehler(tr`Parameter für Rezept „${r.name}“ passen nicht – ${probleme.slice(0, 5).map((p) => p.text).join("; ")}${probleme.length > 5 ? " …" : ""}`, probleme);
  return werte;
}

// ── Schritte auswerten ───────────────────────────────────────────────────────────────────────────────────

function ausdruckProblem(e: AusdruckFehler, i: number, r: Pick<Rezept, "name" | "parameter">): RezeptFehler {
  // Der Parametername: der unbekannte selbst, sonst der erste Parameter im Ausdruck
  let param = e.bezeichner && e.art === "name" ? e.bezeichner : undefined;
  if (!param) {
    try {
      param = ausdruckNamen(e.ausdruck.replace(/^\s*\$\{|\}\s*$/g, "")).find((n) => r.parameter.some((p) => p.name === n)) ?? ausdruckNamen(e.ausdruck)[0];
    } catch {
      /* Syntaxfehler: kein Name */
    }
  }
  const text = tr`Rezept „${r.name}“, Schritt ${i + 1}: ${e.message}`;
  return paramsFehler(text, [{ pfad: param ? `parameter.${param}` : `schritte[${i}]`, text: e.message }]);
}

// Die Schritte mit eingesetzten Werten, jeder gegen StapelSchritt geprüft (params mit dem Pfad, wenn einer nicht passt)
export function schritteAuswerten(r: Pick<Rezept, "name" | "parameter" | "schritte">, werte: Readonly<Record<string, number>>): StapelSchritt[] {
  return r.schritte.map((roh, i) => {
    let konkret: unknown;
    try {
      konkret = wertAuswerten(roh, werte);
    } catch (e) {
      if (e instanceof AusdruckFehler) throw ausdruckProblem(e, i, r);
      throw e;
    }
    const p = StapelSchritt.safeParse(konkret);
    if (!p.success) {
      const probleme = p.error.issues.slice(0, 5).map((x) => ({ pfad: `schritte[${i}]${x.path.length ? `.${x.path.join(".")}` : ""}`, text: x.message }));
      throw paramsFehler(tr`Rezept „${r.name}“, Schritt ${i + 1} (${schrittName(roh)}) passt nicht – ${probleme.map((x) => `${x.pfad}: ${x.text}`).join("; ")}`, probleme);
    }
    return p.data;
  });
}

export const schrittName = (s: Readonly<Record<string, unknown>>): string => (typeof s.befehl === "string" ? s.befehl : Object.hasOwn(s, "erzeuger") ? "erzeuger" : Object.hasOwn(s, "setzen") ? "setzen" : Object.hasOwn(s, "pruefe") ? "pruefe" : "objekt");

// Alle Namen in ${…} kommen als Parameter vor? (Syntax mitgeprüft.) Wirft params mit Vorschlag.
export function namenPruefen(r: Pick<Rezept, "name" | "parameter" | "schritte">): void {
  // Konstanten (pi) verdecken einen gleichnamigen Parameter still. Geprüft beim Anlegen und vor jedem Abspielen – nicht im
  // Schema: ein älteres Projekt mit so einem Rezept lädt weiter, nur das Rezept spielt nicht ab.
  for (const p of r.parameter)
    if (Object.hasOwn(KONSTANTEN, p.name)) throw paramsFehler(tr`Rezept „${r.name}“: Parametername „${p.name}“ ist reserviert (Konstante ${Object.keys(KONSTANTEN).join(", ")})`, [{ pfad: `parameter.${p.name}`, text: tr`Name ist reserviert (Konstante ${p.name})` }]);
  const bekannt = r.parameter.map((p) => p.name);
  r.schritte.forEach((s, i) => {
    let namen: Set<string>;
    try {
      namen = wertNamen(s);
    } catch (e) {
      if (e instanceof AusdruckFehler) throw ausdruckProblem(e, i, r);
      throw e;
    }
    for (const n of namen)
      if (!bekannt.includes(n)) {
        const v = aehnlichster(n, bekannt);
        throw paramsFehler(tr`Rezept „${r.name}“, Schritt ${i + 1}: Unbekannter Name „${n}“ in einem Ausdruck${v ? tr` – meintest du „${v}“?` : bekannt.length ? tr` – Parameter: ${bekannt.join(", ")}` : tr(" – das Rezept hat keine Parameter")}`, [{ pfad: `parameter.${n}`, text: `unbekannt${v ? tr` (meintest du „${v}“?)` : ""}` }]);
      }
  });
  // Ausdrücke einmal probehalber mit den Startwerten rechnen: Division durch 0 und Ähnliches zeigt sich so schon beim Anlegen
  const start = startWerte(r);
  r.schritte.forEach((s, i) => {
    try {
      wertAuswerten(s, start);
    } catch (e) {
      if (e instanceof AusdruckFehler) throw ausdruckProblem(e, i, r);
      throw e;
    }
  });
}

// ── Abgeschlossen ────────────────────────────────────────────────────────────────────────────────────────

const REF_SCHLUESSEL = new Set(["objekt", "profil", "an"]); // string-Werte sind Objektbezüge
const REF_LISTEN = new Set(["objekte", "ids"]);
const imAlias = (ref: string) => ALIAS_BEZUG.test(ref);
const basisAlias = (ref: string) => ref.replace(/\.[A-Za-z0-9_-]+$/, "");

interface Ref {
  wert: string;
  pfad: string;
}

// Kurzschrift-Punkt „@x,y,z|objekt|rolle“: der zweite Teil ist ein Objektbezug
function antwortRefs(a: unknown, pfad: string, aus: Ref[]) {
  if (typeof a === "string") {
    const t = a.trim();
    if (!t.startsWith("@")) return;
    const teile = t.split("|");
    if (teile[1] !== undefined && teile[1].trim() !== "") aus.push({ wert: teile[1].trim(), pfad });
  }
}

// Zu tief verschachtelt (über REZEPT_GRENZEN.tiefe) → Fehler statt still nicht weiter zu suchen
class ZuTief extends Error {}
function refsSammeln(x: unknown, pfad: string, aus: Ref[], tags: string[], tiefe = 0): void {
  if (!x || typeof x !== "object") return;
  if (tiefe >= REZEPT_GRENZEN.tiefe) throw new ZuTief(pfad);
  if (Array.isArray(x)) {
    x.forEach((y, i) => refsSammeln(y, `${pfad}[${i}]`, aus, tags, tiefe + 1));
    return;
  }
  const o = x as Record<string, unknown>;
  if (typeof o.objekt === "string" && ("tag" in o || "tags" in o) && "art" in o) tags.push(pfad);
  for (const [k, v] of Object.entries(o)) {
    const p = `${pfad}.${k}`;
    if (typeof v === "string" && REF_SCHLUESSEL.has(k)) aus.push({ wert: v, pfad: p });
    else if (Array.isArray(v) && REF_LISTEN.has(k)) v.forEach((e, i) => typeof e === "string" && aus.push({ wert: e, pfad: `${p}[${i}]` }));
    else refsSammeln(v, p, aus, tags, tiefe + 1);
  }
}

// Greift ein Schritt nur auf eigene Objekte (Aliase früherer Schritte) zu? Fremde Ids und Namen, unbekannte Aliase und
// Tags lehnt es ab – so kann ein Neu-Abspielen nie andere Teile der Szene ändern oder löschen.
export function abgeschlossenPruefen(r: Pick<Rezept, "name" | "schritte" | "ergebnis">): void {
  const bekannt = new Set<string>();
  const fehler = (i: number, text: string, pfad: string) => paramsFehler(tr`Rezept „${r.name}“, Schritt ${i + 1}: ${text}`, [{ pfad: `schritte[${i}]${pfad.replace(/^\$/, "")}`, text }]);
  r.schritte.forEach((s, i) => {
    const refs: Ref[] = [];
    const tags: string[] = [];
    if (Object.hasOwn(s, "setzen")) {
      const id = (s.setzen as { id?: unknown } | null)?.id;
      if (typeof id === "string") refs.push({ wert: id, pfad: ".setzen.id" });
    }
    try {
      refsSammeln(s, "", refs, tags);
    } catch (e) {
      if (e instanceof ZuTief) throw fehler(i, tr`Schritt zu tief verschachtelt (höchstens ${REZEPT_GRENZEN.tiefe} Ebenen)`, e.message);
      throw e;
    }
    if (Array.isArray(s.antworten)) s.antworten.forEach((a, k) => antwortRefs(a, `.antworten[${k}]`, refs));
    if (typeof s.befehl === "string" && Array.isArray(s.antworten)) for (const a of s.antworten) if (a && typeof a === "object" && "objekt" in a && typeof (a as { objekt: unknown }).objekt === "string") refs.push({ wert: (a as { objekt: string }).objekt, pfad: ".antworten" });
    for (const t of tags) throw fehler(i, tr("Tags gelten nur bis zur nächsten Änderung – eine Abfrage (filter) oder eine Rolle nehmen"), t);
    for (const { wert, pfad } of refs) {
      if (wert === "ursprung" && pfad.endsWith(".an")) continue;
      if (!imAlias(wert) || hatAusdruck(wert)) throw fehler(i, tr`Rezept greift auf ‚${wert}‘ zu – erst als eigenen Schritt anlegen (nur $Aliase früherer Schritte)`, pfad);
      if (!bekannt.has(basisAlias(wert))) throw fehler(i, tr`Alias ‚${wert}‘ gibt es hier noch nicht – erst mit als in einem früheren Schritt vergeben${bekannt.size ? tr` (vergeben: ${[...bekannt].slice(0, 8).join(", ")})` : ""}`, pfad);
    }
    const als = typeof s.als === "string" ? s.als : Object.hasOwn(s, "erzeuger") ? ((s.erzeuger as { als?: unknown } | null)?.als as string | undefined) : undefined;
    if (typeof als === "string") bekannt.add(als);
  });
  for (const a of r.ergebnis) if (!bekannt.has(basisAlias(a))) throw paramsFehler(tr`Rezept „${r.name}“: Ergebnis ${a} wird in keinem Schritt mit als vergeben`, [{ pfad: "ergebnis", text: tr`${a} gibt es nicht${bekannt.size ? tr` (vergeben: ${[...bekannt].slice(0, 8).join(", ")})` : ""}` }]);
}

// ── Befehls-Allowlist ────────────────────────────────────────────────────────────────────────────────────
// Ein Rezept aus einer fremden Datei (Regal, anderes Projekt) ist Daten, kein Programm: es darf nur Geometrie bauen – keine
// Dateien schreiben und keine lesen (datei.*, Bild-Relief, Text mit eigener Schrift; der Stempel liest nur Bilder und
// SVG-Dateien, die der Nutzer selbst gewählt hat, stempel/gewaehlt.ts), nichts an Verlauf, Ansicht oder
// Zwischenablage ändern. Erlaubt sind diese Befehle (Id genau oder Präfix mit Punkt) und alle Erzeuger außer text/relief.
export const REZEPT_BEFEHLE: readonly string[] = Object.freeze([
  "kurven.", "ebene.", "koerper.", "transform.", "messen.", "netz.", "gridfinity.", "bauteile.",
  "bearbeiten.rundung", "bearbeiten.fase", "bearbeiten.versatz", "bearbeiten.schale", "bearbeiten.mass", "bearbeiten.loeschen",
  "bearbeiten.duplizieren", "bearbeiten.ausschnitt", "bearbeiten.ausschnitteEntfernen",
  "erzeuger.vase", "erzeuger.gehaeuse", "druck.magnet", "druck.scharnier", "druck.bajonett", "druck.eurorack",
]);
export const REZEPT_ERZEUGER_NICHT: readonly string[] = Object.freeze(["text", "relief", "rezept"]);
export const befehlErlaubt = (id: string): boolean => /^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/.test(id) && REZEPT_BEFEHLE.some((e) => (e.endsWith(".") ? id.startsWith(e) && id.length > e.length : id === e));

export function befehleErlaubtPruefen(r: Pick<Rezept, "name" | "schritte">): void {
  r.schritte.forEach((s, i) => {
    if (typeof s.befehl === "string" && !befehlErlaubt(s.befehl)) throw paramsFehler(tr`Rezept „${r.name}“, Schritt ${i + 1}: Befehl „${s.befehl}“ ist in Rezepten nicht erlaubt – Rezepte bauen nur Geometrie (keine Dateien, kein Verlauf, keine Ansicht)`, [{ pfad: `schritte[${i}].befehl`, text: tr`${s.befehl} nicht erlaubt` }]);
    const art = Object.hasOwn(s, "erzeuger") ? (s.erzeuger as { art?: unknown } | null)?.art : undefined;
    if (typeof art === "string" && REZEPT_ERZEUGER_NICHT.includes(art)) throw paramsFehler(tr`Rezept „${r.name}“, Schritt ${i + 1}: Erzeuger „${art}“ ist in Rezepten nicht erlaubt (er liest Dateien bzw. ist selbst ein Rezept)`, [{ pfad: `schritte[${i}].erzeuger.art`, text: tr`${art} nicht erlaubt` }]);
  });
}

// Alles, was ein Rezept vor dem Speichern und vor jedem Abspielen bestehen muss
export function rezeptPruefen(r: Pick<Rezept, "name" | "parameter" | "schritte" | "ergebnis">): void {
  befehleErlaubtPruefen(r);
  abgeschlossenPruefen(r);
  namenPruefen(r);
}

export function lesbarPruefen(r: Pick<Rezept, "name" | "version">): void {
  if (!rezeptLesbar(r)) throw new RezeptFehler("verboten", tr`Rezept „${r.name}“ v${r.version} ist mit einer neueren Formwerk-Version erstellt – nur lesbar`);
}
