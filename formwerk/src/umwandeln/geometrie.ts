// STL → echter Körper: Geometrie-Bausteine der Analyse (analyse.ts, kegel.ts) und des BREP-Aufbaus (brep.ts) –
// Vektoren, Eigenwerte, lineare Gleichungen, Ausgleich nach Levenberg–Marquardt und Drehflächen (Zylinder, Kegel).
// Rein, ohne Kern und ohne Oberfläche.

export type V3 = [number, number, number];

// ── Vektoren ────────────────────────────────────────────────────────────────────────────────────────────────
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
// Einheitsvektor senkrecht zu n
export function senkrecht(n: V3): V3 {
  const a: V3 = Math.abs(n[0]) < 0.6 ? [1, 0, 0] : Math.abs(n[1]) < 0.6 ? [0, 1, 0] : [0, 0, 1];
  return norm(cross(n, a));
}
export const punkt = (P: Float64Array, i: number): V3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];

// Eigenwerte/-vektoren einer symmetrischen 3×3-Matrix (Jacobi), aufsteigend sortiert
export function eigen3(m: number[]): { werte: number[]; vektoren: V3[] } {
  const a = [[m[0], m[1], m[2]], [m[1], m[4], m[5]], [m[2], m[5], m[8]]];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 50; it++) {
    let p = 0, q = 1;
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) if (Math.abs(a[i][j]) > Math.abs(a[p][q])) (p = i), (q = j);
    if (Math.abs(a[p][q]) < 1e-300) break;
    const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
    const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
    const c = 1 / Math.sqrt(t * t + 1), s = t * c;
    for (let k = 0; k < 3; k++) {
      const akp = a[k][p], akq = a[k][q];
      a[k][p] = c * akp - s * akq;
      a[k][q] = s * akp + c * akq;
    }
    for (let k = 0; k < 3; k++) {
      const apk = a[p][k], aqk = a[q][k];
      a[p][k] = c * apk - s * aqk;
      a[q][k] = s * apk + c * aqk;
    }
    for (let k = 0; k < 3; k++) {
      const vkp = v[k][p], vkq = v[k][q];
      v[k][p] = c * vkp - s * vkq;
      v[k][q] = s * vkp + c * vkq;
    }
  }
  const idx = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return { werte: idx.map((i) => a[i][i]), vektoren: idx.map((i) => norm([v[0][i], v[1][i], v[2][i]])) };
}

export function loese3(M: number[], b: number[]): number[] | null {
  return loeseN([M.slice(0, 3), M.slice(3, 6), M.slice(6, 9)], b);
}
export function loeseN(A: number[][], b: number[]): number[] | null {
  const n = b.length, a = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(a[j][i]) > Math.abs(a[p][i])) p = j;
    if (Math.abs(a[p][i]) < 1e-300) return null;
    [a[i], a[p]] = [a[p], a[i]];
    for (let j = i + 1; j < n; j++) {
      const f = a[j][i] / a[i][i];
      for (let k = i; k <= n; k++) a[j][k] -= f * a[i][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = a[i][n];
    for (let k = i + 1; k < n; k++) s -= a[i][k] * x[k];
    x[i] = s / a[i][i];
  }
  return x.every(Number.isFinite) ? x : null;
}

// Gauß-Elimination auf einer flachen p×p-Matrix (überschreibt A und b), Ergebnis in x; false: singulär
function loeseFlach(A: Float64Array, b: Float64Array, x: Float64Array, p: number): boolean {
  for (let i = 0; i < p; i++) {
    let m = i;
    for (let j = i + 1; j < p; j++) if (Math.abs(A[j * p + i]) > Math.abs(A[m * p + i])) m = j;
    if (Math.abs(A[m * p + i]) < 1e-300) return false;
    if (m !== i) {
      for (let k = 0; k < p; k++) [A[i * p + k], A[m * p + k]] = [A[m * p + k], A[i * p + k]];
      [b[i], b[m]] = [b[m], b[i]];
    }
    for (let j = i + 1; j < p; j++) {
      const f = A[j * p + i] / A[i * p + i];
      if (f === 0) continue;
      for (let k = i; k < p; k++) A[j * p + k] -= f * A[i * p + k];
      b[j] -= f * b[i];
    }
  }
  for (let i = p - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < p; k++) s -= A[i * p + k] * x[k];
    x[i] = s / A[i * p + i];
    if (!Number.isFinite(x[i])) return false;
  }
  return true;
}

