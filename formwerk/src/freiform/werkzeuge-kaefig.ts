// Box-Modeling-Werkzeuge auf Kontrollkäfigen (erhalten 2-Manifoldness & unterstützen X-Symmetrie mit Mitten-Clipping):
// Extrudieren (einzeln/Region), Innenversatz (Inset), Schleifenschnitt (Loop-Cut), Fase (Bevel),
// Brücke (inkl. Durchbrüche/Augenhöhlen/Visierschlitze), Löschen/Loch füllen/Punkte verschmelzen, Schärfe setzen.

import type { Vec3 } from "../kern2/protokoll.ts";
import { tr } from "../sprache/sprache.ts";
import { kantenRing } from "./auswahl.ts";
import {
  flaechenMitte,
  flaechenNormale,
  kaefigKlonen,
  kantenSchaerfeMap,
  mittenClippingAnwenden,
  spiegelPartnerFinden,
  topologieBauen,
} from "./kaefig.ts";
import {
  type FreiformAuswahl,
  kantenSchluessel,
  type KontrollKaefig,
  STANDARD_SYMMETRIE,
  type SymmetrieAchsen,
} from "./typen.ts";

export interface KaefigErgebnis {
  kaefig: KontrollKaefig;
  auswahl?: FreiformAuswahl;
}

function schaerfeMapZuListe(m: Map<string, number>): [number, number, number][] {
  const aus: [number, number, number][] = [];
  for (const [k, w] of m) {
    if (w <= 0) continue;
    const [a, b] = k.split(":").map(Number) as [number, number];
    aus.push([Math.min(a, b), Math.max(a, b), Math.min(1, w)]);
  }
  return aus;
}

// Erweitert eine Flächen-Auswahl bei aktiver X-Symmetrie um die gespiegelten Partner-Flächen.
function flaechenMitSymmetrie(
  k: KontrollKaefig,
  flaechen: readonly number[],
  sym: SymmetrieAchsen,
): number[] {
  const set = new Set<number>(flaechen.filter((i) => i >= 0 && i < k.flaechen.length));
  if (!sym.x || set.size === 0) return [...set].sort((a, b) => a - b);

  // Suche zu jeder gewählten Fläche die Spiegel-Fläche anhand gespiegelter Mitte (-mx, my, mz)
  const mitten = k.flaechen.map((f) => flaechenMitte(k.positionen, f));
  for (const fi of [...set]) {
    const [mx, my, mz] = mitten[fi]!;
    if (Math.abs(mx) < 1e-3) continue;
    let best = -1;
    let bestD2 = 1e-1; // 0.3 mm Toleranz
    for (let j = 0; j < mitten.length; j++) {
      if (set.has(j)) continue;
      const [jx, jy, jz] = mitten[j]!;
      const d2 = (jx + mx) ** 2 + (jy - my) ** 2 + (jz - mz) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = j;
      }
    }
    if (best >= 0) set.add(best);
  }
  return [...set].sort((a, b) => a - b);
}

