// STL → echter Körper (0.96): Analyse eines geschlossenen Netzes in Regionen.
// Rein (ohne Kern, ohne Oberfläche) – läuft im Netz-Worker (netz/logik.ts „umwandeln“) und in Node (Tests).
//
// Ablauf
// 1. Topologie: Halbkanten mit Zwilling, jede Kante genau zwei Dreiecke mit gegenläufiger Windung, jeder Punkt ein
//    einziger Fächer – sonst NetzFehler „nicht-manifold“ (mit Hinweis auf „Netz reparieren“). Grenze: maxDreiecke.
// 2. Ebene Flächenstücke durch Wachsen: Nachbar-Dreiecke mit Normalenwinkel ≤ EBEN_WINKEL (plus Rundungsrauschen der
//    Float32-Punkte) und allen Ecken höchstens `toleranz` von der laufend angepassten Ebene. Hauchdünne Dreiecke
//    (Höhe < 5 % der Toleranz oder < 50 × Punktraster) haben keine verlässliche Normale und gehen an den Nachbarn
//    ihrer längsten Kante. 1.1.1: weit vom Datei-Ursprung ist das Raster grob (bei 30 m gelten Facetten unter 0,36 mm
//    als hauchdünn) – Dreiecke, die höher sind als die Toleranz, hängen dann nur an, wo ihre Ecken in der Nachbar-Ebene
//    liegen, und wachsen sonst unter sich zu eigenen Stücken (feine Bohrung: wieder ein Zylinder).
// 3. Zylinder (wenn nicht „nur eben“): Flächenstücke, die über flache Knicke (≤ ZYL_KNICK) zusammenhängen und deren
//    Normalen alle quer zu einer gemeinsamen Achse stehen (Achse = kleinster Eigenvektor von Σ A·n·nᵀ). Kreis per
//    Ausgleich (algebraisch, dann geometrisch samt Achsrichtung, Levenberg–Marquardt); Stücke, deren Ecken mehr als
//    `toleranz` vom Kreis abweichen (z. B. tangentiale Flanken), fallen nacheinander heraus. Passt ein Kegel viel
//    genauer auf dieselben Stücke (schmale Fase: über einen Teil des Umfangs auch ein schräger Zylinder), bleiben sie
//    für die Kegelsuche frei (kegelband).
// 3b. Kegel (1.1, Fasen an runden Kanten, Senkungen, Kegelstümpfe) auf den übrigen Stücken: genauso gesammelt, nur
//    stehen die Normalen im festen Winkel zur Achse (n·a ≈ c, Kleinkreis); Ausgleich in kegel.ts (Achse, Öffnungswinkel,
//    Spitze). Nur mit Spitze außerhalb, 0,5°…85° halbem Öffnungswinkel und mindestens einem Achtelkreis. Gesammelt
//    wird über den flachsten Knick zuerst (erst das Band rundum, dann über einen Kreis-Knick – einen koaxialen
//    Nachbarkegel hält dann n·a ≈ c draußen); nach dem Ausdünnen kommen freie Nachbarn auf dem Kegel wieder dazu
//    (tangentiale Übergänge an gefasten Rundecken). Eine gescheiterte Menge zählt ganz als versucht.
//    Eine Drehfläche bleibt nur, wenn ihn der Körper exakt berandet: jede Randkante auf einer Mantellinie oder auf
//    einem Kreis quer zur Achse – an einer Ebene quer zur Achse oder an einer Nachbar-Drehfläche mit derselben Achse
//    (Bohrung → Senkung, Bolzen → Fase); ein Rand (Teilfläche) oder zwei volle Kreise (Bohrung, Bolzen, Senkung).
//    Koaxiale Nachbarn (Achsen unter 1°) bekommen vorher eine gemeinsame Achse. Sonst (schräger Anschnitt,
//    Querbohrung) wird die Fläche wieder facettiert – mit Meldung; fällt eine, prüft dieselbe Runde ihre Nachbarn neu.
// 3c. Tori (1.1, Rundungen an runden Kanten) zuerst, vor den Zylindern (torus.ts: Achse aus den Normalen-Geraden,
//    Meridiankreis): nur Ring-Tori mit zwei Kreisrändern. Die fast ebene letzte Reihe einer tangential auslaufenden
//    Rundung, die beim Wachsen in die Ebene geraten ist, geht an den Torus zurück (abspalten). Danach bekommt jede
//    Drehfläche, deren Kappen-Ebene höchstens 1° schief steht, deren Normale als Achse (kappenAngleichen).
// 4. Übrige Stücke: „eben“, wenn höchstens die Hälfte ihres Randes flach in andere facettierte Stücke übergeht,
//    sonst „facettiert“ (Facetten einer gekrümmten Fläche). Die Geometrie ist in beiden Fällen dieselbe Ebene.
//
// Ideen nach SolidCraft `convert_prismatic_mesh` (crates/kernel/src/mesh_convert.rs, MIT OR Apache-2.0, siehe NOTICE):
// geschlossen + gleichsinnig als Vorbedingung, Dreiecks-Grenze mit klarer Meldung, Toleranz-Bereich, Zylinder nur,
// wo sie „zertifiziert“ in der Toleranz liegen, sonst nichts Stilles. SolidCraft wandelt nur Prismen (ein Profil,
// gerade hochgezogen); hier bleibt alles Unerkannte facettiert.

import { NetzFehler, type NetzDaten } from "../netz/typen.ts";
import {
  add, ausgleichen, cross, dot, type DrehG, drehAbstand, drehMantel, drehNormale, drehRadius, eigen3, kegelSpitze, len, loese3, mul, norm,
  punkt, radialAbstand, senkrecht, sub, type V3, zylinderKoordinaten,
} from "./geometrie.ts";
import { type FlaechenStueck, kegelAusgleich, mitFesterAchse, NormalenStreuung, radialNeu } from "./kegel.ts";
import { torusAusgleich } from "./torus.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter („Netz“), „Geführt“ sagt „STL-Teil“ (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht. Die Analyse
// läuft im Netz-Worker: die Anordnung kommt dort mit der Anfrage.
const WERKSTATT_TEXTE = {
  keineDreiecke: tr("Das Netz hat keine Dreiecke"),
  zuViele: (n: string, grenze: string, start: string, max: string) => tr`Das Netz hat ${n} Dreiecke – die Umwandlung nimmt höchstens ${grenze} (Startwert ${start}, bis ${max} einstellbar); vorher vereinfachen oder zerlegen`,
  unendlich: tr("Das Netz hat Punkte ohne endliche Koordinaten"),
  entartet: tr("Das Netz hat entartete Dreiecke (doppelter Punkt) – erst „Netz reparieren“"),
  offen: (teile: string) => tr`Das Netz ist nicht geschlossen (${teile}) – erst „Netz reparieren“, dann umwandeln`,
  faecher: tr("Das Netz berührt sich in einem Punkt (mehrere Fächer an einer Ecke) – erst „Netz reparieren“ oder die Teile trennen"),
  pruefen: tr("Netz prüfen"),
  schalen: (n: number) => tr`Das Netz besteht aus ${n} Schalen (Teile oder Hohlräume)`,
  grob: tr("Rundung daneben nicht erkannt (zu grob vernetzt oder nicht kreisrund) – feineres Netz ab etwa 8 Reihen je Viertelkreis"),
} as const;

export type RegionArt = "eben" | "zylinder" | "kegel" | "torus" | "facettiert";
export const REGION_ARTEN: readonly RegionArt[] = ["eben", "zylinder", "kegel", "torus", "facettiert"];

// Fortschritt der Analyse (0…1) mit kurzem Text; darf werfen (Abbruch)
export type Fortschritt = (anteil: number, text: string) => void;

// Startwerte und Grenzen (Felder des Befehls)
export const UMWANDELN_START = { toleranz: 0.01, maxDreiecke: 50_000 } as const;
export const TOLERANZ_MIN = 1e-4;
export const TOLERANZ_MAX = 0.5;
export const DREIECKE_MAX = 200_000; // harte Grenze (Speicher, BREP-Text, BRepCheck)

const GRAD = Math.PI / 180;
const EBEN_WINKEL = 1 * GRAD; // Normalenwinkel beim Wachsen einer Ebene
// Größter Knick zwischen zwei Facetten eines Zylinders: 30° = 12 Facetten je Umlauf. Mit 0,5° Spielraum – der Knick
// eines Zwölfecks aus Float32-Punkten streut um ± 1e-7 um genau 30° und fiel sonst meist heraus (ein Elfeck hat 32,7°)
const ZYL_KNICK = 30.5 * GRAD;
const ZYL_KNICK_MIN = 0.05 * GRAD;
const ZYL_QUER = Math.sin(6 * GRAD); // |n·Achse| der Facetten beim Sammeln
const ZYL_QUER_FEST = Math.sin(10 * GRAD); // … nach dem Ausgleich (jede Facette)
const SEHNE = 5; // Sehnenfehler der Facetten (Kantenmitten, Schwerpunkte) höchstens SEHNE × Toleranz
const KAPPE = Math.cos(1 * GRAD); // Kappen-Ebene: Normale höchstens 1° neben der Achse
const MANTEL = Math.cos(2 * GRAD); // Randkante als Mantellinie: höchstens 2° neben der Achse
const GLATT = Math.cos(20 * GRAD); // „flacher Übergang“ für die Einordnung eben/facettiert
const KEGEL_QUER = Math.sin(5 * GRAD); // |n·a − c| der Facetten beim Sammeln eines Kegels
const KEGEL_STREU = Math.sin(1.5 * GRAD) ** 2; // … und Streuung der Normalen quer zum Kleinkreis (Varianz)
const KEGEL_MIN = 0.45 * GRAD; // halber Öffnungswinkel: darunter ist es ein Zylinder (0,5° Entformungsschräge ist noch ein Kegel),
const KEGEL_MAX = 85 * GRAD; // darüber fast eine Ebene
const KEGEL_BESSER = 0.25; // Zylinder auf einem Kegelband: der Kegel weicht höchstens so viel ab wie der Zylinder
const DREH_NORMALE = Math.cos(10 * GRAD); // Facettennormale ↔ Flächennormale am Schwerpunkt (Kegel)
const ABSPALT_KNICK = 0.05 * GRAD; // so schief muss ein Dreieck in seinem Ebenen-Stück liegen, um an einen Torus zu gehen
const KOAXIAL = Math.sin(1 * GRAD); // Nachbar-Drehflächen mit Achsen unter 1° bekommen eine gemeinsame Achse

export interface UmwandelnOptionen {
  toleranz?: number; // mm: höchste Abweichung der Netzpunkte von einer erkannten Fläche
  nurEben?: boolean; // keine Zylinder und Kegel suchen
  maxDreiecke?: number;
  // 1.1, erster Rückfall: Zylinder und Kegel nur, wenn das Netz höchstens STRENG × Toleranz von ihnen abweicht – lose
  // Ausgleiche bei großer Toleranz (Bögen, die sich dann innerhalb der Kanten-Toleranz berühren) werden facettiert
  streng?: boolean;
}
export const STRENG = 0.25;

export interface EbeneG {
  normale: V3; // Außennormale (Einheitsvektor)
  abstand: number; // normale·x = abstand
}
export interface ZylinderG {
  punkt: V3; // Punkt auf der Achse
  achse: V3; // Einheitsvektor
  radius: number;
  bohrung: boolean; // umschließt Luft (Außennormale zeigt zur Achse)
}
export interface KegelG {
  spitze: V3;
  achse: V3; // Einheitsvektor von der Spitze weg
  winkel: number; // halber Öffnungswinkel (Bogenmaß)
  rMin: number; // kleinster und größter Radius der Fläche (mm)
  rMax: number;
  bohrung: boolean; // Senkung (Außennormale zeigt zur Achse)
}

export interface TorusG {
  mitte: V3;
  achse: V3;
  radius: number; // großer Radius (Achse → Rohr-Mittelkreis)
  rohr: number; // kleiner Radius (Rundungsradius)
  bohrung: boolean; // Hohlkehle (Außennormale zeigt zum Rohr-Mittelkreis)
}

