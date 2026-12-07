// Netz-Ebenenschnitt – rein.
// Ein Dreiecksnetz wird mit einer beliebigen Ebene geschnitten; heraus kommen geschlossene Schleifen in
// Ebenenkoordinaten (u längs xRichtung, v längs normale × xRichtung – wie profilbau.ts und mathe.ts aufEbene),
// außen gegen den Uhrzeigersinn und Löcher im Uhrzeigersinn (Sicht von +normale), dazu der Fuß F (Material im
// Schnitt) und die Hülle H (Außenschleifen gefüllt) als Kontur2D. Nutzer: Armierung (Querschnitte je Station),
// STL-Zerleger, Skizzen-Export, Vasen-Modus.
//
// Verfahren:
// 1. Verschweißen: Eckpunkte auf einem Raster (1e-5 mm) zusammenlegen – der Kern liefert je Fläche eigene Punkte.
//    Danach hat jede Netzkante eine Id (Paar der verschweißten Eckpunkte).
//    Getrennt gehaltene Kopien („Netz reparieren“ trennt Kanten mit mehr als zwei Flächen über bitgleiche Punkte auf,
//    netz/netz.ts aufbereiten) legt dieses Schweißen bewusst wieder zusammen: Es kennt nur Punkte, keine Dreiecke, und
//    braucht das auch nicht – an der so entstehenden Kante mit vier Dreiecken trennt Schritt 4 die Körper wieder
//    (stärkste Linkswendung), der Schnitt ergibt dieselben Schleifen (scripts/export-getrennt-test.ts).
// 2. Einordnen: Abstand jedes Eckpunkts zur Ebene; |d| ≤ ebenenToleranz zählt als „in der Ebene“ und dort als OBEN
//    („Eckpunkte genau auf der Ebene gelten als oben“; Option „unten“). Das ist eine symbolische Verschiebung
//    der Ebene um ein ε nach unten: Ecken in der Ebene, Stufen und koplanare Dreiecke ergeben ohne Sonderfall
//    saubere Schleifen – der Schnitt knapp unter der Ebene. Koplanare Dreiecke werden gezählt und gemeldet.
//    Die Toleranz gilt je Eckpunkt (EBENEN_TOLERANZ: Float32-Rundung, gewichtet mit der Normale).
// 3. Strecken: Je Dreieck mit Ecken auf beiden Seiten eine Strecke von der Kante „oben → unten“ zur Kante
//    „unten → oben“ (im Umlaufsinn) – so liegt das Material links. Der Schnittpunkt einer Kante wird einmal je
//    Kanten-Id gerechnet, beide Nachbardreiecke teilen ihn also bitgleich.
// 4. Verketten über die Kanten-Ids (Netzkanten-Ids, Material links). Treffen sich an einer
//    Kante mehr als zwei Dreiecke (nicht mannigfaltig), gewinnt die stärkste Linkswendung – Körper, die sich nur
//    berühren, bleiben getrennte Schleifen. Strecken der Länge 0 (Ecke in der Ebene) entfallen.
// 5. Offene Ketten (Netz mit Loch, T-Stoß, Schweißraster verfehlt) werden geschlossen, wenn Ende und Anfang
//    höchstens `luecke` auseinander liegen (auch über mehrere Ketten); der Rest bleibt offen und wird gemeldet.
// 6. Glätten (Knick < 0,5°, Stücke < 0,01 mm), dann Verschachtelung per Punkt-in-Polygon: gerade Tiefe =
//    außen (CCW), ungerade = Loch (CW). Widerspricht die Windung des Netzes, wird gerichtet und gemeldet.
// Mit BVH (NetzBvh aus bvh.ts) prüft der Schnitt nur die Dreiecke, deren Boxen die Ebene berühren (Shapecast),
// und merkt sich das Verschweißen am Netz – viele Schnitte durch dasselbe Netz (Stationen der Armierung) kosten so wenig.

import { INTERSECTED, NOT_INTERSECTED } from "three-mesh-bvh";
import { ausRingen, type Kontur2D, type P2, type Ring } from "../geometrie/kontur2d.ts";
import type { Ebene } from "../kern2/protokoll.ts";
import { type NetzBvh, NetzFehler, type NetzQuelle } from "./bvh.ts";
import { komma, tr as trs } from "../sprache/sprache.ts";

