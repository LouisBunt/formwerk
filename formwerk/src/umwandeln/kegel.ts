// STL → echter Körper: Kegel-Ausgleich (Fasen an runden Kanten, Senkungen, Kegelstümpfe) – rein, ohne Kern.
//
// 1. Achsrichtung aus den Normalen: Auf einem Kegel stehen alle Normalen im gleichen Winkel zur Achse (n·a = sin w),
//    ihre Spitzen liegen also auf einem Kleinkreis der Einheitskugel – a ist der kleinste Eigenvektor ihrer Streuung
//    (beim Zylinder ist sin w = 0, das ist der Ansatz der Zylindersuche).
// 2. Achspunkt: Jede Normalen-Gerade (durch den Schwerpunkt ihres Flächenstücks) schneidet die Achse; kleinste Quadrate
//    in der Ebene quer zur Achse.
// 3. Meridian: Im Schnitt durch die Achse liegen die Punkte auf einer Geraden ρ = r₀ + k·z (Radius über Höhe).
// 4. Geometrischer Ausgleich (Levenberg–Marquardt) über Achse (2 Winkel, 2 Verschiebungen), r₀ und k mit dem Abstand
//    jedes Netzpunkts von der Kegelfläche. Danach zeigt die Achse in Richtung wachsenden Radius, winkel = atan k.

import { add, cross, dot, type DrehG, eigen3, ausgleichen, len, mul, norm, senkrecht, sub, type V3 } from "./geometrie.ts";
import { torusMitAchse } from "./torus.ts";

export interface FlaechenStueck {
  n: V3; // Einheitsnormale
  g: V3; // Schwerpunkt
  w: number; // Gewicht (Fläche)
}

// Normalen-Summen (flächengewichtet): W, Σ w·n, Σ w·n·nᵀ – dazu() in O(1)
export class NormalenStreuung {
  W = 0;
  m: V3 = [0, 0, 0];
  S = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  anzahl = 0;
  dazu(f: FlaechenStueck, vorzeichen = 1) {
    const w = vorzeichen * f.w;
    this.W += w;
    this.anzahl += vorzeichen;
    for (let r = 0; r < 3; r++) {
      this.m[r] += w * f.n[r];
      for (let s = 0; s < 3; s++) this.S[3 * r + s] += w * f.n[r] * f.n[s];
    }
  }
  // Streuung der Normalen-Spitzen: kleinster Eigenvektor = Achse, sein Eigenwert = Abweichung vom Kleinkreis (Quadrat)
  streuung(): { achse: V3; c: number; rest: number; breite: number } | null {
    if (!(this.W > 0)) return null;
    const mm = mul(this.m, 1 / this.W);
    const C = this.S.map((x, i) => x / this.W - mm[(i / 3) | 0] * mm[i % 3]);
    const e = eigen3(C);
    return { achse: e.vektoren[0], c: dot(mm, e.vektoren[0]), rest: Math.max(0, e.werte[0]), breite: e.werte[1] };
  }
}

// Richtung der Achse aus den Normalen (null: Normalen zu wenig gestreut oder nicht auf einem Kleinkreis) und
// c = n·a im Mittel
export function achseAusKleinkreis(flaechen: readonly FlaechenStueck[]): { achse: V3; c: number } | null {
  const s = new NormalenStreuung();
  for (const f of flaechen) s.dazu(f);
  const e = s.streuung();
  if (!e || !(e.breite > 1e-8) || e.rest > 0.05 * e.breite) return null;
  return { achse: e.achse, c: e.c };
}

