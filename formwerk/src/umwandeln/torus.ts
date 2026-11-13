// STL → echter Körper (1.1): Torus-Ausgleich für Rundungen an runden Kanten (Bolzenkopf, Bohrungsrand) – rein.
//
// 1. Achse: Bei jeder Drehfläche schneidet jede Normalen-Gerade die Achse. In Plücker-Koordinaten (Richtung d,
//    Moment m = p × d) ist das linear: für die Normale n durch g mit Moment g × n gilt (g × n)·d + n·m = 0. Die Achse
//    ist der kleinste Eigenvektor von Σ w·zᵀz mit z = (g × n, n) (6 × 6, Jacobi).
// 2. Meridian: im Schnitt durch die Achse liegen die Punkte (ρ, z) auf einem Kreis um (R, z₀) mit Radius r (Kåsa).
// 3. Geometrischer Ausgleich (Levenberg–Marquardt) über Achse (2 Winkel, 2 Verschiebungen), R, z₀ und r.
// Nur Ring-Tori (R > r, torusTauglich in analyse.ts): Spindeltori und Kugeln (R ≈ 0) bleiben facettiert.

import { add, ausgleichen, cross, dot, type DrehG, len, loese3, mul, norm, senkrecht, sub, type V3 } from "./geometrie.ts";
import type { FlaechenStueck } from "./kegel.ts";

// Eigenwerte/-vektoren einer symmetrischen n×n-Matrix (zyklisches Jacobi), aufsteigend
export function eigenN(m: number[][]): { werte: number[]; vektoren: number[][] } {
  const n = m.length;
  const a = m.map((r) => [...r]);
  const v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j): number => (i === j ? 1 : 0)));
  for (let runde = 0; runde < 60; runde++) {
    let aus = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) aus += a[p][q] * a[p][q];
    if (aus < 1e-30) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p], akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k], aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p], vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  const idx = [...Array(n).keys()].sort((i, j) => a[i][i] - a[j][j]);
  return { werte: idx.map((i) => a[i][i]), vektoren: idx.map((i) => v.map((r) => r[i])) };
}

// Achse aus den Normalen-Geraden (Plücker); null, wenn sie nicht eindeutig ist
export function achseAusNormalenGeraden(flaechen: readonly FlaechenStueck[], o: V3): { achse: V3; punkt: V3 } | null {
  const M = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
  for (const f of flaechen) {
    const g = sub(f.g, o); // um o: besser konditioniert
    const z = [...cross(g, f.n), ...f.n];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) M[i][j] += f.w * z[i] * z[j];
  }
  const e = eigenN(M);
  // eindeutig: der zweitkleinste Eigenwert deutlich über dem kleinsten (Kugel: viele Achsen, Ebene: keine)
  if (!(e.werte[1] > 1e-12) || e.werte[0] > 0.05 * e.werte[1]) return null;
  const x = e.vektoren[0];
  const d: V3 = [x[0], x[1], x[2]], m: V3 = [x[3], x[4], x[5]];
  const l = len(d);
  if (!(l > 1e-9)) return null;
  const achse = mul(d, 1 / l), mom = mul(m, 1 / l);
  return { achse, punkt: add(o, cross(achse, mom)) }; // Punkt der Achse am nächsten an o
}

