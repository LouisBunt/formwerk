// Detailstufe der Ansicht (1.1, große Baugruppen) – rein, ohne three.js, damit Node-Tests sie prüfen können.
// Unter diesem Radius (px) zeichnet ein Körper seine grobe Stufe – Ecken auf ein Raster von
// GROB_ZELLEN je Achse zusammengezogen (Vertex-Clustering), gleiche Puffer und Farben, ein Bruchteil der Dreiecke.
// Erst ab GROB_AB Dreiecken lohnt das.
export const GROB_PX = 10;
export const GROB_ZELLEN = 6;
export const GROB_AB = 400;

// Grobe Stufe eines Netzes: jede Ecke auf den Vertreter ihrer Rasterzelle (die erste Ecke darin), Dreiecke mit zwei
// gleichen Vertretern fallen weg, doppelte auch. Indizes zeigen in die Ecken des Netzes – Normalen und Farben gelten weiter.
export function grobIndizes(positionen: ArrayLike<number>, indizes: ArrayLike<number>, zellen = GROB_ZELLEN): Uint32Array {
  const n = Math.floor(positionen.length / 3);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], positionen[3 * i + a])), (max[a] = Math.max(max[a], positionen[3 * i + a]));
  const kante = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / zellen || 1;
  const vertreter = new Map<number, number>();
  const zu = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const z = [0, 1, 2].map((a) => Math.min(zellen, Math.floor((positionen[3 * i + a] - min[a]) / kante)));
    const k = (z[0] * (zellen + 1) + z[1]) * (zellen + 1) + z[2];
    let v = vertreter.get(k);
    if (v === undefined) vertreter.set(k, (v = i));
    zu[i] = v;
  }
  const aus: number[] = [];
  const gesehen = new Set<string>();
  for (let t = 0; t + 2 < indizes.length; t += 3) {
    const a = zu[indizes[t]], b = zu[indizes[t + 1]], c = zu[indizes[t + 2]];
    if (a === b || b === c || a === c) continue;
    const s = [a, b, c].sort((x, y) => x - y).join(",");
    if (gesehen.has(s)) continue;
    gesehen.add(s);
    aus.push(a, b, c);
  }
  return Uint32Array.from(aus);
}
