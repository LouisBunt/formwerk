// Ergebnisprüfung eines Booleans: ein Boolean liefert nie still falsche Geometrie. Dieselben
// Regeln wie spurPruefen in formwerk/src/kern2/wasm/wasmkern.ts – der Regelblock dort ist die gemeinsame Beschreibung
// (Teile, mussRand/nieRand, Reihenfolge a, b, e, d, c1, c2, Texte und details). Kurz:
// Findet OpenCascade die Schnittkurve zweier Flächen nicht oder nur halb (eine fast, aber nicht ganz achsparallele
// Ebene an einem Zylinder), entsteht ein gültiger, aber falscher Körper: abziehen ändert nichts, schneiden ist leer,
// vereinen verliert einen Körper oder legt beide überlappend hin. Geprüft wird an Punkten des Rands, gegen die übrigen
// Teile klassiert; ein Teil ist ein Volumenkörper eines Operanden.
// (a) Teil ohne Spur (keine seiner Flächen im Ergebnis, weder selbst noch über Modified): ein Randpunkt, der Rand des
//     Ergebnisses sein müsste (mussRand) → „fehlt“;
// (b) Teil unverändert (jede seiner Flächen genau so im Ergebnis): ein Randpunkt, der nicht Rand sein darf (nieRand)
//     → „nicht richtig …“;
// (e) Mengenprobe: Proben knapp innerhalb verdächtiger Teile liegen dort im Ergebnis, wo die Mengenlehre es verlangt;
// (d) mehrere Volumenkörper im Ergebnis durchdringen einander nicht;
// (c) Gefahrenzone (Ebene fast, aber nicht genau parallel zur Achse eines Zylinders oder Kegels eines anderen Operanden):
//     (c1) Randpunkte mit mussRand liegen auf dem Rand des Ergebnisses, (c2) Punkte im Innern der Ergebnisflächen mit
//     eindeutiger Herkunft sind nicht nieRand.
// Nativ anders als im WASM-Kern, mit gleicher Wirkung: als Flächenmitte dient der Punkt in der Mitte des
// Parameterbereichs (kein Schwerpunkt mit Abstandsmessung), und „getrennte Ränder“ heißt hier „Hüllen berühren sich
// nicht“ – der Abstand zweier Flächenverbünde wird nie gemessen (gemessen bis 1,7 s je Boolean).
// Innen bzw. außen heißt mindestens SPUR_ABSTAND = 1e-3 mm vom Rand (Toleranz des Körper-Klassierers), näher ist
// „Rand“ und löst nichts aus. Schlägt eine Messung fehl, lehnt die Prüfung ab („ließ sich nicht prüfen“). Nativ
// klassiert BRepClass3d_SolidClassifier statt der inneren Lösung von BRepExtrema (im WASM-Build nicht gebunden).
#include "kernel.hpp"
#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepGProp.hxx>
#include <BRepGProp_Face.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GProp_GProps.hxx>
#include <Message_ProgressScope.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListIteratorOfListOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <gp_Pnt2d.hxx>
#include <algorithm>
#include <cmath>
#include <functional>
#include <limits>
#include <map>
#include <memory>

