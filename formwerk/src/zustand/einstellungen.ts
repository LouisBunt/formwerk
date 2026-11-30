// Nutzer-Einstellungen: geprüft mit zod, gespeichert im localStorage der App (pro Nutzer, nicht im Projekt), dazu
// „zuletzt benutzt“ je Befehl. Seit 0.8.6 ohne Drucker, Material und eingemessene Werte:
// Spiele und Zugaben sind Parameter mit Startwert (daten/startwerte.ts).

import { computed, effect, signal } from "@preact/signals";
import { gefuehrtQuelle } from "../befehle/fassung.ts";
import { befehl } from "../befehle/register.ts";
import { beiStandardAenderung, type Belegung, fuerAnordnung, standardBelegung, zusammenfuehren } from "../befehle/tasten.ts";
import { anordnung } from "../app/ui/leisten.ts";
import { ALT_BEFEHLE } from "../erzeuger/alt-arten.ts";
import { istHell } from "../stil/farbwelten.ts";
import { type BohrungVorgaben, EIGENE_WELTEN_MAX, type EigeneWelt, type Einstellungen, einstellungenLesen, EinstellungenSchema, FARBWELT_STANDARD, type FarbweltId, type OberflaechenFach, type ParamWert, type ThemaDaten, type ThemaFach, THEMA_VERSION, themaAufloesen, themaFachLesen, type WeltWahl, weltWahlVon } from "../daten/schema.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

const SCHLUESSEL = "formwerk.einstellungen";

// Nichts gespeichert = frischer Nutzerordner (null, für den Willkommensschritt); ein kaputter Speicher gilt als bestehender Nutzer
function laden(): Einstellungen {
  try {
    const roh = localStorage.getItem(SCHLUESSEL);
    // „null“ als Text ist kein leerer Speicher, sondern ein gespeicherter (kaputter) Wert
    return einstellungenLesen(roh === null ? null : (JSON.parse(roh) ?? {}));
  } catch {
    return einstellungenLesen({});
  }
}

export const einstellungen = signal<Einstellungen>(laden());
// Texte in zwei Fassungen (befehle/fassung.ts) folgen der gewählten Anordnung: „Geführt“ in Alltagssprache
gefuehrtQuelle(() => anordnung(einstellungen.peek()) === "gefuehrt");

export function einstellen<K extends keyof Einstellungen>(k: K, v: Einstellungen[K]) {
  einstellungen.value = { ...einstellungen.value, [k]: v };
}

// ── App-Rahmen: Belegung, Thema, Einheit, Zurücksetzen je Bereich ───────────────────────────────────────
// Wirksame Tastenbelegung: Standard + eigene Änderungen (tastatur.ts, Menü, Einstellungen)
const standard = signal(standardBelegung()); // Kern-Tasten und die der angemeldeten Plugins
beiStandardAenderung(() => void (standard.value = standardBelegung()));
// Eigene Tasten für Plugin-Befehle, die es gerade nicht gibt (Plugin aus oder entfernt), zählen nicht. Fehlen kann nur
// ein Befehl aus einer Zelle (bruecke.ts zellenBefehl: „erzeuger.…“ oder die alte Kennung eines ausgezogenen Erzeugers,
// z. B. „gridfinity.behaelter“) – Aktionen der Oberfläche (tastatur.ts) stehen gar nicht im Register, Kern-Befehle
// immer. befehl() hängt am Register-Stand: lädt das Plugin wieder, gilt die Taste wieder.
const tasteZaehlt = (id: string) => !(id.startsWith("erzeuger.") || ALT_BEFEHLE.has(id)) || befehl(id) !== undefined;
export const belegung = computed<readonly Belegung[]>(() =>
  fuerAnordnung(zusammenfuehren(standard.value, einstellungen.value.tasten, { bekannt: tasteZaehlt }), anordnung(einstellungen.value) === "gefuehrt", einstellungen.value.tasten));
export const tastenSetzen = (t: readonly Belegung[]) => einstellen("tasten", t.map((x) => ({ ...x })));

