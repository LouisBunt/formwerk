// DXF lesen (wie in Blender): ASCII-DXF als Paare aus Gruppencode und Wert. Gelesen werden LINE,
// CIRCLE, ARC (exakt als Bogen), LWPOLYLINE und POLYLINE/VERTEX mit Bulges (je Segment Linie oder exakter Bogen,
// R = (s² + a²)/(2s)), SPLINE (durch die Fit-Punkte; ohne sie die NURBS-Kurve bis Grad 25 mit Gewichten ausgewertet
// und als interpolierender Spline durch dichte Punkte – gemeldet), ELLIPSE (als Polylinie, Abweichung ≤ Toleranz) und
// INSERT (Blöcke mit Verschiebung, Maßstab, Drehung; verschachtelt bis Tiefe 8, alle Einfügungen zusammen begrenzt –
// DXF_KURVEN_MAX, DXF_PUNKTE_MAX, DXF_EINTRAEGE_MAX). Objektkoordinaten (OCS, Gruppencodes 210/220/230)
// nach der Arbitrary-Axis-Regel in Weltkoordinaten; Z wird auf die Zielebene projiziert. Einheit aus $INSUNITS
// (0 = ohne → mm). Alles andere (TEXT, HATCH, DIMENSION …) wird gezählt und gemeldet, nicht still verworfen.

import { bulgeBogen, kreisMitte, type Kurve2D, kurveGueltig, mitteBogen, type P2 } from "./kurven.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

// ── Grenzen für die ganze Zeichnung ──────────────────────────────────────────────────────────────────────────────
// Ein Block, der Blöcke einfügt, vervielfacht sich: F Einfügungen je Stufe ergeben F^Tiefe Kurven – bei F = 10 und
// Tiefe 8 aus einer Datei von 2 KB hundert Millionen. Vor dem Zeichnen wird darum gezählt, was herauskäme (je Block und Tiefe
// einmal gerechnet und gemerkt, jede Einfügung zählt; Kreise und Bögen unter ungleichem Maßstab als Polylinien mit 256
// bzw. 257 Punkten), und beim Zeichnen wird zur Sicherheit mitgezählt:
//   DXF_KURVEN_MAX 200 000: zehnmal so viele, wie der Import auf einmal einfügt (einfuegen.ts, MAX_KURVEN 20 000) –
//     Platz für Kurven, die als entartet wegfallen; mehr ließe sich ohnehin nicht einfügen.
//   DXF_PUNKTE_MAX 10 Mio.: 20 000 Kurven mit je 500 Punkten; im Speicher der Oberfläche ≈ 740 MB (je Punkt ein
//     Zahlenpaar, ≈ 74 Byte).
//   DXF_EINTRAEGE_MAX 2 Mio.: Einträge, die das Zeichnen durchgeht – jede Einfügung und alles, was nichts zeichnet
//     (Texte, Maße, leere, fehlende oder zu tief verschachtelte Blöcke), zählt mit; zehnmal so viele, wie Kurven gelesen
//     werden. Ein Fächer aus leeren Blöcken ergibt keine Kurve, kostete aber jede Einfügung (20^7 aus 3 KB: Minuten);
//     2 Mio. Einträge geht das Zeichnen in ≈ 0,3 s durch.
// Was ein Eintrag zeichnet, ist für jede Einfügung gleich und wird ab der zweiten gemerkt – eine Einfügung kostet so
// nur ihre Kurven und Punkte, nicht die Länge ihres Eintrags. Für einen einzelnen Eintrag:
//   DXF_SPLINE_GRAD_MAX 25: der höchste Grad, den auch der Rechenkern (OpenCascade) kennt. Ein Spline ohne Fit-Punkte
//     wird an bis zu 2 001 Stellen ausgewertet, jede kostet etwa Grad²/2 Schritte – Grad 2 000 aus 60 KB: Sekunden.
//     Höhere Grade werden übersprungen und gemeldet.
//   Ellipsen über mehr als einen Umlauf sind die ganze Ellipse (sonst 256 Punkte je Umlauf, beliebig viele).
export const DXF_KURVEN_MAX = 200_000;
export const DXF_PUNKTE_MAX = 10_000_000;
export const DXF_EINTRAEGE_MAX = 2_000_000;
export const DXF_SPLINE_GRAD_MAX = 25;