// Levenberg–Marquardt: `rest(q, aus)` schreibt die n Reste für die Parameter q. Ableitung: `ableitung(q, J)` schreibt
// die Jacobi-Matrix spaltenweise (J[j·n + i] = ∂rest_i/∂q_j), sonst Zahlenableitung (Vorwärtsdifferenz mit Schrittweite
// `schritt(j, qj)`). Höchstens 30 Runden, je Runde bis 8 Dämpfungsversuche; endet, wenn die Quadratsumme kaum noch
// fällt. Flache Puffer statt Felder von Feldern (die Zylindersuche ruft das sehr oft).
export function ausgleichen(
  q0: readonly number[], n: number, rest: (q: Float64Array, aus: Float64Array) => void, schritt: (j: number, qj: number) => number,
  ableitung?: (q: Float64Array, J: Float64Array) => void,
): Float64Array {
  const p = q0.length;
  const q = Float64Array.from(q0), q2 = new Float64Array(p);
  const f = new Float64Array(n), g = new Float64Array(n), J = new Float64Array(p * n);
  const JtJ = new Float64Array(p * p), Jtf = new Float64Array(p), A = new Float64Array(p * p), b = new Float64Array(p), dq = new Float64Array(p);
  const quadrat = (x: Float64Array) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += x[i] * x[i];
    return s;
  };
  rest(q, f);
  let ss = quadrat(f), lambda = 1e-3;
  for (let it = 0; it < 30; it++) {
    if (ableitung) ableitung(q, J);
    else
      for (let j = 0; j < p; j++) {
        const h = schritt(j, q[j]);
        q2.set(q);
        q2[j] += h;
        rest(q2, g);
        const o = j * n;
        for (let i = 0; i < n; i++) J[o + i] = (g[i] - f[i]) / h;
      }
    for (let i = 0; i < p; i++) {
      const oi = i * n;
      let s = 0;
      for (let k = 0; k < n; k++) s += J[oi + k] * f[k];
      Jtf[i] = s;
      for (let j = i; j < p; j++) {
        const oj = j * n;
        let t = 0;
        for (let k = 0; k < n; k++) t += J[oi + k] * J[oj + k];
        JtJ[i * p + j] = t;
        JtJ[j * p + i] = t;
      }
    }
    let besser = false, fertig = false;
    for (let versuch = 0; versuch < 8; versuch++) {
      A.set(JtJ);
      for (let i = 0; i < p; i++) {
        A[i * p + i] += lambda * (JtJ[i * p + i] + 1e-12);
        b[i] = -Jtf[i];
      }
      if (!loeseFlach(A, b, dq, p)) break;
      for (let i = 0; i < p; i++) q2[i] = q[i] + dq[i];
      rest(q2, g);
      const ss2 = quadrat(g);
      if (ss2 < ss) {
        q.set(q2);
        f.set(g);
        fertig = ss - ss2 < 1e-14 * (1 + ss);
        ss = ss2;
        lambda = Math.max(1e-12, lambda / 10);
        besser = true;
        break;
      }
      lambda *= 10;
    }
    if (!besser || fertig) break;
  }
  return q;
}

