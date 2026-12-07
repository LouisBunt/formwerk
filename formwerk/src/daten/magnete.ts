// Herstellerdaten Webcraft/supermagnete (Stand 25.10.2026).
// Haftkräfte gelten axial auf Stahl ohne Spalt; durch Kunststoff deutlich geringer.

import { tr } from "../api/sprache.ts";
export interface Magnet { id: string; name: string; d: number; h: number; toleranz: number; guete: string; haftkraftN?: number; maxTemp: number; quelle: string; ungeprueft?: boolean }
const quelle = (mass: string, id: string) => `https://www.supermagnete.de/scheibenmagnete-neodym/scheibenmagnet-${mass}_${id}`;
export const MAGNETE: Readonly<Record<string, Readonly<Magnet>>> = Object.freeze({
  "6x2": Object.freeze({ id: "6x2", name: "6×2 · N45", d: 6, h: 2, toleranz: .1, guete: "N45", haftkraftN: 7.26, maxTemp: 80, quelle: quelle("6mm-2mm", "S-06-02-N") }),
  "8x3": Object.freeze({ id: "8x3", name: "8×3 · N45", d: 8, h: 3, toleranz: .1, guete: "N45", haftkraftN: 14.7, maxTemp: 80, quelle: quelle("8mm-3mm", "S-08-03-N") }),
  "10x3": Object.freeze({ id: "10x3", name: "10×3 · N52", d: 10, h: 3, toleranz: .1, guete: "N52", haftkraftN: 22.6, maxTemp: 65, quelle: quelle("10mm-3mm", "S-10-03-N52N") }),
  "10x3-n42": Object.freeze({ id: "10x3-n42", name: "10×3 · N42 (80 °C)", d: 10, h: 3, toleranz: .1, guete: "N42", haftkraftN: 17.7, maxTemp: 80, quelle: quelle("10mm-3mm", "S-10-03-N") }),
  // weitere Nennmaße, ohne bestätigte Güte/Kraft/Temperatur des konkreten Kaufs.
  ...Object.fromEntries([[4,2],[5,2],[6,3],[8,2],[10,2],[10,5],[12,3],[15,3],[20,3]].map(([d,h]) => {
    const id = `${d}x${h}`;
    return [id, Object.freeze({ id, name: tr`${d}×${h} · ungeprüft`, d, h, toleranz: .1, guete: tr("N42/N45 angenommen"), maxTemp: 80, quelle: tr("Nennmaß; Güte, Toleranz und Temperatur beim Kauf prüfen"), ungeprueft: true })];
  })),
});
export const MAGNET_IDS = Object.freeze(Object.keys(MAGNETE));
export function eigenerMagnet(d: number, h: number): Magnet {
  if (!Number.isFinite(d) || d < 2 || d > 30 || !Number.isFinite(h) || h < 1 || h > 10) throw new Error(tr("Eigener Magnet: Ø 2…30, Höhe 1…10 mm"));
  return { id: "eigen", name: tr`${d}×${h} · ungeprüft`, d, h, toleranz: .1, guete: "unbekannt", maxTemp: 80, quelle: tr("Nutzereingabe; Maße, Toleranz und Temperatur vor Verwendung prüfen"), ungeprueft: true };
}
