// Typen zu loft-oc.js (Loft durch Querschnitte über OpenCascade-WASM; Zwilling von native/src/fwkern/loft.cpp)
import type { LoftQuerschnitt } from "../protokoll.ts";
export interface LoftOptionen { solid?: boolean; ruled?: boolean; glatt?: boolean; approxTol?: number | null }
export interface LoftErgebnisOC {
  shape: unknown;
  gueltig: boolean;
  brepGueltig: boolean;
  plausibel: boolean;
  volumen: number | null;
  volumenReferenz: number | null;
  flaeche: number;
  hinweise: string[];
}
export class LoftFehler extends Error {}
export function loft(oc: unknown, querschnitte: LoftQuerschnitt[], optionen?: LoftOptionen): Promise<LoftErgebnisOC>;
export default loft;
