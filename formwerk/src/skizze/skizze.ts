// Skizzen – reine Operationen auf dem Modell (daten/schema.ts SkizzenModell), ohne Kern und ohne
// Oberfläche. Ein Modell ist unveränderlich: jede Operation liefert ein neues (ungeänderte Teile werden geteilt).
//
// - Zeichnen: Rechteck = 4 Linien mit geteilten Ecken + automatisch waagrecht ×2 / senkrecht ×2; Kreis = 1 Element;
//   Polylinie = Linien (und tangentiale Bögen) mit geteilten Punkten; Bogen = Mittelpunkt + 2 Endpunkte.
// - Löschen: Elemente samt ihren Bedingungen, Maßen und nur ihnen gehörenden Punkten.
// - Trimmen: das Teilstück zwischen den benachbarten Schnittpunkten fällt weg (geom2d), neue Endpunkte bekommen
//   punktAufKurve am schneidenden Element bzw. deckungsgleich mit einem Punkt, der dort schon liegt.
// - Szene: Skizze einer Ebene finden (gleiche Ebene und gleicher Bezug), Objekte anlegen, Ebenen ↔ Welt.

import type { Ebene, Info, KantenInfo, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { ebenenSchluessel } from "../app/regionen.ts";
import { ohneObjekte as ohneObjekteIntern, type Szene, type SzObjekt } from "../szene/szene.ts";
import { anwenden, aufEbene, ausEbene, einheit, kreuz, laenge, minus, normaleAnwenden, punkt as skalar, richtungAnwenden } from "../werkzeuge/mathe.ts";
import * as G from "./geom2d.ts";
import { type BedingungsArt, leeresModell, type SkElement, type SkizzenModell, type SkPunkt } from "./modell.ts";
import { tr } from "../sprache/sprache.ts";

export type SkizzenObjekt = Extract<SzObjekt, { art: "skizze" }>;
export type SkizzenBezug = NonNullable<SkizzenObjekt["bezug"]>;
export type UV = readonly [number, number];

// ── Ebene ↔ Welt ─────────────────────────────────────────────────────────────────────────────────────────────────
export const uvVon = (e: Ebene, p: Vec3): UV => aufEbene(e, p);
export const weltVon = (e: Ebene, p: UV): Vec3 => ausEbene(e, p[0], p[1]);
// Rahmen der Ebene als Matrix (Spalten x, v = n × x, n, Ursprung) – Ebenenkoordinaten (u, v, 0) → Welt
export function ebenenMatrix(e: Ebene): Matrix4 {
  const y = kreuz(e.normale, e.xRichtung);
  return [...e.xRichtung, 0, ...y, 0, ...e.normale, 0, ...e.ursprung, 1] as Matrix4;
}

// ── Lesen ────────────────────────────────────────────────────────────────────────────────────────────────────────
export function punktLage(m: SkizzenModell, n: number): UV {
  const p = m.punkte.find((x) => x.n === n);
  if (!p) throw new Error(tr`Skizzenpunkt ${n} fehlt`);
  return [p.u, p.v];
}
export const elementVon = (m: SkizzenModell, n: number): SkElement | undefined => m.elemente.find((e) => e.n === n);

// Geometrie eines Elements für geom2d (Bogen gegen den Uhrzeigersinn von a nach b, r = |a − m|)
export function formVon(m: SkizzenModell, e: SkElement): G.Form2 {
  if (e.art === "linie") return { art: "linie", a: punktLage(m, e.p[0]), b: punktLage(m, e.p[1]) };
  const mitte = punktLage(m, e.p[0]);
  if (e.art === "kreis") return { art: "kreis", m: mitte, r: e.r ?? 0 };
  const a = punktLage(m, e.p[1]);
  return { art: "bogen", m: mitte, r: G.abstand(mitte, a), a, b: punktLage(m, e.p[2]) };
}

// ── Bauen (kopiert das Modell einmal, dann wird angehängt) ─────────────────────────────────────────────────────────
export class Bau {
  modell: SkizzenModell;
  readonly neu: number[] = []; // neu angelegte Elemente
  constructor(m: SkizzenModell) {
    this.modell = { ...m, punkte: [...m.punkte], elemente: [...m.elemente], bedingungen: [...m.bedingungen], masse: [...m.masse] };
  }
  nummer(): number {
    const n = this.modell.naechste;
    this.modell.naechste = n + 1;
    return n;
  }
  punkt(p: UV, hilfs = false): number {
    const n = this.nummer();
    this.modell.punkte.push({ n, u: G.glatt(p[0]) + 0, v: G.glatt(p[1]) + 0, ...(hilfs && { hilfs: true as const }) });
    return n;
  }
  linie(a: number, b: number, hilfs = false): number {
    const n = this.nummer();
    this.modell.elemente.push({ n, art: "linie", p: [a, b], ...(hilfs && { hilfs: true as const }) });
    this.neu.push(n);
    return n;
  }
  kreis(m: number, r: number, hilfs = false): number {
    const n = this.nummer();
    this.modell.elemente.push({ n, art: "kreis", p: [m], r, ...(hilfs && { hilfs: true as const }) });
    this.neu.push(n);
    return n;
  }
  bogen(m: number, a: number, b: number, hilfs = false): number {
    const n = this.nummer();
    this.modell.elemente.push({ n, art: "bogen", p: [m, a, b], ...(hilfs && { hilfs: true as const }) });
    this.neu.push(n);
    return n;
  }
  bedingung(art: BedingungsArt, refs: number[], auto = false): number {
    const n = this.nummer();
    this.modell.bedingungen.push({ n, art, refs, ...(auto && { auto: true as const }) });
    return n;
  }
}

// Rechteck aus zwei Gegenecken (Ebenenkoordinaten): 4 Punkte, 4 Linien unten → rechts → oben → links, automatisch
// waagrecht (unten, oben) und senkrecht (rechts, links)
export function rechteckZeichnen(m: SkizzenModell, p: UV, q: UV): { modell: SkizzenModell; elemente: number[] } {
  const u0 = Math.min(p[0], q[0]), u1 = Math.max(p[0], q[0]), v0 = Math.min(p[1], q[1]), v1 = Math.max(p[1], q[1]);
  const b = new Bau(m);
  const e = [b.punkt([u0, v0]), b.punkt([u1, v0]), b.punkt([u1, v1]), b.punkt([u0, v1])];
  const l = [b.linie(e[0], e[1]), b.linie(e[1], e[2]), b.linie(e[2], e[3]), b.linie(e[3], e[0])];
  b.bedingung("waagrecht", [l[0]], true);
  b.bedingung("senkrecht", [l[1]], true);
  b.bedingung("waagrecht", [l[2]], true);
  b.bedingung("senkrecht", [l[3]], true);
  return { modell: b.modell, elemente: b.neu };
}

export function kreisZeichnen(m: SkizzenModell, mitte: UV, r: number): { modell: SkizzenModell; elemente: number[] } {
  const b = new Bau(m);
  b.kreis(b.punkt(mitte), r);
  return { modell: b.modell, elemente: b.neu };
}

// Bogen: Mittelpunkt, a, b (gegen den Uhrzeigersinn). `start`: vorhandener Punkt, der als a bzw. b dient (tangentialer
// Anschluss teilt den Punkt; `umgekehrt` sagt, ob er b ist)
export function bogenZeichnen(m: SkizzenModell, bogen: G.Form2 & { art: "bogen" }, o: { start?: number; umgekehrt?: boolean } = {}): { modell: SkizzenModell; elemente: number[] } {
  const b = new Bau(m);
  const mitte = b.punkt(bogen.m);
  const pa = o.start !== undefined && !o.umgekehrt ? o.start : b.punkt(bogen.a);
  const pb = o.start !== undefined && o.umgekehrt ? o.start : b.punkt(bogen.b);
  b.bogen(mitte, pa, pb);
  return { modell: b.modell, elemente: b.neu };
}

// Segment einer Polylinie: Linie zum Punkt oder tangentialer Bogen zum Punkt
export type PolySegment = { art: "linie"; nach: UV } | { art: "bogen"; nach: UV; bogen: G.Form2 & { art: "bogen" }; umgekehrt: boolean };
// Polylinie ab `start`: Linien und Bögen mit geteilten Punkten; `geschlossen`: das letzte Segment endet im Startpunkt
export function polylinieZeichnen(m: SkizzenModell, start: UV, segmente: readonly PolySegment[], geschlossen: boolean): { modell: SkizzenModell; elemente: number[] } {
  const b = new Bau(m);
  const erster = b.punkt(start);
  let vorher = erster;
  segmente.forEach((s, i) => {
    const letztes = i === segmente.length - 1;
    const ende = letztes && geschlossen ? erster : b.punkt(s.nach);
    if (s.art === "linie") b.linie(vorher, ende);
    else {
      const mitte = b.punkt(s.bogen.m);
      if (s.umgekehrt) b.bogen(mitte, ende, vorher);
      else b.bogen(mitte, vorher, ende);
    }
    vorher = ende;
  });
  return { modell: b.modell, elemente: b.neu };
}

// Gerades Langloch aus zwei Mittelpunkten und Radius (= halbe Breite): 2 parallele Linien + 2 Halbkreisbögen (CCW)
// mit automatischen Bedingungen (tangential, gleich; waagrecht/senkrecht wenn achsparallel).
export function langlochZeichnen(m: SkizzenModell, a: UV, b: UV, radius: number): { modell: SkizzenModell; elemente: number[] } {
  if (!(radius > G.EPS)) throw new Error(tr("Breite des Langlochs muss größer als 0 sein"));
  const l = G.abstand(a, b);
  if (l <= G.EPS) return kreisZeichnen(m, a, radius);
  const tx = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l;
  const nx = -ty, ny = tx;
  const bau = new Bau(m);
  const ca = bau.punkt(a), cb = bau.punkt(b);
  const p1 = bau.punkt([a[0] - nx * radius, a[1] - ny * radius]);
  const p2 = bau.punkt([b[0] - nx * radius, b[1] - ny * radius]);
  const p3 = bau.punkt([b[0] + nx * radius, b[1] + ny * radius]);
  const p4 = bau.punkt([a[0] + nx * radius, a[1] + ny * radius]);
  const l1 = bau.linie(p1, p2);
  const b1 = bau.bogen(cb, p2, p3);
  const l2 = bau.linie(p3, p4);
  const b2 = bau.bogen(ca, p4, p1);
  bau.bedingung("tangential", [l1, b1], true);
  bau.bedingung("tangential", [l2, b1], true);
  bau.bedingung("tangential", [l2, b2], true);
  bau.bedingung("tangential", [l1, b2], true);
  bau.bedingung("gleich", [b1, b2], true);
  if (Math.abs(b[1] - a[1]) <= 1e-6) bau.bedingung("waagrecht", [l1], true);
  else if (Math.abs(b[0] - a[0]) <= 1e-6) bau.bedingung("senkrecht", [l1], true);
  return { modell: bau.modell, elemente: bau.neu };
}

// Regelmäßiges Vieleck (3..64 Ecken): `radius` ist je nach `art` der Inkreisradius (= halbe Schlüsselweite, Standard)
// oder der Umkreisradius. Gestrichelter Umkreis (hilfs: true) + punktAufKurve je Ecke + (N-1)× gleich auf den Seiten
// (exakt 4 Freiheitsgrade, bei winkelGrad = 0 zusätzlich waagrecht auf Seite 0 ⇒ 3 Freiheitsgrade, 0 Überbestimmungen).
export function vieleckZeichnen(
  m: SkizzenModell,
  mitte: UV,
  radius: number,
  ecken: number,
  o: { art?: "innen" | "aussen"; winkelGrad?: number } = {},
): { modell: SkizzenModell; elemente: number[] } {
  const n = Math.round(ecken);
  if (!Number.isInteger(n) || n < 3 || n > 64) throw new Error(tr("Eckenzahl muss zwischen 3 und 64 liegen"));
  if (!(radius > G.EPS)) throw new Error(tr("Größe des Vielecks muss größer als 0 sein"));
  const art = o.art ?? "innen";
  const rUmkreis = art === "innen" ? radius / Math.cos(Math.PI / n) : radius;
  const winkelGrad = o.winkelGrad ?? 0;
  const w0 = (winkelGrad * Math.PI) / 180 - Math.PI / 2 + Math.PI / n;
  const bau = new Bau(m);
  const pm = bau.punkt(mitte);
  const kr = bau.kreis(pm, rUmkreis, true);
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const w = w0 + (2 * Math.PI * i) / n;
    pts.push(bau.punkt([mitte[0] + rUmkreis * Math.cos(w), mitte[1] + rUmkreis * Math.sin(w)]));
  }
  const linien: number[] = [];
  for (let i = 0; i < n; i++) linien.push(bau.linie(pts[i], pts[(i + 1) % n]));
  for (const pt of pts) bau.bedingung("punktAufKurve", [pt, kr], true);
  for (let i = 0; i < n - 1; i++) bau.bedingung("gleich", [linien[i], linien[i + 1]], true);
  if (Math.abs(winkelGrad % 360) <= 1e-6) bau.bedingung("waagrecht", [linien[0]], true);
  return { modell: bau.modell, elemente: bau.neu };
}