// Farbwelt (Oberflächen-Fach „thema“, v 2): lesen (aufgelöst für die wirksame Welt) und teilweise ändern. Akzent und
// 3D-Fläche gelten je Welt (`welt`, sonst die gewählte); `null` nimmt den Wert der Welt. Ist eine eigene Welt (1.0) wirksam,
// ändern Akzent und 3D-Fläche sie selbst.
// Hell/dunkel des Systems (1.0, „folgt dem System“): prefers-color-scheme – Electron spiegelt darin nativeTheme
export const systemDunkel = signal(true);
if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  systemDunkel.value = mq.matches;
  mq.addEventListener?.("change", (e) => void (systemDunkel.value = e.matches));
}
export const themaFach = computed<ThemaFach>(() => themaFachLesen(einstellungen.value));
export const thema = computed<ThemaDaten>(() => themaAufloesen(themaFach.value, systemDunkel.value));
function fachSchreiben(daten: ThemaFach) {
  const e = einstellungen.peek();
  einstellungen.value = { ...e, oberflaeche: { ...e.oberflaeche, thema: { v: THEMA_VERSION, daten } as unknown as OberflaechenFach } };
}
// Welt wählen (eine der fünf oder „eigen:<id>“). Mit „folgt dem System“ gilt die Wahl für den gerade wirksamen Modus.
export function weltWaehlen(wahl: WeltWahl) {
  const f = themaFach.peek();
  if (f.system) return fachSchreiben({ ...f, system: { ...f.system, [systemDunkel.peek() ? "dunkel" : "hell"]: wahl } });
  const { eigen: _e, ...ohne } = f;
  if (wahl.startsWith("eigen:")) fachSchreiben({ ...ohne, eigen: wahl.slice(6) });
  else fachSchreiben({ ...ohne, farbwelt: wahl as FarbweltId });
}
export function themaSetzen(teil: { farbwelt?: FarbweltId; akzent?: string | null; hintergrund?: string | null; speedLines?: boolean }) {
  if (teil.farbwelt !== undefined) weltWaehlen(teil.farbwelt);
  const f = themaFach.peek();
  const t = thema.peek();
  if (t.eigen && teil.farbwelt === undefined) {
    const e = { ...t.eigen };
    if (teil.akzent) e.akzent = teil.akzent;
    if (teil.hintergrund !== undefined) teil.hintergrund === null ? delete e.hintergrund : (e.hintergrund = teil.hintergrund);
    return fachSchreiben({ ...f, eigene: (f.eigene ?? []).map((x) => (x.id === e.id ? e : x)), speedLines: teil.speedLines ?? f.speedLines });
  }
  const welt = t.farbwelt;
  const w = { ...f.je[welt] };
  if (teil.akzent !== undefined) teil.akzent === null ? delete w.akzent : (w.akzent = teil.akzent);
  if (teil.hintergrund !== undefined) teil.hintergrund === null ? delete w.hintergrund : (w.hintergrund = teil.hintergrund);
  const je = { ...f.je, [welt]: w };
  if (Object.keys(w).length === 0) delete je[welt];
  fachSchreiben({ ...f, je, speedLines: teil.speedLines ?? f.speedLines });
}