// `schnell`: nur Achse und Meridiankreis (für die Ausdünn-Runden)
export function torusAusgleich(P: Float64Array, punkte: readonly number[], flaechen: readonly FlaechenStueck[], schnell = false): DrehG | null {
  const n = punkte.length;
  if (n < 8 || flaechen.length < 4) return null;
  let o: V3 = [0, 0, 0];
  for (const i of punkte) o = add(o, [P[3 * i], P[3 * i + 1], P[3 * i + 2]]);
  o = mul(o, 1 / n);
  const ax = achseAusNormalenGeraden(flaechen, o);
  if (!ax) return null;
  const a = ax.achse;
  const e1 = senkrecht(a), e2 = cross(a, e1);
  const c0 = sub(ax.punkt, o);
  const X = new Float64Array(3 * n);
  punkte.forEach((i, j) => {
    X[3 * j] = P[3 * i] - o[0];
    X[3 * j + 1] = P[3 * i + 1] - o[1];
    X[3 * j + 2] = P[3 * i + 2] - o[2];
  });
  // Meridian: Kreis durch (ρ, z) – algebraisch
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0], b = [0, 0, 0];
  for (let j = 0; j < n; j++) {
    const y = sub([X[3 * j], X[3 * j + 1], X[3 * j + 2]], c0);
    const z = dot(y, a), rho = len(sub(y, mul(a, z))), w = rho * rho + z * z;
    const r = [rho, z, 1];
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 3; k++) M[3 * i + k] += r[i] * r[k];
      b[i] -= r[i] * w;
    }
  }
  const s = loese3(M, b);
  if (!s) return null;
  const R0 = -s[0] / 2, z0 = -s[1] / 2, r0 = Math.sqrt(Math.max(0, R0 * R0 + z0 * z0 - s[2]));
  if (!(r0 > 0) || !Number.isFinite(r0)) return null;
  // auch Spindel-Tori (R ≤ r) zurückgeben: beim Ausdünnen ordnen sie die Ausreißer; was bleibt, prüft torusTauglich
  const fertig = (c: V3, d: V3, R: number, zz: number, r: number): DrehG | null =>
    r > 0 && Number.isFinite(R) ? { form: "torus", punkt: add(add(o, c), mul(d, zz)), achse: d, radius: R, winkel: 0, rohr: r, bohrung: false } : null;
  if (schnell) return fertig(c0, a, R0, z0, r0);
  // q = [cu, cv, α, β, R, z₀, r]: Achse norm(a + α e1 + β e2) durch o + c0 + cu e1 + cv e2
  const rest = (q: Float64Array, aus: Float64Array) => {
    const d = norm(add(a, add(mul(e1, q[2]), mul(e2, q[3]))));
    const c = add(c0, add(mul(e1, q[0]), mul(e2, q[1])));
    for (let j = 0; j < n; j++) {
      const yx = X[3 * j] - c[0], yy = X[3 * j + 1] - c[1], yz = X[3 * j + 2] - c[2];
      const z = yx * d[0] + yy * d[1] + yz * d[2];
      const rho = Math.hypot(yx - d[0] * z, yy - d[1] * z, yz - d[2] * z);
      aus[j] = Math.hypot(rho - q[4], z - q[5]) - q[6];
    }
  };
  const q = ausgleichen([0, 0, 0, 0, R0, z0, r0], n, rest, (j, x) => (j >= 4 || j < 2 ? Math.max(1e-7, Math.abs(x) * 1e-7) : 1e-7));
  const d = norm(add(a, add(mul(e1, q[2]), mul(e2, q[3]))));
  return fertig(add(c0, add(mul(e1, q[0]), mul(e2, q[1]))), d, q[4], q[5], q[6]);
}

// Torus bei fester Achse (Richtung d durch p) neu: Meridiankreis, dann geometrisch (R, z₀, r)
export function torusMitAchse(g: DrehG, d: V3, p: V3, P: Float64Array, punkte: readonly number[]): DrehG | null {
  const n = punkte.length;
  const Q = new Float64Array(2 * n);
  punkte.forEach((i, j) => {
    const y = sub([P[3 * i], P[3 * i + 1], P[3 * i + 2]], p);
    const z = dot(y, d);
    Q[2 * j] = len(sub(y, mul(d, z)));
    Q[2 * j + 1] = z;
  });
  const z0 = dot(sub(g.punkt, p), d);
  const rest = (q: Float64Array, aus: Float64Array) => {
    for (let j = 0; j < n; j++) aus[j] = Math.hypot(Q[2 * j] - q[0], Q[2 * j + 1] - q[1]) - q[2];
  };
  const q = ausgleichen([g.radius, z0, g.rohr!], n, rest, (_j, x) => Math.max(1e-7, Math.abs(x) * 1e-7));
  if (!(q[0] > q[2] && q[2] > 0)) return null;
  return { ...g, punkt: add(p, mul(d, q[1])), achse: d, radius: q[0], rohr: q[2] };
}
