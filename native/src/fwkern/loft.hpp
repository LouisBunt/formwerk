// loft.hpp – nativer Loft (BRepOffsetAPI_ThruSections) durch mehrere geschlossene Querschnitte.
// C++17-Gegenstück zu loft.mjs (WASM). Gleiche Validierung, gleiche deutschen Meldungen, gleiche Naht-/Orientierungsregel
// (Version 2, siehe AENDERUNGEN.md: lokale Windungskette, exakte Nahtausrichtung, Rotationstransport, Plausibilität,
// skalenrelative Toleranzen). Standalone: hängt nur von OpenCascade (>= 7.6) und der C++-Standardbibliothek ab.
#pragma once
#include <TopoDS_Shape.hxx>
#include <array>
#include <string>
#include <vector>

struct Querschnitt {
  enum Art { Ellipse, Spline };
  Art art = Ellipse; // (loft.mjs: Feld "art"; hier zuerst, damit Aggregat-Initialisierung {Querschnitt::Ellipse, ...} geht)
  std::array<double, 3> mitte{}, normale{}, xAchse{}; // nur Ellipse
  double a = 0, b = 0;                                 // Halbachsen: a längs xAchse, b senkrecht dazu (nur Ellipse)
  std::vector<std::array<double, 3>> punkte;           // nur Spline: periodisch, Startpunkt NICHT am Ende wiederholen
};

// Zusatzoptionen / Rückgabeinfos (Entsprechung zu optionen bzw. Rückgabeobjekt von loft.mjs)
struct LoftOptionen {
  bool solid = true;
  bool ruled = false;
  bool glatt = true;                 // SetSmoothing
  bool kompatibilitaetPruefen = false; // CheckCompatibility
  double approxTol = 0;              // ThruSections-Toleranz; 0 = automatisch 5e-8·D (D = Modelldiagonale), sonst fester Wert > 0 (siehe loft.mjs)
  bool strikt = false;               // NUR NATIV: true => ungültiges/unplausibles Ergebnis wird zum Fehler (JS meldet nur gueltig=false)
};
struct LoftInfo {
  bool gueltig = false;      // brepGueltig && (bei solid: Volumen > 0 && plausibel)
  bool brepGueltig = false;  // reines BRepCheck_Analyzer-Ergebnis
  bool plausibel = true;     // Volumen > 0 und 0,5…2 × volumenReferenz (nur solid; Shell: true)
  double volumen = 0;        // nur bei solid (JS: null bei Shell; hier hatVolumen=false)
  bool hatVolumen = false;
  double volumenReferenz = 0; // Σ Δh·(A1+A2)/2 (Δh = Schwerpunktabstand entlang der mittleren Normalen)
  double flaeche = 0;
  std::vector<bool> orientierungKorrigiert;
  std::vector<std::array<double, 3>> naehte; // Nahtpunkt je Querschnitt (Weltkoordinaten)
  std::vector<std::string> hinweise;
};

// Plausibilität eines Volumens: > 0, endlich und (bei referenz > 0) zwischen 0,5× und 2× referenz.
bool loftVolumenPlausibel(double volumen, double referenz);

// Rückgabe: Shape (Solid bzw. Shell/Compound von ThruSections); bei Fehler leeres (IsNull) Shape, deutsche Meldung in fehler
// und *info auf Standardwerte zurückgesetzt. Bei Erfolg ist fehler leer. Wie loft.mjs: BRepCheck-/Plausibilitäts-Ungültigkeit ist
// kein Fehler (siehe LoftOptionen::strikt / LoftInfo::gueltig). Speicher: Shapes sind OCCT-Handles/RAII – kein manuelles delete nötig.
TopoDS_Shape loftBauenEx(const std::vector<Querschnitt> &q, const LoftOptionen &opt, std::string &fehler, LoftInfo *info = nullptr);
TopoDS_Shape loftBauen(const std::vector<Querschnitt> &q, bool solid, bool ruled, std::string &fehler);