// 1. Flächen extrudieren (entlang Normalen oder Vektor, einzeln oder als verbundene Region)
export function kaefigExtrudieren(
  eingang: KontrollKaefig,
  flaechenIndizes: readonly number[],
  opt: {
    abstand: number;
    vektor?: Vec3;
    einzeln?: boolean;
    skalierung?: number;
    symmetrie?: SymmetrieAchsen;
  },
): KaefigErgebnis {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const k = kaefigKlonen(eingang);
  const gewaehlt = flaechenMitSymmetrie(k, flaechenIndizes, sym);
  if (gewaehlt.length === 0) return { kaefig: k };

  const abstand = opt.abstand;
  const skal = opt.skalierung ?? 1;
  const einzeln = opt.einzeln ?? false;
  const neueDeckFlaechen: number[] = [];

  if (einzeln) {
    for (const fi of gewaehlt) {
      const f = k.flaechen[fi]!;
      const m = f.length;
      const mitte = flaechenMitte(k.positionen, f);
      const dir = opt.vektor ?? flaechenNormale(k.positionen, f);
      const dLen = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      const dx = (dir[0] / dLen) * abstand;
      const dy = (dir[1] / dLen) * abstand;
      const dz = (dir[2] / dLen) * abstand;

      const neuRing: number[] = [];
      for (const vi of f) {
        const o = vi * 3;
        const px = mitte[0] + (k.positionen[o]! - mitte[0]) * skal + dx;
        const py = mitte[1] + (k.positionen[o + 1]! - mitte[1]) * skal + dy;
        const pz = mitte[2] + (k.positionen[o + 2]! - mitte[2]) * skal + dz;
        const nIdx = k.positionen.length / 3;
        k.positionen.push(px, py, pz);
        neuRing.push(nIdx);
      }
      // Mantelflächen
      for (let i = 0; i < m; i++) {
        const ni = (i + 1) % m;
        k.flaechen.push([f[i]!, f[ni]!, neuRing[ni]!, neuRing[i]!]);
      }
      // Originalfläche wird zur neuen Deckfläche
      k.flaechen[fi] = neuRing;
      neueDeckFlaechen.push(fi);
    }
  } else {
    // Verbundene Region: nur Außenrand-Halbkanten erzeugen Mantelflächen!
    const regionSet = new Set(gewaehlt);
    const gerichteteKanten = new Set<string>();
    const regionPunkte = new Set<number>();
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let mx = 0;
    let my = 0;
    let mz = 0;

    for (const fi of gewaehlt) {
      const f = k.flaechen[fi]!;
      const fn = flaechenNormale(k.positionen, f);
      nx += fn[0];
      ny += fn[1];
      nz += fn[2];
      const fm = flaechenMitte(k.positionen, f);
      mx += fm[0];
      my += fm[1];
      mz += fm[2];
      for (let i = 0; i < f.length; i++) {
        const u = f[i]!;
        const v = f[(i + 1) % f.length]!;
        regionPunkte.add(u);
        gerichteteKanten.add(`${u}->${v}`);
      }
    }
    mx /= gewaehlt.length;
    my /= gewaehlt.length;
    mz /= gewaehlt.length;

    const dir = opt.vektor ?? ([nx, ny, nz] as Vec3);
    const dLen = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const dx = (dir[0] / dLen) * abstand;
    const dy = (dir[1] / dLen) * abstand;
    const dz = (dir[2] / dLen) * abstand;

    // Außenrand-Halbkanten: u->v liegt in der Region, aber v->u NICHT
    const randKanten: [number, number][] = [];
    for (const fi of gewaehlt) {
      const f = k.flaechen[fi]!;
      for (let i = 0; i < f.length; i++) {
        const u = f[i]!;
        const v = f[(i + 1) % f.length]!;
        if (!gerichteteKanten.has(`${v}->${u}`)) {
          randKanten.push([u, v]);
        }
      }
    }

    // Dupliziere alle Punkte der Region (innere Punkte der Region bewegen sich einfach mit)
    const punktZuNeu = new Map<number, number>();
    const randPunkte = new Set<number>();
    for (const [u, v] of randKanten) {
      randPunkte.add(u);
      randPunkte.add(v);
    }

    for (const vi of regionPunkte) {
      const o = vi * 3;
      const altX = k.positionen[o]!;
      const altY = k.positionen[o + 1]!;
      const altZ = k.positionen[o + 2]!;
      let px = mx + (altX - mx) * skal + dx;
      const py = my + (altY - my) * skal + dy;
      const pz = mz + (altZ - mz) * skal + dz;
      // Mitten-Clipping: Punkte auf X = 0 bleiben bei X-Symmetrie exakt auf X = 0
      if (sym.x && sym.mittenClipping !== false && Math.abs(altX) < 1e-4) {
        px = 0;
      }

      if (randPunkte.has(vi)) {
        const nIdx = k.positionen.length / 3;
        k.positionen.push(px, py, pz);
        punktZuNeu.set(vi, nIdx);
      } else {
        // Innerer Punkt der Region: direkt verschieben (kein verwaistes Duplikat!)
        k.positionen[o] = px;
        k.positionen[o + 1] = py;
        k.positionen[o + 2] = pz;
        punktZuNeu.set(vi, vi);
      }
    }

    // Mantelflächen auf allen Außenrand-Kanten
    for (const [u, v] of randKanten) {
      const nu = punktZuNeu.get(u)!;
      const nv = punktZuNeu.get(v)!;
      k.flaechen.push([u, v, nv, nu]);
    }

    // Deckflächen auf neue Punkte umhängen
    for (const fi of gewaehlt) {
      k.flaechen[fi] = k.flaechen[fi]!.map((vi) => punktZuNeu.get(vi)!);
      neueDeckFlaechen.push(fi);
    }
    // regionSet bewusst genutzt
    void regionSet;
  }

  mittenClippingAnwenden(k.positionen, sym, 1e-4);
  return { kaefig: k, auswahl: { art: "flaeche", elemente: neueDeckFlaechen } };
}