export interface Region {
  art: RegionArt;
  dreiecke: number[];
  flaeche: number;
  ebene?: EbeneG; // eben und facettiert
  dreh?: DrehG; // zylinder, kegel und torus (BREP-Aufbau)
  zylinder?: ZylinderG;
  kegel?: KegelG;
  torus?: TorusG;
  weich: boolean; // Ebene erst nach dem Einrasten aus den Punkten (einzelnes facettiertes Dreieck)
  abweichung: number; // größter Abstand der Netzpunkte von der Fläche (mm)
  teil: number; // Zusammenhangskomponente
}

export interface Topologie {
  P: Float64Array; // Punkte (x y z)
  T: Uint32Array; // Dreiecke
  zwilling: Int32Array; // je Halbkante 3t+k (von T[3t+k] nach T[3t+(k+1)%3])
  ausPunkt: Int32Array; // eine ausgehende Halbkante je Punkt (−1: Punkt ohne Dreieck)
  N: Float64Array; // Einheitsnormale je Dreieck (0 bei entarteten)
  A: Float64Array; // Fläche je Dreieck
  H: Float64Array; // kleinste Höhe je Dreieck
  teil: Int32Array; // Komponente je Dreieck
  teile: number;
  rauschen: number; // Rundung der Float32-Punkte (mm)
}

export interface UmwandelnAnalyse {
  topo: Topologie;
  region: Int32Array; // Region je Dreieck
  regionen: Region[];
  toleranz: number;
  nurEben: boolean;
  meldungen: string[]; // z. B. „2 Zylinder bleiben facettiert: Rand nicht kreisförmig (schräger Anschnitt?)“
  anteile: Record<RegionArt, number>; // Flächenanteile 0…1
  zahlen: { eben: number; zylinder: number; bohrungen: number; kegel: number; senkungen: number; torus: number; facettiert: number; dreiecke: number };
  volumen: number; // Netzvolumen (vorzeichenbehaftet, Summe)
}

// Vektoren, Eigenwerte, Gleichungen: geometrie.ts (hier weitergereicht – brep.ts und Tests holen sie von hier)
export { add, cross, dot, eigen3, len, mul, norm, punkt, radialAbstand, senkrecht, sub } from "./geometrie.ts";
export type { DrehG, V3 } from "./geometrie.ts";

// ── 1. Topologie ────────────────────────────────────────────────────────────────────────────────────────────
export function topologie(netz: NetzDaten, maxDreiecke: number = UMWANDELN_START.maxDreiecke): Topologie {
  const nT = netz.indizes.length / 3, nP = netz.positionen.length / 3;
  if (!Number.isInteger(nT) || !Number.isInteger(nP) || nT === 0) throw new NetzFehler("leer", inGefuehrt() ? tr("Das STL-Teil hat keine Dreiecke") : WERKSTATT_TEXTE.keineDreiecke, { reparierbar: false });
  // NaN (z. B. aus einem Skript) machte jeden Vergleich falsch und höbe die Grenze auf
  if (typeof maxDreiecke !== "number" || Number.isNaN(maxDreiecke))
    throw new NetzFehler("ungueltig", tr`Grenze Dreiecke ${String(maxDreiecke)} geht nicht (1 … ${DREIECKE_MAX.toLocaleString(gebiet())})`, { reparierbar: false });
  const grenze = Math.min(DREIECKE_MAX, Math.max(1, Math.floor(maxDreiecke)));
  if (nT > grenze)
    throw new NetzFehler(
      "zu-gross",
      inGefuehrt()
        ? tr`Das STL-Teil hat ${nT.toLocaleString(gebiet())} Dreiecke – die Umwandlung nimmt höchstens ${grenze.toLocaleString(gebiet())} (Startwert ${UMWANDELN_START.maxDreiecke.toLocaleString(gebiet())}, bis ${DREIECKE_MAX.toLocaleString(gebiet())} einstellbar); vorher vereinfachen oder zerlegen`
        : WERKSTATT_TEXTE.zuViele(nT.toLocaleString(gebiet()), grenze.toLocaleString(gebiet()), UMWANDELN_START.maxDreiecke.toLocaleString(gebiet()), DREIECKE_MAX.toLocaleString(gebiet())),
      { reparierbar: false },
    );
  const P = Float64Array.from(netz.positionen), T = netz.indizes;
  for (let i = 0; i < T.length; i++) if (T[i] >= nP) throw new NetzFehler("ungueltig", tr("Ein Dreieck zeigt auf einen fehlenden Punkt"), { reparierbar: true });
  let gross = 0;
  for (let i = 0; i < P.length; i++) {
    if (!Number.isFinite(P[i])) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Das STL-Teil hat Punkte ohne endliche Koordinaten") : WERKSTATT_TEXTE.unendlich, { reparierbar: true });
    gross = Math.max(gross, Math.abs(P[i]));
  }
  const zwilling = new Int32Array(3 * nT).fill(-1);
  const kanten = new Map<number, number>();
  let doppelt = 0;
  for (let h = 0; h < 3 * nT; h++) {
    const t = (h / 3) | 0, k = h % 3;
    const a = T[h], b = T[3 * t + ((k + 1) % 3)];
    if (a === b) throw new NetzFehler("nicht-manifold", inGefuehrt() ? tr("Das STL-Teil hat entartete Dreiecke (doppelter Punkt) – erst das STL-Teil reparieren") : WERKSTATT_TEXTE.entartet, { reparierbar: true });
    const s = a * nP + b;
    if (kanten.has(s)) doppelt++;
    else kanten.set(s, h);
  }
  let offen = 0;
  for (let h = 0; h < 3 * nT; h++) {
    const t = (h / 3) | 0, k = h % 3;
    const a = T[h], b = T[3 * t + ((k + 1) % 3)];
    const z = kanten.get(b * nP + a);
    if (z === undefined) offen++;
    else zwilling[h] = z;
  }
  if (offen || doppelt) {
    const teile = [offen && tr`${offen.toLocaleString(gebiet())} offene Kanten`, doppelt && tr`${doppelt.toLocaleString(gebiet())} mehrfache/gleichsinnige Kanten`].filter(Boolean).join(", ");
    throw new NetzFehler("nicht-manifold", inGefuehrt() ? tr`Das STL-Teil ist nicht geschlossen (${teile}) – erst das STL-Teil reparieren, dann umwandeln` : WERKSTATT_TEXTE.offen(teile), { reparierbar: true });
  }
  // Je Punkt genau ein Fächer
  const grad = new Int32Array(nP);
  const ausPunkt = new Int32Array(nP).fill(-1);
  for (let h = 0; h < 3 * nT; h++) {
    grad[T[h]]++;
    if (ausPunkt[T[h]] < 0) ausPunkt[T[h]] = h;
  }
  const vor = (h: number) => 3 * ((h / 3) | 0) + ((h + 2) % 3);
  for (let v = 0; v < nP; v++) {
    const h0 = ausPunkt[v];
    if (h0 < 0) continue;
    let h = h0, n = 0;
    do {
      h = zwilling[vor(h)];
      n++;
    } while (h !== h0 && n <= grad[v]);
    if (n !== grad[v])
      throw new NetzFehler("nicht-manifold", inGefuehrt() ? tr("Das STL-Teil berührt sich in einem Punkt (mehrere Fächer an einer Ecke) – erst das STL-Teil reparieren oder die Teile trennen") : WERKSTATT_TEXTE.faecher, { reparierbar: true });
  }
  // Normalen, Flächen, Höhen
  const N = new Float64Array(3 * nT), A = new Float64Array(nT), H = new Float64Array(nT);
  for (let t = 0; t < nT; t++) {
    const a = punkt(P, T[3 * t]), b = punkt(P, T[3 * t + 1]), c = punkt(P, T[3 * t + 2]);
    const x = cross(sub(b, a), sub(c, a));
    const l = len(x);
    A[t] = l / 2;
    const lmax = Math.max(len(sub(b, a)), len(sub(c, b)), len(sub(a, c)));
    H[t] = lmax > 0 ? l / lmax : 0;
    if (l > 0) (N[3 * t] = x[0] / l), (N[3 * t + 1] = x[1] / l), (N[3 * t + 2] = x[2] / l);
  }
  // Komponenten
  const teil = new Int32Array(nT).fill(-1);
  let teile = 0;
  for (let s = 0; s < nT; s++) {
    if (teil[s] >= 0) continue;
    const st = [s];
    teil[s] = teile;
    while (st.length) {
      const t = st.pop()!;
      for (let k = 0; k < 3; k++) {
        const u = (zwilling[3 * t + k] / 3) | 0;
        if (teil[u] < 0) (teil[u] = teile), st.push(u);
      }
    }
    teile++;
  }
  return { P, T, zwilling, ausPunkt, N, A, H, teil, teile, rauschen: Math.max(gross, 1) * 2.4e-7 };
}

export const dreieckVon = (h: number) => (h / 3) | 0;
export const naechste = (h: number) => 3 * ((h / 3) | 0) + ((h + 1) % 3);
export const vorige = (h: number) => 3 * ((h / 3) | 0) + ((h + 2) % 3);
export const nachPunkt = (topo: Topologie, h: number) => topo.T[naechste(h)];

const nrm = (topo: Topologie, t: number): V3 => [topo.N[3 * t], topo.N[3 * t + 1], topo.N[3 * t + 2]];

export function netzVolumen(topo: Topologie): number {
  const { P, T } = topo;
  let v = 0;
  for (let t = 0; t < T.length / 3; t++) {
    const a = punkt(P, T[3 * t]), b = punkt(P, T[3 * t + 1]), c = punkt(P, T[3 * t + 2]);
    v += dot(a, cross(b, c)) / 6;
  }
  return v;
}

// ── 2. Ebene Flächenstücke ──────────────────────────────────────────────────────────────────────────────────
interface Stueck {
  dreiecke: number[];
  flaeche: number;
  normale: V3;
  abstand: number;
  punkte: number[]; // Punkt-Indizes (eindeutig)
}

function ebeneAusDreiecken(topo: Topologie, dreiecke: number[]): { normale: V3; abstand: number; punkte: number[] } {
  const { P, T, A } = topo;
  let n: V3 = [0, 0, 0];
  const pts = new Set<number>();
  for (const t of dreiecke) {
    n = add(n, mul(nrm(topo, t), A[t]));
    for (let k = 0; k < 3; k++) pts.add(T[3 * t + k]);
  }
  const punkte = [...pts];
  let c: V3 = [0, 0, 0];
  for (const i of punkte) c = add(c, punkt(P, i));
  c = mul(c, 1 / punkte.length);
  // Ausgleichsebene durch die Punkte (kleinster Eigenvektor der Streuung), Richtung wie die Dreiecksnormalen
  if (punkte.length > 3) {
    const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const i of punkte) {
      const d = sub(punkt(P, i), c);
      for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) m[3 * r + s] += d[r] * d[s];
    }
    const e = eigen3(m);
    let nn = e.vektoren[0];
    if (dot(nn, n) < 0) nn = mul(nn, -1);
    if (e.werte[1] > 1e-18 && dot(nn, norm(n)) > Math.cos(5 * GRAD)) n = nn;
  }
  const normale = norm(n);
  return { normale, abstand: dot(normale, c), punkte };
}

// Abstand, bis zu dem ein Punkt noch in einer Ebene liegt: die Toleranz plus das Raster der Float32-Punkte auf beiden
// Seiten. Am Ursprung ändert das nichts (Raster ≈ 1e-5 mm); um 100 m liegt das Raster (≈ 0,01 mm) in der Größe der
// Toleranz – ohne den Zuschlag zerfiel eine große ebene Fläche dort in mehrere Flächen.
const ebenenToleranz = (topo: Topologie, toleranz: number) => toleranz + 2 * topo.rauschen;