export const SCHWEISS_RASTER = 1e-5; // mm, wie analyse/netz.ts verschweissen
// „In der Ebene“: |d| ≤ max(abs, rel · Σ|n_k·p_k|) je Eckpunkt – die Rundung der Float32-Lage (halbe Stufe ≈ 6e-8 ·
// Betrag), gewichtet mit dem Anteil jeder Achse an der Normale: Eine waagrechte Ebene bekommt ihre Toleranz nur aus z,
// gleich wie weit das Netz in x/y liegt.
export const EBENEN_TOLERANZ = Object.freeze({ abs: 1e-7, rel: 2e-7 });
export const LUECKE = 1e-3; // mm: offene Ketten bis zu diesem Abstand schließen (T-Stöße, verfehltes Raster)
export const GLAETTEN = Object.freeze({ winkel: 0.5, laenge: 0.01 }); // Grad bzw. mm
export const FINGERABDRUCK_TOLERANZ = Object.freeze({ flaeche: 0.005, umfang: 0.005, schwerpunkt: 0.05, momente: 0.01 });

export const zEbene = (z: number): Ebene => ({ ursprung: [0, 0, z], normale: [0, 0, 1], xRichtung: [1, 0, 0] });

// ── Verschweißen ────────────────────────────────────────────────────────────
export interface Verschweissung {
  vertreter: Uint32Array; // je Eckpunkt der Index seines Vertreters (erster Eckpunkt in derselben Rasterzelle)
  anzahl: number; // verschiedene Eckpunkte
}

/** Eckpunkte mit gleicher Rasterzelle (Rundung auf `raster`) zusammenlegen. Liegen zwei fast gleiche Punkte
 *  beiderseits einer Zellgrenze, bleiben sie getrennt – der Schnitt schließt die Lücke dann über `luecke`. */
export function schweissen(positionen: ArrayLike<number>, raster = SCHWEISS_RASTER): Verschweissung {
  if (!(raster > 0 && Number.isFinite(raster))) throw new NetzFehler(trs("Das Schweißraster muss größer als 0 sein"));
  const n = Math.floor(positionen.length / 3);
  const vertreter = new Uint32Array(n);
  let groesse = 16;
  while (groesse < 2 * n) groesse *= 2;
  const kopf = new Int32Array(groesse).fill(-1), weiter = new Int32Array(n);
  const kx = new Float64Array(n), ky = new Float64Array(n), kz = new Float64Array(n);
  let anzahl = 0;
  for (let v = 0; v < n; v++) {
    const x = Math.round(positionen[3 * v] / raster), y = Math.round(positionen[3 * v + 1] / raster), z = Math.round(positionen[3 * v + 2] / raster);
    const h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & (groesse - 1);
    let j = kopf[h];
    while (j >= 0 && !(kx[j] === x && ky[j] === y && kz[j] === z)) j = weiter[j];
    if (j >= 0) {
      vertreter[v] = j;
      continue;
    }
    kx[v] = x;
    ky[v] = y;
    kz[v] = z;
    weiter[v] = kopf[h];
    kopf[h] = v;
    vertreter[v] = v;
    anzahl++;
  }
  return { vertreter, anzahl };
}

const schweissAblage = new WeakMap<NetzBvh, Map<number, Verschweissung>>();
function geschweisst(nb: NetzBvh, raster: number): Verschweissung {
  let m = schweissAblage.get(nb);
  if (!m) schweissAblage.set(nb, (m = new Map()));
  let s = m.get(raster);
  if (!s) m.set(raster, (s = schweissen(nb.positionen, raster)));
  return s;
}

// ── Schnitt ─────────────────────────────────────────────────────────────────
export interface SchnittOptionen {
  aufEbene?: "oben" | "unten"; // Eckpunkte in der Ebene (Standard „oben“: Schnitt knapp unter der Ebene)
  ebenenToleranz?: number; // mm, fest für alle Eckpunkte; Standard je Eckpunkt nach EBENEN_TOLERANZ
  schweissen?: number; // Schweißraster, Standard SCHWEISS_RASTER
  luecke?: number; // Standard LUECKE; 0 = offene Ketten nie schließen
  glaetten?: { winkel?: number; laenge?: number } | false; // Standard GLAETTEN
}
export interface Schleife {
  punkte: P2[]; // geschlossen, ohne wiederholten Start
  dreiecke: number[]; // Quelldreieck der Strecke punkte[i] → punkte[i+1] (−1 = geschlossene Lücke); nach dem
  //                      Glätten das Dreieck des ersten zusammengelegten Stücks
  loch: boolean;
  tiefe: number; // Verschachtelung: 0 = außen, 1 = Loch, 2 = Insel im Loch …
  flaeche: number; // vorzeichenbehaftet (außen > 0, Loch < 0)
}
export interface OffeneKette {
  punkte: P2[]; // mit beiden Enden
  dreiecke: number[]; // je Strecke
  luecke: number; // Abstand Ende ↔ Anfang
}
export interface SchnittErgebnis {
  rahmen: Ebene; // normiert: Welt = ursprung + u·xRichtung + v·(normale × xRichtung) (mathe.ts ausEbene)
  schleifen: Schleife[];
  offen: OffeneKette[];
  kontur: Kontur2D; // Fuß F: Material im Schnitt (außen minus Löcher), Normalform
  huelle: Kontur2D; // Hülle H: Außenschleifen gefüllt, Normalform
  aufEbene: number; // verschweißte Eckpunkte in der Ebene
  koplanar: number; // Dreiecke ganz in der Ebene
  meldungen: string[];
}

