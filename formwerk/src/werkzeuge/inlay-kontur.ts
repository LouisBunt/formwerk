// F8 Regionskontur: Linien und Kreisbögen aus exakten Kern-Kanten, sonst Exportnetz.
import type { Ebene, Handle, KernV2, Vec3 } from "../kern2/protokoll.ts";
import { ausRingen, bogen3, kreis, teil, vereinigen, type Kontur2D, type P2, type Ring } from "../geometrie/kontur2d.ts";
import { aufEbene } from "./mathe.ts";

export async function regionKontur(kern: KernV2, handle: Handle, ebene: Ebene, transform: (p: Vec3) => Vec3 = (p) => p, signal?: AbortSignal): Promise<Kontur2D> {
  const info = await kern.anfrage("info", { handle }, { signal });
  const proj = (p: Vec3): P2 => aufEbene(ebene, transform(p));
  const nahe = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-6;
  if (info.kanten.length && info.kanten.every((k) => k.typ === "linie" || (k.typ === "kreis" && k.kreis))) {
    const geschlossen: Ring[] = [], offen: Ring[] = [];
    for (const k of info.kanten) {
      const a = proj(k.a), b = proj(k.b);
      if (k.typ === "linie") { if (!nahe(a, b)) offen.push([a, b]); continue; }
      const m = proj(k.kreis!.mitte), radius = Math.hypot(a[0] - m[0], a[1] - m[1]);
      if (nahe(a, b)) geschlossen.push(kreis(m, radius, { toleranz: 0.00001 }));
      else offen.push(bogen3(a, proj(k.mitte), b, { toleranz: 0.00001 }));
    }
    let gueltig = true;
    while (offen.length) {
      const ring = offen.shift()!;
      while (!nahe(ring[0], ring[ring.length - 1])) {
        const ende = ring[ring.length - 1];
        const i = offen.findIndex((s) => nahe(ende, s[0]) || nahe(ende, s[s.length - 1]));
        if (i < 0) { gueltig = false; break; }
        const s = offen.splice(i, 1)[0];
        if (!nahe(ende, s[0])) s.reverse();
        ring.push(...s.slice(1));
      }
      if (!gueltig) break;
      ring.pop();
      if (ring.length >= 3) geschlossen.push(ring);
    }
    if (gueltig && geschlossen.length) return ausRingen(geschlossen, "evenodd");
  }
  // Freiformkanten oder nicht verkettenbare Ränder: exakt dieselbe Flächenzuordnung aus dem Exportnetz.
  const netz = await kern.anfrage("tessellieren", { handle, qualitaet: "export" }, { signal });
  const dreiecke: Kontur2D[] = [];
  for (let i = 0; i < netz.indizes.length; i += 3) {
    const ps = [0, 1, 2].map((j) => { const k = netz.indizes[i + j] * 3; return proj([netz.positionen[k], netz.positionen[k + 1], netz.positionen[k + 2]]); });
    dreiecke.push(teil(ps));
  }
  return vereinigen(...dreiecke);
}
