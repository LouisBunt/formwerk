// Fixture für Praxistest Nr. 3 (F12 G2): ein „Fuß“ als STL mit Y oben – Pyramidenstumpf, unten 40 × 40, oben
// 30 × 30, Höhe 6·√3 = 10,392 (Hülle 40 × 10,39 × 40). Volumen analytisch h/3 · (A₁ + A₂ + √(A₁A₂)).
//   node scripts/daten/praxis/fuss.ts            prüft, dass fuss-yoben.stl zum Erzeuger passt
//   node scripts/daten/praxis/fuss.ts --schreiben schreibt fuss-yoben.stl neu
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FUSS = Object.freeze({ unten: 40, oben: 30, hoehe: 6 * Math.sqrt(3) });
export const FUSS_VOLUMEN = (FUSS.hoehe / 3) * (FUSS.unten ** 2 + FUSS.oben ** 2 + FUSS.unten * FUSS.oben);
export const FUSS_DATEI = path.join(path.dirname(fileURLToPath(import.meta.url)), "fuss-yoben.stl");

// Binäres STL, Dreiecke gegen den Uhrzeigersinn von außen; Y oben (Grundfläche bei y = 0), Mitte über dem Ursprung
export function fussStl(): Uint8Array {
  const u = FUSS.unten / 2, o = FUSS.oben / 2, h = FUSS.hoehe;
  type P = [number, number, number];
  // unten (y = 0) und oben (y = h), je vier Ecken in x/z
  const U: P[] = [[-u, 0, -u], [u, 0, -u], [u, 0, u], [-u, 0, u]];
  const O: P[] = [[-o, h, -o], [o, h, -o], [o, h, o], [-o, h, o]];
  const dreiecke: [P, P, P][] = [
    [U[0]!, U[1]!, U[2]!], [U[0]!, U[2]!, U[3]!], // Boden (Normale −y)
    [O[0]!, O[2]!, O[1]!], [O[0]!, O[3]!, O[2]!], // Deckel (Normale +y)
  ];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    dreiecke.push([U[i]!, O[i]!, O[j]!], [U[i]!, O[j]!, U[j]!]); // Seiten
  }
  const b = Buffer.alloc(84 + 50 * dreiecke.length);
  b.write("Formwerk Praxistest Fuss (Y oben)", 0, "ascii");
  b.writeUInt32LE(dreiecke.length, 80);
  dreiecke.forEach((d, n) => {
    const a = d[0], c1 = d[1], c2 = d[2];
    const e1 = [c1[0] - a[0], c1[1] - a[1], c1[2] - a[2]], e2 = [c2[0] - a[0], c2[1] - a[1], c2[2] - a[2]];
    const nv = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    const l = Math.hypot(nv[0]!, nv[1]!, nv[2]!) || 1;
    const o0 = 84 + 50 * n;
    [nv[0]! / l, nv[1]! / l, nv[2]! / l, ...a, ...c1, ...c2].forEach((v, k) => b.writeFloatLE(v, o0 + 4 * k));
  });
  return new Uint8Array(b);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const neu = fussStl();
  if (process.argv.includes("--schreiben")) {
    fs.writeFileSync(FUSS_DATEI, neu);
    console.log(`${FUSS_DATEI} geschrieben (${neu.length} Bytes, V = ${FUSS_VOLUMEN.toFixed(3)} mm³)`);
  } else {
    const alt = fs.readFileSync(FUSS_DATEI);
    if (!Buffer.from(neu).equals(alt)) throw new Error("fuss-yoben.stl passt nicht zum Erzeuger – mit --schreiben neu erzeugen");
    console.log("fuss-yoben.stl passt zum Erzeuger");
  }
}