// ── Eigene Farbwelten (1.0): anlegen (aus der wirksamen Welt), ändern, löschen ─────────────────────────────────
export function eigeneWeltAnlegen(vorlage: { grundton: string; akzent: string; name?: string }): EigeneWelt | null {
  const f = themaFach.peek();
  const eigene = f.eigene ?? [];
  if (eigene.length >= EIGENE_WELTEN_MAX) return null;
  let n = eigene.length + 1;
  while (eigene.some((e) => e.name === `Eigene Welt ${n}`)) n++;
  const id = `w${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`.slice(0, 24);
  const neu: EigeneWelt = { id, name: vorlage.name ?? tr`Eigene Welt ${n}`, grundton: vorlage.grundton, akzent: vorlage.akzent };
  fachSchreiben({ ...f, eigene: [...eigene, neu] });
  weltWaehlen(`eigen:${id}`);
  return neu;
}
export function eigeneWeltAendern(id: string, teil: Partial<Omit<EigeneWelt, "id">>) {
  const f = themaFach.peek();
  fachSchreiben({ ...f, eigene: (f.eigene ?? []).map((e) => (e.id === id ? { ...e, ...teil, ...(teil.name !== undefined && { name: teil.name.trim().slice(0, 40) || e.name }) } : e)) });
}
// Löschen: war sie gewählt (auch in „folgt dem System“), gilt wieder die Farbwelt davor bzw. Hell/Standard
export function eigeneWeltLoeschen(id: string) {
  const f = themaFach.peek();
  const eigene = (f.eigene ?? []).filter((e) => e.id !== id);
  const weg = (w: WeltWahl, sonst: WeltWahl): WeltWahl => (w === `eigen:${id}` ? sonst : w);
  const { eigen, system, eigene: _alt, ...rest } = f;
  fachSchreiben({ ...rest, ...(eigene.length && { eigene }), ...(eigen && eigen !== id && { eigen }), ...(system && { system: { hell: weg(system.hell, "hell"), dunkel: weg(system.dunkel, f.farbwelt === "hell" ? FARBWELT_STANDARD : f.farbwelt) } }) });
}
// „Hell/dunkel folgt dem System“ an (die gewählte Welt gilt im passenden Modus, die andere Seite bekommt Hell bzw. Schwarz & Lavendel) oder aus
export function systemFolgen(an: boolean) {
  const f = themaFach.peek();
  if (!an) {
    const { system: _s, ...rest } = f;
    return fachSchreiben(rest);
  }
  const jetzt = weltWahlVon(f);
  const hellJetzt = jetzt === "hell" || (jetzt.startsWith("eigen:") && !!f.eigene?.find((e) => `eigen:${e.id}` === jetzt && istHell(e.grundton)));
  fachSchreiben({ ...f, system: hellJetzt ? { hell: jetzt, dunkel: f.farbwelt === "hell" ? FARBWELT_STANDARD : f.farbwelt } : { hell: "hell", dunkel: jetzt } });
}
export function systemWeltSetzen(modus: "hell" | "dunkel", wahl: WeltWahl) {
  const f = themaFach.peek();
  if (f.system) fachSchreiben({ ...f, system: { ...f.system, [modus]: wahl } });
}


// Längen in der gewählten Einheit anzeigen (gerechnet wird immer in mm): „12,5 mm“ bzw. „0,492 in“
export const ZOLL_MM = 25.4;
export function massText(mm: number, einheit = einstellungen.value.einheit): string {
  const zoll = einheit === "zoll";
  const v = zoll ? mm / ZOLL_MM : mm;
  return `${v.toLocaleString(gebiet(), { maximumFractionDigits: zoll ? 3 : 2 })} ${zoll ? "in" : "mm"}`;
}

// Bereiche des Einstellungsfensters und ihre Felder – „Zurücksetzen“ stellt genau diese auf den Standard
export const BEREICH_FELDER = {
  allgemein: ["einheit", "raster", "winkelRaster", "autosave", "autosaveMinuten", "sicherungen", "zuletztAnzahl", "startfenster", "einfuehrung", "update", "slicer"],
  aussehen: ["maus", "fangen", "fangArten", "fangRadius", "uiSkalierung", "schriftGroesse"],
  tasten: ["tasten"],
  plugins: [], // Einstellungen → Plugins: An/Aus führt der Hauptprozess (plugins.json), hier gibt es nichts zurückzusetzen
} as const satisfies Record<string, readonly (keyof Einstellungen)[]>;
export type Bereich = keyof typeof BEREICH_FELDER;
export function bereichZuruecksetzen(b: Bereich) {
  const std = einstellungenLesen({});
  const e = { ...einstellungen.peek() } as Record<string, unknown>;
  for (const k of BEREICH_FELDER[b]) e[k] = std[k];
  // auch die Anordnung; eigene Farbwelten (1.0) bleiben erhalten, gewählt ist danach wieder der Standard
  const eigene = themaFach.peek().eigene;
  if (b === "aussehen") e.oberflaeche = { ...einstellungen.peek().oberflaeche, thema: eigene?.length ? ({ v: THEMA_VERSION, daten: { farbwelt: FARBWELT_STANDARD, je: {}, speedLines: true, eigene } } as unknown as OberflaechenFach) : undefined, layout: undefined };
  einstellungen.value = e as Einstellungen;
}

