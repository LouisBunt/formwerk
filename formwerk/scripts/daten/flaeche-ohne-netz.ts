// Fixture für den Vertrags-Test „Fläche ohne Dreiecksnetz“ (scripts/vertrag-test.ts): eine BREP-Datei (Text) mit
// zwei losen Flächen, von Hand aus Formeln geschrieben – kein fremdes Modell.
//   1. Ebene: Quadrat 1 × 1 um den Ursprung, z = 0
//   2. Streifen: Halbzylinder R 0,25 um die x-Achse durch (·, 0, 0,6), 0,3 lang (x −0,15 … 0,15), u ∈ [π, 2π].
//      Der Fehler, um den es geht: die obere Randkurve (x = 0,15) läuft im UV-Raum um δ = 0,2 über die Seitenkante
//      (u = 2π) hinaus, die Seitenkante um 0,001 über den Rand – geschlossen ist der Rand nur über die Toleranz der
//      Ecke (0,05 > Lücke 2R·sin(δ/2) ≈ 0,0499). BRepMesh vernetzt den Streifen darum nicht (WASM lässt ihn aus),
//      ShapeFix im nativen Kern repariert ihn.
//   node scripts/daten/flaeche-ohne-netz.ts              prüft, dass flaeche-ohne-netz.brep zum Erzeuger passt
//   node scripts/daten/flaeche-ohne-netz.ts --schreiben  schreibt die Datei neu
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const STREIFEN = Object.freeze({ radius: 0.25, laenge: 0.3, hoehe: 0.6, ueberlauf: 0.2, seitenUeberlauf: 0.001, eckToleranz: 0.05 });
export const BREP_DATEI = path.join(path.dirname(fileURLToPath(import.meta.url)), "flaeche-ohne-netz.brep");

const z = (x: number) => (Object.is(x, -0) || Math.abs(x) < 1e-15 ? "0" : String(x));
const zahlen = (...xs: number[]) => xs.map(z).join(" ");

