// Schriftkatalog des Renderers (Text zu Objekt): Liste der Systemschriften
// (Desktop: electron/schriften.cjs über das Preload; Browser: queryLocalFonts), eigene Schriftdateien, Suche, Auflösen
// eines gespeicherten Namens und das Öffnen mit fontkit (dynamisch geladen – das Paket kommt erst mit dem
// Text-Befehl in den Speicher).
// Neu installierte Schriften: schriftenEinlesen() bei jedem Start des Text-Befehls (der Hauptprozess liest nur
// geänderte Dateien neu). Geöffnete Schriften bleiben in einem kleinen Zwischenspeicher (Noto CJK sind 20–30 MB).

import type { Font, FontCollection } from "fontkit";
import { type SchriftAchse, type SchriftListe, schriftPlattform, type SchriftSchnitt } from "../plattform.ts";
import { tr } from "../sprache/sprache.ts";

export type { SchriftAchse, SchriftSchnitt };
export interface SchriftEintrag extends SchriftSchnitt {
  quelle: "system" | "datei";
}
export interface SchriftBericht {
  anzahl: number;
  ordner: string[];
  ohneUmrisse: number;
  fehler: number;
  dauerMs: number;
  meldung?: string; // nicht erreichbar (Browser ohne Erlaubnis …)
}
// Woher Liste und Bytes kommen (Tests setzen eine eigene Quelle)
export interface SchriftQuelle {
  liste(): Promise<SchriftListe | null>;
  lesen(pfad: string): Promise<Uint8Array>;
}

export class SchriftFehler extends Error {
  code = "ungueltige_eingabe" as const;
  constructor(text: string) {
    super(text);
    this.name = "SchriftFehler";
  }
}

const PLATTFORM: SchriftQuelle = { liste: () => schriftPlattform.liste(), lesen: (p) => schriftPlattform.lesen(p) };
let quelle: SchriftQuelle = PLATTFORM;
let system: SchriftEintrag[] = [];
let bericht: SchriftBericht | null = null;
let laufend: Promise<SchriftBericht> | null = null;
const dateien = new Map<string, SchriftEintrag[]>(); // eigene Dateien: Pfad → Schnitte
const OFFEN_MAX = 8; // geöffnete Dateien im Speicher
const offen = new Map<string, Promise<Font | FontCollection>>();
const varianten = new Map<string, Font>();

/** Tests: eigene Quelle (null = wieder die Plattform). Leert Liste und Zwischenspeicher. */
export function schriftQuelleSetzen(q: SchriftQuelle | null): void {
  quelle = q ?? PLATTFORM;
  sofort.clear();
  system = [];
  bericht = null;
  laufend = null;
  dateien.clear();
  offen.clear();
  varianten.clear();
}

export const schriftenBericht = (): SchriftBericht | null => bericht;

/** Systemschriften (neu) einlesen. Gleichzeitige Aufrufe teilen sich einen Lauf. */
export function schriftenEinlesen(): Promise<SchriftBericht> {
  if (laufend) return laufend;
  const lauf = (async () => {
    try {
      const l = await quelle.liste();
      if (!l) {
        system = [];
        return (bericht = { anzahl: 0, ordner: [], ohneUmrisse: 0, fehler: 0, dauerMs: 0, meldung: tr("Systemschriften sind hier nicht erreichbar – eigene Schriftdatei angeben") });
      }
      const alt = new Map(system.map((e) => [`${e.pfad}#${e.index}`, `${e.groesse}|${e.zeit}`]));
      system = l.schriften.map((s) => ({ ...s, achsen: s.achsen ?? [], quelle: "system" as const }));
      // Geänderte (Größe, Zeit) oder entfernte Dateien nicht weiter aus dem Speicher bedienen
      const neu = new Map(system.map((e) => [`${e.pfad}#${e.index}`, `${e.groesse}|${e.zeit}`]));
      const jetzt = new Set([...neu.keys()].filter((k) => !alt.has(k) || alt.get(k) === neu.get(k)));
      for (const k of alt.keys())
        if (!jetzt.has(k)) {
          const pfad = k.slice(0, k.lastIndexOf("#"));
          offen.delete(pfad);
          for (const v of [...varianten.keys()]) if (v.startsWith(`${pfad}#`)) varianten.delete(v);
        }
      for (const k of [...sofort.keys()]) if (!jetzt.has(k.slice(0, k.indexOf("|"))) && !dateien.has(k.slice(0, k.lastIndexOf("#", k.indexOf("|"))))) sofort.delete(k);
      return (bericht = { anzahl: system.length, ordner: l.ordner, ohneUmrisse: l.ohneUmrisse.length, fehler: l.fehler.length, dauerMs: l.dauerMs });
    } catch (e) {
      return (bericht = { anzahl: system.length, ordner: [], ohneUmrisse: 0, fehler: 0, dauerMs: 0, meldung: tr`Schriften ließen sich nicht einlesen: ${e instanceof Error ? e.message : String(e)}` });
    }
  })();
  laufend = lauf;
  void lauf.finally(() => {
    if (laufend === lauf) laufend = null;
  });
  return lauf;
}

