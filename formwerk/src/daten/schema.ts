// Schemas (zod) für Einstellungen und Projektformat 3 – geprüft wird beim Laden, nie blind vertraut.
//
// Projekt (Format 2 bis 0.8.x, 3 seit 0.8.6 „druckerfrei“) = 3MF-Container (app/projekt.ts):
//   3D/3dmodel.model            Netz; als Build-Items nur die druckbaren Körper (für jeden Slicer lesbar)
//   Metadata/formwerk.json      `Projekt` unten (Szene + Manifest)
//   Formwerk/shapes/<hash>.brep B-Rep je Shape (BinBRep ohne Triangulation; WASM-Kern: brep-text)
//
// Die Szene ist flach: Objekte mit Platzierungsmatrix, Gruppen und Komponenten verweisen per Id.
// Flächen-/Kantentags stehen beim Shape, in der Reihenfolge, die der Kern bei „schreiben“ liefert –
// damit überleben Auswahl, Flächenfarben, Maße und (später) Gelenke das Speichern.

import { z } from "zod";
import { GEWINDE_ARTEN, GROESSEN, LOCH_TYPEN, PASSUNGEN } from "./normteile.ts";
import { Rezept, REZEPT_GRENZEN } from "./rezept.ts";
import { STARTWERTE } from "./startwerte.ts";
import { SLICER_STANDARD, SLICER_WAHL } from "./slicer.ts";
import { normieren } from "../befehle/tasten.ts";
import { VERSION } from "../version.ts";
import { ANKER_KANTEN_MAX } from "../werkzeuge/punktanker.ts";
import { formatZuNeuText, neuereAppText } from "./projektformat.ts";
import { tr } from "../sprache/sprache.ts";

const zahl = z.number().finite();
export const Vec3 = z.tuple([zahl, zahl, zahl]);
// Spaltenweise wie three.js; affin (letzte Zeile 0 0 0 1) und umkehrbar. Ungleichmäßige Skalierung ist in der
// Szene erlaubt – erst „einbacken“ im Kern verlangt starr/gleichmäßig (Protokoll v2, Matrix4).
export const Matrix4 = z
  .array(zahl)
  .length(16)
  .refine((m) => Math.abs(m[3]) < 1e-9 && Math.abs(m[7]) < 1e-9 && Math.abs(m[11]) < 1e-9 && Math.abs(m[15] - 1) < 1e-9, tr("Matrix ist nicht affin"))
  .refine((m) => Math.abs(m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])) > 1e-12, tr("Matrix ist nicht umkehrbar"));
export const EINHEIT: z.infer<typeof Matrix4> = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const Id = z.string().min(1).max(64);
const Tag = z.number().int().positive();
const Farbe = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const Hash = z.string().regex(/^[0-9a-f]{64}$/); // SHA-256 des Shape-Inhalts

const laenge = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
export const EbeneSchema = z
  .object({ ursprung: Vec3, normale: Vec3, xRichtung: Vec3 })
  .refine((e) => Math.abs(laenge(e.normale) - 1) < 1e-6 && Math.abs(laenge(e.xRichtung) - 1) < 1e-6, tr("Ebenen-Achsen müssen Einheitsvektoren sein"))
  .refine((e) => Math.abs(e.normale[0] * e.xRichtung[0] + e.normale[1] * e.xRichtung[1] + e.normale[2] * e.xRichtung[2]) < 1e-6, tr("xRichtung muss senkrecht zur Normale stehen"));

// ── Einstellungen (pro Nutzer, nicht im Projekt) ───────────────────────────────
// Zugaben (normteile.ts Zugabe): mm auf Ø bzw. Tiefe, Startwerte aus daten/startwerte.ts
const zugabeFeld = (start: number, min = -1) => z.number().min(min).max(2).default(start);
export const ZugabeSchema = z.object({
  loch: zugabeFeld(STARTWERTE.zugabe.loch),
  kopf: zugabeFeld(STARTWERTE.zugabe.kopf),
  kopfTiefe: zugabeFeld(STARTWERTE.zugabe.kopfTiefe),
  sechskant: zugabeFeld(STARTWERTE.zugabe.sechskant),
  mutterTiefe: zugabeFeld(STARTWERTE.zugabe.mutterTiefe),
  einschmelz: zugabeFeld(STARTWERTE.zugabe.einschmelz),
  kernloch: zugabeFeld(STARTWERTE.zugabe.kernloch),
  opferschicht: zugabeFeld(STARTWERTE.zugabe.opferschicht, 0),
});

// Vorgaben des Bohrungs-Befehls: die zuletzt gewählten Optionen (die Tiefe nicht – ein neuer Start ist „durch“).
// Namen wie in normteile.ts / bohrgeometrie.ts (LochOptionen).
export const BohrungVorgabenSchema = z.object({
  groesse: z.enum(GROESSEN).default("M3"), // Wahl-Wert „M2.5“, Anzeige „M2,5“
  typ: z.enum(LOCH_TYPEN).default("durchgang"),
  passung: z.enum(PASSUNGEN).default("normal"), // nur Durchgang/Schaft
  gewindeArt: z.enum(GEWINDE_ARTEN).default("schneiden"), // nur Typ „gewinde“
  ende: z.enum(["wand", "alles"]).default("wand"), // „durch“ endet am ersten Austritt bzw. geht durch den ganzen Körper
  seite: z.enum(["hier", "gegenueber"]).default("hier"), // wo Kopf, Mutter bzw. Einsatz sitzen
  mutter: z.boolean().default(false), // Kopftypen: Mutterfalle auf der Gegenseite
  mutterFlach: z.boolean().default(false), // ISO 4035 statt ISO 4032
  tropfen: z.enum(["auto", "an", "aus"]).default("auto"),
  opferschicht: z.boolean().default(true), // automatisch, wenn eine Tasche zum Boden zeigt
  // Zugaben als Werte (Abschnitt „Zugaben“) und „Zugaben aus (Normmaß)“ für Slicer mit Lochausgleich
  zugabe: ZugabeSchema.prefault({}),
  zugabenAus: z.boolean().default(false),
});
export type BohrungVorgaben = z.infer<typeof BohrungVorgabenSchema>;

// ── Bausteine für Einstellungen und Erzeuger ───────────────────────────────────
// Parameterwert eines Erzeugers/Merkmals bzw. einer gemerkten Vorgabe. Listen sind JSON-Text,
// darum ist ein Text höchstens LISTEN_JSON_GRENZE Bytes (UTF-8) groß.
export const LISTEN_JSON_GRENZE = 64 * 1024;
const utf8 = new TextEncoder();
export const textBytes = (t: string) => utf8.encode(t).length;
const unterGrenze = (t: string) => t.length * 3 <= LISTEN_JSON_GRENZE || textBytes(t) <= LISTEN_JSON_GRENZE; // kurz: sicher, ohne Kodieren
const ParamText = z.string().refine(unterGrenze, tr`Text über ${LISTEN_JSON_GRENZE / 1024} KB`);
export const ParamWert = z.union([zahl, ParamText, z.boolean(), Vec3]);
export type ParamWert = z.infer<typeof ParamWert>;

// Freier JSON-Wert (Oberflächen-Speicher): nur endliche Zahlen, schlichte Objekte, begrenzte Tiefe
export type JsonWert = null | boolean | number | string | JsonWert[] | { [k: string]: JsonWert };
const JSON_TIEFE = 32;
export function istJsonWert(x: unknown, tiefe = 0): x is JsonWert {
  if (x === null || typeof x === "boolean" || typeof x === "string") return true;
  if (typeof x === "number") return Number.isFinite(x);
  if (tiefe >= JSON_TIEFE || typeof x !== "object") return false;
  if (Array.isArray(x)) return x.every((y) => istJsonWert(y, tiefe + 1));
  const proto = Object.getPrototypeOf(x);
  return (proto === Object.prototype || proto === null) && Object.values(x).every((y) => istJsonWert(y, tiefe + 1));
}
const jsonUnterGrenze = (x: unknown, grenze = LISTEN_JSON_GRENZE) => {
  const t = JSON.stringify(x);
  return t.length * 3 <= grenze || textBytes(t) <= grenze;
};

const schlichtesObjekt = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

// Robuste Sammlungen für die Einstellungen: ein kaputter Eintrag fällt einzeln weg, der Rest bleibt (wie feldweise
// für Felder). Das Ergebnis ist selbst gültige Eingabe – EinstellungenSchema.parse(e) liefert e wieder.
function robusteListe<T>(eintrag: z.ZodType<T>, max: number, schluessel: (e: T) => string) {
  return z
    .array(z.unknown())
    .catch([])
    .transform((roh): T[] => {
      const aus = new Map<string, T>();
      for (const x of roh) {
        const r = eintrag.safeParse(x);
        if (!r.success) continue;
        const k = schluessel(r.data);
        aus.delete(k); // gleicher Schlüssel: der spätere gewinnt und rückt ans Ende
        aus.set(k, r.data);
      }
      return [...aus.values()].slice(-max); // zu viele: die ältesten fallen weg
    });
}
// `ersatz`: kein Objekt → {} (als Feld der Einstellungen); ohne: kein Objekt ist ungültig (als Wert in einem Record)
function robusterRecord<K extends string, V>(schluessel: z.ZodType<K>, wert: z.ZodType<V>, max: number, passt: (k: K, v: V) => boolean = () => true, ersatz = true) {
  const objekt = z.custom<Record<string, unknown>>(schlichtesObjekt, tr("kein Objekt"));
  return (ersatz ? objekt.catch({}) : objekt).transform((roh): Partial<Record<K, V>> => {
    const aus: [K, V][] = [];
    for (const [k, v] of Object.entries(roh)) {
      const rk = schluessel.safeParse(k);
      const rv = wert.safeParse(v);
      if (rk.success && rv.success && passt(rk.data, rv.data)) aus.push([rk.data, rv.data]);
    }
    return Object.fromEntries(aus.slice(-max)) as Partial<Record<K, V>>; // fromEntries: auch „__proto__“ bleibt ein Datenfeld
  });
}

// Gemerkte Vorgaben je Befehl (vorgaben.merken/lesen): kein Paket ändert dafür das Schema
const BefehlId = z.string().min(1).max(64).regex(/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)*$/); // „koerper.bohrung“, „druck.brimOhren“
const VorgabeName = z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_]*$/);
export const VORGABEN_GRENZEN = Object.freeze({ befehle: 100, werteJeBefehl: 100, bytes: 512 * 1024 });
const robusteWerte = robusterRecord(VorgabeName, ParamWert, VORGABEN_GRENZEN.werteJeBefehl, () => true, false);
const BefehlsVorgabenSchema = robusterRecord(BefehlId, robusteWerte, VORGABEN_GRENZEN.befehle).transform((v) => {
  // Gesamtgröße begrenzen (localStorage): vorne (am längsten nicht neu angelegt) fällt zuerst weg
  const eintraege = Object.entries(v);
  while (eintraege.length > 0 && !jsonUnterGrenze(Object.fromEntries(eintraege), VORGABEN_GRENZEN.bytes)) eintraege.shift();
  return Object.fromEntries(eintraege) as typeof v;
});
export type BefehlsVorgaben = z.infer<typeof BefehlsVorgabenSchema>;

