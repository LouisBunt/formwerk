#include "kernel.hpp"
#include <thread>
#include <cstdlib>
#include <chrono>
#ifdef __linux__
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <fstream>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <unistd.h>
#endif
#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepAlgoAPI_Splitter.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRep_Builder.hxx>
#include <TopoDS_Compound.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include "loft.hpp"
#include <BRepCheck_Analyzer.hxx>
#include <Standard_Failure.hxx>
#include <BRepFilletAPI_MakeChamfer.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepOffsetAPI_DraftAngle.hxx>
#include <BRepOffsetAPI_MakeOffsetShape.hxx>
#include <BRepOffsetAPI_MakePipeShell.hxx>
#include <BRepOffsetAPI_MakeThickSolid.hxx>
#include <HLRAlgo_Projector.hxx>
#include <HLRBRep_Algo.hxx>
#include <HLRBRep_HLRToShape.hxx>
#include <BRepBuilderAPI_TransitionMode.hxx>
#include <BRepOffset_MakeOffset.hxx>
#include <BRepBuilderAPI_MakeSolid.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <ShapeFix_Solid.hxx>
#include <BRepLib.hxx>
#include <BRepTools.hxx>
#include <GProp_GProps.hxx>
#include <BRepGProp.hxx>
#include <Precision.hxx>
#include <BRepTools_History.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCone.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GC_MakeArcOfCircle.hxx>
#include <GeomAPI_Interpolate.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_BezierCurve.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <Geom2d_Line.hxx>
#include <gp_Dir2d.hxx>
#include <gp_Pnt2d.hxx>
#include <TColgp_HArray1OfPnt.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_ListIteratorOfListOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopoDS.hxx>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <gp_Ax2.hxx>
#include <gp_Ax3.hxx>
#include <gp_Circ.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Elips.hxx>
#include <gp_Pln.hxx>
#include <map>
#include <memory>
#include <limits>
#include <set>
#include <tuple>

namespace fw {
namespace {
double number(const Json &j, const char *key, bool positive = false) {
  const auto &v = j.at(key);
  if (!v.is_number() || !std::isfinite(v.get<double>()) ||
      (positive && v.get<double>() <= 0))
    throw Error("ungueltige_eingabe",
                std::string("Ungültiger Zahlenwert: ") + key);
  return v.get<double>();
}
void done(BRepBuilderAPI_MakeShape &op) {
  if (!op.IsDone())
    throw Error("geometrie_fehlgeschlagen",
                "Die Geometrieoperation lieferte kein Ergebnis.");
  // The final shape is validated once by Kernel::add, after simplification.
}
gp_Dir direction(const Json &j) {
  auto v = vector(j);
  // hypot statt SquareMagnitude: endliche, aber riesige Komponenten liefen
  // sonst über (wie Math.hypot im WASM-Adapter).
  const double length = std::hypot(v.X(), v.Y(), v.Z());
  if (length < 1e-10)
    throw Error("ungueltige_eingabe",
                "Die Richtung darf kein Nullvektor sein.");
  return gp_Dir(v / length);
}
constexpr double pi = 3.14159265358979323846;
// Grenzen für „drehen“ in mm, identisch zu DREHEN_TOLERANZ/DREHEN_ACHSE in formwerk/src/kern2/protokoll.ts:
// Abstand der Achse zur Profilebene bzw. „auf der Achse“ (Precision::Confusion – ab da sieht MakeRevol einen
// echten Abstand). drehNaehe: näher an der Achse gilt eine nur abgetastete Kurve als unsicher (wie DREH_NAEHE).
constexpr double drehToleranz = 1e-6, drehAchse = 1e-7, drehNaehe = 1e-3;
// Achsabstand s = (P − a)·u längs einer Profilkante (in der Ebene, mit Vorzeichen), wie AchsBereich im WASM-Adapter.
struct AxisRange {
  double low = std::numeric_limits<double>::infinity(), high = -low;
  bool uncertain = false; // Lage zur Achse nicht sicher entschieden → Ergebnis entscheidet
  bool segment = false;   // Strecke: Enden in der Ebene (s, h), h = Höhe längs der Achse
  bool conic = false;     // Kreis oder Ellipse
  std::array<double, 4> ends{};
};
// Exakt: Strecken über ihre Enden, Kreise und Ellipsen zusätzlich über ihre Extremstellen. B-Spline und Bézier:
// Stützstellen je Knotenintervall (2·Grad + 2, zusammen mindestens 64); reichen die Pole (die Kurve liegt in ihrer
// konvexen Hülle) über die Achse, ohne dass eine Stützstelle es tut, werden die Extremstellen nachgeschärft – bleibt
// die Kurve dann diesseits, ist die Kante unsicher. Andere Kurven: 64 Stützstellen, nachgeschärft und unsicher,
// sobald sie der Achse näher als drehNaehe kommen. Stützstellen und Schritte gleich wie im WASM-Adapter.
AxisRange axisBounds(const TopoDS_Edge &edge, const gp_Pnt &a, const gp_Vec &u,
                     const gp_Vec &d) {
  BRepAdaptor_Curve c(edge);
  const double first = c.FirstParameter(), last = c.LastParameter();
  AxisRange out;
  auto value = [&](double t) { return gp_Vec(a, c.Value(t)).Dot(u); };
  const auto type = c.GetType();
  if (type == GeomAbs_Line) {
    const gp_Vec p0(a, c.Value(first)), p1(a, c.Value(last));
    out.ends = {p0.Dot(u), p0.Dot(d), p1.Dot(u), p1.Dot(d)};
    out.low = std::min(out.ends[0], out.ends[2]);
    out.high = std::max(out.ends[0], out.ends[2]);
    out.segment = true;
    return out;
  }
  if (type == GeomAbs_Circle || type == GeomAbs_Ellipse) {
    // P(t) = O + A·cos t·X + B·sin t·Y → Extremstellen von s bei atan2(B·(Y·u), A·(X·u)) und + π
    gp_Dir x, y;
    double major = 1, minor = 1;
    if (type == GeomAbs_Circle) {
      const auto circle = c.Circle();
      x = circle.XAxis().Direction();
      y = circle.YAxis().Direction();
    } else {
      const auto ellipse = c.Ellipse();
      x = ellipse.XAxis().Direction();
      y = ellipse.YAxis().Direction();
      major = ellipse.MajorRadius();
      minor = ellipse.MinorRadius();
    }
    const double t = std::atan2(minor * gp_Vec(y).Dot(u), major * gp_Vec(x).Dot(u));
    std::vector<double> ts = {first, last};
    for (double extremum : {t, t + pi}) {
      double offset = std::fmod(extremum - first, 2 * pi);
      if (offset < 0)
        offset += 2 * pi;
      if (first + offset <= last)
        ts.push_back(first + offset);
    }
    for (double parameter : ts) {
      const double s = value(parameter);
      out.low = std::min(out.low, s);
      out.high = std::max(out.high, s);
    }
    out.conic = true;
    return out;
  }
  // Pole begrenzen B-Spline und Bézier (konvexe Hülle; rational mit positiven Gewichten ebenso)
  bool hull = false;
  double hullLow = std::numeric_limits<double>::infinity(), hullHigh = -hullLow;
  std::vector<double> bounds = {first, last};
  int perInterval = 64;
  if (type == GeomAbs_BSplineCurve || type == GeomAbs_BezierCurve) {
    hull = true;
    auto pole = [&](const gp_Pnt &p) {
      const double s = gp_Vec(a, p).Dot(u);
      hullLow = std::min(hullLow, s);
      hullHigh = std::max(hullHigh, s);
    };
    int degree;
    if (type == GeomAbs_BSplineCurve) {
      const auto spline = c.BSpline(); // mit der Lage der Kante
      for (int i = 1; i <= spline->NbPoles(); ++i)
        pole(spline->Pole(i));
      bounds = {first};
      for (int i = 1; i <= spline->NbKnots(); ++i)
        if (spline->Knot(i) > first && spline->Knot(i) < last)
          bounds.push_back(spline->Knot(i));
      bounds.push_back(last);
      degree = spline->Degree();
    } else {
      const auto bezier = c.Bezier();
      for (int i = 1; i <= bezier->NbPoles(); ++i)
        pole(bezier->Pole(i));
      degree = bezier->Degree();
    }
    perInterval = std::max(2 * degree + 2,
                           int(std::ceil(64.0 / double(bounds.size() - 1))));
  }
  std::vector<double> ts, ss;
  for (size_t i = 0; i + 1 < bounds.size(); ++i) {
    const double lo = bounds[i], hi = bounds[i + 1];
    ts.push_back(lo);
    for (int k = 1; k <= perInterval; ++k)
      ts.push_back(lo + (hi - lo) * k / (perInterval + 1));
  }
  ts.push_back(last);
  for (double parameter : ts) {
    ss.push_back(value(parameter));
    out.low = std::min(out.low, ss.back());
    out.high = std::max(out.high, ss.back());
  }
  // Nachschärfen: Goldener Schnitt (feste 48 Schritte) zwischen den Nachbarn der 16 kleinsten lokalen Extremstellen
  // von sign·s. Lokal heißt: kein Nachbar ist kleiner (Plateaus zählen mit).
  auto sharpen = [&](double sign) {
    std::vector<size_t> candidates;
    for (size_t i = 0; i < ts.size(); ++i)
      if (!(i > 0 && sign * ss[i - 1] < sign * ss[i]) &&
          !(i + 1 < ts.size() && sign * ss[i + 1] < sign * ss[i]))
        candidates.push_back(i);
    std::stable_sort(candidates.begin(), candidates.end(),
                     [&](size_t x, size_t y) { return sign * ss[x] < sign * ss[y]; });
    const double g = (std::sqrt(5.0) - 1) / 2;
    double best = std::numeric_limits<double>::infinity();
    for (size_t n = 0; n < std::min<size_t>(16, candidates.size()); ++n) {
      const size_t i = candidates[n];
      double lo = ts[i > 0 ? i - 1 : 0], hi = ts[std::min(ts.size() - 1, i + 1)];
      double x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo);
      double f1 = sign * value(x1), f2 = sign * value(x2);
      for (int step = 0; step < 48; ++step) {
        if (f1 <= f2) {
          hi = x2, x2 = x1, f2 = f1, x1 = hi - g * (hi - lo), f1 = sign * value(x1);
        } else {
          lo = x1, x1 = x2, f1 = f2, x2 = lo + g * (hi - lo), f2 = sign * value(x2);
        }
      }
      best = std::min({best, f1, f2});
    }
    return sign * best;
  };
  auto openLow = [&] {
    return (hull ? hullLow < -drehAchse : out.low < drehNaehe) && out.low >= -drehAchse;
  };
  auto openHigh = [&] {
    return (hull ? hullHigh > drehAchse : out.high > -drehNaehe) && out.high <= drehAchse;
  };
  if (openLow())
    out.low = std::min(out.low, sharpen(1));
  if (openHigh())
    out.high = std::max(out.high, sharpen(-1));
  out.uncertain = openLow() || openHigh();
  return out;
}
// Überschneidet sich ein geschlossener Streckenzug selbst? Wie streckenUeberschneiden im WASM-Adapter: jede Ecke
// gehört genau zwei Strecken, Strecken treffen sich nur in gemeinsamen Ecken; jede andere Berührung bis drehAchse
// zählt, auch ein Zurücklaufen auf derselben Geraden.
bool segmentsIntersect(const std::vector<std::array<double, 4>> &st) {
  const double T = drehAchse;
  std::vector<std::pair<double, double>> corners;
  for (const auto &s : st) {
    corners.emplace_back(s[0], s[1]);
    corners.emplace_back(s[2], s[3]);
  }
  for (const auto &p : corners) {
    int count = 0;
    for (const auto &q : corners)
      count += std::hypot(p.first - q.first, p.second - q.second) <= T;
    if (count > 2)
      return true;
  }
  auto onSegment = [&](double s, double h, const std::array<double, 4> &g) {
    const double vs = g[2] - g[0], vh = g[3] - g[1], l2 = vs * vs + vh * vh;
    const double t = l2 > 0 ? std::min(1.0, std::max(0.0, ((s - g[0]) * vs + (h - g[1]) * vh) / l2)) : 0;
    return std::hypot(s - g[0] - t * vs, h - g[1] - t * vh) <= T;
  };
  auto cornerOf = [&](double s, double h, const std::array<double, 4> &g) {
    return std::hypot(s - g[0], h - g[1]) <= T || std::hypot(s - g[2], h - g[3]) <= T;
  };
  auto cross = [](double x0, double y0, double x1, double y1) { return x0 * y1 - y0 * x1; };
  auto sides = [](double o1, double o2) { return (o1 < 0 && o2 > 0) || (o1 > 0 && o2 < 0); };
  for (size_t i = 0; i < st.size(); ++i)
    for (size_t j = i + 1; j < st.size(); ++j) {
      const auto &p = st[i], &q = st[j];
      for (const auto &[s, h, g] : {std::tuple{p[0], p[1], &q}, std::tuple{p[2], p[3], &q},
                                    std::tuple{q[0], q[1], &p}, std::tuple{q[2], q[3], &p}})
        if (onSegment(s, h, *g) && !cornerOf(s, h, *g))
          return true;
      // Nachbarn (gemeinsame Ecke) treffen sich nur dort; Zurücklaufen fängt onSegment. Der Vorzeichentest würde an
      // der Ecke Rundungsrauschen werten (8,399999999999999 gegen 8,4 → Scheinschnitt).
      if (cornerOf(p[0], p[1], q) || cornerOf(p[2], p[3], q))
        continue;
      const double o1 = cross(p[2] - p[0], p[3] - p[1], q[0] - p[0], q[1] - p[1]),
                   o2 = cross(p[2] - p[0], p[3] - p[1], q[2] - p[0], q[3] - p[1]),
                   o3 = cross(q[2] - q[0], q[3] - q[1], p[0] - q[0], p[1] - q[1]),
                   o4 = cross(q[2] - q[0], q[3] - q[1], p[2] - q[0], p[3] - q[1]);
      if (sides(o1, o2) && sides(o3, o4))
        return true;
    }
  return false;
}
// Selbstüberschneidung vor MakeRevol prüfen (sonst geometrie_fehlgeschlagen bzw. bei 360° ein „gültiger“ Körper mit
// Volumen 0). Ein einzelner Draht nur aus Strecken wird in der Ebene geprüft, eine einzelne Kreis- oder Ellipsenkante
// schneidet sich nie, alles andere prüft BRepCheck auf der Profilfläche – Reihenfolge wie im WASM-Adapter.
bool profileValid(const TopoDS_Face &face, const std::vector<AxisRange> &ranges) {
  bool segments = true;
  for (const auto &range : ranges)
    segments = segments && range.segment;
  if (segments) {
    int wires = 0;
    for (TopExp_Explorer w(face, TopAbs_WIRE); w.More(); w.Next())
      ++wires;
    if (wires == 1) {
      std::vector<std::array<double, 4>> st;
      for (const auto &range : ranges)
        st.push_back(range.ends);
      return !segmentsIntersect(st);
    }
  }
  if (ranges.size() == 1 && ranges[0].conic)
    return true;
  return BRepCheck_Analyzer(face).IsValid();
}
// Historie von „drehen“. MakeRevol läuft auf einer Kopie des Profils in Startlage (siehe Kernel::geometry); die
// Hülle führt jede Teilform des Profils über ihr Bild in der Kopie zum Ergebnis. Dazu der Nachtrag: beim vollen
// Umlauf entfernt OCCT (auch 7.9.3, ebenso der WASM-Build) die Naht aus ebenen Ringflächen und meldet für deren
// Profilkante weder Generated noch Modified. Zugeordnet wird geometrisch wie im WASM-Adapter (dort kostete die
// Abstandsrechnung ~15 KB Heap je Umlauf): die freie ebene Fläche senkrecht zur Achse, in der der Kantenmittelpunkt M
// liegt und deren Ecken M radial einschließen (kleinster bis größter Achsabstand; nur einer = Scheibe ab 0).
class DrehHistorie : public BRepBuilderAPI_MakeShape {
  BRepPrimAPI_MakeRevol &revol;
  BRepBuilderAPI_Transform &copy;
  std::vector<std::pair<TopoDS_Shape, TopTools_ListOfShape>> supplements; // Profilkante → Fläche
  TopTools_ListOfShape unchanged, none;
  TopoDS_Shape image(const TopoDS_Shape &s) {
    try {
      const auto &l = copy.Modified(s);
      return l.IsEmpty() ? TopoDS_Shape() : l.First();
    } catch (const Standard_Failure &) {
      return {}; // keine Teilform des Profils
    }
  }

public:
  DrehHistorie(BRepPrimAPI_MakeRevol &op, BRepBuilderAPI_Transform &c,
               const TopTools_IndexedMapOfShape &edges,
               const std::vector<AxisRange> &ranges, const gp_Pnt &a,
               const gp_Vec &d, bool full)
      : revol(op), copy(c) {
    if (!full)
      return;
    TopTools_IndexedMapOfShape occupied;
    std::vector<int> open;
    for (int i = 1; i <= edges.Extent(); ++i) {
      const auto img = image(edges(i));
      if (img.IsNull())
        continue;
      const auto &generated = revol.Generated(img);
      for (TopTools_ListIteratorOfListOfShape it(generated); it.More(); it.Next())
        occupied.Add(it.Value());
      // Kanten auf der Achse überstreichen nichts
      const auto &range = ranges[size_t(i - 1)];
      if (generated.IsEmpty() &&
          std::max(std::abs(range.low), std::abs(range.high)) > drehAchse)
        open.push_back(i);
    }
    if (open.empty())
      return;
    auto radius = [&](const gp_Pnt &p) {
      const gp_Vec v(a, p);
      const double h = v.Dot(d);
      return std::hypot(v.X() - h * d.X(), v.Y() - h * d.Y(), v.Z() - h * d.Z());
    };
    // Kandidaten einmal vermessen: freie ebene Flächen senkrecht zur Achse → Ebene und radialer Bereich
    struct Ring {
      TopoDS_Shape face;
      gp_Pln plane;
      double low, high;
    };
    std::vector<Ring> rings;
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(revol.Shape(), TopAbs_FACE, faces);
    for (int i = 1; i <= faces.Extent(); ++i) {
      if (occupied.Contains(faces(i)))
        continue;
      BRepAdaptor_Surface surface(TopoDS::Face(faces(i)), true);
      if (surface.GetType() != GeomAbs_Plane)
        continue;
      const gp_Pln plane = surface.Plane();
      if (std::abs(std::abs(gp_Vec(plane.Axis().Direction()).Dot(d)) - 1) > 1e-9)
        continue;
      double low = std::numeric_limits<double>::infinity(), high = -low;
      for (TopExp_Explorer v(faces(i), TopAbs_VERTEX); v.More(); v.Next()) {
        const double r = radius(BRep_Tool::Pnt(TopoDS::Vertex(v.Current())));
        low = std::min(low, r);
        high = std::max(high, r);
      }
      if (!(high >= low))
        continue;
      if (high - low <= drehToleranz)
        low = 0;
      rings.push_back({faces(i), plane, low, high});
    }
    for (int i : open) {
      BRepAdaptor_Curve curve(TopoDS::Edge(image(edges(i))));
      const gp_Pnt m = curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2);
      const double r = radius(m);
      for (const auto &ring : rings) {
        if (occupied.Contains(ring.face) ||
            std::abs(gp_Vec(ring.plane.Location(), m).Dot(gp_Vec(ring.plane.Axis().Direction()))) > drehToleranz ||
            r < ring.low - drehToleranz || r > ring.high + drehToleranz)
          continue;
        supplements.emplace_back(edges(i), TopTools_ListOfShape());
        supplements.back().second.Append(ring.face);
        occupied.Add(ring.face);
        break;
      }
    }
  }
  const TopTools_ListOfShape &Generated(const TopoDS_Shape &s) override {
    const auto img = image(s);
    if (img.IsNull())
      return none;
    const auto &generated = revol.Generated(img);
    if (generated.IsEmpty())
      for (const auto &supplement : supplements)
        if (supplement.first.IsSame(s))
          return supplement.second;
    return generated;
  }
  // Unverändert übernommene Teilformen (Profilkanten und -fläche an der
  // Startfläche) meldet MakeRevol nicht – hier als „geändert in ihr Bild“.
  const TopTools_ListOfShape &Modified(const TopoDS_Shape &s) override {
    const auto img = image(s);
    if (img.IsNull())
      return none;
    const auto &modified = revol.Modified(img);
    if (!modified.IsEmpty() || revol.IsDeleted(img))
      return modified;
    unchanged.Clear();
    unchanged.Append(img);
    return unchanged;
  }
  Standard_Boolean IsDeleted(const TopoDS_Shape &s) override {
    const auto img = image(s);
    return img.IsNull() || revol.IsDeleted(img);
  }
};
// Historie einer Operation, die auf einer Kopie des Körpers lief (Rundung, Fase – siehe dort): die Hülle führt jede
// Teilform der Eingabe über ihr Bild in der Kopie zum Ergebnis. Was die Operation nicht anfasst, gilt als „geändert in
// sein Bild“ – steht das Bild im Ergebnis, behält es den Tag (Kernel::add), sonst ist die Teilform gelöscht.
class KopieHistorie : public BRepBuilderAPI_MakeShape {
  BRepBuilderAPI_Copy &copy;
  BRepBuilderAPI_MakeShape &op;
  TopTools_ListOfShape unchanged, none;
  TopoDS_Shape image(const TopoDS_Shape &s) {
    try {
      return copy.ModifiedShape(s);
    } catch (const Standard_Failure &) {
      return {}; // keine Teilform der Eingabe
    }
  }

public:
  KopieHistorie(BRepBuilderAPI_Copy &c, BRepBuilderAPI_MakeShape &o) : copy(c), op(o) {}
  const TopTools_ListOfShape &Generated(const TopoDS_Shape &s) override {
    const auto img = image(s);
    return img.IsNull() ? none : op.Generated(img);
  }
  const TopTools_ListOfShape &Modified(const TopoDS_Shape &s) override {
    const auto img = image(s);
    if (img.IsNull())
      return none;
    const auto &modified = op.Modified(img);
    if (!modified.IsEmpty())
      return modified;
    unchanged.Clear();
    unchanged.Append(img);
    return unchanged;
  }
  Standard_Boolean IsDeleted(const TopoDS_Shape &s) override {
    const auto img = image(s);
    return img.IsNull() || op.IsDeleted(img);
  }
};
// Grenzen für „kegel“ in mm, identisch zu KEGEL_NULL/KEGEL_MIN_STEIGUNG in
// formwerk/src/kern2/protokoll.ts und zur Prüfung im WASM-Adapter (gleiche
// Reihenfolge, gleiche Meldungen). Vorab prüfen ist nötig: OCCT wirft sonst
// Standard_DomainError, und das käme als geometrie_fehlgeschlagen an.
constexpr double kegelNull = 1e-4, kegelMinSteigung = 1e-3;
std::unique_ptr<BRepBuilderAPI_MakeShape> cone(const Json &def) {
  const double radius1 = number(def, "radius1"), radius2 = number(def, "radius2"),
               height = number(def, "hoehe");
  const gp_Pnt base = point(def.at("basis"));
  const gp_Vec axis = vector(def.at("achse")); // vorab nur auf Endlichkeit
  if (radius1 < 0 || radius2 < 0)
    throw Error("ungueltige_eingabe", "Kegel: Radien dürfen nicht negativ sein.");
  // Rundungsrauschen soll keine Mikro-Deckfläche erzeugen: winzige Radien sind 0.
  const double r1 = radius1 < kegelNull ? 0 : radius1,
               r2 = radius2 < kegelNull ? 0 : radius2;
  if (r1 == 0 && r2 == 0)
    throw Error("ungueltige_eingabe",
                "Kegel: Mindestens ein Radius muss größer als 0 sein.");
  // Fast flache Kegel baut der WASM-Kern als allgemeine Drehfläche.
  if (!(height > 0) ||
      height < kegelMinSteigung * std::max(std::abs(r1 - r2), 1.0))
    throw Error("ungueltige_eingabe",
                "Kegel: Die Höhe muss größer als 0 sein und mindestens 0,1 % "
                "des Radiusunterschieds betragen.");
  if (std::hypot(axis.X(), axis.Y(), axis.Z()) < 1e-10)
    throw Error("ungueltige_eingabe", "Die Achse darf nicht 0 sein.");
  // Fast gleiche Radien baut der WASM-Kern als Zylinder – beide lehnen ab.
  if (std::abs(r1 - r2) < kegelMinSteigung * std::max(height, 1.0))
    throw Error("ungueltige_eingabe",
                "Kegel: Die Radien sind (fast) gleich – dafür gibt es den "
                "Zylinder.");
  return std::make_unique<BRepPrimAPI_MakeCone>(
      gp_Ax2(base, direction(def.at("achse"))), r1, r2, height);
}
Json compose(const Json &first, const Json &second,
             const std::vector<Id> &prismTags) {
  std::map<Id, std::vector<Id>> mapping;
  std::map<Id, std::vector<Id>> ancestry;
  for (const auto &pair : second.at("abbildung"))
    mapping[pair[0].get<Id>()] = pair[1].get<std::vector<Id>>();
  for (const auto &pair : first.at("abbildung"))
    for (Id tag : pair[1].get<std::vector<Id>>())
      ancestry[tag].push_back(pair[0].get<Id>());
  for (const auto &pair : first.at("erzeugtAus")) {
    auto &origins = ancestry[pair[0].get<Id>()];
    for (Id source : pair[1].get<std::vector<Id>>())
      origins.push_back(source);
  }
  Json out = {{"abbildung", Json::array()}, {"erzeugtAus", Json::array()}};
  std::set<Id> originals;
  for (const auto &pair : first.at("abbildung")) {
    Id old = pair[0].get<Id>();
    originals.insert(old);
    std::set<Id> result;
    for (Id middle : pair[1].get<std::vector<Id>>()) {
      auto it = mapping.find(middle);
      if (it != mapping.end())
        result.insert(it->second.begin(), it->second.end());
    }
    out["abbildung"].push_back(
        Json::array({old, std::vector<Id>(result.begin(), result.end())}));
  }
  std::set<Id> intermediate(prismTags.begin(), prismTags.end());
  for (const auto &pair : first.at("abbildung"))
    for (Id tag : pair[1].get<std::vector<Id>>())
      intermediate.insert(tag);
  for (const auto &pair : first.at("erzeugtAus"))
    intermediate.insert(pair[0].get<Id>());
  for (const auto &pair : second.at("abbildung")) {
    Id tag = pair[0].get<Id>();
    if (!originals.count(tag) && !intermediate.count(tag))
      out["abbildung"].push_back(pair);
  }
  std::map<Id, std::set<Id>> generated;
  for (const auto &pair : first.at("erzeugtAus")) {
    Id tag = pair[0].get<Id>();
    auto it = mapping.find(tag);
    if (it != mapping.end())
      for (Id final : it->second)
        for (Id source : pair[1].get<std::vector<Id>>())
          generated[final].insert(source);
  }
  for (const auto &pair : second.at("erzeugtAus")) {
    auto &target = generated[pair[0].get<Id>()];
    for (Id source : pair[1].get<std::vector<Id>>()) {
      auto it = ancestry.find(source);
      // Prism-only edges created from untagged vertices have no tagged upstream
      // origin.
      if (it == ancestry.end()) {
        if (!intermediate.count(source) || originals.count(source))
          target.insert(source);
      } else
        target.insert(it->second.begin(), it->second.end());
    }
  }
  for (const auto &pair : generated)
    if (!pair.second.empty())
      out["erzeugtAus"].push_back(
          Json::array({pair.first, std::vector<Id>(pair.second.begin(),
                                                   pair.second.end())}));
  return out;
}
// flaechenVersetzen, schräge Nachbarn: BRepOffset_MakeOffset mit Versatz nur an den gewählten Flächen
// (Skin, Grundversatz 0, Join = Intersection – die Nachbarn werden verlängert oder gekürzt). Über die Hülle der
// API-Klasse, damit Modified/Generated/IsDeleted die Historie für Kernel::add liefern.
class FaceOffset : public BRepOffsetAPI_MakeOffsetShape {
public:
  void run(const TopoDS_Shape &shape, const std::vector<TopoDS_Face> &faces,
           double distance, const Message_ProgressRange &range) {
    myOffsetShape.Initialize(shape, 0.0, Precision::Confusion(), BRepOffset_Skin,
                             Standard_False, Standard_False, GeomAbs_Intersection,
                             Standard_False, Standard_False);
    for (const auto &f : faces)
      myOffsetShape.SetOffsetOnFace(f, distance);
    myOffsetShape.MakeOffsetShape(range);
    myLastUsedAlgo = OffsetAlgo_JOIN;
    if (!myOffsetShape.IsDone())
      return;
    myShape = myOffsetShape.Shape();
    Done();
  }
};

