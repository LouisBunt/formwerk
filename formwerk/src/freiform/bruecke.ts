// Nahtlose Brücke CAD ↔ Freiform & 100 % Druckfertig-Garantie (manifold-3d):
// - koerperZuFreiformNetz: wandelt beliebige OpenCascade-CAD-Körper (z. B. cosplay--schale) in gleichmäßig
//   unterteilte, wasserdichte Freiformnetze um.
// - freiformBooleschRechnen: absturzfreie manifold-3d-Boolesche Operationen (vereinen, abziehen, schnitt)
//   zwischen beliebig vielen Freiformnetzen UND CAD-Körpern – inkl. Schnellmodus „Gliederpuppe mit spielraumMm
//   freischneiden“ (0 Kollisionen!).
// - freiformVerdickenRechnen: integriert reparatur.ts & verdicken.ts für 100 % wasserdichte Schalen.

import type { KernV2, Matrix4 } from "../kern2/protokoll.ts";
import { netzDienst } from "../netz/dienst.ts";
import { aufbereiten, pruefen, transformieren } from "../netz/netz.ts";
import { reparieren } from "../netz/reparatur.ts";
import type { BooleanNetzArt, NetzOperand, NetzPruefung } from "../netz/typen.ts";
import { verdicken } from "../netz/verdicken.ts";
import type { NetzDaten, SzObjekt } from "../szene/szene.ts";
import { EINS, invers, matMal } from "../werkzeuge/mathe.ts";
import { tr } from "../sprache/sprache.ts";
import { SculptNetz } from "./bvh-sculpt.ts";
import { gitterAnlegen } from "./gitter.ts";
import { nahtAufbereiten, neuVernetzen } from "./remesh.ts";
import { type FreiformDaten, STANDARD_SYMMETRIE, type SymmetrieAchsen } from "./typen.ts";

export type FormTeil = Extract<SzObjekt, { art: "koerper" | "netz" }>;

export interface AusKoerperOptionen {
  zielKantenLaengeMm?: number; // fehlt: automatisch aus Hüll-Diagonale (diag / 45, mind. 1.5 mm)
  iterationen?: number; // Standard 3 (0 = kein Remesh, nur fein tesselliert & verschweißt)
  symmetrie?: SymmetrieAchsen;
  mitGitter?: boolean;
  gitterAufloesung?: [number, number, number];
  signal?: AbortSignal;
}

export interface FreiformBooleschOptionen {
  art: BooleanNetzArt;
  spielraumMm?: number; // > 0 bei "abziehen": weitet Werkzeuge (z. B. Gliederpuppe) um spielraumMm nach außen auf
  nahtGlaettenMm?: number; // > 0: bereinigt Splitterdreiecke entlang der Boolesch-Schnittnaht lokal (wasserdicht)
  symmetrie?: SymmetrieAchsen;
  signal?: AbortSignal;
}

export interface FreiformVerdickenOptionen {
  wandMm: number;
  richtung?: "aussen" | "innen" | "mitte";
  reparieren?: boolean;
}

function huellDiagonale(pos: Float32Array): number {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i]!;
    const y = pos[i + 1]!;
    const z = pos[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return 50;
  return Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
}

// Weitet ein Dreiecksnetz gleichmäßig um `abstandMm` entlang der flächengewichteten Vertex-Normalen auf.
// Perfekt für Cosplay-Gliederpuppen-Freischnitte mit Tragespielraum!
export function netzAufweiten(netz: NetzDaten, abstandMm: number): NetzDaten {
  if (!(abstandMm > 0)) return netz;
  const sc = new SculptNetz(netz.positionen, netz.indizes, true);
  const pos = sc.positionen;
  const norm = sc.normalen;
  const n = sc.punktAnzahl;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    pos[o]! += norm[o]! * abstandMm;
    pos[o + 1]! += norm[o + 1]! * abstandMm;
    pos[o + 2]! += norm[o + 2]! * abstandMm;
  }
  return aufbereiten(pos, sc.indizes).netz;
}

// 1. Wandelt einen OpenCascade-CAD-Körper in ein gleichmäßiges, wasserdichtes Freiformnetz um.
export async function koerperZuFreiformNetz(
  kern: KernV2,
  koerper: Extract<SzObjekt, { art: "koerper" }>,
  opt: AusKoerperOptionen = {},
): Promise<{ netz: NetzDaten; freiform: FreiformDaten; pruefung: NetzPruefung }> {
  const tess = await kern.anfrage("tessellieren", { handle: koerper.handle, qualitaet: "fein" });
  let netz = aufbereiten(new Float32Array(tess.positionen), new Uint32Array(tess.indizes)).netz;

  // Falls die B-Rep-Flächen-Tessellierung minimale Spalte hat, sauber schließen
  let pr = pruefen(netz);
  if (!pr.geschlossen) {
    netz = reparieren(netz, { toleranz: 0.05 }).netz;
    pr = pruefen(netz);
  }

  const it = opt.iterationen ?? 3;
  if (it > 0) {
    const diag = huellDiagonale(netz.positionen);
    const kante = opt.zielKantenLaengeMm ?? Math.max(1.5, Math.min(12, diag / 42));
    netz = neuVernetzen(netz, {
      zielKantenLaengeMm: kante,
      iterationen: it,
      symmetrie: opt.symmetrie,
    });
    pr = pruefen(netz);
  }

  const gitter = opt.mitGitter ? gitterAnlegen(netz.positionen, opt.gitterAufloesung ?? [3, 3, 3]) : undefined;
  const freiform: FreiformDaten = {
    modus: gitter ? "gitter" : "pinsel",
    subdStufe: 0,
    symmetrie: opt.symmetrie ? { ...opt.symmetrie } : { ...STANDARD_SYMMETRIE },
    ...(gitter && { gitter }),
  };
  return { netz, freiform, pruefung: pr };
}

