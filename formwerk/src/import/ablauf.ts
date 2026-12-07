// Befehl „datei.importieren“ für alle Formate. Wege: Datei → Importieren / Strg+I
// (Dateidialog mit Filtern, mehrere Dateien), Ziehen und Ablegen aufs Fenster (ziehen.ts), Startfenster-Knopf, Fern-Methode
// datei.importieren {pfad, …Optionen}. Je Datei: erkennen (Endung + Kopf) → lesen (mit Fortschritt, Esc bricht ab) →
// kurzer Dialog wie Blender (nur Oberfläche: Einheit, Maßstab, Achse oben, auf den Boden, Ablage, Mehrteil, Ebene,
// Referenzbild/Relief – mit „ergibt 120 × 80 × 30 mm“) → einfügen, EIN Verlaufsschritt. Fehler je Datei werden
// gesammelt und am Ende berichtet; die letzte Wahl merkt sich Formwerk je Format.

import { stand } from "../app/zustand.ts";
import { Abbruch, aktiv, type Antwort, type Feld, type InfoZeile, type Kontext, meldung, type Quelle, starten, type WahlGruppe, type WahlOption } from "../befehle/rahmen.ts";
import { befehl } from "../befehle/register.ts";
import type { Box } from "../daten/ablage.ts";
import { befehlFrei, infoVon, kernNoetig, standPruefen } from "../fern/methoden-szene.ts";
import { lokaleHuelleFertig } from "../app/infos.ts";
import { FernFehler, type FernKontext } from "../fern/verteiler.ts";
import type { Handle, Info } from "../kern2/protokoll.ts";
import { importPlattform } from "../plattform.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { bildMasse, type Eingefuegt, type ImportKoerper, type ImportObjekt, koerperEinfuegen, kurvenEinfuegen, kurvenVersatz, netzEinfuegen, vorschauMasse } from "./einfuegen.ts";
import { EINHEIT_NAMEN, type Einheit, type Format, type FormatId, formatAusEndung, IMPORT_FILTER } from "./formate.ts";
import { abbruchVon, fehler, mitAbbruch, nachZeichnen, szenenBox } from "./hilfen.ts";
import { EBENEN, type EbenenWahl } from "./kurven.ts";
import { dateiLesen, type Gelesen, type ImportDatei } from "./lesen.ts";
import { BILD_BREITE_MAX, gemerkteOptionen, type ImportOptionen, MASSSTAB_GRENZEN, merkWerte, optionenPruefen, vorgabeOptionen } from "./optionen.ts";
import { ebenenPunkt, referenzbildAnlegen } from "./referenzbild.ts";
import { gebiet, komma, tr } from "../sprache/sprache.ts";

export type { ImportDatei } from "./lesen.ts";
export type { ImportKoerper, ImportObjekt } from "./einfuegen.ts";

export const BEFEHL = "datei.importieren";

export interface ImportErgebnis {
  datei: string; // Dateiname
  format: FormatId;
  koerper: ImportKoerper[]; // Körper und Netzkörper (mit Volumen)
  objekte: ImportObjekt[]; // alles Neue (auch Kurven, Referenzbild)
  warnungen: string[];
  relief?: boolean; // Bild geht ins Bild-Relief (startet nach dem Befehl)
}
export interface ImportFehler {
  datei: string;
  text: string;
  code?: string;
}
export interface ImportBericht {
  ergebnisse: ImportErgebnis[];
  fehler: ImportFehler[];
}

// Fortschritt als Meldung: höchstens so oft, sonst füllt er das Meldungs-Protokoll der Fernsteuerung
const FORTSCHRITT_MS = 1000;

// Auftrag für den nächsten Lauf (Ziehen und Ablegen, Fern, Tests) – statt des Dateidialogs
interface Auftrag {
  dateien: (ImportDatei | { name: string; pfad?: string | null; fehler: string })[];
  optionen?: Record<string, unknown>; // ungeprüft (Fern): je Datei gegen das Format geprüft
  dialog: boolean;
  signal?: AbortSignal;
  bericht?: ImportBericht;
}
let vorgabe: Auftrag | null = null;

// Einmalige Vorgabe für den nächsten Start (Testmodus: __fwImportVorgeben)
export function importVorgeben(dateien: ImportDatei[], o: { dialog?: boolean; optionen?: Record<string, unknown> } = {}) {
  vorgabe = { dateien, dialog: o.dialog ?? false, optionen: o.optionen };
}

