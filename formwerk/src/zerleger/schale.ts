// STL-Zerleger für offene Flächen und dünne Schalen (1.2, Cosplay): Rüstungsteile aus Spielmodellen sind oft keine
// dichten Körper, sondern offene Flächen, die erst nach dem Teilen je Stück „Druckfertig“ (netz/druckfertig.ts) zur
// Schale mit fester Wand verdickt werden. manifold-3d schneidet nur dichte Körper – darum hier rein und ohne Oberfläche:
//
// 1. Plan wie beim Körper (Auto-Raster über die Hülle oder Schnittlagen von Hand), aber die Zelle wird um die Zugabe
//    kleiner geplant: Druckfertig legt um eine offene Fläche eine Schale der Gesamtdicke „Wand“ (je Seite die halbe
//    Wand, dazu die Rechenweite des Gitters). Zugabe = 2 × Wand + 1 mm Rand – so passt auch das verdickte Stück noch
//    ins nutzbare Bett. Keine Mittelebene, keine versetzten Fugen, keine Dübel und kein Stab (eine Fläche hat keine
//    Schnittfläche, in der ein Loch sitzen könnte).
// 2. Jedes Dreieck wird an den Ebenen zugeschnitten (Polygon-Clipping, keine Deckel): erst die Schnitte quer zu X, dann
//    je Stück quer zu Y, dann quer zu Z – jedes Teilstück landet in genau einer Zelle. Ein Schnittpunkt wird auf beiden
//    Seiten aus derselben Kante in derselben Richtung gerechnet (Endpunkte sortiert) und liegt exakt in der Ebene: die
//    Schnittkanten der Nachbarstücke sind deckungsgleich, Punkt für Punkt.
//    Im Auto-Raster werden Zusammenhangsteile des Eingangs, die schon ganz ins Bett passen (mit Zugabe), gar nicht
//    geschnitten – etwa Stacheln und lose Zierteile: sie bleiben je ein Stück.
// 3. Je Zelle die Zusammenhangsteile (über gemeinsame Punkte) – jedes wird ein eigenes Stück. Splitter (unter
//    100 mm² oder unter 10 mm Ausdehnung) werden an ein Nachbarstück gehängt, mit dem sie Punkte der Schnittebene
//    teilen, wenn das Ergebnis noch ins Bett passt; sonst entfallen sie nur, wenn sie wirklich winzig sind – gezählt
//    in einer einzigen Meldung.
// 4. Drucklage: die größte Ausdehnung flach – unter den achsgleichen Drehungen, in denen das Stück passt, die
//    niedrigste (Gleichstand: wie in der Szene).
// 5. Bilanz: Σ Fläche der Stücke = Fläche des Originals (± 0,1 %).

import { flachMatrix } from "../daten/ablage.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { aufbereiten, kantenTabelle, pruefen } from "../netz/netz.ts";
import type { NetzDaten } from "../netz/typen.ts";
import { zahl } from "../werkzeuge/armierung-plan.ts";
import { matMal } from "../werkzeuge/mathe.ts";
import type { Drucklage } from "./ausfuehren.ts";
import { passtGedreht, rasterPlanen, type Schnittart, type Schnitte, ZERLEGER_START, ZerlegerFehler } from "./plan.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const SCHALE_START = Object.freeze({
  wand: 2.4, // mm: Wand, die „Druckfertig“ danach um jedes Stück legt (Startwert dort für Rüstungsteile)
  wandMin: 0.4,
  wandMax: 10,
  rand: 1, // mm: zur doppelten Wand – Rechenweite des Gitters und Rundung
  splitterFlaeche: 100, // mm²: kleinere Stücke gelten als Splitter (werden an ein Nachbarstück gehängt)
  splitterAusdehnung: 10, // mm: Stücke, deren größte Ausdehnung darunter liegt, gelten ebenfalls als Splitter
  kleinStueck: 50, // mm: Stücke unter dieser größten Ausdehnung werden in der Meldung gezählt
  fastDicht: 0.05, // Löcher zusammen unter 5 % der Fläche: ein Körper mit kleinen Löchern, keine offene Fläche
  stueck: 8192, // Dreiecke je Rechenschritt, danach kommt die Oberfläche kurz dran
});

/** Zugabe je Achse: so viel kleiner wird die Zelle geplant, damit das verdickte Stück noch ins Bett passt. */
export const schaleZugabe = (wand: number) => 2 * wand + SCHALE_START.rand;

/** Hinweis, warum es bei offenen Flächen weder Dübel noch Stab gibt (Befehl und Meldung). */
export const SCHALE_OHNE_DUEBEL = tr("Dübel und Stab gibt es bei offenen Flächen nicht – die Stücke stoßen stumpf aneinander (kleben oder von innen mit einem Streifen verstärken)");

