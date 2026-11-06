import type { KernV2, KurvenDef, Handle } from "../../kern2/protokoll.ts";
import type { BauOptionen, BauErgebnis } from "../typen.ts";
import { drehprofilBauen } from "../../werkzeuge/drehprofil.ts";
import { EINS } from "../../werkzeuge/mathe.ts";
import type { VasePlan } from "../../vase/profil.ts";

export async function vaseBauen(kern: KernV2, p: VasePlan, o: Pick<BauOptionen, "belegen" | "signal">): Promise<BauErgebnis> {
  let handle: Handle;
  if (p.gerade) handle = (await drehprofilBauen(kern, p.drehprofil, o)).handle;
  else {
    const h = p.parameter.hoehe, r0 = p.aussen[0][0], r1 = p.aussen.at(-1)![0];
    const defs: KurvenDef[] = [
      { art: "linie", a: [0, 0, 0], b: [r0, 0, 0] },
      { art: "spline", punkte: p.aussen.map(([r, z]) => [r, 0, z]) },
      { art: "linie", a: [r1, 0, h], b: [0, 0, h] },
      { art: "linie", a: [0, 0, h], b: [0, 0, 0] },
    ];
    const kurven: Handle[] = [];
    for (const def of defs) {
      const k = (await kern.anfrage("kurve", { def }, { signal: o.signal })).kurve;
      o.belegen(k); kurven.push(k);
    }
    const regionen = (await kern.anfrage("regionen", { ebene: { ursprung: [0, 0, 0], normale: [0, -1, 0], xRichtung: [1, 0, 0] }, kurven }, { signal: o.signal })).regionen;
    for (const r of regionen) o.belegen(r);
    if (regionen.length !== 1) throw new Error(`Vasenprofil ergab ${regionen.length} Bereiche statt einem`);
    handle = (await kern.anfrage("drehen", { profil: regionen[0], achse: { punkt: [0, 0, 0], richtung: [0, 0, 1] } }, { signal: o.signal })).koerper;
    o.belegen(handle);
  }
  const info = await kern.anfrage("info", { handle }, { signal: o.signal });
  if (!info.gueltig || info.koerper !== 1 || !(info.volumen > 0)) throw new Error("Vasenprofil erzeugt keinen gültigen geschlossenen Körper");
  return { teile: [{ rolle: "vase", name: "Vase", handle, anordnung: [...EINS], druckOben: [0, 0, 1], druckbar: true }], info: [], hinweise: ["Vollkörper: im Slicer Spiralvase aktivieren; Boden und offene Oberseite dort einstellen"] };
}
