// Kontur2D – ebene Flächen mit Löchern, rein in TS. Dünne Hülle um clipper2-ts:
// Nur diese Datei kennt Clipper, alle Ein- und Ausgaben sind eigene Typen – ein Austausch der Bibliothek
// bleibt so auf diese Datei beschränkt. Läuft ohne Kern und ohne WASM (auch unter Windows).
//
// Raster: Clipper2 rechnet auf Ganzzahlen exakt. Jede Koordinate wird darum auf PRAEZISION = 1e-4 mm gerundet
// (4 Nachkommastellen wie das SVG-Format in geometrie/svg.ts). Das liegt weit unter der Druckauflösung, aber über der
// Kern-Toleranz (nativ 1e-7, WASM-Fuzzy 1e-6): Ecken, die Clipper trennt, hält auch der Kern auseinander.
//
// Normalform (Ergebnis jeder Operation hier): Teile sind disjunkt, außen gegen den Uhrzeigersinn (positive
// Fläche), Löcher im Uhrzeigersinn; eine Insel in einem Loch ist ein eigenes Teil. Keine doppelten und keine
// kollinearen Punkte, kein wiederholter Startpunkt. Wie bei Clipper2 üblich dürfen sich Ringe in einzelnen
// Punkten berühren (Loch mit Spitze auf dem Außenrand, Außenring mit wiederholtem Knoten) – der Profilbau
// kommt damit zurecht, Clipper2 kennt kein „streng einfach“.
// Winkel in Grad wie im Kern-Protokoll; Längen in mm.

import {
  area,
  ClipperOffset,
  Clipper64,
  ClipType,
  EndType,
  FillRule,
  JoinType,
  type Path64,
  type Paths64,
  PointInPolygonResult,
  pointInPolygon,
  type PolyPath64,
  PolyTree64,
} from "clipper2-ts";
import { tr } from "../sprache/sprache.ts";

export type P2 = [number, number];
/** Geschlossener Ring ohne wiederholten Startpunkt. */
export type Ring = P2[];
/** Ein zusammenhängendes Stück: Außenring CCW, Löcher CW. */
export interface Teil {
  aussen: Ring;
  loecher: Ring[];
}
/** Normalform: disjunkte Teile (siehe Kopf). */
export type Kontur2D = Teil[];
export type FuellRegel = "nonzero" | "evenodd";
export type Ecken = "rund" | "spitz";

export const PRAEZISION = 1e-4; // mm, Rasterweite aller Ergebnisse
// Sehnentoleranz für Kreise, Bögen und runde Versatz-Ecken: größte Abweichung Sehne ↔ Bogen (Pfeilhöhe).
// 0,01 mm liegt im Bereich der Export-Tessellierung des Kerns (0,0002 × Modellgröße) und weit unter einer Linie.
export const SEHNEN_TOLERANZ = 0.01;
// Spitze Ecken werden höchstens so weit (Vielfache des Versatzes) hinausgezogen, sonst abgeschnitten.
// 4 lässt Ecken bis ~29° spitz (Quadrat braucht √2); spitzere Ecken liefen beim Versatz ins Unendliche.
export const GEHRUNG_GRENZE = 4;
const MIN_SEGMENTE = 8; // Vollkreis mindestens als Achteck – auch wenn die Toleranz gröber wäre
// „aussen“: Rasterrundung verschiebt eine Ecke um bis zu √½ · PRAEZISION – die Zugabe deckt das.
export const AUSSEN_ZUGABE = PRAEZISION;
const MAX_SEGMENTE = 100_000; // je Bogen: feiner ist auf dem Raster sinnlos und bremst Kern und Speicher
const SKALA = Math.round(1 / PRAEZISION);

export class KonturFehler extends Error {
  code = "ungueltige_eingabe" as const;
  constructor(text: string) {
    super(text);
    this.name = "KonturFehler";
  }
}

// ── Raster und Umwandlung (nur hier kommen Clipper-Typen vor) ───────────────
const ganz = (v: number) => {
  if (!Number.isFinite(v)) throw new KonturFehler(tr`Ungültige Koordinate ${v}`);
  const g = Math.round(v * SKALA);
  if (!Number.isSafeInteger(g)) throw new KonturFehler(tr`Koordinate ${v} liegt außerhalb des Rechenbereichs`);
  return g;
};
/** Koordinate auf das Raster runden (wie es jede Operation tut). */
export const runden = (v: number) => ganz(v) / SKALA;

