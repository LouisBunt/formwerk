// Bearbeiten-Oberfläche der Erzeuger und Merkmale (auch „verwaist“). Reine Helfer für Eigenschaften, Outliner und Befehlsleiste (die UI-Dateien importieren keine Werkzeuge) und die
// Einstiege, die aus der Oberfläche starten:
// - Erzeuger-Zeile „Erzeuger · Gehäuse · Breite 100 · … · Parameter ändern“ (Einstieg c), Outliner-Doppelklick (d) und
//   Umschalt+E (b, Befehl erzeuger.bearbeiten – verteilt nach erzeuger.art; die Ausführung kommt aus erzeuger/ablauf.ts).
//   Gesperrt (skaliert, gespiegelt, neuere Version …): der Knopf ist aus und nennt den Grund, Doppelklick und Umschalt+E
//   melden ihn – nichts startet, nichts ändert sich. Seit 0.8.6 ohne Druckhilfen und Passproben.
// - Merkmale: Liste mit Zustand; verwaiste zeigen „verwaist – neu platzieren oder löschen“. Löschen ist der interne
//   Befehl merkmal.entfernen (EIN Schritt, Undo stellt her); neu platzieren startet die Funktion des Merkmals
//   (merkmalBedienungAnmelden – Inlay, später „Bohrung als Merkmal“), sonst ist der Knopf aus.
// - Kontextleiste (statt der früheren Knöpfe der leeren Befehlsleiste): die Werkzeuge zur Auswahl aus den Katalog-Daten (befehle/kontext.ts);
//   ab zwei Körpern Vereinen U, Abziehen von ‚Ziel‘, Schneiden vorn, das Ziel steht im Knopf (wie verbinden.ts es wählt:
//   der erste gewählte Körper). Mit einem Körper gibt es keinen der drei; mit Erzeuger „Parameter ändern“ vorn.
// Fern: Parameter ändern geht über erzeuger.setzen; die Knöpfe hier sind reine Oberfläche.