// Versionierter JSON-Speicher der anpassbaren Oberfläche: `thema` und `layout`
// lesen ihren Inhalt mit eigenen Schemas und prüfen `v` selbst – hier nur Form und Größe (≤ 64 KB je Fach).
export const OberflaechenFachSchema = z
  .object({ v: z.number().int().positive(), daten: z.custom<JsonWert>((x) => istJsonWert(x), tr("kein JSON-Wert")) })
  .refine((f) => jsonUnterGrenze(f), tr`Fach über ${LISTEN_JSON_GRENZE / 1024} KB`);
export type OberflaechenFach = z.infer<typeof OberflaechenFachSchema>;
export const OberflaecheSchema = z.object({ thema: OberflaechenFachSchema.optional(), layout: OberflaechenFachSchema.optional() });

// ── App-Rahmen: Startfenster, Einstellungsfenster, Autosave, Zuletzt geöffnet ──────────────
// Maus-Navigation (app/ansicht/navigation.ts): „formwerk“ = Mitte dreht, ⇧Mitte schiebt, Strg+Mitte zoomt
export const MAUS_PRESETS = ["formwerk", "blender", "fusion", "plasticity", "einfach"] as const;
export type MausPreset = (typeof MAUS_PRESETS)[number];
export const EINHEITEN = ["mm", "zoll"] as const; // nur die Anzeige – gerechnet und gespeichert wird in mm
export const ZULETZT_MAX = 30;
// Zuletzt geöffnetes Projekt. Früher (≤ 0.5.1) nur der Pfad als Text – der wird beim Laden zum Eintrag.
export const ZuletztEintragSchema = z.preprocess(
  (x) => (typeof x === "string" ? { pfad: x } : x),
  z.object({
    pfad: z.string().min(1).max(4096),
    name: z.string().max(200).optional(),
    zeit: z.string().max(40).optional(), // ISO-Zeitpunkt des letzten Öffnens/Speicherns
  }),
);
export type ZuletztEintrag = z.infer<typeof ZuletztEintragSchema>;
// Eigene Tastenbelegung als Unterschied zum Standard (tasten.ts zusammenfuehren, wie Blenders Keymap-Diff): gleiche
// Ebene + Befehl ersetzt den Standard, `taste: ""` entfernt ihn. Nur normierte Tasten (normieren(t) === t).
const NormierteTaste = z.string().max(40).refine((t) => {
  if (t === "") return true;
  try {
    return normieren(t) === t;
  } catch {
    return false;
  }
}, tr("Taste nicht normiert"));
export const EigeneTasteSchema = z.object({
  taste: NormierteTaste,
  befehl: z.string().min(1).max(64).regex(/^[a-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/),
  ebene: z.enum(["global", "ansicht", "befehl"]),
});
export type EigeneTaste = z.infer<typeof EigeneTasteSchema>;
// Farbwelt im Oberflächen-Fach `thema` (v 2): gewählte Welt, je Welt eigene Akzentfarbe und 3D-Fläche, Speed-Lines.
// v 1 (bis 0.8.6): { vorlage, akzent, farben.hintergrund } – „midnight“ war dort nur der alte Standard und wird zu
// „lavendel“ (Lavendel-Design); Akzent und 3D-Hintergrund einer v1-Vorlage „midnight“ bleiben als Wert der Welt „midnight“
// erhalten (ausgewählt wird „lavendel“, sie gelten dort nicht).
export const FARBWELTEN = ["lavendel", "midnight", "hell", "orange", "rot"] as const;
export type FarbweltId = (typeof FARBWELTEN)[number];
export const FARBWELT_STANDARD: FarbweltId = "lavendel";
export const istFarbwelt = (x: unknown): x is FarbweltId => typeof x === "string" && (FARBWELTEN as readonly string[]).includes(x);
// Frühere Ids gespeicherter Einstellungen (bis 1.2): „orange“ hieß „zaribo“, „rot“ hieß „voron“. themaFachLesen
// liest sie unter der neuen Id; gespeichert wird beim nächsten Ändern die neue.
export const ALT_FARBWELTEN: Readonly<Record<string, FarbweltId>> = Object.freeze({ zaribo: "orange", voron: "rot" });
const farbweltNeu = (x: unknown): unknown => (typeof x === "string" && Object.hasOwn(ALT_FARBWELTEN, x) ? ALT_FARBWELTEN[x] : x);
const alteIdVon = (id: FarbweltId): string | undefined => Object.keys(ALT_FARBWELTEN).find((alt) => ALT_FARBWELTEN[alt] === id);
export interface WeltWerte {
  akzent?: string;
  hintergrund?: string;
}
// Eigene Farbwelt (1.0): Grundton + Akzent, daraus leitet stil/farbwelten.ts eigeneFarbwelt alle Tokens ab (Kontrast
// geprüft); hintergrund = 3D-Fläche (fehlt: aus dem Grundton). Höchstens EIGENE_WELTEN_MAX, Ids klein und eindeutig.
export interface EigeneWelt {
  id: string;
  name: string;
  grundton: string;
  akzent: string;
  hintergrund?: string;
}
export const EIGENE_WELTEN_MAX = 12;
// Welt-Wahl: eine der fünf Farbwelten oder „eigen:<id>“
export type WeltWahl = FarbweltId | `eigen:${string}`;
// Gespeicherte Form (v 2; eigene, eigen und system kamen in 1.0 additiv dazu – ältere Apps übergehen sie)
export interface ThemaFach {
  farbwelt: FarbweltId;
  je: Partial<Record<FarbweltId, WeltWerte>>;
  speedLines: boolean;
  eigene?: EigeneWelt[];
  eigen?: string; // gewählte eigene Welt (sonst gilt farbwelt)
  system?: { hell: WeltWahl; dunkel: WeltWahl }; // hell/dunkel folgt dem System (prefers-color-scheme)
}
// Aufgelöst für die Oberfläche: die Werte der gewählten Welt (eigen: eine eigene Welt ist gewählt)
export interface ThemaDaten {
  farbwelt: FarbweltId;
  akzent?: string;
  farben?: { hintergrund?: string };
  speedLines: boolean;
  eigen?: EigeneWelt;
}
export const THEMA_VERSION = 2;
const farbeOder = (x: unknown): string | undefined => (Farbe.safeParse(x).success ? (x as string) : undefined);
const weltWerte = (x: unknown): WeltWerte => {
  const o = schlichtesObjekt(x) ? x : {};
  const akzent = farbeOder(o.akzent);
  const hintergrund = farbeOder(o.hintergrund);
  return { ...(akzent && { akzent }), ...(hintergrund && { hintergrund }) };
};
// Gespeichertes Fach (v 1 oder v 2) als v 2; ein fremdes oder kaputtes Fach gilt als Standard
export function themaFachLesen(e: Pick<Einstellungen, "oberflaeche">): ThemaFach {
  const standard: ThemaFach = { farbwelt: FARBWELT_STANDARD, je: {}, speedLines: true };
  const f = e.oberflaeche.thema;
  if (!f || !schlichtesObjekt(f.daten)) return standard;
  const d = f.daten;
  if (f.v === 1) {
    const w = weltWerte({ akzent: d.akzent, hintergrund: schlichtesObjekt(d.farben) ? d.farben.hintergrund : undefined });
    const vorlage = farbweltNeu(d.vorlage);
    if (istFarbwelt(vorlage) && vorlage !== "lavendel" && vorlage !== "midnight") return { farbwelt: vorlage, je: Object.keys(w).length ? { [vorlage]: w } : {}, speedLines: true };
    return { ...standard, je: Object.keys(w).length ? { midnight: w } : {} };
  }
  if (f.v !== THEMA_VERSION) return standard;
  const je: ThemaFach["je"] = {};
  if (schlichtesObjekt(d.je)) for (const id of FARBWELTEN) {
    const alt = alteIdVon(id);
    const roh = schlichtesObjekt(d.je[id]) ? d.je[id] : alt !== undefined && schlichtesObjekt(d.je[alt]) ? d.je[alt] : undefined;
    if (!roh) continue;
    const w = weltWerte(roh);
    if (Object.keys(w).length) je[id] = w;
  }
  const gewaehlt = farbweltNeu(d.farbwelt);
  const farbwelt = istFarbwelt(gewaehlt) ? gewaehlt : FARBWELT_STANDARD;
  const eigene = eigeneWeltenLesen(d.eigene);
  const eigen = typeof d.eigen === "string" && eigene.some((e) => e.id === d.eigen) ? d.eigen : undefined;
  const wahl = (roh: unknown, sonst: WeltWahl): WeltWahl => {
    const x = farbweltNeu(roh);
    return istFarbwelt(x) ? x : typeof x === "string" && x.startsWith("eigen:") && eigene.some((e) => `eigen:${e.id}` === x) ? (x as WeltWahl) : sonst;
  };
  const system = schlichtesObjekt(d.system) ? { hell: wahl(d.system.hell, "hell"), dunkel: wahl(d.system.dunkel, farbwelt === "hell" ? FARBWELT_STANDARD : farbwelt) } : undefined;
  return { farbwelt, je, speedLines: d.speedLines !== false, ...(eigene.length && { eigene }), ...(eigen && { eigen }), ...(system && { system }) };
}
// Eigene Welten aus dem Speicher: kaputte Einträge fallen weg, doppelte Ids zählen einmal
function eigeneWeltenLesen(x: unknown): EigeneWelt[] {
  if (!Array.isArray(x)) return [];
  const aus: EigeneWelt[] = [];
  for (const e of x.slice(0, EIGENE_WELTEN_MAX)) {
    if (!schlichtesObjekt(e) || typeof e.id !== "string" || !/^[a-z0-9]{1,24}$/.test(e.id) || aus.some((a) => a.id === e.id)) continue;
    const grundton = farbeOder(e.grundton);
    const akzent = farbeOder(e.akzent);
    if (!grundton || !akzent) continue;
    const name = typeof e.name === "string" && e.name.trim() ? e.name.trim().slice(0, 40) : tr("Eigene Welt");
    const hintergrund = farbeOder(e.hintergrund);
    aus.push({ id: e.id, name, grundton, akzent, ...(hintergrund && { hintergrund }) });
  }
  return aus;
}
// Die wirksame Welt: mit „folgt dem System“ die für hell bzw. dunkel, sonst die gewählte (eigene oder eine der fünf)
export function weltWahlVon(f: ThemaFach, systemDunkel = true): WeltWahl {
  if (f.system) return systemDunkel ? f.system.dunkel : f.system.hell;
  return f.eigen ? `eigen:${f.eigen}` : f.farbwelt;
}
export function themaAufloesen(f: ThemaFach, systemDunkel = true): ThemaDaten {
  const wahl = weltWahlVon(f, systemDunkel);
  if (wahl.startsWith("eigen:")) {
    const e = f.eigene?.find((x) => `eigen:${x.id}` === wahl);
    if (e) return { farbwelt: f.farbwelt, speedLines: f.speedLines, eigen: e };
  }
  const id = istFarbwelt(wahl) ? wahl : f.farbwelt;
  const w = f.je[id] ?? {};
  return { farbwelt: id, ...(w.akzent && { akzent: w.akzent }), ...(w.hintergrund && { farben: { hintergrund: w.hintergrund } }), speedLines: f.speedLines };
}
export const themaLesen = (e: Pick<Einstellungen, "oberflaeche">, systemDunkel = true): ThemaDaten => themaAufloesen(themaFachLesen(e), systemDunkel);

export const EINSTELLUNGEN_VERSION = 2;
// Live-Modus mit Zeiger: Tempo des Vorspiels, Zeiger/Leiste an, Kamera folgt neuen Objekten, Auto-Pause bei einem Eingriff des Nutzers
export const LIVE_TEMPOS = ["lernen", "normal", "schnell", "sofort"] as const;
export type LiveTempo = (typeof LIVE_TEMPOS)[number];
export const LiveSchema = z.object({
  zeiger: z.boolean().default(true),
  tempo: z.enum(LIVE_TEMPOS).default("normal"),
  leiste: z.boolean().default(true),
  kameraFolgen: z.boolean().default(false),
  autoPause: z.boolean().default(true),
});
export type LiveEinstellung = z.infer<typeof LiveSchema>;

// 0.96 Auto-Updater: den Quellordner hält der Hauptprozess selbst (electron/updater.cjs, <userData>/updater.json) –
// hier nur, ob beim Start gesucht wird und welche Version übersprungen ist
export const UpdateEinstellungSchema = z.object({
  beimStart: z.boolean().default(true),
  uebersprungen: z.string().max(32).default(""), // „Diese Version überspringen“: kein Hinweis beim Start für genau sie
});
export type UpdateEinstellung = z.infer<typeof UpdateEinstellungSchema>;

// 1.0 Themen: Stufen der Einstellungen (Aussehen & Bedienung); gespeichert wird der Faktor
export const UI_SKALIERUNG = { min: 0.9, max: 1.5, stufen: [0.9, 1, 1.1, 1.25, 1.5] } as const;
export const SCHRIFT_GROESSE = { min: 0.85, max: 1.3, stufen: [0.9, 1, 1.15, 1.3] } as const;

// 1.0 „Im Slicer öffnen“ (daten/slicer.ts, electron/slicer.cjs): welcher Slicer. Den Pfad eines eigenen Programms hält der
// Hauptprozess (userData/slicer.json, gewählt im Dateidialog) – nie die Oberfläche
export const SlicerEinstellungSchema = z.object({
  wahl: z.enum(SLICER_WAHL).default(SLICER_STANDARD),
});
export type SlicerEinstellung = z.infer<typeof SlicerEinstellungSchema>;

export const EinstellungenSchema = z.object({
  // 2: Maus-Preset „formwerk“, Rahmen-Felder; 1 → 2 in einstellungenLesen
  version: z.literal(EINSTELLUNGEN_VERSION).default(EINSTELLUNGEN_VERSION),
  leistungsHud: z.boolean().default(false),
  raster: z.number().positive().max(100).default(1), // mm
  winkelRaster: z.number().positive().max(90).default(15), // Grad
  maus: z.enum(MAUS_PRESETS).default("formwerk"),
  fangen: z.boolean().default(true),
  // Schema bleibt 2, nur Felder mit Vorgabe: Fangarten einzeln (Art → an/aus, fehlt = an; Namen wie
  // Punkt.fang), Fangradius in px, Anzeige von Konstruktionsebenen, Maßen und Skizzen-Bedingungen (Ansicht-Menü)
  fangArten: z.record(z.string().min(1).max(20), z.boolean()).refine((r) => Object.keys(r).length <= 20, tr("zu viele Fangarten")).default({}),
  fangRadius: z.number().min(6).max(30).default(12),
  ebenenZeigen: z.boolean().default(true),
  masseZeigen: z.boolean().default(true),
  bedingungenZeigen: z.boolean().default(true),
  zuletztGeoeffnet: robusteListe(ZuletztEintragSchema, ZULETZT_MAX, (e) => e.pfad),
  einheit: z.enum(EINHEITEN).default("mm"),
  autosave: z.boolean().default(true),
  autosaveMinuten: z.number().min(0.5).max(60).default(2), // wie Blender (2 min)
  sicherungen: z.number().int().min(0).max(10).default(1), // Kopien beim Speichern (Blender: 1)
  zuletztAnzahl: z.number().int().min(0).max(ZULETZT_MAX).default(10),
  startfenster: z.boolean().default(true),
  einfuehrung: z.boolean().default(true), // 1.0: kurze Tour beim Start; Fertig/Überspringen schaltet sie aus (app/hilfe/zustand.ts)
  willkommen: z.boolean().default(true), // Willkommensschritt beim allerersten Start (ui/Willkommen.tsx); eine Wahl schaltet ihn aus
  ortho: z.boolean().default(false), // Ansicht → Ortho/Perspektive (Strg+5)
  rasterZeigen: z.boolean().default(true), // Ansicht → Raster (die Linien; die Achsen bleiben)
  linealZeigen: z.boolean().default(true), // Ansicht → Lineal (oben und links, cm)
  tasten: robusteListe(EigeneTasteSchema, 400, (t) => `${t.ebene}|${t.befehl}`),
  // 0.8.6, druckerfrei: drucker, material, druckZugabenAus, preset und eingemessen gibt es nicht mehr – feldweise
  // liest nur die Felder dieses Schemas, alte Einstellungen verlören sie sonst still (eine Liste eingemessener Werte war danach leer)
  // zod 4: .default({}) übernähme {} unverändert ohne die inneren Standardwerte – .prefault({}) parst {} erst
  bohrung: BohrungVorgabenSchema.prefault({}),
  // „Zuletzt benutzt“ je Befehl: befehlId → { name → Wert }
  befehlsVorgaben: BefehlsVorgabenSchema,
  // aufgeklappte Panel-Abschnitte („Passung“, „Zugaben“ sind sonst eingeklappt)
  abschnitteOffen: z.array(z.string().min(1).max(40)).max(20).default([]),
  // Thema und Layout der anpassbaren Oberfläche (versioniert je Fach)
  oberflaeche: OberflaecheSchema.prefault({}),
  // die letzten Schritte des Verlaufs beim Speichern mit ins Projekt (szene/verlauf-datei.ts)
  verlaufImProjekt: z.boolean().default(true),
  // Live-Modus – Zeiger und Schrittleiste, wenn Claude im Fenster des Nutzers arbeitet
  live: LiveSchema.prefault({}),
  // 0.96 Auto-Updater (electron/updater.cjs): Suche beim Start, übersprungene Version
  update: UpdateEinstellungSchema.prefault({}),
  // 1.0: „Im Slicer öffnen“ – Standard OrcaSlicer
  slicer: SlicerEinstellungSchema.prefault({}),
  // 1.0 Themen: UI-Skalierung (ganzes Fenster, 90–150 %) und Schriftgröße (nur die Schrift, Faktor auf --text-*)
  uiSkalierung: z.number().min(UI_SKALIERUNG.min).max(UI_SKALIERUNG.max).default(1),
  schriftGroesse: z.number().min(SCHRIFT_GROESSE.min).max(SCHRIFT_GROESSE.max).default(1),
});
export type Einstellungen = z.infer<typeof EinstellungenSchema>;

// Feldweise: ein kaputter Wert fällt auf seinen Standard zurück, die übrigen bleiben – die App scheitert nie am
// Start. Verschachtelte Blöcke (bohrung) genauso: ein kaputtes Unterfeld kostet nur dieses Unterfeld.
function feldweise(form: z.ZodObject, roh: unknown): Record<string, unknown> {
  const quelle = typeof roh === "object" && roh !== null && !Array.isArray(roh) ? (roh as Record<string, unknown>) : {};
  const aus: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(form.shape)) {
    const feld = f as z.ZodType;
    const innen = feld instanceof z.ZodPrefault || feld instanceof z.ZodDefault ? (feld.unwrap() as z.ZodType) : feld;
    const r = innen instanceof z.ZodObject ? innen.safeParse(feldweise(innen, quelle[k])) : feld.safeParse(quelle[k]);
    aus[k] = r.success ? r.data : feld.parse(undefined);
  }
  return aus;
}
// Alt → neu: Stand 1 (≤ 0.5.1) kannte kein Maus-Preset zum Wählen – gespeichert stand immer der Standard
// „plasticity“, bedient wurde aber „Mitte dreht, ⇧Mitte schiebt“: das ist jetzt die Belegung „formwerk“. Ein
// Stand 1 mit „plasticity“ wird darum „formwerk“ (sonst drehte nach dem Update plötzlich die rechte Taste).
// Vorhandene Einstellungen ohne „willkommen“ stammen von einem bestehenden Nutzer: für ihn kein Willkommensschritt.
// Nur ein leerer Speicher (null/undefined, zustand/einstellungen.ts) ist ein frischer Nutzerordner: ein Speicher, der kein
// Objekt ist, und ein kaputter Wert im Feld „willkommen“ stammen ebenfalls von einem bestehenden Nutzer.
function migrieren(roh: unknown): unknown {
  if (roh === null || roh === undefined) return roh;
  if (!schlichtesObjekt(roh)) return { willkommen: false };
  const v = roh.version;
  const ohneWillkommen = typeof roh.willkommen === "boolean" ? roh : { ...roh, willkommen: false };
  if ((v === undefined || v === 1) && roh.maus === "plasticity") return { ...ohneWillkommen, maus: "formwerk" };
  return ohneWillkommen;
}
export const einstellungenLesen = (roh: unknown): Einstellungen => feldweise(EinstellungenSchema, migrieren(roh)) as Einstellungen;