export interface SchaleEinstellungen {
  bett?: Vec3;
  rand?: number;
  wand?: number;
  schnittart?: Schnittart;
  schnitte?: Schnitte; // von Hand: Weltlagen je Achse
  /** false: wie vor 1.2 – jedes Zusammenhangsteil je Zelle ein Stück, keine Splitter anhängen (Vergleich im Test). */
  splitterWeg?: boolean;
  signal?: AbortSignal;
}
export interface SchaleVorbereitung {
  name: string;
  netz: NetzDaten; // Welt, verschweißt
  min: Vec3;
  max: Vec3;
  flaeche: number; // mm²
  offeneKanten: number;
  lochFlaeche: number; // mm²: Σ je Randschleife die Fläche, die sie umspannt (Vektorfläche)
}
export interface SchaleZelle {
  index: number; // i + nx·j + nx·ny·k
  ijk: [number, number, number];
  min: Vec3;
  max: Vec3;
}
export interface SchalePlan {
  ok: boolean;
  fehler: string[];
  warnungen: string[];
  hinweise: string[];
  name: string;
  bett: Vec3;
  rand: number;
  nutz: Vec3; // Bett − 2·Rand in X/Y
  wand: number;
  zugabe: number;
  zelleMax: Vec3; // nutz − Zugabe: so groß darf ein Stück vor dem Verdicken sein
  min: Vec3;
  max: Vec3;
  flaeche: number;
  schnittart: Schnittart;
  schnitte: Schnitte;
  splitterWeg: boolean;
  raster: [number, number, number];
  zellen: SchaleZelle[];
  vorschau: Vec3[][]; // Schnittebenen als Rechtecke (Welt)
}
export interface SchaleTeil {
  nr: number;
  zelle: number;
  netz: NetzDaten; // Welt, offen
  flaeche: number;
  min: Vec3;
  max: Vec3;
  lage: Drucklage;
}
export interface SchaleErgebnis {
  teile: SchaleTeil[];
  fehler: string[];
  warnungen: string[];
  /** `teile` = Σ der Stücke; `weggelassen` = Fläche der entfallenen winzigen Splitter; `abweichung` = teile + weggelassen − original. */
  flaeche: { original: number; teile: number; weggelassen: number; abweichung: number; ok: boolean };
  /** Zählung für die Meldung: Stücke, angehängte Splitter, entfallene winzige Splitter, Stücke unter 50 mm. */
  zaehlung: { stuecke: number; angehaengt: number; weggelassen: number; klein: number };
  fugen: Vec3[][]; // Schnittkanten (Welt) für die Vorschau
}

const achsen = [0, 1, 2] as const;
const XYZ = ["X", "Y", "Z"] as const;
const EPS = 1e-9;

function huelleVon(p: ArrayLike<number>): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let a = 0; a < 3; a++) {
      if (p[i + a] < min[a]) min[a] = p[i + a];
      if (p[i + a] > max[a]) max[a] = p[i + a];
    }
  return { min, max };
}

/** Fläche eines Netzes in mm². */
export function netzFlaeche(n: NetzDaten): number {
  const P = n.positionen, I = n.indizes;
  let f = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    f += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return f;
}

/** Zahl der offenen Kanten (nach dem Verschweißen) – > 0 heißt: offene Fläche, der Weg über diese Datei. */
export function offeneKanten(n: NetzDaten): number {
  if (!n.indizes.length) return 0;
  return pruefen(aufbereiten(n.positionen, n.indizes).netz).offeneKanten;
}

/** Fortschritt einer Rechnung: Anteil 0…1 und Schritt; wirft er, endet die Rechnung (Abbruch, wie netz/logik.ts). */
export type SchaleFortschritt = (anteil: number, text: string) => void;

/** Hülle, Fläche, offene Kanten und Randlänge des Weltnetzes (einmal je Netz, ein Verschweißen). Die Oberfläche lässt
 *  das im Netz-Worker rechnen (Anfrage „schaleVorbereiten“, netz/logik.ts). */
export function schaleVorbereiten(netz: NetzDaten, name: string, fortschritt?: SchaleFortschritt): SchaleVorbereitung {
  if (!netz.indizes.length) throw new ZerlegerFehler(tr`„${name}“ ist leer`);
  fortschritt?.(0, tr("Fläche zusammenfügen"));
  const n = aufbereiten(netz.positionen, netz.indizes).netz;
  fortschritt?.(0.5, tr("Ränder suchen"));
  const kt = kantenTabelle(n.indizes);
  const p = pruefen(n, kt);
  const v = { name, netz: n, ...huelleVon(n.positionen), flaeche: p.flaeche, offeneKanten: p.offeneKanten, lochFlaeche: lochFlaeche(n, kt) };
  fortschritt?.(1, tr("Ränder suchen"));
  return v;
}

// Fläche der Löcher: die offenen Kanten in Laufrichtung zu Schleifen verketten, je Schleife die Vektorfläche
// ½ |Σ (pᵢ − p₀) × (pᵢ₊₁ − p₀)| – je Schleife einzeln (die beiden Enden eines Rohrs heben sich sonst auf).
function lochFlaeche(n: NetzDaten, kt: ReturnType<typeof kantenTabelle>): number {
  const P = n.positionen;
  const naechste = new Map<number, number[]>();
  for (const h of kt.belegt) {
    if (kt.anzahl[h] !== 1) continue;
    const [von, nach] = kt.vorwaerts[h] ? [kt.a[h], kt.b[h]] : [kt.b[h], kt.a[h]];
    let l = naechste.get(von);
    if (!l) naechste.set(von, (l = []));
    l.push(nach);
  }
  let summe = 0;
  for (const start of naechste.keys()) {
    for (;;) {
      const l = naechste.get(start)!;
      if (!l.length) break;
      let jetzt = start, sx = 0, sy = 0, sz = 0, schritte = 0;
      const ox = P[3 * start], oy = P[3 * start + 1], oz = P[3 * start + 2];
      while (schritte++ <= kt.zahl) {
        const w = naechste.get(jetzt);
        if (!w?.length) break;
        const nach = w.pop()!;
        const ax = P[3 * jetzt] - ox, ay = P[3 * jetzt + 1] - oy, az = P[3 * jetzt + 2] - oz;
        const bx = P[3 * nach] - ox, by = P[3 * nach + 1] - oy, bz = P[3 * nach + 2] - oz;
        (sx += ay * bz - az * by), (sy += az * bx - ax * bz), (sz += ax * by - ay * bx);
        jetzt = nach;
        if (jetzt === start) break;
      }
      summe += Math.hypot(sx, sy, sz) / 2;
    }
  }
  return summe;
}

/** Fast dicht: ein Körper mit Löchern (Scan, Exportfehler, angepasstes Spielmodell) statt einer offenen Fläche – die
 *  Löcher umspannen kaum Fläche gegen das Teil. So ein Netz würde als Fläche geteilt und von „Druckfertig“ zur hohlen
 *  Schale; der Befehl teilt es darum nicht still, sondern lässt wählen: trotzdem als Fläche teilen oder abbrechen (und
 *  erst reparieren, wenn „Netz reparieren“ die Löcher schließt – dann geht es als Vollkörper den alten Weg). */