// Linearmuster in einer Skizze: kopiert gewählte Elemente auf ein 1D- oder 2D-Gitter (bis 200 Kopien).
export function musterLinearInSkizze(
  m: SkizzenModell,
  elemente: readonly number[],
  o: { anzahlX: number; abstandX: number; anzahlY?: number; abstandY?: number },
): { modell: SkizzenModell; elemente: number[] } | { fehler: string } {
  const gueltig = new Set(m.elemente.map((e) => e.n));
  const ids = [...new Set(elemente)].filter((n) => gueltig.has(n));
  if (!ids.length) return { fehler: tr("Mindestens ein Element für das Muster wählen") };
  const nx = Math.round(o.anzahlX);
  const ny = Math.round(o.anzahlY ?? 1);
  if (nx < 1 || ny < 1 || nx * ny < 2 || nx * ny > 200) return { fehler: tr("Anzahl muss zwischen 2 und 200 liegen") };
  if (!Number.isFinite(o.abstandX) || !Number.isFinite(o.abstandY ?? 0)) return { fehler: tr("Abstand muss eine endliche Zahl sein") };
  const dx = o.abstandX, dy = o.abstandY ?? 0;
  if (ny === 1 ? Math.hypot(dx, dy) <= G.EPS : (nx > 1 && Math.abs(dx) <= G.EPS) || Math.abs(dy) <= G.EPS) return { fehler: tr("Abstand darf nicht 0 sein") };
  const bau = new Bau(m);
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      if (ix === 0 && iy === 0) continue;
      const offX = ix * dx, offY = ny === 1 ? ix * dy : iy * dy;
      const pMap = new Map<number, number>();
      const pt = (pn: number): number => {
        let neu = pMap.get(pn);
        if (neu === undefined) {
          const p = punktLage(m, pn);
          neu = bau.punkt([p[0] + offX, p[1] + offY]);
          pMap.set(pn, neu);
        }
        return neu;
      };
      for (const id of ids) {
        const e = elementVon(m, id)!;
        const hilfs = !!e.hilfs;
        if (e.art === "linie") bau.linie(pt(e.p[0]), pt(e.p[1]), hilfs);
        else if (e.art === "kreis") {
          const kn = bau.kreis(pt(e.p[0]), e.r ?? 0, hilfs);
          bau.bedingung("gleich", [e.n, kn], true);
        } else {
          bau.bogen(pt(e.p[0]), pt(e.p[1]), pt(e.p[2]), hilfs);
        }
      }
    }
  }
  return { modell: bau.modell, elemente: bau.neu };
}

