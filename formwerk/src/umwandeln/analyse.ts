// STL → echter Körper (0.96, Plan „Ideen 1–10“ §12 „mesh.convert“): Analyse eines geschlossenen Netzes in Regionen.
// Rein (ohne Kern, ohne Oberfläche) – läuft im Netz-Worker (netz/logik.ts „umwandeln“) und in Node (Tests).
//
// Ablauf
// 1. Topologie: Halbkanten mit Zwilling, jede Kante genau zwei Dreiecke mit gegenläufiger Windung, jeder Punkt ein
//    einziger Fächer – sonst NetzFehler „nicht-manifold“ (mit Hinweis auf „Netz reparieren“). Grenze: maxDreiecke.
// 2. Ebene Flächenstücke durch Wachsen: Nachbar-Dreiecke mit Normalenwinkel ≤ EBEN_WINKEL (plus Rundungsrauschen der
//    Float32-Punkte) und allen Ecken höchstens `toleranz` von der laufend angepassten Ebene. Hauchdünne Dreiecke
//    (Höhe < 5 % der Toleranz) haben keine verlässliche Normale und gehen an den Nachbarn ihrer längsten Kante.
// 3. Zylinder (wenn nicht „nur eben“): Flächenstücke, die über flache Knicke (≤ ZYL_KNICK) zusammenhängen und deren
//    Normalen alle quer zu einer gemeinsamen Achse stehen (Achse = kleinster Eigenvektor von Σ A·n·nᵀ). Kreis per
//    Ausgleich (algebraisch, dann geometrisch samt Achsrichtung, Levenberg–Marquardt); Stücke, deren Ecken mehr als
//    `toleranz` vom Kreis abweichen (z. B. tangentiale Flanken), fallen nacheinander heraus.
//    Ein Zylinder bleibt nur, wenn ihn der Körper exakt berandet: jede Randkante achsparallel (Mantellinie) oder auf
//    einer Ebene quer zur Achse (Kreisbogen), ein Rand (Teilzylinder) oder zwei volle Kreise (Bohrung, Bolzen).
//    Sonst (Fase/Senkung als Kegel, schräger Anschnitt, Querbohrung) wird er wieder facettiert – mit Meldung.
// 4. Übrige Stücke: „eben“, wenn höchstens die Hälfte ihres Randes flach in andere facettierte Stücke übergeht,
//    sonst „facettiert“ (Facetten einer gekrümmten Fläche). Die Geometrie ist in beiden Fällen dieselbe Ebene.
//
// Ideen nach SolidCraft `convert_prismatic_mesh` (crates/kernel/src/mesh_convert.rs, MIT OR Apache-2.0, siehe NOTICE):
// geschlossen + gleichsinnig als Vorbedingung, Dreiecks-Grenze mit klarer Meldung, Toleranz-Bereich, Zylinder nur,
// wo sie „zertifiziert“ in der Toleranz liegen, sonst nichts Stilles. SolidCraft wandelt nur Prismen (ein Profil,
// gerade hochgezogen); hier bleibt alles Unerkannte facettiert.

import { NetzFehler, type NetzDaten } from "../netz/typen.ts";

export type V3 = [number, number, number];
export type RegionArt = "eben" | "zylinder" | "facettiert";

// Startwerte und Grenzen (Felder des Befehls)
export const UMWANDELN_START = { toleranz: 0.01, maxDreiecke: 50_000 } as const;
export const TOLERANZ_MIN = 1e-4;
export const TOLERANZ_MAX = 0.5;
export const DREIECKE_MAX = 200_000; // harte Grenze (Speicher, BREP-Text, BRepCheck)

const GRAD = Math.PI / 180;
const EBEN_WINKEL = 1 * GRAD; // Normalenwinkel beim Wachsen einer Ebene
const ZYL_KNICK = 30 * GRAD; // größter Knick zwischen zwei Facetten eines Zylinders (≥ 12 Facetten je Umlauf)
const ZYL_KNICK_MIN = 0.05 * GRAD;
const ZYL_QUER = Math.sin(6 * GRAD); // |n·Achse| der Facetten beim Sammeln
const ZYL_QUER_FEST = Math.sin(10 * GRAD); // … nach dem Ausgleich (jede Facette)
const SEHNE = 5; // Sehnenfehler der Facetten (Kantenmitten, Schwerpunkte) höchstens SEHNE × Toleranz
const KAPPE = Math.cos(1 * GRAD); // Kappen-Ebene: Normale höchstens 1° neben der Achse
const MANTEL = Math.cos(2 * GRAD); // Randkante als Mantellinie: höchstens 2° neben der Achse
const GLATT = Math.cos(20 * GRAD); // „flacher Übergang“ für die Einordnung eben/facettiert