// ── Drehflächen ─────────────────────────────────────────────────────────────────────────────────────────────
// Zylinder: Abstand ρ von der Achse = radius. Kegel: ρ = radius + z·tan(winkel), z = (p − punkt)·achse – der Radius
// wächst entlang +achse, `winkel` ist der halbe Öffnungswinkel (0 < winkel < 90°), `radius` der Radius bei `punkt`.
// Torus (1.1, Rundung an einer runden Kante): Mittelpunkt `punkt`, großer Radius `radius` (Abstand des Rohr-Mittelkreises
// von der Achse), kleiner Radius `rohr`: (ρ − radius)² + z² = rohr².
export interface DrehG {
  form: "zylinder" | "kegel" | "torus";
  punkt: V3; // Punkt auf der Achse
  achse: V3; // Einheitsvektor
  radius: number;
  winkel: number; // Zylinder und Torus 0
  rohr?: number; // nur Torus
  bohrung: boolean; // Außennormale zeigt zur Achse bzw. (Torus) zum Rohr-Mittelkreis
}

export function radialAbstand(p: V3, c: V3, d: V3): number {
  const y = sub(p, c);
  return len(sub(y, mul(d, dot(y, d))));
}
// Achsabschnitt z und Abstand ρ von der Achse
export function zylinderKoordinaten(g: Pick<DrehG, "punkt" | "achse">, p: V3): { z: number; rho: number; radial: V3 } {
  const y = sub(p, g.punkt);
  const z = dot(y, g.achse);
  const radial = sub(y, mul(g.achse, z));
  return { z, rho: len(radial), radial };
}
// Radius der Fläche auf Höhe z; beim Torus der Zweig näher an `nahe` (Abstand von der Achse; ohne: außen)
export function drehRadius(g: DrehG, z: number, nahe = Infinity): number {
  if (g.form === "zylinder") return g.radius;
  if (g.form === "kegel") return g.radius + z * Math.tan(g.winkel);
  const h = Math.sqrt(Math.max(0, g.rohr! * g.rohr! - z * z));
  return Math.abs(g.radius + h - nahe) <= Math.abs(g.radius - h - nahe) ? g.radius + h : g.radius - h;
}
// Vorzeichenbehafteter Abstand von der Fläche (+ = weiter weg von der Achse bzw. vom Rohr-Mittelkreis)
export function drehAbstand(g: DrehG, p: V3): number {
  const { z, rho } = zylinderKoordinaten(g, p);
  if (g.form === "torus") return Math.hypot(rho - g.radius, z) - g.rohr!;
  return g.form === "zylinder" ? rho - g.radius : (rho - g.radius - z * Math.tan(g.winkel)) * Math.cos(g.winkel);
}
// Normale der Fläche (von der Achse bzw. vom Rohr-Mittelkreis weg) am Fußpunkt von p; null auf der Achse
export function drehNormale(g: DrehG, p: V3): V3 | null {
  const { radial, rho, z } = zylinderKoordinaten(g, p);
  if (rho < 1e-12) return null;
  const er = mul(radial, 1 / rho);
  if (g.form === "torus") {
    const l = Math.hypot(rho - g.radius, z);
    return l > 1e-12 ? add(mul(er, (rho - g.radius) / l), mul(g.achse, z / l)) : null;
  }
  return g.form === "zylinder" ? er : sub(mul(er, Math.cos(g.winkel)), mul(g.achse, Math.sin(g.winkel)));
}
// Mantellinie durch den Punkt (Einheitsvektor, Richtung +achse); der Torus hat keine (null)
export function drehMantel(g: DrehG, p: V3): V3 | null {
  if (g.form === "torus") return null;
  if (g.form === "zylinder") return g.achse;
  const { radial, rho } = zylinderKoordinaten(g, p);
  const er = rho > 1e-12 ? mul(radial, 1 / rho) : senkrecht(g.achse);
  return norm(add(mul(er, Math.sin(g.winkel)), mul(g.achse, Math.cos(g.winkel))));
}
// Kegelspitze (nur Kegel)
export const kegelSpitze = (g: DrehG): V3 => sub(g.punkt, mul(g.achse, g.radius / Math.tan(g.winkel)));
