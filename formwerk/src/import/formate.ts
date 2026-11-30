// Import-Formate: welche Endungen es gibt, was daraus wird und wie
// eine Datei erkannt wird – über die Endung UND den Dateikopf. Rein, ohne DOM und ohne Kern (Node-Tests).
//
// Erkennung: Ein starkes Kennzeichen im Kopf (Magic-Bytes, „ISO-10303-21“, „ply“, „<svg“ …) schlägt eine falsche
// Endung (mit Warnung, z. B. eine STL, die eigentlich OBJ ist). Schwache Merkmale (OBJ-Zeilen, OpenSCAD-Wörter,
// STL-Größenformel, IGES-Spalten) gelten nur, wenn die Endung nichts sagt. Weder Endung noch Kopf: Fehler.

import { tr } from "../sprache/sprache.ts";

export type FormatId = "step" | "iges" | "brep" | "stl" | "obj" | "3mf" | "ply" | "gltf" | "amf" | "fbx" | "svg" | "dxf" | "bild" | "scad";
// Was beim Import entsteht: Körper (Kern, B-Rep), Netzkörper, Kurven auf einer Ebene, Referenzbild/Relief, OpenSCAD
// (wird gerendert und dann als Netz gelesen)
export type FormatArt = "koerper" | "netz" | "kurven" | "bild" | "scad";
export type Einheit = "datei" | "mm" | "cm" | "m" | "zoll";
export type Achse = "z" | "y" | "flach";

export interface Format {
  id: FormatId;
  name: string; // „STL“
  art: FormatArt;
  endungen: readonly string[]; // mit Punkt, klein
  einheit: Einheit; // Vorgabe; „datei“ = die Datei sagt es selbst (STEP, 3MF, SVG, DXF …)
  einheitWaehlbar: boolean; // STEP/IGES rechnet der Kern selbst in mm um – dort nur der Maßstab
  achse: Achse; // Vorgabe „oben“ (OBJ, glTF, FBX: Y oben)
}

const F = (id: FormatId, name: string, art: FormatArt, endungen: string[], einheit: Einheit, achse: Achse = "z", einheitWaehlbar = true): Format => ({ id, name, art, endungen, einheit, einheitWaehlbar, achse });

export const FORMATE: readonly Format[] = [
  F("step", "STEP", "koerper", [".step", ".stp"], "datei", "z", false),
  F("iges", "IGES", "koerper", [".iges", ".igs"], "datei", "z", false),
  F("brep", "BREP", "koerper", [".brep", ".brp", ".bbrep"], "mm"),
  F("stl", "STL", "netz", [".stl"], "mm"),
  F("obj", "OBJ", "netz", [".obj"], "mm", "y"),
  F("3mf", "3MF", "netz", [".3mf"], "datei"),
  F("ply", "PLY", "netz", [".ply"], "mm"),
  F("gltf", "glTF", "netz", [".gltf", ".glb"], "m", "y"),
  F("amf", "AMF", "netz", [".amf"], "datei"),
  F("fbx", "FBX", "netz", [".fbx"], "datei", "y"), // Einheit aus UnitScaleFactor (cm je Einheit), Y oben
  F("svg", "SVG", "kurven", [".svg"], "datei", "z", false), // Maße aus width/height/viewBox (sonst 96 dpi) – nur Maßstab
  F("dxf", "DXF", "kurven", [".dxf"], "datei"),
  F("bild", tr("Bild"), "bild", [".png", ".jpg", ".jpeg", ".webp"], "mm"),
  F("scad", "OpenSCAD", "scad", [".scad"], "mm"),
];
export const formatVon = (id: FormatId): Format => FORMATE.find((f) => f.id === id)!;

// Alle Endungen (Dateidialog „Alle unterstützten“, Fern-Pfadprüfung) – gleiche Liste wie IMPORT_ENDUNGEN in
// electron/main.cjs (import2-test.ts vergleicht beide)
export const IMPORT_ENDUNGEN: readonly string[] = FORMATE.flatMap((f) => f.endungen);

