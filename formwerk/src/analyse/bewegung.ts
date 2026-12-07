// vollständige Netze, exakter kleinster Spalt (früher „Druckabstand“) und Kollisionsproben mit Δφ ≤ g/(4rmax).
// 0,95·g ist ausschließlich die Druckstellungs-Regel. Bei der Bewegung
// zählt physischer Kontakt, sonst würde eine auf 180° schließende Platte zu früh stoppen.
// Die diskreten Proben behaupten keine kontinuierliche Abstandsgarantie.
import { DoubleSide, Line3, Matrix4 as ThreeMatrix, Ray, Vector3 } from "three";
import { ExtendedTriangle, getJSONStructure, type TreeNode } from "three-mesh-bvh";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { drehung, minus, punkt, mal, laenge, einheit } from "../werkzeuge/mathe.ts";
import { netzBvh, type NetzQuelle, type NetzBvh } from "./bvh.ts";
import { tr } from "../sprache/sprache.ts";
export interface BewegungEingabe { grund: NetzQuelle; klappe: NetzQuelle; achse: Vec3; richtung: Vec3; spalt: number; grundMatrix?: Matrix4; klappenMatrix?: Matrix4; ziel?: number; rueckwaerts?: number; drehsinn?: number; signal?: AbortSignal }
// kontakt: Berührpunkt am Anschlag der Vorwärtsbewegung (bzw. in Druckstellung), in den Koordinaten des Grundteil-Netzes
export interface BewegungErgebnis { von: number; bis: number; ziel: number; frei: boolean; mindestabstand: number; mindestabstandUntergrenze: boolean; abstandArt: "Druckstellung"; kleinsterSpalt: number; schritt: number; radiusMax: number; pruefungen: number; kontakt?: Vec3; dauer: number } // sprache: fest
function drin(b: NetzBvh, p: Vector3): boolean {
  const treffer = b.bvh.raycast(new Ray(p, new Vector3(.72391, .39127, .56843).normalize()), DoubleSide).sort((a, b) => a.distance - b.distance);
  return treffer.filter((h, i) => h.distance > 1e-8 && (i === 0 || Math.abs(h.distance - treffer[i - 1].distance) > 1e-6)).length % 2 === 1;
}
type Box = [number, number, number, number, number, number];
interface Knoten { box: Box; links: number; rechts: number; dreiecke: number[] }
function komponentenPunkte(nb: NetzBvh): { punkte: Vector3[]; minAusdehnung: number } {
  // Kern-Netze haben doppelte Eckpunkte an Flächennähten: über Weltkoordinaten verbinden.
  const parent = Array.from({ length: nb.dreiecke }, (_, i) => i), erste = new Map<string, number>();
  const wurzel = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let t = 0; t < nb.dreiecke; t++) for (let k = 0; k < 3; k++) {
    const i = 3 * nb.indizes[3 * t + k], key = [0, 1, 2].map(k => Math.round(nb.positionen[i + k] * 1e6)).join(",");
    const alt = erste.get(key); if (alt === undefined) erste.set(key, t); else parent[wurzel(t)] = wurzel(alt);
  }
  const punkte = new Map<number, Vector3>();
  for (let t = 0; t < nb.dreiecke; t++) { const w = wurzel(t); if (punkte.has(w)) continue; const i = 3 * nb.indizes[3 * t]; punkte.set(w, new Vector3(nb.positionen[i], nb.positionen[i + 1], nb.positionen[i + 2])); }
  const boxen = new Map<number, Box>();
  for (let t = 0; t < nb.dreiecke; t++) for (let k = 0; k < 3; k++) {
    const w = wurzel(t), i = 3 * nb.indizes[3 * t + k]; let box = boxen.get(w);
    if (!box) { box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; boxen.set(w, box); }
    for (let d = 0; d < 3; d++) { box[d] = Math.min(box[d], nb.positionen[i + d]); box[d + 3] = Math.max(box[d + 3], nb.positionen[i + d]); }
  }
  const minAusdehnung = Math.min(...[...boxen.values()].flatMap(b => [b[3] - b[0], b[4] - b[1], b[5] - b[2]]).filter(v => v > 1e-8));
  return { punkte: [...punkte.values()], minAusdehnung };
}
function baum(nb: NetzBvh): Knoten[] {
  const knoten: Knoten[] = [];
  function eins(t: TreeNode): number {
    const index = knoten.length, b = t.bounds;
    const n: Knoten = { box: [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z], links: -1, rechts: -1, dreiecke: [] }; knoten.push(n);
    if (t.left && t.right) { n.links = eins(t.left); n.rechts = eins(t.right); }
    else for (let i = t.offset; i < t.offset + t.count; i++) n.dreiecke.push(nb.bvh.resolveTriangleIndex(i));
    return index;
  }
  eins(getJSONStructure(nb.bvh)); return knoten;
}
function boxAbstand(a: Box, b: Box): number { let d = 0; for (let i = 0; i < 3; i++) { const k = Math.max(0, a[i] - b[i + 3], b[i] - a[i + 3]); d += k * k; } return d; }
function boxDreieck(t: ExtendedTriangle): Box { return [Math.min(t.a.x, t.b.x, t.c.x), Math.min(t.a.y, t.b.y, t.c.y), Math.min(t.a.z, t.b.z, t.c.z), Math.max(t.a.x, t.b.x, t.c.x), Math.max(t.a.y, t.b.y, t.c.y), Math.max(t.a.z, t.b.z, t.c.z)]; }
function transformBox(b: Box, m: number[]): Box {
  const c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2], h = [(b[3] - b[0]) / 2, (b[4] - b[1]) / 2, (b[5] - b[2]) / 2];
  const out = new Array<number>(6) as Box;
  for (let k = 0; k < 3; k++) { const p = m[k] * c[0] + m[k + 4] * c[1] + m[k + 8] * c[2] + m[k + 12], r = Math.abs(m[k]) * h[0] + Math.abs(m[k + 4]) * h[1] + Math.abs(m[k + 8]) * h[2]; out[k] = p - r; out[k + 3] = p + r; }
  return out;
}
function dreiecke(nb: NetzBvh): ExtendedTriangle[] { return Array.from({ length: nb.dreiecke }, (_, i) => { const p = nb.positionen, idx = nb.indizes; return new ExtendedTriangle(...[0, 1, 2].map(k => { const j = 3 * idx[3 * i + k]; return new Vector3(p[j], p[j + 1], p[j + 2]); }) as [Vector3, Vector3, Vector3]); }); }

