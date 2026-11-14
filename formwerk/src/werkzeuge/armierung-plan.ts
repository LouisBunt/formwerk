// Armierungs-Planer (F9 Armierung, entwurf/funktionen/F09-armierung-fuer-grossrequisiten-stabkanal.md §geometrie) –
// rein, ohne Kern und ohne Oberfläche. Eingang sind Dreiecksnetze (B-Rep-Teile tesselliert, Netzkörper direkt) mit
// ihrer Platzierung; heraus kommt ein Plan: Achse, Kanalmaß, Fugen, Wand je Station, Stab, Montagetext und je Teil die
// Werkzeuge (werkzeugbau.ts-Daten in Welt). Der Befehl (armierung.ts) zieht sie ab; der STL-Zerleger (Plan §2) nutzt
// dieselben Funktionen als Bibliothek: armierungVorbereiten → achseVorschlagen / armierungPlanen → sperrzone.
//
// Formwerk ist druckerfrei (F13): Die früheren Profilwerte sind sichtbare Parameter mit Startwerten (ARMIERUNG_START,
// aus daten/startwerte.ts hergeleitet). Kanal-Ø D = d + z_Lage + 2·s:
//   stehend/offen z = zugabe.loch 0,2 (war: zugabe.bohrung) · liegend z = spiel.bohrungLiegend 0,1
//   → Ø8, s 0,2: stehend/offen 8,60 · liegend 8,50 (früherer Profilwert 8,65/8,50 – Plausibilität ±0,05).
//
// Verfahren (Abweichungen von F09 im Kommentar der jeweiligen Funktion):
// 1. Weltnetze + BVH je Teil (analyse/bvh.ts), Fugen einmal in 3D (analyse/fugen.ts).
// 2. Achse: Auto = Hauptachse (Flächen-PCA) + Pole der Unzugänglichkeit je Station (geometrie/machbarkeit.ts
//    polLabelMit mit Freiraum), gewichtete Ausgleichsgerade (Gewicht 1/ρ), 2 Iterationen; liegt über ≥ 50 % des Laufs
//    eine Längsfuge, wird die Gerade in deren Ebene gelegt. Oder zwei Punkte (Kanal genau von P1 bis P2).
// 3. Querschnitte je Station (analyse/schnitt.ts) – Teilpolygone für „innen“, Haut-Strecken ohne Fugen (Stücke ≤ 1 mm
//    einzeln geprüft). Freiraum(p) = ±Abstand zu den Haut-Strecken (+ in einem Teil). Keine Polygon-Vereinigung.
// 4. Profil je Teil aus der Drucklage (offen Achteck · liegend Tropfen · stehend rund · wie Szene), Wand = Minimum des
//    Freiraums über die Profilpunkte – an Längsfugen samt den Spitzen der Längsfase (r + f in der Fugenebene) und den
//    Punkten, die der Aufrufer selbst abzieht (zusatzPunkte); Lauf, Enden (Endwand, Kegelende), größter Stab und
//    Längentabelle (Bisektion).
// 5. Teilfolge entlang der Achse über Strahlen (bvh.ts strahl), Querfugen/Längsfugen, Schutz („verlässt das
//    Material“, „geschlossen“), Stab, Epoxid, Montagefolge, Werkzeuge je Teil.

import { type NetzBvh, netzBvh, type NetzQuelle, strahl, dreieckNormale } from "../analyse/bvh.ts";
import { FUGEN_VORGABE, type FugenErgebnis, fugenFinden, fugenPartner } from "../analyse/fugen.ts";
import { netzSchnitt, schweissen } from "../analyse/schnitt.ts";
import { eigenesHalbzeug, type Halbzeug, HALBZEUG_IDS, HALBZEUG_VORGABE, HALBZEUGE, handelslaenge, istHalbzeugId, stabKennwerte } from "../daten/halbzeuge.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import { polLabelMit } from "../geometrie/machbarkeit.ts";
import type { Ebene, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { type LochSystem, lochEbene, lochPunkt, lochSystem, NEIGUNG_TROPFEN, tropfenPunkte, tropfenUmriss, UEBERSTAND } from "./bohrgeometrie.ts";
import { einheit, kreuz, laenge, mal, minus, plus, punkt } from "./mathe.ts";
import type { Werkzeug } from "./werkzeugbau.ts";

type P2 = [number, number];

// ── Startwerte ───────────────────────────────────────────────────────────────────────────────────────────────
// Feste Zahlen, mit denen die Felder beginnen (F13: „◇ Startwert“). Herleitung aus den 0,4er-Startwerten (Linie 0,45,
// 2 Wände) wie die früheren Profilformeln in F09 §parameter.
export const ARMIERUNG_START = Object.freeze({
  zugabeStehend: STARTWERTE.zugabe.loch, // Ø 0,2 – Achse ∥ Druck-Z (stehend, offen) – war: zugabe.bohrung
  zugabeLiegend: STARTWERTE.spiel.bohrungLiegend, // Ø 0,1 – Achse waagrecht – war: zugabe.bohrungLiegend
  wand: 3, // Mindestwand w = max(3; 2 Wände × Linie 0,45 = 1,8)
  wandMin: STARTWERTE.grenze.wand, // harte Grenze 0,9 – war: minWand = 2 × Linie
  endwand: 5, // hinter dem Kanalende = max(5; w)
  klebekammer: 3, // je Stabende (Dictum: Loch ≈ 3 mm tiefer als der Dübel)
  eMinFaktor: 3, // Mindest-Stablänge im Endteil = 3·d
  fase: 0.8, // 45°-Fase an Querfugen und Längsfase = max(0,8; Linie 0,45)
  rinne: 1.0, // Luftrinne Breite = Tiefe = max(1,0; 2 × Linie 0,45)
  gMax: FUGEN_VORGABE.gMax, // Spalt, der noch Fuge ist
  epoxidZuschlag: 0.3, // +30 % (Spritze, Becher, Austritt)
  stationMin: 0.5, // Stationsabstand Δ = L/400, begrenzt auf 0,5 … 2 mm
  stationMax: 2,
});

export const QUER_GRENZE = 0.7; // |n·a| ≥ 0,7: Querfuge
export const FASE_GRENZE = 0.97; // Querfugen-Fase nur bei |n·a| ≥ 0,97 (sonst schräg, Hinweis)
export const LAENGS_GRENZE = 0.26; // |n·a| < 0,26: Längsfuge
const ACHSE_STATIONEN = 60; // Stationen je Auto-Achsen-Runde
const POL_GENAU = 0.02; // mm
const STUECK = 1; // mm: Haut-Strecken in Stücken bis zu dieser Länge prüfen
const VERSATZ_STRAHL = 0.05; // mm: Strahlen neben der Achse (liegt die Achse in einer Fugenebene, streift der mittlere)

export type Lage = "offen" | "liegend" | "stehend" | "szene";
export type ProfilArt = "rund" | "tropfen" | "achteck";
export const LAGEN: readonly Lage[] = Object.freeze(["offen", "liegend", "stehend", "szene"]);
export const LAGE_NAMEN: Readonly<Record<Lage, string>> = Object.freeze({ offen: "offen", liegend: "liegend", stehend: "stehend", szene: "wie Szene" });
const PROFIL_NAMEN: Readonly<Record<ProfilArt, string>> = Object.freeze({ rund: "rund", tropfen: "Tropfen", achteck: "Achteck" });

export class ArmierungFehler extends Error {
  code = "ungueltige_eingabe" as const;
  constructor(text: string) {
    super(text);
    this.name = "ArmierungFehler";
  }
}

// ── Kanalmaß ─────────────────────────────────────────────────────────────────────────────────────────────────
export interface KanalMass {
  d: number; // Stab-Ø (gemessen)
  z: number; // FDM-Zugabe der Lage (auf den Ø)
  s: number; // Klebespalt radial
  D: number; // Kanal-Ø = d + z + 2s
  r: number; // D/2
  profil: ProfilArt;
  herleitung: string; // „8 + 0,2 + 2·0,2 = 8,60“
}

/** Profil und Zugabe aus Drucklage und Achse (wie Szene: Tropfen, wenn die Achse flacher als 45° liegt). */
export function profilVonLage(lage: Lage, achse?: Vec3): { profil: ProfilArt; zugabeArt: "stehend" | "liegend" } {
  if (lage === "offen") return { profil: "achteck", zugabeArt: "stehend" };
  if (lage === "liegend") return { profil: "tropfen", zugabeArt: "liegend" };
  if (lage === "stehend") return { profil: "rund", zugabeArt: "stehend" };
  const aZ = achse ? Math.abs(einheit(achse)[2]) : 1;
  return aZ < NEIGUNG_TROPFEN ? { profil: "tropfen", zugabeArt: "liegend" } : { profil: "rund", zugabeArt: "stehend" };
}

/** D = d + z_Lage + 2s (F09 §0). `zugaben` überschreibt die Startwerte (Felder). */
export function kanalMass(d: number, s: number, lage: Lage, o: { achse?: Vec3; zugabeStehend?: number; zugabeLiegend?: number } = {}): KanalMass {
  if (!(Number.isFinite(d) && d > 0)) throw new ArmierungFehler("Der Stab-Ø muss größer als 0 sein");
  if (!(Number.isFinite(s) && s >= 0)) throw new ArmierungFehler("Der Klebespalt darf nicht negativ sein");
  const { profil, zugabeArt } = profilVonLage(lage, o.achse);
  const z = zugabeArt === "liegend" ? (o.zugabeLiegend ?? ARMIERUNG_START.zugabeLiegend) : (o.zugabeStehend ?? ARMIERUNG_START.zugabeStehend);
  const D = d + z + 2 * s;
  return { d, z, s, D, r: D / 2, profil, herleitung: `${zahl(d)} + ${zahl(z)} + 2·${zahl(s)} = ${zahl(D, 2)}` };
}

// ── Profile (2D, u = „oben“, v = Achse × u) ──────────────────────────────────────────────────────────────────
export const achteckUmkreis = (r: number) => r / Math.cos(Math.PI / 8);
/** Höhe des Kegelendes: r (rund, Tropfen) bzw. Umkreis (Achteck). */
export const kegelHoehe = (profil: ProfilArt, r: number) => (profil === "achteck" ? achteckUmkreis(r) : r);

export interface Rinne {
  richtung: P2; // Einheitsvektor in (u, v)
  breite: number;
  tiefe: number;
}

/** Punkte des Profils für die Wandprüfung (dicht genug, dass die Wand an Ecken und Bögen stimmt). */
export function profilPunkte(art: ProfilArt, r: number, rinne?: Rinne | null): P2[] {
  let p: P2[];
  if (art === "rund") p = Array.from({ length: 48 }, (_, k) => [r * Math.cos((k * Math.PI) / 24), r * Math.sin((k * Math.PI) / 24)] as P2);
  else if (art === "tropfen") p = tropfenPunkte(r, 48).map(([u, v]) => [u, v] as P2);
  else {
    const R = achteckUmkreis(r);
    const ecken: P2[] = Array.from({ length: 8 }, (_, k) => [R * Math.cos(Math.PI / 8 + (k * Math.PI) / 4), R * Math.sin(Math.PI / 8 + (k * Math.PI) / 4)]);
    p = ecken.flatMap((a, k) => {
      const b = ecken[(k + 1) % 8];
      return [0, 0.25, 0.5, 0.75].map((f) => [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])] as P2);
    });
  }
  if (rinne) p.push(...rinnenEcken(r, rinne));
  return p;
}
// Äußere Ecken der Luftrinne (Rechteck von r − 0,1 bis r + tiefe in Richtung `richtung`)
function rinnenEcken(r: number, g: Rinne): P2[] {
  const [x, y] = g.richtung, q: P2 = [-y, x], h = g.breite / 2, a = r + g.tiefe;
  return [[a * x + h * q[0], a * y + h * q[1]], [a * x - h * q[0], a * y - h * q[1]], [(a + r) / 2 * x + h * q[0], (a + r) / 2 * y + h * q[1]], [(a + r) / 2 * x - h * q[0], (a + r) / 2 * y - h * q[1]]];
}