export const fastDicht = (v: Pick<SchaleVorbereitung, "offeneKanten" | "lochFlaeche" | "flaeche">) => v.offeneKanten > 0 && v.lochFlaeche < SCHALE_START.fastDicht * v.flaeche;

/** Bis zu dieser Lochfläche (zusammen) heißen die Löcher in der Meldung „klein“ (10 cm²). */
export const KLEINE_LOECHER = 1000; // mm²

/** Meldung für ein fast dichtes Netz (Befehl). `reparierenHilft`: „Netz reparieren“ schließt die Löcher (der Befehl
 *  probiert es an einer Kopie) – sonst rät der Text nicht mehr dazu (Probe 2: nach dem Reparieren blieben Löcher, der
 *  Rat führte im Kreis). */
export const fastDichtText = (v: Pick<SchaleVorbereitung, "name" | "offeneKanten" | "lochFlaeche">, reparierenHilft: boolean) =>
  tr`„${v.name}“ ist fast geschlossen, hat aber ${v.offeneKanten === 1 ? tr("eine offene Kante") : tr`${v.offeneKanten.toLocaleString(gebiet())} offene Kanten`} (${v.lochFlaeche <= KLEINE_LOECHER ? tr("kleine Löcher") : tr("Löcher")}, zusammen etwa ${zahl(v.lochFlaeche / 100, v.lochFlaeche < 10_000 ? 1 : 0)} cm²). ` +
  (reparierenHilft ? tr("„Netz reparieren“ schließt sie – danach wird es massiv zerlegt. ") : tr("„Netz reparieren“ schließt diese Löcher nicht. ")) +
  tr("Als Fläche geteilt wird es innen hohl, „Druckfertig“ verdickt dann die Haut");

/** Der Plan für eine offene Fläche (siehe Kopf, Schritt 1). Wirft nur bei unsinnigen Eingaben; Fehler des Falls (Zelle
 *  zu groß bei Schnitten von Hand) stehen in `fehler`. */
export function schalePlanen(v: SchaleVorbereitung, e: SchaleEinstellungen = {}): SchalePlan {
  const bett: Vec3 = [...(e.bett ?? ZERLEGER_START.bett)] as Vec3;
  const rand = e.rand ?? ZERLEGER_START.rand;
  const wand = e.wand ?? SCHALE_START.wand;
  if (!bett.every((x) => Number.isFinite(x) && x > 0)) throw new ZerlegerFehler(tr("Das Bettmaß muss in X, Y und Z größer als 0 sein"));
  if (!(Number.isFinite(rand) && rand >= 0)) throw new ZerlegerFehler(tr("Der Rand darf nicht negativ sein"));
  if (!(Number.isFinite(wand) && wand >= SCHALE_START.wandMin - EPS && wand <= SCHALE_START.wandMax + EPS)) throw new ZerlegerFehler(tr`Wand ${zahl(wand)} mm geht nicht (${zahl(SCHALE_START.wandMin)} … ${zahl(SCHALE_START.wandMax)})`);
  const nutz: Vec3 = [bett[0] - 2 * rand, bett[1] - 2 * rand, bett[2]];
  const zugabe = schaleZugabe(wand);
  const zelleMax = nutz.map((x) => x - zugabe) as Vec3;
  if (!zelleMax.every((x) => x > 0)) throw new ZerlegerFehler(tr`Das Bett ${bett.map((x) => zahl(x)).join(" × ")} ist für ${zahl(wand)} mm Wand zu klein (Zugabe ${zahl(zugabe)} mm je Richtung)`);
  const schnittart = e.schnittart ?? "auto";
  const fehler: string[] = [], warnungen: string[] = [], hinweise: string[] = [];
  const groesse: Vec3 = [v.max[0] - v.min[0], v.max[1] - v.min[1], v.max[2] - v.min[2]];
  let schnitte: Schnitte;
  if (schnittart === "auto") {
    const n = rasterPlanen(groesse, zelleMax, ZERLEGER_START.teileMax, 0);
    if (!n) throw new ZerlegerFehler(tr`Mehr als ${ZERLEGER_START.teileMax} Stücke nötig – das Bett ist für ${groesse.map((x) => zahl(x, 0)).join(" × ")} mm zu klein`);
    schnitte = achsen.map((a) => Array.from({ length: n[a] - 1 }, (_, j) => v.min[a] + ((j + 1) * groesse[a]) / n[a])) as Schnitte;
  } else {
    schnitte = achsen.map((a) => {
      const roh = [...(e.schnitte?.[a] ?? [])].filter((c) => Number.isFinite(c)).sort((x, y) => x - y);
      const drin = roh.filter((c) => c > v.min[a] + EPS && c < v.max[a] - EPS);
      if (roh.length > drin.length) hinweise.push(roh.length - drin.length === 1 ? tr`1 Schnitt quer zu ${XYZ[a]} außerhalb des Teils (${zahl(v.min[a])} … ${zahl(v.max[a])}) entfällt` : tr`${roh.length - drin.length} Schnitte quer zu ${XYZ[a]} außerhalb des Teils (${zahl(v.min[a])} … ${zahl(v.max[a])}) entfallen`);
      const aus: number[] = [];
      for (const c of drin) {
        if (aus.length && c - aus[aus.length - 1] < ZERLEGER_START.schnittAbstand) {
          hinweise.push(tr`Schnitt quer zu ${XYZ[a]} bei ${zahl(c)} liegt näher als ${zahl(ZERLEGER_START.schnittAbstand)} mm am vorigen und entfällt`);
          continue;
        }
        aus.push(c);
      }
      return aus;
    }) as Schnitte;
  }
  const raster: [number, number, number] = [schnitte[0].length + 1, schnitte[1].length + 1, schnitte[2].length + 1];
  if (raster[0] * raster[1] * raster[2] > ZERLEGER_START.teileMax) throw new ZerlegerFehler(tr`${raster[0] * raster[1] * raster[2]} Zellen – höchstens ${ZERLEGER_START.teileMax}`);
  const g = achsen.map((a) => {
    const l = [v.min[a], ...schnitte[a], v.max[a]];
    return l.slice(0, -1).map((x, i) => [x, l[i + 1]] as [number, number]);
  });
  const zellen: SchaleZelle[] = [];
  for (let k = 0; k < raster[2]; k++)
    for (let j = 0; j < raster[1]; j++)
      for (let i = 0; i < raster[0]; i++) zellen.push({ index: zellen.length, ijk: [i, j, k], min: [g[0][i][0], g[1][j][0], g[2][k][0]], max: [g[0][i][1], g[1][j][1], g[2][k][1]] });
  for (const z of zellen) {
    const m = achsen.map((a) => z.max[a] - z.min[a]);
    if (!passtGedreht(m, zelleMax))
      fehler.push(tr`Zelle ${z.index + 1} (${m.map((x) => zahl(x, 1)).join(" × ")} mm) ist zu groß: mit ${zahl(wand)} mm Wand darf ein Stück höchstens ${zelleMax.map((x) => zahl(x, 1)).join(" × ")} mm haben – mehr Schnitte setzen`);
  }
  hinweise.push(tr`Offene Fläche: die Stücke sind je Richtung ${zahl(zugabe)} mm kleiner geplant (2 × Wand ${zahl(wand)} + ${zahl(SCHALE_START.rand)} mm), damit sie nach „Druckfertig“ noch ins Bett passen`);
  hinweise.push(tr("Geteilt wird die Fläche selbst, kein Volumen – „Druckfertig“ macht danach aus jedem Stück eine Schale mit fester Wand (nicht massiv)"));
  hinweise.push(SCHALE_OHNE_DUEBEL);
  // Vorschau: je Schnittebene ein Rechteck über die Hülle
  const vorschau: Vec3[][] = [];
  for (const a of achsen)
    for (const c of schnitte[a]) {
      const b = (a + 1) % 3, d = (a + 2) % 3;
      const ecke = (u: number, w: number): Vec3 => {
        const p: Vec3 = [0, 0, 0];
        (p[a] = c), (p[b] = u), (p[d] = w);
        return p;
      };
      vorschau.push([ecke(v.min[b], v.min[d]), ecke(v.max[b], v.min[d]), ecke(v.max[b], v.max[d]), ecke(v.min[b], v.max[d]), ecke(v.min[b], v.min[d])]);
    }
  return { ok: fehler.length === 0, fehler, warnungen, hinweise, name: v.name, bett, rand, nutz, wand, zugabe, zelleMax, min: v.min, max: v.max, flaeche: v.flaeche, schnittart, schnitte, splitterWeg: e.splitterWeg !== false, raster, zellen, vorschau };
}