export interface UmwandelnOptionen {
  toleranz?: number; // mm: höchste Abweichung der Netzpunkte von einer erkannten Fläche
  nurEben?: boolean; // keine Zylinder suchen
  maxDreiecke?: number;
}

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

export interface Region {
  art: RegionArt;
  dreiecke: number[];
  flaeche: number;
  ebene?: EbeneG; // eben und facettiert
  zylinder?: ZylinderG;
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
  meldungen: string[]; // z. B. „2 Zylinder facettiert: Rand nicht kreisförmig (Fase/Senkung?)“
  anteile: Record<RegionArt, number>; // Flächenanteile 0…1
  zahlen: { eben: number; zylinder: number; bohrungen: number; facettiert: number; dreiecke: number };
  volumen: number; // Netzvolumen (vorzeichenbehaftet, Summe)
}

// ── Vektoren ────────────────────────────────────────────────────────────────────────────────────────────────
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
// Einheitsvektor senkrecht zu n
export function senkrecht(n: V3): V3 {
  const a: V3 = Math.abs(n[0]) < 0.6 ? [1, 0, 0] : Math.abs(n[1]) < 0.6 ? [0, 1, 0] : [0, 0, 1];
  return norm(cross(n, a));
}
export const punkt = (P: Float64Array, i: number): V3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];

// Eigenwerte/-vektoren einer symmetrischen 3×3-Matrix (Jacobi), aufsteigend sortiert
export function eigen3(m: number[]): { werte: number[]; vektoren: V3[] } {
  const a = [[m[0], m[1], m[2]], [m[1], m[4], m[5]], [m[2], m[5], m[8]]];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 50; it++) {
    let p = 0, q = 1;
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) if (Math.abs(a[i][j]) > Math.abs(a[p][q])) (p = i), (q = j);
    if (Math.abs(a[p][q]) < 1e-300) break;
    const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
    const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
    const c = 1 / Math.sqrt(t * t + 1), s = t * c;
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
  const idx = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return { werte: idx.map((i) => a[i][i]), vektoren: idx.map((i) => norm([v[0][i], v[1][i], v[2][i]])) };
}

