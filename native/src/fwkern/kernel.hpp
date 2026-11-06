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
#include <stdexcept>
#include <vector>
namespace fw {
using Json = nlohmann::json;
using Id = uint32_t;
struct Error : std::runtime_error {
  std::string code;
  Error(std::string c, std::string m)
      : std::runtime_error(m), code(std::move(c)) {}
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
  Id add(const TopoDS_Shape &shape, const std::vector<Source> &sources = {},
         Json *history = nullptr, bool newLines = false);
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
// F11 B6: Zylinderfläche umschließt Luft (Bohrung) – die Außennormale (mit Orientierung) zeigt zur Achse (wie WASM)
bool cylinderHole(const TopoDS_Face &face);
double tolerance(const TopoDS_Shape &s, const std::string &quality);
TopoDS_Shape meshCopy(const TopoDS_Shape &s, const std::string &quality,
                      double *tol = nullptr,
                      const Message_ProgressRange &range = {});
} // namespace fw