// ── Dialog ────────────────────────────────────────────────────────────────────────────────────────────────
const opt = (wert: string, name: string, an: boolean, hinweis?: string): WahlOption => ({ wert, name, an, ...(hinweis && { hinweis }) });

function dialogFrage(name: string, g: Gelesen, o: ImportOptionen, rest: number, alleGleich: boolean): Omit<Parameters<Kontext["frage"]>[0], never> {
  const f = g.format;
  const gruppen: WahlGruppe[] = [];
  const felder: Feld[] = [];
  const raeumlich = g.art === "koerper" || g.art === "netz";
  const bildRef = g.art === "bild" && o.bildAls === "referenz";
  if (g.art === "bild") gruppen.push({ id: "bildAls", name: tr("Bild als"), ort: "seite", abschnitt: tr("Bild"), optionen: [opt("referenz", tr("Referenzbild"), o.bildAls === "referenz", tr("maßstäblich auf einer Ebene zum Nachzeichnen")), opt("relief", tr("Bild-Relief"), o.bildAls === "relief", tr("Lithophan / Farbwechsel-Relief (eigener Befehl)"))] });
  if (f.einheitWaehlbar && g.art !== "bild") {
    const ein: Einheit[] = f.einheit === "datei" ? ["datei", "mm", "cm", "m", "zoll"] : ["mm", "cm", "m", "zoll"];
    gruppen.push({ id: "einheit", name: tr("Einheit der Datei"), ort: "seite", abschnitt: tr("Größe"), kompakt: true, optionen: ein.map((e) => opt(e, EINHEIT_NAMEN[e], o.einheit === e)) });
  }
  if (g.art !== "bild" || bildRef) {
    if (bildRef) felder.push({ id: "bildBreite", name: tr("Breite"), art: "zahl", einheit: "mm", wert: Math.round(bildMasse(g.kopf, o)[0] * 100) / 100, min: 0.1, max: BILD_BREITE_MAX, ort: "seite", abschnitt: tr("Größe") });
    else felder.push({ id: "massstab", name: tr("Maßstab"), art: "zahl", einheit: "×", wert: o.massstab, min: MASSSTAB_GRENZEN.min, max: MASSSTAB_GRENZEN.max, ort: "seite", abschnitt: tr("Größe") });
  }
  if (raeumlich) gruppen.push({ id: "achse", name: tr("Oben ist"), ort: "seite", abschnitt: tr("Lage"), optionen: [opt("z", "Z", o.achse === "z", tr("CAD, STL, 3MF")), opt("y", "Y", o.achse === "y", tr("OBJ, glTF, FBX, Spiele-/Animationsprogramme"))] });
  if (g.art === "kurven" || bildRef) gruppen.push({ id: "ebene", name: tr("Ebene"), ort: "seite", abschnitt: tr("Lage"), optionen: (Object.keys(EBENEN) as EbenenWahl[]).map((e) => opt(e, EBENEN[e].name, o.ebene === e)) });
  if (g.art !== "bild" || bildRef) gruppen.push({ id: "ablage", name: tr("Ablage"), ort: "seite", abschnitt: tr("Lage"), optionen: [opt("rechts", tr("Rechts neben die Szene"), o.ablage === "rechts"), opt("mittig", tr("Mitte (Ursprung)"), o.ablage === "mittig"), opt("datei", tr("Lage aus der Datei"), o.ablage === "datei")] });
  if (raeumlich || (g.art === "kurven" && o.ebene !== "xy")) felder.push({ id: "aufsBett", name: tr("Auf den Boden legen"), art: "schalter", an: o.aufsBett, ort: "seite", abschnitt: tr("Lage") });
  if (g.art === "netz" && g.teile.length > 1) gruppen.push({ id: "teile", name: tr`${g.teile.length} Teile`, ort: "seite", abschnitt: tr("Teile"), optionen: [opt("einzeln", tr("je Teil ein Objekt"), o.teile === "einzeln"), opt("zusammen", "zusammen", o.teile === "zusammen")] });
  if (rest > 0) felder.push({ id: "alleGleich", name: tr`So auch für die übrigen ${rest} ${rest === 1 ? tr("Datei") : tr("Dateien")}`, art: "schalter", an: alleGleich, ort: "seite", abschnitt: tr("Weitere") });

  const info: InfoZeile[] = [{ name: tr("Format"), wert: f.name }];
  if ((g.art === "netz" || g.art === "kurven") && g.dateiEinheit && o.einheit === "datei") info.push({ name: tr("Datei"), wert: g.dateiEinheit });
  if (g.art === "netz") info.push({ name: tr("Inhalt"), wert: tr`${g.teile.length === 1 ? "1 Netz" : tr`${g.teile.length} Teile`} · ${g.teile.reduce((s, t) => s + (t.indizes ? t.indizes.length : t.positionen.length / 3) / 3, 0).toLocaleString(gebiet())} Dreiecke` });
  if (g.art === "koerper") info.push({ name: tr("Inhalt"), wert: tr`${g.teile.length} Körper${g.baugruppe ? tr` · Baugruppe, ${g.baugruppe.definitionen} verschiedene Teile` : ""}` });
  if (g.art === "koerper" && g.bezug) info.push({ name: tr("Export"), wert: tr("Bezug – „Im Export“ aus (je Teil in den Eigenschaften einschalten)") });
  if (g.art === "kurven") info.push({ name: tr("Inhalt"), wert: tr`${g.kurven.length.toLocaleString(gebiet())} Kurven` });
  if (g.art === "bild") info.push({ name: tr("Bild"), wert: `${g.kopf.breite} × ${g.kopf.hoehe} px${g.kopf.pxJeMm ? tr` · ${Math.round(g.kopf.pxJeMm * 25.4)} dpi` : ""}` });
  const v = g.art === "bild" && !bildRef ? null : vorschauMasse(g, o);
  if (v) {
    info.push({ name: tr("Ergibt"), wert: v.text });
    const groesst = Math.max(...v.masse);
    if (groesst < 1) info.push({ wert: tr("Sehr klein – stimmt die Einheit (m statt mm)?") });
    else if (groesst > 5000) info.push({ wert: tr("Sehr groß – stimmt die Einheit (mm statt m)?") });
  }
  for (const w of g.warnungen.slice(0, 4)) info.push({ wert: w });
  return {
    hinweis: tr`„${name}“ importieren – Enter übernimmt, Esc bricht ab`,
    punkt: false,
    felder,
    gruppen,
    info,
    fertigErlaubt: true,
  };
}