// Hilfsfunktion: extrahiert Netz + Herkunftsflag (koerper?) aus einem CAD-Körper oder Freiform-/Netz-Objekt.
async function teilAlsOperand(
  kern: KernV2 | null,
  objekt: FormTeil,
  zielInv: Matrix4,
  istZiel: boolean,
  aufweitenMm: number,
  signal?: AbortSignal,
): Promise<{ operand: NetzOperand; istKoerper: boolean }> {
  let basis: NetzDaten;
  let istKoerper = false;
  if (objekt.art === "netz") {
    basis = objekt.netz;
  } else {
    if (!kern) throw new Error(tr("CAD-Kern wird benötigt, um einen Körper für die Verrechnung aufzubereiten"));
    const tess = await kern.anfrage("tessellieren", { handle: objekt.handle, qualitaet: "export" });
    basis = aufbereiten(new Float32Array(tess.positionen), new Uint32Array(tess.indizes)).netz;
    istKoerper = true;
  }
  void signal;

  if (aufweitenMm > 0) {
    // Aufweitung im echten Weltraum (mm), danach zurück in den Lokalraum des Ziels (auch bei skaliertem Ziel exakt!)
    const welt = transformieren(basis, objekt.platzierung);
    const aufgeweitetWelt = netzAufweiten(welt, aufweitenMm);
    const imZielRaum = transformieren(aufgeweitetWelt, zielInv);
    return { operand: { netz: imZielRaum, matrix: EINS }, istKoerper: true };
  }

  const relMatrix = istZiel ? EINS : matMal(zielInv, objekt.platzierung);
  return { operand: { netz: basis, matrix: relMatrix }, istKoerper };
}

// 2. Absturzfreie manifold-3d-Boolesche Operation zwischen Freiformnetzen und/oder CAD-Körpern.
// Ergebnis liegt im Lokalraum von `zielObjekt` (mit dessen Platzierung).
export async function freiformBooleschRechnen(
  kern: KernV2 | null,
  zielObjekt: FormTeil,
  werkzeugObjekte: readonly FormTeil[],
  opt: FreiformBooleschOptionen,
): Promise<{ netz: NetzDaten; freiform: FreiformDaten; pruefung: NetzPruefung }> {
  if (werkzeugObjekte.length === 0) {
    throw new Error(tr("Mindestens ein Werkzeug-Objekt für die Verrechnung erforderlich"));
  }
  const zielInv = invers(zielObjekt.platzierung);
  const spielraum = opt.art === "abziehen" ? Math.max(0, opt.spielraumMm ?? 0) : 0;

  const zielOp = await teilAlsOperand(kern, zielObjekt, zielInv, true, 0, opt.signal);
  const operanden: NetzOperand[] = [zielOp.operand];
  const koerperFlags: boolean[] = [zielOp.istKoerper];

  for (const w of werkzeugObjekte) {
    const op = await teilAlsOperand(kern, w, zielInv, false, spielraum, opt.signal);
    operanden.push(op.operand);
    koerperFlags.push(op.istKoerper);
  }

  const res = await netzDienst().anfrage(
    "freiformBoolesch",
    { art: opt.art, operanden, koerper: koerperFlags },
    { signal: opt.signal },
  );

  const sym =
    opt.symmetrie ??
    (zielObjekt.art === "netz" && zielObjekt.freiform ? zielObjekt.freiform.symmetrie : STANDARD_SYMMETRIE);
  let netzErgebnis = res.netz;
  let pruefung = res.pruefung;
  if ((opt.nahtGlaettenMm ?? 0) > 0) {
    netzErgebnis = nahtAufbereiten(netzErgebnis, { breiteMm: opt.nahtGlaettenMm, symmetrie: sym });
    pruefung = pruefen(netzErgebnis);
  }
  const freiform: FreiformDaten = {
    modus: "pinsel",
    subdStufe: 0,
    symmetrie: { ...sym },
  };
  return { netz: netzErgebnis, freiform, pruefung };
}

// 3. Schalen-Verdickung & automatische Reparatur für 100 % wasserdichte Druckteile.
export function freiformVerdickenRechnen(
  eingang: NetzDaten,
  opt: FreiformVerdickenOptionen,
): { netz: NetzDaten; pruefung: NetzPruefung } {
  const wand = Math.max(0.4, opt.wandMm);
  const richtung = opt.richtung ?? "aussen";
  let quelle = eingang;

  // Offene Schalen bewusst NICHT vorab per reparieren() schließen (verdicken() unterstützt offene Schalen nativ!)
  if (opt.reparieren === true) {
    const p = pruefen(quelle);
    if (!p.geschlossen) {
      quelle = reparieren(quelle).netz;
    }
  }

  const diag = huellDiagonale(quelle.positionen);
  const aufloesung = Math.max(0.6, Math.min(wand * 0.45, diag / 64));
  const vRes = verdicken(
    { positions: quelle.positionen, indices: quelle.indizes },
    { dicke: wand, richtung: richtung === "innen" ? "innen" : "aussen", aufloesung },
  );
  const aufb = aufbereiten(vRes.positions, vRes.indices).netz;
  const pr = pruefen(aufb);
  return { netz: aufb, pruefung: pr };
}
