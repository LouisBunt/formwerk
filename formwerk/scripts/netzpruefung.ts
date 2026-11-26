// Netz-Prüfungen für die Tests (seit 0.8.6 ohne Druck-Check): geschlossen, Überhänge und Unterkante, gerechnet auf dem
// Export-Netz des Kerns in Weltlage – dieselben reinen Funktionen wie früher (analyse/netz.ts).
import { geschlossenheit, ueberhaenge } from "../src/analyse/netz.ts";
import type { Handle, KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";

export const UEBERHANG_GRENZWINKEL = 44.5; // wie der frühere Druck-Check: 45° mit 0,5° Spielraum
export const BODEN_ABSTAND = 0.1; // Flächen, deren Schwerpunkt so knapp über der Unterkante liegt, zählen nicht als Überhang

export interface NetzPruefung {
  offeneKanten: number;
  falschOrientiert: number;
  ueberhangFlaechen: number; // B-Rep-Flächen mit Überhang
  ueberhangMm2: number;
  ueberhangZ: number[]; // z der Eckpunkte aller Überhang-Dreiecke (Welt)
  min: Vec3;
  max: Vec3;
}

export async function netzPruefen(kern: KernV2, handle: Handle, platzierung?: Matrix4): Promise<NetzPruefung> {
  const n = await kern.anfrage("tessellieren", { handle, qualitaet: "export" });
  const pos = new Float32Array(n.positionen.length);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n.positionen.length; i += 3) {
    const p = platzierung ? anwenden(platzierung, [n.positionen[i], n.positionen[i + 1], n.positionen[i + 2]]) : [n.positionen[i], n.positionen[i + 1], n.positionen[i + 2]];
    for (let k = 0; k < 3; k++) {
      pos[i + k] = p[k];
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  }
  const g = geschlossenheit(pos, n.indizes);
  const u = ueberhaenge(pos, n.indizes, n.flaechen.map((f) => ({ start: f.start, count: f.anzahl, faceId: f.tag })), UEBERHANG_GRENZWINKEL, min[2], BODEN_ABSTAND);
  const ueberhangZ: number[] = [];
  for (let t = 0; t < u.maske.length; t++) if (u.maske[t]) for (let k = 0; k < 3; k++) ueberhangZ.push(pos[n.indizes[t * 3 + k] * 3 + 2]);
  return { offeneKanten: g.offeneKanten, falschOrientiert: g.falschOrientiert, ueberhangFlaechen: u.flaechen, ueberhangMm2: u.flaecheMm2, ueberhangZ, min, max };
}
