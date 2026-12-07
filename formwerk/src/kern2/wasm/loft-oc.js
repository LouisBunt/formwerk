// loft.mjs – Loft (BRepOffsetAPI_ThruSections) durch mehrere geschlossene Querschnitte.
// Standalone-Modul für replicad-opencascadejs@1.1.0 (OpenCascade-WASM). Reines ESM, keine Abhängigkeit zu replicad.
// Version 2 (siehe AENDERUNGEN.md): lokale Windungsketten, exakte Nahtausrichtung (Ellipse: Parameter aus Richtung,
// Spline: nächster Kurvenpunkt), Rotationstransport der Naht, Plausibilitätsprüfung, skalenrelative Toleranzen.
//
// Querschnitt-Typen:
//   { art:"ellipse", mitte:[x,y,z], normale:[x,y,z], xAchse:[x,y,z], a, b }   a = Halbachse in xAchse-Richtung, b = senkrecht dazu
//   { art:"spline",  punkte:[[x,y,z],...] }                                    periodischer, geschlossener kubischer Spline durch die Punkte
//                                                                              (erster Punkt NICHT am Ende wiederholen)
// Optionen: solid=true, ruled=false, glatt=true, kompatibilitaetPruefen=false,
//   approxTol=null  Toleranz der ThruSections-Approximation. null = 5e-8·D (D = Modelldiagonale; reproduziert die frühere feste 1e-6
//   bei D≈20 und liefert skalenunabhängig vergleichbare Qualität). Eine feste kleine Toleranz (z. B. 1e-10) macht glatte Lofts mit
//   ≥ 3 Schnitten zwischen WASM- und nativem Kernel reproduzierbar (Abweichung ~1e-10 statt bis 1e-3), kostet aber bei kleinen
//   Modellen Genauigkeit (nicht skalenunabhängig) – siehe AENDERUNGEN.md.
// Rückgabe: { shape, gueltig, brepGueltig, plausibel, volumen, volumenReferenz, flaeche,
//             orientierungKorrigiert[], naehte[[x,y,z],...], hinweise[] }
//   gueltig = BRepCheck gültig UND (bei solid) Volumen > 0 UND Volumen plausibel (0,5…2 × Σ Δh·(A1+A2)/2).
//   Selbstdurchdringung wird weder von BRepCheck noch von der Plausibilitätsprüfung sicher erkannt.
// shape ist ein TopoDS_Shape (bei solid=true Solid, sonst Shell) und gehört dem Aufrufer: shape.delete() nicht vergessen.

const TWO_PI = 2 * Math.PI;
const EPS = 1e-9;

export class LoftFehler extends Error {
  constructor(msg) { super(msg); this.name = "LoftFehler"; }
}

// ---------- kleine Vektor-Helfer (reines JS, keine WASM-Objekte) ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const n = norm(a); return [a[0] / n, a[1] / n, a[2] / n]; };
const perp = (v, n) => sub(v, mul(n, dot(v, n))); // Anteil von v senkrecht zur Einheitsnormalen n
const finite3 = (v) => Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);

const isVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));

// Modellgröße D = Diagonale der Bounding-Box aller (wohlgeformten) Stützgrößen; Basis aller skalenrelativen Toleranzen.
function modellGroesse(querschnitte) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const ein = (p, r) => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k] - r); hi[k] = Math.max(hi[k], p[k] + r); } };
  for (const q of querschnitte) {
    if (!q || typeof q !== "object") continue;
    if (q.art === "ellipse" && isVec3(q.mitte) && Number.isFinite(q.a) && Number.isFinite(q.b) && q.a > 0 && q.b > 0) ein(q.mitte, Math.max(q.a, q.b));
    else if (q.art === "spline" && Array.isArray(q.punkte)) for (const p of q.punkte) if (isVec3(p)) ein(p, 0);
  }
  if (!Number.isFinite(lo[0])) return 1;
  const D = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  return D > 0 ? D : 1;
}