// `schnell`: nur die Schritte 1–3 (ohne geometrischen Ausgleich) – für die Ausdünn-Runden
export function kegelAusgleich(P: Float64Array, punkte: readonly number[], flaechen: readonly FlaechenStueck[], schnell = false): DrehG | null {
  if (punkte.length < 6 || flaechen.length < 3) return null;
  const k0 = achseAusKleinkreis(flaechen);
  if (!k0) return null;
  const a = k0.achse;
  const n = punkte.length;
  let o: V3 = [0, 0, 0];
  for (const i of punkte) o = add(o, [P[3 * i], P[3 * i + 1], P[3 * i + 2]]);
  o = mul(o, 1 / n);
  const e1 = senkrecht(a), e2 = cross(a, e1);
  // Achspunkt in der Ebene quer zur Achse durch o: (g − c)·(n × a) = 0 je Stück
  let m11 = 0, m12 = 0, m22 = 0, b1 = 0, b2 = 0;
  for (const f of flaechen) {
    const t = cross(f.n, a);
    const r1 = dot(e1, t), r2 = dot(e2, t), rhs = dot(sub(f.g, o), t);
    m11 += f.w * r1 * r1;
    m12 += f.w * r1 * r2;
    m22 += f.w * r2 * r2;
    b1 += f.w * r1 * rhs;
    b2 += f.w * r2 * rhs;
  }
  const det = m11 * m22 - m12 * m12;
  let cu = 0, cv = 0;
  if (Math.abs(det) > 1e-18 * (m11 * m22 + 1e-300)) {
    cu = (b1 * m22 - b2 * m12) / det;
    cv = (m11 * b2 - m12 * b1) / det;
  }
  const X = new Float64Array(3 * n);
  punkte.forEach((i, j) => {
    X[3 * j] = P[3 * i] - o[0];
    X[3 * j + 1] = P[3 * i + 1] - o[1];
    X[3 * j + 2] = P[3 * i + 2] - o[2];
  });
  // Meridian-Gerade ρ = r₀ + k z
  let sz = 0, sr = 0, szz = 0, szr = 0;
  for (let j = 0; j < n; j++) {
    const y: V3 = [X[3 * j] - cu * e1[0] - cv * e2[0], X[3 * j + 1] - cu * e1[1] - cv * e2[1], X[3 * j + 2] - cu * e1[2] - cv * e2[2]];
    const z = dot(y, a), rho = len(sub(y, mul(a, z)));
    sz += z;
    sr += rho;
    szz += z * z;
    szr += z * rho;
  }
  const nenner = n * szz - sz * sz;
  if (!(Math.abs(nenner) > 1e-24)) return null;
  const k = (n * szr - sz * sr) / nenner, r0 = (sr - k * sz) / n;
  if (schnell) {
    const c = add(o, add(mul(e1, cu), mul(e2, cv)));
    const [d, kk] = k < 0 ? [mul(a, -1), -k] : [a, k];
    const winkel = Math.atan(kk);
    return winkel > 0 && r0 > 0 ? { form: "kegel", punkt: c, achse: d, radius: r0, winkel, bohrung: false } : null;
  }
  // Ausgleich: q = [cu, cv, α, β, r₀, k], Achse norm(a + α e1 + β e2), Achspunkt o + cu e1 + cv e2
  const rest = (q: Float64Array, aus: Float64Array) => {
    let dx = a[0] + q[2] * e1[0] + q[3] * e2[0], dy = a[1] + q[2] * e1[1] + q[3] * e2[1], dz = a[2] + q[2] * e1[2] + q[3] * e2[2];
    const dl = Math.hypot(dx, dy, dz);
    dx /= dl;
    dy /= dl;
    dz /= dl;
    const cx = q[0] * e1[0] + q[1] * e2[0], cy = q[0] * e1[1] + q[1] * e2[1], cz = q[0] * e1[2] + q[1] * e2[2];
    const s = 1 / Math.sqrt(1 + q[5] * q[5]);
    for (let j = 0; j < n; j++) {
      const yx = X[3 * j] - cx, yy = X[3 * j + 1] - cy, yz = X[3 * j + 2] - cz;
      const z = yx * dx + yy * dy + yz * dz;
      const rho = Math.hypot(yx - dx * z, yy - dy * z, yz - dz * z);
      aus[j] = (rho - q[4] - q[5] * z) * s;
    }
  };
  // Ableitung mit s = 1/√(1+k²), Rest e = (ρ − r₀ − k z)·s, u radialer Einheitsvektor: ∂e/∂y = s(u − k d),
  // ∂e/∂c = −∂e/∂y, ∂e/∂d = s(−z u − k y), ∂e/∂r₀ = −s, ∂e/∂k = −z s − e k s²
  const ableitung = (q: Float64Array, J: Float64Array) => {
    const roh: V3 = add(a, add(mul(e1, q[2]), mul(e2, q[3])));
    const dl = len(roh), d = mul(roh, 1 / dl);
    const da = mul(sub(e1, mul(d, dot(d, e1))), 1 / dl), db = mul(sub(e2, mul(d, dot(d, e2))), 1 / dl);
    const cx = q[0] * e1[0] + q[1] * e2[0], cy = q[0] * e1[1] + q[1] * e2[1], cz = q[0] * e1[2] + q[1] * e2[2];
    const kk = q[5], s = 1 / Math.sqrt(1 + kk * kk);
    for (let j = 0; j < n; j++) {
      const yx = X[3 * j] - cx, yy = X[3 * j + 1] - cy, yz = X[3 * j + 2] - cz;
      const z = yx * d[0] + yy * d[1] + yz * d[2];
      let ux = yx - d[0] * z, uy = yy - d[1] * z, uz = yz - d[2] * z;
      const rho = Math.hypot(ux, uy, uz) || 1;
      ux /= rho;
      uy /= rho;
      uz /= rho;
      const e = (rho - q[4] - kk * z) * s;
      const gx = s * (ux - kk * d[0]), gy = s * (uy - kk * d[1]), gz = s * (uz - kk * d[2]);
      J[j] = -(gx * e1[0] + gy * e1[1] + gz * e1[2]);
      J[n + j] = -(gx * e2[0] + gy * e2[1] + gz * e2[2]);
      const hx = s * (-z * ux - kk * yx), hy = s * (-z * uy - kk * yy), hz = s * (-z * uz - kk * yz);
      J[2 * n + j] = hx * da[0] + hy * da[1] + hz * da[2];
      J[3 * n + j] = hx * db[0] + hy * db[1] + hz * db[2];
      J[4 * n + j] = -s;
      J[5 * n + j] = -z * s - e * kk * s * s;
    }
  };
  const q = ausgleichen([cu, cv, 0, 0, r0, k], n, rest, (j, x) => (j === 0 || j === 1 || j === 4 ? Math.max(1e-7, Math.abs(x) * 1e-7) : 1e-7), ableitung);
  let d = norm(add(a, add(mul(e1, q[2]), mul(e2, q[3]))));
  const c = add(o, add(mul(e1, q[0]), mul(e2, q[1])));
  let kk = q[5];
  if (kk < 0) {
    d = mul(d, -1);
    kk = -kk;
  }
  const winkel = Math.atan(kk);
  if (!(winkel > 0) || !(q[4] > 0) || !Number.isFinite(q[4])) return null;
  return { form: "kegel", punkt: c, achse: d, radius: q[4], winkel, bohrung: false };
}