function zuPfad(r: Ring, positiv?: boolean): Path64 {
  const p: Path64 = r.map(([x, y]) => ({ x: ganz(x), y: ganz(y) }));
  if (positiv !== undefined && p.length >= 3 && area(p) > 0 !== positiv) p.reverse();
  return p;
}
// Ein Versatz kann aus dem Rechenbereich hinausführen (riesiger Abstand, Gehrungsspitze) – dann Fehler statt
// Koordinaten, die nicht mehr auf dem Raster liegen
const ausPfad = (p: Path64): Ring => p.map((q) => {
  if (!(Math.abs(q.x) <= Number.MAX_SAFE_INTEGER && Math.abs(q.y) <= Number.MAX_SAFE_INTEGER)) throw new KonturFehler(tr("Das Ergebnis liegt außerhalb des Rechenbereichs"));
  return [q.x / SKALA, q.y / SKALA];
});

// Ringe nach NonZero, optional minus Löcher (ebenfalls NonZero) → Pfade wie Clipper2 sie liefert: außen positiv,
// Löcher negativ, jede Fläche mit Umlaufzahl 1 – gleich, wie die Eingabe umläuft oder sich selbst schneidet.
function nonZero(ringe: Paths64, loecher: Paths64 = []): Paths64 {
  const c = new Clipper64();
  c.preserveCollinear = false;
  c.addSubject(ringe);
  if (loecher.length > 0) c.addClip(loecher);
  const pfade: Paths64 = [];
  if (!c.execute(loecher.length > 0 ? ClipType.Difference : ClipType.Union, FillRule.NonZero, pfade)) throw new KonturFehler(tr("Ein Teil ließ sich nicht berechnen"));
  return pfade;
}

// Teile → Pfade, in denen jedes Teil höchstens Umlaufzahl 1 hat (außen +1, Löcher −1, Löcher im Außenring).
// Darauf rechnen alle Operationen mit „Positive“. Jedes Teil wird dazu erst für sich gerechnet (außen minus
// Löcher): Löcher wirken nur im eigenen Teil – ein Loch, das außerhalb liegt oder ein anderes Teil überdeckt,
// darf dort nichts abziehen; überlappende Löcher verschmelzen. Auch ohne Löcher, denn ein selbstschneidender
// Außenring (Acht, Gegenschleife aus einem fremden Zug) behält nur unter NonZero jede Schleife – ein bloß
// umgedrehter Ring unter „Positive“ verlöre die gegenläufigen, und dasselbe Teil hätte je nach Lochzahl eine
// andere Form. Jedes Loch wird vorher für sich vereinigt: danach läuft jede seiner Schleifen positiv um, sonst
// höben sich gegenläufige Schleifen zweier Löcher (z. B. einer Acht und derselben Acht umgedreht) auf.
const zuPfaden = (k: Kontur2D): Paths64 => k.flatMap((t) => nonZero([zuPfad(t.aussen)], t.loecher.flatMap((l) => nonZero([zuPfad(l)]))));

// Für Konturen, die schon in Normalform sind (Löcher liegen in ihrem Außenring): ohne Zwischenrechnung
const normalPfade = (k: Kontur2D): Paths64 => k.flatMap((t) => [zuPfad(t.aussen, true), ...t.loecher.map((l) => zuPfad(l, false))]);

function ausBaum(baum: PolyPath64): Kontur2D {
  const teile: Kontur2D = [];
  const aussen = (knoten: PolyPath64) => {
    const teil: Teil = { aussen: orientiert(ausPfad(knoten.poly ?? []), true), loecher: [] };
    if (teil.aussen.length < 3) return;
    teile.push(teil);
    for (let i = 0; i < knoten.count; i++) {
      const loch = knoten.child(i);
      const ring = orientiert(ausPfad(loch.poly ?? []), false);
      if (ring.length >= 3) teil.loecher.push(ring);
      for (let j = 0; j < loch.count; j++) aussen(loch.child(j)); // Inseln im Loch
    }
  };
  for (let i = 0; i < baum.count; i++) aussen(baum.child(i));
  return teile;
}

