import { rollenLesen } from "../szene/rollen.ts";
// Topologie aus dem Netz (F12 §2.4, D2): welche Flächen an einer Kante liegen, wie stark sie dort knicken (konvex,
// konkav, glatt), welche Zylinder und Kegel Bohrungen sind – ohne neuen Kern-Vertrag, nur aus dem tessellierten Netz
// („anzeige“, je Handle zwischengespeichert wie die Fangpunkte). Dazu Strahl und Abstände im Netz für messen (D3):
// Wandstärke, das nächste Teil zu einem Punkt, der Schwerpunkt. DOM-frei (Test: scripts/fern-messen-test.ts).
//
// Regeln
// - Eine Kante gehört zu den Flächen, deren Dreiecksränder ihr mittleres Segment enthalten (Toleranz = die des Netzes).
//   Im Kern-Netz haben die Flächen eigene Eckpunkte; ein Rand ist eine Dreieckskante, die in ihrer Fläche nur einmal
//   vorkommt. Eine Naht (Zylindermantel) hat zweimal dieselbe Fläche.
// - Knick: Winkel der Flächennormalen an der Kantenmitte; Vorzeichen + (konvex), wenn die Normale der zweiten Fläche
//   von der ersten weg zeigt, sonst − (konkav). Ab KNICK_GRAD zählt eine Kante als konvex bzw. konkav.
// - Loch: ein Zylinder oder Kegel, dessen Außennormale zur Achse zeigt (Material außen herum).
// - Rollen: die Bezugsflächen der Erzeuger (Bestand) und – sobald C2 sie speichert – die Rollen der Körper.

import { k } from "../app/zustand.ts";
import type { Handle, Info, Netz, Tag, Vec3 } from "../kern2/protokoll.ts";
import { netzDienst } from "../netz/dienst.ts";
import type { NetzPruefung } from "../netz/typen.ts";
import type { NetzDaten, SzObjekt } from "../szene/szene.ts";
import { KNICK_GRAD } from "./protokoll.ts";

export interface KantenTopo {
  flaechen: Tag[]; // meist zwei; Naht: zweimal dieselbe; eine: offener Rand oder nicht gefunden
  knick: number | null; // Grad, + konvex, − konkav; null: ohne zweite Fläche
}
export interface Topologie {
  netz: Netz;
  kanten: Map<Tag, KantenTopo>;
  flaechenKanten: Map<Tag, Tag[]>; // Fläche → ihre Kanten
  loecher: Set<Tag>; // konkave Zylinder/Kegel
  dreieckTag: Int32Array; // je Dreieck die Fläche (−1: keine)
}

const TOPO_MAX = 64;
const topologien = new Map<Handle, Promise<Topologie>>();
const NETZE_MAX = 8;
const exportNetze = new Map<Handle, Promise<Netz>>();

function merken<T>(m: Map<Handle, Promise<T>>, h: Handle, max: number, neu: () => Promise<T>): Promise<T> {
  let p = m.get(h);
  if (!p) {
    p = neu();
    m.set(h, p);
    p.catch(() => m.delete(h));
    if (m.size > max) m.delete(m.keys().next().value!);
  }
  return p;
}

// Topologie eines Handles (Shapes sind unveränderlich, Handle-Nummern kommen nie zweimal vor – gilt für immer)
export function topologieVon(h: Handle, info: Info): Promise<Topologie> {
  return merken(topologien, h, TOPO_MAX, async () => topologieRechnen(await k().anfrage("tessellieren", { handle: h, qualitaet: "anzeige" }), info));
}

// Feines Netz für Strahlen und Schwerpunkt (export-Qualität)
export function feinesNetz(h: Handle): Promise<Netz> {
  return merken(exportNetze, h, NETZE_MAX, () => k().anfrage("tessellieren", { handle: h, qualitaet: "export" }));
}

// ── Vektoren (Float32-Netz, lokal) ───────────────────────────────────────────────────────────────────────

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const punktAus = (p: ArrayLike<number>, i: number): Vec3 => [p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!];

// Abstand Punkt–Strecke (und der Fußpunkt-Parameter)
function abstandStrecke(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return len(sub(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]));
}

// Nächster Punkt auf einem Dreieck (Ericson, Real-Time Collision Detection 5.1.5)
export function naechsterAufDreieck(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v];
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w];
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w];
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
}

