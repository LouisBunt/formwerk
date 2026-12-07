// Projektformat 2 → 3 (0.8.6 „druckerfrei“): läuft beim Lesen, VOR projektPruefen, einmal je Datei – auch
// für Autosave und Wiederherstellen (alles geht durch app/projekt.ts projektLesen). Rein: arbeitet auf dem rohen JSON
// und kennt die Erzeuger nur über `defVon` (Art → Version und migrieren), damit Tests ohne Szene auskommen.
//
// Schritte für ein Projekt mit manifest.version 2:
//   1. Erzeuger bekannter Art mit älterer Version laufen durch def.migrieren(alt, von, { profil }) – `profil` ist der
//      alte Schnappschuss „wie gebaut“ (nur lesend, ProfilAlt). Danach entfällt erzeuger.profil bei allen Erzeugern.
//   2. Brim-Ohren (Objekte mit `druckhilfe`) werden gelöscht (nicht als Körper behalten).
//   3. Probestücke werden flach: Erzeuger wellenprobe, scharnier-probe, inlay-probe, gehaeuse-probe, passprobe und
//      die Bajonett-Rollen probe-hals/probe-ring. Name, Gruppe und Geometrie bleiben.
//   4. Die Pseudo-Erzeuger zylinder/kugel v1 (nie bearbeitbar) entfallen – die Körper sind flach.
//   5. drucker/material an Körpern und Netzen, Einlage.raster und Projekt.drucker/material entfallen.
//   6. Bericht für die Meldung „Aus 0.8 übernommen: 3 Erzeuger umgestellt · 2 Brim-Ohren entfernt · 1 Probestück flach“.
// Regel „Geometrie bleibt“: die Migration ändert nie ein BREP und nie eine Platzierung. migrieren() wählt die
// Parameter so, dass ein Neurechnen dieselbe Geometrie ergibt (je Erzeuger in seiner Migration).

import { z } from "zod";
import { STARTWERTE } from "./startwerte.ts";
import { tr } from "../sprache/sprache.ts";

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

// „aus 0.8 übernommen“: migrieren() friert Auto-Werte ein, die die neuen Regeln anders rechnen würden. Sie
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
// Schicht s und erste Schicht e der Presets von 0.8, damit migrieren() auch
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
// Der Standarddrucker von 0.8 (ohne Wahl in den Einstellungen): Profil „zaribo-cht0.5“ · PLA · Standard
export const ALT_STANDARD_DRUCKER = "zaribo-cht0.5";
// Raster „wie gebaut“; ohne Schnappschuss das des 0.8-Standarddruckers (Erzeuger, die immer gerastert haben)
export const altRasterOderStandard = (k: MigrationsKontext | undefined): AltRaster => altRaster(k) ?? altPresetRaster(ALT_STANDARD_DRUCKER)!;

// Inlay (0.8): k = passung.inlayK des Druckers je Seite und Teil, PETG + 0,0125 – die Fuge war k_Tasche + k_Inlay + g
const ALT_INLAY_K: Readonly<Record<string, number>> = { "zaribo-cht0.5": 0.0625, "bear-cht1.0": 0.1125, "bear-0.4": 0.05, "generisch-0.4": 0.05 };
export const altInlayK = (drucker: unknown, material: unknown): number => (ALT_INLAY_K[String(drucker)] ?? 0.05) + (material === "PETG" ? 0.0125 : 0);
// Größte Schichthöhe der Presets eines Druckers (0.8: Mindestdicken des Gehäuses in Schichten)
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
    b.erzeuger && tr`${b.erzeuger} Erzeuger umgestellt`,
    b.ohren && tr`${b.ohren} Brim-Ohren entfernt`,
    b.proben && tr`${b.proben} ${b.proben === 1 ? tr("Probestück") : tr("Probestücke")} flach`,
    b.fehler.length && tr`${b.fehler.length} Erzeuger nur lesbar`,
  ].filter(Boolean);
  return teile.length ? tr`Aus 0.8 übernommen: ${teile.join(" · ")}` : null;
}

// Hebt ein rohes Projekt (geparstes formwerk.json) auf Format 3. Das Eingabeobjekt bleibt unverändert; Format 3 und
// Fremdes (kein Objekt, unbekannte Version) kommen unverändert zurück – projektPruefen meldet dann den Fehler.
// ── Alt-Migrationen von Erzeugern, die in Plugins umziehen (bleiben im Kern; docs/plugins.md#alte-arten) ──
// Sie brauchen den Profil-Schnappschuss „wie gebaut“ (MigrationsKontext), den nur der Kern beim Öffnen hat, und laufen
// auch ohne geladenes Plugin – projektMigrieren wendet sie vor der Definition an (der Schnappschuss fällt danach weg).

