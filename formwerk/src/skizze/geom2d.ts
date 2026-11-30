// Reines, analytisches 2D-Geometriemodul für Skizzen (Ebenenkoordinaten u, v in mm).
// Kennt keine Formwerk-Typen. Fehler werden als { fehler } zurückgegeben, nie geworfen.

import { komma, tr } from "../sprache/sprache.ts";

export type P2 = readonly [number, number];
/** Ein Bogen läuft immer gegen den Uhrzeigersinn (mathematisch positiv) von a nach b um m. */
export type Form2 =
  | { art: "linie"; a: P2; b: P2 }
  | { art: "kreis"; m: P2; r: number }
  | { art: "bogen"; m: P2; r: number; a: P2; b: P2 };
export type Bogen = Extract<Form2, { art: "bogen" }>;
export type Linie = Extract<Form2, { art: "linie" }>;
type Rund = Extract<Form2, { art: "kreis" | "bogen" }>;
export type Treffer = { punkt: P2; t1: number; t2: number };
export type Fehler = { fehler: string };
export type Oder<T> = T | Fehler;
export type BogenU = Bogen & { umgekehrt: boolean };

export const EPS = 1e-9; // Längentoleranz in mm
const TAU = 2 * Math.PI;

export const istFehler = (x: unknown): x is Fehler =>
  typeof x === "object" && x !== null && "fehler" in x;

/** Rundet Werte, die näher als 1e-12 an einer ganzen Zahl liegen (und macht -0 zu 0). */
export const glatt = (x: number): number => {
  const n = Math.round(x);
  return Math.abs(x - n) < 1e-12 ? n + 0 : x;
};
const gp = (x: number, y: number): P2 => [glatt(x), glatt(y)];
const mod = (x: number): number => {
  const y = ((x % TAU) + TAU) % TAU;
  return y >= TAU ? 0 : y;
};
const kreuz = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;

// ---------- 1. Hilfen ----------
export const abstand = (a: P2, b: P2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
/** Winkel von m nach p in [0, 2π). */
export const winkelVon = (m: P2, p: P2): number => mod(Math.atan2(p[1] - m[1], p[0] - m[0]));

export const sweep = (b: Bogen): number => {
  const s = mod(winkelVon(b.m, b.b) - winkelVon(b.m, b.a));
  return s <= 0 ? TAU : s; // a ≈ b gilt nicht als gültiger Bogen
};
export const laenge = (f: Form2): number =>
  f.art === "linie" ? abstand(f.a, f.b) : f.art === "kreis" ? TAU * f.r : f.r * sweep(f);

/** Absoluter Winkel an Parameter t (Kreis/Bogen). */
const winkelBei = (f: Rund, t: number): number => (f.art === "kreis" ? t : winkelVon(f.m, f.a) + t);

export const punktBei = (f: Form2, t: number): P2 => {
  if (f.art === "linie") return gp(f.a[0] + t * (f.b[0] - f.a[0]), f.a[1] + t * (f.b[1] - f.a[1]));
  if (f.art === "bogen") {
    if (t === 0) return f.a;
    if (t === sweep(f)) return f.b;
  }
  const w = winkelBei(f, t);
  return gp(f.m[0] + f.r * Math.cos(w), f.m[1] + f.r * Math.sin(w));
};

const einheit = (x: number, y: number): P2 => {
  const l = Math.hypot(x, y);
  return l === 0 ? [0, 0] : gp(x / l, y / l);
};
/** Einheitsvektor in Laufrichtung. */
export const tangente = (f: Form2, t: number): P2 => {
  if (f.art === "linie") return einheit(f.b[0] - f.a[0], f.b[1] - f.a[1]);
  const w = winkelBei(f, t);
  return gp(-Math.sin(w), Math.cos(w));
};
export const endpunkte = (f: Form2): P2[] =>
  f.art === "linie" ? [f.a, f.b] : f.art === "bogen" ? [f.a, f.b] : [];

/** Nächster Punkt der Form zu p. */
export const naechster = (f: Form2, p: P2): { t: number; punkt: P2; abstand: number } => {
  if (f.art === "linie") {
    const dx = f.b[0] - f.a[0], dy = f.b[1] - f.a[1], l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - f.a[0]) * dx + (p[1] - f.a[1]) * dy) / l2));
    const punkt = punktBei(f, t);
    return { t, punkt, abstand: abstand(p, punkt) };
  }
  const w = winkelVon(f.m, p);
  if (f.art === "kreis") {
    const punkt = punktBei(f, w);
    return { t: w, punkt, abstand: abstand(p, punkt) };
  }
  const sw = sweep(f), rel = mod(w - winkelVon(f.m, f.a));
  let t = rel;
  if (rel > sw) t = abstand(p, f.a) <= abstand(p, f.b) ? 0 : sw; // außerhalb: näheres Ende
  const punkt = punktBei(f, t);
  return { t, punkt, abstand: abstand(p, punkt) };
};