// 2. Innenversatz (Inset) für Rüstungsränder, Beschläge und Vertiefungen
export function kaefigInnenversatz(
  eingang: KontrollKaefig,
  flaechenIndizes: readonly number[],
  opt: {
    abstand?: number;
    faktor?: number; // 0.05..0.95 (Anteil Richtung Flächenmitte)
    tiefe?: number; // optional sofort entlang Normale versetzen
    einzeln?: boolean;
    symmetrie?: SymmetrieAchsen;
  },
): KaefigErgebnis {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const k = kaefigKlonen(eingang);
  const gewaehlt = flaechenMitSymmetrie(k, flaechenIndizes, sym);
  if (gewaehlt.length === 0) return { kaefig: k };

  const tiefe = opt.tiefe ?? 0;
  const neueInnenFlaechen: number[] = [];

  for (const fi of gewaehlt) {
    const f = k.flaechen[fi]!;
    const m = f.length;
    const mitte = flaechenMitte(k.positionen, f);
    const norm = flaechenNormale(k.positionen, f);

    // Bestimme Faktor aus absolutem `abstand` (mm) oder relativem `faktor`
    let fkt = opt.faktor ?? 0.25;
    if (opt.abstand !== undefined && opt.abstand > 0) {
      let sumR = 0;
      for (const vi of f) {
        const o = vi * 3;
        sumR += Math.hypot(
          k.positionen[o]! - mitte[0],
          k.positionen[o + 1]! - mitte[1],
          k.positionen[o + 2]! - mitte[2],
        );
      }
      const avgR = sumR / m || 1;
      fkt = Math.min(0.92, Math.max(0.02, opt.abstand / avgR));
    }

    const innenRing: number[] = [];
    for (const vi of f) {
      const o = vi * 3;
      const px = k.positionen[o]! + (mitte[0] - k.positionen[o]!) * fkt + norm[0] * tiefe;
      const py = k.positionen[o + 1]! + (mitte[1] - k.positionen[o + 1]!) * fkt + norm[1] * tiefe;
      const pz = k.positionen[o + 2]! + (mitte[2] - k.positionen[o + 2]!) * fkt + norm[2] * tiefe;
      const nIdx = k.positionen.length / 3;
      k.positionen.push(px, py, pz);
      innenRing.push(nIdx);
    }

    // Rahmen-Quads zwischen Außen- und Innenring
    for (let i = 0; i < m; i++) {
      const ni = (i + 1) % m;
      k.flaechen.push([f[i]!, f[ni]!, innenRing[ni]!, innenRing[i]!]);
    }
    k.flaechen[fi] = innenRing;
    neueInnenFlaechen.push(fi);
  }

  mittenClippingAnwenden(k.positionen, sym, 1e-4);
  return { kaefig: k, auswahl: { art: "flaeche", elemente: neueInnenFlaechen } };
}

// 3. Schleifenschnitt (Loop-Cut) quer durch einen Quad-Ring mit Verschiebefaktor -1..+1
export function kaefigSchleife(
  eingang: KontrollKaefig,
  startKante: number,
  opt: {
    anzahl?: number;
    verschiebung?: number; // -1..+1 (0 = mittig)
    symmetrie?: SymmetrieAchsen;
  } = {},
): KaefigErgebnis {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const k = kaefigKlonen(eingang);
  const topo = topologieBauen(k);
  if (startKante < 0 || startKante >= topo.kanten.length) return { kaefig: k };

  const anzahl = Math.max(1, Math.min(16, Math.round(opt.anzahl ?? 1)));
  const versch = Math.max(-0.95, Math.min(0.95, opt.verschiebung ?? 0));
  const ring = kantenRing(k, topo, startKante);
  const ringSet = new Set(ring);
  const schaerfeMap = kantenSchaerfeMap(k);

  // Für jede Kante e im Ring: berechne die `anzahl` Teilungspunkte von u -> v
  // t_j in (0, 1), verschoben per `verschiebung`
  const tWerte: number[] = [];
  for (let j = 1; j <= anzahl; j++) {
    const basis = j / (anzahl + 1);
    const t = versch >= 0 ? basis + (1 - basis) * versch * 0.85 : basis * (1 + versch * 0.85);
    tWerte.push(Math.max(0.02, Math.min(0.98, t)));
  }

  const kantenPunkte = new Map<number, number[]>(); // kantenIdx -> neue Punkt-Indizes in Richtung u -> v
  for (const ei of ring) {
    const [u, v] = topo.kanten[ei]!;
    const uo = u * 3;
    const vo = v * 3;
    const pts: number[] = [];
    for (const t of tWerte) {
      const idx = k.positionen.length / 3;
      k.positionen.push(
        k.positionen[uo]! + (k.positionen[vo]! - k.positionen[uo]!) * t,
        k.positionen[uo + 1]! + (k.positionen[vo + 1]! - k.positionen[uo + 1]!) * t,
        k.positionen[uo + 2]! + (k.positionen[vo + 2]! - k.positionen[uo + 2]!) * t,
      );
      pts.push(idx);
    }
    kantenPunkte.set(ei, pts);

    // Kanten-Schärfe der geteilten Kante auf die Teilsegmente vererben
    const cs = schaerfeMap.get(kantenSchluessel(u, v));
    if (cs && cs > 0) {
      schaerfeMap.delete(kantenSchluessel(u, v));
      const kette = [u, ...pts, v];
      for (let s = 0; s < kette.length - 1; s++) {
        schaerfeMap.set(kantenSchluessel(kette[s]!, kette[s + 1]!), cs);
      }
    }
  }

  const teilPunkteInRichtung = (ei: number, von: number): number[] => {
    const [u] = topo.kanten[ei]!;
    const pts = kantenPunkte.get(ei)!;
    return von === u ? pts : [...pts].reverse();
  };

  // Jedes Quad, das zwei gegenüberliegende Kanten im Ring besitzt, in (anzahl + 1) Quads teilen
  const neuFlaechen: number[][] = [];
  const neueSchnittKanten: [number, number][] = [];

  for (let fi = 0; fi < k.flaechen.length; fi++) {
    const f = k.flaechen[fi]!;
    const fk = topo.flaecheKanten[fi]!;
    if (f.length !== 4) {
      neuFlaechen.push(f);
      continue;
    }
    // Prüfe ob Paar (0, 2) oder Paar (1, 3) im Ring liegt
    let offset = -1;
    if (ringSet.has(fk[0]!) && ringSet.has(fk[2]!)) offset = 0;
    else if (ringSet.has(fk[1]!) && ringSet.has(fk[3]!)) offset = 1;

    if (offset < 0) {
      neuFlaechen.push(f);
      continue;
    }

    const a = f[offset]!;
    const b = f[(offset + 1) % 4]!;
    const c = f[(offset + 2) % 4]!;
    const d = f[(offset + 3) % 4]!;
    const eAB = fk[offset]!;
    const eCD = fk[(offset + 2) % 4]!;

    // ketteUnten: a -> ... -> b; ketteOben: d -> ... -> c (gleiche Fortschrittsrichtung!)
    const ketteUnten = [a, ...teilPunkteInRichtung(eAB, a), b];
    const ketteOben = [d, ...teilPunkteInRichtung(eCD, d), c];

    for (let s = 0; s <= anzahl; s++) {
      neuFlaechen.push([ketteUnten[s]!, ketteUnten[s + 1]!, ketteOben[s + 1]!, ketteOben[s]!]);
      if (s > 0) {
        neueSchnittKanten.push([
          Math.min(ketteUnten[s]!, ketteOben[s]!),
          Math.max(ketteUnten[s]!, ketteOben[s]!),
        ]);
      }
    }
  }

  k.flaechen = neuFlaechen;
  k.kantenSchaerfe = schaerfeMapZuListe(schaerfeMap);
  mittenClippingAnwenden(k.positionen, sym, 1e-4);

  const neuTopo = topologieBauen(k);
  const kantenIndizes = neueSchnittKanten
    .map(([u, v]) => neuTopo.kantenIndex(u, v))
    .filter((i) => i >= 0);
  return {
    kaefig: k,
    auswahl: { art: "kante", elemente: kantenIndizes, kantenPaare: neueSchnittKanten },
  };
}

