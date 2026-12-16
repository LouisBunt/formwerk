// Speicherschonende, 100 % bitgenaue Vertex-Deltas für Undo/Redo von Pinselstrichen und Verformungen.
// Statt bei jedem Schritt Millionen Bytes eines dichten Dreiecksnetzes zu kopieren, speichert der Verlauf
// nur die geänderten Punkt-Indizes (Uint32Array) und deren exakte IEEE-754 float32-Tripel (Float32Array).
// Die Schablone ersetzt komprimierte Netz-Puffer durch ein leeres Sentinel-Netz, sodass alte Float32Arrays
// sofort freigegeben werden können.

import type { NetzDaten, SzObjekt, Zustand } from "../szene/szene.ts";

export interface NetzPositionenDelta {
  readonly objektId: string;
  readonly geaendertePunkte: Uint32Array;
  readonly alteWerte: Float32Array; // 3 * geaendertePunkte.length (exakte float32-Bits)
}

export interface ZustandDelta {
  // Ziel-Szene ohne die großen Float32Array-Puffer der per Delta gespeicherten Netze (ersetzt durch LEERES_NETZ)
  readonly schablone: Zustand;
  readonly netzDeltas: readonly NetzPositionenDelta[];
}

export const LEERES_NETZ: NetzDaten = Object.freeze({
  positionen: new Float32Array(0),
  indizes: new Uint32Array(0),
});

// Schwelle: wenn mehr als 60 % der Punkte geändert wurden, lohnt sich ein Delta kaum noch (4 + 12 = 16 B vs 12 B).
const MAX_DELTA_ANTEIL = 0.6;

function indizesIdentisch(a: Uint32Array, b: Uint32Array): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// Berechnet ein bitgenaues Positions-Delta von `ziel` relativ zu `basis`.
// Gibt null zurück, falls sich die Topologie geändert hat oder das Delta größer wäre als das volle Float32Array.
export function netzDeltaBerechnen(objektId: string, ziel: NetzDaten, basis: NetzDaten): NetzPositionenDelta | null {
  if (ziel.positionen === basis.positionen && ziel.indizes === basis.indizes) return null;
  if (ziel.positionen.length !== basis.positionen.length) return null;
  if (!indizesIdentisch(ziel.indizes, basis.indizes)) return null;

  const zp = ziel.positionen;
  const bp = basis.positionen;
  const n = Math.floor(zp.length / 3);
  if (n === 0) return null;

  const zBits = new Uint32Array(zp.buffer, zp.byteOffset, zp.length);
  const bBits = new Uint32Array(bp.buffer, bp.byteOffset, bp.length);

  let geaendert = 0;
  const maxGeaendert = Math.floor(n * MAX_DELTA_ANTEIL);
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    if (zBits[o] !== bBits[o] || zBits[o + 1] !== bBits[o + 1] || zBits[o + 2] !== bBits[o + 2]) {
      geaendert++;
      if (geaendert > maxGeaendert) return null;
    }
  }
  if (geaendert === 0) return null;

  const geaendertePunkte = new Uint32Array(geaendert);
  const alteWerte = new Float32Array(geaendert * 3);
  const aBits = new Uint32Array(alteWerte.buffer, alteWerte.byteOffset, alteWerte.length);
  let w = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    if (zBits[o] !== bBits[o] || zBits[o + 1] !== bBits[o + 1] || zBits[o + 2] !== bBits[o + 2]) {
      geaendertePunkte[w] = i;
      const wo = w * 3;
      aBits[wo] = zBits[o]!;
      aBits[wo + 1] = zBits[o + 1]!;
      aBits[wo + 2] = zBits[o + 2]!;
      w++;
    }
  }
  return { objektId, geaendertePunkte, alteWerte };
}

// Rekonstruiert aus `basis` + `delta` das bitgenau identische `NetzDaten`.
export function netzDeltaAnwenden(basis: NetzDaten, delta: NetzPositionenDelta): NetzDaten {
  const positionen = new Float32Array(basis.positionen);
  const pBits = new Uint32Array(positionen.buffer, positionen.byteOffset, positionen.length);
  const aBits = new Uint32Array(delta.alteWerte.buffer, delta.alteWerte.byteOffset, delta.alteWerte.length);
  const pts = delta.geaendertePunkte;
  for (let i = 0; i < pts.length; i++) {
    const o = pts[i]! * 3;
    const ao = i * 3;
    pBits[o] = aBits[ao]!;
    pBits[o + 1] = aBits[ao + 1]!;
    pBits[o + 2] = aBits[ao + 2]!;
  }
  return { positionen, indizes: basis.indizes };
}

// Komprimiert einen vollständigen `Zustand` (ziel) relativ zu einem Nachbarzustand (`basis`).
// Gibt null zurück, falls keine Netz-Positions-Deltas anfallen.
export function zustandKomprimieren(ziel: Zustand, basis: Zustand): ZustandDelta | null {
  const deltas: NetzPositionenDelta[] = [];
  for (const [id, o] of ziel.szene.objekte) {
    if (o.art !== "netz") continue;
    const bo = basis.szene.objekte.get(id);
    if (!bo || bo.art !== "netz") continue;
    const d = netzDeltaBerechnen(id, o.netz, bo.netz);
    if (d) deltas.push(d);
  }
  if (deltas.length === 0) return null;

  const objekte = new Map<string, SzObjekt>(ziel.szene.objekte);
  for (const d of deltas) {
    const o = objekte.get(d.objektId);
    if (o && o.art === "netz") {
      objekte.set(d.objektId, Object.freeze({ ...o, netz: LEERES_NETZ }));
    }
  }
  const schablone: Zustand = {
    szene: { ...ziel.szene, objekte },
    auswahl: ziel.auswahl,
  };
  return { schablone, netzDeltas: deltas };
}

// Materialisiert ein ZustandDelta gegenüber einer bereits materialisierten Nachbar-Basis bitgenau zurück.
export function zustandMaterialisieren(delta: ZustandDelta, aktuelleBasis: Zustand): Zustand {
  const objekte = new Map<string, SzObjekt>(delta.schablone.szene.objekte);
  for (const d of delta.netzDeltas) {
    const o = objekte.get(d.objektId);
    const bo = aktuelleBasis.szene.objekte.get(d.objektId);
    if (o && o.art === "netz" && bo && bo.art === "netz") {
      objekte.set(d.objektId, Object.freeze({ ...o, netz: netzDeltaAnwenden(bo.netz, d) }));
    }
  }
  return {
    szene: { ...delta.schablone.szene, objekte },
    auswahl: delta.schablone.auswahl,
  };
}

export function deltaSpeicherBytes(delta: ZustandDelta): number {
  let summe = 0;
  for (const d of delta.netzDeltas) {
    summe += d.geaendertePunkte.byteLength + d.alteWerte.byteLength;
  }
  return summe;
}
