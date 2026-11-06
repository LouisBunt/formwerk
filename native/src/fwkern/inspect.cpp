#include "kernel.hpp"
#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepCheck_Analyzer.hxx>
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
#include <Poly_Triangulation.hxx>
#include <ShapeFix_Shape.hxx>
#include <Standard_Failure.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Edge.hxx>
#include <TopoDS_Face.hxx>
#include <algorithm>
#include <cmath>
#include <gp_Circ.hxx>
#include <gp_Cone.hxx>
#include <gp_Cylinder.hxx>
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
  // Export-Feinheit (F13 D4): fein 5°, sehr fein 3°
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
// Fläche, die BRepMesh im Körper nicht vernetzt (Louis' Pi-5-STEP: eine Kante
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
  // Export-Feinheit (F13 D4): fein höchstens 0,01 mm, sehr fein höchstens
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
    return {{"abstand", distance.Value()},
            {"pa", xyz(distance.PointOnShape1(1))},
            {"pb", xyz(distance.PointOnShape2(1))}};
  }
  const Entry &e = get(handleId(data.at("handle")));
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
            {"gueltig", bool(BRepCheck_Analyzer(e.shape).IsValid())},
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
    mesh(shape, tol, quality, progress());
    checkCancelled();
    Json positions = Json::array(), normals = Json::array(),
         indices = Json::array(), faces = Json::array(), edges = Json::array(),
         snaps = Json::array();
    int ohneNetz = 0;
    for (int i = 1; i <= e.faces.Extent(); ++i) {
      // ModifiedShape can return the orientation stored in the copy's map
      // rather than this face's occurrence in the solid (notably reversed cut
      // walls).
      auto face = TopoDS::Face(
          copy.ModifiedShape(e.faces(i)).Oriented(e.faces(i).Orientation()));
      TopLoc_Location loc;
      auto tri = BRep_Tool::Triangulation(face, loc);
      size_t start = indices.size();
      if (tri.IsNull()) {
        auto fixed = repairedFace(face, tol, quality);
        if (!fixed.IsNull()) {
          face = fixed;
          tri = BRep_Tool::Triangulation(face, loc);
        }
      }
      if (tri.IsNull()) {
        // Auch repariert kein Netz: überspringen wie der WASM-Kern (kein
        // Eintrag in `flaechen`), statt den ganzen Körper abzulehnen.
        ++ohneNetz;
        continue;
      }
      {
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
