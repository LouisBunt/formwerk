#include "kernel.hpp"
#include <BRepBuilderAPI_Transform.hxx>
#include <BRep_Builder.hxx>
#include <BRepTools.hxx>
#include <BinTools.hxx>
#include <BRepBuilderAPI_MakeSolid.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepGProp.hxx>
#include <GProp_GProps.hxx>
#include <TopExp_Explorer.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepLib.hxx>
#include <BRep_Tool.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <IGESControl_Reader.hxx>
#include <IGESControl_Writer.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <STEPControl_Reader.hxx>
#include <STEPControl_Writer.hxx>
#include <cstdlib>
#include <StlAPI_Writer.hxx>
#include <TDF_Label.hxx>
#include <TDF_LabelSequence.hxx>
#include <TDF_Tool.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <TopExp.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <cmath>
#include <limits>
#include <map>
#include <mutex>
#include <set>
#include <sstream>
#include <unistd.h>

namespace fw {
namespace {
// STEP and IGES translators use OCCT's process-global Interface_Static configuration.
std::mutex stepMutex;
// --- STEP-Struktur (XCAF): Baugruppen-Baum einer STEP-Datei, je Solid eine Instanz ---
// Namen gehen roh hinaus (Produkt- und Instanzname); was davon „generisch“ ist, entscheidet die Oberfläche.
std::string labelName(const TDF_Label &label) {
  Handle(TDataStd_Name) name;
  if (!label.FindAttribute(TDataStd_Name::GetID(), name))
    return "";
  return TCollection_AsciiString(name->Get()).ToCString(); // UTF-8
}
std::string labelEntry(const TDF_Label &label) {
  TCollection_AsciiString entry;
  TDF_Tool::Entry(label, entry);
  return entry.ToCString();
}
// spaltenweise wie Matrix4 im Protokoll
Json matrixJson(const gp_Trsf &t) {
  Json m = Json::array();
  for (int column = 1; column <= 4; ++column) {
    for (int row = 1; row <= 3; ++row)
      m.push_back(t.Value(row, column));
    m.push_back(column == 4 ? 1.0 : 0.0);
  }
  return m;
}
struct StepInstance {
  TopoDS_Shape solid; // in Weltlage der Datei
  std::string name;   // Produktname des Teils
  Json path, nodes;   // Baugruppen darüber (oberste zuerst) und ihre eindeutigen Schlüssel
};
struct StepWalk {
  Handle(XCAFDoc_ShapeTool) tool;
  std::vector<StepInstance> instances;
  bool assembly = false;
  // label: Definition (kein Verweis); key: eindeutiger Schlüssel des Wegs bis hierher
  void visit(const TDF_Label &label, const TopLoc_Location &here, const Json &path,
             const Json &nodes, const std::string &key, int depth) {
    if (depth > 64)
      return;
    if (!tool->IsAssembly(label)) {
      const TopoDS_Shape shape = tool->GetShape(label);
      if (shape.IsNull())
        return;
      const std::string name = labelName(label);
      for (TopExp_Explorer solids(shape, TopAbs_SOLID); solids.More(); solids.Next())
        instances.push_back({solids.Current().Moved(here), name, path, nodes});
      return;
    }
    assembly = true;
    TDF_LabelSequence components;
    tool->GetComponents(label, components);
    for (int i = 1; i <= components.Length(); ++i) {
      const TDF_Label component = components.Value(i);
      TDF_Label referred;
      if (!tool->GetReferredShape(component, referred))
        continue;
      const TopLoc_Location placed = here * tool->GetLocation(component);
      const std::string childKey = key + "/" + labelEntry(component);
      if (!tool->IsAssembly(referred)) {
        visit(referred, placed, path, nodes, childKey, depth + 1);
        continue;
      }
      Json childPath = path, childNodes = nodes, level = Json::object();
      level["name"] = labelName(referred);
      level["instanz"] = labelName(component);
      childPath.push_back(level);
      childNodes.push_back(childKey);
      visit(referred, placed, childPath, childNodes, childKey, depth + 1);
    }
  }
  void roots() {
    TDF_LabelSequence free;
    tool->GetFreeShapes(free);
    for (int i = 1; i <= free.Length(); ++i) {
      TDF_Label root = free.Value(i);
      TopLoc_Location here;
      if (tool->IsReference(root)) {
        const TDF_Label reference = root;
        here = tool->GetLocation(reference);
        if (!tool->GetReferredShape(reference, root))
          continue;
      }
      const std::string key = labelEntry(root);
      Json path = Json::array(), nodes = Json::array();
      if (tool->IsAssembly(root)) {
        Json top = Json::object();
        top["name"] = labelName(root);
        top["instanz"] = "";
        path.push_back(top);
        nodes.push_back(key);
      }
      visit(root, here, path, nodes, key, 0);
    }
  }
};
// Kennung im Dateikopf: BinTools schreibt „\nOpen CASCADE Topology V4, (c) …“, BRepTools (Text)
// „CASCADE Topology V3, (c) …“ ohne „Open“, Draw-Dateien davor noch „DBRep_DrawableShape“.
// -1 = keine Kennung (kein BREP), 0 = Text, 1 = binär.
int brepKind(const std::string &data) {
  const size_t at = data.substr(0, 4096).find("CASCADE Topology");
  if (at == std::string::npos)
    return -1;
  return at >= 5 && data.compare(at - 5, 5, "Open ") == 0 ? 1 : 0;
}
// BRepTools schreibt 17 Stellen (exakt), aber beim Lesen neu berechnete Ebenen-Richtungen tragen oft −0 statt 0.
// Ohne Angleichen wäre exportieren → importieren → exportieren nicht bytegleich; der Wert ist derselbe.
std::string positiveZeros(std::string text) {
  auto space = [&](size_t i) { return i >= text.size() || std::isspace(static_cast<unsigned char>(text[i])); };
  std::string out;
  out.reserve(text.size());
  for (size_t i = 0; i < text.size(); ++i) {
    if (text[i] == '-' && i + 1 < text.size() && text[i + 1] == '0' && space(i + 2) &&
        (i == 0 || space(i - 1)))
      continue;
    out.push_back(text[i]);
  }
  return out;
}
// Text-BREP vor dem Lesen auf Vollständigkeit prüfen: BRepTools::Read (OCCT 7.9.3) hängt bei manchen abgeschnittenen
// Dateien in einer Endlosschleife. Der Abschnitt „TShapes N“ steht zuletzt; jede der N Teilformen endet mit genau
// einer Zeile auf „*“ (Liste der Unterformen), danach folgt die Wurzel als „+k o“ bzw. „-k o“.
bool textBrepComplete(const std::string &data) {
  const size_t header = data.rfind("\nTShapes ");
  if (header == std::string::npos)
    return false;
  std::istringstream stream(data.substr(header + 1));
  std::string line;
  std::getline(stream, line);
  long declared = -1;
  try {
    declared = std::stol(line.substr(8));
  } catch (...) {
    return false;
  }
  long lists = 0;
  std::string last;
  while (std::getline(stream, line)) {
    while (!line.empty() && std::isspace(static_cast<unsigned char>(line.back())))
      line.pop_back();
    if (line.empty())
      continue;
    if (line.back() == '*')
      ++lists;
    last = line;
  }
  // Wurzel: Orientierung (+ vorwärts, - rückwärts, i innen, e außen), Index 1…N, Ortsindex – Trennung beliebig
  if (declared < 1 || lists != declared || last.size() < 4 ||
      std::string("+-ie").find(last[0]) == std::string::npos)
    return false;
  std::istringstream root(last.substr(1));
  long index = 0, location = -1;
  std::string rest;
  return bool(root >> index >> location) && !(root >> rest) && index >= 1 && index <= declared &&
         location >= 0;
}
// IGES-Grundgerüst prüfen, bevor OpenCascade übersetzt: abgeschnittene Dateien (Download abgebrochen) lässt
// IGESToBRep sonst auf fehlende Parameterdaten zugreifen – OCCT 7.9.3 stürzt dabei ab (Nullzeiger in
// TransferFace). Feste Spalte 73 trägt den Abschnitt (S/G/D/P/T); die T-Zeile zählt die Zeilen je Abschnitt.
bool igesComplete(const std::string &data) {
  std::map<char, long> lines;
  long declared[4] = {-1, -1, -1, -1};
  bool terminated = false;
  size_t start = 0;
  while (start < data.size()) {
    size_t end = data.find('\n', start);
    if (end == std::string::npos)
      end = data.size();
    std::string line = data.substr(start, end - start);
    start = end + 1;
    if (!line.empty() && line.back() == '\r')
      line.pop_back();
    if (line.find_first_not_of(" \t") == std::string::npos)
      continue;
    if (terminated || line.size() < 73)
      return false; // nach T darf nichts mehr kommen, kürzere Zeilen sind kein festes IGES
    const char section = line[72];
    if (section == 'T') {
      // "S0000001G0000003D0000012P0000034" – je Buchstabe sieben Ziffern
      const char *letters = "SGDP";
      for (int i = 0; i < 4; ++i) {
        if (line[i * 8] != letters[i])
          return false;
        try {
          declared[i] = std::stol(line.substr(i * 8 + 1, 7));
        } catch (...) {
          return false;
        }
      }
      terminated = true;
    } else if (section == 'S' || section == 'G' || section == 'D' || section == 'P')
      ++lines[section];
    else if (section != 'C') // C = Kompressionskopf, selten; alles andere ist kein IGES
      return false;
  }
  return terminated && lines['D'] > 0 && lines['D'] % 2 == 0 &&
         declared[2] == lines['D'] && declared[3] == lines['P'];
}
// IGES aus Flächen-CAD (Typ 144, ohne Volumenkörper 186): Flächen vernähen, geschlossene Schalen werden Solids.
// Rückgabe: Solids und, falls etwas offen bleibt, ein Rest-Compound – leer, wenn keine Schale geschlossen ist.
std::vector<TopoDS_Shape> sewSolids(const TopoDS_Shape &shape,
                                    const Message_ProgressRange &range) {
  std::vector<TopoDS_Shape> result;
  BRepBuilderAPI_Sewing sewing(1e-3);
  sewing.Add(shape);
  sewing.Perform(range);
  TopoDS_Shape sewn = sewing.SewedShape();
  if (sewn.IsNull())
    return result;
  TopoDS_Compound rest;
  BRep_Builder builder;
  builder.MakeCompound(rest);
  bool hasRest = false;
  TopTools_IndexedMapOfShape shells, used;
  TopExp::MapShapes(sewn, TopAbs_SHELL, shells);
  // Jede geschlossene Schale erst als eigenes, positiv orientiertes Solid; danach nach Verschachtelung ordnen:
  // gerade Tiefe = Außenhülle, ungerade = Hohlraum der kleinsten umgebenden Außenhülle (Würfel mit Innenblase).
  struct Closed {
    TopoDS_Solid solid;
    double volume;
    gp_Pnt probe;
    int depth = 0;
    int parent = -1;
  };
  std::vector<Closed> closed;
  for (int i = 1; i <= shells.Extent(); ++i) {
    const TopoDS_Shell shell = TopoDS::Shell(shells(i));
    TopExp::MapShapes(shell, TopAbs_FACE, used);
    if (BRep_Tool::IsClosed(shell)) {
      BRepBuilderAPI_MakeSolid maker(shell);
      if (maker.IsDone()) {
        TopoDS_Solid solid = maker.Solid();
        TopExp_Explorer vertex(solid, TopAbs_VERTEX);
        if (BRepLib::OrientClosedSolid(solid) && vertex.More() &&
            BRepCheck_Analyzer(solid).IsValid()) {
          GProp_GProps props;
          BRepGProp::VolumeProperties(solid, props);
          closed.push_back({solid, props.Mass(), BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current()))});
          continue;
        }
      }
    }
    builder.Add(rest, shell);
    hasRest = true;
  }
  // Größte zuerst: Eltern stehen dann immer vor ihren Kindern
  std::sort(closed.begin(), closed.end(),
            [](const Closed &a, const Closed &b) { return a.volume > b.volume; });
  for (size_t i = 0; i < closed.size(); ++i)
    for (size_t j = 0; j < i; ++j) {
      if (closed[j].volume <= closed[i].volume)
        continue;
      BRepClass3d_SolidClassifier inside(closed[j].solid, closed[i].probe, 1e-6);
      if (inside.State() != TopAbs_IN)
        continue;
      ++closed[i].depth;
      if (closed[i].parent < 0 || closed[j].volume < closed[closed[i].parent].volume)
        closed[i].parent = int(j);
    }
  std::map<int, TopoDS_Solid> outer;
  for (size_t i = 0; i < closed.size(); ++i)
    if (closed[i].depth % 2 == 0) {
      TopoDS_Solid solid;
      builder.MakeSolid(solid);
      for (TopExp_Explorer shell(closed[i].solid, TopAbs_SHELL); shell.More(); shell.Next())
        builder.Add(solid, shell.Current());
      outer[int(i)] = solid;
    }
  for (size_t i = 0; i < closed.size(); ++i)
    if (closed[i].depth % 2 == 1 && outer.count(closed[i].parent))
      for (TopExp_Explorer shell(closed[i].solid, TopAbs_SHELL); shell.More(); shell.Next())
        builder.Add(outer[closed[i].parent], shell.Current().Reversed());
  for (const auto &[index, solid] : outer) {
    if (BRepCheck_Analyzer(solid).IsValid())
      result.push_back(solid);
    else {
      builder.Add(rest, solid);
      hasRest = true;
    }
  }
  if (result.empty())
    return result;
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(sewn, TopAbs_FACE, faces);
  for (int i = 1; i <= faces.Extent(); ++i)
    if (!used.Contains(faces(i))) {
      builder.Add(rest, faces(i));
      hasRest = true;
    }
  if (hasRest)
    result.push_back(rest);
  return result;
}
std::string bytes(const Json &value) {
  std::vector<uint8_t> result;
  if (value.is_binary()) {
    const auto &b = value.get_binary();
    return std::string(b.begin(), b.end());
  }
  if (!value.is_array())
    throw Error("ungueltige_eingabe", "Binärdaten müssen ein Bytefeld sein.");
  result.reserve(value.size());
  for (const auto &b : value) {
    if (!b.is_number_integer() || b.get<int64_t>() < 0 ||
        b.get<int64_t>() > 255)
      throw Error("ungueltige_eingabe",
                  "Die Binärdaten enthalten einen ungültigen Bytewert.");
    result.push_back(b.get<uint8_t>());
  }
  return std::string(result.begin(), result.end());
}
Json binary(const std::string &data) {
  return Json::binary(std::vector<uint8_t>(data.begin(), data.end()));
}
struct TempFile {
  std::string path;
  TempFile(const char *art = "stl") {
    // TMPDIR zuerst: Der abgeschottete Kern-Host darf nur in seinen eigenen Ordnern schreiben (kernhost.mjs)
    const char *ordner = std::getenv("TMPDIR");
    std::string name = std::string(ordner && *ordner ? ordner : "/tmp") + "/fwkern-" + art + "-XXXXXX";
    int fd = mkstemp(name.data());
    if (fd < 0)
      throw Error("geometrie_fehlgeschlagen",
                  std::string("Die temporäre ") + art +
                      "-Datei konnte nicht angelegt werden.");
    close(fd);
    path = name;
  }
  ~TempFile() {
    if (!path.empty())
      std::remove(path.c_str());
  }
};
} // namespace
Json Kernel::io(const std::string &art, const Json &data) {
  if (art == "schreiben") {
    const auto &entry = get(handleId(data.at("handle")));
    const auto &shape = entry.shape;
    const auto format = data.value("format", std::string("brep-bin"));
    if (format != "brep-bin" && format != "brep-text")
      throw Error("nicht_unterstuetzt", "Unbekanntes BRep-Format.");
    std::ostringstream stream(std::ios::out | std::ios::binary);
    if (format == "brep-bin")
      BinTools::Write(shape, stream, false, false,
                      BinTools_FormatVersion_CURRENT, progress());
    else
      BRepTools::Write(shape, stream, false, false,
                       TopTools_FormatVersion_CURRENT, progress());
    if (!stream.good())
      throw Error("geometrie_fehlgeschlagen",
                  "Das Shape konnte nicht gespeichert werden.");
    return {{"daten", binary(stream.str())}, {"format", format},
            {"flaechenTags", entry.faceTags}, {"kantenTags", entry.edgeTags}};
  }
  if (art == "lesen") {
    const auto format = data.at("format").get<std::string>();
    if (format != "brep-bin" && format != "brep-text")
      throw Error("nicht_unterstuetzt", "Unbekanntes BRep-Format.");
    std::string input = bytes(data.at("daten"));
    if (input.empty())
      throw Error("ungueltige_eingabe", "Die BRep-Daten sind leer.");
    std::istringstream stream(input, std::ios::in | std::ios::binary);
    TopoDS_Shape shape;
    if (format == "brep-bin")
      BinTools::Read(shape, stream, progress());
    else {
      BRep_Builder builder;
      BRepTools::Read(shape, stream, builder, progress());
    }
    if (stream.bad() || shape.IsNull())
      throw Error("geometrie_fehlgeschlagen",
                  "Die BRep-Daten konnten nicht gelesen werden.");
    valid(shape);
    Entry entry;
    entry.shape = shape;
    TopExp::MapShapes(shape, TopAbs_FACE, entry.faces);
    TopExp::MapShapes(shape, TopAbs_EDGE, entry.edges);
    // Validate both lists before changing the handle table or tag counter.
    uint64_t cursor = nextTag;
    std::set<Id> seen;
    auto tags = [&](const char *key, int count) {
      std::vector<Id> result(count, 0);
      if (!data.contains(key))
        return result;
      const auto &values = data.at(key);
      if (!values.is_array() || values.size() != result.size())
        throw Error("ungueltige_eingabe", "Die Anzahl der Tags passt nicht zur Topologie.");
      for (size_t i = 0; i < result.size(); ++i) {
        if (!values[i].is_number())
          throw Error("ungueltige_eingabe", "Tags müssen positive ganze Zahlen sein.");
        double value = values[i].get<double>();
        if (!std::isfinite(value) || value < 1 || std::floor(value) != value ||
            value >= std::numeric_limits<Id>::max())
          throw Error("ungueltige_eingabe", "Tag außerhalb des unterstützten Zahlenbereichs.");
        Id tag = static_cast<Id>(value);
        if (!seen.insert(tag).second)
          throw Error("ungueltige_eingabe", "Tags müssen im Shape eindeutig sein.");
        result[i] = tag;
        cursor = std::max(cursor, uint64_t(tag) + 1);
      }
      return result;
    };
    entry.faceTags = tags("flaechenTags", entry.faces.Extent());
    entry.edgeTags = tags("kantenTags", entry.edges.Extent());
    for (auto *list : {&entry.faceTags, &entry.edgeTags})
      for (auto &tag : *list)
        if (!tag)
          tag = static_cast<Id>(cursor++);
    if (cursor >= std::numeric_limits<Id>::max())
      throw Error("ungueltige_eingabe", "Der Tag-Zahlenbereich ist ausgeschöpft.");
    Id handle = nextHandle;
    entries.emplace(handle, std::move(entry));
    ++nextHandle;
    nextTag = static_cast<Id>(cursor);
    return {{"handle", handle}};
  }
  if (art == "importieren") {
    const std::string format = data.at("format").get<std::string>();
    if (format != "step" && format != "iges" && format != "brep")
      throw Error("nicht_unterstuetzt",
                  "Import geht nur aus STEP, IGES und BREP.");
    const char *name = format == "step" ? "STEP" : format == "iges" ? "IGES" : "BREP";
    std::string input = bytes(data.at("daten"));
    if (input.empty())
      throw Error("ungueltige_eingabe", std::string("Die ") + name + "-Daten sind leer.");
    const std::string broken = std::string("Die Datei ist kein lesbares ") + name +
                               " oder beschädigt.";
    // „struktur“ (nur STEP): Baugruppen-Baum mitliefern, gleiche Teile nur einmal als Handle
    const bool wantStructure = format == "step" && data.contains("struktur") &&
                               data.at("struktur").is_boolean() && data.at("struktur").get<bool>();
    Handle(TDocStd_Document) document;
    Message_ProgressScope steps(progress(), name, 2);
    TopoDS_Shape combined;
    if (format == "brep") {
      // Ohne Kennung gar nicht erst an OpenCascade geben (das schriebe nur „File was not written …“ nach stdout).
      const int kind = brepKind(input);
      if (kind < 0)
        throw Error("ungueltige_eingabe", broken);
      const bool binaryFile = kind == 1;
      if (!binaryFile && !textBrepComplete(input))
        throw Error("ungueltige_eingabe", broken + " (unvollständig)");
      std::istringstream stream(input, std::ios::in | std::ios::binary);
      try {
        if (binaryFile)
          BinTools::Read(combined, stream, steps.Next());
        else {
          BRep_Builder builder;
          BRepTools::Read(combined, stream, builder, steps.Next());
        }
      } catch (const Standard_Failure &) {
        throw Error("ungueltige_eingabe", broken);
      }
      if (stream.bad() || combined.IsNull())
        throw Error("ungueltige_eingabe", broken);
    } else {
      std::lock_guard<std::mutex> lock(stepMutex);
      if (format == "step" && wantStructure) {
        std::istringstream stream(input);
        document = new TDocStd_Document("fwkern");
        STEPCAFControl_Reader reader;
        reader.SetNameMode(true);
        reader.SetColorMode(false);
        reader.SetLayerMode(false);
        reader.SetPropsMode(false);
        reader.SetGDTMode(false);
        reader.SetMatMode(false);
        reader.SetSHUOMode(false);
        bool read = false;
        try {
          read = reader.ReadStream("fwkern.step", stream) == IFSelect_RetDone &&
                 reader.Transfer(document, steps.Next()) && reader.Reader().NbShapes() >= 1;
        } catch (const Standard_Failure &) {
        }
        if (read)
          combined = reader.Reader().OneShape(); // für den flachen Weg (Datei ohne Baugruppe)
        else
          document.Nullify(); // XCAF scheitert: unten wie ohne „struktur“ lesen, damit keine Datei schlechter importiert
      }
      if (format == "step" && document.IsNull()) {
        checkCancelled();
        std::istringstream stream(input);
        STEPControl_Reader reader;
        // Code wie bisher (und wie im WASM-Kern, der Lesen und Übertragen nicht trennt)
        if (reader.ReadStream("fwkern.step", stream) != IFSelect_RetDone ||
            reader.TransferRoots(wantStructure ? Message_ProgressRange() : steps.Next()) < 1)
          throw Error("geometrie_fehlgeschlagen",
                      "Die STEP-Daten konnten nicht importiert werden.");
        combined = reader.OneShape();
      } else if (format == "iges") {
        if (!igesComplete(input))
          throw Error("ungueltige_eingabe",
                      broken + " (unvollständig oder kein IGES im festen Format)");
        // IGES liest OpenCascade nur aus Dateien (IGESSelect_WorkLibrary kennt keine Streams).
        TempFile temp("iges");
        {
          std::ofstream out(temp.path, std::ios::binary);
          out.write(input.data(), static_cast<std::streamsize>(input.size()));
          if (!out)
            throw Error("geometrie_fehlgeschlagen",
                        "Die temporäre IGES-Datei konnte nicht geschrieben werden.");
        }
        IGESControl_Reader reader;
        // Müll liest OpenCascade oft „erfolgreich“ als leeres Modell – beides heißt für den Nutzer: kaputt
        if (reader.ReadFile(temp.path.c_str()) != IFSelect_RetDone ||
            reader.TransferRoots(steps.Next()) < 1)
          throw Error("ungueltige_eingabe",
                      broken + " (keine übertragbare Geometrie)");
        combined = reader.OneShape();
      }
    }
    checkCancelled();
    if (combined.IsNull())
      throw Error("geometrie_fehlgeschlagen", std::string("Die ") + name +
                                                  "-Datei enthält keine Geometrie.");
    if (!document.IsNull()) {
      StepWalk walk;
      walk.tool = XCAFDoc_DocumentTool::ShapeTool(document->Main());
      walk.roots();
      if (walk.assembly && !walk.instances.empty()) {
        // Definition = dieselbe Geometrie (TShape + Orientierung). Geprüft und als Handle abgelegt wird jede nur
        // einmal, in der Lage ihres ersten Vorkommens; weitere Vorkommen tragen „lage“ = Wᵢ · W₀⁻¹ dazu.
        // Ein ungültiges Teil fällt allein heraus, statt die ganze Datei zu kippen.
        struct Definition {
          int index; // in koerper; −1 = beschädigt
          gp_Trsf first;
        };
        std::map<std::pair<const TopoDS_TShape *, int>, Definition> definitions;
        // Handles erst nach der Schleife anlegen: ein Abbruch mittendrin lässt so nichts im Kern liegen.
        std::vector<TopoDS_Shape> parts;
        Json instances = Json::array();
        int broken = 0;
        std::string firstError;
        for (const auto &instance : walk.instances) {
          checkCancelled();
          const gp_Trsf world = instance.solid.Location().Transformation();
          // gespiegelt oder skaliert: nie teilen (lage muss starr bleiben)
          const bool shareable = !world.IsNegative() && std::abs(world.ScaleFactor() - 1) <= 1e-9;
          const auto key = std::make_pair(instance.solid.TShape().get(),
                                          static_cast<int>(instance.solid.Orientation()));
          auto found = shareable ? definitions.find(key) : definitions.end();
          Json lage;
          int index;
          if (found != definitions.end()) {
            index = found->second.index;
            lage = matrixJson(world.Multiplied(found->second.first.Inverted()));
          } else {
            index = -1;
            try {
              valid(instance.solid);
              parts.push_back(instance.solid);
              index = static_cast<int>(parts.size()) - 1;
            } catch (const Error &error) {
              if (error.code != "geometrie_fehlgeschlagen")
                throw;
              if (firstError.empty())
                firstError = error.what();
            } catch (const Standard_Failure &failure) {
              if (firstError.empty() && failure.GetMessageString() && *failure.GetMessageString())
                firstError = failure.GetMessageString();
            }
            if (shareable)
              definitions.emplace(key, Definition{index, world});
          }
          if (index < 0) {
            ++broken;
            continue;
          }
          Json entry = Json::object();
          entry["koerper"] = index;
          entry["name"] = instance.name;
          entry["pfad"] = instance.path;
          entry["knoten"] = instance.nodes;
          if (!lage.is_null())
            entry["lage"] = lage;
          instances.push_back(entry);
        }
        if (parts.empty())
          throw Error("geometrie_fehlgeschlagen",
                      firstError.empty() ? "OpenCascade hat keine gültige Geometrie erzeugt." : firstError);
        Json handles = Json::array();
        for (const auto &part : parts)
          handles.push_back(add(part, {}, nullptr, false, true));
        Json structure = Json::object(), result = Json::object();
        structure["instanzen"] = instances;
        if (broken)
          structure["beschaedigt"] = broken;
        result["koerper"] = handles;
        result["struktur"] = structure;
        return result;
      }
    }
    // Die eine Prüfung des Imports: BRepCheck läuft über alle Teilformen, die Körper darin sind damit geprüft.
    // Vorher lief sie dreimal (hier, je Teil und in add) – bei 50 000 Dreiecken der größte Teil der Zeit.
    valid(combined);
    std::vector<TopoDS_Shape> parts;
    TopTools_IndexedMapOfShape solids;
    TopExp::MapShapes(combined, TopAbs_SOLID, solids);
    for (int i = 1; i <= solids.Extent(); ++i)
      parts.push_back(solids(i));
    if (parts.empty() && format == "iges") {
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(combined, TopAbs_FACE, faces);
      if (!faces.IsEmpty()) {
        parts = sewSolids(combined, steps.Next());
        // Genähte Körper hat sewSolids einzeln geprüft; der Rest (offene Schalen, lose Flächen) ist neu gebaut
        // und noch ungeprüft. Alles prüfen, bevor ein Handle vergeben wird.
        for (const auto &part : parts)
          if (part.ShapeType() != TopAbs_SOLID)
            valid(part);
      }
    }
    if (parts.empty())
      parts.push_back(combined);
    Json handles = Json::array();
    for (const auto &part : parts)
      handles.push_back(add(part, {}, nullptr, false, true));
    return {{"koerper", handles}};
  }
  if (art == "exportieren") {
    std::string format = data.at("format").get<std::string>();
    if (format != "step" && format != "stl" && format != "iges" &&
        format != "brep")
      throw Error("nicht_unterstuetzt",
                  "Export geht nur nach STEP, IGES, BREP und STL.");
    const auto &ids = data.at("handles");
    if (!ids.is_array() || ids.empty())
      throw Error("ungueltige_eingabe",
                  "Für den Export fehlt mindestens ein Shape.");
    if (data.contains("matrizen") && (!data.at("matrizen").is_array() ||
                                      data.at("matrizen").size() != ids.size()))
      throw Error(
          "ungueltige_eingabe",
          "Die Anzahl der Matrizen muss der Anzahl der Handles entsprechen.");
    TopoDS_Compound compound;
    BRep_Builder builder;
    builder.MakeCompound(compound);
    for (size_t i = 0; i < ids.size(); ++i) {
      TopoDS_Shape shape = get(handleId(ids.at(i))).shape;
      if (data.contains("matrizen")) {
        BRepBuilderAPI_Transform op(shape, transform(data.at("matrizen").at(i)),
                                    true);
        if (!op.IsDone())
          throw Error("geometrie_fehlgeschlagen",
                      "Eine Exportplatzierung konnte nicht angewandt werden.");
        shape = op.Shape();
        valid(shape);
      }
      builder.Add(compound, shape);
    }
    if (format == "step") {
      std::lock_guard<std::mutex> lock(stepMutex);
      STEPControl_Writer writer;
      if (writer.Transfer(compound, STEPControl_AsIs, true, progress()) != IFSelect_RetDone)
        throw Error("geometrie_fehlgeschlagen",
                    "Die Shapes konnten nicht nach STEP übertragen werden.");
      std::ostringstream stream;
      if (writer.WriteStream(stream) != IFSelect_RetDone || !stream.good())
        throw Error("geometrie_fehlgeschlagen",
                    "Die STEP-Datei konnte nicht geschrieben werden.");
      return {{"daten", binary(stream.str())}};
    }
    if (format == "iges") {
      std::lock_guard<std::mutex> lock(stepMutex);
      // Modus 1: Volumenkörper als MSBO (Typ 186) statt loser Flächen – Solids kommen als Solids zurück.
      IGESControl_Writer writer("MM", 1);
      if (!writer.AddShape(compound, progress()))
        throw Error("geometrie_fehlgeschlagen",
                    "Die Shapes konnten nicht nach IGES übertragen werden.");
      checkCancelled();
      writer.ComputeModel();
      std::ostringstream stream;
      if (!writer.Write(stream) || !stream.good())
        throw Error("geometrie_fehlgeschlagen",
                    "Die IGES-Datei konnte nicht geschrieben werden.");
      return {{"daten", binary(stream.str())}};
    }
    if (format == "brep") {
      // Textformat wie FreeCAD/Draw es lesen; ein Handle bleibt ein Compound mit einem Shape.
      std::ostringstream stream(std::ios::out | std::ios::binary);
      BRepTools::Write(compound, stream, false, false,
                       TopTools_FormatVersion_CURRENT, progress());
      if (!stream.good())
        throw Error("geometrie_fehlgeschlagen",
                    "Die BREP-Datei konnte nicht geschrieben werden.");
      return {{"daten", binary(positiveZeros(stream.str()))}};
    }
    Message_ProgressScope stlProgress(progress(), "STL", 2);
    auto shape = meshCopy(compound, "export", nullptr, stlProgress.Next());
    checkCancelled();
    TempFile temp;
    StlAPI_Writer writer;
    writer.ASCIIMode() = false;
    if (!writer.Write(shape, temp.path.c_str(), stlProgress.Next()))
      throw Error("geometrie_fehlgeschlagen",
                  "Die binäre STL-Datei konnte nicht geschrieben werden.");
    std::ifstream stream(temp.path, std::ios::binary);
    if (!stream)
      throw Error("geometrie_fehlgeschlagen",
                  "Die STL-Datei konnte nicht gelesen werden.");
    std::string output((std::istreambuf_iterator<char>(stream)), {});
    if (stream.bad() || output.size() < 84)
      throw Error("geometrie_fehlgeschlagen",
                  "Die STL-Datei ist unvollständig.");
    return {{"daten", binary(output)}};
  }
  throw Error("nicht_unterstuetzt", "Unbekannte Dateiabfrage.");
}
} // namespace fw