/** Alle bekannten Schnitte: System, dann eigene Dateien. */
export const schriftListe = (): SchriftEintrag[] => [...system, ...[...dateien.values()].flat()];

// ── Suche ───────────────────────────────────────────────────────────────────────────────────────────────

export const normal = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, " ").trim();
const dateiname = (p: string) => p.split(/[\\/]/).pop() ?? p;

function wertung(e: SchriftEintrag, anfrage: string, woerter: string[]): number | null {
  const name = normal(e.name);
  const alles = `${name} ${normal(e.familie)} ${normal(e.postscript)} ${normal(dateiname(e.pfad))}`;
  if (!woerter.every((w) => alles.includes(w))) return null;
  if (name === anfrage) return 0;
  if (name.startsWith(anfrage)) return 1;
  const teile = name.split(" ");
  if (woerter.every((w) => teile.some((t) => t.startsWith(w)))) return 2;
  return 3;
}

/** Schnitte zur Anfrage (alle Wörter müssen in Name, Familie, PostScript-Name oder Dateiname stehen), beste zuerst. */
export function schriftSuchen(anfrage: string, max = 40, liste: readonly SchriftEintrag[] = schriftListe()): SchriftEintrag[] {
  const a = normal(anfrage);
  const woerter = a ? a.split(" ") : [];
  const treffer: [number, SchriftEintrag][] = [];
  for (const e of liste) {
    const w = woerter.length ? wertung(e, a, woerter) : 3;
    if (w !== null) treffer.push([w, e]);
  }
  // Ohne Anfrage alphabetisch, sonst beste Wertung, dann kürzester Name (der „eigentliche“ Schnitt zuerst)
  treffer.sort((x, y) => x[0] - y[0] || (woerter.length ? x[1].name.length - y[1].name.length : 0) || x[1].name.localeCompare(y[1].name, "de"));
  return treffer.slice(0, max).map((t) => t[1]);
}

/** Gespeicherten Namen auflösen: genau (Name oder PostScript-Name), sonst der beste Suchtreffer. */
export function schriftAufloesen(name: string, liste: readonly SchriftEintrag[] = schriftListe()): SchriftEintrag | null {
  const n = normal(name);
  if (!n) return null;
  return liste.find((e) => normal(e.name) === n) ?? liste.find((e) => e.postscript && normal(e.postscript) === n) ?? schriftSuchen(name, 1, liste)[0] ?? null;
}

// ── Öffnen ──────────────────────────────────────────────────────────────────────────────────────────────

let fk: Promise<typeof import("fontkit")> | null = null;
const fontkit = () => (fk ??= import("fontkit"));

const istSammlung = (x: Font | FontCollection): x is FontCollection => Array.isArray((x as FontCollection).fonts);