// ---------- 3. Schnitte ----------
/** Parameter von p auf Kreis/Bogen oder null, wenn außerhalb des Bereichs (Toleranz EPS/r). */
const rundParam = (f: Rund, p: P2): number | null => {
  const w = winkelVon(f.m, p);
  if (f.art === "kreis") return glatt(w);
  const sw = sweep(f), rel = mod(w - winkelVon(f.m, f.a)), tol = EPS / f.r;
  if (rel <= sw + tol) return glatt(Math.min(rel, sw));
  if (rel >= TAU - tol) return 0;
  return null;
};
const klemme = (t: number) => glatt(Math.min(1, Math.max(0, t)));

const linieLinie = (l1: Linie, l2: Linie): Treffer[] => {
  const d1u = l1.b[0] - l1.a[0], d1v = l1.b[1] - l1.a[1];
  const d2u = l2.b[0] - l2.a[0], d2v = l2.b[1] - l2.a[1];
  const n1 = Math.hypot(d1u, d1v), n2 = Math.hypot(d2u, d2v);
  const den = kreuz(d1u, d1v, d2u, d2v); // Cramersche Regel
  if (Math.abs(den) <= EPS * n1 * n2) return []; // parallel / entartet
  const eu = l2.a[0] - l1.a[0], ev = l2.a[1] - l1.a[1];
  const t1 = kreuz(eu, ev, d2u, d2v) / den, t2 = kreuz(eu, ev, d1u, d1v) / den;
  if (t1 < -EPS / n1 || t1 > 1 + EPS / n1 || t2 < -EPS / n2 || t2 > 1 + EPS / n2) return [];
  const c1 = klemme(t1);
  return [{ punkt: gp(l1.a[0] + c1 * d1u, l1.a[1] + c1 * d1v), t1: c1, t2: klemme(t2) }];
};

const linieRund = (l: Linie, k: Rund): Treffer[] => {
  const L = abstand(l.a, l.b);
  if (L <= EPS) return [];
  const uu = (l.b[0] - l.a[0]) / L, uv = (l.b[1] - l.a[1]) / L;
  const mu = k.m[0] - l.a[0], mv = k.m[1] - l.a[1];
  const s = mu * uu + mv * uv; // Lotfußpunkt als Länge entlang der Linie
  const fu = l.a[0] + s * uu, fv = l.a[1] + s * uv;
  const dd = Math.abs(kreuz(uu, uv, mu, mv));
  if (dd > k.r + EPS) return [];
  const h = Math.abs(dd - k.r) <= EPS ? 0 : Math.sqrt(k.r * k.r - dd * dd);
  const aus: Treffer[] = [];
  for (const o of h === 0 ? [0] : [-h, h]) {
    const tl = (s + o) / L;
    if (tl < -EPS / L || tl > 1 + EPS / L) continue;
    const punkt = gp(fu + o * uu, fv + o * uv);
    const t2 = rundParam(k, punkt);
    if (t2 !== null) aus.push({ punkt, t1: klemme(tl), t2 });
  }
  return aus;
};

const rundRund = (k1: Rund, k2: Rund): Treffer[] => {
  const d = abstand(k1.m, k2.m);
  if (d <= EPS) return []; // gleiche bzw. konzentrische Kreise
  const r1 = k1.r, r2 = k2.r;
  if (d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) return [];
  const x = (d * d + r1 * r1 - r2 * r2) / (2 * d);
  const beruehrt = Math.abs(d - (r1 + r2)) <= EPS || Math.abs(d - Math.abs(r1 - r2)) <= EPS;
  const h = beruehrt ? 0 : Math.sqrt(Math.max(0, r1 * r1 - x * x));
  const eu = (k2.m[0] - k1.m[0]) / d, ev = (k2.m[1] - k1.m[1]) / d;
  const bu = k1.m[0] + x * eu, bv = k1.m[1] + x * ev;
  const aus: Treffer[] = [];
  for (const o of h === 0 ? [0] : [h, -h]) {
    const punkt = gp(bu - o * ev, bv + o * eu);
    const t1 = rundParam(k1, punkt), t2 = rundParam(k2, punkt);
    if (t1 !== null && t2 !== null) aus.push({ punkt, t1, t2 });
  }
  return aus;
};