// ── Zuschneiden ──────────────────────────────────────────────────────────────────────────────────────────────
type Punkt = [number, number, number]; // float64, Weltlage
const vor = (p: Punkt, q: Punkt) => p[0] < q[0] || (p[0] === q[0] && (p[1] < q[1] || (p[1] === q[1] && p[2] < q[2])));

// Schnittpunkt der Kante p–q mit der Ebene x_a = c (Vorzeichen von dp und dq echt verschieden). Immer vom kleineren
// Endpunkt aus gerechnet – beide Seiten (und das Nachbardreieck) bekommen denselben Punkt, Bit für Bit.
function schnittpunkt(p: Punkt, dp: number, q: Punkt, dq: number, a: number, c: number): Punkt {
  if (vor(q, p)) [p, q, dp, dq] = [q, p, dq, dp];
  const t = dp / (dp - dq);
  const r: Punkt = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])];
  r[a] = c;
  return r;
}

/** Konvexes Polygon an der Ebene x_a = c teilen: [unter, über]. Punkte in der Ebene gehören zu beiden Seiten; liegt
 *  das ganze Polygon in der Ebene, gehört es nach unten (nie doppelt). Leere Seite: null. */
export function polygonTeilen(poly: readonly Punkt[], a: number, c: number): [Punkt[] | null, Punkt[] | null] {
  const d = poly.map((p) => p[a] - c);
  const unten = d.some((x) => x < 0), oben = d.some((x) => x > 0);
  if (!oben) return [poly as Punkt[], null];
  if (!unten) return [null, poly as Punkt[]];
  const u: Punkt[] = [], o: Punkt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    const p = poly[i], dp = d[i];
    if (dp <= 0) u.push(p);
    if (dp >= 0) o.push(p);
    if ((dp < 0 && d[j] > 0) || (dp > 0 && d[j] < 0)) {
      const s = schnittpunkt(p, dp, poly[j], d[j], a, c);
      u.push(s);
      o.push(s);
    }
  }
  return [u.length >= 3 ? u : null, o.length >= 3 ? o : null];
}