// ── 1. Topologie ────────────────────────────────────────────────────────────────────────────────────────────
export function topologie(netz: NetzDaten, maxDreiecke: number = UMWANDELN_START.maxDreiecke): Topologie {
  const nT = netz.indizes.length / 3, nP = netz.positionen.length / 3;
  if (!Number.isInteger(nT) || !Number.isInteger(nP) || nT === 0) throw new NetzFehler("leer", "Das Netz hat keine Dreiecke", { reparierbar: false });
  // NaN (z. B. aus einem Skript) machte jeden Vergleich falsch und höbe die Grenze auf
  if (typeof maxDreiecke !== "number" || Number.isNaN(maxDreiecke))
    throw new NetzFehler("ungueltig", `Grenze Dreiecke ${String(maxDreiecke)} geht nicht (1 … ${DREIECKE_MAX.toLocaleString("de-DE")})`, { reparierbar: false });
  const grenze = Math.min(DREIECKE_MAX, Math.max(1, Math.floor(maxDreiecke)));
  if (nT > grenze)
    throw new NetzFehler(
      "zu-gross",
      `Das Netz hat ${nT.toLocaleString("de-DE")} Dreiecke – die Umwandlung nimmt höchstens ${grenze.toLocaleString("de-DE")} (Startwert ${UMWANDELN_START.maxDreiecke.toLocaleString("de-DE")}, bis ${DREIECKE_MAX.toLocaleString("de-DE")} einstellbar); vorher vereinfachen oder zerlegen`,
      { reparierbar: false },
    );
  const P = Float64Array.from(netz.positionen), T = netz.indizes;
  for (let i = 0; i < T.length; i++) if (T[i] >= nP) throw new NetzFehler("ungueltig", "Ein Dreieck zeigt auf einen fehlenden Punkt", { reparierbar: true });
  let gross = 0;
  for (let i = 0; i < P.length; i++) {
    if (!Number.isFinite(P[i])) throw new NetzFehler("ungueltig", "Das Netz hat Punkte ohne endliche Koordinaten", { reparierbar: true });
    gross = Math.max(gross, Math.abs(P[i]));
  }
  const zwilling = new Int32Array(3 * nT).fill(-1);
  const kanten = new Map<number, number>();
  let doppelt = 0;
  for (let h = 0; h < 3 * nT; h++) {
    const t = (h / 3) | 0, k = h % 3;
    const a = T[h], b = T[3 * t + ((k + 1) % 3)];
    if (a === b) throw new NetzFehler("nicht-manifold", "Das Netz hat entartete Dreiecke (doppelter Punkt) – erst „Netz reparieren“", { reparierbar: true });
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
    const teile = [offen && `${offen.toLocaleString("de-DE")} offene Kanten`, doppelt && `${doppelt.toLocaleString("de-DE")} mehrfache/gleichsinnige Kanten`].filter(Boolean).join(", ");
    throw new NetzFehler("nicht-manifold", `Das Netz ist nicht geschlossen (${teile}) – erst „Netz reparieren“, dann umwandeln`, { reparierbar: true });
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
      throw new NetzFehler("nicht-manifold", "Das Netz berührt sich in einem Punkt (mehrere Fächer an einer Ecke) – erst „Netz reparieren“ oder die Teile trennen", { reparierbar: true });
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

function stueckeWachsen(topo: Topologie, toleranz: number): { stueck: Int32Array; stuecke: Stueck[] } {
  const { P, T, A, H, zwilling } = topo;
  const nT = T.length / 3;
  const stueck = new Int32Array(nT).fill(-1);
  // hauchdünn: Höhe unter 5 % der Toleranz (Normale unzuverlässig)
  const flach = (t: number) => H[t] < Math.max(0.05 * toleranz, 50 * topo.rauschen) || A[t] === 0;
  const reihe = [...Array(nT).keys()].filter((t) => !flach(t)).sort((a, b) => A[b] - A[a]);
  const stuecke: Stueck[] = [];
  for (const s of reihe) {
    if (stueck[s] >= 0) continue;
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
        if (stueck[u] >= 0 || flach(u)) continue;
        const nu = nrm(topo, u);
        const rausch = Math.atan(topo.rauschen * 4 / Math.max(H[u], 1e-30));
        if (dot(nu, n) < Math.cos(EBEN_WINKEL + rausch)) continue;
        let ok = true;
        for (let j = 0; j < 3 && ok; j++) if (Math.abs(dot(n, punkt(P, T[3 * u + j])) - d) > toleranz) ok = false;
        if (!ok) continue;
        stueck[u] = id;
        dreiecke.push(u);
        as += A[u];
      }
    }
    const e = ebeneAusDreiecken(topo, dreiecke);
    stuecke.push({ dreiecke, flaeche: as, normale: e.normale, abstand: e.abstand, punkte: e.punkte });
  }
  // Hauchdünne Dreiecke: an das Stück über ihrer längsten Kante – nur dort liegt die Spitze sicher nah (höchstens die
  // Höhe) an dessen Fläche. Ist dieser Nachbar selbst noch frei, in der nächsten Runde; am Ende über irgendeine Kante.
  for (let runde = 0; runde < 40; runde++) {
    let offen = 0, dazu = 0;
    for (let t = 0; t < nT; t++) {
      if (stueck[t] >= 0) continue;
      let best = -1, bestL = -1;
      for (let k = 0; k < 3; k++) {
        const l = len(sub(punkt(P, T[3 * t + k]), punkt(P, T[3 * t + ((k + 1) % 3)])));
        if (l > bestL) (bestL = l), (best = dreieckVon(zwilling[3 * t + k]));
      }
      const ziel = stueck[best] >= 0 ? best : runde >= 30 ? [0, 1, 2].map((k) => dreieckVon(zwilling[3 * t + k])).find((u) => stueck[u] >= 0) ?? -1 : -1;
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
        if (sb.punkte.some((p) => Math.abs(dot(sa.normale, punkt(topo.P, p)) - sa.abstand) > toleranz)) continue;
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

// ── 3. Zylinder ─────────────────────────────────────────────────────────────────────────────────────────────
interface KreisFit {
  punkt: V3;
  achse: V3;
  radius: number;
  fehler: Map<number, number>; // je Stück größte |Abstand − r|
  max: number;
}

function kreisAusgleich(topo: Topologie, stuecke: Stueck[], menge: number[], achse0: V3, nurAlgebraisch = false): KreisFit | null {
  const { P } = topo;
  const pts = new Set<number>();
  for (const s of menge) for (const i of stuecke[s].punkte) pts.add(i);
  const ids = [...pts];
  if (ids.length < 4) return null;
  let o: V3 = [0, 0, 0];
  for (const i of ids) o = add(o, punkt(P, i));
  o = mul(o, 1 / ids.length);
  const X = ids.map((i) => sub(punkt(P, i), o));
  let d = achse0;
  let e1 = senkrecht(d), e2 = cross(d, e1);
  // algebraisch (Kåsa) in der Ebene quer zur Achse
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0], b = [0, 0, 0];
  for (const x of X) {
    const u = dot(x, e1), v = dot(x, e2), w = u * u + v * v;
    const r = [u, v, 1];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) M[3 * i + j] += r[i] * r[j];
      b[i] -= r[i] * w;
    }
  }
  const s = loese3(M, b);
  if (!s) return null;
  let cu = -s[0] / 2, cv = -s[1] / 2;
  let r = Math.sqrt(Math.max(0, cu * cu + cv * cv - s[2]));
  if (!(r > 0) || !Number.isFinite(r)) return null;
  // geometrisch: (cu, cv, r, α, β) mit Achse norm(d + α e1 + β e2), Levenberg–Marquardt mit Zahlenableitung
  const rest = (q: number[], aus: number[]) => {
    const dd = norm(add(d, add(mul(e1, q[3]), mul(e2, q[4]))));
    const c = add(mul(e1, q[0]), mul(e2, q[1]));
    for (let i = 0; i < X.length; i++) {
      const y = sub(X[i], c);
      const t = dot(y, dd);
      aus[i] = len(sub(y, mul(dd, t))) - q[2];
    }
  };
  let q = [cu, cv, r, 0, 0];
  const f = new Array<number>(X.length), g = new Array<number>(X.length);
  if (nurAlgebraisch) return fehlerJeStueck(topo, stuecke, menge, add(o, add(mul(e1, cu), mul(e2, cv))), d, r);
  rest(q, f);
  let ss = f.reduce((a, x) => a + x * x, 0), lambda = 1e-3;
  for (let it = 0; it < 30; it++) {
    const J: number[][] = [];
    for (let p = 0; p < 5; p++) {
      const h = p < 3 ? Math.max(1e-7, Math.abs(q[p]) * 1e-7) : 1e-7;
      const q2 = [...q];
      q2[p] += h;
      rest(q2, g);
      J.push(g.map((x, i) => (x - f[i]) / h));
    }
    const JtJ = Array.from({ length: 5 }, (_, i) => Array.from({ length: 5 }, (_, j) => J[i].reduce((a, x, k) => a + x * J[j][k], 0)));
    const Jtf = J.map((row) => row.reduce((a, x, k) => a + x * f[k], 0));
    let besser = false;
    for (let versuch = 0; versuch < 8; versuch++) {
      const A2 = JtJ.map((row, i) => row.map((x, j) => x + (i === j ? lambda * (JtJ[i][i] + 1e-12) : 0)));
      const dq = loeseN(A2, Jtf.map((x) => -x));
      if (!dq) break;
      const q2 = q.map((x, i) => x + dq[i]);
      rest(q2, g);
      const ss2 = g.reduce((a, x) => a + x * x, 0);
      if (ss2 < ss) {
        q = q2;
        for (let i = 0; i < f.length; i++) f[i] = g[i];
        const fertig = ss - ss2 < 1e-14 * (1 + ss);
        ss = ss2;
        lambda = Math.max(1e-12, lambda / 10);
        besser = true;
        if (fertig) it = 99;
        break;
      }
      lambda *= 10;
    }
    if (!besser) break;
  }
  d = norm(add(d, add(mul(e1, q[3]), mul(e2, q[4]))));
  e1 = senkrecht(d);
  const c = add(o, add(mul(senkrecht(achse0), q[0]), mul(cross(achse0, senkrecht(achse0)), q[1])));
  r = q[2];
  if (!(r > 0)) return null;
  return fehlerJeStueck(topo, stuecke, menge, c, d, r);
}