// ---------- Eingabeprüfung (deutsche Meldungen) ----------
function validiere(oc, querschnitte, opt) {
  if (!oc || typeof oc.BRepOffsetAPI_ThruSections !== "function")
    throw new LoftFehler("Ungültiges OpenCascade-Modul: 'oc' enthält BRepOffsetAPI_ThruSections nicht (replicad-opencascadejs initialisieren und übergeben).");
  for (const k of ["solid", "ruled", "glatt", "kompatibilitaetPruefen"])
    if (typeof opt[k] !== "boolean") throw new LoftFehler("Option '" + k + "' muss true oder false sein.");
  if (opt.approxTol !== null && !(typeof opt.approxTol === "number" && Number.isFinite(opt.approxTol) && opt.approxTol > 0))
    throw new LoftFehler("Option 'approxTol' muss null (automatisch, skalenrelativ) oder eine endliche Zahl > 0 sein.");
  if (!Array.isArray(querschnitte)) throw new LoftFehler("'querschnitte' muss ein Array sein.");
  if (querschnitte.length < 2)
    throw new LoftFehler("Ein Loft benötigt mindestens 2 Querschnitte, übergeben wurden " + querschnitte.length + ".");
  const D = modellGroesse(querschnitte);
  querschnitte.forEach((q, i) => {
    const n = "Querschnitt " + (i + 1) + ": ";
    if (!q || typeof q !== "object") throw new LoftFehler(n + "muss ein Objekt sein.");
    if (q.art === "ellipse") {
      for (const k of ["mitte", "normale", "xAchse"])
        if (!isVec3(q[k])) throw new LoftFehler(n + "'" + k + "' muss ein Array aus 3 endlichen Zahlen sein.");
      for (const k of ["a", "b"])
        if (typeof q[k] !== "number" || !Number.isFinite(q[k]) || q[k] <= 0)
          throw new LoftFehler(n + "Halbachse '" + k + "' muss eine endliche Zahl > 0 sein.");
      if (norm(q.normale) < EPS) throw new LoftFehler(n + "'normale' darf nicht der Nullvektor sein.");
      if (norm(q.xAchse) < EPS) throw new LoftFehler(n + "'xAchse' darf nicht der Nullvektor sein.");
      const nn = unit(q.normale);
      if (norm(perp(unit(q.xAchse), nn)) < 1e-6)
        throw new LoftFehler(n + "'xAchse' darf nicht parallel zur 'normale' sein.");
    } else if (q.art === "spline") {
      if (!Array.isArray(q.punkte) || q.punkte.length < 3)
        throw new LoftFehler(n + "Ein geschlossener Spline braucht mindestens 3 Punkte.");
      q.punkte.forEach((p, j) => {
        if (!isVec3(p)) throw new LoftFehler(n + "Punkt " + (j + 1) + " muss ein Array aus 3 endlichen Zahlen sein.");
      });
      const P = q.punkte;
      for (let j = 0; j < P.length; j++) {
        const nx = P[(j + 1) % P.length];
        if (norm(sub(P[j], nx)) < 1e-8 * D) // skalenrelativ (früher absolut 1e-7)
          throw new LoftFehler(n + "Punkt " + (j + 1) + " und Punkt " + (((j + 1) % P.length) + 1) +
            " fallen zusammen (bei geschlossenen Splines den Startpunkt nicht am Ende wiederholen).");
      }
      const c = centroid(P);
      if (norm(newell(P)) < 1e-9 * Math.max(...P.map((p) => norm(sub(p, c)) ** 2)))
        throw new LoftFehler(n + "Die Punkte spannen keine Fläche auf (kollinear), Querschnitt ist entartet.");
    } else {
      throw new LoftFehler(n + "Unbekannte Art '" + q.art + "' (erlaubt: 'ellipse', 'spline').");
    }
  });
  return D;
}

