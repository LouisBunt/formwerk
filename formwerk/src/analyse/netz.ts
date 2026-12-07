// Reine Netz-Auswertungen (Oberfläche, Worker und Tests nutzen sie gleichermaßen).

import { kantenTabelle, schweissSperre } from "../netz/netz.ts";

// Facetten-Eckpunkte verschmelzen: OpenCascade liefert je Fläche eigene Punkte (wegen der Normalen),
// für Prüfungen und 3MF braucht es ein zusammenhängendes Netz mit geteilten Eckpunkten.
//
// Aufgetrennte Kanten bleiben getrennt: „Netz reparieren“ trennt Kanten mit mehr als zwei Flächen auf, indem es Punkte
// verdoppelt (bitgleiche Kopien, netz/reparatur.ts kantenAuftrennen). Legt das Raster-Schweißen eine Kante mit mehr als
// zwei Dreiecken an, gilt dieselbe Regel wie beim Aufbereiten (netz/netz.ts aufbereiten, schweissSperre): Punkte, deren
// Fächer schon in der Eingabe dicht ist, bleiben eigene Punkte. Sonst meldete die Geschlossenheit ein repariertes Teil
// als offen, und 3MF/OBJ/PLY/AMF schrieben die Mehrfachkante zurück in die Datei. Eine Suppe ohne gemeinsame Punkte
// und eine Körper-Tessellierung (je Fläche eigene Punkte, Fächer offen) werden wie bisher ganz verschweißt; ohne
// Mehrfachkante kostet die Prüfung nur eine Kanten-Tabelle.
export function verschweissen(vertices: ArrayLike<number>, triangles: ArrayLike<number>, raster = 1e-5) {
  const voll = rasterSchweissen(vertices, triangles, raster, null);
  if (!mehrfachKante(voll.dreiecke)) return { punkte: voll.punkte, dreiecke: voll.dreiecke };
  // Gleiche Rasterzelle = gleicher Vertreter, dann bitgleich wie in netz.ts
  const lage = new Float64Array(vertices.length);
  for (let i = 0; i < voll.neu.length; i++) {
    const j = voll.neu[i];
    lage[i * 3] = voll.punkte[j * 3];
    lage[i * 3 + 1] = voll.punkte[j * 3 + 1];
    lage[i * 3 + 2] = voll.punkte[j * 3 + 2];
  }
  const sperre = schweissSperre(lage, triangles);
  const { punkte, dreiecke } = sperre ? rasterSchweissen(vertices, triangles, raster, sperre) : voll;
  return { punkte, dreiecke };
}

function mehrfachKante(dreiecke: number[]): boolean {
  const k = kantenTabelle(Uint32Array.from(dreiecke));
  for (const h of k.belegt) if (k.anzahl[h] > 2) return true;
  return false;
}

// sperre: je Eingabepunkt 1 = nicht verschweißen (eigener Punkt), null = alle auf dem Raster verschweißen
function rasterSchweissen(vertices: ArrayLike<number>, triangles: ArrayLike<number>, raster: number, sperre: Uint8Array | null) {
  const index = new Map<string, number>();
  const punkte: number[] = [];
  const neu = new Uint32Array(vertices.length / 3);
  for (let i = 0; i < neu.length; i++) {
    const x = vertices[i * 3], y = vertices[i * 3 + 1], z = vertices[i * 3 + 2];
    if (sperre?.[i]) {
      neu[i] = punkte.length / 3;
      punkte.push(x, y, z);
      continue;
    }
    const schluessel = `${Math.round(x / raster)},${Math.round(y / raster)},${Math.round(z / raster)}`;
    let j = index.get(schluessel);
    if (j === undefined) {
      j = punkte.length / 3;
      index.set(schluessel, j);
      punkte.push(x, y, z);
    }
    neu[i] = j;
  }
  const dreiecke: number[] = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const a = neu[triangles[t]], b = neu[triangles[t + 1]], c = neu[triangles[t + 2]];
    if (a !== b && b !== c && a !== c) dreiecke.push(a, b, c); // entartete Dreiecke weglassen
  }
  return { punkte, dreiecke, neu };
}

// „Geschlossener Körper“: jede Kante genau zweimal, gegenläufig – sonst weiß der Slicer nicht, was innen ist
export function geschlossenheit(vertices: ArrayLike<number>, triangles: ArrayLike<number>) {
  const { punkte, dreiecke } = verschweissen(vertices, triangles);
  const gerichtet = new Set<string>();
  const ungerichtet = new Map<string, number>();
  let falschOrientiert = 0;
  for (let t = 0; t < dreiecke.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = dreiecke[t + k], b = dreiecke[t + ((k + 1) % 3)];
      if (gerichtet.has(`${a}>${b}`)) falschOrientiert++;
      gerichtet.add(`${a}>${b}`);
      const s = a < b ? `${a}-${b}` : `${b}-${a}`;
      ungerichtet.set(s, (ungerichtet.get(s) ?? 0) + 1);
    }
  }
  let offen = 0;
  for (const n of ungerichtet.values()) if (n !== 2) offen++;
  return { offeneKanten: offen, falschOrientiert, euler: punkte.length / 3 - ungerichtet.size + dreiecke.length / 3 };
}