function rechnen(art: ClipType, a: Paths64, b: Paths64 | null, regel: FillRule): Kontur2D {
  const c = new Clipper64();
  c.preserveCollinear = false; // Clipper2-Standard ist true – die Normalform kennt keine kollinearen Punkte
  c.addSubject(a);
  if (b) c.addClip(b);
  const baum = new PolyTree64();
  if (!c.execute(art, regel, baum)) throw new KonturFehler(tr("Die Kontur ließ sich nicht berechnen"));
  return ausBaum(baum);
}

// ── Messen ──────────────────────────────────────────────────────────────────
/** Vorzeichenbehaftete Fläche (Gauß): positiv = gegen den Uhrzeigersinn. */
export function ringFlaeche(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return s / 2;
}
const orientiert = (r: Ring, ccw: boolean): Ring => (ringFlaeche(r) > 0 === ccw ? r : r.slice().reverse());

/** Netto-Fläche (Außenringe minus Löcher). */
export const flaeche = (k: Kontur2D) => k.reduce((s, t) => s + Math.abs(ringFlaeche(t.aussen)) - t.loecher.reduce((l, r) => l + Math.abs(ringFlaeche(r)), 0), 0);
export const teilFlaeche = (t: Teil) => flaeche([t]);
export function ringUmfang(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += Math.hypot(r[i][0] - r[j][0], r[i][1] - r[j][1]);
  return s;
}
export const umfang = (k: Kontur2D) => alleRinge(k).reduce((s, r) => s + ringUmfang(r), 0);
export const alleRinge = (k: Kontur2D): Ring[] => k.flatMap((t) => [t.aussen, ...t.loecher]);
export const ringAnzahl = (k: Kontur2D) => k.reduce((s, t) => s + 1 + t.loecher.length, 0);

export function grenzen(k: Kontur2D): { min: P2; max: P2 } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const t of k) for (const [x, y] of t.aussen) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return x0 <= x1 ? { min: [x0, y0], max: [x1, y1] } : null;
}

/** Lage eines Punkts zur Kontur (auf dem Raster geprüft). */
export function enthaelt(k: Kontur2D, p: P2): "innen" | "rand" | "aussen" {
  const q = { x: ganz(p[0]), y: ganz(p[1]) };
  for (const t of k) {
    const a = pointInPolygon(q, zuPfad(t.aussen));
    if (a === PointInPolygonResult.IsOn) return "rand";
    if (a === PointInPolygonResult.IsOutside) continue;
    let imLoch = false;
    for (const l of t.loecher) {
      const r = pointInPolygon(q, zuPfad(l));
      if (r === PointInPolygonResult.IsOn) return "rand";
      if (r === PointInPolygonResult.IsInside) imLoch = true;
    }
    if (!imLoch) return "innen";
  }
  return "aussen";
}

// ── Bauen und Normalform ────────────────────────────────────────────────────
/** Beliebige Ringe (jede Orientierung, auch überlappend oder selbstschneidend) → Normalform. NonZero ist die
 *  Regel von TrueType/CFF-Schriften und der SVG-Standard; Löcher müssen dort gegenläufig sein. */
export function ausRingen(ringe: Ring[], regel: FuellRegel = "nonzero"): Kontur2D {
  return rechnen(ClipType.Union, ringe.map((r) => zuPfad(r)), null, regel === "evenodd" ? FillRule.EvenOdd : FillRule.NonZero);
}

/** Ein Teil aus Außenring und Löchern, Orientierung egal. Löcher außerhalb fallen weg, überlappende verschmelzen.
 *  Ein selbstschneidender Außenring gilt nach NonZero: jede seiner Schleifen ist Material. */
export function teil(aussen: Ring, loecher: Ring[] = []): Kontur2D {
  return normalisieren([{ aussen, loecher }]);
}

/** Handgebaute oder fremde Konturen in Normalform bringen: Orientierung egal, selbstschneidende Ringe nach
 *  NonZero, Löcher wirken nur im eigenen Teil, überlappende Teile verschmelzen, alles aufs Raster. */
export const normalisieren = (k: Kontur2D): Kontur2D => rechnen(ClipType.Union, zuPfaden(k), null, FillRule.Positive);

/** Nur die Orientierung richten (außen CCW, Löcher CW) – ohne Rundung und ohne Vereinigung. */
export const orientieren = (k: Kontur2D): Kontur2D => k.map((t) => ({ aussen: orientiert(t.aussen, true), loecher: t.loecher.map((l) => orientiert(l, false)) }));