// Kreismuster in einer Skizze: dreht gewählte Elemente um `mitte` (bis 200 Kopien).
export function musterKreisInSkizze(
  m: SkizzenModell,
  elemente: readonly number[],
  o: { mitte: UV; anzahl: number; winkelGrad?: number },
): { modell: SkizzenModell; elemente: number[] } | { fehler: string } {
  const gueltig = new Set(m.elemente.map((e) => e.n));
  const ids = [...new Set(elemente)].filter((n) => gueltig.has(n));
  if (!ids.length) return { fehler: tr("Mindestens ein Element für das Muster wählen") };
  const anzahl = Math.round(o.anzahl);
  if (anzahl < 2 || anzahl > 200) return { fehler: tr("Anzahl muss zwischen 2 und 200 liegen") };
  const gesamt = o.winkelGrad ?? 360;
  if (!Number.isFinite(gesamt) || Math.abs(gesamt) <= 1e-6) return { fehler: tr("Winkel darf nicht 0° sein") };
  const voll = Math.abs(Math.abs(gesamt) - 360) <= 1e-6;
  const schritt = voll ? (Math.sign(gesamt) * 2 * Math.PI) / anzahl : ((gesamt * Math.PI) / 180) / (anzahl - 1);
  const [cx, cy] = o.mitte;
  const bau = new Bau(m);
  for (let k = 1; k < anzahl; k++) {
    const w = k * schritt;
    const cos = Math.cos(w), sin = Math.sin(w);
    const pMap = new Map<number, number>();
    const pt = (pn: number): number => {
      let neu = pMap.get(pn);
      if (neu === undefined) {
        const p = punktLage(m, pn);
        const rx = p[0] - cx, ry = p[1] - cy;
        if (Math.hypot(rx, ry) <= 1e-6) neu = pn;
        else neu = bau.punkt([cx + rx * cos - ry * sin, cy + rx * sin + ry * cos]);
        pMap.set(pn, neu);
      }
      return neu;
    };
    for (const id of ids) {
      const e = elementVon(m, id)!;
      const hilfs = !!e.hilfs;
      if (e.art === "linie") bau.linie(pt(e.p[0]), pt(e.p[1]), hilfs);
      else if (e.art === "kreis") {
        const kn = bau.kreis(pt(e.p[0]), e.r ?? 0, hilfs);
        bau.bedingung("gleich", [e.n, kn], true);
      } else {
        bau.bogen(pt(e.p[0]), pt(e.p[1]), pt(e.p[2]), hilfs);
      }
    }
  }
  return { modell: bau.modell, elemente: bau.neu };
}

// Konstruktionsgeometrie (hilfs: true) an gewählten Elementen umschalten (oder auf `ziel` setzen)
export function konstruktionUmschalten(m: SkizzenModell, elemente: readonly number[], ziel?: boolean): { modell: SkizzenModell; geaendert: number[]; an: boolean } {
  const gueltig = new Set(m.elemente.map((e) => e.n));
  const ids = [...new Set(elemente)].filter((n) => gueltig.has(n));
  if (!ids.length) return { modell: m, geaendert: [], an: ziel ?? false };
  const satz = new Set(ids);
  const an = ziel !== undefined ? ziel : m.elemente.some((e) => satz.has(e.n) && !e.hilfs);
  const neu = m.elemente.map((e): SkElement => {
    if (!satz.has(e.n)) return e;
    if (an) return e.hilfs ? e : { ...e, hilfs: true as const };
    if (!e.hilfs) return e;
    const { hilfs: _h, ...rest } = e;
    return rest as SkElement;
  });
  return { modell: { ...m, elemente: neu }, geaendert: ids, an };
}

