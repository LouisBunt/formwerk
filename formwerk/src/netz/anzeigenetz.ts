// Netzkörper für die Anzeige aufbereiten (G11b, läuft im Netz-Worker): „Auto-Glätten“ – die Dreiecke an einem
// Punkt bilden Gruppen ähnlicher Richtung (höchstens ANZEIGE_WINKEL), je Gruppe ein Punkt mit der flächengewichteten
// Mittelnormale. So wird nur an scharfen Kanten aufgetrennt: ein Würfel bleibt kantig, eine
// tessellierte Kugel wirkt rund. Dazu die scharfen, offenen und Mehrfach-Kanten als Strecken (Kantenlinien wie bei
// Körpern). Ein Netz bleibt ein Draw-Call.

import { kantenTabelle } from "./netz.ts";
import type { AnzeigeNetz, NetzDaten } from "./typen.ts";

export const ANZEIGE_WINKEL = 30; // Grad
export const ANZEIGE_KANTEN_MAX = 250_000; // Strecken; mehr wäre bei Scans nur Rauschen

export function anzeigeNetz(n: NetzDaten, winkel = ANZEIGE_WINKEL): AnzeigeNetz {
  const p = n.positionen, ix = n.indizes;
  const t = ix.length / 3, punkte = p.length / 3;
  const cos = Math.cos((winkel * Math.PI) / 180);
  // Flächennormalen: gewichtet (Kreuzprodukt = 2 × Fläche) und Einheit
  const gew = new Float64Array(3 * t), ein = new Float32Array(3 * t);
  for (let d = 0; d < t; d++) {
    const a = 3 * ix[3 * d], b = 3 * ix[3 * d + 1], c = 3 * ix[3 * d + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    gew[3 * d] = nx, gew[3 * d + 1] = ny, gew[3 * d + 2] = nz;
    const l = Math.hypot(nx, ny, nz);
    if (l > 0) (ein[3 * d] = nx / l), (ein[3 * d + 1] = ny / l), (ein[3 * d + 2] = nz / l);
  }
  // Punkt → Dreiecke (CSR)
  const start = new Uint32Array(punkte + 1);
  for (let i = 0; i < ix.length; i++) start[ix[i] + 1]++;
  for (let v = 0; v < punkte; v++) start[v + 1] += start[v];
  const liste = new Uint32Array(ix.length);
  const fuell = start.slice(0, punkte);
  for (let i = 0; i < ix.length; i++) liste[fuell[ix[i]]++] = i; // Ecke (3d + e)
  // Ecken je Punkt glätten: die anliegenden Dreiecke in Gruppen ähnlicher Normale (≤ winkel zur ersten der Gruppe)
  // teilen, je Gruppe ein Punkt mit der gewichteten Mittelnormale. O(Valenz × Gruppen) statt O(Valenz²) – ein
  // Kegel mit 100 000 Segmenten hat sonst eine Spitze mit 10¹⁰ Vergleichen.
  const pos = new Float32Array(3 * ix.length); // höchstens ein Punkt je Ecke
  const nor = new Float32Array(pos.length);
  const aus = new Uint32Array(ix.length);
  let neu = 0;
  const gruppeVon = new Int32Array(ix.length); // Ecke → Gruppe (je Punkt neu gezählt)
  const rep: number[] = [], summe: number[] = [];
  for (let v = 0; v < punkte; v++) {
    rep.length = 0;
    summe.length = 0;
    for (let i = start[v]; i < start[v + 1]; i++) {
      const ecke = liste[i], d = (ecke / 3) | 0;
      const nx = ein[3 * d], ny = ein[3 * d + 1], nz = ein[3 * d + 2];
      let g = -1;
      for (let j = 0; j < rep.length; j += 3)
        if (nx * rep[j] + ny * rep[j + 1] + nz * rep[j + 2] >= cos) {
          g = j / 3;
          break;
        }
      if (g < 0) {
        g = rep.length / 3;
        rep.push(nx, ny, nz);
        summe.push(0, 0, 0);
      }
      summe[3 * g] += gew[3 * d];
      summe[3 * g + 1] += gew[3 * d + 1];
      summe[3 * g + 2] += gew[3 * d + 2];
      gruppeVon[ecke] = g;
    }
    const basis = neu;
    for (let g = 0; g < rep.length / 3; g++) {
      let sx = summe[3 * g], sy = summe[3 * g + 1], sz = summe[3 * g + 2];
      let l = Math.hypot(sx, sy, sz);
      if (!(l > 0)) (sx = 0), (sy = 0), (sz = 1), (l = 1);
      pos[3 * neu] = p[3 * v];
      pos[3 * neu + 1] = p[3 * v + 1];
      pos[3 * neu + 2] = p[3 * v + 2];
      nor[3 * neu] = sx / l;
      nor[3 * neu + 1] = sy / l;
      nor[3 * neu + 2] = sz / l;
      neu++;
    }
    for (let i = start[v]; i < start[v + 1]; i++) aus[liste[i]] = basis + gruppeVon[liste[i]];
  }
  // Kantenlinien: scharf, offen, mehrfach, verdreht
  const kt = kantenTabelle(ix);
  const seg: number[] = [];
  let gekappt = false;
  for (const h of kt.belegt) {
    const z = kt.anzahl[h];
    let zeigen = z !== 2 || kt.gleichsinnig[h] === 1;
    if (!zeigen) {
      const a = kt.t1[h], b = kt.t2[h];
      zeigen = ein[3 * a] * ein[3 * b] + ein[3 * a + 1] * ein[3 * b + 1] + ein[3 * a + 2] * ein[3 * b + 2] < cos;
    }
    if (!zeigen) continue;
    if (seg.length >= 6 * ANZEIGE_KANTEN_MAX) {
      gekappt = true;
      break;
    }
    const a = 3 * kt.a[h], b = 3 * kt.b[h];
    seg.push(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2]);
  }
  return { positionen: pos.slice(0, 3 * neu), normalen: nor.slice(0, 3 * neu), indizes: aus, kanten: Float32Array.from(seg), kantenGekappt: gekappt };
}