// Punkte einer Zelle: offene Adressierung über die float32-Bits (keine Zeichenketten – große Netze haben Millionen Punkte)
class PunktTabelle {
  punkte: number[] = []; // float32-Werte, je Punkt drei
  private bits = new Uint32Array(3 * 64);
  private platz = new Int32Array(64).fill(-1);
  private zahl = 0;
  private static f32 = new Float32Array(3);
  private static u32 = new Uint32Array(PunktTabelle.f32.buffer);
  private static streu = (a: number, b: number, c: number) => (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) >>> 0;
  holen(p: Punkt): number {
    const f = PunktTabelle.f32, u = PunktTabelle.u32;
    (f[0] = p[0]), (f[1] = p[1]), (f[2] = p[2]);
    const a = u[0], b = u[1], c = u[2];
    let maske = this.platz.length - 1;
    let h = PunktTabelle.streu(a, b, c) & maske;
    for (;;) {
      const i = this.platz[h];
      if (i < 0) break;
      if (this.bits[3 * h] === a && this.bits[3 * h + 1] === b && this.bits[3 * h + 2] === c) return i;
      h = (h + 1) & maske;
    }
    const i = this.zahl++;
    this.punkte.push(f[0], f[1], f[2]);
    (this.platz[h] = i), (this.bits[3 * h] = a), (this.bits[3 * h + 1] = b), (this.bits[3 * h + 2] = c);
    if (2 * this.zahl > this.platz.length) {
      const alt = this.platz, altBits = this.bits;
      this.platz = new Int32Array(2 * alt.length).fill(-1);
      this.bits = new Uint32Array(3 * this.platz.length);
      maske = this.platz.length - 1;
      for (let s = 0; s < alt.length; s++) {
        if (alt[s] < 0) continue;
        let g = PunktTabelle.streu(altBits[3 * s], altBits[3 * s + 1], altBits[3 * s + 2]) & maske;
        while (this.platz[g] >= 0) g = (g + 1) & maske;
        (this.platz[g] = alt[s]), (this.bits[3 * g] = altBits[3 * s]), (this.bits[3 * g + 1] = altBits[3 * s + 1]), (this.bits[3 * g + 2] = altBits[3 * s + 2]);
      }
    }
    return i;
  }
}

/** Zerlegen nach Plan (siehe Kopf, Schritte 2–5). `netz` wie bei der Vorbereitung (Welt). Rechnet am Stück – für
 *  die Oberfläche gibt es schaleZerlegenStueckweise. */
export function schaleZerlegen(v: SchaleVorbereitung, plan: SchalePlan, o: { signal?: AbortSignal } = {}): SchaleErgebnis {
  const z = zuschnitt(v, plan);
  while (!z.fertig()) {
    o.signal?.throwIfAborted();
    z.weiter(SCHALE_START.stueck);
  }
  return z.ergebnis(o.signal);
}

/** Wie schaleZerlegen, aber in Schritten zu `stueck` Dreiecken; zwischen den Schritten `pause()` (Standard: eine
 *  Runde der Ereignisschleife) – so bleibt die Oberfläche bei großen Netzen bedienbar und ein Abbruch greift sofort.
 *  `fortschritt` bekommt nach jedem Schritt den Anteil der zugeschnittenen Dreiecke. Die Oberfläche lässt das im
 *  Netz-Worker rechnen (Anfrage „schaleZuschnitt“, netz/logik.ts); ohne Worker (Node) pausiert der Dienst je Schritt. */
export async function schaleZerlegenStueckweise(
  v: SchaleVorbereitung, plan: SchalePlan, o: { signal?: AbortSignal; stueck?: number; pause?: () => Promise<void>; fortschritt?: SchaleFortschritt } = {},
): Promise<SchaleErgebnis> {
  const pause = o.pause ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
  const z = zuschnitt(v, plan);
  o.fortschritt?.(0, tr("Fläche zuschneiden"));
  while (!z.fertig()) {
    o.signal?.throwIfAborted();
    z.weiter(o.stueck ?? SCHALE_START.stueck);
    o.fortschritt?.(0.9 * z.anteil(), tr("Fläche zuschneiden"));
    await pause();
  }
  o.signal?.throwIfAborted();
  o.fortschritt?.(0.9, tr("Stücke sammeln"));
  const e = z.ergebnis(o.signal);
  o.fortschritt?.(1, tr("Stücke sammeln"));
  return e;
}

function zuschnitt(v: SchaleVorbereitung, plan: SchalePlan) {
  const fehler: string[] = [], warnungen: string[] = [];
  const P = v.netz.positionen, I = v.netz.indizes;
  const { schnitte, raster } = plan;
  // je Zelle: Punkte (Schlüssel = float32-Bits) und Dreiecke
  const zellen = plan.zellen.map(() => ({ tabelle: new PunktTabelle(), dreiecke: [] as number[] }));
  // Ganze Zusammenhangsteile des Eingangs (nur Auto-Raster): passt ein Teil mit Zugabe ins Bett, wird es nicht geschnitten
  const ganz = plan.schnittart === "auto" && plan.splitterWeg ? ganzeTeile(v, plan) : null;
  const ganzDreiecke = new Map<number, number[]>(); // Wurzel → Dreiecke (Indizes ins Eingangsnetz)
  // Teilstück in die Zellen entlang Achse a verteilen (aufsteigend durch die Lagen); weiter mit der nächsten Achse
  const verteilen = (poly: Punkt[], a: number, ijk: [number, number, number]) => {
    let rest: Punkt[] | null = poly;
    const lagen = schnitte[a];
    for (let s = 0; s <= lagen.length && rest; s++) {
      let hier: Punkt[] | null;
      if (s < lagen.length) [hier, rest] = polygonTeilen(rest, a, lagen[s]);
      else (hier = rest), (rest = null);
      if (!hier) continue;
      const n: [number, number, number] = [...ijk];
      n[a] = s;
      if (a < 2) verteilen(hier, a + 1, n);
      else {
        const z = zellen[n[0] + raster[0] * (n[1] + raster[1] * n[2])];
        const ix = hier.map((p) => z.tabelle.holen(p));
        for (let t = 1; t + 1 < ix.length; t++) if (ix[0] !== ix[t] && ix[t] !== ix[t + 1] && ix[0] !== ix[t + 1]) z.dreiecke.push(ix[0], ix[t], ix[t + 1]);
      }
    }
  };
  let t = 0;
  const weiter = (stueck: number) => {
    const bis = Math.min(I.length, t + 3 * Math.max(1, stueck));
    for (; t < bis; t += 3) {
      if (ganz) {
        const w = ganz.wurzel(I[t]);
        if (ganz.passt.has(w)) {
          let l = ganzDreiecke.get(w);
          if (!l) ganzDreiecke.set(w, (l = []));
          l.push(I[t], I[t + 1], I[t + 2]);
          continue;
        }
      }
      const tri = [I[t], I[t + 1], I[t + 2]].map((i): Punkt => [P[3 * i], P[3 * i + 1], P[3 * i + 2]]);
      verteilen(tri, 0, [0, 0, 0]);
    }
  };
  return { weiter, fertig: () => t >= I.length, anteil: () => (I.length ? t / I.length : 1), ergebnis: (signal?: AbortSignal) => {
    const eintraege = zellen.map((z, zelle) => ({ zelle, punkte: z.tabelle.punkte, dreiecke: z.dreiecke }));
    for (const [w, dreiecke] of ganzDreiecke) {
      const h = ganz!.huelle.get(w)!;
      const neu = new Map<number, number>(), punkte: number[] = [];
      const ix = dreiecke.map((i) => {
        let j = neu.get(i);
        if (j === undefined) {
          neu.set(i, (j = punkte.length / 3));
          punkte.push(P[3 * i], P[3 * i + 1], P[3 * i + 2]);
        }
        return j;
      });
      eintraege.push({ zelle: zelleVon(plan, h), punkte, dreiecke: ix });
    }
    return zusammenfassen(v, plan, eintraege, fehler, warnungen, signal);
  } };
}

