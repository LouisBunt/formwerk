// Lineal oben und links: wie in Grafikprogrammen, mit cm-Zahlen, verfeinert sich mit dem Zoom. Rein, ohne
// three.js – die Ansicht gibt eine Projektion (Strahl je Bildpunkt, Bildpunkt je Weltpunkt), das Lineal bekommt je
// Seite die Marken zurück (Lineal.tsx zeichnet sie).
//
// Bezugsebene ist die Hauptebene, deren Normale am stärksten zum Blick zeigt: XY auf dem Boden (Z = 0), XZ bzw. YZ
// durch den Zielpunkt; bei Gleichstand (Iso) gilt XY. Als Gleichstand zählt auch Formwerks Iso-Blick [1, −1,3, 1]: Z
// gewinnt, solange es mindestens ¾ der stärksten Seitenkomponente hat (ISO_VORRANG). Oben steht die Achse dieser Ebene, die im Bild am waagrechtesten
// liegt, links die andere. Je Lineal wird eine Bildzeile (oben: Zeile 0, links: Spalte 0 – liegt die Ebene dort nicht
// im Bild, 30 px hinter dem Horizont) an zwei Stellen auf die Ebene abgebildet → A, B. Für jeden Wert v gilt
// t = (v − A_achse)/(B_achse − A_achse), P = A + t(B − A): P liegt in der Ebene und landet projiziert genau auf dieser
// Bildzeile, weil die Gerade AB in der Ebene liegt und auf sie abgebildet wird. Die Marke steht bei der Bildlage von P.
// Zahlen folgen der Reihe 1/2/5 · 10^k mm mit ≥ 56 px Abstand, Teilstriche zu 10 bzw. 5 je Schritt (≥ 5 px, ≥ 1 mm).
// Steht die Ebene im Bild kantig (Blick < 3° zur Ebene), gibt es kein Lineal.

import type { Vec3 } from "../../kern2/protokoll.ts";
import { gebiet, komma } from "../../sprache/sprache.ts";

export type Achse = 0 | 1 | 2;
export const ACHSEN_NAMEN = ["X", "Y", "Z"] as const;

// Was das Lineal von der Kamera braucht. Bildkoordinaten in px, oben links (0, 0), wie Fensterkoordinaten relativ
// zur Leinwand.
export interface Projektion {
  breite: number;
  hoehe: number;
  strahl(x: number, y: number): { ursprung: Vec3; richtung: Vec3 };
  bild(p: Vec3): { x: number; y: number } | null; // null: hinter der Kamera
  blick: Vec3; // Blickrichtung Kamera → Ziel
  ziel: Vec3;
}

export interface Bezugsebene {
  normale: Achse; // 2 = XY, 1 = XZ, 0 = YZ
  wert: number; // Lage der Ebene auf der Normalenachse (XY: 0 = Boden)
  oben: Achse;
  links: Achse;
}

export interface Marke {
  v: number; // Wert auf der Achse in mm
  pos: number; // px entlang des Lineals (oben: x, links: y)
  text?: string; // Zahl in cm – fehlt bei Teilstrichen
}

export interface LinealSeite {
  achse: Achse;
  schritt: number; // mm zwischen zwei Zahlen
  teil: number; // mm zwischen Teilstrichen (0 = keine)
  marken: Marke[];
}

export interface LinealStand {
  ebene: Bezugsebene;
  oben: LinealSeite | null;
  links: LinealSeite | null;
}

export const LINEAL_OBEN = 18; // px, Höhe des oberen Lineals
export const LINEAL_LINKS = 22; // px, Breite des linken Lineals
export const ZAHL_ABSTAND = 56; // px, mindestens zwischen zwei Zahlen
export const TEIL_ABSTAND = 5; // px, mindestens zwischen zwei Teilstrichen
export const KANTIG_GRAD = 3; // Blick flacher als das zur Ebene: kein Lineal
export const HORIZONT_ABSTAND = 30; // px hinter dem Horizont, wenn die Ebene am Rand nicht im Bild liegt

const EPS = 1e-9;
export const ISO_VORRANG = 0.75;
const achsWert = (p: Vec3, a: Achse) => p[a];