// ── Projekt v2 (Schema 2.1) ────────────────────────────────────────────────────
// 2.1 ist rein additiv: alle neuen Felder sind optional, alte Projekte (0.3.x/0.4.0) laden unverändert,
// und eine ältere App liest 2.1-Dateien weiter (sie lässt die neuen Felder weg).
export const ShapeRef = z
  .object({
    hash: Hash,
    format: z.enum(["brep-bin", "brep-text"]),
    flaechenTags: z.array(Tag),
    kantenTags: z.array(Tag),
  })
  .refine((r) => new Set([...r.flaechenTags, ...r.kantenTags]).size === r.flaechenTags.length + r.kantenTags.length, tr("Tags eines Shapes müssen eindeutig sein (Flächen und Kanten zusammen)"));
export type ShapeRef = z.infer<typeof ShapeRef>;

// Netz eines Netzkörpers (Objektart „netz“), inhaltsadressiert wie die Shapes: Formwerk/netze/<hash>.bin,
// Format „netz-f32“ (projekt.ts: Kopf „FWN1“, Punkt- und Dreieckszahl, dann Float32-Punkte und Uint32-Indizes,
// little-endian). Die Zahlen stehen hier, damit Prüfung und Anzeige ohne die Netzdaten auskommen.
// Haut (Skelett und Gewichte, netz/haut.ts) eines Netzes: eigene Datei Formwerk/haut/<hash>.bin, Format „haut-fwh1“
// (netz/haut-format.ts: Kopf „FWH1“, Knochen mit Name/Eltern/Bindepose, je Punkt 4 Knochennummern und Gewichte). Additiv und
// optional: ohne Haut bleibt NetzRef – und damit die Datei – byte-gleich. Ältere Versionen streifen das Feld ab (z.object
// ist nicht strikt) und warnen beim Speichern wie bei jedem unbekannten Feld; ihr Netz laden sie unverändert. Das Format
// ist hier bewusst nur ein Text: eine künftige Version darf ein anderes nennen, diese liest das Netz und lässt die Haut weg.
export const HautRef = z.object({
  hash: Hash,
  format: z.string().min(1).max(32),
  knochen: z.number().int().min(0).max(65_535),
  punkte: z.number().int().min(0),
});
export type HautRef = z.infer<typeof HautRef>;
export const NetzRef = z.object({
  hash: Hash,
  format: z.literal("netz-f32"),
  punkte: z.number().int().positive(),
  dreiecke: z.number().int().positive(),
  // unlesbarer Verweis (etwa einer künftigen Version) ⇒ nur die Haut fällt weg, nicht das Projekt
  haut: HautRef.optional().catch(undefined),
});
export type NetzRef = z.infer<typeof NetzRef>;