// Elemente an einer Linie der Skizze spiegeln: gespiegelte Linien, Kreise (gleich) und Bögen (Laufrichtung gedreht,
// bleibt gegen den Uhrzeigersinn) + symmetrisch-Bedingungen für Punkte abseits der Achse. Punkte auf der Achse werden geteilt.
export function spiegelnInSkizze(m: SkizzenModell, elemente: readonly number[], achse: number): { modell: SkizzenModell; elemente: number[] } | { fehler: string } {
  const ax = elementVon(m, achse);
  if (!ax || ax.art !== "linie") return { fehler: tr("Spiegelachse muss eine Linie dieser Skizze sein") };
  const A = punktLage(m, ax.p[0]), B = punktLage(m, ax.p[1]);
  const l = G.abstand(A, B);
  if (!(l > G.EPS)) return { fehler: tr("Spiegelachse ist zu kurz") };
  const gueltig = new Set(m.elemente.map((e) => e.n));
  const ids = [...new Set(elemente)].filter((n) => n !== achse && gueltig.has(n));
  if (!ids.length) return { fehler: tr("Mindestens ein Element zum Spiegeln wählen") };
  const dx = (B[0] - A[0]) / l, dy = (B[1] - A[1]) / l;
  const bau = new Bau(m);
  const gespiegelt = new Map<number, number>();
  const symPaare: [number, number][] = [];
  const aufAchse: number[] = [];
  const schonAufAchse = new Set<number>([
    ax.p[0],
    ax.p[1],
    ...m.bedingungen.filter((b) => !b.vorschlag && b.art === "punktAufKurve" && b.refs[1] === achse).map((b) => b.refs[0]),
    ...m.bedingungen.filter((b) => !b.vorschlag && b.art === "fest").map((b) => b.refs[0]),
  ]);
  const spiegelPunkt = (n: number): number => {
    const schon = gespiegelt.get(n);
    if (schon !== undefined) return schon;
    const P = punktLage(m, n);
    const t = (P[0] - A[0]) * dx + (P[1] - A[1]) * dy;
    const fx = A[0] + t * dx, fy = A[1] + t * dy;
    if (G.abstand(P, [fx, fy]) <= 1e-6) {
      gespiegelt.set(n, n);
      if (!schonAufAchse.has(n)) {
        schonAufAchse.add(n);
        aufAchse.push(n);
      }
      return n;
    }
    const neu = bau.punkt([2 * fx - P[0], 2 * fy - P[1]]);
    gespiegelt.set(n, neu);
    symPaare.push([n, neu]);
    return neu;
  };
  for (const id of ids) {
    const e = elementVon(m, id)!;
    const hilfs = !!e.hilfs;
    if (e.art === "linie") bau.linie(spiegelPunkt(e.p[0]), spiegelPunkt(e.p[1]), hilfs);
    else if (e.art === "kreis") {
      const kNeu = bau.kreis(spiegelPunkt(e.p[0]), e.r ?? 0, hilfs);
      bau.bedingung("gleich", [e.n, kNeu], true);
    } else {
      bau.bogen(spiegelPunkt(e.p[0]), spiegelPunkt(e.p[2]), spiegelPunkt(e.p[1]), hilfs);
    }
  }
  for (const [alt, neu] of symPaare) bau.bedingung("symmetrisch", [alt, neu, achse], true);
  for (const pn of aufAchse) bau.bedingung("punktAufKurve", [pn, achse], true);
  return { modell: bau.modell, elemente: bau.neu };
}

// Kanten einer ebenen oder zylindrischen 3D-Fläche aus den Kern-Infos bestimmen
export function flaechenKanten(info: Info, flaechenTag: number): KantenInfo[] {
  const f = info.flaechen.find((x) => x.tag === flaechenTag);
  if (!f) return [];
  if (f.typ === "eben" && f.ebene) {
    const n = einheit(f.ebene.normale);
    const u = f.ebene.ursprung;
    const auf = (p: Vec3) => Math.abs(skalar(minus(p, u), n)) <= 1e-4;
    return info.kanten.filter((kt) => auf(kt.a) && auf(kt.b) && auf(kt.mitte));
  }
  if (f.typ === "zylinder" && f.achse) {
    const r = einheit(f.achse.richtung);
    const p0 = f.achse.punkt;
    const rad = f.achse.radius;
    return info.kanten.filter((kt) => {
      if (kt.typ !== "kreis" || !kt.kreis) return false;
      if (Math.abs(skalar(einheit(kt.kreis.normale), r)) < 1 - 1e-4) return false;
      if (Math.abs(kt.kreis.radius - rad) > 1e-3) return false;
      return laenge(kreuz(minus(kt.kreis.mitte, p0), r)) <= 1e-3;
    });
  }
  return [];
}

