#include "fwkern/kernel.hpp"
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRep_TEdge.hxx>
#include <BRep_Tool.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCone.hxx>
#include <BRepPrimAPI_MakeTorus.hxx>
#include <IGESControl_Writer.hxx>
#include <TopoDS.hxx>
#include <gp_Ax2.hxx>
#include <gp_Elips.hxx>
#include <algorithm>
#include <cmath>
#include <iostream>
#include <limits>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>

using fw::Id;
using fw::Json;
namespace {
void require(bool condition, const std::string &message) {
  if (!condition)
    throw std::runtime_error(message);
}
void close(double actual, double expected, const std::string &message,
           double tolerance = 1e-6) {
  require(std::isfinite(actual) && std::abs(actual - expected) <= tolerance,
          message + ": " + std::to_string(actual) +
              " != " + std::to_string(expected));
}
void closePoint(const Json &actual, const gp_Pnt &expected,
                const std::string &message) {
  close(actual.at(0), expected.X(), message + " X");
  close(actual.at(1), expected.Y(), message + " Y");
  close(actual.at(2), expected.Z(), message + " Z");
}
template <class F> void errorCode(F action, const std::string &expected) {
  try {
    action();
  } catch (const fw::Error &e) {
    require(e.code == expected, "Falscher Fehlercode: " + e.code);
    require(std::string(e.what()).size() > 0, "Fehlertext fehlt");
    return;
  }
  throw std::runtime_error("Erwarteter Fehler fehlt: " + expected);
}
Id tagAt(const Json &info, const std::string &table, size_t axis,
         double value) {
  for (const auto &item : info.at(table))
    if (std::abs(item.at("mitte").at(axis).get<double>() - value) < 1e-7)
      return item.at("tag");
  throw std::runtime_error("Gesuchter Topologietag fehlt");
}
std::set<Id> allTags(const Json &info) {
  std::set<Id> result;
  for (const auto &table : {"flaechen", "kanten"})
    for (const auto &item : info.at(table))
      result.insert(item.at("tag").get<Id>());
  return result;
}
void uniqueTags(const Json &info) {
  require(allTags(info).size() ==
              info.at("flaechen").size() + info.at("kanten").size(),
          "Unterschiedliche Unterelemente teilen einen Tag");
}
void sourceKeys(const Json &history, const std::set<Id> &expected) {
  std::set<Id> actual;
  for (const auto &pair : history.at("abbildung")) {
    require(actual.insert(pair[0].get<Id>()).second,
            "Historien-Schlüssel doppelt");
  }
  require(actual == expected, "Historie enthält nicht genau die Eingabetags");
  for (const auto &pair : history.at("erzeugtAus"))
    for (const auto &source : pair[1])
      require(expected.count(source.get<Id>()) > 0,
              "erzeugtAus enthält einen internen Zwischentag");
}
void preserves(const Json &history, Id tag) {
  for (const auto &pair : history.at("abbildung"))
    if (pair[0].get<Id>() == tag) {
      require(pair[1] == Json::array({tag}),
              "Unbeteiligter Tag wurde nicht erhalten");
      return;
    }
  throw std::runtime_error("Tag fehlt in der Historie");
}
class StopAfterAllocation : public Message_ProgressIndicator {
  fw::Kernel &kernel;
  fw::Id first;
public:
  int breaks = 0;
  explicit StopAfterAllocation(fw::Kernel &k) : kernel(k), first(k.checkpoint()) {}
  Standard_Boolean UserBreak() override {
    if (kernel.checkpoint() <= first) return false;
    ++breaks;
    return true;
  }
  void Show(const Message_ProgressScope &, Standard_Boolean) override {}
};
} // namespace

