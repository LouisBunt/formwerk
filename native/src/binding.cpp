#include "fwkern/kernel.hpp"
#include <cmath>
#include <cstring>
#include <napi.h>
#include <Message.hxx>
#include <Message_Messenger.hxx>
#include <mutex>
namespace {
fw::Json fromJS(const Napi::Value &v, unsigned depth = 0) {
  if (depth > 64)
    throw fw::Error("ungueltige_eingabe",
                    "Anfragedaten sind zyklisch oder zu tief verschachtelt.");
  if (v.IsNull())
    return nullptr;
  if (v.IsBoolean())
    return v.As<Napi::Boolean>().Value();
  if (v.IsNumber()) {
    double n = v.As<Napi::Number>().DoubleValue();
    if (!std::isfinite(n))
      throw fw::Error("ungueltige_eingabe", "Zahlen müssen endlich sein.");
    return n;
  }
  if (v.IsString())
    return v.As<Napi::String>().Utf8Value();
  if (v.IsTypedArray()) {
    auto a = v.As<Napi::TypedArray>();
    if (a.TypedArrayType() != napi_uint8_array)
      throw fw::Error("ungueltige_eingabe",
                      "Binärdaten müssen Uint8Array sein.");
    auto b = v.As<Napi::Uint8Array>();
    return fw::Json::binary(
        std::vector<uint8_t>(b.Data(), b.Data() + b.ElementLength()));
  }
  if (v.IsArray()) {
    fw::Json a = fw::Json::array();
    auto js = v.As<Napi::Array>();
    for (uint32_t i = 0; i < js.Length(); i++)
      a.push_back(fromJS(js.Get(i), depth + 1));
    return a;
  }
  if (v.IsObject()) {
    fw::Json out = fw::Json::object();
    auto obj = v.As<Napi::Object>();
    auto keys = obj.GetPropertyNames();
    for (uint32_t i = 0; i < keys.Length(); i++) {
      auto k = keys.Get(i).As<Napi::String>().Utf8Value();
      if (!obj.Get(k).IsUndefined())
        out[k] = fromJS(obj.Get(k), depth + 1);
    }
    return out;
  }
  throw fw::Error("ungueltige_eingabe",
                  "Nicht unterstützter Datentyp in der Anfrage.");
}
Napi::Value toJS(Napi::Env env, const fw::Json &j,
                 const std::string &key = "") {
  if (j.is_binary()) {
    const auto &b = j.get_binary();
    auto a = Napi::Uint8Array::New(env, b.size());
    if (!b.empty())
      std::memcpy(a.Data(), b.data(), b.size());
    return a;
  }
  if (j.is_array()) {
    if (key == "positionen" || key == "normalen" || key == "punkte") {
      auto a = Napi::Float32Array::New(env, j.size());
      for (size_t i = 0; i < j.size(); i++)
        a[i] = j[i].get<float>();
      return a;
    }
    if (key == "indizes") {
      auto a = Napi::Uint32Array::New(env, j.size());
      for (size_t i = 0; i < j.size(); i++)
        a[i] = j[i].get<uint32_t>();
      return a;
    }
    auto a = Napi::Array::New(env, j.size());
    for (size_t i = 0; i < j.size(); i++)
      a.Set(uint32_t(i), toJS(env, j[i]));
    return a;
  }
  if (j.is_object()) {
    auto o = Napi::Object::New(env);
    for (auto i = j.begin(); i != j.end(); ++i)
      o.Set(i.key(), toJS(env, i.value(), i.key()));
    return o;
  }
  if (j.is_string())
    return Napi::String::New(env, j.get<std::string>());
  if (j.is_boolean())
    return Napi::Boolean::New(env, j.get<bool>());
  if (j.is_number())
    return Napi::Number::New(env, j.get<double>());
  return env.Null();
}
// Shared with Atomics in the adapter. Never call N-API from OCCT threads.
class WorkerProgress : public Message_ProgressIndicator {
  int32_t *control;
public:
  explicit WorkerProgress(int32_t *p) : control(p) {}
  Standard_Boolean UserBreak() override {
    return __atomic_load_n(control, __ATOMIC_SEQ_CST) != 0;
  }
  void Show(const Message_ProgressScope &, Standard_Boolean) override {
    __atomic_store_n(control + 1, int32_t(GetPosition() * 1000000), __ATOMIC_SEQ_CST);
  }
};
class RequestWorker : public Napi::AsyncWorker {
  fw::Kernel &kernel;
  std::string art, code;
  fw::Json data, result;
  fw::Id first = 0, last = 0;
  Napi::Promise::Deferred deferred;
  Napi::ObjectReference owner;
  Napi::Reference<Napi::Int32Array> controlRef;
  Handle(Message_ProgressIndicator) indicator;
public:
  RequestWorker(Napi::Env env, fw::Kernel &k, Napi::Object object,
                std::string a, fw::Json d, Napi::Int32Array control)
      : Napi::AsyncWorker(env), kernel(k), art(std::move(a)), data(std::move(d)),
        deferred(Napi::Promise::Deferred::New(env)), owner(Napi::Persistent(object)),
        controlRef(Napi::Persistent(control)), indicator(new WorkerProgress(control.Data())) {}
  Napi::Promise promise() const { return deferred.Promise(); }
  void Execute() override {
    first = kernel.checkpoint();
    try {
      result = kernel.request(art, data, indicator);
      last = kernel.checkpoint();
    } catch (const fw::Error &e) {
      code = e.code;
      SetError(e.what());
    } catch (const std::exception &e) {
      code = "kern_abgestuerzt";
      SetError(e.what());
    }
  }
  void OnOK() override {
    deferred.Resolve(toJS(Env(), {{"ergebnis", std::move(result)},
                                  {"neu", {first, last}}}));
  }
  void OnError(const Napi::Error &e) override {
    e.Set("code", code);
    deferred.Reject(e.Value());
  }
  // Endet die Umgebung (process.exit, worker.terminate, App-Ende), während Execute noch rechnet, wartet Node im
  // Aufräumen auf diese Arbeit und ruft den Abschluss erst dort – JS darf dann nicht mehr laufen. Resolve/Reject
  // scheitern, node-addon-api wirft Napi::Error, und ohne Fänger endete der Prozess mit std::terminate (SIGABRT, Exit
  // 134; npm meldet 1) – je nach Zeitpunkt, also nur gelegentlich. Mit NODE_API_SWALLOW_UNTHROWABLE_EXCEPTIONS (CMake)
  // verschluckt node-addon-api das selbst; der Fänger hier ist die zweite Sicherung: nichts melden, nur freigeben.
  void OnWorkComplete(Napi::Env env, napi_status status) override {
    try {
      Napi::AsyncWorker::OnWorkComplete(env, status);
    } catch (const Napi::Error &) {
      Destroy(); // die Basis kam vor ihrem Destroy() nicht mehr an
    }
  }
};
class NativeKernel : public Napi::ObjectWrap<NativeKernel> {
  fw::Kernel kernel;

public:
  NativeKernel(const Napi::CallbackInfo &i) : ObjectWrap(i) {}
  Napi::Value requestAsync(const Napi::CallbackInfo &i) {
    try {
      if (i.Length() != 3 || !i[0].IsString() || !i[2].IsTypedArray() ||
          i[2].As<Napi::TypedArray>().TypedArrayType() != napi_int32_array ||
          i[2].As<Napi::Int32Array>().ElementLength() != 2)
        throw fw::Error("ungueltige_eingabe", "Ungültige Worker-Anfrage.");
      auto *task = new RequestWorker(i.Env(), kernel, i.This().As<Napi::Object>(),
          i[0].As<Napi::String>().Utf8Value(), fromJS(i[1]), i[2].As<Napi::Int32Array>());
      auto promise = task->promise();
      task->Queue();
      return promise;
    } catch (const fw::Error &e) {
      auto error = Napi::Error::New(i.Env(), e.what());
      error.Set("code", e.code);
      error.ThrowAsJavaScriptException();
      return i.Env().Undefined();
    }
  }
  // Nur zwischen Anfragen aufrufen; der Host serialisiert alle Zugriffe auf Kernel.
  Napi::Value tagCounter(const Napi::CallbackInfo &i) {
    if (i.Length()) {
      double n = i[0].IsNumber() ? i[0].As<Napi::Number>().DoubleValue() : 0;
      if (!std::isfinite(n) || n < 1 || n > UINT32_MAX || std::floor(n) != n) {
        auto e = Napi::Error::New(i.Env(), "Ungültiger Tag-Zähler.");
        e.Set("code", "ungueltige_eingabe");
        e.ThrowAsJavaScriptException();
        return i.Env().Undefined();
      }
      kernel.reserveTags(static_cast<fw::Id>(n));
    }
    return Napi::Number::New(i.Env(), kernel.tagCheckpoint());
  }
  Napi::Value discard(const Napi::CallbackInfo &i) {
    kernel.discard(i[0].As<Napi::Number>().Uint32Value(),
                   i[1].As<Napi::Number>().Uint32Value());
    return i.Env().Undefined();
  }
  Napi::Value request(const Napi::CallbackInfo &i) {
    try {
      if (i.Length() != 2 || !i[0].IsString())
        throw fw::Error("ungueltige_eingabe",
                        "Erwartet werden Anfrageart und Daten.");
      return toJS(i.Env(), kernel.request(i[0].As<Napi::String>().Utf8Value(),
                                          fromJS(i[1])));
    } catch (const fw::Error &e) {
      auto err = Napi::Error::New(i.Env(), e.what());
      err.Set("code", e.code);
      err.Set("text", e.what());
      err.ThrowAsJavaScriptException();
    } catch (const std::exception &e) {
      auto err = Napi::Error::New(i.Env(), e.what());
      err.Set("code", "kern_abgestuerzt");
      err.ThrowAsJavaScriptException();
    }
    return i.Env().Undefined();
  }
  static void init(Napi::Env e, Napi::Object exports) {
    exports.Set(
        "Kernel",
        DefineClass(e, "Kernel",
                    {InstanceMethod("anfrage", &NativeKernel::request),
                     InstanceMethod("anfrageAsync", &NativeKernel::requestAsync),
                     InstanceMethod("tagZaehler", &NativeKernel::tagCounter),
                     InstanceMethod("verwerfen", &NativeKernel::discard)}));
  }
};
} // namespace
void InitFwkern(Napi::Env e, Napi::Object exports) {
  static std::once_flag quiet;
  std::call_once(quiet, [] {
    Message::DefaultMessenger()->ChangePrinters().Clear();
  });
  NativeKernel::init(e, exports);
}
