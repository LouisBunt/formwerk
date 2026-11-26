// Sollwert für Tests: Volumen von Rohr ∩ radialem Prisma, unabhängig vom Kern.
// Rohr längs Z um die Achse (außen ra, innen ri, ri = 0: voller Zylinder), Prisma: ebenes Profil in der Ebene ⊥ richtung
// (richtung waagrecht, Einheitsvektor), längs richtung von ρ0 (Abstand der Ebene von der Achse) bis ρ1 = ρ0 + laenge.
// Mit u quer und z hoch: V = ∬ f(u) du dz = ∮ F(u) dz (Green) mit f(u) = min(ρ1, √(ra² − u²)) − max(ρ0, √(ri² − u²))
// und F' = f; F stückweise aus S(u, R) = (u·√(R² − u²) + R²·asin(u/R)) / 2 (Stammfunktion von √(R² − u²)) und Geraden,
// je Kante an den Knicken von f geteilt und mit Gauß-Legendre (8 Punkte) integriert. Eine Schranke ist das nicht
// (√(R² − u²) ist am Kreisrand nicht glatt), nachgeprüft aber gegen 512 Teilstücke je Stück: Fall 322 rel. 1e-14, 374
// zufällige Fälle wie „mantel“ in volumenbilanz-test höchstens 3e-13 – weit unter jeder Toleranz der Tests.
// Gültig, wenn das Profil ganz in der Höhe des Rohrs liegt, |u| < ri (bzw. < ra) und f ≥ 0 (das Prisma reicht überall
// in die Wand) – wie lochVolumen in plugins/deko, nur mit den Enden des Prismas.
import type { Vec3 } from "../src/kern2/protokoll.ts";

const KNOTEN = [-0.9602898564975363, -0.7966664774136267, -0.525532409916329, -0.1834346424956498, 0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363];
const GEWICHTE = [0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.362683783378362, 0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];

export function rohrPrismaSchnitt(punkte: readonly Vec3[], richtung: Vec3, laenge: number, ra: number, ri: number): { schnitt: number; prisma: number } {
  const t: Vec3 = [-richtung[1], richtung[0], 0];
  const uz = punkte.map((p) => [p[0] * t[0] + p[1] * t[1], p[2]] as const);
  const rho0 = punkte[0][0] * richtung[0] + punkte[0][1] * richtung[1], rho1 = rho0 + laenge;
  const S = (u: number, r: number) => (r > 0 ? (u * Math.sqrt(Math.max(0, r * r - u * u)) + r * r * Math.asin(Math.max(-1, Math.min(1, u / r)))) / 2 : 0);
  // ∫₀ᵘ min(c, √(R² − s²)) ds bzw. ∫₀ᵘ max(c, √(R² − s²)) ds (ungerade in u): bis |s| = k = √(R² − c²) gilt c bzw.
  // die Wurzel, dahinter das andere; c ≥ R: k = 0
  const knick = (c: number, r: number) => (c < r ? Math.sqrt(r * r - c * c) : 0);
  const minInt = (u: number, c: number, r: number) => {
    const k = knick(c, r), a = Math.min(Math.abs(u), k);
    return Math.sign(u) * (c * a + (Math.abs(u) > k ? S(Math.abs(u), r) - S(k, r) : 0));
  };
  const maxInt = (u: number, c: number, r: number) => {
    const k = knick(c, r), a = Math.min(Math.abs(u), k);
    return Math.sign(u) * (S(a, r) + (Math.abs(u) > k ? c * (Math.abs(u) - k) : 0));
  };
  const F = (u: number) => minInt(u, rho1, ra) - maxInt(u, rho0, ri);
  const knicke = [knick(rho1, ra), knick(rho0, ri)].filter((k) => k > 0).flatMap((k) => [k, -k]);
  let schnitt = 0, flaeche = 0;
  uz.forEach(([u0, z0], i) => {
    const [u1, z1] = uz[(i + 1) % uz.length];
    flaeche += (u0 * z1 - u1 * z0) / 2;
    const ts = [0, 1, ...knicke.map((k) => (k - u0) / (u1 - u0)).filter((x) => x > 0 && x < 1)].sort((a, b) => a - b);
    for (let s = 0; s + 1 < ts.length; s++)
      for (let j = 0; j < 8; j++) {
        const x = ts[s] + ((KNOTEN[j] + 1) / 2) * (ts[s + 1] - ts[s]);
        schnitt += 0.5 * (ts[s + 1] - ts[s]) * GEWICHTE[j] * F(u0 + x * (u1 - u0)) * (z1 - z0);
      }
  });
  return { schnitt: Math.abs(schnitt), prisma: Math.abs(flaeche) * laenge };
}
