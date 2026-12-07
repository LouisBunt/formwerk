// Skelett-Umrechnung (Rüstung aus dem Spiel → deine Körpermaße) per Linear Blend Skinning. Reine Funktionen, ohne
// Abhängigkeiten. Übernommen aus dem geprüften Entwurf (Cosplay-Plan, Abschnitt 1).
//
// Konventionen: 4×4-Matrizen spaltenweise (Länge 16), Punkte werden als M · [x, y, z, 1] umgerechnet. Die Matrizen
// bilden die Ruhepose der Quelle direkt auf die Ruhepose des Ziels ab (keine inverse Bindematrix nötig).
// Ein Knochen ist ein Stück von `kopf` (Gelenk) nach `ende` mit Querschnitt `breite` × `tiefe`; „breite“ liegt entlang
// der Welt-X-Richtung senkrecht zur Knochenachse (Ersatz Welt-Z, falls die Achse ∥ X), „tiefe“ entlang Achse × Breite.
// „oben“ (Körperhöhe für die Heldenhaftigkeit): in Formwerk Z (Achse 2), im Entwurf und in Y-oben-Dateien Y (Achse 1).
//
// Heldenhaftigkeit h:
//   0 – volles Umrechnen: Länge, Breite, Tiefe, Richtung und Lage des Zielknochens;
//   1 – Proportionen der Quelle, nur gleichmäßig auf die Körperhöhe des Ziels skaliert, am Zielgelenk verankert und zur
//       Zielrichtung gedreht;
//   dazwischen: lineare Mischung beider Matrizen (Endpunkte exakt; in der Mitte kann es leicht scheren).

export type Vek = readonly [number, number, number];
export type Mat = number[]; // 16 Werte, spaltenweise

export interface UmrechnungsKnochen {
  kopf: Vek;
  ende: Vek;
  breite: number;
  tiefe: number;
  eltern?: string | null;
}
export type UmrechnungsSkelett = Readonly<Record<string, UmrechnungsKnochen>>;
export type Zuordnung = Readonly<Record<string, string>> | ReadonlyMap<string, string>;
export interface Gewicht {
  knochen: string;
  gewicht: number;
}
export interface UmrechnungsOptionen {
  oben?: 0 | 1 | 2 | readonly [number, number, number]; // Achse der Körperhöhe (oder Richtung, Einheitsvektor), Standard 2 (Z)
  // Verhältnis der Körpergrößen Ziel ÷ Quelle für die Heldenhaftigkeit. Ohne: aus der Ausdehnung der Knochen entlang
  // „oben“ – das ist nur in der Ruhehaltung die Körpergröße (erhobene Arme, Hocke verfälschen es)
  verhaeltnis?: number;
}

const EPS = 1e-9;