const istBvh = (n: NetzQuelle | NetzBvh): n is NetzBvh => (n as NetzBvh).bvh !== undefined;

/** Netz ∩ Ebene → orientierte Schleifen, Fuß und Hülle (siehe Kopf). Wirft NetzFehler bei kaputtem Netz oder
 *  Ebene ohne Normale; ein leerer Schnitt ist kein Fehler (meldungen). */
export function netzSchnitt(netz: NetzQuelle | NetzBvh, ebene: Ebene, o: SchnittOptionen = {}): SchnittErgebnis {
  const P = netz.positionen, I = netz.indizes;
  if (P.length % 3 !== 0 || I.length % 3 !== 0) throw new NetzFehler(trs("Netz: Positionen bzw. Indizes sind kein Vielfaches von 3"));
  const nV = P.length / 3, nT = I.length / 3;
  const nb = istBvh(netz) ? netz : null;
  const rahmen = rahmenVon(ebene);
  const [nx, ny, nz] = rahmen.normale, [xx, xy, xz] = rahmen.xRichtung;
  const yx = ny * xz - nz * xy, yy = nz * xx - nx * xz, yz = nx * xy - ny * xx;
  const [ox, oy, oz] = rahmen.ursprung;
  if (!nb) for (let i = 0; i < P.length; i++) if (!Number.isFinite(P[i])) throw new NetzFehler(trs`Netz: Koordinate ${P[i]} ist keine Zahl`);
  for (let i = 0; i < I.length; i++) if (!(I[i] >= 0 && I[i] < nV && Number.isInteger(I[i]))) throw new NetzFehler(trs`Netz: Index ${I[i]} verweist auf keinen Eckpunkt`);
  const epsFest = o.ebenenToleranz;
  if (epsFest !== undefined && !(epsFest >= 0)) throw new NetzFehler(trs("Die Ebenentoleranz darf nicht negativ sein"));
  const nxB = Math.abs(nx), nyB = Math.abs(ny), nzB = Math.abs(nz);
  const epsBei = (lage: number) => epsFest ?? Math.max(EBENEN_TOLERANZ.abs, EBENEN_TOLERANZ.rel * lage); // lage = Σ|n_k·p_k|
  const obenRegel = (o.aufEbene ?? "oben") === "oben";
  const raster = o.schweissen ?? SCHWEISS_RASTER;
  const rep = (nb ? geschweisst(nb, raster) : schweissen(P, raster)).vertreter;

  // Abstände je verschweißtem Eckpunkt, bei Bedarf gerechnet
  const abst = new Float64Array(nV).fill(NaN);
  let aufEbene = 0;
  const d = (v: number) => {
    let w = abst[v];
    if (Number.isNaN(w)) {
      const x = P[3 * v], y = P[3 * v + 1], z = P[3 * v + 2];
      w = nx * (x - ox) + ny * (y - oy) + nz * (z - oz);
      if (Math.abs(w) <= epsBei(nxB * Math.abs(x) + nyB * Math.abs(y) + nzB * Math.abs(z))) {
        w = 0;
        aufEbene++;
      }
      abst[v] = w;
    }
    return w;
  };
  const oben = (w: number) => (obenRegel ? w >= 0 : w > 0);

  // Kandidaten: mit BVH nur Dreiecke, deren Box die Ebene (± Toleranz) berührt
  let kandidaten: number[] | null = null;
  if (nb) {
    const k: number[] = [];
    nb.bvh.shapecast({
      intersectsBounds: (box) => {
        const hx = (box.max.x - box.min.x) / 2, hy = (box.max.y - box.min.y) / 2, hz = (box.max.z - box.min.z) / 2;
        const dc = nx * (box.min.x + hx - ox) + ny * (box.min.y + hy - oy) + nz * (box.min.z + hz - oz);
        // Zugabe: größte Eckpunkt-Toleranz in der Box und Rundung der Float32-Boxen
        const lage = nxB * Math.max(Math.abs(box.min.x), Math.abs(box.max.x)) + nyB * Math.max(Math.abs(box.min.y), Math.abs(box.max.y)) + nzB * Math.max(Math.abs(box.min.z), Math.abs(box.max.z));
        return Math.abs(dc) <= nxB * hx + nyB * hy + nzB * hz + epsBei(lage) + 1e-6 * (1 + lage) ? INTERSECTED : NOT_INTERSECTED;
      },
      intersectsRange: (start, anzahl) => {
        for (let i = start; i < start + anzahl; i++) k.push(nb.bvh.resolveTriangleIndex(i));
        return false;
      },
    });
    kandidaten = k.sort((a, b) => a - b); // gleiche Reihenfolge wie ohne BVH
  }

  // Schnittpunkte je Kante (einmal gerechnet, bitgleich für beide Nachbarn) und Strecken
  const kreuzId = new Map<number, number>();
  const ku: number[] = [], kv: number[] = [];
  const kreuzung = (vo: number, vu: number): number => {
    const key = vo < vu ? vo * nV + vu : vu * nV + vo;
    let id = kreuzId.get(key);
    if (id === undefined) {
      const dO = abst[vo], t = dO / (dO - abst[vu]);
      const px = P[3 * vo] + t * (P[3 * vu] - P[3 * vo]) - ox, py = P[3 * vo + 1] + t * (P[3 * vu + 1] - P[3 * vo + 1]) - oy, pz = P[3 * vo + 2] + t * (P[3 * vu + 2] - P[3 * vo + 2]) - oz;
      id = ku.length;
      ku.push(px * xx + py * xy + pz * xz);
      kv.push(px * yx + py * yy + pz * yz);
      kreuzId.set(key, id);
    }
    return id;
  };
  const segA: number[] = [], segB: number[] = [], segT: number[] = [];
  let koplanar = 0;
  const anzahl = kandidaten ? kandidaten.length : nT;
  for (let k = 0; k < anzahl; k++) {
    const t = kandidaten ? kandidaten[k] : k;
    const a = rep[I[3 * t]], b = rep[I[3 * t + 1]], c = rep[I[3 * t + 2]];
    if (a === b || b === c || a === c) continue; // entartet (nach dem Verschweißen)
    const da = d(a), db = d(b), dc = d(c);
    if (da === 0 && db === 0 && dc === 0) {
      koplanar++;
      continue;
    }
    const oa = oben(da), ob = oben(db), oc = oben(dc);
    if (oa === ob && ob === oc) continue;
    // Kante oben → unten: Anfang der Strecke; unten → oben: Ende (Material links, Sicht von +n)
    let s = -1, e = -1;
    if (oa && !ob) s = kreuzung(a, b);
    else if (!oa && ob) e = kreuzung(b, a);
    if (ob && !oc) s = kreuzung(b, c);
    else if (!ob && oc) e = kreuzung(c, b);
    if (oc && !oa) s = kreuzung(c, a);
    else if (!oc && oa) e = kreuzung(a, c);
    segA.push(s);
    segB.push(e);
    segT.push(t);
  }

  // Gleiche Punkte und Flächen ohne Inhalt: relativ zur Lage in der Ebene
  let uvMax = 0;
  for (let i = 0; i < ku.length; i++) uvMax = Math.max(uvMax, Math.abs(ku[i]), Math.abs(kv[i]));
  const winzig = 1e-9 * (1 + uvMax);

  // Verketten über die Kanten-Ids
  const nS = segA.length;
  const abgang = new Map<number, number[]>(), ankunft = new Map<number, number[]>();
  for (let s = 0; s < nS; s++) {
    (abgang.get(segA[s]) ?? (abgang.set(segA[s], []), abgang.get(segA[s])!)).push(s);
    (ankunft.get(segB[s]) ?? (ankunft.set(segB[s], []), ankunft.get(segB[s])!)).push(s);
  }
  let verzweigt = 0;
  for (const l of abgang.values()) if (l.length > 1) verzweigt++;
  const benutzt = new Uint8Array(nS);
  const richtung = (s: number): P2 => [ku[segB[s]] - ku[segA[s]], kv[segB[s]] - kv[segA[s]]];
  const weiterVon = (s: number): number => {
    const liste = abgang.get(segB[s]);
    if (!liste) return -1;
    let wahl = -1, best = -Infinity;
    const [ax, ay] = richtung(s);
    for (const c of liste) {
      if (benutzt[c]) continue;
      const [bx, by] = richtung(c);
      const w = Math.atan2(ax * by - ay * bx, ax * bx + ay * by); // Linkswendung positiv
      if (w > best) [best, wahl] = [w, c];
    }
    return wahl;
  };
  const ketten: { seg: number[]; zu: boolean }[] = [];
  for (let s0 = 0; s0 < nS; s0++) {
    if (benutzt[s0]) continue;
    benutzt[s0] = 1;
    const seg = [s0];
    let zu = false;
    for (let cur = s0; ; ) {
      if (segB[cur] === segA[s0]) {
        zu = true;
        break;
      }
      const nx2 = weiterVon(cur);
      if (nx2 < 0) break;
      benutzt[nx2] = 1;
      seg.push(nx2);
      cur = nx2;
    }
    if (!zu) {
      const rueck: number[] = [];
      for (let vorn = s0; ; ) {
        const liste = ankunft.get(segA[vorn]);
        const p = liste?.find((c) => !benutzt[c]) ?? -1;
        if (p < 0) break;
        benutzt[p] = 1;
        rueck.push(p);
        vorn = p;
      }
      seg.unshift(...rueck.reverse());
    }
    ketten.push({ seg, zu });
  }

  // Ketten → Punktzüge (Strecken der Länge 0 entfallen)
  const gleich = (a: P2, b: P2) => Math.abs(a[0] - b[0]) <= winzig && Math.abs(a[1] - b[1]) <= winzig;
  type Zug = { pu: P2[]; tr: number[] };
  const zu: Zug[] = [], offenZuege: Zug[] = [];
  for (const k of ketten) {
    const pu: P2[] = [], tr: number[] = [];
    for (const s of k.seg) {
      const a: P2 = [ku[segA[s]], kv[segA[s]]];
      if (gleich(a, [ku[segB[s]], kv[segB[s]]])) continue;
      if (pu.length > 0 && gleich(pu[pu.length - 1], a)) continue;
      pu.push(a);
      tr.push(segT[s]);
    }
    if (k.zu) {
      if (pu.length > 0) zu.push({ pu, tr });
    } else {
      const ende: P2 = [ku[segB[k.seg[k.seg.length - 1]]], kv[segB[k.seg[k.seg.length - 1]]]];
      if (pu.length === 0 || !gleich(pu[pu.length - 1], ende)) pu.push(ende);
      else tr.pop(); // letzter Punkt war schon das Ende
      if (pu.length >= 2) offenZuege.push({ pu, tr });
    }
  }

  // Lücken schließen: Ende → nächster Anfang (auch der eigene), solange ≤ luecke
  const luecke = o.luecke ?? LUECKE;
  let ueberbrueckt = 0, groessteBruecke = 0;
  for (let geaendert = luecke > 0; geaendert; ) {
    geaendert = false;
    for (let i = 0; i < offenZuege.length && !geaendert; i++) {
      const A = offenZuege[i], ende = A.pu[A.pu.length - 1];
      let best = -1, bd = Infinity;
      offenZuege.forEach((B, j) => {
        const dd = Math.hypot(B.pu[0][0] - ende[0], B.pu[0][1] - ende[1]);
        if (dd < bd) [bd, best] = [dd, j];
      });
      if (best < 0 || bd > luecke) continue;
      ueberbrueckt++;
      groessteBruecke = Math.max(groessteBruecke, bd);
      if (best === i) {
        if (bd <= winzig) A.pu.pop();
        else A.tr.push(-1);
        offenZuege.splice(i, 1);
        if (A.pu.length >= 3) zu.push(A);
      } else {
        const B = offenZuege[best];
        if (bd > winzig) A.tr.push(-1);
        A.pu.push(...(bd <= winzig ? B.pu.slice(1) : B.pu));
        A.tr.push(...B.tr);
        offenZuege.splice(best, 1);
      }
      geaendert = true;
    }
  }

  // Glätten, entartete Schleifen verwerfen
  const gl = o.glaetten === false ? null : { winkel: o.glaetten?.winkel ?? GLAETTEN.winkel, laenge: o.glaetten?.laenge ?? GLAETTEN.laenge };
  const schleifen: Schleife[] = [];
  let verworfen = 0;
  for (const z of zu) {
    if (z.pu.length > 1 && gleich(z.pu[0], z.pu[z.pu.length - 1])) {
      z.pu.pop();
      z.tr.pop();
    }
    const g = gl ? glaettenMit(z.pu, z.tr, gl) : { punkte: z.pu, dreiecke: z.tr };
    const f = flaecheVon(g.punkte);
    if (g.punkte.length < 3 || !(Math.abs(f) > 1e-12 * (1 + uvMax) * (1 + uvMax))) {
      verworfen++;
      continue;
    }
    schleifen.push({ punkte: g.punkte, dreiecke: g.dreiecke, loch: false, tiefe: 0, flaeche: f });
  }

  // Verschachtelung und Orientierung
  const boxen = schleifen.map((s) => boxVon(s.punkte));
  let falsch = 0;
  schleifen.forEach((s, i) => {
    const [a, b] = [s.punkte[0], s.punkte[1]];
    const q: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let tiefe = 0;
    schleifen.forEach((t, j) => {
      if (j === i) return;
      const bx = boxen[j];
      if (q[0] < bx[0] || q[0] > bx[2] || q[1] < bx[1] || q[1] > bx[3]) return;
      if (innen(t.punkte, q)) tiefe++;
    });
    s.tiefe = tiefe;
    s.loch = tiefe % 2 === 1;
    if (s.flaeche > 0 === s.loch) {
      falsch++;
      const m = s.punkte.length;
      s.punkte = s.punkte.map((_, j) => s.punkte[(m - j) % m]);
      s.dreiecke = s.dreiecke.map((_, j) => s.dreiecke[m - 1 - j]);
      s.flaeche = -s.flaeche;
    }
  });

  const offen: OffeneKette[] = offenZuege.map((z) => {
    const a = z.pu[0], e = z.pu[z.pu.length - 1];
    return { punkte: z.pu, dreiecke: z.tr, luecke: Math.hypot(e[0] - a[0], e[1] - a[1]) };
  });
  const kontur = schleifen.length > 0 ? ausRingen(schleifen.map((s) => s.punkte), "nonzero") : [];
  const aussen = schleifen.filter((s) => s.tiefe === 0).map((s) => s.punkte);
  const huelle = aussen.length > 0 ? ausRingen(aussen, "nonzero") : [];

  const meldungen: string[] = [];
  const seite = obenRegel ? "darunter" : trs("darüber");
  if (nS === 0)
    meldungen.push(koplanar > 0 ? trs`Die Ebene berührt das Netz nur: ${koplanar} Dreiecke liegen in ihr, knapp ${seite} ist kein Material` : trs("Die Ebene schneidet das Netz nicht"));
  else if (koplanar > 0) meldungen.push(trs`${koplanar} Dreiecke liegen in der Schnittebene – geschnitten wird knapp ${seite} (Eckpunkte in der Ebene zählen nach ${obenRegel ? "oben" : "unten"})`);
  if (verzweigt > 0) meldungen.push(trs`Netz nicht mannigfaltig: an ${verzweigt} Kanten treffen sich mehr als zwei Dreiecke – Schleifen dort nach der stärksten Linkswendung getrennt`);
  if (ueberbrueckt > 0) meldungen.push(trs`${ueberbrueckt} Lücke(n) im Netz überbrückt (bis ${mm(groessteBruecke)} mm)`);
  if (offen.length > 0)
    meldungen.push(trs`Netz nicht geschlossen: ${offen.length} offene Schnittkette(n), größte Lücke ${mm(Math.max(...offen.map((k) => k.luecke)))} mm – daraus entsteht keine Fläche`);
  if (falsch > 0)
    meldungen.push(falsch === schleifen.length ? trs("Netz innen nach außen (Dreiecke verkehrt herum) – Schleifen nach der Verschachtelung gerichtet") : trs`${falsch} Schleife(n) gegen die Verschachtelung gewunden (Netz teils verdreht) – nach der Verschachtelung gerichtet`);
  if (verworfen > 0) meldungen.push(trs`${verworfen} Schleife(n) ohne Fläche verworfen (Ebene streift eine Kante)`);
  return { rahmen, schleifen, offen, kontur, huelle, aufEbene, koplanar, meldungen };
}

