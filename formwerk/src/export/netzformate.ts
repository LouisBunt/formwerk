// Netz-Ausgabe für OBJ, PLY, AMF und glTF/GLB – rein, ohne DOM (läuft in Node-Tests und im Worker).
// Eingang sind die Teile der Export-Pipeline (werkzeuge/export.ts): Weltkoordinaten in mm, Z oben, Dreiecke gegen den
// Uhrzeigersinn von außen gesehen (eine gespiegelte Platzierung hat die Pipeline schon umgedreht, wie in Blender).
// Normalen werden hier immer neu aus den Ecken gerechnet (Blender: „Export berechnet Normalen immer neu“).
//
// glTF schreiben wir selbst statt mit three.js' GLTFExporter: der braucht FileReader/Blob-Lesen (gibt es im Worker
// und in Node nicht) und eine three-Szene; für Netze ohne Material reicht die Norm in 80 Zeilen.

import { strToU8 } from "fflate";
import { verschweissen } from "../analyse/netz.ts";
import { tr } from "../sprache/sprache.ts";

export interface NetzTeil {
  name: string;
  positionen: ArrayLike<number>; // mm, Welt
  indizes: ArrayLike<number>;
}

const zahl = (v: number) => {
  const t = (Math.abs(v) < 5e-7 ? 0 : v).toFixed(6);
  return t.includes(".") ? t.replace(/0+$/, "").replace(/\.$/, "") : t;
};

// Umrechnen in die Ziel-Einheit (Faktor mm → Einheit); 1 gibt die Eingabe unverändert zurück
export function skaliert<T extends NetzTeil>(teile: readonly T[], faktor: number): T[] {
  if (faktor === 1) return [...teile];
  return teile.map((t) => ({ ...t, positionen: Float64Array.from(t.positionen, (v) => v * faktor) }));
}

// ── OBJ ─────────────────────────────────────────────────────────────────────
// Je Teil ein „o“, Eckpunkte verschweißt (gemeinsame Ecken, damit Importe das Netz als dicht erkennen; aufgetrennte
// Kanten eines reparierten Netzes bleiben getrennt, analyse/netz.ts verschweissen – STL kann das nicht darstellen), Flächen mit
// 1-basierten globalen Indizes. Z oben wie in Formwerk und den Slicern (Blender fragt beim Import nach der Achse).
// Verschweißt wird in mm (Raster 1e-5 mm wie überall), umgerechnet erst beim Schreiben (faktor mm → Einheit).
export function objText(teile: readonly NetzTeil[], o: { einheit?: string; faktor?: number } = {}): Uint8Array {
  const s = o.faktor ?? 1;
  const zeilen: string[] = [`# Formwerk – Wavefront OBJ, Einheit ${o.einheit ?? "mm"}, Z oben`]; // sprache: fest
  let basis = 1;
  for (const t of teile) {
    const { punkte, dreiecke } = verschweissen(t.positionen, t.indizes);
    zeilen.push(`o ${t.name.replace(/\s+/g, "_") || tr("Teil")}`);
    for (let i = 0; i < punkte.length; i += 3) zeilen.push(`v ${zahl(punkte[i] * s)} ${zahl(punkte[i + 1] * s)} ${zahl(punkte[i + 2] * s)}`);
    for (let i = 0; i + 2 < dreiecke.length; i += 3) zeilen.push(`f ${dreiecke[i] + basis} ${dreiecke[i + 1] + basis} ${dreiecke[i + 2] + basis}`);
    basis += punkte.length / 3;
  }
  return strToU8(`${zeilen.join("\n")}\n`);
}