/** Alle Schnittpunkte zweier Formen (nur innerhalb beider Bereiche, ohne Duplikate). */
export const schnitte = (f1: Form2, f2: Form2): Treffer[] => {
  let roh: Treffer[];
  if (f1.art === "linie" && f2.art === "linie") roh = linieLinie(f1, f2);
  else if (f1.art === "linie" && f2.art !== "linie") roh = linieRund(f1, f2);
  else if (f2.art === "linie" && f1.art !== "linie")
    roh = linieRund(f2, f1).map((x) => ({ punkt: x.punkt, t1: x.t2, t2: x.t1 }));
  else if (f1.art !== "linie" && f2.art !== "linie") roh = rundRund(f1, f2);
  else roh = [];
  const aus: Treffer[] = [];
  for (const x of roh) if (aus.every((y) => abstand(x.punkt, y.punkt) > EPS)) aus.push(x);
  return aus;
};

// ---------- 4. Bögen konstruieren ----------
const GLEICH = tr("Start und Ende sind gleich");
const KOLLINEAR = tr("Punkte liegen auf einer Linie");

export const umkreis = (a: P2, b: P2, c: P2): Oder<{ m: P2; r: number }> => {
  const bu = b[0] - a[0], bv = b[1] - a[1], cu = c[0] - a[0], cv = c[1] - a[1];
  const kr = kreuz(bu, bv, cu, cv);
  if (Math.abs(kr) <= EPS * Math.hypot(bu, bv) * Math.hypot(cu, cv)) return { fehler: KOLLINEAR };
  const b2 = bu * bu + bv * bv, c2 = cu * cu + cv * cv, d = 2 * kr;
  const xu = (cv * b2 - bv * c2) / d, xv = (bu * c2 - cu * b2) / d;
  return { m: gp(a[0] + xu, a[1] + xv), r: glatt(Math.hypot(xu, xv)) };
};

/** Baut den CCW-Bogen start→ende um m, der durch p läuft; sonst a = ende, b = start. */
const ordne = (m: P2, r: number, start: P2, ende: P2, p: P2): BogenU => {
  const ws = winkelVon(m, start);
  const aufWeg = mod(winkelVon(m, p) - ws) < mod(winkelVon(m, ende) - ws);
  return aufWeg
    ? { art: "bogen", m, r, a: start, b: ende, umgekehrt: false }
    : { art: "bogen", m, r, a: ende, b: start, umgekehrt: true };
};

export const bogenDreiPunkte = (start: P2, ende: P2, p: P2): Oder<BogenU> => {
  if (abstand(start, ende) <= EPS) return { fehler: GLEICH };
  const k = umkreis(start, ende, p);
  return istFehler(k) ? k : ordne(k.m, k.r, start, ende, p);
};

/** Zahl auf 3 Nachkommastellen aufgerundet (der angezeigte Mindestradius wird akzeptiert), deutsches Komma, ohne überflüssige Nullen. */
const zahlDe = (x: number): string => komma((Math.ceil(x * 1000 - 1e-7) / 1000).toFixed(3).replace(/\.?0+$/, ""));

export const bogenRadius = (start: P2, ende: P2, r: number, seite: P2, gross: boolean): Oder<BogenU> => {
  const c = abstand(start, ende);
  if (c <= EPS) return { fehler: GLEICH };
  if (r < c / 2 - EPS) return { fehler: tr`Radius zu klein (min ${zahlDe(c / 2)} mm)` };
  const h = Math.sqrt(Math.max(0, r * r - (c / 2) * (c / 2)));
  const du = ende[0] - start[0], dv = ende[1] - start[1];
  const nu = -dv / c, nv = du / c; // linke Normale der Sehne
  // seite genau auf der Sehne: Wölbung nach links
  const S = kreuz(du, dv, seite[0] - start[0], seite[1] - start[1]) >= 0 ? 1 : -1; // Seite der Wölbung
  const mu = (start[0] + ende[0]) / 2, mv = (start[1] + ende[1]) / 2;
  const z = gross ? S * h : -S * h; // kleiner Bogen: Mitte auf der Gegenseite der Wölbung
  const m = gp(mu + z * nu, mv + z * nv);
  const hoehe = gross ? r + h : r - h; // Abstand des Bogenscheitels von der Sehne
  return ordne(m, r, start, ende, [mu + S * hoehe * nu, mv + S * hoehe * nv]);
};