function rahmenVon(e: Ebene): Ebene {
  const [a, b, c] = e.normale;
  const l = Math.hypot(a, b, c);
  if (!(l > 1e-12 && Number.isFinite(l))) throw new NetzFehler(trs("Die Schnittebene braucht eine Normale"));
  if (!e.ursprung.every(Number.isFinite)) throw new NetzFehler(trs("Der Ursprung der Schnittebene ist keine Zahl"));
  const n: [number, number, number] = [a / l, b / l, c / l];
  let x = (e.xRichtung ?? [1, 0, 0]).slice() as [number, number, number];
  const xn = x[0] * n[0] + x[1] * n[1] + x[2] * n[2];
  x = [x[0] - xn * n[0], x[1] - xn * n[1], x[2] - xn * n[2]];
  let lx = Math.hypot(...x);
  if (!(lx > 1e-9)) {
    // xRichtung fehlt oder steht senkrecht: die Achse, die am wenigsten zur Normale passt
    const k = [0, 1, 2].reduce((m, i) => (Math.abs(n[i]) < Math.abs(n[m]) ? i : m), 0);
    const ach: [number, number, number] = [0, 0, 0];
    ach[k] = 1;
    const an = n[k];
    x = [ach[0] - an * n[0], ach[1] - an * n[1], ach[2] - an * n[2]];
    lx = Math.hypot(...x);
  }
  return { ursprung: [e.ursprung[0], e.ursprung[1], e.ursprung[2]], normale: n, xRichtung: [x[0] / lx, x[1] / lx, x[2] / lx] };
}