// Wie WASM (mmText): bis 3 Nachkommastellen, Komma, ohne Nullen am Ende
std::string mmText(double v) {
  char buf[64];
  std::snprintf(buf, sizeof buf, "%.3f", std::round(v * 1000) / 1000);
  std::string t(buf);
  while (!t.empty() && t.back() == '0')
    t.pop_back();
  if (!t.empty() && t.back() == '.')
    t.pop_back();
  std::replace(t.begin(), t.end(), '.', ',');
  return t;
}
Error offsetLimit(double distance, double limit) {
  if (!std::isfinite(limit))
    return Error("ungueltige_eingabe",
                 "Die Fläche verschwindet – kleineren Abstand wählen");
  return Error("ungueltige_eingabe",
               std::string("Die Fläche verschwindet – höchstens ") +
                   (distance < 0 ? "−" : "+") + mmText(limit) + " mm");
}
gp_Pnt edgeMiddle(const TopoDS_Shape &edge) {
  BRepAdaptor_Curve c(TopoDS::Edge(edge));
  return c.Value(c.FirstParameter() +
                 (c.LastParameter() - c.FirstParameter()) * 0.5);
}
// Historie ohne die Tags eines Zwischenstands (Prisma), wie WASM ohneZwischenTags
Json withoutIntermediate(const Json &h, const std::set<Id> &intermediate) {
  Json out = {{"abbildung", Json::array()}, {"erzeugtAus", Json::array()}};
  for (const auto &pair : h.at("abbildung"))
    if (!intermediate.count(pair[0].get<Id>()))
      out["abbildung"].push_back(pair);
  for (const auto &pair : h.at("erzeugtAus")) {
    std::vector<Id> from;
    for (Id t : pair[1].get<std::vector<Id>>())
      if (!intermediate.count(t))
        from.push_back(t);
    if (!from.empty())
      out["erzeugtAus"].push_back(Json::array({pair[0], from}));
  }
  return out;
}
// Nach BRepOffset_MakeOffset (flaechenVersetzen, schräge Nachbarn): Flächen und Kanten, die nur als „erzeugt aus“
// einer einzigen Eingabe-Teilform derselben Art gemeldet sind, die selbst weggefallen ist, bekommen deren Tag zurück –
// die Historie wird dazu umgeschrieben (t → [t] statt erzeugtAus)
void tagsZurueck(Entry &out, const Entry &in, Json &history) {
  std::set<Id> inFaces(in.faceTags.begin(), in.faceTags.end()), inEdges(in.edgeTags.begin(), in.edgeTags.end());
  std::set<Id> outTags(out.faceTags.begin(), out.faceTags.end());
  outTags.insert(out.edgeTags.begin(), out.edgeTags.end());
  Json generated = Json::array();
  std::map<Id, Id> renamed;
  for (const auto &pair : history.at("erzeugtAus")) {
    const Id g = pair[0].get<Id>();
    const auto from = pair[1].get<std::vector<Id>>();
    auto face = std::find(out.faceTags.begin(), out.faceTags.end(), g);
    auto edge = std::find(out.edgeTags.begin(), out.edgeTags.end(), g);
    const bool isFace = face != out.faceTags.end();
    if (from.size() == 1 && !outTags.count(from[0]) && !renamed.count(from[0]) &&
        (isFace ? inFaces.count(from[0]) : (edge != out.edgeTags.end() && inEdges.count(from[0])))) {
      if (isFace)
        *face = from[0];
      else
        *edge = from[0];
      renamed[from[0]] = g;
      continue;
    }
    generated.push_back(pair);
  }
  for (auto &pair : history.at("abbildung")) {
    const Id t = pair[0].get<Id>();
    if (renamed.count(t))
      pair[1] = Json::array({t});
  }
  history["erzeugtAus"] = generated;
}

// Reicht eine fertige Historie an Kernel::add weiter (Quelle wie ein OCCT-Bauschritt).
class HistoryOp : public BRepBuilderAPI_MakeShape {
public:
  HistoryOp(const TopoDS_Shape &shape, const Handle(BRepTools_History) &history)
      : history_(history) {
    myShape = shape;
    Done();
  }
  const TopTools_ListOfShape &Modified(const TopoDS_Shape &s) override {
    return history_->Modified(s);
  }
  const TopTools_ListOfShape &Generated(const TopoDS_Shape &s) override {
    return history_->Generated(s);
  }
  Standard_Boolean IsDeleted(const TopoDS_Shape &s) override {
    return history_->IsRemoved(s);
  }

private:
  Handle(BRepTools_History) history_;
};

// OCCT 7.9 gibt beim Vereinfachen auf, sobald sich zwei gekrümmte Nachbarn
// (etwa Rundung und ihr hochgezogenes Gegenstück) nicht zusammenlegen lassen,
// und lässt dann auch koplanare Paare stehen. Bleibt so ein Paar übrig, läuft
// ein zweiter Durchgang, der die Kanten zwischen gekrümmten Flächen festhält –
// dann legen sich die ebenen Paare zusammen wie im WASM-Kern.
std::unique_ptr<HistoryOp>
unifyRemaining(const TopoDS_Shape &shape,
               const Handle(BRepTools_History) &history) {
  if (shape.IsNull() || history.IsNull())
    return nullptr;
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  std::vector<TopoDS_Shape> keep;
  bool remaining = false;
  for (int i = 1; i <= edgeFaces.Extent(); i++) {
    const TopTools_ListOfShape &faces = edgeFaces(i);
    if (faces.Extent() != 2 || faces.First().IsSame(faces.Last()))
      continue;
    BRepAdaptor_Surface a(TopoDS::Face(faces.First()));
    BRepAdaptor_Surface b(TopoDS::Face(faces.Last()));
    const bool planeA = a.GetType() == GeomAbs_Plane;
    const bool planeB = b.GetType() == GeomAbs_Plane;
    if (!planeA && !planeB)
      keep.push_back(edgeFaces.FindKey(i));
    else if (planeA && planeB &&
             a.Plane().Axis().Direction().IsParallel(
                 b.Plane().Axis().Direction(), 1e-3) &&
             a.Plane().Distance(b.Plane().Location()) < 1e-6)
      remaining = true;
  }
  if (!remaining || keep.empty())
    return nullptr;
  try {
    ShapeUpgrade_UnifySameDomain unify(shape, true, true, true);
    unify.SetAngularTolerance(1e-3);
    for (const auto &edge : keep)
      unify.KeepShape(edge);
    unify.Build();
    const TopoDS_Shape result = unify.Shape();
    TopTools_IndexedMapOfShape before, after;
    TopExp::MapShapes(shape, TopAbs_FACE, before);
    TopExp::MapShapes(result, TopAbs_FACE, after);
    if (result.IsNull() || after.Extent() >= before.Extent() ||
        !BRepCheck_Analyzer(result).IsValid())
      return nullptr;
    history->Merge(unify.History());
    return std::make_unique<HistoryOp>(result, history);
  } catch (const Standard_Failure &) {
    return nullptr;
  }
}

// Historie aus Tags (Test-Einstieg pruefen_boolean): eine Eingangsfläche mit Tag t hat als Bilder die Ergebnisflächen,
// deren Tags abbildung[t] nennt – so prüft booleanPruefen auch ein künstlich falsches Ergebnis (wie wasmkern.ts
// ergebnisPruefen mit TagHistorie)
class TagHistorieOp : public BRepBuilderAPI_MakeShape {
public:
  TagHistorieOp(const std::vector<const Entry *> &eingang, const Entry &ergebnis, const Json &abbildung) {
    std::map<Id, std::vector<Id>> abb;
    for (const auto &paar : abbildung)
      abb[tagId(paar.at(0))] = tagIds(paar.at(1));
    std::map<Id, int> ergebnisIndex;
    for (int i = 1; i <= ergebnis.faces.Extent(); i++)
      ergebnisIndex[ergebnis.faceTags[i - 1]] = i;
    for (const Entry *e : eingang)
      for (int i = 1; i <= e->faces.Extent(); i++) {
        const int k = karte_.Add(e->faces(i));
        if (k > int(bilder_.size()))
          bilder_.emplace_back();
        const auto it = abb.find(e->faceTags[i - 1]);
        if (it == abb.end())
          continue;
        for (Id tag : it->second) {
          const auto j = ergebnisIndex.find(tag);
          if (j != ergebnisIndex.end())
            bilder_[k - 1].Append(ergebnis.faces(j->second));
        }
      }
    myShape = ergebnis.shape;
    Done();
  }
  const TopTools_ListOfShape &Modified(const TopoDS_Shape &s) override {
    const int i = karte_.FindIndex(s);
    return i ? bilder_[i - 1] : leer_;
  }

private:
  TopTools_IndexedMapOfShape karte_;
  std::vector<TopTools_ListOfShape> bilder_;
  TopTools_ListOfShape leer_;
};

constexpr double offsetPerpendicular = 1e-9; // VERSATZ_SENKRECHT (protokoll.ts)
constexpr double offsetInPlane = 1e-6;       // VERSATZ_LAGE (wasmkern.ts)

// Liegt alles der Form in Solids (keine freie Fläche/Kante/Ecke außerhalb eines Solids)? Wie allesInSolids in wasmkern.ts.
bool allInSolids(const TopoDS_Shape &shape) {
  for (const auto &[art, ausser] : {std::pair{TopAbs_FACE, TopAbs_SOLID},
                                    std::pair{TopAbs_EDGE, TopAbs_FACE},
                                    std::pair{TopAbs_VERTEX, TopAbs_EDGE}}) {
    TopExp_Explorer ex(shape, art, ausser);
    if (ex.More())
      return false;
  }
  return true;
}

// Rotationsminimierender Transport eines Vektors v von Einheits-Tangente tFrom nach tTo (Rodrigues, wie wasmkern.ts)
gp_Vec transportVector(const gp_Vec &v, const gp_Vec &tFrom, const gp_Vec &tTo) {
  const gp_Vec ax = tFrom.Crossed(tTo);
  const double s = ax.Magnitude();
  if (s < 1e-12)
    return v;
  const double c = tFrom.Dot(tTo);
  const gp_Vec k = ax / s;
  return v * c + k.Crossed(v) * s + k * (k.Dot(v) * (1.0 - c));
}

// Krümmungs-Faltungsprüfung für sweep (Zwilling von sweepKruemmungPruefen in wasmkern.ts)
void checkSweepCurvature(const TopoDS_Wire &pathWire, const TopoDS_Wire &profileWire) {
  std::vector<gp_Pnt> profPts;
  for (TopExp_Explorer exP(profileWire, TopAbs_EDGE); exP.More(); exP.Next()) {
    const TopoDS_Edge edge = TopoDS::Edge(exP.Current());
    if (BRep_Tool::Degenerated(edge))
      continue;
    BRepAdaptor_Curve ad(edge);
    const double u0 = ad.FirstParameter(), u1 = ad.LastParameter();
    const int steps = ad.GetType() == GeomAbs_Line ? 4 : 32;
    for (int j = 0; j < steps; ++j)
      profPts.push_back(ad.Value(u0 + (u1 - u0) * j / steps));
  }
  if (profPts.empty())
    return;
  gp_XYZ cProf(0, 0, 0);
  for (const auto &q : profPts)
    cProf += q.XYZ();
  cProf /= double(profPts.size());

  struct Sample {
    gp_Pnt pos;
    gp_Vec tan, kVec;
    bool curved;
  };
  std::vector<Sample> samples;
  bool hasCurved = false;
  for (TopExp_Explorer exW(pathWire, TopAbs_EDGE); exW.More(); exW.Next()) {
    const TopoDS_Shape &raw = exW.Current();
    const TopoDS_Edge edge = TopoDS::Edge(raw);
    if (BRep_Tool::Degenerated(edge))
      continue;
    const double sign = raw.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
    BRepAdaptor_Curve ad(edge);
    const double u0 = ad.FirstParameter(), u1 = ad.LastParameter();
    const bool isLine = ad.GetType() == GeomAbs_Line;
    const int n = isLine ? 1 : 16;
    for (int j = 0; j <= n; ++j) {
      const double frac = sign > 0 ? double(j) / n : 1.0 - double(j) / n;
      gp_Pnt p;
      gp_Vec d1, d2;
      ad.D2(u0 + (u1 - u0) * frac, p, d1, d2);
      const double l1 = d1.Magnitude();
      if (l1 < 1e-12)
        continue;
      const gp_Vec tan = (d1 * sign) / l1;
      const gp_Vec kVec = (d2 - tan * d2.Dot(tan)) / (l1 * l1);
      const bool curved = !isLine && kVec.Magnitude() > 1e-9;
      if (curved)
        hasCurved = true;
      samples.push_back({p, tan, kVec, curved});
    }
  }
  if (!hasCurved || samples.empty())
    return;

  size_t ref = 0;
  double bestD = std::numeric_limits<double>::infinity();
  for (size_t i = 0; i < samples.size(); ++i) {
    const double d = samples[i].pos.Distance(gp_Pnt(cProf));
    if (d < bestD) {
      bestD = d;
      ref = i;
    }
  }
  const gp_Pnt cRef = samples[ref].pos;
  std::vector<gp_Vec> baseOffsets;
  baseOffsets.reserve(profPts.size());
  for (const auto &q : profPts)
    baseOffsets.emplace_back(cRef, q);

  auto checkDir = [&](int step) {
    std::vector<gp_Vec> offsets = baseOffsets;
    gp_Vec prevTan = samples[ref].tan;
    for (int i = int(ref); i >= 0 && i < int(samples.size()); i += step) {
      const auto &s = samples[size_t(i)];
      if (size_t(i) != ref) {
        for (auto &v : offsets)
          v = transportVector(v, prevTan, s.tan);
        prevTan = s.tan;
      }
      if (!s.curved)
        continue;
      for (const auto &dP : offsets) {
        if (s.kVec.Dot(dP) >= 1.0 - 1e-4)
          throw Error("geometrie_fehlgeschlagen",
                      "Der Pfad ist für dieses Profil zu eng gekrümmt (Selbstüberschneidung).");
      }
    }
  };
  checkDir(1);
  checkDir(-1);
}

// Historie für sweep: führt Profil-Teilformen über die Kopie zu MakePipeShell (Generated + Startkappe via FirstShape).
class SweepHistorie : public BRepBuilderAPI_MakeShape {
  BRepBuilderAPI_Copy &copy_;
  BRepOffsetAPI_MakePipeShell &op_;
  TopoDS_Shape profileFaceCopy_;
  TopoDS_Shape firstFace_;
  TopTools_ListOfShape firstList_, none_;
  TopoDS_Shape image(const TopoDS_Shape &s) {
    try {
      return copy_.ModifiedShape(s);
    } catch (const Standard_Failure &) {
      return {};
    }
  }

public:
  SweepHistorie(BRepBuilderAPI_Copy &copy, BRepOffsetAPI_MakePipeShell &op,
                const TopoDS_Shape &profileFaceCopy, const TopoDS_Shape &firstFace)
      : copy_(copy), op_(op), profileFaceCopy_(profileFaceCopy), firstFace_(firstFace) {
    if (!firstFace_.IsNull())
      firstList_.Append(firstFace_);
  }
  const TopTools_ListOfShape &Generated(const TopoDS_Shape &s) override {
    const auto img = image(s);
    return img.IsNull() ? none_ : op_.Generated(img);
  }
  const TopTools_ListOfShape &Modified(const TopoDS_Shape &s) override {
    if (!firstFace_.IsNull() && !profileFaceCopy_.IsNull()) {
      const auto img = image(s);
      if (!img.IsNull() && img.IsSame(profileFaceCopy_))
        return firstList_;
    }
    return none_;
  }
  Standard_Boolean IsDeleted(const TopoDS_Shape &s) override {
    const auto img = image(s);
    return img.IsNull() || op_.IsDeleted(img);
  }
};
} // namespace