const zahlText = (n: number) => n.toLocaleString(gebiet(), { maximumFractionDigits: 0 });
function zuGross(wo: string, kurven: number, punkte: number | null): Error {
  const z = zahlText;
  const was = punkte === null ? tr`mehr als ${z(DXF_KURVEN_MAX)} Kurven oder ${z(DXF_PUNKTE_MAX)} Punkte` : tr`${z(kurven)} Kurven mit ${z(punkte)} Punkten`;
  return Object.assign(new Error(tr`„${wo}“ ist zu groß: Die Zeichnung ergäbe ${was} (ein Block, der mehrfach eingefügt ist, zählt jedes Mal). Formwerk liest höchstens ${z(DXF_KURVEN_MAX)} Kurven und ${z(DXF_PUNKTE_MAX)} Punkte aus einer Datei.`), { code: "zu_gross" });
}
function zuVieleEintraege(wo: string, eintraege: number): Error {
  const z = zahlText;
  return Object.assign(new Error(tr`„${wo}“ ist zu groß: Die Zeichnung hätte ${z(eintraege)} Einträge (ein Block, der mehrfach eingefügt ist, zählt jedes Mal – auch wenn er nichts zeichnet). Formwerk geht höchstens ${z(DXF_EINTRAEGE_MAX)} Einträge einer Datei durch.`), { code: "zu_gross" });
}

// $INSUNITS → mm (0 = ohne Einheit: null, der Import nimmt dann mm)
const INSUNITS: Record<number, number> = { 1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6, 8: 25.4e-6, 9: 0.0254, 10: 914.4, 11: 1e-7, 12: 1e-6, 13: 1e-3, 14: 100, 15: 10000, 16: 100000 };

export interface DxfErgebnis {
  kurven: Kurve2D[];
  mmJeEinheit: number | null; // null: Datei sagt nichts
  warnungen: string[];
}

type Paar = [number, string];
// besucht, gelesen: beim Zeichnen – ab dem zweiten Besuch gemerkt, was der Eintrag ergibt
type Entitaet = { typ: string; p: Paar[]; besucht?: boolean; gelesen?: unknown };

function paareLesen(text: string): Paar[] {
  const z = text.split(/\r?\n/);
  const aus: Paar[] = [];
  for (let i = 0; i + 1 < z.length; i += 2) {
    const c = z[i].trim();
    if (c === "" && i === z.length - 2) break;
    const code = Number(c);
    if (!Number.isInteger(code)) throw fehler(tr`DXF: Zeile ${i + 1}: Gruppencode „${c.slice(0, 20)}“ ist keine Zahl (Binär-DXF wird nicht unterstützt)`);
    aus.push([code, z[i + 1].trim()]);
  }
  return aus;
}

// Entitäten zwischen zwei Codes 0 (POLYLINE samt VERTEX bis SEQEND zusammen)
function entitaeten(paare: Paar[], von: number, bis: number): Entitaet[] {
  const aus: Entitaet[] = [];
  let i = von;
  while (i < bis) {
    if (paare[i][0] !== 0) {
      i++;
      continue;
    }
    const typ = paare[i][1];
    let j = i + 1;
    while (j < bis && paare[j][0] !== 0) j++;
    const e: Entitaet = { typ, p: paare.slice(i + 1, j) };
    if (typ === "POLYLINE") {
      // VERTEX-Sätze anhängen (mit Code 0 „VERTEX“ als Trenner), bis SEQEND
      while (j < bis && paare[j][1] !== "SEQEND" && paare[j][0] === 0 && paare[j][1] === "VERTEX") {
        let k = j + 1;
        while (k < bis && paare[k][0] !== 0) k++;
        e.p.push([0, "VERTEX"], ...paare.slice(j + 1, k));
        j = k;
      }
      if (j < bis && paare[j][1] === "SEQEND") {
        j++;
        while (j < bis && paare[j][0] !== 0) j++;
      }
    }
    aus.push(e);
    i = j;
  }
  return aus;
}

const wert = (e: Entitaet, code: number, vorgabe = 0): number => {
  const p = e.p.find((x) => x[0] === code);
  const v = p ? Number(p[1]) : vorgabe;
  return Number.isFinite(v) ? v : vorgabe;
};
const text = (e: Entitaet, code: number) => e.p.find((x) => x[0] === code)?.[1] ?? "";

