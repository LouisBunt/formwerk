#include "kernel.hpp"
#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Splitter.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepGProp.hxx>
#include <BRepGProp_Face.hxx>
#include <BRepTools.hxx>
#include <BRepLib_ToolTriangulatedShape.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GCPnts_AbscissaPoint.hxx>
#include <GCPnts_QuasiUniformDeflection.hxx>
#include <GProp_GProps.hxx>
#include <Message_ProgressScope.hxx>
#include <Poly_Triangulation.hxx>
#include <Precision.hxx>
#include <ShapeFix_Shape.hxx>
#include <Standard_Failure.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_DataMapOfShapeInteger.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopTools_MapOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Edge.hxx>
#include <TopoDS_Face.hxx>
#include <TopoDS_Wire.hxx>
#include <algorithm>
#include <optional>
#include <limits>
#include <cmath>
#include <memory>
#include <functional>
#include <vector>
#include <gp_Circ.hxx>
#include <gp_Cone.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Lin.hxx>
#include <gp_Pln.hxx>
#include <gp_Sphere.hxx>
#include <gp_Torus.hxx>

namespace fw {
namespace {
constexpr double pi = 3.14159265358979323846;
void bounds(const TopoDS_Shape &shape, gp_Pnt &lo, gp_Pnt &hi) {
  Bnd_Box box;
  BRepBndLib::AddOptimal(shape, box, false, false);
  if (box.IsVoid()) {
    lo = gp_Pnt(0, 0, 0);
    hi = lo;
    return;
  }
  double x, y, z, u, v, w;
  box.Get(x, y, z, u, v, w);
  lo = gp_Pnt(x, y, z);
  hi = gp_Pnt(u, v, w);
}
void append(Json &array, const gp_Pnt &p) {
  array.push_back(p.X());
  array.push_back(p.Y());
  array.push_back(p.Z());
}
void append(Json &array, const gp_Dir &p) {
  array.push_back(p.X());
  array.push_back(p.Y());
  array.push_back(p.Z());
}
std::string surfaceType(GeomAbs_SurfaceType t) {
  switch (t) {
  case GeomAbs_Plane:
    return "eben";
  case GeomAbs_Cylinder:
    return "zylinder";
  case GeomAbs_Cone:
    return "kegel";
  case GeomAbs_Sphere:
    return "kugel";
  case GeomAbs_Torus:
    return "torus";
  case GeomAbs_BSplineSurface:
    return "bspline";
  default:
    return "sonstige";
  }
}
std::string curveType(GeomAbs_CurveType t) {
  switch (t) {
  case GeomAbs_Line:
    return "linie";
  case GeomAbs_Circle:
    return "kreis";
  case GeomAbs_Ellipse:
    return "ellipse";
  case GeomAbs_BSplineCurve:
    return "bspline";
  default:
    return "sonstige";
  }
}
gp_Pnt middle(BRepAdaptor_Curve &c) {
  const double first = c.FirstParameter(), last = c.LastParameter();
  const double length = GCPnts_AbscissaPoint::Length(c, first, last);
  if (length > 1e-12) {
    GCPnts_AbscissaPoint solver(c, length / 2, first);
    if (solver.IsDone())
      return c.Value(solver.Parameter());
  }
  return c.Value((first + last) / 2);
}
void mesh(TopoDS_Shape &shape, double tol, const std::string &quality,
          const Message_ProgressRange &range = {}) {
  IMeshTools_Parameters parameters;
  parameters.Deflection = tol;
  // Export-Feinheit: fein 5°, sehr fein 3°
  parameters.Angle = (quality == "sehrFein" ? 3.0
                      : quality == "fein"   ? 5.0
                      : quality == "export" ? 8.0
                                            : 12.0) *
                     pi / 180.0;
  parameters.InParallel = false;
  BRepMesh_IncrementalMesh mesher(shape, parameters, range);
  if (!mesher.IsDone())
    throw Error("geometrie_fehlgeschlagen",
                "Die Vernetzung ist fehlgeschlagen.");
}
// Zylinderflächen mit vielen Löchern vernetzt BRepMesh sehr langsam (die Zeit wächst etwa mit der dritten Potenz der
// Lochzahl: 306 Löcher rund 20 s), ebene Flächen mit vielen Löchern etwa mit n^1,5 (800 Löcher über 12 s). Nur auf
// der Vernetzungskopie teilen Ebenen durch die Achse solche Mäntel in Sektoren und Ebenen senkrecht zur Fläche solche
// ebenen Flächen in Kacheln; die Dreiecke der Teilstücke gehören weiter zu ihrer Ausgangsfläche (wie geteiltVernetzen
// in formwerk/src/kern2/wasm/wasmkern.ts, gleiche Schwellen, Sektoren- und Kachelzahl, gleiche Lage der Schnitte). Das
// gespeicherte Shape, seine Tags und das Kantenbild bleiben unberührt. nullptr, wenn nichts zu teilen ist oder die
// Teilung scheitert.
constexpr int teilungAbRaendern = 80, raenderJeSektor = 20, sektorenMax = 16;
constexpr int teilungEbenAb = 120, raenderJeKachel = 25, kachelnJeRichtungMax = 16;
using Abschnitt = std::pair<double, double>;
// Abschnitte vereinigen, die sich berühren oder überlappen (nach Anfang sortiert)
std::vector<Abschnitt> vereinigen(std::vector<Abschnitt> iv, double eps) {
  std::stable_sort(iv.begin(), iv.end(), [](const Abschnitt &p, const Abschnitt &q) { return p.first < q.first; });
  std::vector<Abschnitt> aus;
  for (const auto &[a, b] : iv) {
    if (!aus.empty() && a <= aus.back().second + eps)
      aus.back().second = std::max(aus.back().second, b);
    else
      aus.push_back({a, b});
  }
  return aus;
}
// Lagen der Schnitte längs einer Richtung durch eine ebene Fläche mit vielen Rändern, für `streifen` Streifen mit etwa
// gleich vielen Rändern (wie schnittLagen in wasmkern.ts). `raender` und [lo, hi] sind Abschnitte auf der Richtung
// (Hülle jedes Innenrands bzw. der Fläche). Ein Schnitt liegt bevorzugt in einer Lücke zwischen den Rändern, sonst an
// der Stelle des Anteils; nie näher als 5 % der Randgröße an Anfang, Mitte oder Ende eines Rands (dort berührte die
// Ebene den Rand bzw. enthielte die Naht einer Lochwand) und nie auf dem Rand der Fläche.
std::vector<double> schnittLagen(const std::vector<Abschnitt> &raender, double lo, double hi, int streifen) {
  std::vector<double> lagen;
  if (streifen < 2 || raender.size() < 2 || !(hi > lo))
    return lagen;
  const double breite = hi - lo, eps = 1e-9 * std::max({1.0, std::abs(lo), std::abs(hi)});
  std::vector<double> mitten, groessen;
  for (const auto &[a, b] : raender) {
    mitten.push_back((a + b) / 2);
    groessen.push_back(b - a);
  }
  std::sort(mitten.begin(), mitten.end());
  std::sort(groessen.begin(), groessen.end());
  const double typisch = groessen[groessen.size() / 2];
  // Lücken zwischen den belegten Abschnitten (nicht zwischen Rand der Fläche und erstem bzw. letztem Rand)
  const auto belegt = vereinigen(raender, eps);
  std::vector<Abschnitt> luecken;
  for (size_t i = 1; i < belegt.size(); ++i)
    luecken.push_back({belegt[i - 1].second, belegt[i].first});
  // Sperrzonen: Anfang, Mitte und Ende jedes Rands, Anfang und Ende der Fläche
  const double unendlich = std::numeric_limits<double>::infinity();
  std::vector<Abschnitt> zonen = {{-unendlich, lo + 0.01 * breite}, {hi - 0.01 * breite, unendlich}};
  for (const auto &[a, b] : raender) {
    const double d = std::max(0.05 * (b - a), 1e-6 * breite), m = (a + b) / 2;
    zonen.push_back({a - d, a + d});
    zonen.push_back({m - d, m + d});
    zonen.push_back({b - d, b + d});
  }
  const auto gesperrt = vereinigen(zonen, eps);
  // x aus einer Sperrzone an ihr näheres endliches Ende schieben; leer, wenn keins da ist
  const auto frei = [&](double x) -> std::optional<double> {
    size_t l = 0, h = gesperrt.size() - 1;
    while (l < h) {
      const size_t m = (l + h + 1) / 2;
      if (gesperrt[m].first <= x)
        l = m;
      else
        h = m - 1;
    }
    const auto [z0, z1] = gesperrt[l];
    if (x < z0 || x > z1)
      return x;
    const bool e0 = std::isfinite(z0), e1 = std::isfinite(z1);
    if (e0 && e1)
      return std::abs(z1 - x) < std::abs(z0 - x) ? z1 : z0; // bei Gleichstand der Anfang
    if (e0)
      return z0;
    if (e1)
      return z1;
    return std::nullopt;
  };
  const double kachel = breite / streifen;
  const int n = int(mitten.size());
  for (int i = 1; i < streifen; ++i) {
    const int j = std::min(n - 1, std::max(1, int(std::floor(double(i) * n / streifen + 0.5))));
    const double ziel = (mitten[size_t(j - 1)] + mitten[size_t(j)]) / 2;
    const Abschnitt *beste = nullptr;
    double abstand = unendlich;
    for (const auto &g : luecken) {
      const double d = ziel < g.first ? g.first - ziel : ziel > g.second ? ziel - g.second : 0;
      if (d < abstand) {
        beste = &g;
        abstand = d;
      }
    }
    double x = ziel;
    if (beste && abstand <= kachel / 2) {
      const double rand = std::min((beste->second - beste->first) / 2, typisch);
      x = std::min(beste->second - rand, std::max(beste->first + rand, ziel));
    }
    const auto y = frei(x);
    if (!y || *y <= lo || *y >= hi)
      continue;
    if (std::any_of(lagen.begin(), lagen.end(), [&](double z) { return std::abs(z - *y) < kachel / 4; }))
      continue;
    lagen.push_back(*y);
  }
  std::sort(lagen.begin(), lagen.end());
  return lagen;
}
std::unique_ptr<BRepAlgoAPI_Splitter> splitForMesh(const TopoDS_Shape &shape, const std::function<void()> &abbruch,
                                                   const Message_ProgressRange &range) {
  struct Axis {
    gp_Ax3 pos;
    int sectors;
  };
  struct Ebene {
    TopoDS_Face face;
    gp_Ax3 pos;
    int raender;
  };
  std::vector<Axis> axes;
  std::vector<Ebene> ebenen;
  for (TopExp_Explorer f(shape, TopAbs_FACE); f.More(); f.Next()) {
    abbruch();
    int holes = -1; // der Außenrand zählt nicht
    for (TopExp_Explorer w(f.Current(), TopAbs_WIRE); w.More(); w.Next())
      ++holes;
    if (holes < std::min(teilungAbRaendern, teilungEbenAb))
      continue;
    BRepAdaptor_Surface s(TopoDS::Face(f.Current()), true);
    if (s.GetType() == GeomAbs_Plane && holes >= teilungEbenAb) {
      ebenen.push_back({TopoDS::Face(f.Current()), s.Plane().Position(), holes});
      continue;
    }
    if (s.GetType() != GeomAbs_Cylinder || holes < teilungAbRaendern)
      continue;
    const gp_Ax3 pos = s.Cylinder().Position();
    const int sectors = std::min(
        sektorenMax, 2 * ((holes + 2 * raenderJeSektor - 1) / (2 * raenderJeSektor)));
    auto same = std::find_if(axes.begin(), axes.end(), [&](const Axis &a) {
      return a.pos.Axis().IsParallel(pos.Axis(), 1e-9) &&
             gp_Lin(a.pos.Axis()).Distance(pos.Location()) < 1e-6;
    });
    if (same != axes.end())
      same->sectors = std::max(same->sectors, sectors);
    else
      axes.push_back({pos, sectors});
  }
  if (axes.empty() && ebenen.empty())
    return nullptr;
  Bnd_Box box;
  BRepBndLib::Add(shape, box);
  double x0, y0, z0, x1, y1, z1;
  box.Get(x0, y0, z0, x1, y1, z1);
  const gp_Pnt mid((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const double diag = gp_Pnt(x0, y0, z0).Distance(gp_Pnt(x1, y1, z1));
  TopTools_ListOfShape tools;
  for (const auto &a : axes) {
    const gp_Ax1 ax = a.pos.Axis();
    const gp_Vec dir(ax.Direction());
    const gp_Pnt foot =
        ax.Location().Translated(dir * gp_Vec(ax.Location(), mid).Dot(dir));
    const double half = foot.Distance(mid) + diag + 1;
    for (int i = 0; i < a.sectors / 2; ++i) {
      // um einen halben Sektor gegen die Naht der Fläche versetzt
      const double phi = pi / a.sectors + 2 * pi * i / a.sectors;
      const gp_Dir n(gp_Vec(a.pos.XDirection()) * -std::sin(phi) +
                     gp_Vec(a.pos.YDirection()) * std::cos(phi));
      tools.Append(
          BRepBuilderAPI_MakeFace(gp_Pln(foot, n), -half, half, -half, half)
              .Face());
    }
  }
  // Gruppen paralleler ebener Flächen (auch gegensinnig, etwa Ober- und Unterseite einer Platte) teilen sich die
  // Schnittebenen; die Fläche mit den meisten Rändern zuerst, ihre Achsen geben die zwei Richtungen der Kacheln
  std::stable_sort(ebenen.begin(), ebenen.end(), [](const Ebene &p, const Ebene &q) { return p.raender > q.raender; });
  std::vector<std::vector<const Ebene *>> gruppen;
  for (const auto &p : ebenen) {
    auto g = std::find_if(gruppen.begin(), gruppen.end(), [&](const std::vector<const Ebene *> &gr) {
      return std::abs(std::abs(gr.front()->pos.Direction().Dot(p.pos.Direction())) - 1) < 1e-9;
    });
    if (g != gruppen.end())
      g->push_back(&p);
    else
      gruppen.push_back({&p});
  }
  for (const auto &gr : gruppen) {
    const gp_XYZ richtung[2] = {gr.front()->pos.XDirection().XYZ(), gr.front()->pos.YDirection().XYZ()};
    // Abschnitte auf beiden Richtungen: Hülle eines Drahts im Parameterraum (u, v) der Ebene, ihre vier Ecken auf die
    // Richtung gelegt (bei Ebenen ist (u, v) ↦ Ort + u·X + v·Y genau)
    std::vector<Abschnitt> raender[2];
    double lo[2] = {std::numeric_limits<double>::infinity(), std::numeric_limits<double>::infinity()};
    double hi[2] = {-std::numeric_limits<double>::infinity(), -std::numeric_limits<double>::infinity()};
    for (const Ebene *p : gr) {
      const TopoDS_Wire aussen = BRepTools::OuterWire(p->face);
      const gp_XYZ o = p->pos.Location().XYZ(), ux = p->pos.XDirection().XYZ(), vy = p->pos.YDirection().XYZ();
      for (TopExp_Explorer w(p->face, TopAbs_WIRE); w.More(); w.Next()) {
        abbruch();
        const TopoDS_Wire draht = TopoDS::Wire(w.Current());
        double umin = 0, umax = 0, vmin = 0, vmax = 0;
        BRepTools::UVBounds(p->face, draht, umin, umax, vmin, vmax);
        const bool istAussen = draht.IsSame(aussen);
        for (int k = 0; k < 2; ++k) {
          const double oa = o.Dot(richtung[k]), xa = ux.Dot(richtung[k]), ya = vy.Dot(richtung[k]);
          const double werte[4] = {umin * xa + vmin * ya, umax * xa + vmin * ya, umin * xa + vmax * ya,
                                   umax * xa + vmax * ya};
          const double von = oa + *std::min_element(werte, werte + 4), bis = oa + *std::max_element(werte, werte + 4);
          if (istAussen) {
            lo[k] = std::min(lo[k], von);
            hi[k] = std::max(hi[k], bis);
          } else
            raender[k].push_back({von, bis});
        }
      }
    }
    if (!(hi[0] > lo[0] && hi[1] > lo[1]))
      continue;
    const double kacheln = gr.front()->raender / double(raenderJeKachel), seiten = (hi[0] - lo[0]) / (hi[1] - lo[1]);
    const auto begrenzt = [](double x) {
      return std::min(kachelnJeRichtungMax, std::max(1, int(std::floor(x + 0.5))));
    };
    const int gu = begrenzt(std::sqrt(kacheln * seiten)), gv = begrenzt(kacheln / gu);
    for (int k = 0; k < 2; ++k)
      for (const double lage : schnittLagen(raender[k], lo[k], hi[k], k == 0 ? gu : gv)) {
        const gp_Pnt punkt(mid.XYZ() + richtung[k] * (lage - mid.XYZ().Dot(richtung[k])));
        const double half = punkt.Distance(mid) + diag + 1;
        tools.Append(BRepBuilderAPI_MakeFace(gp_Pln(punkt, gp_Dir(richtung[k])), -half, half, -half, half).Face());
      }
  }
  if (tools.IsEmpty())
    return nullptr;
  auto splitter = std::make_unique<BRepAlgoAPI_Splitter>();
  TopTools_ListOfShape args;
  args.Append(shape);
  splitter->SetArguments(args);
  splitter->SetTools(tools);
  splitter->SetNonDestructive(true);
  splitter->SetUseOBB(true);
  abbruch();
  splitter->Build(range); // der Fortschritt trägt auch den Abbruch hinein
  if (!splitter->IsDone() || splitter->HasErrors())
    return nullptr;
  return splitter;
}
// Fläche, die BRepMesh im Körper nicht vernetzt (gesehen an einem STEP-Gehäuse: eine Kante
// läuft im UV-Raum über die Nachbarkante, nur die Eckpunkt-Toleranz schließt
// den Rand – feiner vernetzen hilft nicht): einzeln mit ShapeFix reparieren und
// neu vernetzen. Null, wenn das nicht hilft oder die Fläche zerfällt.
TopoDS_Face repairedFace(const TopoDS_Face &face, double tol,
                         const std::string &quality) {
  try {
    BRepBuilderAPI_Copy copy(face, true, false);
    if (!copy.IsDone())
      return {};
    ShapeFix_Shape fix(copy.Shape());
    fix.Perform();
    TopoDS_Shape shape = fix.Shape();
    TopExp_Explorer x(shape, TopAbs_FACE);
    if (!x.More())
      return {};
    auto result = TopoDS::Face(x.Current());
    x.Next();
    if (x.More())
      return {};
    mesh(shape, tol, quality);
    TopLoc_Location loc;
    if (BRep_Tool::Triangulation(result, loc).IsNull())
      return {};
    return TopoDS::Face(result.Oriented(face.Orientation()));
  } catch (const Standard_Failure &) {
    return {};
  } catch (const Error &) {
    return {};
  }
}
} // namespace

double tolerance(const TopoDS_Shape &shape, const std::string &quality) {
  if (quality != "vorschau" && quality != "anzeige" && quality != "export" &&
      quality != "fein" && quality != "sehrFein")
    throw Error("ungueltige_eingabe", "Unbekannte Netzqualität.");
  gp_Pnt lo, hi;
  bounds(shape, lo, hi);
  double diagonal = lo.Distance(hi);
  if (!std::isfinite(diagonal))
    throw Error("geometrie_fehlgeschlagen",
                "Der Hüllquader ist nicht endlich.");
  double rounded =
      diagonal > 0 ? std::exp2(std::floor(std::log2(diagonal))) : 0;
  double relative = quality == "vorschau"  ? .002
                    : quality == "anzeige" ? .0005
                                           : .0002;
  double tol = std::clamp(relative * rounded, 1e-5, 100.0);
  // Export-Feinheit: fein höchstens 0,01 mm, sehr fein höchstens
  // 0,002 mm – wie kern2/wasm/wasmkern.ts toleranz()
  if (quality == "fein")
    return std::min(tol, 0.01);
  if (quality == "sehrFein")
    return std::min(tol, 0.002);
  return tol;
}
TopoDS_Shape meshCopy(const TopoDS_Shape &shape, const std::string &quality,
                      double *tol, const Message_ProgressRange &range) {
  double t = tolerance(shape, quality);
  BRepBuilderAPI_Copy copy(shape, true, false);
  if (!copy.IsDone())
    throw Error("geometrie_fehlgeschlagen",
                "Das Shape konnte nicht zum Vernetzen kopiert werden.");
  TopoDS_Shape result = copy.Shape();
  mesh(result, t, quality, range);
  if (tol)
    *tol = t;
  return result;
}

bool cylinderHole(const TopoDS_Face &face) {
  double u0, u1, v0, v1;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  BRepGProp_Face gf(face);
  gp_Pnt p;
  gp_Vec n;
  gf.Normal(0.5 * (u0 + u1), 0.5 * (v0 + v1), p, n);
  const gp_Cylinder c = BRepAdaptor_Surface(face).Cylinder();
  const gp_Vec a(c.Axis().Direction());
  gp_Vec radial(c.Location(), p);
  radial -= a * radial.Dot(a);
  return n.Dot(radial) < 0;
}

Json Kernel::inspect(const std::string &art, const Json &data) {
  if (art == "messen") {
    auto target = [&](const Json &q) -> TopoDS_Shape {
      if (q.contains("punkt"))
        return BRepBuilderAPI_MakeVertex(point(q.at("punkt"))).Shape();
      Id id = handleId(q.at("handle"));
      return q.contains("tag") ? tagged(id, tagId(q.at("tag")))
                               : get(id).shape;
    };
    auto a = target(data.at("a")), b = target(data.at("b"));
    BRepExtrema_DistShapeShape distance;
    distance.LoadS1(a);
    distance.LoadS2(b);
    distance.Perform(progress());
    checkCancelled();
    if (!distance.IsDone() || distance.NbSolution() < 1)
      throw Error("geometrie_fehlgeschlagen",
                  "Der Abstand konnte nicht berechnet werden.");
    if (distance.InnerSolution())
      return {{"abstand", 0.0},
              {"pa", xyz(distance.PointOnShape1(1))},
              {"pb", xyz(distance.PointOnShape2(1))},
              {"innen", true}};
    // OCCT prüft „liegt ein Teil im anderen“ nur, wenn die Form selbst ein SOLID ist. Ergebnisse von boolean, rundung,
    // fase, flaechenVersetzen und Importe sind aber COMPOUNDs mit Volumenkörpern darin – dort misst es bis zur Wand.
    // Dieselbe Prüfung deshalb hier je Volumenkörper eines ganzen Handles: liegt ein Eckpunkt des anderen Ziels im
    // Inneren, ist der Abstand 0 (Punkt = dieser Eckpunkt). Ein Teil im Hohlraum eines Körpers bleibt außen.
    auto inside = [&](const Json &q, const TopoDS_Shape &body,
                      const TopoDS_Shape &other, gp_Pnt &hit) {
      if (q.contains("punkt") || q.contains("tag") ||
          body.ShapeType() != TopAbs_COMPOUND)
        return false;
      TopTools_IndexedMapOfShape vertices;
      TopExp::MapShapes(other, TopAbs_VERTEX, vertices);
      for (TopExp_Explorer ex(body, TopAbs_SOLID); ex.More(); ex.Next()) {
        Bnd_Box box;
        BRepBndLib::Add(ex.Current(), box, false);
        if (box.IsVoid())
          continue;
        std::unique_ptr<BRepClass3d_SolidClassifier> classifier;
        for (int i = 1; i <= vertices.Extent(); ++i) {
          gp_Pnt p = BRep_Tool::Pnt(TopoDS::Vertex(vertices(i)));
          if (box.IsOut(p))
            continue;
          checkCancelled();
          if (!classifier)
            classifier =
                std::make_unique<BRepClass3d_SolidClassifier>(ex.Current());
          classifier->Perform(p, Precision::Confusion());
          if (classifier->State() == TopAbs_IN) {
            hit = p;
            return true;
          }
        }
      }
      return false;
    };
    gp_Pnt hit;
    if (distance.Value() > 1e-6 && (inside(data.at("a"), a, b, hit) ||
                                    inside(data.at("b"), b, a, hit)))
      return {{"abstand", 0.0},
              {"pa", xyz(hit)},
              {"pb", xyz(hit)},
              {"innen", true}};
    return {{"abstand", distance.Value()},
            {"pa", xyz(distance.PointOnShape1(1))},
            {"pb", xyz(distance.PointOnShape2(1))}};
  }
  const Entry &e = get(handleId(data.at("handle")));
  if (art == "huelle") {
    // Exakte Hülle – mit matrix die Welthülle des gedrehten Teils, ohne dass ein neues Handle entsteht
    gp_Pnt lo, hi;
    if (data.contains("matrix") && !data.at("matrix").is_null()) {
      BRepBuilderAPI_Transform moved(e.shape, transform(data.at("matrix")),
                                     false);
      bounds(moved.Shape(), lo, hi);
    } else {
      bounds(e.shape, lo, hi);
    }
    checkCancelled();
    return {{"min", xyz(lo)}, {"max", xyz(hi)}};
  }
  if (art == "info") {
    gp_Pnt lo, hi;
    bounds(e.shape, lo, hi);
    TopTools_IndexedMapOfShape solids;
    TopExp::MapShapes(e.shape, TopAbs_SOLID, solids);
    GProp_GProps volume, area;
    BRepGProp::VolumeProperties(e.shape, volume, true);
    BRepGProp::SurfaceProperties(e.shape, area);
    Json faces = Json::array(), edges = Json::array();
    for (int i = 1; i <= e.faces.Extent(); ++i) {
      auto face = TopoDS::Face(e.faces(i));
      BRepAdaptor_Surface s(face);
      GProp_GProps props;
      BRepGProp::SurfaceProperties(face, props);
      Json f = {{"tag", e.faceTags.at(i - 1)},
                {"typ", surfaceType(s.GetType())},
                {"flaeche", props.Mass()},
                {"mitte", xyz(props.CentreOfMass())}};
      if (s.GetType() == GeomAbs_Plane) {
        auto p = s.Plane();
        auto n = p.Axis().Direction();
        if (face.Orientation() == TopAbs_REVERSED)
          n.Reverse();
        f["ebene"] = {{"ursprung", xyz(p.Location())},
                      {"normale", xyz(n)},
                      {"xRichtung", xyz(p.XAxis().Direction())}};
      } else if (s.GetType() == GeomAbs_Cylinder) {
        auto c = s.Cylinder();
        f["achse"] = {{"punkt", xyz(c.Location())},
                      {"richtung", xyz(c.Axis().Direction())},
                      {"radius", c.Radius()},
                      {"bohrung", cylinderHole(face)}};
      } else if (s.GetType() == GeomAbs_Cone) {
        auto c = s.Cone();
        f["achse"] = {{"punkt", xyz(c.Location())},
                      {"richtung", xyz(c.Axis().Direction())},
                      {"radius", c.RefRadius()},
                      {"halbwinkel", c.SemiAngle() * 180.0 / pi}};
      } else if (s.GetType() == GeomAbs_Torus) {
        auto t = s.Torus();
        f["achse"] = {{"punkt", xyz(t.Location())},
                      {"richtung", xyz(t.Axis().Direction())},
                      {"radius", t.MajorRadius()},
                      {"kleinerRadius", t.MinorRadius()}};
      } else if (s.GetType() == GeomAbs_Sphere) {
        auto sphere = s.Sphere();
        f["kugel"] = {{"mitte", xyz(sphere.Location())},
                      {"radius", sphere.Radius()}};
      }
      faces.push_back(f);
    }
    for (int i = 1; i <= e.edges.Extent(); ++i) {
      auto edge = TopoDS::Edge(e.edges(i));
      if (BRep_Tool::Degenerated(edge)) {
        TopoDS_Vertex a, b;
        TopExp::Vertices(edge, a, b);
        gp_Pnt p = a.IsNull() ? gp_Pnt(0, 0, 0) : BRep_Tool::Pnt(a);
        edges.push_back({{"tag", e.edgeTags.at(i - 1)},
                         {"typ", "sonstige"},
                         {"laenge", 0},
                         {"a", xyz(p)},
                         {"b", xyz(p)},
                         {"mitte", xyz(p)}});
        continue;
      }
      BRepAdaptor_Curve c(edge);
      gp_Pnt a = c.Value(c.FirstParameter()), b = c.Value(c.LastParameter());
      if (edge.Orientation() == TopAbs_REVERSED)
        std::swap(a, b);
      Json ed = {{"tag", e.edgeTags.at(i - 1)},
                 {"typ", curveType(c.GetType())},
                 {"laenge", GCPnts_AbscissaPoint::Length(c)},
                 {"a", xyz(a)},
                 {"b", xyz(b)},
                 {"mitte", xyz(middle(c))}};
      if (c.GetType() == GeomAbs_Circle) {
        auto circle = c.Circle();
        ed["kreis"] = {{"mitte", xyz(circle.Location())},
                       {"normale", xyz(circle.Axis().Direction())},
                       {"radius", circle.Radius()}};
      }
      edges.push_back(ed);
    }
    return {{"art", solids.Extent() > 0    ? "koerper"
                    : e.faces.Extent() > 0 ? "flaeche"
                    : e.edges.Extent() > 0 ? "kurve"
                                           : "sonstige"},
            {"volumen", std::abs(volume.Mass())},
            {"flaeche", area.Mass()},
            {"min", xyz(lo)},
            {"max", xyz(hi)},
            // Jede Form im Kern ist geprüft (add, lesen) und ändert sich danach nicht mehr – nicht erneut prüfen.
            {"gueltig", true},
            {"koerper", solids.Extent()},
            {"flaechen", faces},
            {"kanten", edges}};
  }
  if (art == "tessellieren") {
    std::string quality = data.at("qualitaet").get<std::string>();
    double tol = tolerance(e.shape, quality);
    BRepBuilderAPI_Copy copy(e.shape, true, false);
    if (!copy.IsDone())
      throw Error("geometrie_fehlgeschlagen",
                  "Das Shape konnte nicht zum Vernetzen kopiert werden.");
    TopoDS_Shape shape = copy.Shape();
    // Gelochte Mäntel: in Sektoren geteilt vernetzen (splitForMesh). Scheitert die Teilung, der gewöhnliche Weg.
    // Teilung und Vernetzung als zwei Schritte des Fortschritts – beide lassen sich abbrechen
    Message_ProgressScope schritte(progress(), "Vernetzen", 2);
    std::unique_ptr<BRepAlgoAPI_Splitter> split;
    try {
      split = splitForMesh(shape, [this] { checkCancelled(); }, schritte.Next());
    } catch (const Standard_Failure &) {
      split.reset();
    }
    checkCancelled();
    TopoDS_Shape meshed = split ? split->Shape() : shape;
    mesh(meshed, tol, quality, schritte.Next());
    checkCancelled();
    // Teilstücke je Ausgangsfläche, in der Orientierung des geteilten Körpers. Schnittflächen im Inneren stehen nicht
    // in der Karte und werden nicht gezeichnet.
    std::vector<std::vector<TopoDS_Face>> pieces(size_t(e.faces.Extent()));
    if (split) {
      TopTools_DataMapOfShapeInteger origin;
      for (int i = 1; i <= e.faces.Extent(); ++i) {
        const TopoDS_Shape cf = copy.ModifiedShape(e.faces(i));
        const TopTools_ListOfShape &img = split->Modified(cf);
        if (img.IsEmpty())
          origin.Bind(cf, i - 1);
        for (TopTools_ListIteratorOfListOfShape it(img); it.More(); it.Next())
          origin.Bind(it.Value(), i - 1);
      }
      // Jede Teilfläche nur einmal: der Explorer besucht eine Fläche so oft, wie sie im Verbund vorkommt
      TopTools_MapOfShape seen;
      for (TopExp_Explorer x(meshed, TopAbs_FACE); x.More(); x.Next())
        if (origin.IsBound(x.Current()) && seen.Add(x.Current()))
          pieces[size_t(origin(x.Current()))].push_back(
              TopoDS::Face(x.Current()));
    }
    Json positions = Json::array(), normals = Json::array(),
         indices = Json::array(), faces = Json::array(), edges = Json::array(),
         snaps = Json::array();
    int ohneNetz = 0;
    for (int i = 1; i <= e.faces.Extent(); ++i) {
      // ModifiedShape can return the orientation stored in the copy's map
      // rather than this face's occurrence in the solid (notably reversed cut
      // walls).
      if (!split)
        pieces[size_t(i - 1)] = {TopoDS::Face(
            copy.ModifiedShape(e.faces(i)).Oriented(e.faces(i).Orientation()))};
      size_t start = indices.size();
      bool any = false;
      for (auto face : pieces[size_t(i - 1)]) {
        TopLoc_Location loc;
        auto tri = BRep_Tool::Triangulation(face, loc);
        if (tri.IsNull()) {
          auto fixed = repairedFace(face, tol, quality);
          if (!fixed.IsNull()) {
            face = fixed;
            tri = BRep_Tool::Triangulation(face, loc);
          }
        }
        if (tri.IsNull())
          continue;
        any = true;
        BRepLib_ToolTriangulatedShape::ComputeNormals(
            TopoDS::Face(face.Oriented(TopAbs_FORWARD)), tri);
        if (!tri->HasNormals())
          tri->ComputeNormals();
        size_t base = positions.size() / 3;
        bool reversed = face.Orientation() == TopAbs_REVERSED;
        bool flipWinding =
            reversed != static_cast<bool>(loc.Transformation().IsNegative());
        for (int j = 1; j <= tri->NbNodes(); ++j) {
          append(positions, tri->Node(j).Transformed(loc.Transformation()));
          gp_Dir n = tri->Normal(j).Transformed(loc.Transformation());
          if (reversed)
            n.Reverse();
          append(normals, n);
        }
        for (int j = 1; j <= tri->NbTriangles(); ++j) {
          int a, b, c;
          tri->Triangle(j).Get(a, b, c);
          if (flipWinding)
            std::swap(b, c);
          indices.push_back(base + a - 1);
          indices.push_back(base + b - 1);
          indices.push_back(base + c - 1);
        }
      }
      if (!any) {
        // Auch repariert kein Netz: überspringen wie der WASM-Kern (kein
        // Eintrag in `flaechen`), statt den ganzen Körper abzulehnen.
        ++ohneNetz;
        continue;
      }
      faces.push_back({{"tag", e.faceTags.at(i - 1)},
                       {"start", start},
                       {"anzahl", indices.size() - start}});
    }
    if (ohneNetz > 0 && ohneNetz == e.faces.Extent())
      throw Error("geometrie_fehlgeschlagen",
                  "Keine Fläche besitzt nach der Vernetzung ein Dreiecksnetz.");
    TopTools_IndexedMapOfShape vertices;
    for (int i = 1; i <= e.edges.Extent(); ++i) {
      const auto edge = TopoDS::Edge(e.edges(i));
      Id tag = e.edgeTags.at(i - 1);
      Json pts = Json::array();
      for (TopExp_Explorer v(edge, TopAbs_VERTEX); v.More(); v.Next()) {
        if (!vertices.Contains(v.Current())) {
          vertices.Add(v.Current());
          snaps.push_back(
              {{"art", "ecke"},
               {"p", xyz(BRep_Tool::Pnt(TopoDS::Vertex(v.Current())))},
               {"tag", tag}});
        }
      }
      if (!BRep_Tool::Degenerated(edge)) {
        BRepAdaptor_Curve c(edge);
        GCPnts_QuasiUniformDeflection sample(c, tol);
        if (!sample.IsDone())
          throw Error("geometrie_fehlgeschlagen",
                      "Eine Kante konnte nicht diskretisiert werden.");
        for (int j = 1; j <= sample.NbPoints(); ++j)
          append(pts, sample.Value(j));
        snaps.push_back(
            {{"art", "kantenmitte"}, {"p", xyz(middle(c))}, {"tag", tag}});
        if (c.GetType() == GeomAbs_Circle)
          snaps.push_back({{"art", "zentrum"},
                           {"p", xyz(c.Circle().Location())},
                           {"tag", tag}});
      }
      edges.push_back({{"tag", tag}, {"punkte", pts}});
    }
    return {{"positionen", positions}, {"normalen", normals},
            {"indizes", indices},      {"flaechen", faces},
            {"kanten", edges},         {"fangpunkte", snaps},
            {"toleranz", tol}};
  }
  throw Error("nicht_unterstuetzt", "Unbekannte Abfrage.");
}
} // namespace fw
