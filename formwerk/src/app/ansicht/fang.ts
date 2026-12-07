// Fang: Punkte zu Klicks und Zügen.
//
// Stufen (Arten, Reihenfolge, Radien) – es gewinnt die erste Stufe mit einem Treffer, innerhalb einer Stufe der
// kleinste Bildschirmabstand plus Rang · 0,5 px (wie bisher); gleich weit (± 0,5 px, gleicher Rang) gewinnt der
// kameranähere Kandidat (die obere statt der deckungsgleich projizierten unteren Kante):
//   1. Ecke · Zentrum · Mitte (Netz-Fangpunkte) und Schnitt (Kante × Kante), Radius `fangRadius` (12 px)
//   2. Schnitt zweier Hilfslinien bzw. Hilfslinie × Kante, 6 px
//   3. Kante (nächster Punkt der Kantenpolylinie) · Hilfslinie, 6 px
//   4. Fläche (Strahltreffer auf Körper und Netzkörper) mit Normale
//   5. Raster – nur auf der Zeichenebene (Bett, Zeichenfläche, Konstruktionsebene), in IHREN Koordinaten
// - Verdeckung: Punkte der Stufen 1–3 gelten nur, wenn die Ansicht sie sieht (FangAnsicht.verdeckt, BVH-Strahl;
//   ausgenommen die gerade getroffene Fläche); höchstens 20 Prüfungen je Stufe.
// - Vorfilter: je Objekt die Welt-Hülle seiner Fangdaten, als 8 Ecken projiziert. Kantenpolylinien merkt sich fang.ts
//   wie die Fangpunkte je Objekt (Welt, Float32) und vergisst sie mit fangpunkteVergessen.
// - Schnittpunkte: echt nur, wenn sich die Kanten im Raum treffen (Abstand ≤ max(1e-4; Netztoleranz), Punkt = Mitte
//   der Lotstrecke) – windschiefe Kanten, die sich nur im Bild kreuzen, ergeben keinen. Linie × Linie, Linie × Kreis
//   und Kreis × Kreis rechnet fang.ts exakt aus den Kern-Daten (KantenInfo, fangExaktSetzen – die Bindung holt sie bei
//   Bedarf, exaktAnfordern), sonst gilt die Netznäherung und der Tooltip zeigt „≈“. Kurven zählen wie Kanten.
// - Hilfslinien: durch Merkpunkte (Fangpunkte der Stufe 1, über denen der Zeiger ≥ 250 ms stand, höchstens 4, bis zum
//   Befehlsende) und die Basis der Frage; Richtungen u/v der Zeichenebene (Anforderung.zeichenEbene) – dann auf sie
//   gelotet, die Linien liegen in ihr –, sonst Welt-X/Y/Z durch die Punkte selbst.
// - Bewegung (Ziehen, G – Anforderung.zugEbene): der rohe Punkt auf Zugebene bzw. Achse, oder ein FREMDER Fangpunkt der
//   Stufen 1–3 (fangOhne = gezogene Objekte samt Druckhilfen), ohne Raster; den nimmt der Befehl voll in 3D (ziehen.ts).
//   Umschalt (fein) und Strg (frei) schalten den Fang beim Ziehen ab. Der Greifpunkt fängt eigene Punkte (greifpunkt).
// - Achsfrage (Höhe beim Hochziehen): auf 0,5 mm gerundet (Bestand); ein Fangpunkt der Stufe 1 liefert seinen Fußpunkt
//   auf der Achse („Höhe bis zur Ecke“).
// - `Anforderung.fang` beschränkt die Fangarten (Bohrung: nur „Zentrum“, Ausschnitt: „Zentrum, Raster“),
//   `einstellungen.fangArten` schaltet sie einzeln, `einstellungen.fangen = false` die Stufen 1–4 (das Raster bleibt),
//   Strg hält den Fang an (wie Plasticity). Druckhilfen und Netzkörper melden keine Punkte an (bindung2.ts).

import { signal } from "@preact/signals";
import { anforderung, type Anforderung, type Punkt, type PunktQuelle, type ZeigerMod } from "../../befehle/rahmen.ts";
import type { Ebene, KantenInfo, Matrix4, Netz, Tag, Vec3 } from "../../kern2/protokoll.ts";
import { anwenden, aufEbene, ausEbene, ebenenY, einheit, kreuz, laenge, mal, minus, plus, punkt, richtungAnwenden } from "../../werkzeuge/mathe.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { gebiet, tr } from "../../sprache/sprache.ts";

// Was punktMitFang vom Treffer der Ansicht braucht (ansicht2.ts Treffer, ohne three.js)
export interface FangTreffer {
  art: string;
  objekt?: string;
  flaeche?: number;
  kante?: number;
  p: Vec3;
  normale?: Vec3;
  bildschirm: { x: number; y: number };
  strahl?: { ursprung: Vec3; richtung: Vec3 }; // Mausstrahl (Welt) – genaue Punkte auf Kanten und Hilfslinien
  ebene?: Ebene; // der Treffer liegt auf dieser Ebene (Zeichenebene bzw. Konstruktionsebene): Raster in ihren Koordinaten
  roh?: Vec3; // Bewegung: Punkt auf Zugebene bzw. Achse (fehlt: kein Messwert, z. B. Strahl parallel zur Ebene)
  mod?: ZeigerMod; // Tasten beim Ereignis
}

// Was fang.ts von der Ansicht braucht: Projektion (Fensterkoordinaten, Tiefe = Abstand zur Kamera) und Verdeckung
export interface FangAnsicht {
  projizieren(p: Vec3): { x: number; y: number; tiefe?: number } | null;
  // Trifft der Strahl Kamera → p vorher eine Körperfläche? `ohne`: nicht prüfen (gezogene Objekte); die gerade
  // getroffene Fläche verdeckt nie. Fehlt: nichts ist verdeckt (Tests, Fern)
  verdeckt?(p: Vec3, o: { ohne: ReadonlySet<string>; flaeche?: { objekt: string; tag: number } }): boolean;
}