// 4. Kanten-Fase (Bevel) am Käfig: ersetzt gewählte Kanten durch saubere Fasen-Quads (2-manifold!).
export function kaefigFase(
  eingang: KontrollKaefig,
  kantenIndizes: readonly number[],
  opt: {
    breite: number;
    segmente?: number;
    symmetrie?: SymmetrieAchsen;
  },
): KaefigErgebnis {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const k = kaefigKlonen(eingang);
  const topo = topologieBauen(k);
  const breite = Math.max(0.05, opt.breite);

  // Sammle gewählte Kanten (inkl. X-Spiegelkanten bei aktiver X-Symmetrie)
  const kantenSet = new Set<number>(kantenIndizes.filter((i) => i >= 0 && i < topo.kanten.length));
  if (sym.x && kantenSet.size > 0) {
    const partner = spiegelPartnerFinden(k.positionen, 0, 1e-2);
    for (const ei of [...kantenSet]) {
      const [u, v] = topo.kanten[ei]!;
      const pu = partner[u]!;
      const pv = partner[v]!;
      if (pu >= 0 && pv >= 0) {
        const pei = topo.kantenIndex(pu, pv);
        if (pei >= 0) kantenSet.add(pei);
      }
    }
  }
  if (kantenSet.size === 0) return { kaefig: k };

  // Betroffene Punkte (Endpunkte der zu fasenden Kanten)
  const betroffenePunkte = new Set<number>();
  for (const ei of kantenSet) {
    const [u, v] = topo.kanten[ei]!;
    betroffenePunkte.add(u);
    betroffenePunkte.add(v);
  }

  // Für jedes (Fläche fi, Ecke vi) eines betroffenen Punkts erzeugen wir einen leicht nach innen
  // verschobenen Eckpunkt in Richtung der nicht-gefasten bzw. anliegenden Kanten der Fläche.
  const eckMap = new Map<string, number>(); // `${fi}:${vi}` -> neuer Punktindex
  const neuPos = k.positionen.slice();

  const punktVerschieben = (vi: number, richtungNach: number[]): number => {
    const vo = vi * 3;
    const vx = k.positionen[vo]!;
    const vy = k.positionen[vo + 1]!;
    const vz = k.positionen[vo + 2]!;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    for (const nb of richtungNach) {
      const no = nb * 3;
      const ex = k.positionen[no]! - vx;
      const ey = k.positionen[no + 1]! - vy;
      const ez = k.positionen[no + 2]! - vz;
      const len = Math.hypot(ex, ey, ez);
      if (len > 1e-9) {
        const d = Math.min(breite, len * 0.4);
        dx += (ex / len) * d;
        dy += (ey / len) * d;
        dz += (ez / len) * d;
      }
    }
    const nIdx = neuPos.length / 3;
    neuPos.push(vx + dx, vy + dy, vz + dz);
    return nIdx;
  };

  // Jede Fläche bekommt neue Eck-Referenzen für betroffene Punkte
  const neuFlaechen: number[][] = [];
  for (let fi = 0; fi < k.flaechen.length; fi++) {
    const f = k.flaechen[fi]!;
    const fk = topo.flaecheKanten[fi]!;
    const m = f.length;
    const nf: number[] = [];
    for (let i = 0; i < m; i++) {
      const vi = f[i]!;
      if (!betroffenePunkte.has(vi)) {
        nf.push(vi);
        continue;
      }
      const prevV = f[(i - 1 + m) % m]!;
      const nextV = f[(i + 1) % m]!;
      const ePrev = fk[(i - 1 + m) % m]!;
      const eNext = fk[i]!;
      const prevGefast = kantenSet.has(ePrev);
      const nextGefast = kantenSet.has(eNext);

      // Verschiebe Ecke entlang der nicht-gefasten Kante(n) in dieser Fläche (oder beider, falls beide gefast)
      const ziele: number[] = [];
      if (prevGefast && !nextGefast) ziele.push(nextV);
      else if (nextGefast && !prevGefast) ziele.push(prevV);
      else {
        ziele.push(prevV, nextV);
      }
      const nIdx = punktVerschieben(vi, ziele);
      eckMap.set(`${fi}:${vi}`, nIdx);
      nf.push(nIdx);
    }
    neuFlaechen.push(nf);
  }

  // Verbindungsflächen entlang ALLER Kanten, die mindestens einen betroffenen Endpunkt haben:
  // - Gefaste Kanten (beide Enden betroffen): Fasen-Quad
  // - Ungefaste Kanten mit 2 betroffenen Enden: schließendes Quad
  // - Ungefaste Kanten mit 1 betroffenem Ende: schließendes Dreieck
  const fasenFlaechen: number[] = [];
  for (let ei = 0; ei < topo.kanten.length; ei++) {
    const [u, v] = topo.kanten[ei]!;
    const uBetr = betroffenePunkte.has(u);
    const vBetr = betroffenePunkte.has(v);
    if (!uBetr && !vBetr) continue;
    const adj = topo.kanteFlaechen[ei]!;
    if (adj.length !== 2) continue;
    const f0 = adj[0]!;
    const f1 = adj[1]!;
    const fl0 = k.flaechen[f0]!;
    const posU = fl0.indexOf(u);
    const uVorVInF0 = fl0[(posU + 1) % fl0.length] === v;
    const u0 = uBetr ? eckMap.get(`${f0}:${u}`)! : u;
    const v0 = vBetr ? eckMap.get(`${f0}:${v}`)! : v;
    const u1 = uBetr ? eckMap.get(`${f1}:${u}`)! : u;
    const v1 = vBetr ? eckMap.get(`${f1}:${v}`)! : v;

    let poly: number[];
    if (uBetr && vBetr) {
      poly = uVorVInF0 ? [v0, u0, u1, v1] : [u0, v0, v1, u1];
    } else if (uBetr) {
      // v0 === v1 === v
      poly = uVorVInF0 ? [v, u0, u1] : [u0, v, u1];
    } else {
      // u0 === u1 === u
      poly = uVorVInF0 ? [v0, u, v1] : [u, v0, v1];
    }
    if (kantenSet.has(ei)) fasenFlaechen.push(neuFlaechen.length);
    neuFlaechen.push(poly);
  }

  // Eck-Polygone an jedem betroffenen Punkt schließen die Lücke zwischen allen anliegenden Flächen wasserdicht!
  for (const vi of betroffenePunkte) {
    const pFlaechen = topo.punktFlaechen[vi]!;
    if (pFlaechen.length < 3) continue;
    // Ordne die anliegenden Flächen zyklisch um vi (CCW von außen betrachtet)
    const zyklus: number[] = [pFlaechen[0]!];
    const besucht = new Set<number>([pFlaechen[0]!]);
    while (zyklus.length < pFlaechen.length) {
      const curF = zyklus[zyklus.length - 1]!;
      const fl = k.flaechen[curF]!;
      const idxV = fl.indexOf(vi);
      // In curF läuft die Kante prevV -> vi -> nextV; die nächste CCW-Fläche teilt (vi, prevV)
      const prevV = fl[(idxV - 1 + fl.length) % fl.length]!;
      const ePrev = topo.kantenIndex(vi, prevV);
      if (ePrev < 0) break;
      const nachbarF = topo.kanteFlaechen[ePrev]!.find((x) => x !== curF);
      if (nachbarF === undefined || besucht.has(nachbarF)) break;
      besucht.add(nachbarF);
      zyklus.push(nachbarF);
    }
    if (zyklus.length >= 3) {
      const eckPoly = zyklus.map((fi) => eckMap.get(`${fi}:${vi}`)!);
      // Prüfe ob nicht-gefaste Kanten zwei gleiche Punkte bräuchten: hier sind alle Eckpunkte eindeutig
      neuFlaechen.push(eckPoly);
    }
  }

  // Bereinige ungenutzte Originalpunkte (kompakte Indizierung)
  const ergebnis = kaefigBereinigen({
    positionen: neuPos,
    flaechen: neuFlaechen,
    kantenSchaerfe: [],
    punktSchaerfe: [],
  });
  mittenClippingAnwenden(ergebnis.positionen, sym, 1e-4);
  return { kaefig: ergebnis, auswahl: { art: "flaeche", elemente: fasenFlaechen } };
}