// Radiale Größen bei fester Achse neu ausgleichen (gemeinsame Achse koaxialer Nachbarn): Zylinder r = mittleres ρ,
// Kegel Gerade ρ = r₀ + k z; die Achse zeigt beim Kegel wieder zum wachsenden Radius (also evtl. −achse). Der Kegel
// bekommt als Bezugspunkt die mittlere Höhe seiner Punkte (Radius dort = mittleres ρ > 0): der gemeinsame Achspunkt
// liegt bei einer langen Bohrung mit kleiner Fase jenseits der Kegelspitze, sein Radius wäre negativ
export function radialNeu(g: DrehG, achse: V3, punktAufAchse: V3, P: Float64Array, punkte: readonly number[]): DrehG | null {
  const n = punkte.length;
  if (!n) return null;
  if (g.form === "torus") return torusMitAchse(g, dot(achse, g.achse) < 0 ? mul(achse, -1) : achse, punktAufAchse, P, punkte);
  let sz = 0, sr = 0, szz = 0, szr = 0;
  for (const i of punkte) {
    const y = sub([P[3 * i], P[3 * i + 1], P[3 * i + 2]], punktAufAchse);
    const z = dot(y, achse), rho = len(sub(y, mul(achse, z)));
    sz += z;
    sr += rho;
    szz += z * z;
    szr += z * rho;
  }
  if (g.form === "zylinder") return { ...g, punkt: punktAufAchse, achse, radius: sr / n };
  const nenner = n * szz - sz * sz;
  if (!(Math.abs(nenner) > 1e-24)) return null;
  let k = (n * szr - sz * sr) / nenner;
  // Ausgleichsgerade geht durch (z̄, ρ̄): dort der Bezugspunkt
  const punkt = add(punktAufAchse, mul(achse, sz / n)), r0 = sr / n;
  let d = achse;
  if (k < 0) {
    d = mul(achse, -1);
    k = -k;
  }
  const winkel = Math.atan(k);
  if (!(winkel > 0) || !(r0 > 0)) return null;
  return { ...g, punkt, achse: d, radius: r0, winkel };
}