function centroid(P) {
  let s = [0, 0, 0];
  for (const p of P) s = add(s, p);
  return mul(s, 1 / P.length);
}
// Newell-Vektor: Richtung = Windungsnormale (Rechte-Hand-Regel), Betrag = 2 * Fläche
function newell(P) {
  let s = [0, 0, 0];
  for (let i = 0; i < P.length; i++) s = add(s, cross(P[i], P[(i + 1) % P.length]));
  return mul(s, 0.5);
}
// Flächenschwerpunkt des Polygons (Dreiecksfächer ab P[0], vorzeichenbehaftet entlang der Einheitsnormalen wn) –
// auch bei ungleichmäßiger Punktdichte und nicht-konvexen Polygonen korrekt (Vertex-Mittel ist es nicht).
function flaechenSchwerpunkt(P, wn) {
  let A = 0, s = [0, 0, 0];
  for (let i = 1; i + 1 < P.length; i++) {
    const a = 0.5 * dot(cross(sub(P[i], P[0]), sub(P[i + 1], P[0])), wn);
    A += a;
    s = add(s, mul(add(add(P[0], P[i]), P[i + 1]), a / 3));
  }
  return Math.abs(A) < 1e-300 ? centroid(P) : mul(s, 1 / A);
}
// Rotationsminimierender Transport eines Vektors v (liegt in der Ebene mit Normale nVon) in die Ebene mit Normale nNach
// (Rodrigues um nVon × nNach). Antiparallele Normalen: Drehung um π um v selbst lässt v unverändert.
function transportiere(v, nVon, nNach) {
  const ax = cross(nVon, nNach), s = norm(ax), c = dot(nVon, nNach);
  if (s < 1e-12) return v;
  const k = mul(ax, 1 / s);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}

// ---------- Periodischer kubischer Interpolationsspline (reines JS) ----------
// Grund: GeomAPI_Interpolate ist in replicad-opencascadejs@1.1.0 gebunden, wirft aber bei JEDEM Konstruktoraufruf
// Standard_ConstructionError (siehe BERICHT.md). Daher wird der periodische B-Spline selbst berechnet
// (zyklisches lineares System) und als Geom_BSplineCurve(Poles, Knots, Mults, Degree, Periodic) erzeugt.
function chordParams(P) {
  // zentripetale Parametrisierung (Exponent 0.5) – robust gegen ungleiche Punktabstände
  const t = [0];
  for (let i = 0; i < P.length; i++) t.push(t[i] + Math.sqrt(norm(sub(P[(i + 1) % P.length], P[i]))));
  return t; // Länge N+1, t[N] = Periode
}
function solveDense(A, B) { // A: n×n, B: n×m  (Gauss mit Spaltenpivot)
  const n = A.length, m = B[0].length;
  const M = A.map((r, i) => [...r, ...B[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) throw new LoftFehler("Spline-Interpolation singulär (Punkte ungünstig verteilt).");
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      if (f !== 0) for (let k = c; k < n + m; k++) M[r][k] -= f * M[c][k];
    }
  }
  const X = Array.from({ length: n }, () => new Array(m).fill(0));
  for (let r = n - 1; r >= 0; r--)
    for (let j = 0; j < m; j++) {
      let s = M[r][n + j];
      for (let k = r + 1; k < n; k++) s -= M[r][k] * X[k][j];
      X[r][j] = s / M[r][r];
    }
  return X;
}
// Periodische Knoten u(k) = t[k mod N] + floor(k/N)*L
function periodicKnots(t) {
  const N = t.length - 1, L = t[N];
  return (k) => { const q = Math.floor(k / N); return t[k - q * N] + q * L; };
}
// 4 nichtverschwindende kubische B-Spline-Basisfunktionen auf dem Intervall [u(m), u(m+1)) an der Stelle x
function basis3(u, m, x) {
  const left = [], right = [];
  let N = [1];
  for (let j = 1; j <= 3; j++) {
    left[j] = x - u(m + 1 - j);
    right[j] = u(m + j) - x;
    let saved = 0;
    const nn = new Array(j + 1).fill(0);
    for (let r = 0; r < j; r++) {
      const tmp = N[r] / (right[r + 1] + left[j - r]);
      nn[r] = saved + right[r + 1] * tmp;
      saved = left[j - r] * tmp;
    }
    nn[j] = saved;
    N = nn;
  }
  return N; // Basis m-3 .. m
}
export function periodicSplineData(P) {
  const N = P.length, t = chordParams(P), u = periodicKnots(t);
  // Gleichung bei t_r (Intervall m=r): sum_k N_k * Pol[(r-3+k) mod N] = P_r
  const A = Array.from({ length: N }, () => new Array(N).fill(0));
  for (let r = 0; r < N; r++) {
    const b = basis3(u, r, t[r]);
    for (let k = 0; k < 4; k++) A[r][(((r - 3 + k) % N) + N) % N] += b[k];
  }
  const poles = solveDense(A, P.map((p) => [p[0], p[1], p[2]]));
  return { t, poles };
}
// Punkt der Splinekurve bei Parameter x (reine Mathematik, identisch zur OCC-Kurve)
function splineWert(t, poles, x) {
  const N = t.length - 1, L = t[N], u = periodicKnots(t);
  x = x - Math.floor(x / L) * L;
  let m = 0;
  for (let k = 0; k < N; k++) if (t[k] <= x) m = k;
  const b = basis3(u, m, x);
  let s = [0, 0, 0];
  for (let k = 0; k < 4; k++) s = add(s, mul(poles[(((m - 3 + k) % N) + N) % N], b[k]));
  return s;
}
// Parameter des Kurvenpunkts mit minimalem Abstand zu Z (dichte Abtastung + Goldener Schnitt) – echter Nächster-Punkt-Test
function naechsterParameter(t, poles, Z) {
  const N = t.length - 1, L = t[N], M = 64 * N;
  const f = (x) => norm(sub(splineWert(t, poles, x), Z));
  let bj = 0, bf = Infinity;
  for (let j = 0; j < M; j++) { const v = f((L * j) / M); if (v < bf) { bf = v; bj = j; } }
  let lo = (L * (bj - 1)) / M, hi = (L * (bj + 1)) / M;
  const g = (Math.sqrt(5) - 1) / 2;
  let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo), f1 = f(x1), f2 = f(x2);
  for (let it = 0; it < 80; it++) {
    if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = f(x1); }
    else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = f(x2); }
  }
  let u0 = 0.5 * (lo + hi);
  u0 = u0 - Math.floor(u0 / L) * L;
  if (L - u0 < 1e-12 * L) u0 = 0;
  return u0;
}