// 5. Flächen überbrücken (Bridge): verbindet zwei Flächen mit `segmente` Mantel-Quad-Ringen.
// Liegen beide Flächen auf demselben geschlossenen Körper, entsteht ein echter wasserdichter Durchbruch
// (Augenhöhlen, Visierschlitze, Grifflöcher) mit 0 offenen Kanten und Euler χ' = χ - 2!
export function kaefigBruecke(
  eingang: KontrollKaefig,
  flaecheA: number,
  flaecheB: number,
  opt: {
    segmente?: number;
    verdrehung?: number;
    symmetrie?: SymmetrieAchsen;
  } = {},
): KaefigErgebnis {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const k = kaefigKlonen(eingang);
  if (
    flaecheA === flaecheB ||
    flaecheA < 0 || flaecheA >= k.flaechen.length ||
    flaecheB < 0 || flaecheB >= k.flaechen.length
  ) {
    return { kaefig: k };
  }

  const fA = k.flaechen[flaecheA]!;
  const fB = k.flaechen[flaecheB]!;
  const m = fA.length;
  if (m !== fB.length || m < 3) {
    throw new Error(tr`Brücke benötigt zwei Flächen mit gleicher Eckenzahl (${m} vs. ${fB.length})`);
  }

  const seg = Math.max(1, Math.min(8, Math.round(opt.segmente ?? 1)));
  // Ring B gegenläufig zu Ring A ausrichten, damit die Brücke keine Verdrehung hat und CCW konsistent bleibt
  const ringA = fA.slice();
  const ringBRev = fB.slice().reverse();

  // Beste zyklische Verschiebung von ringBRev suchen (minimale Summe der Abstandsquadrate)
  let bestShift = 0;
  let bestSum = Infinity;
  for (let shift = 0; shift < m; shift++) {
    let sum = 0;
    for (let i = 0; i < m; i++) {
      const a = ringA[i]! * 3;
      const b = ringBRev[(i + shift) % m]! * 3;
      sum +=
        (k.positionen[a]! - k.positionen[b]!) ** 2 +
        (k.positionen[a + 1]! - k.positionen[b + 1]!) ** 2 +
        (k.positionen[a + 2]! - k.positionen[b + 2]!) ** 2;
    }
    if (sum < bestSum) {
      bestSum = sum;
      bestShift = shift;
    }
  }
  const shift = (bestShift + Math.round(opt.verdrehung ?? 0) + m * 10) % m;
  const ringB = Array.from({ length: m }, (_, i) => ringBRev[(i + shift) % m]!);

  // Zwischenringe für seg > 1 erzeugen
  const ringe: number[][] = [ringA];
  for (let s = 1; s < seg; s++) {
    const t = s / seg;
    const zRing: number[] = [];
    for (let i = 0; i < m; i++) {
      const a = ringA[i]! * 3;
      const b = ringB[i]! * 3;
      const idx = k.positionen.length / 3;
      k.positionen.push(
        k.positionen[a]! + (k.positionen[b]! - k.positionen[a]!) * t,
        k.positionen[a + 1]! + (k.positionen[b + 1]! - k.positionen[a + 1]!) * t,
        k.positionen[a + 2]! + (k.positionen[b + 2]! - k.positionen[a + 2]!) * t,
      );
      zRing.push(idx);
    }
    ringe.push(zRing);
  }
  ringe.push(ringB);

  // Beide Ausgangsflächen entfernen (größeren Index zuerst)
  const entf = flaecheA > flaecheB ? [flaecheA, flaecheB] : [flaecheB, flaecheA];
  for (const idx of entf) k.flaechen.splice(idx, 1);

  // Brücken-Mantel-Quads einfügen:
  // Original fA lief ringA[i] -> ringA[i+1], also braucht der Tunnel [ringA[i], ringA[i+1], ringNext[i+1], ringNext[i]]
  // Wait: Da fA entfernt wurde, fehlt die Halbkante ringA[i] -> ringA[i+1]! Genau diese Halbkante liefert der Tunnel!
  const neueFlaechen: number[] = [];
  for (let s = 0; s < seg; s++) {
    const r0 = ringe[s]!;
    const r1 = ringe[s + 1]!;
    for (let i = 0; i < m; i++) {
      const ni = (i + 1) % m;
      neueFlaechen.push(k.flaechen.length);
      k.flaechen.push([r0[i]!, r0[ni]!, r1[ni]!, r1[i]!]);
    }
  }

  mittenClippingAnwenden(k.positionen, sym, 1e-4);
  return { kaefig: k, auswahl: { art: "flaeche", elemente: neueFlaechen } };
}