function stueckeWachsen(topo: Topologie, toleranz: number): { stueck: Int32Array; stuecke: Stueck[] } {
  const { P, T, A, H, zwilling } = topo;
  const nT = T.length / 3;
  const stueck = new Int32Array(nT).fill(-1);
  // hauchdünn: Höhe unter 5 % der Toleranz oder unter 50 × Raster der Float32-Punkte (Normale unzuverlässig)
  const duennAb = Math.max(0.05 * toleranz, 50 * topo.rauschen);
  const eben = ebenenToleranz(topo, toleranz);
  const flach = (t: number) => H[t] < duennAb || A[t] === 0;
  // … davon „nur grob gerastert“: höher als die Toleranz, also kein Splitter – nur weit vom Datei-Ursprung (ab etwa
  // 83 000 × Toleranz, bei 0,01 mm gut 0,8 m), wo das Raster die Normale schmaler Facetten verdirbt. Solche Dreiecke
  // sind echte Fläche (Facetten einer feinen Bohrung): die Spitze liegt nicht mehr von selbst in der Toleranz der
  // Nachbar-Ebene, darum hängen sie nur dort an, wo ihre Ecken passen, und bilden sonst eigene Stücke
  const gerastert = (t: number) => H[t] >= toleranz && H[t] < duennAb && A[t] > 0;
  const stuecke: Stueck[] = [];
  // Ein Stück ab dem Dreieck s über die Nachbarn wachsen lassen, die `darf` zulässt
  const wachsen = (s: number, darf: (u: number) => boolean) => {
    const id = stuecke.length;
    const dreiecke = [s];
    stueck[s] = id;
    // Ebene des Startdreiecks (des größten freien) bleibt fest: laufendes Nachführen wanderte auf sanft gekrümmten
    // Flächen weg, bis frühe Punkte weit außerhalb lägen
    const n = nrm(topo, s), d = dot(n, punkt(P, T[3 * s]));
    let as = A[s];
    for (let q = 0; q < dreiecke.length; q++) {
      const t = dreiecke[q];
      for (let k = 0; k < 3; k++) {
        const u = dreieckVon(zwilling[3 * t + k]);
        if (stueck[u] >= 0 || !darf(u)) continue;
        const nu = nrm(topo, u);
        const rausch = Math.atan(topo.rauschen * 4 / Math.max(H[u], 1e-30));
        if (dot(nu, n) < Math.cos(EBEN_WINKEL + rausch)) continue;
        let ok = true;
        for (let j = 0; j < 3 && ok; j++) if (Math.abs(dot(n, punkt(P, T[3 * u + j])) - d) > eben) ok = false;
        if (!ok) continue;
        stueck[u] = id;
        dreiecke.push(u);
        as += A[u];
      }
    }
    const e = ebeneAusDreiecken(topo, dreiecke);
    stuecke.push({ dreiecke, flaeche: as, normale: e.normale, abstand: e.abstand, punkte: e.punkte });
  };
  const fest = (u: number) => !flach(u);
  const reihe = [...Array(nT).keys()].filter(fest).sort((a, b) => A[b] - A[a]);
  for (const s of reihe) if (stueck[s] < 0) wachsen(s, fest);
  // Hauchdünne Dreiecke: an das Stück über ihrer längsten Kante – nur dort liegt die Spitze sicher nah (höchstens die
  // Höhe) an dessen Fläche. Ist dieser Nachbar selbst noch frei, in der nächsten Runde; am Ende über irgendeine Kante.
  // Grob gerasterte (Höhe über der Toleranz) nur an ein Nachbarstück, in dessen Ebene alle drei Ecken liegen (zuerst
  // das über der längsten Kante, sonst gleich ein anderes passendes).
  const passt = (t: number, u: number) => {
    if (stueck[u] < 0) return false;
    const st = stuecke[stueck[u]];
    for (let k = 0; k < 3; k++) if (Math.abs(dot(st.normale, punkt(P, T[3 * t + k])) - st.abstand) > eben) return false;
    return true;
  };
  const anhaengen = () => {
    for (let runde = 0; runde < 40; runde++) {
      let offen = 0, dazu = 0;
      for (let t = 0; t < nT; t++) {
        if (stueck[t] >= 0) continue;
        let best = -1, bestL = -1;
        for (let k = 0; k < 3; k++) {
          const l = len(sub(punkt(P, T[3 * t + k]), punkt(P, T[3 * t + ((k + 1) % 3)])));
          if (l > bestL) (bestL = l), (best = dreieckVon(zwilling[3 * t + k]));
        }
        const um = () => [0, 1, 2].map((k) => dreieckVon(zwilling[3 * t + k]));
        const ziel = gerastert(t)
          ? passt(t, best) ? best : um().find((u) => passt(t, u)) ?? -1
          : stueck[best] >= 0 ? best : runde >= 30 ? um().find((u) => stueck[u] >= 0) ?? -1 : -1;
        if (ziel < 0) {
          offen++;
          continue;
        }
        stueck[t] = stueck[ziel];
        stuecke[stueck[ziel]].dreiecke.push(t);
        dazu++;
      }
      if (!offen || (!dazu && runde >= 30)) break;
    }
  };
  anhaengen();
  // Grob gerasterte Dreiecke, die in keine Nachbar-Ebene passen (Facetten einer feinen Bohrung weit vom Ursprung):
  // unter sich zu Stücken wachsen – dieselbe Prüfung wie oben (Winkel mit Rauschen, Ecken in der Toleranz der Ebene
  // des Startdreiecks). So findet die Zylindersuche die Bohrung, statt dass ihre Facetten an den Deckflächen hingen
  // und die Fläche beim Aufbau zu einer Linie zusammenfiel. Splitter dazwischen hängen sich danach an.
  const rest = duennAb > toleranz ? [...Array(nT).keys()].filter((t) => stueck[t] < 0 && gerastert(t)).sort((a, b) => A[b] - A[a]) : [];
  if (rest.length) {
    for (const s of rest) if (stueck[s] < 0) wachsen(s, gerastert);
    anhaengen();
  }
  for (let t = 0; t < nT; t++)
    if (stueck[t] < 0) {
      // nur hauchdünne Dreiecke ringsum: eigenes Stück aus der Normale der Summe
      stueck[t] = stuecke.length;
      const e = ebeneAusDreiecken(topo, [t]);
      stuecke.push({ dreiecke: [t], flaeche: A[t], normale: len(e.normale) > 0 ? e.normale : [0, 0, 1], abstand: e.abstand, punkte: e.punkte });
    }
  return { stueck, stuecke };
}

// Benachbarte Stücke derselben Ebene vereinen (z. B. über ein hauchdünnes Dreieck verbunden, das beim Wachsen
// übersprungen wurde): gleiche Richtung und alle Punkte des kleineren höchstens `toleranz` von der Ebene des größeren
function ebenenVereinen(topo: Topologie, stueck: Int32Array, stuecke: Stueck[], toleranz: number): { stueck: Int32Array; stuecke: Stueck[] } {
  const nb = nachbarn(topo, stueck, stuecke.length);
  const eben = ebenenToleranz(topo, toleranz);
  const eltern = stuecke.map((_, i) => i);
  const wurzel = (i: number): number => (eltern[i] === i ? i : (eltern[i] = wurzel(eltern[i])));
  const reihe = [...stuecke.keys()].sort((a, b) => stuecke[b].flaeche - stuecke[a].flaeche);
  for (const a of reihe) {
    if (wurzel(a) !== a) continue;
    const sa = stuecke[a];
    const glieder = [a];
    for (let i = 0; i < glieder.length; i++)
      for (const b of nb[glieder[i]].keys()) {
        if (wurzel(b) !== b || b === a) continue; // schon vereint (auch mit a)
        const sb = stuecke[b];
        if (dot(sa.normale, sb.normale) < Math.cos(EBEN_WINKEL)) continue;
        if (sb.punkte.some((p) => Math.abs(dot(sa.normale, punkt(topo.P, p)) - sa.abstand) > eben)) continue;
        eltern[b] = a;
        glieder.push(b);
      }
  }
  const neuId = new Map<number, number>();
  const neu: Stueck[] = [];
  const gruppen = new Map<number, number[]>();
  stuecke.forEach((_, i) => {
    const w = wurzel(i);
    const g = gruppen.get(w);
    if (g) g.push(i);
    else gruppen.set(w, [i]);
  });
  for (const [w, g] of gruppen) {
    if (g.length === 1) {
      neuId.set(w, neu.length);
      neu.push(stuecke[w]);
      continue;
    }
    const dreiecke = g.flatMap((i) => stuecke[i].dreiecke);
    const e = ebeneAusDreiecken(topo, dreiecke);
    neuId.set(w, neu.length);
    neu.push({ dreiecke, flaeche: g.reduce((x, i) => x + stuecke[i].flaeche, 0), normale: e.normale, abstand: e.abstand, punkte: e.punkte });
  }
  const st2 = new Int32Array(stueck.length);
  for (let t = 0; t < stueck.length; t++) st2[t] = neuId.get(wurzel(stueck[t]))!;
  return { stueck: st2, stuecke: neu };
}

// Nachbarschaft der Stücke: gemeinsame Randlänge je Paar
function nachbarn(topo: Topologie, region: Int32Array, anzahl: number): Map<number, number>[] {
  const { P, T, zwilling } = topo;
  const aus: Map<number, number>[] = Array.from({ length: anzahl }, () => new Map());
  for (let h = 0; h < T.length; h++) {
    const a = region[dreieckVon(h)], b = region[dreieckVon(zwilling[h])];
    if (a === b) continue;
    const l = len(sub(punkt(P, T[h]), punkt(P, T[naechste(h)])));
    aus[a].set(b, (aus[a].get(b) ?? 0) + l);
  }
  return aus;
}

// ── 3. Drehflächen: Zylinder, dann Kegel ────────────────────────────────────────────────────────────────────
interface DrehFit {
  g: DrehG;
  fehler: Map<number, number>; // je Stück größter |Abstand von der Fläche|
  max: number;
}
interface DrehMengen {
  mengen: number[][];
  fits: DrehFit[];
}

// Kreis quer zur Achse: algebraisch (Kåsa), dann geometrisch samt Achsrichtung (Levenberg–Marquardt)
function kreisAusgleich(topo: Topologie, stuecke: Stueck[], menge: number[], achse0: V3, nurAlgebraisch = false): DrehFit | null {
  const { P } = topo;
  const pts = new Set<number>();
  for (const s of menge) for (const i of stuecke[s].punkte) pts.add(i);
  const ids = [...pts];
  const n = ids.length;
  if (n < 4) return null;
  let o: V3 = [0, 0, 0];
  for (const i of ids) o = add(o, punkt(P, i));
  o = mul(o, 1 / n);
  const X = new Float64Array(3 * n);
  ids.forEach((i, j) => {
    X[3 * j] = P[3 * i] - o[0];
    X[3 * j + 1] = P[3 * i + 1] - o[1];
    X[3 * j + 2] = P[3 * i + 2] - o[2];
  });
  const d = achse0;
  const e1 = senkrecht(d), e2 = cross(d, e1);
  // algebraisch (Kåsa) in der Ebene quer zur Achse
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0], b = [0, 0, 0];
  for (let j = 0; j < n; j++) {
    const x: V3 = [X[3 * j], X[3 * j + 1], X[3 * j + 2]];
    const u = dot(x, e1), v = dot(x, e2), w = u * u + v * v;
    const r = [u, v, 1];
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 3; k++) M[3 * i + k] += r[i] * r[k];
      b[i] -= r[i] * w;
    }
  }
  const s = loese3(M, b);
  if (!s) return null;
  const cu = -s[0] / 2, cv = -s[1] / 2;
  const r = Math.sqrt(Math.max(0, cu * cu + cv * cv - s[2]));
  if (!(r > 0) || !Number.isFinite(r)) return null;
  if (nurAlgebraisch) return fehlerJeStueck(topo, stuecke, menge, { form: "zylinder", punkt: add(o, add(mul(e1, cu), mul(e2, cv))), achse: d, radius: r, winkel: 0, bohrung: false });
  // geometrisch: (cu, cv, r, α, β) mit Achse norm(d + α e1 + β e2)
  const rest = (q: Float64Array, aus: Float64Array) => {
    let dx = d[0] + q[3] * e1[0] + q[4] * e2[0], dy = d[1] + q[3] * e1[1] + q[4] * e2[1], dz = d[2] + q[3] * e1[2] + q[4] * e2[2];
    const dl = Math.hypot(dx, dy, dz);
    dx /= dl;
    dy /= dl;
    dz /= dl;
    const cx = q[0] * e1[0] + q[1] * e2[0], cy = q[0] * e1[1] + q[1] * e2[1], cz = q[0] * e1[2] + q[1] * e2[2];
    for (let j = 0; j < n; j++) {
      const yx = X[3 * j] - cx, yy = X[3 * j + 1] - cy, yz = X[3 * j + 2] - cz;
      const t = yx * dx + yy * dy + yz * dz;
      aus[j] = Math.hypot(yx - dx * t, yy - dy * t, yz - dz * t) - q[2];
    }
  };
  // Ableitung: ∂/∂r = −1, ∂/∂c = −u (u radialer Einheitsvektor), ∂/∂Achse = −(y·d)·u·∂d/∂α mit
  // ∂d/∂α = (e1 − d (d·e1)) / |d₀ + α e1 + β e2| (β entsprechend)
  const ableitung = (q: Float64Array, J: Float64Array) => {
    const roh: V3 = add(d, add(mul(e1, q[3]), mul(e2, q[4])));
    const dl = len(roh), dd = mul(roh, 1 / dl);
    const da = mul(sub(e1, mul(dd, dot(dd, e1))), 1 / dl), db = mul(sub(e2, mul(dd, dot(dd, e2))), 1 / dl);
    const cx = q[0] * e1[0] + q[1] * e2[0], cy = q[0] * e1[1] + q[1] * e2[1], cz = q[0] * e1[2] + q[1] * e2[2];
    for (let j = 0; j < n; j++) {
      const yx = X[3 * j] - cx, yy = X[3 * j + 1] - cy, yz = X[3 * j + 2] - cz;
      const t = yx * dd[0] + yy * dd[1] + yz * dd[2];
      let ux = yx - dd[0] * t, uy = yy - dd[1] * t, uz = yz - dd[2] * t;
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul;
      uy /= ul;
      uz /= ul;
      J[j] = -(ux * e1[0] + uy * e1[1] + uz * e1[2]);
      J[n + j] = -(ux * e2[0] + uy * e2[1] + uz * e2[2]);
      J[2 * n + j] = -1;
      J[3 * n + j] = -t * (ux * da[0] + uy * da[1] + uz * da[2]);
      J[4 * n + j] = -t * (ux * db[0] + uy * db[1] + uz * db[2]);
    }
  };
  const q = ausgleichen([cu, cv, r, 0, 0], n, rest, (j, x) => (j < 3 ? Math.max(1e-7, Math.abs(x) * 1e-7) : 1e-7), ableitung);
  const achse = norm(add(d, add(mul(e1, q[3]), mul(e2, q[4]))));
  const c = add(o, add(mul(e1, q[0]), mul(e2, q[1])));
  if (!(q[2] > 0)) return null;
  return fehlerJeStueck(topo, stuecke, menge, { form: "zylinder", punkt: c, achse, radius: q[2], winkel: 0, bohrung: false });
}

