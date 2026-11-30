// Exportformate (so breit wie der Import) – rein, ohne Abhängigkeiten (befehle/fassung.ts hat selbst keine), damit
// auch das Fern-Protokoll (Endungen, Formatwahl) und die Tests sie laden können.
//
// Drei Arten:
//  - koerper: exakte B-Rep-Geometrie über den Kern (STEP, IGES, BREP) – nur Körper, Netzkörper nicht.
//  - netz: Dreiecksnetze (3MF, STL, OBJ, PLY, AMF, glTF, GLB) – Körper (tesselliert) und Netzkörper.
//  - skizze: 2D-Umrisse (SVG, DXF) – gewählte Kurven, eine ebene Fläche oder der Schnitt mit einer Ebene.
// Einheit: STL/OBJ/PLY/SVG/DXF haben keine bzw. eine frei wählbare Einheit (die Zahlen werden umgerechnet); 3MF/AMF bleiben
// in Millimetern (Slicer lesen das unit-Attribut nicht zuverlässig), glTF ist laut Norm in Metern mit Y oben,
// STEP/IGES/BREP schreibt der Kern in Millimetern.
// Flach legen gibt es für 3MF/STL/OBJ/PLY/AMF, die Feinheit für alle Netzformate.

import { inGefuehrt } from "../befehle/fassung.ts";
import { tr } from "../sprache/sprache.ts";

export type ExportFormat = "3mf" | "stl" | "obj" | "ply" | "amf" | "gltf" | "glb" | "step" | "iges" | "brep" | "svg" | "dxf";
export type ExportArt = "koerper" | "netz" | "skizze";
export type ExportEinheit = "mm" | "cm" | "m" | "zoll";
export type Feinheit = "normal" | "fein" | "sehrFein";

export interface FormatInfo {
  id: ExportFormat;
  name: string; // Knopf/Liste
  endung: string; // Vorgabe für den Dateinamen
  endungen: readonly string[]; // alle, die dieses Format meinen
  art: ExportArt;
  flach: boolean; // „Flach legen“ wählbar (je Exporteinheit druckOben nach oben, angeordnet)
  einheit: boolean; // Einheit wählbar
  beschreibung: string;
}

export const EXPORT_FORMATE: readonly FormatInfo[] = Object.freeze([
  { id: "3mf", name: "3MF", endung: ".3mf", endungen: [".3mf"], art: "netz", flach: true, einheit: false, beschreibung: tr("Für den Slicer: je Exporteinheit ein Objekt, mm") },
  { id: "stl", name: "STL", endung: ".stl", endungen: [".stl"], art: "netz", flach: true, einheit: true, beschreibung: tr("Binäres STL, alle Teile in einer Datei (oder je Objekt eine)") },
  { id: "obj", name: "OBJ", endung: ".obj", endungen: [".obj"], art: "netz", flach: true, einheit: true, beschreibung: tr("Wavefront OBJ, Z oben, je Teil ein Objekt (o)") },
  { id: "ply", name: "PLY", endung: ".ply", endungen: [".ply"], art: "netz", flach: true, einheit: true, beschreibung: tr("Binäres PLY (little endian), verschweißte Eckpunkte") },
  { id: "amf", name: "AMF", endung: ".amf", endungen: [".amf"], art: "netz", flach: true, einheit: false, beschreibung: tr("Additive Manufacturing Format (XML, mm), je Exporteinheit ein Objekt – für Slicer") },
  { id: "glb", name: "GLB", endung: ".glb", endungen: [".glb"], art: "netz", flach: false, einheit: false, beschreibung: tr("glTF binär – Meter, Y oben (glTF-Norm), je Teil ein Knoten") },
  { id: "gltf", name: "glTF", endung: ".gltf", endungen: [".gltf"], art: "netz", flach: false, einheit: false, beschreibung: tr("glTF als Text mit eingebetteten Daten – Meter, Y oben") },
  { id: "step", name: "STEP", endung: ".step", endungen: [".step", ".stp"], art: "koerper", flach: false, einheit: false, beschreibung: tr("Exakte Form für andere CAD-Programme, Montagestellung") },
  { id: "iges", name: "IGES", endung: ".igs", endungen: [".igs", ".iges"], art: "koerper", flach: false, einheit: false, beschreibung: tr("Exakte Form für ältere CAD-Programme – nur in der Desktop-App") },
  { id: "brep", name: "BREP", endung: ".brep", endungen: [".brep", ".brp"], art: "koerper", flach: false, einheit: false, beschreibung: tr("OpenCascade-BREP, verlustfrei") },
  { id: "svg", name: "SVG", endung: ".svg", endungen: [".svg"], art: "skizze", flach: false, einheit: true, beschreibung: tr("2D-Umriss: gewählte Kurven, eine ebene Fläche oder Schnitt mit einer Ebene") },
  { id: "dxf", name: "DXF", endung: ".dxf", endungen: [".dxf"], art: "skizze", flach: false, einheit: true, beschreibung: tr("2D-Umriss als DXF (2000, Linien, Kreisbögen und Kreise) – für Laser, Fräse, andere CAD") },
] satisfies FormatInfo[]);

export const FORMAT_IDS = EXPORT_FORMATE.map((f) => f.id) as readonly ExportFormat[];
export const formatInfo = (f: ExportFormat): FormatInfo => EXPORT_FORMATE.find((x) => x.id === f)!;
export const istExportFormat = (f: unknown): f is ExportFormat => typeof f === "string" && (FORMAT_IDS as readonly string[]).includes(f);