/** Fläche des Profils (mm²), analytisch: Kreis πr², Tropfen (3π/4 + 1)·r², Achteck 8·tan(π/8)·r²; Rinne ≈ Breite × Tiefe. */
export function profilFlaeche(art: ProfilArt, r: number, rinne?: Rinne | null): number {
  const a = art === "rund" ? Math.PI * r * r : art === "tropfen" ? ((3 * Math.PI) / 4 + 1) * r * r : 8 * Math.tan(Math.PI / 8) * r * r;
  return a + (rinne ? rinne.breite * rinne.tiefe : 0);
}

/** Breite der Längsfase am Rinnenmund: f, höchstens (√2 − 1)·r – die 45°-Linie muss den Kreis r schneiden. */
export const laengsfaseBreite = (r: number, f: number = ARMIERUNG_START.fase) => Math.min(f, (Math.SQRT2 - 1) * r);

/** Längsfase (F09 §10): Sechseck (0, ±(r+f)) und (±y_c, ±x_c) in (u, v) – u steht senkrecht auf der Fugenebene;
 *  (x_c, y_c) = Schnitt der 45°-Linie x = r + f − |y| mit dem Kreis r (r 4,25, f 0,8 → 4,15 / 0,90).
 *  `seite` ±1: nur die Spitze bei v = ±(r+f) (Fünfeck – die andere Spitze fehlt, dort liegt keine Fuge). */
export function laengsfasePunkte(r: number, f: number, seite: 0 | 1 | -1 = 0): P2[] {
  const c = r + laengsfaseBreite(r, f); // x + y = c, x² + y² = r² → y = (c − √(2r² − c²))/2 (c ≤ r√2)
  const y = (c - Math.sqrt(Math.max(0, 2 * r * r - c * c))) / 2, x = c - y;
  const p: P2[] = [[0, c], [y, x], [y, -x], [0, -c], [-y, -x], [-y, x]];
  return seite ? p.filter((_, i) => i !== (seite > 0 ? 3 : 0)) : p;
}

// ── Vorbereitung: Weltnetze, BVH, Fugen ──────────────────────────────────────────────────────────────────────
export interface ArmTeil {
  id: string;
  name: string;
  netz: NetzQuelle; // lokal (Körper tesselliert oder Netzkörper)
  matrix?: Matrix4; // Platzierung: Welt = matrix · lokal
}
export interface Vorbereitung {
  teile: readonly { id: string; name: string }[];
  bvhs: readonly NetzBvh[];
  fugen: FugenErgebnis;
  gMax: number;
  warnungen: string[]; // z. B. offene Netze (Querschnitte und Wand dort unsicher)
}

/** Offene Kanten eines Netzes nach dem Verschweißen (0 = geschlossen) – Kanten, die nicht genau zweimal vorkommen. */
export function offeneKanten(nb: NetzBvh): number {
  const { vertreter } = schweissen(nb.positionen);
  const n = vertreter.length, I = nb.indizes;
  const zaehler = new Map<number, number>();
  for (let t = 0; t < I.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = vertreter[I[t + k]], b = vertreter[I[t + ((k + 1) % 3)]];
      if (a === b) continue;
      const s = a < b ? a * n + b : b * n + a;
      zaehler.set(s, (zaehler.get(s) ?? 0) + 1);
    }
  let offen = 0;
  for (const z of zaehler.values()) if (z !== 2) offen++;
  return offen;
}

/** Weltnetze, BVHs und Fugen der Teile – einmal je Auswahl (die Vorschau plant danach mit wechselnden Werten). */
export function armierungVorbereiten(teile: readonly ArmTeil[], o: { gMax?: number; signal?: AbortSignal } = {}): Vorbereitung {
  if (!teile.length) throw new ArmierungFehler("Keine Teile gewählt");
  const gMax = o.gMax ?? ARMIERUNG_START.gMax;
  const bvhs = teile.map((t) => netzBvh(t.netz, t.matrix));
  o.signal?.throwIfAborted();
  const fugen = fugenFinden(bvhs, { gMax, signal: o.signal });
  // Offene Netze (Review Fund 6): Schnitte schließen Schleifen still, Strahlen finden keinen Austritt – nur warnen,
  // der Netz-Kern lehnt beim Abziehen ohnehin ab
  const warnungen = bvhs.flatMap((nb, i) => {
    const o = offeneKanten(nb);
    return o ? [`Netz von „${teile[i].name}“ ist nicht geschlossen (${o} offene Kanten) – erst reparieren, Querschnitte und Wand sind sonst unsicher`] : [];
  });
  return { teile: teile.map((t) => ({ id: t.id, name: t.name })), bvhs, fugen, gMax, warnungen };
}

// ── Querschnitt je Station ───────────────────────────────────────────────────────────────────────────────────
interface Station {
  t: number;
  ebene: Ebene; // Ursprung auf der Achse, normale = a, xRichtung = e1
  haut: Float64Array; // Haut-Strecken x1 y1 x2 y2 …
  kanten: Float64Array[]; // je geschnittenem Teil: Schleifenkanten (für „innen“)
  teile: number[]; // geschnittene Teile (Index in vorb.teile) – parallel zu kanten
  min: P2;
  max: P2;
}

