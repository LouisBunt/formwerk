// Bohrung in Netzkörper: `koerper.bohrung` nimmt auch Netzkörper. Ort = Punkt auf dem Netz (Klick mit
// Netz-Treffer bzw. Fern „@x,y,z|<netz-id>“); die Normale wird über die koplanaren Dreiecke am Punkt gemittelt (nach
// Fläche gewichtet) – weicht ein Dreieck im halben Lochradius um mehr als 1° davon ab, ist die Fläche dort nicht eben.
// Größe, Typ, Zugaben, Senkung und Tropfen wie beim Körper (lochAufbau, Bestand); die Werkzeuge baut der Werkzeugbau
// als B-Rep, sie werden fein tesselliert und in EINEM Netz-Boolean (manifold, Weg von netz.boolean) abgezogen. Das
// Ergebnis bleibt ein Netzkörper (gleiche Id, Name, Platzierung). Die Merkmal-Bearbeitung gibt es bei Netzen nicht.

import type { Kontext } from "../befehle/rahmen.ts";
import type { Info, Netz, Vec3 } from "../kern2/protokoll.ts";
import { netzDienst } from "../netz/dienst.ts";
import { alsNetzObjekt, type NetzObjekt } from "../netz/objekte.ts";
import type { NetzDaten, NetzOperand } from "../netz/typen.ts";
import { lochSystem, starrInvers, systemAbbilden, werkzeuge } from "./bohrgeometrie.ts";
import type { BohrOrt, KoerperDaten } from "./bohrung-ort.ts";
import { anwenden, einheit, kreuz, laenge, mal, minus, plus, punkt, richtungAnwenden } from "./mathe.ts";
import type { Werkzeugbau } from "./werkzeugbau.ts";
import { tr } from "../sprache/sprache.ts";

const AUF_NETZ = 1e-3; // mm: der Punkt liegt auf einem Dreieck
const EBEN_GRAD = 1; // höchste Abweichung der Nachbardreiecke
const EINS = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