// Fangarten (Werte von Punkt.fang) – Reihenfolge wie in den Einstellungen
export const FANG_ARTEN = ["Ecke", "Mitte", "Zentrum", "Schnitt", "Kante", "Fläche", "Hilfslinie", "Raster"] as const; // sprache: fest
export type FangArt = (typeof FANG_ARTEN)[number];
// Anzeige einer Fangart in der Sprache der Oberfläche (die Art selbst bleibt deutsch: Einstellungen, Befehle, Fern)
export function fangName(art: string): string {
  switch (art) {
    case "Ecke": return tr("Ecke");
    case "Mitte": return tr("Mitte");
    case "Zentrum": return tr("Zentrum");
    case "Schnitt": return tr("Schnitt");
    case "Kante": return tr("Kante");
    case "Fläche": return tr("Fläche");
    case "Hilfslinie": return tr("Hilfslinie");
    case "Raster": return tr("Raster");
    default: return art;
  }
}
export const FANG_NAH = 6; // px: Stufen 2 und 3
const RANG: Record<string, number> = { Ecke: 0, Zentrum: 1, Mitte: 2, Schnitt: 3 };
const MERK_MS = 250;
const MERK_MAX = 4;
const PRUEF_MAX = 20; // Verdeckungsprüfungen je Stufe

type Exakt = { art: "linie"; a: Vec3; b: Vec3 } | { art: "kreis"; mitte: Vec3; normale: Vec3; radius: number };
interface FangKante {
  tag?: Tag;
  punkte: Float32Array; // Welt
  exakt?: Exakt;
}
interface FangObjekt {
  name: string;
  punkte: { p: Vec3; art: string; tag?: Tag }[];
  kanten: FangKante[];
  min: Vec3;
  max: Vec3;
  toleranz: number;
  m: Matrix4;
  geometrie?: number; // Kennung der Geometrie (Handle): exakte Kanten gelten nur für sie
  exaktDa: boolean;
}
const objekte = new Map<string, FangObjekt>(); // Objekt → Fangdaten in Welt

const NAMEN: Record<string, string> = { ecke: "Ecke", kantenmitte: "Mitte", zentrum: "Zentrum" }; // sprache: fest

// Fangdaten eines Objekts aus dem Netz der Tessellierung (bindung2.ts) – Punkte, Kantenpolylinien, Toleranz. Exportiert
// auch für die Tests (tasten-test.ts, fang-test.ts). Ein Aufruf ersetzt die alten Daten; exakte Kanten (fangExaktSetzen)
// gelten weiter, solange Geometrie (`geometrie`, das Handle) und Lage dieselben sind – eine neue Geometrie behält ihre
// Kanten-Tags oft (Bohrung größer, Erzeuger neu gerechnet), ihre Kreise und Strecken sind aber andere.
export function fangpunkteSetzen(id: string, n: Pick<Netz, "fangpunkte"> & Partial<Pick<Netz, "kanten" | "toleranz">>, m: Matrix4, name?: string, geometrie?: number) {
  const alt = objekte.get(id);
  const punkte = n.fangpunkte.map((f) => ({ p: anwenden(m, f.p), art: NAMEN[f.art] ?? f.art, tag: f.tag }));
  const kanten: FangKante[] = (n.kanten ?? []).map((k) => {
    const w = new Float32Array(k.punkte.length);
    for (let i = 0; i + 2 < k.punkte.length; i += 3) {
      const p = anwenden(m, [k.punkte[i], k.punkte[i + 1], k.punkte[i + 2]]);
      w[i] = p[0];
      w[i + 1] = p[1];
      w[i + 2] = p[2];
    }
    return { tag: k.tag, punkte: w };
  });
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const dazu = (x: number, y: number, z: number) => {
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  };
  for (const p of punkte) dazu(p.p[0], p.p[1], p.p[2]);
  for (const k of kanten) for (let i = 0; i + 2 < k.punkte.length; i += 3) dazu(k.punkte[i], k.punkte[i + 1], k.punkte[i + 2]);
  const o: FangObjekt = { name: name ?? alt?.name ?? id, punkte, kanten, min, max, toleranz: n.toleranz ?? 0.01, m, ...(geometrie !== undefined && { geometrie }), exaktDa: false };
  objekte.set(id, o);
  if (alt?.exaktDa && alt.geometrie === geometrie && alt.kanten.length === kanten.length && alt.kanten.every((k, i) => k.tag === kanten[i].tag) && alt.m.every((v, i) => v === m[i])) {
    kanten.forEach((k, i) => (k.exakt = alt.kanten[i].exakt));
    o.exaktDa = true;
  }
}

// Exakte Kanten aus dem Kern (Info.kanten: Linie a–b, Kreis mit Mitte/Normale/Radius) der Geometrie `geometrie`, lokal
// unter m
export function fangExaktSetzen(id: string, kanten: readonly Pick<KantenInfo, "tag" | "typ" | "a" | "b" | "kreis">[], m: Matrix4, geometrie?: number) {
  const o = objekte.get(id);
  // inzwischen verschoben oder neu gerechnet: die nächste Anforderung holt sie neu
  if (!o || !o.m.every((v, i) => v === m[i]) || o.geometrie !== geometrie) return;
  const s = Math.cbrt(Math.abs(det3(m)));
  const je = new Map(kanten.map((k) => [k.tag, k]));
  for (const k of o.kanten) {
    const i = k.tag === undefined ? undefined : je.get(k.tag);
    if (i?.typ === "linie") k.exakt = { art: "linie", a: anwenden(m, i.a), b: anwenden(m, i.b) };
    else if (i?.kreis) k.exakt = { art: "kreis", mitte: anwenden(m, i.kreis.mitte), normale: einheit(richtungAnwenden(m, i.kreis.normale)), radius: i.kreis.radius * s };
  }
  o.exaktDa = true;
}

export function fangpunkteVergessen(id: string) {
  objekte.delete(id);
}

// Holt die exakten Kanten eines Objekts (Kern-Info, je Handle zwischengespeichert) – setzt die Bindung
let exaktAnfordern: ((id: string) => void) | null = null;
export const exaktAnfordernSetzen = (f: ((id: string) => void) | null) => void (exaktAnfordern = f);
const angefordert = new Set<string>();
function exaktHolen(id: string) {
  const o = objekte.get(id);
  if (!o || o.exaktDa || !exaktAnfordern) return;
  const schluessel = `${id}|${o.geometrie ?? ""}|${o.m.join(",")}|${o.kanten.length}`;
  if (angefordert.has(schluessel)) return;
  angefordert.add(schluessel);
  if (angefordert.size > 2000) angefordert.clear();
  exaktAnfordern(id);
}

export function fangErlaubt(f: { fang?: string[] } | null | undefined, art: string): boolean {
  return !f?.fang || f.fang.includes(art);
}
// Erlaubt von der Frage UND in den Einstellungen eingeschaltet
const artAn = (f: { fang?: string[] } | null | undefined, art: string) => fangErlaubt(f, art) && einstellungen.peek().fangArten[art] !== false;