interface Rahmen {
  O: Vec3; // t = 0
  a: Vec3;
  e1: Vec3;
  e2: Vec3;
}
function rahmen(O: Vec3, a: Vec3): Rahmen {
  const an = einheit(a);
  const hilf: Vec3 = Math.abs(an[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1 = einheit(kreuz(hilf, an));
  return { O, a: an, e1, e2: kreuz(an, e1) };
}
const welt = (R: Rahmen, t: number, x = 0, y = 0): Vec3 => plus(plus(plus(R.O, mal(R.a, t)), mal(R.e1, x)), mal(R.e2, y));
const inEbene = (R: Rahmen, d: Vec3): P2 => [punkt(d, R.e1), punkt(d, R.e2)];

// Projektion der Teile auf die Achse (Hülle über die Eckpunkte)
function projektion(nb: NetzBvh, R: Rahmen): [number, number] {
  let lo = Infinity, hi = -Infinity;
  const P = nb.positionen;
  for (let i = 0; i < P.length; i += 3) {
    const t = (P[i] - R.O[0]) * R.a[0] + (P[i + 1] - R.O[1]) * R.a[1] + (P[i + 2] - R.O[2]) * R.a[2];
    if (t < lo) lo = t;
    if (t > hi) hi = t;
  }
  return [lo, hi];
}

export const armierungZaehler = { stationen: 0 }; // geschnittene Querschnitte – für Tests und Diagnose

// Station über den Zwischenspeicher (ArmEinstellungen.stationen): Schlüssel Weltpunkt (1e-6 mm) und Richtung; `t`
// gilt je Rahmen und wird angepasst (die übrigen Felder hängen nur von der Ebene ab: e1 folgt aus a).
function stationAus(speicher: Map<string, unknown> | undefined, v: Vorbereitung, R: Rahmen, t: number, proj: readonly [number, number][]): Station {
  if (!speicher) return stationSchneiden(v, R, t, proj);
  const runden = (x: number, k: number) => Math.round(x * k);
  const s = `${welt(R, t).map((x) => runden(x, 1e6)).join(",")}|${R.a.map((x) => runden(x, 1e9)).join(",")}`;
  let st = speicher.get(s) as Station | undefined;
  if (!st) speicher.set(s, (st = stationSchneiden(v, R, t, proj)));
  return st.t === t ? st : { ...st, t };
}

function stationSchneiden(v: Vorbereitung, R: Rahmen, t: number, proj: readonly [number, number][]): Station {
  armierungZaehler.stationen++;
  const ebene: Ebene = { ursprung: welt(R, t), normale: R.a, xRichtung: R.e1 };
  const haut: number[] = [];
  const kanten: Float64Array[] = [];
  const teile: number[] = [];
  const min: P2 = [Infinity, Infinity], max: P2 = [-Infinity, -Infinity];
  for (let i = 0; i < v.bvhs.length; i++) {
    if (t < proj[i][0] - 1e-9 || t > proj[i][1] + 1e-9) continue;
    const s = netzSchnitt(v.bvhs[i], ebene, { glaetten: false });
    if (!s.schleifen.length) continue;
    const k: number[] = [];
    for (const sch of s.schleifen) {
      const p = sch.punkte, n = p.length;
      for (let j = 0; j < n; j++) {
        const A = p[j], B = p[(j + 1) % n];
        k.push(A[0], A[1], B[0], B[1]);
        for (let c = 0; c < 2; c++) (min[c] = Math.min(min[c], A[c])), (max[c] = Math.max(max[c], A[c]));
        // Haut-Stücke: je Stück ≤ 1 mm prüfen, ob dort ein anderes Teil gegenläufig anliegt (Fuge)
        const tri = sch.dreiecke[j];
        const l = Math.hypot(B[0] - A[0], B[1] - A[1]);
        if (!(l > 0)) continue;
        const nStuecke = Math.max(1, Math.ceil(l / STUECK));
        const nTri = tri >= 0 ? dreieckNormale(v.bvhs[i], tri) : null;
        let von = 0;
        let offen = false;
        for (let q = 0; q <= nStuecke; q++) {
          let istHaut = false;
          if (q < nStuecke) {
            const f = (q + 0.5) / nStuecke;
            const m: P2 = [A[0] + f * (B[0] - A[0]), A[1] + f * (B[1] - A[1])];
            istHaut = !nTri || fugenPartner(v.bvhs, i, welt(R, t, m[0], m[1]), nTri, { gMax: v.gMax }) < 0;
          }
          if (istHaut && !offen) (von = q), (offen = true);
          if (!istHaut && offen) {
            const f0 = von / nStuecke, f1 = q / nStuecke;
            haut.push(A[0] + f0 * (B[0] - A[0]), A[1] + f0 * (B[1] - A[1]), A[0] + f1 * (B[0] - A[0]), A[1] + f1 * (B[1] - A[1]));
            offen = false;
          }
        }
      }
    }
    kanten.push(Float64Array.from(k));
    teile.push(i);
  }
  return { t, ebene, haut: Float64Array.from(haut), kanten, teile, min, max };
}

// Liegt p in einem Teil (Paritätsregel je Teil, Rand zählt als innen)?
function innenTeil(k: Float64Array, x: number, y: number): boolean {
  let innen = false;
  for (let i = 0; i < k.length; i += 4) {
    const ax = k[i], ay = k[i + 1], bx = k[i + 2], by = k[i + 3];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) innen = !innen;
    // auf der Kante: innen (Fugenlinie zweier Hälften)
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    if (l2 > 0) {
      const f = ((x - ax) * dx + (y - ay) * dy) / l2;
      if (f >= 0 && f <= 1 && Math.abs((x - ax) * dy - (y - ay) * dx) / Math.sqrt(l2) < 1e-7) return true;
    }
  }
  return innen;
}
function hautAbstand(h: Float64Array, x: number, y: number): number {
  let min = Infinity;
  for (let i = 0; i < h.length; i += 4) {
    const ax = h[i], ay = h[i + 1], dx = h[i + 2] - ax, dy = h[i + 3] - ay, l2 = dx * dx + dy * dy;
    const f = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    const qx = ax + f * dx - x, qy = ay + f * dy - y, d2 = qx * qx + qy * qy;
    if (d2 < min) min = d2;
  }
  return Math.sqrt(min);
}
/** Freiraum an (x, y) der Station: +Abstand zur Haut, wenn der Punkt in einem Teil liegt, sonst −Abstand. */
function freiraum(s: Station, x: number, y: number): number {
  const d = s.haut.length ? hautAbstand(s.haut, x, y) : 1e9;
  for (const k of s.kanten) if (innenTeil(k, x, y)) return d;
  return -d;
}
const istInnen = (s: Station, x: number, y: number) => s.kanten.some((k) => innenTeil(k, x, y));

/** Freiraum am Weltpunkt p im Querschnitt quer zu a (+ im Material, Abstand zur Haut ohne Fugen) – Tests, Zerleger. */
export function freiraumBei(v: Vorbereitung, p: Vec3, a: Vec3): number {
  const R = rahmen(p, a);
  return freiraum(stationSchneiden(v, R, 0, v.bvhs.map((nb) => projektion(nb, R))), 0, 0);
}

/** Wie freiraumBei, aber für viele Weltpunkte derselben Ebene (durch p, quer zu a): der Schnitt wird nur einmal
 *  gerechnet (STL-Zerleger: alle Dübel einer Schnittfläche je Lochtiefe). Punkte neben der Ebene werden projiziert. */
export function freiraumFeld(v: Vorbereitung, p: Vec3, a: Vec3): (q: Vec3) => number {
  const R = rahmen(p, a);
  const st = stationSchneiden(v, R, 0, v.bvhs.map((nb) => projektion(nb, R)));
  return (q) => {
    const [x, y] = inEbene(R, minus(q, p));
    return freiraum(st, x, y);
  };
}

// ── Hauptachse und Ausgleichsgerade ──────────────────────────────────────────────────────────────────────────
// Symmetrische 3×3-Matrix (Zeilen) → Eigenvektor zum größten Eigenwert (Jacobi)
function eigen(m: number[][]): { werte: number[]; vektoren: Vec3[] } {
  const a = m.map((z) => [...z]);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 50; it++) {
    let p = 0, q = 1;
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) if (Math.abs(a[i][j]) > Math.abs(a[p][q])) (p = i), (q = j);
    if (Math.abs(a[p][q]) < 1e-14 * (Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]) + 1e-30)) break;
    const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
    const c = Math.cos(th), s = Math.sin(th);
    for (let k = 0; k < 3; k++) {
      const akp = a[k][p], akq = a[k][q];
      a[k][p] = c * akp - s * akq;
      a[k][q] = s * akp + c * akq;
    }
    for (let k = 0; k < 3; k++) {
      const apk = a[p][k], aqk = a[q][k];
      a[p][k] = c * apk - s * aqk;
      a[q][k] = s * apk + c * aqk;
    }
    for (let k = 0; k < 3; k++) {
      const vkp = v[k][p], vkq = v[k][q];
      v[k][p] = c * vkp - s * vkq;
      v[k][q] = s * vkp + c * vkq;
    }
  }
  const idx = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  return { werte: idx.map((i) => a[i][i]), vektoren: idx.map((i) => [v[0][i], v[1][i], v[2][i]] as Vec3) };
}
// Richtung kanonisch: größte Komponente positiv (gleiche Teile → gleiche Richtung)
function kanonisch(a: Vec3): Vec3 {
  const k = [0, 1, 2].reduce((b, i) => (Math.abs(a[i]) > Math.abs(a[b]) + 1e-9 ? i : b), 0);
  return a[k] < 0 ? mal(a, -1) : a;
}

/** Hauptachse aller Teile: exaktes zweites Flächenmoment der Oberfläche (je Dreieck A/12·(aaᵀ + bbᵀ + ccᵀ + ssᵀ)). */
export function hauptachse(bvhs: readonly NetzBvh[]): { mitte: Vec3; richtung: Vec3; werte: number[] } {
  let A = 0;
  const S: Vec3 = [0, 0, 0];
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const nb of bvhs) {
    const P = nb.positionen, I = nb.indizes;
    for (let t = 0; t < nb.dreiecke; t++) {
      const v = [0, 1, 2].map((k) => [P[3 * I[3 * t + k]], P[3 * I[3 * t + k] + 1], P[3 * I[3 * t + k] + 2]] as Vec3);
      const fl = 0.5 * laenge(kreuz(minus(v[1], v[0]), minus(v[2], v[0])));
      if (!(fl > 0)) continue;
      const s = plus(plus(v[0], v[1]), v[2]);
      A += fl;
      for (let i = 0; i < 3; i++) {
        S[i] += (fl * s[i]) / 3;
        for (let j = 0; j < 3; j++) M[i][j] += (fl / 12) * (v[0][i] * v[0][j] + v[1][i] * v[1][j] + v[2][i] * v[2][j] + s[i] * s[j]);
      }
    }
  }
  if (!(A > 0)) throw new ArmierungFehler("Die Teile haben keine Fläche");
  const c: Vec3 = [S[0] / A, S[1] / A, S[2] / A];
  const C = M.map((z, i) => z.map((x, j) => x / A - c[i] * c[j]));
  const e = eigen(C);
  return { mitte: c, richtung: kanonisch(einheit(e.vektoren[0])), werte: e.werte };
}

// Gewichtete Ausgleichsgerade durch Punkte (Hauptachse der gewichteten Kovarianz)
function gerade(punkte: readonly Vec3[], gewichte: readonly number[], vorher: Vec3): { mitte: Vec3; richtung: Vec3 } {
  let G = 0;
  const c: Vec3 = [0, 0, 0];
  punkte.forEach((p, i) => {
    G += gewichte[i];
    for (let k = 0; k < 3; k++) c[k] += gewichte[i] * p[k];
  });
  for (let k = 0; k < 3; k++) c[k] /= G;
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  punkte.forEach((p, i) => {
    const d = minus(p, c);
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) M[x][y] += gewichte[i] * d[x] * d[y];
  });
  let r = einheit(eigen(M).vektoren[0]);
  if (punkt(r, vorher) < 0) r = mal(r, -1);
  return { mitte: c, richtung: r };
}

// ── Längsfugen, die eine Achse tragen ────────────────────────────────────────────────────────────────────────
interface LaengsKandidat {
  flaeche: number; // Index in fugen.flaechen
  punkt: Vec3;
  normale: Vec3;
}
function laengsKandidaten(v: Vorbereitung, a: Vec3): LaengsKandidat[] {
  return v.fugen.flaechen.flatMap((f, i) => (Math.abs(punkt(f.normale, a)) < LAENGS_GRENZE ? [{ flaeche: i, punkt: f.punkt, normale: f.normale }] : []));
}

/** Auto-Achse (F09 §5): PCA, dann zweimal Pole je Station → gewichtete Gerade (1/ρ); Längsfuge über ≥ 50 % des Laufs
 *  → Gerade in ihre Ebene. `r` und `w` bestimmen den vorläufigen Lauf (ρ ≥ R_Profil + w). */