// Gridfinity v1 → v2 (aus erzeuger/gridfinity/parameter.ts hierher): 0.8 rechnete die Druckanpassung
// aus dem Profil „wie gebaut“: Lochzugabe, Mindestwand (2 Linien), Linie, Schicht und erste Schicht. Diese Maße frieren
// als „fest“ ein (gleiche Geometrie beim Neurechnen); spec bleibt spec. Ohne Schnappschuss gilt die Tabelle
// „druckfreundlich“. Die Feldnamen sind die der Gridfinity-Maße im Zell-Plugin (plugins/gridfinity/plugin.js
// MASSE_FELDER, festeMasse) – dort und hier gleich halten.
export const GRIDFINITY_MAGNETLOCH_VORGABE = 6.3 + STARTWERTE.zugabe.loch;
export function gridfinityAltDruckanpassung(k: MigrationsKontext | undefined): Record<string, number> | null {
  const r = altRaster(k);
  if (!k?.profil || !r) return null;
  const linie = altWert(k, "linienbreite", 0.45),
    minWand = altWert(k, "minWand", 2 * linie);
  const schicht = (x: number) => altSchichtGrenze(x, r, "oben");
  const d = 6.3 + altZugabe(k, "bohrung", 0.2),
    zb = schicht(Math.max(0.8, 2 * r.schicht));
  return {
    wand: Math.max(0.95, minWand), trennwand: Math.max(1, minWand), magnetDurchmesser: d, magnetTiefe: schicht(2.3),
    magnetFase: Math.max(0, Math.floor((Math.min(0.4, 17.8 - 13 - d / 2 - linie) + 1e-9) * 20) / 20),
    krone: linie, sockelversatz: linie > 0.8 ? 0.15 : 0.05, kachelFase: r.erste + 0.2, taschenboden: zb, plattenboden: schicht(zb + 2.3), leistenTiefe: 12, leistenWinkel: 45,
  };
}
function gridfinityAnpassungMigrieren(alt: ParamRoh, k: MigrationsKontext | undefined): ParamRoh {
  if (alt.anpassung === "spec") return { ...alt, magnetLoch: GRIDFINITY_MAGNETLOCH_VORGABE, masse: "" };
  const m = gridfinityAltDruckanpassung(k);
  return m ? { ...alt, anpassung: "fest", magnetLoch: m.magnetDurchmesser, masse: JSON.stringify(m) } : { ...alt, anpassung: "druckfreundlich", magnetLoch: GRIDFINITY_MAGNETLOCH_VORGABE, masse: "" };
}
export const gridfinityBehaelterMigrieren = (alt: ParamRoh, _von: number, k?: MigrationsKontext): ParamRoh => gridfinityAnpassungMigrieren(alt, k);
// Grundplatte: „aufs Bett“ wird „kacheln“ mit dem größten Raster aufs alte Bett (Bettrand 5, Toleranz 0,5) –
// Bett 250 × 210 → 5 × 4; dieselbe Kachelung wie in 0.8
export function gridfinityPlattenMigrieren(alt: ParamRoh, _von: number, k?: MigrationsKontext): ParamRoh {
  const n = (bett: number) => Math.min(100, Math.max(1, Math.floor((bett - 10 + 0.5) / 42 + 1e-9)));
  const a = n(altWert(k, "bett.0", 250)),
    b = n(altWert(k, "bett.1", 210));
  return { ...gridfinityAnpassungMigrieren(alt, k), teilen: alt.teilen === "ganz" ? "ganz" : "kacheln", kachelX: Math.max(a, b), kachelY: Math.min(a, b) };
}
// Drehknopf v1 → v2 (aus erzeuger/drehknopf/parameter.ts hierher): zugabe ← zugabe.bohrung
// „wie gebaut“ (Druckzugaben aus → 0); eine eingemessene Basis der Welle ergibt die Zugabe (Basis − Sitz). Raster an:
// Höhe ← gerasterte Höhe (nächste Schichtgrenze), Kerbentiefe ← die alte Kerbe; Kopf unten mit Raster: Abstand zur
// Buchse so, dass die alte Bohrtiefe bleibt. Ohne Raster: Kerbe = n Schichten. Der Rest (Deckel-Mindestdicke
// 4 Schichten) prüft nur – Abweichungen ≤ 1 Schicht nennt die Info „aus 0.8 übernommen“ (Plugin: knopfInfo).
// Sitz der Wellen und Tiefe der festen Taschen wie im Zell-Plugin (plugins/drehknopf/plugin.js WELLEN, KNOPF_TASCHEN)
// – dort und hier gleich halten (scripts/migration-test.ts vergleicht).
export const DREHKNOPF_WELLEN_SITZ: Readonly<Record<string, number>> = Object.freeze({ d6: 0, t18: -0.3, t24: -0.3, gemessen: 0 });
export const DREHKNOPF_TASCHEN_TIEFE: Readonly<Record<string, number>> = Object.freeze({ rogan: 2.3, m7: 2.5 });
export function drehknopfMigrieren(alt: ParamRoh, _von: number, k?: MigrationsKontext): ParamRoh {
  const zahl = (x: unknown, sonst: number) => (typeof x === "number" && Number.isFinite(x) ? x : sonst);
  const { messungen: messText, raster: rasterAn, ...rest } = alt;
  const welle = typeof alt.welle === "string" && Object.hasOwn(DREHKNOPF_WELLEN_SITZ, alt.welle) ? alt.welle : "d6";
  let zugabe = altZugabe(k, "bohrung", STARTWERTE.zugabe.loch);
  // eingemessene Basis „wie gebaut“ (Liste {werte: {"drucker|material|welle:id": {wert}}})
  try {
    const m = typeof messText === "string" ? (JSON.parse(messText) as { werte?: Record<string, { wert?: unknown }> }).werte : undefined;
    const e = m && k?.profil ? m[`${k.profil.drucker}|${k.profil.material}|welle:${welle}`] : undefined;
    if (e && typeof e.wert === "number" && Number.isFinite(e.wert)) zugabe = Math.round((e.wert - DREHKNOPF_WELLEN_SITZ[welle]) * 1e9) / 1e9;
  } catch {
    /* ungültige Messliste: Profilzugabe */
  }
  const neu: ParamRoh = { ...rest, zugabe, kerbenTiefe: STARTWERTE.hoehe.knopfKerbe, uebernommen: "" };
  const r: AltRaster | null = altRasterOderStandard(k);
  if (!r) return neu;
  const frei: Record<string, number> = {};
  const lage = alt.lage === "fuss" || alt.lage === "kopf" ? alt.lage : alt.oben === "rund" ? "fuss" : "kopf";
  const schichten = Math.max(2, Math.ceil(0.7 / r.schicht - 1e-9));
  const naechste = (z: number) => {
    const u = altSchichtGrenze(z, r, "unten"), o = altSchichtGrenze(z, r, "oben");
    return z - u <= o - z ? u : o;
  };
  const h0 = zahl(alt.hoehe, 16);
  const H = rasterAn === false ? h0 : naechste(h0);
  if (Math.abs(H - h0) > 1e-9) neu.hoehe = frei.hoehe = H;
  // alte Kerbe (werkzeuge/druckregeln.ts kerbenTiefe)
  const kerbe = rasterAn === false ? Math.round(schichten * r.schicht * 1e9) / 1e9
    : lage === "fuss" ? Math.round((H - altSchichtGrenze(Math.max(0, H - schichten * r.schicht), r, "unten")) * 1e9) / 1e9
    : altSchichtGrenze(r.erste + (schichten - 1) * r.schicht, r, "oben");
  neu.kerbenTiefe = kerbe;
  if (Math.abs(kerbe - STARTWERTE.hoehe.knopfKerbe) > 1e-9) frei.kerbenTiefe = kerbe;
  // Kopf unten mit Raster: Bohrtiefe T auf das Raster der Oberseite (T = H − Grenze oberhalb von H − T)
  if (rasterAn !== false && lage === "kopf") {
    const tasche = alt.tasche === "frei" ? zahl(alt.taschenTiefe, 0) : alt.tasche === "rogan" || alt.tasche === "m7" ? DREHKNOPF_TASCHEN_TIEFE[alt.tasche] : 0;
    const T = zahl(alt.welleFrei, 10) - zahl(alt.abstand, 1) + tasche;
    if (H >= T) {
      const Tr = Math.round((H - altSchichtGrenze(H - T, r, "oben")) * 1e9) / 1e9;
      if (Math.abs(Tr - T) > 1e-9) neu.abstand = frei.abstand = Math.round((zahl(alt.welleFrei, 10) + tasche - Tr) * 1e9) / 1e9;
    }
  }
  if (Math.abs(zugabe - STARTWERTE.zugabe.loch) > 1e-9) frei.zugabe = zugabe;
  neu.uebernommen = uebernommenJson(frei);
  return neu;
}
export const ALT_MIGRATIONEN: Readonly<Record<string, Required<MigrationsDef>>> = Object.freeze({
  "gridfinity-behaelter": { version: 2, migrieren: gridfinityBehaelterMigrieren },
  "gridfinity-grundplatte": { version: 2, migrieren: gridfinityPlattenMigrieren },
  drehknopf: { version: 2, migrieren: drehknopfMigrieren },
});

// Merkmale mit älterer Version: Parameter heben (z. B. „inlay-tasche“ v1 mit Druckern → v2)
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
        // 1. Erzeuger umstellen – erst die Alt-Migration des Kerns (auch ohne Plugin), dann die Definition
        const def = typeof e.art === "string" ? defVon(e.art) : undefined;
        let von = typeof e.version === "number" ? e.version : 1;
        const alt = typeof e.art === "string" && Object.hasOwn(ALT_MIGRATIONEN, e.art) ? ALT_MIGRATIONEN[e.art] : undefined;
        if (alt && von < alt.version && objekt(e.parameter)) {
          try {
            const profil = ProfilAltSchema.safeParse(e.profil);
            e.parameter = alt.migrieren({ ...e.parameter }, von, { ...(profil.success && { profil: profil.data }), objekt: o, objektVon });
            e.version = von = alt.version;
            bericht.erzeuger++;
          } catch (f) {
            bericht.fehler.push(`${String(o.name ?? o.id)}: ${f instanceof Error ? f.message : String(f)}`);
          }
        }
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