// Strg ohne Mausereignis (Tests, Fern-Treffer ohne mod): wie bisher aus der Tastatur
let strgGedrueckt = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => e.key === "Control" && (strgGedrueckt = true));
  window.addEventListener("keyup", (e) => e.key === "Control" && (strgGedrueckt = false));
  window.addEventListener("blur", () => (strgGedrueckt = false));
}

// ── Merkpunkte und Hilfslinien ───────────────────────────────────────────────────────────────────────────────────

export interface Merkpunkt {
  p: Vec3;
  art: string; // „Ecke“, „Mitte“ … bzw. „Basis“
  objekt?: string;
}
let merkpunkte: Merkpunkt[] = [];
let verweilt: { schluessel: string; m: Merkpunkt; seit: number } | null = null;
let uhr: () => number = () => performance.now();
export const fangUhrSetzen = (f: () => number) => void (uhr = f); // Tests

// Was die Ansicht zum Fang zeigt: gestrichelte Hilfslinie(n) vom Merkpunkt und die Merkpunkte (kleine Kreuze)
export interface FangHilfe {
  linien: { a: Vec3; b: Vec3; achse: "x" | "y" | "z" | "u" | "v" }[];
  merkpunkte: Vec3[];
}
export const fangHilfe = signal<FangHilfe>({ linien: [], merkpunkte: [] });

export function merkpunktSetzen(m: Merkpunkt) {
  if (merkpunkte.some((x) => gleichPunkt(x.p, m.p))) return;
  merkpunkte = [...merkpunkte, m].slice(-MERK_MAX); // der älteste fällt weg
}
export function merkpunkteLeeren() {
  merkpunkte = [];
  verweilt = null;
  if (fangHilfe.peek().linien.length || fangHilfe.peek().merkpunkte.length) fangHilfe.value = { linien: [], merkpunkte: [] };
}
export const merkpunkteLesen = (): readonly Merkpunkt[] => merkpunkte;

// Stand der Zeiger über einem Fangpunkt der Stufe 1 lange genug, wird er Merkpunkt (beim nächsten Ereignis geprüft –
// ein ruhender Zeiger braucht so keine Uhr)
function verweilen(neu: { schluessel: string; m: Merkpunkt } | null) {
  const jetzt = uhr();
  if (verweilt && jetzt - verweilt.seit >= MERK_MS) merkpunktSetzen(verweilt.m);
  if (!neu) verweilt = null;
  else if (verweilt?.schluessel !== neu.schluessel) verweilt = { ...neu, seit: jetzt };
}

// ── Suche ──────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Kandidat {
  p: Vec3;
  art: string;
  d: number; // Bildschirmabstand zum Zeiger (px)
  rang: number;
  tiefe: number;
  text: string;
  quelle?: PunktQuelle;
  ungefaehr?: boolean;
  objekt?: string;
  linien?: FangHilfe["linien"];
}

type Projektion = (p: Vec3) => { x: number; y: number; tiefe: number } | null;

// Gleich weit (± 0,5 px) mit gleichem Rang: der kameranähere; sonst Abstand + Rang · 0,5
function besser(a: Kandidat, b: Kandidat): number {
  if (a.rang === b.rang && Math.abs(a.d - b.d) <= 0.5 && Math.abs(a.tiefe - b.tiefe) > 1e-9) return a.tiefe - b.tiefe;
  return a.d + a.rang * 0.5 - (b.d + b.rang * 0.5);
}

const gleichPunkt = (a: Vec3, b: Vec3, tol = 1e-6) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && Math.abs(a[2] - b[2]) <= tol;
const det3 = (m: Matrix4) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
const zahlText = (v: number) => v.toLocaleString(gebiet(), { maximumFractionDigits: 2 });

// Nächste Parameter zweier Geraden p + s·u und q + t·v (Lotstrecke); null bei parallelen
function lot(p: Vec3, u: Vec3, q: Vec3, v: Vec3): [number, number] | null {
  const w = minus(p, q);
  const a = punkt(u, u), b = punkt(u, v), c = punkt(v, v), d = punkt(u, w), e = punkt(v, w);
  const n = a * c - b * b;
  if (!(Math.abs(n) > 1e-12 * a * c)) return null;
  return [(b * e - c * d) / n, (a * e - b * d) / n];
}

// Punkt auf der Strecke a–b, dessen Bild dem Zeiger am nächsten liegt: über den Mausstrahl (genau, auch perspektivisch),
// sonst über den Bildparameter
function aufStrecke(a: Vec3, b: Vec3, pa: { x: number; y: number }, pb: { x: number; y: number }, z: { x: number; y: number }, strahl?: FangTreffer["strahl"]): Vec3 {
  const u = minus(b, a);
  let s: number | null = null;
  if (strahl) s = lot(a, u, strahl.ursprung, strahl.richtung)?.[0] ?? null;
  if (s === null) {
    const dx = pb.x - pa.x, dy = pb.y - pa.y, l2 = dx * dx + dy * dy;
    s = l2 > 0 ? ((z.x - pa.x) * dx + (z.y - pa.y) * dy) / l2 : 0;
  }
  s = Math.max(0, Math.min(1, s));
  return s === 0 ? [...a] : s === 1 ? [...b] : plus(a, mal(u, s));
}

// Abstand des Zeigers zur Bildstrecke pa–pb
function bildAbstand(pa: { x: number; y: number }, pb: { x: number; y: number }, z: { x: number; y: number }): number {
  const dx = pb.x - pa.x, dy = pb.y - pa.y, l2 = dx * dx + dy * dy;
  const s = l2 > 0 ? Math.max(0, Math.min(1, ((z.x - pa.x) * dx + (z.y - pa.y) * dy) / l2)) : 0;
  return Math.hypot(pa.x + s * dx - z.x, pa.y + s * dy - z.y);
}

// Schnitt zweier Bildstrecken: Parameter (s, t) in [0, 1], sonst null
function bildSchnitt(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }): [number, number] | null {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
  const n = rx * sy - ry * sx;
  if (Math.abs(n) < 1e-12) return null;
  const qx = c.x - a.x, qy = c.y - a.y;
  const s = (qx * sy - qy * sx) / n, t = (qx * ry - qy * rx) / n;
  const e = 1e-9;
  return s >= -e && s <= 1 + e && t >= -e && t <= 1 + e ? [s, t] : null;
}