// ── Topologie rechnen ────────────────────────────────────────────────────────────────────────────────────

interface Rand {
  a: Vec3;
  b: Vec3;
  ia: number; // Eckpunkt-Indizes (für die Normalen)
  ib: number;
  gegen: number; // dritter Eckpunkt des Dreiecks (zeigt in die Fläche hinein)
}

export function topologieRechnen(netz: Netz, info: Pick<Info, "flaechen" | "kanten">): Topologie {
  const p = netz.positionen;
  const n = netz.normalen;
  const ix = netz.indizes;
  const dreieckTag = new Int32Array(ix.length / 3).fill(-1);
  // Ränder je Fläche: Dreieckskanten, die in ihrer Fläche nur einmal vorkommen; dazu die Hülle der Fläche
  const raender = new Map<Tag, { raender: Rand[]; min: Vec3; max: Vec3 }>();
  for (const f of netz.flaechen) {
    const zaehler = new Map<string, { n: number; r: Rand }>();
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = f.start; i + 2 < f.start + f.anzahl; i += 3) {
      dreieckTag[i / 3] = f.tag;
      const e = [ix[i]!, ix[i + 1]!, ix[i + 2]!];
      for (let j = 0; j < 3; j++) {
        const u = e[j]!, v = e[(j + 1) % 3]!, w = e[(j + 2) % 3]!;
        const s = u < v ? `${u}|${v}` : `${v}|${u}`;
        const da = zaehler.get(s);
        if (da) da.n++;
        else zaehler.set(s, { n: 1, r: { a: punktAus(p, u), b: punktAus(p, v), ia: u, ib: v, gegen: w } });
        const q = punktAus(p, u);
        for (let d = 0; d < 3; d++) (min[d] = Math.min(min[d]!, q[d]!)), (max[d] = Math.max(max[d]!, q[d]!));
      }
    }
    raender.set(f.tag, { raender: [...zaehler.values()].filter((x) => x.n === 1).map((x) => x.r), min, max });
  }
  const tol = Math.max(1e-5, 2 * (netz.toleranz || 0.01));
  const normaleAn = (r: Rand): Vec3 => {
    const m = norm([n[3 * r.ia]! + n[3 * r.ib]!, n[3 * r.ia + 1]! + n[3 * r.ib + 1]!, n[3 * r.ia + 2]! + n[3 * r.ib + 2]!]);
    if (len(m) > 0.5) return m;
    // ohne Normalen: aus der Windung
    return norm(cross(sub(r.b, r.a), sub(punktAus(p, r.gegen), r.a)));
  };
  const kanten = new Map<Tag, KantenTopo>();
  const flaechenKanten = new Map<Tag, Tag[]>();
  for (const e of netz.kanten) {
    const q = e.punkte;
    const segmente = Math.floor(q.length / 3) - 1;
    if (segmente < 1) continue;
    const s = Math.floor((segmente - 1) / 2); // das mittlere Segment (an den Enden laufen Nähte zusammen)
    const a = punktAus(q, s);
    const b = punktAus(q, s + 1);
    const m: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const richtung = norm(sub(b, a));
    const treffer: { tag: Tag; r: Rand; d: number }[] = [];
    for (const [tag, f] of raender) {
      if (m[0] < f.min[0] - tol || m[1] < f.min[1] - tol || m[2] < f.min[2] - tol || m[0] > f.max[0] + tol || m[1] > f.max[1] + tol || m[2] > f.max[2] + tol) continue;
      for (const r of f.raender) {
        const d = abstandStrecke(m, r.a, r.b);
        if (d > tol) continue;
        const rr = norm(sub(r.b, r.a));
        if (Math.abs(dot(rr, richtung)) < 0.9) continue; // quer liegende Randkante (Ecke)
        treffer.push({ tag, r, d });
      }
    }
    // je Fläche höchstens zwei Ränder (Naht), die nächsten zuerst
    treffer.sort((x, y) => x.d - y.d);
    const gewaehlt: typeof treffer = [];
    const je = new Map<Tag, number>();
    for (const t of treffer) {
      const z = je.get(t.tag) ?? 0;
      if (z >= 2 || gewaehlt.length >= 2) continue;
      je.set(t.tag, z + 1);
      gewaehlt.push(t);
    }
    const flaechen = gewaehlt.map((t) => t.tag);
    let knick: number | null = null;
    if (gewaehlt.length === 2) {
      const [x, y] = gewaehlt as [(typeof gewaehlt)[0], (typeof gewaehlt)[0]];
      const n1 = normaleAn(x.r);
      const n2 = normaleAn(y.r);
      const winkel = (Math.acos(Math.max(-1, Math.min(1, dot(n1, n2)))) * 180) / Math.PI;
      // in die erste Fläche hinein: dritter Eckpunkt ohne den Anteil längs der Kante
      const g = sub(punktAus(p, x.r.gegen), x.r.a);
      const innen = norm(sub(g, [richtung[0] * dot(g, richtung), richtung[1] * dot(g, richtung), richtung[2] * dot(g, richtung)]));
      knick = winkel < 1e-6 ? 0 : dot(n2, innen) > 0 ? -winkel : winkel;
    }
    kanten.set(e.tag, { flaechen, knick });
    for (const f of new Set(flaechen)) flaechenKanten.set(f, [...(flaechenKanten.get(f) ?? []), e.tag]);
  }
  // Löcher: Außennormale zeigt zur Achse (Mehrheit über einige Eckpunkte)
  const loecher = new Set<Tag>();
  for (const f of info.flaechen) {
    if ((f.typ !== "zylinder" && f.typ !== "kegel") || !f.achse) continue;
    const bereich = netz.flaechen.find((x) => x.tag === f.tag);
    if (!bereich) continue;
    const d = norm(f.achse.richtung);
    let innen = 0, aussen = 0;
    const schritt = Math.max(3, Math.floor(bereich.anzahl / 24 / 3) * 3);
    for (let i = bereich.start; i < bereich.start + bereich.anzahl && innen + aussen < 24; i += schritt) {
      const v = ix[i]!;
      const q = sub(punktAus(p, v), f.achse.punkt);
      const radial = sub(q, [d[0] * dot(q, d), d[1] * dot(q, d), d[2] * dot(q, d)]);
      if (len(radial) < 1e-9) continue;
      const s = dot(punktAus(n, v), radial);
      if (s < 0) innen++;
      else if (s > 0) aussen++;
    }
    if (innen > aussen) loecher.add(f.tag);
  }
  return { netz, kanten, flaechenKanten, loecher, dreieckTag };
}