// Zylinder oder Kegel mit vorgegebener Achsrichtung neu ausgleichen (Achspunkt und Radius bzw. Kegel-Gerade frei):
// Kappen-Ebene quer zur Achse – Bohrungen stehen senkrecht auf ihrer Fläche, das Netz einer kurzen Bohrung legt die
// Achse aber oft um Zehntelgrade schief. Geometrischer Ausgleich (Levenberg–Marquardt) ab dem bisherigen Achspunkt.
export function mitFesterAchse(g: DrehG, achse: V3, P: Float64Array, punkte: readonly number[]): DrehG | null {
  const n = punkte.length;
  if (n < 4) return null;
  const d = dot(achse, g.achse) < 0 ? mul(achse, -1) : achse;
  if (g.form === "torus") return torusMitAchse(g, d, g.punkt, P, punkte);
  const e1 = senkrecht(d), e2 = cross(d, e1);
  let o: V3 = [0, 0, 0];
  for (const i of punkte) o = add(o, [P[3 * i], P[3 * i + 1], P[3 * i + 2]]);
  o = mul(o, 1 / n);
  // bisherige Achse durch die Ebene quer zu d bei o: Startwert für den Achspunkt
  const t = dot(sub(o, g.punkt), d) / dot(g.achse, d);
  const c0 = sub(add(g.punkt, mul(g.achse, t)), o);
  const X = new Float64Array(2 * n), Z = new Float64Array(n);
  punkte.forEach((i, j) => {
    const y = sub([P[3 * i], P[3 * i + 1], P[3 * i + 2]], o);
    X[2 * j] = dot(y, e1);
    X[2 * j + 1] = dot(y, e2);
    Z[j] = dot(y, d);
  });
  const kegel = g.form === "kegel";
  const k0 = kegel ? Math.tan(g.winkel) : 0;
  const r0 = g.radius + (kegel ? k0 * dot(sub(add(o, c0), g.punkt), g.achse) : 0);
  // q = [cu, cv, r₀, k]: ρ(z) = r₀ + k z um den Achspunkt o + cu e1 + cv e2
  const rest = (q: Float64Array, aus: Float64Array) => {
    const s = kegel ? 1 / Math.sqrt(1 + q[3] * q[3]) : 1;
    for (let j = 0; j < n; j++) {
      const rho = Math.hypot(X[2 * j] - q[0], X[2 * j + 1] - q[1]);
      aus[j] = (rho - q[2] - (kegel ? q[3] * Z[j] : 0)) * s;
    }
  };
  const start = [dot(c0, e1), dot(c0, e2), r0, ...(kegel ? [k0] : [])];
  const q = ausgleichen(start, n, rest, (_j, x) => Math.max(1e-7, Math.abs(x) * 1e-7));
  const punkt = add(o, add(mul(e1, q[0]), mul(e2, q[1])));
  if (!(q[2] > 0)) return null;
  if (!kegel) return { ...g, punkt, achse: d, radius: q[2] };
  let k = q[3], dd = d;
  if (k < 0) {
    k = -k;
    dd = mul(d, -1);
  }
  const winkel = Math.atan(k);
  return winkel > 0 ? { ...g, punkt, achse: dd, radius: q[2], winkel } : null;
}