// Drehinvarianten je Dreieck und je BVH-Knoten: Abstand zur Drehachse r und Lage entlang der Achse a ändern sich
// beim Drehen um genau diese Achse nicht. Je Dreieck vier Intervalle in der Meridianebene (a, r): r, a, r + a und
// r − a (die 45°-Richtungen trennen Kegelzapfen und Aufnahme). Liegt eines bei zwei Dreiecken getrennt,
// können sich diese in keinem Winkel berühren. rMin ist exakt (Abstand Achse–Dreieck in der Ebene senkrecht zur
// Achse), Maxima liegen in Ecken (r ist konvex). Für r ± a gilt im Inneren r ≥ Σλ·r_k − Durchhang mit
// Durchhang = max_k(|q_k| − w·q_k) für einen Einheitsvektor w (hier Richtung des Schwerpunkts), also liegen alle
// Werte in [min_k − Durchhang, max_k].
// Dazu je Dreieck sein Winkelbereich um die Achse [wMin, wMin + wBreite] im Rechtssystem (e1, e2, u): eine Drehung
// um ψ (rechte Hand) verschiebt ihn um ψ. Ein Dreieck ohne Achspunkt liegt in einer Halbebene (Breite ≤ π).
interface DrehBereiche { dreieck: Float64Array; knoten: Float64Array; winkel: Float64Array; winkelKnoten: Float64Array }
function drehBereiche(nb: NetzBvh, knoten: Knoten[], achse: Vec3, u: Vec3): DrehBereiche {
  const h = Math.abs(u[0]) < .9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = einheit(minus(h as Vec3, mal(u, punkt(h as Vec3, u)))), e2: Vec3 = [u[1] * e1[2] - u[2] * e1[1], u[2] * e1[0] - u[0] * e1[2], u[0] * e1[1] - u[1] * e1[0]];
  const p = nb.positionen, idx = nb.indizes, dreieck = new Float64Array(8 * nb.dreiecke), winkel = new Float64Array(2 * nb.dreiecke);
  const av = [0, 0, 0];
  const qx = [0, 0, 0], qy = [0, 0, 0];
  const strecke = (ax: number, ay: number, bx: number, by: number) => {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    return Math.hypot(ax + t * dx, ay + t * dy);
  };
  for (let t = 0; t < nb.dreiecke; t++) {
    let rMax = 0, aMin = Infinity, aMax = -Infinity;
    for (let k = 0; k < 3; k++) {
      const j = 3 * idx[3 * t + k], d: Vec3 = [p[j] - achse[0], p[j + 1] - achse[1], p[j + 2] - achse[2]];
      const s = punkt(d, u); aMin = Math.min(aMin, s); aMax = Math.max(aMax, s); av[k] = s;
      qx[k] = punkt(d, e1); qy[k] = punkt(d, e2); rMax = Math.max(rMax, Math.hypot(qx[k], qy[k]));
    }
    const s0 = (qx[1] - qx[0]) * -qy[0] - (qy[1] - qy[0]) * -qx[0], s1 = (qx[2] - qx[1]) * -qy[1] - (qy[2] - qy[1]) * -qx[1], s2 = (qx[0] - qx[2]) * -qy[2] - (qy[0] - qy[2]) * -qx[2];
    const innen = (s0 >= 0 && s1 >= 0 && s2 >= 0) || (s0 <= 0 && s1 <= 0 && s2 <= 0);
    const rMin = innen ? 0 : Math.min(strecke(qx[0], qy[0], qx[1], qy[1]), strecke(qx[1], qy[1], qx[2], qy[2]), strecke(qx[2], qy[2], qx[0], qy[0]));
    const cx = qx[0] + qx[1] + qx[2], cy = qy[0] + qy[1] + qy[2], cl = Math.hypot(cx, cy), wx = cl > 1e-12 ? cx / cl : 1, wy = cl > 1e-12 ? cy / cl : 0;
    let durchhang = 0, sMin = Infinity, sMax = -Infinity, dMin = Infinity, dMax = -Infinity;
    for (let k = 0; k < 3; k++) {
      const r = Math.hypot(qx[k], qy[k]); durchhang = Math.max(durchhang, r - (wx * qx[k] + wy * qy[k]));
      sMin = Math.min(sMin, r + av[k]); sMax = Math.max(sMax, r + av[k]); dMin = Math.min(dMin, r - av[k]); dMax = Math.max(dMax, r - av[k]);
    }
    dreieck.set([rMin, rMax, aMin, aMax, sMin - durchhang, sMax, dMin - durchhang, dMax], 8 * t);
    if (rMin < WINKEL_RMIN) { winkel.set([0, VOLL], 2 * t); continue; }
    // Sicherheitsrand: DREH_EPS als Bogen auf dem kleinsten Radius
    const w0 = Math.atan2(qy[0], qx[0]), rand = DREH_EPS / rMin + 1e-12;
    let lo = 0, hi = 0;
    for (let k = 1; k < 3; k++) { let d = Math.atan2(qy[k], qx[k]) - w0; if (d > Math.PI) d -= VOLL; else if (d <= -Math.PI) d += VOLL; lo = Math.min(lo, d); hi = Math.max(hi, d); }
    winkel.set([w0 + lo - rand, hi - lo + 2 * rand], 2 * t);
  }
  const k8 = new Float64Array(8 * knoten.length), wk = new Float64Array(2 * knoten.length);
  const fuellen = (i: number): void => {
    const n = knoten[i], b = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    const nimm = (q: Float64Array, o: number) => { for (let k = 0; k < 8; k += 2) { b[k] = Math.min(b[k], q[o + k]); b[k + 1] = Math.max(b[k + 1], q[o + k + 1]); } };
    if (n.links < 0) { for (const t of n.dreiecke) nimm(dreieck, 8 * t); wk.set(huellBogen(n.dreiecke.map(t => [winkel[2 * t], winkel[2 * t + 1]])), 2 * i); }
    else { fuellen(n.links); fuellen(n.rechts); nimm(k8, 8 * n.links); nimm(k8, 8 * n.rechts); wk.set(huellBogen([n.links, n.rechts].map(c => [wk[2 * c], wk[2 * c + 1]])), 2 * i); }
    k8.set(b, 8 * i);
  };
  fuellen(0);
  return { dreieck, knoten: k8, winkel, winkelKnoten: wk };
}
// Kleinster Bogen, der alle Bögen [Start, Start + Breite] überdeckt: über den Kreis umlaufende Bögen werden geteilt,
// dann ist das Komplement der größten Lücke die Hülle. Ohne Lücke (oder mit einem vollen Bogen) ist sie voll.
function huellBogen(boegen: number[][]): [number, number] {
  const teile: [number, number][] = [];
  for (const [s0, w] of boegen) {
    if (w >= VOLL) return [0, VOLL];
    const s = ((s0 % VOLL) + VOLL) % VOLL;
    if (s + w > VOLL) { teile.push([s, VOLL], [0, s + w - VOLL]); } else teile.push([s, s + w]);
  }
  if (!teile.length) return [0, VOLL];
  teile.sort((x, y) => x[0] - y[0]);
  let ende = teile[0][1], luecke = 0, lStart = 0;
  for (let i = 1; i < teile.length; i++) { if (teile[i][0] - ende > luecke) { luecke = teile[i][0] - ende; lStart = ende; } ende = Math.max(ende, teile[i][1]); }
  if (teile[0][0] + VOLL - ende > luecke) { luecke = teile[0][0] + VOLL - ende; lStart = ende; }
  return luecke <= 0 ? [0, VOLL] : [lStart + luecke, VOLL - luecke];
}
// Getrennt mit Sicherheitsabstand: Float32-Netzdaten, Drehung in Float64 – 1e-6 mm liegt weit darüber.
const DREH_EPS = 1e-6, VOLL = 2 * Math.PI, WINKEL_RMIN = 1e-3;
const getrennt = (a: Float64Array, i: number, b: Float64Array, j: number) => {
  const x = 8 * i, y = 8 * j;
  return a[x + 1] < b[y] - DREH_EPS || b[y + 1] < a[x] - DREH_EPS || a[x + 3] < b[y + 2] - DREH_EPS || b[y + 3] < a[x + 2] - DREH_EPS
    || a[x + 5] < b[y + 4] - DREH_EPS || b[y + 5] < a[x + 4] - DREH_EPS || a[x + 7] < b[y + 6] - DREH_EPS || b[y + 7] < a[x + 6] - DREH_EPS;
};
// Winkelbereiche (Kreisbögen) überlappen nicht, wenn B um ψ gedreht ist
const winkelGetrennt = (a: Float64Array, i: number, b: Float64Array, j: number, psi: number) => {
  const ba = a[2 * i + 1], bb = b[2 * j + 1];
  if (ba >= VOLL || bb >= VOLL) return false;
  let d = (b[2 * j] + psi - a[2 * i]) % VOLL; if (d < 0) d += VOLL;
  return d > ba && d < VOLL - bb;
};