export const rechteck = (x0: number, y0: number, x1: number, y1: number): Ring =>
  orientiert([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true);

// ── Boolesche Operationen ───────────────────────────────────────────────────
export const vereinigen = (...k: Kontur2D[]): Kontur2D => rechnen(ClipType.Union, k.flatMap(zuPfaden), null, FillRule.Positive);
export const abziehen = (a: Kontur2D, b: Kontur2D): Kontur2D => rechnen(ClipType.Difference, zuPfaden(a), zuPfaden(b), FillRule.Positive);
export const schneiden = (a: Kontur2D, b: Kontur2D): Kontur2D => rechnen(ClipType.Intersection, zuPfaden(a), zuPfaden(b), FillRule.Positive);

// ── Versatz ─────────────────────────────────────────────────────────────────
export interface VersatzOptionen {
  ecken?: Ecken; // Standard „rund“: Außenecken werden Kreisbögen mit Radius |abstand|
  toleranz?: number; // Sehnentoleranz der runden Ecken, wirksam mindestens PRAEZISION
  gehrung?: number; // nur „spitz“: Grenze in Vielfachen des Abstands
}

// Versatz in Rastereinheiten samt Bogen-Toleranz. Toleranz mindestens eine Einheit (feiner geht auf dem Raster
// nicht; Clipper2 nähme unter 0,01 Einheiten stillschweigend seinen Standard |d|·0,002), höchstens |d|: Clipper2
// braucht 1 − tol/|d| ≥ −1 (sonst NaN-Schritte), und mehr hieße ohnehin Ecke als Fase.
// Grenzen (beide Richtungen): |d| im Rechenbereich – sonst verwürfe Clipper2 unendliche Werte still (leere
// Kontur) oder das Ergebnis läge jenseits des Rasters. Runde Ecken/Enden mit höchstens MAX_SEGMENTE Sehnen je
// Vollkreis wie bei den Sehnenzügen: Clipper2 legt π / acos(1 − tol/|d|) an, ohne Obergrenze – bei riesigem
// Abstand Millionen Punkte (Speicher voll), und rundet 1 − tol/|d| auf 1, unendlich viele.
function versatzEinheiten(abstand: number, toleranz: number, rund: boolean): { d: number; tol: number } {
  const d = abstand * SKALA, betrag = Math.abs(d);
  if (!(betrag <= Number.MAX_SAFE_INTEGER)) throw new KonturFehler(tr`Der Versatz ${abstand} führt aus dem Rechenbereich`);
  const tol = Math.max(1, Math.min(toleranz * SKALA, betrag));
  if (rund && tol < betrag && !(Math.PI / Math.acos(1 - tol / betrag) <= MAX_SEGMENTE))
    throw new KonturFehler(tr`Der Versatz ${abstand} ist für runde Ecken mit Sehnentoleranz ${toleranz} zu groß`);
  return { d, tol };
}

function optionenPruefen(toleranz: number, gehrung: number) {
  if (!(toleranz > 0)) throw new KonturFehler(tr("Die Sehnentoleranz muss größer als 0 sein"));
  if (!(gehrung >= 1)) throw new KonturFehler(tr("Die Gehrungsgrenze muss mindestens 1 sein"));
}

/** Versatz um `abstand` (positiv = nach außen, Löcher werden kleiner; negativ = nach innen).
 *  „rund“: konvexe Ecken werden Bögen (Sehnen innerhalb `toleranz`), „spitz“: Gehrung (Quadrat bleibt Quadrat).
 *  Konkave Ecken bleiben in beiden Fällen spitz – das ist der exakte Parallelabstand. */
export function versetzen(k: Kontur2D, abstand: number, o: VersatzOptionen = {}): Kontur2D {
  if (!Number.isFinite(abstand)) throw new KonturFehler(tr("Der Versatz muss eine Zahl sein"));
  const rund = (o.ecken ?? "rund") === "rund", toleranz = o.toleranz ?? SEHNEN_TOLERANZ, gehrung = o.gehrung ?? GEHRUNG_GRENZE;
  optionenPruefen(toleranz, gehrung);
  if (Math.abs(abstand) < PRAEZISION / 2) return normalisieren(k);
  const { d, tol } = versatzEinheiten(abstand, toleranz, rund);
  const off = new ClipperOffset(gehrung, tol);
  off.addPaths(normalPfade(normalisieren(k)), rund ? JoinType.Round : JoinType.Miter, EndType.Polygon);
  const baum = new PolyTree64();
  off.execute(d, baum);
  return ausBaum(baum);
}

export interface BandOptionen {
  enden?: "rund" | "flach" | "eckig"; // eckig: um die halbe Breite verlängert
  ecken?: Ecken;
  toleranz?: number;
  gehrung?: number;
}
/** Offene Polylinie → Band der Breite `breite` (je Seite breite/2), z. B. Stege und Verbindungen. */
export function band(punkte: P2[], breite: number, o: BandOptionen = {}): Kontur2D {
  // Unendlich ergäbe still eine leere Kontur (Clipper-Versatz ins Unendliche) – wie bei versetzen() ein Fehler
  if (!(Number.isFinite(breite) && breite > 0)) throw new KonturFehler(tr("Die Bandbreite muss eine Zahl größer als 0 sein"));
  if (punkte.length < 2) throw new KonturFehler(tr("Ein Band braucht mindestens zwei Punkte"));
  const ende = o.enden === "rund" ? EndType.Round : o.enden === "eckig" ? EndType.Square : EndType.Butt;
  const rund = (o.ecken ?? "rund") === "rund", toleranz = o.toleranz ?? SEHNEN_TOLERANZ, gehrung = o.gehrung ?? GEHRUNG_GRENZE;
  optionenPruefen(toleranz, gehrung);
  const { d, tol } = versatzEinheiten(breite / 2, toleranz, rund || ende === EndType.Round);
  const off = new ClipperOffset(gehrung, tol);
  off.addPath(zuPfad(punkte), rund ? JoinType.Round : JoinType.Miter, ende);
  const baum = new PolyTree64();
  off.execute(d, baum);
  return ausBaum(baum);
}

// ── Aufräumen ───────────────────────────────────────────────────────────────
/** Punkte entfernen, solange jeder entfernte Punkt höchstens `toleranz` neben dem verbleibenden Zug liegt
 *  (Ramer-Douglas-Peucker je Ring); danach neu vereinigt – Vereinfachen kann Ringe berühren lassen.
 *  Ringe, die dabei zerfallen, fallen weg. */
export function vereinfachen(k: Kontur2D, toleranz: number): Kontur2D {
  // Unendlich ließe RDP je Ring nur zwei Punkte übrig, die Kontur fiele still weg
  if (!(Number.isFinite(toleranz) && toleranz > 0)) throw new KonturFehler(tr("Die Toleranz muss eine Zahl größer als 0 sein"));
  const pfade = normalPfade(normalisieren(k)).map((p) => rdpRing(p, toleranz * SKALA)).filter((p) => p.length >= 3);
  return rechnen(ClipType.Union, pfade, null, FillRule.Positive);
}

// RDP mit dem Abstand zur STRECKE (nicht zur Geraden) auf einem geschlossenen Ring: Start und der entfernteste
// Punkt bleiben, beide Hälften werden geteilt, bis jeder Rest-Punkt nah genug liegt. Clipper2s simplifyPath
// hält die Grenze nicht sicher ein (am Kreis r 10 gemessen: 1,06 × eps).
function rdpRing(p: Path64, eps: number): Path64 {
  const n = p.length;
  if (n < 4) return p;
  let fern = 0, dmax = -1;
  for (let i = 1; i < n; i++) {
    const d = (p[i].x - p[0].x) ** 2 + (p[i].y - p[0].y) ** 2;
    if (d > dmax) [dmax, fern] = [d, i];
  }
  const q = (i: number) => p[i % n]; // Index n = Startpunkt (Ring geschlossen)
  const behalten = new Array<boolean>(n).fill(false);
  behalten[0] = behalten[fern] = true;
  const stapel: [number, number][] = [[0, fern], [fern, n]];
  while (stapel.length > 0) {
    const [a, b] = stapel.pop()!;
    let idx = -1, max = eps * eps;
    for (let i = a + 1; i < b; i++) {
      const d = streckenAbstand2(q(i), q(a), q(b));
      if (d > max) [max, idx] = [d, i];
    }
    if (idx < 0) continue;
    behalten[idx] = true;
    stapel.push([a, idx], [idx, b]);
  }
  return p.filter((_, i) => behalten[i]);
}

function streckenAbstand2(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
}

export interface SplitterOptionen {
  minBreite?: number; // Teil/Loch fällt weg, wenn es ÜBERALL schmaler ist (Erosion um minBreite/2 lässt nichts übrig)
  minFlaeche?: number; // Teil/Loch fällt weg, wenn seine Fläche kleiner ist
}
/** Splitter entfernen: ganze Teile und ganze Löcher, die überall dünner als `minBreite` oder kleiner als
 *  `minFlaeche` sind (Reste nahezu deckungsgleicher Kanten nach Booleans). Ein dünner Hals zwischen zwei
 *  dicken Stellen bleibt – das zu melden ist Sache der Machbarkeit, nicht dieses Aufräumens.
 *  Ein Loch, das wegfällt, wird gefüllt; das übrige Teil bleibt Punkt für Punkt unverändert. */
export function splitterEntfernen(k: Kontur2D, o: SplitterOptionen = {}): Kontur2D {
  const minBreite = o.minBreite ?? 0, minFlaeche = o.minFlaeche ?? 0;
  if (!(minBreite >= 0 && minFlaeche >= 0)) throw new KonturFehler(tr("Splitter-Grenzen dürfen nicht negativ sein"));
  const splitter = (ring: Ring) => {
    if (Math.abs(ringFlaeche(ring)) < minFlaeche) return true;
    return minBreite > 0 && versetzen([{ aussen: orientiert(ring, true), loecher: [] }], -minBreite / 2).length === 0;
  };
  const ergebnis: Kontur2D = [];
  for (const t of normalisieren(k)) {
    if (teilFlaeche(t) < minFlaeche) continue;
    // Das ganze Teil (mit Löchern) muss die Erosion überleben – Löcher machen es dünner
    if (minBreite > 0 && versetzen([t], -minBreite / 2).length === 0) continue;
    ergebnis.push({ aussen: t.aussen, loecher: t.loecher.filter((l) => !splitter(l)) });
  }
  // Ein gefülltes Loch kann eine Insel enthalten haben – die verschmilzt jetzt mit ihrem Teil
  return ergebnis.length < 2 ? ergebnis : normalisieren(ergebnis);
}

// ── Kreise und Bögen als Sehnenzüge ─────────────────────────────────────────
export interface SehnenOptionen {
  toleranz?: number;
  // „innen“: Ecken auf dem Kreis, der Sehnenzug liegt innen (Standard). „aussen“: der Zug umschreibt den Kreis
  // mit Radius + AUSSEN_ZUGABE – auch nach dem Runden aufs Raster liegt er ganz außen (Löcher, die nicht unter
  // Nennmaß fallen dürfen); die Toleranz muss dafür größer als die Zugabe sein.
  lage?: "innen" | "aussen";
  minSegmente?: number; // je Vollkreis (Bögen anteilig)
}

/** Segmentzahl für einen Bogen mit Öffnungswinkel `winkel` (Bogenmaß), sodass die Abweichung ≤ toleranz. */
export function sehnenAnzahl(radius: number, winkel: number, o: SehnenOptionen = {}): number {
  const tol = o.toleranz ?? SEHNEN_TOLERANZ;
  if (!(radius > 0)) throw new KonturFehler(tr("Der Radius muss größer als 0 sein"));
  if (!(tol > 0)) throw new KonturFehler(tr("Die Sehnentoleranz muss größer als 0 sein"));
  // Halber Segmentwinkel φ: innen Pfeilhöhe r(1 − cos φ) ≤ tol, außen Eckabstand (r + z)/cos φ − r ≤ tol.
  // Über 1 − cos φ = 2 sin²(φ/2) gerechnet: acos(1 − tol/r) löscht bei großem r/tol aus (φ = 0 → „zu fein“).
  if (o.lage === "aussen" && !(tol > AUSSEN_ZUGABE)) throw new KonturFehler(tr`Für „aussen“ muss die Sehnentoleranz größer als ${AUSSEN_ZUGABE} sein`);
  const einsMinusCos = o.lage === "aussen" ? (tol - AUSSEN_ZUGABE) / (radius + tol) : tol / radius;
  const phi = 2 * Math.asin(Math.sqrt(Math.min(1, einsMinusCos / 2)));
  const voll = Math.max(o.minSegmente ?? MIN_SEGMENTE, 3);
  const anteil = Math.abs(winkel) / (2 * Math.PI);
  const n = Math.max(1, Math.ceil(Math.abs(winkel) / (2 * phi) - 1e-9), Math.ceil(voll * anteil - 1e-9));
  if (!(n <= MAX_SEGMENTE)) throw new KonturFehler(tr`Sehnentoleranz ${tol} ist für Radius ${radius} zu fein`);
  return n;
}

/** Vollkreis als Ring (CCW, erste Ecke bei Winkel 0). */
export function kreis(mitte: P2, radius: number, o: SehnenOptionen = {}): Ring {
  const n = sehnenAnzahl(radius, 2 * Math.PI, o);
  const r = o.lage === "aussen" ? (radius + AUSSEN_ZUGABE) / Math.cos(Math.PI / n) : radius;
  const ring: Ring = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([mitte[0] + r * Math.cos(a), mitte[1] + r * Math.sin(a)]);
  }
  return ring;
}

