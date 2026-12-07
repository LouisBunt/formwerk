// loft.cpp – siehe loft.hpp. Port von loft.mjs (Version 2, Zeile für Zeile gleiche Regeln, siehe AENDERUNGEN.md).
#include "loft.hpp"
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepGProp.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <GProp_GProps.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Message_ProgressRange.hxx>
#include <Standard_Failure.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <TopoDS_Wire.hxx>
#include <gp_Ax2.hxx>
#include <gp_Dir.hxx>
#include <gp_Elips.hxx>
#include <gp_Pnt.hxx>
#include <algorithm>
#include <cmath>
#include <limits>
#include <sstream>
#include <stdexcept>

namespace {
using V3 = std::array<double, 3>;
const double TWO_PI = 2 * M_PI, EPS = 1e-9;

struct LoftFehler { std::string msg; };

V3 sub(const V3 &a, const V3 &b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
V3 add(const V3 &a, const V3 &b) { return {a[0] + b[0], a[1] + b[1], a[2] + b[2]}; }
V3 mul(const V3 &a, double s) { return {a[0] * s, a[1] * s, a[2] * s}; }
double dot(const V3 &a, const V3 &b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
V3 cross(const V3 &a, const V3 &b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
double norm(const V3 &a) { return std::hypot(a[0], a[1], a[2]); }
V3 unit(const V3 &a) { double n = norm(a); return {a[0] / n, a[1] / n, a[2] / n}; }
V3 perp(const V3 &v, const V3 &n) { return sub(v, mul(n, dot(v, n))); }
bool finite3(const V3 &v) { return std::isfinite(v[0]) && std::isfinite(v[1]) && std::isfinite(v[2]); }

V3 centroid(const std::vector<V3> &P) {
  V3 s{0, 0, 0};
  for (auto &p : P) s = add(s, p);
  return mul(s, 1.0 / P.size());
}
V3 newell(const std::vector<V3> &P) {
  V3 s{0, 0, 0};
  for (size_t i = 0; i < P.size(); i++) s = add(s, cross(P[i], P[(i + 1) % P.size()]));
  return mul(s, 0.5);
}
// Flächenschwerpunkt des Polygons (Dreiecksfächer ab P[0], vorzeichenbehaftet entlang wn).
V3 flaechenSchwerpunkt(const std::vector<V3> &P, const V3 &wn) {
  double A = 0;
  V3 s{0, 0, 0};
  for (size_t i = 1; i + 1 < P.size(); i++) {
    const double a = 0.5 * dot(cross(sub(P[i], P[0]), sub(P[i + 1], P[0])), wn);
    A += a;
    s = add(s, mul(add(add(P[0], P[i]), P[i + 1]), a / 3));
  }
  return std::fabs(A) < 1e-300 ? centroid(P) : mul(s, 1 / A);
}
// Rotationsminimierender Transport (Rodrigues um nVon × nNach); antiparallel: v bleibt (Drehung um π um v).
V3 transportiere(const V3 &v, const V3 &nVon, const V3 &nNach) {
  const V3 ax = cross(nVon, nNach);
  const double s = norm(ax), c = dot(nVon, nNach);
  if (s < 1e-12) return v;
  const V3 k = mul(ax, 1 / s);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}
// Modellgröße D = Diagonale der Bounding-Box aller (wohlgeformten) Stützgrößen; Basis aller skalenrelativen Toleranzen.
double modellGroesse(const std::vector<Querschnitt> &qs) {
  double lo[3] = {INFINITY, INFINITY, INFINITY}, hi[3] = {-INFINITY, -INFINITY, -INFINITY};
  auto ein = [&](const V3 &p, double r) { for (int k = 0; k < 3; k++) { lo[k] = std::min(lo[k], p[k] - r); hi[k] = std::max(hi[k], p[k] + r); } };
  for (auto &q : qs) {
    if (q.art == Querschnitt::Ellipse) {
      if (finite3(q.mitte) && std::isfinite(q.a) && std::isfinite(q.b) && q.a > 0 && q.b > 0) ein(q.mitte, std::max(q.a, q.b));
    } else if (q.art == Querschnitt::Spline) {
      for (auto &p : q.punkte) if (finite3(p)) ein(p, 0);
    }
  }
  if (!std::isfinite(lo[0])) return 1;
  const double D = std::hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  return D > 0 ? D : 1;
}

// JS: "Zahl" + String(n): ganze Zahlen ohne Nachkomma
std::string S(size_t n) { return std::to_string(n); }

double validiere(const std::vector<Querschnitt> &qs) {
  if (qs.size() < 2)
    throw LoftFehler{"Ein Loft benötigt mindestens 2 Querschnitte, übergeben wurden " + S(qs.size()) + "."};
  const double D = modellGroesse(qs);
  for (size_t i = 0; i < qs.size(); i++) {
    const Querschnitt &q = qs[i];
    const std::string n = "Querschnitt " + S(i + 1) + ": ";
    if (q.art == Querschnitt::Ellipse) {
      const char *names[3] = {"mitte", "normale", "xAchse"};
      const V3 *vs[3] = {&q.mitte, &q.normale, &q.xAchse};
      for (int k = 0; k < 3; k++)
        if (!finite3(*vs[k])) throw LoftFehler{n + "'" + names[k] + "' muss ein Array aus 3 endlichen Zahlen sein."};
      const char *hn[2] = {"a", "b"};
      const double hv[2] = {q.a, q.b};
      for (int k = 0; k < 2; k++)
        if (!(std::isfinite(hv[k]) && hv[k] > 0))
          throw LoftFehler{n + "Halbachse '" + hn[k] + "' muss eine endliche Zahl > 0 sein."};
      if (norm(q.normale) < EPS) throw LoftFehler{n + "'normale' darf nicht der Nullvektor sein."};
      if (norm(q.xAchse) < EPS) throw LoftFehler{n + "'xAchse' darf nicht der Nullvektor sein."};
      const V3 nn = unit(q.normale);
      if (norm(perp(unit(q.xAchse), nn)) < 1e-6)
        throw LoftFehler{n + "'xAchse' darf nicht parallel zur 'normale' sein."};
    } else if (q.art == Querschnitt::Spline) {
      if (q.punkte.size() < 3) throw LoftFehler{n + "Ein geschlossener Spline braucht mindestens 3 Punkte."};
      for (size_t j = 0; j < q.punkte.size(); j++)
        if (!finite3(q.punkte[j]))
          throw LoftFehler{n + "Punkt " + S(j + 1) + " muss ein Array aus 3 endlichen Zahlen sein."};
      const auto &P = q.punkte;
      for (size_t j = 0; j < P.size(); j++) {
        const V3 &nx = P[(j + 1) % P.size()];
        if (norm(sub(P[j], nx)) < 1e-8 * D) // skalenrelativ (früher absolut 1e-7)
          throw LoftFehler{n + "Punkt " + S(j + 1) + " und Punkt " + S((j + 1) % P.size() + 1) +
                           " fallen zusammen (bei geschlossenen Splines den Startpunkt nicht am Ende wiederholen)."};
      }
      const V3 c = centroid(P);
      double mx = 0;
      for (auto &p : P) { double d = norm(sub(p, c)); mx = std::max(mx, d * d); }
      if (norm(newell(P)) < 1e-9 * mx)
        throw LoftFehler{n + "Die Punkte spannen keine Fläche auf (kollinear), Querschnitt ist entartet."};
    } else {
      throw LoftFehler{n + "Unbekannte Art '" + S((size_t)(int)q.art) + "' (erlaubt: 'ellipse', 'spline')."};
    }
  }
  return D;
}

std::string occMsg(const Standard_Failure &e) {
  std::string typ = e.DynamicType()->Name();
  const char *t = e.GetMessageString();
  return typ + ((t && *t) ? std::string(": ") + t : std::string());
}

struct Spec {
  bool ellipse;
  V3 c, nEff, u;
  double ru = 0, rv = 0, t0 = 0, u0 = 0;
  std::vector<V3> P, poles;
  std::vector<double> t;
};

// ---------- Periodischer kubischer Interpolationsspline (Port von periodicSplineData in loft.mjs) ----------
// Warum nicht GeomAPI_Interpolate: gemessen (OCCT 7.6.3, 16 Punkte auf Ellipse, zentripetale Parameter als Parameters-Array
// übergeben) liefert es einen ANDEREN Knotenvektor (Mehrfachknoten 2 an Anfang/Ende, übrige Knoten nicht = Parameter) und
// damit eine andere Kurve zwischen den Stützpunkten. Die JS-Kurve (C2-periodisch, Knoten = Parameter t[k]) wird identisch nachgerechnet.
std::vector<double> chordParams(const std::vector<V3> &P) {
  std::vector<double> t{0};
  for (size_t i = 0; i < P.size(); i++) t.push_back(t[i] + std::sqrt(norm(sub(P[(i + 1) % P.size()], P[i]))));
  return t;
}
std::vector<V3> solveDense(std::vector<std::vector<double>> A, const std::vector<V3> &B) { // A: n×n, B: n×3 (Gauß, Spaltenpivot)
  const int n = (int)A.size(), m = 3;
  std::vector<std::vector<double>> M(n, std::vector<double>(n + m));
  for (int i = 0; i < n; i++) { for (int j = 0; j < n; j++) M[i][j] = A[i][j]; for (int j = 0; j < m; j++) M[i][n + j] = B[i][j]; }
  for (int c = 0; c < n; c++) {
    int p = c;
    for (int r = c + 1; r < n; r++) if (std::fabs(M[r][c]) > std::fabs(M[p][c])) p = r;
    if (std::fabs(M[p][c]) < 1e-14) throw LoftFehler{"Spline-Interpolation singulär (Punkte ungünstig verteilt)."};
    std::swap(M[c], M[p]);
    for (int r = c + 1; r < n; r++) {
      const double f = M[r][c] / M[c][c];
      if (f != 0) for (int k = c; k < n + m; k++) M[r][k] -= f * M[c][k];
    }
  }
  std::vector<V3> X(n, V3{0, 0, 0});
  for (int r = n - 1; r >= 0; r--)
    for (int j = 0; j < m; j++) {
      double s = M[r][n + j];
      for (int k = r + 1; k < n; k++) s -= M[r][k] * X[k][j];
      X[r][j] = s / M[r][r];
    }
  return X;
}
// Knoten u(k) = t[k mod N] + floor(k/N)*L
double knotAt(const std::vector<double> &t, long k) {
  const long N = (long)t.size() - 1;
  const long q = (long)std::floor((double)k / (double)N);
  return t[k - q * N] + q * t[N];
}
std::array<double, 4> basis3(const std::vector<double> &t, long m, double x) {
  double left[4] = {0}, right[4] = {0};
  std::vector<double> N{1};
  for (int j = 1; j <= 3; j++) {
    left[j] = x - knotAt(t, m + 1 - j);
    right[j] = knotAt(t, m + j) - x;
    double saved = 0;
    std::vector<double> nn(j + 1, 0.0);
    for (int r = 0; r < j; r++) {
      const double tmp = N[r] / (right[r + 1] + left[j - r]);
      nn[r] = saved + right[r + 1] * tmp;
      saved = left[j - r] * tmp;
    }
    nn[j] = saved;
    N = nn;
  }
  return {N[0], N[1], N[2], N[3]};
}
std::vector<V3> periodicPoles(const std::vector<V3> &P, const std::vector<double> &t) {
  const int N = (int)P.size();
  std::vector<std::vector<double>> A(N, std::vector<double>(N, 0.0));
  for (int r = 0; r < N; r++) {
    const auto b = basis3(t, r, t[r]);
    for (int k = 0; k < 4; k++) A[r][(((r - 3 + k) % N) + N) % N] += b[k];
  }
  return solveDense(A, P);
}
// Punkt der Splinekurve bei Parameter x (reine Mathematik, identisch zur OCC-Kurve)
V3 splineWert(const std::vector<double> &t, const std::vector<V3> &poles, double x) {
  const long N = (long)t.size() - 1;
  const double L = t[N];
  x = x - std::floor(x / L) * L;
  long m = 0;
  for (long k = 0; k < N; k++) if (t[k] <= x) m = k;
  const auto b = basis3(t, m, x);
  V3 s{0, 0, 0};
  for (int k = 0; k < 4; k++) s = add(s, mul(poles[(((m - 3 + k) % N) + N) % N], b[k]));
  return s;
}
// Parameter des Kurvenpunkts mit minimalem Abstand zu Z (dichte Abtastung + Goldener Schnitt)
double naechsterParameter(const std::vector<double> &t, const std::vector<V3> &poles, const V3 &Z) {
  const long N = (long)t.size() - 1, M = 64 * N;
  const double L = t[N];
  auto f = [&](double x) { return norm(sub(splineWert(t, poles, x), Z)); };
  long bj = 0;
  double bf = INFINITY;
  for (long j = 0; j < M; j++) { const double v = f(L * (double)j / (double)M); if (v < bf) { bf = v; bj = j; } }
  double lo = L * (double)(bj - 1) / (double)M, hi = L * (double)(bj + 1) / (double)M;
  const double g = (std::sqrt(5.0) - 1) / 2;
  double x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo), f1 = f(x1), f2 = f(x2);
  for (int it = 0; it < 80; it++) {
    if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = f(x1); }
    else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = f(x2); }
  }
  double u0 = 0.5 * (lo + hi);
  u0 = u0 - std::floor(u0 / L) * L;
  if (L - u0 < 1e-12 * L) u0 = 0;
  return u0;
}
} // namespace