namespace fw {
namespace {
constexpr double SPUR_ABSTAND = 1e-3; // mm = Toleranz des Körper-Klassierers
constexpr double ZONEN_RAND = 1;      // mm um eine Gefahrenzone
constexpr int SPUR_INNEN = 300;       // Rasterpunkte im Flächeninnern je Teil höchstens

enum class Lage { innen, aussen, rand };
struct NichtMessbar {}; // ein Punkt ließ sich nicht klassieren oder ein Abstand nicht messen

struct Huelle {
  double min[3] = {0, 0, 0}, max[3] = {-1, -1, -1};
  bool leer = true;
};
Huelle huelle(const TopoDS_Shape &s) {
  Bnd_Box b;
  BRepBndLib::Add(s, b, false);
  Huelle h;
  if (b.IsVoid())
    return h;
  b.Get(h.min[0], h.min[1], h.min[2], h.max[0], h.max[1], h.max[2]);
  h.leer = false;
  return h;
}
bool ueberlappen(const Huelle &a, const Huelle &b, double rand) {
  if (a.leer || b.leer)
    return false;
  for (int j = 0; j < 3; j++)
    if (a.min[j] > b.max[j] + rand || b.min[j] > a.max[j] + rand)
      return false;
  return true;
}
bool enthaelt(const Huelle &h, const gp_Pnt &p, double rand) {
  if (h.leer)
    return false;
  const double q[3] = {p.X(), p.Y(), p.Z()};
  for (int j = 0; j < 3; j++)
    if (q[j] < h.min[j] - rand || q[j] > h.max[j] + rand)
      return false;
  return true;
}
double diagonale(const Huelle &h) {
  return h.leer ? 0 : std::hypot(h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]);
}
TopoDS_Compound verbund(const std::vector<TopoDS_Shape> &teile) {
  BRep_Builder bau;
  TopoDS_Compound c;
  bau.MakeCompound(c);
  for (const auto &t : teile)
    bau.Add(c, t);
  return c;
}
std::vector<TopoDS_Shape> unterformen(const TopoDS_Shape &s, TopAbs_ShapeEnum typ) {
  TopTools_IndexedMapOfShape m;
  TopExp::MapShapes(s, typ, m);
  std::vector<TopoDS_Shape> aus;
  for (int i = 1; i <= m.Extent(); i++)
    aus.push_back(m(i));
  return aus;
}
// Fortschritt der laufenden Prüfung: jede Messung bekommt einen Schritt davon, so bricht ein Abbruch der Anfrage auch
// eine lange Abstandsrechnung ab (Kernel::request meldet dann „abgebrochen“)
thread_local Message_ProgressScope *fortschritt = nullptr;
Message_ProgressRange schritt() { return fortschritt ? fortschritt->Next() : Message_ProgressRange(); }
// Abstand einer Form zu einer zweiten bzw. einem Punkt; scheitert die Messung: NichtMessbar
double abstand(const TopoDS_Shape &a, const TopoDS_Shape &b) {
  BRepExtrema_DistShapeShape d(a, b, Extrema_ExtFlag_MIN, Extrema_ExtAlgo_Grad, schritt());
  if (!d.IsDone() || d.NbSolution() == 0)
    throw NichtMessbar{};
  return d.Value();
}
double abstand(const TopoDS_Shape &a, const gp_Pnt &p) {
  return abstand(a, BRepBuilderAPI_MakeVertex(p).Vertex());
}

// Punkte im Innern einer Fläche: n × n im Parameterbereich, nur die auf der Fläche; `nur`: nur diese Rasterplätze
// (mit `normalen`: je Punkt die äußere Normale der Fläche, Orientierung beachtet – für die Mengenprobe). Eine Fläche
// ohne begrenzten Parameterbereich oder ein nicht klassierbarer Rasterplatz ist ein Messfehler, kein Auslassen.
std::vector<gp_Pnt> flaechenPunkte(const TopoDS_Shape &flaeche, int n = 4, const std::vector<int> *nur = nullptr,
                                   std::vector<gp_Vec> *normalen = nullptr) {
  const TopoDS_Face f = TopoDS::Face(flaeche);
  double u0, u1, v0, v1;
  BRepTools::UVBounds(f, u0, u1, v0, v1);
  std::vector<gp_Pnt> aus;
  if (!std::isfinite(u0) || !std::isfinite(u1) || !std::isfinite(v0) || !std::isfinite(v1))
    throw NichtMessbar{};
  BRepAdaptor_Surface s(f);
  BRepGProp_Face gf(f);
  auto platz = [&](int g) {
    const int a = g / n, b = g % n;
    const double u = u0 + (a + 0.5) / n * (u1 - u0), v = v0 + (b + 0.5) / n * (v1 - v0);
    BRepClass_FaceClassifier fk(f, gp_Pnt2d(u, v), 1e-9);
    if (fk.State() == TopAbs_UNKNOWN)
      throw NichtMessbar{};
    if (fk.State() != TopAbs_IN && fk.State() != TopAbs_ON)
      return;
    if (!normalen) {
      aus.push_back(s.Value(u, v));
      return;
    }
    gp_Pnt p;
    gp_Vec nv;
    gf.Normal(u, v, p, nv); // nach der Orientierung der Fläche: nach außen
    if (nv.Magnitude() < 1e-12)
      return; // entartet (Pol): keine Richtung
    aus.push_back(p);
    normalen->push_back(nv.Normalized());
  };
  if (nur)
    for (int g : *nur)
      platz(g);
  else
    for (int g = 0; g < n * n; g++)
      platz(g);
  return aus;
}
// Flächeninneres mehrerer Flächen: n = √(SPUR_INNEN / Flächen), 2 … 12, zusammen höchstens SPUR_INNEN gleichmäßig
std::vector<gp_Pnt> flaechenRaster(const std::vector<TopoDS_Shape> &flaechen, std::vector<gp_Vec> *normalen = nullptr) {
  if (flaechen.empty())
    return {};
  const int n = std::max(2, std::min(12, int(std::floor(std::sqrt(double(SPUR_INNEN) / flaechen.size())))));
  const long gesamt = long(flaechen.size()) * n * n;
  const double schritt = std::max(1.0, double(gesamt) / SPUR_INNEN);
  std::map<int, std::vector<int>> wahl;
  for (long i = 0; i * schritt < gesamt; i++) {
    const long g = long(std::floor(i * schritt));
    wahl[int(g / (n * n))].push_back(int(g % (n * n)));
  }
  std::vector<gp_Pnt> aus;
  for (const auto &[f, nur] : wahl)
    for (const auto &p : flaechenPunkte(flaechen[f], n, &nur, normalen))
      aus.push_back(p);
  return aus;
}
// Randpunkte: Kantenpunkte (Enden und alle SPUR_SCHRITT, je Kante höchstens SPUR_JE_KANTE) und die Mitte jeder Fläche,
// wenn sie auf ihr liegt; zusammen höchstens SPUR_PUNKTE (gleichmäßig ausgedünnt), Ecken, Kantenmitten und
// Flächenmitten zuerst. Mit Zonen nur Punkte darin, dafür dicht (alle 0,1 mm, höchstens 100). `einer`: nur der Anfang
// der ersten Kante (getrennte Ränder).
std::vector<gp_Pnt> randPunkte(const std::vector<TopoDS_Shape> &kanten, const std::vector<TopoDS_Shape> &flaechen,
                               double diag, const std::vector<Huelle> *zonen = nullptr, bool einer = false) {
  const double schritt = zonen ? 0.1 : std::min(1.0, std::max(0.05, diag / 100));
  const int jeKante = zonen ? 2000 : 32;
  const size_t hoechstens = einer ? 1 : zonen ? 100 : 300;
  auto imBereich = [&](const Huelle &h) {
    if (!zonen)
      return true;
    for (const auto &z : *zonen)
      if (ueberlappen(h, z, ZONEN_RAND))
        return true;
    return false;
  };
  auto inZone = [&](const gp_Pnt &p) {
    if (!zonen)
      return true;
    for (const auto &z : *zonen)
      if (enthaelt(z, p, ZONEN_RAND))
        return true;
    return false;
  };
  // Gesammelt wird mit begrenztem Speicher und nur, was zählt (in der Zone): läuft eine Liste über, bleibt jeder zweite
  // Punkt und die Schrittweite verdoppelt sich – die Auswahl bleibt gleichmäßig über alle Kanten, keine wird übersprungen
  struct Auswahl {
    std::vector<gp_Pnt> punkte;
    size_t grenze, schritt = 1, zaehler = 0;
    void dazu(const gp_Pnt &p) {
      if (zaehler++ % schritt)
        return;
      punkte.push_back(p);
      if (punkte.size() < 2 * grenze)
        return;
      size_t j = 0;
      for (size_t i = 0; i < punkte.size(); i += 2)
        punkte[j++] = punkte[i];
      punkte.resize(j);
      schritt *= 2;
    }
  };
  Auswahl vorn{{}, std::max<size_t>(hoechstens, 8)}, rest{{}, std::max<size_t>(hoechstens, 8)};
  auto nimm = [&](Auswahl &liste, const gp_Pnt &p) {
    if (inZone(p))
      liste.dazu(p);
  };
  for (const auto &k : kanten) {
    const TopoDS_Edge kante = TopoDS::Edge(k);
    if (BRep_Tool::Degenerated(kante) || (zonen && !imBereich(huelle(kante))))
      continue;
    BRepAdaptor_Curve c(kante);
    const double t0 = c.FirstParameter(), t1 = c.LastParameter();
    if (!std::isfinite(t0) || !std::isfinite(t1))
      continue;
    if (einer && !zonen)
      return {c.Value(t0)}; // ein einziger Randpunkt genügt
    double laenge = 0;
    gp_Pnt vor = c.Value(t0);
    for (int j = 1; j <= 8; j++) {
      const gp_Pnt p = c.Value(t0 + (t1 - t0) * j / 8);
      laenge += vor.Distance(p);
      vor = p;
    }
    const int n = std::min(jeKante, std::max(2, int(std::ceil(laenge / schritt))));
    nimm(vorn, c.Value(t0));
    nimm(vorn, c.Value((t0 + t1) / 2));
    for (int j = 1; j < n; j++)
      if (2 * j != n)
        nimm(rest, c.Value(t0 + (t1 - t0) * j / n));
    nimm(rest, c.Value(t1));
  }
  // Flächenmitten: höchstens `hoechstens` Abstandsmessungen, gleichmäßig über die Flächen (im Bereich)
  std::vector<const TopoDS_Shape *> mitFlaeche;
  for (const auto &f : flaechen)
    if (!zonen || imBereich(huelle(f)))
      mitFlaeche.push_back(&f);
  const size_t jede = std::max<size_t>(1, (mitFlaeche.size() + hoechstens - 1) / std::max<size_t>(hoechstens, 1));
  // Mitte = Punkt in der Mitte des Parameterbereichs, wenn er auf der Fläche liegt (der Flächenschwerpunkt bräuchte
  // je Fläche eine Abstandsmessung – gemessen 24 ms an gekrümmten Flächen; das Raster deckt das Innere ohnehin ab)
  for (size_t i = 0; i < mitFlaeche.size(); i += jede)
    for (const auto &m : flaechenPunkte(*mitFlaeche[i], 1))
      if (inZone(m))
        vorn.punkte.push_back(m);
  // Ecken, Kantenmitten und Flächenmitten bleiben vollständig (bis zur Grenze), ausgedünnt wird nur der Rest – ein
  // Loch mitten in einer Wand zeigt nur ihre Flächenmitte (Volumenbilanz Fall 1412)
  auto duenn = [](const std::vector<gp_Pnt> &liste, size_t zahl) {
    if (liste.size() <= zahl)
      return liste;
    std::vector<gp_Pnt> aus;
    const double s = double(liste.size()) / zahl;
    for (size_t i = 0; i < zahl; i++)
      aus.push_back(liste[size_t(i * s)]);
    return aus;
  };
  std::vector<gp_Pnt> aus = duenn(vorn.punkte, hoechstens);
  for (const auto &p : duenn(rest.punkte, hoechstens - aus.size()))
    aus.push_back(p);
  return aus;
}

// Getrennte Ränder: je Randhülle (Shell) des Körpers ein Punkt (Anfang ihrer ersten Kante) – ein hohler Körper hat
// eine äußere und eine innere Hülle, jede kann für sich falsch liegen
std::vector<gp_Pnt> einerJeHuelle(const TopoDS_Shape &koerper) {
  std::vector<gp_Pnt> aus;
  for (const auto &huelleForm : unterformen(koerper, TopAbs_SHELL))
    for (const auto &p : randPunkte(unterformen(huelleForm, TopAbs_EDGE), unterformen(huelleForm, TopAbs_FACE), 0, nullptr, true))
      aus.push_back(p);
  return aus;
}

// Ein Teil: Volumenkörper k (von `von`) des Operanden x (0 = Ziel, 1 … n = Werkzeuge)
struct Teil {
  int x = 0, k = 0, von = 1;
  TopoDS_Shape koerper;
  std::vector<TopoDS_Shape> flaechen, kanten;
  Huelle h;
  std::unique_ptr<BRepClass3d_SolidClassifier> klassierer;
  bool ohneSpur = false, unveraendert = false;
  Lage klasse(const gp_Pnt &p) {
    if (!enthaelt(h, p, SPUR_ABSTAND))
      return Lage::aussen;
    if (!klassierer)
      klassierer = std::make_unique<BRepClass3d_SolidClassifier>(koerper);
    klassierer->Perform(p, SPUR_ABSTAND);
    switch (klassierer->State()) {
    case TopAbs_IN:
      return Lage::innen;
    case TopAbs_OUT:
      return Lage::aussen;
    case TopAbs_ON:
      return Lage::rand;
    default:
      throw NichtMessbar{};
    }
  }
};

struct Pruefung {
  const std::string &art; // vereinen | abziehen | schneiden
  int n;                  // Zahl der Werkzeuge
  const std::function<void()> &abbruch;
  std::vector<Teil> teile;