function fehlerJeStueck(topo: Topologie, stuecke: Stueck[], menge: number[], g: DrehG): DrehFit {
  const fehler = new Map<number, number>();
  let max = 0;
  for (const st of menge) {
    let m = 0;
    for (const i of stuecke[st].punkte) m = Math.max(m, Math.abs(drehAbstand(g, punkt(topo.P, i))));
    fehler.set(st, m);
    max = Math.max(max, m);
  }
  return { g, fehler, max };
}

function achseAusNormalen(topo: Topologie, stuecke: Stueck[], menge: number[]): V3 {
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const s of menge)
    for (const t of stuecke[s].dreiecke) {
      const n = nrm(topo, t), a = topo.A[t];
      for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) m[3 * r + q] += a * n[r] * n[q];
    }
  return eigen3(m).vektoren[0];
}

// Kleinster Schlüssel zuerst (binärer Heap über Schlüssel und Wert)
class Vorrang {
  private k: number[] = [];
  private v: number[] = [];
  get groesse() {
    return this.k.length;
  }
  rein(schluessel: number, wert: number) {
    const { k, v } = this;
    let i = k.length;
    k.push(schluessel);
    v.push(wert);
    while (i > 0) {
      const e = (i - 1) >> 1;
      if (k[e] <= schluessel) break;
      k[i] = k[e];
      v[i] = v[e];
      i = e;
    }
    k[i] = schluessel;
    v[i] = wert;
  }
  raus(): number {
    const { k, v } = this;
    const oben = v[0], lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= k.length) break;
        if (c + 1 < k.length && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return oben;
  }
}

// Kreis quer zur Achse d durch Punkte, algebraisch (Kåsa) mit nachgeführten Summen: dazu() O(1), passt() je Punkt
class KreisSummen {
  private o: V3;
  private e1: V3;
  private e2: V3;
  private s = new Float64Array(9); // Σuu Σuv Σvv Σu Σv n Σuw Σvw Σw
  private kreis: { cu: number; cv: number; r: number } | null = null;
  private neu = true;
  private topo: Topologie;
  constructor(topo: Topologie, start: number, d: V3) {
    this.topo = topo;
    this.o = punkt(topo.P, start);
    this.e1 = senkrecht(d);
    this.e2 = cross(d, this.e1);
  }
  private uv(i: number): [number, number] {
    const y = sub(punkt(this.topo.P, i), this.o);
    return [dot(y, this.e1), dot(y, this.e2)];
  }
  dazu(i: number) {
    const [u, v] = this.uv(i), w = u * u + v * v, s = this.s;
    s[0] += u * u; s[1] += u * v; s[2] += v * v; s[3] += u; s[4] += v; s[5] += 1; s[6] += u * w; s[7] += v * w; s[8] += w;
    this.neu = true;
  }
  private holen() {
    if (!this.neu) return this.kreis;
    this.neu = false;
    const s = this.s;
    const x = loese3([s[0], s[1], s[3], s[1], s[2], s[4], s[3], s[4], s[5]], [-s[6], -s[7], -s[8]]);
    this.kreis = null;
    if (x) {
      const cu = -x[0] / 2, cv = -x[1] / 2, r2 = cu * cu + cv * cv - x[2];
      if (r2 > 0 && Number.isFinite(r2)) this.kreis = { cu, cv, r: Math.sqrt(r2) };
    }
    return this.kreis;
  }
  passt(punkte: number[], toleranz: number): boolean {
    const k = this.holen();
    if (!k) return true; // noch nicht bestimmt (zu wenige Punkte)
    for (const i of punkte) {
      const [u, v] = this.uv(i);
      if (Math.abs(Math.hypot(u - k.cu, v - k.cv) - k.r) > toleranz) return false;
    }
    return true;
  }
}

// Ausgleich, Ausreißer heraus (Stücke mit großem Fehler, dann solche mit Sehnenfehler), größte Komponente – bis die
// Menge in der Toleranz liegt (höchstens 12 Runden). Die Runden rechnen zuerst mit dem schnellen Ansatz (`fit(m,
// true)`: ohne geometrischen Ausgleich); erst wenn der passt, kommt der genaue – und danach rechnen die Runden genau
// weiter (so bleibt das Ergebnis das des genauen Ausgleichs, auf Freiformen spart es die meisten teuren Läufe)
function ausduennen(topo: Topologie, stuecke: Stueck[], nb: Map<number, number>[], menge: number[], toleranz: number, fit: (m: number[], schnell: boolean) => DrehFit | null): { menge: number[]; fit: DrehFit } | null {
  let aktuell = [...menge];
  let f: DrehFit | null = null;
  let schnell = true;
  for (let runde = 0; runde < 12; runde++) {
    if (aktuell.length < 3) break;
    f = fit(aktuell, schnell);
    if (f && schnell && f.max <= 3 * toleranz) {
      schnell = false;
      f = fit(aktuell, false);
    }
    if (!f) break;
    const f0 = f;
    if (f.max <= toleranz) {
      // Ecken auf der Fläche, Kantenmitten weit innen: eine Ebene, deren Ecken zufällig auf der Fläche liegen
      // (flache Abflachung einer Welle, Fase) – heraus damit, sonst scheiterte unten alles am Sehnenfehler
      const sehnig = new Set(aktuell.filter((s) => sehnenFehler(topo, stuecke, [s], f0.g) > SEHNE * toleranz));
      if (!sehnig.size || sehnig.size === aktuell.length) break;
      aktuell = groessteKomponente(aktuell.filter((s) => !sehnig.has(s)), nb);
      f = null;
      continue;
    }
    const grenze = Math.max(2 * toleranz, 0.5 * f.max);
    const raus = new Set(aktuell.filter((s) => f0.fehler.get(s)! >= grenze));
    aktuell = groessteKomponente(aktuell.filter((s) => !raus.has(s)), nb);
    f = null;
  }
  if (!f || f.max > toleranz || aktuell.length < 3) return null;
  return { menge: aktuell, fit: f };
}

function zylinderSuchen(topo: Topologie, stuecke: Stueck[], nb: Map<number, number>[], toleranz: number, diagonale: number, melden: (anteil: number) => void, belegt?: Int32Array): DrehMengen {
  const imZyl = new Int32Array(stuecke.length).fill(-1);
  if (belegt) for (let s = 0; s < stuecke.length; s++) if (belegt[s] >= 0) imZyl[s] = stuecke.length; // schon vergeben (Torus; Kegelbänder unten)
  const versucht = new Uint8Array(stuecke.length);
  const mengen: number[][] = [], fits: DrehFit[] = [];
  const knick = (a: number, b: number) => Math.acos(Math.max(-1, Math.min(1, dot(stuecke[a].normale, stuecke[b].normale))));
  const reihe = [...stuecke.keys()].sort((a, b) => stuecke[a].flaeche - stuecke[b].flaeche);
  for (const [nr, p] of reihe.entries()) {
    if ((nr & 255) === 0) melden(nr / reihe.length);
    if (imZyl[p] >= 0 || versucht[p]) continue;
    versucht[p] = 1;
    for (const q of nb[p].keys()) {
      if (imZyl[q] >= 0) continue;
      const w = knick(p, q);
      if (!(w > ZYL_KNICK_MIN && w <= ZYL_KNICK)) continue;
      const d0 = norm(cross(stuecke[p].normale, stuecke[q].normale));
      // sammeln: flache Knicke, Normale quer zur Achse, und jede Ecke auf dem laufend ausgeglichenen Kreis
      // (algebraisch, Summen nachgeführt) – so wächst bei einem Langloch jeder Halbkreis für sich
      const kreis = new KreisSummen(topo, stuecke[p].punkte[0], d0);
      for (const s0 of [p, q]) for (const i of stuecke[s0].punkte) kreis.dazu(i);
      const menge = [p, q], drin = new Set(menge);
      for (let i = 0; i < menge.length; i++)
        for (const y of nb[menge[i]].keys()) {
          if (drin.has(y) || imZyl[y] >= 0) continue;
          if (knick(menge[i], y) > ZYL_KNICK || Math.abs(dot(stuecke[y].normale, d0)) > ZYL_QUER) continue;
          if (!kreis.passt(stuecke[y].punkte, toleranz)) continue;
          drin.add(y);
          menge.push(y);
          for (const j of stuecke[y].punkte) kreis.dazu(j);
        }
      if (menge.length < 3) continue;
      const a = ausduennen(topo, stuecke, nb, menge, toleranz, (m, schnell) => {
        const achse0 = achseAusNormalen(topo, stuecke, m);
        return kreisAusgleich(topo, stuecke, m, dot(achse0, d0) < 0 ? mul(achse0, -1) : achse0, schnell);
      });
      if (!a) continue;
      const { menge: aktuell, fit } = a;
      if (fit.g.radius < 5 * toleranz || fit.g.radius > 100 * diagonale) continue;
      // mindestens ein Achtelkreis: kleine Streifen passen auf Kegeln und Freiformen zufällig auf einen Zylinder
      if (abdeckung(topo, stuecke, aktuell, fit.g) < Math.PI / 4) continue;
      // Ecken auf dem Kreis reicht nicht: lange, fast ebene Facetten liegen sonst auf einem Riesenzylinder
      if (sehnenFehler(topo, stuecke, aktuell, fit.g) > SEHNE * toleranz) continue;
      // jede Facette quer zur Achse
      let quer = true;
      for (const s of aktuell) for (const t of stuecke[s].dreiecke) if (topo.A[t] > 0 && topo.H[t] > 0.05 * toleranz && Math.abs(dot(nrm(topo, t), fit.g.achse)) > ZYL_QUER_FEST) quer = false;
      if (!quer) continue;
      if (kegelband(topo, stuecke, aktuell, fit)) {
        // für Zylinder vergeben (sonst wüchsen die Nachbarn immer wieder in dasselbe Band), für die Kegelsuche frei
        for (const s of aktuell) imZyl[s] = stuecke.length;
        if (aktuell.includes(p)) break;
        continue;
      }
      const id = mengen.length;
      for (const s of aktuell) imZyl[s] = id;
      mengen.push(aktuell);
      fits.push(fit);
      break;
    }
  }
  return { mengen, fits };
}