// Antwort in die Optionen übernehmen; true = fertig
function antwortAnwenden(a: Antwort, o: ImportOptionen, f: Format, setze: { alleGleich: boolean }): boolean {
  if (a.art === "fertig") return true;
  if (a.art === "wahl" && a.gruppe) {
    const r = optionenPruefen(f, { [a.gruppe]: a.wert });
    Object.assign(o, r.optionen);
  } else if (a.art === "feld") {
    if (a.feld === "alleGleich") setze.alleGleich = a.wert === true;
    else {
      const r = optionenPruefen(f, { [a.feld]: a.wert });
      Object.assign(o, r.optionen);
    }
  }
  return false;
}

// ── Befehl ────────────────────────────────────────────────────────────────────────────────────────────────
async function importieren(k: Kontext) {
  const v = vorgabe;
  vorgabe = null;
  let dateien = v?.dateien ?? null;
  if (!dateien) {
    if (k.quelle === "fern") throw fehler(tr("Per Fern ohne Dateidialog: datei.importieren {pfad}"));
    const gewaehlt = await mitAbbruch(importPlattform.waehlen(IMPORT_FILTER.map((x) => ({ name: x.name, endungen: x.endungen }))), k.signal);
    if (!gewaehlt?.length) return; // Dialog abgebrochen (Testmodus: nie ein Dialog)
    dateien = gewaehlt.map((x) => (x.daten ? { name: x.name, pfad: x.pfad, daten: x.daten } : { name: x.name, pfad: x.pfad, fehler: x.fehler ?? tr("nicht lesbar") }));
  }
  const dialog = v ? v.dialog : k.quelle === "nutzer";
  const fernSignal = v?.signal;
  const signal = fernSignal ? AbortSignal.any([k.signal, fernSignal]) : k.signal;
  const weiter = () => {
    k.signal.throwIfAborted();
    if (fernSignal?.aborted) throw abbruchVon(fernSignal);
  };
  // Infos aus dem Cache (infoVon, ohne Signal): Esc wartet nicht auf die Antwort, und der Abbruch bleibt ein Abbruch
  const info = (h: Handle): Promise<Info> =>
    mitAbbruch(infoVon(h), signal).catch((e: unknown) => {
      weiter();
      throw e;
    });
  let zuletzt = 0;
  const fortschritt = (text: string, sofort = false) => {
    const jetzt = Date.now();
    if (!sofort && jetzt - zuletzt < FORTSCHRITT_MS) return;
    zuletzt = jetzt;
    meldung.value = { text, art: "info" };
  };

  const bericht: ImportBericht = { ergebnisse: [], fehler: [] };
  if (v) v.bericht = bericht;
  const gleich = new Map<FormatId, ImportOptionen>(); // „So auch für die übrigen“ je Format
  let relief: ImportDatei | null = null;
  const texte: string[] = [];
  for (const [nr, d] of dateien.entries()) {
    const name = d.name.split(/[\\/]/).pop() || tr("Import");
    try {
      if ("fehler" in d) throw fehler(`„${name}“: ${d.fehler}`);
      if (dateien.length > 1) fortschritt(tr`Datei ${nr + 1} von ${dateien.length}: „${name}“ …`, true);
      const g = await dateiLesen(k, d, { fortschritt, info, weiter, signal });
      weiter();
      const f = g.format;
      // Gemerkte Wahl nur mit Dialog (der Nutzer sieht sie dort) – Fern und Tests bleiben bei Vorgabe + Parametern
      const o: ImportOptionen = { ...vorgabeOptionen(f), ...(dialog ? gemerkteOptionen(f, vorgabenLesen(BEFEHL)) : {}) };
      if (v?.optionen) {
        const r = optionenPruefen(f, v.optionen);
        if (r.fehler.length) throw fehler(`„${name}“: ${r.fehler.join(" · ")}`);
        Object.assign(o, r.optionen);
      }
      if (gleich.has(f.id)) Object.assign(o, gleich.get(f.id));
      else if (dialog) {
        const setze = { alleGleich: false };
        if (meldung.peek()?.art === "info") meldung.value = null; // „wird gelesen …“ ist erledigt – der Dialog zeigt den Rest
        const rest = dateien.slice(nr + 1).filter((x) => !("fehler" in x) && formatAusEndung(x.name)?.id === f.id).length;
        for (;;) {
          const a = await k.frage(dialogFrage(name, g, o, rest, setze.alleGleich));
          if (antwortAnwenden(a, o, f, setze)) break;
        }
        if (setze.alleGleich) gleich.set(f.id, { ...o });
        try {
          vorgabenMerken(BEFEHL, merkWerte(f, o));
        } catch {
          /* Merken ist Bequemlichkeit */
        }
      }
      weiter();
      const szene = await szenenBox(k.zustand().szene.objekte.values(), (h) => {
        const b = lokaleHuelleFertig(h);
        return b ? Promise.resolve(b) : info(h);
      });
      weiter();
      const u = { k, name, szene, info, weiter, fortschritt };
      let e: Eingefuegt;
      if (g.art === "koerper") e = await koerperEinfuegen(u, g, o);
      else if (g.art === "netz") e = await netzEinfuegen(u, g, o);
      else if (g.art === "kurven") e = await kurvenEinfuegen(u, g, o);
      else if (o.bildAls === "relief") {
        if (k.quelle === "fern") throw fehler(tr`„${name}“: Bild-Relief per Fern über relief.bild {bild: "${d.pfad ?? name}"}`);
        relief = d;
        e = { koerper: [], objekte: [], text: tr`„${name}“ geht ins Bild-Relief`, warnungen: [], zeichnen: [] };
      } else e = await referenzEinfuegen(name, g, o, szene);
      const warnungen = [...g.warnungen, ...e.warnungen];
      bericht.ergebnisse.push({ datei: name, format: f.id, koerper: e.koerper, objekte: e.objekte, warnungen, ...(relief === d && { relief: true }) });
      texte.push([e.text, ...warnungen].join(" · "));
      meldung.value = { text: texte[texte.length - 1], art: "info" };
      if (e.zeichnen.length || e.objekte.length) nachZeichnen(name, e.zeichnen);
    } catch (x) {
      if (x instanceof Abbruch || k.signal.aborted || fernSignal?.aborted || (x as { code?: unknown } | null)?.code === "abgebrochen") throw x;
      const text = x instanceof Error ? x.message : String(x);
      const code = (x as { code?: unknown } | null)?.code;
      // Eine einzelne Datei: Fehler wie bisher (Laufergebnis „fehler“ mit Code)
      if (dateien.length === 1) throw x;
      bericht.fehler.push({ datei: name, text, ...(typeof code === "string" && { code }) });
    }
  }
  if (dateien.length > 1) {
    const ok = bericht.ergebnisse.length;
    if (!ok) throw fehler(tr`Keine der ${dateien.length} Dateien importiert: ${bericht.fehler.map((x) => x.text).join(" · ")}`, bericht.fehler[0]?.code ?? "ungueltige_eingabe");
    const kopf = tr`${ok} von ${dateien.length} Dateien importiert`;
    meldung.value = bericht.fehler.length ? { text: [kopf, ...bericht.fehler.map((x) => x.text)].join(" · "), art: "fehler" } : { text: `${kopf} · ${texte.join(" · ")}`, art: "info" };
  }
  if (relief) {
    const r = relief;
    k.amEnde(() => {
      if (!k.signal.aborted) setTimeout(() => void reliefStarten(r), 0);
    });
  }
}