import { z } from "zod";
import { k as kernVon, zustand } from "../app/zustand.ts";
import { aktiv, feldArt, type Kontext, type LaufErgebnis, meldung, starten } from "../befehle/rahmen.ts";
import { auswahlLage, type FlaechenArt, kontextWerkzeuge, PARAMETER_AENDERN } from "../befehle/kontext.ts";
import type { Anordnung } from "../app/ui/leisten.ts";
import { alleBefehle, ausfuehrungSetzen, type Befehl, befehl, befehlAnmelden } from "../befehle/register.ts";
import { testmodus } from "../diagnose/testschnittstelle.ts";
import { mitObjekt, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { inGefuehrt } from "../befehle/fassung.ts";

// Die Werkstatt behält ihr Wort („parametrisch“), „Geführt“ sagt es in Alltagssprache (befehle/fassung.ts)
const WERKSTATT_TEXTE = { nichtParametrisch: (name: string) => tr`„${name}“ ist nicht parametrisch – nur direkt bearbeitbar` } as const;
import { drehung, EINS, matMal, skalierung, verschiebung } from "../werkzeuge/mathe.ts";
import { type MerkmalArt, merkmalArtAnmelden, merkmaleNachrechnen, merkmalEntfernen } from "../werkzeuge/merkmale.ts";
import { booleanWahl } from "../werkzeuge/verbinden.ts";
import { erzeugerAusfuehrung, erzeugerBearbeitenAnmelden, erzeugerBearbeitenAusfuehrung, fragenMitWerten } from "./ablauf.ts";
import { bearbeitbar, erzeugerAnmelden, erzeugerDef, erzeugerPlugin, erzeugerTitel } from "./registry.ts";
import { satzAufloesen } from "./satz.ts";
import type { BeliebigerErzeuger, Parameter } from "./typen.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;

export const BEARBEITEN = "erzeuger.bearbeiten";
export const MERKMAL_ENTFERNEN = "merkmal.entfernen";

// Ferngesteuert ändern Klicks nichts (wie Outliner und Ansicht): der Fern-Befehl liest Auswahl und Szene
const fernAktiv = () => aktiv.peek()?.quelle === "fern";
const zahl = (v: number) => v.toLocaleString(gebiet(), { maximumFractionDigits: 3 });

// Starten aus der Oberfläche wie nutzerStarten (tastatur.ts): eine Ablehnung ohne Folgefrage wird zur Meldung
function oberflaecheStarten(id: string, parameter?: unknown): Promise<LaufErgebnis> {
  return starten(id, parameter === undefined ? {} : { parameter }).then((r) => {
    if (r.status === "fertig" && r.abgelehnt) meldung.value = { text: `${befehl(id)?.name ?? id}: ${r.abgelehnt.grund}`, art: "info" };
    return r;
  });
}

// ── Erzeuger-Zeile (Eigenschaften, Einstieg c) ───────────────────────────────────────────────────────────────

export interface ErzeugerZeile {
  art: string;
  name: string; // „Gehäuse“ (Definition), sonst die Art
  kurz: string; // Kurzfassung der Parameter („Breite 100 · Tiefe 60 · Höhe 40“), sonst leer
  bearbeitbar: boolean;
  grund: string | null; // warum nicht (skaliert, gespiegelt, neuere Version, Merkmale …)
  satz: { teile: { id: string; name: string; rolle: string }[]; hinweise: string[] } | null;
  // Gesperrt, weil sein Plugin fehlt (aus, entfernt, nie installiert): welches – die Anzeige bietet Einschalten an
  pluginFehlt: { id: string; name: string } | null;
}

// Optional an der Definition: eigene Kurzfassung („8 TE · 6 Bauteile“). Fehlt sie, nennt die Zeile die ersten drei
// Zahlenfelder der Leiste mit ihrem aktuellen Wert.
type MitKurz = { kurz?: (p: Parameter) => string };

export function erzeugerKurz(def: BeliebigerErzeuger, p: Parameter): string {
  const eigen = (def as BeliebigerErzeuger & MitKurz).kurz;
  if (typeof eigen === "function") {
    try {
      return String(eigen.call(def, p));
    } catch {
      return "";
    }
  }
  if (!def.fragen) return "";
  try {
    const f = fragenMitWerten(def.fragen(p), p);
    return f.felder
      .filter((x) => feldArt(x) === "zahl" && x.ort !== "seite" && typeof x.wert === "number" && Number.isFinite(x.wert))
      .slice(0, 3)
      .map((x) => `${x.name} ${zahl(x.wert!)}${x.einheit && x.einheit !== "mm" ? ` ${x.einheit}` : ""}`)
      .join(" · ");
  } catch {
    return "";
  }
}

// Die Zahlenwerte eines Erzeugers für das Werte-Raster der Werkstatt: die Zahlenfelder der Leiste mit ihrem
// aktuellen Wert, höchstens `max`. Gesperrte Erzeuger zeigen ihre Werte trotzdem, soweit sie lesbar sind.
export interface ErzeugerWert {
  name: string;
  text: string;
  einheit?: string;
}
export function erzeugerWerte(o: SzObjekt | undefined, max = 8): ErzeugerWert[] {
  const e = o && "erzeuger" in o ? o.erzeuger : undefined;
  if (!e) return [];
  const def = erzeugerDef(e.art);
  if (!def?.fragen || e.version !== def.version) return [];
  const r = def.schema.safeParse(e.parameter);
  if (!r.success) return [];
  try {
    const f = fragenMitWerten(def.fragen(r.data), r.data);
    return f.felder
      .filter((x) => feldArt(x) === "zahl" && typeof x.wert === "number" && Number.isFinite(x.wert))
      .slice(0, max)
      .map((x) => ({ name: x.name, text: zahl(x.wert!), ...(x.einheit && { einheit: x.einheit }) }));
  } catch {
    return [];
  }
}

export function erzeugerZeile(s: Szene, o: SzObjekt | undefined): ErzeugerZeile | null {
  if (!o) return null;
  const e = "erzeuger" in o ? o.erzeuger : undefined;
  if (!e) return null;
  const def = erzeugerDef(e.art);
  const b = bearbeitbar(o);
  let kurz = "";
  if (b.ok) kurz = erzeugerKurz(b.def, b.p);
  else if (def && e.version === def.version) {
    const r = def.schema.safeParse(e.parameter); // gesperrt, aber lesbar (skaliert …): die Werte stehen trotzdem da
    if (r.success) kurz = erzeugerKurz(def, r.data);
  }
  let satz: ErzeugerZeile["satz"] = null;
  if (o.art === "koerper" && e.satz) {
    try {
      const a = satzAufloesen(s, o.id);
      satz = { teile: a.mitglieder.map((m) => ({ id: m.id, name: m.name, rolle: m.erzeuger?.satz?.rolle ?? "" })), hinweise: a.hinweise };
    } catch {
      satz = null;
    }
  }
  return { art: e.art, name: def?.name ?? erzeugerTitel(e.art), kurz, bearbeitbar: b.ok, grund: b.ok ? null : b.grund, satz, pluginFehlt: !b.ok && b.sperre === "plugin_fehlt" ? (erzeugerPlugin(e) ?? null) : null };
}

// ── Merkmale ───────────────────────────────────────────────────────────────────────────────────────────

// Was die Funktion eines Merkmals (Inlay-Tasche, später Bohrung) für die Eigenschaften anmeldet
export interface MerkmalBedienung {
  art: string;
  name: string; // „Inlay-Tasche“
  // Startet die Funktion so, dass sie das verwaiste Merkmal neu platziert und es in EINEM Schritt ersetzt (Id bleibt)
  neuPlatzieren?(objekt: string, merkmal: string): void;
}
const merkmalBedienungen = new Map<string, MerkmalBedienung>();
export function merkmalBedienungAnmelden(b: MerkmalBedienung): void {
  if (merkmalBedienungen.has(b.art)) throw new Error(tr`Merkmal-Bedienung doppelt angemeldet: ${b.art}`);
  merkmalBedienungen.set(b.art, b);
}
export const merkmalBedienungAbmelden = (art: string): void => void merkmalBedienungen.delete(art); // Plugins beim Abmelden, Tests

export const VERWAIST = tr("verwaist – neu platzieren oder löschen");

export interface MerkmalZeile {
  id: string;
  art: string;
  name: string;
  orte: number;
  verwaist: boolean;
  text: string; // „aktiv“ bzw. VERWAIST
  neuPlatzieren: string | null; // null = möglich, sonst der Grund
  loeschen: string | null;
}

export function merkmalZeilen(o: SzObjekt | undefined): MerkmalZeile[] {
  if (o?.art !== "koerper" || !o.merkmale?.length) return [];
  return o.merkmale.map((m) => {
    const b = merkmalBedienungen.get(m.art);
    const verwaist = m.verwaist === true;
    const name = b?.name ?? m.art;
    return {
      id: m.id,
      art: m.art,
      name,
      orte: m.orte.length,
      verwaist,
      text: verwaist ? VERWAIST : "aktiv",
      neuPlatzieren: !verwaist ? tr("nicht verwaist") : b?.neuPlatzieren ? null : tr`Neu platzieren kommt mit der Funktion für „${name}“ – bis dahin löschen und neu anlegen`,
      loeschen: verwaist ? null : tr("Hier lassen sich nur verwaiste Merkmale löschen"),
    };
  });
}

export const verwaisteMerkmale = (o: SzObjekt | undefined): number => (o?.art === "koerper" ? (o.merkmale ?? []).filter((m) => m.verwaist).length : 0);

export function merkmalLoeschen(objekt: string, merkmal: string): Promise<LaufErgebnis> | null {
  if (fernAktiv()) return null;
  return oberflaecheStarten(MERKMAL_ENTFERNEN, { objekt, merkmal });
}

export function merkmalNeuPlatzieren(objekt: string, merkmal: string): void {
  if (fernAktiv()) return;
  const o = zustand.peek().szene.objekte.get(objekt);
  const m = merkmalZeilen(o).find((x) => x.id === merkmal);
  if (!m) return;
  const b = merkmalBedienungen.get(m.art);
  if (m.neuPlatzieren || !b?.neuPlatzieren) {
    meldung.value = { text: m.neuPlatzieren ?? tr`„${m.name}“ lässt sich nicht neu platzieren`, art: "info" };
    return;
  }
  b.neuPlatzieren(objekt, merkmal);
}

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

// Befehl merkmal.entfernen (intern, nur aus den Eigenschaften): ein VERWAISTES Merkmal löschen – EIN Schritt, Undo
// stellt es wieder her. Ein verwaistes Merkmal ist nicht abgezogen: das Handle bleibt, nur die Liste wird kürzer (ist es
// das letzte, fällt basis weg). Aktive Merkmale löscht hier niemand – das änderte Geometrie und Tags (Maße, Inlays).
export async function merkmalEntfernenAusfuehrung(k: Kontext): Promise<void> {
  const p = k.parameter as { objekt?: unknown; merkmal?: unknown } | undefined;
  if (typeof p?.objekt !== "string" || typeof p.merkmal !== "string") throw fehler(tr("Merkmal löschen: Objekt und Merkmal fehlen"));
  const vorher = k.zustand();
  const o = vorher.szene.objekte.get(p.objekt);
  if (o?.art !== "koerper") throw fehler(tr`Objekt „${p.objekt}“ gibt es nicht (mehr)`);
  const m = o.merkmale?.find((x) => x.id === p.merkmal);
  if (!m) throw fehler(tr`„${o.name}“ hat dieses Merkmal nicht (mehr)`);
  if (!m.verwaist) throw fehler(tr`„${o.name}“: Merkmal „${merkmalBedienungen.get(m.art)?.name ?? m.art}“ ist nicht verwaist – hier lassen sich nur verwaiste löschen`);
  const neu = await merkmalEntfernen(k.kern, o, m.id, { signal: k.signal, belegen: (h) => k.belegen(h) });
  const jetzt = k.zustand();
  if (jetzt.szene.objekte.get(o.id) !== o) throw fehler(tr`„${o.name}“ hat sich inzwischen geändert – erneut versuchen`);
  k.uebernehmen(tr`Merkmal „${merkmalBedienungen.get(m.art)?.name ?? m.art}“ gelöscht`, { szene: mitObjekt(jetzt.szene, neu), auswahl: jetzt.auswahl });
}

// ── Einstieg: was „bearbeiten“ für ein Objekt heißt ──────────────────────────────────────────────────────────

export type Einstieg =
  | { art: "erzeuger"; id: string } // Erzeuger des Rahmens: erzeuger.bearbeiten {id}
  | { art: "gesperrt"; id: string; grund: string } // hat einen Erzeuger, geht aber gerade nicht (Meldung)
  | { art: "nichts"; id: string; grund: string }; // flach, kein Körper, unbekannt

export function einstieg(s: Szene, id: string): Einstieg {
  const o = s.objekte.get(id);
  if (!o) return { art: "nichts", id, grund: tr("Objekt nicht gefunden") };
  const ez = erzeugerZeile(s, o);
  if (!ez) return { art: "nichts", id, grund: inGefuehrt() ? tr`„${o.name}“ hat keine Maße zum Ändern – nur direkt bearbeitbar` : WERKSTATT_TEXTE.nichtParametrisch(o.name) };
  return ez.bearbeitbar ? { art: "erzeuger", id } : { art: "gesperrt", id, grund: ez.grund ?? tr`„${o.name}“ lässt sich nicht bearbeiten` };
}

// Marke hinter dem Namen im Outliner: parametrisch (✎, gesperrt blass), verwaiste Merkmale (!).
// Bewusst ohne Kurzfassung und ohne Export-Prüfung – der Outliner rendert bei jeder Auswahl alle Zeilen. Die Prüfung
// je Erzeuger (Schema samt Listen-JSON) merkt sich das Objekt: Szene-Objekte sind eingefroren, jede Änderung ist
// ein neues Objekt (Erzeuger-Arten melden sich beim Start an, nicht später).
const markeJe = new WeakMap<SzObjekt, { zeichen: string; titel: string; warn: boolean; gesperrt: boolean } | null>();
export function outlinerMarke(_s: Szene, o: SzObjekt): { zeichen: string; titel: string; warn: boolean; gesperrt: boolean } | null {
  const v = verwaisteMerkmale(o);
  if (v) return { zeichen: "!", titel: tr`${v === 1 ? tr("Ein Merkmal ist") : tr`${v} Merkmale sind`} verwaist – neu platzieren oder löschen (Eigenschaften)`, warn: true, gesperrt: false };
  const e = "erzeuger" in o ? o.erzeuger : undefined;
  if (!e) return null;
  const gemerkt = markeJe.get(o);
  if (gemerkt !== undefined) return gemerkt;
  const b = bearbeitbar(o);
  const m = b.ok ? { zeichen: "✎", titel: tr`${b.def.name} – Doppelklick: Parameter ändern`, warn: false, gesperrt: false } : { zeichen: "✎", titel: b.grund, warn: false, gesperrt: true };
  if (Object.isFrozen(o)) markeJe.set(o, m);
  return m;
}

// „Parameter ändern“ (Eigenschaften, c)
export function parameterAendern(id: string): Promise<LaufErgebnis> | null {
  if (fernAktiv()) return null;
  const e = einstieg(zustand.peek().szene, id);
  if (e.art !== "erzeuger") {
    meldung.value = { text: e.grund, art: "info" };
    return null;
  }
  return oberflaecheStarten(BEARBEITEN, { id });
}

// Doppelklick im Outliner (d): Erzeuger öffnen; gesperrt oder flach → nur die Meldung, ein laufender
// Befehl wird dafür nicht abgebrochen
export function outlinerDoppelklick(id: string): Promise<LaufErgebnis> | null {
  return parameterAendern(id);
}

// ── Knöpfe und Vorschläge der leeren Befehlsleiste ───────────────────────────────────────────────────────────

export interface AuswahlKnopf {
  id: string;
  name: string;
  symbol: string;
  beschreibung: string;
  gesperrt?: string; // Grund – der Knopf ist dann aus
}

// Kontextleiste (befehle/kontext.ts): die Werkzeuge zur Auswahl aus den Katalog-Daten. Ab zwei Körpern
// stehen Vereinen, „Abziehen von ‚Ziel‘“ und Schneiden vorn (das Ziel wie verbinden.ts es wählt: der erste
// gewählte Körper); ohne gültiges Ziel entfallen die drei. Bei einem Körper mit Erzeuger steht „Parameter ändern“ vorn
// – gesperrt (skaliert, gespiegelt …) mit Grund im Knopf.
const KOMBINIEREN = new Set(["koerper.vereinen", "koerper.abziehen", "koerper.schneiden"]);

export function auswahlKnoepfe(z: Zustand, flaechenArt?: FlaechenArt, befehle: readonly Befehl[] = alleBefehle(), anordnung?: Anordnung): AuswahlKnopf[] {
  const s = z.szene;
  const l = auswahlLage(z, flaechenArt);
  let wahl: ReturnType<typeof booleanWahl> | null = null;
  if (l.lage === "mehrere") {
    try {
      wahl = booleanWahl(s, z.auswahl.objekte);
    } catch {
      wahl = null; // kein Ziel – die Kombinieren-Knöpfe entfallen
    }
  }
  const aus: AuswahlKnopf[] = [];
  for (const b of kontextWerkzeuge(l, befehle, anordnung)) {
    if (KOMBINIEREN.has(b.id)) {
      if (!wahl) continue;
      const abziehen = b.id === "koerper.abziehen";
      aus.push({ id: b.id, name: abziehen ? tr`Abziehen von ‚${wahl.ziel.name}‘` : b.name, symbol: b.symbol, beschreibung: abziehen ? tr`Die übrigen gewählten Körper von „${wahl.ziel.name}“ abziehen` : b.beschreibung });
    } else if (b.id === PARAMETER_AENDERN) {
      const g = bearbeitbar(s.objekte.get(l.koerper[0]));
      aus.push({ id: b.id, name: tr("Parameter ändern"), symbol: b.symbol, beschreibung: b.beschreibung, ...(!g.ok && { gesperrt: g.grund }) });
    } else aus.push({ id: b.id, name: b.leistenName?.replace("\u00ad", "") ?? b.name, symbol: b.symbol, beschreibung: b.beschreibung });
  }
  return aus;
}

// ── Anmelden ─────────────────────────────────────────────────────────────────────────────────────────────────

let angemeldet = false;
// In start.tsx nach katalogAnmelden: Umschalt+E mit Hülle, interner Befehl
// merkmal.entfernen, im Testmodus die E2E-Hilfen window.__fwBearbeiten
export function bearbeitenAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  erzeugerBearbeitenAnmelden(); // Skript-Hilfe (fern: false → erzeuger.setzen) und die Ausführung aus dem Erzeuger-Rahmen
  ausfuehrungSetzen(BEARBEITEN, erzeugerBearbeitenAusfuehrung);
  if (!befehl(MERKMAL_ENTFERNEN))
    befehlAnmelden({ id: MERKMAL_ENTFERNEN, name: tr("Merkmal löschen"), suchbegriffe: ["merkmal löschen", "verwaist"], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten", symbol: "✕", beschreibung: tr("Ein verwaistes Merkmal löschen (Eigenschaften)"), intern: true, nichtInLeiste: true });
  ausfuehrungSetzen(MERKMAL_ENTFERNEN, merkmalEntfernenAusfuehrung);
  if (testmodus()) e2eHilfenEinrichten();
}

// ── Testmodus: Hilfen für e2e/erzeuger.spec.ts (nur mit FORMWERK_TEST=1) ─────────────────────────────────────

const AUFBAU_HILFEN = { mitObjekt, merkmaleNachrechnen, skalierung, verschiebung, drehung, matMal, EINS };
export interface E2EBearbeiten {
  // Test-Erzeuger anmelden: Definition + Befehl (sichtbar in der Suche, Gruppe „erzeuger“)
  erzeuger(fabrik: (zod: typeof z) => BeliebigerErzeuger): void;
  merkmalArt(a: MerkmalArt): void;
  // Aufbau im Befehlsrahmen (Handles belegt bis zum Schritt) – z. B. ein skaliertes Objekt oder ein verwaistes Merkmal
  aufbau(f: (k: Kontext, h: typeof AUFBAU_HILFEN) => Promise<void>): Promise<LaufErgebnis>;
  objekt(id: string): unknown; // JSON des Objekts (erzeuger, merkmale, einlagen …)
  volumen(id: string): Promise<number>;
}
declare global {
  interface Window {
    __fwBearbeiten?: E2EBearbeiten;
  }
}
function e2eHilfenEinrichten(): void {
  window.__fwBearbeiten = {
    erzeuger(fabrik) {
      const def = fabrik(z);
      erzeugerAnmelden(def);
      if (!befehl(def.befehl)) befehlAnmelden({ id: def.befehl, name: def.name, suchbegriffe: [def.art], gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "□", beschreibung: tr`${def.name} (Test)`, nichtInLeiste: true });
      ausfuehrungSetzen(def.befehl, erzeugerAusfuehrung(def));
    },
    merkmalArt: (a) => merkmalArtAnmelden(a),
    aufbau(f) {
      if (!befehl("test.e2eAufbau")) befehlAnmelden({ id: "test.e2eAufbau", name: tr("Aufbau"), suchbegriffe: [], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: tr("Test"), intern: true, nichtInLeiste: true });
      ausfuehrungSetzen("test.e2eAufbau", (k) => (k.parameter as (k: Kontext) => Promise<void>)(k));
      return starten("test.e2eAufbau", { parameter: (k: Kontext) => f(k, AUFBAU_HILFEN) });
    },
    objekt: (id) => JSON.parse(JSON.stringify(zustand.peek().szene.objekte.get(id) ?? null)),
    async volumen(id) {
      const o = zustand.peek().szene.objekte.get(id) as Koerper | undefined;
      if (o?.art !== "koerper") return NaN;
      return (await kernVon().anfrage("info", { handle: o.handle })).volumen;
    },
  };
}