// Abstand Punkt–Dreieck (Ericson, Real-Time Collision Detection 5.1.5)
export function abstandDreieck(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const ab = minus(b, a), ac = minus(c, a), ap = minus(p, a);
  const d1 = punkt(ab, ap), d2 = punkt(ac, ap);
  if (d1 <= 0 && d2 <= 0) return laenge(ap);
  const bp = minus(p, b), d3 = punkt(ab, bp), d4 = punkt(ac, bp);
  if (d3 >= 0 && d4 <= d3) return laenge(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return laenge(minus(p, plus(a, mal(ab, d1 / (d1 - d3)))));
  const cp = minus(p, c), d5 = punkt(ab, cp), d6 = punkt(ac, cp);
  if (d6 >= 0 && d5 <= d6) return laenge(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return laenge(minus(p, plus(a, mal(ac, d2 / (d2 - d6)))));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return laenge(minus(p, plus(b, mal(minus(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))))));
  const n = 1 / (va + vb + vc);
  return laenge(minus(p, plus(a, plus(mal(ab, vb * n), mal(ac, vc * n)))));
}

// Normale am Punkt (lokal): flächengewichtetes Mittel der Dreiecke, auf denen p liegt; null daneben. `eben`: kein
// Dreieck im Umkreis r weicht um mehr als 1° ab
export function netzNormale(n: Pick<NetzDaten, "positionen" | "indizes">, p: Vec3, r: number): { normale: Vec3; eben: boolean } | null {
  const q = n.positionen, ix = n.indizes;
  const ecke = (i: number): Vec3 => [q[3 * i], q[3 * i + 1], q[3 * i + 2]];
  let summe: Vec3 = [0, 0, 0];
  const nah: Vec3[] = [];
  for (let t = 0; t + 2 < ix.length; t += 3) {
    const a = ecke(ix[t]), b = ecke(ix[t + 1]), c = ecke(ix[t + 2]);
    const kr = kreuz(minus(b, a), minus(c, a));
    if (laenge(kr) < 1e-12) continue;
    const d = abstandDreieck(p, a, b, c);
    if (d <= AUF_NETZ) summe = plus(summe, kr); // |kr| = 2·Fläche
    if (d <= r / 2) nah.push(einheit(kr));
  }
  if (laenge(summe) < 1e-12) return null;
  const normale = einheit(summe);
  const grenze = Math.cos((EBEN_GRAD * Math.PI) / 180);
  return { normale, eben: nah.every((m) => punkt(m, normale) >= grenze) };
}

// Bohr-Ort auf einem Netzkörper (Welt-Punkt) – oder der Grund, warum nicht
export function netzOrt(o: NetzObjekt, pWelt: Vec3, radius: number): Omit<BohrOrt, "kreise"> | { grund: string } {
  if (o.gesperrt) return { grund: tr`„${o.name}“ ist gesperrt – erst entsperren, dann bohren` };
  const inv = starrInvers(o.platzierung);
  if (!inv) return { grund: tr`„${o.name}“ ist ungleichmäßig skaliert – dort kann nicht gebohrt werden` };
  const pL = anwenden(inv, pWelt);
  const s = Math.hypot(inv[0], inv[1], inv[2]) || 1; // lokale Einheiten je mm
  const r = netzNormale(o.netz, pL, radius * s);
  if (!r) return { grund: tr`Daneben – der Punkt liegt nicht auf „${o.name}“` };
  if (!r.eben) return { grund: tr`Fläche am Punkt nicht eben – „${o.name}“ dort gekrümmt oder kantig` };
  const nW = einheit(richtungAnwenden(o.platzierung, r.normale));
  const welt = lochSystem(pWelt, nW);
  return { welt, sys: systemAbbilden(welt, inv), flaeche: 0 };
}

// Daten wie bei einem Körper (lokal): Netz und Hülle – der Strahltest für „durch“ und die Wandprüfung laufen darauf
export function netzKoerperDaten(o: NetzObjekt): KoerperDaten {
  const q = o.netz.positionen;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < q.length; i += 3) for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], q[i + a])), (max[a] = Math.max(max[a], q[i + a]));
  const netz: Netz = { positionen: q, normalen: new Float32Array(q.length), indizes: o.netz.indizes, flaechen: [{ tag: 0, start: 0, anzahl: o.netz.indizes.length }], kanten: [], fangpunkte: [], toleranz: AUF_NETZ };
  const info: Info = { art: "koerper", volumen: 0, flaeche: 0, min, max, gueltig: true, koerper: 1, flaechen: [], kanten: [] };
  return { info, netz };
}

// Alle Löcher in EINEM Netz-Boolean abziehen: Werkzeuge (B-Rep, lokal am Netz) fein tesselliert
export async function netzBohren(k: Kontext, wb: Werkzeugbau, o: NetzObjekt, loecher: readonly { segmente: Parameters<typeof werkzeuge>[0]; sys: Parameters<typeof werkzeuge>[1] }[]): Promise<NetzObjekt> {
  const ws = loecher.flatMap((l) => werkzeuge(l.segmente, l.sys));
  const s = wb.sitzung();
  try {
    const hs = await Promise.all(ws.map((w) => s.werkzeug(w)));
    const operanden: NetzOperand[] = [{ netz: { positionen: o.netz.positionen, indizes: o.netz.indizes }, matrix: [...EINS] }];
    for (const h of hs) {
      const t = await k.kern.anfrage("tessellieren", { handle: h, qualitaet: "fein" }, { signal: k.signal });
      operanden.push({ netz: { positionen: t.positionen, indizes: t.indizes }, matrix: [...EINS] });
    }
    const r = await netzDienst().anfrage("boolean", { art: "abziehen", operanden, koerper: [false, ...hs.map(() => true)] }, { signal: k.signal });
    return alsNetzObjekt(o, r.netz);
  } finally {
    s.abgeben();
  }
}
