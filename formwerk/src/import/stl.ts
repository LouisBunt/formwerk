// STL lesen wie Blender: binär oder ASCII über die Dateigröße (84 + 50·n), dazu die
// Rückfälle, die Blender fehlen – Binär-STL mit Fülldaten am Ende, Kopf ohne „solid“, abgeschnittene Datei. Ein leeres
// Ergebnis ist immer ein Fehler. Verschweißen (exakt), entartete/doppelte Dreiecke und gegensinnige Duplikate erledigt
// die Netz-API (netz/netz.ts aufbereiten) – hier entsteht nur die Dreieckssuppe (drei Punkte je Dreieck).

import { gebiet, tr } from "../sprache/sprache.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

export interface StlErgebnis {
  positionen: Float32Array; // Dreieckssuppe
  dreiecke: number;
  binaer: boolean;
  warnungen: string[];
}

function binaerLesen(d: Uint8Array, n: number): Float32Array {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const pos = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) {
    const o = 84 + i * 50 + 12; // Normale (12 Byte) überspringen – sie wird aus der Windung neu gerechnet
    for (let j = 0; j < 9; j++) pos[i * 9 + j] = dv.getFloat32(o + j * 4, true);
  }
  return pos;
}

// ASCII: „vertex x y z“ in Dreiergruppen je facet; mehrere solid-Abschnitte landen in einem Netz (gemeldet).
// Ungültige Zahlen verwerfen das ganze Dreieck (Blender setzte sie still auf 0).
function asciiLesen(text: string, warnungen: string[]): Float32Array {
  const werte: number[] = [];
  let kaputt = 0;
  let solids = 0;
  const facet = /\bfacet\b([\s\S]*?)\bendfacet\b/g;
  const vertex = /\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  for (const m of text.matchAll(/^\s*solid\b/gm)) if (m) solids++;
  for (const f of text.matchAll(facet)) {
    const p: number[] = [];
    for (const v of f[1].matchAll(vertex)) p.push(Number(v[1]), Number(v[2]), Number(v[3]));
    if (p.length !== 9 || p.some((x) => !Number.isFinite(x))) {
      kaputt++;
      continue;
    }
    for (const x of p) werte.push(x);
  }
  if (solids > 1) warnungen.push(tr`${solids} solid-Abschnitte – zu einem Netz zusammengefasst`);
  if (kaputt) warnungen.push(tr`${kaputt} Dreiecke mit ungültigen Zahlen verworfen`);
  return Float32Array.from(werte);
}

export function stlLesen(d: Uint8Array, name = "STL"): StlErgebnis {
  const warnungen: string[] = [];
  const groesse = d.byteLength;
  const n = groesse >= 84 ? new DataView(d.buffer, d.byteOffset, groesse).getUint32(80, true) : -1;
  const binaerGenau = n >= 0 && groesse === 84 + 50 * n;
  const kopf = new TextDecoder("latin1").decode(d.subarray(0, Math.min(groesse, 512))).replace(/^\s+/, "");
  const solid = /^solid\b/i.test(kopf);

  const binaer = (anzahl: number): StlErgebnis => {
    if (anzahl === 0) throw fehler(tr`„${name}“ enthält keine Dreiecke`);
    return { positionen: binaerLesen(d, anzahl), dreiecke: anzahl, binaer: true, warnungen };
  };

  if (binaerGenau) return binaer(n);
  if (solid) {
    const pos = asciiLesen(new TextDecoder("latin1").decode(d), warnungen);
    if (pos.length) return { positionen: pos, dreiecke: pos.length / 9, binaer: false, warnungen };
    // „solid“ im Kopf, aber kein lesbares ASCII: eine Binär-STL, deren Kopf mit „solid“ beginnt (Fülldaten am Ende)
  }
  if (n > 0 && groesse > 84 + 50 * n) {
    warnungen.push(tr`${(groesse - 84 - 50 * n).toLocaleString(gebiet())} Byte Fülldaten am Dateiende ignoriert`);
    return binaer(n);
  }
  if (n > 0 && groesse >= 84 + 50) {
    // abgeschnitten: nur die vollständigen Dreiecke
    const da = Math.floor((groesse - 84) / 50);
    warnungen.push(tr`Datei abgeschnitten: ${da.toLocaleString(gebiet())} von ${n.toLocaleString(gebiet())} Dreiecken gelesen`);
    return binaer(da);
  }
  throw fehler(tr`„${name}“ enthält keine Dreiecke${solid ? "" : tr(" (weder ASCII- noch Binär-STL)")}`);
}
