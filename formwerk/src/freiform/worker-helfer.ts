// Worker-Einstiegspunkte für rechenintensive Freiform-Operationen (SubD ab Stufe 3, Remesh, Vereinfachen, Boolesch).
// Wird von src/netz/logik.ts im WebWorker (und in Node direkt) aufgerufen.

import type { ManifoldModul } from "../netz/manifold.ts";
import { netzBoolean } from "../netz/manifold.ts";
import type { BooleanNetzArt, NetzDaten, NetzOperand } from "../netz/typen.ts";
import { neuVernetzen, vereinfachen } from "./remesh.ts";
import { kaefigZuSubdNetz } from "./subd.ts";
import type { KontrollKaefig, SubdStufe } from "./typen.ts";

export function workerFreiformSubd(kaefig: KontrollKaefig, stufe: SubdStufe): NetzDaten {
  return kaefigZuSubdNetz(kaefig, stufe);
}

export function workerFreiformNeuVernetzen(
  netz: NetzDaten,
  zielKantenLaengeMm: number,
  iterationen = 4,
): NetzDaten {
  return neuVernetzen(netz, { zielKantenLaengeMm, iterationen });
}

export function workerFreiformVereinfachen(
  netz: NetzDaten,
  zielDreiecke?: number,
  faktor = 0.5,
): NetzDaten {
  return vereinfachen(netz, { zielDreiecke, faktor });
}

export function workerFreiformBoolesch(
  modul: ManifoldModul,
  art: BooleanNetzArt,
  operanden: NetzOperand[],
  koerper?: boolean[],
): NetzDaten {
  return netzBoolean(modul, art, operanden, koerper);
}