  // innen(G) = in einem Teil der Gruppe innen; außen(G) = bei allen außen (leere Gruppe: außen)
  bool innen(bool ziel, size_t ohne, const gp_Pnt &p) {
    for (size_t j = 0; j < teile.size(); j++)
      if (j != ohne && (teile[j].x == 0) == ziel && teile[j].klasse(p) == Lage::innen)
        return true;
    return false;
  }
  bool aussen(bool ziel, size_t ohne, const gp_Pnt &p) {
    for (size_t j = 0; j < teile.size(); j++)
      if (j != ohne && (teile[j].x == 0) == ziel && teile[j].klasse(p) != Lage::aussen)
        return false;
    return true;
  }
  // p liegt auf dem Rand von Teil K: muss es Rand des Ergebnisses sein?
  bool mussRand(size_t K, const gp_Pnt &p) {
    if (art == "vereinen")
      return aussen(true, K, p) && aussen(false, K, p);
    if (teile[K].x == 0)
      return aussen(true, K, p) && (art == "abziehen" ? aussen(false, K, p) : innen(false, K, p));
    return innen(true, K, p) && aussen(false, K, p);
  }
  // p liegt auf dem Rand des Ergebnisses und stammt von Teil K: darf es dort nicht Rand sein?
  bool nieRand(size_t K, const gp_Pnt &p) {
    if (art == "vereinen")
      return innen(true, K, p) || innen(false, K, p);
    if (teile[K].x == 0)
      return innen(true, K, p) || (art == "abziehen" ? innen(false, K, p) : aussen(false, K, p));
    return aussen(true, K, p) || innen(false, K, p);
  }
  // (e) Wo muss eine Probe p knapp innerhalb von Teil K im Ergebnis liegen? `entschieden` = false, wenn p zu einem
  // anderen Teil auf dem Rand liegt (dann fällt die Probe weg)
  bool erwartetInR(size_t K, const gp_Pnt &p, bool &entschieden) {
    entschieden = true;
    for (size_t j = 0; j < teile.size(); j++)
      if (j != K && teile[j].klasse(p) == Lage::rand) {
        entschieden = false;
        return false;
      }
    if (art == "vereinen")
      return true;
    if (teile[K].x == 0)
      return art == "abziehen" ? aussen(false, K, p) : innen(false, K, p);
    return art == "abziehen" ? false : innen(true, K, p);
  }
  std::string fehlt(int x) const {
    if (art == "abziehen")
      return x == 0 ? "ist beim Abziehen verloren gegangen" : "hat nichts abgezogen, obwohl es den Körper schneidet";
    if (art == "vereinen")
      return x == 0 ? "ist beim Vereinen verloren gegangen" : "fehlt im vereinigten Körper";
    return "fehlt im Schnitt, obwohl sich beide überlappen";
  }
  std::string falsch() const {
    return art == "abziehen" ? "ist nicht richtig abgezogen"
           : art == "vereinen" ? "ist nicht richtig vereinigt"
                               : "ist nicht richtig geschnitten";
  }
  Error meldung(int x, const Teil *teil, const std::string &wie) const {
    const std::string welcher =
        teil && teil->von > 1 ? " (Teil " + std::to_string(teil->k + 1) + " von " + std::to_string(teil->von) + ")" : "";
    const std::string wer =
        (x == 0 ? std::string("Der Körper") : "Werkzeug " + std::to_string(x) + " von " + std::to_string(n)) + welcher;
    Json details = {{"operand", x == 0 ? "ziel" : "werkzeug"}};
    if (x > 0) {
      details["werkzeug"] = x;
      details["werkzeuge"] = n;
    }
    if (teil && teil->von > 1) {
      details["teil"] = teil->k + 1;
      details["teile"] = teil->von;
    }
    return Error("geometrie_fehlgeschlagen",
                 wer + " " + wie +
                     " – Formwerk hat die Schnittkante nicht (ganz) gefunden, meist an einer Fläche, die um einen "
                     "winzigen Winkel schräg steht. Das Werkzeug ein wenig verschieben oder drehen.",
                 details);
  }
  // (a)/(b): Randpunkte von K – einer, wenn sein Rand von dem jedes anderen Teils getrennt ist, sonst dicht und mit dem
  // Innern der Flächen, die einem anderen Teil nahe kommen
  template <class F> bool punkteVon(size_t K, F pruefe) {
    Teil &t = teile[K];
    // Getrennt heißt: die Hülle von K berührt keine andere. Ob sich die Ränder bei überlappenden Hüllen wirklich
    // nahekommen, wird nicht gemessen (Abstand zweier Flächenverbünde: gemessen 1,7 s an einem gerändelten Knopf) –
    // dann wird dicht abgetastet, das kostet nur Punktklassierungen
    bool getrennt = true;
    for (size_t j = 0; j < teile.size() && getrennt; j++)
      if (j != K && ueberlappen(t.h, teile[j].h, SPUR_ABSTAND))
        getrennt = false;
    auto irgendeiner = [&](const std::vector<gp_Pnt> &punkte) {
      for (const auto &p : punkte) {
        abbruch();
        if (pruefe(K, p))
          return true;
      }
      return false;
    };
    if (getrennt)
      return irgendeiner(einerJeHuelle(t.koerper));
    if (irgendeiner(randPunkte(t.kanten, t.flaechen, diagonale(t.h))))
      return true;
    std::vector<TopoDS_Shape> nahe;
    for (const auto &f : t.flaechen) {
      const Huelle hf = huelle(f);
      for (size_t j = 0; j < teile.size(); j++)
        if (j != K && ueberlappen(hf, teile[j].h, SPUR_ABSTAND)) {
          nahe.push_back(f);
          break;
        }
    }
    return irgendeiner(flaechenRaster(nahe));
  }
};

// Gefahrenzonen: Ebene eines Operanden fast, aber nicht genau parallel zur Achse eines Zylinders oder Kegels eines
// anderen (1e-10 < |n·a| ≤ sin 1e-3), deren Hüllen sich berühren – der Schnitt beider Hüllen. Die Hüllen der Flächen
// werden erst gebraucht, wenn ein Paar fast parallel ist (bei den allermeisten Booleans nie – der schnelle Weg bleibt
// ohne Hüllenrechnung)
std::vector<Huelle> gefahrZonen(const std::vector<TopoDS_Shape> &operanden) {
  struct Richtung {
    gp_Dir d;
    TopoDS_Shape f;
    Huelle h;
    bool hat = false;
    const Huelle &huelleDavon() {
      if (!hat) {
        h = huelle(f);
        hat = true;
      }
      return h;
    }
  };
  std::vector<std::vector<Richtung>> ebenen(operanden.size()), achsen(operanden.size());
  for (size_t i = 0; i < operanden.size(); i++)
    for (const auto &fl : unterformen(operanden[i], TopAbs_FACE)) {
      BRepAdaptor_Surface a(TopoDS::Face(fl), false);
      switch (a.GetType()) {
      case GeomAbs_Plane:
        ebenen[i].push_back({a.Plane().Axis().Direction(), fl});
        break;
      case GeomAbs_Cylinder:
        achsen[i].push_back({a.Cylinder().Axis().Direction(), fl});
        break;
      case GeomAbs_Cone:
        achsen[i].push_back({a.Cone().Axis().Direction(), fl});
        break;
      default:
        break;
      }
    }
  const double grenze = std::sin(1e-3);
  std::vector<Huelle> zonen;
  for (size_t i = 0; i < operanden.size(); i++)
    for (size_t j = 0; j < operanden.size(); j++) {
      if (i == j)
        continue;
      for (auto &z : achsen[j])
        for (auto &e : ebenen[i]) {
          const double c = std::abs(e.d.Dot(z.d));
          if (!(c > 1e-10 && c <= grenze))
            continue;
          const Huelle &he = e.huelleDavon(), &hz = z.huelleDavon();
          Huelle h;
          h.leer = he.leer || hz.leer;
          for (int k = 0; k < 3 && !h.leer; k++) {
            h.min[k] = std::max(he.min[k], hz.min[k]);
            h.max[k] = std::min(he.max[k], hz.max[k]);
            if (h.min[k] > h.max[k] + 1e-3)
              h.leer = true;
          }
          if (!h.leer)
            zonen.push_back(h);
        }
    }
  return zonen;
}

// Bilder einer Eingangsfläche im Ergebnis: sie selbst (IsSame) und was die Historie aus ihr gemacht hat (Modified)
template <class F>
void bilder(const TopoDS_Shape &f, BRepBuilderAPI_MakeShape &historie, const TopTools_IndexedMapOfShape &ergebnis,
            F mit) {
  if (ergebnis.Contains(f))
    mit(f);
  for (TopTools_ListIteratorOfListOfShape it(historie.Modified(f)); it.More(); it.Next())
    if (it.Value().ShapeType() == TopAbs_FACE && ergebnis.Contains(it.Value()))
      mit(it.Value());
}
} // namespace

