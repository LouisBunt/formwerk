// Projektformat 2 → 3 (F13 §1.3, 0.8.6 „druckerfrei“): läuft beim Lesen, VOR projektPruefen, einmal je Datei – auch
// für Autosave und Wiederherstellen (alles geht durch app/projekt.ts projektLesen). Rein: arbeitet auf dem rohen JSON
// und kennt die Erzeuger nur über `defVon` (Art → Version und migrieren), damit Tests ohne Szene auskommen.
//
// Schritte für ein Projekt mit manifest.version 2:
//   1. Erzeuger bekannter Art mit älterer Version laufen durch def.migrieren(alt, von, { profil }) – `profil` ist der
//      alte Schnappschuss „wie gebaut“ (nur lesend, ProfilAlt). Danach entfällt erzeuger.profil bei allen Erzeugern.
//   2. Brim-Ohren (Objekte mit `druckhilfe`) werden gelöscht (Louis 27.10.: nicht als Körper behalten).
//   3. Probestücke werden flach: Erzeuger wellenprobe, scharnier-probe, inlay-probe, gehaeuse-probe, passprobe und
//      die Bajonett-Rollen probe-hals/probe-ring. Name, Gruppe und Geometrie bleiben.
//   4. Die Pseudo-Erzeuger zylinder/kugel v1 (nie bearbeitbar) entfallen – die Körper sind flach.
//   5. drucker/material an Körpern und Netzen, Einlage.raster und Projekt.drucker/material entfallen.
//   6. Bericht für die Meldung „Aus 0.8 übernommen: 3 Erzeuger umgestellt · 2 Brim-Ohren entfernt · 1 Probestück flach“.
// Regel „Geometrie bleibt“: die Migration ändert nie ein BREP und nie eine Platzierung. migrieren() wählt die
// Parameter so, dass ein Neurechnen dieselbe Geometrie ergibt (Tabelle je Erzeuger: F13 §D2).

import { z } from "zod";

// Der alte Profil-Schnappschuss eines Erzeugers (bis 0.8.x `erzeuger.profil`): Drucker × Material × Preset, „Druckzugaben
// aus“ und ALLE Zahlen des Profils flach unter ihren Pfaden wie im früheren PROFIL_FELDER – z. B. „zugabe.bohrung“,
// „passung.spielGehaeuse“, „bettfase.gehaeuse“, „schicht“, „linienbreite“, „bett.0“. Nur lesend.
export const ProfilAltSchema = z.looseObject({
  drucker: z.string().min(1).max(64),
  material: z.string().min(1).max(32),
  preset: z.string().min(1).max(32),
  zugabenAus: z.boolean(),
  werte: z.record(z.string().max(100), z.number().finite()),
  herkunft: z.record(z.string().max(100), z.string().max(200)),
});
export type ProfilAlt = z.infer<typeof ProfilAltSchema>;

// Dritter Parameter von ErzeugerDef.migrieren: was die Datei über die alte Rechnung weiß
export interface MigrationsKontext {
  profil?: ProfilAlt; // fehlt: Erzeuger ohne Schnappschuss (dann gelten die Startwerte)
  objekt?: Readonly<Record<string, unknown>>; // das rohe Objekt (z. B. Einlagen der Magnettaschen), nur lesend
  objektVon?: (id: string) => Readonly<Record<string, unknown>> | undefined; // rohe Objekte der Datei (Satz-Partner)
}

// Ein Wert des alten Profils; fehlt der Schnappschuss oder der Pfad, gilt `sonst`
export const altWert = (k: MigrationsKontext | undefined, pfad: string, sonst: number): number => {
  const w = k?.profil?.werte[pfad];
  return typeof w === "number" && Number.isFinite(w) ? w : sonst;
};
// Eine Druckzugabe „wie gebaut“ (Pfad ohne „zugabe.“): mit „Druckzugaben aus“ war sie 0
export const altZugabe = (k: MigrationsKontext | undefined, name: string, sonst: number): number =>
  k?.profil?.zugabenAus ? 0 : altWert(k, `zugabe.${name}`, sonst);