// ---------- Plausibilität ----------
// Volumen muss > 0 sein und – falls eine Referenz vorliegt – zwischen 0,5× und 2× der Referenz Σ Δh·(A1+A2)/2 liegen.
export function volumenPlausibel(volumen, referenz) {
  if (!Number.isFinite(volumen) || !(volumen > 0)) return false;
  if (!(referenz > 0)) return true;
  return volumen >= 0.5 * referenz && volumen <= 2 * referenz;
}

// ---------- Fehlerbehandlung WASM ----------
function wasmMsg(oc, e) {
  try {
    if (e && typeof e === "object" && typeof WebAssembly !== "undefined" && e instanceof WebAssembly.Exception && typeof oc.getExceptionMessage === "function") {
      const [typ, text] = oc.getExceptionMessage(e);
      return typ + (text ? ": " + text : "");
    }
  } catch (_) { /* ignorieren */ }
  return e && e.message ? e.message : String(e);
}

// ---------- Hauptfunktion ----------
export async function loft(oc, querschnitte, optionen = {}) {
  const opt = { solid: true, ruled: false, glatt: true, kompatibilitaetPruefen: false, approxTol: null, ...optionen };
  const D = validiere(oc, querschnitte, opt);
  const tolD = 1e-9 * D, tolSelbst = 1e-7 * D, tolTS = opt.approxTol ?? 5e-8 * D;

  const gc = []; // alle WASM-Objekte, die am Ende freigegeben werden
  const own = (o) => { gc.push(o); return o; };
  const pnt = (v) => own(new oc.gp_Pnt(v[0], v[1], v[2]));
  const dir = (v) => own(new oc.gp_Dir(v[0], v[1], v[2]));
  let ergebnisShape = null; // wird sofort nach ts.Shape() gesetzt; bei jedem Fehler im finally freigegeben
  let fertig = false;

  try {
    const hinweise = [];
    const n = querschnitte.length;

    // 1) Geometrie-Deskriptoren: Flächenschwerpunkt, Windungsnormale, Fläche, Referenzradius
    const info = querschnitte.map((q) => {
      if (q.art === "ellipse") return { q, c: q.mitte, n: unit(q.normale), A: Math.PI * q.a * q.b };
      const wn = unit(newell(q.punkte));
      return { q, c: flaechenSchwerpunkt(q.punkte, wn), n: wn, A: norm(newell(q.punkte)) };
    });

    // 2) Orientierung lokal und kettenartig (nicht gegen eine globale Richtung):
    //    Querschnitt 1 folgt dem ersten nicht-trivialen Schwerpunktschritt, jeder weitere der effektiven Normalen des Vorgängers
    //    (bei nahezu senkrechten Normalen entscheidet der Schwerpunktschritt).
    const korr = [], nEffs = [];
    let ref0 = null;
    for (let j = 1; j < n && ref0 === null; j++) { const st = sub(info[j].c, info[0].c); if (norm(st) > tolD) ref0 = st; }
    if (ref0 === null) hinweise.push("Alle Querschnittsschwerpunkte fallen zusammen; Windungssinn des 1. Querschnitts bleibt erhalten.");
    for (let i = 0; i < n; i++) {
      const wn = info[i].n;
      let sc;
      if (i === 0) sc = ref0 === null ? 1 : dot(wn, ref0);
      else {
        sc = dot(wn, nEffs[i - 1]);
        if (Math.abs(sc) < 1e-3) { const st = sub(info[i].c, info[i - 1].c); if (norm(st) > tolD) sc = dot(wn, st); }
      }
      const flip = sc < 0;
      korr.push(flip);
      if (flip) hinweise.push("Querschnitt " + (i + 1) + ": Windungssinn war gegen die Loft-Richtung und wurde umgekehrt.");
      nEffs.push(flip ? mul(wn, -1) : wn);
    }

    // 3) Nahtpunkt je Querschnitt: Naht-Richtung/-Lage des Vorgängers wird rotationsminimierend in die neue Ebene transportiert
    //    (relativ zum Referenzradius rho), dann Ellipse: Parameter exakt aus der Richtung; Spline: nächster Kurvenpunkt.
    let prevRel = null, prevN = null; // normierter Naht-Vektor (Schwerpunkt→Naht)/rho in der Ebene des Vorgängers
    const specs = [], naehte = [];
    for (let i = 0; i < n; i++) {
      const { q, c } = info[i];
      const nEff = nEffs[i];
      const trans = prevRel === null ? null : transportiere(prevRel, prevN, nEff);
      const hatZiel = trans !== null && finite3(trans) && norm(trans) > 1e-9;
      let rel = null;

      if (q.art === "ellipse") {
        const X = unit(perp(unit(q.xAchse), unit(q.normale)));
        const N0 = unit(q.normale);
        let u = X, ru = q.a, rv = q.b;
        if (q.a < q.b) { u = unit(cross(N0, X)); ru = q.b; rv = q.a; }
        const v = cross(nEff, u); // Ellipse läuft immer in nEff-Richtung um: Frame (c, nEff, u)
        const rho = Math.sqrt((ru * ru + rv * rv) / 2);
        // Zielrichtung: erster Querschnitt = vom Nutzer gelieferte xAchse, sonst transportierte Vorgängernaht
        const s = hatZiel ? unit(trans) : unit(perp(X, nEff));
        const phi = Math.atan2(dot(s, v), dot(s, u));
        let t0 = Math.atan2(ru * Math.sin(phi), rv * Math.cos(phi)); // Parameter des Ellipsenpunkts in Richtung s
        t0 = ((t0 % TWO_PI) + TWO_PI) % TWO_PI;
        const off = add(mul(u, ru * Math.cos(t0)), mul(v, rv * Math.sin(t0)));
        rel = mul(off, 1 / rho);
        specs.push({ art: "ellipse", c, nEff, u, ru, rv, t0 });
        naehte.push(add(c, off));
      } else {
        let P = q.punkte.map((p) => p.slice());
        if (korr[i]) P = [P[0], ...P.slice(1).reverse()];
        const { t, poles } = periodicSplineData(P);
        let rho = 0;
        for (const p of P) rho += norm(perp(sub(p, c), nEff)) ** 2;
        rho = Math.sqrt(rho / P.length);
        const u0 = hatZiel ? naechsterParameter(t, poles, add(c, mul(trans, rho))) : 0;
        const pt = splineWert(t, poles, u0);
        rel = mul(perp(sub(pt, c), nEff), 1 / rho);
        specs.push({ art: "spline", P, t, poles, u0 });
        naehte.push(pt);
      }
      // NaN-Schutz: ist die neue Naht entartet (Nahtpunkt im Schwerpunkt), bleibt die transportierte Vorgängernaht erhalten
      if (rel !== null && finite3(rel) && norm(rel) > 1e-9) { prevRel = rel; prevN = nEff; }
      else if (hatZiel) { prevRel = trans; prevN = nEff; }
    }
    if (!naehte.every(finite3)) throw new LoftFehler("Interner Fehler: Nahtpunkt nicht endlich (NaN) – Querschnitte entartet.");

    // Referenzvolumen für die Plausibilitätsprüfung: Σ Δh·(A1+A2)/2, Δh = Schwerpunktsabstand entlang der mittleren Normalen
    let volumenReferenz = 0;
    for (let i = 1; i < n; i++) {
      const st = sub(info[i].c, info[i - 1].c), nm = add(nEffs[i], nEffs[i - 1]);
      const dh = norm(nm) > 1e-9 ? Math.abs(dot(st, unit(nm))) : norm(st);
      volumenReferenz += dh * (info[i].A + info[i - 1].A) / 2;
    }

    // 4) Drähte bauen
    const ts = own(new oc.BRepOffsetAPI_ThruSections(opt.solid, opt.ruled, tolTS));
    specs.forEach((sp, i) => {
      let edge;
      try {
        if (sp.art === "ellipse") {
          const ax = own(new oc.gp_Ax2(pnt(sp.c), dir(sp.nEff), dir(sp.u)));
          const el = own(new oc.gp_Elips(ax, sp.ru, sp.rv));
          const me = own(new oc.BRepBuilderAPI_MakeEdge(el, sp.t0, sp.t0 + TWO_PI));
          if (!me.IsDone()) throw new Error("MakeEdge(Ellipse) fehlgeschlagen");
          edge = own(me.Edge());
        } else {
          const { t, poles, P, u0 } = sp;
          const N = P.length;
          const pa = own(new oc.NCollection_Array1_gp_Pnt(1, N));
          // OCC-Polindex k entspricht unserem Index (k-3) mod N (empirisch geprüft; zusätzlich Selbsttest unten)
          for (let k = 0; k < N; k++) pa.SetValue(k + 1, pnt(poles[(((k - 3) % N) + N) % N]));
          const ka = own(new oc.NCollection_Array1_double(1, N + 1));
          t.forEach((x, k) => ka.SetValue(k + 1, x));
          const ma = own(new oc.NCollection_Array1_int(1, N + 1));
          for (let k = 1; k <= N + 1; k++) ma.SetValue(k, 1);
          const curve = own(new oc.Geom_BSplineCurve(pa, ka, ma, 3, true));
          // Selbsttest: Kurve muss die Eingabepunkte treffen (schützt vor Pol-Index-Verschiebung); Toleranz skalenrelativ
          P.forEach((p, k) => {
            const q = own(curve.Value(t[k]));
            const dev = Math.hypot(q.X() - p[0], q.Y() - p[1], q.Z() - p[2]);
            if (dev > tolSelbst) throw new Error("Spline verfehlt Stützpunkt " + (k + 1) + " um " + dev);
          });
          // Naht = Kurvenpunkt bei u0: Kurvenursprung verschieben (SetOrigin fügt bei Bedarf einen Knoten ein; die Geometrie bleibt
          // identisch). Ein bloßes Trimmen [u0, u0+L] der periodischen Kurve ist NICHT geeignet – ThruSections liefert dann
          // verfälschte Volumina (gemessen bis 1,3 % daneben, bei Zuordnungsfehlern deutlich mehr).
          if (u0 > 0) curve.SetOrigin(u0, 1e-9 * t[N]);
          const me = own(new oc.BRepBuilderAPI_MakeEdge(curve));
          if (!me.IsDone()) throw new Error("MakeEdge(Spline) fehlgeschlagen");
          edge = own(me.Edge());
        }
        const mw = own(new oc.BRepBuilderAPI_MakeWire(edge));
        if (!mw.IsDone()) throw new Error("MakeWire fehlgeschlagen");
        ts.AddWire(own(mw.Wire()));
      } catch (e) {
        if (e instanceof LoftFehler) throw e;
        throw new LoftFehler("Querschnitt " + (i + 1) + ": Draht konnte nicht erzeugt werden (" + wasmMsg(oc, e) + ").");
      }
    });

    // 5) Loft
    ts.CheckCompatibility(opt.kompatibilitaetPruefen); // false: wir haben Naht/Orientierung selbst ausgerichtet
    ts.SetSmoothing(opt.glatt);
    try {
      ts.Build(own(new oc.Message_ProgressRange()));
    } catch (e) {
      throw new LoftFehler("Loft fehlgeschlagen (BRepOffsetAPI_ThruSections): " + wasmMsg(oc, e));
    }
    if (!ts.IsDone()) throw new LoftFehler("Loft fehlgeschlagen: ThruSections meldet IsDone()=false (Querschnitte inkompatibel oder entartet).");
    ergebnisShape = ts.Shape(); // sofort registriert: ab hier gibt jeder Fehlerpfad es frei
    let shape = ergebnisShape;

    // 6) Volumen / Fläche / Gültigkeit / Plausibilität
    const volOf = (s) => { const g = own(new oc.GProp_GProps()); oc.BRepGProp.VolumeProperties(s, g, 1e-7, false, false); return g.Mass(); };
    let volumen = null;
    if (opt.solid) {
      volumen = volOf(shape);
      if (volumen < 0) { // Solid mit umgekehrter Orientierung -> korrigieren
        const r = shape.Reversed();
        ergebnisShape = r; // erst registrieren, dann das Original löschen
        shape.delete();
        shape = r;
        volumen = volOf(shape);
        hinweise.push("Solid war nach innen orientiert (negatives Volumen) und wurde umgedreht.");
      }
    }
    const gs = own(new oc.GProp_GProps());
    oc.BRepGProp.SurfaceProperties(shape, gs, 1e-7, false);
    const flaeche = gs.Mass();
    const an = own(new oc.BRepCheck_Analyzer(shape, true, false, false));
    const brepGueltig = an.IsValid();
    let plausibel = true;
    if (opt.solid) {
      plausibel = volumenPlausibel(volumen, volumenReferenz);
      if (!plausibel)
        hinweise.push("Volumen " + volumen + " unplausibel (Referenz Σ Δh·(A1+A2)/2 = " + volumenReferenz +
          ", erlaubt 0,5…2×; oder Volumen ≤ 0/NaN): mögliche Verdrillung/Selbstdurchdringung, Ergebnis als ungültig markiert.");
    }
    if (!brepGueltig) hinweise.push("BRepCheck_Analyzer meldet das Ergebnis als ungültig.");
    const gueltig = brepGueltig && plausibel;

    fertig = true;
    return { shape, gueltig, brepGueltig, plausibel, volumen, volumenReferenz, flaeche, orientierungKorrigiert: korr, naehte, hinweise };
  } catch (e) {
    if (e instanceof LoftFehler) throw e;
    throw new LoftFehler("Unerwarteter Fehler beim Loft: " + wasmMsg(oc, e));
  } finally {
    if (!fertig && ergebnisShape) { try { ergebnisShape.delete(); } catch (_) { /* schon freigegeben */ } }
    for (let i = gc.length - 1; i >= 0; i--) { try { gc[i].delete(); } catch (_) { /* schon freigegeben */ } }
  }
}

export default loft;