// Exakte Schnitte zweier Kanten (Linie/Kreis, gemeinsame Ebene), Punkte in Welt
function exakteSchnitte(x: Exakt, y: Exakt, tol: number): Vec3[] {
  if (x.art === "linie" && y.art === "linie") {
    const u = minus(x.b, x.a), v = minus(y.b, y.a);
    const l = lot(x.a, u, y.a, v);
    if (!l) return [];
    const p = plus(x.a, mal(u, l[0])), q = plus(y.a, mal(v, l[1]));
    return laenge(minus(p, q)) <= tol ? [mal(plus(p, q), 0.5)] : [];
  }
  if (x.art === "kreis" && y.art === "linie") return exakteSchnitte(y, x, tol);
  if (x.art === "linie" && y.art === "kreis") {
    const n = y.normale, m = y.mitte;
    const da = punkt(minus(x.a, m), n), db = punkt(minus(x.b, m), n);
    const d = minus(x.b, x.a);
    if (Math.abs(da) > tol || Math.abs(db) > tol) {
      // Linie durchstößt die Kreisebene: höchstens ein Punkt
      if (Math.abs(da - db) < 1e-12) return [];
      const p = plus(x.a, mal(d, da / (da - db)));
      return Math.abs(laenge(minus(p, m)) - y.radius) <= tol ? [p] : [];
    }
    const w = minus(x.a, m);
    const A = punkt(d, d), B = 2 * punkt(d, w), C = punkt(w, w) - y.radius * y.radius;
    const disk = B * B - 4 * A * C;
    if (A < 1e-24 || disk < -tol * A) return [];
    const wurzel = Math.sqrt(Math.max(0, disk));
    return [(-B - wurzel) / (2 * A), (-B + wurzel) / (2 * A)].map((s) => plus(x.a, mal(d, s)));
  }
  if (x.art === "kreis" && y.art === "kreis") {
    if (laenge(kreuz(x.normale, y.normale)) > 1e-9 || Math.abs(punkt(minus(y.mitte, x.mitte), x.normale)) > tol) return [];
    const e = minus(y.mitte, x.mitte);
    const d = laenge(e);
    if (d < 1e-12 || d > x.radius + y.radius + tol || d < Math.abs(x.radius - y.radius) - tol) return [];
    const ed = mal(e, 1 / d);
    const a = (x.radius * x.radius - y.radius * y.radius + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, x.radius * x.radius - a * a));
    const f = plus(x.mitte, mal(ed, a));
    const q = kreuz(x.normale, ed);
    return h < 1e-12 ? [f] : [plus(f, mal(q, h)), minus(f, mal(q, h))];
  }
  return [];
}

// Liegt p auf der (gezeichneten) Kante? Exakt: auf der Strecke bzw. nahe der Polylinie (Kreisbögen)
function aufKante(k: FangKante, p: Vec3, tol: number): boolean {
  if (k.exakt?.art === "linie") {
    const u = minus(k.exakt.b, k.exakt.a), l2 = punkt(u, u);
    const s = l2 > 0 ? punkt(minus(p, k.exakt.a), u) / l2 : 0;
    return s >= -1e-9 && s <= 1 + 1e-9;
  }
  const w = k.punkte;
  for (let i = 0; i + 5 < w.length; i += 3) {
    const a: Vec3 = [w[i], w[i + 1], w[i + 2]], b: Vec3 = [w[i + 3], w[i + 4], w[i + 5]];
    const u = minus(b, a), l2 = punkt(u, u);
    const s = l2 > 0 ? Math.max(0, Math.min(1, punkt(minus(p, a), u) / l2)) : 0;
    if (laenge(minus(p, plus(a, mal(u, s)))) <= tol) return true;
  }
  return false;
}

// Eine Polylinie aus zwei Punkten ist eine gerade Kante – ihre Strecke ist exakt (auch ohne Kern-Daten)
const istGerade = (k: FangKante) => k.exakt?.art === "linie" || (!k.exakt && k.punkte.length === 6);

interface Strecke {
  id: string;
  o: FangObjekt;
  k: FangKante;
  a: Vec3;
  b: Vec3;
  pa: { x: number; y: number; tiefe: number };
  pb: { x: number; y: number; tiefe: number };
  d: number; // Bildabstand zum Zeiger
}

interface Suche {
  stufen: 1 | 2 | 3; // höchste Stufe, die gesucht wird
  ohne: ReadonlySet<string>;
  nurPunkte?: boolean; // Achsfrage: nur die Netz-Fangpunkte der Stufe 1
  richtungen: { r: Vec3; achse: FangHilfe["linien"][number]["achse"] }[]; // Hilfslinien
  basis?: Vec3; // Ursprung einer Hilfslinie ohne Merkpunkt (Anforderung.basis bzw. Greifpunkt)
  raster?: number; // Schritt entlang einer Hilfslinie (relativ zum Merkpunkt); fehlt: ungerundet
  // Zeichenebene: Merkpunkte und Basis werden auf sie gelotet – die Hilfslinien liegen in ihr, der Punkt auf ihnen auch
  // (eine Ecke oben auf einem Körper richtet eine Skizze auf dem Boden aus, statt einen Punkt über ihm zu liefern)
  ebene?: Ebene;
}

interface Fund extends Kandidat {
  stufe: number;
}