// Schnittsuche für B, um die Achse gedreht (Matrix m, Winkel ψ im Bogenmaß, rechte Hand um u): erstes sich
// schneidendes Dreieckspaar oder null. Eigene AABB-Paartraversierung wie beim kleinsten Spalt; drehinvariant getrennte
// Knoten/Dreiecke (Knöchel ↔ Kerbe, Zapfen ↔ Aufnahme, Segment ↔ Segmentspalt, fremde Winkelsektoren) fallen vorab
// weg, geprüft wird exakt mit demselben Dreieckstest wie three-mesh-bvh. Ohne Objekte je Probe: B-Ecken (Welt bei
// 0°) einmal als Float64, gedrehte Lage und Box nur für erreichte Dreiecke (Stempel), ein Prüfdreieck, Int32-Stapel.
function drehSchnittPruefer(a: NetzBvh, b: NetzBvh, ba: Knoten[], bb: Knoten[], ta: ExtendedTriangle[], boxA: Box[], achse: Vec3, u: Vec3) {
  const da = drehBereiche(a, ba, achse, u), db = drehBereiche(b, bb, achse, u);
  const pb = new Float64Array(9 * b.dreiecke);
  for (let t = 0; t < b.dreiecke; t++) for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) pb[9 * t + 3 * k + d] = b.positionen[3 * b.indizes[3 * t + k] + d];
  const lageB = new Float64Array(9 * b.dreiecke), boxBd = new Float64Array(6 * b.dreiecke), stempel = new Int32Array(b.dreiecke).fill(-1);
  const knotenBox = new Float64Array(6 * bb.length), boxAd = new Float64Array(6 * ta.length);
  boxA.forEach((x, i) => boxAd.set(x, 6 * i));
  const knotenA = new Float64Array(6 * ba.length); ba.forEach((n, i) => knotenA.set(n.box, 6 * i));
  const pruefB = new ExtendedTriangle();
  let stapel = new Int32Array(256);
  const boxGetrennt = (x: Float64Array, i: number, y: Float64Array, j: number) =>
    x[i] > y[j + 3] + DREH_EPS || y[j] > x[i + 3] + DREH_EPS || x[i + 1] > y[j + 4] + DREH_EPS || y[j + 1] > x[i + 4] + DREH_EPS || x[i + 2] > y[j + 5] + DREH_EPS || y[j + 2] > x[i + 5] + DREH_EPS;
  const lage = (j: number, m: ArrayLike<number>) => {
    if (stempel[j] === probe) return;
    stempel[j] = probe;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < 3; k++) {
      const o = 9 * j + 3 * k, x = pb[o], y = pb[o + 1], z = pb[o + 2];
      const X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13], Z = m[2] * x + m[6] * y + m[10] * z + m[14];
      lageB[o] = X; lageB[o + 1] = Y; lageB[o + 2] = Z;
      x0 = Math.min(x0, X); y0 = Math.min(y0, Y); z0 = Math.min(z0, Z); x1 = Math.max(x1, X); y1 = Math.max(y1, Y); z1 = Math.max(z1, Z);
    }
    boxBd[6 * j] = x0; boxBd[6 * j + 1] = y0; boxBd[6 * j + 2] = z0; boxBd[6 * j + 3] = x1; boxBd[6 * j + 4] = y1; boxBd[6 * j + 5] = z1;
  };
  let probe = 0;
  // Gedrehte B-Knotenboxen nur für erreichte Knoten (Stempel je Probe) – große Netze haben Tausende Knoten.
  const knotenStempel = new Int32Array(bb.length).fill(-1);
  const knotenLage = (i: number, m: ArrayLike<number>) => {
    if (knotenStempel[i] === probe) return;
    knotenStempel[i] = probe;
    const b = bb[i].box, o = 6 * i;
    for (let k = 0; k < 3; k++) {
      const c = m[k] * (b[0] + b[3]) / 2 + m[k + 4] * (b[1] + b[4]) / 2 + m[k + 8] * (b[2] + b[5]) / 2 + m[k + 12];
      const r = Math.abs(m[k]) * (b[3] - b[0]) / 2 + Math.abs(m[k + 4]) * (b[4] - b[1]) / 2 + Math.abs(m[k + 8]) * (b[5] - b[2]) / 2;
      knotenBox[o + k] = c - r; knotenBox[o + k + 3] = c + r;
    }
  };
  const push = (x: number, y: number, n: number) => { if (n + 2 > stapel.length) { const s = new Int32Array(2 * stapel.length); s.set(stapel); stapel = s; } stapel[n] = x; stapel[n + 1] = y; return n + 2; };
  const kinder = (ai: number, bi: number, n: number) => {
    const an = ba[ai], bn = bb[bi];
    if (an.links < 0) return push(ai, bn.rechts, push(ai, bn.links, n));
    if (bn.links < 0) return push(an.rechts, bi, push(an.links, bi, n));
    return push(an.rechts, bn.rechts, push(an.rechts, bn.links, push(an.links, bn.rechts, push(an.links, bn.links, n))));
  };
  // Sichere Vorausdrehung (konservatives Vorrücken) ab Matrix m/Winkel ψ in Drehsinn `sinn` (±1, Bogenmaß): Untergrenze,
  // bis zu der sich kein invariant ungetrenntes Paar berühren kann – je Paar das Maximum aus der Lücke der Winkelsektoren
  // in Drehrichtung und Abstand / r_max(B), denn ein Punkt im Abstand r legt bei Drehung δ höchstens r·δ zurück. Kinder
  // haben engere Sektoren, kleinere Boxen und Radien, also nie eine kleinere Schranke (Verzweigen und Begrenzen); an den
  // Blättern zählt der exakte Dreiecksabstand. `grenze`: mehr wird nicht gebraucht (Restwinkel).
  const luecke = (wa: Float64Array, i: number, wb: Float64Array, j: number, psi: number, sinn: number) => {
    const aw = wa[2 * i + 1], bw = wb[2 * j + 1];
    if (aw >= VOLL || bw >= VOLL) return 0;
    let d = (wb[2 * j] + psi - wa[2 * i]) % VOLL; if (d < 0) d += VOLL;
    return d <= aw || d >= VOLL - bw ? 0 : sinn > 0 ? VOLL - bw - d : d - aw;
  };
  const boxAbstand = (x: Float64Array, i: number, y: Float64Array, j: number) => {
    let q = 0;
    for (let k = 0; k < 3; k++) { const d = Math.max(0, x[i + k] - y[j + k + 3], y[j + k] - x[i + k + 3]); q += d * d; }
    return Math.sqrt(q);
  };
  const schranke = (luecke: number, abstand: number, r: number) => Math.max(luecke, r > 1e-12 ? abstand / r : abstand > 0 ? Infinity : 0);
  const zielA = new Vector3(), zielB = new Vector3();
  const vorschub = (m: number[], psi: number, sinn: number, grenze: number): number => {
    probe++;
    let best = grenze, n = push(0, 0, 0);
    while (n) {
      const bi = stapel[--n], ai = stapel[--n], an = ba[ai], bn = bb[bi];
      if (getrennt(da.knoten, ai, db.knoten, bi)) continue;
      knotenLage(bi, m);
      if (schranke(luecke(da.winkelKnoten, ai, db.winkelKnoten, bi, psi, sinn), boxAbstand(knotenA, 6 * ai, knotenBox, 6 * bi), db.knoten[8 * bi + 1]) >= best) continue;
      if (an.links >= 0 || bn.links >= 0) { n = kinder(ai, bi, n); continue; }
      for (const j of bn.dreiecke) for (const i of an.dreiecke) {
        if (getrennt(da.dreieck, i, db.dreieck, j)) continue;
        const l = luecke(da.winkel, i, db.winkel, j, psi, sinn), r = db.dreieck[8 * j + 1];
        lage(j, m);
        if (schranke(l, boxAbstand(boxAd, 6 * i, boxBd, 6 * j), r) >= best) continue;
        const o = 9 * j;
        pruefB.a.set(lageB[o], lageB[o + 1], lageB[o + 2]); pruefB.b.set(lageB[o + 3], lageB[o + 4], lageB[o + 5]); pruefB.c.set(lageB[o + 6], lageB[o + 7], lageB[o + 8]);
        pruefB.needsUpdate = true;
        const d = Math.max(0, (ta[i].distanceToTriangle as unknown as (t: ExtendedTriangle, a: Vector3, b: Vector3) => number)(pruefB, zielA, zielB) - 1e-9);
        best = Math.min(best, schranke(l, d, r));
      }
    }
    return best;
  };
  const schnitt = (m: number[], psi: number): [number, number] | null => {
    probe++;
    let n = push(0, 0, 0);
    while (n) {
      const bi = stapel[--n], ai = stapel[--n], an = ba[ai], bn = bb[bi];
      if (getrennt(da.knoten, ai, db.knoten, bi) || winkelGetrennt(da.winkelKnoten, ai, db.winkelKnoten, bi, psi)) continue;
      knotenLage(bi, m);
      if (boxGetrennt(knotenA, 6 * ai, knotenBox, 6 * bi)) continue;
      if (an.links < 0 && bn.links < 0) {
        for (const j of bn.dreiecke) {
          if (getrennt(da.knoten, ai, db.dreieck, j) || winkelGetrennt(da.winkelKnoten, ai, db.winkel, j, psi)) continue;
          for (const i of an.dreiecke) {
            if (getrennt(da.dreieck, i, db.dreieck, j) || winkelGetrennt(da.winkel, i, db.winkel, j, psi)) continue;
            lage(j, m);
            if (boxGetrennt(boxAd, 6 * i, boxBd, 6 * j)) continue;
            const o = 9 * j;
            pruefB.a.set(lageB[o], lageB[o + 1], lageB[o + 2]); pruefB.b.set(lageB[o + 3], lageB[o + 4], lageB[o + 5]); pruefB.c.set(lageB[o + 6], lageB[o + 7], lageB[o + 8]);
            pruefB.needsUpdate = true;
            if (ta[i].intersectsTriangle(pruefB)) return [i, j];
          }
        }
      } else n = kinder(ai, bi, n);
    }
    return null;
  };
  return Object.assign(schnitt, { vorschub });
}