function fehlerJeStueck(topo: Topologie, stuecke: Stueck[], menge: number[], c: V3, d: V3, r: number): KreisFit {
  const fehler = new Map<number, number>();
  let max = 0;
  for (const st of menge) {
    let m = 0;
    for (const i of stuecke[st].punkte) m = Math.max(m, Math.abs(radialAbstand(punkt(topo.P, i), c, d) - r));
    fehler.set(st, m);
    max = Math.max(max, m);
  }
  return { punkt: c, achse: d, radius: r, fehler, max };
}

export function radialAbstand(p: V3, c: V3, d: V3): number {
  const y = sub(p, c);
  return len(sub(y, mul(d, dot(y, d))));
}

function loese3(M: number[], b: number[]): number[] | null {
  return loeseN([M.slice(0, 3), M.slice(3, 6), M.slice(6, 9)], b);
}
function loeseN(A: number[][], b: number[]): number[] | null {
  const n = b.length, a = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(a[j][i]) > Math.abs(a[p][i])) p = j;
    if (Math.abs(a[p][i]) < 1e-300) return null;
    [a[i], a[p]] = [a[p], a[i]];
    for (let j = i + 1; j < n; j++) {
      const f = a[j][i] / a[i][i];
      for (let k = i; k <= n; k++) a[j][k] -= f * a[i][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = a[i][n];
    for (let k = i + 1; k < n; k++) s -= a[i][k] * x[k];
    x[i] = s / a[i][i];
  }
  return x.every(Number.isFinite) ? x : null;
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

function zylinderSuchen(topo: Topologie, stuecke: Stueck[], nb: Map<number, number>[], toleranz: number, diagonale: number): { mengen: number[][]; fits: KreisFit[] } {
  const imZyl = new Int32Array(stuecke.length).fill(-1);
  const versucht = new Uint8Array(stuecke.length);
  const mengen: number[][] = [], fits: KreisFit[] = [];
  const knick = (a: number, b: number) => Math.acos(Math.max(-1, Math.min(1, dot(stuecke[a].normale, stuecke[b].normale))));
  const reihe = [...stuecke.keys()].sort((a, b) => stuecke[a].flaeche - stuecke[b].flaeche);
  for (const p of reihe) {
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
      let aktuell = [...menge];
      let fit: KreisFit | null = null;
      for (let runde = 0; runde < 12; runde++) {
        if (aktuell.length < 3) break;
        const achse0 = achseAusNormalen(topo, stuecke, aktuell);
        const achse = dot(achse0, d0) < 0 ? mul(achse0, -1) : achse0;
        fit = kreisAusgleich(topo, stuecke, aktuell, achse);
        if (!fit) break;
        const f0 = fit;
        if (fit.max <= toleranz) {
          // Ecken auf dem Kreis, Kantenmitten weit innen: eine Ebene, deren Ecken zufällig auf dem Kreis liegen (flache
          // Abflachung einer Welle, Fase) – heraus damit, sonst scheiterte unten der ganze Zylinder am Sehnenfehler
          const sehnig = new Set(aktuell.filter((s) => sehnenFehler(topo, stuecke, [s], f0) > SEHNE * toleranz));
          if (!sehnig.size || sehnig.size === aktuell.length) break;
          aktuell = groessteKomponente(aktuell.filter((s) => !sehnig.has(s)), nb);
          fit = null;
          continue;
        }
        const grenze = Math.max(2 * toleranz, 0.5 * fit.max);
        const raus = new Set(aktuell.filter((s) => f0.fehler.get(s)! >= grenze));
        aktuell = groessteKomponente(aktuell.filter((s) => !raus.has(s)), nb);
        fit = null;
      }
      if (!fit || fit.max > toleranz || aktuell.length < 3) continue;
      if (fit.radius < 5 * toleranz || fit.radius > 100 * diagonale) continue;
      // mindestens ein Achtelkreis: kleine Streifen passen auf Kegeln und Freiformen zufällig auf einen Zylinder
      if (abdeckung(topo, stuecke, aktuell, fit) < Math.PI / 4) continue;
      // Ecken auf dem Kreis reicht nicht: lange, fast ebene Facetten liegen sonst auf einem Riesenzylinder
      if (sehnenFehler(topo, stuecke, aktuell, fit) > SEHNE * toleranz) continue;
      // jede Facette quer zur Achse, gesamter Knick der Menge mindestens zwei Facetten
      let quer = true;
      for (const s of aktuell) for (const t of stuecke[s].dreiecke) if (topo.A[t] > 0 && topo.H[t] > 0.05 * toleranz && Math.abs(dot(nrm(topo, t), fit.achse)) > ZYL_QUER_FEST) quer = false;
      if (!quer) continue;
      const id = mengen.length;
      for (const s of aktuell) imZyl[s] = id;
      mengen.push(aktuell);
      fits.push(fit);
      break;
    }
  }
  return { mengen, fits };
}