export const knickArt = (knick: number | null): "konvex" | "konkav" | "glatt" | null => (knick === null ? null : knick > KNICK_GRAD ? "konvex" : knick < -KNICK_GRAD ? "konkav" : "glatt");

// ── Rollen ───────────────────────────────────────────────────────────────────────────────────────────────

// Rolle → Flächen-Tags eines Körpers: die Bezugsflächen seines Erzeugers (z. B. „deckel-aussen“) und – additiv, sobald
// C2 sie speichert – die Rollen der Befehle (Koerper.rollen). Gleiche Namen fassen die Tags zusammen.
export function rollenVon(o: SzObjekt): Map<string, Tag[]> {
  return new Map(rollenLesen(o).map((r) => [r.name, r.tags]));
}

// ── Netz-Rechnungen für messen ───────────────────────────────────────────────────────────────────────────

// Abstand eines Punkts (lokal) zu einer Fläche bzw. Kante des Netzes
export function abstandZuFlaeche(netz: Netz, tag: Tag, q: Vec3): number {
  const f = netz.flaechen.find((x) => x.tag === tag);
  if (!f) return Infinity;
  let best = Infinity;
  for (let i = f.start; i + 2 < f.start + f.anzahl; i += 3) {
    const c = naechsterAufDreieck(q, punktAus(netz.positionen, netz.indizes[i]!), punktAus(netz.positionen, netz.indizes[i + 1]!), punktAus(netz.positionen, netz.indizes[i + 2]!));
    best = Math.min(best, len(sub(q, c)));
  }
  return best;
}
export function abstandZuKante(netz: Netz, tag: Tag, q: Vec3): number {
  const e = netz.kanten.find((x) => x.tag === tag);
  if (!e) return Infinity;
  let best = Infinity;
  for (let i = 0; i + 5 < e.punkte.length; i += 3) best = Math.min(best, abstandStrecke(q, punktAus(e.punkte, i / 3), punktAus(e.punkte, i / 3 + 1)));
  return best;
}