// 3D-Kanten eines Körpers senkrecht auf die Skizzenebene projizieren (Linien sowie parallele Kreise/Bögen).
// Bereits vorhandene deckungsgleiche Elemente werden übersprungen; Punkte werden auf 1e-5 mm geteilt.
export function kantenProjizierenInSkizze(
  m: SkizzenModell,
  ebene: Ebene,
  kanten: readonly KantenInfo[],
  platzierung: Matrix4,
  o: { hilfs?: boolean; fest?: boolean } = {},
): { modell: SkizzenModell; elemente: number[]; uebersprungen: number } {
  const hilfs = !!o.hilfs;
  const fest = o.fest !== false;
  const bau = new Bau(m);
  const punkte = new Map<string, number>();
  const schluessel = (uv: UV) => `${Math.round(uv[0] * 1e5)},${Math.round(uv[1] * 1e5)}`;
  for (const p of m.punkte) punkte.set(schluessel([p.u, p.v]), p.n);
  const festePunkte = new Set(m.bedingungen.filter((b) => b.art === "fest" && !b.vorschlag).map((b) => b.refs[0]));
  const neuPunkte = new Set<number>();
  const punkt = (uv: UV): number => {
    const s = schluessel(uv);
    let n = punkte.get(s);
    if (n === undefined) {
      n = bau.punkt(uv);
      punkte.set(s, n);
      neuPunkte.add(n);
    }
    return n;
  };
  const nah = (a: UV, b: UV) => G.abstand(a, b) <= 1e-4;
  const doppelt = (f: G.Form2): boolean =>
    bau.modell.elemente.some((e) => {
      const g = formVon(bau.modell, e);
      if (g.art !== f.art) return false;
      if (f.art === "linie" && g.art === "linie") return (nah(f.a, g.a) && nah(f.b, g.b)) || (nah(f.a, g.b) && nah(f.b, g.a));
      if (f.art === "kreis" && g.art === "kreis") return nah(f.m, g.m) && Math.abs(f.r - g.r) <= 1e-4;
      if (f.art === "bogen" && g.art === "bogen") return nah(f.m, g.m) && Math.abs(f.r - g.r) <= 1e-4 && nah(f.a, g.a) && nah(f.b, g.b);
      return false;
    });
  let uebersprungen = 0;
  const en = einheit(ebene.normale);
  for (const kt of kanten) {
    if (kt.typ === "linie") {
      const ua = uvVon(ebene, anwenden(platzierung, kt.a));
      const ub = uvVon(ebene, anwenden(platzierung, kt.b));
      if (G.abstand(ua, ub) <= 1e-4) {
        uebersprungen++;
        continue;
      }
      if (doppelt({ art: "linie", a: ua, b: ub })) continue;
      bau.linie(punkt(ua), punkt(ub), hilfs);
      continue;
    }
    if (kt.typ === "kreis" && kt.kreis) {
      const kn = einheit(normaleAnwenden(platzierung, kt.kreis.normale));
      if (Math.abs(skalar(kn, en)) < 1 - 1e-4) {
        uebersprungen++;
        continue;
      }
      const uc = uvVon(ebene, anwenden(platzierung, kt.kreis.mitte));
      const ua = uvVon(ebene, anwenden(platzierung, kt.a));
      const ub = uvVon(ebene, anwenden(platzierung, kt.b));
      const r = G.abstand(uc, ua) > 1e-4 ? G.abstand(uc, ua) : kt.kreis.radius * laenge(richtungAnwenden(platzierung, [1, 0, 0]));
      if (!(r > 1e-4)) {
        uebersprungen++;
        continue;
      }
      if (G.abstand(ua, ub) <= 1e-4) {
        if (doppelt({ art: "kreis", m: uc, r })) continue;
        bau.kreis(punkt(uc), r, hilfs);
      } else {
        const um = uvVon(ebene, anwenden(platzierung, kt.mitte));
        const f1: G.Bogen = { art: "bogen", m: uc, r, a: ua, b: ub };
        const f2: G.Bogen = { art: "bogen", m: uc, r, a: ub, b: ua };
        const f = G.naechster(f1, um).abstand <= G.naechster(f2, um).abstand ? f1 : f2;
        if (doppelt(f)) continue;
        bau.bogen(punkt(uc), punkt(f.a), punkt(f.b), hilfs);
      }
      continue;
    }
    uebersprungen++;
  }
  if (fest) {
    for (const pn of neuPunkte) {
      if (!festePunkte.has(pn)) {
        bau.bedingung("fest", [pn], true);
        festePunkte.add(pn);
      }
    }
  }
  return { modell: bau.modell, elemente: bau.neu, uebersprungen };
}

// ── Löschen ──────────────────────────────────────────────────────────────────────────────────────────────────────
// Elemente samt Bedingungen und Maßen, die auf sie (oder auf mitgelöschte Punkte) zeigen, und Punkte, die kein übriges
// Element mehr braucht. Bedingungen/Maße in `auchBedingungen` fallen ebenfalls weg. `entfernt`: weggefallene
// Bedingungen und Maße (ohne die ausdrücklich gelöschten)
export function loeschen(m: SkizzenModell, elemente: Iterable<number>, auchBedingungen: Iterable<number> = []): { modell: SkizzenModell; entfernt: number } {
  const weg = new Set(elemente);
  const bedWeg = new Set(auchBedingungen);
  const bleiben = m.elemente.filter((e) => !weg.has(e.n));
  const gebraucht = new Set(bleiben.flatMap((e) => e.p));
  const punkteWeg = new Set(m.punkte.filter((p) => !gebraucht.has(p.n) && m.elemente.some((e) => weg.has(e.n) && e.p.includes(p.n))).map((p) => p.n));
  // Versatz-Maße hängen auch an ihrer ganzen Kette (Quellen und Ziele)
  const trifft = (b: { refs: number[]; quellen?: number[]; ziele?: number[] }) => [...b.refs, ...(b.quellen ?? []), ...(b.ziele ?? [])].some((r) => weg.has(r) || punkteWeg.has(r));
  let entfernt = 0;
  const filtern = <T extends { n: number; refs: number[] }>(liste: T[]) =>
    liste.filter((b) => {
      if (bedWeg.has(b.n)) return false;
      if (!trifft(b)) return true;
      entfernt++;
      return false;
    });
  const bedingungen = filtern(m.bedingungen), masse = filtern(m.masse);
  // Hilfspunkte ohne Element (virtuelle Ecke einer Rundung), an denen keine Bedingung mehr hängt, fallen mit weg
  const genannt = new Set([...bedingungen, ...masse].flatMap((b) => b.refs));
  const verwaist = (p: SkPunkt) => !gebraucht.has(p.n) && !genannt.has(p.n) && [...m.bedingungen, ...m.masse].some((b) => b.refs.includes(p.n));
  return {
    modell: { ...m, punkte: m.punkte.filter((p) => !punkteWeg.has(p.n) && !verwaist(p)), elemente: bleiben, bedingungen, masse },
    entfernt,
  };
}

// ── Trimmen ───────────────────────────────────────────────────────────────────────────────────────────────────
export interface TrimmStueck {
  element: number;
  form: G.Form2; // das Teilstück (zum Hervorheben)
  stueck: { von: number; bis: number } | null; // null: das ganze Element fällt weg
}

// Schnittparameter eines Elements mit allen anderen der Skizze (auch Hilfselementen); `wo` = Punkt und schneidendes
// Element je Parameter
function schnitteAuf(m: SkizzenModell, e: SkElement): { t: number; punkt: G.P2; mit: number }[] {
  const f = formVon(m, e);
  const aus: { t: number; punkt: G.P2; mit: number }[] = [];
  for (const x of m.elemente) {
    if (x.n === e.n) continue;
    for (const s of G.schnitte(f, formVon(m, x))) aus.push({ t: s.t1, punkt: s.punkt, mit: x.n });
  }
  return aus;
}

// Ende eines Parameterbereichs eines Elements (Linie 1, Bogen sweep, Kreis 2π)
const parameterEnde = (f: G.Form2) => (f.art === "linie" ? 1 : f.art === "bogen" ? G.sweep(f) : 2 * Math.PI);