function suchen(a: FangAnsicht, t: FangTreffer, f: Partial<Pick<Anforderung, "fang">> | null, s: Suche): Fund | null {
  const e = einstellungen.peek();
  const R = Math.max(6, Math.min(30, e.fangRadius ?? 12));
  const z = t.bildschirm;
  const proj: Projektion = (p) => {
    const q = a.projizieren(p);
    return q ? { x: q.x, y: q.y, tiefe: q.tiefe ?? 0 } : null;
  };
  const sichtbar = (k: Kandidat) =>
    !a.verdeckt || !a.verdeckt(k.p, { ohne: s.ohne, ...(t.objekt && t.flaeche !== undefined && { flaeche: { objekt: t.objekt, tag: t.flaeche } }) });
  // Erst sortieren, dann höchstens PRUEF_MAX Verdeckungen prüfen
  const erster = (ks: Kandidat[]): Kandidat | null => {
    ks.sort(besser);
    for (let i = 0; i < Math.min(ks.length, PRUEF_MAX); i++) if (sichtbar(ks[i])) return ks[i];
    return null;
  };

  // Vorfilter über die projizierte Hülle
  const nahe: [string, FangObjekt][] = [];
  for (const [id, o] of objekte) {
    if (s.ohne.has(id) || !(o.min[0] <= o.max[0])) continue;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, ok = false;
    for (let i = 0; i < 8; i++) {
      const q = proj([i & 1 ? o.max[0] : o.min[0], i & 2 ? o.max[1] : o.min[1], i & 4 ? o.max[2] : o.min[2]]);
      if (!q) continue;
      ok = true;
      x0 = Math.min(x0, q.x);
      x1 = Math.max(x1, q.x);
      y0 = Math.min(y0, q.y);
      y1 = Math.max(y1, q.y);
    }
    // Hinter der Kamera ganz oder teilweise: nicht vorfiltern (die Punkte prüfen sich selbst)
    if (ok && (z.x < x0 - R || z.x > x1 + R || z.y < y0 - R || z.y > y1 + R)) continue;
    nahe.push([id, o]);
  }

  // ── Stufe 1: Punkte und Schnitte ──
  const stufe1: Kandidat[] = [];
  for (const [id, o] of nahe)
    for (const fp of o.punkte) {
      if (!artAn(f, fp.art)) continue;
      const q = proj(fp.p);
      if (!q) continue;
      const d = Math.hypot(q.x - z.x, q.y - z.y);
      if (d >= R) continue;
      stufe1.push({ p: fp.p, art: fp.art, d, rang: RANG[fp.art] ?? 3, tiefe: q.tiefe, text: "", objekt: id, quelle: { objekt: id, art: "punkt", ...(fp.tag !== undefined && { tag: fp.tag }) } });
    }
  // Kantenstrecken in Reichweite (Schnitte: R, Kante: 6 px)
  const strecken: Strecke[] = [];
  if (!s.nurPunkte)
    for (const [id, o] of nahe)
      for (const k of o.kanten) {
        const w = k.punkte;
        let pa = w.length >= 3 ? proj([w[0], w[1], w[2]]) : null;
        for (let i = 0; i + 5 < w.length; i += 3) {
          const pb = proj([w[i + 3], w[i + 4], w[i + 5]]);
          if (pa && pb) {
            const d = bildAbstand(pa, pb, z);
            if (d < R) strecken.push({ id, o, k, a: [w[i], w[i + 1], w[i + 2]], b: [w[i + 3], w[i + 4], w[i + 5]], pa, pb, d });
          }
          pa = pb;
        }
      }
  if (!s.nurPunkte && artAn(f, "Schnitt")) { // sprache: fest
    const liste = strecken.length > 160 ? [...strecken].sort((x, y) => x.d - y.d).slice(0, 160) : strecken;
    for (let i = 0; i < liste.length; i++)
      for (let j = i + 1; j < liste.length; j++) {
        const x = liste[i], y = liste[j];
        if (x.k === y.k) continue;
        const st = bildSchnitt(x.pa, x.pb, y.pa, y.pb);
        if (!st) continue;
        const bx = x.pa.x + st[0] * (x.pb.x - x.pa.x), by = x.pa.y + st[0] * (x.pb.y - x.pa.y);
        const d = Math.hypot(bx - z.x, by - z.y);
        if (d >= R) continue;
        // Im Raum: Lotstrecke der beiden Strecken
        const u = minus(x.b, x.a), v = minus(y.b, y.a);
        const l = lot(x.a, u, y.a, v);
        if (!l) continue;
        const [s1, s2] = [Math.max(0, Math.min(1, l[0])), Math.max(0, Math.min(1, l[1]))];
        const p = plus(x.a, mal(u, s1)), q = plus(y.a, mal(v, s2));
        const tol = Math.max(1e-4, x.o.toleranz, y.o.toleranz);
        if (laenge(minus(p, q)) > tol) continue; // windschief: nur im Bild gekreuzt
        let schnitt = mal(plus(p, q), 0.5);
        // Ecke zweier Kanten (gemeinsamer Endpunkt) ist kein Schnitt – sie fängt als Ecke
        const enden = (k: FangKante) => [k.punkte.slice(0, 3), k.punkte.slice(-3)].map((w) => [w[0], w[1], w[2]] as Vec3);
        if (enden(x.k).some((e1) => gleichPunkt(e1, schnitt, tol)) && enden(y.k).some((e2) => gleichPunkt(e2, schnitt, tol))) continue;
        // Exakt aus den Kern-Daten (bzw. zwei gerade Strecken), sonst Näherung
        let genau = istGerade(x.k) && istGerade(y.k);
        const ex = x.k.exakt ?? (istGerade(x.k) ? { art: "linie" as const, a: enden(x.k)[0], b: enden(x.k)[1] } : undefined);
        const ey = y.k.exakt ?? (istGerade(y.k) ? { art: "linie" as const, a: enden(y.k)[0], b: enden(y.k)[1] } : undefined);
        if (ex && ey) {
          const toleranzKante = Math.max(1e-6, 1.5 * Math.max(x.o.toleranz, y.o.toleranz));
          const genaue = exakteSchnitte(ex, ey, 1e-6).filter((g) => aufKante(x.k, g, toleranzKante) && aufKante(y.k, g, toleranzKante));
          const best = genaue.sort((g, h) => laenge(minus(g, schnitt)) - laenge(minus(h, schnitt)))[0];
          if (best && laenge(minus(best, schnitt)) <= Math.max(10 * tol, 0.05)) {
            schnitt = best;
            genau = true;
          }
        }
        if (!genau) {
          if (!x.k.exakt) exaktHolen(x.id);
          if (!y.k.exakt) exaktHolen(y.id);
        }
        const pq = proj(schnitt);
        if (!pq) continue;
        stufe1.push({
          p: schnitt,
          art: "Schnitt", // sprache: fest
          d: Math.hypot(pq.x - z.x, pq.y - z.y),
          rang: RANG.Schnitt,
          tiefe: pq.tiefe,
          text: "",
          ungefaehr: !genau,
          objekt: x.id,
          quelle: { objekt: x.id, art: "kante", ...(x.k.tag !== undefined && { tag: x.k.tag }), zweites: { objekt: y.id, ...(y.k.tag !== undefined && { tag: y.k.tag }) } },
        });
      }
  }
  const b1 = erster(stufe1);
  if (b1) return { ...b1, stufe: 1, text: text1(b1, stufe1) };
  if (s.stufen < 2 || s.nurPunkte) return null;

  // ── Hilfslinien: durch Merkpunkte und die Basis ──
  const inEbene = (p: Vec3): Vec3 => {
    if (!s.ebene) return p;
    const n = einheit(s.ebene.normale);
    return minus(p, mal(n, punkt(minus(p, s.ebene.ursprung), n))).map((v) => v + 0) as Vec3;
  };
  const herkuenfte: Merkpunkt[] = merkpunkte.map((m) => (s.ebene ? { ...m, p: inEbene(m.p) } : m));
  const basisP = s.basis && inEbene(s.basis);
  if (basisP && !herkuenfte.some((m) => gleichPunkt(m.p, basisP))) herkuenfte.push({ p: basisP, art: "Basis" });
  const linien: { m: Merkpunkt; r: Vec3; achse: FangHilfe["linien"][number]["achse"] }[] = [];
  if (artAn(f, "Hilfslinie")) for (const m of herkuenfte) for (const r of s.richtungen) linien.push({ m, r: r.r, achse: r.achse }); // sprache: fest
  // Bild einer Hilfslinie: das Bild einer Geraden ist (auch perspektivisch) eine Gerade – durch das Bild des Merkpunkts
  // und das eines Punkts 1 mm weiter. Ferne Punkte (±1000 mm) lägen perspektivisch oft hinter der Kamera.
  const bildLinie = (l: (typeof linien)[number]) => {
    const pa = proj(l.m.p), pb = proj(plus(l.m.p, l.r));
    return pa && pb && Math.hypot(pb.x - pa.x, pb.y - pa.y) > 1e-6 ? { pa, pb } : null; // entlang des Blicks: kein Bild
  };
  // Abstand des Zeigers zur (unbegrenzten) Bildgeraden
  const linienAbstand = (b: { pa: { x: number; y: number }; pb: { x: number; y: number } }) => {
    const dx = b.pb.x - b.pa.x, dy = b.pb.y - b.pa.y;
    return Math.abs(dx * (z.y - b.pa.y) - dy * (z.x - b.pa.x)) / Math.hypot(dx, dy);
  };
  // Punkt der Hilfslinie zum Zeiger: Lot zum Mausstrahl (vom Merkpunkt aus gerechnet – genau), sonst Bildparameter
  // (in mm entlang der Linie, orthografisch genau); entlang der Linie gerastert wie die Zeichenebene (relativ zum
  // Merkpunkt) – so liegt der Punkt genau auf der Linie UND im Raster
  const punktAufLinie = (l: (typeof linien)[number], bl: { pa: { x: number; y: number }; pb: { x: number; y: number } }): Vec3 => {
    const x = t.strahl ? lot(l.m.p, l.r, t.strahl.ursprung, t.strahl.richtung) : null;
    const dx = bl.pb.x - bl.pa.x, dy = bl.pb.y - bl.pa.y, l2 = dx * dx + dy * dy;
    let u = x ? x[0] : ((z.x - bl.pa.x) * dx + (z.y - bl.pa.y) * dy) / l2;
    if (s.raster) u = Math.round(Math.round(u / s.raster) * s.raster * 1e9) / 1e9;
    return plus(l.m.p, mal(l.r, u)).map((v) => v + 0) as Vec3;
  };
  const linienText = (l: (typeof linien)[number]) => tr`${l.achse.toUpperCase()} von ${fangName(l.m.art)}`;
  const linieZeigen = (l: (typeof linien)[number], p: Vec3) => ({ a: l.m.p, b: p, achse: l.achse });

  // ── Stufe 2: Hilfslinie × Hilfslinie, Hilfslinie × Kante ──
  const nahLinien = linien.map((l) => ({ l, b: bildLinie(l) })).filter((x) => x.b && linienAbstand(x.b) < FANG_NAH) as { l: (typeof linien)[number]; b: NonNullable<ReturnType<typeof bildLinie>> }[];
  const stufe2: Kandidat[] = [];
  for (let i = 0; i < nahLinien.length; i++) {
    const x = nahLinien[i].l;
    for (let j = i + 1; j < nahLinien.length; j++) {
      const y = nahLinien[j].l;
      if (laenge(kreuz(x.r, y.r)) < 1e-9) continue; // parallel
      const l = lot(x.m.p, x.r, y.m.p, y.r);
      if (!l) continue;
      const p = plus(x.m.p, mal(x.r, l[0])), q = plus(y.m.p, mal(y.r, l[1]));
      if (laenge(minus(p, q)) > 1e-6 * Math.max(1, laenge(p))) continue; // windschief
      const pq = proj(p);
      if (!pq) continue;
      const d = Math.hypot(pq.x - z.x, pq.y - z.y);
      if (d < FANG_NAH) stufe2.push({ p, art: "Hilfslinie", d, rang: 0, tiefe: pq.tiefe, text: `${tr("Schnitt")} ${linienText(x)} / ${linienText(y)}`, quelle: { ...(x.m.objekt && { objekt: x.m.objekt }), art: "hilfslinie", richtung: x.r, von: x.m.p, zweiteLinie: { von: y.m.p, richtung: y.r } }, linien: [linieZeigen(x, p), linieZeigen(y, p)] }); // sprache: fest
    }
    for (const st of strecken) {
      if (st.d >= FANG_NAH) continue;
      const u = minus(st.b, st.a);
      const l = lot(x.m.p, x.r, st.a, u);
      if (!l || l[1] < -1e-9 || l[1] > 1 + 1e-9) continue;
      const p = plus(x.m.p, mal(x.r, l[0])), q = plus(st.a, mal(u, l[1]));
      if (laenge(minus(p, q)) > Math.max(1e-4, st.o.toleranz)) continue;
      const pq = proj(q);
      if (!pq) continue;
      const d = Math.hypot(pq.x - z.x, pq.y - z.y);
      if (d < FANG_NAH) stufe2.push({ p: q, art: "Hilfslinie", d, rang: 0, tiefe: pq.tiefe, text: `${tr("Schnitt")} ${linienText(x)} / ${tr("Kante")} ‚${st.o.name}‘`, objekt: st.id, quelle: { objekt: st.id, art: "kante", ...(st.k.tag !== undefined && { tag: st.k.tag }), richtung: x.r, von: x.m.p }, linien: [linieZeigen(x, q)] }); // sprache: fest
    }
  }
  const b2 = erster(stufe2);
  if (b2) return { ...b2, stufe: 2 };
  if (s.stufen < 3) return null;

  // ── Stufe 3: Kante und Hilfslinie ──
  const stufe3: Kandidat[] = [];
  if (artAn(f, "Kante")) // sprache: fest
    for (const st of strecken) {
      if (st.d >= FANG_NAH) continue;
      let p = aufStrecke(st.a, st.b, st.pa, st.pb, z, t.strahl);
      if (!st.k.exakt && !istGerade(st.k)) exaktHolen(st.id); // Bogen: beim nächsten Mal auf den exakten Kreis
      // Kreisbogen: auf den exakten Kreis
      if (st.k.exakt?.art === "kreis") {
        const c = st.k.exakt;
        const w = minus(p, c.mitte);
        const inEbene = minus(w, mal(c.normale, punkt(w, c.normale)));
        if (laenge(inEbene) > 1e-12) p = plus(c.mitte, mal(einheit(inEbene), c.radius));
      }
      const pq = proj(p);
      if (!pq) continue;
      stufe3.push({ p, art: "Kante", d: st.d, rang: 0, tiefe: pq.tiefe, text: tr`Kante · ‚${st.o.name}‘`, objekt: st.id, quelle: { objekt: st.id, art: "kante", ...(st.k.tag !== undefined && { tag: st.k.tag }) } }); // sprache: fest
    }
  for (const { l, b } of nahLinien) {
    const p = punktAufLinie(l, b);
    const pq = proj(p);
    if (!pq) continue;
    stufe3.push({ p, art: "Hilfslinie", d: Math.hypot(pq.x - z.x, pq.y - z.y), rang: 0, tiefe: pq.tiefe, text: linienText(l), quelle: { ...(l.m.objekt && { objekt: l.m.objekt }), art: "hilfslinie", richtung: l.r, von: l.m.p }, linien: [linieZeigen(l, p)] }); // sprache: fest
  }
  const b3 = erster(stufe3);
  return b3 ? { ...b3, stufe: 3 } : null;
}