export interface UeberhangErgebnis {
  maske: Uint8Array; // je Dreieck 1 = Überhang
  flaechen: number; // betroffene B-Rep-Flächen
  flaecheMm2: number;
  stuetzenVolumen: number; // grob: Fläche × Höhe über dem Bett
}

// Überhang: Dreieck zeigt steiler nach unten als der Grenzwinkel erlaubt (Winkel zur Senkrechten).
// Ausgenommen: was auf dem Boden aufliegt (Schwerpunkt weniger als `bettAbstand` über `bodenZ`), und hauchdünne
// Streifen (< 1,5 mm), die der Drucker überbrückt.
export function ueberhaenge(
  vertices: ArrayLike<number>,
  triangles: ArrayLike<number>,
  faceGroups: { start: number; count: number; faceId: number }[],
  grenzwinkel: number,
  bodenZ: number,
  bettAbstand = 0.05,
): UeberhangErgebnis {
  const schwelle = -Math.cos((grenzwinkel * Math.PI) / 180);
  const n = triangles.length / 3;
  const maske = new Uint8Array(n);
  let flaechen = 0, flaecheMm2 = 0, stuetzenVolumen = 0;

  for (const g of faceGroups) {
    let gFlaeche = 0, gVolumen = 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const getroffen: number[] = [];
    for (let i = g.start; i < g.start + g.count; i += 3) {
      const a = triangles[i] * 3, b = triangles[i + 1] * 3, c = triangles[i + 2] * 3;
      const ux = vertices[b] - vertices[a], uy = vertices[b + 1] - vertices[a + 1], uz = vertices[b + 2] - vertices[a + 2];
      const vx = vertices[c] - vertices[a], vy = vertices[c + 1] - vertices[a + 1], vz = vertices[c + 2] - vertices[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const doppelt = Math.hypot(nx, ny, nz);
      if (doppelt < 1e-12) continue;
      const zMitte = (vertices[a + 2] + vertices[b + 2] + vertices[c + 2]) / 3;
      if (nz / doppelt > schwelle || zMitte < bodenZ + bettAbstand) continue;
      getroffen.push(i / 3);
      gFlaeche += doppelt / 2;
      gVolumen += (doppelt / 2) * Math.abs(nz / doppelt) * (zMitte - bodenZ);
      for (const p of [a, b, c]) {
        minX = Math.min(minX, vertices[p]); maxX = Math.max(maxX, vertices[p]);
        minY = Math.min(minY, vertices[p + 1]); maxY = Math.max(maxY, vertices[p + 1]);
      }
    }
    if (getroffen.length === 0) continue;
    const ausdehnung = Math.max(maxX - minX, maxY - minY, 1e-9);
    if (gFlaeche / ausdehnung < 1.5) continue; // schmaler als 1,5 mm: wird überbrückt
    for (const t of getroffen) maske[t] = 1;
    flaechen++;
    flaecheMm2 += gFlaeche;
    stuetzenVolumen += gVolumen;
  }
  return { maske, flaechen, flaecheMm2, stuetzenVolumen };
}

// Überhangwinkel je Dreieck in Grad: Abweichung der Normalen von „gerade nach unten“ (0° = Decke, 90° = senkrechte
// Wand, 180° = Oberseite) – dieselbe Konvention wie UEBERHANG_GRENZWINKEL (Winkel zur Senkrechten nach unten).
// Entartete Dreiecke: NaN.
export function ueberhangWinkel(vertices: ArrayLike<number>, triangles: ArrayLike<number>): Float32Array {
  const n = triangles.length / 3;
  const aus = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    const a = triangles[t * 3] * 3, b = triangles[t * 3 + 1] * 3, c = triangles[t * 3 + 2] * 3;
    const ux = vertices[b] - vertices[a], uy = vertices[b + 1] - vertices[a + 1], uz = vertices[b + 2] - vertices[a + 2];
    const vx = vertices[c] - vertices[a], vy = vertices[c + 1] - vertices[a + 1], vz = vertices[c + 2] - vertices[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    aus[t] = l < 1e-12 ? Number.NaN : (Math.acos(Math.max(-1, Math.min(1, -nz / l))) * 180) / Math.PI;
  }
  return aus;
}