/** Nur Oberflächenschnitt (ohne Einschlussprobe) je Winkel in Grad – für Gegenproben in Tests. */
export function drehSchnitt(e: Pick<BewegungEingabe, "grund" | "klappe" | "achse" | "richtung" | "grundMatrix" | "klappenMatrix" | "drehsinn">): (grad: number) => boolean {
  const a = netzBvh(e.grund, e.grundMatrix), b = netzBvh(e.klappe, e.klappenMatrix), u = einheit(e.richtung);
  const ba = baum(a), bb = baum(b), ta = dreiecke(a), pruefer = drehSchnittPruefer(a, b, ba, bb, ta, ta.map(boxDreieck), e.achse, u);
  return grad => pruefer(drehung(u, grad * (e.drehsinn ?? 1), e.achse), grad * (e.drehsinn ?? 1) * Math.PI / 180) !== null;
}

/** Sichere Vorausdrehung in Grad ab `grad` Richtung `bis` (höchstens |bis − grad|) – für Gegenproben in Tests. */
export function drehVorschub(e: Pick<BewegungEingabe, "grund" | "klappe" | "achse" | "richtung" | "grundMatrix" | "klappenMatrix" | "drehsinn">): (grad: number, bis: number) => number {
  const a = netzBvh(e.grund, e.grundMatrix), b = netzBvh(e.klappe, e.klappenMatrix), u = einheit(e.richtung), s = e.drehsinn ?? 1;
  const ba = baum(a), bb = baum(b), ta = dreiecke(a), pruefer = drehSchnittPruefer(a, b, ba, bb, ta, ta.map(boxDreieck), e.achse, u);
  return (grad, bis) => pruefer.vorschub(drehung(u, grad * s, e.achse), grad * s * Math.PI / 180, Math.sign(bis - grad) * s, Math.abs(bis - grad) * Math.PI / 180) * 180 / Math.PI;
}