// Farbschriften (COLR + CPAL): fontkit liefert dafür Farbglyphen ohne Umriss. Für den Druck zählt der Umriss – die
// Tabelle wird darum in einer Kopie umbenannt („COLR“ → „COLx“, Offsets bleiben), fontkit liest dann die glyf/CFF-
// Umrisse. Glyphen, deren Umriss nur in den Farbebenen steckt (COLR v0 mit leerem Grundglyph), setzt farbEbenen()
// aus den Ebenen zusammen (dafür bleibt die Originalschrift daneben). Nur sfnt, Sammlungen und WOFF – WOFF2
// kodiert Tags als Index, dort bleibt es bei fontkits Verhalten.
const tagBei = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
export function ohneFarbtabelle(b: Uint8Array): Uint8Array | null {
  if (b.length < 12) return null;
  const sig = tagBei(b, 0);
  const verzeichnisse: { start: number; anzahl: number; groesse: number }[] = [];
  if (sig === "ttcf") {
    const n = Math.min(u32(b, 8), 256);
    for (let i = 0; i < n && 16 + 4 * i <= b.length; i++) {
      const o = u32(b, 12 + 4 * i);
      if (o + 12 <= b.length) verzeichnisse.push({ start: o + 12, anzahl: u16(b, o + 4), groesse: 16 });
    }
  } else if (sig === "wOFF") verzeichnisse.push({ start: 44, anzahl: u16(b, 12), groesse: 20 });
  else if (sig === "OTTO" || sig === "true" || u32(b, 0) === 0x10000) verzeichnisse.push({ start: 12, anzahl: u16(b, 4), groesse: 16 });
  let kopie: Uint8Array | null = null;
  for (const v of verzeichnisse)
    for (let i = 0; i < v.anzahl; i++) {
      const o = v.start + i * v.groesse;
      if (o + 4 > b.length) break;
      if (tagBei(b, o) !== "COLR") continue;
      kopie ??= b.slice();
      kopie[o + 3] = 0x78; // „x“
    }
  return kopie;
}
const farbe = new WeakMap<Font, Font>(); // umrissene Schrift → Original mit COLR (für die Ebenen)

/** Ebenen eines Farbglyphs (Glyph-Ids), sonst [] – nur für Schriften, deren COLR-Tabelle ohneFarbtabelle versteckt hat. */
export function farbEbenen(f: Font): ((id: number) => number[]) | undefined {
  const o = farbe.get(f);
  if (!o) return undefined;
  return (id) => {
    try {
      const l = (o.getGlyph(id) as unknown as { layers?: { glyph: { id: number } }[] }).layers;
      return l ? l.map((x) => x.glyph.id).filter((x) => x !== id) : [];
    } catch {
      return [];
    }
  };
}

function farbeMerken(roh: Font | FontCollection, umriss: Font | FontCollection) {
  if (istSammlung(roh) && istSammlung(umriss)) roh.fonts.forEach((f, i) => umriss.fonts[i] && farbe.set(umriss.fonts[i], f));
  else if (!istSammlung(roh) && !istSammlung(umriss)) farbe.set(umriss, roh);
}

async function erzeugen(bytes: Uint8Array): Promise<Font | FontCollection> {
  const { create } = await fontkit();
  const ohne = ohneFarbtabelle(bytes);
  if (!ohne) return create(bytes);
  const umriss = create(ohne);
  farbeMerken(create(bytes), umriss);
  return umriss;
}

async function oeffnen(pfad: string, daten?: Uint8Array): Promise<Font | FontCollection> {
  let p = offen.get(pfad);
  if (!p) {
    p = (async () => {
      const bytes = daten ?? (await quelle.lesen(pfad));
      try {
        return await erzeugen(bytes);
      } catch (e) {
        throw new SchriftFehler(tr`${dateiname(pfad)} ist keine lesbare Schrift (${e instanceof Error ? e.message : String(e)})`);
      }
    })();
    offen.set(pfad, p);
    p.catch(() => offen.delete(pfad));
    while (offen.size > OFFEN_MAX) offen.delete(offen.keys().next().value!);
  } else {
    offen.delete(pfad); // zuletzt benutzt ans Ende
    offen.set(pfad, p);
  }
  return p;
}

/** Schnitt `index` aus Bytes (Tests, eigene Dateien im Browser). */
export async function schriftAusDaten(daten: Uint8Array, index = 0): Promise<Font> {
  return schnittVon(await erzeugen(daten), index, tr("Datei"));
}

function schnittVon(f: Font | FontCollection, index: number, name: string): Font {
  if (!istSammlung(f)) {
    if (index !== 0) throw new SchriftFehler(tr`${name} enthält nur einen Schnitt (Index ${index} gibt es nicht)`);
    return f;
  }
  const s = f.fonts[index];
  if (!s) throw new SchriftFehler(tr`${name} enthält ${f.fonts.length} Schnitte – Index ${index} gibt es nicht`);
  return s;
}