// Winkel, den die Punkte um die Achse überdecken (2π minus größte Lücke)
function abdeckung(topo: Topologie, stuecke: Stueck[], menge: number[], fit: KreisFit): number {
  const e1 = senkrecht(fit.achse), e2 = cross(fit.achse, e1);
  const w: number[] = [];
  for (const s of menge)
    for (const i of stuecke[s].punkte) {
      const y = sub(punkt(topo.P, i), fit.punkt);
      w.push(Math.atan2(dot(y, e2), dot(y, e1)));
    }
  w.sort((a, b) => a - b);
  let gap = w[0] + 2 * Math.PI - w[w.length - 1];
  for (let i = 1; i < w.length; i++) gap = Math.max(gap, w[i] - w[i - 1]);
  return 2 * Math.PI - gap;
}

function sehnenFehler(topo: Topologie, stuecke: Stueck[], menge: number[], fit: KreisFit): number {
  const { P, T } = topo;
  let m = 0;
  for (const s of menge)
    for (const t of stuecke[s].dreiecke) {
      const a = punkt(P, T[3 * t]), b = punkt(P, T[3 * t + 1]), c = punkt(P, T[3 * t + 2]);
      for (const x of [mul(add(a, b), 0.5), mul(add(b, c), 0.5), mul(add(c, a), 0.5), mul(add(add(a, b), c), 1 / 3)])
        m = Math.max(m, Math.abs(radialAbstand(x, fit.punkt, fit.achse) - fit.radius));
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
export function netzAnalysieren(netz: NetzDaten, o: UmwandelnOptionen = {}): UmwandelnAnalyse {
  const toleranz = o.toleranz ?? UMWANDELN_START.toleranz;
  if (!(Number.isFinite(toleranz) && toleranz >= TOLERANZ_MIN && toleranz <= TOLERANZ_MAX))
    throw new NetzFehler("ungueltig", `Toleranz ${toleranz} mm geht nicht (${TOLERANZ_MIN} … ${TOLERANZ_MAX})`, { reparierbar: false });
  const topo = topologie(netz, o.maxDreiecke ?? UMWANDELN_START.maxDreiecke);
  const { P, T } = topo;
  const nT = T.length / 3;
  let min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], P[i + a])), (max[a] = Math.max(max[a], P[i + a]));
  const diagonale = len(sub(max, min));
  const gewachsen = stueckeWachsen(topo, toleranz);
  const { stueck, stuecke } = ebenenVereinen(topo, gewachsen.stueck, gewachsen.stuecke, toleranz);
  const nb = nachbarn(topo, stueck, stuecke.length);
  const meldungen: string[] = [];

  // Zylinder suchen und gegen den Rand prüfen (Rückfall wiederholt, bis nichts mehr fällt)
  let zyl = o.nurEben ? { mengen: [] as number[][], fits: [] as KreisFit[] } : zylinderSuchen(topo, stuecke, nb, toleranz, diagonale);
  const verworfen: Record<string, number> = {};
  let regionen: RegionIntern[] = [], region: Int32Array = new Int32Array(nT);
  for (let runde = 0; runde < 50; runde++) {
    ({ regionen, region } = regionenBauen(topo, stuecke, stueck, zyl, nb));
    const raus = new Set<number>();
    regionen.forEach((rg, r) => {
      if (rg.art !== "zylinder") return;
      const grund = zylinderRandPruefen(topo, region, regionen, r, toleranz);
      if (grund) {
        raus.add(rg.zylinderNr!);
        // gemeldet nur, was wie ein echter Zylinder aussieht (mindestens ein Viertelkreis) – auf Freiformen passen
        // viele kleine Streifen zufällig auf einen Zylinder
        if (winkelLuecke(topo, rg) < 1.5 * Math.PI) verworfen[grund] = (verworfen[grund] ?? 0) + 1;
      }
    });
    if (!raus.size) break;
    zyl = { mengen: zyl.mengen.filter((_, i) => !raus.has(i)), fits: zyl.fits.filter((_, i) => !raus.has(i)) };
  }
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
  for (const [grund, n] of Object.entries(verworfen)) meldungen.push(`${n} ${n === 1 ? "Zylinder bleibt" : "Zylinder bleiben"} facettiert: ${grund}`);

  // Anteile und Zahlen
  const flaeche: Record<RegionArt, number> = { eben: 0, zylinder: 0, facettiert: 0 };
  const zahlen = { eben: 0, zylinder: 0, bohrungen: 0, facettiert: 0, dreiecke: nT };
  let gesamt = 0;
  for (const rg of regionen) {
    flaeche[rg.art] += rg.flaeche;
    gesamt += rg.flaeche;
    zahlen[rg.art]++;
    if (rg.zylinder?.bohrung) zahlen.bohrungen++;
  }
  const anteile = { eben: flaeche.eben / gesamt, zylinder: flaeche.zylinder / gesamt, facettiert: flaeche.facettiert / gesamt };
  if (topo.teile > 1) meldungen.push(`Das Netz besteht aus ${topo.teile} Schalen (Teile oder Hohlräume)`);
  return { topo, region, regionen: regionen.map(({ zylinderNr: _, ...r }) => r), toleranz, nurEben: !!o.nurEben, meldungen, anteile, zahlen, volumen: netzVolumen(topo) };
}

