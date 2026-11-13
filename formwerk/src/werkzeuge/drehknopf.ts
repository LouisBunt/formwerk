// F03 Drehknopf-Fabrik – Bauen im Kern (Endfassung §4.2; Plan „Ideen 1–10“ §4.4 W3-6). Rein geplant wird in
// knopfplan.ts; hier entstehen daraus Körper. Knopfkoordinaten: Z = Knopfachse, z = 0 Unterseite (Welleneintritt),
// Zeiger nach +X. Die Lage (Kopf unten) wird als Drehung (x, −y, H − z) eingebacken – keine Spiegelung (§4).
//
// Knopf: Hülle = drehen(Kontur) · Bohrwerkzeug = drehen(Bohrprofil) − Schlüsselprisma (EIN Werkzeug, im Cache) ·
// n Rillen = drehen(Rillenprofil) an (c, 0) + Kreismuster mit Phase · Zeiger = Quader → EIN boolean abziehen.
// Alle Werkzeuge kommen aus dem Teil-Cache des Laufs (G5), gleiche Werkzeuge kosten keinen Kernaufruf; neue Handles
// meldet `belegen` (Eigentumsregel §1.3 Nr. 15 – Zwischenstände gibt der Rahmen frei, nie ein direkter K0-Aufruf).

import type { Handle, KernV2, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import type { DrehProfil } from "./drehprofil.ts";
import type { KnopfPlan, KnopfWerkzeug } from "./knopfplan.ts";
import { drehung, EINS, matMal, verschiebung } from "./mathe.ts";
import { musterBauen } from "./muster.ts";
import type { BauHilfe, Gebaut, TeilCache } from "./werkzeugbau.ts";

export interface KnopfBau {
  signal?: AbortSignal;
  cache: TeilCache;
  belegen(h: Handle): void; // jedes neue Handle außerhalb des Caches (Ergebnis und Zwischenstände)
  zeiten?: { boolean?: number }; // ms des Haupt-Booleans (Leistungsbudget, Tests)
  stoppuhr?: () => () => number; // misst zeiten.boolean (Tests: wirksame Dauer aus Wand- und CPU-Zeit); Vorgabe Wandzeit
}
const wandUhr = () => {
  const t0 = performance.now();
  return () => performance.now() - t0;
};

const Z: Vec3 = [0, 0, 1];
const runden = (m: Matrix4) => m.map((x) => (Math.abs(x) < 1e-15 ? 0 : x));

// Prisma aus einem (x, z)-Profil: Ebene y = −halb, längs +y über 2·halb, dann um Z auf `winkel` Grad gedreht
function prismaPunkte(p: DrehProfil, halb: number, winkel: number): { punkte: Vec3[]; richtung: Vec3 } {
  const m = drehung(Z, winkel);
  const an = (x: number, y: number, z: number): Vec3 => [m[0] * x + m[4] * y, m[1] * x + m[5] * y, z];
  const punkte = [p.start, ...p.segmente.map((s) => s.nach)];
  if (Math.hypot(punkte[0][0] - punkte.at(-1)![0], punkte[0][1] - punkte.at(-1)![1]) < 1e-9) punkte.pop();
  return { punkte: punkte.map(([x, z]) => an(x, -halb, z)), richtung: an(0, 1, 0) };
}

async function prismaBauen(kern: KernV2, punkte: Vec3[], richtung: Vec3, hoehe: number, h: BauHilfe): Promise<Gebaut> {
  const opt = { signal: h.signal };
  const kurve = (await kern.anfrage("kurve", { def: { art: "polylinie", punkte, geschlossen: true } }, opt)).kurve;
  h.belegen?.(kurve);
  const koerper = (await kern.anfrage("hochziehen", { profil: kurve, hoehe, richtung }, opt)).koerper;
  h.belegen?.(koerper);
  return { handle: koerper, zwischen: [kurve] };
}

// Bohrwerkzeug: Drehkörper des Bohrprofils, mit D-Fläche minus Schlüsselprisma – EIN Handle im Cache
export async function bohrwerkzeugBauen(kern: KernV2, w: Extract<KnopfWerkzeug, { art: "bohrung" }>, o: Pick<KnopfBau, "signal" | "cache">): Promise<Handle> {
  const dreh = await o.cache.werkzeug({ art: "drehprofil", profil: w.profil });
  const s = w.schluessel;
  if (!s) return dreh;
  return o.cache.teil(`knopf-bohrung|${JSON.stringify(w)}`, async (h) => {
    const p = prismaPunkte(s.profil, s.halbBreite, s.winkel);
    const prisma = await o.cache.teil(`knopf-schluessel|${JSON.stringify(p)}`, (hp) => prismaBauen(kern, p.punkte, p.richtung, 2 * s.halbBreite, { ...hp, signal: o.signal }));
    const r = await kern.anfrage("boolean", { art: "abziehen", ziel: dreh, werkzeuge: [prisma] }, { signal: o.signal });
    h.belegen?.(r.koerper);
    return r.koerper;
  });
}

// Rillenwerkzeuge: ein Drehkörper auf der Achse, je Rille eine Kopie an (c, 0) um `winkel` gedreht
async function rillenBauen(kern: KernV2, rillen: Extract<KnopfWerkzeug, { art: "rille" }>[], o: KnopfBau): Promise<Handle[]> {
  if (!rillen.length) return [];
  const basis = await o.cache.werkzeug({ art: "drehprofil", profil: rillen[0].profil });
  const matrizen = rillen.map((r) => runden(matMal(drehung(Z, r.winkel), verschiebung([r.mitte, 0, 0]))));
  return musterBauen(kern, basis, matrizen, { cache: o.cache, signal: o.signal });
}

const quader = (cache: TeilCache, min: Vec3, max: Vec3) => cache.werkzeug({ art: "quader", ecke: min, groesse: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] });