Json Kernel::geometry(const std::string &art, const Json &data) {
  auto booleanOperation = [&](const std::string &mode, Id target,
                              const std::vector<Id> &tools) -> Json {
    if (tools.empty())
      throw Error("ungueltige_eingabe",
                  "Für eine boolesche Operation fehlt ein Werkzeug.");
    std::unique_ptr<BRepAlgoAPI_BooleanOperation> op;
    if (mode == "vereinen")
      op = std::make_unique<BRepAlgoAPI_Fuse>();
    else if (mode == "abziehen")
      op = std::make_unique<BRepAlgoAPI_Cut>();
    else if (mode == "schneiden")
      op = std::make_unique<BRepAlgoAPI_Common>();
    else
      throw Error("ungueltige_eingabe", "Unbekannte boolesche Operation.");
    // Auf Kopien rechnen: Boolean und Vereinfachen (SimplifyResult, unifyRemaining) bauen sonst an Teilformen, die die
    // Operanden – und damit frühere Stände im Verlauf – mit dem Ergebnis teilen (etwa die Polkante einer Kugel). Alle
    // Operanden in einen Verbund und eine Kopie: Was sie untereinander teilen, teilen auch ihre Kopien. Die Geometrie
    // bleibt geteilt; die Historie führt über die Kopie zurück zu den Teilformen der Eingabe (KopieHistorie).
    TopoDS_Compound alle;
    BRep_Builder verbund;
    verbund.MakeCompound(alle);
    verbund.Add(alle, get(target).shape);
    for (Id handle : tools)
      verbund.Add(alle, get(handle).shape);
    BRepBuilderAPI_Copy copy(alle, false, false);
    const TopoDS_Shape zielKopie = copy.ModifiedShape(get(target).shape);
    std::vector<TopoDS_Shape> toolShapes;
    TopTools_ListOfShape args, operands;
    args.Append(zielKopie);
    for (Id handle : tools) {
      toolShapes.push_back(copy.ModifiedShape(get(handle).shape));
      operands.Append(toolShapes.back());
    }
    op->SetArguments(args);
    op->SetTools(operands);
    op->SetNonDestructive(true);
    op->SetToFillHistory(true);
    op->SetFuzzyValue(1e-5);
    op->Build(progress());
    checkCancelled();
    done(*op);
    op->SimplifyResult(true, true, 1e-3);
    done(*op);
    const std::unique_ptr<HistoryOp> unified =
        unifyRemaining(op->Shape(), op->History());
    BRepBuilderAPI_MakeShape *source = op.get();
    if (unified)
      source = unified.get();
    // Nie still falsch – Werkzeug ohne Wirkung, verlorener Körper (spur.cpp); geprüft an den Kopien, mit denen gerechnet wurde
    booleanPruefen(mode, zielKopie, toolShapes, *source, source->Shape(),
                   [this] { checkCancelled(); }, progress());
    KopieHistorie historie(copy, *source);
    std::vector<Source> sources = {{target, &historie}};
    for (Id handle : tools)
      sources.push_back({handle, &historie});
    Json history;
    Id result = add(source->Shape(), sources, &history);
    return {{"koerper", result}, {"historie", history}};
  };

  if (art == "primitiv") {
    const auto &def = data.at("def");
    const std::string kind = def.at("art");
    std::unique_ptr<BRepBuilderAPI_MakeShape> op;
    if (kind == "quader") {
      const auto sizes = vector(def.at("groesse"));
      if (sizes.X() <= 0 || sizes.Y() <= 0 || sizes.Z() <= 0)
        throw Error("ungueltige_eingabe",
                    "Die Quadermaße müssen positiv sein.");
      op = std::make_unique<BRepPrimAPI_MakeBox>(
          point(def.at("ecke")), sizes.X(), sizes.Y(), sizes.Z());
    } else if (kind == "zylinder") {
      op = std::make_unique<BRepPrimAPI_MakeCylinder>(
          gp_Ax2(point(def.at("basis")), direction(def.at("achse"))),
          number(def, "radius", true), number(def, "hoehe", true));
    } else if (kind == "kugel") {
      op = std::make_unique<BRepPrimAPI_MakeSphere>(
          point(def.at("mitte")), number(def, "radius", true));
    } else if (kind == "kegel") {
      op = cone(def);
    } else
      throw Error("ungueltige_eingabe", "Unbekannte Grundkörperart.");
    op->Build(progress());
    checkCancelled();
    done(*op);
    return {{"koerper", add(op->Shape())}};
  }

  if (art == "kurve") {
    const auto &def = data.at("def");
    const std::string kind = def.at("art");
    TopoDS_Shape shape;
    if (kind == "polylinie") {
      const auto &pts = def.at("punkte");
      if (!pts.is_array() || pts.size() < 2)
        throw Error("ungueltige_eingabe",
                    "Eine Polylinie benötigt mindestens zwei Punkte.");
      BRepBuilderAPI_MakePolygon op;
      for (const auto &p : pts)
        op.Add(point(p));
      if (def.at("geschlossen").get<bool>())
        op.Close();
      done(op);
      shape = op.Shape();
    } else {
      std::unique_ptr<BRepBuilderAPI_MakeEdge> op;
      if (kind == "linie")
        op = std::make_unique<BRepBuilderAPI_MakeEdge>(point(def.at("a")),
                                                       point(def.at("b")));
      else if (kind == "kreis")
        op = std::make_unique<BRepBuilderAPI_MakeEdge>(gp_Circ(
            gp_Ax2(point(def.at("mitte")), direction(def.at("normale"))),
            number(def, "radius", true)));
      else if (kind == "bogen3") {
        GC_MakeArcOfCircle arc(point(def.at("a")), point(def.at("m")),
                               point(def.at("b")));
        if (!arc.IsDone())
          throw Error("geometrie_fehlgeschlagen",
                      "Der Kreisbogen konnte nicht konstruiert werden.");
        op = std::make_unique<BRepBuilderAPI_MakeEdge>(arc.Value());
      } else if (kind == "spline") {
        const auto &pts = def.at("punkte");
        const bool geschlossen = def.value("geschlossen", false);
        if (!pts.is_array() || pts.size() < (geschlossen ? 3u : 2u))
          throw Error("ungueltige_eingabe",
                      geschlossen ? "Ein geschlossener Spline benötigt mindestens drei Punkte."
                                  : "Ein Spline benötigt mindestens zwei Punkte.");
        Handle(TColgp_HArray1OfPnt) points =
            new TColgp_HArray1OfPnt(1, static_cast<int>(pts.size()));
        for (size_t i = 0; i < pts.size(); ++i)
          points->SetValue(static_cast<int>(i + 1), point(pts[i]));
        GeomAPI_Interpolate interp(points, geschlossen ? Standard_True : Standard_False, 1e-7);
        interp.Perform();
        if (!interp.IsDone())
          throw Error("geometrie_fehlgeschlagen",
                      "Der Spline konnte nicht interpoliert werden.");
        op = std::make_unique<BRepBuilderAPI_MakeEdge>(interp.Curve());
      } else if (kind == "ellipse") {
        const double a = number(def, "a", true);
        const double b = number(def, "b", true);
        const gp_Pnt mitte = point(def.at("mitte"));
        const gp_Dir n = direction(def.at("normale"));
        const gp_Vec xRoh = vector(def.at("xAchse"));
        const gp_Vec nVec(n.X(), n.Y(), n.Z());
        const gp_Vec xProj = xRoh - nVec * xRoh.Dot(nVec);
        if (xProj.Magnitude() < 1e-9)
          throw Error("ungueltige_eingabe", "xAchse darf nicht parallel zur Normalen sein.");
        const gp_Dir xOrt(xProj);
        const gp_Dir yOrt(nVec.Crossed(gp_Vec(xOrt.X(), xOrt.Y(), xOrt.Z())));
        const double major = a >= b ? a : b;
        const double minor = a >= b ? b : a;
        const gp_Dir majDir = a >= b ? xOrt : yOrt;
        op = std::make_unique<BRepBuilderAPI_MakeEdge>(gp_Elips(gp_Ax2(mitte, n, majDir), major, minor));
      } else if (kind == "helix") {
        const double radius = number(def, "radius", true);
        const double steigung = number(def, "steigung", true);
        const double windungen = number(def, "windungen", true);
        const bool links = def.value("links", false);
        const gp_Pnt basis = point(def.at("basis"));
        const gp_Dir ez = direction(def.at("achse"));
        const gp_Vec ezVec(ez.X(), ez.Y(), ez.Z());
        const gp_Vec ref = std::abs(ez.Z()) < 0.9 ? gp_Vec(0, 0, 1) : gp_Vec(1, 0, 0);
        const gp_Dir e1(ref.Crossed(ezVec));
        const double gesamtL = steigung * windungen;
        gp_Ax3 ax3(basis, ez, e1);
        Handle(Geom_CylindricalSurface) cyl = new Geom_CylindricalSurface(ax3, radius);
        Handle(Geom2d_Line) line2d = new Geom2d_Line(gp_Pnt2d(0.0, 0.0), gp_Dir2d(links ? -2.0 * M_PI : 2.0 * M_PI, steigung));
        const double segLen = std::hypot(2.0 * M_PI * windungen, gesamtL);
        TopoDS_Edge ed = BRepBuilderAPI_MakeEdge(line2d, cyl, 0.0, segLen).Edge();
        BRepLib::BuildCurve3d(ed);
        shape = ed;
      } else
        throw Error("ungueltige_eingabe", "Unbekannte Kurvenart.");
      if (op) {
        done(*op);
        shape = op->Shape();
      }
    }
    return {{"kurve", add(shape)}};
  }

  if (art == "regionen") {
    const auto &planeDef = data.at("ebene");
    const gp_Pnt origin = point(planeDef.at("ursprung"));
    const gp_Dir normal = direction(planeDef.at("normale"));
    const gp_Dir xdir = direction(planeDef.at("xRichtung"));
    if (std::abs(normal.Dot(xdir)) > 1e-7)
      throw Error("ungueltige_eingabe",
                  "Die X-Richtung muss in der Ebene liegen.");
    const gp_Ax3 axes(origin, normal, xdir);
    const gp_Vec xv(axes.XDirection()), yv(axes.YDirection());
    std::vector<Id> handles = handleIds(data.at("kurven"));
    if (handles.empty())
      return {{"regionen", Json::array()}};
    TopTools_ListOfShape curves;
    Bnd_Box bounds;
    for (Id handle : handles) {
      const auto &shape = get(handle).shape;
      bool found = false;
      for (TopExp_Explorer edges(shape, TopAbs_EDGE); edges.More();
           edges.Next()) {
        curves.Append(edges.Current());
        found = true;
      }
      if (!found)
        throw Error("ungueltige_eingabe",
                    "Ein Regionen-Werkzeug enthält keine Kurven.");
      BRepBndLib::Add(shape, bounds, false);
    }
    double xmin, ymin, zmin, xmax, ymax, zmax;
    bounds.Get(xmin, ymin, zmin, xmax, ymax, zmax);
    double extent = 1.;
    for (double x : {xmin, xmax})
      for (double y : {ymin, ymax})
        for (double z : {zmin, zmax}) {
          gp_Vec v(origin, gp_Pnt(x, y, z));
          extent = std::max(extent,
                            std::max(std::abs(v.Dot(xv)), std::abs(v.Dot(yv))));
        }
    extent = extent * 4 + 10;
    BRepBuilderAPI_MakeFace plane(gp_Pln(axes), -extent, extent, -extent,
                                  extent);
    done(plane);
    TopTools_ListOfShape args;
    args.Append(plane.Face());
    BRepAlgoAPI_Splitter splitter;
    splitter.SetArguments(args);
    splitter.SetTools(curves);
    splitter.SetNonDestructive(true);
    splitter.SetToFillHistory(true);
    splitter.SetFuzzyValue(1e-6);
    splitter.Build(progress());
    checkCancelled();
    done(splitter);
    std::vector<Source> sources;
    for (Id handle : handles)
      sources.push_back({handle, &splitter});
    // Reserve tags once across all split pieces; adjacent regions share edge
    // identity.
    const Id allPieces = add(splitter.Shape(), sources);
    Json regions = Json::array();
    for (TopExp_Explorer faces(splitter.Shape(), TopAbs_FACE); faces.More();
         faces.Next()) {
      bool outer = false;
      for (TopExp_Explorer vertices(faces.Current(), TopAbs_VERTEX);
           vertices.More(); vertices.Next()) {
        const gp_Vec v(origin,
                       BRep_Tool::Pnt(TopoDS::Vertex(vertices.Current())));
        if (std::abs(v.Dot(xv)) >= extent - 1e-5 ||
            std::abs(v.Dot(yv)) >= extent - 1e-5) {
          outer = true;
          break;
        }
      }
      if (!outer)
        regions.push_back(add(faces.Current(), {{allPieces, nullptr}}));
    }
    // Der Splitter-Stand war nur Tag-Quelle der Regionen. Als Handle bliebe er
    // stehen, ohne dass eine Antwort ihn nennt – K0 käme nie an ihn heran.
    entries.erase(allPieces);
    return {{"regionen", regions}};
  }

  if (art == "hochziehen") {
    const Id profile = handleId(data.at("profil"));
    // Auf einer Kopie des Profils: MakePrism baut an den Kanten seiner Eingabe (gekrümmte Kanten bekommen neue Kurven
    // auf Flächen) – das Profil, ein früherer Stand im Verlauf, bliebe sonst nicht unverändert. Die Historie führt über
    // die Kopie zurück zu den Teilformen des Profils (KopieHistorie).
    BRepBuilderAPI_Copy profilKopie(get(profile).shape, false, false);
    auto shape = profilKopie.Shape();
    // Eine geschlossene planare Kurve ist ein Volumenprofil. Der Face-Builder erhält die
    // Kanten (der Kopie), damit die Prism-Historie deren Tags weitergeben kann.
    if (shape.ShapeType() == TopAbs_WIRE) {
      if (!BRep_Tool::IsClosed(shape))
        throw Error("ungueltige_eingabe", "Hochziehen braucht eine geschlossene Kurve.");
      BRepBuilderAPI_MakeFace face(TopoDS::Wire(shape), true);
      if (!face.IsDone())
        throw Error("ungueltige_eingabe", "Die Kurve liegt nicht in einer Ebene.");
      shape = face.Face();
    }
    if (shape.ShapeType() != TopAbs_FACE)
      throw Error("ungueltige_eingabe", "Hochziehen braucht eine Fläche oder geschlossene Kurve.");
    double height = number(data, "hoehe");
    if (std::abs(height) < 1e-12)
      throw Error("ungueltige_eingabe", "Die Höhe darf nicht null sein.");
    gp_Dir dir = data.contains("richtung") ? direction(data.at("richtung"))
                                           : gp_Dir(0, 0, 1);
    BRepPrimAPI_MakePrism prism(shape, gp_Vec(dir) * height, false, true);
    prism.Build(progress());
    checkCancelled();
    done(prism);
    Json history;
    KopieHistorie prismHistorie(profilKopie, prism);
    Id result = add(prism.Shape(), {{profile, &prismHistorie}}, &history);
    if (data.contains("boolean")) {
      const auto &b = data.at("boolean");
      Json out =
          booleanOperation(b.at("art"), handleId(b.at("ziel")), {result});
      std::vector<Id> prismTags = get(result).faceTags;
      const auto &prismEdges = get(result).edgeTags;
      prismTags.insert(prismTags.end(), prismEdges.begin(), prismEdges.end());
      out["historie"] = compose(history, out.at("historie"), prismTags);
      // Die zusammengesetzte Historie braucht das Zwischen-Prisma nicht mehr.
      entries.erase(result);
      return out;
    }
    return {{"koerper", result}, {"historie", history}};
  }

  if (art == "loft") {
    // Zwilling von op_loft (WASM, loft-oc.js): gleiche Prüfungen und Meldungen, Ergebnis ohne Historie.
    const Json solidValue = data.value("solid", Json(true));
    const Json ruledValue = data.value("ruled", Json(false));
    const Json glaettenValue = data.value("glaetten", Json(false));
    if (!solidValue.is_boolean() || !ruledValue.is_boolean() || !glaettenValue.is_boolean())
      throw Error("ungueltige_eingabe", "solid, ruled und glaetten müssen true oder false sein.");
    const auto vec3 = [](const Json &v) {
      std::array<double, 3> r{std::nan(""), std::nan(""), std::nan("")};
      if (v.is_array() && v.size() == 3)
        for (int i = 0; i < 3; ++i)
          if (v[i].is_number()) r[i] = v[i].get<double>();
      return r;
    };
    std::vector<Querschnitt> schnitte;
    const Json &liste = data.value("querschnitte", Json());
    if (!liste.is_array()) throw Error("ungueltige_eingabe", "'querschnitte' muss ein Array sein.");
    for (const Json &q : liste) {
      Querschnitt s;
      const std::string qArt = q.is_object() && q.value("art", Json()).is_string() ? q.at("art").get<std::string>() : "";
      if (qArt == "spline") {
        s.art = Querschnitt::Spline;
        if (q.value("punkte", Json()).is_array())
          for (const Json &p : q.at("punkte")) s.punkte.push_back(vec3(p));
      } else {
        s.art = Querschnitt::Ellipse;
        s.mitte = vec3(q.value("mitte", Json()));
        s.normale = vec3(q.value("normale", Json()));
        s.xAchse = vec3(q.value("xAchse", Json()));
        s.a = q.value("a", Json()).is_number() ? q.at("a").get<double>() : std::nan("");
        s.b = q.value("b", Json()).is_number() ? q.at("b").get<double>() : std::nan("");
        if (qArt != "ellipse") s.art = static_cast<Querschnitt::Art>(-1); // unbekannte Art → Meldung aus loftBauenEx
      }
      schnitte.push_back(std::move(s));
    }
    LoftOptionen opt;
    opt.solid = solidValue.get<bool>();
    opt.ruled = ruledValue.get<bool>();
    opt.glatt = glaettenValue.get<bool>();
    std::string fehlerText;
    LoftInfo info;
    TopoDS_Shape form = loftBauenEx(schnitte, opt, fehlerText, &info);
    if (!fehlerText.empty() || form.IsNull())
      throw Error("ungueltige_eingabe", fehlerText.empty() ? "Loft fehlgeschlagen." : fehlerText);
    if (!info.gueltig) {
      std::string text;
      for (const auto &h : info.hinweise) text += (text.empty() ? "" : " ") + h;
      throw Error("geometrie_fehlgeschlagen", text.empty() ? "Der Loft ist ungültig." : text);
    }
    Json hinweise = Json::array();
    for (const auto &h : info.hinweise) hinweise.push_back(h);
    return {{"koerper", add(form)}, {"volumen", info.hatVolumen ? Json(info.volumen) : Json()}, {"hinweise", hinweise}};
  }
  if (art == "drehen") {
    const Json angleValue = data.value("winkel", Json(360));
    const Json startValue = data.value("start", Json(0));
    if (!angleValue.is_number() || !startValue.is_number() ||
        !std::isfinite(angleValue.get<double>()) ||
        !std::isfinite(startValue.get<double>()) ||
        angleValue.get<double>() < 1e-3 || angleValue.get<double>() > 360 + 1e-9)
      throw Error("ungueltige_eingabe",
                  "Der Drehwinkel muss zwischen 0,001° und 360° liegen.");
    const double angle = angleValue.get<double>(), start = startValue.get<double>();
    const bool full = std::abs(angle - 360) <= 1e-9;
    const auto &axis = data.at("achse");
    const gp_Pnt a = point(axis.at("punkt"));
    const gp_Dir d = direction(axis.at("richtung"));
    const Id profile = handleId(data.at("profil"));
    auto shape = get(profile).shape;
    const char *profileError =
        "Drehen braucht eine Fläche, Region oder geschlossene ebene Kurve.";
    if (shape.ShapeType() == TopAbs_EDGE && BRep_Tool::IsClosed(shape)) {
      BRepBuilderAPI_MakeWire wire(TopoDS::Edge(shape));
      if (!wire.IsDone())
        throw Error("ungueltige_eingabe", profileError);
      shape = wire.Wire();
    }
    if (shape.ShapeType() == TopAbs_WIRE && BRep_Tool::IsClosed(shape)) {
      // Originalkanten teilen, damit add() ihre Profil-Tags wiederfindet.
      BRepBuilderAPI_MakeFace face(TopoDS::Wire(shape), true);
      if (!face.IsDone())
        throw Error("ungueltige_eingabe", "Die Kurve liegt nicht in einer Ebene.");
      shape = face.Face();
    }
    if (shape.ShapeType() != TopAbs_FACE)
      throw Error("ungueltige_eingabe", profileError);
    const auto face = TopoDS::Face(shape);
    BRepAdaptor_Surface surface(face, true);
    if (surface.GetType() != GeomAbs_Plane)
      throw Error("ungueltige_eingabe", "Das Profil muss eben sein.");
    const auto plane = surface.Plane();
    const auto n = plane.Axis().Direction();
    if (std::abs(n.Dot(d)) > 1e-7 ||
        std::abs(gp_Vec(plane.Location(), a).Dot(gp_Vec(n))) > drehToleranz)
      throw Error("ungueltige_eingabe",
                  "Die Drehachse muss in der Ebene des Profils liegen.");
    // s = Abstand von der Achse innerhalb der Ebene (mit Vorzeichen); bis drehAchse liegt ein Punkt auf der Achse.
    const gp_Vec u = gp_Vec(d).Crossed(gp_Vec(n)).Normalized();
    TopTools_IndexedMapOfShape profileEdges;
    TopExp::MapShapes(face, TopAbs_EDGE, profileEdges);
    std::vector<AxisRange> ranges;
    double low = std::numeric_limits<double>::infinity(), high = -low;
    bool uncertain = false;
    for (int i = 1; i <= profileEdges.Extent(); ++i) {
      ranges.push_back(axisBounds(TopoDS::Edge(profileEdges(i)), a, u, gp_Vec(d)));
      low = std::min(low, ranges.back().low);
      high = std::max(high, ranges.back().high);
      uncertain = uncertain || ranges.back().uncertain;
    }
    const char *crossingError = "Das Profil schneidet die Drehachse.";
    if (low < -drehAchse && high > drehAchse)
      throw Error("ungueltige_eingabe", crossingError);
    if (!profileValid(face, ranges))
      throw Error("ungueltige_eingabe",
                  "Das Profil überschneidet sich selbst oder ist keine gültige Fläche.");
    const gp_Ax1 rotationAxis(a, d);
    // Gedreht wird eine Kopie des Profils, schon in Startlage. MakeRevol hängt
    // sonst an jede gemeinsame Profilkante neue PCurves: das Profil – ein
    // veröffentlichtes, also unveränderliches Shape – wüchse mit jedem Aufruf
    // (100 Teilumläufe: 201 Kurven an einer Kante), Vorschauen würden stetig
    // langsamer. Der Körper überstreicht so [start, start + winkel].
    gp_Trsf startPose;
    const double startReduced = std::fmod(start, 360);
    if (startReduced != 0)
      startPose.SetRotation(rotationAxis, startReduced * pi / 180);
    BRepBuilderAPI_Transform copy(face, startPose, true);
    done(copy);
    // Blieb die Achsprüfung unsicher, heißt ein Fehlschlag oder ein ungültiger
    // Körper (add prüft), dass das Profil die Achse doch schneidet – wie WASM.
    try {
      BRepPrimAPI_MakeRevol revol(copy.Shape(), rotationAxis,
                                  full ? 2 * pi : angle * pi / 180, false);
      revol.Build(progress());
      checkCancelled();
      done(revol);
      DrehHistorie wrapper(revol, copy, profileEdges, ranges, a, gp_Vec(d), full);
      Json history;
      const Id result = add(revol.Shape(), {{profile, &wrapper}}, &history);
      return {{"koerper", result}, {"historie", history}};
    } catch (const Error &e) {
      if (uncertain && e.code == "geometrie_fehlgeschlagen")
        throw Error("ungueltige_eingabe", crossingError);
      throw;
    } catch (const Standard_Failure &) {
      if (uncertain)
        throw Error("ungueltige_eingabe", crossingError);
      throw;
    }
  }

  if (art == "boolean")
    return booleanOperation(data.at("art"), handleId(data.at("ziel")),
                            handleIds(data.at("werkzeuge")));

  // Nur für Tests, nicht im Protokoll: eine Anfrage, die hängt – sie rechnet nichts, antwortet nicht und lässt sich
  // nicht abbrechen, wie eine festgefahrene Rechnung in OpenCascade. So lässt sich „Berechnung neu starten“ prüfen,
  // ohne dass der Test vom Tempo des Rechners abhängt. Nur mit FORMWERK_KERN_TESTHAKEN=1 in der Umgebung des Kerns;
  // nach `sekunden` (höchstens 600) endet sie von selbst mit einem Fehler.
  if (art == "test_haengen") {
    const char *haken = std::getenv("FORMWERK_KERN_TESTHAKEN");
    if (!haken || std::string(haken) != "1")
      throw Error("nicht_unterstuetzt", "Diese Anfrage gibt es nur für Tests.");
    const double sekunden = std::min(600.0, number(data, "sekunden", true));
    const auto ende = std::chrono::steady_clock::now() + std::chrono::duration<double>(sekunden);
    while (std::chrono::steady_clock::now() < ende)
      std::this_thread::sleep_for(std::chrono::milliseconds(20));
    throw Error("geometrie_fehlgeschlagen", "Die Test-Anfrage hat bis zum Ende gehangen.");
  }

  // Nur für Tests, nicht im Protokoll: prüft die Abschottung des Kern-Hosts aus dem Rechen-Thread heraus – dort, wo
  // fremde Dateien gelesen werden. Je Prüfung „ok“ oder der Name des Fehlers (EPERM, EACCES, ENOENT …); nichts davon
  // richtet etwas an (execve auf einen Pfad, den es nicht gibt; Sockets, die gleich wieder zu sind; eine Probedatei, die
  // gleich wieder weg ist). Nur mit FORMWERK_KERN_TESTHAKEN=1, wie test_haengen.
  if (art == "test_abschottung") {
    const char *haken = std::getenv("FORMWERK_KERN_TESTHAKEN");
    if (!haken || std::string(haken) != "1")
      throw Error("nicht_unterstuetzt", "Diese Anfrage gibt es nur für Tests.");
#ifdef __linux__
    const auto name = [](int e) -> std::string {
      if (const char *n = strerrorname_np(e)) return n;
      return std::to_string(e);
    };
    const auto ergebnis = [&](bool ok) -> std::string { return ok ? "ok" : name(errno); };
    const auto pfade = [&](const char *feld) {
      std::vector<std::string> aus;
      if (data.contains(feld) && data.at(feld).is_array())
        for (const auto &p : data.at(feld))
          if (p.is_string()) aus.push_back(p.get<std::string>());
      return aus;
    };
    std::vector<std::string> pruefen;
    if (data.contains("pruefen") && data.at("pruefen").is_array())
      for (const auto &p : data.at("pruefen"))
        if (p.is_string()) pruefen.push_back(p.get<std::string>());
    const auto soll = [&](const char *was) { return std::find(pruefen.begin(), pruefen.end(), was) != pruefen.end(); };
    Json out = Json::object();
    if (soll("faden")) {
      int seccomp = -1, nnp = -1;
      std::ifstream status("/proc/thread-self/status");
      for (std::string zeile; std::getline(status, zeile);) {
        if (zeile.rfind("Seccomp:", 0) == 0) seccomp = std::atoi(zeile.c_str() + 8);
        if (zeile.rfind("NoNewPrivs:", 0) == 0) nnp = std::atoi(zeile.c_str() + 11);
      }
      out["faden"] = {{"seccomp", seccomp}, {"noNewPrivs", nnp}};
    }
    if (soll("dateien")) {
      const long abi = syscall(444 /* landlock_create_ruleset */, nullptr, 0, 1U /* VERSION */);
      out["landlock"] = {{"abi", abi > 0 ? abi : 0}};
      Json lesen = Json::object(), schreiben = Json::object();
      for (const auto &p : pfade("lesen")) {
        errno = 0;
        const int fd = open(p.c_str(), O_RDONLY | O_CLOEXEC);
        lesen[p] = ergebnis(fd >= 0);
        if (fd >= 0) close(fd);
      }
      for (const auto &p : pfade("schreiben")) {
        errno = 0;
        const int fd = open(p.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
        schreiben[p] = ergebnis(fd >= 0);
        if (fd >= 0) {
          close(fd);
          unlink(p.c_str());
        }
      }
      out["lesen"] = lesen;
      out["schreiben"] = schreiben;
    }
    if (soll("socket")) {
      Json sockets = Json::object();
      const std::pair<const char *, std::pair<int, int>> arten[] = {
          {"inet", {AF_INET, SOCK_STREAM}}, {"inet6", {AF_INET6, SOCK_STREAM}}, {"udp", {AF_INET, SOCK_DGRAM}},
          {"unix", {AF_UNIX, SOCK_STREAM}}};
      for (const auto &[wie, a] : arten) {
        errno = 0;
        const int fd = socket(a.first, a.second | SOCK_CLOEXEC, 0);
        sockets[wie] = ergebnis(fd >= 0);
        if (fd >= 0) close(fd);
      }
      out["socket"] = sockets;
    }
    if (soll("execve")) {
      const char *nirgends = "/formwerk-test-abschottung-gibt-es-nicht";
      const char *argv[] = {nirgends, nullptr};
      const char *envp[] = {nullptr};
      errno = 0;
      syscall(SYS_execve, nirgends, argv, envp);
      out["execve"] = name(errno);
    }
    return out;
#else
    throw Error("nicht_unterstuetzt", "Die Abschottung gibt es nur unter Linux.");
#endif
  }

  // Nur für Tests (vertrag-test „Ergebnisprüfung“), nicht im Protokoll: prüft ein beliebiges – auch künstlich falsches –
  // Ergebnis samt Tag-Historie so, wie booleanOperation es nach dem Rechnen tut. befund: null oder {code, text, details}
  if (art == "pruefen_boolean") {
    const std::string mode = data.at("art");
    if (mode != "vereinen" && mode != "abziehen" && mode != "schneiden")
      throw Error("ungueltige_eingabe", "Unbekannte boolesche Operation.");
    const Id target = handleId(data.at("ziel"));
    const std::vector<Id> tools = handleIds(data.at("werkzeuge"));
    std::vector<const Entry *> eingang = {&get(target)};
    std::vector<TopoDS_Shape> toolShapes;
    for (Id handle : tools) {
      eingang.push_back(&get(handle));
      toolShapes.push_back(get(handle).shape);
    }
    const Entry &ergebnis = get(handleId(data.at("ergebnis")));
    TagHistorieOp historie(eingang, ergebnis, data.at("historie").at("abbildung"));
    try {
      // Der Boolean rechnet auf Kopien: ein Ergebnis teilt keine Fläche mit seinen Operanden. „Steht selbst im Ergebnis“
      // heißt hier: eine Ergebnisfläche derselben Art mit gleichem Inhalt und Schwerpunkt (wie ergebnisPruefen in wasmkern.ts)
      struct Abdruck { GeomAbs_SurfaceType art; double inhalt; gp_Pnt mitte; };
      const auto abdruck = [](const TopoDS_Shape &f) {
        GProp_GProps g;
        BRepGProp::SurfaceProperties(f, g);
        return Abdruck{BRepAdaptor_Surface(TopoDS::Face(f)).GetType(), g.Mass(), g.CentreOfMass()};
      };
      std::vector<Abdruck> ergebnisAbdruecke;
      for (int i = 1; i <= ergebnis.faces.Extent(); i++) ergebnisAbdruecke.push_back(abdruck(ergebnis.faces(i)));
      const auto steht = [&](const TopoDS_Shape &f) {
        const Abdruck a = abdruck(f);
        return std::any_of(ergebnisAbdruecke.begin(), ergebnisAbdruecke.end(), [&](const Abdruck &b) {
          return b.art == a.art && std::abs(b.inhalt - a.inhalt) <= 1e-6 * std::max(1.0, std::abs(a.inhalt)) &&
                 b.mitte.Distance(a.mitte) <= 1e-6;
        });
      };
      booleanPruefen(mode, get(target).shape, toolShapes, historie, ergebnis.shape, [this] { checkCancelled(); }, progress(), steht);
    } catch (const Error &e) {
      if (e.code != "geometrie_fehlgeschlagen")
        throw;
      return {{"befund", {{"code", e.code}, {"text", e.what()}, {"details", e.details}}}};
    }
    return {{"befund", nullptr}};
  }

  if (art == "rundung" || art == "fase") {
    const Id handle = handleId(data.at("koerper"));
    const auto &entry = get(handle);
    const auto &shape = entry.shape;
    const auto tags = tagIds(data.at("kanten"));
    if (tags.empty())
      throw Error("ungueltige_eingabe", "Es wurden keine Kanten ausgewählt.");
    std::vector<TopoDS_Edge> edges;
    std::set<Id> unique;
    for (Id tag : tags)
      if (unique.insert(tag).second) {
        auto edge = tagged(handle, tag);
        if (edge.ShapeType() != TopAbs_EDGE)
          throw Error("nicht_gefunden", "Der Kantentag wurde nicht gefunden.");
        edges.push_back(TopoDS::Edge(edge));
      }
    // Parameter vorab prüfen (identisch zu WASM wasmkern.ts)
    double r = 0, r2 = 0;
    bool hatR2 = false;
    double width = 0, width2 = 0, angleDeg = 0;
    bool hatWidth2 = false, hatAngle = false, hatFlaeche = false;
    Id flaecheTag = 0;
    TopoDS_Face refFace;
    if (art == "rundung") {
      r = number(data, "radius", true);
      if (data.contains("radius2") && !data.at("radius2").is_null()) {
        if (!data.at("radius2").is_number())
          throw Error("ungueltige_eingabe", "Der Endradius muss größer als 0 sein");
        r2 = data.at("radius2").get<double>();
        if (!std::isfinite(r2) || !(r2 > 0))
          throw Error("ungueltige_eingabe", "Der Endradius muss größer als 0 sein");
        hatR2 = std::abs(r2 - r) > 1e-12;
      }
    } else {
      width = number(data, "breite", true);
      if (data.contains("breite2") && !data.at("breite2").is_null()) {
        if (!data.at("breite2").is_number())
          throw Error("ungueltige_eingabe", "Die zweite Breite muss größer als 0 sein");
        width2 = data.at("breite2").get<double>();
        if (!std::isfinite(width2) || !(width2 > 0))
          throw Error("ungueltige_eingabe", "Die zweite Breite muss größer als 0 sein");
        hatWidth2 = true;
      }
      if (data.contains("winkel") && !data.at("winkel").is_null()) {
        if (!data.at("winkel").is_number())
          throw Error("ungueltige_eingabe", "Der Fasenwinkel muss zwischen 0° und 90° liegen");
        angleDeg = data.at("winkel").get<double>();
        if (!std::isfinite(angleDeg) || !(angleDeg > 0 && angleDeg < 90))
          throw Error("ungueltige_eingabe", "Der Fasenwinkel muss zwischen 0° und 90° liegen");
        hatAngle = true;
      }
      if (hatWidth2 && hatAngle)
        throw Error("ungueltige_eingabe", "Entweder zweite Breite oder Winkel angeben, nicht beides");
      if (data.contains("flaeche") && !data.at("flaeche").is_null()) {
        flaecheTag = tagId(data.at("flaeche"));
        auto f = tagged(handle, flaecheTag);
        if (f.ShapeType() != TopAbs_FACE)
          throw Error("ungueltige_eingabe", "Der Bezugs-Tag ist keine Fläche");
        refFace = TopoDS::Face(f);
        hatFlaeche = true;
      }
    }
    const bool asymFase = art == "fase" && (hatAngle || (hatWidth2 && (std::abs(width2 - width) > 1e-12 || hatFlaeche)));
    std::vector<TopoDS_Face> edgeFaces;
    if (asymFase) {
      edgeFaces.reserve(edges.size());
      for (const auto &edge : edges) {
        bool gefunden = false;
        Id bestTag = 0;
        TopoDS_Face bestFace;
        for (int i = 1; i <= entry.faces.Extent(); ++i) {
          const TopoDS_Shape &fs = entry.faces.FindKey(i);
          bool grenzt = false;
          for (TopExp_Explorer ex(fs, TopAbs_EDGE); ex.More(); ex.Next()) {
            if (ex.Current().IsSame(edge)) {
              grenzt = true;
              break;
            }
          }
          if (!grenzt) continue;
          const Id fTag = entry.faceTags[static_cast<size_t>(i - 1)];
          if (hatFlaeche) {
            if (fTag == flaecheTag) {
              bestFace = TopoDS::Face(fs);
              gefunden = true;
              break;
            }
          } else if (!gefunden || fTag < bestTag) {
            bestTag = fTag;
            bestFace = TopoDS::Face(fs);
            gefunden = true;
          }
        }
        if (!gefunden)
          throw Error("ungueltige_eingabe", hatFlaeche ? "Die Bezugsfläche grenzt nicht an jede gewählte Kante" : "Zu einer gewählten Kante wurde keine angrenzende Fläche gefunden");
        edgeFaces.push_back(bestFace);
      }
    }
    // Gerechnet wird auf einer Kopie (mit Geometrie): OpenCascade schreibt beim Runden und Fasen in Teilformen der
    // Eingabe (Kurven auf der Fläche an einer Naht) – auch wenn das Ergebnis danach verworfen wird. Der Ausgangskörper
    // wäre sonst still verändert (gemessen: Volumen 465,8 → 331,7 nach einer abgelehnten Fase; wie WASM).
    BRepBuilderAPI_Copy copy(shape, true, false);
    const TopoDS_Shape work = copy.Shape();
    std::unique_ptr<BRepBuilderAPI_MakeShape> op;
    if (art == "rundung") {
      auto fillet = std::make_unique<BRepFilletAPI_MakeFillet>(work);
      for (const auto &edge : edges) {
        const auto workEdge = TopoDS::Edge(copy.ModifiedShape(edge));
        if (hatR2)
          fillet->Add(r, r2, workEdge);
        else
          fillet->Add(r, workEdge);
      }
      op = std::move(fillet);
    } else {
      auto chamfer = std::make_unique<BRepFilletAPI_MakeChamfer>(work);
      for (size_t i = 0; i < edges.size(); ++i) {
        const auto workEdge = TopoDS::Edge(copy.ModifiedShape(edges[i]));
        if (asymFase) {
          const auto workFace = TopoDS::Face(copy.ModifiedShape(edgeFaces[i]));
          if (hatAngle)
            chamfer->AddDA(width, angleDeg * (M_PI / 180.0), workEdge, workFace);
          else
            chamfer->Add(width, width2, workEdge, workFace);
        } else {
          chamfer->Add(width, workEdge);
        }
      }
      op = std::move(chamfer);
    }
    op->Build(progress());
    checkCancelled();
    done(*op);
    KopieHistorie historie(copy, *op);
    Json history;
    Id result = add(op->Shape(), {{handle, &historie}}, &history);
    return {{"koerper", result}, {"historie", history}};
  }

  // Ebene Flächen versetzen – Prüfreihenfolge, Grenzen und Meldungen wie WASM (wasmkern.ts
  // op_flaechenVersetzen). Je Fläche ein Schritt; Prisma von der Deckfläche zurück, vereinen bzw. abziehen.
  if (art == "flaechenVersetzen") {
    const Id handle = handleId(data.at("koerper"));
    const double distance = number(data, "abstand");
    if (std::abs(distance) < 1e-9)
      throw Error("ungueltige_eingabe", "Der Abstand darf nicht 0 sein");
    if (!data.at("flaechen").is_array() || data.at("flaechen").empty())
      throw Error("ungueltige_eingabe", "Es ist keine Fläche gewählt");
    const auto tags = tagIds(data.at("flaechen"));
    get(handle);
    std::vector<Id> order;
    std::set<Id> seen;
    for (Id t : tags)
      if (seen.insert(t).second)
        order.push_back(t);

    // Schräge Nachbarn und runde Flächen außer dem einfachen Zylinder: nur fwkern (BRepOffset_MakeOffset), danach
    // BRepCheck (add) und Volumen
    auto viaMakeOffset = [&](Id body, const TopoDS_Face &face, Id tag, Json &stepHistory) -> Id {
      const Entry &e = get(body);
      FaceOffset op;
      op.run(e.shape, {face}, distance, progress());
      checkCancelled();
      if (!op.IsDone())
        throw Error("geometrie_fehlgeschlagen",
                    "Die Fläche lässt sich so nicht versetzen – kleineren Abstand wählen");
      // MakeOffset liefert im Skin-Modus eine geschlossene Schale – als Körper fassen (dieselben Flächen, die
      // Historie gilt weiter)
      TopoDS_Shape shape = op.Shape();
      if (shape.ShapeType() == TopAbs_SHELL) {
        BRepBuilderAPI_MakeSolid solid(TopoDS::Shell(shape));
        done(solid);
        TopoDS_Solid koerper = solid.Solid();
        BRepLib::OrientClosedSolid(koerper);
        shape = koerper;
      }
      Id result = add(shape, {{body, &op}}, &stepHistory);
      // Versetzte und angepasste Flächen meldet MakeOffset als „erzeugt aus“ – sie behalten ihren Tag (Vertrag):
      // ein neuer Tag aus genau einer Quelle derselben Art, die selbst nicht mehr vorkommt, wird zu dieser Quelle
      tagsZurueck(get(result), e, stepHistory);
      const auto &r = get(result);
      GProp_GProps props;
      BRepGProp::VolumeProperties(r.shape, props);
      if (!(props.Mass() > 1e-9) ||
          std::find(r.faceTags.begin(), r.faceTags.end(), tag) == r.faceTags.end()) {
        entries.erase(result);
        throw offsetLimit(distance, std::numeric_limits<double>::quiet_NaN());
      }
      return result;
    };

    // Runde Flächen (wie WASM zylinderVersetzen): voller Zylinder, dessen Nachbarn lauter Planflächen ⟂
    // Achse an seinen beiden Enden sind – Rohr zwischen altem und neuem Radius über [t_min, t_max], vereinen (+) bzw.
    // abziehen (−); die Rohrwand auf dem neuen Radius trägt den Tag der Fläche, ihre Kreiskanten die alten Tags.
    // Sonst BRepOffset_MakeOffset.
    auto offsetCylinder = [&](Id body, Id tag, const TopoDS_Face &face, Json &stepHistory) -> Id {
      const Entry &e = get(body);
      const gp_Cylinder cyl = BRepAdaptor_Surface(face).Cylinder();
      const gp_Vec a(cyl.Axis().Direction());
      const gp_Pnt c0 = cyl.Location();
      const double R = cyl.Radius();
      auto along = [&](const gp_Pnt &p) { return gp_Vec(c0, p).Dot(a); };
      const bool hole = cylinderHole(face);
      const double rNew = hole ? R - distance : R + distance;
      if (!(rNew > offsetInPlane))
        throw offsetLimit(distance, R);
      double u0, u1, v0, v1;
      BRepTools::UVBounds(face, u0, u1, v0, v1);
      bool simple = u1 - u0 >= 2 * M_PI - 1e-9;
      double tMin = std::numeric_limits<double>::infinity(), tMax = -tMin;
      for (TopExp_Explorer v(face, TopAbs_VERTEX); v.More(); v.Next()) {
        const double t = along(BRep_Tool::Pnt(TopoDS::Vertex(v.Current())));
        tMin = std::min(tMin, t);
        tMax = std::max(tMax, t);
      }
      std::set<int> own;
      for (TopExp_Explorer x(face, TopAbs_EDGE); x.More(); x.Next())
        own.insert(e.edges.FindIndex(x.Current()));
      for (int i = 1; i <= e.faces.Extent() && simple; i++) {
        if (e.faceTags[i - 1] == tag)
          continue;
        bool neighbour = false;
        for (TopExp_Explorer x(e.faces(i), TopAbs_EDGE); x.More() && !neighbour; x.Next())
          neighbour = own.count(e.edges.FindIndex(x.Current())) > 0;
        if (!neighbour)
          continue;
        BRepAdaptor_Surface g(TopoDS::Face(e.faces(i)));
        if (g.GetType() != GeomAbs_Plane ||
            gp_Vec(g.Plane().Axis().Direction()).Crossed(a).Magnitude() > offsetPerpendicular) {
          simple = false;
          break;
        }
        GProp_GProps props;
        BRepGProp::SurfaceProperties(e.faces(i), props);
        const double t = along(props.CentreOfMass());
        simple = std::abs(t - tMin) <= offsetInPlane || std::abs(t - tMax) <= offsetInPlane;
      }
      if (!simple)
        return viaMakeOffset(body, face, tag, stepHistory);
      const gp_Ax2 ax2(c0.Translated(a * tMin), cyl.Axis().Direction());
      BRepPrimAPI_MakeCylinder outer(ax2, std::max(R, rNew), tMax - tMin);
      BRepPrimAPI_MakeCylinder inner(ax2, std::min(R, rNew), tMax - tMin);
      outer.Build();
      inner.Build();
      done(outer);
      done(inner);
      const Id o = add(outer.Shape()), in = add(inner.Shape());
      Json tube;
      try {
        tube = booleanOperation("abziehen", o, {in});
      } catch (...) {
        entries.erase(o);
        entries.erase(in);
        throw;
      }
      entries.erase(o);
      entries.erase(in);
      const Id tool = tube.at("koerper").get<Id>();
      Entry &w = get(tool);
      std::set<Id> intermediate(w.faceTags.begin(), w.faceTags.end());
      intermediate.insert(w.edgeTags.begin(), w.edgeTags.end());
      int wall = 0;
      for (int i = 1; i <= w.faces.Extent() && !wall; i++) {
        BRepAdaptor_Surface ws(TopoDS::Face(w.faces(i)));
        if (ws.GetType() == GeomAbs_Cylinder && std::abs(ws.Cylinder().Radius() - rNew) <= 1e-7)
          wall = i;
      }
      if (!wall) {
        entries.erase(tool);
        throw Error("geometrie_fehlgeschlagen", "Das Versatz-Rohr hat keine Wand");
      }
      w.faceTags[wall - 1] = tag;
      intermediate.erase(tag);
      // Kanten der neuen Wand ↔ Kanten der alten: je Ende (t_min, t_max, sonst Naht) eins zu eins, sonst über die
      // radial auf den neuen Radius geschobene Mitte
      auto level = [&](const gp_Pnt &m) {
        const double t = along(m);
        return std::abs(t - tMin) <= 1e-6 ? 'u' : std::abs(t - tMax) <= 1e-6 ? 'o' : 'n';
      };
      struct Old {
        Id tag;
        char level;
        gp_Pnt m;
      };
      std::vector<Old> old;
      for (int idx : own) {
        if (idx <= 0)
          continue;
        const gp_Pnt m = edgeMiddle(e.edges(idx));
        const gp_Pnt q = c0.Translated(a * along(m));
        old.push_back({e.edgeTags[idx - 1], level(m), q.Translated(gp_Vec(q, m) * (rNew / R))});
      }
      std::vector<std::pair<int, gp_Pnt>> fresh;
      for (TopExp_Explorer x(w.faces(wall), TopAbs_EDGE); x.More(); x.Next()) {
        const int j = w.edges.FindIndex(x.Current());
        if (j && std::none_of(fresh.begin(), fresh.end(), [&](const auto &f) { return f.first == j; }))
          fresh.push_back({j, edgeMiddle(x.Current())});
      }
      for (const auto &[j, m] : fresh) {
        const char l = level(m);
        std::vector<const Old *> same;
        for (const auto &x : old)
          if (x.level == l)
            same.push_back(&x);
        const auto freshSame = std::count_if(fresh.begin(), fresh.end(), [&](const auto &f) { return level(f.second) == l; });
        const Old *hit = nullptr;
        if (same.size() == 1 && freshSame == 1)
          hit = same[0];
        else
          for (const Old *x : same)
            if (x->m.Distance(m) <= 1e-6) {
              hit = x;
              break;
            }
        if (!hit)
          continue;
        w.edgeTags[j - 1] = hit->tag;
        intermediate.erase(hit->tag);
      }
      Json r;
      try {
        r = booleanOperation(distance > 0 ? "vereinen" : "abziehen", body, {tool});
      } catch (...) {
        entries.erase(tool);
        throw;
      }
      entries.erase(tool);
      const Id result = r.at("koerper").get<Id>();
      const auto &res = get(result);
      if (std::find(res.faceTags.begin(), res.faceTags.end(), tag) == res.faceTags.end()) {
        entries.erase(result);
        throw offsetLimit(distance, std::numeric_limits<double>::quiet_NaN());
      }
      stepHistory = withoutIntermediate(r.at("historie"), intermediate);
      return result;
    };
    auto offsetFace = [&](Id body, Id tag, Json &stepHistory) -> Id {
      const Entry &e = get(body);
      TopoDS_Shape found = tagged(body, tag);
      if (found.ShapeType() != TopAbs_FACE)
        throw Error("ungueltige_eingabe", "Tag " + std::to_string(tag) + " ist keine Fläche");
      const TopoDS_Face face = TopoDS::Face(found);
      BRepAdaptor_Surface surface(face);
      if (surface.GetType() == GeomAbs_Cylinder)
        return offsetCylinder(body, tag, face, stepHistory);
      if (surface.GetType() != GeomAbs_Plane)
        return viaMakeOffset(body, face, tag, stepHistory);
      gp_Dir n = surface.Plane().Axis().Direction();
      if (face.Orientation() == TopAbs_REVERSED)
        n.Reverse();
      const gp_Vec nv(n);
      const double o = gp_Vec(surface.Plane().Location().XYZ()).Dot(nv);
      std::set<int> own;
      for (TopExp_Explorer x(face, TopAbs_EDGE); x.More(); x.Next())
        own.insert(e.edges.FindIndex(x.Current()));
      double limitIn = std::numeric_limits<double>::infinity();
      double limitOut = limitIn;
      bool perpendicular = true;
      for (int i = 1; i <= e.faces.Extent(); i++) {
        if (e.faceTags[i - 1] == tag)
          continue;
        bool neighbour = false;
        for (TopExp_Explorer x(e.faces(i), TopAbs_EDGE); x.More() && !neighbour; x.Next())
          neighbour = own.count(e.edges.FindIndex(x.Current())) > 0;
        if (!neighbour)
          continue;
        BRepAdaptor_Surface g(TopoDS::Face(e.faces(i)));
        bool perp = false;
        if (g.GetType() == GeomAbs_Plane)
          perp = std::abs(g.Plane().Axis().Direction().Dot(n)) <= offsetPerpendicular;
        else if (g.GetType() == GeomAbs_Cylinder)
          perp = gp_Vec(g.Cylinder().Axis().Direction()).Crossed(nv).Magnitude() <=
                 offsetPerpendicular;
        if (!perp) {
          perpendicular = false;
          break;
        }
        double lo = std::numeric_limits<double>::infinity(), hi = -lo;
        for (TopExp_Explorer v(e.faces(i), TopAbs_VERTEX); v.More(); v.Next()) {
          const double d =
              gp_Vec(BRep_Tool::Pnt(TopoDS::Vertex(v.Current())).XYZ()).Dot(nv) - o;
          lo = std::min(lo, d);
          hi = std::max(hi, d);
        }
        if (hi <= offsetInPlane)
          limitIn = std::min(limitIn, -lo);
        else if (lo >= -offsetInPlane)
          limitOut = std::min(limitOut, hi);
      }
      if (!perpendicular)
        return viaMakeOffset(body, face, tag, stepHistory);
      const double limit = distance < 0 ? limitIn : limitOut;
      if (std::abs(distance) >= limit - offsetInPlane)
        throw offsetLimit(distance, limit);
      gp_Trsf shift;
      shift.SetTranslation(nv * distance);
      BRepBuilderAPI_Transform moved(face, shift, true);
      done(moved);
      BRepPrimAPI_MakePrism prism(moved.Shape(), nv * -distance, false, true);
      done(prism);
      const Id tool = add(prism.Shape());
      Entry &w = get(tool);
      std::set<Id> intermediate(w.faceTags.begin(), w.faceTags.end());
      intermediate.insert(w.edgeTags.begin(), w.edgeTags.end());
      int deck = 0;
      for (int i = 1; i <= w.faces.Extent() && !deck; i++) {
        BRepAdaptor_Surface ws(TopoDS::Face(w.faces(i)));
        if (ws.GetType() != GeomAbs_Plane)
          continue;
        const double c = gp_Vec(ws.Plane().Location().XYZ()).Dot(nv);
        if (std::abs(std::abs(ws.Plane().Axis().Direction().Dot(n)) - 1) <= 1e-9 &&
            std::abs(c - o - distance) <= 1e-6)
          deck = i;
      }
      if (!deck) {
        entries.erase(tool);
        throw Error("geometrie_fehlgeschlagen", "Das Versatz-Prisma hat keine Deckfläche");
      }
      w.faceTags[deck - 1] = tag;
      intermediate.erase(tag);
      for (TopExp_Explorer x(w.faces(deck), TopAbs_EDGE); x.More(); x.Next()) {
        const int j = w.edges.FindIndex(x.Current());
        if (!j)
          continue;
        const gp_Pnt m = edgeMiddle(x.Current());
        for (int idx : own)
          if (idx > 0 && edgeMiddle(e.edges(idx)).Translated(nv * distance).Distance(m) <= 1e-6) {
            w.edgeTags[j - 1] = e.edgeTags[idx - 1];
            intermediate.erase(e.edgeTags[idx - 1]);
            break;
          }
      }
      Json r;
      try {
        r = booleanOperation(distance > 0 ? "vereinen" : "abziehen", body, {tool});
      } catch (...) {
        entries.erase(tool);
        throw;
      }
      entries.erase(tool);
      const Id result = r.at("koerper").get<Id>();
      const auto &res = get(result);
      if (std::find(res.faceTags.begin(), res.faceTags.end(), tag) == res.faceTags.end()) {
        entries.erase(result);
        throw offsetLimit(distance, std::numeric_limits<double>::quiet_NaN());
      }
      stepHistory = withoutIntermediate(r.at("historie"), intermediate);
      return result;
    };

    Id current = handle;
    Json history;
    std::vector<Id> temporary;
    try {
      for (Id tag : order) {
        Json step;
        const Id next = offsetFace(current, tag, step);
        if (current != handle)
          temporary.push_back(current);
        current = next;
        history = history.is_null() ? step : compose(history, step, {});
      }
    } catch (...) {
      if (current != handle)
        temporary.push_back(current);
      for (Id h : temporary)
        entries.erase(h);
      throw;
    }
    for (Id h : temporary)
      entries.erase(h);
    return {{"koerper", current}, {"historie", history}};
  }

  // Schale (BRepOffsetAPI_MakeThickSolid, Join = Intersection) – Prüfungen und Meldungen wie WASM op_schale
  if (art == "schale") {
    const Id handle = handleId(data.at("koerper"));
    const auto &dv = data.at("dicke");
    if (!dv.is_number() || !std::isfinite(dv.get<double>()) || !(dv.get<double>() > 0))
      throw Error("ungueltige_eingabe", "Die Wandstärke muss größer als 0 sein");
    const double thickness = dv.get<double>();
    const auto &rv = data.at("richtung");
    if (!rv.is_string() || (rv != "innen" && rv != "aussen"))
      throw Error("ungueltige_eingabe", "Richtung „innen“ oder „aussen“");
    const bool inside = rv == "innen";
    if (!data.at("offen").is_array() || data.at("offen").empty())
      throw Error("ungueltige_eingabe", "Für eine Schale mindestens eine Fläche öffnen");
    const auto &shape = get(handle).shape;
    if (inside) {
      Bnd_Box box;
      BRepBndLib::Add(shape, box, false);
      double x0, y0, z0, x1, y1, z1;
      box.Get(x0, y0, z0, x1, y1, z1);
      const double thin = std::min({x1 - x0, y1 - y0, z1 - z0});
      if (thickness >= thin / 2 - 1e-9)
        throw Error("ungueltige_eingabe", "Wand zu dick – höchstens " + mmText(thin / 2) +
                                              " mm (halbe kleinste Dicke)");
    }
    TopTools_ListOfShape open;
    for (Id tag : tagIds(data.at("offen"))) {
      auto f = tagged(handle, tag);
      if (f.ShapeType() != TopAbs_FACE)
        throw Error("ungueltige_eingabe", "Tag " + std::to_string(tag) + " ist keine Fläche");
      open.Append(f);
    }
    BRepOffsetAPI_MakeThickSolid op;
    op.MakeThickSolidByJoin(shape, open, inside ? -thickness : thickness, 1e-6,
                            BRepOffset_Skin, Standard_False, Standard_False,
                            GeomAbs_Intersection, Standard_False, progress());
    checkCancelled();
    if (!op.IsDone())
      throw Error("geometrie_fehlgeschlagen",
                  "Die Schale ist fehlgeschlagen – Wand dünner wählen oder Rundungen größer als die Wand");
    BRepCheck_Analyzer check(op.Shape());
    GProp_GProps props;
    BRepGProp::VolumeProperties(op.Shape(), props);
    if (!check.IsValid() || !(props.Mass() > 1e-9))
      throw Error("ungueltige_eingabe", "Wand zu dick – das Ergebnis ist kein gültiger Körper");
    Json history;
    Id result = add(op.Shape(), {{handle, &op}}, &history, false, true); // oben geprüft
    return {{"koerper", result}, {"historie", history}};
  }

  // Teilen (BRepAlgoAPI_Splitter an unendlicher Ebene) – Zwilling von op_teilen in wasmkern.ts
  if (art == "teilen") {
    if (!data.contains("ebene") || !data.at("ebene").is_object())
      throw Error("ungueltige_eingabe",
                  "Die Schnittebene braucht Punkt und Normale aus je drei endlichen Zahlen.");
    const auto &ebene = data.at("ebene");
    const gp_Pnt p0 = point(ebene.at("punkt"));
    const gp_Dir nDir = direction(ebene.at("normale"));
    const gp_Vec n(nDir);
    const Id handle = handleId(data.at("koerper"));
    const auto &origShape = get(handle).shape;
    BRepBuilderAPI_Copy copy(origShape, false, false);
    const TopoDS_Shape quelle = copy.Shape();

    if (!TopExp_Explorer(quelle, TopAbs_SOLID).More())
      throw Error("ungueltige_eingabe", "Teilen braucht einen Volumenkörper.");

    Bnd_Box box;
    BRepBndLib::Add(quelle, box, false);
    if (box.IsVoid())
      throw Error("ungueltige_eingabe", "Teilen braucht einen Volumenkörper.");
    double x0, y0, z0, x1, y1, z1;
    box.Get(x0, y0, z0, x1, y1, z1);
    double eckeMin = std::numeric_limits<double>::infinity(), eckeMax = -eckeMin;
    for (double x : {x0, x1})
      for (double y : {y0, y1})
        for (double z : {z0, z1}) {
          const double d = gp_Vec(p0, gp_Pnt(x, y, z)).Dot(n);
          eckeMin = std::min(eckeMin, d);
          eckeMax = std::max(eckeMax, d);
        }
    if (eckeMax <= 1e-5 || eckeMin >= -1e-5)
      throw Error("ungueltige_eingabe",
                  "Die Schnittebene schneidet den Körper nicht in zwei Seiten.");

    const gp_Pnt mitte((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    const double diag = std::hypot(x1 - x0, y1 - y0, z1 - z0);
    const double halb = mitte.Distance(p0) + diag * 2.0 + 10.0;
    BRepBuilderAPI_MakeFace werkzeug(gp_Pln(p0, nDir), -halb, halb, -halb, halb);
    done(werkzeug);

    TopTools_ListOfShape args, tools;
    args.Append(quelle);
    tools.Append(werkzeug.Face());
    BRepAlgoAPI_Splitter teiler;
    teiler.SetArguments(args);
    teiler.SetTools(tools);
    teiler.SetNonDestructive(true);
    teiler.SetToFillHistory(true);
    teiler.SetFuzzyValue(1e-6);
    teiler.Build(progress());
    checkCancelled();
    if (teiler.HasErrors())
      throw Error("geometrie_fehlgeschlagen",
                  "Der Körper ließ sich an dieser Ebene nicht teilen.");

    struct TeilSolid {
      TopoDS_Shape shape;
      std::string seite;
      gp_Pnt schwerpunkt;
    };
    std::vector<TeilSolid> stuecke;
    for (TopExp_Explorer exS(teiler.Shape(), TopAbs_SOLID); exS.More(); exS.Next()) {
      const TopoDS_Shape s = TopoDS::Solid(exS.Current());
      GProp_GProps props;
      BRepGProp::VolumeProperties(s, props);
      if (!(props.Mass() > 1e-9))
        continue;
      const gp_Pnt sp = props.CentreOfMass();
      double dMin = std::numeric_limits<double>::infinity(), dMax = -dMin;
      for (TopExp_Explorer exV(s, TopAbs_VERTEX); exV.More(); exV.Next()) {
        const gp_Pnt p = BRep_Tool::Pnt(TopoDS::Vertex(exV.Current()));
        const double d = gp_Vec(p0, p).Dot(n);
        dMin = std::min(dMin, d);
        dMax = std::max(dMax, d);
      }
      const double spD = gp_Vec(p0, sp).Dot(n);
      const std::string seite = (dMax > 1e-5 && dMin >= -1e-4)
                                    ? "oben"
                                    : (dMin < -1e-5 && dMax <= 1e-4)
                                          ? "unten"
                                          : (spD >= 0 ? "oben" : "unten");
      stuecke.push_back({s, seite, sp});
    }
    const bool hatUnten = std::any_of(stuecke.begin(), stuecke.end(),
                                      [](const auto &x) { return x.seite == "unten"; });
    const bool hatOben = std::any_of(stuecke.begin(), stuecke.end(),
                                     [](const auto &x) { return x.seite == "oben"; });
    if (!hatUnten || !hatOben)
      throw Error("ungueltige_eingabe",
                  "Die Schnittebene schneidet den Körper nicht in zwei Seiten.");

    std::sort(stuecke.begin(), stuecke.end(), [](const TeilSolid &a, const TeilSolid &b) {
      if (a.seite != b.seite)
        return a.seite == "unten";
      const double ax[3] = {a.schwerpunkt.X(), a.schwerpunkt.Y(), a.schwerpunkt.Z()};
      const double bx[3] = {b.schwerpunkt.X(), b.schwerpunkt.Y(), b.schwerpunkt.Z()};
      for (int i = 0; i < 3; ++i)
        if (std::abs(ax[i] - bx[i]) > 1e-5)
          return ax[i] < bx[i];
      return false;
    });

    for (const auto &st : stuecke)
      valid(st.shape);

    KopieHistorie historie(copy, teiler);
    std::set<Id> reserved;
    Json koerperIds = Json::array(), seiten = Json::array(), historien = Json::array();
    for (const auto &st : stuecke) {
      Json h;
      const Id id = add(st.shape, {{handle, &historie}}, &h, false, true, &reserved);
      koerperIds.push_back(id);
      seiten.push_back(st.seite);
      historien.push_back(std::move(h));
    }
    return {{"koerper", koerperIds}, {"seiten", seiten}, {"historien", historien}};
  }

  // Sweep (BRepOffsetAPI_MakePipeShell, CorrectedFrenet) – Zwilling von op_sweep in wasmkern.ts
  if (art == "sweep") {
    const Json eckenVal = data.value("ecken", Json("eckig"));
    if (!eckenVal.is_string() || (eckenVal != "eckig" && eckenVal != "rund"))
      throw Error("ungueltige_eingabe", "ecken muss „eckig“ oder „rund“ sein.");
    const bool rund = eckenVal == "rund";
    std::vector<Id> pfadIds = {handleId(data.at("pfad"))};
    if (data.contains("pfadKurven")) {
      if (!data.at("pfadKurven").is_array())
        throw Error("ungueltige_eingabe", "pfadKurven muss eine Liste von Handles sein.");
      for (Id h : handleIds(data.at("pfadKurven")))
        pfadIds.push_back(h);
    }
    const Id profilId = handleId(data.at("profil"));
    const auto &profilEntry = get(profilId);
    for (Id h : pfadIds)
      get(h);

    TopoDS_Compound alle;
    BRep_Builder verbund;
    verbund.MakeCompound(alle);
    verbund.Add(alle, profilEntry.shape);
    for (Id h : pfadIds)
      verbund.Add(alle, get(h).shape);
    BRepBuilderAPI_Copy copy(alle, false, false);

    // 1. Pfad-Draht aus allen Pfad-Kanten zusammensetzen
    TopTools_ListOfShape kanten;
    for (Id h : pfadIds) {
      const TopoDS_Shape sf = copy.ModifiedShape(get(h).shape);
      if (sf.ShapeType() != TopAbs_WIRE && sf.ShapeType() != TopAbs_EDGE)
        throw Error("ungueltige_eingabe",
                    "Sweep braucht eine Kurve oder einen Linienzug als Pfad.");
      for (TopExp_Explorer ex(sf, TopAbs_EDGE); ex.More(); ex.Next())
        kanten.Append(ex.Current());
    }
    if (kanten.IsEmpty())
      throw Error("ungueltige_eingabe", "Der Pfad enthält keine Kurve.");
    BRepBuilderAPI_MakeWire drahtBau;
    drahtBau.Add(kanten);
    if (!drahtBau.IsDone())
      throw Error("ungueltige_eingabe", "Der Pfad ist nicht zusammenhängend oder ungültig.");
    const TopoDS_Wire pfadDraht = drahtBau.Wire();
    GProp_GProps pfadProps;
    BRepGProp::LinearProperties(pfadDraht, pfadProps);
    if (!BRepCheck_Analyzer(pfadDraht).IsValid() || !(pfadProps.Mass() > 1e-6))
      throw Error("ungueltige_eingabe", "Der Pfad ist nicht zusammenhängend oder ungültig.");

    // 2. Profil-Fläche prüfen und Außen-/Innenringe extrahieren
    const TopoDS_Shape pRoh = copy.ModifiedShape(profilEntry.shape);
    const TopAbs_ShapeEnum pTyp = pRoh.ShapeType();
    TopoDS_Face flaeche;
    if (pTyp == TopAbs_FACE)
      flaeche = TopoDS::Face(pRoh);
    else if ((pTyp == TopAbs_WIRE || pTyp == TopAbs_EDGE) && BRep_Tool::IsClosed(pRoh)) {
      TopoDS_Wire w;
      if (pTyp == TopAbs_WIRE)
        w = TopoDS::Wire(pRoh);
      else {
        BRepBuilderAPI_MakeWire mw(TopoDS::Edge(pRoh));
        if (!mw.IsDone())
          throw Error("ungueltige_eingabe",
                      "Sweep braucht eine geschlossene ebene Fläche oder Kurve als Profil.");
        w = mw.Wire();
      }
      BRepBuilderAPI_MakeFace fb(w, true);
      if (!fb.IsDone())
        throw Error("ungueltige_eingabe", "Das Profil liegt nicht in einer Ebene.");
      flaeche = fb.Face();
    } else
      throw Error("ungueltige_eingabe",
                  "Sweep braucht eine geschlossene ebene Fläche oder Kurve als Profil.");

    BRepAdaptor_Surface surface(flaeche, true);
    if (surface.GetType() != GeomAbs_Plane)
      throw Error("ungueltige_eingabe", "Das Profil muss eben sein.");
    if (!BRepCheck_Analyzer(flaeche).IsValid())
      throw Error("ungueltige_eingabe",
                  "Das Profil überschneidet sich selbst oder ist keine gültige ebene Fläche.");

    const TopoDS_Wire aussen = BRepTools::OuterWire(flaeche);
    std::vector<TopoDS_Wire> innen;
    for (TopExp_Explorer exW(flaeche, TopAbs_WIRE); exW.More(); exW.Next()) {
      const TopoDS_Wire w = TopoDS::Wire(exW.Current());
      if (!w.IsSame(aussen))
        innen.push_back(w);
    }

    // 3. Krümmungs-Faltungsprüfung am Außenring
    checkSweepCurvature(pfadDraht, aussen);

    const bool pfadGeschlossen = BRep_Tool::IsClosed(pfadDraht);
    const BRepBuilderAPI_TransitionMode uebergang =
        rund ? BRepBuilderAPI_RoundCorner : BRepBuilderAPI_RightCorner;

    auto einzelSweep = [&](const TopoDS_Wire &draht, bool mitHistorie, Json *outHist) -> Id {
      BRepOffsetAPI_MakePipeShell ps(pfadDraht);
      ps.SetMode(Standard_True);
      ps.SetTransitionMode(uebergang);
      ps.Add(draht, Standard_False, Standard_False);
      ps.Build(progress());
      checkCancelled();
      if (!ps.IsDone() || !ps.MakeSolid())
        throw Error("geometrie_fehlgeschlagen",
                    "Sweep konnte keinen geschlossenen Körper bilden.");
      const TopoDS_Shape roh = ps.Shape();
      GProp_GProps props;
      BRepGProp::VolumeProperties(roh, props);
      if (!TopExp_Explorer(roh, TopAbs_SOLID).More() || !allInSolids(roh) ||
          !BRepCheck_Analyzer(roh).IsValid() || !(props.Mass() > 1e-9))
        throw Error("geometrie_fehlgeschlagen",
                    "Sweep hat keinen gültigen Körper erzeugt.");
      if (!mitHistorie)
        return add(roh, {}, nullptr, false, true);
      TopoDS_Shape firstFace;
      if (pTyp == TopAbs_FACE && !pfadGeschlossen) {
        const TopoDS_Shape fs = ps.FirstShape();
        if (!fs.IsNull() && fs.ShapeType() == TopAbs_FACE)
          firstFace = fs;
      }
      SweepHistorie swHist(copy, ps, pTyp == TopAbs_FACE ? TopoDS_Shape(flaeche) : TopoDS_Shape(),
                           firstFace);
      return add(roh, {{profilId, &swHist}}, outHist, false, true);
    };

    Json aussenHist;
    const Id aussenId = einzelSweep(aussen, true, &aussenHist);
    if (innen.empty())
      return {{"koerper", aussenId}, {"historie", aussenHist}};

    std::vector<Id> innenIds;
    std::set<Id> innenTags;
    try {
      for (const auto &w : innen) {
        const Id hid = einzelSweep(w, false, nullptr);
        innenIds.push_back(hid);
        const auto &ei = get(hid);
        innenTags.insert(ei.faceTags.begin(), ei.faceTags.end());
        innenTags.insert(ei.edgeTags.begin(), ei.edgeTags.end());
      }
      std::vector<Id> aussenTags = get(aussenId).faceTags;
      const auto &aussenEdges = get(aussenId).edgeTags;
      aussenTags.insert(aussenTags.end(), aussenEdges.begin(), aussenEdges.end());
      Json out = booleanOperation("abziehen", aussenId, innenIds);
      out["historie"] = withoutIntermediate(
          compose(aussenHist, out.at("historie"), aussenTags), innenTags);
      entries.erase(aussenId);
      for (Id hid : innenIds)
        entries.erase(hid);
      return out;
    } catch (...) {
      entries.erase(aussenId);
      for (Id hid : innenIds)
        entries.erase(hid);
      throw;
    }
  }

  // Entformungsschräge (BRepOffsetAPI_DraftAngle) – Zwilling von op_entformen in wasmkern.ts
  if (art == "entformen") {
    const Id handle = handleId(data.at("koerper"));
    if (!data.contains("flaechen") || !data.at("flaechen").is_array() ||
        data.at("flaechen").empty())
      throw Error("ungueltige_eingabe",
                  "Mindestens eine Fläche zum Neigen wählen");
    const auto &wv = data.at("winkel");
    if (!wv.is_number() || !std::isfinite(wv.get<double>()) ||
        std::abs(wv.get<double>()) < 1e-3 || std::abs(wv.get<double>()) > 85.0)
      throw Error("ungueltige_eingabe",
                  "Der Winkel muss zwischen −85° und 85° liegen (nicht 0°)");
    const double rad = wv.get<double>() * M_PI / 180.0;
    const gp_Dir pull = direction(data.at("richtung"));
    if (!data.contains("ebene") || !data.at("ebene").is_object())
      throw Error("ungueltige_eingabe",
                  "Die Neutralebene braucht Punkt und Normale.");
    const gp_Pln pln(point(data.at("ebene").at("punkt")),
                     direction(data.at("ebene").at("normale")));
    const auto &origShape = get(handle).shape;
    BRepBuilderAPI_Copy copy(origShape, false, false);
    const TopoDS_Shape quelle = copy.Shape();
    BRepOffsetAPI_DraftAngle op(quelle);
    std::set<Id> gesehen;
    for (Id tag : tagIds(data.at("flaechen"))) {
      if (!gesehen.insert(tag).second)
        continue;
      auto fOrig = tagged(handle, tag);
      if (fOrig.ShapeType() != TopAbs_FACE)
        throw Error("ungueltige_eingabe",
                    "Tag " + std::to_string(tag) + " ist keine Fläche");
      const TopoDS_Shape fKopie = copy.ModifiedShape(fOrig);
      op.Add(TopoDS::Face(fKopie), pull, rad, pln, Standard_True);
      if (!op.AddDone())
        throw Error("geometrie_fehlgeschlagen",
                    "Diese Fläche lässt sich nicht in dieser Richtung neigen");
    }
    op.Build(progress());
    checkCancelled();
    if (!op.IsDone())
      throw Error("geometrie_fehlgeschlagen",
                  "Entformungsschräge ist fehlgeschlagen – Winkel kleiner wählen");
    BRepCheck_Analyzer check(op.Shape());
    GProp_GProps props;
    BRepGProp::VolumeProperties(op.Shape(), props);
    if (!check.IsValid() || !(props.Mass() > 1e-9))
      throw Error("geometrie_fehlgeschlagen",
                  "Entformungsschräge ergibt keinen gültigen Körper – Winkel kleiner wählen");
    struct DraftHistory : BRepBuilderAPI_MakeShape {
      BRepBuilderAPI_Copy *cp;
      BRepOffsetAPI_DraftAngle *da;
      DraftHistory(BRepBuilderAPI_Copy *c, BRepOffsetAPI_DraftAngle *d) : cp(c), da(d) {}
      const TopTools_ListOfShape &Modified(const TopoDS_Shape &S) override {
        return da->Modified(cp->ModifiedShape(S));
      }
      const TopTools_ListOfShape &Generated(const TopoDS_Shape &S) override {
        return da->Generated(cp->ModifiedShape(S));
      }
      Standard_Boolean IsDeleted(const TopoDS_Shape &S) override {
        return da->IsDeleted(cp->ModifiedShape(S));
      }
    };
    DraftHistory hist(&copy, &op);
    Json history;
    Id result = add(op.Shape(), {{handle, &hist}}, &history, false, true);
    return {{"koerper", result}, {"historie", history}};
  }

  // Technische 2D-Projektion mit HLR (HLRBRep_Algo) – Zwilling von op_projektion2d in wasmkern.ts
  if (art == "projektion2d") {
    if (!data.contains("handles") || !data.at("handles").is_array() ||
        data.at("handles").empty())
      throw Error("ungueltige_eingabe",
                  "Mindestens ein Körper für die 2D-Projektion erforderlich");
    const auto handles = handleIds(data.at("handles"));
    const bool hatMat = data.contains("matrizen") && !data.at("matrizen").is_null();
    if (hatMat && (!data.at("matrizen").is_array() ||
                   data.at("matrizen").size() != handles.size()))
      throw Error("ungueltige_eingabe",
                  "Anzahl der Matrizen muss der Anzahl der Körper entsprechen");
    const gp_Vec nVec(direction(data.at("richtung")));
    const gp_Vec obenRoh = vector(data.at("oben"));
    gp_Vec hoch = obenRoh - nVec * obenRoh.Dot(nVec);
    if (hoch.Magnitude() <= 1e-9)
      throw Error("ungueltige_eingabe", "Blickrichtung und Oben dürfen nicht parallel sein.");
    hoch.Normalize();
    const gp_Vec rechts = hoch.Crossed(nVec);
    const bool mitVerdeckt = !data.contains("verdeckt") || data.at("verdeckt").get<bool>();

    Handle(HLRBRep_Algo) hlr = new HLRBRep_Algo();
    for (size_t i = 0; i < handles.size(); i++) {
      BRepBuilderAPI_Copy copy(get(handles[i]).shape, false, false);
      TopoDS_Shape s = copy.Shape();
      if (hatMat) {
        BRepBuilderAPI_Transform tr(s, transform(data.at("matrizen").at(i)), true);
        done(tr);
        s = tr.Shape();
      }
      hlr->Add(s, 0);
    }
    gp_Ax2 ax2(gp_Pnt(0, 0, 0), gp_Dir(nVec), gp_Dir(rechts));
    hlr->Projector(HLRAlgo_Projector(ax2));
    hlr->Update();
    hlr->Hide();
    checkCancelled();
    HLRBRep_HLRToShape zuForm(hlr);
    auto lesen = [](const TopoDS_Shape &comp, Json &ziel) {
      if (comp.IsNull())
        return;
      for (TopExp_Explorer exp(comp, TopAbs_EDGE); exp.More(); exp.Next()) {
        TopoDS_Edge edge = TopoDS::Edge(exp.Current());
        try {
          BRepLib::BuildCurve3d(edge, 1e-5, GeomAbs_C1, 14, 10000);
          BRepAdaptor_Curve curve(edge);
          const double u0 = curve.FirstParameter(), u1 = curve.LastParameter();
          if (!std::isfinite(u0) || !std::isfinite(u1) || std::abs(u1 - u0) <= 1e-9)
            continue;
          const GeomAbs_CurveType typ = curve.GetType();
          int schritte = 32;
          if (typ == GeomAbs_Line)
            schritte = 1;
          else if (typ == GeomAbs_Circle)
            schritte = std::max(16, std::min(96, static_cast<int>(std::ceil(std::abs(u1 - u0) / (M_PI / 24.0)))));
          Json pts = Json::array();
          for (int k = 0; k <= schritte; k++) {
            const gp_Pnt p = curve.Value(u0 + ((u1 - u0) * k) / schritte);
            pts.push_back(Json::array({p.X(), p.Y()}));
          }
          if (pts.size() >= 2) {
            const double dx = pts.back()[0].get<double>() - pts.front()[0].get<double>();
            const double dy = pts.back()[1].get<double>() - pts.front()[1].get<double>();
            if (pts.size() > 2 || std::hypot(dx, dy) > 1e-5)
              ziel.push_back(std::move(pts));
          }
        } catch (...) {
          // entartete Projektionskante überspringen
        }
      }
    };
    Json sichtbar = Json::array();
    Json verdeckt = Json::array();
    lesen(zuForm.VCompound(), sichtbar);
    lesen(zuForm.OutLineVCompound(), sichtbar);
    lesen(zuForm.Rg1LineVCompound(), sichtbar);
    if (mitVerdeckt) {
      lesen(zuForm.HCompound(), verdeckt);
      lesen(zuForm.OutLineHCompound(), verdeckt);
    }
    return {{"sichtbar", sichtbar}, {"verdeckt", verdeckt}};
  }

  // Echtes helikales 3D-ISO-60°-Gewinde – Zwilling von op_gewinde in wasmkern.ts
  if (art == "gewinde") {
    const std::string gArt = data.at("art").get<std::string>();
    if (gArt != "aussen" && gArt != "innen")
      throw Error("ungueltige_eingabe", "Gewindeart muss aussen oder innen sein.");
    const gp_Pnt basisP = point(data.at("basis"));
    const gp_Vec achseV = vector(data.at("achse"));
    const std::array<double, 3> basis = {basisP.X(), basisP.Y(), basisP.Z()};
    const std::array<double, 3> achseRoh = {achseV.X(), achseV.Y(), achseV.Z()};
    const double durchmesser = number(data, "durchmesser", true);
    const double steigung = number(data, "steigung", true);
    const double laenge = number(data, "laenge", true);
    const double spiel = data.contains("spiel") && !data.at("spiel").is_null() ? number(data, "spiel") : 0.0;
    const bool links = data.value("links", false);
    if (durchmesser < 1.0 || durchmesser > 100.0)
      throw Error("ungueltige_eingabe", "Durchmesser muss zwischen 1 und 100 mm liegen.");
    if (steigung < 0.2 || steigung > 10.0 || steigung >= durchmesser * 0.45)
      throw Error("ungueltige_eingabe", "Steigung passt nicht zum Durchmesser.");
    if (laenge < steigung || laenge > 500.0)
      throw Error("ungueltige_eingabe", "Gewindelänge muss mindestens eine Steigung und höchstens 500 mm betragen.");
    if (spiel < -0.5 || spiel > 1.5)
      throw Error("ungueltige_eingabe", "Gewindespiel muss zwischen -0,5 und 1,5 mm liegen.");
    const double alen = std::hypot(achseRoh[0], achseRoh[1], achseRoh[2]);
    if (!(alen > 1e-6))
      throw Error("ungueltige_eingabe", "Gewindeachse darf nicht 0 sein.");
    const std::array<double, 3> ez = {achseRoh[0] / alen, achseRoh[1] / alen, achseRoh[2] / alen};
    const std::array<double, 3> ref = std::abs(ez[2]) < 0.9 ? std::array<double, 3>{0.0, 0.0, 1.0} : std::array<double, 3>{1.0, 0.0, 0.0};
    const double rx = ref[1] * ez[2] - ref[2] * ez[1];
    const double ry = ref[2] * ez[0] - ref[0] * ez[2];
    const double rz = ref[0] * ez[1] - ref[1] * ez[0];
    const double rlen = std::hypot(rx, ry, rz);
    const std::array<double, 3> e1 = {rx / rlen, ry / rlen, rz / rlen};

    const double H = steigung * std::sqrt(3.0) / 2.0;
    const double rMajor = durchmesser / 2.0;
    const double rMinor = rMajor - (5.0 / 8.0) * H;
    const double sgn = (gArt == "aussen") ? -1.0 : 1.0;
    const double rMax = rMajor + sgn * spiel;
    const double rKern = std::max(0.2, rMinor + sgn * spiel);
    const double rIn = std::max(0.1, rKern - 0.12);
    if (!(rMax > rKern + 0.05))
      throw Error("ungueltige_eingabe", "Gewindetiefe zu klein für das gewählte Spiel.");

    const bool hatZiel = data.contains("koerper") && !data.at("koerper").is_null();
    const Id zielId = hatZiel ? handleId(data.at("koerper")) : 0;
    if (hatZiel) (void)get(zielId); // früh prüfen

    const double z0 = -steigung;
    const double gesamtL = laenge + 2.0 * steigung;
    const double turns = gesamtL / steigung;
    const std::array<double, 3> p0 = {basis[0] + z0 * ez[0], basis[1] + z0 * ez[1], basis[2] + z0 * ez[2]};
    gp_Ax3 ax3(gp_Pnt(p0[0], p0[1], p0[2]), gp_Dir(ez[0], ez[1], ez[2]), gp_Dir(e1[0], e1[1], e1[2]));
    Handle(Geom_CylindricalSurface) cyl = new Geom_CylindricalSurface(ax3, rKern);
    Handle(Geom2d_Line) line2d = new Geom2d_Line(gp_Pnt2d(0.0, 0.0), gp_Dir2d(links ? -2.0 * M_PI : 2.0 * M_PI, steigung));
    const double segLen = std::hypot(2.0 * M_PI * turns, gesamtL);
    TopoDS_Edge helixEdge = BRepBuilderAPI_MakeEdge(line2d, cyl, 0.0, segLen).Edge();
    BRepLib::BuildCurve3d(helixEdge);
    TopoDS_Wire spine = BRepBuilderAPI_MakeWire(helixEdge).Wire();

    const double halfBase = steigung * 0.44;
    const double halfCrest = steigung * 0.10;
    auto pt = [&](double rad, double dz) {
      return gp_Pnt(p0[0] + rad * e1[0] + dz * ez[0], p0[1] + rad * e1[1] + dz * ez[1], p0[2] + rad * e1[2] + dz * ez[2]);
    };
    const gp_Pnt pts[4] = {pt(rIn, -halfBase), pt(rMax, -halfCrest), pt(rMax, halfCrest), pt(rIn, halfBase)};
    BRepBuilderAPI_MakeWire mw;
    for (int i = 0; i < 4; ++i)
      mw.Add(BRepBuilderAPI_MakeEdge(pts[i], pts[(i + 1) % 4]).Edge());
    BRepOffsetAPI_MakePipeShell pipe(spine);
    pipe.SetMode(gp_Dir(ez[0], ez[1], ez[2]));
    pipe.Add(mw.Wire(), Standard_False, Standard_False);
    pipe.Build();
    if (!pipe.IsDone() || !pipe.MakeSolid())
      throw Error("geometrie_fehlgeschlagen", "3D-Gewindegang konnte nicht erzeugt werden.");

    gp_Ax2 ax2Start(gp_Pnt(p0[0], p0[1], p0[2]), gp_Dir(ez[0], ez[1], ez[2]), gp_Dir(e1[0], e1[1], e1[2]));
    TopoDS_Shape kernCyl = BRepPrimAPI_MakeCylinder(ax2Start, rKern, gesamtL).Shape();
    BRepAlgoAPI_Fuse fuseKern(kernCyl, pipe.Shape());
    done(fuseKern);

    gp_Ax2 ax2Clip(gp_Pnt(basis[0], basis[1], basis[2]), gp_Dir(ez[0], ez[1], ez[2]), gp_Dir(e1[0], e1[1], e1[2]));
    TopoDS_Shape clipCyl = BRepPrimAPI_MakeCylinder(ax2Clip, rMax + 1.0, laenge).Shape();
    BRepAlgoAPI_Common trimOp(fuseKern.Shape(), clipCyl);
    done(trimOp);

    if (!hatZiel) {
      Json history = {{"abbildung", Json::array()}, {"erzeugtAus", Json::array()}};
      Id result = add(trimOp.Shape());
      return {{"koerper", result}, {"historie", history}};
    }
    const TopoDS_Shape &ziel = get(zielId).shape;
    if (gArt == "aussen") {
      BRepAlgoAPI_Fuse op(ziel, trimOp.Shape());
      done(op);
      Json history;
      Id result = add(op.Shape(), {{zielId, &op}}, &history);
      return {{"koerper", result}, {"historie", history}};
    } else {
      BRepAlgoAPI_Cut op(ziel, trimOp.Shape());
      done(op);
      Json history;
      Id result = add(op.Shape(), {{zielId, &op}}, &history);
      return {{"koerper", result}, {"historie", history}};
    }
  }

  // Direkt-Heilen / Flächen entfernen – Zwilling von op_flaecheEntfernen in wasmkern.ts
  if (art == "flaecheEntfernen") {
    const Id koerperId = handleId(data.at("koerper"));
    const auto &flaechenJson = data.at("flaechen");
    if (!flaechenJson.is_array() || flaechenJson.empty())
      throw Error("ungueltige_eingabe", "Mindestens eine Fläche zum Entfernen angeben.");
    const Entry &e = get(koerperId);
    std::map<Id, int> tagZuIdx;
    for (int i = 1; i <= e.faces.Extent(); ++i)
      tagZuIdx[e.faceTags[i - 1]] = i;
    std::set<Id> zielTags;
    for (const auto &v : flaechenJson) {
      const Id t = v.get<Id>();
      if (tagZuIdx.find(t) == tagZuIdx.end())
        throw Error("nicht_gefunden", "Fläche existiert im Körper nicht.");
      zielTags.insert(t);
    }
    if (e.faces.Extent() - static_cast<int>(zielTags.size()) < 1)
      throw Error("ungueltige_eingabe", "Es muss mindestens eine Fläche am Körper verbleiben.");

    std::vector<std::pair<Id, TopoDS_Face>> entfFlaechen, bleibFlaechen;
    for (int i = 1; i <= e.faces.Extent(); ++i) {
      const Id t = e.faceTags[i - 1];
      const TopoDS_Face f = TopoDS::Face(e.faces(i));
      if (zielTags.count(t)) entfFlaechen.push_back({t, f});
      else bleibFlaechen.push_back({t, f});
    }

    auto enthaeltKante = [](const std::vector<TopoDS_Edge> &liste, const TopoDS_Edge &ed) {
      for (const auto &x : liste)
        if (x.IsSame(ed)) return true;
      return false;
    };
    std::vector<TopoDS_Edge> entfKanten;
    for (const auto &ef : entfFlaechen) {
      for (TopExp_Explorer ex(ef.second, TopAbs_EDGE); ex.More(); ex.Next()) {
        const TopoDS_Edge ed = TopoDS::Edge(ex.Current());
        if (!enthaeltKante(entfKanten, ed)) entfKanten.push_back(ed);
      }
    }

    bool beruehrtAussen = false;
    for (const auto &bf : bleibFlaechen) {
      const TopoDS_Wire outer = BRepTools::OuterWire(bf.second);
      for (TopExp_Explorer ex(outer, TopAbs_EDGE); ex.More(); ex.Next()) {
        if (enthaeltKante(entfKanten, TopoDS::Edge(ex.Current()))) {
          beruehrtAussen = true;
          break;
        }
      }
      if (beruehrtAussen) break;
    }

    auto pruefeUndSpeichere = [&](const TopoDS_Shape &roh) -> Json {
      ShapeUpgrade_UnifySameDomain unify(roh, Standard_True, Standard_True, Standard_False);
      unify.Build();
      const TopoDS_Shape vereint = unify.Shape();
      GProp_GProps props;
      BRepGProp::VolumeProperties(vereint, props, Standard_False);
      BRepCheck_Analyzer pruef(vereint, Standard_True);
      if (!pruef.IsValid() || !(props.Mass() > 1e-6))
        throw Error("geometrie_fehlgeschlagen", "Geheilter Körper ist ungültig.");
      Json history = {{"abbildung", Json::array()}, {"erzeugtAus", Json::array()}};
      Id result = add(vereint);
      return {{"koerper", result}, {"historie", history}};
    };

    if (!beruehrtAussen) {
      BRepBuilderAPI_Sewing sew(1e-5, Standard_True, Standard_True, Standard_True, Standard_False);
      for (const auto &bf : bleibFlaechen) {
        const TopoDS_Wire outer = BRepTools::OuterWire(bf.second);
        std::vector<TopoDS_Wire> behaltenWires;
        bool hatLochEntfernt = false;
        for (TopExp_Explorer exW(bf.second, TopAbs_WIRE); exW.More(); exW.Next()) {
          const TopoDS_Wire w = TopoDS::Wire(exW.Current());
          if (w.IsSame(outer)) continue;
          bool trifft = false;
          for (TopExp_Explorer exE(w, TopAbs_EDGE); exE.More(); exE.Next()) {
            if (enthaeltKante(entfKanten, TopoDS::Edge(exE.Current()))) {
              trifft = true;
              break;
            }
          }
          if (trifft) hatLochEntfernt = true;
          else behaltenWires.push_back(w);
        }
        if (!hatLochEntfernt) {
          sew.Add(bf.second);
        } else {
          Handle(Geom_Surface) surf = BRep_Tool::Surface(bf.second);
          BRepBuilderAPI_MakeFace mf(surf, outer, Standard_True);
          for (const auto &iw : behaltenWires) mf.Add(iw);
          if (!mf.IsDone())
            throw Error("geometrie_fehlgeschlagen", "Nachbarfläche konnte nicht geheilt werden.");
          TopoDS_Face neueFace = mf.Face();
          if (bf.second.Orientation() == TopAbs_REVERSED)
            neueFace = TopoDS::Face(neueFace.Reversed());
          sew.Add(neueFace);
        }
      }
      sew.Perform();
      const TopoDS_Shape genaeht = sew.SewedShape();
      if (genaeht.ShapeType() != TopAbs_SHELL)
        throw Error("geometrie_fehlgeschlagen", "Flächen ließen sich nicht zu einer geschlossenen Hülle vernähen.");
      BRepBuilderAPI_MakeSolid ms(TopoDS::Shell(genaeht));
      if (!ms.IsDone())
        throw Error("geometrie_fehlgeschlagen", "Geheilte Hülle bildet keinen gültigen Volumenkörper.");
      ShapeFix_Solid fix(ms.Solid());
      fix.Perform();
      return pruefeUndSpeichere(fix.Solid());
    }

    // Weg B: Kanten-Rundung oder Kanten-Fase zwischen zwei ebenen Nachbarflächen heilen
    auto dot = [](const std::array<double, 3> &a, const std::array<double, 3> &b) {
      return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    };
    auto cross = [](const std::array<double, 3> &a, const std::array<double, 3> &b) -> std::array<double, 3> {
      return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
    };
    struct NachbarEbene {
      std::array<double, 3> p;
      std::array<double, 3> n;
      std::array<double, 3> kantenMitte;
      std::array<double, 3> kantenDir;
    };

    TopoDS_Shape aktuell = BRepBuilderAPI_Copy(e.shape).Shape();
    for (const auto &ef : entfFlaechen) {
      std::vector<TopoDS_Edge> efKanten;
      for (TopExp_Explorer ex(ef.second, TopAbs_EDGE); ex.More(); ex.Next())
        efKanten.push_back(TopoDS::Edge(ex.Current()));

      GProp_GProps fProps;
      BRepGProp::SurfaceProperties(ef.second, fProps);
      const gp_Pnt cm = fProps.CentreOfMass();
      const std::array<double, 3> mitte = {cm.X(), cm.Y(), cm.Z()};

      std::vector<std::array<double, 3>> eckpunkte;
      for (TopExp_Explorer exV(ef.second, TopAbs_VERTEX); exV.More(); exV.Next()) {
        const gp_Pnt vp = BRep_Tool::Pnt(TopoDS::Vertex(exV.Current()));
        eckpunkte.push_back({vp.X(), vp.Y(), vp.Z()});
      }

      std::vector<NachbarEbene> nachbarn;
      for (const auto &bf : bleibFlaechen) {
        BRepAdaptor_Surface ad(bf.second, Standard_True);
        if (ad.GetType() != GeomAbs_Plane) continue;
        bool gefunden = false;
        TopoDS_Edge gemKante;
        for (TopExp_Explorer exB(bf.second, TopAbs_EDGE); exB.More(); exB.Next()) {
          const TopoDS_Edge ed = TopoDS::Edge(exB.Current());
          if (enthaeltKante(efKanten, ed)) {
            gemKante = ed;
            gefunden = true;
            break;
          }
        }
        if (!gefunden) continue;
        const gp_Pln pln = ad.Plane();
        const gp_Pnt loc = pln.Location();
        const gp_Dir dir = pln.Axis().Direction();
        const double rev = bf.second.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
        GProp_GProps eProps;
        BRepGProp::LinearProperties(gemKante, eProps);
        const gp_Pnt ecm = eProps.CentreOfMass();
        std::vector<std::array<double, 3>> evs;
        for (TopExp_Explorer exEV(gemKante, TopAbs_VERTEX); exEV.More(); exEV.Next()) {
          const gp_Pnt vp = BRep_Tool::Pnt(TopoDS::Vertex(exEV.Current()));
          evs.push_back({vp.X(), vp.Y(), vp.Z()});
        }
        std::array<double, 3> kDir = {0, 0, 0};
        if (evs.size() >= 2) {
          const double dx = evs.back()[0] - evs.front()[0];
          const double dy = evs.back()[1] - evs.front()[1];
          const double dz = evs.back()[2] - evs.front()[2];
          const double dl = std::hypot(dx, dy, dz);
          if (dl > 1e-6) kDir = {dx / dl, dy / dl, dz / dl};
        }
        nachbarn.push_back({
            {loc.X(), loc.Y(), loc.Z()},
            {dir.X() * rev, dir.Y() * rev, dir.Z() * rev},
            {ecm.X(), ecm.Y(), ecm.Z()},
            kDir,
        });
      }

      bool geheilt = false;
      for (size_t i = 0; i < nachbarn.size() && !geheilt; ++i) {
        for (size_t j = i + 1; j < nachbarn.size() && !geheilt; ++j) {
          const auto &a = nachbarn[i];
          const auto &b = nachbarn[j];
          const auto dRoh = cross(a.n, b.n);
          const double dLen = std::hypot(dRoh[0], dRoh[1], dRoh[2]);
          if (dLen < 1e-4) continue;
          const std::array<double, 3> d = {dRoh[0] / dLen, dRoh[1] / dLen, dRoh[2] / dLen};
          if (std::abs(dot(a.kantenDir, d)) < 0.99 || std::abs(dot(b.kantenDir, d)) < 0.99) continue;

          const double d1 = dot(a.n, a.p), d2 = dot(b.n, b.p);
          const double n12 = dot(a.n, b.n);
          const double det = 1.0 - n12 * n12;
          if (std::abs(det) < 1e-7) continue;
          const double c1 = (d1 - d2 * n12) / det;
          const double c2 = (d2 - d1 * n12) / det;
          const std::array<double, 3> p0 = {
              c1 * a.n[0] + c2 * b.n[0],
              c1 * a.n[1] + c2 * b.n[1],
              c1 * a.n[2] + c2 * b.n[2],
          };

          const std::array<double, 3> mp = {mitte[0] - p0[0], mitte[1] - p0[1], mitte[2] - p0[2]};
          const double s1 = dot(mp, a.n), s2 = dot(mp, b.n);
          const bool konvex = s1 < -1e-4 && s2 < -1e-4;
          const bool konkav = s1 > 1e-4 && s2 > 1e-4;
          if (!konvex && !konkav) continue;

          double tMin = std::numeric_limits<double>::infinity();
          double tMax = -std::numeric_limits<double>::infinity();
          for (const auto &v : eckpunkte) {
            const double t = dot({v[0] - p0[0], v[1] - p0[1], v[2] - p0[2]}, d);
            if (t < tMin) tMin = t;
            if (t > tMax) tMax = t;
          }
          const double laenge = tMax - tMin;
          if (!(laenge > 1e-4)) continue;

          auto projAufTMin = [&](const std::array<double, 3> &pt) -> std::array<double, 3> {
            const double t = dot({pt[0] - p0[0], pt[1] - p0[1], pt[2] - p0[2]}, d);
            return {pt[0] + (tMin - t) * d[0], pt[1] + (tMin - t) * d[1], pt[2] + (tMin - t) * d[2]};
          };
          const std::array<double, 3> q0 = {p0[0] + tMin * d[0], p0[1] + tMin * d[1], p0[2] + tMin * d[2]};
          const auto q1 = projAufTMin(a.kantenMitte);
          const auto q2 = projAufTMin(b.kantenMitte);
          const double sehnenLen = std::hypot(q2[0] - q1[0], q2[1] - q1[1], q2[2] - q1[2]);
          if (!(sehnenLen > 1e-4)) continue;
          const std::array<double, 3> bisRoh = {a.n[0] + b.n[0], a.n[1] + b.n[1], a.n[2] + b.n[2]};
          const double bisLen = std::hypot(bisRoh[0], bisRoh[1], bisRoh[2]);
          if (bisLen < 1e-6) continue;
          const double sgn = konvex ? -1.0 : 1.0;
          const double ueberlapp = 0.25 * sehnenLen;
          const std::array<double, 3> qInnen = {
              (q1[0] + q2[0]) * 0.5 + (sgn * ueberlapp * bisRoh[0]) / bisLen,
              (q1[1] + q2[1]) * 0.5 + (sgn * ueberlapp * bisRoh[1]) / bisLen,
              (q1[2] + q2[2]) * 0.5 + (sgn * ueberlapp * bisRoh[2]) / bisLen,
          };

          BRepBuilderAPI_MakePolygon poly;
          poly.Add(gp_Pnt(q0[0], q0[1], q0[2]));
          poly.Add(gp_Pnt(q1[0], q1[1], q1[2]));
          poly.Add(gp_Pnt(qInnen[0], qInnen[1], qInnen[2]));
          poly.Add(gp_Pnt(q2[0], q2[1], q2[2]));
          poly.Close();
          if (!poly.IsDone()) continue;
          BRepBuilderAPI_MakeFace faceKeil(poly.Wire(), Standard_True);
          if (!faceKeil.IsDone()) continue;
          TopoDS_Shape keil = BRepPrimAPI_MakePrism(faceKeil.Face(), gp_Vec(d[0] * laenge, d[1] * laenge, d[2] * laenge), Standard_False, Standard_True).Shape();

          if (konvex) {
            BRepAlgoAPI_Fuse op(aktuell, keil);
            op.Build();
            if (op.IsDone()) {
              aktuell = op.Shape();
              geheilt = true;
            }
          } else {
            BRepAlgoAPI_Cut op(aktuell, keil);
            op.Build();
            if (op.IsDone()) {
              aktuell = op.Shape();
              geheilt = true;
            }
          }
        }
      }
      if (!geheilt)
        throw Error("geometrie_fehlgeschlagen", "Diese Fläche konnte nicht automatisch geheilt werden (unterstützt werden Bohrungen, Taschen sowie Rundungen/Fasen zwischen ebenen Flächen).");
    }
    return pruefeUndSpeichere(aktuell);
  }

  // Fläche teilen – Zwilling von op_flaecheTeilen in wasmkern.ts
  if (art == "flaecheTeilen") {
    const Id koerperId = handleId(data.at("koerper"));
    const Entry &e = get(koerperId);
    const auto &ebJson = data.at("ebene");
    const gp_Pnt pPt = point(ebJson.at("punkt"));
    const gp_Vec nVec = vector(ebJson.at("normale"));
    const std::array<double, 3> punkt = {pPt.X(), pPt.Y(), pPt.Z()};
    const std::array<double, 3> nRoh = {nVec.X(), nVec.Y(), nVec.Z()};
    const double nLen = std::hypot(nRoh[0], nRoh[1], nRoh[2]);
    if (!(nLen > 1e-6))
      throw Error("ungueltige_eingabe", "Normale der Schnittebene darf nicht 0 sein.");
    const std::array<double, 3> n = {nRoh[0] / nLen, nRoh[1] / nLen, nRoh[2] / nLen};

    std::map<Id, int> tagZuIdx;
    for (int i = 1; i <= e.faces.Extent(); ++i)
      tagZuIdx[e.faceTags[i - 1]] = i;

    bool hatZiel = false;
    std::set<Id> zielTags;
    if (data.contains("flaechen") && !data.at("flaechen").is_null() && data.at("flaechen").is_array() && !data.at("flaechen").empty()) {
      hatZiel = true;
      for (const auto &v : data.at("flaechen")) {
        const Id t = v.get<Id>();
        if (tagZuIdx.find(t) == tagZuIdx.end())
          throw Error("nicht_gefunden", "Fläche existiert im Körper nicht.");
        zielTags.insert(t);
      }
    }

    Bnd_Box box;
    BRepBndLib::Add(e.shape, box);
    double xmin, ymin, zmin, xmax, ymax, zmax;
    box.Get(xmin, ymin, zmin, xmax, ymax, zmax);
    const double diag = std::hypot(xmax - xmin, ymax - ymin, zmax - zmin);
    const double span = std::max(diag * 2.5, 100.0);
    // Werkzeugfläche auf die Projektion des Körper-Mittelpunkts auf die Schnittebene zentrieren
    const double cx = (xmin + xmax) * 0.5, cy = (ymin + ymax) * 0.5, cz = (zmin + zmax) * 0.5;
    const double distC = (cx - punkt[0]) * n[0] + (cy - punkt[1]) * n[1] + (cz - punkt[2]) * n[2];
    gp_Pln pln(gp_Pnt(cx - distC * n[0], cy - distC * n[1], cz - distC * n[2]), gp_Dir(n[0], n[1], n[2]));
    TopoDS_Face schnitt = BRepBuilderAPI_MakeFace(pln, -span, span, -span, span).Face();

    BRepBuilderAPI_Sewing sew(1e-5, Standard_True, Standard_True, Standard_True, Standard_False);
    int geteilt = 0;
    for (int i = 1; i <= e.faces.Extent(); ++i) {
      const Id t = e.faceTags[i - 1];
      const TopoDS_Face face = TopoDS::Face(BRepBuilderAPI_Copy(e.faces(i)).Shape());
      if (hatZiel && !zielTags.count(t)) {
        sew.Add(face);
        continue;
      }
      BRepAlgoAPI_Splitter splitter;
      TopTools_ListOfShape args, tools;
      args.Append(face);
      tools.Append(schnitt);
      splitter.SetArguments(args);
      splitter.SetTools(tools);
      splitter.Build();
      if (!splitter.IsDone()) {
        sew.Add(face);
        continue;
      }
      std::vector<TopoDS_Shape> teile;
      for (TopExp_Explorer ex(splitter.Shape(), TopAbs_FACE); ex.More(); ex.Next())
        teile.push_back(ex.Current());
      if (teile.size() > 1) {
        ++geteilt;
        for (const auto &tf : teile) sew.Add(tf);
      } else {
        sew.Add(face);
      }
    }
    if (geteilt == 0)
      throw Error("ungueltige_eingabe", "Die Schnittebene schneidet keine der gewählten Flächen.");

    sew.Perform();
    const TopoDS_Shape genaeht = sew.SewedShape();
    if (genaeht.ShapeType() != TopAbs_SHELL)
      throw Error("geometrie_fehlgeschlagen", "Geteilte Flächen ließen sich nicht zu einem geschlossenen Körper vernähen.");
    BRepBuilderAPI_MakeSolid ms(TopoDS::Shell(genaeht));
    if (!ms.IsDone())
      throw Error("geometrie_fehlgeschlagen", "Geteilter Körper ist kein gültiger Volumenkörper.");
    ShapeFix_Solid fix(ms.Solid());
    fix.Perform();
    const TopoDS_Shape roh = fix.Solid();
    BRepCheck_Analyzer pruef(roh, Standard_True);
    if (!pruef.IsValid())
      throw Error("geometrie_fehlgeschlagen", "Flächenteilung ergab keinen gültigen Körper.");
    Json history = {{"abbildung", Json::array()}, {"erzeugtAus", Json::array()}};
    Id result = add(roh);
    return {{"koerper", result}, {"historie", history}};
  }

  // Fläche / Schale verdicken – Zwilling von op_verdicken in wasmkern.ts
  if (art == "verdicken") {
    const Id koerperId = handleId(data.at("koerper"));
    const double dicke = data.at("dicke").get<double>();
    const std::string richtung = data.value("richtung", std::string("aussen"));
    if (!std::isfinite(dicke) || dicke <= 1e-4 || dicke > 1000.0)
      throw Error("ungueltige_eingabe", "Wanddicke zum Verdicken muss zwischen 0,001 und 1000 mm liegen.");
    if (richtung != "aussen" && richtung != "innen" && richtung != "mitte")
      throw Error("ungueltige_eingabe", "Richtung muss „aussen“, „innen“ oder „mitte“ sein.");

    const Entry &e = get(koerperId);
    TopoDS_Shape basis;
    bool istEinzelEbene = false;
    TopoDS_Face einzelFace;
    std::array<double, 3> einzelN = {0, 0, 1};

    if (data.contains("flaechen") && !data.at("flaechen").is_null() && data.at("flaechen").is_array() && !data.at("flaechen").empty()) {
      std::map<Id, int> tagZuIdx;
      for (int i = 1; i <= e.faces.Extent(); ++i)
        tagZuIdx[e.faceTags[i - 1]] = i;
      std::vector<TopoDS_Face> gewaehlt;
      for (const auto &v : data.at("flaechen")) {
        const Id t = v.get<Id>();
        auto it = tagZuIdx.find(t);
        if (it == tagZuIdx.end())
          throw Error("nicht_gefunden", "Fläche existiert im Körper nicht.");
        gewaehlt.push_back(TopoDS::Face(BRepBuilderAPI_Copy(e.faces(it->second)).Shape()));
      }
      if (gewaehlt.size() == 1) {
        basis = gewaehlt[0];
        BRepAdaptor_Surface ad(gewaehlt[0], Standard_True);
        if (ad.GetType() == GeomAbs_Plane) {
          const gp_Dir dir = ad.Plane().Axis().Direction();
          const double rev = gewaehlt[0].Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
          istEinzelEbene = true;
          einzelFace = gewaehlt[0];
          einzelN = {dir.X() * rev, dir.Y() * rev, dir.Z() * rev};
        }
      } else {
        BRepBuilderAPI_Sewing sew(1e-5, Standard_True, Standard_True, Standard_True, Standard_False);
        for (const auto &f : gewaehlt) sew.Add(f);
        sew.Perform();
        basis = sew.SewedShape();
      }
    } else {
      TopExp_Explorer exS(e.shape, TopAbs_SOLID);
      if (exS.More())
        throw Error("ungueltige_eingabe", "Wähle mindestens eine Fläche zum Verdicken.");
      basis = BRepBuilderAPI_Copy(e.shape).Shape();
      if (basis.ShapeType() == TopAbs_FACE) {
        TopoDS_Face f = TopoDS::Face(basis);
        BRepAdaptor_Surface ad(f, Standard_True);
        if (ad.GetType() == GeomAbs_Plane) {
          const gp_Dir dir = ad.Plane().Axis().Direction();
          const double rev = f.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
          istEinzelEbene = true;
          einzelFace = f;
          einzelN = {dir.X() * rev, dir.Y() * rev, dir.Z() * rev};
        }
      }
    }

    TopoDS_Shape roh;
    if (istEinzelEbene) {
      if (richtung == "mitte") {
        gp_Trsf trsf;
        trsf.SetTranslation(gp_Vec(-0.5 * dicke * einzelN[0], -0.5 * dicke * einzelN[1], -0.5 * dicke * einzelN[2]));
        TopoDS_Shape verschoben = BRepBuilderAPI_Transform(einzelFace, trsf, Standard_True).Shape();
        roh = BRepPrimAPI_MakePrism(verschoben, gp_Vec(dicke * einzelN[0], dicke * einzelN[1], dicke * einzelN[2]), Standard_False, Standard_True).Shape();
      } else {
        const double sgn = richtung == "aussen" ? 1.0 : -1.0;
        roh = BRepPrimAPI_MakePrism(einzelFace, gp_Vec(sgn * dicke * einzelN[0], sgn * dicke * einzelN[1], sgn * dicke * einzelN[2]), Standard_False, Standard_True).Shape();
      }
    } else {
      auto dickeOp = [&](double offset) -> TopoDS_Shape {
        BRepOffsetAPI_MakeThickSolid mk;
        mk.MakeThickSolidBySimple(basis, offset);
        mk.Build();
        if (!mk.IsDone())
          throw Error("geometrie_fehlgeschlagen", "Fläche konnte nicht verdickt werden.");
        return mk.Shape();
      };
      if (richtung == "aussen") {
        roh = dickeOp(dicke);
      } else if (richtung == "innen") {
        roh = dickeOp(-dicke);
      } else {
        TopoDS_Shape s1 = dickeOp(dicke * 0.5);
        TopoDS_Shape s2 = dickeOp(-dicke * 0.5);
        BRepAlgoAPI_Fuse fuse(s1, s2);
        done(fuse);
        ShapeUpgrade_UnifySameDomain unify(fuse.Shape(), Standard_True, Standard_True, Standard_False);
        unify.Build();
        roh = unify.Shape();
      }
    }

    GProp_GProps props;
    BRepGProp::VolumeProperties(roh, props, Standard_False);
    double vol = props.Mass();
    if (vol < -1e-6) {
      roh.Reverse();
      vol = -vol;
    }
    BRepCheck_Analyzer pruef(roh, Standard_True);
    if (!pruef.IsValid() || !(vol > 1e-6))
      throw Error("geometrie_fehlgeschlagen", "Verdicken hat keinen gültigen Volumenkörper erzeugt.");
    Json history = {{"abbildung", Json::array()}, {"erzeugtAus", Json::array()}};
    Id result = add(roh);
    return {{"koerper", result}, {"historie", history}};
  }

  // 2D-Konturen auf Zylinder wickeln (Prägen / Gravieren) – Zwilling von op_aufwickeln in wasmkern.ts
  if (art == "aufwickeln") {
    const auto &zylJson = data.at("zylinder");
    const double radius = zylJson.at("radius").get<double>();
    const double tiefe = data.at("tiefe").get<double>();
    const std::string modus = data.value("modus", std::string("neu"));
    if (!std::isfinite(radius) || radius <= 0.2)
      throw Error("ungueltige_eingabe", "Zylinderradius muss größer als 0,2 mm sein.");
    if (!std::isfinite(tiefe) || std::abs(tiefe) < 0.05 || std::abs(tiefe) > radius * 0.95)
      throw Error("ungueltige_eingabe", "Präge-/Gravurtiefe ungültig oder größer als der Zylinderradius.");
    const auto &kontJson = data.at("konturen");
    if (!kontJson.is_array() || kontJson.empty())
      throw Error("ungueltige_eingabe", "Mindestens eine geschlossene 2D-Kontur erforderlich.");
    const bool hatZiel = data.contains("koerper") && !data.at("koerper").is_null();
    if (modus != "neu" && !hatZiel)
      throw Error("ungueltige_eingabe", "Für Vereinen/Abziehen muss ein Zielkörper angegeben werden.");

    const gp_Pnt basis = point(zylJson.at("basis"));
    const gp_Dir ez = direction(zylJson.at("achse"));
    const gp_Vec ezVec(ez.X(), ez.Y(), ez.Z());
    gp_Vec ref = (zylJson.contains("xRichtung") && !zylJson.at("xRichtung").is_null())
                     ? vector(zylJson.at("xRichtung"))
                     : (std::abs(ez.Z()) < 0.9 ? gp_Vec(0, 0, 1) : gp_Vec(1, 0, 0));
    gp_Vec e1Vec = ref - ezVec * ref.Dot(ezVec);
    if (e1Vec.Magnitude() < 1e-9)
      throw Error("ungueltige_eingabe", "xRichtung darf nicht parallel zur Zylinderachse sein.");
    const gp_Dir e1(e1Vec);

    using Pt2 = std::array<double, 2>;
    using Poly2 = std::vector<Pt2>;
    auto flaeche2d = [](const Poly2 &pts) {
      double s = 0.0;
      for (size_t i = 0; i < pts.size(); ++i) {
        const auto &a = pts[i];
        const auto &b = pts[(i + 1) % pts.size()];
        s += a[0] * b[1] - b[0] * a[1];
      }
      return s * 0.5;
    };
    auto punktInPoly = [](const Pt2 &p, const Poly2 &poly) {
      bool innen = false;
      for (size_t i = 0, j = poly.size() - 1; i < poly.size(); j = i++) {
        const double xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
        if ((yi > p[1]) != (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi)
          innen = !innen;
      }
      return innen;
    };

    std::vector<Poly2> bereinigt;
    for (const auto &k : kontJson) {
      if (!k.is_array()) continue;
      Poly2 p;
      for (const auto &pt : k) {
        Pt2 cur = {pt.at(0).get<double>(), pt.at(1).get<double>()};
        if (p.empty() || std::hypot(cur[0] - p.back()[0], cur[1] - p.back()[1]) > 1e-4)
          p.push_back(cur);
      }
      if (p.size() > 1 && std::hypot(p.front()[0] - p.back()[0], p.front()[1] - p.back()[1]) <= 1e-4)
        p.pop_back();
      if (p.size() >= 3 && std::abs(flaeche2d(p)) > 1e-5)
        bereinigt.push_back(std::move(p));
    }
    if (bereinigt.empty())
      throw Error("ungueltige_eingabe", "Keine gültige geschlossene 2D-Kontur gefunden.");

    std::sort(bereinigt.begin(), bereinigt.end(), [&](const Poly2 &a, const Poly2 &b) {
      return std::abs(flaeche2d(a)) > std::abs(flaeche2d(b));
    });

    std::vector<int> eltern(bereinigt.size(), -1);
    for (size_t i = 0; i < bereinigt.size(); ++i) {
      int tiefeE = 0, direkt = -1;
      for (int j = static_cast<int>(i) - 1; j >= 0; --j) {
        if (punktInPoly(bereinigt[i][0], bereinigt[j])) {
          ++tiefeE;
          if (direkt == -1) direkt = j;
        }
      }
      if (tiefeE % 2 == 1 && direkt >= 0) eltern[i] = direkt;
    }

    struct Gruppe {
      Poly2 aussen;
      std::vector<Poly2> loecher;
    };
    std::vector<Gruppe> gruppen;
    std::map<size_t, size_t> idxZuGruppe;
    for (size_t i = 0; i < bereinigt.size(); ++i) {
      if (eltern[i] == -1) {
        idxZuGruppe[i] = gruppen.size();
        gruppen.push_back({bereinigt[i], {}});
      }
    }
    for (size_t i = 0; i < bereinigt.size(); ++i) {
      if (eltern[i] != -1) {
        auto it = idxZuGruppe.find(static_cast<size_t>(eltern[i]));
        if (it != idxZuGruppe.end()) gruppen[it->second].loecher.push_back(bereinigt[i]);
      }
    }

    const double ueberlapp = modus == "neu" ? 0.0 : 0.15;
    const double rBasis = modus == "vereinen" ? std::max(0.1, radius - ueberlapp)
                          : (modus == "abziehen" ? radius + ueberlapp : radius);
    const double dickeEff = modus == "vereinen" ? std::abs(tiefe) + ueberlapp
                            : (modus == "abziehen" ? -(std::abs(tiefe) + ueberlapp) : tiefe);

    gp_Ax3 ax3(basis, ez, e1);
    Handle(Geom_CylindricalSurface) cyl = new Geom_CylindricalSurface(ax3, rBasis);

    auto drahtAufZylinder = [&](const Poly2 &poly, bool ccw) -> TopoDS_Wire {
      Poly2 pts = poly;
      const double a = flaeche2d(pts);
      if (ccw ? (a < 0.0) : (a > 0.0)) std::reverse(pts.begin(), pts.end());
      BRepBuilderAPI_MakeWire mw;
      for (size_t i = 0; i < pts.size(); ++i) {
        const auto &p0 = pts[i];
        const auto &p1 = pts[(i + 1) % pts.size()];
        const double u0 = p0[0] / radius, v0 = p0[1];
        const double u1 = p1[0] / radius, v1 = p1[1];
        const double du = u1 - u0, dv = v1 - v0;
        const double len = std::hypot(du, dv);
        if (len < 1e-7) continue;
        Handle(Geom2d_Line) l2d = new Geom2d_Line(gp_Pnt2d(u0, v0), gp_Dir2d(du, dv));
        TopoDS_Edge ed = BRepBuilderAPI_MakeEdge(l2d, cyl, 0.0, len).Edge();
        BRepLib::BuildCurve3d(ed);
        mw.Add(ed);
      }
      if (!mw.IsDone())
        throw Error("geometrie_fehlgeschlagen", "Kontur ließ sich nicht auf den Zylinder projizieren.");
      return mw.Wire();
    };

    std::vector<TopoDS_Shape> teile;
    for (const auto &g : gruppen) {
      TopoDS_Wire wAussen = drahtAufZylinder(g.aussen, true);
      BRepBuilderAPI_MakeFace mf(cyl, wAussen, Standard_True);
      for (const auto &loch : g.loecher)
        mf.Add(drahtAufZylinder(loch, false));
      if (!mf.IsDone())
        throw Error("geometrie_fehlgeschlagen", "Aufgewickelte Zylinderfläche konnte nicht gebildet werden.");
      BRepOffsetAPI_MakeThickSolid mk;
      mk.MakeThickSolidBySimple(mf.Face(), dickeEff);
      mk.Build();
      if (!mk.IsDone())
        throw Error("geometrie_fehlgeschlagen", "Aufgewickelte Kontur konnte nicht verdickt werden.");
      TopoDS_Shape roh = mk.Shape();
      GProp_GProps props;
      BRepGProp::VolumeProperties(roh, props, Standard_False);
      double vol = props.Mass();
      if (vol < -1e-6) {
        roh.Reverse();
        vol = -vol;
      }
      if (!(vol > 1e-6))
        throw Error("geometrie_fehlgeschlagen", "Aufgewickelter Körper hat kein gültiges Volumen.");
      teile.push_back(roh);
    }

    if (modus == "neu" || !hatZiel) {
      TopoDS_Shape gesamt = teile[0];
      for (size_t i = 1; i < teile.size(); ++i) {
        BRepAlgoAPI_Fuse op(gesamt, teile[i]);
        done(op);
        gesamt = op.Shape();
      }
      Json history = {{"abbildung", Json::array()}, {"erzeugtAus", Json::array()}};
      Id result = add(gesamt);
      return {{"koerper", result}, {"historie", history}};
    }

    const Id zielId = handleId(data.at("koerper"));
    TopoDS_Shape aktuell = get(zielId).shape;
    for (const auto &t : teile) {
      if (modus == "vereinen") {
        BRepAlgoAPI_Fuse op(aktuell, t);
        done(op);
        aktuell = op.Shape();
      } else {
        BRepAlgoAPI_Cut op(aktuell, t);
        done(op);
        aktuell = op.Shape();
      }
    }
    Json history = {{"abbildung", Json::array()}, {"erzeugtAus", Json::array()}};
    Id result = add(aktuell);
    return {{"koerper", result}, {"historie", history}};
  }

  if (art == "blechFlansch") {
    const Id koerperId = handleId(data.at("koerper"));
    const Id kanteTag = data.at("kante").get<Id>();
    const double laenge = number(data, "laenge", true);
    const double winkel = data.contains("winkel") ? number(data, "winkel") : 90.0;
    if (std::abs(winkel) < 1.0 || std::abs(winkel) > 180.0)
      throw Error("ungueltige_eingabe", "Biegewinkel muss zwischen −180° und +180° (ungleich 0°) liegen.");
    const bool hatRadius = data.contains("radius") && !data.at("radius").is_null();
    const double radiusOpt = hatRadius ? number(data, "radius") : 0.0;
    if (hatRadius && radiusOpt < 0.05)
      throw Error("ungueltige_eingabe", "Biegeradius muss mindestens 0,05 mm betragen.");
    const std::string position = data.value("position", std::string("biegungAussen"));
    if (position != "biegungAussen" && position != "innen" && position != "aussen")
      throw Error("ungueltige_eingabe", "Unbekannte Flansch-Position.");

    const Entry &e = get(koerperId);
    int kIdx = -1;
    for (int i = 1; i <= e.edges.Extent(); ++i) {
      if (e.edgeTags[i - 1] == kanteTag) { kIdx = i; break; }
    }
    if (kIdx < 0) throw Error("nicht_gefunden", "Kante existiert im Körper nicht.");

    auto sub3 = [](const std::array<double, 3> &a, const std::array<double, 3> &b) -> std::array<double, 3> {
      return {a[0] - b[0], a[1] - b[1], a[2] - b[2]};
    };
    auto add3 = [](const std::array<double, 3> &a, const std::array<double, 3> &b) -> std::array<double, 3> {
      return {a[0] + b[0], a[1] + b[1], a[2] + b[2]};
    };
    auto mul3 = [](const std::array<double, 3> &a, double s) -> std::array<double, 3> {
      return {a[0] * s, a[1] * s, a[2] * s};
    };
    auto dot3 = [](const std::array<double, 3> &a, const std::array<double, 3> &b) -> double {
      return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    };
    auto len3 = [](const std::array<double, 3> &a) -> double {
      return std::sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    };
    auto norm3 = [&](const std::array<double, 3> &a) -> std::array<double, 3> {
      const double l = len3(a);
      return l > 1e-12 ? std::array<double, 3>{a[0] / l, a[1] / l, a[2] / l} : std::array<double, 3>{0, 0, 0};
    };
    auto kreuz3 = [](const std::array<double, 3> &a, const std::array<double, 3> &b) -> std::array<double, 3> {
      return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
    };

    const TopoDS_Edge edge = TopoDS::Edge(e.edges.FindKey(kIdx));
    BRepAdaptor_Curve cad(edge);
    if (cad.GetType() != GeomAbs_Line)
      throw Error("ungueltige_eingabe", "Kanten-Flansch erfordert eine gerade Blechkante.");
    gp_Pnt pA = cad.Value(cad.FirstParameter());
    gp_Pnt pB = cad.Value(cad.LastParameter());
    const std::array<double, 3> A{pA.X(), pA.Y(), pA.Z()};
    const std::array<double, 3> B{pB.X(), pB.Y(), pB.Z()};
    const double L = len3(sub3(B, A));
    if (L <= 1e-3) throw Error("ungueltige_eingabe", "Gewählte Kante ist zu kurz.");
    const std::array<double, 3> eDir = norm3(sub3(B, A));
    const std::array<double, 3> M{(A[0] + B[0]) * 0.5, (A[1] + B[1]) * 0.5, (A[2] + B[2]) * 0.5};

    TopTools_IndexedDataMapOfShapeListOfShape edgeToFaces;
    TopExp::MapShapesAndAncestors(e.shape, TopAbs_EDGE, TopAbs_FACE, edgeToFaces);
    struct EbenenF {
      int idx;
      std::array<double, 3> n;
      std::array<double, 3> p;
      std::array<double, 3> mitte;
      double flaeche;
      bool hatKante;
    };
    std::vector<EbenenF> ebenen;
    for (int i = 1; i <= e.faces.Extent(); ++i) {
      const TopoDS_Face face = TopoDS::Face(e.faces.FindKey(i));
      BRepAdaptor_Surface ad(face, Standard_True);
      if (ad.GetType() != GeomAbs_Plane) continue;
      gp_Pln pln = ad.Plane();
      gp_Dir d = pln.Axis().Direction();
      gp_Pnt loc = pln.Location();
      const double sgn = (face.Orientation() == TopAbs_REVERSED) ? -1.0 : 1.0;
      const std::array<double, 3> n = norm3({d.X() * sgn, d.Y() * sgn, d.Z() * sgn});
      GProp_GProps props;
      BRepGProp::SurfaceProperties(face, props, Standard_False);
      gp_Pnt cm = props.CentreOfMass();
      bool hatKante = false;
      if (edgeToFaces.Contains(edge)) {
        for (TopTools_ListIteratorOfListOfShape it(edgeToFaces.FindFromKey(edge)); it.More(); it.Next()) {
          if (it.Value().IsSame(face)) { hatKante = true; break; }
        }
      }
      ebenen.push_back({i, n, {loc.X(), loc.Y(), loc.Z()}, {cm.X(), cm.Y(), cm.Z()}, props.Mass(), hatKante});
    }

    std::vector<EbenenF> nachbarn;
    for (const auto &f : ebenen) if (f.hatKante) nachbarn.push_back(f);
    if (nachbarn.size() < 2)
      throw Error("ungueltige_eingabe", "Kante muss zwischen zwei ebenen Blechflächen liegen.");
    std::sort(nachbarn.begin(), nachbarn.end(), [](const EbenenF &a, const EbenenF &b) { return a.flaeche > b.flaeche; });
    const auto &fMain = nachbarn[0];
    const auto &fSide = nachbarn[1];
    const auto n1 = fMain.n;

    std::array<double, 3> tVec = sub3(fSide.n, mul3(n1, dot3(fSide.n, n1)));
    if (len3(tVec) < 0.1) tVec = kreuz3(n1, eDir);
    tVec = norm3(tVec);
    if (dot3(tVec, sub3(M, fMain.mitte)) < 0.0) tVec = mul3(tVec, -1.0);

    double dicke = std::numeric_limits<double>::infinity();
    for (const auto &f : ebenen) {
      if (f.idx == fMain.idx) continue;
      if (dot3(f.n, n1) > -0.999) continue;
      const double ab = dot3(sub3(M, f.p), n1);
      if (ab > 0.05 && ab < dicke) dicke = ab;
    }
    if (!std::isfinite(dicke) || dicke > 100.0) {
      const double sCand = fSide.flaeche / std::max(L, 1e-6);
      if (sCand > 0.05 && sCand <= 100.0) dicke = sCand;
    }
    if (!std::isfinite(dicke) || dicke < 0.05 || dicke > 100.0)
      throw Error("ungueltige_eingabe", "Blechdicke konnte nicht bestimmt werden.");

    const double rInnen = hatRadius ? radiusOpt : dicke;
    const bool hatBreite = data.contains("breite") && !data.at("breite").is_null();
    const double W = hatBreite ? number(data, "breite", true) : L;
    if (W > L + 1e-4)
      throw Error("ungueltige_eingabe", "Flanschbreite muss zwischen 0 und der Kantenlänge liegen.");
    const double wEff = std::min(W, L);

    const double sigma = winkel >= 0.0 ? 1.0 : -1.0;
    const double alpha = std::abs(winkel) * M_PI / 180.0;
    const double tanHalf = std::tan(std::min(alpha, 2.35619449) * 0.5);
    const double setback = (position == "innen") ? (rInnen + dicke) * tanHalf : 0.0;
    const double legLen = (position == "aussen") ? std::max(0.1, laenge - (rInnen + dicke) * tanHalf) : laenge;
    const bool hatFreistich = data.contains("freistich") && !data.at("freistich").is_null();
    const double rel = (wEff < L - 1e-3) ? (hatFreistich ? std::max(0.0, number(data, "freistich")) : dicke) : 0.0;

    auto rechteckFace = [](const std::array<double, 3> &p0, const std::array<double, 3> &p1,
                           const std::array<double, 3> &p2, const std::array<double, 3> &p3) -> TopoDS_Face {
      std::array<std::array<double, 3>, 4> pts{p0, p1, p2, p3};
      BRepBuilderAPI_MakeWire mw;
      for (int i = 0; i < 4; ++i) {
        const auto &a0 = pts[i];
        const auto &a1 = pts[(i + 1) % 4];
        mw.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(a0[0], a0[1], a0[2]), gp_Pnt(a1[0], a1[1], a1[2])).Edge());
      }
      return BRepBuilderAPI_MakeFace(mw.Wire(), Standard_True).Face();
    };

    auto quaderZwischen = [&](double eMin, double eMax, double tMin, double tMax, double nMin, double nMax) -> TopoDS_Shape {
      auto pt = [&](double ee, double tt, double nn) {
        return add3(add3(add3(M, mul3(eDir, ee)), mul3(tVec, tt)), mul3(n1, nn));
      };
      TopoDS_Face base = rechteckFace(pt(eMin, tMin, nMin), pt(eMax, tMin, nMin), pt(eMax, tMax, nMin), pt(eMin, tMax, nMin));
      const auto v = mul3(n1, nMax - nMin);
      return BRepPrimAPI_MakePrism(base, gp_Vec(v[0], v[1], v[2]), Standard_False, Standard_True).Shape();
    };

    TopoDS_Shape basis = e.shape;
    if (setback > 1e-5) {
      TopoDS_Shape cutBox = quaderZwischen(-wEff * 0.5 - rel, wEff * 0.5 + rel, -setback, 0.5, -dicke - 0.5, 0.5);
      BRepAlgoAPI_Cut cut(basis, cutBox);
      done(cut);
      basis = cut.Shape();
    }
    if (rel > 1e-4) {
      const double tiefe = std::max(setback, rInnen + dicke);
      const double eLim = L * 0.5 + 0.1;
      std::array<std::pair<double, double>, 2> slots{{
        {std::max(-eLim, -wEff * 0.5 - rel), -wEff * 0.5},
        {wEff * 0.5, std::min(eLim, wEff * 0.5 + rel)},
      }};
      for (const auto &sl : slots) {
        if (sl.second - sl.first <= 1e-4) continue;
        TopoDS_Shape slotBox = quaderZwischen(sl.first, sl.second, -tiefe, 0.5, -dicke - 0.5, 0.5);
        BRepAlgoAPI_Cut cut(basis, slotBox);
        cut.Build();
        if (cut.IsDone()) basis = cut.Shape();
      }
    }

    const auto M0 = sub3(M, mul3(tVec, setback));
    const auto C = sigma > 0.0 ? add3(M0, mul3(n1, rInnen)) : sub3(M0, mul3(n1, dicke + rInnen));
    const auto u0 = sigma > 0.0 ? mul3(n1, -1.0) : n1;
    const auto aDir = norm3(mul3(kreuz3(tVec, n1), sigma));

    auto profilBei = [&](const std::array<double, 3> &u) -> TopoDS_Face {
      const auto pIn0 = add3(add3(C, mul3(u, rInnen)), mul3(eDir, -wEff * 0.5));
      const auto pIn1 = add3(add3(C, mul3(u, rInnen)), mul3(eDir, wEff * 0.5));
      const auto pOut1 = add3(add3(C, mul3(u, rInnen + dicke)), mul3(eDir, wEff * 0.5));
      const auto pOut0 = add3(add3(C, mul3(u, rInnen + dicke)), mul3(eDir, -wEff * 0.5));
      return rechteckFace(pIn0, pIn1, pOut1, pOut0);
    };

    TopoDS_Face startFace = profilBei(u0);
    gp_Ax1 ax1(gp_Pnt(C[0], C[1], C[2]), gp_Dir(aDir[0], aDir[1], aDir[2]));
    TopoDS_Shape bendSolid = BRepPrimAPI_MakeRevol(startFace, ax1, alpha, Standard_True).Shape();

    const double ca = std::cos(alpha), sa = std::sin(alpha);
    const auto u1 = add3(mul3(u0, ca), mul3(tVec, sa));
    const auto v1 = add3(mul3(u0, -sa), mul3(tVec, ca));
    TopoDS_Face endFace = profilBei(u1);
    const auto legVec = mul3(v1, legLen);
    TopoDS_Shape legSolid = BRepPrimAPI_MakePrism(endFace, gp_Vec(legVec[0], legVec[1], legVec[2]), Standard_False, Standard_True).Shape();

    BRepAlgoAPI_Fuse fuse1(basis, bendSolid);
    done(fuse1);
    BRepAlgoAPI_Fuse fuse2(fuse1.Shape(), legSolid);
    done(fuse2);

    ShapeUpgrade_UnifySameDomain unify(fuse2.Shape(), Standard_True, Standard_True, Standard_False);
    unify.Build();
    TopoDS_Shape vereint = unify.Shape();
    GProp_GProps gProps;
    BRepGProp::VolumeProperties(vereint, gProps, Standard_False);
    if (!BRepCheck_Analyzer(vereint, Standard_True).IsValid() || gProps.Mass() <= 1e-6)
      throw Error("geometrie_fehlgeschlagen", "Blech-Flansch ergab keinen gültigen Volumenkörper.");

    Json history = {{"abbildung", Json::array()}, {"erzeugtAus", Json::array()}};
    Id result = add(vereint);
    return {{"koerper", result}, {"historie", history}};
  }

  if (art == "blechAbwickeln") {
    const Id koerperId = handleId(data.at("koerper"));
    const double kFaktor = data.contains("kFaktor") && !data.at("kFaktor").is_null() ? number(data, "kFaktor") : 0.44;
    if (kFaktor < 0.0 || kFaktor > 1.0)
      throw Error("ungueltige_eingabe", "K-Faktor muss zwischen 0 und 1 liegen.");
    const bool alsKoerper = data.value("alsKoerper", false);
    const bool hatRef = data.contains("referenzFlaeche") && !data.at("referenzFlaeche").is_null();
    const Id refTag = hatRef ? data.at("referenzFlaeche").get<Id>() : 0;

    const Entry &e = get(koerperId);

    auto sub3 = [](const std::array<double, 3> &a, const std::array<double, 3> &b) -> std::array<double, 3> {
      return {a[0] - b[0], a[1] - b[1], a[2] - b[2]};
    };
    auto add3 = [](const std::array<double, 3> &a, const std::array<double, 3> &b) -> std::array<double, 3> {
      return {a[0] + b[0], a[1] + b[1], a[2] + b[2]};
    };
    auto mul3 = [](const std::array<double, 3> &a, double s) -> std::array<double, 3> {
      return {a[0] * s, a[1] * s, a[2] * s};
    };
    auto dot3 = [](const std::array<double, 3> &a, const std::array<double, 3> &b) -> double {
      return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    };
    auto len3 = [](const std::array<double, 3> &a) -> double {
      return std::sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    };
    auto norm3 = [&](const std::array<double, 3> &a) -> std::array<double, 3> {
      const double l = len3(a);
      return l > 1e-12 ? std::array<double, 3>{a[0] / l, a[1] / l, a[2] / l} : std::array<double, 3>{0, 0, 0};
    };
    auto kreuz3 = [](const std::array<double, 3> &a, const std::array<double, 3> &b) -> std::array<double, 3> {
      return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
    };

    struct FInfo {
      int idx;
      Id tag;
      TopoDS_Face face;
      bool rev;
      int typ; // 0 = sonst, 1 = eben, 2 = zylinder
      double flaeche;
      std::array<double, 3> mitte;
      std::array<double, 3> n{};
      std::array<double, 3> p{};
      std::array<double, 3> xDir{};
      std::array<double, 3> cylP{};
      std::array<double, 3> cylA{};
      double cylR = 0.0;
      std::vector<int> kantenIdx;
    };
    struct KInfo {
      int idx;
      TopoDS_Edge edge;
      bool gerade;
      std::array<double, 3> a;
      std::array<double, 3> b;
      std::array<double, 3> dir;
      std::array<double, 3> mitte;
      std::vector<int> flaechen;
    };

    std::vector<KInfo> kanten;
    kanten.reserve(e.edges.Extent());
    for (int i = 1; i <= e.edges.Extent(); ++i) {
      TopoDS_Edge ed = TopoDS::Edge(e.edges.FindKey(i));
      BRepAdaptor_Curve cad(ed);
      const bool gerade = cad.GetType() == GeomAbs_Line;
      gp_Pnt p0 = cad.Value(cad.FirstParameter());
      gp_Pnt p1 = cad.Value(cad.LastParameter());
      std::array<double, 3> a{p0.X(), p0.Y(), p0.Z()};
      std::array<double, 3> b{p1.X(), p1.Y(), p1.Z()};
      kanten.push_back({i - 1, ed, gerade, a, b, norm3(sub3(b, a)), {(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5}, {}});
    }

    std::vector<FInfo> flaechen;
    flaechen.reserve(e.faces.Extent());
    for (int i = 1; i <= e.faces.Extent(); ++i) {
      TopoDS_Face face = TopoDS::Face(e.faces.FindKey(i));
      const bool rev = face.Orientation() == TopAbs_REVERSED;
      BRepAdaptor_Surface ad(face, Standard_True);
      const auto st = ad.GetType();
      GProp_GProps props;
      BRepGProp::SurfaceProperties(face, props, Standard_False);
      gp_Pnt cm = props.CentreOfMass();
      FInfo fi{};
      fi.idx = i - 1;
      fi.tag = e.faceTags[i - 1];
      fi.face = face;
      fi.rev = rev;
      fi.typ = (st == GeomAbs_Plane) ? 1 : (st == GeomAbs_Cylinder ? 2 : 0);
      fi.flaeche = props.Mass();
      fi.mitte = {cm.X(), cm.Y(), cm.Z()};
      if (fi.typ == 1) {
        gp_Pln pln = ad.Plane();
        gp_Dir d = pln.Axis().Direction();
        gp_Dir xd = pln.XAxis().Direction();
        gp_Pnt loc = pln.Location();
        const double sgn = rev ? -1.0 : 1.0;
        fi.n = norm3({d.X() * sgn, d.Y() * sgn, d.Z() * sgn});
        fi.p = {loc.X(), loc.Y(), loc.Z()};
        fi.xDir = norm3({xd.X(), xd.Y(), xd.Z()});
      } else if (fi.typ == 2) {
        gp_Cylinder cyl = ad.Cylinder();
        gp_Pnt loc = cyl.Axis().Location();
        gp_Dir dir = cyl.Axis().Direction();
        fi.cylP = {loc.X(), loc.Y(), loc.Z()};
        fi.cylA = norm3({dir.X(), dir.Y(), dir.Z()});
        fi.cylR = cyl.Radius();
      }
      for (TopExp_Explorer ex(face, TopAbs_EDGE); ex.More(); ex.Next()) {
        const int ei = e.edges.FindIndex(ex.Current());
        if (ei <= 0) continue;
        const int ki = ei - 1;
        if (std::find(fi.kantenIdx.begin(), fi.kantenIdx.end(), ki) == fi.kantenIdx.end())
          fi.kantenIdx.push_back(ki);
        if (std::find(kanten[ki].flaechen.begin(), kanten[ki].flaechen.end(), fi.idx) == kanten[ki].flaechen.end())
          kanten[ki].flaechen.push_back(fi.idx);
      }
      flaechen.push_back(std::move(fi));
    }

    auto gegenAbstand = [&](const FInfo &f) -> double {
      if (f.typ != 1) return -1.0;
      double best = std::numeric_limits<double>::infinity();
      for (const auto &g : flaechen) {
        if (g.idx == f.idx || g.typ != 1) continue;
        if (dot3(f.n, g.n) > -0.999) continue;
        const double d = dot3(sub3(f.mitte, g.p), f.n);
        if (d <= 0.05 || d > 100.0) continue;
        const auto diff = sub3(f.mitte, g.mitte);
        const double inEbene = len3(sub3(diff, mul3(f.n, dot3(diff, f.n))));
        const double maxR = std::sqrt(std::max(f.flaeche, g.flaeche)) * 2.5 + 10.0;
        if (inEbene > maxR) continue;
        if (d < best) best = d;
      }
      return std::isfinite(best) ? best : -1.0;
    };

    int refIdx = -1;
    if (hatRef) {
      for (const auto &f : flaechen) {
        if (f.tag == refTag) { refIdx = f.idx; break; }
      }
      if (refIdx < 0) throw Error("nicht_gefunden", "Referenzfläche existiert nicht.");
      if (flaechen[refIdx].typ != 1) throw Error("ungueltige_eingabe", "Referenzfläche muss eben sein.");
    } else {
      double bestArea = -1.0;
      double bestNz = -2.0;
      for (const auto &f : flaechen) {
        if (f.typ != 1) continue;
        if (gegenAbstand(f) <= 0.0) continue;
        const double tol = 1e-3 * std::max({1.0, bestArea, f.flaeche});
        if (f.flaeche > bestArea + tol || (std::abs(f.flaeche - bestArea) <= tol && f.n[2] > bestNz + 1e-6)) {
          bestArea = f.flaeche;
          bestNz = f.n[2];
          refIdx = f.idx;
        }
      }
    }
    if (refIdx < 0) throw Error("ungueltige_eingabe", "Keine geeignete ebene Blechfläche gefunden.");
    const double dicke = gegenAbstand(flaechen[refIdx]);
    if (dicke <= 0.0) throw Error("ungueltige_eingabe", "Keine parallele Blech-Gegenfläche gefunden.");

    struct Rahmen2D {
      std::array<double, 3> o3, u3, v3;
      std::array<double, 2> o2, u2, v2;
    };
    auto mapP = [&](const Rahmen2D &fm, const std::array<double, 3> &p) -> std::array<double, 2> {
      const auto d = sub3(p, fm.o3);
      const double du = dot3(d, fm.u3), dv = dot3(d, fm.v3);
      return {fm.o2[0] + du * fm.u2[0] + dv * fm.v2[0], fm.o2[1] + du * fm.u2[1] + dv * fm.v2[1]};
    };

    const auto &refF = flaechen[refIdx];
    const auto v0_3 = norm3(kreuz3(refF.n, refF.xDir));
    const auto u0_3 = norm3(kreuz3(v0_3, refF.n));
    std::map<int, Rahmen2D> besuchtEbene;
    std::set<int> besuchtZyl;
    besuchtEbene[refIdx] = {refF.mitte, u0_3, v0_3, {0.0, 0.0}, {1.0, 0.0}, {0.0, 1.0}};
    std::vector<int> warteschlange{refIdx};
    size_t head = 0;

    Json biegelinienJson = Json::array();
    std::vector<std::vector<std::array<double, 2>>> biegeStreifen;

    while (head < warteschlange.size()) {
      const int pIdx = warteschlange[head++];
      const auto &fp = flaechen[pIdx];
      const auto fm = besuchtEbene.at(pIdx);

      for (const int ki : fp.kantenIdx) {
        const auto &e1 = kanten[ki];
        // Koplanare Nachbarflächen (z. B. nach Fläche teilen) im selben 2D-Rahmen mitnehmen
        for (const int coIdx : e1.flaechen) {
          if (coIdx == pIdx || besuchtEbene.count(coIdx)) continue;
          const auto &fc = flaechen[coIdx];
          if (fc.typ == 1 && dot3(fp.n, fc.n) > 0.999 && std::abs(dot3(sub3(fc.p, fp.p), fp.n)) < 1e-3) {
            besuchtEbene[coIdx] = fm;
            warteschlange.push_back(coIdx);
          }
        }
        if (!e1.gerade) continue;
        int zIdx = -1;
        for (const int fi : e1.flaechen) {
          if (fi != pIdx && flaechen[fi].typ == 2) { zIdx = fi; break; }
        }
        if (zIdx < 0 || besuchtZyl.count(zIdx)) continue;
        const auto &fb = flaechen[zIdx];
        if (std::abs(dot3(fb.cylA, e1.dir)) < 0.995) continue;

        Standard_Real uMin = 0, uMax = 0, vMin = 0, vMax = 0;
        BRepTools::UVBounds(fb.face, uMin, uMax, vMin, vMax);
        const double uMid = (uMin + uMax) * 0.5;
        const double vMid = (vMin + vMax) * 0.5;
        BRepAdaptor_Surface adZ(fb.face, Standard_False);
        gp_Pnt pMid;
        gp_Vec d1u, d1v;
        adZ.D1(uMid, vMid, pMid, d1u, d1v);
        const std::array<double, 3> pm{pMid.X(), pMid.Y(), pMid.Z()};
        const auto nZRaw = kreuz3({d1u.X(), d1u.Y(), d1u.Z()}, {d1v.X(), d1v.Y(), d1v.Z()});
        const auto nZ = mul3(norm3(nZRaw), fb.rev ? -1.0 : 1.0);
        const auto toM = sub3(pm, fb.cylP);
        const auto radVec = sub3(toM, mul3(fb.cylA, dot3(toM, fb.cylA)));
        const bool konkav = dot3(nZ, radVec) < 0.0;
        const double vorzeichen = konkav ? 1.0 : -1.0;
        const double rInnen = konkav ? fb.cylR : std::max(0.0, fb.cylR - dicke);
        const double alpha = std::abs(uMax - uMin);
        if (alpha < 1e-3 || alpha > M_PI + 0.05) continue;

        int e2Idx = -1, nextIdx = -1;
        for (const int zki : fb.kantenIdx) {
          if (zki == ki) continue;
          const auto &cand = kanten[zki];
          if (!cand.gerade) continue;
          if (std::abs(dot3(fb.cylA, cand.dir)) < 0.995) continue;
          for (const int fi : cand.flaechen) {
            if (fi != zIdx && flaechen[fi].typ == 1) { e2Idx = zki; nextIdx = fi; break; }
          }
          if (e2Idx >= 0) break;
        }
        if (e2Idx < 0 || nextIdx < 0) continue;
        besuchtZyl.insert(zIdx);

        const auto &e2 = kanten[e2Idx];
        const double ba = alpha * (rInnen + kFaktor * dicke);
        const double inGrad = vorzeichen * alpha * 180.0 / M_PI;

        const auto a1_2 = mapP(fm, e1.a);
        const auto b1_2 = mapP(fm, e1.b);
        const double d2x = b1_2[0] - a1_2[0], d2y = b1_2[1] - a1_2[1];
        const double d2Len = std::hypot(d2x, d2y);
        if (d2Len < 1e-6) continue;
        const std::array<double, 2> d2{d2x / d2Len, d2y / d2Len};
        const auto e1AxisDir = norm3(sub3(e1.b, e1.a));

        auto t1 = norm3(kreuz3(fp.n, e1AxisDir));
        if (dot3(t1, sub3(pm, e1.mitte)) < 0.0) t1 = mul3(t1, -1.0);
        const auto m1_2 = mapP(fm, e1.mitte);
        const auto m1Plus_2 = mapP(fm, add3(e1.mitte, t1));
        const double q2x = m1Plus_2[0] - m1_2[0], q2y = m1Plus_2[1] - m1_2[1];
        const double q2Len = std::hypot(q2x, q2y);
        const std::array<double, 2> q2 = q2Len > 1e-6 ? std::array<double, 2>{q2x / q2Len, q2y / q2Len} : std::array<double, 2>{-d2[1], d2[0]};

        biegelinienJson.push_back({
          {"a", Json::array({a1_2[0] + q2[0] * (ba * 0.5), a1_2[1] + q2[1] * (ba * 0.5)})},
          {"b", Json::array({b1_2[0] + q2[0] * (ba * 0.5), b1_2[1] + q2[1] * (ba * 0.5)})},
          {"winkel", inGrad},
          {"radius", rInnen},
          {"gestreckteLaenge", ba},
        });

        const double eps = 1e-3;
        biegeStreifen.push_back({
          {a1_2[0] - q2[0] * eps, a1_2[1] - q2[1] * eps},
          {b1_2[0] - q2[0] * eps, b1_2[1] - q2[1] * eps},
          {b1_2[0] + q2[0] * (ba + eps), b1_2[1] + q2[1] * (ba + eps)},
          {a1_2[0] + q2[0] * (ba + eps), a1_2[1] + q2[1] * (ba + eps)},
        });

        if (besuchtEbene.find(nextIdx) == besuchtEbene.end()) {
          const auto &fn = flaechen[nextIdx];
          const double axShift = dot3(sub3(e2.mitte, e1.mitte), e1AxisDir);
          const std::array<double, 2> o2Next{
            m1_2[0] + d2[0] * axShift + q2[0] * ba,
            m1_2[1] + d2[1] * axShift + q2[1] * ba,
          };
          auto t2 = norm3(kreuz3(fn.n, e1AxisDir));
          if (dot3(t2, sub3(fn.mitte, e2.mitte)) < 0.0) t2 = mul3(t2, -1.0);
          besuchtEbene[nextIdx] = {e2.mitte, e1AxisDir, t2, o2Next, d2, q2};
          warteschlange.push_back(nextIdx);
        }
      }
    }

    auto flaeche2d = [](const std::vector<std::array<double, 2>> &pts) -> double {
      double s = 0.0;
      for (size_t i = 0; i < pts.size(); ++i) {
        const auto &p = pts[i];
        const auto &q = pts[(i + 1) % pts.size()];
        s += p[0] * q[1] - q[0] * p[1];
      }
      return s * 0.5;
    };

    auto wireZu2D = [&](const TopoDS_Wire &wire, const auto &proj) -> std::vector<std::array<double, 2>> {
      std::vector<std::vector<std::array<double, 2>>> segs;
      for (TopExp_Explorer ex(wire, TopAbs_EDGE); ex.More(); ex.Next()) {
        TopoDS_Edge ed = TopoDS::Edge(ex.Current());
        BRepAdaptor_Curve cad(ed);
        const double t0 = cad.FirstParameter(), t1 = cad.LastParameter();
        const int nSeg = (cad.GetType() == GeomAbs_Line) ? 1 : 32;
        std::vector<std::array<double, 2>> poly;
        poly.reserve(nSeg + 1);
        for (int k = 0; k <= nSeg; ++k) {
          const double tt = t0 + (t1 - t0) * k / nSeg;
          gp_Pnt p = cad.Value(tt);
          poly.push_back(proj({p.X(), p.Y(), p.Z()}));
        }
        segs.push_back(std::move(poly));
      }
      if (segs.empty()) return {};
      auto dist = [](const std::array<double, 2> &a, const std::array<double, 2> &b) {
        return std::hypot(a[0] - b[0], a[1] - b[1]);
      };
      auto zug = std::move(segs.front());
      segs.erase(segs.begin());
      while (!segs.empty()) {
        const auto ende = zug.back();
        size_t bestI = 0;
        double bestD = std::numeric_limits<double>::infinity();
        bool rev = false;
        for (size_t i = 0; i < segs.size(); ++i) {
          const double d0 = dist(ende, segs[i].front());
          const double d1 = dist(ende, segs[i].back());
          if (d0 < bestD) { bestD = d0; bestI = i; rev = false; }
          if (d1 < bestD) { bestD = d1; bestI = i; rev = true; }
        }
        auto next = std::move(segs[bestI]);
        segs.erase(segs.begin() + bestI);
        if (rev) std::reverse(next.begin(), next.end());
        for (size_t k = 1; k < next.size(); ++k) zug.push_back(next[k]);
      }
      std::vector<std::array<double, 2>> erg;
      for (const auto &p : zug) {
        if (erg.empty() || dist(erg.back(), p) > 1e-5) erg.push_back(p);
      }
      if (erg.size() >= 2 && dist(erg.front(), erg.back()) < 1e-4) erg.pop_back();
      return erg;
    };

    auto polyZuWireXY = [&](std::vector<std::array<double, 2>> pts, bool ccw) -> TopoDS_Wire {
      const double a = flaeche2d(pts);
      if (ccw ? (a < 0.0) : (a > 0.0)) std::reverse(pts.begin(), pts.end());
      BRepBuilderAPI_MakeWire mw;
      for (size_t i = 0; i < pts.size(); ++i) {
        const auto &p0 = pts[i];
        const auto &p1 = pts[(i + 1) % pts.size()];
        if (std::hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-6) continue;
        mw.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(p0[0], p0[1], 0.0), gp_Pnt(p1[0], p1[1], 0.0)).Edge());
      }
      return mw.Wire();
    };

    const gp_Vec zVec(0.0, 0.0, dicke);
    std::vector<TopoDS_Shape> plattenSolids;
    for (const auto &[fIdx, fm] : besuchtEbene) {
      const auto &fp = flaechen[fIdx];
      TopoDS_Wire outer = BRepTools::OuterWire(fp.face);
      auto proj = [&](const std::array<double, 3> &p) { return mapP(fm, p); };
      auto aussen2 = wireZu2D(outer, proj);
      if (aussen2.size() < 3) continue;
      BRepBuilderAPI_MakeFace mf(polyZuWireXY(aussen2, true), Standard_True);
      for (TopExp_Explorer exW(fp.face, TopAbs_WIRE); exW.More(); exW.Next()) {
        TopoDS_Wire w = TopoDS::Wire(exW.Current());
        if (w.IsSame(outer)) continue;
        auto loch2 = wireZu2D(w, proj);
        if (loch2.size() >= 3) mf.Add(polyZuWireXY(loch2, false));
      }
      if (mf.IsDone())
        plattenSolids.push_back(BRepPrimAPI_MakePrism(mf.Face(), zVec, Standard_False, Standard_True).Shape());
    }
    for (const auto &st : biegeStreifen) {
      BRepBuilderAPI_MakeFace mf(polyZuWireXY(st, true), Standard_True);
      if (mf.IsDone())
        plattenSolids.push_back(BRepPrimAPI_MakePrism(mf.Face(), zVec, Standard_False, Standard_True).Shape());
    }
    if (plattenSolids.empty())
      throw Error("geometrie_fehlgeschlagen", "Blech ließ sich nicht abwickeln.");

    TopoDS_Shape gesamt = plattenSolids[0];
    for (size_t i = 1; i < plattenSolids.size(); ++i) {
      BRepAlgoAPI_Fuse fuse(gesamt, plattenSolids[i]);
      done(fuse);
      gesamt = fuse.Shape();
    }
    ShapeUpgrade_UnifySameDomain unify(gesamt, Standard_True, Standard_True, Standard_False);
    unify.Build();
    TopoDS_Shape vereint = unify.Shape();

    auto projXY = [](const std::array<double, 3> &p) -> std::array<double, 2> { return {p[0], p[1]}; };
    Json aussenJson = Json::array();
    Json loecherJson = Json::array();
    double minX = std::numeric_limits<double>::infinity(), maxX = -std::numeric_limits<double>::infinity();
    double minY = std::numeric_limits<double>::infinity(), maxY = -std::numeric_limits<double>::infinity();
    for (TopExp_Explorer exF(vereint, TopAbs_FACE); exF.More(); exF.Next()) {
      TopoDS_Face f = TopoDS::Face(exF.Current());
      BRepAdaptor_Surface ad(f, Standard_True);
      if (ad.GetType() != GeomAbs_Plane) continue;
      gp_Pln pln = ad.Plane();
      const double nz = pln.Axis().Direction().Z() * (f.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0);
      if (nz < 0.99 || std::abs(pln.Location().Z() - dicke) > 0.05) continue;
      TopoDS_Wire ow = BRepTools::OuterWire(f);
      auto op = wireZu2D(ow, projXY);
      if (op.size() >= 3) {
        Json arr = Json::array();
        for (const auto &pt : op) {
          arr.push_back(Json::array({pt[0], pt[1]}));
          if (pt[0] < minX) minX = pt[0];
          if (pt[0] > maxX) maxX = pt[0];
          if (pt[1] < minY) minY = pt[1];
          if (pt[1] > maxY) maxY = pt[1];
        }
        aussenJson.push_back(std::move(arr));
      }
      for (TopExp_Explorer exW(f, TopAbs_WIRE); exW.More(); exW.Next()) {
        TopoDS_Wire w = TopoDS::Wire(exW.Current());
        if (w.IsSame(ow)) continue;
        auto lp = wireZu2D(w, projXY);
        if (lp.size() >= 3) {
          Json arr = Json::array();
          for (const auto &pt : lp) arr.push_back(Json::array({pt[0], pt[1]}));
          loecherJson.push_back(std::move(arr));
        }
      }
    }

    Json out = {
      {"dicke", dicke},
      {"kFaktor", kFaktor},
      {"flaechenAnzahl", static_cast<int>(besuchtEbene.size() + besuchtZyl.size())},
      {"breite", std::isfinite(minX) ? (maxX - minX) : 0.0},
      {"hoehe", std::isfinite(minY) ? (maxY - minY) : 0.0},
      {"aussen", aussenJson},
      {"loecher", loecherJson},
      {"biegelinien", biegelinienJson},
    };
    if (alsKoerper) {
      out["koerper"] = add(vereint);
    }
    return out;
  }

  if (art == "einbacken") {
    const Id handle = handleId(data.at("handle"));
    BRepBuilderAPI_Transform op(get(handle).shape, transform(data.at("matrix")),
                                true);
    done(op);
    Json history;
    Id result = add(op.Shape(), {{handle, &op}}, &history, true);
    return {{"handle", result}, {"historie", history}};
  }
  throw Error("nicht_unterstuetzt",
              "Diese Geometrieanfrage wird nicht unterstützt.");
}
} // namespace fw