/** Bogen um `mitte` von `start` bis `ende` (Grad, ende < start = im Uhrzeigersinn) als offener Punktzug mit
 *  beiden Endpunkten. „aussen“ hält Anfang und Ende auf dem Kreis (dort schließt andere Geometrie an) und legt
 *  nur die Zwischenecken nach außen. */
export function bogen(mitte: P2, radius: number, start: number, ende: number, o: SehnenOptionen = {}): P2[] {
  const a0 = (start * Math.PI) / 180, sweep = ((ende - start) * Math.PI) / 180;
  if (!Number.isFinite(sweep) || sweep === 0) throw new KonturFehler(tr("Der Bogen braucht einen Öffnungswinkel"));
  return bogenPunkte(mitte, radius, a0, sweep, o);
}

function bogenPunkte(m: P2, radius: number, a0: number, sweep: number, o: SehnenOptionen): P2[] {
  const n = sehnenAnzahl(radius, sweep, o);
  const schritt = sweep / n;
  const aussen = o.lage === "aussen";
  // Außen: Ecken auf den Tangenten-Schnittpunkten des Kreises r + z (Radius (r + z)/cos(schritt/2), Winkel in
  // der Segmentmitte); die Endpunkte bleiben auf r, ihre Anschlusskanten zeigen nach außen
  const p = (a: number, r: number): P2 => [m[0] + r * Math.cos(a), m[1] + r * Math.sin(a)];
  const punkte: P2[] = [p(a0, radius)];
  if (aussen) {
    const ra = (radius + AUSSEN_ZUGABE) / Math.cos(schritt / 2);
    for (let i = 0; i < n; i++) punkte.push(p(a0 + schritt * (i + 0.5), ra));
  } else for (let i = 1; i < n; i++) punkte.push(p(a0 + schritt * i, radius));
  punkte.push(p(a0 + sweep, radius));
  return punkte;
}