// Filtergruppen für den Dateidialog: erst alle, dann nach Art
export const IMPORT_FILTER: readonly { name: string; endungen: readonly string[] }[] = [
  { name: tr("Alle unterstützten"), endungen: IMPORT_ENDUNGEN },
  { name: tr("CAD-Körper (STEP, IGES, BREP)"), endungen: FORMATE.filter((f) => f.art === "koerper").flatMap((f) => f.endungen) },
  { name: tr("Netze (STL, OBJ, 3MF, PLY, glTF, AMF, FBX)"), endungen: FORMATE.filter((f) => f.art === "netz").flatMap((f) => f.endungen) },
  { name: tr("Kurven (SVG, DXF)"), endungen: FORMATE.filter((f) => f.art === "kurven").flatMap((f) => f.endungen) },
  { name: tr("Bilder (PNG, JPG, WebP)"), endungen: formatVon("bild").endungen },
  { name: "OpenSCAD", endungen: formatVon("scad").endungen },
];

// mm je Einheit („datei“ heißt: das Format nennt sie selbst – dann gilt der Faktor des Lesers)
export const EINHEIT_MM: Record<Exclude<Einheit, "datei">, number> = { mm: 1, cm: 10, m: 1000, zoll: 25.4 };
export const EINHEIT_NAMEN: Record<Einheit, string> = { datei: tr("aus der Datei"), mm: "mm", cm: "cm", m: "m", zoll: tr("Zoll") };

export function endungVon(name: string): string {
  const basis = name.split(/[\\/]/).pop() ?? "";
  const i = basis.lastIndexOf(".");
  return i > 0 ? basis.slice(i).toLowerCase() : "";
}
export const formatAusEndung = (name: string): Format | null => {
  const e = endungVon(name);
  return e ? (FORMATE.find((f) => f.endungen.includes(e)) ?? null) : null;
};

const fehler = (text: string, code = "ungueltige_eingabe") => Object.assign(new Error(text), { code });

function beginnt(d: Uint8Array, bytes: readonly number[], ab = 0): boolean {
  if (d.byteLength < ab + bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) if (d[ab + i] !== bytes[i]) return false;
  return true;
}
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
// Bytefolge irgendwo in den Daten (ZIP: Dateinamen stehen unverschlüsselt in den Kopfsätzen)
function enthaelt(d: Uint8Array, s: string, bis = d.byteLength): boolean {
  const b = ascii(s);
  const ende = Math.min(bis, d.byteLength) - b.length;
  outer: for (let i = 0; i <= ende; i++) {
    for (let j = 0; j < b.length; j++) if (d[i + j] !== b[j]) continue outer;
    return true;
  }
  return false;
}

// Kopf als Text (latin1: Bytes bleiben Zeichen), ohne BOM und führenden Leerraum
export function kopfText(d: Uint8Array, n = 4096): string {
  let t = new TextDecoder("latin1").decode(d.subarray(0, n));
  if (t.startsWith("ï»¿")) t = t.slice(3);
  return t.replace(/^\s+/, "");
}

export type Kennung = { format: FormatId; stark: boolean };