// Kurven und Punkte, die eine Entität (ohne INSERT) beim Zeichnen ergibt – gezählt wie zeichnen sie liest. Kreise und
// Bögen (auch Bögen aus Bulges) bleiben unter einer ähnlichen Abbildung, was sie sind; sonst werden sie Polylinien mit
// 256 bzw. 257 Punkten (abbilden). `aehnlichBisher`: ob alle Einfügungen darüber ähnlich bilden – ihr Produkt ist es
// dann auch; heben sich zwei ungleiche Maßstäbe auf, zählt das hier zu viel, nie zu wenig.
function eigenerUmfang(e: Entitaet, aehnlichBisher: boolean): [number, number] {
  const zaehle = (code: number) => e.p.reduce((n, x) => n + (x[0] === code ? 1 : 0), 0);
  const bulges = () => e.p.reduce((n, x) => n + (x[0] === 42 && Number(x[1]) ? 1 : 0), 0);
  const kreisBleibt = (o: Abb) => aehnlichBisher && aehnlich(o, VORAB_GENAU);
  // Polylinie: ohne Bulges eine Kurve; mit Bulges je Segment eine – Linie (2 Punkte) oder Bogen (3, abgetastet 257)
  const zug = (punkte: number, zu: boolean, o: Abb): [number, number] => {
    if (punkte < 2) return [0, 0];
    const segs = zu ? punkte : punkte - 1;
    const boegen = Math.min(segs, bulges());
    return boegen ? [segs, 2 * (segs - boegen) + boegen * (kreisBleibt(o) ? 3 : 257)] : [1, punkte];
  };
  switch (e.typ) {
    case "LINE":
      return [1, 2];
    case "CIRCLE":
      return [1, kreisBleibt(ocs(e)) ? 1 : 256];
    case "ARC":
      return [1, kreisBleibt(ocs(e)) ? 3 : 257];
    case "ELLIPSE":
      return [1, 257];
    case "LWPOLYLINE":
      return zug(zaehle(10), (wert(e, 70) & 1) === 1, ocs(e, 38));
    case "POLYLINE":
      return wert(e, 70) & (16 | 64) ? [0, 0] : zug(e.p.reduce((n, x) => n + (x[0] === 0 && x[1] === "VERTEX" ? 1 : 0), 0), (wert(e, 70) & 1) === 1, wert(e, 70) & 8 ? EINS : ocs(e));
    case "SPLINE": {
      const fit = zaehle(11), ctrl = zaehle(10), grad = wert(e, 71, 3);
      if (fit >= 2) return [1, fit + 1];
      if (ctrl < 2 || grad > DXF_SPLINE_GRAD_MAX) return [0, 0];
      return grad === 1 ? [1, ctrl] : [1, Math.min(2000, Math.max(16, ctrl * 8)) + 1];
    }
    default:
      return [0, 0];
  }
}
const punkteVon = (k: Kurve2D) => (k.art === "linie" ? 2 : k.art === "bogen" ? 3 : k.art === "kreis" ? 1 : k.punkte.length);

// 2D-Abbildung (affin) für INSERT: p ↦ M·p + t
type Abb = { a: number; b: number; c: number; d: number; tx: number; ty: number }; // [a c; b d]
const EINS: Abb = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
const anw = (m: Abb, p: P2): P2 => [m.a * p[0] + m.c * p[1] + m.tx, m.b * p[0] + m.d * p[1] + m.ty];
const nach = (m: Abb, n: Abb): Abb => ({ a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b, c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d, tx: m.a * n.tx + m.c * n.ty + m.tx, ty: m.b * n.tx + m.d * n.ty + m.ty });
const det = (m: Abb) => m.a * m.d - m.b * m.c;
// Ähnlichkeitsabbildung: Spalten gleich lang und senkrecht (Drehung, gleichmäßiger Maßstab, Spiegelung), bis auf
// `genau` (relativ). Die Zählung vorab prüft jede Abbildung für sich strenger (VORAB_GENAU): neun Abweichungen knapp unter
// der Duldung des Zeichnens (8 Einfügungen und die OCS) ergäben zusammen mehr – so zählt sie nie zu wenig.
const VORAB_GENAU = 1e-12;
function aehnlich(m: Abb, genau = 1e-9): boolean {
  const sx = Math.hypot(m.a, m.b), sy = Math.hypot(m.c, m.d);
  return Math.abs(sx - sy) <= genau * Math.max(sx, sy) && Math.abs(m.a * m.c + m.b * m.d) <= genau * sx * sy;
}