export function flaecheOhneNetzBrep(): string {
  const { radius: R, laenge: L, hoehe: H, ueberlauf: d, seitenUeberlauf: e, eckToleranz } = STREIFEN;
  const x0 = -L / 2, x1 = L / 2;
  const PI = Math.PI;
  // 2D-Kurven (Geraden „1 u v du dv“): erst die vier der Ebene (UV = x, y), dann die vier des Streifens (UV = Winkel, Weg)
  const kurven2d = [
    [-0.5, 0, 0, 1], [0, -0.5, 1, 0], [0.5, 0, 0, 1], [0, 0.5, 1, 0],
    [0, 0, 1, 0], [2 * PI, 0, 0, 1], [0, L, 1, 0], [PI, 0, 0, 1],
  ];
  // 3D-Kurven: Geraden „1 p d“ und Kreise „2 Mitte Normale X Y R“ (Parameter = Winkel wie u des Zylinders)
  const kurven3d = [
    `1 ${zahlen(-0.5, 0, 0, 0, 1, 0)}`, `1 ${zahlen(0, -0.5, 0, 1, 0, 0)}`, `1 ${zahlen(0.5, 0, 0, 0, 1, 0)}`, `1 ${zahlen(0, 0.5, 0, 1, 0, 0)}`,
    `2 ${zahlen(x0, 0, H, 1, 0, 0, 0, 1, 0, 0, 0, 1, R)}`, // unterer Rand (x = x0), u π … 2π
    `1 ${zahlen(x0, R, H, 1, 0, 0)}`, // Seitenkante u = 2π, Weg 0 … L + e
    `2 ${zahlen(x1, 0, H, 1, 0, 0, 0, 1, 0, 0, 0, 1, R)}`, // oberer Rand (x = x1), u π … 2π + d
    `1 ${zahlen(x0, -R, H, 1, 0, 0)}`, // Seitenkante u = π, Weg 0 … L
  ];
  const flaechen = [`1 ${zahlen(0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0)}`, `2 ${zahlen(x0, 0, H, 1, 0, 0, 0, 1, 0, 0, 0, 1, R)}`];

  // Formen in Schreibreihenfolge; die erste bekommt die höchste Nummer, die letzte 1 (wie BRepTools)
  const formen: string[] = [];
  const nr = new Map<string, number>();
  const neu = (name: string, text: string) => {
    formen.push(text);
    nr.set(name, formen.length);
  };
  const ref = (name: string) => `{${name}}`;
  const ecke = (name: string, tol: number, p: [number, number, number]) => neu(name, `Ve\n${z(tol)}\n${zahlen(...p)}\n0 0\n\n0101101\n*`);
  const kante = (name: string, tol: number, k3: number, k2: number, flaeche: number, a: number, b: number, von: string, bis: string) =>
    neu(name, `Ed\n ${z(tol)} 1 1 0\n1  ${k3} 0 ${z(a)} ${z(b)}\n2  ${k2} ${flaeche} 0 ${z(a)} ${z(b)}\n0\n\n0101000\n+${ref(von)} 0 -${ref(bis)} 0 *`);

  // Ebene
  ecke("p1", 1e-7, [-0.5, -0.5, 0]);
  ecke("p2", 1e-7, [-0.5, 0.5, 0]);
  kante("e1", 1e-7, 1, 1, 1, -0.5, 0.5, "p1", "p2");
  ecke("p3", 1e-7, [0.5, -0.5, 0]);
  kante("e2", 1e-7, 2, 2, 1, -0.5, 0.5, "p1", "p3");
  ecke("p4", 1e-7, [0.5, 0.5, 0]);
  kante("e3", 1e-7, 3, 3, 1, -0.5, 0.5, "p3", "p4");
  kante("e4", 1e-7, 4, 4, 1, -0.5, 0.5, "p2", "p4");
  neu("w1", `Wi\n\n0101100\n-${ref("e1")} 0 +${ref("e2")} 0 +${ref("e3")} 0 -${ref("e4")} 0 *`);
  neu("f1", `Fa\n0  1e-07 1 0\n\n0101000\n+${ref("w1")} 0 *`);

  // Streifen: Ecken bei (u, Weg) = (π, 0), (2π, 0), (π, L) und die Ecke am Überlauf (Ende des oberen Randes)
  const ende: [number, number, number] = [x1, R * Math.cos(2 * PI + d), H + R * Math.sin(2 * PI + d)];
  ecke("s1", 1e-7, [x0, -R, H]);
  ecke("s2", 0.001, [x0, R, H]);
  kante("unten", 1e-7, 5, 5, 2, PI, 2 * PI, "s1", "s2");
  ecke("s4", eckToleranz, ende);
  kante("seite2pi", 0.001, 6, 6, 2, 0, L + e, "s2", "s4");
  ecke("s3", 0.004, [x1, -R, H]);
  kante("oben", 0.004, 7, 7, 2, PI, 2 * PI + d, "s3", "s4");
  kante("seitepi", 1e-7, 8, 8, 2, 0, L, "s1", "s3");
  neu("w2", `Wi\n\n0101100\n+${ref("unten")} 0 +${ref("seite2pi")} 0 -${ref("oben")} 0 -${ref("seitepi")} 0 *`);
  neu("f2", `Fa\n0  1e-07 2 0\n\n0111000\n+${ref("w2")} 0 *`);
  neu("co", `Co\n\n1100000\n+${ref("f1")} 0 -${ref("f2")} 0 *`);

  const n = formen.length;
  const nummer = (name: string) => n + 1 - nr.get(name)!;
  const tshapes = formen.map((t) => t.replace(/\{([a-z0-9]+)\}/g, (_, name: string) => String(nummer(name))));
  return [
    "",
    "CASCADE Topology V1, (c) Matra-Datavision",
    "Locations 0",
    `Curve2ds ${kurven2d.length}`,
    ...kurven2d.map((k) => `1 ${zahlen(...k)} `),
    `Curves ${kurven3d.length}`,
    ...kurven3d.map((k) => `${k} `),
    "Polygon3D 0",
    "PolygonOnTriangulations 0",
    `Surfaces ${flaechen.length}`,
    ...flaechen.map((f) => `${f} `),
    "Triangulations 0",
    "",
    `TShapes ${n}`,
    ...tshapes,
    "",
    `+${nummer("co")} 0`,
    "",
  ].join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const neuText = flaecheOhneNetzBrep();
  if (process.argv.includes("--schreiben")) {
    fs.writeFileSync(BREP_DATEI, neuText);
    console.log(`${BREP_DATEI} geschrieben`);
  } else {
    const alt = fs.existsSync(BREP_DATEI) ? fs.readFileSync(BREP_DATEI, "utf8") : "";
    if (alt !== neuText) throw new Error("flaeche-ohne-netz.brep passt nicht zum Erzeuger – mit --schreiben neu erzeugen");
    console.log("flaeche-ohne-netz.brep passt zum Erzeuger");
  }
}