// Ein schmales Kegelband (Fase an einer runden Kante) passt über einen Teil des Umfangs auch auf einen schräg liegenden
// Zylinder (Krümmung quer zur Mantellinie, Radius r/cos w) – mit einer Toleranz über dem Stich des Bandes. Passt ein
// Kegel (0,5° … 85°) auf dieselben Stücke klar genauer (höchstens ¼ der Abweichung), ist es keiner: frei für die Kegelsuche
function kegelband(topo: Topologie, stuecke: Stueck[], menge: readonly number[], fit: DrehFit): boolean {
  const pts = new Set<number>();
  for (const s of menge) for (const i of stuecke[s].punkte) pts.add(i);
  const g = kegelAusgleich(topo.P, [...pts], stueckFlaechen(topo, stuecke, menge));
  if (!g || !(g.winkel >= KEGEL_MIN && g.winkel <= KEGEL_MAX)) return false;
  return fehlerJeStueck(topo, stuecke, [...menge], g).max <= KEGEL_BESSER * fit.max;
}

function stueckFlaechen(topo: Topologie, stuecke: Stueck[], menge: readonly number[]): FlaechenStueck[] {
  return menge.map((s) => {
    const st = stuecke[s];
    let g: V3 = [0, 0, 0];
    for (const i of st.punkte) g = add(g, punkt(topo.P, i));
    return { n: st.normale, g: mul(g, 1 / st.punkte.length), w: st.flaeche };
  });
}

// Kegel auf den Stücken, die kein Zylinder belegt: wie die Zylindersuche (Saat aus zwei flach geknickten Nachbarn,
// wachsen, ausgleichen, ausdünnen), nur mit der Normalen-Bedingung n·a ≈ c statt n·a ≈ 0
function kegelSuchen(topo: Topologie, stuecke: Stueck[], nb: Map<number, number>[], toleranz: number, diagonale: number, belegt: Int32Array, melden: (anteil: number) => void): DrehMengen {
  const imK = new Int32Array(stuecke.length).fill(-1);
  const versucht = new Uint8Array(stuecke.length);
  const mengen: number[][] = [], fits: DrehFit[] = [];
  const knick = (a: number, b: number) => Math.acos(Math.max(-1, Math.min(1, dot(stuecke[a].normale, stuecke[b].normale))));
  const frei = (s: number) => belegt[s] < 0 && imK[s] < 0;
  const reihe = [...stuecke.keys()].filter((s) => belegt[s] < 0).sort((a, b) => stuecke[a].flaeche - stuecke[b].flaeche);
  const ein = (s: number) => stueckFlaechen(topo, stuecke, [s])[0];
  for (const [nr, p] of reihe.entries()) {
    if ((nr & 255) === 0) melden(nr / reihe.length);
    if (!frei(p) || versucht[p]) continue;
    versucht[p] = 1;
    // Saat mit dem flachsten Nachbarn (rundum statt über einen Kreis-Knick zum koaxialen Nachbarkegel)
    const saat = [...nb[p].keys()].filter(frei).map((q) => [knick(p, q), q] as const).filter(([w]) => w > ZYL_KNICK_MIN && w <= ZYL_KNICK).sort((x, y) => x[0] - y[0]);
    for (const [, q] of saat) {
      // sammeln: flache Knicke, und die Normalen bleiben auf einem Kleinkreis (Streuung quer dazu klein) – auf einer
      // Kugel oder Freiform endet das nach wenigen Reihen
      // Die Streuung (Eigenwerte) nur neu, wenn die Menge um ein Viertel gewachsen ist; dazwischen prüft jedes neue
      // Stück nur n·a ≈ c gegen den letzten Stand. Liegt die Menge nicht mehr auf einem Kleinkreis, endet das Wachsen.
      // Der flachste Knick zuerst: so wächst erst das Band rundum (Achse aus dem Umlauf bestimmt), bevor es über den
      // Kreis-Knick zu einem koaxialen Nachbarkegel ginge – den hält dann n·a ≈ c draußen
      const streuung = new NormalenStreuung();
      streuung.dazu(ein(p));
      streuung.dazu(ein(q));
      const menge = [p, q], drin = new Set(menge);
      const rand = new Vorrang();
      const randDazu = (x: number) => {
        for (const y of nb[x].keys()) {
          if (drin.has(y) || !frei(y)) continue;
          const k = knick(x, y);
          if (k <= ZYL_KNICK) rand.rein(k, y);
        }
      };
      randDazu(p);
      randDazu(q);
      let stand: ReturnType<NormalenStreuung["streuung"]> = null, naechste = 3;
      while (rand.groesse) {
        const y = rand.raus();
        if (drin.has(y)) continue;
        const fy = ein(y);
        const bestimmt = stand && stand.breite > 10 * KEGEL_STREU;
        if (bestimmt && Math.abs(dot(fy.n, stand!.achse) - stand!.c) > KEGEL_QUER) continue;
        streuung.dazu(fy);
        if (streuung.anzahl >= naechste) {
          const e = streuung.streuung();
          naechste = Math.ceil(1.25 * streuung.anzahl) + 1;
          if (e && e.rest > KEGEL_STREU) {
            streuung.dazu(fy, -1);
            break;
          }
          stand = e;
        }
        drin.add(y);
        menge.push(y);
        randDazu(y);
      }
      if (menge.length < 3) continue;
      const a = ausduennen(topo, stuecke, nb, menge, toleranz, (m, schnell) => {
        const pts = new Set<number>();
        for (const s of m) for (const i of stuecke[s].punkte) pts.add(i);
        const g = kegelAusgleich(topo.P, [...pts], stueckFlaechen(topo, stuecke, m), schnell);
        return g && fehlerJeStueck(topo, stuecke, m, g);
      });
      // Die Kegel-Menge hängt kaum vom zweiten Saat-Stück ab (anders als die Zylinder-Achse): ein Versuch je Stück. Und
      // eine gescheiterte Menge zählt ganz als versucht (wie bei der Torus-Suche): auf glatten Freiformen wüchse sonst
      // jedes ihrer Stücke dieselbe Menge noch einmal und glich sie bis zu zwölfmal aus (Ellipsoid mit 50 000
      // Dreiecken: 33 s statt 0,7 s)
      if (!a) {
        for (const s of menge) versucht[s] = 1;
        break;
      }
      // Wächst die Menge über tangentiale Ebenen in Nachbarkegel (gefaste Rundecken: alle Normalen auf demselben
      // Kleinkreis), wirft das Ausdünnen auch gute Stücke am Rand hinaus – freie Nachbarn auf dem Kegel wieder dazu
      const aktuell = nachwachsen(topo, stuecke, nb, a.menge, a.fit.g, toleranz, frei);
      const fit = aktuell.length > a.menge.length ? fehlerJeStueck(topo, stuecke, aktuell, a.fit.g) : a.fit;
      if (!kegelTauglich(topo, stuecke, aktuell, fit.g, toleranz, diagonale)) {
        for (const s of menge) versucht[s] = 1;
        break;
      }
      const id = mengen.length;
      for (const s of aktuell) imK[s] = id;
      mengen.push(aktuell);
      fits.push(fit);
      break;
    }
  }
  return { mengen, fits };
}

// Tori (Rundungen an runden Kanten) auf den Stücken, die kein Zylinder belegt: Saat aus zwei flach geknickten
// Nachbarn, wachsen über flache Knicke, ausgleichen, ausdünnen. Ohne Normalen-Bedingung beim Wachsen – darum zählt
// jede gescheiterte Menge als versucht (auf Freiformen sonst ein Ausgleich je Facette)
function torusSuchen(topo: Topologie, stuecke: Stueck[], stueck: Int32Array, nb: Map<number, number>[], toleranz: number, diagonale: number, melden: (anteil: number) => void): DrehMengen {
  const n0 = stuecke.length;
  const imT = new Int32Array(n0).fill(-1);
  const versucht = new Uint8Array(n0);
  const mengen: number[][] = [], fits: DrehFit[] = [];
  const knick = (a: number, b: number) => Math.acos(Math.max(-1, Math.min(1, dot(stuecke[a].normale, stuecke[b].normale))));
  const frei = (s: number) => s < n0 && imT[s] < 0;
  const reihe = [...stuecke.keys()].sort((a, b) => stuecke[a].flaeche - stuecke[b].flaeche);
  for (const [nr, p] of reihe.entries()) {
    if ((nr & 255) === 0) melden(nr / reihe.length);
    if (!frei(p) || versucht[p]) continue;
    versucht[p] = 1;
    const q = [...nb[p].keys()].find((y) => frei(y) && knick(p, y) > ZYL_KNICK_MIN && knick(p, y) <= ZYL_KNICK);
    if (q === undefined) continue;
    const menge = [p, q], drin = new Set(menge);
    for (let i = 0; i < menge.length; i++)
      for (const y of nb[menge[i]].keys()) {
        if (drin.has(y) || !frei(y) || knick(menge[i], y) > ZYL_KNICK) continue;
        drin.add(y);
        menge.push(y);
      }
    if (menge.length < 4) continue;
    const a = ausduennen(topo, stuecke, nb, menge, toleranz, (m, schnell) => {
      const pts = new Set<number>();
      for (const s of m) for (const i of stuecke[s].punkte) pts.add(i);
      const g = torusAusgleich(topo.P, [...pts], stueckFlaechen(topo, stuecke, m), schnell);
      return g && fehlerJeStueck(topo, stuecke, m, g);
    });
    if (!a || !torusTauglich(topo, stuecke, a.menge, a.fit.g, toleranz, diagonale)) {
      for (const s of menge) versucht[s] = 1;
      continue;
    }
    // Das Ausdünnen wirft bei einer anfangs gemischten Menge (Rundung + Bolzen + Deckel) auch gute Stücke hinaus:
    // freie Nachbarn, die auf dem gefundenen Torus liegen, wieder dazu (sonst zerfiele er in Teile, die kein Ring sind)
    const menge2 = nachwachsen(topo, stuecke, nb, a.menge, a.fit.g, toleranz, frei), drin2 = new Set(menge2);
    abspalten(topo, stuecke, stueck, menge2, drin2, a.fit.g, toleranz, frei);
    const fit = menge2.length > a.menge.length ? fehlerJeStueck(topo, stuecke, menge2, a.fit.g) : a.fit;
    const id = mengen.length;
    for (const s of menge2) if (s < n0) imT[s] = id;
    mengen.push(menge2);
    fits.push(fit);
  }
  return { mengen, fits };
}

// Freie Nachbarn (über flache Knicke), die auf der Drehfläche g liegen – Ecken in der Toleranz, Kantenmitten und
// Schwerpunkte im Sehnenfehler, jede Facette in Richtung der Flächennormalen –, kommen zur Menge dazu
function nachwachsen(topo: Topologie, stuecke: Stueck[], nb: Map<number, number>[], menge: readonly number[], g: DrehG, toleranz: number, frei: (s: number) => boolean): number[] {
  const { P, T } = topo;
  const aus = [...menge], drin = new Set(aus);
  const passt = (y: number) => {
    if (stuecke[y].punkte.some((j) => Math.abs(drehAbstand(g, punkt(P, j))) > toleranz)) return false;
    if (sehnenFehler(topo, stuecke, [y], g) > SEHNE * toleranz) return false;
    for (const t of stuecke[y].dreiecke) {
      if (!(topo.A[t] > 0 && topo.H[t] > 0.05 * toleranz)) continue;
      const n = drehNormale(g, mul(add(add(punkt(P, T[3 * t]), punkt(P, T[3 * t + 1])), punkt(P, T[3 * t + 2])), 1 / 3));
      if (!n || Math.abs(dot(n, nrm(topo, t))) < DREH_NORMALE) return false;
    }
    return true;
  };
  for (let i = 0; i < aus.length; i++)
    for (const y of nb[aus[i]].keys()) {
      if (drin.has(y) || !frei(y) || dot(stuecke[aus[i]].normale, stuecke[y].normale) < Math.cos(ZYL_KNICK) || !passt(y)) continue;
      drin.add(y);
      aus.push(y);
    }
  return aus;
}

