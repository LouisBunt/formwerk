// Abstand „innen = 0“ (1.1, Rest aus F11 K1): Der Kern misst mit BRepExtrema_DistShapeShape. Das erkennt nur dann, dass
// ein Punkt, eine Region oder ein Körper INNEN in einem Körper liegt (Abstand 0), wenn dieser Körper als Solid oben
// steht. Die Ergebnisse von boolean, rundung, fase und flaechenVersetzen (Push/Pull) sind aber in BEIDEN Kernen ein
// Compound mit einem Solid darin – dann misst der Kern zur nächsten Randfläche (Punkt mitten in einer 6 mm dicken Platte:
// 3 statt 0). Gefunden 08.11. mit `schreiben` (brep-text: oberste Form „Co“ statt „So“); Quader, hochziehen ohne Boolean,
// einbacken und schale liefern ein Solid und messen richtig. Früher hieß es „fwkern misst falsch“ – WASM tut dasselbe.
//
// Umgehung hier, ohne Kernänderung. Liefert der Kern einen Abstand d > 0, schneidet das andere Ziel den Rand des Körpers
// nicht – es liegt ganz innen oder ganz außen:
// - zwei ganze Körper: ein Schnitt-Boolean a ∩ b, einmal für beide Richtungen (er ist symmetrisch), nur wenn die Hüllen
//   sich überlappen; Volumen > 0 = einer liegt im anderen, Abstand 0;
// - alles andere (Punkt, Fläche oder Kante eines Körpers, Region, Kurve): EIN Punkt des Ziels genügt – der, den der Kern
//   als nächsten zum Rand meldete (pa bzw. pb). Liegt er in der Hülle, entscheidet ein Würfelchen (Kante höchstens
//   INNEN_PROBE.punkt und höchstens d, damit es den Rand nicht erreicht) im Schnitt mit dem Körper. So misst eine Fläche
//   im Compound 0 wie im Solid (Review: vorher 6, nur Punkte und Körper waren umgangen).
// Die Kern-Info (Art, Volumen, Hülle) holt sich die Messung je Handle höchstens einmal – kennt der Aufrufer sie schon
// (Fern: Info und Welt-Hülle des Objekts liegen im Zwischenspeicher), gibt er sie mit (`koerper`), dann gar nicht.
// Plan für den Kern (C++/WASM gemeinsam, nicht hier): in `messen` Compounds aus genau Solids auspacken bzw. die Ziele mit
// BRepClass3d_SolidClassifier je Solid prüfen – dann entfällt diese Datei.

import type { Handle, Info, KernV2, MessZiel, Vec3 } from "../kern2/protokoll.ts";
import { mal, plus } from "./mathe.ts";
import { sicherFreigeben } from "./werkzeugbau.ts";

export const INNEN_PROBE = { punkt: 0.002 } as const; // mm, Kante des Würfelchens höchstens
export interface Abstand {
  abstand: number;
  pa: Vec3;
  pb: Vec3;
  innen?: true; // der Kern maß den Rand, das Ziel liegt aber im Körper
}
// Was die Messung von einem ganzen Ziel wissen muss (Hülle in der Lage des Handles, also Welt bei eingebackenen Kopien)
export type KoerperKenntnis = Pick<Info, "art" | "volumen" | "min" | "max">;
export interface InnenOptionen {
  signal?: AbortSignal;
  koerper?: { a?: KoerperKenntnis; b?: KoerperKenntnis }; // schon bekannt (spart die Kern-Info)
}
type Huelle = { min: Vec3; max: Vec3 };

const innerhalb = (p: Vec3, b: Huelle, t = 1e-6) => [0, 1, 2].every((i) => p[i] >= b.min[i] - t && p[i] <= b.max[i] + t);
const ueberlappt = (a: Huelle, b: Huelle, t = 1e-6) => [0, 1, 2].every((i) => a.min[i] <= b.max[i] + t && b.min[i] <= a.max[i] + t);
const ganz = (z: MessZiel): z is { handle: Handle } => !("punkt" in z) && z.tag === undefined;

// Volumen eines Schnitt-Booleans (Körper ∩ Werkzeug); Zwischenstände merkt `eigen` zum Freigeben
async function schnittVolumen(kern: KernV2, koerper: Handle, werkzeug: Handle, o: InnenOptionen, eigen: Handle[]): Promise<{ volumen: number; mitte?: Vec3 }> {
  const r = await kern.anfrage("boolean", { art: "schneiden", ziel: koerper, werkzeuge: [werkzeug] }, { signal: o.signal }).catch(() => null);
  if (!r) return { volumen: 0 };
  eigen.push(r.koerper);
  const i = await kern.anfrage("info", { handle: r.koerper }, { signal: o.signal });
  return { volumen: i.volumen, mitte: mal(plus(i.min, i.max), 0.5) };
}

// messen wie der Kern, dazu „innen = 0“ für Körper, die als Compound vorliegen (siehe oben)
export async function abstandMitInnen(kern: KernV2, a: MessZiel, b: MessZiel, o: InnenOptionen = {}): Promise<Abstand> {
  const m = await kern.anfrage("messen", { a, b }, { signal: o.signal });
  if (!(m.abstand > 1e-6)) return m;
  const eigen: Handle[] = [];
  const infos = new Map<Handle, Promise<KoerperKenntnis>>();
  const kenntnis = async (z: MessZiel, bekannt?: KoerperKenntnis): Promise<KoerperKenntnis | null> => {
    if (!ganz(z)) return null;
    let p = infos.get(z.handle);
    if (!p) infos.set(z.handle, (p = bekannt ? Promise.resolve(bekannt) : kern.anfrage("info", { handle: z.handle }, { signal: o.signal })));
    const i = await p;
    return i.art === "koerper" && i.volumen > 0 ? i : null;
  };
  try {
    const ka = await kenntnis(a, o.koerper?.a), kb = await kenntnis(b, o.koerper?.b);
    // zwei Körper: a ∩ b (symmetrisch – ein Boolean für beide Richtungen), nur bei überlappenden Hüllen
    if (ka && kb && ganz(a) && ganz(b)) {
      if (!ueberlappt(ka, kb)) return m;
      const v = await schnittVolumen(kern, a.handle, b.handle, o, eigen);
      return v.volumen > 1e-9 && v.mitte ? { abstand: 0, pa: v.mitte, pb: v.mitte, innen: true } : m;
    }
    // sonst: der nächste Punkt des anderen Ziels zum Rand des Körpers – innen oder außen?
    for (const [k, p] of [[a, m.pb], [b, m.pa]] as const) {
      const kk = await kenntnis(k, k === a ? o.koerper?.a : o.koerper?.b);
      if (!kk || !ganz(k) || !innerhalb(p, kk)) continue;
      const s = Math.min(INNEN_PROBE.punkt, m.abstand);
      const probe = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [p[0] - s / 2, p[1] - s / 2, p[2] - s / 2], groesse: [s, s, s] } }, { signal: o.signal })).koerper;
      eigen.push(probe);
      if ((await schnittVolumen(kern, k.handle, probe, o, eigen)).volumen > 0) return { abstand: 0, pa: p, pb: p, innen: true };
    }
    return m;
  } finally {
    // Proben gehören nur dieser Messung (nie übernommen); ohne Lebend-Quelle (Tests) räumt aufraeumen sie später ab
    if (eigen.length) await sicherFreigeben(kern, eigen).catch(() => {});
  }
}