// Teilstück unter dem Zeiger (Ebenenkoordinaten): zwischen den benachbarten Schnittpunkten
export function trimmStueck(m: SkizzenModell, n: number, zeiger: UV): TrimmStueck | null {
  const e = elementVon(m, n);
  if (!e) return null;
  const f = formVon(m, e);
  const ts = schnitteAuf(m, e).map((s) => s.t);
  const stueck = G.teilstueck(f, ts, zeiger);
  return { element: n, form: stueckForm(f, stueck), stueck };
}

// Das Teilstück als eigene Form (Hervorhebung): Linie zwischen den Parametern, sonst Bogen
function stueckForm(f: G.Form2, s: { von: number; bis: number } | null): G.Form2 {
  if (!s) return f;
  if (f.art === "linie") return { art: "linie", a: G.punktBei(f, s.von), b: G.punktBei(f, s.bis) };
  if (f.art === "bogen" && s.von <= 1e-12 && Math.abs(s.bis - parameterEnde(f)) <= 1e-12) return f;
  return { art: "bogen", m: f.m, r: f.r, a: G.punktBei(f, s.von), b: G.punktBei(f, s.bis) };
}

const gleich = (a: G.P2, b: G.P2) => G.abstand(a, b) <= 1e-9;

// Ein Klick: das Teilstück entfernen. Ohne Schnittpunkt fällt das ganze Element weg, ein Kreis mit zwei Schnitten wird
// Bogen. `entfernt`: mitgelöschte Bedingungen/Maße.
// `grenzen` (Strich): weitere Schnittstellen, die auf dem Element liegen – die Schnitte des Ausgangsmodells, damit ein
// Strich dieselben Stücke entfernt, die seine Vorschau zeigte, auch wenn ein vorheriges Stück einen Schnitt mitnahm.
export function trimmen(m: SkizzenModell, n: number, zeiger: UV, grenzen: readonly { punkt: G.P2; mit: number }[] = []): { modell: SkizzenModell; entfernt: number } | null {
  const e = elementVon(m, n);
  if (!e) return null;
  const f = formVon(m, e);
  const schnitte = schnitteAuf(m, e);
  for (const g of grenzen) {
    const q = G.naechster(f, g.punkt);
    if (q.abstand <= 1e-9 && !schnitte.some((x) => gleich(x.punkt, g.punkt))) schnitte.push({ t: q.t, punkt: g.punkt, mit: g.mit });
  }
  const stueck = G.teilstueck(f, schnitte.map((s) => s.t), zeiger);
  if (!stueck) return loeschen(m, [n]);
  const rest = G.trimmen(f, stueck);
  if (!rest.length) return loeschen(m, [n]);
  const b = new Bau(m);
  // Punkt für ein neues Ende: ein vorhandener Endpunkt des Elements, sonst ein neuer Punkt mit punktAufKurve am
  // schneidenden Element bzw. deckungsgleich mit einem Skizzenpunkt, der dort schon liegt
  const alteEnden = e.art === "linie" ? [e.p[0], e.p[1]] : e.art === "bogen" ? [e.p[1], e.p[2]] : [];
  const neuePunkte = new Map<string, number>();
  const endpunkt = (p: G.P2): number => {
    for (const a of alteEnden) if (gleich(punktLage(m, a), p)) return a;
    const schluessel = `${p[0]},${p[1]}`;
    const da = neuePunkte.get(schluessel);
    if (da !== undefined) return da;
    const neu = b.punkt(p);
    neuePunkte.set(schluessel, neu);
    const vorhanden = m.punkte.find((x) => gleich([x.u, x.v], p));
    if (vorhanden) b.bedingung("deckungsgleich", [neu, vorhanden.n], true);
    else {
      const s = schnitte.find((x) => gleich(x.punkt, p) && elementVon(m, x.mit)); // das schneidende Element gibt es noch
      if (s) b.bedingung("punktAufKurve", [neu, s.mit], true);
    }
    return neu;
  };
  const ersetzt: SkElement[] = rest.map((r, i) => {
    const nummer = i === 0 ? e.n : b.nummer();
    if (r.art === "linie") return { ...stripRadius(e), n: nummer, art: "linie", p: [endpunkt(r.a), endpunkt(r.b)] };
    if (r.art === "bogen") return { ...stripRadius(e), n: nummer, art: "bogen", p: [e.p[0], endpunkt(r.a), endpunkt(r.b)] };
    return { ...e, n: nummer };
  });
  const elemente = b.modell.elemente.flatMap((x) => (x.n === e.n ? ersetzt : [x]));
  // Punkte und Bedingungen des weggefallenen Stücks: alte Endpunkte, die niemand mehr braucht. Am gekürzten Element
  // gelten Richtung und Lage weiter (waagrecht, parallel, tangential, konzentrisch …), Größen nicht mehr: Maße (Länge,
  // Radius …), gleich, mittelpunkt und symmetrisch fallen weg. Ein zweites Stück (geteilte Linie) erbt waagrecht/senkrecht.
  const gebraucht = new Set(elemente.flatMap((x) => x.p));
  const punkteWeg = new Set(alteEnden.filter((p) => !gebraucht.has(p)));
  const GROESSE = new Set(["gleich", "mittelpunkt", "symmetrisch"]);
  let entfernt = 0;
  const filtern = <T extends { refs: number[]; art: string; quellen?: number[]; ziele?: number[] }>(liste: T[], mass: boolean) =>
    liste.filter((x) => {
      // ein Versatz, dessen Kette das Element enthält, löst sich (die Ziele werden freie Elemente)
      const weg = x.refs.some((r) => punkteWeg.has(r)) || (x.refs.includes(e.n) && (mass || GROESSE.has(x.art))) || !!x.quellen?.includes(e.n) || !!x.ziele?.includes(e.n);
      if (weg) entfernt++;
      return !weg;
    });
  const bedingungen = filtern(b.modell.bedingungen, false);
  if (ersetzt.length > 1)
    for (const x of b.modell.bedingungen.filter((y) => y.refs.length === 1 && y.refs[0] === e.n && (y.art === "waagrecht" || y.art === "senkrecht")))
      for (const zweit of ersetzt.slice(1)) bedingungen.push({ ...x, n: b.nummer(), refs: [zweit.n] });
  return {
    modell: { ...b.modell, punkte: b.modell.punkte.filter((p) => !punkteWeg.has(p.n)), elemente, bedingungen, masse: filtern(b.modell.masse, true) },
    entfernt,
  };
}
// ── Trimmen per Ziehen („Ziehen löscht alle überstrichenen“) ─────────────────────────────────────────────────
// Ein Strich: die Zeigerstellen des Zugs in Ebenenkoordinaten, je mit dem Element, über dem der Zeiger stand
export interface StrichPunkt {
  uv: UV;
  element?: number;
}
const stueckSchluessel = (t: TrimmStueck) => `${t.element}|${t.stueck ? `${t.stueck.von.toFixed(9)}|${t.stueck.bis.toFixed(9)}` : "ganz"}`;