// Läuft eine Rundung tangential in eine Ebene aus, ist ihre letzte Reihe fast eben und beim Wachsen der Ebene in deren
// Stück geraten – oft nur teilweise, der Rand springt dann zwischen zwei Reihen (kein Kreis). Dreiecke der Nachbar-
// stücke, die (Ecken, Kantenmitten, Schwerpunkt, Normale) auf dem Torus liegen, gehen an ihn zurück: ganze Stücke
// direkt, Teile als neues Stück (stueck/stuecke werden ergänzt).
function abspalten(topo: Topologie, stuecke: Stueck[], stueck: Int32Array, menge: number[], drin: Set<number>, g: DrehG, toleranz: number, frei: (s: number) => boolean) {
  const { P, T, zwilling } = topo;
  const zu = new Set<number>();
  const passt = (u: number) => {
    const a = punkt(P, T[3 * u]), b = punkt(P, T[3 * u + 1]), c = punkt(P, T[3 * u + 2]);
    if ([a, b, c].some((x) => Math.abs(drehAbstand(g, x)) > toleranz)) return false;
    const m = mul(add(add(a, b), c), 1 / 3);
    if ([mul(add(a, b), 0.5), mul(add(b, c), 0.5), mul(add(c, a), 0.5), m].some((x) => Math.abs(drehAbstand(g, x)) > SEHNE * toleranz)) return false;
    const n = drehNormale(g, m);
    return !!n && !(topo.A[u] > 0 && Math.abs(dot(n, nrm(topo, u))) < DREH_NORMALE);
  };
  const liste: number[] = [];
  for (const s of menge) for (const t of stuecke[s].dreiecke) liste.push(t);
  for (let i = 0; i < liste.length; i++)
    for (let k = 0; k < 3; k++) {
      const u = dreieckVon(zwilling[3 * liste[i] + k]);
      if (drin.has(stueck[u]) || zu.has(u) || !frei(stueck[u]) || !passt(u)) continue;
      // nur Dreiecke, die merklich schief in ihrem Stück liegen (die Reihe der Rundung) – nicht die eigenen der Ebene,
      // die am Berührkreis ebenfalls in der Toleranz auf dem Torus lägen
      if (topo.A[u] > 0 && dot(nrm(topo, u), stuecke[stueck[u]].normale) > Math.cos(ABSPALT_KNICK)) continue;
      zu.add(u);
      liste.push(u);
    }
  if (!zu.size) return;
  const jeStueck = new Map<number, number[]>();
  for (const u of zu) jeStueck.set(stueck[u], [...(jeStueck.get(stueck[u]) ?? []), u]);
  const ab: number[] = [];
  for (const [s, ts] of jeStueck) {
    const st = stuecke[s];
    if (ts.length === st.dreiecke.length) {
      menge.push(s);
      drin.add(s);
      continue;
    }
    const weg = new Set(ts);
    st.dreiecke = st.dreiecke.filter((t) => !weg.has(t));
    st.flaeche = st.dreiecke.reduce((x, t) => x + topo.A[t], 0);
    // Ebene neu ausgleichen: die abgegebenen Dreiecke zogen sie um ihren Bogen-Stich mit
    const e = ebeneAusDreiecken(topo, st.dreiecke);
    st.normale = e.normale;
    st.abstand = e.abstand;
    st.punkte = e.punkte;
    ab.push(...ts);
  }
  if (!ab.length) return;
  const id = stuecke.length;
  let n: V3 = [0, 0, 0];
  for (const t of ab) {
    n = add(n, mul(nrm(topo, t), topo.A[t]));
    stueck[t] = id;
  }
  const normale = norm(n);
  const punkte = [...new Set(ab.flatMap((t) => [T[3 * t], T[3 * t + 1], T[3 * t + 2]]))];
  stuecke.push({ dreiecke: ab, flaeche: ab.reduce((x, t) => x + topo.A[t], 0), normale, abstand: dot(normale, punkt(P, punkte[0])), punkte });
  menge.push(id);
  drin.add(id);
}

function torusTauglich(topo: Topologie, stuecke: Stueck[], menge: number[], g: DrehG, toleranz: number, diagonale: number): boolean {
  const r = g.rohr!;
  if (!(r >= 5 * toleranz && g.radius - r >= 5 * toleranz && g.radius + r <= 100 * diagonale)) return false;
  // Meridian-Bogen mindestens 10° (sonst ein Kegel- oder Zylinderstreifen mit Riesenradius), höchstens 300°
  const w: number[] = [];
  for (const s of menge)
    for (const i of stuecke[s].punkte) {
      const { z, rho } = zylinderKoordinaten(g, punkt(topo.P, i));
      w.push(Math.atan2(z, rho - g.radius));
    }
  w.sort((a, b) => a - b);
  let gap = w[0] + 2 * Math.PI - w[w.length - 1];
  for (let i = 1; i < w.length; i++) gap = Math.max(gap, w[i] - w[i - 1]);
  const bogen = 2 * Math.PI - gap;
  if (bogen < 10 * GRAD || bogen > 300 * GRAD) return false;
  if (abdeckung(topo, stuecke, menge, g) < Math.PI / 4) return false;
  if (sehnenFehler(topo, stuecke, menge, g) > SEHNE * toleranz) return false;
  const { P, T } = topo;
  for (const s of menge)
    for (const t of stuecke[s].dreiecke) {
      if (!(topo.A[t] > 0 && topo.H[t] > 0.05 * toleranz)) continue;
      const c = mul(add(add(punkt(P, T[3 * t]), punkt(P, T[3 * t + 1])), punkt(P, T[3 * t + 2])), 1 / 3);
      const n = drehNormale(g, c);
      if (!n || Math.abs(dot(n, nrm(topo, t))) < DREH_NORMALE) return false;
    }
  return true;
}

function kegelTauglich(topo: Topologie, stuecke: Stueck[], menge: number[], g: DrehG, toleranz: number, diagonale: number): boolean {
  if (!(g.winkel >= KEGEL_MIN && g.winkel <= KEGEL_MAX)) return false;
  // Spitze weit genug weg (kein Punkt näher als 5 × Toleranz an der Achse), Radien vernünftig
  let rMin = Infinity, rMax = 0;
  for (const s of menge)
    for (const i of stuecke[s].punkte) {
      const r = zylinderKoordinaten(g, punkt(topo.P, i)).rho;
      rMin = Math.min(rMin, r);
      rMax = Math.max(rMax, r);
    }
  if (rMin < 5 * toleranz || rMax > 100 * diagonale) return false;
  if (abdeckung(topo, stuecke, menge, g) < Math.PI / 4) return false;
  if (sehnenFehler(topo, stuecke, menge, g) > SEHNE * toleranz) return false;
  // jede Facette in Richtung der Kegelnormalen an ihrem Schwerpunkt
  const { P, T } = topo;
  for (const s of menge)
    for (const t of stuecke[s].dreiecke) {
      if (!(topo.A[t] > 0 && topo.H[t] > 0.05 * toleranz)) continue;
      const c = mul(add(add(punkt(P, T[3 * t]), punkt(P, T[3 * t + 1])), punkt(P, T[3 * t + 2])), 1 / 3);
      const n = drehNormale(g, c);
      if (!n || Math.abs(dot(n, nrm(topo, t))) < DREH_NORMALE) return false;
    }
  return true;
}

// Winkel, den die Punkte um die Achse überdecken (2π minus größte Lücke)
function abdeckung(topo: Topologie, stuecke: Stueck[], menge: number[], g: DrehG): number {
  const e1 = senkrecht(g.achse), e2 = cross(g.achse, e1);
  const w: number[] = [];
  for (const s of menge)
    for (const i of stuecke[s].punkte) {
      const y = sub(punkt(topo.P, i), g.punkt);
      w.push(Math.atan2(dot(y, e2), dot(y, e1)));
    }
  w.sort((a, b) => a - b);
  let gap = w[0] + 2 * Math.PI - w[w.length - 1];
  for (let i = 1; i < w.length; i++) gap = Math.max(gap, w[i] - w[i - 1]);
  return 2 * Math.PI - gap;
}

function sehnenFehler(topo: Topologie, stuecke: Stueck[], menge: number[], g: DrehG): number {
  const { P, T } = topo;
  let m = 0;
  for (const s of menge)
    for (const t of stuecke[s].dreiecke) {
      const a = punkt(P, T[3 * t]), b = punkt(P, T[3 * t + 1]), c = punkt(P, T[3 * t + 2]);
      for (const x of [mul(add(a, b), 0.5), mul(add(b, c), 0.5), mul(add(c, a), 0.5), mul(add(add(a, b), c), 1 / 3)])
        m = Math.max(m, Math.abs(drehAbstand(g, x)));
    }
  return m;
}

function groessteKomponente(menge: number[], nb: Map<number, number>[]): number[] {
  const drin = new Set(menge), gesehen = new Set<number>();
  let best: number[] = [];
  for (const s of menge) {
    if (gesehen.has(s)) continue;
    const komp = [s];
    gesehen.add(s);
    for (let i = 0; i < komp.length; i++)
      for (const y of nb[komp[i]].keys())
        if (drin.has(y) && !gesehen.has(y)) {
          gesehen.add(y);
          komp.push(y);
        }
    if (komp.length > best.length) best = komp;
  }
  return best;
}

// ── Ränder einer Region (Schleifen von Halbkanten, Material links von außen gesehen) ─────────────────────────
// Am Punkt b geht es weiter mit der ausgehenden Randkante derselben Region: um b herum durch den Fächer drehen.
export function randSchleifen(topo: Topologie, region: Int32Array, r: number, dreiecke: readonly number[]): number[][] {
  const { zwilling } = topo;
  const gesehen = new Set<number>();
  const schleifen: number[][] = [];
  const istRand = (h: number) => region[dreieckVon(zwilling[h])] !== r;
  for (const t of dreiecke)
    for (let k = 0; k < 3; k++) {
      const h0 = 3 * t + k;
      if (!istRand(h0) || gesehen.has(h0)) continue;
      const s: number[] = [];
      let h = h0;
      for (let schutz = 0; schutz < 4 * topo.T.length; schutz++) {
        s.push(h);
        gesehen.add(h);
        let x = naechste(h);
        while (!istRand(x)) x = naechste(zwilling[x]);
        h = x;
        if (h === h0) break;
      }
      schleifen.push(s);
    }
  return schleifen;
}

