#include "kernel.hpp"
#include <BRepCheck_Analyzer.hxx>
#include <Standard_Failure.hxx>
#include <Standard_Version.hxx>
#include <TopExp.hxx>
#include <TopTools_ListIteratorOfListOfShape.hxx>
#include <TopoDS.hxx>
#include <cmath>
#include <limits>
#include <set>
namespace fw {
gp_Pnt point(const Json &v) {
  if (!v.is_array() || v.size() != 3)
    throw Error("ungueltige_eingabe", "Ein Vektor muss drei Zahlen enthalten.");
  double a[3];
  for (int i = 0; i < 3; i++) {
    if (!v[i].is_number())
      throw Error("ungueltige_eingabe", "Vektorkomponente ist keine Zahl.");
    a[i] = v[i].get<double>();
    if (!std::isfinite(a[i]))
      throw Error("ungueltige_eingabe",
                  "Vektorkomponenten müssen endlich sein.");
  }
  return {a[0], a[1], a[2]};
}
gp_Vec vector(const Json &v) {
  auto p = point(v);
  return {p.X(), p.Y(), p.Z()};
}
Json xyz(const gp_Pnt &p) { return Json::array({p.X(), p.Y(), p.Z()}); }
namespace {
// get<Id>() machte aus 1,5 eine 1 und aus 2³² + 1 ebenfalls eine 1 – die
// Anfrage liefe auf einem fremden Shape. Wie im WASM-Kern (Map-Suche) ist so
// eine Zahl schlicht unbekannt; nur Nicht-Zahlen sind ungültige Eingaben.
bool idValue(const Json &v, Id &out) {
  if (!v.is_number())
    throw Error("ungueltige_eingabe", "Handles und Tags müssen Zahlen sein.");
  const double x = v.get<double>();
  if (!std::isfinite(x) || x < 1 || x > std::numeric_limits<Id>::max() ||
      std::floor(x) != x)
    return false;
  out = static_cast<Id>(x);
  return true;
}
std::vector<Id> idList(const Json &v, Id (*one)(const Json &)) {
  if (!v.is_array())
    throw Error("ungueltige_eingabe", "Erwartet wird eine Liste.");
  std::vector<Id> out;
  for (const auto &x : v)
    out.push_back(one(x));
  return out;
}
} // namespace
Id handleId(const Json &v) {
  Id id = 0;
  if (!idValue(v, id))
    throw Error("nicht_gefunden", "Das Shape-Handle ist unbekannt.");
  return id;
}
Id tagId(const Json &v) {
  Id id = 0;
  if (!idValue(v, id))
    throw Error("nicht_gefunden", "Der Flächen- oder Kantentag ist unbekannt.");
  return id;
}
std::vector<Id> handleIds(const Json &v) { return idList(v, handleId); }
std::vector<Id> tagIds(const Json &v) { return idList(v, tagId); }
Json xyz(const gp_Dir &p) { return Json::array({p.X(), p.Y(), p.Z()}); }
gp_Trsf transform(const Json &m) {
  if (!m.is_array() || m.size() != 16)
    throw Error("ungueltige_eingabe", "Die Matrix muss 16 Zahlen enthalten.");
  for (const auto &x : m)
    if (!x.is_number() || !std::isfinite(x.get<double>()))
      throw Error("ungueltige_eingabe",
                  "Die Matrix muss endliche Zahlen enthalten.");
  if (std::abs(m[3].get<double>()) > 1e-12 ||
      std::abs(m[7].get<double>()) > 1e-12 ||
      std::abs(m[11].get<double>()) > 1e-12 ||
      std::abs(m[15].get<double>() - 1) > 1e-12)
    throw Error("ungueltige_eingabe", "Die Matrix muss affin sein.");
  // gp_Trsf supports similarity transforms; explicitly reject shear/nonuniform
  // scaling rather than silently orthogonalizing.
  gp_Vec a(m[0], m[1], m[2]), b(m[4], m[5], m[6]), c(m[8], m[9], m[10]);
  double scale = a.Magnitude(), eps = 1e-9 * std::max(1.0, scale * scale);
  if (scale < 1e-12 ||
      std::abs(b.SquareMagnitude() - a.SquareMagnitude()) > eps ||
      std::abs(c.SquareMagnitude() - a.SquareMagnitude()) > eps ||
      std::abs(a.Dot(b)) > eps || std::abs(a.Dot(c)) > eps ||
      std::abs(b.Dot(c)) > eps)
    throw Error("ungueltige_eingabe",
                "Die Matrix muss eine starre oder gleichmäßig skalierte "
                "Transformation sein.");
  gp_Trsf t;
  t.SetValues(m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6],
              m[10], m[14]);
  return t;
}
void valid(const TopoDS_Shape &s) {
  if (s.IsNull() || !BRepCheck_Analyzer(s).IsValid())
    throw Error("geometrie_fehlgeschlagen",
                "OpenCascade hat keine gültige Geometrie erzeugt.");
}
Entry &Kernel::get(Id id) {
  auto it = entries.find(id);
  if (it == entries.end())
    throw Error("nicht_gefunden", "Das Shape-Handle ist unbekannt.");
  return it->second;
}
const Entry &Kernel::get(Id id) const {
  auto it = entries.find(id);
  if (it == entries.end())
    throw Error("nicht_gefunden", "Das Shape-Handle ist unbekannt.");
  return it->second;
}
TopoDS_Shape Kernel::tagged(Id h, Id tag) const {
  const auto &e = get(h);
  for (int i = 1; i <= e.faces.Extent(); i++)
    if (e.faceTags[i - 1] == tag)
      return e.faces(i);
  for (int i = 1; i <= e.edges.Extent(); i++)
    if (e.edgeTags[i - 1] == tag)
      return e.edges(i);
  throw Error("nicht_gefunden", "Der Flächen- oder Kantentag ist unbekannt.");
}
Id Kernel::add(const TopoDS_Shape &shape, const std::vector<Source> &sources,
               Json *history, bool newLines, bool checked,
               std::set<Id> *sharedReserved) {
  checkCancelled();
  if (!checked)
    valid(shape);
  else if (shape.IsNull())
    throw Error("geometrie_fehlgeschlagen",
                "OpenCascade hat keine gültige Geometrie erzeugt.");
  Entry out;
  out.shape = shape;
  TopExp::MapShapes(shape, TopAbs_FACE, out.faces);
  TopExp::MapShapes(shape, TopAbs_EDGE, out.edges);
  out.faceTags.resize(out.faces.Extent());
  out.edgeTags.resize(out.edges.Extent());
  // Jede Fläche und Kante bekommt höchstens einen neuen Tag. Reicht der Zahlenbereich dafür nicht, lieber absagen als
  // überlaufen: ein übergelaufener Zähler vergäbe Tags doppelt. Der letzte vergebene Tag ist 2^32 − 3 – der höchste, den
  // lesen wieder annimmt (danach stünde sein Zähler am Ende des Bereichs).
  if (uint64_t(nextTag) + uint64_t(out.faces.Extent()) + uint64_t(out.edges.Extent()) >
      uint64_t(std::numeric_limits<Id>::max()) - 1)
    throw Error("geometrie_fehlgeschlagen",
                "Die Nummern für Flächen und Kanten sind aufgebraucht – dieses Teil lässt sich nicht weiter "
                "bearbeiten.");
  Json mapping = Json::array(), generated = Json::array();
  struct Old {
    Id tag;
    TopoDS_Shape shape;
    BRepBuilderAPI_MakeShape *op;
  };
  std::vector<Old> olds;
  for (const auto &s : sources) {
    const auto &e = get(s.handle);
    for (int i = 1; i <= e.faces.Extent(); i++)
      olds.push_back({e.faceTags[i - 1], e.faces(i), s.op});
    for (int i = 1; i <= e.edges.Extent(); i++)
      olds.push_back({e.edgeTags[i - 1], e.edges(i), s.op});
  }
  auto slot = [&](const TopoDS_Shape &s) -> Id * {
    if (s.ShapeType() == TopAbs_FACE) {
      int i = out.faces.FindIndex(s);
      if (i)
        return &out.faceTags[i - 1];
    }
    if (s.ShapeType() == TopAbs_EDGE) {
      int i = out.edges.FindIndex(s);
      if (i)
        return &out.edgeTags[i - 1];
    }
    return nullptr;
  };
  std::map<Id, std::vector<TopoDS_Shape>> descendants;
  // Reserve identities of all unchanged subshapes before assigning identities
  // to split pieces. Mit sharedReserved teilen sich mehrere Teilstücke (z. B. teilen)
  // eine gemeinsame Vergabe-Menge, sodass Tags zwischen ihnen disjunkt bleiben.
  std::set<Id> localReserved;
  std::set<Id> &reserved = sharedReserved ? *sharedReserved : localReserved;
  for (const auto &o : olds)
    if (auto p = slot(o.shape)) {
      if (!*p) {
        *p = !newLines && reserved.insert(o.tag).second ? o.tag : nextTag++;
      }
      descendants[o.tag].push_back(o.shape);
    }
  for (const auto &o : olds) {
    if (!o.op)
      continue;
    const auto &modified = o.op->Modified(o.shape);
    for (TopTools_ListIteratorOfListOfShape it(modified); it.More();
         it.Next()) {
      if (slot(it.Value()) && it.Value().ShapeType() == o.shape.ShapeType())
        descendants[o.tag].push_back(it.Value());
    }
    (void)o.op->IsDeleted(o.shape);
  }
  for (const auto &o : olds) {
    auto &ds = descendants[o.tag];
    bool reused = reserved.count(o.tag) > 0;
    for (const auto &s : ds) {
      auto p = slot(s);
      if (!*p) {
        *p = reused || newLines ? nextTag++ : o.tag;
        reserved.insert(*p);
        reused = true;
      }
    }
  }
  std::map<Id, std::set<Id>> origins;
  for (const auto &o : olds)
    if (o.op) {
      const auto &generatedShapes = o.op->Generated(o.shape);
      for (TopTools_ListIteratorOfListOfShape it(generatedShapes); it.More();
           it.Next())
        if (auto p = slot(it.Value())) {
          if (!*p)
            *p = nextTag++;
          if (*p != o.tag)
            origins[*p].insert(o.tag);
        }
    }
  for (auto &t : out.faceTags)
    if (!t)
      t = nextTag++;
  for (auto &t : out.edgeTags)
    if (!t)
      t = nextTag++;
  std::set<Id> seen;
  for (const auto &o : olds)
    if (seen.insert(o.tag).second) {
      std::set<Id> ts;
      for (const auto &s : descendants[o.tag])
        ts.insert(*slot(s));
      mapping.push_back(Json::array({o.tag, Json(ts)}));
    }
  for (const auto &[tag, from] : origins)
    generated.push_back(Json::array({tag, Json(from)}));
  if (history)
    *history = Json{{"abbildung", mapping}, {"erzeugtAus", generated}};
  Id h = nextHandle++;
  entries.emplace(h, std::move(out));
  return h;
}
void Kernel::discard(Id begin, Id end) {
  entries.erase(entries.lower_bound(begin), entries.lower_bound(end));
}
Message_ProgressRange Kernel::progress() {
  return scope ? scope->Next() : Message_ProgressRange();
}
void Kernel::checkCancelled() const {
  if (scope && scope->UserBreak())
    throw Error("abgebrochen", "Die Anfrage wurde abgebrochen.");
}
Json Kernel::request(const std::string &art, const Json &d,
                     const Handle(Message_ProgressIndicator) &indicator) {
  const Id first = checkpoint();
  // Tags, die eine abgesagte Anfrage vergeben hat, gehören nur zu Körpern, die sie gleich wieder verwirft: Der Zähler
  // geht auf den Stand vor der Anfrage zurück. Sonst verbrauchte ein Import mehrerer Teile oder eine Teilung in
  // Regionen, die am Ende des Tag-Bereichs scheitert, die Tags der früheren Teile. Anfragen laufen nacheinander.
  const Id firstTag = tagCheckpoint();
  Message_ProgressScope requestScope(Message_ProgressIndicator::Start(indicator),
                                     "Anfrage", art == "hochziehen" &&
                                     d.is_object() && d.contains("boolean") ? 2 : 1);
  scope = &requestScope;
  try {
    checkCancelled();
    Json result = dispatch(art, d);
    checkCancelled();
    scope = nullptr;
    return result;
  } catch (...) {
    const bool cancelled = requestScope.UserBreak();
    scope = nullptr;
    discard(first, checkpoint());
    nextTag = firstTag;
    if (cancelled)
      throw Error("abgebrochen", "Die Anfrage wurde abgebrochen.");
    throw;
  }
}
Json Kernel::dispatch(const std::string &art, const Json &d) {
  try {
    if (!d.is_object())
      throw Error("ungueltige_eingabe", "Anfragedaten müssen ein Objekt sein.");
    if (art == "status")
      return {{"kern", "nativ"},
              {"version", OCC_VERSION_COMPLETE},
              {"protokoll", 2},
              {"handles", entries.size()}};
    if (art == "freigeben") {
      const char *message =
          "freigeben erwartet eine Liste von Handles (positive ganze Zahlen).";
      if (!d.contains("handles") || !d.at("handles").is_array())
        throw Error("ungueltige_eingabe", message);
      std::set<Id> handles;
      // Erst vollständig prüfen: ein später Fehler darf nichts freigeben.
      for (const auto &h : d.at("handles")) {
        if (!h.is_number())
          throw Error("ungueltige_eingabe", message);
        const double value = h.get<double>();
        if (!std::isfinite(value) || value < 1 ||
            value > std::numeric_limits<Id>::max() ||
            std::floor(value) != value)
          throw Error("ungueltige_eingabe", message);
        handles.insert(static_cast<Id>(value));
      }
      size_t removed = 0;
      for (Id h : handles)
        removed += entries.erase(h);
      return {{"freigegeben", removed}, {"verbleibend", entries.size()}};
    }
    if (art == "aufraeumen") {
      if (!d.at("lebend").is_array())
        throw Error("ungueltige_eingabe",
                    "Lebende Handles müssen als Liste angegeben werden.");
      std::set<Id> live;
      Id id = 0;
      for (const auto &h : d.at("lebend")) // 1,5 hält nichts am Leben (wie WASM)
        if (idValue(h, id))
          live.insert(id);
      size_t before = entries.size();
      for (auto i = entries.begin(); i != entries.end();)
        if (!live.count(i->first))
          i = entries.erase(i);
        else
          ++i;
      return {{"freigegeben", before - entries.size()},
              {"verbleibend", entries.size()}};
    }
    if (art == "info" || art == "huelle" || art == "messen" ||
        art == "tessellieren")
      return inspect(art, d);
    if (art == "schreiben" || art == "lesen" || art == "importieren" ||
        art == "exportieren")
      return io(art, d);
    return geometry(art, d);
  } catch (const Error &) {
    throw;
  } catch (const Standard_Failure &e) {
    throw Error("geometrie_fehlgeschlagen",
                std::string("OpenCascade: Geometrie fehlgeschlagen. ") +
                    (e.GetMessageString() ? e.GetMessageString() : ""));
  } catch (const Json::exception &) {
    throw Error("ungueltige_eingabe",
                "Anfragedaten fehlen oder haben einen ungültigen Typ.");
  } catch (const std::exception &e) {
    throw Error("geometrie_fehlgeschlagen",
                std::string("Geometrie fehlgeschlagen: ") + e.what());
  }
}
} // namespace fw