// Bohrungs-Vorgaben teilweise ändern (der Befehl merkt sich Größe, Typ, Passung … nach dem Übernehmen). Das Feld
// bleibt neben befehlsVorgaben bestehen: typisiert, mit Standardwerten, und alte Einstellungen lesen es weiter.
export function bohrungMerken(teil: Partial<BohrungVorgaben>) {
  einstellen("bohrung", { ...einstellungen.peek().bohrung, ...teil });
}

// ── Vorgaben je Befehl („zuletzt benutzt“, vorgaben.merken/lesen) ──────────────────────────────────────────
const VORGABEN_SCHEMA = EinstellungenSchema.shape.befehlsVorgaben;
const kopie = (v: ParamWert): ParamWert => (Array.isArray(v) ? [v[0], v[1], v[2]] : v);

// Die gemerkten Werte eines Befehls (Kopie; {} wenn keine). Liest reaktiv – in Komponenten und computed nutzbar.
export function vorgabenLesen(befehlId: string): Record<string, ParamWert> {
  const alle = einstellungen.value.befehlsVorgaben;
  const w = Object.hasOwn(alle, befehlId) ? alle[befehlId] : undefined;
  return w ? Object.fromEntries(Object.entries(w).map(([k, v]) => [k, kopie(v as ParamWert)])) : {};
}

// Ein Wert, wie ihn das Schema beim Laden annimmt (Name und ParamWert)
function vorgabeGueltig(befehlId: string, name: string, wert: ParamWert): boolean {
  const w = VORGABEN_SCHEMA.parse({ [befehlId]: { [name]: wert } })[befehlId];
  return w !== undefined && Object.hasOwn(w, name);
}

// Werte eines Befehls merken: ergänzt die bisherigen, ein ungültiger Wert lässt den alten stehen. Zuletzt Gemerktes
// rückt ans Ende (Befehl wie Wert) – bei den Grenzen fällt das am längsten Unbenutzte zuerst weg. Geprüft wird mit
// demselben Schema wie beim Laden, im Speicher steht also, was der nächste Start liest. Rückgabe: die Namen, die
// nicht gemerkt wurden (ungültiger Name oder Wert, Grenze). Eine ungültige Befehls-Id ist ein Programmierfehler.
export function vorgabenMerken(befehlId: string, werte: Readonly<Record<string, ParamWert>>): string[] {
  if (!Object.hasOwn(VORGABEN_SCHEMA.parse({ [befehlId]: {} }), befehlId)) throw new TypeError(tr`Ungültige Befehls-Id „${befehlId}“ für vorgabenMerken`);
  const e = einstellungen.peek();
  const alt = e.befehlsVorgaben;
  const gueltig = Object.entries(werte).filter(([k, v]) => vorgabeGueltig(befehlId, k, v));
  const namen = new Set(gueltig.map(([k]) => k));
  const bisher = Object.entries((Object.hasOwn(alt, befehlId) && alt[befehlId]) || {}).filter(([k]) => !namen.has(k));
  const andere = Object.entries(alt).filter(([k]) => k !== befehlId);
  const neu = VORGABEN_SCHEMA.parse(Object.fromEntries([...andere, [befehlId, Object.fromEntries([...bisher, ...gueltig])]]));
  const gemerkt = (Object.hasOwn(neu, befehlId) && neu[befehlId]) || {};
  const abgelehnt = Object.keys(werte).filter((k) => !Object.hasOwn(gemerkt, k) || JSON.stringify(gemerkt[k]) !== JSON.stringify(werte[k]));
  if (JSON.stringify(Object.entries(neu)) !== JSON.stringify(Object.entries(alt))) einstellungen.value = { ...e, befehlsVorgaben: neu };
  return abgelehnt;
}

effect(() => {
  const json = JSON.stringify(einstellungen.value);
  try {
    localStorage.setItem(SCHLUESSEL, json);
  } catch {
    /* gesperrter Speicher: Einstellungen gelten dann nur für diese Sitzung */
  }
});