export const bogenMittelpunkt = (m: P2, start: P2, winkelGrad: number): Oder<BogenU> => {
  const r = abstand(m, start);
  if (r <= EPS) return { fehler: tr("Start liegt auf der Mitte") };
  if (!(Math.abs(winkelGrad) > 0 && Math.abs(winkelGrad) < 360))
    return { fehler: tr("Winkel muss zwischen 0 und 360° liegen") };
  const w = (winkelGrad * Math.PI) / 180, co = Math.cos(w), si = Math.sin(w);
  const du = start[0] - m[0], dv = start[1] - m[1];
  const ende = gp(m[0] + du * co - dv * si, m[1] + du * si + dv * co);
  return winkelGrad > 0
    ? { art: "bogen", m, r, a: start, b: ende, umgekehrt: false }
    : { art: "bogen", m, r, a: ende, b: start, umgekehrt: true };
};

/** Akkumulierter Drehwinkel (Grad) von start zur Maus um m, stetig aus vorherGrad fortgesetzt.
 *  Klemmung auf ±359,999: nach einer vollen Umdrehung springt der Wert wieder zurück. */
export const winkelFolgen = (vorherGrad: number, m: P2, start: P2, maus: P2): number => {
  let d = ((((winkelVon(m, maus) - winkelVon(m, start)) * 180) / Math.PI) % 360 + 360) % 360;
  if (d > 180) d -= 360; // (-180, 180]
  const w = d + 360 * Math.round((vorherGrad - d) / 360);
  return Math.max(-359.999, Math.min(359.999, w));
};

export const bogenTangential = (start: P2, richtung: P2, ende: P2): Oder<BogenU> => {
  if (abstand(start, ende) <= EPS) return { fehler: GLEICH };
  const rl = Math.hypot(richtung[0], richtung[1]);
  if (rl === 0) return { fehler: KOLLINEAR };
  const nu = -richtung[1] / rl, nv = richtung[0] / rl;
  const du = ende[0] - start[0], dv = ende[1] - start[1], d = Math.hypot(du, dv);
  const nd = nu * du + nv * dv;
  if (Math.abs(nd) <= EPS * d) return { fehler: KOLLINEAR };
  const t = (d * d) / (2 * nd);
  const m = gp(start[0] + t * nu, start[1] + t * nv);
  return t > 0
    ? { art: "bogen", m, r: glatt(t), a: start, b: ende, umgekehrt: false }
    : { art: "bogen", m, r: glatt(-t), a: ende, b: start, umgekehrt: true };
};

/** Richtung, in der ein anschließendes Element vom Endpunkt weiterläuft. */
export const tangenteAmEnde = (f: Form2, ende: "a" | "b"): P2 => {
  if (f.art === "linie")
    return ende === "b" ? einheit(f.b[0] - f.a[0], f.b[1] - f.a[1]) : einheit(f.a[0] - f.b[0], f.a[1] - f.b[1]);
  if (f.art === "kreis") return [0, 0];
  if (ende === "b") return tangente(f, sweep(f));
  const t = tangente(f, 0);
  return gp(-t[0], -t[1]);
};

// ---------- 5. Trimmen ----------
/** Parametertoleranz je Form (EPS in Länge → Parameter). */
const tolParam = (f: Form2): number =>
  f.art === "linie" ? EPS / Math.max(abstand(f.a, f.b), EPS) : EPS / f.r;