type RegionIntern = Region & { zylinderNr?: number };

function regionenBauen(topo: Topologie, stuecke: Stueck[], stueck: Int32Array, zyl: { mengen: number[][]; fits: KreisFit[] }, nb: Map<number, number>[]): { regionen: RegionIntern[]; region: Int32Array } {
  const { P, T, A } = topo;
  const nT = T.length / 3;
  const region = new Int32Array(nT).fill(-1);
  const regionen: RegionIntern[] = [];
  const stueckZyl = new Int32Array(stuecke.length).fill(-1);
  zyl.mengen.forEach((m, i) => m.forEach((s) => (stueckZyl[s] = i)));
  zyl.mengen.forEach((m, i) => {
    const f = zyl.fits[i];
    const dreiecke = m.flatMap((s) => stuecke[s].dreiecke);
    let fl = 0, innen = 0, abw = 0;
    for (const t of dreiecke) {
      fl += A[t];
      const c = mul(add(add(punkt(P, T[3 * t]), punkt(P, T[3 * t + 1])), punkt(P, T[3 * t + 2])), 1 / 3);
      const y = sub(c, f.punkt);
      const radial = sub(y, mul(f.achse, dot(y, f.achse)));
      innen += A[t] * dot(nrm(topo, t), radial);
      // Abweichung: Ecken, Kantenmitten und Schwerpunkt gegen den Zylinder (Sehnenfehler der Facetten)
      for (let k = 0; k < 3; k++) {
        const a = punkt(P, T[3 * t + k]), b = punkt(P, T[3 * t + ((k + 1) % 3)]);
        abw = Math.max(abw, Math.abs(radialAbstand(a, f.punkt, f.achse) - f.radius), Math.abs(radialAbstand(mul(add(a, b), 0.5), f.punkt, f.achse) - f.radius));
      }
      abw = Math.max(abw, Math.abs(radialAbstand(c, f.punkt, f.achse) - f.radius));
    }
    const r = regionen.length;
    for (const t of dreiecke) region[t] = r;
    regionen.push({ art: "zylinder", dreiecke, flaeche: fl, zylinder: { punkt: f.punkt, achse: f.achse, radius: f.radius, bohrung: innen < 0 }, weich: false, abweichung: abw, teil: topo.teil[dreiecke[0]], zylinderNr: i });
  });
  stuecke.forEach((s, i) => {
    if (stueckZyl[i] >= 0) return;
    const r = regionen.length;
    for (const t of s.dreiecke) region[t] = r;
    let abw = 0;
    for (const p of s.punkte) abw = Math.max(abw, Math.abs(dot(s.normale, punkt(P, p)) - s.abstand));
    regionen.push({ art: "eben", dreiecke: s.dreiecke, flaeche: s.flaeche, ebene: { normale: s.normale, abstand: s.abstand }, weich: s.dreiecke.length === 1, abweichung: abw, teil: topo.teil[s.dreiecke[0]] });
  });
  // eben oder facettiert: Anteil des Randes, der flach in ein anderes nicht-zylindrisches Stück übergeht
  const nbR = nachbarn(topo, region, regionen.length);
  regionen.forEach((rg, r) => {
    if (rg.art === "zylinder") return;
    let rand = 0, glatt = 0;
    for (const [q, l] of nbR[r]) {
      rand += l;
      const o2 = regionen[q];
      if (o2.art !== "zylinder" && dot(rg.ebene!.normale, o2.ebene!.normale) > GLATT) glatt += l;
    }
    if (glatt > 0.5 * rand) rg.art = "facettiert";
  });
  void nb;
  void stueck;
  return { regionen, region };
}