const Einheitsvektor = Vec3.refine((v) => Math.abs(laenge(v) - 1) <= 1e-5, tr("Einheitsvektor erwartet"));
const Rolle = z.string().min(1).max(64);

// ── Erzeuger (Persistenzvertrag) ──
// „Parametrisch bis zur Bearbeitung“: Erzeuger behalten ihre Parameter, bis eine Direktbearbeitung sie flach macht
// (dann fällt `erzeuger` weg). Listen stehen als JSON-Text im ParamWert (listenJson unten).
// Offen (looseObject, auch die Unterobjekte): Felder einer neueren Formwerk-Version bleiben erhalten, und
// projektPruefen stellt die Reihenfolge der Schlüssel wieder her – so wird ein Erzeuger, den diese Version nicht
// kennt (unbekannte art oder höhere version → nur lesen, entscheidet die Registry), bitgleich zurückgeschrieben.
export const ErzeugerSatz = z.looseObject({
  id: Id, // Satz/Paar/Serie (Gehäuse: Boden + Deckel); dazu eine Szenengruppe
  rolle: Rolle, // „boden“, „deckel“, „knopf-3“ …
  partner: z.array(Id).max(1000), // Objekt-Ids der übrigen Teile – dürfen fehlen (gelöschter Partner, der Rahmen meldet)
});
// Flächen-Tag → Bezugsrolle (Anker der Merkmale); Tags des Erzeuger-Ergebnisses (= basis, falls vorhanden).
// `rahmen` (aus `bezuege` des Erzeugers): Ursprung, u, v (n = u × v nach außen) wie gebaut – ein Merkmal-Erzeuger (Inlay) braucht ihn,
// um seinen Ort als Anker {u, v} relativ zur Fläche zu speichern; fehlt er (ältere Projekte), bleibt der Ort körperlokal.
export const BezugsFlaeche = z.looseObject({ tag: Tag, rolle: Rolle, rahmen: z.looseObject({ ursprung: Vec3, u: Vec3, v: Vec3 }).optional() });
export const Erzeuger = z.looseObject({
  art: z.string().min(1), // „quader“, „zylinder“, „gehaeuse“, „brimOhren“ …
  version: z.number().int().positive().default(1),
  parameter: z.record(z.string(), ParamWert),
  // 1.4 (additiv): Parameter-Formeln (Parametername → Ausdruck mit Projekt-Variablen, z. B. „innen + 2 * wand“)
  formeln: z.record(z.string(), z.string().max(500)).optional(),
  satz: ErzeugerSatz.optional(),
  // Den Profil-Schnappschuss „wie gebaut“ (bis 0.8.x `profil`) liest nur noch die Migration (daten/migration.ts)
  bezugsFlaechen: z.array(BezugsFlaeche).max(10000).optional(),
  // Erzeuger aus einem Plugin: welches es war – fehlt es beim Öffnen, bleibt der Körper lesbar (registry.ts plugin_fehlt)
  plugin: z.looseObject({ id: z.string().min(1).max(100), name: z.string().max(200).optional(), version: z.string().max(50).optional() }).optional(),
});
export type Erzeuger = z.infer<typeof Erzeuger>;

// ── Merkmale ──
// Ein Merkmal ist eine nachrechenbare Direktänderung an einem Körper (Bohrung, Inlay-Tasche …). Mit `basis` gilt
// handle ≡ basis − ⋃ Werkzeuge(aller nicht verwaisten Merkmale). Orte sind körperlokal. Auf Erzeuger-Körpern trägt
// ein Ort dazu einen Bezugs-Anker relativ zu einer Bezugsfläche des Erzeugers, damit das Merkmal beim Nachrechnen
// seiner Wand folgt. Trifft der Anker nicht mehr (Rolle fehlt, Strahl trifft eine andere Fläche, u/v außerhalb),
// wird das Merkmal `verwaist`: deaktiviert erhalten – nicht abgezogen, Daten unverändert (Logik: werkzeuge/merkmale.ts).
export const BezugsAnker = z.looseObject({
  bezug: Rolle, // Bezugsrolle aus Erzeuger.bezugsFlaechen, z. B. „wand-links“
  u: zahl, // Ort im Rahmen der Bezugsfläche (mm entlang rahmen.u bzw. rahmen.v, `bezuege` des Erzeugers)
  v: zahl,
  richtung: Einheitsvektor, // Achse im Rahmen (u, v, n)
  x: Einheitsvektor.optional(), // Querrichtung im Rahmen (Drehlage des Werkzeugs)
});
export const MerkmalOrt = z.looseObject({
  p: Vec3, // körperlokal
  achse: Einheitsvektor, // aus dem Körper heraus
  x: Einheitsvektor, // Querrichtung ⊥ achse
  flaeche: Tag.optional(), // Fläche, auf die geklickt wurde
  tiefe: zahl.positive().optional(),
  anker: BezugsAnker.optional(), // nur auf Erzeuger-Körpern
});
export const Merkmal = z.looseObject({
  id: Id,
  art: z.string().min(1).max(64), // „bohrung“, „inlay-tasche“ …
  version: z.number().int().positive().default(1),
  // Wahl (groesse, typ, passung …) + aufgelöste Maße – Nachrechnen ist reproduzierbar, auch wenn Tabellen sich ändern
  parameter: z.record(z.string(), ParamWert),
  orte: z.array(MerkmalOrt).min(1).max(1000),
  flaechen: z.array(Tag).default([]), // Flächen-Tags, die das Merkmal im Ergebnis erzeugt hat (historie.abbildung)
  verwaist: z.boolean().optional(), // true: Bezug verloren – deaktiviert erhalten
});
export type Merkmal = z.infer<typeof Merkmal>;

// ── Einlagen ──
// Was während des Drucks eingelegt wird (Magnet, Mutter, Gewicht) – oder ein Farbwechsel. Körperlokal: Hohlraum
// entlang `achse` von mitte + unten·achse bis mitte + oben·achse. Die Pause gehört an die Hohlraum-Decke, ein
// Farbwechsel an mitte + oben·achse – die Export-Meldung nennt beide Höhen in Exportlage (export/hinweise.ts).
// Art-eigene Werte (groesse, d, h, d_T …) stehen in `parameter`. Mittragen bei einbacken/Boolean: werkzeuge/einlagen.ts.
export const Einlage = z
  .object({
    id: Id,
    art: z.string().min(1).max(64), // „magnet“, „mutter“, „gewicht“, „farbwechsel“
    ereignis: z.enum(["pause", "farbwechsel"]).optional(), // fehlt: Pause (Einlegen)
    mitte: Vec3,
    achse: Einheitsvektor, // aus der Fügefläche heraus
    unten: zahl,
    oben: zahl,
    radius: zahl.positive().optional(), // Hüllzone quer zur Achse (Pausenhöhe bei schräger Achse)
    eingeschlossen: z.boolean().default(false), // überdruckt → braucht die Pause
    markierung: z.string().max(64).optional(), // z. B. Polung „aussen“/„innen“
    paar: Id.optional(), // gemeinsame Id zweier Gegenstücke
    druckOben: Einheitsvektor.optional(), // Richtung „oben“ fürs Flachlegen (fehlt: die des Körpers)
    parameter: z.record(z.string(), ParamWert).default({}),
  })
  .refine((e) => e.unten <= e.oben, tr("Einlage: unten liegt über oben"));
export type Einlage = z.infer<typeof Einlage>;

const gemeinsam = {
  id: Id,
  name: z.string().max(200),
  platzierung: Matrix4.default(EINHEIT),
  gruppe: Id.optional(),
  sichtbar: z.boolean().default(true),
  gesperrt: z.boolean().default(false),
  farbe: Farbe.optional(),
};
// Export-Felder von Körpern und Netzkörpern (seit 0.8.6 ohne Drucker, Material und Druckhilfen – die Migration nimmt sie aus
// 0.8-Projekten heraus, bevor geprüft wird)
// 1.4 (additiv): Ingenieur-Werkstoff für Masse- und Schwerpunktberechnung (Stückliste, Eigenschaften, Zeichnung)
export const Werkstoff = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(120).optional(),
  dichte: zahl.positive(), // g/cm³
});
export type Werkstoff = z.infer<typeof Werkstoff>;

const druckFelder = {
  druckbar: z.boolean().default(true), // „Im Export“ (Eigenschaften)
  druckOben: Einheitsvektor.optional(), // Richtung „oben“ beim Flachlegen, lokal
  einheit: Id.optional(), // starre Exporteinheit (Print-in-Place-Paar), gemeinsame Transformation
  einlagen: z.array(Einlage).max(1000).optional(),
  werkstoff: Werkstoff.optional(),
};