async function referenzEinfuegen(name: string, g: Extract<Gelesen, { art: "bild" }>, o: ImportOptionen, szene: Box | null): Promise<Eingefuegt> {
  const [breite, hoehe] = bildMasse(g.kopf, o);
  const b = { min: [-breite / 2, -hoehe / 2] as [number, number], max: [breite / 2, hoehe / 2] as [number, number] };
  const [u, v] = kurvenVersatz(b, szene, o.ebene, o);
  const r = await referenzbildAnlegen(name, g.daten, { breite, hoehe, ebene: o.ebene, mitte: ebenenPunkt(o.ebene, u, v) });
  return { koerper: [], objekte: [{ id: r.id, name, art: "referenzbild" }], text: tr`„${name}“ als Referenzbild ${komma(breite.toFixed(1))} × ${komma(hoehe.toFixed(1))} mm auf ${EBENEN[o.ebene].name} (kein Verlaufsschritt)`, warnungen: [], zeichnen: [] };
}

// Bild ins Bild-Relief: relief.bild starten und seinen Dateidialog einmal mit dieser Datei beantworten
async function reliefStarten(d: ImportDatei) {
  if (!befehl("relief.bild")) {
    meldung.value = { text: tr("Das Bild-Relief ist in diesem Build nicht da"), art: "fehler" };
    return;
  }
  const { reliefHaken } = await import("../relief/befehl.ts");
  const vorher = reliefHaken.waehlen;
  let benutzt = false;
  const einmal = async () => {
    benutzt = true;
    reliefHaken.waehlen = vorher;
    return { name: d.name.split(/[\\/]/).pop() || tr("Bild"), pfad: d.pfad ?? "", daten: d.daten };
  };
  reliefHaken.waehlen = einmal;
  // Fragt relief.bild gar nicht erst (Abbruch vorher), gilt der Haken nicht weiter
  void starten("relief.bild", { quelle: "nutzer" }).finally(() => {
    if (!benutzt && reliefHaken.waehlen === einmal) reliefHaken.waehlen = vorher;
  });
}