export function einheitsMatrix(): Mat {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** a · b (erst b, dann a) */
export function mulMat(a: readonly number[], b: readonly number[]): Mat {
  const r = new Array<number>(16).fill(0);
  for (let s = 0; s < 4; s++)
    for (let z = 0; z < 4; z++) {
      let summe = 0;
      for (let k = 0; k < 4; k++) summe += a[k * 4 + z] * b[s * 4 + k];
      r[s * 4 + z] = summe;
    }
  return r;
}

export function transformiere(m: readonly number[], x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

const sub = (a: Vek, b: Vek): Vek => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vek, b: Vek) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const kreuz = (a: Vek, b: Vek): Vek => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const laenge = (a: Vek) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vek): Vek => {
  const l = laenge(a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const malS = (a: Vek, s: number): Vek => [a[0] * s, a[1] * s, a[2] * s];

function verschiebung(t: Vek): Mat {
  const m = einheitsMatrix();
  m[12] = t[0];
  m[13] = t[1];
  m[14] = t[2];
  return m;
}
// 9 Werte spaltenweise → 4×4
function aus3x3(r: readonly number[]): Mat {
  return [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1];
}

// Kürzeste Drehung, die den Einheitsvektor a auf b abbildet (Rodrigues)
function drehungVonNach(a: Vek, b: Vek): Mat {
  const c = dot(a, b);
  if (c > 1 - 1e-12) return einheitsMatrix();
  if (c < -1 + 1e-12) {
    // gegenläufig: 180° um eine beliebige Senkrechte
    let v = kreuz(a, [1, 0, 0]);
    if (laenge(v) < 1e-6) v = kreuz(a, [0, 0, 1]);
    const [x, y, z] = norm(v);
    return aus3x3([2 * x * x - 1, 2 * x * y, 2 * x * z, 2 * x * y, 2 * y * y - 1, 2 * y * z, 2 * x * z, 2 * y * z, 2 * z * z - 1]);
  }
  const [x, y, z] = kreuz(a, b);
  const k = 1 / (1 + c);
  return aus3x3([c + x * x * k, x * y * k + z, x * z * k - y, x * y * k - z, c + y * y * k, y * z * k + x, x * z * k + y, y * z * k - x, c + z * z * k]);
}

// Orthonormalbasis des Knochens: Achse a, Breitenrichtung u, Tiefenrichtung v
function knochenBasis(a: Vek): { a: Vek; u: Vek; v: Vek } {
  let u = sub([1, 0, 0], malS(a, a[0]));
  if (laenge(u) < 1e-6) u = sub([0, 0, 1], malS(a, a[2]));
  u = norm(u);
  return { a, u, v: kreuz(a, u) };
}

// Skalierung entlang der Basis (u, v, a) mit den Faktoren (sb, st, sl)
function basisSkalierung(b: { a: Vek; u: Vek; v: Vek }, sb: number, st: number, sl: number): Mat {
  const m = new Array<number>(9).fill(0);
  for (const [w, s] of [[b.u, sb], [b.v, st], [b.a, sl]] as const)
    for (let sp = 0; sp < 3; sp++) for (let z = 0; z < 3; z++) m[sp * 3 + z] += s * w[z] * w[sp];
  return aus3x3(m);
}

const gleichmaessig = (s: number) => aus3x3([s, 0, 0, 0, s, 0, 0, 0, s]);

// Körperhöhe (Ausdehnung entlang „oben“) der zugeordneten Knochen eines Skeletts
function hoehe(skelett: UmrechnungsSkelett, namen: readonly string[], oben: readonly [number, number, number]): number {
  let lo = Infinity, hi = -Infinity;
  for (const n of namen) {
    const k = skelett[n];
    if (!k) continue;
    for (const p of [k.kopf, k.ende]) {
      const h = p[0] * oben[0] + p[1] * oben[1] + p[2] * oben[2];
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  return hi > lo ? hi - lo : 0;
}

const paareVon = (z: Zuordnung): [string, string][] => (z instanceof Map ? [...z] : Object.entries(z as Record<string, string>));
const hat = (s: UmrechnungsSkelett, n: string) => Object.prototype.hasOwnProperty.call(s, n);

/**
 * Je zugeordnetem Quellknochen eine 4×4 (Quellraum → Zielraum). `zuordnung`: Quellname → Zielname.
 * Rückgabe: Quellname → Matrix.
 */
export function knochenSkalierung(quelle: UmrechnungsSkelett, ziel: UmrechnungsSkelett, zuordnung: Zuordnung, heldenhaftigkeit = 0, o: UmrechnungsOptionen = {}): Map<string, Mat> {
  const h = Math.min(1, Math.max(0, heldenhaftigkeit));
  const oben: readonly [number, number, number] = typeof o.oben === "object" ? o.oben : ([0, 1, 2].map((a) => (a === (o.oben ?? 2) ? 1 : 0)) as [number, number, number]);
  const gueltig = paareVon(zuordnung).filter(([q, z]) => hat(quelle, q) && hat(ziel, z));
  const hq = hoehe(quelle, gueltig.map((p) => p[0]), oben);
  const hz = hoehe(ziel, gueltig.map((p) => p[1]), oben);
  const stat = o.verhaeltnis !== undefined && Number.isFinite(o.verhaeltnis) && o.verhaeltnis > EPS ? o.verhaeltnis : hq > EPS && hz > EPS ? hz / hq : 1;
  const ergebnis = new Map<string, Mat>();
  for (const [qn, zn] of gueltig) {
    const q = quelle[qn], z = ziel[zn];
    const dq = sub(q.ende, q.kopf), dz = sub(z.ende, z.kopf);
    const lq = laenge(dq), lz = laenge(dz);
    if (lq < EPS || lz < EPS) {
      // entarteter Knochen: nur verschieben
      ergebnis.set(qn, verschiebung(sub(z.kopf, q.kopf)));
      continue;
    }
    const R = drehungVonNach(norm(dq), norm(dz));
    const basis = knochenBasis(norm(dq));
    const faktor = (zv: number, qv: number) => (qv > EPS && zv > EPS ? zv / qv : 1);
    const S0 = basisSkalierung(basis, faktor(z.breite, q.breite), faktor(z.tiefe, q.tiefe), lz / lq);
    const S1 = gleichmaessig(stat);
    const vor = verschiebung([-q.kopf[0], -q.kopf[1], -q.kopf[2]]);
    const nach = verschiebung(z.kopf);
    const M0 = mulMat(nach, mulMat(R, mulMat(S0, vor)));
    const M1 = mulMat(nach, mulMat(R, mulMat(S1, vor)));
    ergebnis.set(qn, M0.map((w, i) => (1 - h) * w + h * M1[i]));
  }
  return ergebnis;
}

/**
 * Linear Blend Skinning. `punkte`: x y z je Punkt; `gewichte`: je Punkt bis zu 4 Einträge. Gewichte werden auf Summe 1
 * gebracht (Summe ≤ 0 oder kein Eintrag: der Punkt bleibt). Knochen ohne Matrix zählen als unverändert.
 */
export function lbs(punkte: ArrayLike<number>, gewichte: readonly (readonly Gewicht[] | undefined)[], matrizen: ReadonlyMap<string, readonly number[]>): Float32Array {
  const n = Math.floor(punkte.length / 3);
  const aus = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = punkte[3 * i], y = punkte[3 * i + 1], z = punkte[3 * i + 2];
    const gs = (gewichte[i] ?? []).slice(0, 4).filter((g) => g.gewicht > 0);
    const summe = gs.reduce((s, g) => s + g.gewicht, 0);
    if (summe <= EPS) {
      aus[3 * i] = x;
      aus[3 * i + 1] = y;
      aus[3 * i + 2] = z;
      continue;
    }
    let rx = 0, ry = 0, rz = 0;
    for (const g of gs) {
      const m = matrizen.get(g.knochen);
      const p = m ? transformiere(m, x, y, z) : [x, y, z];
      const w = g.gewicht / summe;
      rx += w * p[0];
      ry += w * p[1];
      rz += w * p[2];
    }
    aus[3 * i] = rx;
    aus[3 * i + 1] = ry;
    aus[3 * i + 2] = rz;
  }
  return aus;
}

/** Netz (x y z je Punkt) mit seinen Gewichten von der Quelle aufs Ziel umrechnen: neue Punkte. */
export function umrechnen(punkte: ArrayLike<number>, gewichte: readonly (readonly Gewicht[] | undefined)[], quelle: UmrechnungsSkelett, ziel: UmrechnungsSkelett, zuordnung: Zuordnung, heldenhaftigkeit = 0, o: UmrechnungsOptionen = {}): Float32Array {
  return lbs(punkte, gewichte, knochenSkalierung(quelle, ziel, zuordnung, heldenhaftigkeit, o));
}
