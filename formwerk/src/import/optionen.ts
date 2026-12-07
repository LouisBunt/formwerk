// Import-Optionen („kurz wie Blender“): Einheit der Datei, Maßstab, Achse oben, aufs Bett, Ablage, Mehrteil,
// Ebene (Kurven/Referenzbild) und was aus einem Bild wird. Vorgaben je Format, gemerkt je Format (vorgaben) – die
// Fernsteuerung gibt sie als Parameter mit.

import type { ParamWert } from "../daten/schema.ts";
import { type Achse, EINHEIT_MM, type Einheit, type Format, type FormatId } from "./formate.ts";
import type { Ablage } from "./hilfen.ts";
import type { EbenenWahl } from "./kurven.ts";
import { tr } from "../sprache/sprache.ts";

export interface ImportOptionen {
  einheit: Einheit;
  massstab: number; // zusätzlicher Faktor (1 = wie die Einheit sagt)
  achse: Achse; // was in der Datei „oben“ ist
  aufsBett: boolean; // Unterseite auf Z = 0
  ablage: Ablage;
  teile: "einzeln" | "zusammen"; // Mehrteil (3MF, OBJ mit o …): je Teil ein Objekt oder ein Netz
  ebene: EbenenWahl; // Kurven, Referenzbild
  bildAls: "referenz" | "relief";
  bildBreite: number; // mm, 0 = aus der Datei (DPI) bzw. 100 mm
}

export const MASSSTAB_GRENZEN = { min: 1e-6, max: 1e6 } as const;
export const BILD_BREITE_MAX = 10_000;

export function vorgabeOptionen(f: Format): ImportOptionen {
  return { einheit: f.einheit, massstab: 1, achse: f.achse, aufsBett: true, ablage: "rechts", teile: "einzeln", ebene: "xy", bildAls: "referenz", bildBreite: 0 };
}

// Merk-Schlüssel (VorgabeName: Buchstabe zuerst, nur [A-Za-z0-9_])
const praefix = (id: FormatId) => (id === "3mf" ? "dreimf" : id);
const FELDER = ["einheit", "massstab", "achse", "aufsBett", "ablage", "teile", "ebene", "bildAls", "bildBreite"] as const;

export function gemerkteOptionen(f: Format, gemerkt: Record<string, ParamWert>): Partial<ImportOptionen> {
  const aus: Record<string, unknown> = {};
  for (const k of FELDER) {
    const w = gemerkt[`${praefix(f.id)}_${k}`];
    if (w !== undefined) aus[k] = w;
  }
  return optionenPruefen(f, aus).optionen;
}
export function merkWerte(f: Format, o: ImportOptionen): Record<string, ParamWert> {
  return Object.fromEntries(FELDER.map((k) => [`${praefix(f.id)}_${k}`, o[k] as ParamWert]));
}

const EINHEITEN: readonly Einheit[] = ["datei", "mm", "cm", "m", "zoll"];
// Unbekanntes von außen (Fern, gemerkt) prüfen: Gültiges übernehmen, der Rest kommt als Fehlerliste zurück
export function optionenPruefen(f: Format, roh: Record<string, unknown>): { optionen: Partial<ImportOptionen>; fehler: string[] } {
  const o: Partial<ImportOptionen> = {};
  const fehler: string[] = [];
  const nimm = <K extends keyof ImportOptionen>(k: K, ok: (v: unknown) => boolean, text: string) => {
    const v = roh[k];
    if (v === undefined) return;
    if (ok(v)) o[k] = v as ImportOptionen[K];
    else fehler.push(`${k}: ${text}`);
  };
  nimm("einheit", (v) => EINHEITEN.includes(v as Einheit) && (v !== "datei" || f.einheit === "datei") && (f.einheitWaehlbar || v === f.einheit), f.einheitWaehlbar ? tr`eine von ${(f.einheit === "datei" ? EINHEITEN : EINHEITEN.slice(1)).join(", ")}` : tr`bei ${f.name} kommt die Einheit aus der Datei – nur „datei“ (Größe über massstab)`);
  nimm("massstab", (v) => typeof v === "number" && v >= MASSSTAB_GRENZEN.min && v <= MASSSTAB_GRENZEN.max, tr`Zahl von ${MASSSTAB_GRENZEN.min} bis ${MASSSTAB_GRENZEN.max}`);
  nimm("achse", (v) => v === "z" || v === "y" || v === "flach", tr("z, y oder flach"));
  nimm("aufsBett", (v) => typeof v === "boolean", tr("true oder false"));
  nimm("ablage", (v) => v === "rechts" || v === "mittig" || v === "datei", tr("rechts, mittig oder datei"));
  nimm("teile", (v) => v === "einzeln" || v === "zusammen", tr("einzeln oder zusammen"));
  nimm("ebene", (v) => v === "xy" || v === "xz" || v === "yz", tr("xy, xz oder yz"));
  nimm("bildAls", (v) => v === "referenz" || v === "relief", tr("referenz oder relief"));
  nimm("bildBreite", (v) => typeof v === "number" && v >= 0 && v <= BILD_BREITE_MAX, tr`0 bis ${BILD_BREITE_MAX} mm`);
  return { optionen: o, fehler };
}

// mm je Datei-Einheit × Maßstab; „datei“ nimmt, was der Leser gefunden hat (fehlt es: mm)
export function faktor(o: ImportOptionen, mmAusDatei: number | null): number {
  const e = o.einheit === "datei" ? (mmAusDatei ?? 1) : EINHEIT_MM[o.einheit];
  return e * o.massstab;
}