// 6. Flächen löschen, Löcher schließen & Punkte verschmelzen
export function kaefigLoeschen(
  eingang: KontrollKaefig,
  aktion: "flaeche" | "flaecheUndFuellen" | "lochSchliessen" | "punkteVerschmelzen",
  elemente: readonly number[],
  opt: { verschmelzenMm?: number; symmetrie?: SymmetrieAchsen } = {},
): KaefigErgebnis {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  let k = kaefigKlonen(eingang);

  if (aktion === "flaeche" || aktion === "flaecheUndFuellen") {
    const weg = new Set(flaechenMitSymmetrie(k, elemente, sym));
    k.flaechen = k.flaechen.filter((_, i) => !weg.has(i));
    if (aktion === "flaecheUndFuellen") {
      k = loecherSchliessen(k);
    }
    k = kaefigBereinigen(k);
    return { kaefig: k };
  }

  if (aktion === "lochSchliessen") {
    k = loecherSchliessen(k);
    return { kaefig: k };
  }

  // punkteVerschmelzen: alle gewählten Punkte auf ihren Schwerpunkt zusammenführen (oder nach Abstand)
  const punktAnzahl = Math.floor(k.positionen.length / 3);
  const ziel = new Int32Array(punktAnzahl);
  for (let i = 0; i < punktAnzahl; i++) ziel[i] = i;

  if (elemente.length >= 2) {
    const g = elemente.filter((i) => i >= 0 && i < punktAnzahl);
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const vi of g) {
      cx += k.positionen[vi * 3]!;
      cy += k.positionen[vi * 3 + 1]!;
      cz += k.positionen[vi * 3 + 2]!;
    }
    const anker = g[0]!;
    k.positionen[anker * 3] = cx / g.length;
    k.positionen[anker * 3 + 1] = cy / g.length;
    k.positionen[anker * 3 + 2] = cz / g.length;
    for (const vi of g) ziel[vi] = anker;
  } else if (opt.verschmelzenMm && opt.verschmelzenMm > 0) {
    const tol2 = opt.verschmelzenMm * opt.verschmelzenMm;
    for (let i = 0; i < punktAnzahl; i++) {
      if (ziel[i] !== i) continue;
      for (let j = i + 1; j < punktAnzahl; j++) {
        if (ziel[j] !== j) continue;
        const d2 =
          (k.positionen[i * 3]! - k.positionen[j * 3]!) ** 2 +
          (k.positionen[i * 3 + 1]! - k.positionen[j * 3 + 1]!) ** 2 +
          (k.positionen[i * 3 + 2]! - k.positionen[j * 3 + 2]!) ** 2;
        if (d2 <= tol2) ziel[j] = i;
      }
    }
  }

  const neuFlaechen: number[][] = [];
  for (const f of k.flaechen) {
    const mapped: number[] = [];
    for (const vi of f) {
      const m = ziel[vi]!;
      if (mapped.length === 0 || mapped[mapped.length - 1] !== m) mapped.push(m);
    }
    if (mapped.length > 1 && mapped[0] === mapped[mapped.length - 1]) mapped.pop();
    if (mapped.length >= 3 && new Set(mapped).size === mapped.length) {
      neuFlaechen.push(mapped);
    }
  }
  k.flaechen = neuFlaechen;
  k = kaefigBereinigen(k);
  mittenClippingAnwenden(k.positionen, sym, 1e-4);
  return { kaefig: k };
}