export function achseVorschlagen(v: Vorbereitung, o: { r?: number; w?: number; signal?: AbortSignal } = {}): { punkt: Vec3; richtung: Vec3; pole: { punkt: Vec3; rho: number }[]; fuge: number | null } {
  const r = o.r ?? 4.3, w = o.w ?? ARMIERUNG_START.wand;
  const h = hauptachse(v.bvhs);
  let P = h.mitte, a = h.richtung;
  let pole: { punkt: Vec3; rho: number }[] = [];
  let fuge: number | null = null;
  for (let runde = 0; runde < 3; runde++) {
    o.signal?.throwIfAborted();
    const R = rahmen(P, a);
    const proj = v.bvhs.map((nb) => projektion(nb, R));
    const lo = Math.min(...proj.map((p) => p[0])), hi = Math.max(...proj.map((p) => p[1]));
    const n = ACHSE_STATIONEN, dt = (hi - lo) / n;
    pole = [];
    for (let j = 0; j < n; j++) {
      const t = lo + (j + 0.5) * dt;
      const st = stationSchneiden(v, R, t, proj);
      if (!st.kanten.length || !(st.max[0] > st.min[0])) continue;
      const pol = polLabelMit(([x, y]) => freiraum(st, x, y), { min: st.min, max: st.max }, POL_GENAU, [0, 0]);
      if (!(pol.radius > 0)) continue;
      pole.push({ punkt: welt(R, t, pol.punkt[0], pol.punkt[1]), rho: pol.radius });
    }
    if (pole.length < 2) throw new ArmierungFehler("Keine Achse gefunden – die Teile sind zu dünn oder zu klein");
    let lauf = pole.filter((p) => p.rho >= r + w);
    if (lauf.length < 2) lauf = pole;
    // Längsfuge: liegen ≥ 50 % der Pole (bis 1 mm) in einer Fugenebene, kommt die Gerade dorthin
    fuge = null;
    let punkte = lauf.map((p) => p.punkt);
    for (const k of laengsKandidaten(v, a)) {
      const nahe = lauf.filter((p) => Math.abs(punkt(minus(p.punkt, k.punkt), k.normale)) <= Math.max(1, r)).length;
      if (nahe >= 0.5 * lauf.length) {
        fuge = k.flaeche;
        punkte = punkte.map((p) => minus(p, mal(k.normale, punkt(minus(p, k.punkt), k.normale))));
        break;
      }
    }
    const g = gerade(punkte, lauf.map((p) => 1 / Math.max(0.1, p.rho)), a);
    P = g.mitte;
    a = kanonisch(g.richtung);
    if (fuge !== null) {
      const n = v.fugen.flaechen[fuge].normale;
      a = kanonisch(einheit(minus(a, mal(n, punkt(a, n)))));
    }
  }
  return { punkt: P, richtung: a, pole, fuge };
}

// ── Einstellungen und Plan ───────────────────────────────────────────────────────────────────────────────────
export interface ArmEinstellungen {
  halbzeug?: string; // Katalog-Id (Vorgabe cfk-8) oder „eigen“ (dann d nötig)
  d?: number; // gemessener Ø (Vorgabe: Nennmaß)
  s?: number; // Klebespalt radial (Vorgabe: Halbzeug)
  lage?: Lage; // Vorgabe offen
  w?: number; // Mindestwand
  endwand?: number;
  k?: number; // Klebekammer je Stabende
  eMin?: number; // Mindest-Stablänge im Endteil (Vorgabe 3·d)
  fase?: boolean; // Vorgabe an
  rinne?: boolean; // Luftrinne, Vorgabe an
  kegelende?: boolean; // Vorgabe an (auto)
  achse?: { von: Vec3; bis: Vec3 }; // zwei Punkte; fehlt = Auto
  zugabeStehend?: number;
  zugabeLiegend?: number;
  signal?: AbortSignal;
  // Zwischenspeicher der Querschnitte (1.1, STL-Zerleger): gleiche Vorbereitung, gleiche Ebene (Weltpunkt auf der
  // Achse, Richtung) → derselbe Schnitt. Zwei Pläne auf derselben Geraden über dasselbe Material treffen dieselben
  // Stationen (Δ = L/400 ab Materialanfang) – der zweite schneidet das Netz dann nicht noch einmal.
  stationen?: Map<string, unknown>;
  // Punkte des Querschnitts, die der Aufrufer zusätzlich zum Profil abzieht (1.1.1, STL-Zerleger: die Rinne in einer
  // Fugenebene mit ihrer Längsfase – die Fugen entstehen erst beim Zerlegen, der Planer sieht sie nicht): Weltrichtungen
  // quer zur Achse, ab der Achse, zum Profilradius r. Sie zählen an jeder Station zur Wand und zum größten Stab (rMax).
  zusatzPunkte?: (r: number) => Vec3[];
}

export interface Befund {
  text: string;
  ort?: Vec3;
  t?: number;
}
export interface Querfuge {
  t: number;
  teile: [number, number]; // a (kleineres t) zuerst
  normale: Vec3;
  schraeg: boolean; // |n·a| < 0,97 → keine Fase
}
export interface Laengsfuge {
  t0: number;
  t1: number;
  teile: [number, number];
  normale: Vec3; // von teile[0] zu teile[1]
}
export type KanalStueck =
  | { form: "kanal"; profil: ProfilArt; r: number; von: number; bis: number }
  | { form: "rinne"; r: number; rinne: Rinne; von: number; bis: number }
  | { form: "kegel"; r1: number; r2: number; von: number; bis: number; rolle: "kegelende" | "fase" }
  | { form: "laengsfase"; r: number; f: number; von: number; bis: number; seite?: 1 | -1 }; // seite: nur die Spitze bei ±v

export interface TeilPlan {
  index: number;
  id: string;
  name: string;
  tIn: number;
  tOut: number;
  oben: Vec3; // Druckrichtung „oben“ (Welt) – Pfeil in der Vorschau
  u: Vec3; // Profilrichtung u (Welt, ⊥ Achse)
  profil: ProfilArt;
  stuecke: KanalStueck[];
  werkzeuge: Werkzeug[]; // Welt
  hinweise: string[];
}

export interface ArmPlan {
  ok: boolean; // keine Fehler
  fehler: Befund[];
  warnungen: Befund[];
  hinweise: string[];
  halbzeug: Halbzeug;
  mass: KanalMass;
  lage: Lage;
  w: number;
  endwand: number;
  k: number;
  achse: { start: Vec3; richtung: Vec3; auto: boolean }; // t = 0 am Materialanfang (Auto) bzw. P1
  material: [number, number]; // t-Bereich des Materials entlang der Achse
  kanal: [number, number]; // t-Bereich des Kanals (ohne Kegelspitzen)
  kanalVon: Vec3;
  kanalBis: Vec3;
  stationen: { t: number; wand: number; rMax: number; spalt: boolean }[];
  wand: { min: number; ort: Vec3 | null; t: number | null };
  roteRinge: number[]; // t mit Wand < w
  querfugen: Querfuge[];
  laengsfugen: Laengsfuge[];
  teile: TeilPlan[];
  stab: { laenge: number; handelslaenge: number | null; hinweis: string; masse: number; EI: number; start: Vec3; ende: Vec3 };
  epoxidMl: number;
  groessterStab: { D: number; d: number };
  laengenTabelle: { id: string; name: string; D: number; laenge: number }[];
  montage: string[];
  werkzeugVolumen: number; // Σ analytisch (für die Prüfung 0 < ΔV ≤ Σ + 1 %)
}

/** Den Halbzeug-Eintrag zu Einstellungen (Katalog oder eigener Stab). */
export function halbzeugVon(e: Pick<ArmEinstellungen, "halbzeug" | "d">): Halbzeug {
  const id = e.halbzeug ?? HALBZEUG_VORGABE;
  if (id === "eigen") return eigenesHalbzeug(e.d ?? 8);
  if (!istHalbzeugId(id)) throw new ArmierungFehler(`Halbzeug „${id}“ gibt es nicht (${HALBZEUG_IDS.join(", ")}, eigen)`);
  return HALBZEUGE[id];
}

/** Stab-Zuschnitt (F09 §9): L_stab = L − 2k, kleinste passende Handelslänge oder Hinweis. */
export function stabZuschnitt(L: number, h: Halbzeug, k: number): { laenge: number; handelslaenge: number | null; hinweis: string } {
  const laenge = L - 2 * k;
  const hl = handelslaenge(h, laenge);
  const groesste = h.handelslaengen[h.handelslaengen.length - 1];
  const hinweis = hl !== null ? `${zahl(laenge, 0)} mm → ${hl >= 1000 && hl % 1000 === 0 ? `${hl / 1000}-m-Stange` : `${hl}-mm-Stange`}` : `länger als ${groesste} mm – Muffe später`;
  return { laenge, handelslaenge: hl, hinweis };
}

/** Epoxid (ml) = (A_Profil·L − π d²/4 · L_stab) · (1 + Zuschlag). */
export const epoxidMenge = (aProfil: number, L: number, d: number, lStab: number, zuschlag = ARMIERUNG_START.epoxidZuschlag) =>
  (Math.max(0, aProfil * L - ((Math.PI * d * d) / 4) * Math.max(0, lStab)) * (1 + zuschlag)) / 1000;

// Strahlen entlang der Achse: Material-Intervalle je Teil (in t). Mehrere Strahlen knapp neben der Achse – liegt sie in
// einer Fugenebene, streift der mittlere die Flächen und trifft nichts.
function teilIntervalle(v: Vorbereitung, R: Rahmen, lo: number, hi: number): { teil: [number, number][][]; vereinigt: [number, number][] } {
  const versatz: P2[] = [[0, 0], [VERSATZ_STRAHL, 0], [-VERSATZ_STRAHL, 0], [0, VERSATZ_STRAHL], [0, -VERSATZ_STRAHL]];
  const vor = 10 + (hi - lo) * 0.1;
  const teil: [number, number][][] = v.bvhs.map(() => []);
  for (let i = 0; i < v.bvhs.length; i++)
    for (const [x, y] of versatz) {
      const start = welt(R, lo - vor, x, y);
      const tr = strahl(v.bvhs[i], start, R.a, { tMin: 0, tMax: hi - lo + 2 * vor });
      let ein: number | null = null;
      for (const h of tr) {
        const t = h.t + lo - vor;
        if (!h.austritt) ein ??= t;
        else if (ein !== null) {
          teil[i].push([ein, t]);
          ein = null;
        }
      }
    }
  const alle = teil.flat().sort((p, q) => p[0] - q[0]);
  const vereinigt: [number, number][] = [];
  for (const [a, b] of alle) {
    const l = vereinigt[vereinigt.length - 1];
    if (l && a <= l[1] + 1e-9) l[1] = Math.max(l[1], b);
    else vereinigt.push([a, b]);
  }
  return { teil: teil.map(zusammen), vereinigt };
}
function zusammen(iv: [number, number][]): [number, number][] {
  const s = [...iv].sort((p, q) => p[0] - q[0]);
  const aus: [number, number][] = [];
  for (const [a, b] of s) {
    const l = aus[aus.length - 1];
    if (l && a <= l[1] + 1e-6) l[1] = Math.max(l[1], b);
    else aus.push([a, b]);
  }
  return aus;
}