const mm = (v: number) => komma(v < 0.01 ? v.toExponential(1) : v.toFixed(2));

function flaecheVon(r: P2[]): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return s / 2;
}
function boxVon(r: P2[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of r) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
// Gerade/ungerade Kreuzungszahl (Strahl nach +x)
function innen(r: P2[], [x, y]: P2): boolean {
  let drin = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, ay] = r[j], [bx, by] = r[i];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) drin = !drin;
  }
  return drin;
}

// ── Glätten und Nachabtasten ────────────────────────────────────────────────
/** Geschlossenen Ring glätten: Stücke unter `laenge` zusammenlegen, Punkte mit Knick unter `winkel` Grad
 *  weglassen. Die Knicke werden gegen den zuletzt behaltenen Punkt gemessen – sanfte Bögen behalten so alle
 *  ~2·winkel einen Punkt, die Abweichung wächst nicht auf. Ergebnis mit weniger als 3 Punkten = entartet. */
export function glaetten(ring: Ring, o: { winkel?: number; laenge?: number } = {}): Ring {
  return glaettenMit(ring, null, { winkel: o.winkel ?? GLAETTEN.winkel, laenge: o.laenge ?? GLAETTEN.laenge }).punkte;
}

function glaettenMit(pu: P2[], tr: number[] | null, o: { winkel: number; laenge: number }): { punkte: P2[]; dreiecke: number[] } {
  if (!(o.winkel >= 0 && o.laenge >= 0)) throw new NetzFehler(trs("Glätten: Winkel und Länge dürfen nicht negativ sein"));
  // 1. kurze Stücke
  const p: P2[] = [], t: number[] = [];
  for (let i = 0; i < pu.length; i++) {
    if (p.length > 0 && Math.hypot(pu[i][0] - p[p.length - 1][0], pu[i][1] - p[p.length - 1][1]) < o.laenge) continue;
    p.push(pu[i]);
    t.push(tr ? tr[i] : -1);
  }
  while (p.length > 1 && Math.hypot(p[p.length - 1][0] - p[0][0], p[p.length - 1][1] - p[0][1]) < o.laenge) {
    p.pop();
    t.pop();
  }
  const m = p.length;
  if (m < 3 || o.winkel === 0) return { punkte: p, dreiecke: t };
  // 2. kleine Knicke, ab dem stärksten Knick (der bleibt sicher)
  const knick = (a: P2, b: P2, c: P2) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    return (Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) * 180) / Math.PI;
  };
  let s = 0, smax = -1;
  for (let i = 0; i < m; i++) {
    const w = knick(p[(i + m - 1) % m], p[i], p[(i + 1) % m]);
    if (w > smax) [smax, s] = [w, i];
  }
  const punkte: P2[] = [p[s]], dreiecke: number[] = [t[s]];
  for (let k = 1; k < m; k++) {
    const i = (s + k) % m;
    if (knick(punkte[punkte.length - 1], p[i], p[(i + 1) % m]) < o.winkel) continue;
    punkte.push(p[i]);
    dreiecke.push(t[i]);
  }
  return { punkte, dreiecke };
}