// Endung (klein, mit Punkt) → Format; alle erlaubten Export-Endungen (Fern-Pfadprüfung)
export const EXPORT_FORMAT_VON_ENDUNG: Readonly<Record<string, ExportFormat>> = Object.freeze(Object.fromEntries(EXPORT_FORMATE.flatMap((f) => f.endungen.map((e) => [e, f.id]))));
export const EXPORT_ENDUNGEN: readonly string[] = Object.freeze(EXPORT_FORMATE.flatMap((f) => f.endungen));

// Faktor mm → Einheit (Zahl in der Datei = mm · faktor)
export const EINHEIT_FAKTOR: Readonly<Record<ExportEinheit, number>> = Object.freeze({ mm: 1, cm: 0.1, m: 0.001, zoll: 1 / 25.4 });
export const EINHEIT_NAMEN: Readonly<Record<ExportEinheit, string>> = Object.freeze({ mm: "mm", cm: "cm", m: "m", zoll: tr("Zoll") });
export const EINHEITEN = Object.keys(EINHEIT_FAKTOR) as ExportEinheit[];
export const istEinheit = (e: unknown): e is ExportEinheit => typeof e === "string" && Object.hasOwn(EINHEIT_FAKTOR, e);

// Feinheit der Vernetzung (nur B-Rep-Körper in Netzformaten): Netzqualität des Kerns (kern2/protokoll.ts Qualitaet)
export const FEINHEITEN: readonly Feinheit[] = Object.freeze(["normal", "fein", "sehrFein"]);
export const FEINHEIT_NAMEN: Readonly<Record<Feinheit, string>> = Object.freeze({ normal: tr("normal"), fein: tr("fein"), sehrFein: tr("sehr fein") });
export const FEINHEIT_QUALITAET: Readonly<Record<Feinheit, "export" | "fein" | "sehrFein">> = Object.freeze({ normal: "export", fein: "fein", sehrFein: "sehrFein" });
export const FEINHEIT_HINWEIS: Readonly<Record<Feinheit, string>> = Object.freeze({
  normal: tr("Rundungen weichen bis 0,02 % der Größe ab (8°) – kleine Dateien"),
  fein: tr("höchstens 0,01 mm und 5° – Bohrungen und Rundungen sauber"),
  sehrFein: tr("höchstens 0,002 mm und 3° – große Dateien"),
});
// Werkstatt, Werkbank und Klassisch behalten ihre Wörter (B-Rep, Kern, Sehnenfehler), „Geführt“ zeigt die Texte oben
// (befehle/fassung.ts). Die Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese
// Konstante nicht. Die Tooltips liest die Befehlskarte über formatBeschreibung und feinheitHinweis.
const WERKSTATT_TEXTE: { formate: Partial<Record<ExportFormat, string>>; feinheit: Partial<Record<Feinheit, string>> } = {
  formate: { step: tr("Exakte Geometrie (B-Rep) für andere CAD-Programme, Montagestellung"), iges: tr("Exakte Geometrie für ältere CAD-Programme – nur mit dem nativen Kern (Desktop)") },
  feinheit: { normal: tr("Sehnenfehler 0,02 % der Größe, 8° – kleine Dateien") },
};
// Tooltip eines Formats bzw. einer Feinheit, wie die gewählte Anordnung ihn zeigt
export const formatBeschreibung = (f: FormatInfo): string => (inGefuehrt() ? f.beschreibung : (WERKSTATT_TEXTE.formate[f.id] ?? f.beschreibung));
export const feinheitHinweis = (f: Feinheit): string => (inGefuehrt() ? FEINHEIT_HINWEIS[f] : (WERKSTATT_TEXTE.feinheit[f] ?? FEINHEIT_HINWEIS[f]));
export const istFeinheit = (f: unknown): f is Feinheit => typeof f === "string" && (FEINHEITEN as readonly string[]).includes(f);

// Dateiname aus einem Objekt- oder Projektnamen: Zeichen, die Dateisysteme nicht mögen, werden zu „_“
export const dateiName = (name: string, f: ExportFormat): string => `${(name.trim() || tr("Formwerk-Teil")).replace(/[^\wäöüÄÖÜß .()-]/g, "_").slice(0, 120)}${formatInfo(f).endung}`;

// Mehrere Dateien mit demselben Namen (zwei Teile „Deckel“): „Deckel.stl“, „Deckel (2).stl“ … – ohne Rücksicht auf
// Groß/klein (Windows, macOS) und so, dass auch ein schon vergebenes „Deckel (2).stl“ nicht doppelt vorkommt.
// `belegt`: Namen, die schon vergeben sind (z. B. der im Speichern-Dialog gewählte Name der ersten Datei).
export function eindeutigeNamen(namen: readonly string[], belegt: Iterable<string> = []): string[] {
  const vergeben = new Set([...belegt].map((n) => n.toLowerCase()));
  return namen.map((n) => {
    let kandidat = n;
    const punkt = n.lastIndexOf(".");
    for (let k = 2; vergeben.has(kandidat.toLowerCase()); k++)
      kandidat = punkt > 0 ? `${n.slice(0, punkt)} (${k})${n.slice(punkt)}` : `${n} (${k})`;
    vergeben.add(kandidat.toLowerCase());
    return kandidat;
  });
}