// „aus 0.8 übernommen“ (F13 §1.3): migrieren() friert Auto-Werte ein, die die neuen Regeln anders rechnen würden. Sie
// stehen als JSON {Parameter: Wert} im Parameter `uebernommen`; die Info nennt sie, solange der Wert noch derselbe ist.
export const uebernommenJson = (werte: Readonly<Record<string, number>>): string => (Object.keys(werte).length ? JSON.stringify(werte) : "");
export function uebernommenListe(text: unknown, p: Readonly<Record<string, unknown>>): [string, number][] {
  if (typeof text !== "string" || !text) return [];
  try {
    const w = JSON.parse(text) as unknown;
    if (!objekt(w)) return [];
    return Object.entries(w).filter((e): e is [string, number] => typeof e[1] === "number" && p[e[0]] === e[1]);
  } catch {
    return [];
  }
}

// ── Schichtraster der 0.8-Drucker (nur zum Einfrieren gerundeter Maße) ─────────────────────────────────────
// 0.8 rundete Höhen auf das Raster des gewählten Schicht-Presets: Grenzen 0, e, e + s, e + 2s … Die Tabelle hält
// Schicht s und erste Schicht e der Presets von damals (Slicer-Profilsätze 12./20.10.2026), damit migrieren() auch
// Erzeuger ohne vollständigen Schnappschuss (z. B. das Taschen-Preset eines Inlays) gleich rechnet.
export interface AltRaster {
  schicht: number;
  erste: number;
}
const ALT_PRESETS: Readonly<Record<string, Readonly<Record<string, readonly [number, number]>>>> = {
  "zaribo-cht0.5": { standard: [0.25, 0.2], speed: [0.35, 0.2], qualitaet: [0.12, 0.2], leise: [0.25, 0.2], schlaf: [0.3, 0.2] },
  "bear-0.4": { standard: [0.2, 0.2], speed: [0.28, 0.2], qualitaet: [0.12, 0.2], leise: [0.2, 0.2], schlaf: [0.2, 0.2], vase: [0.2, 0.2] },
  "bear-cht1.0": { standard: [0.5, 0.3], speed: [0.6, 0.3], qualitaet: [0.25, 0.3], leise: [0.5, 0.3], schlaf: [0.5, 0.3], vase: [0.5, 0.3] },
  "generisch-0.4": { standard: [0.2, 0.2], speed: [0.3, 0.2], qualitaet: [0.1, 0.2] },
};
// Raster eines Druckers × Presets von damals; unbekannt → null
export function altPresetRaster(drucker: unknown, preset: unknown = "standard"): AltRaster | null {
  const t = typeof drucker === "string" && Object.hasOwn(ALT_PRESETS, drucker) ? ALT_PRESETS[drucker] : undefined;
  const r = t && typeof preset === "string" && Object.hasOwn(t, preset) ? t[preset] : undefined;
  return r ? { schicht: r[0], erste: r[1] } : null;
}
// Raster „wie gebaut“ aus dem Schnappschuss (Schicht, erste Schicht), sonst aus Drucker und Preset des Schnappschusses
export function altRaster(k: MigrationsKontext | undefined): AltRaster | null {
  const s = k?.profil?.werte.schicht, e = k?.profil?.werte.ersteSchicht;
  if (typeof s === "number" && s > 0 && typeof e === "number" && e > 0) return { schicht: s, erste: e };
  return k?.profil ? altPresetRaster(k.profil.drucker, k.profil.preset) : null;
}
// Der Standarddrucker von 0.8 (ohne Wahl in den Einstellungen): Zaribo 0,5 · PLA · Standard
export const ALT_STANDARD_DRUCKER = "zaribo-cht0.5";
// Raster „wie gebaut“; ohne Schnappschuss das des 0.8-Standarddruckers (Erzeuger, die immer gerastert haben)
export const altRasterOderStandard = (k: MigrationsKontext | undefined): AltRaster => altRaster(k) ?? altPresetRaster(ALT_STANDARD_DRUCKER)!;