// Bezug einer Konstruktionsebene – Ziele je Art: flaeche 1 (Fläche), bett 0, ebene 1 (Ebene), mitte 2
// (Flächen), winkel 2 (Kante, dann Bezugsfläche); versatz in mm (flaeche/bett/ebene), winkel in Grad
export const EBENEN_BEZUG_ZIELE = { flaeche: 1, bett: 0, ebene: 1, mitte: 2, winkel: 2 } as const;
export const EbenenBezug = z.looseObject({
  art: z.enum(["flaeche", "bett", "ebene", "mitte", "winkel"]),
  ziele: z.array(z.looseObject({ objekt: Id, tag: Tag.optional(), rolle: Rolle.optional() })).max(2),
  versatz: zahl.optional(),
  winkel: zahl.optional(),
});

// Skizze: Punkte, Elemente, Bedingungen und Maße in Ebenenkoordinaten (u, v in mm, Winkel in °) – ein
// gemeinsamer Nummernkreis je Skizze (`naechste` = nächste freie Nummer, nie wiederverwendet). Ein Bogen läuft gegen den
// Uhrzeigersinn um die Ebenennormale von a nach b. Offen (looseObject), damit Felder neuerer Versionen erhalten bleiben;
// die Bezüge prüft skizzenModellFehler. Adapter zum Löser: skizze/modell.ts.
export const SKIZZEN_BEDINGUNGEN = ["deckungsgleich", "punktAufKurve", "waagrecht", "senkrecht", "waagrechtPunkte", "senkrechtPunkte", "parallel", "rechtwinklig", "kollinear", "tangential", "gleich", "konzentrisch", "mittelpunkt", "symmetrisch", "fest"] as const;
export const SKIZZEN_MASSE = ["abstand", "abstandX", "abstandY", "laenge", "radius", "durchmesser", "winkel", "versatz"] as const;
// Obergrenzen je Skizze (Schutz gegen präparierte Dateien; der Löser hat eine eigene, engere Grenze in skizze/modell.ts)
// (Listen wie in 0.9.0, damit jede damals gültige Datei weiter lädt; neu ist die Obergrenze der Nummern)
export const SKIZZEN_GRENZEN = { punkte: 20000, elemente: 20000, bedingungen: 40000, masse: 20000, nummer: 1e9 } as const;
const Nr = z.number().int().positive().max(SKIZZEN_GRENZEN.nummer);
export const SkizzenModell = z.looseObject({
  version: z.literal(1),
  naechste: Nr,
  punkte: z.array(z.looseObject({ n: Nr, u: zahl, v: zahl, hilfs: z.literal(true).optional() })).max(SKIZZEN_GRENZEN.punkte),
  elemente: z
    .array(z.looseObject({ n: Nr, art: z.enum(["linie", "kreis", "bogen"]), p: z.array(Nr).min(1).max(3), r: zahl.positive().optional(), hilfs: z.literal(true).optional() }))
    .max(SKIZZEN_GRENZEN.elemente),
  bedingungen: z.array(z.looseObject({ n: Nr, art: z.enum(SKIZZEN_BEDINGUNGEN), refs: z.array(Nr).min(1).max(3), auto: z.literal(true).optional(), vorschlag: z.literal(true).optional() })).max(SKIZZEN_GRENZEN.bedingungen),
  // Bedingung mit `vorschlag`: von skizze.uebernehmen erkannt (fast waagrecht …), unwirksam bis bestätigt
  // Maß „versatz“: refs [erste Quelle, erstes Ziel]; quellen = Kette in Reihenfolge, ziele = die versetzten Elemente
  // (vom Löser berechnet, nicht frei), seite = Vorzeichen des Löser-Abstands (abstand = seite · wert)
  masse: z
    .array(
      z.looseObject({
        n: Nr,
        art: z.enum(SKIZZEN_MASSE),
        refs: z.array(Nr).min(1).max(2),
        wert: zahl,
        lage: z.tuple([zahl, zahl]),
        getrieben: z.literal(true).optional(),
        quellen: z.array(Nr).min(1).max(2000).optional(),
        ziele: z.array(Nr).min(1).max(2000).optional(),
        seite: z.union([z.literal(1), z.literal(-1)]).optional(),
        gegenrichtung: z.literal(true).optional(), // winkel: von der Gegenrichtung der ersten Linie gemessen (+180°)
        formel: z.string().max(500).optional(), // 1.4 (additiv): gebundener Ausdruck mit Projekt-Variablen
      }),
    )
    .max(SKIZZEN_GRENZEN.masse),
});
export type SkizzenModell = z.infer<typeof SkizzenModell>;

// Bezüge je Bedingungs- und Maßart (wie der Adapter skizze/modell.ts sie dem Löser gibt): p = Punkt, l = Linie,
// r = Kreis oder Bogen, k = beliebiges Element; mehrere Muster = eines davon. Eine präparierte Datei mit „waagrecht“ an
// einem Kreis oder „radius“ an einem Punkt erreicht so den Löser nicht.
export const SKIZZEN_REFS: Readonly<Record<(typeof SKIZZEN_BEDINGUNGEN)[number] | (typeof SKIZZEN_MASSE)[number], readonly string[]>> = {
  deckungsgleich: ["pp"],
  waagrechtPunkte: ["pp"],
  senkrechtPunkte: ["pp"],
  punktAufKurve: ["pk"],
  waagrecht: ["l"],
  senkrecht: ["l"],
  parallel: ["ll"],
  rechtwinklig: ["ll"],
  kollinear: ["ll"],
  tangential: ["kk"],
  gleich: ["kk"],
  konzentrisch: ["rr"],
  mittelpunkt: ["pl"],
  symmetrisch: ["ppl"],
  fest: ["p"],
  abstand: ["pp", "pl", "lp"],
  abstandX: ["pp"],
  abstandY: ["pp"],
  laenge: ["l"],
  radius: ["r"],
  durchmesser: ["r"],
  winkel: ["ll"],
  versatz: ["kk"],
};

const REF_NAMEN: Readonly<Record<string, string>> = { p: tr("Punkt"), l: tr("Linie"), r: tr("Kreis/Bogen"), k: tr("Element") };

// Passen die Bezüge zur Art (SKIZZEN_REFS, verschieden)? null = ja, sonst der Grund – auch beim Anlegen geprüft
// (skizze/bedingungen.ts), damit Formwerk nie eine Skizze baut, die es danach nicht mehr laden würde
// Nummer → Art (Punkt oder Elementart), einmal je Modell – skizzenModellFehler prüft damit alle Bezüge in O(n) statt je
// Bezug die ganzen Listen zu durchsuchen (eine Datei an den Obergrenzen hing sonst Sekunden beim Laden)
export type SkizzenIndex = ReadonlyMap<number, "punkt" | "linie" | "kreis" | "bogen">;
export function skizzenIndex(m: Pick<SkizzenModell, "punkte" | "elemente">): SkizzenIndex {
  const x = new Map<number, "punkt" | "linie" | "kreis" | "bogen">();
  for (const p of m.punkte) x.set(p.n, "punkt");
  for (const e of m.elemente) if (!x.has(e.n)) x.set(e.n, e.art);
  return x;
}
export function skizzenRefsFehler(m: Pick<SkizzenModell, "punkte" | "elemente">, art: keyof typeof SKIZZEN_REFS, refs: readonly number[], index: SkizzenIndex = skizzenIndex(m)): string | null {
  if (new Set(refs).size !== refs.length) return tr("Bezug doppelt");
  const passt = (r: number, c: string) => {
    const a = index.get(r);
    return c === "p" ? a === "punkt" : c === "k" ? a !== undefined && a !== "punkt" : c === "l" ? a === "linie" : a === "kreis" || a === "bogen";
  };
  const muster = SKIZZEN_REFS[art];
  if (muster.some((t) => t.length === refs.length && [...t].every((c, i) => passt(refs[i], c)))) return null;
  return tr`Bezüge passen nicht (${muster.map((t) => [...t].map((c) => REF_NAMEN[c]).join(" + ")).join(" oder ")})`;
}

// Bezüge eines Skizzenmodells: Nummern eindeutig und < naechste, Elemente mit passender Punktzahl (Linie 2, Kreis 1 + r,
// Bogen 3) aus verschiedenen Punkten, Bedingungen und Maße zeigen auf Vorhandenes passender Art (SKIZZEN_REFS),
// verschieden. Leer = in Ordnung.
export function skizzenModellFehler(m: SkizzenModell): string[] {
  const aus: string[] = [];
  const nummern = new Set<number>();
  const punkte = new Set(m.punkte.map((p) => p.n));
  const elemente = new Set(m.elemente.map((e) => e.n));
  for (const x of [...m.punkte, ...m.elemente, ...m.bedingungen, ...m.masse]) {
    if (nummern.has(x.n)) aus.push(tr`Nummer ${x.n} doppelt`);
    if (x.n >= m.naechste) aus.push(tr`Nummer ${x.n} ≥ naechste ${m.naechste}`);
    nummern.add(x.n);
  }
  const anzahl = { linie: 2, kreis: 1, bogen: 3 } as const;
  for (const e of m.elemente) {
    if (e.p.length !== anzahl[e.art]) aus.push(tr`${e.art} ${e.n} braucht ${anzahl[e.art]} Punkte`);
    if ((e.art === "kreis") !== (e.r !== undefined)) aus.push(tr`${e.art} ${e.n}: Radius ${e.art === "kreis" ? "fehlt" : tr("nur am Kreis")}`);
    for (const p of e.p) if (!punkte.has(p)) aus.push(tr`${e.art} ${e.n}: Punkt ${p} fehlt`);
  }
  for (const e of m.elemente) if (new Set(e.p).size !== e.p.length) aus.push(tr`${e.art} ${e.n}: Punkt doppelt`);
  const index = skizzenIndex(m);
  for (const b of [...m.bedingungen, ...m.masse]) {
    const fehlt = b.refs.filter((r) => !punkte.has(r) && !elemente.has(r));
    for (const r of fehlt) aus.push(tr`${b.art} ${b.n}: Bezug ${r} fehlt`);
    if (fehlt.length) continue;
    const f = skizzenRefsFehler(m, b.art, b.refs, index);
    if (f) aus.push(`${b.art} ${b.n}: ${f}`);
  }
  for (const x of m.masse) for (const r of [...(x.quellen ?? []), ...(x.ziele ?? [])]) if (!elemente.has(r)) aus.push(tr`${x.art} ${x.n}: Element ${r} fehlt`);
  aus.push(...versatzFehler(m.masse));
  return aus;
}