// Größter Profil-Maßstab (r) an der Station, bei dem die Wand ≥ w bleibt (Bisektion); einheit = Profil mit r = 1
// Profile je Teil: Profil r = s, die Luftrinne mit fester Tiefe (skaliert nicht mit, Review Fund 5)
function rMaxStation(st: Station, profile: ((s: number) => P2[])[], w: number): number {
  const wandBei = (s: number) => Math.min(...profile.map((pp) => Math.min(...pp(s).map(([x, y]) => freiraum(st, x, y)))));
  if (wandBei(1e-6) < w) return 0;
  let lo = 0, hi = 1;
  while (wandBei(hi) >= w && hi < 1e4) (lo = hi), (hi *= 2);
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (wandBei(m) >= w) lo = m;
    else hi = m;
  }
  return lo;
}

// Profil (u, v) → Ebenenkoordinaten der Station mit u-Richtung (cu, su)
const drehen2 = ([pu, pv]: P2, [cu, su]: P2): P2 => [pu * cu - pv * su, pu * su + pv * cu];

/** Der Plan (F09 §geometrie 5–14) – siehe Kopf. Wirft nur bei unsinnigen Eingaben; Fehler des Falls stehen in `fehler`. */
export function armierungPlanen(v: Vorbereitung, e: ArmEinstellungen = {}): ArmPlan {
  const halbzeug = halbzeugVon(e);
  const d = e.d ?? halbzeug.d;
  const s = e.s ?? halbzeug.klebespalt;
  const lage = e.lage ?? "offen";
  const w = e.w ?? ARMIERUNG_START.wand;
  const endwand = e.endwand ?? ARMIERUNG_START.endwand;
  const k = e.k ?? ARMIERUNG_START.klebekammer;
  const eMin = e.eMin ?? ARMIERUNG_START.eMinFaktor * d;
  const faseAn = e.fase ?? true, rinneAn = e.rinne ?? true, kegelAn = e.kegelende ?? true;
  const fase = ARMIERUNG_START.fase;
  for (const [n, x, lo, hi] of [["Mindestwand", w, ARMIERUNG_START.wandMin, 15], ["Endwand", endwand, 0, 50], ["Klebekammer", k, 0, 10], ["Klebespalt", s, 0.05, 0.6], ["Stab-Ø", d, 3, 20]] as const)
    if (!(Number.isFinite(x) && x >= lo - 1e-12 && x <= hi + 1e-12)) throw new ArmierungFehler(`${n} ${zahl(x)} mm liegt außerhalb ${zahl(lo)} … ${zahl(hi)}`);
  if (!LAGEN.includes(lage)) throw new ArmierungFehler(`Drucklage „${lage}“ gibt es nicht`);

  const fehler: Befund[] = [], warnungen: Befund[] = v.warnungen.map((text) => ({ text })), hinweise: string[] = [];

  // Achse
  let O: Vec3, a: Vec3, auto = true;
  if (e.achse) {
    const l = minus(e.achse.bis, e.achse.von);
    if (!(laenge(l) > 1)) throw new ArmierungFehler("Die zwei Achspunkte liegen zu nah beieinander");
    (O = [...e.achse.von] as Vec3), (a = einheit(l)), (auto = false);
  } else {
    const vorab = kanalMass(d, s, lage, { zugabeStehend: e.zugabeStehend, zugabeLiegend: e.zugabeLiegend });
    const ach = achseVorschlagen(v, { r: kegelHoehe(vorab.profil, vorab.r), w, signal: e.signal });
    (O = ach.punkt), (a = ach.richtung);
  }
  const mass = kanalMass(d, s, lage, { achse: a, zugabeStehend: e.zugabeStehend, zugabeLiegend: e.zugabeLiegend });
  const r = mass.r;
  let R = rahmen(O, a);

  // Teilfolge entlang der Achse (Strahlen); Auto: t = 0 an den Materialanfang legen
  const proj0 = v.bvhs.map((nb) => projektion(nb, R));
  const lo0 = Math.min(...proj0.map((p) => p[0])), hi0 = Math.max(...proj0.map((p) => p[1]));
  let iv = teilIntervalle(v, R, lo0, hi0);
  if (!iv.vereinigt.length) {
    fehler.push({ text: "Die Achse trifft keines der Teile" });
    return leererPlan();
  }
  if (auto) {
    const t00 = iv.vereinigt[0][0];
    O = welt(R, t00);
    R = rahmen(O, a);
    iv = teilIntervalle(v, R, lo0 - t00, hi0 - t00);
  }
  const proj = v.bvhs.map((nb) => projektion(nb, R));
  const m0 = iv.vereinigt[0][0], m1 = iv.vereinigt[iv.vereinigt.length - 1][1];
  const material: [number, number] = [m0, m1];
  // Lücken > g_max: die Achse verlässt das Material
  const spalte: [number, number][] = [];
  for (let j = 1; j < iv.vereinigt.length; j++) {
    const [g0, g1] = [iv.vereinigt[j - 1][1], iv.vereinigt[j][0]];
    if (g1 - g0 > v.gMax + 1e-6) fehler.push({ text: `Achse verlässt das Material bei t = ${zahl(g0)}–${zahl(g1)} mm`, ort: welt(R, (g0 + g1) / 2), t: g0 });
    else spalte.push([g0, g1]);
  }
  if (!auto) {
    const L = laenge(minus(e.achse!.bis, e.achse!.von));
    if (m0 > 1e-6 || m1 < L - 1e-6) {
      // P1 oder P2 liegt außerhalb: der Kanal läuft trotzdem genau P1 → P2, ragt dort aber heraus
      if (m0 > 1e-6) hinweise.push(`P1 liegt ${zahl(m0)} mm vor dem Material`);
      if (m1 < L - 1e-6) hinweise.push(`P2 liegt ${zahl(L - m1)} mm hinter dem Material`);
    }
  }
  const tIn = iv.teil.map((x) => (x.length ? x[0][0] : NaN));
  const tOut = iv.teil.map((x) => (x.length ? x[x.length - 1][1] : NaN));
  const aufAchse = v.teile.map((_, i) => Number.isFinite(tIn[i]));
  for (let i = 0; i < v.teile.length; i++) if (!aufAchse[i]) hinweise.push(`„${v.teile[i].name}“ liegt nicht auf der Achse`);

  // Fugen entlang der Achse
  const querfugen: Querfuge[] = [];
  const laengsfugen: Laengsfuge[] = [];
  for (const f of v.fugen.flaechen) {
    const na = punkt(f.normale, a);
    // |n·a| ≥ 0,26: quer (unter 0,7 auch – als schräge Fuge, Review Fund 2), darunter längs
    if (Math.abs(na) >= LAENGS_GRENZE) {
      const t = punkt(minus(f.punkt, O), f.normale) / na;
      if (t < m0 - 1 || t > m1 + 1) continue;
      const [i, j] = f.teile;
      if (!aufAchse[i] || !aufAchse[j]) continue;
      // die Achse muss die Fuge treffen: t liegt am Ende des einen und am Anfang des anderen Teils
      const nahe = (x: number) => iv.teil[i].some(([p, q]) => Math.abs(p - x) <= v.gMax + 0.05 || Math.abs(q - x) <= v.gMax + 0.05) && iv.teil[j].some(([p, q]) => Math.abs(p - x) <= v.gMax + 0.05 || Math.abs(q - x) <= v.gMax + 0.05);
      if (!nahe(t)) continue;
      if (querfugen.some((q) => Math.abs(q.t - t) < 0.05 && q.teile.includes(i) && q.teile.includes(j))) continue;
      const vorn = (tIn[i] + tOut[i]) / 2 < (tIn[j] + tOut[j]) / 2 ? [i, j] : [j, i];
      querfugen.push({ t, teile: vorn as [number, number], normale: f.normale, schraeg: Math.abs(na) < FASE_GRENZE });
    } else if (Math.abs(na) < LAENGS_GRENZE) {
      const ecken: Vec3[] = [0, 1, 2, 3, 4, 5, 6, 7].map((b) => [b & 1 ? f.max[0] : f.min[0], b & 2 ? f.max[1] : f.min[1], b & 4 ? f.max[2] : f.min[2]]);
      const ts = ecken.map((p) => punkt(minus(p, O), a));
      const t0 = Math.max(Math.min(...ts), m0), t1 = Math.min(Math.max(...ts), m1);
      if (!(t1 > t0)) continue;
      // die Achse liegt nahe der Fugenebene (Mitte des Bereichs)
      const pm = welt(R, (t0 + t1) / 2);
      if (Math.abs(punkt(minus(pm, f.punkt), f.normale)) > r + 1) continue;
      laengsfugen.push({ t0, t1, teile: f.teile, normale: f.normale });
    }
  }
  querfugen.sort((p, q) => p.t - q.t);

  // Profilrichtung und „oben“ je Teil
  const Z: Vec3 = [0, 0, 1];
  const senkrecht = (x: Vec3) => {
    const p = minus(x, mal(a, punkt(x, a)));
    return laenge(p) > 1e-6 ? einheit(p) : null;
  };
  const mitteStation = (i: number) => stationAus(e.stationen, v, R, (Math.max(tIn[i], m0) + Math.min(tOut[i], m1)) / 2, proj);
  const ersteTeile = aufAchse.map((x, i) => (x ? i : -1)).filter((i) => i >= 0).sort((p, q) => tIn[p] - tIn[q]);
  const anfangsTeil = ersteTeile[0], endTeil = [...ersteTeile].sort((p, q) => tOut[q] - tOut[p])[0];
  const teilProfil = (i: number): { oben: Vec3; u: Vec3; profil: ProfilArt } => {
    const lf = laengsfugen.find((f) => f.teile.includes(i));
    const nEigen = lf ? (lf.teile[0] === i ? lf.normale : mal(lf.normale, -1)) : null; // zeigt vom Teil zur Fuge
    if (mass.profil === "rund" && lage === "stehend") {
      const oben = ersteTeile.length > 1 && i === anfangsTeil ? mal(a, -1) : a;
      return { oben, u: senkrecht(Z) ?? R.e1, profil: "rund" };
    }
    if (lage === "szene") {
      const u = senkrecht(Z) ?? R.e1;
      return { oben: Z, u, profil: mass.profil };
    }
    if (nEigen) {
      const u = senkrecht(mal(nEigen, -1)) ?? R.e1; // vom Schnitt weg ins Teil
      return { oben: lage === "liegend" ? u : a, u, profil: mass.profil };
    }
    // Hauptachsen des Querschnitts (Haut-Strecken, längengewichtet) in Teilmitte
    const st = mitteStation(i);
    const u = querschnittAchse(st, R) ?? senkrecht(Z) ?? R.e1;
    if (lage === "liegend") {
      // Vorzeichen zur Seite mit mehr Freiraum
      const [cu, su] = inEbene(R, u);
      const plusSeite = freiraum(st, 2 * r * cu, 2 * r * su), minusSeite = freiraum(st, -2 * r * cu, -2 * r * su);
      const uu = plusSeite >= minusSeite - 1e-9 ? u : mal(u, -1);
      return { oben: uu, u: uu, profil: "tropfen" };
    }
    return { oben: a, u, profil: mass.profil };
  };
  const profile = v.teile.map((_, i) => (aufAchse[i] ? teilProfil(i) : null));

  // Luftrinne: rund und Achteck, in Richtung des größten Freiraums (vier Richtungen ±u, ±v in Teilmitte)
  const rinnen = v.teile.map((_, i): Rinne | null => {
    const p = profile[i];
    if (!p || !rinneAn || p.profil === "tropfen") return null;
    const st = mitteStation(i);
    const uE = inEbene(R, p.u);
    let best: P2 = [1, 0], bestF = -Infinity;
    for (const dir of [[1, 0], [0, 1], [-1, 0], [0, -1]] as P2[]) {
      const [x, y] = drehen2([dir[0] * (r + 2 * ARMIERUNG_START.rinne), dir[1] * (r + 2 * ARMIERUNG_START.rinne)], uE);
      const f = freiraum(st, x, y);
      if (f > bestF + 1e-9) (bestF = f), (best = dir);
    }
    return { richtung: best, breite: ARMIERUNG_START.rinne, tiefe: ARMIERUNG_START.rinne };
  });

  // Stationen
  const L = m1 - m0;
  const dt = Math.min(ARMIERUNG_START.stationMax, Math.max(ARMIERUNG_START.stationMin, L / 400));
  const nSt = Math.max(2, Math.ceil(L / dt));
  const schritt = L / nSt;
  const stationen: ArmPlan["stationen"] = [];
  // Längsfase (unten ein Kanalstück je Längsfuge): ihre Spitzen liegen bei r + f in der Fugenebene, also weiter außen
  // als das Profil. Wo eine Längsfuge am Teil liegt, zählen sie zur Wand und zum größten Stab (Nachlese 1.1.1: die
  // gemeldete Wand war dort bis f = 0,8 mm zu groß) – an allen Stationen der Fuge, auch wenn der Kanal später kürzer wird.
  const laengsfaseAn = faseAn && (lage === "liegend" || lage === "offen");
  const faseAm = (i: number, t: number) => laengsfaseAn && laengsfugen.some((f) => f.teile.includes(i) && t >= f.t0 - schritt / 2 && t <= f.t1 + schritt / 2);
  const profilBei = (i: number, t: number) => {
    const uE = inEbene(R, profile[i]!.u), mitFase = faseAm(i, t);
    return (sk: number) => {
      const p = profilPunkte(profile[i]!.profil, sk, rinnen[i]);
      const c = sk + laengsfaseBreite(sk, fase);
      if (mitFase) p.push([0, c], [0, -c]);
      return p.map((q) => drehen2(q, uE));
    };
  };
  const zusatzBei = e.zusatzPunkte ? (sk: number) => e.zusatzPunkte!(sk).map((q) => inEbene(R, q)) : null;
  const details: { ort: Vec3; teil: number; spitze: boolean }[] = []; // je Station: Ort der dünnsten Wand
  for (let j = 0; j < nSt; j++) {
    e.signal?.throwIfAborted();
    let t = m0 + (j + 0.5) * schritt;
    if (querfugen.some((q) => Math.abs(q.t - t) < 1e-3)) t += 0.05;
    const imSpalt = spalte.some(([g0, g1]) => t >= g0 - 1e-9 && t <= g1 + 1e-9);
    const st = stationAus(e.stationen, v, R, t, proj);
    const da = v.teile.map((_, i) => i).filter((i) => aufAchse[i] && iv.teil[i].some(([p, q]) => t >= p - 1e-9 && t <= q + 1e-9));
    if (imSpalt || !da.length || !istInnen(st, 0, 0)) {
      stationen.push({ t, wand: Infinity, rMax: Infinity, spalt: true });
      details.push({ ort: welt(R, t), teil: -1, spitze: false });
      continue;
    }
    let wand = Infinity, ort: P2 = [0, 0], teil = -1, spitze = false;
    for (const i of da) {
      const pr = profile[i]!;
      const pts = profilBei(i, t)(r); // Profilpunkte zuerst (Tropfenspitze = Punkt 0), dann die Fasenspitzen
      for (let n = 0; n < pts.length; n++) {
        const f = freiraum(st, pts[n][0], pts[n][1]);
        if (f < wand) (wand = f), (ort = pts[n]), (teil = i), (spitze = pr.profil === "tropfen" && n === 0);
      }
    }
    if (zusatzBei)
      for (const q of zusatzBei(r)) {
        const f = freiraum(st, q[0], q[1]);
        if (f < wand) (wand = f), (ort = q), (teil = da[0]), (spitze = false);
      }
    const rMax = rMaxStation(st, [...da.map((i) => profilBei(i, t)), ...(zusatzBei ? [zusatzBei] : [])], w);
    stationen.push({ t, wand, rMax, spalt: false });
    details.push({ ort: welt(R, t, ort[0], ort[1]), teil, spitze });
  }
  // Dünnste Wand im Bereich [t0, t1] (Review Fund 1: bei 2 Punkten zählt nur der Kanal, nicht das ganze Material)
  const duennste = (t0: number, t1: number) => {
    let j = -1;
    stationen.forEach((x, i) => {
      if (!x.spalt && x.t >= t0 - 1e-9 && x.t <= t1 + 1e-9 && (j < 0 || x.wand < stationen[j].wand)) j = i;
    });
    return j < 0 ? { min: Infinity, ort: null, t: null, teil: -1, spitze: false } : { min: stationen[j].wand, ort: details[j].ort, t: stationen[j].t, teil: details[j].teil, spitze: details[j].spitze };
  };
  let { min: wandMin, ort: wandOrt, t: wandT, teil: wandTeil, spitze: wandSpitze } = duennste(-Infinity, Infinity);

  // Lauf
  const okBis = (grenze: number) => stationen.map((x) => x.spalt || x.wand >= grenze);
  const laengster = (ok: boolean[]): [number, number] | null => {
    let best: [number, number] | null = null;
    for (let j = 0; j < ok.length; ) {
      if (!ok[j]) {
        j++;
        continue;
      }
      let q = j;
      while (q + 1 < ok.length && ok[q + 1]) q++;
      if (!best || q - j > best[1] - best[0]) best = [j, q];
      j = q + 1;
    }
    return best;
  };
  let lauf: [number, number];
  const tVon = (j: number) => (j === 0 ? m0 : stationen[j].t - schritt / 2);
  const tBis = (j: number) => (j === nSt - 1 ? m1 : stationen[j].t + schritt / 2);
  const durchbruchText = () =>
    wandSpitze ? `Durchbruch an der Tropfenspitze in „${v.teile[wandTeil].name}“ (Wand ${zahl(wandMin)} mm)` : `Durchbruch in „${v.teile[wandTeil]?.name ?? "?"}“ (Wand ${zahl(wandMin)} mm)`;
  // Absatz hinter dem Lauf (Gegenprüfung 1.1, dieselbe Regel wie zerleger/stab.ts): Der Lauf reicht eine halbe Station
  // über seine letzte gute Station hinaus, die Kegelspitze noch weiter – richtig, wo sich der Querschnitt allmählich
  // verjüngt. Springt er aber (Block mit dünner Klinge dahinter), bräche das Kanalende still durch die Haut. Bleibt an
  // einer Station innerhalb von Endwand + Kegel hinter dem Lauf weniger als die halbe Wand, gilt die letzte Station
  // davor als Rand: Endwand und Kegel zählen ab dort, wie am Ende des Materials. Rückgabe: t dieses Rands.
  const kegelH = kegelHoehe(mass.profil, r);
  const absatz = (q: number, d: 1 | -1, halb: number): number | null => {
    let letzte = q;
    const weit = Math.max(endwand + kegelH, schritt) + 1e-9;
    for (let i = q + d; i >= 0 && i < nSt && Math.abs(stationen[i].t - stationen[q].t) <= weit; i += d) {
      if (!stationen[i].spalt && stationen[i].wand < halb) return stationen[letzte].t;
      letzte = i;
    }
    return null;
  };
  let g0 = m0, g1 = m1; // Ränder, ab denen Endwand und Kegel zählen
  if (auto) {
    const voll = laengster(okBis(w));
    const b = voll ?? laengster(okBis(ARMIERUNG_START.wandMin));
    if (b) {
      const halb = (voll ? w : ARMIERUNG_START.wandMin) / 2;
      g0 = absatz(b[0], -1, halb) ?? m0;
      g1 = absatz(b[1], 1, halb) ?? m1;
    }
    if (!b) {
      fehler.push(wandMin < 0 ? { text: durchbruchText(), ort: wandOrt ?? undefined, t: wandT ?? undefined } : { text: `Wand ${zahl(wandMin)} mm unter der Grenze ${zahl(ARMIERUNG_START.wandMin)} mm in „${v.teile[wandTeil].name}“`, ort: wandOrt ?? undefined, t: wandT ?? undefined });
      lauf = [m0, m1];
    } else lauf = [tVon(b[0]), tBis(b[1])];
  } else {
    lauf = [0, laenge(minus(e.achse!.bis, e.achse!.von))];
    ({ min: wandMin, ort: wandOrt, t: wandT, teil: wandTeil, spitze: wandSpitze } = duennste(lauf[0], lauf[1]));
    if (wandMin < 0) fehler.push({ text: durchbruchText(), ort: wandOrt ?? undefined, t: wandT ?? undefined });
    else if (wandMin < ARMIERUNG_START.wandMin) fehler.push({ text: `Wand ${zahl(wandMin)} mm unter der Grenze ${zahl(ARMIERUNG_START.wandMin)} mm in „${v.teile[wandTeil].name}“`, ort: wandOrt ?? undefined, t: wandT ?? undefined });
  }

  // Enden: Endwand (ab Kegelspitze), Austritt bei Endwand 0
  const teilAn = (t: number) => ersteTeile.find((i) => iv.teil[i].some(([p, q]) => t >= p - 1e-6 && t <= q + 1e-6)) ?? (t < (m0 + m1) / 2 ? anfangsTeil : endTeil);
  const kegelAm = (ende: 0 | 1, t: number) => {
    if (!kegelAn || mass.profil === "tropfen") return false;
    if (lage === "offen") return true;
    const p = profile[teilAn(t)];
    return !!p && punkt(ende === 0 ? mal(a, -1) : a, p.oben) >= NEIGUNG_TROPFEN;
  };
  let cs: number, ce: number, kegelAnfang = false, kegelEnde = false, austrittAnfang = false, austrittEnde = false;
  if (auto) {
    if (endwand === 0 && lauf[0] <= m0 + schritt) (cs = m0 - UEBERSTAND), (austrittAnfang = true);
    else {
      kegelAnfang = kegelAm(0, Math.max(lauf[0], g0 + endwand));
      cs = Math.max(lauf[0], g0 + endwand + (kegelAnfang ? kegelH : 0));
    }
    if (endwand === 0 && lauf[1] >= m1 - schritt) (ce = m1 + UEBERSTAND), (austrittEnde = true);
    else {
      kegelEnde = kegelAm(1, Math.min(lauf[1], g1 - endwand));
      ce = Math.min(lauf[1], g1 - endwand - (kegelEnde ? kegelH : 0));
    }
  } else {
    [cs, ce] = lauf;
    austrittAnfang = cs <= m0 + 1e-6;
    austrittEnde = ce >= m1 - 1e-6;
    if (austrittAnfang) cs -= UEBERSTAND;
    if (austrittEnde) ce += UEBERSTAND;
    kegelAnfang = !austrittAnfang && kegelAm(0, cs);
    kegelEnde = !austrittEnde && kegelAm(1, ce);
    // Der Kegel darf nicht durch die Stirnfläche stoßen (Review Fund 3): sonst ohne Kegel, mit Hinweis
    if (kegelAnfang && cs - kegelH < m0 + ARMIERUNG_START.wandMin) (kegelAnfang = false), hinweise.push(`Kein Kegelende an P1 – zu nah am Rand (${zahl(cs - m0)} mm)`);
    if (kegelEnde && ce + kegelH > m1 - ARMIERUNG_START.wandMin) (kegelEnde = false), hinweise.push(`Kein Kegelende an P2 – zu nah am Rand (${zahl(m1 - ce)} mm)`);
  }
  if (!(ce - cs > 2 * k + 1)) fehler.push({ text: `Kanal zu kurz (${zahl(Math.max(0, ce - cs))} mm)` });
  const kanalIn = (i: number) => aufAchse[i] && tOut[i] > cs + 1e-6 && tIn[i] < ce - 1e-6;

  // Rote Ringe (Wand < w) im Kanal
  const roteRinge = stationen.filter((x) => !x.spalt && x.wand < w && x.t >= cs && x.t <= ce).map((x) => x.t);
  const imKanal = stationen.filter((x) => !x.spalt && x.t >= cs && x.t <= ce);
  const wandIm = duennste(cs, ce);
  const wandKanal = imKanal.reduce((m, x) => Math.min(m, x.wand), Infinity);
  if (fehler.length === 0 && wandKanal < w) {
    const x = imKanal.find((y) => y.wand === wandKanal)!;
    warnungen.push({ text: `Wand ${zahl(wandKanal)} mm unter ${zahl(w)} mm bei t = ${zahl(x.t)}`, ort: welt(R, x.t), t: x.t });
  }

  // Geschlossen? Jedes Teil im Kanal braucht eine Öffnung: eigene Querfuge im Kanal, Längsfuge oder Austritt
  for (let i = 0; i < v.teile.length; i++) {
    if (!kanalIn(i)) continue;
    const offenQ = querfugen.some((q) => q.teile.includes(i) && q.t > cs && q.t < ce);
    const offenL = laengsfugen.some((f) => f.teile.includes(i) && f.t1 > cs && f.t0 < ce);
    const offenA = (austrittAnfang && tIn[i] <= m0 + 1e-6) || (austrittEnde && tOut[i] >= m1 - 1e-6);
    if (!offenQ && !offenL && !offenA) fehler.push({ text: `Kanal in Teil „${v.teile[i].name}“ geschlossen`, ort: welt(R, (Math.max(cs, tIn[i]) + Math.min(ce, tOut[i])) / 2) });
  }

  // Stab
  const lKanal = Math.min(ce, m1) - Math.max(cs, m0);
  const zu = stabZuschnitt(lKanal, halbzeug, k);
  const stabStart = Math.max(cs, m0) + k, stabEnde = stabStart + zu.laenge;
  if (zu.handelslaenge === null) warnungen.push({ text: `Stab ${zahl(zu.laenge, 0)} mm ist ${zu.hinweis}` });
  // Endteile: Stab im Endteil kürzer als e_min (nur quer geteilt)
  if (querfugen.length) {
    const erste = querfugen.find((q) => q.t > stabStart), letzte = [...querfugen].reverse().find((q) => q.t < stabEnde);
    if (erste && erste.t - stabStart < eMin) warnungen.push({ text: `Stab im Endteil „${v.teile[erste.teile[0]].name}“ nur ${zahl(erste.t - stabStart)} mm (e_min ${zahl(eMin)} mm)` });
    if (letzte && stabEnde - letzte.t < eMin) warnungen.push({ text: `Stab im Endteil „${v.teile[letzte.teile[1]].name}“ nur ${zahl(stabEnde - letzte.t)} mm (e_min ${zahl(eMin)} mm)` });
  }
  const kw = stabKennwerte(halbzeug, Math.max(0, zu.laenge));
  const aProfil = profilFlaeche(mass.profil, r, rinnen.find((x) => x) ?? null);
  const epoxidMl = epoxidMenge(aProfil, lKanal, d, zu.laenge);

  // Größter Stab und Längentabelle (aus rMax je Station; Spalte begrenzen nicht)
  const rMaxIm = (t0: number, t1: number) => stationen.filter((x) => !x.spalt && x.t >= t0 && x.t <= t1).reduce((m, x) => Math.min(m, x.rMax), Infinity);
  const rG = rMaxIm(Math.max(cs, m0), Math.min(ce, m1));
  const DG = Number.isFinite(rG) ? 2 * rG : 0;
  const groessterStab = { D: DG, d: Math.max(0, DG - mass.z - 2 * s) };
  const laengenTabelle = HALBZEUG_IDS.map((id) => {
    const h = HALBZEUGE[id];
    const Di = h.d + mass.z + 2 * h.klebespalt;
    let best = 0, lauf0: number | null = null;
    for (const x of stationen) {
      if (x.spalt || x.rMax >= Di / 2) lauf0 ??= x.t - schritt / 2;
      else if (lauf0 !== null) {
        best = Math.max(best, x.t - schritt / 2 - lauf0);
        lauf0 = null;
      }
    }
    if (lauf0 !== null) best = Math.max(best, m1 - lauf0);
    return { id, name: h.name, D: Di, laenge: Math.min(best, L) };
  });

  // Werkzeuge je Teil
  const teile: TeilPlan[] = [];
  let wv = 0;
  for (let i = 0; i < v.teile.length; i++) {
    if (!kanalIn(i)) continue;
    const pr = profile[i]!;
    const th: string[] = [];
    const von = Math.max(cs, tIn[i] - 1), bis = Math.min(ce, tOut[i] + 1);
    const st: KanalStueck[] = [{ form: "kanal", profil: pr.profil, r, von, bis }];
    if (rinnen[i]) st.push({ form: "rinne", r, rinne: rinnen[i]!, von, bis });
    const Rk = kegelHoehe(mass.profil, r);
    if (kegelAnfang && cs >= tIn[i] - 1e-6 && cs <= tOut[i] + 1e-6) st.push({ form: "kegel", r1: 0, r2: Rk, von: cs - Rk, bis: cs, rolle: "kegelende" });
    if (kegelEnde && ce >= tIn[i] - 1e-6 && ce <= tOut[i] + 1e-6) st.push({ form: "kegel", r1: Rk, r2: 0, von: ce, bis: ce + Rk, rolle: "kegelende" });
    if (faseAn && (pr.profil === "rund" || pr.profil === "achteck")) {
      for (const q of querfugen) {
        if (!q.teile.includes(i) || q.t <= cs || q.t >= ce) continue;
        if (q.schraeg) {
          th.push(`keine Fase an der schrägen Fuge bei t = ${zahl(q.t)} (|n·a| < ${FASE_GRENZE})`);
          continue;
        }
        if (q.teile[0] === i) st.push({ form: "kegel", r1: r, r2: r + fase + UEBERSTAND, von: q.t - fase, bis: q.t + UEBERSTAND, rolle: "fase" });
        else st.push({ form: "kegel", r1: r + fase + UEBERSTAND, r2: r, von: q.t - UEBERSTAND, bis: q.t + fase, rolle: "fase" });
      }
    }
    if (faseAn && (lage === "liegend" || lage === "offen"))
      for (const f of laengsfugen) {
        if (!f.teile.includes(i)) continue;
        const f0 = Math.max(cs, f.t0, von), f1 = Math.min(ce, f.t1, bis);
        // Die 45°-Linie muss den Kreis schneiden: f ≤ (√2 − 1)·r (Review Fund 10)
        const fl = laengsfaseBreite(r, fase);
        if (fl < fase) th.push(`Längsfase auf ${zahl(fl)} mm begrenzt (Stab klein)`);
        if (f1 > f0 && fl > 0) st.push({ form: "laengsfase", r, f: fl, von: f0, bis: f1 });
      }
    const sys = lochSystem(O, mal(a, -1), { oben: pr.u });
    const ws = st.map((x) => stueckWerkzeug(x, sys));
    wv += st.reduce((sum, x) => sum + stueckVolumen(x), 0);
    teile.push({ index: i, id: v.teile[i].id, name: v.teile[i].name, tIn: tIn[i], tOut: tOut[i], oben: pr.oben, u: pr.u, profil: pr.profil, stuecke: st, werkzeuge: ws, hinweise: th });
  }
  for (const t of teile) hinweise.push(...t.hinweise);

  const quer = querfugen.length > 0, laengs = laengsfugen.length > 0;
  const plan: ArmPlan = {
    ok: fehler.length === 0, fehler, warnungen, hinweise, halbzeug, mass, lage, w, endwand, k,
    achse: { start: O, richtung: a, auto }, material, kanal: [cs, ce], kanalVon: welt(R, cs), kanalBis: welt(R, ce),
    stationen, wand: { min: wandKanal, ort: wandIm.ort, t: wandIm.t }, roteRinge, querfugen, laengsfugen, teile,
    stab: { ...zu, ...kw, start: welt(R, stabStart), ende: welt(R, stabEnde) },
    epoxidMl, groessterStab, laengenTabelle, montage: [], werkzeugVolumen: wv,
  };
  plan.montage = montageText(plan, { quer, laengs });
  return plan;

  function leererPlan(): ArmPlan {
    return {
      ok: false, fehler, warnungen, hinweise, halbzeug, mass, lage, w, endwand, k, achse: { start: O, richtung: a, auto }, material: [0, 0], kanal: [0, 0], kanalVon: O, kanalBis: O,
      stationen: [], wand: { min: Infinity, ort: null, t: null }, roteRinge: [], querfugen: [], laengsfugen: [], teile: [],
      stab: { laenge: 0, handelslaenge: null, hinweis: "", masse: 0, EI: 0, start: O, ende: O }, epoxidMl: 0, groessterStab: { D: 0, d: 0 }, laengenTabelle: [], montage: [], werkzeugVolumen: 0,
    };
  }
}