// Einfügung (INSERT) ohne Verschiebung: Drehung (Code 50, Grad) nach Maßstab (41, 42)
function einfuegung(e: Entitaet): Abb {
  const sx = wert(e, 41, 1), sy = wert(e, 42, 1), w = (wert(e, 50, 0) * Math.PI) / 180;
  const cos = Math.cos(w), sin = Math.sin(w);
  return { a: cos * sx, b: sin * sx, c: -sin * sy, d: cos * sy, tx: 0, ty: 0 };
}

// Extrusionsrichtung N (Gruppencodes 210/220/230, normiert)
function normale(e: Entitaet): [number, number, number] {
  const nx = wert(e, 210, 0), ny = wert(e, 220, 0), nz = wert(e, 230, 1);
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}
// OCS → WCS (Arbitrary Axis Algorithm), projiziert auf XY: Spalten Ax, Ay und die Erhebung z·N (z = OCS-Z der
// Entität: Code 30 bei CIRCLE/ARC/INSERT/POLYLINE, 38 bei LWPOLYLINE) – bei schräger Normale verschiebt sie in XY
function ocs(e: Entitaet, zCode = 30): Abb {
  const [nx, ny, nz] = normale(e);
  const z = wert(e, zCode, 0);
  if (Math.abs(nx) < 1e-12 && Math.abs(ny) < 1e-12 && nz > 0) return EINS;
  // Ax = (Wy oder Wz) × N
  let ax: number[];
  if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) ax = [nz, 0, -nx]; // Wy × N = (1·nz − 0, 0, 0 − 1·nx)
  else ax = [-ny, nx, 0]; // Wz × N
  const la = Math.hypot(ax[0], ax[1], ax[2]);
  ax = ax.map((x) => x / la);
  const ay = [ny * ax[2] - nz * ax[1], nz * ax[0] - nx * ax[2], nx * ax[1] - ny * ax[0]]; // N × Ax
  return { a: ax[0], b: ax[1], c: ay[0], d: ay[1], tx: nx * z, ty: ny * z };
}