// Versatz-Ketten: Quellen und Ziele je ohne Doppelte, kein Ziel zugleich Quelle desselben Versatzes, jedes Element
// Ziel höchstens eines Versatzes und keine Kreise „A versetzt B versetzt A“. Formwerk legt Ziele immer neu an, eine
// gültige Datei erfüllt das; eine präparierte liefe sonst bei jedem Lösen weiter (Ziel = Quelle) oder im Kreis.
function versatzFehler(masse: SkizzenModell["masse"]): string[] {
  const aus: string[] = [];
  const vs = masse.filter((x) => x.art === "versatz" && x.quellen && x.ziele);
  const zielVon = new Map<number, number>(); // Element → Index in vs
  vs.forEach((x, i) => {
    const q = x.quellen!, z = x.ziele!;
    if (new Set(q).size !== q.length || new Set(z).size !== z.length) aus.push(tr`versatz ${x.n}: Element doppelt in der Kette`);
    const qs = new Set(q);
    if (z.some((e) => qs.has(e))) aus.push(tr`versatz ${x.n}: ein Ziel ist zugleich Quelle`);
    for (const e of z) {
      const j = zielVon.get(e);
      if (j !== undefined && j !== i) aus.push(tr`versatz ${x.n}: Element ${e} ist schon Ziel von versatz ${vs[j].n}`);
      else zielVon.set(e, i);
    }
  });
  if (aus.length) return aus;
  // Kreise: Kahn über „Versatz i versetzt Ziele von j“
  const vor = vs.map((x, i) => [...new Set(x.quellen!.map((e) => zielVon.get(e)).filter((j): j is number => j !== undefined && j !== i))]);
  const grad = vor.map((v) => v.length);
  const nach: number[][] = vs.map(() => []);
  vor.forEach((v, i) => v.forEach((j) => nach[j].push(i)));
  const offen = grad.flatMap((g, i) => (g === 0 ? [i] : []));
  let fertig = 0;
  while (offen.length) {
    const i = offen.pop()!;
    fertig++;
    for (const k of nach[i]) if (--grad[k] === 0) offen.push(k);
  }
  if (fertig < vs.length) aus.push(tr`versatz ${vs[grad.findIndex((g) => g > 0)].n}: Versatz im Kreis (versetzt sich über andere selbst)`);
  return aus;
}

// 1.1 (additiv): woher ein Körper kommt – STEP/IGES/BREP-Import. `pfad`: Baugruppen-Pfad aus der Datei (oberste
// Baugruppe zuerst, ohne den Teilnamen selbst), `bearbeitet`: seit dem Import geometrisch geändert. Unbearbeitete
// Importe zeichnet die Ansicht gröber (meist Bezug: Baugruppe, Kaufteil – app/ansicht/bindung2.ts anzeigeQualitaet).
export const Herkunft = z.object({
  datei: z.string().max(260),
  pfad: z.array(z.string().max(200)).max(32).optional(),
  bearbeitet: z.literal(true).optional(),
});
export type Herkunft = z.infer<typeof Herkunft>;
// 1.1 (additiv): Darstellung in der Ansicht – „quader“ (Hüllquader) oder „konvex“ (grobe konvexe Hülle) statt des
// Netzes; fehlt = normal. Nur Anzeige: Export, Projekt-Netz und Kern rechnen mit der echten Form.
export const DARSTELLUNGEN = ["quader", "konvex"] as const;
export const Darstellung = z.enum(DARSTELLUNGEN);

// 1.6 (additiv): Freiform-Metadaten (SubD-Kontrollkäfig, Creases, Symmetrie, Auswahl) – rückwärtskompatibel zu Projektformat 3
export const FreiformSymmetrie = z.object({
  x: z.boolean(),
  y: z.boolean(),
  z: z.boolean(),
  mittenClipping: z.boolean().optional(),
});
export const FreiformKaefig = z.object({
  positionen: z.array(zahl).refine((p) => p.length % 3 === 0, { message: tr("Positionen müssen 3er-Tripel sein") }),
  flaechen: z.array(z.array(z.number().int().nonnegative()).min(3)),
  kantenSchaerfe: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), zahl.min(0).max(1)])),
  punktSchaerfe: z.array(z.tuple([z.number().int().nonnegative(), zahl.min(0).max(1)])),
});
export const FreiformAuswahlSchema = z.object({
  art: z.enum(["punkt", "kante", "flaeche"]),
  elemente: z.array(z.number().int().nonnegative()),
  kantenPaare: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])).optional(),
});
export const FreiformGitter = z.object({
  aufloesung: z.tuple([z.number().int().min(2).max(6), z.number().int().min(2).max(6), z.number().int().min(2).max(6)]),
  bereich: z.object({ min: Vec3, max: Vec3 }),
  punkte: z.array(zahl).refine((p) => p.length >= 24 && p.length % 3 === 0, { message: tr("Positionen müssen 3er-Tripel sein") }),
  auswahl: z.array(z.number().int().nonnegative()).optional(),
});
export const Freiform = z.object({
  modus: z.enum(["kaefig", "gitter", "pinsel"]),
  subdStufe: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  symmetrie: FreiformSymmetrie,
  schwellenWinkel: zahl.min(0).max(180).optional(),
  kaefig: FreiformKaefig.optional(),
  gitter: FreiformGitter.optional(),
  auswahl: FreiformAuswahlSchema.optional(),
});

export const Objekt = z.discriminatedUnion("art", [
  z.object({
    ...gemeinsam,
    art: z.literal("koerper"),
    shape: ShapeRef,
    erzeuger: Erzeuger.optional(),
    ...druckFelder,
    rollen: z.array(z.object({ name: z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*$/), tags: z.array(Tag) })).max(256).optional(),
    rollenVerloren: z.array(z.string()).max(256).optional(),
    flaechenFarben: z.array(z.tuple([Tag, Farbe])).default([]),
    merkmale: z.array(Merkmal).max(1000).optional(),
    basis: ShapeRef.optional(), // Shape vor dem ersten Merkmal (bei Erzeuger-Körpern: Ergebnis des Erzeugers)
    herkunft: Herkunft.optional(), // 1.1: aus einem Import
    darstellung: Darstellung.optional(), // 1.1: als Hüllkörper zeigen
  }),
  z.object({ ...gemeinsam, art: z.literal("flaeche"), shape: ShapeRef, erzeuger: Erzeuger.optional() }), // Sheet
  // `ebene`: ebene Kurve (Rechteck, Kreis …) – Kurven einer Ebene bilden zusammen die Regionen
  z.object({ ...gemeinsam, art: z.literal("kurve"), shape: ShapeRef, erzeuger: Erzeuger.optional(), ebene: EbeneSchema.optional() }),
  // Konstruktionsebene: `ebene` = zuletzt abgeleitete Lage (Welt) bzw. die eingefrorene, wenn verwaist; ohne
  // Bezug „fixiert“. Der Bezug folgt einer Fläche (versetzt), dem Bett, einer anderen Ebene, zwei Flächen (mittig) oder
  // einer Kante samt Bezugsfläche (winkel); `rolle`: Bezugsrolle des Erzeugers (gilt nach dem Neurechnen, wie bei Merkmalen).
  z.object({ ...gemeinsam, art: z.literal("ebene"), ebene: EbeneSchema, groesse: zahl.positive().optional(), bezug: EbenenBezug.optional(), verwaist: z.literal(true).optional() }),
  // Skizze: `ebene` = Lage (Welt), mit Bezug die zuletzt abgeleitete (wie Konstruktionsebenen); die Elemente
  // bleiben beim Nachführen in Ebenenkoordinaten gleich
  z.object({ ...gemeinsam, art: z.literal("skizze"), ebene: EbeneSchema, bezug: EbenenBezug.optional(), verwaist: z.literal(true).optional(), modell: SkizzenModell }),
  z.object({ ...gemeinsam, art: z.literal("instanz"), komponente: Id }),
  z.object({
    ...gemeinsam,
    art: z.literal("mass"), // Smart Dimension: anklicken, Zahl ändern → Direktänderung
    // additiv: „laenge“ einer geraden Kante; Körpermaße sind getriebene Direktmaße – `wert` ist der zuletzt
    // gemessene Stand, angezeigt wird immer live
    massArt: z.enum(["abstand", "radius", "durchmesser", "winkel", "laenge"]),
    // 1.1 (additiv): ein Punkt merkt sich, woran er gefangen wurde (werkzeuge/punktanker.ts) – Kanten-Tags, die über die
    // Historien folgen; verloren = der Anker ist weg, das Maß steht an der letzten bekannten Stelle. Ein Anker-Tag, den
    // es (nach einem Erzeuger-Neubau) nicht mehr gibt, ist kein Ladefehler: das Maß zeigt dann „Bezug verloren“. Mehr als
    // ANKER_KANTEN_MAX (16) Kanten legt ankerVon nie an – auch nicht an einer Spitze mit 20 Flächen.
    ziele: z.array(z.object({ objekt: Id, tag: Tag.optional(), punkt: Vec3.optional(), anker: z.object({ art: z.enum(["ecke", "zentrum", "mitte"]), kanten: z.array(Tag).min(1).max(ANKER_KANTEN_MAX) }).optional(), verloren: z.literal(true).optional() })).min(1).max(2),
    wert: zahl.nonnegative(), // mm bzw. Grad
    position: Vec3, // wo die Beschriftung sitzt
    bewegt: z.enum(["a", "b", "beide"]).optional(), // Abstand zweier Flächen – welche beim Ändern wandert (fehlt: b)
    formel: z.string().max(500).optional(), // 1.4 (additiv): gebundene Parameter-Formel am Körpermaß
  }),
  // Netzkörper: Dreiecksnetz statt B-Rep – STL/3MF-Import, Bild-Relief, STL-Zerleger, Freiform (1.6)
  z.object({ ...gemeinsam, art: z.literal("netz"), netz: NetzRef, erzeuger: Erzeuger.optional(), ...druckFelder, darstellung: Darstellung.optional(), freiform: Freiform.optional() }),
]);
export type Objekt = z.infer<typeof Objekt>;

export const Gruppe = z.object({ id: Id, name: z.string().max(200), eltern: Id.optional(), offen: z.boolean().default(true) });
export const Komponente = z.object({ id: Id, name: z.string().max(200), objekte: z.array(Id) });
export const Variable = z.object({ name: z.string().regex(/^[A-Za-zÄÖÜäöüß_][\wÄÖÜäöüß]*$/), ausdruck: z.string().max(500) });

// 1.4 (additiv): Baugruppen-Gelenke (Starr, Dreh-, Schiebe-, Zylindrisch) für Kinematik & Bewegungstests
export const GELENK_ARTEN = ["starr", "dreh", "schiebe", "zylindrisch"] as const;
export const GelenkArt = z.enum(GELENK_ARTEN);
export const GelenkKopplung = z.object({
  quelle: Id, // ID des antreibenden Gelenks
  faktor: zahl, // Übersetzung (z. B. -0.5 Zahnrad 2:1 gegenläufig, 8/360 Spindel TR8×8)
  versatz: zahl.default(0), // optionaler Nullpunkt-Versatz
});
export type GelenkKopplung = z.infer<typeof GelenkKopplung>;