/** Bogen durch drei Punkte (wie Kern-Kurve „bogen3“): von a über m nach b, Endpunkte exakt a und b. */
export function bogen3(a: P2, m: P2, b: P2, o: SehnenOptionen = {}): P2[] {
  // Gerechnet relativ zu a: mit absoluten Koordinaten löschen sich die Quadrate weit draußen aus
  const [mx, my] = [m[0] - a[0], m[1] - a[1]], [bx, by] = [b[0] - a[0], b[1] - a[1]];
  const d = 2 * (mx * by - my * bx); // > 0: a → m → b links herum
  // kollinear: Sinus des Winkels zwischen a→m und a→b unter 1e-12 (oder zwei Punkte gleich)
  if (!(Math.abs(d) / 2 > 1e-12 * Math.hypot(mx, my) * Math.hypot(bx, by))) throw new KonturFehler(tr("Die drei Bogenpunkte liegen auf einer Geraden"));
  const qm = mx * mx + my * my, qb = bx * bx + by * by;
  const c: P2 = [a[0] + (qm * by - qb * my) / d, a[1] + (qb * mx - qm * bx) / d];
  const r = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const w = (p: P2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
  const ccw = d > 0; // a → m → b links herum
  const voll = 2 * Math.PI;
  const lauf = (von: number, bis: number) => (((ccw ? bis - von : von - bis) % voll) + voll) % voll;
  const sweep = (ccw ? 1 : -1) * lauf(w(a), w(b));
  const punkte = bogenPunkte(c, r, w(a), sweep, o);
  punkte[0] = [a[0], a[1]];
  punkte[punkte.length - 1] = [b[0], b[1]];
  return punkte;
}