/** Geschlossenen Ring in gleichen Abständen (≈ schritt, genau Umfang/n) neu abtasten, ab ring[0] (0,25 mm). */
export function nachabtasten(ring: Ring, schritt: number): P2[] {
  if (!(schritt > 0 && Number.isFinite(schritt))) throw new NetzFehler(trs("Der Abtastschritt muss größer als 0 sein"));
  const m = ring.length;
  if (m === 0) return [];
  const laengen: number[] = [];
  let umfang = 0;
  for (let i = 0; i < m; i++) {
    const l = Math.hypot(ring[(i + 1) % m][0] - ring[i][0], ring[(i + 1) % m][1] - ring[i][1]);
    laengen.push(l);
    umfang += l;
  }
  if (!(umfang > 0)) return [[ring[0][0], ring[0][1]]];
  const n = Math.max(3, Math.round(umfang / schritt));
  if (!(n <= 10_000_000)) throw new NetzFehler(trs("Abtastschritt zu fein für diesen Umfang"));
  const h = umfang / n;
  const aus: P2[] = [];
  let seg = 0, s0 = 0;
  for (let k = 0; k < n; k++) {
    const s = k * h;
    while (seg < m - 1 && s0 + laengen[seg] < s) s0 += laengen[seg++];
    const a = ring[seg], b = ring[(seg + 1) % m], l = laengen[seg];
    const t = l > 0 ? Math.min(1, Math.max(0, (s - s0) / l)) : 0;
    aus.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
  }
  return aus;
}