// Alle Teilstücke, die der Strich überstreicht: wo die Strich-Polylinie ein Element kreuzt und wo der Zeiger auf einem
// stand – in Strichreihenfolge, jedes Stück einmal. Analytisch (geom2d), unabhängig davon, wie viele Bilder der Zug hatte.
export function ueberstricheneStuecke(m: SkizzenModell, strich: readonly StrichPunkt[]): TrimmStueck[] {
  const treffer: { ort: number; n: number; p: G.P2 }[] = [];
  strich.forEach((q, i) => {
    if (q.element !== undefined && elementVon(m, q.element)) treffer.push({ ort: i, n: q.element, p: q.uv });
    const r = strich[i + 1];
    if (!r || G.abstand(q.uv, r.uv) <= G.EPS) return;
    const seg: G.Linie = { art: "linie", a: q.uv, b: r.uv };
    for (const e of m.elemente) for (const s of G.schnitte(seg, formVon(m, e))) treffer.push({ ort: i + s.t1, n: e.n, p: s.punkt });
  });
  treffer.sort((a, b) => a.ort - b.ort);
  const aus: TrimmStueck[] = [];
  const da = new Set<string>();
  for (const t of treffer) {
    const st = trimmStueck(m, t.n, t.p);
    if (!st || da.has(stueckSchluessel(st))) continue;
    da.add(stueckSchluessel(st));
    aus.push(st);
  }
  return aus;
}

// Ein Punkt mitten im Teilstück (dort wird nach den vorigen Schnitten getrimmt)
function stueckMitte(f: G.Form2): G.P2 {
  if (f.art === "linie") return G.punktBei(f, 0.5);
  if (f.art === "bogen") return G.punktBei(f, G.sweep(f) / 2);
  return G.punktBei(f, 0);
}

// Die überstrichenen Stücke entfernen (ein Schritt). Reihenfolge: zuerst Stücke, die ein gewöhnlicher Klick jetzt genau
// so entfernen würde – dann sind die `klicks` (Element, Stelle) für Rezepte gleichwertig. Nimmt ein Stück einem anderen
// den Schnitt (Zyklus), gelten die Schnitte des Ausgangsmodells als Grenzen, damit genau die Vorschau wegfällt; dann ist
// `klicksGleich` false (ein Abspielen als Klicks entfernte mehr). null: nichts getroffen
export function trimmenStrich(m: SkizzenModell, stuecke: readonly TrimmStueck[]): { modell: SkizzenModell; entfernt: number; klicks: { n: number; p: UV }[]; klicksGleich: boolean } | null {
  // Grenzen aus dem Ausgangsmodell: alle Schnitte je getroffenem Element (gelten auch für seine Reststücke)
  const grenzenVon = new Map<number, { punkt: G.P2; mit: number }[]>();
  for (const st of stuecke) {
    const e = elementVon(m, st.element);
    if (e && !grenzenVon.has(e.n)) grenzenVon.set(e.n, schnitteAuf(m, e).map((x) => ({ punkt: x.punkt, mit: x.mit })));
  }
  let jetzt = m;
  let entfernt = 0;
  let klicksGleich = true;
  const klicks: { n: number; p: UV }[] = [];
  // Element, auf dem das Stück jetzt liegt (nach einer Teilung hat das zweite Stück eine neue Nummer)
  const elementIn = (mo: SkizzenModell, st: TrimmStueck, mitte: G.P2) => {
    const auf = (e: SkElement | undefined) => !!e && G.naechster(formVon(mo, e), mitte).abstand <= 1e-6;
    return auf(elementVon(mo, st.element)) ? st.element : mo.elemente.find((e) => auf(e))?.n;
  };
  const gleicheForm = (a: G.Form2, b: G.Form2) => a.art === b.art && G.endpunkte(a).every((p, i) => G.abstand(p, G.endpunkte(b)[i]) <= 1e-9);
  // passt ein gewöhnlicher Klick in `mo` genau auf das Stück?
  const passt = (mo: SkizzenModell, st: TrimmStueck) => {
    const n = elementIn(mo, st, stueckMitte(st.form));
    const t = n === undefined ? null : trimmStueck(mo, n, stueckMitte(st.form));
    return !!t && gleicheForm(t.form, st.form);
  };
  const offen = [...stuecke];
  while (offen.length) {
    // unter den passenden das Stück, nach dem die meisten übrigen noch passen (wer anderen den Schnitt liefert, zuletzt)
    // Passen danach alle übrigen, ist es das beste – dann nicht weiter suchen (sonst kubisch bei langen Strichen)
    let i = -1;
    let bestes = -1;
    for (let j = 0; j < offen.length && bestes < offen.length - 1; j++) {
      const st = offen[j];
      if (!passt(jetzt, st)) continue;
      const n = elementIn(jetzt, st, stueckMitte(st.form));
      const r = n === undefined ? null : trimmen(jetzt, n, stueckMitte(st.form));
      let danach = -1;
      if (r) {
        danach = 0;
        for (let k = 0; k < offen.length; k++) if (k !== j && passt(r.modell, offen[k])) danach++;
      }
      if (danach > bestes) [i, bestes] = [j, danach];
    }
    const treu = i >= 0;
    if (!treu) i = 0;
    const st = offen.splice(i, 1)[0];
    const mitte = stueckMitte(st.form);
    const n = elementIn(jetzt, st, mitte);
    if (n === undefined) continue; // schon mit einem vorigen Stück weggefallen
    const r = trimmen(jetzt, n, mitte, treu ? [] : grenzenVon.get(st.element));
    if (!r) continue;
    if (!treu) klicksGleich = false;
    jetzt = r.modell;
    entfernt += r.entfernt;
    klicks.push({ n, p: mitte });
  }
  return klicks.length ? { modell: jetzt, entfernt, klicks, klicksGleich } : null;
}

function stripRadius(e: SkElement): SkElement {
  const { r: _r, ...rest } = e;
  return rest as SkElement;
}