// Kurve abbilden – Bögen bleiben Bögen (drei Punkte), Kreise unter nicht-ähnlicher Abbildung werden Polylinien
function abbilden(k: Kurve2D, m: Abb): Kurve2D {
  if (m === EINS) return k;
  switch (k.art) {
    case "linie":
      return { art: "linie", a: anw(m, k.a), b: anw(m, k.b) };
    case "bogen": {
      // Ähnlich (gleicher Maßstab in alle Richtungen, auch gespiegelt): bleibt ein Kreisbogen. Sonst wird er eine Ellipse –
      // dann abtasten (256 Sehnen je Umlauf), drei abgebildete Punkte ergäben einen falschen Kreis.
      if (aehnlich(m)) return { art: "bogen", a: anw(m, k.a), m: anw(m, k.m), b: anw(m, k.b) };
      const c = kreisMitte(k.a, k.m, k.b);
      if (!c) return { art: "linie", a: anw(m, k.a), b: anw(m, k.b) };
      const r = Math.hypot(k.a[0] - c[0], k.a[1] - c[1]);
      const w = (p: P2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
      const voll = 2 * Math.PI;
      const ccw = (x: number) => (((x - w(k.a)) % voll) + voll) % voll;
      const gegen = ccw(w(k.m)) < ccw(w(k.b));
      const spanne = gegen ? ccw(w(k.b)) : -(voll - ccw(w(k.b)));
      const n = Math.max(4, Math.ceil((Math.abs(spanne) / voll) * 256));
      return { art: "polylinie", punkte: Array.from({ length: n + 1 }, (_, i) => anw(m, [c[0] + r * Math.cos(w(k.a) + (spanne * i) / n), c[1] + r * Math.sin(w(k.a) + (spanne * i) / n)])), geschlossen: false };
    }
    case "kreis": {
      if (aehnlich(m)) return { art: "kreis", mitte: anw(m, k.mitte), radius: k.radius * Math.hypot(m.a, m.b) };
      const n = 256;
      return { art: "polylinie", punkte: Array.from({ length: n }, (_, i) => anw(m, [k.mitte[0] + k.radius * Math.cos((2 * Math.PI * i) / n), k.mitte[1] + k.radius * Math.sin((2 * Math.PI * i) / n)])), geschlossen: true };
    }
    case "polylinie":
      return { ...k, punkte: k.punkte.map((p) => anw(m, p)) };
    case "spline":
      return { art: "spline", punkte: k.punkte.map((p) => anw(m, p)) };
  }
}

// NURBS auswerten (de Boor, rational über homogene Koordinaten)
function nurbsPunkt(grad: number, knoten: number[], ctrl: P2[], gew: number[], t: number): P2 {
  const n = ctrl.length - 1;
  let s = grad;
  while (s < n && t >= knoten[s + 1]) s++;
  const d = Array.from({ length: grad + 1 }, (_, j) => {
    const i = s - grad + j;
    const w = gew[i] ?? 1;
    return [ctrl[i][0] * w, ctrl[i][1] * w, w];
  });
  for (let r = 1; r <= grad; r++)
    for (let j = grad; j >= r; j--) {
      const i = s - grad + j;
      const nenner = knoten[i + grad - r + 1] - knoten[i];
      const al = nenner === 0 ? 0 : (t - knoten[i]) / nenner;
      for (let q = 0; q < 3; q++) d[j][q] = (1 - al) * d[j - 1][q] + al * d[j][q];
    }
  const h = d[grad];
  return [h[0] / h[2], h[1] / h[2]];
}

export function dxfLesen(textDaten: string, wo = "DXF"): DxfErgebnis {
  const paare = paareLesen(textDaten);
  const warnungen: string[] = [];
  // Abschnitte
  const abschnitte = new Map<string, [number, number]>();
  for (let i = 0; i < paare.length; i++) {
    if (paare[i][0] === 0 && paare[i][1] === "SECTION" && paare[i + 1]?.[0] === 2) {
      const name = paare[i + 1][1];
      let j = i + 2;
      while (j < paare.length && !(paare[j][0] === 0 && paare[j][1] === "ENDSEC")) j++;
      abschnitte.set(name, [i + 2, j]);
      i = j;
    }
  }
  const ent = abschnitte.get("ENTITIES");
  if (!ent) throw fehler(tr`„${wo}“: kein ENTITIES-Abschnitt – keine DXF-Zeichnung`);
  let mm: number | null = null;
  const kopf = abschnitte.get("HEADER");
  if (kopf) {
    for (let i = kopf[0]; i < kopf[1]; i++)
      if (paare[i][0] === 9 && paare[i][1] === "$INSUNITS" && paare[i + 1]?.[0] === 70) {
        const u = Number(paare[i + 1][1]);
        mm = INSUNITS[u] ?? null;
      }
  }
  // Blöcke
  const bloecke = new Map<string, { basis: P2; e: Entitaet[] }>();
  const bl = abschnitte.get("BLOCKS");
  if (bl) {
    const alle = entitaeten(paare, bl[0], bl[1]);
    let aktuell: { name: string; basis: P2; e: Entitaet[] } | null = null;
    for (const e of alle) {
      if (e.typ === "BLOCK") aktuell = { name: text(e, 2), basis: [wert(e, 10), wert(e, 20)], e: [] };
      else if (e.typ === "ENDBLK") {
        if (aktuell) bloecke.set(aktuell.name, { basis: aktuell.basis, e: aktuell.e });
        aktuell = null;
      } else aktuell?.e.push(e);
    }
  }

  // Vor dem Zeichnen zählen (DXF_*_MAX): Umfang je Block, Tiefe und Art der Abbildung (ähnlich oder nicht) gemerkt – ein
  // Block, der tausendfach eingefügt ist, wird einmal gerechnet und zählt tausendfach. Gleiche Regeln wie zeichnen:
  // fehlender Block und Tiefe ≥ 8 ergeben nichts, sind aber wie jeder andere Eintrag ein Schritt des Zeichnens (dritte
  // Zahl).
  // Gemerkt am Block selbst, je Tiefe und Art der Abbildung – nie unter einem Text aus seinem Namen
  const liste = entitaeten(paare, ent[0], ent[1]);
  const gemerkt = new Map<object, [number, number, number][]>();
  const umfang = (es: Entitaet[], tiefe: number, aehnlichBisher: boolean): [number, number, number] => {
    let k = 0, p = 0, n = es.length;
    for (const e of es) {
      let u: readonly number[] | undefined;
      if (e.typ !== "INSERT") u = eigenerUmfang(e, aehnlichBisher);
      else {
        const b = bloecke.get(text(e, 2));
        if (!b || tiefe >= 8) continue;
        const ae = aehnlichBisher && aehnlich(nach(ocs(e), einfuegung(e)), VORAB_GENAU);
        let je = gemerkt.get(b);
        if (!je) gemerkt.set(b, (je = []));
        const stufe = 2 * (tiefe + 1) + (ae ? 1 : 0);
        u = je[stufe] ??= umfang(b.e, tiefe + 1, ae);
      }
      k += u[0];
      p += u[1];
      n += u[2] ?? 0;
    }
    return [k, p, n];
  };
  const [kurvenVorab, punkteVorab, eintraegeVorab] = umfang(liste, 0, true);
  if (kurvenVorab > DXF_KURVEN_MAX || punkteVorab > DXF_PUNKTE_MAX) throw zuGross(wo, kurvenVorab, punkteVorab);
  if (eintraegeVorab > DXF_EINTRAEGE_MAX) throw zuVieleEintraege(wo, eintraegeVorab);

  const kurven: Kurve2D[] = [];
  const uebersprungen = new Map<string, number>();
  let splineGenaehert = 0;
  let stuetzpunkte = 0; // mitgezählt beim Zeichnen
  const weg = (typ: string) => uebersprungen.set(typ, (uebersprungen.get(typ) ?? 0) + 1);
  const dazu = (k: Kurve2D, m: Abb) => {
    const x = abbilden(k, m);
    if (!kurveGueltig(x)) return;
    stuetzpunkte += punkteVon(x);
    if (kurven.length >= DXF_KURVEN_MAX || stuetzpunkte > DXF_PUNKTE_MAX) throw zuGross(wo, 0, null);
    kurven.push(x);
  };

  // Was ein Eintrag zeichnet, in den Koordinaten seines Blocks: Kurven, die eigene Abbildung (OCS; null: keine) und was
  // übersprungen wird. Für jede Einfügung gleich – ab dem zweiten Besuch gemerkt: sonst kostete jede Einfügung so viel,
  // wie ihr Eintrag lang ist (jeder Wert gesucht, jeder Spline neu ausgewertet), vorab gezählt sind aber nur Kurven,
  // Punkte und Einträge. Einmal Besuchtes (fast alles außerhalb von Blöcken) merkt sich nichts.
  type Gelesen = { kurven: Kurve2D[]; eigene: Abb | null; weg: string | null; genaehert: boolean };
  type Einfuegung = { b: { basis: P2; e: Entitaet[] } | undefined; o: Abb; t: Abb };
  const gelesen = <T extends Gelesen | Einfuegung>(e: Entitaet, lesen: (e: Entitaet) => T): T => {
    if (e.gelesen) return e.gelesen as T;
    const g = lesen(e);
    if (e.besucht) e.gelesen = g;
    else e.besucht = true;
    return g;
  };
  const nur = (kurven: Kurve2D[], eigene: Abb | null = null): Gelesen => ({ kurven, eigene, weg: null, genaehert: false });
  const nichts = (weg: string): Gelesen => ({ kurven: [], eigene: null, weg, genaehert: false });

  // Ohne Bulges: eine Polylinie; sonst je Segment Linie oder Bogen
  const polylinie = (punkte: { p: P2; bulge: number }[], zu: boolean): Kurve2D[] => {
    if (punkte.length < 2) return [];
    const segs = zu ? punkte.length : punkte.length - 1;
    if (punkte.every((x, i) => x.bulge === 0 || (!zu && i === punkte.length - 1))) return [{ art: "polylinie", punkte: punkte.map((x) => x.p), geschlossen: zu }];
    const aus: Kurve2D[] = [];
    for (let i = 0; i < segs; i++) {
      const a = punkte[i], b = punkte[(i + 1) % punkte.length];
      aus.push(bulgeBogen(a.p, b.p, a.bulge));
    }
    return aus;
  };

  const eintragLesen = (e: Entitaet): Gelesen => {
    switch (e.typ) {
      case "LINE":
        return nur([{ art: "linie", a: [wert(e, 10), wert(e, 20)], b: [wert(e, 11), wert(e, 21)] }]);
      case "CIRCLE":
        return nur([{ art: "kreis", mitte: [wert(e, 10), wert(e, 20)], radius: wert(e, 40) }], ocs(e));
      case "ARC":
        return nur([mitteBogen([wert(e, 10), wert(e, 20)], wert(e, 40), wert(e, 50), wert(e, 51))], ocs(e));
      case "LWPOLYLINE": {
        // y je Punkt: der nächste Code 20 hinter seinem Code 10 – noch offen sind immer die letzten Punkte (linear
        // statt für jeden Punkt von vorn gesucht)
        const punkte: { p: P2; bulge: number }[] = [];
        let offen = 0;
        for (const [c, v] of e.p) {
          if (c === 10) punkte.push({ p: [Number(v), 0], bulge: 0 });
          else if (c === 20) for (; offen < punkte.length; offen++) punkte[offen].p[1] = Number(v);
          else if (c === 42 && punkte.length) punkte[punkte.length - 1].bulge = Number(v) || 0;
        }
        return nur(polylinie(punkte, (wert(e, 70) & 1) === 1), ocs(e, 38));
      }
      case "POLYLINE": {
        const flags = wert(e, 70);
        if (flags & (16 | 64)) return nichts(flags & 64 ? tr("POLYLINE (Polyface-Netz)") : tr("POLYLINE (Polygon-Netz)"));
        const punkte: { p: P2; bulge: number }[] = [];
        let v: { p: P2; bulge: number } | null = null;
        for (const [c, w] of e.p) {
          if (c === 0 && w === "VERTEX") {
            v = { p: [0, 0], bulge: 0 };
            punkte.push(v);
          } else if (v && c === 10) v.p = [Number(w), v.p[1]];
          else if (v && c === 20) v.p = [v.p[0], Number(w)];
          else if (v && c === 42) v.bulge = Number(w) || 0;
        }
        return nur(polylinie(punkte, (flags & 1) === 1), flags & 8 ? null : ocs(e)); // 3D-Polylinie: Weltkoordinaten
      }
      case "SPLINE": {
        // y wie bei der Polylinie: der nächste Code 20 (Kontrollpunkt) bzw. 21 (Fit-Punkt) dahinter
        const fit: P2[] = [], ctrl: P2[] = [], knoten: number[] = [], gew: number[] = [];
        let fitOffen = 0, ctrlOffen = 0;
        for (const [c, v] of e.p) {
          if (c === 11) fit.push([Number(v), 0]);
          else if (c === 10) ctrl.push([Number(v), 0]);
          else if (c === 21) for (; fitOffen < fit.length; fitOffen++) fit[fitOffen][1] = Number(v);
          else if (c === 20) for (; ctrlOffen < ctrl.length; ctrlOffen++) ctrl[ctrlOffen][1] = Number(v);
          else if (c === 40) knoten.push(Number(v));
          else if (c === 41) gew.push(Number(v));
        }
        const zu = (wert(e, 70) & 1) === 1;
        if (fit.length >= 2) return nur([{ art: "spline", punkte: zu && (fit[0][0] !== fit[fit.length - 1][0] || fit[0][1] !== fit[fit.length - 1][1]) ? [...fit, fit[0]] : fit }]);
        const grad = wert(e, 71, 3);
        if (ctrl.length < 2 || knoten.length !== ctrl.length + grad + 1) return nichts(tr("SPLINE (unvollständig)"));
        if (grad > DXF_SPLINE_GRAD_MAX) return nichts(tr`SPLINE (Grad über ${DXF_SPLINE_GRAD_MAX})`);
        if (grad === 1) return nur([{ art: "polylinie", punkte: ctrl, geschlossen: zu }]);
        const t0 = knoten[grad], t1 = knoten[ctrl.length];
        const n = Math.min(2000, Math.max(16, ctrl.length * 8));
        const punkte = Array.from({ length: n + 1 }, (_, i) => nurbsPunkt(grad, knoten, ctrl, gew, t0 + ((t1 - t0) * i) / n));
        return { kurven: [{ art: "spline", punkte }], eigene: null, weg: null, genaehert: true };
      }
      case "ELLIPSE": {
        // Mitte und Hauptachse in Weltkoordinaten; Nebenachse = (N × Hauptachse)·Verhältnis
        const c = [wert(e, 10), wert(e, 20), wert(e, 30)];
        const A = [wert(e, 11), wert(e, 21), wert(e, 31)];
        const [nx, ny, nz] = normale(e);
        const q = wert(e, 40, 1);
        const B = [(ny * A[2] - nz * A[1]) * q, (nz * A[0] - nx * A[2]) * q, (nx * A[1] - ny * A[0]) * q];
        let p0 = wert(e, 41, 0), p1 = wert(e, 42, 2 * Math.PI);
        if (p1 <= p0) p1 += 2 * Math.PI;
        if (p1 - p0 > 2 * Math.PI) p1 = p0 + 2 * Math.PI; // mehr als ein Umlauf: die ganze Ellipse
        const zu = Math.abs(p1 - p0 - 2 * Math.PI) < 1e-9;
        // 256 Sehnen je Umlauf: Abweichung ≤ r·(1 − cos(π/256)) ≈ 7,5·10⁻⁵·r (r = 100 mm → 0,008 mm)
        const n = Math.max(8, Math.ceil(((p1 - p0) / (2 * Math.PI)) * 256));
        const pt = (t: number): P2 => [c[0] + A[0] * Math.cos(t) + B[0] * Math.sin(t), c[1] + A[1] * Math.cos(t) + B[1] * Math.sin(t)];
        const punkte = Array.from({ length: zu ? n : n + 1 }, (_, i) => pt(p0 + ((p1 - p0) * i) / n));
        return nur(Math.hypot(A[0], A[1], A[2]) > 0 ? [{ art: "polylinie", punkte, geschlossen: zu }] : []);
      }
      default:
        return nichts(e.typ);
    }
  };
  // Einfügung (INSERT): p ↦ R·S·(p − basis) + einfuege, davor die OCS
  const einfuegungLesen = (e: Entitaet): Einfuegung => {
    const b = bloecke.get(text(e, 2));
    if (!b) return { b, o: EINS, t: EINS };
    const lokal = einfuegung(e);
    const t = anw(lokal, [-b.basis[0], -b.basis[1]]);
    return { b, o: ocs(e), t: { ...lokal, tx: t[0] + wert(e, 10), ty: t[1] + wert(e, 20) } };
  };

  const zeichnen = (liste: Entitaet[], m0: Abb, tiefe: number) => {
    for (const e of liste) {
      if (e.typ === "INSERT") {
        const { b, o, t } = gelesen(e, einfuegungLesen);
        if (!b || tiefe >= 8) {
          weg(b ? tr("INSERT (zu tief verschachtelt)") : tr("INSERT (Block fehlt)"));
          continue;
        }
        const m = nach(nach(m0, o), t);
        // Ohne Fläche (det 0) oder über den Zahlenbereich hinaus (Maßstäbe, deren Produkt überläuft, je für sich aber
        // gleichmäßig – vorab als Kreise gezählt): die Einfügung zeichnet nichts. Ihre Kreise würden sonst Polylinien aus
        // 256 ungültigen Punkten, die das Zeichnen erst rechnet und dann verwirft
        const flaeche = Math.abs(det(m));
        if (!(flaeche > 0 && flaeche < Infinity)) continue;
        zeichnen(b.e, m, tiefe + 1);
        continue;
      }
      const g = gelesen(e, eintragLesen);
      if (g.weg) weg(g.weg);
      if (g.genaehert) splineGenaehert++;
      const m = g.eigene ? nach(m0, g.eigene) : m0;
      for (const k of g.kurven) dazu(k, m);
    }
  };
  zeichnen(liste, EINS, 0);
  if (splineGenaehert) warnungen.push(tr`${splineGenaehert} Splines ohne Fit-Punkte als Interpolation durch dichte Punkte übernommen`);
  if (uebersprungen.size) warnungen.push(tr`übersprungen: ${[...uebersprungen].map(([t, n]) => `${n}× ${t}`).join(", ")}`);
  if (!kurven.length) throw fehler(tr`„${wo}“ enthält keine Kurven${uebersprungen.size ? tr` (nur ${[...uebersprungen.keys()].join(", ")})` : ""}`);
  return { kurven, mmJeEinheit: mm, warnungen };
}