// Was der Kopf sagt (null = nichts Bekanntes). stark: eindeutiges Kennzeichen; schwach: nur ein Indiz.
export function kopfErkennen(d: Uint8Array): Kennung | null {
  const stark = (format: FormatId): Kennung => ({ format, stark: true });
  const schwach = (format: FormatId): Kennung => ({ format, stark: false });
  if (beginnt(d, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return stark("bild");
  if (beginnt(d, [0xff, 0xd8, 0xff])) return stark("bild");
  if (beginnt(d, ascii("RIFF")) && beginnt(d, ascii("WEBP"), 8)) return stark("bild");
  if (beginnt(d, ascii("glTF"))) return stark("gltf");
  if (beginnt(d, ascii("Kaydara FBX Binary"))) return stark("fbx"); // sprache: fest
  if (beginnt(d, [0x50, 0x4b, 0x03, 0x04])) {
    if (enthaelt(d, "3dmodel.model") || enthaelt(d, "3D/")) return stark("3mf");
    if (enthaelt(d, ".amf")) return stark("amf");
    return null;
  }
  const t = kopfText(d);
  if (t.startsWith("ISO-10303-21")) return stark("step");
  if (/^\/\*[\s\S]*?\*\/\s*ISO-10303-21/.test(t)) return stark("step");
  if (t.includes("CASCADE Topology")) return stark("brep");
  if (/^ply\r?\n/.test(t)) return stark("ply");
  if (t.startsWith("; FBX")) return stark("fbx");
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(t) || /<svg[\s>][^]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(t)) return stark("svg");
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<amf[\s>]/i.test(t)) return stark("amf");
  if (/^\{[\s\S]*"asset"\s*:/.test(t)) return stark("gltf");
  // DXF: Gruppencode 0, dann SECTION (Kommentare 999 davor erlaubt)
  if (/^(999\r?\n[^\n]*\r?\n\s*)*0\r?\nSECTION\r?\n/.test(t)) return stark("dxf");
  // ── schwache Indizien ──
  // Binär-STL: Größe 84 + 50·n (wie Blender)
  if (d.byteLength >= 84) {
    const n = new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(80, true);
    if (n > 0 && d.byteLength === 84 + 50 * n) return schwach("stl");
  }
  if (/^solid[ \t\r\n]/.test(t) && /facet\s+normal|vertex\s/.test(t)) return schwach("stl");
  // IGES: 80-spaltige Zeilen, Spalte 73 = Abschnitt (S = Start, G = Global)
  const zeile = new TextDecoder("latin1").decode(d.subarray(0, 200)).split(/\r?\n/, 1)[0]; // ungekürzt: Spalten zählen
  if (zeile.length >= 73 && (zeile[72] === "S" || zeile[72] === "G")) return schwach("iges");
  if (/^v\s+[-+\d.]/m.test(t) && /^(f|o|g|vn|vt|mtllib|usemtl)\s/m.test(t)) return schwach("obj");
  if (/\b(cube|sphere|cylinder|polyhedron|linear_extrude|rotate_extrude|module|difference|union|translate)\s*\(/.test(t) && /;\s*$/m.test(t)) return schwach("scad");
  return null;
}

export interface Erkannt {
  format: Format;
  warnung?: string; // Endung und Inhalt passen nicht zusammen
}

// Endung UND Kopf: siehe Kopf der Datei
export function formatErkennen(name: string, d: Uint8Array): Erkannt {
  const datei = name.split(/[\\/]/).pop() || name;
  if (d.byteLength === 0) throw fehler(tr`„${datei}“ ist leer`);
  const ausEndung = formatAusEndung(datei);
  const kopf = kopfErkennen(d);
  if (ausEndung && kopf && kopf.stark && kopf.format !== ausEndung.id) {
    const f = formatVon(kopf.format);
    return { format: f, warnung: tr`Endung ${endungVon(datei)} passt nicht zum Inhalt – als ${f.name} gelesen` };
  }
  if (ausEndung) return { format: ausEndung };
  if (kopf) return { format: formatVon(kopf.format) };
  if (beginnt(d, [0x1f, 0x8b])) throw fehler(tr`„${datei}“ ist gepackt (GZIP) – erst entpacken, dann importieren`);
  const e = endungVon(datei);
  throw fehler(tr`„${datei}“: Format nicht erkannt${e ? tr` (Endung ${e})` : ""} – möglich sind ${FORMATE.map((f) => f.name).join(", ")}`, "nicht_unterstuetzt");
}