// Inlay (0.8): k = passung.inlayK des Druckers je Seite und Teil, PETG + 0,0125 – die Fuge war k_Tasche + k_Inlay + g
const ALT_INLAY_K: Readonly<Record<string, number>> = { "zaribo-cht0.5": 0.0625, "bear-cht1.0": 0.1125, "bear-0.4": 0.05, "generisch-0.4": 0.05 };
export const altInlayK = (drucker: unknown, material: unknown): number => (ALT_INLAY_K[String(drucker)] ?? 0.05) + (material === "PETG" ? 0.0125 : 0);
// Größte Schichthöhe der Presets eines Druckers (0.8: Mindestdicken des Gehäuses in Schichten, F5 §3)
export function altSchichtMax(k: MigrationsKontext | undefined): number | null {
  const t = k?.profil && Object.hasOwn(ALT_PRESETS, k.profil.drucker) ? ALT_PRESETS[k.profil.drucker] : undefined;
  return t ? Math.max(...Object.values(t).map((r) => r[0])) : (altRaster(k)?.schicht ?? null);
}
const glatt = (x: number) => Math.round(x * 1e9) / 1e9;
// 0.8 zRaster: Höhe ab Bett nach oben auf die nächste Schichtgrenze, mindestens eine (erste) Schicht
export function altZRaster(x: number, r: AltRaster): number {
  if (x <= r.erste + 1e-6 * r.schicht) return r.erste;
  return glatt(r.erste + Math.ceil((x - r.erste) / r.schicht - 1e-6) * r.schicht);
}
// 0.8 schichtGrenze: nächste Grenze (0, e, e + s, …) unter bzw. über z
export function altSchichtGrenze(z: number, r: AltRaster, richtung: "unten" | "oben"): number {
  const tol = 1e-6 * r.schicht;
  if (richtung === "unten") {
    if (z < r.erste - tol) return 0;
    return glatt(r.erste + Math.max(0, Math.floor((z - r.erste) / r.schicht + 1e-6)) * r.schicht);
  }
  if (z <= tol) return 0;
  if (z <= r.erste + tol) return r.erste;
  return glatt(r.erste + Math.ceil((z - r.erste) / r.schicht - 1e-6) * r.schicht);
}

type Roh = Record<string, unknown>;
type ParamRoh = Record<string, unknown>;
export interface MigrationsDef {
  version: number;
  migrieren?(alt: ParamRoh, von: number, k?: MigrationsKontext): ParamRoh;
}

export interface MigrationsBericht {
  vonVersion: number; // Manifest-Version der Datei
  erzeuger: number; // umgestellt (migrieren gelaufen)
  ohren: number; // gelöschte Brim-Ohren-Körper
  proben: number; // flach gewordene Probestücke
  fehler: string[]; // Erzeuger, die sich nicht umstellen ließen (bleiben nur lesbar)
}

export const PROBE_ERZEUGER: readonly string[] = Object.freeze(["wellenprobe", "scharnier-probe", "inlay-probe", "gehaeuse-probe", "passprobe"]);
export const BAJONETT_PROBE_ROLLEN: readonly string[] = Object.freeze(["probe-hals", "probe-ring"]);
const PSEUDO_ERZEUGER: readonly string[] = ["zylinder", "kugel"];

const objekt = (x: unknown): x is Roh => typeof x === "object" && x !== null && !Array.isArray(x);
const leer = (vonVersion: number): MigrationsBericht => ({ vonVersion, erzeuger: 0, ohren: 0, proben: 0, fehler: [] });

// Meldungstext; null, wenn nichts umgestellt wurde
export function migrationsText(b: MigrationsBericht): string | null {
  if (b.vonVersion >= 3) return null;
  const teile = [
    b.erzeuger && `${b.erzeuger} Erzeuger umgestellt`,
    b.ohren && `${b.ohren} Brim-Ohren entfernt`,
    b.proben && `${b.proben} ${b.proben === 1 ? "Probestück" : "Probestücke"} flach`,
    b.fehler.length && `${b.fehler.length} Erzeuger nur lesbar`,
  ].filter(Boolean);
  return teile.length ? `Aus 0.8 übernommen: ${teile.join(" · ")}` : null;
}

