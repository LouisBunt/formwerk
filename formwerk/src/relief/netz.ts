// Höhenfeld → geschlossenes Dreiecksnetz (Bild-Relief v1), rein in TS, ohne Kern.
//
// Aufbau (nx × ny Pixel der Größe pX × pY, Höhe h je Pixel, Zeile 0 = oberer Bildrand = hinten, +Y):
// - Gitterpunkte in den Pixelmitten, dazu ein Rand bei 0 und nx·pX bzw. ny·pY (halbe Randzellen), der die Höhe des
//   nächsten Pixels hält. Die Oberseite ist damit über [0, nx·pX] × [0, ny·pY] die bilineare Fläche durch die Mitten.
// - Jede Zelle bekommt einen Mittelpunkt mit dem Mittel ihrer vier Ecken und vier Dreiecke. So ist das Volumen unter
//   jeder Zelle genau Fläche · Eckenmittel (wie bilinear, ohne Vorzugsrichtung einer Diagonale), und über alle Zellen
//   summiert ergibt sich exakt V = pX · pY · Σ h (je Achse: halbe Randzelle + Trapeze = p · Σ h).
// - Senkrechte Seitenwände entlang des Randes bis z = 0, Boden als Fächer um seine Mitte (kein entartetes Dreieck).
// Jede Kante gehört genau zwei Dreiecken mit Gegenrichtung (geschlossen, mannigfaltig), Windung gegen den
// Uhrzeigersinn von außen (Normalen nach außen), Euler-Charakteristik 2.
//
// Dreiecke: 4·(nx+1)·(ny+1) oben + 3 je Randabschnitt (2 Wand, 1 Boden) bei 2·(nx+1) + 2·(ny+1) Abschnitten.

import { tr } from "../sprache/sprache.ts";

export const dreieckeZahl = (nx: number, ny: number): number => 4 * (nx + 1) * (ny + 1) + 6 * (nx + ny + 2);

// Gitterkoordinaten einer Achse: 0, Pixelmitten (k − ½)·p, n·p
function achse(n: number, p: number): Float64Array {
  const a = new Float64Array(n + 2);
  for (let k = 1; k <= n; k++) a[k] = (k - 0.5) * p;
  a[n + 1] = n * p;
  return a;
}

export interface Oberflaeche {
  nx: number;
  ny: number;
  x: Float64Array; // nx + 2 Gitterkoordinaten
  y: Float64Array; // ny + 2, y = 0 vorne (unterer Bildrand)
  z: Float64Array; // Gitterpunkte (nx+2)·(ny+2), Index l·(nx+2) + k
  zMitte: Float64Array; // Zellmitten (nx+1)·(ny+1), Index l·(nx+1) + k
  rand: Int32Array; // Randschleife (Gitter-Indizes) gegen den Uhrzeigersinn von oben: vorne → rechts → hinten → links
}

export function oberflaeche(h: ArrayLike<number>, nx: number, ny: number, pX: number, pY = pX): Oberflaeche {
  if (!(nx >= 1 && ny >= 1) || h.length !== nx * ny) throw new RangeError(tr`Höhenfeld ${nx} × ${ny} passt nicht zu ${h.length} Werten`);
  if (!(pX > 0 && pY > 0)) throw new RangeError(tr`Pixelgröße muss positiv sein (${pX} × ${pY})`);
  const bx = nx + 2, by = ny + 2, cx = nx + 1, cy = ny + 1;
  const z = new Float64Array(bx * by);
  for (let l = 0; l < by; l++) {
    const zeile = ny - 1 - Math.min(ny - 1, Math.max(0, l - 1)); // Bildzeile zur Gitterzeile (y wächst nach hinten)
    for (let k = 0; k < bx; k++) z[l * bx + k] = h[zeile * nx + Math.min(nx - 1, Math.max(0, k - 1))];
  }
  const zMitte = new Float64Array(cx * cy);
  for (let l = 0; l < cy; l++)
    for (let k = 0; k < cx; k++) {
      const a = l * bx + k;
      zMitte[l * cx + k] = (z[a] + z[a + 1] + z[a + bx + 1] + z[a + bx]) / 4;
    }
  const rand = new Int32Array(2 * cx + 2 * cy);
  let s = 0;
  for (let k = 0; k <= nx; k++) rand[s++] = k; // vorne (l = 0), +x
  for (let l = 0; l <= ny; l++) rand[s++] = l * bx + nx + 1; // rechts, +y
  for (let k = nx + 1; k >= 1; k--) rand[s++] = (ny + 1) * bx + k; // hinten, −x
  for (let l = ny + 1; l >= 1; l--) rand[s++] = l * bx; // links, −y
  return { nx, ny, x: achse(nx, pX), y: achse(ny, pY), z, zMitte, rand };
}