// Hauptebene zur Blickrichtung (bei Gleichstand XY) und die waagrechteste ihrer Achsen im Bild
export function bezugsebene(p: Pick<Projektion, "blick" | "ziel" | "bild">): Bezugsebene {
  const b = p.blick.map(Math.abs) as Vec3;
  const seite = Math.max(b[0], b[1]);
  const normale: Achse = b[2] >= ISO_VORRANG * seite ? 2 : b[1] >= b[0] - 1e-6 * Math.max(seite, 1e-12) ? 1 : 0;
  const wert = normale === 2 ? 0 : p.ziel[normale];
  const [a1, a2] = ([0, 1, 2] as Achse[]).filter((a) => a !== normale) as [Achse, Achse];
  // Waagrecht im Bild: die Bildrichtung der Achse durch den Zielpunkt (auf die Ebene gelegt)
  const q: Vec3 = [...p.ziel] as Vec3;
  q[normale] = wert;
  const waagrecht = (a: Achse): number => {
    const r = p.bild(q);
    const e: Vec3 = [...q] as Vec3;
    e[a] += 1;
    const s = p.bild(e);
    if (!r || !s) return a === 0 ? 1 : a === 1 ? 0.5 : 0; // ohne Bild: X vor Y vor Z
    const dx = s.x - r.x, dy = s.y - r.y;
    const l = Math.hypot(dx, dy);
    return l > EPS ? Math.abs(dx) / l : 0;
  };
  const w1 = waagrecht(a1), w2 = waagrecht(a2);
  const oben = w1 >= w2 - 1e-9 ? a1 : a2;
  return { normale, wert, oben, links: oben === a1 ? a2 : a1 };
}

// Schnitt eines Strahls mit der Bezugsebene (nur vor der Kamera); null, wenn er sie nicht trifft
export function ebenenTreffer(s: { ursprung: Vec3; richtung: Vec3 }, e: Pick<Bezugsebene, "normale" | "wert">): Vec3 | null {
  const d = s.richtung[e.normale];
  if (Math.abs(d) < 1e-12) return null;
  const t = (e.wert - s.ursprung[e.normale]) / d;
  if (!(t > 0) || !Number.isFinite(t)) return null;
  return [s.ursprung[0] + s.richtung[0] * t, s.ursprung[1] + s.richtung[1] * t, s.ursprung[2] + s.richtung[2] * t];
}

// Steht die Ebene im Bild kantig? (Blick weniger als 3° zur Ebene geneigt)
export function kantig(blick: Vec3, normale: Achse): boolean {
  const l = Math.hypot(blick[0], blick[1], blick[2]);
  return !(l > EPS) || Math.abs(blick[normale]) / l < Math.sin((KANTIG_GRAD * Math.PI) / 180);
}

// Zahlenabstand: kleinster aus 1/2/5 · 10^k mm (ab 1 mm) mit mindestens ZAHL_ABSTAND px
export function zahlSchritt(pxJeMm: number): number {
  if (!(pxJeMm > 0) || !Number.isFinite(pxJeMm)) return Infinity;
  for (let k = 0; k < 9; k++)
    for (const m of [1, 2, 5]) {
      const s = m * 10 ** k;
      if (s * pxJeMm >= ZAHL_ABSTAND - 1e-9) return s;
    }
  return 1e9;
}

// Teilstriche: 10 bzw. 5 je Schritt, sonst 1 mm – jeweils nur mit ≥ 5 px und ≥ 1 mm; 0 = keine
export function teilSchritt(schritt: number, pxJeMm: number): number {
  for (const t of [schritt / 10, schritt / 5, 1]) if (t >= 1 - 1e-9 && t < schritt - 1e-9 && t * pxJeMm >= TEIL_ABSTAND - 1e-9) return t;
  return 0;
}

// Zahl in cm, deutsch: Dezimalen nur, wenn der Schritt unter 1 cm liegt („2,5“)
export function cmText(v: number, schritt: number): string {
  const cm = v / 10;
  const stellen = schritt < 10 - 1e-9 ? 1 : 0;
  const t = (Math.round(cm * 10 ** stellen) / 10 ** stellen).toLocaleString(gebiet(), { minimumFractionDigits: stellen, maximumFractionDigits: stellen, useGrouping: false });
  return t.replace("-", "−") === "−0" ? "0" : t.replace("-", "−");
}

type Seite = "oben" | "links";