bool loftVolumenPlausibel(double volumen, double referenz) {
  if (!std::isfinite(volumen) || !(volumen > 0)) return false;
  if (!(referenz > 0)) return true;
  return volumen >= 0.5 * referenz && volumen <= 2 * referenz;
}

TopoDS_Shape loftBauenEx(const std::vector<Querschnitt> &qs, const LoftOptionen &opt, std::string &fehler, LoftInfo *infoOut) {
  fehler.clear();
  if (infoOut) *infoOut = LoftInfo(); // Fehlerpfade hinterlassen keine veralteten Werte
  try {
    if (!(std::isfinite(opt.approxTol) && opt.approxTol >= 0))
      throw LoftFehler{"Option 'approxTol' muss null (automatisch, skalenrelativ) oder eine endliche Zahl > 0 sein."};
    const double D = validiere(qs);
    const double tolD = 1e-9 * D, tolSelbst = 1e-7 * D, tolTS = opt.approxTol > 0 ? opt.approxTol : 5e-8 * D;
    LoftInfo res;
    auto &hinweise = res.hinweise;
    const size_t n = qs.size();

    // 1) Deskriptoren: Flächenschwerpunkt, Windungsnormale, Fläche
    struct Info { const Querschnitt *q; V3 c, n; double A; };
    std::vector<Info> info;
    for (auto &q : qs) {
      if (q.art == Querschnitt::Ellipse) info.push_back(Info{&q, q.mitte, unit(q.normale), M_PI * q.a * q.b});
      else {
        const V3 wn = unit(newell(q.punkte));
        info.push_back(Info{&q, flaechenSchwerpunkt(q.punkte, wn), wn, norm(newell(q.punkte))});
      }
    }

    // 2) Orientierung lokal und kettenartig
    std::vector<V3> nEffs;
    bool haveRef0 = false;
    V3 ref0{0, 0, 0};
    for (size_t j = 1; j < n && !haveRef0; j++) { const V3 st = sub(info[j].c, info[0].c); if (norm(st) > tolD) { ref0 = st; haveRef0 = true; } }
    if (!haveRef0) hinweise.push_back("Alle Querschnittsschwerpunkte fallen zusammen; Windungssinn des 1. Querschnitts bleibt erhalten.");
    for (size_t i = 0; i < n; i++) {
      const V3 wn = info[i].n;
      double sc;
      if (i == 0) sc = haveRef0 ? dot(wn, ref0) : 1;
      else {
        sc = dot(wn, nEffs[i - 1]);
        if (std::fabs(sc) < 1e-3) { const V3 st = sub(info[i].c, info[i - 1].c); if (norm(st) > tolD) sc = dot(wn, st); }
      }
      const bool flip = sc < 0;
      res.orientierungKorrigiert.push_back(flip);
      if (flip) hinweise.push_back("Querschnitt " + S(i + 1) + ": Windungssinn war gegen die Loft-Richtung und wurde umgekehrt.");
      nEffs.push_back(flip ? mul(wn, -1) : wn);
    }

    // 3) Nahtpunkt je Querschnitt (Rotationstransport; Ellipse: Parameter aus Richtung; Spline: nächster Kurvenpunkt)
    bool havePrev = false;
    V3 prevRel{0, 0, 0}, prevN{0, 0, 0};
    std::vector<Spec> specs;
    for (size_t i = 0; i < n; i++) {
      const Querschnitt &q = *info[i].q;
      const V3 c = info[i].c;
      const V3 nEff = nEffs[i];
      V3 trans{0, 0, 0};
      bool hatZiel = false;
      if (havePrev) { trans = transportiere(prevRel, prevN, nEff); hatZiel = finite3(trans) && norm(trans) > 1e-9; }
      V3 rel{0, 0, 0};
      Spec sp;
      if (q.art == Querschnitt::Ellipse) {
        const V3 N0 = unit(q.normale);
        const V3 X = unit(perp(unit(q.xAchse), N0));
        V3 u = X;
        double ru = q.a, rv = q.b;
        if (q.a < q.b) { u = unit(cross(N0, X)); ru = q.b; rv = q.a; }
        const V3 v = cross(nEff, u);
        const double rho = std::sqrt((ru * ru + rv * rv) / 2);
        const V3 s = hatZiel ? unit(trans) : unit(perp(X, nEff));
        const double phi = std::atan2(dot(s, v), dot(s, u));
        double t0 = std::atan2(ru * std::sin(phi), rv * std::cos(phi));
        t0 = std::fmod(std::fmod(t0, TWO_PI) + TWO_PI, TWO_PI);
        const V3 off = add(mul(u, ru * std::cos(t0)), mul(v, rv * std::sin(t0)));
        rel = mul(off, 1 / rho);
        sp.ellipse = true; sp.c = c; sp.nEff = nEff; sp.u = u; sp.ru = ru; sp.rv = rv; sp.t0 = t0;
        res.naehte.push_back(add(c, off));
      } else {
        std::vector<V3> P = q.punkte;
        if (res.orientierungKorrigiert[i]) std::reverse(P.begin() + 1, P.end());
        sp.t = chordParams(P);
        sp.poles = periodicPoles(P, sp.t);
        double rho = 0;
        for (auto &p : P) { const double w = norm(perp(sub(p, c), nEff)); rho += w * w; }
        rho = std::sqrt(rho / P.size());
        const double u0 = hatZiel ? naechsterParameter(sp.t, sp.poles, add(c, mul(trans, rho))) : 0;
        const V3 pt = splineWert(sp.t, sp.poles, u0);
        rel = mul(perp(sub(pt, c), nEff), 1 / rho);
        sp.ellipse = false; sp.c = c; sp.nEff = nEff; sp.P = P; sp.u0 = u0;
        res.naehte.push_back(pt);
      }
      specs.push_back(sp);
      // NaN-Schutz: entartete neue Naht -> transportierte Vorgängernaht bleibt erhalten
      if (finite3(rel) && norm(rel) > 1e-9) { prevRel = rel; prevN = nEff; havePrev = true; }
      else if (hatZiel) { prevRel = trans; prevN = nEff; }
    }
    for (auto &p : res.naehte)
      if (!finite3(p)) throw LoftFehler{"Interner Fehler: Nahtpunkt nicht endlich (NaN) – Querschnitte entartet."};

    // Referenzvolumen: Σ Δh·(A1+A2)/2
    for (size_t i = 1; i < n; i++) {
      const V3 st = sub(info[i].c, info[i - 1].c), nm = add(nEffs[i], nEffs[i - 1]);
      const double dh = norm(nm) > 1e-9 ? std::fabs(dot(st, unit(nm))) : norm(st);
      res.volumenReferenz += dh * (info[i].A + info[i - 1].A) / 2;
    }

    // 4) Drähte
    BRepOffsetAPI_ThruSections ts(opt.solid, opt.ruled, tolTS);
    for (size_t i = 0; i < specs.size(); i++) {
      const Spec &sp = specs[i];
      try {
        TopoDS_Edge edge;
        if (sp.ellipse) {
          gp_Ax2 ax(gp_Pnt(sp.c[0], sp.c[1], sp.c[2]), gp_Dir(sp.nEff[0], sp.nEff[1], sp.nEff[2]),
                    gp_Dir(sp.u[0], sp.u[1], sp.u[2]));
          gp_Elips el(ax, sp.ru, sp.rv);
          BRepBuilderAPI_MakeEdge me(el, sp.t0, sp.t0 + TWO_PI);
          if (!me.IsDone()) throw std::runtime_error("MakeEdge(Ellipse) fehlgeschlagen");
          edge = me.Edge();
        } else {
          const int N = (int)sp.P.size();
          const std::vector<double> &t = sp.t;
          const std::vector<V3> &poles = sp.poles;
          // OCC-Polindex k entspricht eigenem Index (k-3) mod N (wie JS, dort empirisch geprüft; Selbsttest unten)
          TColgp_Array1OfPnt pa(1, N);
          for (int k = 0; k < N; k++) { const V3 &pl = poles[(((k - 3) % N) + N) % N]; pa.SetValue(k + 1, gp_Pnt(pl[0], pl[1], pl[2])); }
          TColStd_Array1OfReal ka(1, N + 1);
          for (int k = 0; k <= N; k++) ka.SetValue(k + 1, t[k]);
          TColStd_Array1OfInteger ma(1, N + 1);
          ma.Init(1);
          Handle(Geom_BSplineCurve) curve = new Geom_BSplineCurve(pa, ka, ma, 3, Standard_True);
          for (int k = 0; k < N; k++) {
            gp_Pnt q = curve->Value(t[k]);
            double dev = std::hypot(q.X() - sp.P[k][0], q.Y() - sp.P[k][1], q.Z() - sp.P[k][2]);
            if (dev > tolSelbst) {
              std::ostringstream os; os << "Spline verfehlt Stützpunkt " << (k + 1) << " um " << dev;
              throw std::runtime_error(os.str());
            }
          }
          // Naht = Kurvenpunkt bei u0: Kurvenursprung verschieben (SetOrigin fügt bei Bedarf einen Knoten ein; Geometrie identisch).
          // Bloßes Trimmen [u0, u0+L] der periodischen Kurve verfälscht das ThruSections-Ergebnis (s. loft.mjs).
          if (sp.u0 > 0) curve->SetOrigin(sp.u0, 1e-9 * t[N]);
          BRepBuilderAPI_MakeEdge me(curve);
          if (!me.IsDone()) throw std::runtime_error("MakeEdge(Spline) fehlgeschlagen");
          edge = me.Edge();
        }
        BRepBuilderAPI_MakeWire mw(edge);
        if (!mw.IsDone()) throw std::runtime_error("MakeWire fehlgeschlagen");
        ts.AddWire(mw.Wire());
      } catch (const Standard_Failure &e) {
        throw LoftFehler{"Querschnitt " + S(i + 1) + ": Draht konnte nicht erzeugt werden (" + occMsg(e) + ")."};
      } catch (const std::exception &e) {
        throw LoftFehler{"Querschnitt " + S(i + 1) + ": Draht konnte nicht erzeugt werden (" + e.what() + ")."};
      }
    }

    // 5) Loft
    ts.CheckCompatibility(opt.kompatibilitaetPruefen);
    ts.SetSmoothing(opt.glatt);
    try {
      ts.Build(Message_ProgressRange());
    } catch (const Standard_Failure &e) {
      throw LoftFehler{"Loft fehlgeschlagen (BRepOffsetAPI_ThruSections): " + occMsg(e)};
    }
    if (!ts.IsDone())
      throw LoftFehler{"Loft fehlgeschlagen: ThruSections meldet IsDone()=false (Querschnitte inkompatibel oder entartet)."};
    TopoDS_Shape shape = ts.Shape();

    // 6) Volumen / Fläche / Gültigkeit / Plausibilität
    auto volOf = [](const TopoDS_Shape &s) { GProp_GProps g; BRepGProp::VolumeProperties(s, g, 1e-7, false, false); return g.Mass(); };
    if (opt.solid) {
      res.volumen = volOf(shape);
      res.hatVolumen = true;
      if (res.volumen < 0) {
        shape = shape.Reversed();
        res.volumen = volOf(shape);
        hinweise.push_back("Solid war nach innen orientiert (negatives Volumen) und wurde umgedreht.");
      }
    }
    GProp_GProps gs;
    BRepGProp::SurfaceProperties(shape, gs, 1e-7, false);
    res.flaeche = gs.Mass();
    BRepCheck_Analyzer an(shape, true, false);
    res.brepGueltig = an.IsValid();
    res.plausibel = true;
    if (opt.solid) {
      res.plausibel = loftVolumenPlausibel(res.volumen, res.volumenReferenz);
      if (!res.plausibel) {
        std::ostringstream os;
        os << "Volumen " << res.volumen << " unplausibel (Referenz " << res.volumenReferenz
           << ", erlaubt 0,5…2×; oder Volumen ≤ 0/NaN): mögliche Verdrillung/Selbstdurchdringung, Ergebnis als ungültig markiert.";
        hinweise.push_back(os.str());
      }
    }
    if (!res.brepGueltig) hinweise.push_back("BRepCheck_Analyzer meldet das Ergebnis als ungültig.");
    res.gueltig = res.brepGueltig && res.plausibel;
    if (opt.strikt && !res.gueltig)
      throw LoftFehler{res.brepGueltig ? "Loft-Ergebnis ist unplausibel (Volumen außerhalb 0,5…2× der Referenz oder ≤ 0)."
                                       : "Loft-Ergebnis ist laut BRepCheck_Analyzer ungültig."};
    if (infoOut) *infoOut = res;
    return shape;
  } catch (const LoftFehler &e) {
    fehler = e.msg;
  } catch (const Standard_Failure &e) {
    fehler = "Unerwarteter Fehler beim Loft: " + occMsg(e);
  } catch (const std::exception &e) {
    fehler = std::string("Unerwarteter Fehler beim Loft: ") + e.what();
  }
  if (infoOut) *infoOut = LoftInfo();
  return TopoDS_Shape();
}

TopoDS_Shape loftBauen(const std::vector<Querschnitt> &q, bool solid, bool ruled, std::string &fehler) {
  LoftOptionen o;
  o.solid = solid;
  o.ruled = ruled;
  return loftBauenEx(q, o, fehler, nullptr);
}