/** Zelle, in der die Mitte der Hülle liegt. */
function zelleVon(plan: SchalePlan, h: { min: Vec3; max: Vec3 }): number {
  const ijk = achsen.map((a) => {
    const m = (h.min[a] + h.max[a]) / 2;
    return plan.schnitte[a].filter((c) => c < m).length;
  });
  return ijk[0] + plan.raster[0] * (ijk[1] + plan.raster[1] * ijk[2]);
}

// Zusammenhangsteile des (verschweißten) Eingangs; die, deren Hülle gedreht ins Stück (Bett − Zugabe) passt, bleiben ganz.
function ganzeTeile(v: SchaleVorbereitung, plan: SchalePlan) {
  const P = v.netz.positionen, I = v.netz.indizes;
  const eltern = new Int32Array(P.length / 3).map((_, i) => i);
  const wurzel = (i: number): number => {
    while (eltern[i] !== i) i = eltern[i] = eltern[eltern[i]];
    return i;
  };
  for (let t = 0; t < I.length; t += 3) {
    const r = wurzel(I[t]);
    eltern[wurzel(I[t + 1])] = r;
    eltern[wurzel(I[t + 2])] = r;
  }
  const huelle = new Map<number, { min: Vec3; max: Vec3 }>();
  for (let t = 0; t < I.length; t++) {
    const w = wurzel(I[t]);
    let h = huelle.get(w);
    if (!h) huelle.set(w, (h = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
    for (const a of achsen) {
      const x = P[3 * I[t] + a];
      if (x < h.min[a]) h.min[a] = x;
      if (x > h.max[a]) h.max[a] = x;
    }
  }
  const passt = new Set<number>();
  for (const [w, h] of huelle) if (passtGedreht(achsen.map((a) => h.max[a] - h.min[a]), plan.zelleMax)) passt.add(w);
  return { wurzel, passt, huelle };
}

// Zusammenhangsteile je Eintrag (gemeinsame Punkte), Splitter anhängen, Drucklage, Bilanz
function zusammenfassen(v: SchaleVorbereitung, plan: SchalePlan, zellen: { zelle: number; punkte: ArrayLike<number>; dreiecke: number[] }[], fehler: string[], warnungen: string[], signal?: AbortSignal): SchaleErgebnis {
  let teile: SchaleTeil[] = [];
  const stueck = (zelle: number, netz: NetzDaten): SchaleTeil => {
    const h = huelleVon(netz.positionen);
    return { nr: 0, zelle, netz, flaeche: netzFlaeche(netz), ...h, lage: schaleDrucklage(h, plan.zelleMax) };
  };
  for (const z of zellen) {
    if (!z.dreiecke.length) continue;
    const n = z.punkte.length / 3;
    const eltern = new Int32Array(n).map((_, i) => i);
    const wurzel = (i: number): number => {
      while (eltern[i] !== i) i = eltern[i] = eltern[eltern[i]];
      return i;
    };
    const D = z.dreiecke;
    for (let t = 0; t < D.length; t += 3) {
      const r = wurzel(D[t]);
      eltern[wurzel(D[t + 1])] = r;
      eltern[wurzel(D[t + 2])] = r;
    }
    const gruppen = new Map<number, number[]>();
    for (let t = 0; t < D.length; t += 3) {
      const r = wurzel(D[t]);
      let g = gruppen.get(r);
      if (!g) gruppen.set(r, (g = []));
      g.push(D[t], D[t + 1], D[t + 2]);
    }
    for (const g of gruppen.values()) {
      const neu = new Map<number, number>(), pos: number[] = [];
      const ix = g.map((i) => {
        let j = neu.get(i);
        if (j === undefined) {
          neu.set(i, (j = pos.length / 3));
          pos.push(z.punkte[3 * i], z.punkte[3 * i + 1], z.punkte[3 * i + 2]);
        }
        return j;
      });
      teile.push(stueck(z.zelle, { positionen: Float32Array.from(pos), indizes: Uint32Array.from(ix) }));
    }
  }
  const { rest, angehaengt, weggelassen, weggelassenFlaeche } = plan.splitterWeg ? splitterAnhaengen(teile, stueck, plan, signal) : { rest: teile, angehaengt: 0, weggelassen: 0, weggelassenFlaeche: 0 };
  teile = rest;
  teile.forEach((t, i) => (t.nr = i + 1));
  for (const t of teile) if (!t.lage.passt) fehler.push(tr`Stück ${t.nr} (${t.lage.groesse.map((x) => zahl(x, 1)).join(" × ")} mm) passt mit der Wand nicht ins Bett`);
  const klein = teile.filter((t) => ausdehnung(t) < SCHALE_START.kleinStueck).length;
  const zaehlung = { stuecke: teile.length, angehaengt, weggelassen, klein };
  if (angehaengt || weggelassen || klein) warnungen.push(zaehlungText(zaehlung));
  const summe = teile.reduce((s, t) => s + t.flaeche, 0);
  const abweichung = summe + weggelassenFlaeche - v.flaeche;
  const ok = Math.abs(abweichung) <= 1e-3 * v.flaeche;
  if (!ok) fehler.push(tr`Die Stücke haben zusammen ${zahl(summe, 0)} statt ${zahl(v.flaeche, 0)} mm² Fläche`);
  return { teile, fehler, warnungen, flaeche: { original: v.flaeche, teile: summe, weggelassen: weggelassenFlaeche, abweichung, ok }, zaehlung, fugen: schnittKanten(teile, plan.schnitte) };
}

const ausdehnung = (t: Pick<SchaleTeil, "min" | "max">) => Math.max(t.max[0] - t.min[0], t.max[1] - t.min[1], t.max[2] - t.min[2]);
const istSplitter = (t: SchaleTeil) => t.flaeche < SCHALE_START.splitterFlaeche || ausdehnung(t) < SCHALE_START.splitterAusdehnung;

/** Die eine Meldung zur Zerlegung (Alltagssprache): Stückzahl, angehängte und entfallene Splitter, kleine Stücke. */
export function zaehlungText(z: SchaleErgebnis["zaehlung"]): string {
  const teile = [`${z.stuecke} ${z.stuecke === 1 ? tr("Stück") : tr("Stücke")}`];
  if (z.angehaengt) teile.push(tr`${z.angehaengt} Splitter an Nachbarstücke angehängt`);
  if (z.weggelassen) teile.push(z.weggelassen === 1 ? tr`1 winziger Splitter weggelassen (je unter ${zahl(SCHALE_START.splitterFlaeche)} mm²)` : tr`${z.weggelassen} winzige Splitter weggelassen (je unter ${zahl(SCHALE_START.splitterFlaeche)} mm²)`);
  if (z.klein) teile.push(z.klein === 1 ? tr`1 Stück ist kleiner als ${zahl(SCHALE_START.kleinStueck)} mm` : tr`${z.klein} Stücke sind kleiner als ${zahl(SCHALE_START.kleinStueck)} mm`);
  return teile.join(", ");
}

// Splitter an das Nachbarstück hängen, mit dem sie Punkte (der Schnittebene) teilen – wenn das Ergebnis noch ins
// Bett passt. Übrige Splitter entfallen nur, wenn sie wirklich winzig sind (Fläche und Ausdehnung unter den Grenzen) UND
// beim Schneiden entstanden sind: Sie haben eine offene Kante in einer Schnittebene und hängen an keinem anderen
// Splitter. Ein loses kleines Teil des Eingangs (Niete, Stein, Knopf) teilt nie Punkte mit einem Nachbarn – es bleibt
// ein eigenes Stück, ebenso ein kleines loses Teil, das ein Schnitt in zwei Splitter geteilt hat.
// Aufwand ~ Σ Punkte aller Stücke: die Punkte der Ziele stehen einmal in einem Index (Schlüssel → Ziele), je Ziel
// wächst nur die Hülle mit, die Netze werden erst am Ende je Ziel einmal verkettet und das Stück einmal neu gerechnet.
function splitterAnhaengen(teile: SchaleTeil[], stueck: (zelle: number, netz: NetzDaten) => SchaleTeil, plan: SchalePlan, signal?: AbortSignal) {
  const schluessel = (P: Float32Array, i: number) => `${P[3 * i]},${P[3 * i + 1]},${P[3 * i + 2]}`;
  const E = 1e-4;
  let angehaengt = 0, weggelassen = 0, weggelassenFlaeche = 0;
  const ziele = teile.filter((t) => !istSplitter(t));
  const behalten = new Set<SchaleTeil>(ziele);
  // Stand je Ziel: Hülle (wächst mit), angehängte Netze (erst am Ende verkettet)
  const hue = ziele.map((t) => ({ min: [...t.min] as Vec3, max: [...t.max] as Vec3 }));
  const dazu: SchaleTeil[][] = ziele.map(() => []);
  const index = new Map<string, number[]>(); // Punkt → Ziele (aufsteigend), die ihn haben
  const eintragen = (P: Float32Array, z: number) => {
    for (let i = 0; i < P.length / 3; i++) {
      const k = schluessel(P, i), l = index.get(k);
      if (!l) index.set(k, [z]);
      else if (l[l.length - 1] !== z) l.push(z);
    }
  };
  ziele.forEach((t, z) => eintragen(t.netz.positionen, z));
  // Punkte der Splitter (Schlüssel → Zahl der Splitter, die ihn haben): hängt ein Splitter an einem anderen, sind beide
  // Teile eines kleinen Ganzen und keine Schnittreste
  const splitterPunkte = new Map<string, number>();
  for (const sp of teile) {
    if (!istSplitter(sp)) continue;
    const eigene = new Set<string>();
    for (let i = 0; i < sp.netz.positionen.length / 3; i++) eigene.add(schluessel(sp.netz.positionen, i));
    for (const k of eigene) splitterPunkte.set(k, (splitterPunkte.get(k) ?? 0) + 1);
  }
  const schnittRest = (sp: SchaleTeil, eigene: Set<string>) => schnittKanten([sp], plan.schnitte).length > 0 && [...eigene].every((k) => splitterPunkte.get(k) === 1);
  let nr = 0;
  for (const sp of teile) {
    if (!istSplitter(sp)) continue;
    if ((nr++ & 255) === 0) signal?.throwIfAborted();
    const P = sp.netz.positionen;
    const treffer = new Map<number, number>(); // Ziel → Zahl der gemeinsamen Punkte
    const gesehen = new Set<string>();
    for (let i = 0; i < P.length / 3; i++) {
      const k = schluessel(P, i);
      if (gesehen.has(k)) continue;
      gesehen.add(k);
      for (const z of index.get(k) ?? []) treffer.set(z, (treffer.get(z) ?? 0) + 1);
    }
    let bestes = -1, meiste = 0;
    for (const z of [...treffer.keys()].sort((a, b) => a - b)) {
      const n = treffer.get(z)!, h = hue[z];
      if (n <= meiste) continue;
      if (!achsen.every((k) => h.min[k] <= sp.max[k] + E && sp.min[k] <= h.max[k] + E)) continue;
      const g = { min: achsen.map((k) => Math.min(h.min[k], sp.min[k])) as Vec3, max: achsen.map((k) => Math.max(h.max[k], sp.max[k])) as Vec3 };
      if (!schaleDrucklage(g, plan.zelleMax).passt) continue;
      (bestes = z), (meiste = n);
    }
    if (bestes >= 0) {
      const h = hue[bestes];
      for (const k of achsen) (h.min[k] = Math.min(h.min[k], sp.min[k])), (h.max[k] = Math.max(h.max[k], sp.max[k]));
      dazu[bestes].push(sp);
      eintragen(P, bestes);
      angehaengt++;
    } else if (sp.flaeche < SCHALE_START.splitterFlaeche && ausdehnung(sp) < SCHALE_START.splitterAusdehnung && schnittRest(sp, gesehen)) {
      weggelassen++;
      weggelassenFlaeche += sp.flaeche;
    } else behalten.add(sp);
  }
  const ersatz = new Map<SchaleTeil, SchaleTeil>();
  ziele.forEach((t, z) => {
    if (!dazu[z].length) return;
    const nPos = dazu[z].reduce((s, d) => s + d.netz.positionen.length, t.netz.positionen.length);
    const nIx = dazu[z].reduce((s, d) => s + d.netz.indizes.length, t.netz.indizes.length);
    const positionen = new Float32Array(nPos), indizes = new Uint32Array(nIx);
    positionen.set(t.netz.positionen);
    indizes.set(t.netz.indizes);
    let po = t.netz.positionen.length, io = t.netz.indizes.length;
    for (const d of dazu[z]) {
      const off = po / 3;
      positionen.set(d.netz.positionen, po);
      for (let i = 0; i < d.netz.indizes.length; i++) indizes[io + i] = d.netz.indizes[i] + off;
      po += d.netz.positionen.length;
      io += d.netz.indizes.length;
    }
    ersatz.set(t, { ...stueck(t.zelle, { positionen, indizes }), nr: 0 });
  });
  const rest = teile.filter((t) => behalten.has(t)).map((t) => ersatz.get(t) ?? t);
  return { rest, angehaengt, weggelassen, weggelassenFlaeche };
}

/** Offene Kanten der Stücke, die in einer Schnittebene liegen (Welt) – die Fugen für die Vorschau und den Test. */
export function schnittKanten(teile: readonly Pick<SchaleTeil, "netz">[], schnitte: Schnitte): Vec3[][] {
  const aus: Vec3[][] = [];
  const ebene = achsen.map((a) => new Set(schnitte[a].map((c) => Math.fround(c))));
  for (const t of teile) {
    const P = t.netz.positionen, I = t.netz.indizes;
    const kanten = new Map<string, number>();
    for (let i = 0; i < I.length; i += 3)
      for (let j = 0; j < 3; j++) {
        const x = I[i + j], y = I[i + ((j + 1) % 3)];
        const s = x < y ? `${x},${y}` : `${y},${x}`;
        kanten.set(s, (kanten.get(s) ?? 0) + 1);
      }
    for (const [s, zahl] of kanten) {
      if (zahl !== 1) continue;
      const [x, y] = s.split(",").map(Number);
      for (const a of achsen)
        if (P[3 * x + a] === P[3 * y + a] && ebene[a].has(P[3 * x + a])) {
          aus.push([[P[3 * x], P[3 * x + 1], P[3 * x + 2]], [P[3 * y], P[3 * y + 1], P[3 * y + 2]]]);
          break;
        }
    }
  }
  return aus;
}

// Rz(90°): x → y, y → −x (wie ausfuehren.ts)
const RZ90: Matrix4 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const RICHTUNGEN: readonly Vec3[] = [[0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0]]; // −Z zuerst = wie in der Szene
const drehe = (m: Matrix4, d: Vec3): Vec3 => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];

/** Drucklage eines Stücks: die größte Ausdehnung flach – die niedrigste achsgleiche Drehung, in der es in `platz`
 *  (Bett X, Y, Z) passt; Gleichstand: wie in der Szene. Passt keine, die niedrigste überhaupt (passt: false). */
export function schaleDrucklage(h: { min: Vec3; max: Vec3 }, platz: Vec3): Drucklage {
  const groesse: Vec3 = [h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]];
  const kandidaten: Drucklage[] = [];
  for (const d of RICHTUNGEN)
    for (const z90 of [false, true]) {
      const R = z90 ? matMal(RZ90, flachMatrix(d, -1)) : flachMatrix(d, -1);
      const g = drehe(R, groesse).map(Math.abs) as Vec3;
      kandidaten.push({ unten: d, drehung: R, groesse: g, flaeche: 0, passt: g[0] <= platz[0] + 1e-6 && g[1] <= platz[1] + 1e-6 && g[2] <= platz[2] + 1e-6 });
    }
  const passend = kandidaten.filter((k) => k.passt);
  const wahl = passend.length ? passend : kandidaten;
  const hmin = Math.min(...wahl.map((k) => k.groesse[2]));
  return wahl.find((k) => k.groesse[2] <= hmin + 1e-6)!;
}
