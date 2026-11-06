// Kern-Info je Handle: Shapes sind unveränderlich und Handle-Nummern kommen nie zweimal vor – die Info je Handle gilt
// für immer. Ein Zwischenspeicher für Fern (objekt.info, teile.suchen), Import, Fang (exakte Kanten, F11 A1) und
// Konstruktionsebenen (F11 A2: Ableiten ohne Kern, sobald die Info einmal da ist – infoFertig).

import type { Handle, Info, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { k } from "./zustand.ts";

const INFOS_MAX = 256;
const infos = new Map<Handle, Promise<Info>>();
const fertig = new Map<Handle, Info>();

export function infoVon(h: Handle): Promise<Info> {
  let p = infos.get(h);
  if (!p) {
    const neu = k().anfrage("info", { handle: h });
    p = neu;
    infos.set(h, neu);
    neu.then(
      (i) => infos.get(h) === neu && fertig.set(h, i),
      () => infos.delete(h),
    );
    if (infos.size > INFOS_MAX) {
      const alt = infos.keys().next().value!;
      infos.delete(alt);
      fertig.delete(alt);
    }
  }
  return p;
}

// Schon da? (synchron, z. B. im Nachführen der Ebenen beim Übernehmen eines Schritts)
export const infoFertig = (h: Handle): Info | undefined => fertig.get(h);

// Welt-Hülle eines gedrehten Körpers (F13 A5, Maß-Etiketten): die Ecken der lokalen Hülle zu drehen überschätzt runde
// Körper – eingebacken gemessen, das eingebackene Shape gleich wieder frei. Je Handle und Platzierung zwischengespeichert.
const huellen = new Map<string, Promise<{ min: Vec3; max: Vec3 }>>();
const huellenFertig = new Map<string, { min: Vec3; max: Vec3 }>();
const huellenSchluessel = (h: Handle, m: Matrix4) => `${h}|${m.join(",")}`;
export function weltHuelleVon(h: Handle, m: Matrix4): Promise<{ min: Vec3; max: Vec3 }> {
  const s = huellenSchluessel(h, m);
  let p = huellen.get(s);
  if (!p) {
    const neu = (async () => {
      const b = (await k().anfrage("einbacken", { handle: h, matrix: m })).handle;
      try {
        const i = await k().anfrage("info", { handle: b });
        return { min: i.min, max: i.max };
      } finally {
        void k().anfrage("freigeben", { handles: [b] }).catch(() => {});
      }
    })();
    p = neu;
    huellen.set(s, neu);
    neu.then(
      (x) => huellen.get(s) === neu && huellenFertig.set(s, x),
      () => huellen.delete(s),
    );
    if (huellen.size > INFOS_MAX) {
      const alt = huellen.keys().next().value!;
      huellen.delete(alt);
      huellenFertig.delete(alt);
    }
  }
  return p;
}
export const weltHuelleFertig = (h: Handle, m: Matrix4) => huellenFertig.get(huellenSchluessel(h, m));