/**
 * Importiert Dateien ohne Dateidialog als Befehl „datei.importieren“ (je Datei ein Verlaufsschritt, Esc bricht ab).
 * Nur, wenn kein Befehl läuft (code „belegt“) – dann nimmt der Befehl die Vorgabe noch synchron in starten(), und kein
 * späterer Start kann sie erwischen. dialog: der kurze Import-Dialog je Datei (Ziehen und Ablegen); sonst gelten die
 * gemerkten bzw. mitgegebenen Optionen.
 */
export async function dateienImportieren(dateien: Auftrag["dateien"], o: { quelle?: Quelle; signal?: AbortSignal; dialog?: boolean; optionen?: Record<string, unknown> } = {}): Promise<ImportBericht> {
  const a = aktiv.peek();
  if (a) throw Object.assign(new Error(tr`„${a.name}“ läuft noch – Importieren geht erst danach`), { code: "belegt" });
  const v: Auftrag = { dateien, dialog: o.dialog ?? false, signal: o.signal, optionen: o.optionen };
  vorgabe = v;
  const laeuft = starten(BEFEHL, { quelle: o.quelle ?? "nutzer" });
  if (vorgabe === v) vorgabe = null; // gilt nur für genau diesen Start
  const lauf = await laeuft;
  if (lauf.status === "fertig" && v.bericht) return v.bericht;
  if (lauf.status === "fehler") throw Object.assign(new Error(lauf.meldung ?? tr("Import gescheitert")), { code: lauf.code });
  if (lauf.status === "fertig") throw new Error(tr("Import ohne Ergebnis beendet"));
  throw new Abbruch(lauf.grund ?? (o.signal?.aborted ? abbruchVon(o.signal).grund : "nutzer"));
}