// Kleinste Hauptachse des Querschnitts (Haut-Strecken längengewichtet) als Weltrichtung; null bei fast rundem Schnitt
function querschnittAchse(st: Station, R: Rahmen): Vec3 | null {
  const h = st.haut;
  let G = 0, cx = 0, cy = 0;
  for (let i = 0; i < h.length; i += 4) {
    const l = Math.hypot(h[i + 2] - h[i], h[i + 3] - h[i + 1]);
    G += l;
    cx += (l * (h[i] + h[i + 2])) / 2;
    cy += (l * (h[i + 1] + h[i + 3])) / 2;
  }
  if (!(G > 0)) return null;
  (cx /= G), (cy /= G);
  let xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < h.length; i += 4) {
    const l = Math.hypot(h[i + 2] - h[i], h[i + 3] - h[i + 1]);
    // Strecke exakt: Mittel von x² über die Strecke = (a² + ab + b²)/3
    const ax = h[i] - cx, ay = h[i + 1] - cy, bx = h[i + 2] - cx, by = h[i + 3] - cy;
    xx += (l * (ax * ax + ax * bx + bx * bx)) / 3;
    yy += (l * (ay * ay + ay * by + by * by)) / 3;
    xy += (l * (2 * ax * ay + ax * by + bx * ay + 2 * bx * by)) / 6;
  }
  const spur = xx + yy, diff = Math.hypot(xx - yy, 2 * xy);
  if (diff < 0.05 * spur) return null; // fast rund/quadratisch: keine Vorzugsrichtung
  // Eigenvektor zum kleineren Eigenwert
  const l2 = (spur - diff) / 2;
  const v: P2 = Math.abs(xy) > 1e-12 ? [xy, l2 - xx] : xx < yy ? [1, 0] : [0, 1];
  const n = Math.hypot(v[0], v[1]);
  return einheit(plus(mal(R.e1, v[0] / n), mal(R.e2, v[1] / n)));
}