int main() {
  try {
    fw::Kernel kern;
    std::set<std::string> exercised;
    auto ask = [&](const std::string &art, const Json &data) -> Json {
      exercised.insert(art);
      return kern.request(art, data);
    };
    auto info = [&](Id h) { return ask("info", {{"handle", h}}); };
    auto box = [&](Json corner, Json size) -> Id {
      return ask("primitiv",
                 {{"def",
                   {{"art", "quader"}, {"ecke", corner}, {"groesse", size}}}})
          .at("koerper");
    };
    auto curve = [&](Json def) -> Id {
      return ask("kurve", {{"def", def}}).at("kurve");
    };
    Json status = ask("status", Json::object());
    require(status.at("kern") == "nativ" && status.at("protokoll") == 2 &&
                status.at("handles") == 0,
            "Statusvertrag verletzt");
    Id original = box({0, 0, 0}, {10, 20, 30});
    Json boxInfo = info(original);
    close(boxInfo.at("volumen"), 6000, "Quadervolumen");
    require(boxInfo.at("gueltig") == true && boxInfo.at("koerper") == 1,
            "Quader ungültig");
    require(boxInfo.at("flaechen").size() == 6 &&
                boxInfo.at("kanten").size() == 12,
            "Quadertopologie");
    Id untouched = tagAt(boxInfo, "flaechen", 0, 0);
    Id cylinder = ask("primitiv", {{"def",
                                    {{"art", "zylinder"},
                                     {"basis", {0, 0, 0}},
                                     {"achse", {0, 0, 1}},
                                     {"radius", 2},
                                     {"hoehe", 10}}}})
                      .at("koerper");
    close(info(cylinder).at("volumen"), 40 * std::acos(-1.), "Zylindervolumen");
    Id sphere =
        ask("primitiv",
            {{"def", {{"art", "kugel"}, {"mitte", {0, 0, 0}}, {"radius", 3}}}})
            .at("koerper");
    close(info(sphere).at("volumen"), 36 * std::acos(-1.), "Kugelvolumen");

    const Json plane = {{"ursprung", {0, 0, 0}},
                        {"normale", {0, 0, 1}},
                        {"xRichtung", {1, 0, 0}}};
    Json lines = Json::array();
    const Json points = {{0, 0, 0}, {10, 0, 0}, {10, 20, 0}, {0, 20, 0}};
    for (size_t i = 0; i < 4; ++i)
      lines.push_back(curve(
          {{"art", "linie"}, {"a", points[i]}, {"b", points[(i + 1) % 4]}}));
    Json rect =
        ask("regionen", {{"ebene", plane}, {"kurven", lines}}).at("regionen");
    require(rect.size() == 1, "Vier Rechtecklinien müssen eine Region bilden");
    Id profile = rect[0];
    close(info(profile).at("flaeche"), 200, "Rechteckfläche");
    Json extruded = ask("hochziehen", {{"profil", profile}, {"hoehe", 10}});
    close(info(extruded.at("koerper")).at("volumen"), 2000,
          "Extrusionsvolumen");
    require(!extruded.at("historie").at("erzeugtAus").empty(),
            "Extrusionsmantel braucht erzeugtAus");
    Id poly = curve(
        {{"art", "polylinie"}, {"punkte", points}, {"geschlossen", true}});
    require(ask("regionen", {{"ebene", plane}, {"kurven", {poly}}})
                    .at("regionen")
                    .size() == 1,
            "Geschlossene Polylinie");
    Id circleA = curve({{"art", "kreis"},
                        {"mitte", {0, 0, 0}},
                        {"normale", {0, 0, 1}},
                        {"radius", 5}});
    Id circleB = curve({{"art", "kreis"},
                        {"mitte", {6, 0, 0}},
                        {"normale", {0, 0, 1}},
                        {"radius", 5}});
    const size_t beforeCircles = kern.size();
    auto circles =
        ask("regionen", {{"ebene", plane}, {"kurven", {circleA, circleB}}})
            .at("regionen");
    require(circles.size() == 3,
            "Zwei überlappende Kreise müssen drei Regionen bilden");
    // Kein verborgenes Handle: der Splitter-Stand wird nach den Regionen gelöscht.
    require(kern.size() == beforeCircles + circles.size(),
            "regionen darf nur die gemeldeten Regionen als Handles hinterlassen");
    std::vector<std::pair<Id, TopoDS_Shape>> regionEdges;
    bool sharedEdge = false;
    for (const auto &handle : circles) {
      const auto &entry = kern.get(handle.get<Id>());
      uniqueTags(info(handle));
      for (int i = 1; i <= entry.edges.Extent(); ++i) {
        for (const auto &prior : regionEdges) {
          bool sameShape = prior.second.IsSame(entry.edges(i));
          require((prior.first == entry.edgeTags[i - 1]) == sameShape,
                  "Regionenkanten-Tags bilden geometrische Identität nicht ab");
          sharedEdge = sharedEdge || sameShape;
        }
        regionEdges.push_back({entry.edgeTags[i - 1], entry.edges(i)});
      }
    }
    require(sharedEdge, "Kreisregionen müssen gemeinsame Kanten enthalten");
    Id arc = curve({{"art", "bogen3"},
                    {"a", {0, 0, 0}},
                    {"m", {1, 1, 0}},
                    {"b", {2, 0, 0}}});
    require(info(arc).at("kanten")[0].at("typ") == "kreis", "Dreipunktbogen");
    Id spline =
        curve({{"art", "spline"},
               {"punkte", {{0, 0, 0}, {1, 2, 0}, {3, 1, 0}, {4, 4, 0}}}});
    require(info(spline).at("kanten")[0].at("typ") == "bspline",
            "Interpolierender Spline");
    require(ask("regionen", {{"ebene", plane}, {"kurven", Json::array()}})
                .at("regionen")
                .empty(),
            "Leere Kurvenmenge");
    require(ask("regionen", {{"ebene", plane}, {"kurven", {lines[0]}}})
                .at("regionen")
                .empty(),
            "Offene Linie darf keine Region bilden");

    Id tool = box({8, 18, 0}, {4, 4, 40});
    Json cut =
        ask("boolean",
            {{"art", "abziehen"}, {"ziel", original}, {"werkzeuge", {tool}}});
    close(info(cut.at("koerper")).at("volumen"), 5880, "Boolesche Differenz");
    preserves(cut.at("historie"), untouched);
    require(tagAt(info(cut.at("koerper")), "flaechen", 0, 0) == untouched,
            "Unbeteiligte Fläche verlor ihren Tag");
    Json common =
        ask("boolean",
            {{"art", "schneiden"}, {"ziel", original}, {"werkzeuge", {tool}}});
    close(info(common.at("koerper")).at("volumen"), 120, "Boolescher Schnitt");
    Json united =
        ask("boolean",
            {{"art", "vereinen"}, {"ziel", original}, {"werkzeuge", {tool}}});
    close(info(united.at("koerper")).at("volumen"), 6520,
          "Boolesche Vereinigung");
    const size_t beforePocket = kern.size();
    Json pocket = ask("hochziehen",
                      {{"profil", profile},
                       {"hoehe", 10},
                       {"boolean", {{"art", "abziehen"}, {"ziel", original}}}});
    require(kern.size() == beforePocket + 1,
            "Hochziehen mit Boolean lässt ein Zwischenhandle zurück");
    close(info(pocket.at("koerper")).at("volumen"), 4000,
          "Extrusion mit boolescher Verknüpfung");
    preserves(pocket.at("historie"), tagAt(boxInfo, "flaechen", 2, 30));
    auto pocketSources = allTags(boxInfo);
    auto profileTags = allTags(info(profile));
    pocketSources.insert(profileTags.begin(), profileTags.end());
    sourceKeys(pocket.at("historie"), pocketSources);
    Json circleRegions =
        ask("regionen", {{"ebene", plane}, {"kurven", {circleA}}})
            .at("regionen");
    Id circularProfile = circleRegions[0];
    auto circularSources = allTags(boxInfo);
    auto circularTags = allTags(info(circularProfile));
    circularSources.insert(circularTags.begin(), circularTags.end());
    Json circularPocket = ask(
        "hochziehen", {{"profil", circularProfile},
                       {"hoehe", 40},
                       {"boolean", {{"art", "abziehen"}, {"ziel", original}}}});
    sourceKeys(circularPocket.at("historie"), circularSources);
    Id slab = box({4, -1, -1}, {2, 22, 32});
    Json divided =
        ask("boolean",
            {{"art", "abziehen"}, {"ziel", original}, {"werkzeuge", {slab}}});
    Json dividedInfo = info(divided.at("koerper"));
    close(dividedInfo.at("volumen"), 4800, "Geteilter Quader");
    require(dividedInfo.at("koerper") == 2, "Trennschnitt erzeugt zwei Körper");
    uniqueTags(dividedInfo);
    Id bottom = tagAt(boxInfo, "flaechen", 2, 0);
    bool foundSplit = false;
    for (const auto &pair : divided.at("historie").at("abbildung"))
      if (pair[0].get<Id>() == bottom) {
        auto pieces = pair[1].get<std::vector<Id>>();
        require(pieces.size() == 2 && pieces[0] != pieces[1],
                "Geteilte Fläche benötigt unterschiedliche Stücktags");
        require(std::find(pieces.begin(), pieces.end(), bottom) != pieces.end(),
                "Erstes Teilstück verlor Ursprungstag");
        foundSplit = true;
      }
    require(foundSplit, "Geteilte Fläche fehlt in Historie");

    Id selectedEdge = boxInfo.at("kanten")[0].at("tag");
    Json fillet =
        ask("rundung",
            {{"koerper", original}, {"kanten", {selectedEdge}}, {"radius", 1}});
    Json filletInfo = info(fillet.at("koerper"));
    require(filletInfo.at("gueltig") == true &&
                filletInfo.at("volumen").get<double>() < 6000,
            "Kantenrundung");
    bool originFound = false;
    for (const auto &pair : fillet.at("historie").at("erzeugtAus"))
      for (const auto &from : pair[1])
        if (from.get<Id>() == selectedEdge)
          originFound = true;
    require(originFound, "Rundungsfläche braucht Herkunftskante");
    Json chamfer =
        ask("fase",
            {{"koerper", original}, {"kanten", {selectedEdge}}, {"breite", 1}});
    require(info(chamfer.at("koerper")).at("gueltig") == true &&
                info(chamfer.at("koerper")).at("volumen").get<double>() < 6000,
            "Fase");
    const Json matrix = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7, 8, 9, 1};
    Json moved = ask("einbacken", {{"handle", original}, {"matrix", matrix}});
    Json movedInfo = info(moved.at("handle"));
    close(movedInfo.at("volumen"), 6000, "Transformiertes Volumen");
    for (size_t i = 0; i < 3; ++i)
      close(movedInfo.at("min")[i], 7 + static_cast<double>(i),
            "Transformierte Ecke");
    const auto originalTags = allTags(boxInfo);
    const auto movedTags = allTags(movedInfo);
    uniqueTags(movedInfo);
    sourceKeys(moved.at("historie"), originalTags);
    for (const auto &pair : moved.at("historie").at("abbildung")) {
      require(pair[1].size() == 1, "Einbacken muss jede Teilform abbilden");
      Id tag = pair[1][0];
      require(!originalTags.count(tag) && movedTags.count(tag),
              "Einbacken braucht frische Abstammungslinien");
    }
    close(info(original).at("volumen"), 6000,
          "Eingabekörper bleibt unverändert");
    const Id cube = box({0, 0, 0}, {10, 10, 10});
    const Id mirrored = ask("einbacken", {{"handle", cube},
        {"matrix", {-1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1}}}).at("handle");
    const Json mirrorInfo = info(mirrored);
    close(mirrorInfo.at("volumen"), 1000, "Spiegelungsvolumen");
    close(mirrorInfo.at("min")[0], -10, "Spiegelungsecke");
    require(mirrorInfo.at("gueltig") == true, "Spiegelung ist ungültig");
    uniqueTags(mirrorInfo);

    // Native-only analytic surfaces: not exposed by the WASM build.
    for (bool cone : {true, false}) {
      TopoDS_Shape shape = cone ? BRepPrimAPI_MakeCone(4, 2, 10).Shape()
                               : BRepPrimAPI_MakeTorus(8, 2).Shape();
      const Json analytic = info(kern.add(shape));
      bool found = false;
      for (const auto &face : analytic.at("flaechen")) {
        if (face.at("typ") != (cone ? "kegel" : "torus")) continue;
        found = true;
        const auto &axis = face.at("achse");
        close(axis.at("radius"), cone ? 4 : 8, "Analytischer Radius");
        close(axis.at("richtung")[2], 1, "Analytische Achse");
        if (cone)
          close(axis.at("halbwinkel"), -std::atan(.2) * 180 / std::acos(-1),
                "Kegelhalbwinkel in Grad");
        else close(axis.at("kleinerRadius"), 2, "Torusrohr-Radius");
      }
      require(found, "Analytische Fläche fehlt");
    }

    // Primitiv „kegel“ (BRepPrimAPI_MakeCone): Stumpf, Spitze oben/unten,
    // schräge Achse; Halbwinkel und Achse der Kegelfläche; Vorprüfung.
    const double pi = std::acos(-1.);
    auto coneDef = [](Json basis, Json axis, double r1, double r2, double h) {
      return Json{{"def",
                   {{"art", "kegel"},
                    {"basis", basis},
                    {"achse", axis},
                    {"radius1", r1},
                    {"radius2", r2},
                    {"hoehe", h}}}};
    };
    struct ConeCase {
      Json basis, axis;
      double r1, r2, h;
      size_t faces;
    };
    for (const auto &c : std::vector<ConeCase>{
             {{0, 0, 0}, {0, 0, 1}, 3, 1.5, 2, 3},
             {{0, 0, 0}, {0, 0, 1}, 3, 0, 2, 2},
             {{0, 0, 0}, {0, 0, 1}, 0, 3, 2, 2},
             {{1, 2, 3}, {1, 1, 1}, 1.5, 3, 2, 3},
             {{0, 0, 0}, {0, 0, 1}, 3, 5e-5, 2, 2}, // winziger Radius = Spitze
             {{0, 0, 0}, {1e200, 1e200, 1e200}, 3, 1, 2, 3}}) { // riesige Achse
      const Id h = ask("primitiv", coneDef(c.basis, c.axis, c.r1, c.r2, c.h))
                       .at("koerper");
      const Json ci = info(h);
      const double r2 = c.r2 < 1e-4 ? 0 : c.r2;
      const double expected = pi * c.h / 3 * (c.r1 * c.r1 + c.r1 * r2 + r2 * r2);
      close(ci.at("volumen"), expected, "Kegelvolumen", expected * 1e-9);
      require(ci.at("gueltig") == true && ci.at("koerper") == 1,
              "Kegel ist kein gültiger Volumenkörper");
      require(ci.at("flaechen").size() == c.faces, "Kegel-Flächenzahl");
      uniqueTags(ci);
      gp_Vec axis = fw::vector(c.axis);
      axis /= std::hypot(axis.X(), axis.Y(), axis.Z()); // Normalize() liefe über
      const gp_Pnt basis = fw::point(c.basis);
      size_t conical = 0;
      for (const auto &face : ci.at("flaechen")) {
        if (face.at("typ") != "kegel")
          continue;
        ++conical;
        const auto &a = face.at("achse");
        const gp_Vec dir = fw::vector(a.at("richtung"));
        close(std::abs(dir.Dot(axis)), 1, "Kegelachse parallel");
        close(std::abs(a.at("halbwinkel").get<double>()),
              std::atan(std::abs(c.r1 - r2) / c.h) * 180 / pi,
              "Kegelhalbwinkel");
        // Radius längs der Achse: in basis r1, in basis + achse·h r2
        const gp_Pnt p = fw::point(a.at("punkt"));
        const double t = gp_Vec(p, basis).Dot(dir),
                     slope = std::tan(a.at("halbwinkel").get<double>() * pi / 180);
        close(a.at("radius").get<double>() + t * slope, c.r1, "Radius in basis");
        close(a.at("radius").get<double>() + (t + c.h * dir.Dot(axis)) * slope, r2,
              "Radius am Ende");
      }
      require(conical == 1, "Genau eine Kegelfläche erwartet");
    }
    for (const auto &bad : std::vector<Json>{
             coneDef({0, 0, 0}, {0, 0, 1}, -1, 1, 2),     // negativer Radius
             coneDef({0, 0, 0}, {0, 0, 1}, 1, -1, 2),
             coneDef({0, 0, 0}, {0, 0, 1}, 0, 0, 2),      // beide 0
             coneDef({0, 0, 0}, {0, 0, 1}, 5e-5, 0, 2),   // beide winzig
             coneDef({0, 0, 0}, {0, 0, 1}, 2, 2, 2),      // Zylinder
             coneDef({0, 0, 0}, {0, 0, 1}, 3, 3.0001, 2), // fast Zylinder
             coneDef({0, 0, 0}, {0, 0, 1}, 3, 1, 0),      // Höhe 0
             coneDef({0, 0, 0}, {0, 0, 1}, 3, 1, -2),
             coneDef({0, 0, 0}, {0, 0, 0}, 3, 1, 2),      // Achse 0
             coneDef({0, 0, 0}, {0, 0, 1}, 3, 1, 5e-5),   // Höhe winzig
             coneDef({0, 0, 0}, {0, 0, 1}, 1000, 0, 0.5)}) { // Scheibe
      const size_t count = kern.size();
      errorCode([&] { ask("primitiv", bad); }, "ungueltige_eingabe");
      require(kern.size() == count, "Abgelehnter Kegel legt ein Handle an");
    }
    {
      Json missing = coneDef({0, 0, 0}, {0, 0, 1}, 3, 1, 2);
      missing["def"].erase("radius2");
      errorCode([&] { ask("primitiv", missing); }, "ungueltige_eingabe");
    }
    // Senkung: Platte − Durchgang − 90°-Kegel in einem Boolean; die
    // Kegelfläche lebt mit ihrem Tag im Ergebnis weiter.
    {
      const double rs = 1.7, rk = 3.46, d = rk - rs, over = 0.5;
      const Id plate = box({-10, -10, 0}, {20, 20, 10});
      const Id shaft = ask("primitiv", {{"def",
                                         {{"art", "zylinder"},
                                          {"basis", {0, 0, -1}},
                                          {"achse", {0, 0, 1}},
                                          {"radius", rs},
                                          {"hoehe", 12}}}})
                           .at("koerper");
      const Id sink = ask("primitiv", coneDef({0, 0, 10 - d}, {0, 0, 1}, rs,
                                              rk + over, d + over))
                          .at("koerper");
      Id coneTag = 0;
      const Json sinkInfo = info(sink); // Range-for verlängert nur das äußerste Temporärobjekt
      for (const auto &face : sinkInfo.at("flaechen"))
        if (face.at("typ") == "kegel")
          coneTag = face.at("tag");
      Json sunk = ask("boolean", {{"art", "abziehen"},
                                  {"ziel", plate},
                                  {"werkzeuge", {shaft, sink}}});
      const Json si = info(sunk.at("koerper"));
      const double expected = 4000 - pi * rs * rs * 10 -
                              (pi * d / 3 * (rs * rs + rs * rk + rk * rk) -
                               pi * rs * rs * d);
      close(si.at("volumen"), expected, "Senkungsvolumen", expected * 1e-6);
      require(si.at("gueltig") == true && si.at("koerper") == 1,
              "Senkung ungültig");
      uniqueTags(si);
      std::set<Id> resultTags;
      for (const auto &face : si.at("flaechen"))
        if (face.at("typ") == "kegel")
          resultTags.insert(face.at("tag").get<Id>());
      bool mapped = false;
      for (const auto &pair : sunk.at("historie").at("abbildung"))
        if (pair[0].get<Id>() == coneTag)
          for (const auto &t : pair[1])
            mapped = mapped || resultTags.count(t.get<Id>()) > 0;
      require(resultTags.size() == 1 && mapped,
              "Kegelfläche der Senkung hat ihren Tag verloren");
    }

    // Fuzzy muss eine 1e-6-Wand entfernen, eine 2e-5-Wand aber erhalten.
    for (double wall : {1e-6, 2e-5}) {
      const Id target = box({0, 0, 0}, {2, 10, 10});
      const Id cutter = box({-1, 3, 3}, {3 - wall, 4, 4});
      const Json result = ask("boolean", {{"art", "abziehen"}, {"ziel", target},
                                          {"werkzeuge", {cutter}}});
      const Json ci = info(result.at("koerper"));
      require(ci.at("flaechen").size() == (wall < 1e-5 ? 10 : 11),
              "Fuzzy entfernt die falsche Wand");
      require(ci.at("gueltig") == true && ci.at("koerper") == 1,
              "Fuzzy-Differenz ungültig");
    }

    // Drehen: Draht, Splitter-Region und direkt angelegte Fläche teilen jeweils
    // ihre Profilkanten mit den analytisch zugeordneten Ergebnisflächen.
    const Json xzPlane = {{"ursprung", {0, 0, 0}}, {"normale", {0, 1, 0}},
                          {"xRichtung", {1, 0, 0}}};
    const Json zAxis = {{"punkt", {0, 0, 0}}, {"richtung", {0, 0, 1}}};
    auto rectangleXZ = [&](double left, double right) {
      return curve({{"art", "polylinie"}, {"geschlossen", true},
                    {"punkte", {{left, 0, 0}, {right, 0, 0},
                                {right, 0, 10}, {left, 0, 10}}}});
    };
    const Id turnWire = rectangleXZ(5, 10);
    const Json turnRegions = ask("regionen", {{"ebene", xzPlane},
                                              {"kurven", {turnWire}}}).at("regionen");
    require(turnRegions.size() == 1, "XZ-Rechteck braucht eine Region");
    const Id turnRegion = turnRegions[0];
    BRepBuilderAPI_MakeFace directFace(TopoDS::Wire(kern.get(turnWire).shape), true);
    require(directFace.IsDone(), "Direkte Profilfläche fehlt");
    const Id turnFace = kern.add(directFace.Face(), {{turnWire, nullptr}});
    auto rotate = [&](Id profile, Json extra = Json::object()) {
      extra["profil"] = profile;
      extra["achse"] = zAxis;
      const size_t count = kern.size();
      Json result = ask("drehen", extra);
      require(kern.size() == count + 1, "Drehen erzeugt Zwischenhandles");
      return result;
    };
    auto solidInfo = [&](const Json &result, double volume, size_t faces) {
      const Json ri = info(result.at("koerper"));
      close(ri.at("volumen"), volume, "Drehvolumen",
            std::max(1e-6, volume * 1e-9));
      require(ri.at("gueltig") == true && ri.at("koerper") == 1,
              "Drehen braucht einen gültigen Körper");
      require(ri.at("flaechen").size() == faces, "Drehflächenzahl");
      uniqueTags(ri);
      return ri;
    };
    for (Id p : {turnWire, turnRegion, turnFace}) {
      const Json result = rotate(p);
      const Json ri = solidInfo(result, 750 * pi, 4);
      const Json source = info(p);
      sourceKeys(result.at("historie"), allTags(source));
      size_t cylinders = 0, planes = 0;
      for (const auto &face : ri.at("flaechen")) {
        cylinders += face.at("typ") == "zylinder";
        planes += face.at("typ") == "eben";
      }
      require(cylinders == 2 && planes == 2, "Ringzylinder-Flächentypen");
      std::set<Id> generatedFaces;
      for (const auto &edge : source.at("kanten")) {
        size_t matches = 0;
        for (const auto &pair : result.at("historie").at("erzeugtAus")) {
          if (std::find(pair[1].begin(), pair[1].end(), edge.at("tag")) == pair[1].end())
            continue;
          for (const auto &face : ri.at("flaechen")) {
            if (face.at("tag") != pair[0])
              continue;
            ++matches;
            require(pair[1] == Json::array({edge.at("tag")}),
                    "Drehfläche hat mehr als eine Herkunftskante");
            require(generatedFaces.insert(pair[0].get<Id>()).second,
                    "Zwei Profilkanten beanspruchen dieselbe Drehfläche");
            const double x1 = edge.at("a")[0], x2 = edge.at("b")[0];
            if (std::abs(x1 - x2) < 1e-7) {
              require(face.at("typ") == "zylinder", "Axialkante erzeugt keinen Zylinder");
              close(face.at("achse").at("radius"), x1, "Herkunft des Zylinderradius");
            } else {
              require(face.at("typ") == "eben", "Radialkante erzeugt keine Ebene");
              close(face.at("mitte")[2], edge.at("mitte")[2],
                    "Herkunft der ebenen Drehfläche");
            }
          }
        }
        require(matches == 1, "Profilkante fehlt in genau einer Flächenherkunft");
      }
      require(generatedFaces.size() == 4, "Nicht alle Drehflächen haben eine Herkunft");
    }
    const Json faceSource = info(turnRegion);
    const Id profileFaceTag = faceSource.at("flaechen")[0].at("tag");
    for (double start : {0., 45.}) {
      const Json result = rotate(turnRegion, {{"winkel", 90}, {"start", start}});
      const Json ri = solidInfo(result, 187.5 * pi, 6);
      sourceKeys(result.at("historie"), allTags(faceSource));
      preserves(result.at("historie"), profileFaceTag);
      const double a = start * pi / 180, b = (start + 90) * pi / 180;
      bool foundStart = false, foundEnd = false;
      for (const auto &face : ri.at("flaechen")) {
        if (face.at("tag") == profileFaceTag) {
          foundStart = true;
          closePoint(face.at("mitte"), {7.5 * std::cos(a), 7.5 * std::sin(a), 5},
                     "Startfläche");
          closePoint(face.at("ebene").at("normale"), {std::sin(a), -std::cos(a), 0},
                     "Startnormale");
        } else if (face.at("typ") == "eben" &&
                   std::abs(face.at("mitte")[2].get<double>() - 5) < 1e-7) {
          foundEnd = true;
          closePoint(face.at("mitte"), {7.5 * std::cos(b), 7.5 * std::sin(b), 5},
                     "Endfläche");
        }
      }
      require(foundStart && foundEnd, "Teilumlauf verliert Start- oder Endfläche");
      // Die mitgedrehten Profilkanten müssen dieselbe Geometrie zu den Tags liefern.
      const Json sourceEdges = faceSource.at("kanten");
      for (const auto &edge : sourceEdges) {
        size_t matches = 0;
        for (const auto &after : ri.at("kanten")) {
          if (after.at("tag") != edge.at("tag"))
            continue;
          ++matches;
          const double x = edge.at("mitte")[0], z = edge.at("mitte")[2];
          closePoint(after.at("mitte"), {x * std::cos(a), x * std::sin(a), z},
                     "Bewegte Profilkante behält ihren Tag");
        }
        require(matches == 1, "Bewegte Profilkante verliert ihren Tag");
      }
    }
    // Das Profil ist ein veröffentlichtes Shape und bleibt unverändert: MakeRevol
    // ohne Kopie hängte an jede gemeinsame Kante neue PCurves (je Teilumlauf 2).
    {
      auto curveCounts = [&](Id h) {
        std::vector<int> counts;
        const auto &edges = kern.get(h).edges;
        for (int i = 1; i <= edges.Extent(); ++i)
          counts.push_back(Handle(BRep_TEdge)::DownCast(edges(i).TShape())->Curves().Extent());
        return counts;
      };
      const auto wireBefore = curveCounts(turnWire), regionBefore = curveCounts(turnRegion);
      for (int i = 0; i < 20; ++i) {
        const size_t count = kern.size();
        ask("drehen", {{"profil", i % 2 ? turnWire : turnRegion},
                       {"achse", zAxis},
                       {"winkel", i % 4 < 2 ? 90 : 360},
                       {"start", 10 * i}});
        require(kern.size() == count + 1, "Drehen erzeugt Zwischenhandles");
      }
      require(curveCounts(turnWire) == wireBefore &&
                  curveCounts(turnRegion) == regionBefore,
              "Drehen verändert die Kanten des Profils");
    }
    solidInfo(rotate(turnWire, {{"start", -90}}), 750 * pi, 4);
    solidInfo(rotate(turnWire, {{"start", 720}}), 750 * pi, 4);
    solidInfo(rotate(turnWire, {{"winkel", 360 + 5e-10}}), 750 * pi, 4);
    solidInfo(rotate(rectangleXZ(0, 10)), 1000 * pi, 3);
    solidInfo(rotate(rectangleXZ(-10, -5)), 750 * pi, 4);
    const Id torusProfile = curve({{"art", "kreis"}, {"mitte", {20, 0, 0}},
                                   {"normale", {0, 1, 0}}, {"radius", 3}});
    const Json torus = rotate(torusProfile);
    const Json torusInfo = solidInfo(torus, 2 * pi * pi * 20 * 9, 1);
    require(torusInfo.at("flaechen")[0].at("typ") == "torus", "Drehkreis erzeugt keinen Torus");
    const Id crossing = rectangleXZ(-2, 8);
    const Id open = curve({{"art", "polylinie"}, {"geschlossen", false},
                           {"punkte", {{5, 0, 0}, {10, 0, 0}, {10, 0, 10}}}});
    auto invalidTurn = [&](Json data, const std::string &code = "ungueltige_eingabe") {
      const size_t count = kern.size();
      errorCode([&] { ask("drehen", data); }, code);
      require(kern.size() == count, "Abgelehntes Drehen verändert Handle-Zahl");
    };
    for (Id p : {crossing, open, original})
      invalidTurn({{"profil", p}, {"achse", zAxis}});
    invalidTurn({{"profil", turnWire},
                 {"achse", {{"punkt", {0, 0, 0}}, {"richtung", {0, 1, 0}}}}});
    invalidTurn({{"profil", turnWire},
                 {"achse", {{"punkt", {0, 1, 0}}, {"richtung", {0, 0, 1}}}}});
    invalidTurn({{"profil", turnWire},
                 {"achse", {{"punkt", {0, 0, 0}}, {"richtung", {0, 0, 0}}}}});
    for (const Json &angle : {Json(0), Json(-90), Json(400), Json("NaN"),
                              Json(std::numeric_limits<double>::infinity())})
      invalidTurn({{"profil", turnWire}, {"achse", zAxis}, {"winkel", angle}});
    invalidTurn({{"profil", turnWire}, {"achse", zAxis}, {"start", "NaN"}});
    invalidTurn({{"profil", 4294967295u}, {"achse", zAxis}}, "nicht_gefunden");
    // Reihenfolge: Winkelprüfung vor Achse vor Handle-Auflösung.
    invalidTurn({{"profil", 4294967295u}, {"achse", zAxis}, {"winkel", 0}});
    invalidTurn({{"profil", 4294967295u},
                 {"achse", {{"punkt", {0, 0, 0}}, {"richtung", {0, 0, 0}}}}});
    const Id nonPlanar = curve({{"art", "polylinie"}, {"geschlossen", true},
                                {"punkte", {{5, 0, 0}, {10, 0, 0},
                                            {10, 1, 10}, {5, 0, 10}}}});
    invalidTurn({{"profil", nonPlanar}, {"achse", zAxis}});
    // Eine Kreisscheibe schneidet die Achse knapp zwischen den üblichen
    // Stützstellen; ihre Kreisextrema müssen dennoch exakt geprüft werden.
    const Id nearCrossing = curve({{"art", "kreis"}, {"mitte", {2.99999, 0, 0}},
                                   {"normale", {0, 1, 0}}, {"radius", 3}});
    const double tilt = .013;
    invalidTurn({{"profil", nearCrossing},
                 {"achse", {{"punkt", {0, 0, 0}},
                             {"richtung", {std::sin(tilt), 0, std::cos(tilt)}}}}});
    // Gutachten W0-2 (je Fund ein Regressionstest, dieselben Fälle wie vertrag-test.ts):
    // 1. Eine Schleife lieferte geometrie_fehlgeschlagen bzw. bei 360° einen „gültigen“ Körper mit Volumen 0.
    const Id loop = curve({{"art", "polylinie"}, {"geschlossen", true},
                        {"punkte", {{5, 0, 0}, {10, 0, 10}, {5, 0, 10}, {10, 0, 0}}}});
    for (double angle : {90., 360.})
      invalidTurn({{"profil", loop}, {"achse", zAxis}, {"winkel", angle}});
    // Zweitmeinung: Ecken mit Rundungsrauschen (8,399999999999999 gegen 8,4) sind keine Schnitte. Pappus, 90°.
    {
      const Id triangle = curve({{"art", "polylinie"}, {"geschlossen", true},
                                 {"punkte", {{7.9, 0, 7.6}, {13.4, 0, 5.4}, {8.4, 0, 20.8}}}});
      const double expected = pi * 36.85 * 9.9 / 2;
      const Json ti = info(rotate(triangle, {{"winkel", 90}}).at("koerper"));
      close(ti.at("volumen"), expected, "Dreieck 90°", expected * 1e-6);
    }
    // 2. Bis 1e-7 liegt das Profil auf der Achse; −5e-7 schneidet (vorher geometrie_fehlgeschlagen), +5e-7 ist eine
    //    Haarbohrung mit eigener Zylinderfläche.
    invalidTurn({{"profil", rectangleXZ(-5e-7, 10)}, {"achse", zAxis}});
    solidInfo(rotate(rectangleXZ(5e-8, 10)), 1000 * pi, 3);
    solidInfo(rotate(rectangleXZ(5e-7, 10)), 1000 * pi, 4);
    // 3. Ellipsen wurden nur abgetastet: 1e-5 über der Achse blieb unerkannt. Mitte x, Halbachsen 5 (z) und 3 (x).
    auto ellipseXZ = [&](double x) {
      return kern.add(BRepBuilderAPI_MakeEdge(gp_Elips(gp_Ax2(gp_Pnt(x, 0, 0), gp_Dir(0, 1, 0), gp_Dir(0, 0, 1)), 5, 3)).Edge());
    };
    invalidTurn({{"profil", ellipseXZ(3 - 1e-5)}, {"achse", zAxis}});
    {
      const double expected = 30 * pi * pi * 3.001; // Pappus: 2π·(π·5·3)·x̄
      const Json ei = info(rotate(ellipseXZ(3 + 1e-3)).at("koerper"));
      close(ei.at("volumen"), expected, "Ellipse neben der Achse", expected * 1e-6);
      require(ei.at("gueltig") == true && ei.at("koerper") == 1, "Ellipsen-Drehkörper ungültig");
    }
    // 4. Ringe des vollen Umlaufs werden geometrisch zugeordnet (Ebene + radialer Bereich): die Kerbe hat zwei Ringe
    //    bei z = 0, nur der Radius unterscheidet sie.
    {
      const Id notch = curve({{"art", "polylinie"}, {"geschlossen", true},
                           {"punkte", {{5, 0, 0}, {10, 0, 0}, {10, 0, 5}, {12, 0, 5},
                                       {12, 0, 0}, {15, 0, 0}, {15, 0, 10}, {5, 0, 10}}}});
      const Json result = rotate(notch);
      const Json ri = solidInfo(result, 1780 * pi, 8);
      const Json notchSource = info(notch); // nicht info(notch).at(…) im Kopf der Schleife: Temporäres endet zu früh
      for (const auto &edge : notchSource.at("kanten")) {
        const double x1 = edge.at("a")[0], x2 = edge.at("b")[0], z1 = edge.at("a")[2], z2 = edge.at("b")[2];
        if (z1 != z2)
          continue;
        const double inner = std::min(x1, x2), outer = std::max(x1, x2);
        size_t matches = 0;
        for (const auto &pair : result.at("historie").at("erzeugtAus"))
          if (std::find(pair[1].begin(), pair[1].end(), edge.at("tag")) != pair[1].end())
            for (const auto &face : ri.at("flaechen"))
              if (face.at("tag") == pair[0]) {
                ++matches;
                require(face.at("typ") == "eben", "Radiale Kerbenkante erzeugt keine Ebene");
                close(face.at("flaeche"), pi * (outer * outer - inner * inner), "Ring der Kerbe");
                close(face.at("mitte")[2], z1, "Höhe des Kerbenrings");
              }
        require(matches == 1, "Radiale Kerbenkante ohne genau einen Ring");
      }
    }

    // Handles und Tags sind ganze Zahlen: 1,5 oder 2³² + h dürfen kein fremdes
    // Shape treffen (get<Id>() schnitt früher ab) – wie im WASM-Kern unbekannt.
    for (const Json &bad : {Json(turnWire + 0.5), Json(double(turnWire) + 4294967296.0)}) {
      invalidTurn({{"profil", bad}, {"achse", zAxis}}, "nicht_gefunden");
      errorCode([&] { ask("info", {{"handle", bad}}); }, "nicht_gefunden");
      errorCode([&] { ask("schreiben", {{"handle", bad}}); }, "nicht_gefunden");
      errorCode([&] { ask("messen", {{"a", {{"handle", bad}}}, {"b", {{"punkt", {0, 0, 0}}}}}); },
                "nicht_gefunden");
      errorCode([&] {
        ask("boolean", {{"art", "vereinen"}, {"ziel", original}, {"werkzeuge", {bad}}});
      }, "nicht_gefunden");
    }
    {
      const Json edges = info(original).at("kanten");
      const double tag = edges[0].at("tag").get<double>();
      errorCode([&] { ask("rundung", {{"koerper", original}, {"kanten", {tag + 0.5}}, {"radius", 0.5}}); },
                "nicht_gefunden");
    }

    // Freigabe ist idempotent, zählt Duplikate einmal und validiert atomar.
    const Id releaseA = box({0, 0, 0}, {1, 1, 1});
    const Id releaseB = box({0, 0, 0}, {1, 1, 1});
    for (const Json &bad : std::vector<Json>{
             Json::array({releaseA, 1.5}), Json::array({releaseA, -1}),
             Json::array({releaseA, 0}), Json("x"), Json::object(),
             Json::array({releaseA, 4294967296.0}),
             Json::array({releaseA, std::numeric_limits<double>::quiet_NaN()}),
             Json::array({releaseA, "1"})}) {
      const size_t count = kern.size();
      errorCode([&] { ask("freigeben", {{"handles", bad}}); }, "ungueltige_eingabe");
      require(kern.size() == count, "Ungültige Freigabe ist nicht atomar");
      close(info(releaseA).at("volumen"), 1, "Atomare Freigabe erhält gültiges Handle");
    }
    errorCode([&] { ask("freigeben", Json::object()); }, "ungueltige_eingabe");
    const size_t beforeRelease = kern.size();
    const Json released = ask("freigeben", {{"handles", {double(releaseA),
                                                        double(releaseB), double(releaseA),
                                                        4294967295.0}}});
    require(released.at("freigegeben") == 2 &&
                released.at("verbleibend") == beforeRelease - 2 &&
                kern.size() == beforeRelease - 2,
            "Freigabe zählt unbekannte oder doppelte Handles");
    for (Id h : {releaseA, releaseB})
      errorCode([&] { info(h); }, "nicht_gefunden");
    for (const Json &handles : {Json::array({releaseA, releaseB}),
                                Json::array({4294967295.0}), Json::array()}) {
      const Json again = ask("freigeben", {{"handles", handles}});
      require(again.at("freigegeben") == 0 &&
                  again.at("verbleibend") == beforeRelease - 2,
              "Wiederholte oder leere Freigabe ist nicht idempotent");
    }

    // Cancel a compound request only after the prism has allocated its handle.
    // The following Boolean must see UserBreak and rollback that intermediate.
    const size_t countBeforeAbort = kern.size();
    Handle(StopAfterAllocation) stop = new StopAfterAllocation(kern);
    errorCode([&] { kern.request("hochziehen", {{"profil", profile}, {"hoehe", 10},
        {"boolean", {{"art", "vereinen"}, {"ziel", original}}}}, stop); }, "abgebrochen");
    require(stop->breaks > 0 && kern.size() == countBeforeAbort,
            "Abbruch verliert Zwischenhandles oder erreicht UserBreak nicht");
    Json disjointMoved =
        ask("einbacken",
            {{"handle", original},
             {"matrix", {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 30, 0, 0, 1}}});
    Json relatedUnion =
        ask("boolean", {{"art", "vereinen"},
                        {"ziel", original},
                        {"werkzeuge", {disjointMoved.at("handle")}}});
    Json relatedInfo = info(relatedUnion.at("koerper"));
    close(relatedInfo.at("volumen"), 12000, "Vereinigung verwandter Instanzen");
    require(relatedInfo.at("koerper") == 2,
            "Getrennte Instanzen bleiben getrennte Körper");
    uniqueTags(relatedInfo);

    TopLoc_Location location;
    require(BRep_Tool::Triangulation(TopoDS::Face(kern.get(original).faces(1)),
                                     location)
                .IsNull(),
            "Quader vor Tessellierung vernetzt");
    double previous = 1e9;
    for (const std::string quality : {"vorschau", "anzeige", "export"}) {
      Json mesh =
          ask("tessellieren", {{"handle", original}, {"qualitaet", quality}});
      require(mesh.at("positionen").size() > 0 &&
                  mesh.at("normalen").size() == mesh.at("positionen").size(),
              "Netzattribute");
      require(mesh.at("indizes").size() % 3 == 0 &&
                  mesh.at("flaechen").size() == 6 &&
                  mesh.at("kanten").size() == 12,
              "Netztopologie");
      size_t offset = 0;
      for (const auto &range : mesh.at("flaechen")) {
        require(range.at("start").get<size_t>() == offset,
                "Flächenbereiche lückenlos");
        offset += range.at("anzahl").get<size_t>();
      }
      require(offset == mesh.at("indizes").size(),
              "Flächenbereiche vollständig");
      for (const auto &index : mesh.at("indizes"))
        require(index.get<size_t>() < mesh.at("positionen").size() / 3,
                "Netzindex im Bereich");
      require(mesh.at("fangpunkte").size() >= 20,
              "Ecken und Kantenmitten fehlen");
      double tol = mesh.at("toleranz");
      require(tol >= 1e-5 && tol <= 100 && tol <= previous,
              "Netzqualitätsstaffelung");
      previous = tol;
    }
    require(BRep_Tool::Triangulation(TopoDS::Face(kern.get(original).faces(1)),
                                     location)
                .IsNull(),
            "Tessellierung hat Eingabeshape verändert");
    Json distance = ask("messen", {{"a", {{"handle", original}}},
                                   {"b", {{"punkt", {20, 10, 10}}}}});
    close(distance.at("abstand"), 10, "Punkt-Körper-Abstand");
    close(ask("messen",
              {{"a", {{"punkt", {0, 0, 0}}}}, {"b", {{"punkt", {3, 4, 0}}}}})
              .at("abstand"),
          5, "Punktabstand");
    close(ask("messen", {{"a", {{"handle", original}, {"tag", untouched}}},
                         {"b", {{"punkt", {-5, 10, 10}}}}})
              .at("abstand"),
          5, "Abstand zu Flächentag");

    Json binary = ask("schreiben", {{"handle", original}});
    require(binary.at("format") == "brep-bin" && !binary.at("daten").empty(),
            "Binärformat");
    Id restored = ask("lesen", {{"format", binary.at("format")},
                                {"daten", binary.at("daten")}})
                      .at("handle");
    close(info(restored).at("volumen"), 6000, "Binär-Roundtrip");
    // Indexed-map tags retain their geometric identity in both BRep formats.
    Id meshed = kern.add(fw::meshCopy(kern.get(fillet.at("koerper")).shape,
                                     "anzeige"));
    const auto &source = kern.get(meshed);
    for (const std::string format : {"brep-text", "brep-bin"}) {
      Json saved = ask("schreiben", {{"handle", meshed}, {"format", format}});
      require(saved.at("format") == format &&
                  saved.at("flaechenTags") == Json(source.faceTags) &&
                  saved.at("kantenTags") == Json(source.edgeTags),
              "Schreiben verliert IndexedMap-Tags");
      fw::Kernel opened;
      Id loaded = opened.request("lesen", saved).at("handle");
      const auto &target = opened.get(loaded);
      require(source.faceTags == target.faceTags &&
                  source.edgeTags == target.edgeTags,
              "Lesen verliert Tags");
      for (const auto *kind : {"flaechen", "kanten"}) {
        Json prior = info(meshed).at(kind);
        Json after = opened.request("info", {{"handle", loaded}}).at(kind);
        require(prior.size() == after.size(), "Topologie nach Roundtrip");
        for (size_t i = 0; i < prior.size(); ++i) {
          require(prior[i].at("tag") == after[i].at("tag"), "Tagreihenfolge");
          for (size_t axis = 0; axis < 3; ++axis)
            close(prior[i].at("mitte")[axis], after[i].at("mitte")[axis],
                  "Tag sitzt auf anderer Geometrie");
        }
      }
      for (int i = 1; i <= target.faces.Extent(); ++i)
        require(BRep_Tool::Triangulation(TopoDS::Face(target.faces(i)), location)
                    .IsNull(),
                "BRep enthält Triangulation");
      Json freshData = {{"format", format}, {"daten", saved.at("daten")}};
      Id fresh = opened.request("lesen", freshData).at("handle");
      for (Id t : opened.get(fresh).faceTags)
        require(t > *std::max_element(source.faceTags.begin(), source.faceTags.end()),
                "Frischer Tag kollidiert nach Projektladen");

      auto invalid = [&](Json data) {
        const size_t count = opened.size();
        errorCode([&] { opened.request("lesen", data); }, "ungueltige_eingabe");
        require(opened.size() == count, "Fehlerhaftes Lesen legt Handle an");
      };
      Json bad = saved;
      bad["flaechenTags"].erase(0);
      invalid(bad);
      bad = saved;
      bad["kantenTags"].push_back(123);
      invalid(bad);
      for (Json value : {Json(0), Json(-1), Json(1.5), Json("1"), Json(4294967296.0)}) {
        bad = saved;
        bad["kantenTags"][0] = value;
        invalid(bad);
      }
      bad = saved;
      bad["kantenTags"][0] = bad["flaechenTags"][0];
      invalid(bad);
      // Independently optional arrays; missing tags must exceed all supplied tags.
      freshData["kantenTags"] = saved.at("kantenTags");
      for (auto &tag : freshData["kantenTags"])
        tag = tag.get<Id>() + 100000;
      Id partial = opened.request("lesen", freshData).at("handle");
      require(Json(opened.get(partial).edgeTags) == freshData["kantenTags"],
              "Optionale Kantentags nicht übernommen");
      for (Id tag : opened.get(partial).faceTags)
        require(tag > *std::max_element(opened.get(partial).edgeTags.begin(),
                                       opened.get(partial).edgeTags.end()),
                "Frische Fläche kollidiert mit optionalen Kantentags");
      Id next = opened.request("lesen", {{"format", format}, {"daten", saved.at("daten")}})
                    .at("handle");
      require(opened.get(next).faceTags[0] > opened.get(partial).faceTags.back(),
              "nextTag liegt unter importiertem Maximum");
    }
    Json step = ask(
        "exportieren",
        {{"format", "step"}, {"handles", {original}}, {"matrizen", {matrix}}});
    auto imported =
        ask("importieren", {{"format", "step"}, {"daten", step.at("daten")}})
            .at("koerper");
    require(imported.size() == 1, "STEP-Körperzahl");
    Json stepInfo = info(imported[0]);
    close(stepInfo.at("volumen"), 6000, "STEP-Roundtrip", 1e-5);
    close(stepInfo.at("min")[0], 7, "STEP-Platzierung", 1e-5);
    // F0-K: IGES und BREP. Sollwerte analytisch: Quader 10×20×30 = 6000, Würfel 5 = 125, Platzierung x = 7.
    auto bytesOf = [](const Json &d) {
      const auto &b = d.get_binary();
      return std::string(b.begin(), b.end());
    };
    auto asBinary = [](const std::string &s) {
      return Json::binary(std::vector<uint8_t>(s.begin(), s.end()));
    };
    auto volumes = [&](const Json &handles) {
      std::vector<double> result;
      for (const auto &h : handles)
        result.push_back(info(h).at("volumen").get<double>());
      std::sort(result.begin(), result.end());
      return result;
    };
    Id small = box({50, 0, 0}, {5, 5, 5});
    {
      Json iges = ask("exportieren", {{"format", "iges"},
                                      {"handles", {original}},
                                      {"matrizen", {matrix}}});
      require(bytesOf(iges.at("daten")).find("S0000001") != std::string::npos,
              "IGES-Startabschnitt fehlt");
      auto back = ask("importieren", {{"format", "iges"}, {"daten", iges.at("daten")}})
                      .at("koerper");
      require(back.size() == 1, "IGES-Körperzahl");
      Json igesInfo = info(back[0]);
      require(igesInfo.at("koerper") == 1, "IGES liefert kein Solid");
      close(igesInfo.at("volumen"), 6000, "IGES-Roundtrip", 1e-5);
      close(igesInfo.at("min")[0], 7, "IGES-Platzierung", 1e-5);
      // Tags: frisch vergeben, eindeutig, nicht kollidierend mit vorhandenen
      std::set<Id> fresh = allTags(igesInfo);
      require(fresh.size() == igesInfo.at("flaechen").size() +
                                  igesInfo.at("kanten").size(),
              "IGES-Tags nicht eindeutig");
      for (Id tag : allTags(info(original)))
        require(!fresh.count(tag), "IGES-Tag kollidiert");
      Json two = ask("exportieren", {{"format", "iges"}, {"handles", {original, small}}});
      auto both = ask("importieren", {{"format", "iges"}, {"daten", two.at("daten")}})
                      .at("koerper");
      require(both.size() == 2, "IGES: zwei Solids erwartet");
      auto v = volumes(both);
      close(v[0], 125, "IGES-Würfel", 1e-6);
      close(v[1], 6000, "IGES-Quader", 1e-5);
      // Flächen-IGES (Typ 144 wie aus vielen CAD-Programmen): Vernähen macht wieder einen Volumenkörper
      IGESControl_Writer faces("MM", 0);
      faces.AddShape(BRepPrimAPI_MakeBox(gp_Pnt(1, 2, 3), 10, 20, 30).Shape());
      faces.ComputeModel();
      std::ostringstream faceStream;
      require(faces.Write(faceStream), "Flächen-IGES schreiben");
      auto sewn = ask("importieren", {{"format", "iges"},
                                      {"daten", asBinary(faceStream.str())}})
                      .at("koerper");
      require(sewn.size() == 1, "Flächen-IGES: ein Körper");
      Json sewnInfo = info(sewn[0]);
      require(sewnInfo.at("koerper") == 1, "Flächen-IGES nicht zum Solid vernäht");
      close(sewnInfo.at("volumen"), 6000, "Flächen-IGES-Volumen", 1e-4);
      close(sewnInfo.at("min")[2], 3, "Flächen-IGES-Lage", 1e-5);

      // Flächen-IGES mit eingeschlossenem Hohlraum (Würfel 10 mit Würfel-6-Blase): ein Solid, 1000 − 216 = 784
      // (Review-Fund: jede geschlossene Schale wurde zum eigenen Vollkörper)
      auto faceIges = [&](const TopoDS_Shape &shape) {
        IGESControl_Writer writer("MM", 0);
        writer.AddShape(shape);
        writer.ComputeModel();
        std::ostringstream out;
        require(writer.Write(out), "Flächen-IGES schreiben");
        return asBinary(out.str());
      };
      BRepAlgoAPI_Cut hollow(BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), 10, 10, 10).Shape(),
                             BRepPrimAPI_MakeBox(gp_Pnt(2, 2, 2), 6, 6, 6).Shape());
      auto cavity = ask("importieren", {{"format", "iges"}, {"daten", faceIges(hollow.Shape())}})
                        .at("koerper");
      require(cavity.size() == 1, "Hohlkörper-IGES: ein Körper, nicht " +
                                      std::to_string(cavity.size()));
      Json cavityInfo = info(cavity[0]);
      require(cavityInfo.at("koerper") == 1 && cavityInfo.at("gueltig") == true,
              "Hohlkörper-IGES ungültig");
      close(cavityInfo.at("volumen"), 784, "Hohlkörper-IGES-Volumen", 1e-4);
      // Zwei getrennte Würfel als Flächen-IGES: zwei Solids
      TopoDS_Compound pair;
      BRep_Builder pairBuilder;
      pairBuilder.MakeCompound(pair);
      pairBuilder.Add(pair, BRepPrimAPI_MakeBox(gp_Pnt(0, 0, 0), 2, 2, 2).Shape());
      pairBuilder.Add(pair, BRepPrimAPI_MakeBox(gp_Pnt(5, 0, 0), 3, 3, 3).Shape());
      auto pairBack = ask("importieren", {{"format", "iges"}, {"daten", faceIges(pair)}})
                          .at("koerper");
      require(pairBack.size() == 2, "Zwei Flächen-Würfel: zwei Solids");
      auto pv = volumes(pairBack);
      close(pv[0], 8, "Flächen-Würfel 2", 1e-5);
      close(pv[1], 27, "Flächen-Würfel 3", 1e-5);

      // BREP (Text): exportieren → importieren → exportieren ist bitgenau
      // Drehung um 0,5 rad und x = 1/3: Werte ohne kurze Dezimaldarstellung, Ebenen mit neu berechneten Richtungen
      const double c = std::cos(0.5), sn = std::sin(0.5);
      const Json turned = {c, sn, 0, 0, -sn, c, 0, 0, 0, 0, 1, 0, 1.0 / 3, 2, 3, 1};
      const Json unit = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
      Json brep = ask("exportieren", {{"format", "brep"},
                                      {"handles", {original, small}},
                                      {"matrizen", {unit, turned}}});
      require(bytesOf(brep.at("daten")).find(" -0 ") == std::string::npos,
              "BREP enthält −0");
      require(bytesOf(brep.at("daten")).find("CASCADE Topology") != std::string::npos,
              "BREP-Kennung fehlt");
      auto brepBack = ask("importieren", {{"format", "brep"}, {"daten", brep.at("daten")}})
                          .at("koerper");
      require(brepBack.size() == 2, "BREP-Körperzahl");
      auto bv = volumes(brepBack);
      close(bv[0], 125, "BREP-Würfel");
      close(bv[1], 6000, "BREP-Quader");
      Json again = ask("exportieren", {{"format", "brep"}, {"handles", brepBack}});
      require(bytesOf(again.at("daten")) == bytesOf(brep.at("daten")),
              "BREP-Roundtrip nicht bitgenau");
      // Wurzel mit Tabulator bzw. Orientierung i/e (OCCT schreibt sie für INTERNAL/EXTERNAL): nicht als
      // „unvollständig“ ablehnen (Review-Fund)
      {
        std::string t = bytesOf(brep.at("daten"));
        while (!t.empty() && std::isspace(static_cast<unsigned char>(t.back())))
          t.pop_back();
        const size_t lineStart = t.rfind('\n') + 1;
        std::istringstream rootLine(t.substr(lineStart + 1));
        long rootIndex = 0, rootLocation = 0;
        rootLine >> rootIndex >> rootLocation;
        const std::string head = t.substr(0, lineStart);
        auto tabbed = ask("importieren", {{"format", "brep"},
                                          {"daten", asBinary(head + "+" + std::to_string(rootIndex) +
                                                             "\t" + std::to_string(rootLocation) + "\n")}})
                          .at("koerper");
        require(tabbed.size() == 2, "BREP-Wurzel mit Tabulator");
        for (const char *orientation : {"i", "e"})
          try {
            ask("importieren", {{"format", "brep"},
                                {"daten", asBinary(head + orientation + std::to_string(rootIndex) +
                                                   " " + std::to_string(rootLocation) + "\n")}});
          } catch (const fw::Error &e) {
            require(std::string(e.what()).find("unvollständig") == std::string::npos,
                    std::string("BREP-Wurzel ") + orientation + " als unvollständig abgelehnt");
          }
      }
      // Binäres BREP (BinTools, z. B. aus schreiben brep-bin) liest der Import ebenfalls
      Json bin = ask("schreiben", {{"handle", original}, {"format", "brep-bin"}});
      auto binBack = ask("importieren", {{"format", "brep"}, {"daten", bin.at("daten")}})
                         .at("koerper");
      require(binBack.size() == 1, "Binär-BREP-Körperzahl");
      close(info(binBack[0]).at("volumen"), 6000, "Binär-BREP-Volumen");

      // Kaputte Dateien: klarer Fehler, keine neuen Handles
      size_t handlesBefore = kern.size();
      for (const std::string format : {"iges", "brep"}) {
        errorCode([&] { ask("importieren", {{"format", format}, {"daten", asBinary("kaputt")}}); },
                  "ungueltige_eingabe");
        errorCode([&] { ask("importieren", {{"format", format}, {"daten", asBinary("")}}); },
                  "ungueltige_eingabe");
      }
      const std::string text = bytesOf(brep.at("daten")), binText = bytesOf(bin.at("daten")),
                        igesText = bytesOf(two.at("daten"));
      for (const auto &[format, whole] :
           std::vector<std::pair<std::string, std::string>>{
               {"brep", text}, {"brep", binText}, {"iges", igesText}})
        for (int percent = 3; percent < 100; percent += 4) {
          // Abgeschnitten an 25 Stellen (Download abgebrochen): nie hängen, nie abstürzen
          const std::string cut = whole.substr(0, whole.size() * percent / 100);
          try {
            auto got = ask("importieren", {{"format", format}, {"daten", asBinary(cut)}})
                           .at("koerper");
            // Abgeschnittenes IGES kann Teilgeometrie liefern – dann nur gültige Körper
            for (const auto &h : got)
              require(info(h).at("gueltig") == true, "Abgeschnittene Datei liefert Ungültiges");
            for (const auto &h : got)
              ask("freigeben", {{"handles", {h}}});
          } catch (const fw::Error &e) {
            require(e.code == "ungueltige_eingabe" || e.code == "geometrie_fehlgeschlagen",
                    "Abgeschnittene Datei: Fehlercode " + e.code);
          }
        }
      require(kern.size() == handlesBefore, "Kaputter Import hinterlässt Handles");
      errorCode([&] { ask("importieren", {{"format", "obj"}, {"daten", asBinary("v 0 0 0")}}); },
                "nicht_unterstuetzt");
      errorCode([&] { ask("exportieren", {{"format", "obj"}, {"handles", {original}}}); },
                "nicht_unterstuetzt");
    }
    Json stl = ask("exportieren", {{"format", "stl"}, {"handles", {original}}})
                   .at("daten");
    const auto &stlBytes = stl.get_binary();
    require(stlBytes.size() >= 84, "Binäre STL-Länge");
    size_t triangleCount = 0;
    for (size_t i = 0; i < 4; ++i)
      triangleCount |= static_cast<size_t>(stlBytes[80 + i]) << (8 * i);
    require(stlBytes.size() == 84 + triangleCount * 50 && triangleCount > 0,
            "Binäre STL-Dreiecke");

    errorCode([&] { ask("info", {{"handle", 4294967295u}}); },
              "nicht_gefunden");
    errorCode(
        [&] {
          ask("rundung", {{"koerper", original},
                          {"kanten", {4294967295u}},
                          {"radius", 1}});
        },
        "nicht_gefunden");
    errorCode(
        [&] {
          ask("primitiv",
              {{"def",
                {{"art", "kugel"}, {"mitte", {0, 0, 0}}, {"radius", -1}}}});
        },
        "ungueltige_eingabe");
    errorCode([&] { ask("hochziehen", {{"profil", profile}, {"hoehe", 0}}); },
              "ungueltige_eingabe");
    size_t before = kern.size();
    Json cleanup = ask("aufraeumen", {{"lebend", {original}}});
    require(cleanup.at("freigegeben").get<size_t>() == before - 1 &&
                cleanup.at("verbleibend") == 1,
            "Handle-Freigabe");
    errorCode([&] { ask("info", {{"handle", restored}}); }, "nicht_gefunden");
    close(info(original).at("volumen"), 6000,
          "Lebend markiertes Shape bleibt erhalten");
    require(ask("aufraeumen", {{"lebend", Json::array()}}).at("verbleibend") ==
                0,
            "Vollständige Freigabe");
    require(exercised.size() == 19, "Nicht alle 19 Anfragearten geprüft");
    std::cout << "fwkern: alle 19 Anfragearten und "
                 "Geometrie-/Historienregressionen bestanden\n";
    return 0;
  } catch (const fw::Error &e) {
    std::cerr << "fwkern: " << e.code << ": " << e.what() << '\n';
  } catch (const std::exception &e) {
    std::cerr << "fwkern: " << e.what() << '\n';
  }
  return 1;
}