export const Gelenk = z.object({
  id: Id,
  name: z.string().max(200),
  art: GelenkArt,
  a: Id,
  b: Id,
  ursprungA: Vec3,
  achseA: Vec3,
  ursprungB: Vec3,
  achseB: Vec3,
  wert: zahl.default(0),
  versatz: zahl.default(0),
  min: zahl.optional(),
  max: zahl.optional(),
  kopplung: GelenkKopplung.optional(),
});
export type Gelenk = z.infer<typeof Gelenk>;

// 1.4 (additiv): Verlustfreie Explosionsansicht (Basis-Platzierungen, Ursprünge & Versatzvektoren je Objekt)
export const EXPLOSION_ARTEN = ["radial", "x", "y", "z", "stapel"] as const;
export const ExplosionArt = z.enum(EXPLOSION_ARTEN);
export const ExplosionEintrag = z.object({
  id: Id,
  basis: Matrix4,
  ursprung: Vec3,
  versatz: Vec3,
});
export type ExplosionEintrag = z.infer<typeof ExplosionEintrag>;
export const Explosion = z.object({
  art: ExplosionArt,
  faktor: zahl.min(0).max(10),
  mitte: Vec3,
  eintraege: z.array(ExplosionEintrag).max(10_000),
});
export type Explosion = z.infer<typeof Explosion>;

// Maß-Ziel ohne Bezug: das Zielobjekt fehlt, oder es trägt den Flächen-/Kanten-Tag nicht (mehr) – auch, weil es kein
// Körper mehr ist (Netz, Ebene …). null: der Bezug ist da; sonst der Text der Prüfung. Die EINE Stelle für diese
// Bedingung: ProjektSchema lehnt damit ab, masseOhneBezug sucht damit, was Speichern weglassen darf.
function massZielOhneBezug(z: { objekt: string; tag?: number }, objekte: ReadonlyMap<string, Objekt>): string | null {
  const x = objekte.get(z.objekt);
  if (!x) return tr`Maß-Ziel ${z.objekt} fehlt`;
  if (z.tag === undefined) return null;
  const da = "shape" in x && (x.shape.flaechenTags.includes(z.tag) || x.shape.kantenTags.includes(z.tag));
  return da ? null : tr`Tag ${z.tag} gibt es an ${z.objekt} nicht`;
}
// Die Maße einer Objektliste, die ProjektSchema NUR wegen eines verlorenen Bezugs ablehnt (massZielOhneBezug) – genau
// sie schreibt projektSchreiben (app/projekt.ts) nicht mit, damit Speichern immer geht. Wiederholt, bis nichts mehr
// dazukommt: ein Maß an einem solchen Maß verliert sein Ziel mit. Ein Maß, das auf sich selbst zeigt, bleibt ein Fehler.
export function masseOhneBezug(liste: readonly Objekt[]): Extract<Objekt, { art: "mass" }>[] {
  const objekte = new Map(liste.map((o) => [o.id, o]));
  const ohne = new Set<Objekt>();
  for (let weiter = true; weiter; ) {
    weiter = false;
    for (const o of [...objekte.values()]) {
      if (o.art !== "mass" || !Array.isArray(o.ziele) || !o.ziele.some((z) => z.objekt !== o.id && massZielOhneBezug(z, objekte))) continue;
      objekte.delete(o.id);
      ohne.add(o);
      weiter = true;
    }
  }
  return liste.filter((o): o is Extract<Objekt, { art: "mass" }> => ohne.has(o)); // in der Reihenfolge der Szene
}

// Format 3 (0.8.6): ohne Drucker – Projekt.drucker/material und die Profil-Schnappschüsse der Erzeuger entfallen.
// Gelesen werden 2 und 3: daten/migration.ts hebt 2 vor dieser Prüfung auf 3; geschrieben wird nur 3. 0.8.x lehnt 3
// mit „beschädigt oder zu neu“ ab.
export const PROJEKT_VERSION = 3;
export const Manifest = z.object({
  format: z.literal("formwerk-projekt"),
  version: z.literal(PROJEKT_VERSION),
  app: z.string(), // z. B. "Formwerk 0.4.1"
  kern: z.string(), // z. B. "nativ OCCT 7.9.3" – BREP ist an die OCCT-Version gebunden
  erstellt: z.iso.datetime(),
  geaendert: z.iso.datetime(),
});

export const ProjektSchema = z
  .object({
    manifest: Manifest,
    einheit: z.literal("mm").default("mm"),
    objekte: z.array(Objekt),
    gruppen: z.array(Gruppe).default([]),
    komponenten: z.array(Komponente).default([]),
    variablen: z.array(Variable).default([]),
    // additiv, Format bleibt 3: fehlt bei älteren Projekten; geschrieben nur, wenn es Rezepte gibt
    rezepte: z.array(Rezept).max(REZEPT_GRENZEN.rezepte).optional(),
    // 1.4 (additiv): Baugruppen-Gelenke – geschrieben nur, wenn es Gelenke gibt
    gelenke: z.array(Gelenk).max(500).optional(),
    // 1.4 (additiv): Aktive Explosionsansicht – geschrieben nur, wenn explodiert
    explosion: Explosion.optional(),
  })
  .superRefine((p, ctx) => {
    const fehler = (message: string) => ctx.addIssue({ code: "custom", message });
    // Ids eindeutig – je Namensraum (Objekte, Gruppen, Komponenten)
    const eindeutig = (liste: { id: string }[], was: string) => {
      const ids = new Set<string>();
      for (const x of liste) {
        if (ids.has(x.id)) fehler(tr`${was}-Id doppelt: ${x.id}`);
        ids.add(x.id);
      }
    };
    eindeutig(p.objekte, tr("Objekt"));
    eindeutig(p.gruppen, tr("Gruppen"));
    eindeutig(p.komponenten, tr("Komponenten"));
    eindeutig(p.rezepte ?? [], tr("Rezept"));
    eindeutig(p.gelenke ?? [], tr("Gelenk"));
    const objekte = new Map(p.objekte.map((o) => [o.id, o]));
    for (const g of p.gelenke ?? []) {
      if (g.a === g.b) fehler(tr`Gelenk ${g.id}: Objekt darf nicht mit sich selbst verbunden werden`);
      if (!objekte.has(g.a)) fehler(tr`Gelenk ${g.id}: Bezugsobjekt ${g.a} fehlt`);
      if (!objekte.has(g.b)) fehler(tr`Gelenk ${g.id}: Kindobjekt ${g.b} fehlt`);
    }
    const gruppen = new Map(p.gruppen.map((g) => [g.id, g]));
    const komponenten = new Map(p.komponenten.map((k) => [k.id, k]));
    for (const o of p.objekte) {
      if (o.gruppe && !gruppen.has(o.gruppe)) fehler(tr`${o.id}: Gruppe ${o.gruppe} fehlt`);
      if (o.art === "instanz" && !komponenten.has(o.komponente)) fehler(tr`${o.id}: Komponente ${o.komponente} fehlt`);
      if (o.art === "koerper") {
        const flaechen = new Set(o.shape.flaechenTags);
        for (const [t] of o.flaechenFarben) if (!flaechen.has(t)) fehler(tr`${o.id}: Flächenfarbe für unbekannte Fläche ${t}`);
        // Merkmal-Ids je Körper eindeutig; Flächen aktiver Merkmale ⊂ Tags (ein verwaistes ist nicht
        // abgezogen, seine Flächen gibt es gerade nicht); basis nur zusammen mit Merkmalen oder Magnettaschen
        const merkmalIds = new Set<string>();
        for (const m of o.merkmale ?? []) {
          if (merkmalIds.has(m.id)) fehler(tr`${o.id}: Merkmal-Id doppelt: ${m.id}`);
          merkmalIds.add(m.id);
          if (!m.verwaist) for (const t of m.flaechen) if (!flaechen.has(t)) fehler(tr`${o.id}: Merkmal ${m.id} nennt unbekannte Fläche ${t}`);
        }
        if (o.basis && !o.merkmale?.length && o.erzeuger?.art !== "magnet") fehler(tr`${o.id}: basis ohne Merkmale`); // Magnettaschen rechnen aus ihr neu
      }
      if (o.art === "koerper" || o.art === "netz") {
        const einlagenIds = new Set<string>();
        for (const e of o.einlagen ?? []) {
          if (einlagenIds.has(e.id)) fehler(tr`${o.id}: Einlage-Id doppelt: ${e.id}`);
          einlagenIds.add(e.id);
        }
      }
      if (o.art === "skizze") for (const t of skizzenModellFehler(o.modell)) fehler(`${o.id}: ${t}`);
      if ((o.art === "ebene" || o.art === "skizze") && o.bezug) {
        // Anzahl der Ziele je Art; ohne `verwaist` existieren die Ziele und tragen ihren Tag (Kante bei winkel)
        const b = o.bezug;
        if (b.ziele.length !== EBENEN_BEZUG_ZIELE[b.art]) fehler(tr`${o.id}: Ebenen-Bezug „${b.art}“ braucht ${EBENEN_BEZUG_ZIELE[b.art]} Ziel(e)`);
        if (!o.verwaist)
          b.ziele.forEach((z, i) => {
            const x = objekte.get(z.objekt);
            if (z.objekt === o.id) return fehler(tr`${o.id}: Ebene folgt sich selbst`);
            if (!x) return fehler(tr`${o.id}: Ebenen-Ziel ${z.objekt} fehlt`);
            if (b.art === "ebene") return x.art !== "ebene" ? fehler(tr`${o.id}: Ebenen-Ziel ${z.objekt} ist keine Ebene`) : undefined;
            const kante = b.art === "winkel" && i === 0;
            const tags = x.art === "koerper" ? new Set(kante ? x.shape.kantenTags : x.shape.flaechenTags) : null;
            if (!tags) fehler(tr`${o.id}: Ebenen-Ziel ${z.objekt} ist kein Körper`);
            else if (z.tag === undefined || !tags.has(z.tag)) fehler(tr`${o.id}: ${kante ? tr("Kante") : tr("Fläche")} ${z.tag ?? "–"} gibt es an ${z.objekt} nicht`);
          });
      }
      if (o.art === "mass") {
        const n = o.ziele.length;
        if ((o.massArt === "radius" || o.massArt === "durchmesser" || o.massArt === "laenge") && (n !== 1 || o.ziele[0].tag === undefined)) fehler(tr`${o.id}: ${o.massArt} braucht genau eine Fläche oder Kante`);
        if (o.massArt === "winkel" && (n !== 2 || o.ziele.some((z) => z.tag === undefined))) fehler(tr`${o.id}: Winkel braucht zwei Flächen oder Kanten`);
        if (o.massArt === "winkel" && o.wert > 360) fehler(tr`${o.id}: Winkel über 360°`);
        for (const z of o.ziele) {
          if (z.objekt === o.id) fehler(tr`${o.id}: Maß zeigt auf sich selbst`);
          else {
            const ohne = massZielOhneBezug(z, objekte);
            if (ohne) fehler(`${o.id}: ${ohne}`);
          }
          if (z.tag === undefined && z.punkt === undefined && o.massArt === "abstand" && n === 1) fehler(tr`${o.id}: Abstand ohne Bezug`);
        }
      }
    }
    for (const k of p.komponenten) for (const o of k.objekte) if (!objekte.has(o)) fehler(tr`Komponente ${k.id}: Objekt ${o} fehlt`);
    // Ebenen-Ketten ohne Kreis
    for (const o of p.objekte) {
      if (o.art !== "ebene") continue;
      const gesehen = new Set<string>([o.id]);
      for (let x = o; x?.art === "ebene" && x.bezug?.art === "ebene" && x.bezug.ziele[0]; ) {
        const n = x.bezug.ziele[0].objekt;
        if (gesehen.has(n)) {
          fehler(tr`Ebenen im Kreis: ${o.id}`);
          break;
        }
        gesehen.add(n);
        const y = objekte.get(n);
        if (y?.art !== "ebene") break;
        x = y;
      }
    }
    // Komponenten dürfen sich nicht (auch nicht über Umwege) selbst enthalten
    const enthaelt = (k: string) =>
      (komponenten.get(k)?.objekte ?? []).flatMap((id) => {
        const o = objekte.get(id);
        return o?.art === "instanz" ? [o.komponente] : [];
      });
    for (const k of p.komponenten) {
      const offen = enthaelt(k.id);
      const gesehen = new Set<string>();
      while (offen.length) {
        const x = offen.pop()!;
        if (x === k.id) {
          fehler(tr`Komponente ${k.id} enthält sich selbst`);
          break;
        }
        if (gesehen.has(x)) continue;
        gesehen.add(x);
        offen.push(...enthaelt(x));
      }
    }
    for (const g of p.gruppen) if (g.eltern && !gruppen.has(g.eltern)) fehler(tr`Gruppe ${g.id}: Eltern ${g.eltern} fehlen`);
    for (const g of p.gruppen) {
      const gesehen = new Set<string>();
      for (let x: z.infer<typeof Gruppe> | undefined = g; x?.eltern; x = gruppen.get(x.eltern)) {
        if (gesehen.has(x.id)) {
          fehler(tr`Gruppen im Kreis: ${g.id}`);
          break;
        }
        gesehen.add(x.id);
      }
    }
    const namen = p.variablen.map((v) => v.name);
    if (new Set(namen).size !== namen.length) fehler(tr("Variablenname doppelt"));
  });