export const teilstueck = (
  f: Form2, schnittParameter: number[], zeiger: P2,
): { von: number; bis: number } | null => {
  const tol = tolParam(f), t0 = naechster(f, zeiger).t;
  if (f.art !== "kreis") {
    const ende = f.art === "linie" ? 1 : sweep(f);
    const innen = schnittParameter.filter((p) => p > tol && p < ende - tol).sort((x, y) => x - y);
    const g = [0];
    for (const p of innen) if (p - g[g.length - 1] > tol) g.push(p);
    g.push(ende);
    for (let i = 0; i + 1 < g.length; i++) if (t0 <= g[i + 1] + 1e-15) return { von: g[i], bis: g[i + 1] };
    return { von: g[g.length - 2], bis: ende };
  }
  const w: number[] = [];
  for (const p of schnittParameter.map(mod).sort((x, y) => x - y)) if (w.length === 0 || p - w[w.length - 1] > tol) w.push(p);
  if (w.length > 1 && w[w.length - 1] - w[0] >= TAU - tol) w.pop(); // Umbruch bei 0/2π
  if (w.length < 2) return null;
  for (let i = 0; i + 1 < w.length; i++) if (t0 >= w[i] && t0 <= w[i + 1]) return { von: w[i], bis: w[i + 1] };
  return { von: w[w.length - 1], bis: w[0] }; // Teilstück über 0/2π: bis < von
};

/** Rest der Form nach Entfernen des Teilstücks. */
export const trimmen = (f: Form2, stueck: { von: number; bis: number }): Form2[] => {
  const { von, bis } = stueck, tol = tolParam(f);
  if (f.art === "kreis") {
    const len = bis > von ? bis - von : bis - von + TAU;
    if (len >= TAU - tol) return [];
    if (len <= tol) return [f];
    return [{ art: "bogen", m: f.m, r: f.r, a: punktBei(f, bis), b: punktBei(f, von) }];
  }
  const ende = f.art === "linie" ? 1 : sweep(f), aus: Form2[] = [];
  const mk = (a: P2, b: P2): Form2 =>
    f.art === "linie" ? { art: "linie", a, b } : { art: "bogen", m: f.m, r: f.r, a, b };
  if (von > tol) aus.push(mk(f.a, punktBei(f, von)));
  if (bis < ende - tol) aus.push(mk(punktBei(f, bis), f.b));
  return aus;
};

// ---------- 6. Anzeige ----------
export const polylinie = (f: Form2, segmenteJe360 = 64): P2[] => {
  if (f.art === "linie") return [f.a, f.b];
  if (f.art === "kreis") {
    const n = Math.max(8, Math.ceil(segmenteJe360));
    const p = Array.from({ length: n }, (_, i) => punktBei(f, (TAU * i) / n));
    return [...p, p[0]];
  }
  const sw = sweep(f), n = Math.max(2, Math.ceil((segmenteJe360 * sw) / TAU));
  const p: P2[] = [f.a];
  for (let i = 1; i < n; i++) p.push(punktBei(f, (sw * i) / n));
  p.push(f.b);
  return p;
};

// ---------- 7. Flächen ----------
/** Vorzeichenbehaftete Fläche (Gauß/Green) einer geordneten, geschlossenen Kette; */
// Hinweis: Kreise zählen immer +πr² (auch als Loch); bei Ketten ohne Nachbar-Hinweis gilt das erste Element als vorwärts.
export const flaecheGeschlossen = (formen: Form2[]): number => {
  const TOL = 1e-6; // Verkettungstoleranz
  const kette = formen.filter((f) => f.art !== "kreis");
  let summe = formen.reduce((s, f) => s + (f.art === "kreis" ? Math.PI * f.r * f.r : 0), 0);
  const nah = (p: P2, q: P2) => abstand(p, q) <= TOL;
  const enden = (f: Form2): P2[] => endpunkte(f);
  const vorwaerts: boolean[] = [];
  for (let i = 0; i < kette.length; i++) {
    const [a, b] = enden(kette[i]);
    if (i === 0) {
      const n = kette[1] ? enden(kette[1]) : [];
      vorwaerts.push(!(n.some((q) => nah(a, q)) && !n.some((q) => nah(b, q))));
    } else {
      const cur = vorwaerts[i - 1] ? enden(kette[i - 1])[1] : enden(kette[i - 1])[0];
      vorwaerts.push(nah(cur, a) || !nah(cur, b));
    }
  }
  kette.forEach((f, i) => {
    const vz = vorwaerts[i] ? 1 : -1;
    if (f.art === "linie") summe += vz * 0.5 * kreuz(f.a[0], f.a[1], f.b[0], f.b[1]);
    else if (f.art === "bogen")
      summe += vz * 0.5 * (f.r * f.r * sweep(f) + f.m[0] * (f.b[1] - f.a[1]) - f.m[1] * (f.b[0] - f.a[0]));
  });
  return summe;
};
