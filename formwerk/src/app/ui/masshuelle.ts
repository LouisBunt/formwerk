// Welt-Hülle für die Maß-Etiketten (Masse.tsx) und die Pins (Gefuehrt.tsx) – Schluss-Review 1.1: ohne volle Kern-Infos
// und ohne Kreislauf. Bis dahin fragte jedes gewählte gedrehte Teil seine eingebackene Hülle (einbacken + info +
// freigeben) und die Etiketten warteten auf das erste fehlende: nach dem Import einer Baugruppe (alles gewählt) mit mehr
// als 256 gedrehten Teilen verdrängte jedes neue ein früheres im Speicher, der Kern rechnete ohne Ende und die Etiketten
// kamen nie. Jetzt:
// - Je Teil die lokale Hülle aus dem Hüllen-Speicher (infos.ts: aus der Info genau, aus dem Anzeige-Netz bis auf seine
//   Toleranz) – achsparallel mit genauer lokaler Hülle ist die Welt-Hülle damit fertig, sonst eine Obergrenze.
// - gemeinsameHuelle (werkzeuge/masse.ts) sagt, welche Teile genau gebraucht werden (die am Rand); nur sie fragen den
//   Kern, alle auf einmal, neu gezeichnet wird einmal, wenn sie da sind (und nur, wenn eine Antwort kam).
// - Bräuchte eine Auswahl mehr genaue gedrehte Hüllen als die Hälfte des Speichers (WELTHUELLEN_MAX), gibt es keine
//   Etiketten statt eines Kreislaufs.

import type { Handle, Vec3 } from "../../kern2/protokoll.ts";
import type { SzObjekt } from "../../szene/szene.ts";
import { anwenden } from "../../werkzeuge/mathe.ts";
import { eckenTreu, gemeinsameHuelle, type Huelle, type HuellTeil, weltHuelle } from "../../werkzeuge/masse.ts";
import { infoVon, lokaleHuelleFertig, WELTHUELLEN_MAX, weltHuelleFertig, weltHuelleVon } from "../infos.ts";

export type MassTeil = Extract<SzObjekt, { art: "koerper" | "netz" }>;
export const istMassTeil = (o: SzObjekt | undefined): o is MassTeil => o?.art === "koerper" || o?.art === "netz";

// Netzkörper: die Welt-Hülle aus seinen Punkten (genau)
function netzHuelle(o: Extract<SzObjekt, { art: "netz" }>): Huelle {
  const q = o.netz.positionen;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < q.length; i += 3) {
    const p = anwenden(o.platzierung, [q[i], q[i + 1], q[i + 2]]);
    for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], p[a])), (max[a] = Math.max(max[a], p[a]));
  }
  return { min, max };
}

// Was über ein Teil schon bekannt ist, ohne den Kern zu fragen
export function massTeil(o: MassTeil): HuellTeil {
  if (o.art === "netz") return { exakt: netzHuelle(o) };
  const m = o.platzierung;
  const treu = eckenTreu(m);
  if (!treu) {
    const w = weltHuelleFertig(o.handle, m);
    if (w) return { exakt: w };
  }
  const l = lokaleHuelleFertig(o.handle);
  if (!l) return {};
  if (treu && l.toleranz === 0) return { exakt: weltHuelle(l, m) };
  // Obergrenze: die lokale Hülle um die Toleranz des Netzes erweitert, ihre Ecken durch die Platzierung
  const t = l.toleranz;
  return { ueber: weltHuelle({ min: [l.min[0] - t, l.min[1] - t, l.min[2] - t], max: [l.max[0] + t, l.max[1] + t, l.max[2] + t] }, m) };
}

// Gemeinsame Welt-Hülle der Teile, oder null (noch nicht da: dann sind die fehlenden Antworten bestellt und `nachladen`
// kommt, sobald eine davon da ist)
export function auswahlHuelle(teile: readonly MassTeil[], nachladen: () => void): Huelle | null {
  if (!teile.length) return null;
  const bekannt = teile.map(massTeil);
  const r = gemeinsameHuelle(bekannt);
  if ("huelle" in r) return r.huelle.min.every(Number.isFinite) && r.huelle.max.every(Number.isFinite) ? r.huelle : null;
  const gedreht = (i: number) => teile[i].art === "koerper" && !eckenTreu(teile[i].platzierung);
  const welt = new Set(r.fehlt.filter((i) => bekannt[i].ueber && gedreht(i)));
  // Speicher-Grenze: lieber keine Etiketten als ein Kreislauf (die genau bekannten gedrehten bleiben im Speicher)
  if (welt.size && bekannt.filter((t, i) => t.exakt && gedreht(i)).length + welt.size > WELTHUELLEN_MAX / 2) return null;
  const anfragen: Promise<unknown>[] = [];
  const infos = new Set<Handle>();
  for (const i of r.fehlt) {
    const o = teile[i];
    if (o.art !== "koerper") continue;
    // ohne lokale Hülle oder achsparallel: die Info (genaue lokale Hülle, für alle Teile desselben Handles); gedreht:
    // die eingebackene Hülle dieser Lage
    if (welt.has(i)) anfragen.push(weltHuelleVon(o.handle, o.platzierung));
    else infos.add(o.handle);
  }
  for (const h of infos) anfragen.push(infoVon(h));
  // Neu zeichnen nur, wenn ein fehlendes Teil danach mehr weiß (API-Review 1.1): eine Info ohne brauchbare Hülle käme
  // sonst sofort aus dem Speicher zurück und das Zeichnen liefe im Kreis
  const stand = (t: HuellTeil) => (t.exakt ? 2 : t.ueber ? 1 : 0);
  const vorher = r.fehlt.map((i) => stand(bekannt[i]));
  void Promise.allSettled(anfragen).then(() => r.fehlt.some((i, n) => stand(massTeil(teile[i])) > vorher[n]) && nachladen());
  return null;
}

// Ein Objekt (Pins, Einzelauswahl)
export const huelleVon = (o: SzObjekt, nachladen: () => void): Huelle | null => (istMassTeil(o) ? auswahlHuelle([o], nachladen) : null);