// Kann der Zylinder r exakt berandet werden? null = ja, sonst der Grund (für die Meldung)
function zylinderRandPruefen(topo: Topologie, region: Int32Array, regionen: Region[], r: number, toleranz: number): string | null {
  const { P, T, zwilling } = topo;
  const z = regionen[r].zylinder!;
  const schleifen = randSchleifen(topo, region, r, regionen[r].dreiecke);
  const aufKreisHoehe = (a: V3, b: V3, e: EbeneG) => {
    const h = (e.abstand - dot(e.normale, z.punkt)) / dot(e.normale, z.achse);
    return Math.abs(dot(sub(a, z.punkt), z.achse) - h) <= toleranz && Math.abs(dot(sub(b, z.punkt), z.achse) - h) <= toleranz;
  };
  let kappenSchleifen = 0;
  for (const s of schleifen) {
    let alleKappe = true;
    for (const h of s) {
      const a = punkt(P, T[h]), b = punkt(P, T[naechste(h)]);
      const ab = sub(b, a), l = len(ab);
      const nachbar = regionen[region[dreieckVon(zwilling[h])]];
      // Mantellinie: quer zur Achse höchstens `toleranz` versetzt (ein Winkel allein ließe lange Kanten schief zu)
      const mantel = l > 0 && Math.abs(dot(ab, z.achse)) >= MANTEL * l && len(sub(ab, mul(z.achse, dot(ab, z.achse)))) <= toleranz;
      // Kappe: Ebene quer zur Achse und beide Enden höchstens `toleranz` neben der Höhe des Kreises (Achse ∩ Ebene) –
      // je Kante allein ließe eine leicht geneigte Kappe bei feinem Netz durch, der eine Kreis passte dann nicht
      const kappe = !!nachbar.ebene && Math.abs(dot(nachbar.ebene.normale, z.achse)) >= KAPPE && Math.abs(dot(ab, z.achse)) <= toleranz && aufKreisHoehe(a, b, nachbar.ebene);
      if (!kappe) alleKappe = false;
      if (!mantel && !kappe) return nachbar.art === "zylinder" ? "zwei Rundungen schneiden sich" : "Rand nicht kreisförmig (Fase, Senkung oder schräger Anschnitt)";
    }
    if (alleKappe) kappenSchleifen++;
  }
  // Ring (voller Umlauf) oder Teilzylinder? Entscheidet die Randtopologie, nicht die Winkellücke: ein Rand = Teilzylinder
  // (auch 330° oder eine Welle mit flacher Abflachung), zwei reine Kreisränder = Ring
  if (schleifen.length === 1) return null;
  if (schleifen.length === 2 && kappenSchleifen === 2) return null;
  return winkelLuecke(topo, regionen[r]) < Math.PI / 4 ? "voller Umlauf ohne zwei Kreisränder (Querbohrung?)" : "Rand mit Loch (Querbohrung?)";
}

// Größte Lücke der Punktwinkel um die Achse (Bogenmaß): klein = voller Umlauf
export function winkelLuecke(topo: Topologie, rg: Region): number {
  const z = rg.zylinder!;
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