// Zwei Punkte der Ebene auf der Linealzeile (oben: Zeile, links: Spalte): Lage der Zeile und A, B
function zeileAufEbene(p: Projektion, e: Bezugsebene, seite: Seite): { lage: number; a: Vec3; b: Vec3; pa: number; pb: number } | null {
  const laenge = seite === "oben" ? p.breite : p.hoehe;
  const quer = seite === "oben" ? p.hoehe : p.breite;
  const punkt = (lage: number, s: number) => (seite === "oben" ? p.strahl(s, lage) : p.strahl(lage, s));
  const N = 17;
  // Getroffene Stützstellen einer Zeile (Lage quer zum Lineal)
  const treffer = (lage: number) => {
    const aus: { s: number; q: Vec3 }[] = [];
    for (let i = 0; i < N; i++) {
      const s = (laenge * i) / (N - 1);
      const q = ebenenTreffer(punkt(lage, s), e);
      if (q) aus.push({ s, q });
    }
    return aus;
  };
  const brauchbar = (t: { s: number; q: Vec3 }[]) => t.length >= 2 && Math.abs(achsWert(t[t.length - 1].q, e[seite]) - achsWert(t[0].q, e[seite])) > 1e-9;
  let lage = 0;
  let t = treffer(0);
  if (!brauchbar(t)) {
    // Horizont suchen: erste brauchbare Zeile (grob, dann halbieren), dann 30 px dahinter
    let bis = -1;
    for (let l = 4; l <= quer; l += 4)
      if (brauchbar(treffer(l))) {
        bis = l;
        break;
      }
    if (bis < 0) return null;
    let von = bis - 4;
    while (bis - von > 0.5) {
      const m = (von + bis) / 2;
      if (brauchbar(treffer(m))) bis = m;
      else von = m;
    }
    lage = bis + HORIZONT_ABSTAND;
    if (lage > quer) return null;
    t = treffer(lage);
    if (!brauchbar(t)) return null;
  }
  return { lage, a: t[0].q, b: t[t.length - 1].q, pa: t[0].s, pb: t[t.length - 1].s };
}

// Marken eines Lineals
export function linealSeite(p: Projektion, e: Bezugsebene, seite: Seite): LinealSeite | null {
  const z = zeileAufEbene(p, e, seite);
  if (!z) return null;
  const achse = e[seite];
  const va = achsWert(z.a, achse), vb = achsWert(z.b, achse);
  if (Math.abs(vb - va) < 1e-9) return null;
  // Perspektive komprimiert die Marken am fernen Ende. Der mittlere Maßstab reicht dort nicht: die Ableitung der
  // projektiven Abbildung ist entlang der Zeile monoton. Beide Enden prüfen und konservativ den kleineren nehmen.
  const pos = (t: number) => {
    const b = p.bild(z.a.map((a,i) => a + (z.b[i]-a)*t) as Vec3);
    return b ? (seite === "oben" ? b.x : b.y) : NaN;
  };
  const dt = 1e-5;
  const pxJeMm = Math.min(Math.abs(pos(dt)-pos(0)), Math.abs(pos(1)-pos(1-dt))) / (Math.abs(vb-va)*dt) * 0.999;
  const schritt = zahlSchritt(pxJeMm);
  const teil = teilSchritt(schritt, pxJeMm);
  const laenge = seite === "oben" ? p.breite : p.hoehe;
  const lo = Math.min(va, vb), hi = Math.max(va, vb);
  const marken: Marke[] = [];
  const raster = teil > 0 ? teil : schritt;
  const n0 = Math.ceil(lo / raster - 1e-9), n1 = Math.floor(hi / raster + 1e-9);
  if (n1 - n0 > 4000) return null; // Schutz gegen entartete Projektionen
  for (let n = n0; n <= n1; n++) {
    const v = n * raster;
    const t = (v - va) / (vb - va);
    const q: Vec3 = [z.a[0] + (z.b[0] - z.a[0]) * t, z.a[1] + (z.b[1] - z.a[1]) * t, z.a[2] + (z.b[2] - z.a[2]) * t];
    const b = p.bild(q);
    if (!b) continue;
    const pos = seite === "oben" ? b.x : b.y;
    if (pos < -0.5 || pos > laenge + 0.5) continue;
    const zahl = Math.abs(v / schritt - Math.round(v / schritt)) < 1e-6;
    marken.push({ v: Math.abs(v) < 1e-9 ? 0 : v, pos, ...(zahl && { text: cmText(v, schritt) }) });
  }
  const geordnet = [...marken].sort((a,b) => a.pos-b.pos);
  const zuEng = (m: Marke[], abstand: number) => m.some((v,i) => i > 0 && v.pos-m[i-1].pos < abstand-1e-6);
  if (zuEng(geordnet,TEIL_ABSTAND) || zuEng(geordnet.filter((m) => m.text !== undefined),ZAHL_ABSTAND)) return null;
  return { achse, schritt, teil, marken };
}