// Hebt ein rohes Projekt (geparstes formwerk.json) auf Format 3. Das Eingabeobjekt bleibt unverändert; Format 3 und
// Fremdes (kein Objekt, unbekannte Version) kommen unverändert zurück – projektPruefen meldet dann den Fehler.
// Merkmale (G12) mit älterer Version: Parameter heben (z. B. „inlay-tasche“ v1 mit Druckern → v2)
export interface MerkmalMigrationsDef {
  version?: number;
  migrieren?(alt: Readonly<Record<string, unknown>>, von: number): Record<string, unknown>;
}
export function projektMigrieren(roh: unknown, defVon: (art: string) => MigrationsDef | undefined, merkmalVon: (art: string) => MerkmalMigrationsDef | undefined = () => undefined): { roh: unknown; bericht: MigrationsBericht } {
  if (!objekt(roh) || !objekt(roh.manifest) || roh.manifest.version !== 2 || !Array.isArray(roh.objekte)) {
    const v = objekt(roh) && objekt(roh.manifest) && typeof roh.manifest.version === "number" ? roh.manifest.version : 3;
    return { roh, bericht: leer(v) };
  }
  const p = structuredClone(roh) as Roh & { manifest: Roh; objekte: unknown[] };
  const bericht = leer(2);
  const weg = new Set<string>();

  // 2. Brim-Ohren
  for (const o of p.objekte) if (objekt(o) && o.druckhilfe !== undefined && typeof o.id === "string") weg.add(o.id);
  bericht.ohren = weg.size;

  // 3. Probestücke: welche Ids werden flach (für die Partnerlisten der übrigen Satzteile)
  const flach = new Set<string>();
  for (const o of p.objekte) {
    if (!objekt(o) || weg.has(o.id as string) || !objekt(o.erzeuger)) continue;
    const e = o.erzeuger;
    const rolle = objekt(e.satz) ? e.satz.rolle : undefined;
    if (PROBE_ERZEUGER.includes(e.art as string) || (e.art === "bajonett" && BAJONETT_PROBE_ROLLEN.includes(rolle as string))) flach.add(o.id as string);
  }
  bericht.proben = flach.size;

  const nachId = new Map<string, Roh>();
  for (const o of p.objekte) if (objekt(o) && typeof o.id === "string") nachId.set(o.id, o);
  const objektVon = (id: string) => nachId.get(id);
  const objekte: unknown[] = [];
  for (const o of p.objekte) {
    if (!objekt(o)) {
      objekte.push(o);
      continue;
    }
    if (weg.has(o.id as string)) continue;
    // 5. Drucker an Körpern und Netzen, Raster der Einlagen; Merkmale mit älterer Version heben
    if (o.art === "koerper" || o.art === "netz") {
      delete o.drucker;
      delete o.material;
      if (Array.isArray(o.einlagen)) for (const e of o.einlagen) if (objekt(e)) delete e.raster;
      if (Array.isArray(o.merkmale))
        for (const m of o.merkmale) {
          if (!objekt(m) || typeof m.art !== "string" || !objekt(m.parameter)) continue;
          const d = merkmalVon(m.art), von = typeof m.version === "number" ? m.version : 1;
          if (d?.migrieren && von < (d.version ?? 1)) {
            m.parameter = d.migrieren({ ...m.parameter }, von);
            m.version = d.version ?? 1;
          }
        }
    }
    if (objekt(o.erzeuger)) {
      const e = o.erzeuger;
      if (flach.has(o.id as string) || (PSEUDO_ERZEUGER.includes(e.art as string) && e.version === 1)) {
        delete o.erzeuger;
      } else {
        // 1. Erzeuger umstellen
        const def = typeof e.art === "string" ? defVon(e.art) : undefined;
        const von = typeof e.version === "number" ? e.version : 1;
        if (def && von < def.version && def.migrieren && objekt(e.parameter)) {
          try {
            const profil = ProfilAltSchema.safeParse(e.profil);
            e.parameter = def.migrieren({ ...e.parameter }, von, { ...(profil.success && { profil: profil.data }), objekt: o, objektVon });
            e.version = def.version;
            bericht.erzeuger++;
          } catch (f) {
            bericht.fehler.push(`${String(o.name ?? o.id)}: ${f instanceof Error ? f.message : String(f)}`);
          }
        }
        delete e.profil;
        if (objekt(e.satz) && Array.isArray(e.satz.partner)) e.satz.partner = e.satz.partner.filter((id) => !weg.has(id as string) && !flach.has(id as string));
      }
    }
    objekte.push(o);
  }
  // Verweise auf gelöschte Objekte: Komponenten verlieren sie, Ebenen mit Bezug werden verwaist, Maße entfallen
  const bleibt = (id: unknown) => !weg.has(id as string);
  p.objekte = objekte.filter((o) => {
    if (!objekt(o)) return true;
    if (o.art === "mass" && Array.isArray(o.ziele) && !o.ziele.every((z) => objekt(z) && bleibt(z.objekt))) return false;
    if (o.art === "ebene" && objekt(o.bezug) && Array.isArray(o.bezug.ziele) && !o.bezug.ziele.every((z) => objekt(z) && bleibt(z.objekt))) o.verwaist = true;
    return true;
  });
  if (Array.isArray(p.komponenten)) for (const k of p.komponenten) if (objekt(k) && Array.isArray(k.objekte)) k.objekte = k.objekte.filter(bleibt);

  delete p.drucker;
  delete p.material;
  p.manifest = { ...p.manifest, version: 3 };
  return { roh: p, bericht };
}