export interface ReliefNetz {
  positionen: Float64Array; // mm, x y z je Punkt
  indizes: Uint32Array; // je Dreieck drei Punkte, gegen den Uhrzeigersinn von außen
}

// Geschlossenes Netz des Höhenfelds; `versatz` verschiebt in x/y (z. B. in die Bettmitte), z beginnt bei 0
export function hoehenfeldNetz(h: ArrayLike<number>, nx: number, ny: number, pX: number, pY = pX, versatz: readonly [number, number] = [0, 0]): ReliefNetz {
  const o = oberflaeche(h, nx, ny, pX, pY);
  const bx = nx + 2, by = ny + 2, cx = nx + 1, cy = ny + 1;
  const G = bx * by, C = cx * cy, S = o.rand.length;
  const [ox, oy] = versatz;
  const pos = new Float64Array((G + C + S + 1) * 3);
  for (let l = 0; l < by; l++)
    for (let k = 0; k < bx; k++) {
      const i = 3 * (l * bx + k);
      pos[i] = ox + o.x[k];
      pos[i + 1] = oy + o.y[l];
      pos[i + 2] = o.z[l * bx + k];
    }
  for (let l = 0; l < cy; l++)
    for (let k = 0; k < cx; k++) {
      const i = 3 * (G + l * cx + k);
      pos[i] = ox + (o.x[k] + o.x[k + 1]) / 2;
      pos[i + 1] = oy + (o.y[l] + o.y[l + 1]) / 2;
      pos[i + 2] = o.zMitte[l * cx + k];
    }
  for (let s = 0; s < S; s++) {
    const i = 3 * (G + C + s), g = 3 * o.rand[s];
    pos[i] = pos[g];
    pos[i + 1] = pos[g + 1];
    pos[i + 2] = 0;
  }
  const mitte = G + C + S;
  pos[3 * mitte] = ox + (nx * pX) / 2;
  pos[3 * mitte + 1] = oy + (ny * pY) / 2;
  pos[3 * mitte + 2] = 0;

  const ix = new Uint32Array(dreieckeZahl(nx, ny) * 3);
  let t = 0;
  const dreieck = (a: number, b: number, c: number) => {
    ix[t++] = a;
    ix[t++] = b;
    ix[t++] = c;
  };
  for (let l = 0; l < cy; l++)
    for (let k = 0; k < cx; k++) {
      const a = l * bx + k, b = a + 1, c = a + bx + 1, d = a + bx, m = G + l * cx + k;
      dreieck(a, b, m);
      dreieck(b, c, m);
      dreieck(c, d, m);
      dreieck(d, a, m);
    }
  for (let s = 0; s < S; s++) {
    const n = (s + 1) % S;
    const a = o.rand[s], b = o.rand[n], au = G + C + s, bu = G + C + n;
    dreieck(au, bu, b); // Wand, Normale nach außen
    dreieck(au, b, a);
    dreieck(mitte, bu, au); // Boden, Normale −z
  }
  if (t !== ix.length) throw new Error(tr`Relief-Netz: ${t / 3} statt ${ix.length / 3} Dreiecke`);
  return { positionen: pos, indizes: ix };
}