// Findet alle offenen Randschleifen und füllt sie mit konsistent orientierten Polygonen.
function loecherSchliessen(k: KontrollKaefig): KontrollKaefig {
  const halbKanten = new Set<string>();
  const randWeiter = new Map<number, number[]>();
  for (const f of k.flaechen) {
    for (let i = 0; i < f.length; i++) {
      halbKanten.add(`${f[i]}->${f[(i + 1) % f.length]}`);
    }
  }
  // Für jede Halbkante u->v ohne Gegenstück v->u braucht das Loch-Polygon die Kante v->u!
  for (const f of k.flaechen) {
    for (let i = 0; i < f.length; i++) {
      const u = f[i]!;
      const v = f[(i + 1) % f.length]!;
      if (!halbKanten.has(`${v}->${u}`)) {
        let arr = randWeiter.get(v);
        if (!arr) {
          arr = [];
          randWeiter.set(v, arr);
        }
        arr.push(u);
      }
    }
  }

  const benutzt = new Set<string>();
  for (const [start, ziele] of randWeiter) {
    for (const next of ziele) {
      const hk = `${start}->${next}`;
      if (benutzt.has(hk)) continue;
      const schleife: number[] = [start];
      let cur = start;
      let nxt = next;
      let schritte = 0;
      while (schritte++ < 10000) {
        benutzt.add(`${cur}->${nxt}`);
        if (nxt === start) break;
        schleife.push(nxt);
        const kands = randWeiter.get(nxt);
        const folge = kands?.find((c) => !benutzt.has(`${nxt}->${c}`));
        if (folge === undefined) break;
        cur = nxt;
        nxt = folge;
      }
      if (schleife.length >= 3 && nxt === start) {
        k.flaechen.push(schleife);
      }
    }
  }
  return k;
}