export type Projekt = z.infer<typeof ProjektSchema>;

export class ProjektFehler extends Error {}

// Schlüssel in der Reihenfolge der Eingabe (zod legt erst die bekannten, dann die fremden an; Standardwerte, die
// in der Eingabe fehlten, kommen ans Ende) – so schreibt Speichern ein geladenes Objekt, vor allem einen
// Erzeuger aus einer neueren Version, bitgleich zurück.
function reihenfolgeWie<T>(roh: unknown, aus: T): T {
  if (Array.isArray(aus)) return (Array.isArray(roh) && roh.length === aus.length ? aus.map((x, i) => reihenfolgeWie(roh[i], x)) : aus) as T;
  if (!schlichtesObjekt(aus) || !schlichtesObjekt(roh)) return aus;
  const eintraege: [string, unknown][] = [];
  for (const k of Object.keys(roh)) if (Object.hasOwn(aus, k)) eintraege.push([k, reihenfolgeWie(roh[k], aus[k])]);
  for (const k of Object.keys(aus)) if (!Object.hasOwn(roh, k)) eintraege.push([k, aus[k]]);
  return Object.fromEntries(eintraege) as T;
}

// Felder der Eingabe, die nach dem Prüfen fehlen – das Schema kennt sie nicht und zod streift sie ab. Als Pfade wie
// „objekte[2].glanz“ oder „manifest.thema“; höchstens `grenze` (wer mehr braucht, zählt selbst). Offene Objekte
// (looseObject: Erzeuger, Merkmale, Skizzenmodell …) behalten Unbekanntes und tauchen hier nicht auf. Für den Hinweis
// „aus einer neueren Formwerk-Version“ (projektformat.ts neuerHinweis): was hier steht, schriebe Speichern nicht zurück.
export const VERWORFEN_GRENZE = 200;
export function verworfeneFelder(roh: unknown, geprueft: unknown, grenze = VERWORFEN_GRENZE): string[] {
  const aus: string[] = [];
  const gehe = (a: unknown, b: unknown, pfad: string): void => {
    if (aus.length >= grenze) return;
    if (Array.isArray(a)) {
      if (Array.isArray(b) && a.length === b.length) for (let i = 0; i < a.length && aus.length < grenze; i++) gehe(a[i], b[i], `${pfad}[${i}]`);
      return;
    }
    if (!schlichtesObjekt(a) || !schlichtesObjekt(b)) return;
    for (const k of Object.keys(a)) {
      if (aus.length >= grenze) return;
      const hier = pfad ? `${pfad}.${k}` : k;
      if (!Object.hasOwn(b, k)) aus.push(hier);
      else gehe(a[k], b[k], hier);
    }
  };
  gehe(roh, geprueft, "");
  return aus;
}

// Bekannte Altlasten: Felder, die diese Version bewusst nicht mehr kennt (Format 2 → 3, „druckerfrei“ seit 0.8.6 –
// daten/migration.ts nimmt sie aus Format-2-Dateien heraus, in einer Format-3-Datei streift sie das Schema ab). Wer
// sie verliert, verliert nichts, was nicht schon 0.8.6 verworfen hat – darum vor verworfeneFelder herausnehmen, sonst
// meldete ein Projekt dieser (oder einer älteren) Version „Angaben einer neueren Version“. drucker/material nur als
// Text, wie 0.8 sie schrieb: ein Feld gleichen Namens mit anderem Aufbau (etwa ein Aussehen als Objekt) wäre neu.
// Liefert eine Kopie ohne sie; die Eingabe bleibt, wie sie ist.
export function ohneAltlasten(roh: unknown): unknown {
  if (!schlichtesObjekt(roh)) return roh;
  const text = (x: unknown) => typeof x === "string";
  const p: Record<string, unknown> = { ...roh };
  for (const k of ["drucker", "material"]) if (text(p[k])) delete p[k];
  if (Array.isArray(roh.objekte)) {
    p.objekte = roh.objekte.map((o) => {
      if (!schlichtesObjekt(o)) return o;
      const x: Record<string, unknown> = { ...o };
      for (const k of ["drucker", "material"]) if (text(x[k])) delete x[k];
      delete x.druckhilfe;
      if (Array.isArray(o.einlagen)) x.einlagen = o.einlagen.map((e) => (schlichtesObjekt(e) && "raster" in e ? (({ raster: _r, ...rest }) => rest)(e) : e));
      return x;
    });
  }
  return p;
}

export function projektPruefen(roh: unknown): Projekt {
  // 0.96: ein neueres Projektformat ausdrücklich als „zu neu“ melden, nicht als „beschädigt“
  const zuNeu = formatZuNeuText(roh, PROJEKT_VERSION, VERSION);
  if (zuNeu) throw new ProjektFehler(zuNeu);
  const r = ProjektSchema.safeParse(roh);
  if (r.success) return reihenfolgeWie(roh, r.data);
  const erste = r.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || tr("Projekt")}: ${i.message}`);
  const neuer = neuereAppText(roh, VERSION);
  throw new ProjektFehler(tr`Projektdatei ist beschädigt oder zu neu:\n${erste.join("\n")}${neuer ? `\n${neuer}` : ""}`);
}

// ── Listen-Parameter als JSON-Text (Helfer für erzeuger/param.ts) ──
// Versioniert ({"v":1,…}), kanonisch (Schlüssel sortiert, Zahlen auf höchstens 6 Nachkommastellen, −0 → 0,
// undefined fällt weg) und höchstens LISTEN_JSON_GRENZE Bytes. Gleicher Inhalt ⇒ gleicher Text: ein Erzeuger
// bleibt beim Speichern bitgleich, und „Enter unverändert = fertig“ ist ein Textvergleich.
export function kanonischesJson(wert: unknown): string {
  const norm = (x: unknown, tiefe: number): unknown => {
    if (typeof x === "number") {
      if (!Number.isFinite(x)) throw new Error(tr("Liste: Zahl ist nicht endlich"));
      // Über den Dezimaltext runden, nicht x·1e6: das liefe bei großen Zahlen über (1e303 → null)
      // und wäre nahe 2^52 nicht mehr idempotent. toFixed rundet exakt; ab 1e21 bleibt die Zahl, wie sie ist.
      const r = Number(x.toFixed(6));
      return r === 0 ? 0 : r; // auch −0
    }
    if (x === null || typeof x === "string" || typeof x === "boolean") return x;
    if (tiefe >= JSON_TIEFE) throw new Error(tr("Liste: zu tief verschachtelt"));
    if (Array.isArray(x)) return x.map((y) => (y === undefined ? null : norm(y, tiefe + 1))); // wie JSON.stringify
    if (!schlichtesObjekt(x) || ![Object.prototype, null].includes(Object.getPrototypeOf(x))) throw new Error(tr("Liste: kein JSON-Wert"));
    return Object.fromEntries(
      Object.keys(x)
        .sort()
        .filter((k) => x[k] !== undefined)
        .map((k) => [k, norm(x[k], tiefe + 1)]),
    );
  };
  return JSON.stringify(norm(wert, 0));
}
export function listenJson(wert: { v: number } & Record<string, unknown>): string {
  if (!schlichtesObjekt(wert) || !Number.isInteger(wert.v) || wert.v < 1) throw new Error(tr("Liste: Version v (ganze Zahl ≥ 1) fehlt"));
  const t = kanonischesJson(wert);
  if (!unterGrenze(t)) throw new Error(tr`Liste: über ${LISTEN_JSON_GRENZE / 1024} KB`);
  return t;
}
// Ist der Text eine Liste in kanonischer Form? (Prüfung beim Lesen; eine fremde Form lässt sich so erkennen)
export function istListenJson(t: string): boolean {
  try {
    const w: unknown = JSON.parse(t);
    return schlichtesObjekt(w) && listenJson(w as { v: number }) === t;
  } catch {
    return false;
  }
}