// ── PLY (binär, little endian) ──────────────────────────────────────────────
// Alle Teile in einem Netz (PLY kennt keine Objekte); Eckpunkte float32, Flächen „list uchar int“.
export function plyBinaer(teile: readonly NetzTeil[], o: { einheit?: string; faktor?: number } = {}): Uint8Array {
  const faktor = o.faktor ?? 1;
  const stuecke = teile.map((t) => verschweissen(t.positionen, t.indizes));
  const nV = stuecke.reduce((s, x) => s + x.punkte.length / 3, 0);
  const nF = stuecke.reduce((s, x) => s + Math.floor(x.dreiecke.length / 3), 0);
  const kopf = strToU8(
    ["ply", "format binary_little_endian 1.0", `comment Formwerk, Einheit ${o.einheit ?? "mm"}, Z oben`, `element vertex ${nV}`, "property float x", "property float y", "property float z", `element face ${nF}`, "property list uchar int vertex_indices", "end_header", ""].join("\n"), // sprache: fest
  );
  const aus = new Uint8Array(kopf.length + nV * 12 + nF * 13);
  aus.set(kopf);
  const dv = new DataView(aus.buffer);
  let p = kopf.length;
  for (const s of stuecke)
    for (let i = 0; i < s.punkte.length; i++) {
      dv.setFloat32(p, s.punkte[i] * faktor, true);
      p += 4;
    }
  let basis = 0;
  for (const s of stuecke) {
    for (let i = 0; i + 2 < s.dreiecke.length; i += 3) {
      dv.setUint8(p, 3);
      dv.setInt32(p + 1, s.dreiecke[i] + basis, true);
      dv.setInt32(p + 5, s.dreiecke[i + 1] + basis, true);
      dv.setInt32(p + 9, s.dreiecke[i + 2] + basis, true);
      p += 13;
    }
    basis += s.punkte.length / 3;
  }
  return aus;
}

// ── AMF (Additive Manufacturing File, ISO/ASTM 52915) ───────────────────────
// Unkomprimiertes XML in mm; je Teil ein <object> mit verschweißten Ecken und einem <volume>. Die Slicer
// lesen es (auch gezippt – das lassen wir weg, damit es jeder Texteditor öffnet).
const xmlText = (t: string) => t.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
export function amfText(teile: readonly NetzTeil[]): Uint8Array {
  const z: string[] = [`<?xml version="1.0" encoding="UTF-8"?>`, `<amf unit="millimeter" version="1.1">`, `<metadata type="producer">Formwerk</metadata>`];
  teile.forEach((t, i) => {
    const { punkte, dreiecke } = verschweissen(t.positionen, t.indizes);
    z.push(`<object id="${i + 1}"><metadata type="name">${xmlText(t.name)}</metadata><mesh><vertices>`);
    for (let j = 0; j < punkte.length; j += 3) z.push(`<vertex><coordinates><x>${zahl(punkte[j])}</x><y>${zahl(punkte[j + 1])}</y><z>${zahl(punkte[j + 2])}</z></coordinates></vertex>`);
    z.push(`</vertices><volume>`);
    for (let j = 0; j + 2 < dreiecke.length; j += 3) z.push(`<triangle><v1>${dreiecke[j]}</v1><v2>${dreiecke[j + 1]}</v2><v3>${dreiecke[j + 2]}</v3></triangle>`);
    z.push(`</volume></mesh></object>`);
  });
  z.push(`</amf>`, "");
  return strToU8(z.join("\n"));
}

// ── glTF 2.0 / GLB ──────────────────────────────────────────────────────────
// Norm: Meter, Y oben, rechtshändig. Formwerk (mm, Z oben) → (x, z, −y) · 0,001 – eine Drehung um −90° um X, die
// Windung bleibt also richtig. Je Teil ein Knoten mit einem Netz; Dreiecke einzeln (ohne Indizes) mit der
// Flächennormale je Ecke – harte CAD-Kanten bleiben hart.
const GLTF_FAKTOR = 0.001;

interface GltfDaten {
  json: Record<string, unknown>;
  bin: Uint8Array;
}