// Nächstes Dreieck eines Netzes zu einem Punkt: Index, Fußpunkt, Abstand (lokal)
export function naechstesDreieck(positionen: ArrayLike<number>, indizes: ArrayLike<number>, q: Vec3): { dreieck: number; punkt: Vec3; abstand: number } | null {
  let best: { dreieck: number; punkt: Vec3; abstand: number } | null = null;
  for (let i = 0; i + 2 < indizes.length; i += 3) {
    const c = naechsterAufDreieck(q, punktAus(positionen, indizes[i]!), punktAus(positionen, indizes[i + 1]!), punktAus(positionen, indizes[i + 2]!));
    const d = len(sub(q, c));
    if (!best || d < best.abstand) best = { dreieck: i / 3, punkt: c, abstand: d };
  }
  return best;
}

export function dreieckNormale(positionen: ArrayLike<number>, indizes: ArrayLike<number>, dreieck: number): Vec3 {
  const a = punktAus(positionen, indizes[3 * dreieck]!);
  return norm(cross(sub(punktAus(positionen, indizes[3 * dreieck + 1]!), a), sub(punktAus(positionen, indizes[3 * dreieck + 2]!), a)));
}

// Strahl durchs Netz: der erste Austritt (Dreiecksnormale mit dem Strahl) hinter dem Start – Möller–Trumbore
export function strahlAustritt(positionen: ArrayLike<number>, indizes: ArrayLike<number>, start: Vec3, richtung: Vec3, minT = 1e-6): { t: number; dreieck: number } | null {
  let best: { t: number; dreieck: number } | null = null;
  for (let i = 0; i + 2 < indizes.length; i += 3) {
    const a = punktAus(positionen, indizes[i]!);
    const e1 = sub(punktAus(positionen, indizes[i + 1]!), a);
    const e2 = sub(punktAus(positionen, indizes[i + 2]!), a);
    const h = cross(richtung, e2);
    const det = dot(e1, h);
    if (Math.abs(det) < 1e-14) continue;
    const f = 1 / det;
    const s = sub(start, a);
    const u = f * dot(s, h);
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const qv = cross(s, e1);
    const v = f * dot(richtung, qv);
    if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const t = f * dot(e2, qv);
    if (t <= minT || (best && t >= best.t)) continue;
    if (dot(cross(e1, e2), richtung) <= 0) continue; // Eintritt: weiter
    best = { t, dreieck: i / 3 };
  }
  return best;
}

// Volumen-Schwerpunkt eines geschlossenen Netzes (Tetraeder zum Ursprung; lokal)
export function schwerpunkt(positionen: ArrayLike<number>, indizes: ArrayLike<number>): { volumen: number; punkt: Vec3 } | null {
  let v = 0;
  const s: Vec3 = [0, 0, 0];
  for (let i = 0; i + 2 < indizes.length; i += 3) {
    const a = punktAus(positionen, indizes[i]!);
    const b = punktAus(positionen, indizes[i + 1]!);
    const c = punktAus(positionen, indizes[i + 2]!);
    const t = dot(a, cross(b, c)) / 6;
    v += t;
    for (let d = 0; d < 3; d++) s[d]! += ((a[d]! + b[d]! + c[d]!) / 4) * t;
  }
  if (Math.abs(v) < 1e-12) return null;
  return { volumen: v, punkt: [s[0] / v, s[1] / v, s[2] / v] };
}

// Tag des Dreiecks im Netz eines Körpers (über die Bereiche)
export function dreieckFlaeche(netz: Netz, dreieck: number): Tag | null {
  const i = dreieck * 3;
  for (const f of netz.flaechen) if (i >= f.start && i < f.start + f.anzahl) return f.tag;
  return null;
}

// ── Netzkörper ───────────────────────────────────────────────────────────────────────────────────────────

// Prüfung eines Netzes (Netz-Prüfdienst, im Worker) – je Netz einmal; Netzdaten sind unveränderlich
const pruefungen = new WeakMap<NetzDaten, Promise<NetzPruefung>>();
export function netzPruefungVon(n: NetzDaten): Promise<NetzPruefung> {
  let p = pruefungen.get(n);
  if (!p) {
    p = netzDienst().anfrage("pruefen", { netz: n });
    pruefungen.set(n, p);
    p.catch(() => pruefungen.delete(n));
  }
  return p;
}