// ── Kontur-Fingerabdruck („veraltet nur bei echter Änderung“) ───────
export interface Fingerabdruck {
  flaeche: number; // netto
  umfang: number; // aller Ringe
  schwerpunkt: P2;
  momente: [number, number]; // Hauptwerte von ∫(x², xy, y²) dA um den Schwerpunkt, klein zuerst (drehfest)
  schleifen: number; // Ringzahl
}

/** Fingerabdruck einer Kontur. Ringe zählen nach ihrer Rolle (Außenring +, Loch −), gleich wie sie umlaufen. */
export function fingerabdruck(k: Kontur2D): Fingerabdruck {
  const anker = k[0]?.aussen[0] ?? [0, 0];
  let A = 0, Mx = 0, My = 0, Ixx = 0, Iyy = 0, Ixy = 0, umfang = 0, schleifen = 0;
  for (const t of k)
    for (const [r, rolle] of [[t.aussen, 1], ...t.loecher.map((l) => [l, -1] as const)] as const) {
      let a = 0, mx = 0, my = 0, ixx = 0, iyy = 0, ixy = 0;
      for (let i = 0; i < r.length; i++) {
        const j = (i + 1) % r.length;
        const x0 = r[i][0] - anker[0], y0 = r[i][1] - anker[1], x1 = r[j][0] - anker[0], y1 = r[j][1] - anker[1];
        const c = x0 * y1 - x1 * y0;
        a += c;
        mx += (x0 + x1) * c;
        my += (y0 + y1) * c;
        ixx += (x0 * x0 + x0 * x1 + x1 * x1) * c;
        iyy += (y0 * y0 + y0 * y1 + y1 * y1) * c;
        ixy += (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * c;
        umfang += Math.hypot(x1 - x0, y1 - y0);
      }
      const s = rolle * Math.sign(a);
      A += (s * a) / 2;
      Mx += (s * mx) / 6;
      My += (s * my) / 6;
      Ixx += (s * ixx) / 12;
      Iyy += (s * iyy) / 12;
      Ixy += (s * ixy) / 24;
      schleifen++;
    }
  if (A === 0) return { flaeche: 0, umfang, schwerpunkt: [anker[0], anker[1]], momente: [0, 0], schleifen };
  const cx = Mx / A, cy = My / A;
  const sxx = Ixx - A * cx * cx, syy = Iyy - A * cy * cy, sxy = Ixy - A * cx * cy;
  const m = (sxx + syy) / 2, w = Math.hypot((sxx - syy) / 2, sxy);
  return { flaeche: A, umfang, schwerpunkt: [anker[0] + cx, anker[1] + cy], momente: [m - w, m + w], schleifen };
}

/** Gleich im Rahmen der Toleranzen (Fläche und Umfang ±0,5 %, Schwerpunkt ±0,05 mm, Hauptmomente ±1 %,
 *  gleiche Schleifenzahl). Der Schwerpunkt wird direkt verglichen – Platzierung vorher umrechnen. */
export function fingerabdruckGleich(a: Fingerabdruck, b: Fingerabdruck, t: Partial<typeof FINGERABDRUCK_TOLERANZ> = {}): boolean {
  const tol = { ...FINGERABDRUCK_TOLERANZ, ...t };
  const rel = (x: number, y: number, r: number) => Math.abs(x - y) <= r * Math.max(Math.abs(x), Math.abs(y));
  return (
    a.schleifen === b.schleifen &&
    rel(a.flaeche, b.flaeche, tol.flaeche) &&
    rel(a.umfang, b.umfang, tol.umfang) &&
    Math.hypot(a.schwerpunkt[0] - b.schwerpunkt[0], a.schwerpunkt[1] - b.schwerpunkt[1]) <= tol.schwerpunkt &&
    rel(a.momente[0], b.momente[0], tol.momente) &&
    rel(a.momente[1], b.momente[1], tol.momente)
  );
}