function gltfBauen(teile: readonly NetzTeil[]): GltfDaten {
  const groessen = teile.map((t) => Math.floor(t.indizes.length / 3) * 3 * 12); // Bytes je Attribut (POSITION bzw. NORMAL)
  const gesamt = groessen.reduce((s, g) => s + 2 * g, 0);
  const bin = new Uint8Array(gesamt);
  const f = new Float32Array(bin.buffer);
  const accessors: Record<string, unknown>[] = [], bufferViews: Record<string, unknown>[] = [], meshes: Record<string, unknown>[] = [], nodes: Record<string, unknown>[] = [];
  let versatz = 0;
  teile.forEach((t, ti) => {
    const P = t.positionen, I = t.indizes, nT = Math.floor(I.length / 3);
    const pos = versatz / 4, nor = pos + nT * 9;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < nT; k++) {
      const ecken: number[][] = [];
      for (let j = 0; j < 3; j++) {
        const a = I[3 * k + j] * 3;
        ecken.push([P[a] * GLTF_FAKTOR, P[a + 2] * GLTF_FAKTOR, -P[a + 1] * GLTF_FAKTOR]);
      }
      const u = [0, 1, 2].map((x) => ecken[1][x] - ecken[0][x]), v = [0, 1, 2].map((x) => ecken[2][x] - ecken[0][x]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(n[0], n[1], n[2]);
      const nn = l > 0 ? n.map((x) => x / l) : [0, 1, 0]; // entartetes Dreieck: irgendeine Einheitsnormale (Norm verlangt Länge 1)
      for (let j = 0; j < 3; j++)
        for (let x = 0; x < 3; x++) {
          const w = Math.fround(ecken[j][x]);
          f[pos + 9 * k + 3 * j + x] = w;
          f[nor + 9 * k + 3 * j + x] = nn[x];
          if (w < min[x]) min[x] = w;
          if (w > max[x]) max[x] = w;
        }
    }
    const g = groessen[ti];
    bufferViews.push({ buffer: 0, byteOffset: versatz, byteLength: g, target: 34962 }, { buffer: 0, byteOffset: versatz + g, byteLength: g, target: 34962 });
    const leer = nT === 0;
    accessors.push(
      { bufferView: 2 * ti, componentType: 5126, count: nT * 3, type: "VEC3", min: leer ? [0, 0, 0] : min, max: leer ? [0, 0, 0] : max },
      { bufferView: 2 * ti + 1, componentType: 5126, count: nT * 3, type: "VEC3" },
    );
    meshes.push({ name: t.name, primitives: [{ attributes: { POSITION: 2 * ti, NORMAL: 2 * ti + 1 }, mode: 4 }] });
    nodes.push({ name: t.name, mesh: ti });
    versatz += 2 * g;
  });
  const json: Record<string, unknown> = {
    asset: { version: "2.0", generator: "Formwerk" },
    scene: 0,
    scenes: [{ name: "Formwerk", nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: gesamt }],
  };
  return { json, bin };
}

function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

// glTF als eine Textdatei (Puffer als data:-URI eingebettet)
export function gltfText(teile: readonly NetzTeil[]): Uint8Array {
  const { json, bin } = gltfBauen(teile);
  (json.buffers as Record<string, unknown>[])[0].uri = `data:application/octet-stream;base64,${base64(bin)}`;
  return strToU8(JSON.stringify(json));
}

// GLB: 12 Byte Kopf, JSON-Block (mit Leerzeichen auf 4 Byte aufgefüllt), BIN-Block (mit Nullen aufgefüllt)
export function glbBinaer(teile: readonly NetzTeil[]): Uint8Array {
  const { json, bin } = gltfBauen(teile);
  const roh = strToU8(JSON.stringify(json));
  const jl = Math.ceil(roh.length / 4) * 4, bl = Math.ceil(bin.length / 4) * 4;
  const aus = new Uint8Array(12 + 8 + jl + 8 + bl);
  const dv = new DataView(aus.buffer);
  dv.setUint32(0, 0x46546c67, true); // „glTF“
  dv.setUint32(4, 2, true);
  dv.setUint32(8, aus.length, true);
  dv.setUint32(12, jl, true);
  dv.setUint32(16, 0x4e4f534a, true); // „JSON“
  aus.set(roh, 20);
  aus.fill(0x20, 20 + roh.length, 20 + jl);
  dv.setUint32(20 + jl, bl, true);
  dv.setUint32(24 + jl, 0x004e4942, true); // „BIN\0“
  aus.set(bin, 28 + jl);
  return aus;
}
