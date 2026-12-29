// Datenmodell für Freiform- & organisches 3D-Modellieren (Formwerk v1.6).
// Zwei nahtlos verbundene Darstellungen:
// 1. Kontrollkäfig (Quad-/Polygon-Mesh mit Kanten-/Punktschärfe, SubD-Stufe 0..4, Symmetrie)
// 2. Dichtes Sculpt-Dreiecksnetz (SzObjekt.netz + dynamischer BVH-Baum in bvh-sculpt.ts)

import type { Vec3 } from "../kern2/protokoll.ts";

export type SubdStufe = 0 | 1 | 2 | 3 | 4;
export type FreiformModus = "kaefig" | "gitter" | "pinsel";
export type ElementArt = "punkt" | "kante" | "flaeche";

export const FALLOFF_KURVEN = ["glatt", "kugel", "scharf", "linear", "kuppel"] as const;
export type FalloffKurve = (typeof FALLOFF_KURVEN)[number];

export const PINSEL_ARTEN = ["ziehen", "haken", "auftragen", "falte", "abflachen", "kante", "aufblasen", "glaetten", "maskieren"] as const;
export type PinselArt = (typeof PINSEL_ARTEN)[number];

export const GRUNDFORM_ARTEN = ["quadkugel", "quader", "zylinder", "torus", "schale", "schaedel"] as const;
export type GrundformArt = (typeof GRUNDFORM_ARTEN)[number];

export interface SymmetrieAchsen {
  x: boolean;
  y: boolean;
  z: boolean;
  mittenClipping?: boolean;
}

export interface FreiformAuswahl {
  art: ElementArt;
  // Bei "punkt": Punkt-Indizes, bei "flaeche": Flächen-Indizes, bei "kante": Kanten-Indizes in topologieBauen(kaefig)
  elemente: number[];
  // Kanonische Kantenpaare [min(u,v), max(u,v)] zur stabilen Zuordnung auch nach Topologie-Änderungen
  kantenPaare?: [number, number][];
}

// Kontrollkäfig im Objekt-Lokalraum (JSON-serialisierbar für Metadata/formwerk.json)
export interface KontrollKaefig {
  // Flache [x0, y0, z0, x1, y1, z1, ...] Koordinaten in mm
  positionen: number[];
  // Polygone (Quads, Dreiecke, N-Gons), CCW nach außen orientiert
  flaechen: number[][];
  // Kanten-Schärfe: [min(u,v), max(u,v), schaerfe] mit 0 < schaerfe <= 1
  kantenSchaerfe: [number, number, number][];
  // Punkt-Schärfe: [punktIndex, schaerfe] mit 0 < schaerfe <= 1
  punktSchaerfe: [number, number][];
}

// Elastisches 3D-Verformungsgitter (Bernstein-FFD im Objekt-Lokalraum, JSON-serialisierbar)
export interface VerformungsGitter {
  // Gitterauflösung [nx, ny, nz], je 2..6
  aufloesung: [number, number, number];
  // Ruhe-Hüllquader im Objekt-Lokalraum
  bereich: { min: Vec3; max: Vec3 };
  // Flache [x0, y0, z0, ...] Koordinaten (3 * nx * ny * nz Werte)
  punkte: number[];
  // Gewählte Gitterpunkt-Indizes
  auswahl?: number[];
}

export interface FreiformDaten {
  modus: FreiformModus;
  subdStufe: SubdStufe;
  symmetrie: SymmetrieAchsen;
  schwellenWinkel?: number;
  kaefig?: KontrollKaefig;
  gitter?: VerformungsGitter;
  auswahl?: FreiformAuswahl;
}

// Adjazenz- und Half-Edge-Struktur über einem Kontrollkäfig (Laufzeit, nicht serialisiert)
export interface KaefigTopologie {
  readonly punktAnzahl: number;
  readonly flaechenAnzahl: number;
  // Kanonische ungerichtete Kanten [min(u,v), max(u,v)]
  readonly kanten: readonly [number, number][];
  // Angrenzende Flächen-Indizes je Kante (Länge 2 = reguläre innere Kante, 1 = Rand, >2 = Nicht-Manifold)
  readonly kanteFlaechen: readonly (readonly number[])[];
  // Angrenzende Flächen-Indizes je Punkt
  readonly punktFlaechen: readonly (readonly number[])[];
  // Angrenzende Kanten-Indizes je Punkt
  readonly punktKanten: readonly (readonly number[])[];
  // Angrenzende Nachbarpunkte je Punkt (dedupliziert)
  readonly punktNachbarn: readonly (readonly number[])[];
  // Kanten-Indizes jeder Fläche (in Reihenfolge ihrer Ecken i -> (i+1)%m)
  readonly flaecheKanten: readonly (readonly number[])[];
  // Schneller Lookup: (u, v) -> Kanten-Index oder -1
  kantenIndex(u: number, v: number): number;
}

export interface KaefigPruefung {
  readonly punkte: number;
  readonly kanten: number;
  readonly flaechen: number;
  readonly euler: number; // V - E + F
  readonly offeneKanten: number;
  readonly mehrfachKanten: number;
  readonly geschlossen: boolean;
  readonly nurQuads: boolean;
}

export interface FalloffOptionen {
  radius: number;
  kurve: FalloffKurve;
}

export const STANDARD_SYMMETRIE: SymmetrieAchsen = {
  x: false,
  y: false,
  z: false,
  mittenClipping: true,
};

export const kantenSchluessel = (u: number, v: number): string => (u < v ? `${u}:${v}` : `${v}:${u}`);

export function falloffGewicht(abstand: number, radius: number, kurve: FalloffKurve = "glatt"): number {
  if (!(radius > 0) || abstand >= radius) return 0;
  if (abstand <= 0) return 1;
  const t = abstand / radius;
  const s = 1 - t;
  switch (kurve) {
    case "glatt":
      return s * s * (3 - 2 * s);
    case "kugel":
      return Math.sqrt(Math.max(0, 1 - t * t));
    case "scharf":
      return s * s;
    case "linear":
      return s;
    case "kuppel":
      return 1 - t * t;
  }
}

export function punktLesen(positionen: ArrayLike<number>, index: number): Vec3 {
  const o = index * 3;
  return [positionen[o] ?? 0, positionen[o + 1] ?? 0, positionen[o + 2] ?? 0];
}

export function punktSchreiben(positionen: number[] | Float32Array, index: number, p: Vec3): void {
  const o = index * 3;
  positionen[o] = p[0];
  positionen[o + 1] = p[1];
  positionen[o + 2] = p[2];
}