/** Eigene Schriftdatei (Pfad) laden: alle Schnitte mit Namen und Achsen (für Liste und Index). */
export async function schriftDatei(pfad: string, daten?: Uint8Array): Promise<SchriftEintrag[]> {
  const vorhanden = dateien.get(pfad);
  if (vorhanden && !daten) return vorhanden;
  if (daten) offen.delete(pfad);
  let f: Font | FontCollection;
  try {
    f = await oeffnen(pfad, daten);
  } catch (e) {
    throw e instanceof SchriftFehler ? e : new SchriftFehler(tr`Schriftdatei ${pfad}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const schnitte = istSammlung(f) ? f.fonts : [f];
  const format = istSammlung(f) ? "ttc" : (f.type || "").toLowerCase();
  const eintraege = schnitte.map((s, index): SchriftEintrag => ({
    name: s.fullName || [s.familyName, s.subfamilyName].filter(Boolean).join(" ") || `${dateiname(pfad)} ${index}`,
    familie: s.familyName ?? "",
    stil: s.subfamilyName ?? "",
    postscript: s.postscriptName ?? "",
    pfad,
    index,
    format,
    achsen: Object.entries(s.variationAxes ?? {}).map(([tag, a]) => ({ tag, name: a.name, min: a.min, standard: a.default, max: a.max })),
    quelle: "datei",
  }));
  dateien.set(pfad, eintraege);
  return eintraege;
}

const varianteSchluessel = (e: Pick<SchriftEintrag, "pfad" | "index">, achsen: Record<string, number>) =>
  `${e.pfad}#${e.index}|${Object.keys(achsen).sort().map((k) => `${k}=${achsen[k]}`).join(",")}`;

/** Schnitt öffnen, bei variablen Schriften mit diesen Achswerten (nur vorhandene Achsen, auf ihren Bereich begrenzt). */
// Zuletzt geöffnete Schnitte (mit den angefragten Achsen) für den synchronen Plan des Erzeugers
const sofort = new Map<string, Font>();
const sofortSchluessel = (e: Pick<SchriftEintrag, "pfad" | "index">, achsen: Record<string, number>) => varianteSchluessel(e, achsen);

/** Schon geöffnet? Dann sofort (ohne Laden) – sonst null. */
export function schriftSofort(e: Pick<SchriftEintrag, "pfad" | "index">, achsen: Record<string, number> = {}): Font | null {
  return sofort.get(sofortSchluessel(e, achsen)) ?? null;
}

export async function schriftOeffnen(e: Pick<SchriftEintrag, "pfad" | "index" | "name">, achsen: Record<string, number> = {}): Promise<Font> {
  const f = await variante(e, achsen);
  const k = sofortSchluessel(e, achsen);
  sofort.delete(k);
  sofort.set(k, f);
  while (sofort.size > 8) sofort.delete(sofort.keys().next().value!); // hält die Bytes der Schrift (CJK: 20–30 MB)
  return f;
}

async function variante(e: Pick<SchriftEintrag, "pfad" | "index" | "name">, achsen: Record<string, number>): Promise<Font> {
  const basis = schnittVon(await oeffnen(e.pfad), e.index, e.name);
  const da = basis.variationAxes ?? {};
  const wirksam: Record<string, number> = {};
  for (const [tag, wert] of Object.entries(achsen)) {
    const a = da[tag];
    if (!a || !Number.isFinite(wert)) continue;
    const w = Math.min(a.max, Math.max(a.min, wert));
    if (w !== a.default) wirksam[tag] = w;
  }
  if (!Object.keys(wirksam).length) return basis;
  const k = varianteSchluessel(e, wirksam);
  let v = varianten.get(k);
  if (!v) {
    v = basis.getVariation(wirksam);
    const o = farbe.get(basis);
    if (o) farbe.set(v, o);
    varianten.set(k, v);
    while (varianten.size > 32) varianten.delete(varianten.keys().next().value!);
  }
  return v;
}

/** Achsen eines Schnitts: aus der Liste, sonst (Browser-Liste, eigene Datei) aus der geöffneten Schrift. */
export async function achsenVon(e: SchriftEintrag): Promise<SchriftAchse[]> {
  if (e.achsen.length || (e.quelle === "system" && e.format !== "lokal")) return e.achsen;
  const f = await schriftOeffnen(e);
  return Object.entries(f.variationAxes ?? {}).map(([tag, a]) => ({ tag, name: a.name, min: a.min, standard: a.default, max: a.max }));
}