// ── Analyse ─────────────────────────────────────────────────────────────────────────────────────────────────
export function netzAnalysieren(netz: NetzDaten, o: UmwandelnOptionen & { fortschritt?: Fortschritt } = {}): UmwandelnAnalyse {
  const toleranz = o.toleranz ?? UMWANDELN_START.toleranz;
  if (!(Number.isFinite(toleranz) && toleranz >= TOLERANZ_MIN && toleranz <= TOLERANZ_MAX))
    throw new NetzFehler("ungueltig", tr`Toleranz ${toleranz} mm geht nicht (${TOLERANZ_MIN} … ${TOLERANZ_MAX})`, { reparierbar: false });
  const melden = o.fortschritt ?? (() => {});
  melden(0, inGefuehrt() ? tr("STL-Teil prüfen") : WERKSTATT_TEXTE.pruefen);
  const topo = topologie(netz, o.maxDreiecke ?? UMWANDELN_START.maxDreiecke);
  const { P, T } = topo;
  const nT = T.length / 3;
  let min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], P[i + a])), (max[a] = Math.max(max[a], P[i + a]));
  const diagonale = len(sub(max, min));
  melden(0.05, tr("Ebenen suchen"));
  const gewachsen = stueckeWachsen(topo, toleranz);
  const { stueck, stuecke } = ebenenVereinen(topo, gewachsen.stueck, gewachsen.stuecke, toleranz);
  let nb = nachbarn(topo, stueck, stuecke.length);
  const meldungen: string[] = [];

  // Drehflächen suchen (erst Zylinder, auf dem Rest Kegel) und gegen den Rand prüfen
  let dreh: DrehMengen = { mengen: [], fits: [] };
  if (!o.nurEben) {
    // Tori zuerst: schmale Reihen einer Rundung passen sonst einzeln auf Zylinder (am Übergang zum Bolzen) oder
    // Kegelstümpfe; ein Zylinder oder Kegel passt nie auf einen Torus (gerader Meridian)
    melden(0.15, tr("Rundungen suchen"));
    const tor = torusSuchen(topo, stuecke, stueck, nb, toleranz, diagonale, (x) => melden(0.15 + 0.15 * x, tr("Rundungen suchen")));
    // die Torus-Suche kann Dreiecke aus Ebenen abspalten (neue Stücke): Nachbarschaft neu
    if (tor.mengen.length) nb = nachbarn(topo, stueck, stuecke.length);
    const belegt = new Int32Array(stuecke.length).fill(-1);
    tor.mengen.forEach((m) => m.forEach((s) => (belegt[s] = 0)));
    // Zylinder vor Kegeln: auf einen Zylinder passt kein Kegel genauer als er selbst; umgekehrt passt ein schmales
    // Kegelband (Fase) über einen Teil des Umfangs auch auf einen schrägen Zylinder – das fängt kegelband() ab
    melden(0.3, tr("Zylinder suchen"));
    const zyl = zylinderSuchen(topo, stuecke, nb, toleranz, diagonale, (x) => melden(0.3 + 0.35 * x, tr("Zylinder suchen")), belegt);
    zyl.mengen.forEach((m) => m.forEach((s) => (belegt[s] = 0)));
    melden(0.65, tr("Kegel suchen"));
    const keg = kegelSuchen(topo, stuecke, nb, toleranz, diagonale, belegt, (x) => melden(0.65 + 0.2 * x, tr("Kegel suchen")));
    dreh = { mengen: [...zyl.mengen, ...tor.mengen, ...keg.mengen], fits: [...zyl.fits, ...tor.fits, ...keg.fits] };
    if (o.streng) {
      const lose = dreh.fits.map((f) => f.max > STRENG * toleranz);
      if (lose.some(Boolean)) meldungen.push(tr`${lose.filter(Boolean).length} ungenaue Rundungen facettiert (Abweichung über ${STRENG * 100} % der Toleranz)`);
      dreh = { mengen: dreh.mengen.filter((_, i) => !lose[i]), fits: dreh.fits.filter((_, i) => !lose[i]) };
    }
  }
  melden(0.85, tr("Ränder prüfen"));
  const verworfen: Record<string, number> = {};
  let regionen: RegionIntern[] = [], region: Int32Array = new Int32Array(nT);
  if (dreh.mengen.length) {
    ({ regionen, region } = regionenBauen(topo, stuecke, stueck, dreh, nb));
    kappenAngleichen(topo, region, regionen, dreh, toleranz);
  }
  // Jede Runde: Regionen bauen, koaxiale Nachbarn auf eine gemeinsame Achse setzen, Ränder prüfen. Fällt eine
  // Drehfläche, prüft dieselbe Runde ihre Dreh-Nachbarn gleich mit (deren Kreisrand an ihr gilt dann nicht mehr) –
  // so kippt eine Kette gestapelter Kegel in einer Runde statt in einer je Glied
  for (let runde = 0; runde < 20; runde++) {
    ({ regionen, region } = regionenBauen(topo, stuecke, stueck, dreh, nb));
    const raus = new Map<number, string>(); // Region → Grund
    if (koaxialAngleichen(topo, region, regionen, dreh, toleranz).geaendert) ({ regionen, region } = regionenBauen(topo, stuecke, stueck, dreh, nb));
    const nbR = nachbarn(topo, region, regionen.length);
    const offen = regionen.map((_, r) => r).filter((r) => regionen[r].dreh && !raus.has(r));
    for (let i = 0; i < offen.length; i++) {
      const r = offen[i];
      if (raus.has(r)) continue;
      const grund = drehRandPruefen(topo, region, regionen, r, toleranz, (x) => raus.has(x));
      if (!grund) continue;
      raus.set(r, grund);
      for (const q of nbR[r].keys()) if (regionen[q].dreh && !raus.has(q)) offen.push(q); // nochmals prüfen
    }
    for (const [r, grund] of raus) {
      const rg = regionen[r];
      // gemeldet nur, was wie ein echter Zylinder/Kegel aussieht (mindestens ein Viertelkreis) – auf Freiformen passen
      // viele kleine Streifen zufällig
      if (winkelLuecke(topo, rg) < 1.5 * Math.PI) {
        const k = `${rg.art}|${grund}`;
        verworfen[k] = (verworfen[k] ?? 0) + 1;
      }
    }
    if (!raus.size) break;
    const nrRaus = new Set([...raus.keys()].map((r) => regionen[r].zylinderNr!));
    dreh = { mengen: dreh.mengen.filter((_, i) => !nrRaus.has(i)), fits: dreh.fits.filter((_, i) => !nrRaus.has(i)) };
  }
  melden(0.95, tr("Flächen ordnen"));
  // Facettierte Stücke, die nicht exakt eben sind (z. B. zwei Dreiecke einer gekrümmten Fläche), zerfallen in einzelne
  // Dreiecke mit eigener Ebene: sonst zöge das Einrasten ihre Ecken auf den Schnitt fast paralleler Ebenen
  const exakt = Math.max(1e-6, 20 * topo.rauschen);
  {
    const neu: RegionIntern[] = [];
    for (const rg of regionen) {
      if (rg.art !== "facettiert" || rg.dreiecke.length === 1) {
        neu.push(rg);
        continue;
      }
      let abw = 0;
      for (const t of rg.dreiecke) for (let k = 0; k < 3; k++) abw = Math.max(abw, Math.abs(dot(rg.ebene!.normale, punkt(P, T[3 * t + k])) - rg.ebene!.abstand));
      if (abw <= exakt) {
        neu.push({ ...rg, abweichung: abw });
        continue;
      }
      for (const t of rg.dreiecke) {
        const a = punkt(P, T[3 * t]);
        const n = topo.A[t] > 0 ? nrm(topo, t) : rg.ebene!.normale;
        neu.push({ art: "facettiert", dreiecke: [t], flaeche: topo.A[t], ebene: { normale: n, abstand: dot(n, a) }, weich: true, abweichung: 0, teil: rg.teil });
      }
    }
    regionen = neu;
    region = new Int32Array(nT);
    regionen.forEach((rg, r) => rg.dreiecke.forEach((t) => (region[t] = r)));
  }
  for (const [k, n] of Object.entries(verworfen)) {
    const [art, grund] = k.split("|");
    const name = art === "kegel" ? tr("Kegel") : art === "torus" ? tr("Torus") : tr("Zylinder");
    meldungen.push(tr`${n} ${name} ${n === 1 ? "bleibt" : "bleiben"} facettiert: ${grund}`);
  }

  // Anteile und Zahlen
  const flaeche: Record<RegionArt, number> = { eben: 0, zylinder: 0, kegel: 0, torus: 0, facettiert: 0 };
  const zahlen = { eben: 0, zylinder: 0, bohrungen: 0, kegel: 0, senkungen: 0, torus: 0, facettiert: 0, dreiecke: nT };
  let gesamt = 0;
  for (const rg of regionen) {
    flaeche[rg.art] += rg.flaeche;
    gesamt += rg.flaeche;
    zahlen[rg.art]++;
    if (rg.zylinder?.bohrung) zahlen.bohrungen++;
    if (rg.kegel?.bohrung) zahlen.senkungen++;
  }
  const anteile = { eben: flaeche.eben / gesamt, zylinder: flaeche.zylinder / gesamt, kegel: flaeche.kegel / gesamt, torus: flaeche.torus / gesamt, facettiert: flaeche.facettiert / gesamt };
  if (topo.teile > 1) meldungen.push(inGefuehrt() ? tr`Das STL-Teil besteht aus ${topo.teile} Schalen (Teile oder Hohlräume)` : WERKSTATT_TEXTE.schalen(topo.teile));
  melden(1, tr("Analyse fertig"));
  return { topo, region, regionen: regionen.map(({ zylinderNr: _, ...r }) => r), toleranz, nurEben: !!o.nurEben, meldungen, anteile, zahlen, volumen: netzVolumen(topo) };
}

type RegionIntern = Region & { zylinderNr?: number };

function regionenBauen(topo: Topologie, stuecke: Stueck[], stueck: Int32Array, dreh: DrehMengen, nb: Map<number, number>[]): { regionen: RegionIntern[]; region: Int32Array } {
  const { P, T, A } = topo;
  const nT = T.length / 3;
  const region = new Int32Array(nT).fill(-1);
  const regionen: RegionIntern[] = [];
  const stueckDreh = new Int32Array(stuecke.length).fill(-1);
  dreh.mengen.forEach((m, i) => m.forEach((s) => (stueckDreh[s] = i)));
  dreh.mengen.forEach((m, i) => {
    const g0 = dreh.fits[i].g;
    const dreiecke = m.flatMap((s) => stuecke[s].dreiecke);
    let fl = 0, innen = 0, abw = 0, rMin = Infinity, rMax = 0;
    for (const t of dreiecke) {
      fl += A[t];
      const c = mul(add(add(punkt(P, T[3 * t]), punkt(P, T[3 * t + 1])), punkt(P, T[3 * t + 2])), 1 / 3);
      const n = drehNormale(g0, c);
      if (n) innen += A[t] * dot(nrm(topo, t), n);
      // Abweichung: Ecken, Kantenmitten und Schwerpunkt gegen die Fläche (Sehnenfehler der Facetten)
      for (let k = 0; k < 3; k++) {
        const a = punkt(P, T[3 * t + k]), b = punkt(P, T[3 * t + ((k + 1) % 3)]);
        abw = Math.max(abw, Math.abs(drehAbstand(g0, a)), Math.abs(drehAbstand(g0, mul(add(a, b), 0.5))));
        const r = zylinderKoordinaten(g0, a).rho;
        rMin = Math.min(rMin, r);
        rMax = Math.max(rMax, r);
      }
      abw = Math.max(abw, Math.abs(drehAbstand(g0, c)));
    }
    const g: DrehG = { ...g0, bohrung: innen < 0 };
    const r = regionen.length;
    for (const t of dreiecke) region[t] = r;
    const basis = { dreiecke, flaeche: fl, dreh: g, weich: false, abweichung: abw, teil: topo.teil[dreiecke[0]], zylinderNr: i };
    if (g.form === "zylinder") regionen.push({ ...basis, art: "zylinder", zylinder: { punkt: g.punkt, achse: g.achse, radius: g.radius, bohrung: g.bohrung } });
    else if (g.form === "torus") regionen.push({ ...basis, art: "torus", torus: { mitte: g.punkt, achse: g.achse, radius: g.radius, rohr: g.rohr!, bohrung: g.bohrung } });
    else regionen.push({ ...basis, art: "kegel", kegel: { spitze: kegelSpitze(g), achse: g.achse, winkel: g.winkel, rMin, rMax, bohrung: g.bohrung } });
  });
  stuecke.forEach((s, i) => {
    if (stueckDreh[i] >= 0) return;
    const r = regionen.length;
    for (const t of s.dreiecke) region[t] = r;
    let abw = 0;
    for (const p of s.punkte) abw = Math.max(abw, Math.abs(dot(s.normale, punkt(P, p)) - s.abstand));
    regionen.push({ art: "eben", dreiecke: s.dreiecke, flaeche: s.flaeche, ebene: { normale: s.normale, abstand: s.abstand }, weich: s.dreiecke.length === 1, abweichung: abw, teil: topo.teil[s.dreiecke[0]] });
  });
  // eben oder facettiert: Anteil des Randes, der flach in ein anderes nicht-rundes Stück übergeht
  const nbR = nachbarn(topo, region, regionen.length);
  regionen.forEach((rg, r) => {
    if (rg.dreh) return;
    let rand = 0, glatt = 0;
    for (const [q, l] of nbR[r]) {
      rand += l;
      const o2 = regionen[q];
      if (!o2.dreh && dot(rg.ebene!.normale, o2.ebene!.normale) > GLATT) glatt += l;
    }
    if (glatt > 0.5 * rand) rg.art = "facettiert";
  });
  void nb;
  void stueck;
  return { regionen, region };
}