// Tooltip der Stufe 1: „Mitte · Kante von ‚Platte‘“, „Schnitt · ‚Kreis 1‘ / ‚Linie 2‘“, „Zentrum · Ø 3,4 · ‚Platte‘“.
// Deckungsgleiche Punkte (gemeinsame Ecke zweier Körper) nennen beide.
function text1(b: Kandidat, alle: readonly Kandidat[]): string {
  const name = (id?: string) => (id ? `‚${objekte.get(id)?.name ?? id}‘` : "");
  if (b.art === "Schnitt") return `${tr("Schnitt")}${b.ungefaehr ? " ≈" : ""} · ${name(b.quelle?.objekt)} / ${name(b.quelle?.zweites?.objekt)}`; // sprache: fest
  const mit = [...new Set(alle.filter((x) => x.art === b.art && x.objekt && gleichPunkt(x.p, b.p)).map((x) => x.objekt!))];
  const namen = (mit.length ? mit : [b.objekt]).map(name).join(" / ");
  if (b.art === "Mitte") return tr`Mitte · Kante von ${namen}`; // sprache: fest
  if (b.art === "Zentrum") { // sprache: fest
    const o = b.objekt ? objekte.get(b.objekt) : undefined;
    const k = o?.kanten.find((x) => x.exakt?.art === "kreis" && gleichPunkt(x.exakt.mitte, b.p, 1e-6));
    if (o && !o.exaktDa) exaktHolen(b.objekt!);
    return k?.exakt?.art === "kreis" ? tr`Zentrum · Ø ${zahlText(2 * k.exakt.radius)} · ${namen}` : tr`Zentrum · ${namen}`;
  }
  return `${fangName(b.art)} · ${namen}`;
}

