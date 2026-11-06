// VA v1: glattes Rotationsprofil als Funktion r(z). Streng wachsende Höhen und
// formtreue kubische Hermite-Stücke verhindern Schleifen und negative Radien.
// Der Vollkörper wird erst im Slicer durch „Spiralvase“ zur dünnen Vase.
import { z } from "zod";
import type { DrehProfil, P2 } from "../werkzeuge/drehprofil.ts";

export const VaseSchema = z.object({
  fuss: z.number().min(.15).max(1), bauch: z.number().min(.15).max(1),
  hals: z.number().min(.15).max(1), lippe: z.number().min(.15).max(1),
  hoehe: z.number().min(1).max(500), durchmesser: z.number().min(1).max(500),
});
export type VaseParameter = z.infer<typeof VaseSchema>;
export const VASE_VORGABEN: Readonly<VaseParameter> = Object.freeze({ fuss: .7, bauch: 1, hals: .4, lippe: .55, hoehe: 150, durchmesser: 80 });
// Die vier Regler beschreiben Radien an festen relativen Höhen; Ø ist der
// Bezugsdurchmesser. Alle Regler auf 1 ergeben einen Zylinder mit genau diesem Ø.
export const VASE_HOEHEN = [0, .42, .82, 1] as const;
export interface VaseStueck { z: number; hoehe: number; koeffizienten: [number, number, number, number] }
export interface VasePlan {
  parameter: VaseParameter;
  stuetzpunkte: P2[];
  stuecke: VaseStueck[];
  aussen: P2[];
  gerade: boolean;
  // Exakte Geradenfälle benutzen G5, die geformte Außenkante wird als Spline gebaut.
  drehprofil: DrehProfil;
  volumen: number;
}

// PCHIP: harmonisches Mittel innerer Sekanten, einseitige begrenzte Endsteigung.
// Eine lokale Extremstelle bekommt die Ableitung 0; kein Überschwingen über die
// Radien der beiden Stützpunkte eines Stücks (auch bei extremen Reglerwerten).
function steigungen(p: P2[]): number[] {
  const h = p.slice(1).map((v, i) => v[1] - p[i][1]);
  const s = p.slice(1).map((v, i) => (v[0] - p[i][0]) / h[i]);
  const rand = (a: number, b: number, ha: number, hb: number) => {
    const m = ((2 * ha + hb) * a - ha * b) / (ha + hb);
    return Math.sign(m) !== Math.sign(a) ? 0 : Math.sign(a) !== Math.sign(b) && Math.abs(m) > Math.abs(3 * a) ? 3 * a : m;
  };
  return [rand(s[0], s[1], h[0], h[1]), ...s.slice(1).map((b, i) => {
    const a = s[i];
    if (a * b <= 0) return 0;
    const w1 = 2 * h[i + 1] + h[i], w2 = h[i + 1] + 2 * h[i];
    return (w1 + w2) / (w1 / a + w2 / b);
  }), rand(s.at(-1)!, s.at(-2)!, h.at(-1)!, h.at(-2)!)];
}
const wert = (s: VaseStueck, t: number) => {
  const [a, b, c, d] = s.koeffizienten;
  return ((d * t + c) * t + b) * t + a;
};
export function vaseRadius(plan: Pick<VasePlan, "parameter" | "stuecke">, z: number): number {
  if (!Number.isFinite(z) || z < 0 || z > plan.parameter.hoehe) throw new Error("Vasenhöhe außerhalb des Profils");
  const s = plan.stuecke.find(s => z <= s.z + s.hoehe) ?? plan.stuecke.at(-1)!;
  return wert(s, (z - s.z) / s.hoehe);
}
export function vaseSteigung(plan: VasePlan, z: number): number {
  if (!Number.isFinite(z) || z < 0 || z > plan.parameter.hoehe) throw new Error("Vasenhöhe außerhalb des Profils");
  const s = plan.stuecke.find(s => z <= s.z + s.hoehe) ?? plan.stuecke.at(-1)!;
  const t = (z - s.z) / s.hoehe, [, b, c, d] = s.koeffizienten;
  return (b + 2 * c * t + 3 * d * t * t) / s.hoehe;
}

export function vaseProfil(eingabe: Partial<VaseParameter> = {}): VasePlan {
  const p = VaseSchema.parse({ ...VASE_VORGABEN, ...eingabe });
  const radien = [p.fuss, p.bauch, p.hals, p.lippe].map(x => x * p.durchmesser / 2);
  const stuetzpunkte: P2[] = radien.map((r, i) => [r, VASE_HOEHEN[i] * p.hoehe]);
  const m = steigungen(stuetzpunkte);
  const stuecke: VaseStueck[] = stuetzpunkte.slice(1).map(([r1, z1], i) => {
    const [r0, z0] = stuetzpunkte[i], h = z1 - z0, delta = r1 - r0;
    return { z: z0, hoehe: h, koeffizienten: [r0, h * m[i], 3 * delta - h * (2 * m[i] + m[i + 1]), -2 * delta + h * (m[i] + m[i + 1])] };
  });
  const gerade = stuetzpunkte.every(([r, z]) => Math.abs(r - (radien[0] + (radien[3] - radien[0]) * z / p.hoehe)) < 1e-10);
  // Gleichmäßige Höhen vermeiden entartete Punkte. Der CAD-Spline interpoliert
  // die formtreue Kurve; die Diskretisierung 1/48 ist von der Anzeige unabhängig.
  const teilplan = { parameter: p, stuecke };
  const aussen: P2[] = gerade ? [stuetzpunkte[0], stuetzpunkte[3]] : Array.from({ length: 49 }, (_, i) => {
    const z = p.hoehe * i / 48;
    return [vaseRadius(teilplan, z), z];
  });
  const drehprofil: DrehProfil = { start: [0, 0], segmente: [
    { art: "linie", nach: aussen[0] }, ...aussen.slice(1).map(nach => ({ art: "linie" as const, nach })),
    { art: "linie", nach: [0, p.hoehe] }, { art: "linie", nach: [0, 0] },
  ] };
  // ∫πr(z)²dz analytisch: das Quadrat eines Kubikpolynoms hat Grad 6.
  const volumen = Math.PI * stuecke.reduce((sum, s) => {
    let integral = 0;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) integral += s.koeffizienten[i] * s.koeffizienten[j] / (i + j + 1);
    return sum + s.hoehe * integral;
  }, 0);
  return { parameter: p, stuetzpunkte, stuecke, aussen, gerade, drehprofil, volumen };
}