// Eine Datei (bisherige Schnittstelle): Ergebnis der Datei, Fehler als Ausnahme
export async function dateiImportieren(datei: ImportDatei, o: { quelle?: Quelle; signal?: AbortSignal; dialog?: boolean; optionen?: Record<string, unknown> } = {}): Promise<ImportErgebnis> {
  const b = await dateienImportieren([datei], o);
  if (!b.ergebnisse[0]) throw new Error(tr("Import ohne Ergebnis beendet"));
  return b.ergebnisse[0];
}

// Ergebnis der Fern-Methode datei.importieren (FernErgebnisse["datei.importieren"] in fern/protokoll.ts, additiv erweitert)
export interface ImportBild {
  pfad: string;
  koerper: ImportKoerper[];
  warnungen: string[];
  stand: number;
  format?: FormatId;
  objekte?: ImportObjekt[];
}

const FERN_OPTIONEN = ["einheit", "massstab", "achse", "aufsBett", "ablage", "teile", "ebene", "bildBreite", "bildAls"] as const;

/**
 * Oberflächen-Seite der Fern-Methode datei.importieren {pfad, erwarteterStand?, einheit?, massstab?, achse?, aufsBett?,
 * ablage?, teile?, ebene?, bildBreite?}: den Pfad hat der Transport geprüft, die Datei der Kleber gelesen; die Params hat
 * _intern.pruefen schon mit dem zod-Schema geprüft. Läuft als Befehl mit quelle „fern“ – ohne Dialog, der Nutzer sieht den
 * Import und kann ihn mit Esc abbrechen. Ein Bild wird Referenzbild (Relief: relief.bild).
 */
export async function importFern(roh: unknown, kx: FernKontext): Promise<ImportBild> {
  const r = (roh && typeof roh === "object" ? roh : {}) as { params?: Record<string, unknown>; daten?: unknown };
  const p = r.params ?? {};
  const pfad = p.pfad;
  const erwartet = p.erwarteterStand;
  if (typeof pfad !== "string" || !pfad || !(r.daten instanceof Uint8Array) || (erwartet !== undefined && typeof erwartet !== "number")) {
    throw new FernFehler("params", tr("datei.importieren: pfad und Dateidaten fehlen"));
  }
  const optionen: Record<string, unknown> = {};
  for (const x of FERN_OPTIONEN) if (p[x] !== undefined) optionen[x] = p[x];
  befehlFrei(tr("Importieren"));
  standPruefen(erwartet as number | undefined);
  await kernNoetig(kx);
  // Während des Wartens auf den Kern kann der Nutzer etwas begonnen haben – starten() bräche es sonst ab
  befehlFrei(tr("Importieren"));
  standPruefen(erwartet as number | undefined);
  try {
    const e = await dateiImportieren({ name: pfad, pfad, daten: r.daten }, { quelle: "fern", signal: kx.signal, optionen });
    return { pfad, koerper: e.koerper, warnungen: e.warnungen, stand: stand.peek(), format: e.format, objekte: e.objekte };
  } catch (e) {
    if (e instanceof Abbruch) throw new FernFehler("abgebrochen", tr`Import abgebrochen – nichts übernommen`, { durch: e.grund, stand: stand.peek() });
    const text = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: unknown }).code;
    throw new FernFehler("befehl_fehler", tr`Importieren: ${text}`, { text, ...(typeof code === "string" && { kernCode: code }), stand: stand.peek() });
  }
}

export const importBefehl = importieren;