// Beide Lineale; null bei kantiger Ebene
export function linealStand(p: Projektion): LinealStand | null {
  const ebene = bezugsebene(p);
  if (kantig(p.blick, ebene.normale)) return null;
  return { ebene, oben: linealSeite(p, ebene, "oben"), links: linealSeite(p, ebene, "links") };
}

// Gleicher Stand (nichts neu zeichnen)? Marken auf 0,1 px genau
export function gleicherStand(a: LinealStand | null, b: LinealStand | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const seite = (x: LinealSeite | null, y: LinealSeite | null) =>
    x === y || (!!x && !!y && x.achse === y.achse && x.schritt === y.schritt && x.marken.length === y.marken.length && x.marken.every((m, i) => m.v === y.marken[i].v && Math.abs(m.pos - y.marken[i].pos) < 0.1));
  return a.ebene.normale === b.ebene.normale && a.ebene.oben === b.ebene.oben && seite(a.oben, b.oben) && seite(a.links, b.links);
}

// Ortho: Frustumhöhe, die am Ziel denselben Maßstab hat wie die Perspektive im Abstand d
export const orthoHoehe = (d: number, fovGrad: number) => 2 * d * Math.tan((fovGrad * Math.PI) / 360);
// Umgekehrt: Abstand, in dem die Perspektive die Höhe h am Ziel zeigt
export const perspektivAbstand = (h: number, fovGrad: number) => h / (2 * Math.tan((fovGrad * Math.PI) / 360));

// ── Teilung für die Prüfbilder: Abstand der Zahlen folgt der Reihe 1/2/5 · 10^k mm und hält mindestens `minPx`
// Pixel; Teilstriche zu 5 bzw. 10 je Schritt, sofern sie mindestens 5 px auseinander liegen. Rein, ohne three.js.

export interface LinealTeilung {
  schrittMm: number; // Abstand der Zahlen in mm
  teilMm: number | null; // Abstand der Teilstriche in mm (null: keine)
  stellen: number; // Nachkommastellen der cm-Zahlen
}

export const LINEAL_MIN_PX = 56;
const TEIL_MIN_PX = 5;

export function linealTeilung(mmProPixel: number, minPx = LINEAL_MIN_PX): LinealTeilung {
  if (!(mmProPixel > 0) || !Number.isFinite(mmProPixel)) return { schrittMm: 10, teilMm: null, stellen: 0 };
  const ziel = mmProPixel * minPx; // so viele mm braucht ein Schritt mindestens
  let k = Math.floor(Math.log10(ziel));
  let schritt = Number.POSITIVE_INFINITY;
  for (; schritt === Number.POSITIVE_INFINITY; k++) {
    for (const f of [1, 2, 5]) {
      const s = f * 10 ** k;
      if (s >= ziel * (1 - 1e-12)) {
        schritt = s;
        break;
      }
    }
  }
  const pxJeMm = 1 / mmProPixel;
  const zehntel = schritt / 10;
  const fuenftel = schritt / 5;
  const teilMm = zehntel * pxJeMm >= TEIL_MIN_PX ? zehntel : fuenftel * pxJeMm >= TEIL_MIN_PX ? fuenftel : null;
  // cm-Zahlen: Nachkommastellen nur, wenn der Schritt unter 1 cm liegt (2,5 · 0,5 …)
  const cm = schritt / 10;
  const stellen = cm >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(cm) - 1e-9));
  return { schrittMm: Number(schritt.toPrecision(12)), teilMm: teilMm === null ? null : Number(teilMm.toPrecision(12)), stellen };
}

// Zahl in cm mit fester Stellenzahl und Dezimalkomma (Prüfbilder; cmText oben wählt die Stellen aus dem Schritt)
export const cmTextStellen = (mm: number, stellen: number) => komma((mm / 10).toFixed(stellen)).replace(/^-0(,0+)?$/, "0");