// ── Werkzeuge aus Kanalstücken ───────────────────────────────────────────────────────────────────────────────
/** Ein Kanalstück (Achskoordinaten u, v, t in mm) als Werkzeug im Koordinatensystem des Lochsystems (Welt oder –
 *  nach systemAbbilden(sys, starrInvers(platzierung)) – körperlokal). */
export function stueckWerkzeug(x: KanalStueck, sys: LochSystem): Werkzeug {
  const k = sys.massstab;
  const hoehe = (x.bis - x.von) * k;
  const auf = (p: P2) => lochPunkt(sys, p[0], p[1], x.von);
  const prisma = (punkte: P2[], rolle: "schaft" | "fase" = "schaft"): Werkzeug => ({ art: "prisma", ebene: lochEbene(sys, x.von), punkte: punkte.map(auf), richtung: sys.achse, hoehe, rolle });
  switch (x.form) {
    case "kanal":
      if (x.profil === "rund") return { art: "zylinder", basis: lochPunkt(sys, 0, 0, x.von), achse: sys.achse, radius: x.r * k, hoehe, rolle: "schaft" };
      if (x.profil === "achteck") return { art: "achteck", basis: lochPunkt(sys, 0, 0, x.von), achse: sys.achse, u: sys.u, r: x.r * k, hoehe, rolle: "schaft" };
      {
        const t = tropfenUmriss(x.r);
        return { art: "tropfen", ebene: lochEbene(sys, x.von), bogen: { a: auf(t.anfang), m: auf(t.mitte), b: auf(t.ende) }, spitze: auf(t.spitze), punkte: tropfenPunkte(x.r).map(auf), richtung: sys.achse, hoehe, rolle: "schaft" };
      }
    case "rinne": {
      const [ux, uy] = x.rinne.richtung, q: P2 = [-uy, ux], h = x.rinne.breite / 2, a0 = x.r - 0.1, a1 = x.r + x.rinne.tiefe;
      return prisma([[a0 * ux - h * q[0], a0 * uy - h * q[1]], [a1 * ux - h * q[0], a1 * uy - h * q[1]], [a1 * ux + h * q[0], a1 * uy + h * q[1]], [a0 * ux + h * q[0], a0 * uy + h * q[1]]]);
    }
    case "kegel":
      return { art: "kegel", basis: lochPunkt(sys, 0, 0, x.von), achse: sys.achse, radius1: x.r1 * k, radius2: x.r2 * k, hoehe, rolle: x.rolle === "fase" ? "fase" : "schaft" };
    case "laengsfase":
      return prisma(laengsfasePunkte(x.r, x.f, x.seite ?? 0), "fase");
  }
}