// Achse senkrecht auf die Kappe: grenzt eine Drehfläche an eine Ebene, die höchstens 1° schief zur Achse steht (Boden,
// Deckel), bekommt sie deren Normale als Achse – wenn ihre Punkte damit noch in der Toleranz liegen (sonst die nächst-
// kleinere Kappe, sonst bleibt sie). Dann liegt der Kreisrand exakt in der Ebene: kleine Kanten-Toleranzen statt
// Zehntelmillimetern an kurzen Bohrungen, und Kreisbögen, die sich an flachen Übergängen berühren, schneiden sich
// nicht mehr innerhalb der Toleranz (Rückfall bei großer Toleranz).
function kappenAngleichen(topo: Topologie, region: Int32Array, regionen: RegionIntern[], dreh: DrehMengen, toleranz: number) {
  const nbR = nachbarn(topo, region, regionen.length);
  regionen.forEach((rg, r) => {
    if (!rg.dreh) return;
    const g = rg.dreh;
    const kappen = [...nbR[r].keys()]
      .filter((q) => regionen[q].ebene && !regionen[q].weich && regionen[q].art === "eben" && Math.abs(dot(regionen[q].ebene!.normale, g.achse)) >= KAPPE)
      .sort((a, b) => regionen[b].flaeche - regionen[a].flaeche);
    if (!kappen.length) return;
    const pts = new Set<number>();
    for (const t of rg.dreiecke) for (let k = 0; k < 3; k++) pts.add(topo.T[3 * t + k]);
    const liste = [...pts];
    for (const q of kappen) {
      const n = regionen[q].ebene!.normale;
      if (len(cross(n, g.achse)) < 1e-12) return; // steht schon senkrecht
      const neu = mitFesterAchse(g, n, topo.P, liste);
      if (!neu || (neu.form === "kegel" && !(neu.winkel >= KEGEL_MIN && neu.winkel <= KEGEL_MAX))) continue;
      let fehler = 0;
      for (const i of liste) fehler = Math.max(fehler, Math.abs(drehAbstand(neu, punkt(topo.P, i))));
      if (fehler > toleranz) continue;
      const nr = rg.zylinderNr!;
      dreh.fits[nr] = { ...dreh.fits[nr], g: { ...neu, bohrung: g.bohrung }, max: fehler };
      return;
    }
  });
}

// Gleiche Achse (nach dem Angleichen exakt dieselbe Gerade)
function koaxialGleich(a: DrehG, b: DrehG): boolean {
  return len(cross(a.achse, b.achse)) <= 1e-12 && radialAbstand(b.punkt, a.punkt, a.achse) <= 1e-9 * (1 + len(a.punkt));
}

// Benachbarte Drehflächen mit fast gleicher Achse (unter 1°, nah beieinander) bekommen eine gemeinsame Achse; Radius
// bzw. Kegel-Gerade werden bei fester Achse neu ausgeglichen. Schreibt die angeglichenen Flächen in dreh.fits.
function koaxialAngleichen(topo: Topologie, region: Int32Array, regionen: RegionIntern[], dreh: DrehMengen, toleranz: number): { geaendert: boolean } {
  const nbR = nachbarn(topo, region, regionen.length);
  const eltern = new Map<number, number>();
  const wurzel = (r: number): number => {
    let x = r;
    while (eltern.has(x)) x = eltern.get(x)!;
    return x;
  };
  const fast = (a: DrehG, b: DrehG) => {
    if (len(cross(a.achse, b.achse)) > KOAXIAL) return false;
    const rmin = Math.max(Math.min(a.radius, b.radius), 0);
    const grenze = Math.max(10 * toleranz, 0.05 * rmin);
    return radialAbstand(b.punkt, a.punkt, a.achse) <= grenze && radialAbstand(a.punkt, b.punkt, b.achse) <= grenze;
  };
  regionen.forEach((rg, r) => {
    if (!rg.dreh) return;
    for (const q of nbR[r].keys()) {
      const o2 = regionen[q];
      if (q <= r || !o2.dreh || !fast(rg.dreh, o2.dreh)) continue;
      const a = wurzel(r), b = wurzel(q);
      if (a !== b) eltern.set(Math.max(a, b), Math.min(a, b));
    }
  });
  const gruppen = new Map<number, number[]>();
  regionen.forEach((rg, r) => {
    if (!rg.dreh) return;
    const w = wurzel(r);
    gruppen.set(w, [...(gruppen.get(w) ?? []), r]);
  });
  let geaendert = false;
  for (const g of gruppen.values()) {
    if (g.length < 2) continue;
    const erst = regionen[g[0]].dreh!;
    if (g.every((r) => koaxialGleich(erst, regionen[r].dreh!))) continue;
    // gemeinsame Achse: flächengewichtetes Mittel der Richtungen und der Achspunkte (quer zur neuen Richtung)
    let d: V3 = [0, 0, 0];
    for (const r of g) {
      const a = regionen[r].dreh!.achse;
      d = add(d, mul(a, regionen[r].flaeche * (dot(a, erst.achse) < 0 ? -1 : 1)));
    }
    d = norm(d);
    // Achspunkt: je Fläche der Punkt ihrer Achse, der dem gemeinsamen Bezugspunkt R am nächsten liegt (R = Mittel der
    // Achspunkte, nahe an den Flächen – so verschiebt ein kleiner Winkel weit vom Ursprung nichts), gemittelt
    let R: V3 = [0, 0, 0], w = 0;
    for (const r of g) {
      R = add(R, mul(regionen[r].dreh!.punkt, regionen[r].flaeche));
      w += regionen[r].flaeche;
    }
    R = mul(R, 1 / w);
    let p: V3 = [0, 0, 0];
    for (const r of g) {
      const { punkt: x, achse: a } = regionen[r].dreh!;
      p = add(p, mul(add(x, mul(a, dot(sub(R, x), a))), regionen[r].flaeche));
    }
    p = mul(p, 1 / w);
    // alle oder keiner: passt einer mit der gemeinsamen Achse nicht mehr in die Toleranz, behalten alle ihre eigene
    // (die Randprüfung entscheidet dann, ob ein Kreisrand zwischen ihnen nötig war)
    const neue: [number, DrehG, number][] = [];
    for (const r of g) {
      const rg = regionen[r];
      const pts = new Set<number>();
      for (const t of rg.dreiecke) for (let k = 0; k < 3; k++) pts.add(topo.T[3 * t + k]);
      const neu = radialNeu(rg.dreh!, d, p, topo.P, [...pts]);
      if (!neu || (neu.form === "kegel" && !(neu.winkel >= KEGEL_MIN && neu.winkel <= KEGEL_MAX))) break;
      let fehler = 0;
      for (const i of pts) fehler = Math.max(fehler, Math.abs(drehAbstand(neu, punkt(topo.P, i))));
      if (fehler > toleranz) break;
      neue.push([r, { ...neu, bohrung: rg.dreh!.bohrung }, fehler]);
    }
    if (neue.length < g.length) continue;
    for (const [r, neu, fehler] of neue) {
      const nr = regionen[r].zylinderNr!;
      dreh.fits[nr] = { ...dreh.fits[nr], g: neu, max: fehler };
    }
    geaendert = true;
  }
  return { geaendert };
}

// Kann die Drehfläche r exakt berandet werden? null = ja, sonst der Grund (für die Meldung). `gefallen(q)`: Region q
// ist in dieser Runde schon verworfen (ihr Kreisrand zählt nicht mehr)
function drehRandPruefen(topo: Topologie, region: Int32Array, regionen: Region[], r: number, toleranz: number, gefallen: (q: number) => boolean): string | null {
  const { P, T, zwilling } = topo;
  const z = regionen[r].dreh!;
  const schleifen = randSchleifen(topo, region, r, regionen[r].dreiecke);
  const hoehe = (p: V3) => dot(sub(p, z.punkt), z.achse);
  // Kreisrand: beide Enden auf derselben Höhe; Nachbar ist eine Ebene quer zur Achse (Kreis = Achse ∩ Ebene) oder
  // eine Drehfläche mit derselben Achse, deren Radius dort passt
  const kreis = (a: V3, b: V3, q: number): boolean => {
    if (Math.abs(hoehe(b) - hoehe(a)) > toleranz) return false;
    const n = regionen[q];
    if (n.dreh) {
      if (gefallen(q) || !koaxialGleich(z, n.dreh)) return false;
      const m = mul(add(a, b), 0.5);
      const h1 = hoehe(m), h2 = dot(sub(m, n.dreh.punkt), n.dreh.achse), rho = zylinderKoordinaten(z, m).rho;
      return Math.abs(drehRadius(z, h1, rho) - drehRadius(n.dreh, h2, rho)) <= 2 * toleranz;
    }
    const e = n.ebene;
    if (!e || Math.abs(dot(e.normale, z.achse)) < KAPPE) return false;
    // Kappe: beide Enden höchstens `toleranz` neben der Höhe des Kreises (Achse ∩ Ebene) – je Kante allein ließe eine
    // leicht geneigte Kappe bei feinem Netz durch, der eine Kreis passte dann nicht
    const h = (e.abstand - dot(e.normale, z.punkt)) / dot(e.normale, z.achse);
    return Math.abs(hoehe(a) - h) <= toleranz && Math.abs(hoehe(b) - h) <= toleranz;
  };
  let kreisSchleifen = 0;
  for (const s of schleifen) {
    let alleKreis = true;
    for (const h of s) {
      const a = punkt(P, T[h]), b = punkt(P, T[naechste(h)]);
      const ab = sub(b, a), l = len(ab);
      const q = region[dreieckVon(zwilling[h])];
      // Mantellinie: entlang der Mantellinie und quer dazu höchstens `toleranz` versetzt (ein Winkel allein ließe
      // lange Kanten schief zu)
      const g = drehMantel(z, mul(add(a, b), 0.5));
      const mantel = !!g && l > 0 && Math.abs(dot(ab, g)) >= MANTEL * l && len(sub(ab, mul(g, dot(ab, g)))) <= toleranz;
      const k = kreis(a, b, q);
      if (!k) alleKreis = false;
      if (!mantel && !k) {
        const n = regionen[q];
        if (n.dreh && !gefallen(q)) return koaxialGleich(z, n.dreh) ? tr("Radien passen am Übergang nicht") : tr("zwei Rundungen schneiden sich");
        // Flacher Knick über den Rand (≤ ZYL_KNICK): daneben liegt keine scharfe Kante, sondern eine Rundung (oder
        // flache Schräge), die nicht erkannt wurde – der Grund soll das sagen statt „Fase, Senkung …“ (grob vernetzte
        // Rundungen unter etwa 8 Reihen je Viertelkreis findet die Torus-Suche nicht)
        const ta = 3 * dreieckVon(h), tb = 3 * dreieckVon(zwilling[h]);
        const flach = topo.N[ta] * topo.N[tb] + topo.N[ta + 1] * topo.N[tb + 1] + topo.N[ta + 2] * topo.N[tb + 2] >= Math.cos(ZYL_KNICK);
        if (flach) return inGefuehrt() ? tr("Rundung daneben nicht erkannt (zu grob in Dreiecke zerlegt oder nicht kreisrund) – besser sind etwa 8 Dreiecksreihen je Viertelkreis") : WERKSTATT_TEXTE.grob;
        return z.form === "zylinder" ? tr("Rand nicht kreisförmig (Fase, Senkung oder schräger Anschnitt)") : tr("Rand nicht kreisförmig (schräger Anschnitt)");
      }
    }
    if (alleKreis) kreisSchleifen++;
  }
  // Ring (voller Umlauf) oder Teil? Entscheidet die Randtopologie, nicht die Winkellücke: ein Rand = Teilfläche
  // (auch 330° oder eine Welle mit flacher Abflachung), zwei reine Kreisränder = Ring
  // Torus nur als voller Ring (zwei Kreisränder): ein Teil hätte Meridian-Bögen als Rand
  if (z.form === "torus") return schleifen.length === 2 && kreisSchleifen === 2 ? null : tr("Rundung nur als voller Ring");
  if (schleifen.length === 1) return null;
  if (schleifen.length === 2 && kreisSchleifen === 2) return null;
  return winkelLuecke(topo, regionen[r]) < Math.PI / 4 ? tr("voller Umlauf ohne zwei Kreisränder (Querbohrung?)") : tr("Rand mit Loch (Querbohrung?)");
}

// Größte Lücke der Punktwinkel um die Achse (Bogenmaß): klein = voller Umlauf
export function winkelLuecke(topo: Topologie, rg: Region): number {
  const z = rg.dreh!;
  const e1 = senkrecht(z.achse), e2 = cross(z.achse, e1);
  const w: number[] = [];
  const pts = new Set<number>();
  for (const t of rg.dreiecke) for (let k = 0; k < 3; k++) pts.add(topo.T[3 * t + k]);
  for (const i of pts) {
    const y = sub(punkt(topo.P, i), z.punkt);
    w.push(Math.atan2(dot(y, e2), dot(y, e1)));
  }
  w.sort((a, b) => a - b);
  let gap = w[0] + 2 * Math.PI - w[w.length - 1];
  for (let i = 1; i < w.length; i++) gap = Math.max(gap, w[i] - w[i - 1]);
  return gap;
}