// ── Skizzen in der Szene ─────────────────────────────────────────────────────────────────────────────────────────
// Gleicher Bezug: gleiche Art, gleiche Ziele (Objekt, Tag) und gleicher Versatz; beide ohne Bezug zählt auch
export function gleicherBezug(a: SkizzenBezug | undefined, b: SkizzenBezug | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.art === b.art && (a.versatz ?? 0) === (b.versatz ?? 0) && (a.winkel ?? 0) === (b.winkel ?? 0) && a.ziele.length === b.ziele.length && a.ziele.every((z, i) => z.objekt === b.ziele[i].objekt && z.tag === b.ziele[i].tag);
}

// Die Skizze für eine Zeichnung: sichtbar, nicht verwaist, gleiche Ebene (ebenenSchluessel) und gleicher Bezug
export function skizzeFuer(s: Szene, e: Ebene, bezug: SkizzenBezug | undefined, bevorzugt?: string | null): SkizzenObjekt | undefined {
  const k = ebenenSchluessel(e);
  const passt = (o: SzObjekt | undefined): o is SkizzenObjekt => o?.art === "skizze" && o.sichtbar && !o.verwaist && !o.gesperrt && ebenenSchluessel(o.ebene) === k && gleicherBezug(o.bezug, bezug);
  const b = bevorzugt ? s.objekte.get(bevorzugt) : undefined;
  if (passt(b)) return b;
  for (const o of s.objekte.values()) if (passt(o)) return o;
  return undefined;
}

export function skizzenName(s: Szene): string {
  const namen = new Set([...s.objekte.values()].map((o) => o.name));
  let n = 1;
  while (namen.has(`Skizze ${n}`)) n++;
  return tr`Skizze ${n}`;
}

export function neueSkizze(s: Szene, id: string, e: Ebene, bezug: SkizzenBezug | undefined): SkizzenObjekt {
  return { id, name: skizzenName(s), art: "skizze", platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, ebene: e, ...(bezug && { bezug }), modell: leeresModell() };
}

// Elemente der Skizze als Formen in Welt (Anzeige, Fang): je Element die Polylinie
export function weltPolylinien(o: Pick<SkizzenObjekt, "ebene" | "modell">, nur?: (e: SkElement) => boolean): { n: number; hilfs: boolean; punkte: Float32Array }[] {
  const aus: { n: number; hilfs: boolean; punkte: Float32Array }[] = [];
  for (const e of o.modell.elemente) {
    if (nur && !nur(e)) continue;
    const pts = G.polylinie(formVon(o.modell, e));
    const f = new Float32Array(pts.length * 3);
    pts.forEach((p, i) => f.set(weltVon(o.ebene, p), i * 3));
    aus.push({ n: e.n, hilfs: !!e.hilfs, punkte: f });
  }
  return aus;
}

// Kreise einer Skizze (ohne Hilfskreise) als Orte, z. B. für die Bohrung: Mitte in Welt, Radius; `nur`: diese Elemente.
// Verweis „<Skizze>#<Nummer>“ (elementVerweis), damit Befehle sie samt freien Kurven-Ids sammeln und wieder entfernen.
export function kreiseIn(o: SkizzenObjekt, nur?: ReadonlySet<number>): { verweis: string; name: string; mitte: Vec3; r: number }[] {
  return o.modell.elemente
    .filter((e) => e.art === "kreis" && !e.hilfs && (!nur || nur.has(e.n)))
    .map((e) => ({ verweis: elementVerweis(o.id, e.n), name: tr`${o.name} · Kreis ${e.n}`, mitte: weltVon(o.ebene, punktLage(o.modell, e.p[0])), r: e.r ?? 0 }));
}
export const elementVerweis = (id: string, n: number) => `${id}#${n}`;
export function verweisAuf(v: string): { id: string; n: number } | null {
  const m = /^(.+)#([1-9]\d*)$/.exec(v);
  return m ? { id: m[1], n: Number(m[2]) } : null;
}

// Objekte und Skizzen-Elemente („<Skizze>#<Nummer>“) entfernen; eine Skizze ohne Elemente fällt mit weg
export function entfernenMitElementen(s: Szene, verweise: readonly string[]): Szene {
  const objekte: string[] = [];
  const je = new Map<string, number[]>();
  for (const v of verweise) {
    const e = verweisAuf(v);
    const sk = e ? s.objekte.get(e.id) : undefined;
    if (sk?.art === "skizze") {
      // Eine gesperrte Skizze behält ihre Elemente (die Bohrung liest nur ihre Kreise)
      if (!sk.gesperrt) je.set(sk.id, [...(je.get(sk.id) ?? []), e!.n]);
    }
    else objekte.push(v);
  }
  let aus = s;
  for (const [id, ns] of je) {
    const o = aus.objekte.get(id) as SkizzenObjekt;
    const r = loeschen(o.modell, ns);
    if (!r.modell.elemente.length) objekte.push(id);
    else aus = { ...aus, objekte: new Map(aus.objekte).set(id, Object.freeze({ ...o, modell: r.modell })) };
  }
  if (!objekte.length) return aus;
  return ohneObjekteIntern(aus, objekte);
}

// Hülle der Skizze in Welt, exakt (Kreise und Bögen über ihre Extremwinkel je Weltachse); null ohne Elemente
export function weltHuelle(o: Pick<SkizzenObjekt, "ebene" | "modell">, nur?: (e: SkElement) => boolean): { min: Vec3; max: Vec3 } | null {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const dazu = (p: Vec3) => p.forEach((x, i) => ((min[i] = Math.min(min[i], x)), (max[i] = Math.max(max[i], x))));
  const x = o.ebene.xRichtung, y = kreuz(o.ebene.normale, o.ebene.xRichtung);
  for (const e of o.modell.elemente) {
    if (nur && !nur(e)) continue;
    const f = formVon(o.modell, e);
    if (f.art === "linie") {
      dazu(weltVon(o.ebene, f.a));
      dazu(weltVon(o.ebene, f.b));
      continue;
    }
    if (f.art === "bogen") {
      dazu(weltVon(o.ebene, f.a));
      dazu(weltVon(o.ebene, f.b));
    }
    for (let i = 0; i < 3; i++) {
      const w = Math.atan2(y[i], x[i]);
      for (const t of [w, w + Math.PI]) {
        const p: G.P2 = [f.m[0] + f.r * Math.cos(t), f.m[1] + f.r * Math.sin(t)];
        if (f.art === "kreis" || G.naechster(f, p).abstand <= 1e-9) dazu(weltVon(o.ebene, p));
      }
    }
  }
  return Number.isFinite(min[0]) ? { min, max } : null;
}