/** Analytisches Volumen eines Kanalstücks (mm³). */
export function stueckVolumen(x: KanalStueck): number {
  const h = x.bis - x.von;
  switch (x.form) {
    case "kanal":
      return profilFlaeche(x.profil, x.r) * h;
    case "rinne":
      return x.rinne.breite * (x.rinne.tiefe + 0.1) * h;
    case "kegel":
      return ((Math.PI * h) / 3) * (x.r1 * x.r1 + x.r1 * x.r2 + x.r2 * x.r2);
    case "laengsfase":
      return vieleckFlaeche(laengsfasePunkte(x.r, x.f, x.seite ?? 0)) * h;
  }
}
export function vieleckFlaeche(p: readonly P2[]): number {
  let s = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return Math.abs(s) / 2;
}

/** Werkzeuge eines Teilplans im Koordinatensystem `sys` (z. B. körperlokal) – gleiche Stücke, andere Lage. */
export function werkzeugeJeTeil(plan: ArmPlan, teil: TeilPlan, abbilden?: (sys: LochSystem) => LochSystem): Werkzeug[] {
  let sys = lochSystem(plan.achse.start, mal(plan.achse.richtung, -1), { oben: teil.u });
  if (abbilden) sys = abbilden(sys);
  return teil.stuecke.map((x) => stueckWerkzeug(x, sys));
}

/** Sperrzone für den STL-Zerleger: Zylinder um den Kanal mit Radius R_Profil + w (+ Kegelhöhe an den Enden). */
export function sperrzone(plan: ArmPlan): { von: Vec3; bis: Vec3; radius: number }[] {
  if (!plan.teile.length) return [];
  const r = plan.mass.r;
  const aussen = plan.mass.profil === "achteck" ? achteckUmkreis(r) : plan.mass.profil === "tropfen" ? r * Math.SQRT2 : r;
  // Rinne (r + Tiefe) und Fasen (r + f + Überstand) ragen weiter hinaus (Review Fund 8)
  const R = Math.max(aussen, r + ARMIERUNG_START.rinne, r + ARMIERUNG_START.fase + UEBERSTAND) + plan.w;
  const h = kegelHoehe(plan.mass.profil, plan.mass.r);
  const a = plan.achse.richtung;
  return [{ von: minus(plan.kanalVon, mal(a, h)), bis: plus(plan.kanalBis, mal(a, h)), radius: R }];
}

// ── Montagetext (F09 §14) ────────────────────────────────────────────────────────────────────────────────────
export function montageText(plan: Pick<ArmPlan, "stab" | "epoxidMl" | "halbzeug" | "mass" | "teile">, o: { quer: boolean; laengs: boolean }): string[] {
  const z: string[] = [`Zuschnitt: ${plan.halbzeug.name} × ${zahl(plan.stab.laenge, 0)} mm (${plan.stab.hinweis}) · Epoxid ≈ ${zahl(plan.epoxidMl, 1)} ml`];
  if (o.laengs) {
    z.push("1. Hälften A an einer Latte ausrichten");
    z.push("2. Rinne mit Epoxid füllen, Stab einlegen");
    z.push("3. Hälften B aufsetzen und zwingen");
  } else if (o.quer) {
    z.push("1. Trockenprobe: alle Teile ohne Kleber auf den Stab fädeln");
    z.push("2. Endteil mit der Öffnung nach oben einspannen");
    z.push("3. Epoxid mit der Spritze bis zum Grund geben");
    z.push("4. Stab drehend einschieben – die Luft entweicht über Rinne oder Spitze");
    z.push("5. Nächstes Teil mit Fugen- und Kanalkleber über den Stab schieben, Teil für Teil");
  } else z.push("1. Epoxid in den Kanal geben, Stab drehend einschieben");
  z.push("Langsam härtendes Epoxid (Topfzeit ≥ 30 min), abschnittsweise kleben; CFK-Schnittkanten mit Maske schleifen und einkapseln");
  z.push(`Passung vorher prüfen: Kanal Ø ${zahl(plan.mass.D, 2)} (Startwert) – bei Zweifel ein kurzes Stück drucken`);
  return z;
}

export const zahl = (x: number, stellen = 2) => (Number.isFinite(x) ? String(Math.round(x * 10 ** stellen) / 10 ** stellen).replace(".", ",") : "–");
export { PROFIL_NAMEN };
