#include <napi.h>

#include <BRepAlgoAPI_Cut.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepLib_ToolTriangulatedShape.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Standard_Failure.hxx>
#include <Standard_Version.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <gp_Ax2.hxx>

#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <locale>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <utility>
#include <vector>

void InitFwkern(Napi::Env, Napi::Object);

namespace {
struct Mesh {
  std::vector<float> vertices, normals;
  std::vector<uint32_t> triangles;
  std::vector<int32_t> faceGroups;
};

double Number(const Napi::CallbackInfo& info, size_t i, bool allowZero = false) {
  if (i >= info.Length() || !info[i].IsNumber())
    throw std::invalid_argument("Expected numeric arguments");
  const double n = info[i].As<Napi::Number>().DoubleValue();
  if (!std::isfinite(n) || (allowZero ? n < 0 : n <= 0))
    throw std::invalid_argument("Arguments must be finite and positive (radius/diameter may be zero)");
  return n;
}

struct MeshInput {
  std::string brep;
  double tolerance, angle;
};

MeshInput ParseMeshInput(const Napi::CallbackInfo& info) {
  if (info.Length() != 3 || !info[0].IsString())
    throw std::invalid_argument("Expected tessellate(brep, tolerance, angularTolerance)");
  return {info[0].As<Napi::String>().Utf8Value(), Number(info, 1), Number(info, 2)};
}

std::string FailureMessage(const Standard_Failure& error) {
  const char* message = error.GetMessageString();
  return message && *message ? message : "OpenCascade operation failed";
}

Mesh Tessellate(const MeshInput& input) {
  std::istringstream stream(input.brep);
  stream.imbue(std::locale::classic());
  TopoDS_Shape shape;
  BRep_Builder builder;
  BRepTools::Read(shape, stream, builder);
  if (shape.IsNull() || stream.fail())
    throw std::runtime_error("Invalid BREP");

  // Always honor the requested tolerance, including BREP containing an old mesh.
  BRepTools::Clean(shape);
  BRepMesh_IncrementalMesh mesher(shape, input.tolerance, false, input.angle, false);
  if (!mesher.IsDone()) throw std::runtime_error("Tessellation failed");

  Mesh mesh;
  int32_t faceIndex = 0;
  for (TopExp_Explorer faces(shape, TopAbs_FACE); faces.More(); faces.Next(), ++faceIndex) {
    const TopoDS_Face face = TopoDS::Face(faces.Current());
    TopLoc_Location location;
    const Handle(Poly_Triangulation) tri = BRep_Tool::Triangulation(face, location);
    if (tri.IsNull()) throw std::runtime_error("Face has no triangulation");
    // Compute surface normals independently of the topological orientation.
    BRepLib_ToolTriangulatedShape::ComputeNormals(
      TopoDS::Face(face.Oriented(TopAbs_FORWARD)), tri);
    if (!tri->HasNormals()) tri->ComputeNormals();

    const gp_Trsf transform = location.Transformation();
    const bool reversed = face.Orientation() == TopAbs_REVERSED;
    const bool flipWinding = reversed != static_cast<bool>(transform.IsNegative());
    const size_t base = mesh.vertices.size() / 3;
    const size_t start = mesh.triangles.size();
    if (base + tri->NbNodes() > std::numeric_limits<uint32_t>::max() ||
        start + size_t(tri->NbTriangles()) * 3 > size_t(std::numeric_limits<int32_t>::max()))
      throw std::runtime_error("Mesh exceeds index limits");

    for (int i = 1; i <= tri->NbNodes(); ++i) {
      const gp_Pnt point = tri->Node(i).Transformed(transform);
      gp_Dir normal = tri->Normal(i).Transformed(transform);
      if (reversed) normal.Reverse();
      mesh.vertices.insert(mesh.vertices.end(), {float(point.X()), float(point.Y()), float(point.Z())});
      mesh.normals.insert(mesh.normals.end(), {float(normal.X()), float(normal.Y()), float(normal.Z())});
    }
    for (int i = 1; i <= tri->NbTriangles(); ++i) {
      int a, b, c;
      tri->Triangle(i).Get(a, b, c);
      if (flipWinding) std::swap(b, c);
      mesh.triangles.insert(mesh.triangles.end(), {
        uint32_t(base + a - 1), uint32_t(base + b - 1), uint32_t(base + c - 1)});
    }
    mesh.faceGroups.insert(mesh.faceGroups.end(), {
      int32_t(start), int32_t(mesh.triangles.size() - start), faceIndex});
  }
  if (mesh.triangles.empty()) throw std::runtime_error("BREP contains no meshable faces");
  return mesh;
}

template <typename Array, typename T>
Array CopyArray(Napi::Env env, const std::vector<T>& values) {
  Array array = Array::New(env, values.size());
  if (!values.empty()) std::memcpy(array.Data(), values.data(), values.size() * sizeof(T));
  return array;
}

Napi::Object MeshObject(Napi::Env env, const Mesh& mesh) {
  auto result = Napi::Object::New(env);
  result.Set("vertices", CopyArray<Napi::Float32Array>(env, mesh.vertices));
  result.Set("normals", CopyArray<Napi::Float32Array>(env, mesh.normals));
  result.Set("triangles", CopyArray<Napi::Uint32Array>(env, mesh.triangles));
  result.Set("faceGroups", CopyArray<Napi::Int32Array>(env, mesh.faceGroups));
  return result;
}

// Translate both OCCT exceptions and C++ errors at every synchronous N-API boundary.
template <typename Fn>
Napi::Value Guard(Napi::Env env, Fn&& fn) {
  try { return fn(); }
  catch (const Standard_Failure& error) { Napi::Error::New(env, FailureMessage(error)).ThrowAsJavaScriptException(); }
  catch (const std::exception& error) { Napi::Error::New(env, error.what()).ThrowAsJavaScriptException(); }
  return env.Undefined();
}

Napi::Value BoxFillet(const Napi::CallbackInfo& info) {
  return Guard(info.Env(), [&]() -> Napi::Value {
    if (info.Length() != 5) throw std::invalid_argument("Expected boxFillet(l, b, h, r, boreDiameter)");
    const double l = Number(info, 0), b = Number(info, 1), h = Number(info, 2);
    const double radius = Number(info, 3, true), diameter = Number(info, 4, true);
    TopoDS_Shape shape = BRepPrimAPI_MakeBox(gp_Pnt(-l / 2, -b / 2, 0), l, b, h).Shape();
    if (radius > 0) {
      BRepFilletAPI_MakeFillet fillet(shape);
      for (TopExp_Explorer edges(shape, TopAbs_EDGE); edges.More(); edges.Next())
        fillet.Add(radius, TopoDS::Edge(edges.Current()));
      fillet.Build();
      if (!fillet.IsDone()) throw std::runtime_error("Fillet failed for the supplied radius");
      shape = fillet.Shape();
    }
    if (diameter > 0) {
      const TopoDS_Shape cylinder = BRepPrimAPI_MakeCylinder(
        gp_Ax2(gp_Pnt(0, 0, -1), gp_Dir(0, 0, 1)), diameter / 2, h + 2).Shape();
      BRepAlgoAPI_Cut cut(shape, cylinder);
      if (!cut.IsDone()) throw std::runtime_error("Cylinder subtraction failed");
      shape = cut.Shape();
    }
    std::ostringstream stream;
    stream.imbue(std::locale::classic());
    BRepTools::Write(shape, stream);
    if (!stream) throw std::runtime_error("BREP serialization failed");
    return Napi::String::New(info.Env(), stream.str());
  });
}

Napi::Value TessellateSync(const Napi::CallbackInfo& info) {
  return Guard(info.Env(), [&]() -> Napi::Value {
    return MeshObject(info.Env(), Tessellate(ParseMeshInput(info)));
  });
}

class MeshWorker : public Napi::AsyncWorker {
 public:
  MeshWorker(Napi::Env env, MeshInput input)
    : Napi::AsyncWorker(env, "formwerk:tessellate"),
      deferred_(Napi::Promise::Deferred::New(env)), input_(std::move(input)) {}
  Napi::Promise Promise() const { return deferred_.Promise(); }
  void Execute() override {
    // This thread only owns C++ data; all N-API calls happen on the JS thread.
    try { mesh_ = Tessellate(input_); }
    catch (const Standard_Failure& error) { SetError(FailureMessage(error)); }
    catch (const std::exception& error) { SetError(error.what()); }
    catch (...) { SetError("Unknown tessellation failure"); }
  }
  void OnOK() override {
    try { deferred_.Resolve(MeshObject(Env(), mesh_)); }
    catch (const Napi::Error& error) { deferred_.Reject(error.Value()); }
    catch (const std::exception& error) { deferred_.Reject(Napi::Error::New(Env(), error.what()).Value()); }
  }
  void OnError(const Napi::Error& error) override { deferred_.Reject(error.Value()); }
 private:
  Napi::Promise::Deferred deferred_;
  MeshInput input_;
  Mesh mesh_;
};

Napi::Value TessellateAsync(const Napi::CallbackInfo& info) {
  return Guard(info.Env(), [&]() -> Napi::Value {
    auto worker = std::make_unique<MeshWorker>(info.Env(), ParseMeshInput(info));
    auto promise = worker->Promise();
    worker->Queue();
    worker.release(); // AsyncWorker destroys itself after completion.
    return promise;
  });
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  InitFwkern(env, exports);
  exports.Set("version", Napi::Function::New(env, [](const Napi::CallbackInfo& info) {
    return Napi::String::New(info.Env(), OCC_VERSION_COMPLETE);
  }));
  exports.Set("boxFillet", Napi::Function::New(env, BoxFillet));
  exports.Set("tessellate", Napi::Function::New(env, TessellateSync));
  exports.Set("tessellateAsync", Napi::Function::New(env, TessellateAsync));
  return exports;
}
} // namespace

NODE_API_MODULE(formwerk_native, Init)