const SELBST_MAX = 1000; // so viele sich schneidende Dreieckspaare zählt selbstueberschneidungen höchstens
const SELBST_DREIECKE_MAX = 400_000; // darüber zu teuer für einen Aufruf: −1

// Sich schneidende Dreieckspaare ohne gemeinsamen Eckpunkt (Raster über die Hüllen, je Paar: eine Kante des einen
// durchstößt das andere). Gleiche Ebene zählt nicht. Höchstens SELBST_MAX; −1 bei zu großen Netzen.
export function selbstueberschneidungen(p: ArrayLike<number>, ix: ArrayLike<number>): number {
  const n = Math.floor(ix.length / 3);
  if (n > SELBST_DREIECKE_MAX) return -1;
  if (n < 2) return 0;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let kanteSumme = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 3; j++) {
      const q = punktAus(p, ix[3 * i + j]!);
      for (let d = 0; d < 3; d++) (min[d] = Math.min(min[d]!, q[d]!)), (max[d] = Math.max(max[d]!, q[d]!));
    }
    kanteSumme += len(sub(punktAus(p, ix[3 * i + 1]!), punktAus(p, ix[3 * i]!)));
  }
  const zelle = Math.max(kanteSumme / n, len(sub(max, min)) / 256, 1e-6);
  const nx = (v: number, d: number) => Math.floor((v - min[d]!) / zelle);
  const raster = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const a = punktAus(p, ix[3 * i]!), b = punktAus(p, ix[3 * i + 1]!), c = punktAus(p, ix[3 * i + 2]!);
    const lo = [0, 1, 2].map((d) => nx(Math.min(a[d]!, b[d]!, c[d]!), d));
    const hi = [0, 1, 2].map((d) => nx(Math.max(a[d]!, b[d]!, c[d]!), d));
    for (let x = lo[0]!; x <= hi[0]!; x++) for (let y = lo[1]!; y <= hi[1]!; y++) for (let z = lo[2]!; z <= hi[2]!; z++) {
      const s = `${x},${y},${z}`;
      const l = raster.get(s);
      if (l) l.push(i);
      else raster.set(s, [i]);
    }
  }
  const gesehen = new Set<number>();
  let zahl = 0;
  const durchstoesst = (p0: Vec3, p1: Vec3, a: Vec3, b: Vec3, c: Vec3) => {
    const d = sub(p1, p0);
    const e1 = sub(b, a), e2 = sub(c, a);
    const h = cross(d, e2);
    const det = dot(e1, h);
    if (Math.abs(det) < 1e-14) return false;
    const f = 1 / det, s = sub(p0, a);
    const u = f * dot(s, h);
    if (u < 0 || u > 1) return false;
    const q = cross(s, e1);
    const v = f * dot(d, q);
    if (v < 0 || u + v > 1) return false;
    const t = f * dot(e2, q);
    return t > 1e-9 && t < 1 - 1e-9;
  };
  for (const liste of raster.values()) {
    for (let x = 0; x < liste.length; x++) {
      for (let y = x + 1; y < liste.length; y++) {
        const i = liste[x]!, j = liste[y]!;
        const schluessel = i < j ? i * n + j : j * n + i;
        if (gesehen.has(schluessel)) continue;
        gesehen.add(schluessel);
        const ei = [ix[3 * i]!, ix[3 * i + 1]!, ix[3 * i + 2]!];
        const ej = [ix[3 * j]!, ix[3 * j + 1]!, ix[3 * j + 2]!];
        if (ei.some((v) => ej.includes(v))) continue;
        const ti = ei.map((v) => punktAus(p, v)) as [Vec3, Vec3, Vec3];
        const tj = ej.map((v) => punktAus(p, v)) as [Vec3, Vec3, Vec3];
        const schneiden = [0, 1, 2].some((k0) => durchstoesst(ti[k0]!, ti[(k0 + 1) % 3]!, ...tj) || durchstoesst(tj[k0]!, tj[(k0 + 1) % 3]!, ...ti));
        if (schneiden && ++zahl >= SELBST_MAX) return zahl;
      }
    }
  }
  return zahl;
}