// Richtungen der Hilfslinien: u/v der Zeichenebene, sonst Welt-X/Y/Z; bei einer Bewegung nur die in der Zugebene
const WELT: Suche["richtungen"] = [
  { r: [1, 0, 0], achse: "x" },
  { r: [0, 1, 0], achse: "y" },
  { r: [0, 0, 1], achse: "z" },
];
function richtungenFuer(f: Pick<Anforderung, "zeichenEbene" | "zugEbene" | "achse"> | null): Suche["richtungen"] {
  if (f?.zugEbene) {
    if (f.achse) return [];
    return WELT.filter((r) => Math.abs(punkt(r.r, f.zugEbene!.normale)) < 1e-9);
  }
  if (f?.zeichenEbene) {
    const x = f.zeichenEbene.xRichtung, y = ebenenY(f.zeichenEbene);
    // Liegen u/v wie die Weltachsen X/Y (Bett, waagrechte Fläche), heißen sie so – sonst u/v
    const wieWelt = x[0] > 1 - 1e-9 && y[1] > 1 - 1e-9;
    return wieWelt ? [{ r: x, achse: "x" }, { r: y, achse: "y" }] : [{ r: x, achse: "u" }, { r: y, achse: "v" }];
  }
  return WELT;
}

// Rastern in Ebenenkoordinaten (relativ zum Ursprung der Ebene): Bett = Weltursprung, Fläche = erster Punkt,
// Konstruktionsebene = ihr Ursprung
export function rastern(e: Ebene, p: Vec3, r: number): Vec3 {
  const [u, v] = aufEbene(e, p);
  const g = (x: number) => Math.round(Math.round(x / r) * r * 1e9) / 1e9;
  return ausEbene(e, g(u), g(v)).map((x) => Math.round(x * 1e9) / 1e9 + 0) as Vec3;
}

// Liegt der Treffer auf der Zeichenebene? Bett/leer: ja (der Strahl traf die Ebene der Ansicht); Konstruktionsebene:
// ihre eigene; eine Körperfläche nur, wenn sie in der Zeichenebene liegt (Zeichnen auf einer Fläche)
function rasterEbene(t: FangTreffer, f: Pick<Anforderung, "zeichenEbene"> | null): Ebene | null {
  const z = f?.zeichenEbene;
  if (t.art === "bett" || t.art === "leer") return z ?? t.ebene ?? BETT;
  const inZ = (p: Vec3, n?: Vec3) => !!z && Math.abs(punkt(minus(p, z.ursprung), z.normale)) <= 1e-6 && (!n || Math.abs(Math.abs(punkt(n, z.normale)) - 1) <= 1e-6);
  if (t.art === "ebene" && t.ebene) return inZ(t.ebene.ursprung, t.ebene.normale) ? z! : t.ebene;
  if (t.art === "koerper" && inZ(t.p, t.normale)) return z!;
  return null;
}
const BETT: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };

type FangFrage = Pick<Anforderung, "achse" | "fang" | "fangOhne" | "zugEbene"> & Partial<Pick<Anforderung, "zeichenEbene" | "basis" | "basisHilfslinien">>;