// 7. Kanten- und Punkt-Schärfe setzen (0..1, inkl. X-Spiegelung bei aktiver Symmetrie)
export function kaefigSchaerfeSetzen(
  eingang: KontrollKaefig,
  opt: {
    art: "kante" | "punkt";
    elemente: readonly number[];
    wert: number; // 0..1
    symmetrie?: SymmetrieAchsen;
  },
): KaefigErgebnis {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const k = kaefigKlonen(eingang);
  const w = Math.max(0, Math.min(1, opt.wert));

  if (opt.art === "kante") {
    const topo = topologieBauen(k);
    const map = kantenSchaerfeMap(k);
    const partner = sym.x ? spiegelPartnerFinden(k.positionen, 0, 1e-2) : null;
    for (const ei of opt.elemente) {
      if (ei < 0 || ei >= topo.kanten.length) continue;
      const [u, v] = topo.kanten[ei]!;
      const key = kantenSchluessel(u, v);
      if (w <= 0) map.delete(key);
      else map.set(key, w);

      if (partner) {
        const pu = partner[u]!;
        const pv = partner[v]!;
        if (pu >= 0 && pv >= 0) {
          const pKey = kantenSchluessel(pu, pv);
          if (w <= 0) map.delete(pKey);
          else map.set(pKey, w);
        }
      }
    }
    k.kantenSchaerfe = schaerfeMapZuListe(map);
  } else {
    const map = new Map<number, number>(k.punktSchaerfe);
    const partner = sym.x ? spiegelPartnerFinden(k.positionen, 0, 1e-2) : null;
    const maxV = Math.floor(k.positionen.length / 3);
    for (const vi of opt.elemente) {
      if (vi < 0 || vi >= maxV) continue;
      if (w <= 0) map.delete(vi);
      else map.set(vi, w);
      if (partner && partner[vi]! >= 0) {
        if (w <= 0) map.delete(partner[vi]!);
        else map.set(partner[vi]!, w);
      }
    }
    k.punktSchaerfe = [...map.entries()].filter(([, v]) => v > 0);
  }

  return { kaefig: k };
}

// Entfernt unreferenzierte Punkte und kompaktiert alle Flächen- und Schärfe-Indizes.
export function kaefigBereinigen(k: KontrollKaefig): KontrollKaefig {
  const benutzt = new Set<number>();
  for (const f of k.flaechen) for (const vi of f) benutzt.add(vi);
  const altZuNeu = new Map<number, number>();
  const neuPos: number[] = [];
  const altN = Math.floor(k.positionen.length / 3);
  for (let i = 0; i < altN; i++) {
    if (!benutzt.has(i)) continue;
    altZuNeu.set(i, neuPos.length / 3);
    neuPos.push(k.positionen[i * 3]!, k.positionen[i * 3 + 1]!, k.positionen[i * 3 + 2]!);
  }
  const neuFlaechen = k.flaechen.map((f) => f.map((vi) => altZuNeu.get(vi)!));
  const neuKantenSchaerfe: [number, number, number][] = [];
  for (const [u, v, c] of k.kantenSchaerfe) {
    const nu = altZuNeu.get(u);
    const nv = altZuNeu.get(v);
    if (nu !== undefined && nv !== undefined && nu !== nv) {
      neuKantenSchaerfe.push([Math.min(nu, nv), Math.max(nu, nv), c]);
    }
  }
  const neuPunktSchaerfe: [number, number][] = [];
  for (const [v, c] of k.punktSchaerfe) {
    const nv = altZuNeu.get(v);
    if (nv !== undefined) neuPunktSchaerfe.push([nv, c]);
  }
  return {
    positionen: neuPos,
    flaechen: neuFlaechen,
    kantenSchaerfe: neuKantenSchaerfe,
    punktSchaerfe: neuPunktSchaerfe,
  };
}
