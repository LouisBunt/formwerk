#pragma once
#include <BRepBuilderAPI_MakeShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS_Face.hxx>
#include <TopoDS_Shape.hxx>
#include <Message_ProgressIndicator.hxx>
#include <Message_ProgressScope.hxx>
#include <functional>
#include <gp_Dir.hxx>
#include <gp_Pnt.hxx>
#include <gp_Trsf.hxx>
#include <gp_Vec.hxx>
#include <map>
#include <nlohmann/json.hpp>
#include <set>
#include <stdexcept>
#include <vector>
namespace fw {
using Json = nlohmann::json;
using Id = uint32_t;
struct Error : std::runtime_error {
  std::string code;
  // optional (protokoll.ts Fehler.details), z. B. welches Werkzeug eines Booleans scheiterte; null: keine
  Json details;
  Error(std::string c, std::string m, Json d = nullptr)
      : std::runtime_error(m), code(std::move(c)), details(std::move(d)) {}
};
struct Entry {
  TopoDS_Shape shape;
  TopTools_IndexedMapOfShape faces, edges;
  std::vector<Id> faceTags, edgeTags;
};
struct Source {
  Id handle;
  BRepBuilderAPI_MakeShape *op = nullptr;
};
class Kernel {
public:
  Json request(const std::string &art, const Json &data,
               const Handle(Message_ProgressIndicator) &indicator = {});
  Id checkpoint() const { return nextHandle; }
  // Host-Journal: auch die Tags verlorener Vorschauen dürfen nach einem Crash nicht wiederkehren.
  Id tagCheckpoint() const { return nextTag; }
  void reserveTags(Id minimum) { if (minimum > nextTag) nextTag = minimum; }
  void discard(Id begin, Id end);
  Message_ProgressRange progress();
  void checkCancelled() const;
  Entry &get(Id id);
  const Entry &get(Id id) const;
  TopoDS_Shape tagged(Id handle, Id tag) const;
  // checked: der Aufrufer hat die Form (oder eine Form, die sie enthält) schon mit BRepCheck geprüft –
  // die Prüfung ist bei großen Körpern der teuerste Teil von add und wird dann nicht wiederholt.
  Id add(const TopoDS_Shape &shape, const std::vector<Source> &sources = {},
         Json *history = nullptr, bool newLines = false, bool checked = false,
         std::set<Id> *sharedReserved = nullptr);
  Json geometry(const std::string &art, const Json &data);
  Json inspect(const std::string &art, const Json &data);
  Json io(const std::string &art, const Json &data);
  size_t size() const { return entries.size(); }

private:
  std::map<Id, Entry> entries;
  Id nextHandle = 1, nextTag = 1;
  Message_ProgressScope *scope = nullptr;
  Json dispatch(const std::string &art, const Json &data);
};
gp_Pnt point(const Json &v);
gp_Vec vector(const Json &v);
Json xyz(const gp_Pnt &p);
Json xyz(const gp_Dir &p);
gp_Trsf transform(const Json &matrix);
// Handles und Tags aus Anfragedaten: nur ganze Zahlen 1 … 2³²−1, sonst unbekannt.
Id handleId(const Json &v);
std::vector<Id> handleIds(const Json &v);
Id tagId(const Json &v);
std::vector<Id> tagIds(const Json &v);
void valid(const TopoDS_Shape &s);
// Zylinderfläche umschließt Luft (Bohrung) – die Außennormale (mit Orientierung) zeigt zur Achse (wie WASM)
bool cylinderHole(const TopoDS_Face &face);
double tolerance(const TopoDS_Shape &s, const std::string &quality);
// Ergebnisprüfung (spur.cpp): prüft das Ergebnis eines Booleans gegen seine Operanden und wirft Error
// geometrie_fehlgeschlagen mit details {operand, werkzeug, werkzeuge}, wenn es erkennbar falsch ist (Werkzeug ohne
// Wirkung, verlorener Körper, durchdringende Teile). historie bildet Eingangs- auf Ergebnisflächen ab (Modified).
void booleanPruefen(const std::string &art, const TopoDS_Shape &ziel, const std::vector<TopoDS_Shape> &werkzeuge,
                    BRepBuilderAPI_MakeShape &historie, const TopoDS_Shape &ergebnis,
                    const std::function<void()> &abbruch, const Message_ProgressRange &bereich = {},
                    const std::function<bool(const TopoDS_Shape &)> &steht = {});
TopoDS_Shape meshCopy(const TopoDS_Shape &s, const std::string &quality,
                      double *tol = nullptr,
                      const Message_ProgressRange &range = {});
} // namespace fw