// Punkt zur offenen Frage (oder zu `f`) aus einem Treffer der Ansicht
export function punktMitFang(a: FangAnsicht, t: FangTreffer, f: FangFrage | null = anforderung.peek()): Punkt {
  const basis: Punkt = { p: t.p, objekt: t.objekt, tag: t.flaeche ?? t.kante, normale: t.normale };
  const e = einstellungen.peek();
  const strg = t.mod?.strg ?? strgGedrueckt;
  const ohne = new Set(f?.fangOhne ?? []);
  const anzeigen = (h: FangHilfe["linien"]) => {
    const neu = { linien: h, merkpunkte: merkpunkte.map((m) => m.p) };
    const alt = fangHilfe.peek();
    if (alt.linien.length || neu.linien.length || alt.merkpunkte.length !== neu.merkpunkte.length) fangHilfe.value = neu;
  };
  if (f?.zugEbene) {
    // Bewegung: ein fremder Fangpunkt der Stufen 1–3 – oder der rohe Punkt (Präzision/frei als Flags, ein Klick setzt
    // nur den Wert, kein Objekt). Umschalt und Strg schalten den Fang ab.
    const p = t.roh ?? t.p;
    const fein = !!t.mod?.umschalt;
    if (!strg && !fein && e.fangen) {
      const g = suchen(a, t, f, { stufen: 3, ohne, richtungen: richtungenFuer(f), basis: f.zugEbene.ursprung, raster: e.raster });
      verweilen(g && g.stufe === 1 ? { schluessel: `${g.objekt}|${g.art}|${g.p.join(",")}`, m: { p: g.p, art: g.art, objekt: g.objekt } } : null);
      anzeigen(g?.linien ?? []);
      if (g) return { p: g.p, ...(t.roh && { roh: t.roh }), fein: false, frei: false, fang: g.art, fangText: g.text, ...(g.quelle && { quelle: g.quelle }), bildschirm: t.bildschirm };
    } else anzeigen([]);
    return { p, ...(t.roh && { roh: t.roh }), fein, frei: strg, ...(!strg && { fang: "Raster" }), bildschirm: t.bildschirm }; // sprache: fest
  }
  if (f?.achse) {
    // Ziehen entlang einer Achse (Höhe beim Hochziehen): ein Fangpunkt der Stufe 1 liefert seinen Fußpunkt, sonst auf
    // 0,5 mm runden
    const d = f.achse.richtung, o = f.achse.ursprung;
    const l = Math.hypot(...d);
    if (!strg && e.fangen) {
      const g = suchen(a, t, f, { stufen: 1, ohne, nurPunkte: true, richtungen: [] });
      if (g) {
        const s = ((g.p[0] - o[0]) * d[0] + (g.p[1] - o[1]) * d[1] + (g.p[2] - o[2]) * d[2]) / (l * l);
        return { ...basis, p: [o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s], fang: g.art, fangText: tr`Höhe bis ${g.text}`, ...(g.quelle && { quelle: g.quelle }) };
      }
    }
    const s = ((t.p[0] - o[0]) * d[0] + (t.p[1] - o[1]) * d[1] + (t.p[2] - o[2]) * d[2]) / (l * l);
    const gerundet = Math.round(s * l * 2) / 2 / l;
    return { ...basis, p: [o[0] + d[0] * gerundet, o[1] + d[1] * gerundet, o[2] + d[2] * gerundet], fang: "Raster" }; // sprache: fest
  }
  if (strg) {
    anzeigen([]);
    return basis;
  }
  if (e.fangen) {
    const g = suchen(a, t, f, { stufen: 3, ohne, richtungen: richtungenFuer(f), ...(f?.basis && f.basisHilfslinien !== false && { basis: f.basis }), ...(artAn(f, "Raster") && { raster: e.raster }), ...(f?.zeichenEbene && { ebene: f.zeichenEbene }) }); // sprache: fest
    verweilen(g && g.stufe === 1 ? { schluessel: `${g.objekt}|${g.art}|${g.p.join(",")}`, m: { p: g.p, art: g.art, objekt: g.objekt } } : null);
    anzeigen(g?.linien ?? []);
    if (g) return { ...basis, p: g.p, fang: g.art, fangText: g.text, ...(g.quelle && { quelle: g.quelle }) };
  } else anzeigen([]);
  const re = rasterEbene(t, f);
  if (e.fangen && !re && t.art === "koerper" && t.objekt && artAn(f, "Fläche")) // sprache: fest
    return { ...basis, fang: "Fläche", fangText: tr`Fläche · ‚${objekte.get(t.objekt)?.name ?? t.objekt}‘`, quelle: { objekt: t.objekt, art: "flaeche", ...(t.flaeche !== undefined && { tag: t.flaeche }) } }; // sprache: fest
  if (re && artAn(f, "Raster")) return { ...basis, p: rastern(re, t.p, e.raster), fang: "Raster" }; // sprache: fest
  return basis;
}

// Greifpunkt (Fangen beim Ziehen): ein eigener, SICHTBARER Fangpunkt der Stufe 1 der gegriffenen Objekte im
// Radius um die Druckstelle – Ecke greifen, auf Ecke ziehen. Verdeckt sind Punkte hinter dem Körper selbst (die
// gegriffene Fläche ausgenommen). null: keiner (dann gilt der Treffer).
export function greifpunkt(a: FangAnsicht, bildschirm: { x: number; y: number }, ids: readonly string[], mod?: ZeigerMod, flaeche?: { objekt: string; tag: number }): Vec3 | null {
  if (!einstellungen.peek().fangen || mod?.strg || mod?.umschalt) return null;
  const R = Math.max(6, Math.min(30, einstellungen.peek().fangRadius ?? 12));
  const ks: Kandidat[] = [];
  for (const id of ids) {
    const o = objekte.get(id);
    if (!o) continue;
    for (const fp of o.punkte) {
      if (!artAn(null, fp.art)) continue;
      const q = a.projizieren(fp.p);
      if (!q) continue;
      const d = Math.hypot(q.x - bildschirm.x, q.y - bildschirm.y);
      if (d < R) ks.push({ p: fp.p, art: fp.art, d, rang: RANG[fp.art] ?? 3, tiefe: q.tiefe ?? 0, text: "" });
    }
  }
  ks.sort(besser);
  const leer = new Set<string>();
  for (let i = 0; i < Math.min(ks.length, PRUEF_MAX); i++) if (!a.verdeckt || !a.verdeckt(ks[i].p, { ohne: leer, ...(flaeche && { flaeche }) })) return [...ks[i].p];
  return null;
}

// Fangpunkte eines Netzes in Welt (Fern objekt.info): Ecke, Mitte, Zentrum mit Tag
export function fangpunkteWelt(n: Pick<Netz, "fangpunkte">, m: Matrix4): { art: string; p: Vec3; tag: Tag }[] {
  return n.fangpunkte.map((f) => ({ art: NAMEN[f.art] ?? f.art, p: anwenden(m, f.p).map((v) => Math.round(v * 1e6) / 1e6 + 0) as Vec3, tag: f.tag }));
}

// Tests: alles vergessen
export function fangVergessen() {
  objekte.clear();
  angefordert.clear();
  merkpunkteLeeren();
}