void booleanPruefen(const std::string &art, const TopoDS_Shape &ziel, const std::vector<TopoDS_Shape> &werkzeuge,
                    BRepBuilderAPI_MakeShape &historie, const TopoDS_Shape &ergebnis,
                    const std::function<void()> &abbruch, const Message_ProgressRange &bereich,
                    const std::function<bool(const TopoDS_Shape &)> &steht) {
  std::vector<TopoDS_Shape> operanden = {ziel};
  operanden.insert(operanden.end(), werkzeuge.begin(), werkzeuge.end());
  Pruefung pr{art, int(werkzeuge.size()), abbruch, {}};
  TopTools_IndexedMapOfShape ergebnisFlaechen;
  TopExp::MapShapes(ergebnis, TopAbs_FACE, ergebnisFlaechen);
  // Schnellprüfung: Teile ohne Spur bzw. unverändert – nur Karten und Historie, keine Messung
  for (int x = 0; x < int(operanden.size()); x++) {
    const auto koerper = unterformen(operanden[x], TopAbs_SOLID);
    for (int k = 0; k < int(koerper.size()); k++) {
      Teil t;
      t.x = x;
      t.k = k;
      t.von = int(koerper.size());
      t.koerper = koerper[k];
      t.flaechen = unterformen(t.koerper, TopAbs_FACE);
      t.kanten = unterformen(t.koerper, TopAbs_EDGE);
      t.h = huelle(t.koerper);
      if (!t.flaechen.empty()) {
        bool spur = false, alle = true;
        for (const auto &f : t.flaechen) {
          bilder(f, historie, ergebnisFlaechen, [&](const TopoDS_Shape &) { spur = true; });
          // „steht selbst im Ergebnis“: dieselbe Teilform – oder, wo das Ergebnis keine Teilform mit den Operanden teilt
          // (ein von außen gereichtes Ergebnis im Test-Einstieg), die Frage des Aufrufers
          alle = alle && (steht ? steht(f) : ergebnisFlaechen.Contains(f));
        }
        t.ohneSpur = !spur;
        t.unveraendert = alle;
      }
      pr.teile.push_back(std::move(t));
    }
  }
  if (pr.teile.empty())
    return; // ohne Volumenkörper keine Teile, keine Prüfung
  const std::vector<TopoDS_Shape> ergebnisKoerper = unterformen(ergebnis, TopAbs_SOLID);
  const std::vector<Huelle> zonen = gefahrZonen(operanden);
  const bool verdacht = std::any_of(pr.teile.begin(), pr.teile.end(), [](const Teil &t) { return t.ohneSpur || t.unveraendert; });
  if (!verdacht && zonen.empty() && ergebnisKoerper.size() < 2)
    return;
  Message_ProgressScope schritte(bereich, nullptr, 1e6);
  struct Fortschritt {
    explicit Fortschritt(Message_ProgressScope *s) { fortschritt = s; }
    ~Fortschritt() { fortschritt = nullptr; }
  } setzen(&schritte);
  try {
    // (a) Teile ohne Spur, (b) unveränderte Teile
    for (size_t K = 0; K < pr.teile.size(); K++)
      if (pr.teile[K].ohneSpur && pr.punkteVon(K, [&](size_t k, const gp_Pnt &p) { return pr.mussRand(k, p); }))
        throw pr.meldung(pr.teile[K].x, &pr.teile[K], pr.fehlt(pr.teile[K].x));
    for (size_t K = 0; K < pr.teile.size(); K++)
      if (pr.teile[K].unveraendert && pr.punkteVon(K, [&](size_t k, const gp_Pnt &p) { return pr.nieRand(k, p); }))
        throw pr.meldung(pr.teile[K].x, &pr.teile[K], pr.falsch());
    // (e) Mengenprobe: Proben knapp innerhalb jedes Teils ohne Spur bzw. unverändert (Rasterpunkte seiner Flächen, um
    // 4·SPUR_ABSTAND gegen die äußere Normale versetzt, nur solche innen in K, höchstens 32) müssen dort im Ergebnis
    // liegen, wo die Mengenlehre es verlangt – deckungsgleiche Operanden, deren Randpunkte alle „Rand“ sind, fallen so auf
    {
      std::vector<std::unique_ptr<BRepClass3d_SolidClassifier>> rk(ergebnisKoerper.size());
      std::vector<Huelle> rh;
      for (const auto &k : ergebnisKoerper)
        rh.push_back(huelle(k));
      auto inR = [&](const gp_Pnt &p, bool &entschieden) {
        entschieden = true;
        bool rand = false;
        for (size_t i = 0; i < ergebnisKoerper.size(); i++) {
          if (!enthaelt(rh[i], p, SPUR_ABSTAND))
            continue;
          if (!rk[i])
            rk[i] = std::make_unique<BRepClass3d_SolidClassifier>(ergebnisKoerper[i]);
          rk[i]->Perform(p, SPUR_ABSTAND);
          switch (rk[i]->State()) {
          case TopAbs_IN:
            return true;
          case TopAbs_ON:
            rand = true;
            break;
          case TopAbs_OUT:
            break;
          default:
            throw NichtMessbar{};
          }
        }
        entschieden = !rand;
        return false;
      };
      constexpr double PROBE_TIEFE = 4 * SPUR_ABSTAND;
      constexpr size_t PROBEN = 32;
      for (size_t K = 0; K < pr.teile.size(); K++) {
        Teil &t = pr.teile[K];
        if (!t.ohneSpur && !t.unveraendert)
          continue;
        std::vector<gp_Vec> normalen;
        const auto punkte = flaechenRaster(t.flaechen, &normalen);
        std::vector<gp_Pnt> proben;
        for (size_t i = 0; i < punkte.size(); i++) {
          const gp_Pnt p = punkte[i].Translated(-PROBE_TIEFE * normalen[i]);
          if (t.klasse(p) == Lage::innen)
            proben.push_back(p);
        }
        const double s = std::max(1.0, double(proben.size()) / PROBEN);
        for (double i = 0; size_t(i) < proben.size(); i += s) {
          const gp_Pnt &p = proben[size_t(i)];
          pr.abbruch();
          bool sollEntschieden = false, istEntschieden = false;
          const bool soll = pr.erwartetInR(K, p, sollEntschieden);
          if (!sollEntschieden)
            continue;
          const bool ist = inR(p, istEntschieden);
          if (istEntschieden && soll != ist)
            throw pr.meldung(t.x, &t, t.ohneSpur ? pr.fehlt(t.x) : pr.falsch());
        }
      }
    }
    // (d) mehrere Volumenkörper im Ergebnis durchdringen einander nicht
    if (ergebnisKoerper.size() >= 2) {
      std::vector<Huelle> huellen;
      for (const auto &k : ergebnisKoerper)
        huellen.push_back(huelle(k));
      for (size_t i = 0; i < ergebnisKoerper.size(); i++) {
        std::unique_ptr<BRepClass3d_SolidClassifier> klassierer;
        auto drin = [&](const gp_Pnt &p) {
          pr.abbruch();
          if (!klassierer)
            klassierer = std::make_unique<BRepClass3d_SolidClassifier>(ergebnisKoerper[i]);
          klassierer->Perform(p, SPUR_ABSTAND);
          if (klassierer->State() == TopAbs_UNKNOWN)
            throw NichtMessbar{};
          return klassierer->State() == TopAbs_IN;
        };
        for (size_t j = 0; j < ergebnisKoerper.size(); j++) {
          if (i == j || !ueberlappen(huellen[i], huellen[j], SPUR_ABSTAND))
            continue;
          const auto kanten = unterformen(ergebnisKoerper[j], TopAbs_EDGE);
          const auto flaechen = unterformen(ergebnisKoerper[j], TopAbs_FACE);
          // die Hüllen berühren sich (oben geprüft): dicht abtasten, ohne den Abstand der Ränder zu messen
          for (const auto &p : randPunkte(kanten, flaechen, diagonale(huellen[j])))
            if (drin(p))
              throw pr.meldung(0, nullptr, pr.falsch());
          std::vector<TopoDS_Shape> nahe;
          for (const auto &f : flaechen)
            if (ueberlappen(huelle(f), huellen[i], SPUR_ABSTAND))
              nahe.push_back(f);
          for (const auto &p : flaechenRaster(nahe))
            if (drin(p))
              throw pr.meldung(0, nullptr, pr.falsch());
        }
      }
    }
    // (c) nur in den Gefahrenzonen (1 mm Rand)
    if (!zonen.empty() && ergebnisFlaechen.Extent()) {
      auto zoneTrifft = [&](const Huelle &h) {
        return std::any_of(zonen.begin(), zonen.end(), [&](const Huelle &z) { return ueberlappen(h, z, ZONEN_RAND); });
      };
      auto inZone = [&](const gp_Pnt &p) {
        return std::any_of(zonen.begin(), zonen.end(), [&](const Huelle &z) { return enthaelt(z, p, ZONEN_RAND); });
      };
      std::vector<TopoDS_Shape> alleR;
      for (int i = 1; i <= ergebnisFlaechen.Extent(); i++)
        alleR.push_back(ergebnisFlaechen(i));
      BRepExtrema_DistShapeShape aufR;
      aufR.LoadS1(verbund(alleR));
      auto liegtAufR = [&](const gp_Pnt &p) {
        aufR.LoadS2(BRepBuilderAPI_MakeVertex(p).Vertex());
        if (!aufR.Perform(schritt()) || !aufR.IsDone() || aufR.NbSolution() == 0)
          throw NichtMessbar{};
        return aufR.Value() <= SPUR_ABSTAND;
      };
      // (c1) Randpunkte jedes Teils in der Zone, die Rand des Ergebnisses sein müssen, liegen auch darauf
      for (size_t K = 0; K < pr.teile.size(); K++) {
        const Teil &t = pr.teile[K];
        if (t.flaechen.empty() || !zoneTrifft(t.h))
          continue;
        for (const auto &p : randPunkte(t.kanten, t.flaechen, 0, &zonen)) {
          pr.abbruch();
          if (pr.mussRand(K, p) && !liegtAufR(p))
            throw pr.meldung(t.x, &t, t.ohneSpur ? pr.fehlt(t.x) : pr.falsch());
        }
      }
      // (c2) Ergebnisflächen in der Zone: Herkunft (eindeutig, genau ein Teil), Punkte in ihrem Innern
      std::map<int, long> herkunft; // Index der Ergebnisfläche → Teil (−1: mehrere)
      for (size_t K = 0; K < pr.teile.size(); K++)
        for (const auto &f : pr.teile[K].flaechen)
          bilder(f, historie, ergebnisFlaechen, [&](const TopoDS_Shape &g) {
            const int i = ergebnisFlaechen.FindIndex(g);
            const auto it = herkunft.find(i);
            herkunft[i] = it != herkunft.end() && it->second != long(K) ? -1 : long(K);
          });
      for (const auto &[i, K] : herkunft) {
        if (K < 0)
          continue;
        const TopoDS_Shape &f = ergebnisFlaechen(i);
        if (!zoneTrifft(huelle(f)))
          continue;
        for (const auto &p : flaechenPunkte(f)) {
          pr.abbruch();
          if (inZone(p) && pr.nieRand(size_t(K), p))
            throw pr.meldung(pr.teile[K].x, &pr.teile[K], pr.falsch());
        }
      }
    }
  } catch (const NichtMessbar &) {
    throw Error("geometrie_fehlgeschlagen",
                "Das Ergebnis ließ sich nicht prüfen – eine Messung daran schlug fehl, darum liefert Formwerk es "
                "nicht. Das Werkzeug ein wenig verschieben oder drehen.",
                Json{{"pruefung", "nicht_messbar"}});
  }
}
} // namespace fw