export function bewegungPruefen(e: BewegungEingabe): BewegungErgebnis {
  const t0 = performance.now();
  if (!(Number.isFinite(e.spalt) && e.spalt > 0)) throw new Error(tr("Bewegung: positiver Spalt erforderlich"));
  if (!e.achse.every(Number.isFinite) || !e.richtung.every(Number.isFinite) || laenge(e.richtung) < 1e-8) throw new Error(tr("Bewegung: endliche Achse und Richtung erforderlich"));
  const ziel = e.ziel ?? 180, rueck = e.rueckwaerts ?? 0;
  if (!(ziel > 0 && ziel <= 360 && rueck <= 0 && rueck >= -180)) throw new Error(tr("Bewegung: Winkelbereich ungültig"));
  const a = netzBvh(e.grund, e.grundMatrix), b = netzBvh(e.klappe, e.klappenMatrix);
  if (a.toleranz > e.spalt / 4 || b.toleranz > e.spalt / 4) throw new Error(tr("Bewegung: Netzabweichung > g/4 – feiner tessellieren"));
  const u = einheit(e.richtung); let radiusMax = 0;
  for (let i = 0; i < b.positionen.length; i += 3) { const d = minus([b.positionen[i], b.positionen[i + 1], b.positionen[i + 2]], e.achse); radiusMax = Math.max(radiusMax, laenge(minus(d, mal(u, punkt(d, u))))); }
  const ka = komponentenPunkte(a), kb = komponentenPunkte(b);
  // Fremdnetze können weit unter der druckbaren Profilauflösung liegen. Ihre
  // kleinste Komponentenausdehnung verkleinert zusätzlich den Probenabstand.
  const wegGrenze = Math.min(e.spalt, ka.minAusdehnung, kb.minAusdehnung);
  const schritt = Math.min(1, wegGrenze / (4 * Math.max(radiusMax, 1e-9)) * 180 / Math.PI);
  const probenA = ka.punkte, probenB = kb.punkte;
  const ba = baum(a), bb = baum(b), ta = dreiecke(a), tb = dreiecke(b), boxA = ta.map(boxDreieck);
  let pruefungen = 0, mindestabstand = Infinity, kontakt: Vec3 | undefined;
  const matrix = new ThreeMatrix(), inverse = new ThreeMatrix(), zielA = new Vector3(), zielB = new Vector3();
  let boxB: Box[] = [], trafo = new Map<number, { t: ExtendedTriangle; box: Box }>();
  const bDreieck = (i: number) => { let out = trafo.get(i); if (!out) { const t = new ExtendedTriangle(tb[i].a.clone().applyMatrix4(matrix), tb[i].b.clone().applyMatrix4(matrix), tb[i].c.clone().applyMatrix4(matrix)); out = { t, box: boxDreieck(t) }; trafo.set(i, out); } return out; };
  const schnittPaar = drehSchnittPruefer(a, b, ba, bb, ta, boxA, e.achse, u);
  const messen = (grad: number) => {
    e.signal?.throwIfAborted(); pruefungen++;
    matrix.fromArray(drehung(u, grad * (e.drehsinn ?? 1), e.achse));
    trafo = new Map();
    if (grad !== 0) {
      const paar = schnittPaar(matrix.elements, grad * (e.drehsinn ?? 1) * Math.PI / 180);
      const inv = inverse.copy(matrix).invert();
      const innen = !paar && (probenB.some(p => drin(a, p.clone().applyMatrix4(matrix))) || probenA.some(p => drin(b, p.clone().applyMatrix4(inv))));
      if (paar) {
        const linie = new Line3(), ta1 = ta[paar[0]], tb1 = bDreieck(paar[1]).t;
        (ta1.intersectsTriangle as unknown as (b: ExtendedTriangle, linie: Line3, leise: boolean) => boolean)(tb1, linie, true);
        const n = ta1.getNormal(new Vector3()), nb = tb1.getNormal(new Vector3());
        if (n.clone().cross(nb).lengthSq() < 1e-12) {
          // Der Bibliothekshelfer liefert bei koplanarem Kontakt eine Nullstrecke.
          // Ein infinitesimal normal versetztes Dreieck liefert den echten Fußpunkt.
          const d = n.multiplyScalar(1e-6), verschoben = new ExtendedTriangle(tb1.a.clone().add(d), tb1.b.clone().add(d), tb1.c.clone().add(d)), cp = new Vector3();
          (ta1.distanceToTriangle as unknown as (b: ExtendedTriangle, cp: Vector3) => number)(verschoben, cp); kontakt = cp.toArray() as Vec3;
        } else kontakt = linie.getCenter(new Vector3()).toArray() as Vec3;
        return 0;
      }
      if (innen) { kontakt = probenB[0].clone().applyMatrix4(matrix).toArray() as Vec3; return 0; }
      return Infinity; // Bewegung ist Kollisionsprüfung, kein Abstandstest mit g-Schwelle.
    }
    boxB = bb.map(n => transformBox(n.box, matrix.elements));
    // Priorisierte AABB-Paartraversierung. Gegenüber der verschachtelten OBB-Suche des
    // Bibliothekshelfers bleiben alle Untergrenzen einfach und nachvollziehbar.
    let best = Infinity, gefunden = false;
    const stack: [number, number][] = [[0, 0]];
    while (stack.length) {
      const [ai, bi] = stack.pop()!, an = ba[ai], bn = bb[bi];
      if (boxAbstand(an.box, boxB[bi]) >= best * best) continue;
      if (an.links < 0 && bn.links < 0) {
        for (const j of bn.dreiecke) { const bt = bDreieck(j); for (const i of an.dreiecke) {
          if (boxAbstand(boxA[i], bt.box) >= best * best) continue;
          const d = (ta[i].distanceToTriangle as unknown as (t: ExtendedTriangle, a: Vector3, b: Vector3) => number)(bt.t, zielA, zielB);
          if (d < best) { best = d; gefunden = true; kontakt = [zielA.x, zielA.y, zielA.z]; }
        } }
      } else {
        const paare: [number, number][] = an.links < 0 ? [[ai, bn.links], [ai, bn.rechts]] : bn.links < 0 ? [[an.links, bi], [an.rechts, bi]] : [[an.links, bn.links], [an.links, bn.rechts], [an.rechts, bn.links], [an.rechts, bn.rechts]];
        paare.sort((x, y) => boxAbstand(ba[y[0]].box, boxB[y[1]]) - boxAbstand(ba[x[0]].box, boxB[x[1]]));
        stack.push(...paare);
      }
      if (best <= 1e-8) break;
    }
    const inv = inverse.copy(matrix).invert();
    if (best > 1e-8 && (probenB.some(p => drin(a, p.clone().applyMatrix4(matrix))) || probenA.some(p => drin(b, p.clone().applyMatrix4(inv))))) best = 0;
    if (grad === 0 && !gefunden) throw new Error(tr("Bewegung: kleinster Spalt konnte nicht bestimmt werden"));
    mindestabstand = Math.min(mindestabstand, best); return best;
  };
  const kleinsterSpalt = messen(0);
  if (kleinsterSpalt < .95 * e.spalt - 1e-6) return { von: 0, bis: 0, ziel, frei: false, mindestabstand, mindestabstandUntergrenze: false, abstandArt: "Druckstellung", kleinsterSpalt, schritt, radiusMax, pruefungen, kontakt, dauer: performance.now() - t0 }; // sprache: fest
  // Sichere Vorausdrehung ab einer freien Lage (Grad): bis dorthin berührt sich kein Paar, Proben dazwischen entfallen.
  // Etwas Abschlag, damit die neue Lage sicher frei bleibt (die Schranke darf genau auf einer Berührung enden).
  const voraus = (grad: number, bis: number) => {
    e.signal?.throwIfAborted(); pruefungen++;
    matrix.fromArray(drehung(u, grad * (e.drehsinn ?? 1), e.achse));
    const rest = Math.abs(bis - grad) * Math.PI / 180, sinn = Math.sign(bis - grad) * (e.drehsinn ?? 1);
    return schnittPaar.vorschub(matrix.elements, grad * (e.drehsinn ?? 1) * Math.PI / 180, sinn, rest) * 180 / Math.PI;
  };
  const laufen = (bis: number) => {
    let zuletzt = 0;
    while (Math.abs(zuletzt - bis) > 1e-10) {
      // Das Ziel selbst wird wie bisher geprüft (Berührung genau im Ziel zählt als Anschlag): höchstens bis ½ Schritt davor.
      const frei = voraus(zuletzt, bis);
      if (frei >= 2 * schritt) { zuletzt += Math.sign(bis) * (frei - schritt / 2); continue; }
      const aktuell = Math.sign(bis) * Math.min(Math.abs(zuletzt) + schritt, Math.abs(bis));
      if (messen(aktuell) <= 1e-8) {
        let gut = zuletzt, schlecht = aktuell;
        while (Math.abs(schlecht - gut) > .01) { const halb = (gut + schlecht) / 2; if (messen(halb) > 1e-8) gut = halb; else schlecht = halb; }
        return gut;
      }
      zuletzt = aktuell;
    }
    return bis;
  };
  // Kontakt = Anschlag der Vorwärtsbewegung (letzte Kollisionsprobe der Halbierung); die Rückwärtsrichtung überschreibt ihn nicht.
  const bis = laufen(ziel), anschlag = bis < ziel ? kontakt : undefined, von = rueck < 0 ? laufen(rueck) : 0;
  return { von, bis, ziel, frei: bis >= ziel - .01, mindestabstand, mindestabstandUntergrenze: false, abstandArt: "Druckstellung", kleinsterSpalt, schritt, radiusMax, pruefungen, ...(anschlag && { kontakt: anschlag }), dauer: performance.now() - t0 }; // sprache: fest
}