// Lage einbacken (Kopf unten: (x, −y, H − z)); Fuß unten bleibt das Handle selbst
async function lageEinbacken(kern: KernV2, handle: Handle, m: Matrix4, o: Pick<KnopfBau, "signal" | "belegen">): Promise<Handle> {
  if (m.every((x, i) => x === EINS[i])) return handle;
  const r = (await kern.anfrage("einbacken", { handle, matrix: m }, { signal: o.signal })).handle;
  o.belegen(r);
  return r;
}

// Der Knopf in Drucklage (z_min = 0, Achse durch den Ursprung). Wirft bei ungültigem Plan (der Rahmen ruft das nie).
export async function knopfBauen(kern: KernV2, plan: KnopfPlan, o: KnopfBau): Promise<Handle> {
  if (!plan.gueltig) throw new Error(`Drehknopf: ${plan.fehler.map((f) => f.text).join(" · ")}`);
  const huelle = await o.cache.werkzeug({ art: "drehprofil", profil: plan.kontur });
  const werkzeuge: Handle[] = [];
  for (const w of plan.werkzeuge) if (w.art === "bohrung") werkzeuge.push(await bohrwerkzeugBauen(kern, w, o));
  werkzeuge.push(...(await rillenBauen(kern, plan.werkzeuge.filter((w): w is Extract<KnopfWerkzeug, { art: "rille" }> => w.art === "rille"), o)));
  for (const w of plan.werkzeuge) if (w.art === "zeiger") werkzeuge.push(await quader(o.cache, w.min, w.max));
  const uhr = (o.stoppuhr ?? wandUhr)();
  const r = await kern.anfrage("boolean", { art: "abziehen", ziel: huelle, werkzeuge: [...new Set(werkzeuge)] }, { signal: o.signal });
  if (o.zeiten) o.zeiten.boolean = uhr();
  o.belegen(r.koerper);
  return lageEinbacken(kern, r.koerper, plan.M_lage, o);
}
