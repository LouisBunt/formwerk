// Export aller Formate – 3MF, STL, OBJ, PLY, glTF, GLB, STEP, IGES, BREP, SVG, DXF.
// Rundreise je Format: Export → Einlesen mit einem UNABHÄNGIGEN Leser (three.js OBJLoader/PLYLoader/GLTFLoader,
// eigener STL-/3MF-/SVG-/DXF-Leser, Kern-Import für STEP/IGES/BREP) → Volumen und Maße gegen analytische Sollwerte.
// Dazu: gespiegelter Körper → Normalen außen in jedem Netzformat, Einheiten, je Objekt eine Datei, Netzkörper,
// SVG/DXF eines Rechtecks + Kreises maßgenau (Kurven, Flächenrand, Ebenenschnitt). Rein und gegen den Kern.
//   node scripts/export2-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { dateienSpeichern } from "../src/export/befehl.ts";
import type { DesktopBruecke } from "../src/plattform.ts";
import { strFromU8, unzipSync } from "fflate";
import type { BufferGeometry, Mesh, Object3D } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { k, kernSetzen, laden } from "../src/app/zustand.ts";
import { dateiName, eindeutigeNamen, EXPORT_ENDUNGEN, EXPORT_FORMAT_VON_ENDUNG, EXPORT_FORMATE, type ExportFormat, formatInfo } from "../src/export/formate.ts";
import { glbBinaer, objText, plyBinaer } from "../src/export/netzformate.ts";
import { dxfText, elementeAus, kreisErkennen, randSchleifen, svgText, verketten } from "../src/export/skizze.ts";
import type { P2 } from "../src/geometrie/kontur2d.ts";
import type { Handle, KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import { type Auswahl, LEERE_AUSWAHL, leereSzene, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { exportErstellen } from "../src/werkzeuge/export.ts";
import { EINS, verschiebung } from "../src/werkzeuge/mathe.ts";

const { speichernNeu } = createRequire(import.meta.url)("../electron/export-speichern.cjs") as {
  speichernNeu(pfad: string, daten: Uint8Array): Promise<string>;
};

// three.js' FileLoader meldet Fortschritt mit ProgressEvent (gibt es in Node nicht) – nur für den glTF-Text-Leser
(globalThis as { ProgressEvent?: unknown }).ProgressEvent ??= class extends Event {
  constructor(t: string, o: object) {
    super(t);
    Object.assign(this, o);
  }
};

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;
const ab = (d: Uint8Array): ArrayBuffer => d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer;

// ── Unabhängige Leser → Dreiecksliste (je Dreieck 9 Zahlen) ─────────────────
type Dreiecke = number[][]; // [[ax, ay, az, bx, by, bz, cx, cy, cz], …]
function ausGeometrie(g: BufferGeometry, m?: { elements: ArrayLike<number> }): Dreiecke {
  const p = g.attributes.position.array, ix = g.index?.array;
  const anzahl = ix ? ix.length : p.length / 3;
  const ecke = (i: number) => {
    const j = (ix ? ix[i] : i) * 3;
    const x = p[j], y = p[j + 1], z = p[j + 2];
    if (!m) return [x, y, z];
    const e = m.elements;
    return [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
  };
  const aus: Dreiecke = [];
  for (let i = 0; i + 2 < anzahl; i += 3) aus.push([...ecke(i), ...ecke(i + 1), ...ecke(i + 2)]);
  return aus;
}
function stlLesen(d: Uint8Array): { dreiecke: Dreiecke; normalen: number[][] } {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const nT = dv.getUint32(80, true);
  assert.equal(d.byteLength, 84 + 50 * nT, "STL-Länge passt zur Dreieckszahl");
  const dreiecke: Dreiecke = [], normalen: number[][] = [];
  for (let i = 0; i < nT; i++) {
    const f = (j: number) => dv.getFloat32(84 + 50 * i + 4 * j, true);
    normalen.push([f(0), f(1), f(2)]);
    dreiecke.push([3, 4, 5, 6, 7, 8, 9, 10, 11].map(f));
  }
  return { dreiecke, normalen };
}
function dreiMfLesen(d: Uint8Array): { name: string; dreiecke: Dreiecke }[] {
  const xml = strFromU8(unzipSync(d)["3D/3dmodel.model"]);
  return [...xml.matchAll(/<object id="\d+" type="model" name="([^"]*)"><mesh><vertices>([\s\S]*?)<\/vertices><triangles>([\s\S]*?)<\/triangles>/g)].map((m) => {
    const p = [...m[2].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((v) => [Number(v[1]), Number(v[2]), Number(v[3])]);
    return { name: m[1], dreiecke: [...m[3].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].map((v) => [...p[Number(v[1])], ...p[Number(v[2])], ...p[Number(v[3])]]) };
  });
}
function amfLesen(d: Uint8Array): { name: string; dreiecke: Dreiecke }[] {
  const xml = strFromU8(d);
  assert.match(xml, /<amf unit="millimeter"/);
  return [...xml.matchAll(/<object id="\d+"><metadata type="name">([^<]*)<\/metadata><mesh><vertices>([\s\S]*?)<\/vertices><volume>([\s\S]*?)<\/volume>/g)].map((m) => {
    const p = [...m[2].matchAll(/<x>([^<]+)<\/x><y>([^<]+)<\/y><z>([^<]+)<\/z>/g)].map((v) => [Number(v[1]), Number(v[2]), Number(v[3])]);
    return { name: m[1], dreiecke: [...m[3].matchAll(/<v1>(\d+)<\/v1><v2>(\d+)<\/v2><v3>(\d+)<\/v3>/g)].map((v) => [...p[Number(v[1])], ...p[Number(v[2])], ...p[Number(v[3])]]) };
  });
}
const objLesen = (d: Uint8Array) => new OBJLoader().parse(strFromU8(d)).children.map((c) => ({ name: c.name, dreiecke: ausGeometrie((c as Mesh).geometry) }));
const plyLesen = (d: Uint8Array) => ausGeometrie(new PLYLoader().parse(ab(d)));
// glTF: Meter, Y oben → zurück nach mm, Z oben: (x, y, z)_gltf = (x, z, −y)_fw · 0,001 ⇒ fw = (x, −z, y) · 1000
async function gltfLesen(d: Uint8Array): Promise<{ name: string; dreiecke: Dreiecke; normalen: number[][] }[]> {
  const g = await new Promise<{ scene: Object3D }>((ok, err) => new GLTFLoader().parse(ab(d), "", ok as never, err));
  g.scene.updateMatrixWorld(true);
  const aus: { name: string; dreiecke: Dreiecke; normalen: number[][] }[] = [];
  g.scene.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const zurueck = (v: number[]) => v.flatMap((_, i) => (i % 3 === 0 ? [v[i] * 1000, -v[i + 2] * 1000, v[i + 1] * 1000] : []));
    const nor = m.geometry.attributes.normal.array;
    const normalen: number[][] = [];
    for (let i = 0; i < nor.length; i += 9) normalen.push([nor[i], -nor[i + 2], nor[i + 1]]);
    aus.push({ name: m.name, dreiecke: ausGeometrie(m.geometry, m.matrixWorld).map(zurueck), normalen });
  });
  return aus;
}
const volumen = (t: Dreiecke) => t.reduce((s, [ax, ay, az, bx, by, bz, cx, cy, cz]) => s + (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6, 0);
function huelle(t: Dreiecke) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const d of t) for (let i = 0; i < 9; i++) (min[i % 3] = Math.min(min[i % 3], d[i])), (max[i % 3] = Math.max(max[i % 3], d[i]));
  return { min, max, mass: [0, 1, 2].map((a) => max[a] - min[a]) };
}
// Normale (aus der Windung bzw. der Datei) zeigt vom Mittelpunkt c weg
function normalenAussen(t: Dreiecke, c: number[], dateiNormalen?: number[][]) {
  t.forEach((d, i) => {
    const s = [0, 1, 2].map((a) => (d[a] + d[a + 3] + d[a + 6]) / 3);
    const u = [d[3] - d[0], d[4] - d[1], d[5] - d[2]], v = [d[6] - d[0], d[7] - d[1], d[8] - d[2]];
    const w = dateiNormalen?.[i] ?? [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    assert.ok(w[0] * (s[0] - c[0]) + w[1] * (s[1] - c[1]) + w[2] * (s[2] - c[2]) > 0, `Normale ${i} zeigt nach innen`);
  });
}

// SVG/DXF lesen (eigene kleine Leser)
function svgLesen(d: Uint8Array) {
  const s = strFromU8(d);
  const kopf = /<svg[^>]*width="([\d.]+)mm" height="([\d.]+)mm" viewBox="([-\d. ]+)"/.exec(s);
  assert.ok(kopf, "SVG-Kopf mit width/height in mm und viewBox");
  const pfade = [...s.matchAll(/<path d="M ([^"]+?)( Z)?"\/>/g)].map((m) => ({ punkte: m[1].split(" L ").map((p) => p.split(" ").map(Number) as P2), zu: !!m[2] }));
  const kreise = [...s.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([\d.]+)"\/>/g)].map((m) => ({ c: [Number(m[1]), Number(m[2])], r: Number(m[3]) }));
  return { breite: Number(kopf![1]), hoehe: Number(kopf![2]), viewBox: kopf![3].split(" ").map(Number), pfade, kreise };
}
function dxfLesen(d: Uint8Array) {
  const z = strFromU8(d).split("\n");
  const paare: [number, string][] = [];
  for (let i = 0; i + 1 < z.length; i += 2) paare.push([Number(z[i]), z[i + 1]]);
  let insunits = -1;
  const boegen: { c: P2; r: number; start: number; ende: number }[] = [];
  const kreise: { c: P2; r: number }[] = [], polylinien: { punkte: P2[]; zu: boolean; bulges?: number[] }[] = [];
  for (let i = 0; i < paare.length; i++) {
    const [c, w] = paare[i];
    if (c === 9 && w === "$INSUNITS") insunits = Number(paare[i + 1][1]);
    if (c !== 0) continue;
    const felder = (j: number) => {
      const f = new Map<number, string>();
      for (let x = j + 1; x < paare.length && paare[x][0] !== 0; x++) f.set(paare[x][0], paare[x][1]);
      return f;
    };
    if (w === "CIRCLE") {
      const f = felder(i);
      kreise.push({ c: [Number(f.get(10)), Number(f.get(20))], r: Number(f.get(40)) });
    } else if (w === "ARC") {
      const f = felder(i);
      boegen.push({ c: [Number(f.get(10)), Number(f.get(20))], r: Number(f.get(40)), start: Number(f.get(50)), ende: Number(f.get(51)) });
    } else if (w === "LWPOLYLINE") {
      const f = felder(i), punkte: P2[] = [], bulges: number[] = [];
      for (let j = i + 1; j < paare.length && paare[j][0] !== 0; j++) {
        const [code, wert] = paare[j];
        if (code === 10) { punkte.push([Number(wert), NaN]); bulges.push(0); }
        if (code === 20) punkte.at(-1)![1] = Number(wert);
        if (code === 42) bulges[bulges.length - 1] = Number(wert);
      }
      assert.equal(punkte.length, Number(f.get(90)));
      polylinien.push({ punkte, zu: f.get(70) === "1", bulges });
    } else if (w === "POLYLINE") polylinien.push({ punkte: [], zu: felder(i).get(70) === "1" });
    else if (w === "VERTEX") {
      const f = felder(i);
      polylinien.at(-1)!.punkte.push([Number(f.get(10)), Number(f.get(20))]);
    }
  }
  assert.equal(paare.at(-1)?.[1], "EOF");
  return { insunits, kreise, polylinien, boegen };
}
// Rechteck (Ecken in beliebiger Reihenfolge/Richtung) gleich der Soll-Ecken
function istRechteck(punkte: P2[], soll: P2[], tol = 1e-4) {
  assert.equal(punkte.length, 4, `Rechteck mit ${punkte.length} Ecken`);
  for (const s of soll) assert.ok(punkte.some((p) => nahe(p[0], s[0], tol) && nahe(p[1], s[1], tol)), `Ecke ${s} fehlt in ${JSON.stringify(punkte)}`);
}

// ══ Rein ═════════════════════════════════════════════════════════════════════════════════════════════════

// Schmale Desktop-Testbrücke; der echte exklusive Schreiber läuft auf dem Dateisystem.
async function mitBruecke(b: Pick<DesktopBruecke, "speichern" | "speichernNeu">, f: () => Promise<void>) {
  const vorher = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { formwerk: b } });
  try { await f(); }
  finally {
    if (vorher) Object.defineProperty(globalThis, "window", vorher);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

await test("Je Objekt: erste Datei überschreibbar, zusätzliche Bestandsdateien und Suffixe bleiben intakt", async () => {
  const ordner = await mkdtemp(path.join(tmpdir(), "fw-export-"));
  try {
    const erste = path.join(ordner, "Deckel.stl");
    await writeFile(erste, "alt");
    await writeFile(path.join(ordner, "Teil.stl"), "Original");
    await writeFile(path.join(ordner, "Teil (2).stl"), "Original 2");
    let dialoge = 0;
    await mitBruecke({
      async speichern(_name, daten, pfad) {
        dialoge++; assert.equal(pfad, null);
        await writeFile(erste, daten); return erste;
      },
      speichernNeu,
    }, async () => {
      const dateien = ["Teil.stl", "Teil.stl", "Deckel.stl"].map((name, i) => ({ name, daten: new TextEncoder().encode(`neu ${i}`) }));
      assert.match((await dateienSpeichern({ dateien }))!, /3 Dateien gespeichert/);
    });
    assert.equal(dialoge, 1);
    for (const [name, text] of [["Deckel.stl", "neu 0"], ["Teil.stl", "Original"], ["Teil (2).stl", "Original 2"], ["Teil (3).stl", "neu 1"], ["Deckel (2).stl", "neu 2"]]) {
      assert.equal(await readFile(path.join(ordner, name), "utf8"), text);
    }
  } finally { await rm(ordner, { recursive: true, force: true }); }
});

await test("Exklusives Speichern: 16 parallele Aufträge, Symlinkziel bleibt intakt, ENOENT wird weitergereicht", async () => {
  const ordner = await mkdtemp(path.join(tmpdir(), "fw-export-"));
  try {
    const ziel = path.join(ordner, "Teil.stl"), original = path.join(ordner, "Original.stl");
    await writeFile(original, "unverändert");
    await symlink(original, ziel);
    const daten = Array.from({ length: 16 }, (_, i) => new TextEncoder().encode(`Teil ${i}`));
    const pfade = await Promise.all(daten.map((d) => speichernNeu(ziel, d)));
    assert.equal(new Set(pfade).size, 16);
    for (const [i, pfad] of pfade.entries()) assert.deepEqual(new Uint8Array(await readFile(pfad)), daten[i]);
    assert.equal(await readFile(original, "utf8"), "unverändert");
    assert.equal(await readFile(ziel, "utf8"), "unverändert");
    await assert.rejects(speichernNeu(path.join(ordner, "fehlt", "Teil.stl"), daten[0]), { code: "ENOENT" });
  } finally { await rm(ordner, { recursive: true, force: true }); }
});

await test("Export-Abbruch und älteres Preload: kein still überschreibender Rückfall", async () => {
  const dateien = ["A.stl", "B.stl"].map((name) => ({ name, daten: new Uint8Array([1]) }));
  let aufrufe = 0;
  await mitBruecke({ async speichern() { aufrufe++; return null; } }, async () => {
    assert.equal(await dateienSpeichern({ dateien }), null);
  });
  assert.equal(aufrufe, 1);
  aufrufe = 0;
  await mitBruecke({ async speichern() { aufrufe++; return "/tmp/A.stl"; } }, async () => {
    await assert.rejects(dateienSpeichern({ dateien }), /Neustart/);
  });
  assert.equal(aufrufe, 1);
});

await test("Schreibfehler weiterer Dateien werden weitergereicht", async () => {
  await mitBruecke({ async speichern() { return "/tmp/A.stl"; }, async speichernNeu() { throw new Error("Kein Platz"); } }, async () => {
    const dateien = ["A.stl", "B.stl"].map((name) => ({ name, daten: new Uint8Array([1]) }));
    await assert.rejects(dateienSpeichern({ dateien }), /Kein Platz/);
  });
});

await test("Formattabelle: 12 Formate, Endungen (.igs/.iges → iges, .brep/.brp → brep, .stp → step), Dateinamen eindeutig", () => {
  assert.deepEqual(EXPORT_FORMATE.map((f) => f.id), ["3mf", "stl", "obj", "ply", "amf", "glb", "gltf", "step", "iges", "brep", "svg", "dxf"]);
  assert.equal(EXPORT_FORMAT_VON_ENDUNG[".igs"], "iges");
  assert.equal(EXPORT_FORMAT_VON_ENDUNG[".iges"], "iges");
  assert.equal(EXPORT_FORMAT_VON_ENDUNG[".brp"], "brep");
  assert.equal(EXPORT_FORMAT_VON_ENDUNG[".stp"], "step");
  assert.equal(EXPORT_ENDUNGEN.length, 15);
  assert.ok(formatInfo("3mf").flach && formatInfo("ply").flach && !formatInfo("glb").flach && !formatInfo("step").flach);
  assert.equal(dateiName("Deckel/oben: v2", "stl"), "Deckel_oben_ v2.stl");
  assert.deepEqual(eindeutigeNamen(["A.stl", "B.stl", "a.stl"]), ["A.stl", "B.stl", "a (2).stl"]);
  // Ein schon vorhandenes „Deckel (2)“ wird nicht doppelt vergeben; belegte Namen (erste Datei) zählen mit
  const n3 = eindeutigeNamen(["Deckel.stl", "Deckel.stl", "Deckel (2).stl"]);
  assert.equal(new Set(n3.map((x) => x.toLowerCase())).size, 3, JSON.stringify(n3));
  assert.deepEqual(eindeutigeNamen(["A.stl", "B.stl"], ["b.STL"]), ["A.stl", "B (2).stl"]);
});

await test("Kreis erkennen: 24-Eck auf r 5 → Kreis (Mitte, r exakt); Achteck, Rechteck, verbeulter Kreis, Halbkreis → kein Kreis", () => {
  const ring = (k: number, r: number, mx = 3, my = -4, von = 0, bis = 2 * Math.PI) => Array.from({ length: k }, (_, i) => [mx + r * Math.cos(von + ((bis - von) * i) / k), my + r * Math.sin(von + ((bis - von) * i) / k)] as P2);
  const kr = kreisErkennen(ring(24, 5))!;
  assert.ok(kr && nahe(kr.mitte[0], 3, 1e-9) && nahe(kr.mitte[1], -4, 1e-9) && nahe(kr.radius, 5, 1e-9), JSON.stringify(kr));
  assert.equal(kreisErkennen(ring(8, 5)), null);
  assert.equal(kreisErkennen([[0, 0], [10, 0], [10, 5], [0, 5]]), null);
  const beule = ring(24, 5);
  beule[3] = [beule[3][0] * 1.01, beule[3][1]];
  assert.equal(kreisErkennen(beule), null);
  assert.equal(kreisErkennen(ring(24, 5, 0, 0, 0, Math.PI)), null, "Halbkreis: Lücke 180°");
  // Ein Zwölfeck aus zwölf geraden Kanten bleibt ein Zwölfeck (alle Ecken auf dem Kreis!); dieselben Ecken
  // als EINE gekrümmte Kante sind ein Kreis; aus einem Netz (Schnitt) erst ab KREIS_NETZ (≥ 48 Punkte, Lücke ≤ 10°)
  const zwoelf = ring(12, 5);
  const kanten = zwoelf.map((p, i) => [p, zwoelf[(i + 1) % 12]]);
  assert.deepEqual(elementeAus(kanten).map((e) => e.art), ["pfad"]);
  assert.deepEqual(elementeAus([[...zwoelf, zwoelf[0]]]).map((e) => e.art), ["kreis"]);
  assert.deepEqual(elementeAus([[...zwoelf, zwoelf[0]]], { kreise: "netz" }).map((e) => e.art), ["pfad"]);
  const fein = ring(96, 5);
  assert.deepEqual(elementeAus([[...fein, fein[0]]], { kreise: "netz" }).map((e) => e.art), ["kreis"]);
});

await test("Verketten: vier Rechteckkanten (gemischt, teils umgedreht) → ein geschlossener Zug mit 4 Ecken; offene Linie bleibt offen", () => {
  const z = verketten([[[10, 0], [10, 5]], [[0, 0], [10, 0]], [[0, 5], [10, 5]], [[0, 5], [0, 0]], [[20, 0], [30, 0]]]);
  assert.equal(z.length, 2);
  assert.ok(z[0].geschlossen);
  istRechteck(z[0].punkte, [[0, 0], [10, 0], [10, 5], [0, 5]]);
  assert.ok(!z[1].geschlossen && z[1].punkte.length === 2);
});

await test("Flächenrand: Quadrat 10 × 10 mit quadratischem Loch (8 Dreiecke) → Außenring gegen, Loch im Uhrzeigersinn", () => {
  // Außen 0..10, Loch 4..6; Ring aus 8 Dreiecken
  const P = [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 4, 4, 0, 6, 4, 0, 6, 6, 0, 4, 6, 0];
  const I = [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const s = randSchleifen(P, I);
  assert.equal(s.length, 2);
  const flaeche = (r: number[][]) => r.reduce((a, p, i) => a + (p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1]) / 2, 0);
  const f = s.map(flaeche).sort((a, b) => b - a);
  assert.ok(nahe(f[0], 100) && nahe(f[1], -4), JSON.stringify(f));
});

await test("SVG/DXF-Schreiber: Rechteck 30 × 20 + Kreis r 4 – SVG viewBox in der Einheit, width/height in mm, Y gespiegelt; DXF 2000 mit $INSUNITS (mm 4, Zoll 1)", () => {
  const el = elementeAus([[[5, 5], [35, 5], [35, 25], [5, 25], [5, 5]], Array.from({ length: 33 }, (_, i) => [20 + 4 * Math.cos((i * Math.PI) / 16), 15 + 4 * Math.sin((i * Math.PI) / 16)] as P2)]);
  assert.deepEqual(el.map((e) => e.art), ["pfad", "kreis"]);
  const s = svgLesen(svgText(el));
  assert.equal(s.breite, 30);
  assert.equal(s.hoehe, 20);
  assert.deepEqual(s.viewBox, [5, -25, 30, 20]);
  istRechteck(s.pfade[0].punkte, [[5, -5], [35, -5], [35, -25], [5, -25]]);
  assert.ok(s.pfade[0].zu && nahe(s.kreise[0].c[0], 20, 1e-9) && nahe(s.kreise[0].c[1], -15, 1e-9) && nahe(s.kreise[0].r, 4, 1e-9));
  const z = svgLesen(svgText(el, { faktor: 1 / 25.4, einheit: "zoll" }));
  assert.ok(nahe(z.breite, 30, 1e-5) && nahe(z.viewBox[2], 30 / 25.4, 1e-6) && nahe(z.kreise[0].r, 4 / 25.4, 1e-6), "Zoll: Zahlen umgerechnet, physische Breite bleibt 30 mm");
  const d = dxfLesen(dxfText(el));
  assert.equal(d.insunits, 4);
  istRechteck(d.polylinien[0].punkte, [[5, 5], [35, 5], [35, 25], [5, 25]]);
  assert.ok(d.polylinien[0].zu && nahe(d.kreise[0].c[0], 20, 1e-9) && nahe(d.kreise[0].c[1], 15, 1e-9) && nahe(d.kreise[0].r, 4, 1e-9));
  assert.equal(dxfLesen(dxfText(el, { faktor: 1 / 25.4, einheit: "zoll" })).insunits, 1);
  // Waagrechte Linie (Höhe 0) in m → gültige viewBox mit Höhe > 0, um die Linie zentriert
  const linie = svgLesen(svgText(elementeAus([[[0, 0], [10, 0]]]), { faktor: 0.001, einheit: "m" }));
  assert.ok(linie.viewBox[3] > 0 && linie.hoehe > 0, JSON.stringify(linie.viewBox));
  assert.ok(nahe(linie.viewBox[1] + linie.viewBox[3] / 2, 0, 1e-9) && nahe(linie.viewBox[2], 0.01, 1e-9));
});

await test("Kreis r 10: DXF CIRCLE und SVG circle maßgenau, auch in cm", () => {
  const el = elementeAus([Array.from({ length: 97 }, (_, i) => [7 + 10 * Math.cos(i * Math.PI / 48), -3 + 10 * Math.sin(i * Math.PI / 48)] as P2)]);
  for (const f of [1, 0.1]) {
    const d = dxfLesen(dxfText(el, { faktor: f })), s = svgLesen(svgText(el, { faktor: f }));
    assert.equal(d.kreise.length, 1); assert.equal(d.polylinien.length, 0);
    assert.equal(s.kreise.length, 1); assert.equal(s.pfade.length, 0);
    assert.ok(nahe(d.kreise[0].c[0], 7 * f, 1e-6) && nahe(d.kreise[0].c[1], -3 * f, 1e-6) && nahe(d.kreise[0].r, 10 * f, 1e-6));
    assert.ok(nahe(s.kreise[0].c[0], 7 * f, 1e-6) && nahe(s.kreise[0].c[1], 3 * f, 1e-6));
    assert.equal(s.kreise[0].r, 10 * f);
    assert.equal(s.breite, 20); assert.equal(s.hoehe, 20);
  }
});

const bogenProben = (c: P2, r: number, start: number, winkel: number, n = 24): P2[] =>
  Array.from({ length: n + 1 }, (_, i) => [c[0] + r * Math.cos(start + winkel * i / n), c[1] + r * Math.sin(start + winkel * i / n)]);

await test("Netz: abgelehnte 8-/36-/47-Ecke bleiben exakt polygonal, auch bei umgekehrtem Umlauf", () => {
  for (const n of [8, 36, 47]) for (const richtung of [-1, 1]) {
    const punkte = Array.from({ length: n }, (_, i) => [10 * Math.cos(richtung * i * 2 * Math.PI / n), 10 * Math.sin(richtung * i * 2 * Math.PI / n)] as P2);
    const el = elementeAus([[...punkte, punkte[0]]], { kreise: "netz" });
    assert.deepEqual(el, [{ art: "pfad", punkte, geschlossen: true }]);
    const d = dxfLesen(dxfText(el));
    assert.equal(d.boegen.length + d.kreise.length, 0);
    assert.equal(d.polylinien[0].punkte.length, n);
    assert.ok(d.polylinien[0].bulges!.every((b) => b === 0));
    assert.doesNotMatch(strFromU8(svgText(el)), / A |<circle/);
  }
  // Auch offene Netz-Bögen bleiben mangels sicherer Kantenart unverändert.
  const punkte = bogenProben([0, 0], 10, 0, Math.PI);
  assert.deepEqual(elementeAus([punkte], { kreise: "netz" }), [{ art: "pfad", punkte, geschlossen: false }]);
});

await test("Lange Geraden: 4000 und 16000 Segmente bleiben exakt, Suche jeweils unter 1500 ms", () => {
  for (const n of [4000, 16000]) {
    const punkte = Array.from({ length: n + 1 }, (_, i) => [i / 4, i / 2] as P2);
    const start = performance.now();
    const el = elementeAus([punkte]);
    const dauer = performance.now() - start;
    assert.deepEqual(el, [{ art: "pfad", punkte, geschlossen: false }]);
    assert.ok(dauer < 1500, `${n} Geradensegmente: ${dauer.toFixed(1)} ms`);
    console.log(`  Gerade ${n} Segmente: ${dauer.toFixed(1)} ms`);
  }
});

await test("Ellipsen: 4000/16000 Segmente offen und geschlossen bleiben ohne Teilverrundung, jeweils unter 1500 ms", () => {
  for (const n of [4000, 16000]) for (const geschlossen of [false, true]) {
    const punkte = Array.from({ length: n + (geschlossen ? 0 : 1) }, (_, i) => {
      const w = i / n * (geschlossen ? 2 : 1.5) * Math.PI;
      return [20 * Math.cos(w), 10 * Math.sin(w)] as P2;
    });
    for (const kreise of ["kurven", "netz"] as const) {
      const start = performance.now();
      const el = elementeAus([geschlossen ? [...punkte, punkte[0]] : punkte], { kreise });
      const dauer = performance.now() - start;
      assert.deepEqual(el, [{ art: "pfad", punkte, geschlossen }]);
      assert.ok(dauer < 1500, `${n} Ellipsensegmente (${kreise}): ${dauer.toFixed(1)} ms`);
      console.log(`  Ellipse ${n} Segmente, ${geschlossen ? "geschlossen" : "offen"}, ${kreise}: ${dauer.toFixed(1)} ms`);
    }
  }
});

await test("Langer echter Kurvenbogen: 16000 Segmente werden in einem Durchlauf als ARC erkannt", () => {
  const punkte = bogenProben([5, 7], 10, Math.PI / 4, 1.5 * Math.PI, 16000);
  const start = performance.now();
  const d = dxfLesen(dxfText(elementeAus([punkte])));
  const dauer = performance.now() - start;
  assert.equal(d.boegen.length, 1); assert.equal(d.polylinien.length, 0);
  assert.deepEqual(d.boegen[0], { c: [5, 7], r: 10, start: 45, ende: 315 });
  assert.ok(dauer < 1500, `16000 Bogensegmente: ${dauer.toFixed(1)} ms`);
  console.log(`  Kreisbogen 16000 Segmente: ${dauer.toFixed(1)} ms`);
});

await test("Rundes Rechteck 30 × 20, r 3: vier Bulges ±tan(π/8), vier Geraden, SVG A in korrekter Richtung", () => {
  const linien: P2[][] = [
    [[3, 0], [27, 0]], bogenProben([27, 3], 3, -Math.PI / 2, Math.PI / 2),
    [[30, 3], [30, 17]], bogenProben([27, 17], 3, 0, Math.PI / 2),
    [[27, 20], [3, 20]], bogenProben([3, 17], 3, Math.PI / 2, Math.PI / 2),
    [[0, 17], [0, 3]], bogenProben([3, 3], 3, Math.PI, Math.PI / 2),
  ];
  for (const rueckwaerts of [false, true]) {
    const el = elementeAus(rueckwaerts ? linien.map((l) => [...l].reverse()).reverse() : linien);
    const d = dxfLesen(dxfText(el, { faktor: 0.1 }));
    assert.equal(d.polylinien.length, 1);
    const p = d.polylinien[0];
    assert.ok(p.zu); assert.equal(p.punkte.length, 8);
    assert.equal(p.bulges!.filter(Boolean).length, 4);
    p.bulges!.forEach((b, i) => {
      if (!b) return;
      assert.ok(nahe(b, (rueckwaerts ? -1 : 1) * Math.tan(Math.PI / 8), 1e-6));
      const q = p.punkte[(i + 1) % p.punkte.length], a = Math.hypot(q[0] - p.punkte[i][0], q[1] - p.punkte[i][1]) / 2;
      const h = a * Math.abs(b);
      assert.ok(nahe((h * h + a * a) / (2 * h), 0.3, 1e-6));
    });
    const svg = strFromU8(svgText(el));
    assert.equal((svg.match(/ A 3 3 0 0 /g) ?? []).length, 4);
    assert.equal((svg.match(new RegExp(` A 3 3 0 0 ${rueckwaerts ? 1 : 0} `, "g")) ?? []).length, 4);
    assert.deepEqual(svgLesen(svgText(el)).viewBox, [0, -20, 30, 20]);
  }
});

await test("Offene große Bögen ±270°: DXF ARC, Bulge, SVG large-arc/sweep und analytische Extrema; Polygon bleibt Polygon", () => {
  for (const sign of [-1, 1]) {
    const el = elementeAus([bogenProben([5, 7], 10, Math.PI / 4, sign * 3 * Math.PI / 2, 72)]);
    assert.equal(el[0].art, "pfad");
    if (el[0].art !== "pfad") throw new Error("Pfad erwartet");
    assert.equal(el[0].punkte.length, 2); assert.ok(!el[0].geschlossen);
    assert.ok(nahe(el[0].bulges![0], sign * Math.tan(3 * Math.PI / 8), 1e-6));
    for (const faktor of [1, 0.1]) {
      const dxf = dxfLesen(dxfText(el, { faktor }));
      assert.equal(dxf.polylinien.length, 0); assert.equal(dxf.boegen.length, 1);
      const d = dxf.boegen[0];
      assert.ok(nahe(d.c[0], 5 * faktor) && nahe(d.c[1], 7 * faktor)); assert.equal(d.r, 10 * faktor);
      assert.equal(d.start, sign > 0 ? 45 : 135); assert.equal(d.ende, sign > 0 ? 315 : 45);
      assert.equal((d.ende - d.start + 360) % 360, 270);
    }
    assert.match(strFromU8(svgText(el)), new RegExp(` A 10 10 0 1 ${sign > 0 ? 0 : 1} `));
    const s = svgLesen(svgText(el));
    assert.ok(nahe(s.breite, sign > 0 ? 10 + 5 * Math.SQRT2 : 20, 1e-6));
    assert.ok(nahe(s.hoehe, sign < 0 ? 10 + 5 * Math.SQRT2 : 20, 1e-6));
  }
  const p = bogenProben([0, 0], 10, 0, Math.PI * 2, 24);
  const polygon = elementeAus(p.slice(1).map((q, i) => [p[i], q]));
  assert.equal(dxfLesen(dxfText(polygon)).polylinien[0].punkte.length, 24);
  assert.doesNotMatch(strFromU8(svgText(polygon)), / A |<circle/);
});

await test("Je Objekt speichern: erste Datei im Dialog auf „B.stl“ umbenannt → die zweite überschreibt sie nicht, sondern heißt „B (2).stl“ im selben Ordner", async () => {
  const aufrufe: [string, string | null][] = [];
  const w = globalThis as { window?: unknown };
  const alt = w.window;
  w.window = { formwerk: {
    speichern: async (v: string, _d: Uint8Array, p: string | null) => (aufrufe.push([v, p]), p ?? "/ordner/B.stl"),
    speichernNeu: async (p: string) => (aufrufe.push([p.slice(p.lastIndexOf("/") + 1), p]), p),
  } };
  try {
    const d = new Uint8Array([1]);
    const text = await dateienSpeichern({ dateien: [{ name: "A.stl", daten: d }, { name: "B.stl", daten: d }] });
    assert.deepEqual(aufrufe, [["A.stl", null], ["B (2).stl", "/ordner/B (2).stl"]]);
    assert.equal(text, "2 Dateien gespeichert in /ordner/");
    aufrufe.length = 0;
    await dateienSpeichern({ dateien: ["A.stl", "b.STL", "B (2).STL", "B.stl"].map((name) => ({ name, daten: d })) });
    assert.deepEqual(aufrufe, [["A.stl", null], ["b (2).STL", "/ordner/b (2).STL"], ["B (2) (2).STL", "/ordner/B (2) (2).STL"], ["B (3).stl", "/ordner/B (3).stl"]]);
    // Speichern-Dialog abgebrochen → null, nichts weiter geschrieben
    w.window = { formwerk: { speichern: async () => null } };
    assert.equal(await dateienSpeichern({ dateien: [{ name: "A.stl", daten: d }, { name: "B.stl", daten: d }] }), null);
  } finally {
    w.window = alt;
  }
});

await test("Netzschreiber rein: OBJ/PLY/GLB eines Tetraeders – Leser von three.js sehen dieselben Dreiecke (PLY/OBJ in cm umgerechnet)", async () => {
  const t = [{ name: "Tetra eder", positionen: [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10], indizes: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3] }];
  const v = 1000 / 6;
  const o = objLesen(objText(t));
  assert.equal(o[0].name, "Tetra_eder");
  assert.ok(nahe(volumen(o[0].dreiecke), v, 1e-9));
  assert.ok(nahe(volumen(objLesen(objText(t, { faktor: 0.1 }))[0].dreiecke), v / 1000, 1e-12));
  assert.ok(nahe(volumen(plyLesen(plyBinaer(t))), v, 1e-4));
  assert.ok(nahe(volumen(plyLesen(plyBinaer(t, { faktor: 0.1 }))), v / 1000, 1e-7));
  const g = await gltfLesen(glbBinaer(t));
  assert.ok(nahe(volumen(g[0].dreiecke), v, 1e-3), `GLB ${volumen(g[0].dreiecke)}`);
});

// ══ Kern ═════════════════════════════════════════════════════════════════════════════════════════════════

async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());

const quader = async (ecke: Vec3, groesse: Vec3): Promise<Handle> => (await k().anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
const zylinder = async (basis: Vec3, radius: number, hoehe: number): Promise<Handle> => (await k().anfrage("primitiv", { def: { art: "zylinder", basis, achse: [0, 0, 1], radius, hoehe } })).koerper;
const abziehen = async (ziel: Handle, werkzeuge: Handle[]) => (await k().anfrage("boolean", { art: "abziehen", ziel, werkzeuge })).koerper;
type K = Extract<SzObjekt, { art: "koerper" }>;
const basis = { platzierung: [...EINS] as Matrix4, sichtbar: true, gesperrt: false };
const koerper = (id: string, handle: Handle, extra: Partial<K> = {}): K => ({ id, name: id, art: "koerper", handle, ...basis, druckbar: true, flaechenFarben: [], ...extra }) as K;
function szene(os: SzObjekt[], auswahl: Auswahl = LEERE_AUSWAHL): Szene {
  const s = { ...leereSzene(), objekte: new Map(os.map((o) => [o.id, o])) };
  laden({ szene: s, auswahl });
  return s;
}
const NETZFORMATE: ExportFormat[] = ["3mf", "stl", "obj", "ply", "amf", "glb", "gltf"];
// Alle Dreiecke einer Netzdatei (je Objekt), unabhängig gelesen
async function netzLesen(f: ExportFormat, d: Uint8Array): Promise<{ name: string; dreiecke: Dreiecke; normalen?: number[][] }[]> {
  if (f === "3mf") return dreiMfLesen(d);
  if (f === "stl") return [{ name: "", ...stlLesen(d) }];
  if (f === "obj") return objLesen(d);
  if (f === "ply") return [{ name: "", dreiecke: plyLesen(d) }];
  if (f === "amf") return amfLesen(d);
  return gltfLesen(d);
}

// Platte 20 × 10 × 5 mit durchgehender Bohrung r 3: V = 1000 − 45π (Tessellierung: Sehnenfehler < 1 %)
const V_LOCH = 1000 - 45 * Math.PI;
const platte = async () => abziehen(await quader([0, 0, 0], [20, 10, 5]), [await zylinder([10, 5, 0], 3, 5)]);

await test(`[${kernArt}] Rundreise Netzformate: Quader 20 × 10 × 5 (V 1000 exakt) und Platte mit Bohrung (V 1000 − 45π) – Volumen, Maße, Normalen außen`, async () => {
  const q = await quader([0, 0, 0], [20, 10, 5]);
  const p = await platte();
  for (const f of NETZFORMATE) {
    const s = szene([koerper("Quader", q)]);
    const teile = await netzLesen(f, (await exportErstellen(f, null, { szene: s })).daten);
    assert.equal(teile.length, 1, f);
    const t = teile[0].dreiecke;
    assert.ok(nahe(volumen(t), 1000, f === "ply" || f === "glb" || f === "gltf" ? 1e-3 : 1e-6), `${f}: V ${volumen(t)}`);
    const h = huelle(t);
    for (const [a, soll] of [20, 10, 5].entries()) assert.ok(nahe(h.mass[a], soll, 1e-5), `${f}: Maß ${a} ${h.mass[a]}`);
    normalenAussen(t, [10, 5, 2.5], teile[0].normalen);
    const tl = (await netzLesen(f, (await exportErstellen(f, null, { szene: szene([koerper("Platte", p)]) })).daten))[0].dreiecke;
    const vl = volumen(tl);
    // eingeschriebenes Vieleck: das Loch wird kleiner, das Volumen größer – höchstens um 1 % des Lochvolumens 45π
    assert.ok(vl > V_LOCH - 1e-3 && vl < V_LOCH + 0.01 * 45 * Math.PI, `${f}: V mit Bohrung ${vl} (soll ${V_LOCH} … +1 % Loch)`);
  }
});

await test(`[${kernArt}] Gespiegelter Körper (Platzierung mit det < 0): in JEDEM Netzformat Volumen +V und Normalen nach außen`, async () => {
  const q = await quader([0, 0, 0], [20, 10, 5]);
  const spiegel: Matrix4 = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 50, 0, 0, 1]; // x → 50 − x
  for (const f of NETZFORMATE)
    for (const flach of formatInfo(f).flach ? [false, true] : [false]) {
      const t = (await netzLesen(f, (await exportErstellen(f, null, { szene: szene([koerper("Spiegel", q, { platzierung: spiegel })]), flach })).daten))[0];
      assert.ok(nahe(volumen(t.dreiecke), 1000, 1e-3), `${f}/${flach}: V ${volumen(t.dreiecke)}`);
      const h = huelle(t.dreiecke);
      normalenAussen(t.dreiecke, [0, 1, 2].map((a) => (h.min[a] + h.max[a]) / 2), t.normalen);
      if (f === "stl") normalenAussen(t.dreiecke, [0, 1, 2].map((a) => (h.min[a] + h.max[a]) / 2), stlLesen((await exportErstellen(f, null, { szene: szene([koerper("Spiegel", q, { platzierung: spiegel })]), flach })).daten).normalen);
    }
});

await test(`[${kernArt}] Einheiten: STL in Zoll (20 mm → 0,787…), OBJ in cm, PLY in m; 3MF bleibt mm, glTF m mit Y oben (Hinweis bei anderer Wahl)`, async () => {
  const s = szene([koerper("Q", await quader([0, 0, 0], [20, 10, 5]))]);
  const stl = await exportErstellen("stl", null, { szene: s, einheit: "zoll" });
  assert.equal(stl.einheit, "zoll");
  assert.ok(nahe(huelle(stlLesen(stl.daten).dreiecke).mass[0], 20 / 25.4, 1e-6));
  assert.ok(stl.hinweise.some((h) => /Einheit Zoll/.test(h)));
  assert.ok(nahe(huelle(objLesen((await exportErstellen("obj", null, { szene: s, einheit: "cm" })).daten)[0].dreiecke).mass[2], 0.5, 1e-9));
  assert.ok(nahe(volumen(plyLesen((await exportErstellen("ply", null, { szene: s, einheit: "m" })).daten)), 1e-6, 1e-12));
  const mf = await exportErstellen("3mf", null, { szene: s, einheit: "zoll" });
  assert.equal(mf.einheit, "mm");
  assert.ok(nahe(huelle(dreiMfLesen(mf.daten)[0].dreiecke).mass[0], 20, 1e-6));
  assert.ok(mf.hinweise.some((h) => /3MF schreibt immer in Millimetern/.test(h)));
  const glb = await exportErstellen("glb", null, { szene: s });
  assert.equal(glb.einheit, "m");
  // roh (ohne Rückrechnung): Y-Ausdehnung = Höhe 5 mm = 0,005 m
  const roh = await new Promise<{ scene: Object3D }>((ok, err) => new GLTFLoader().parse(ab(glb.daten), "", ok as never, err));
  const pos = ((roh.scene.children[0] as Mesh).geometry.attributes.position.array as Float32Array).filter((_, i) => i % 3 === 1);
  assert.ok(nahe(Math.max(...pos) - Math.min(...pos), 0.005, 1e-7));
});

await test(`[${kernArt}] Je Objekt eine Datei: zwei Körper → zwei Dateien mit Teilnamen (STL, GLB, STEP); gleiche Namen eindeutig`, async () => {
  const a = await quader([0, 0, 0], [10, 10, 10]), b = await quader([30, 0, 0], [20, 10, 5]);
  const s = szene([koerper("Teil", a), koerper("Teil2", b)]);
  const stl = await exportErstellen("stl", null, { szene: s, jeObjekt: true });
  assert.deepEqual(stl.dateien.map((d) => d.name), ["Teil.stl", "Teil2.stl"]);
  assert.deepEqual(stl.dateien.map((d) => Math.round(volumen(stlLesen(d.daten).dreiecke))), [1000, 1000]);
  assert.equal(stl.daten, stl.dateien[0].daten);
  const glb = await exportErstellen("glb", null, { szene: s, jeObjekt: true });
  assert.equal(glb.dateien.length, 2);
  assert.deepEqual((await gltfLesen(glb.dateien[1].daten)).map((t) => t.name), ["Teil2"]);
  const gemeinsam = await exportErstellen("glb", null, { szene: s });
  assert.deepEqual((await gltfLesen(gemeinsam.daten)).map((t) => t.name), ["Teil", "Teil2"]);
  assert.equal(gemeinsam.dateien[0].name, "Formwerk-Teile.glb");
  const step = await exportErstellen("step", null, { szene: s, jeObjekt: true });
  assert.deepEqual(step.dateien.map((d) => d.name), ["Teil.step", "Teil2.step"]);
  for (const [i, d] of step.dateien.entries()) {
    const r = await k().anfrage("importieren", { format: "step", daten: d.daten });
    assert.equal(r.koerper.length, 1);
    assert.ok(nahe((await k().anfrage("info", { handle: r.koerper[0] })).volumen, 1000, 1e-6), `STEP ${i}`);
  }
  const gleich = szene([koerper("x1", a, { name: "Deckel" }), koerper("x2", b, { name: "Deckel" })]);
  assert.deepEqual((await exportErstellen("obj", null, { szene: gleich, jeObjekt: true })).dateien.map((d) => d.name), ["Deckel.obj", "Deckel (2).obj"]);
});

await test(`[${kernArt}] Netzkörper: in allen Netzformaten mit seinem Volumen; STEP/IGES/BREP lassen ihn mit Hinweis weg bzw. lehnen ab`, async () => {
  // Tetraeder als Netzkörper, um (5, 5, 0) verschoben: V = 1000/6
  const netz = { positionen: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]), indizes: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) };
  const nk = { id: "n1", name: "Netz", art: "netz", netz, ...basis, platzierung: verschiebung([5, 5, 0]), druckbar: true } as unknown as SzObjekt;
  for (const f of NETZFORMATE) {
    const t = await netzLesen(f, (await exportErstellen(f, null, { szene: szene([nk]) })).daten);
    assert.ok(nahe(volumen(t[0].dreiecke), 1000 / 6, 1e-3), `${f}: ${volumen(t[0].dreiecke)}`);
    assert.ok(nahe(huelle(t[0].dreiecke).min[0], 5, 1e-5), `${f}: Platzierung`);
  }
  await assert.rejects(exportErstellen("step", null, { szene: szene([nk]) }), /kann nur B-Rep-Körper/);
  const q = await quader([0, 0, 0], [10, 10, 10]);
  const gemischt = await exportErstellen("brep", null, { szene: szene([nk, koerper("Q", q)]) });
  assert.ok(gemischt.warnungen.some((w) => /„Netz“ ist ein Netzkörper – im BREP nicht möglich/.test(w)));
  assert.deepEqual(gemischt.koerper, ["Q"]);
});

await test(`[${kernArt}] STEP/BREP/IGES-Rundreise über den Kern: Platte mit Bohrung V = 1000 − 45π exakt, verschoben platziert; IGES nur nativ`, async () => {
  const p = await platte();
  const s = szene([koerper("Platte", p, { platzierung: verschiebung([100, 0, 0]) })]);
  for (const f of ["step", "brep", "iges"] as const) {
    if (f === "iges" && kernArt !== "nativ") {
      await assert.rejects(exportErstellen(f, null, { szene: s }), /IGES geht nur mit dem nativen Kern/);
      continue;
    }
    const e = await exportErstellen(f, null, { szene: s, flach: true });
    assert.equal(e.dateien[0].name, `Platte${formatInfo(f).endung}`);
    assert.ok(e.hinweise.some((h) => /bleibt in Szenenlage \(Flach legen nur für 3MF, STL, OBJ, PLY und AMF\)/.test(h)), e.hinweise.join("; "));
    const r = await k().anfrage("importieren", { format: f, daten: e.daten });
    assert.equal(r.koerper.length, 1, f);
    const v = (await k().anfrage("info", { handle: r.koerper[0] })).volumen;
    assert.ok(nahe(v, V_LOCH, 1e-4), `${f}: V ${v}`);
    // Platzierung steckt in der Datei: x_min = 100
    const n = await k().anfrage("tessellieren", { handle: r.koerper[0], qualitaet: "vorschau" });
    let xmin = Infinity;
    for (let i = 0; i < n.positionen.length; i += 3) xmin = Math.min(xmin, n.positionen[i]);
    assert.ok(nahe(xmin, 100, 1e-4), `${f}: x_min ${xmin}`);
  }
});

// ── SVG/DXF aus der Szene ────────────────────────────────────────────────────
await test(`[${kernArt}] SVG/DXF aus Kurven: Rechteck 30 × 20 ab (5, 5) + Kreis r 4 um (20, 15) gewählt → maßgenau (Kreis als CIRCLE/<circle>)`, async () => {
  const rechteck = (await k().anfrage("kurve", { def: { art: "polylinie", punkte: [[5, 5, 0], [35, 5, 0], [35, 25, 0], [5, 25, 0]], geschlossen: true } })).kurve;
  const kreis = (await k().anfrage("kurve", { def: { art: "kreis", mitte: [20, 15, 0], normale: [0, 0, 1], radius: 4 } })).kurve;
  const xy = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  const kurve = (id: string, handle: Handle) => ({ id, name: id, art: "kurve", handle, ...basis, ebene: xy }) as SzObjekt;
  szene([kurve("R", rechteck), kurve("K", kreis)], { objekte: ["R", "K"], teile: [] });
  const svg = await exportErstellen("svg");
  const s = svgLesen(svg.daten);
  assert.equal(s.pfade.length, 1);
  istRechteck(s.pfade[0].punkte, [[5, -5], [35, -5], [35, -25], [5, -25]]);
  assert.equal(s.kreise.length, 1);
  assert.ok(nahe(s.kreise[0].c[0], 20, 1e-4) && nahe(s.kreise[0].c[1], -15, 1e-4) && nahe(s.kreise[0].r, 4, 1e-4), JSON.stringify(s.kreise));
  assert.ok(nahe(s.breite, 30, 1e-4) && nahe(s.hoehe, 20, 1e-4));
  assert.ok(svg.hinweise[0].startsWith("2 Konturen, davon 1 Kreis"));
  const dxf = dxfLesen((await exportErstellen("dxf", null, { einheit: "cm" })).daten);
  assert.equal(dxf.insunits, 5);
  istRechteck(dxf.polylinien[0].punkte, [[0.5, 0.5], [3.5, 0.5], [3.5, 2.5], [0.5, 2.5]], 1e-5);
  assert.ok(nahe(dxf.kreise[0].c[0], 2, 1e-5) && nahe(dxf.kreise[0].c[1], 1.5, 1e-5) && nahe(dxf.kreise[0].r, 0.4, 1e-5));
  // ohne Auswahl, Umfang „sichtbar“: alle sichtbaren Kurven
  szene([kurve("R", rechteck), kurve("K", kreis)]);
  assert.equal(svgLesen((await exportErstellen("svg", null, { umfang: "sichtbar" })).daten).kreise.length, 1);
  // Vorgabe-Teile (Fern ids) gelten als Auswahl: nur das Rechteck
  const nurR = svgLesen((await exportErstellen("svg", [kurve("R", rechteck)])).daten);
  assert.ok(nurR.kreise.length === 0 && nurR.pfade.length === 1);
  // nichts Passendes → lesbarer Fehler
  szene([koerper("Q", await quader([0, 0, 0], [5, 5, 5]))]);
  await assert.rejects(exportErstellen("svg"), /Kurven wählen, eine ebene Fläche/);
});

await test(`[${kernArt}] Echte Kernbögen: rundes Rechteck als LWPOLYLINE mit vier Bulges und SVG A`, async () => {
  const xy = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  const punkte = [[3, 0], [27, 0], [30, 3], [30, 17], [27, 20], [3, 20], [0, 17], [0, 3]] as P2[];
  const mitten = [[27, 3], [27, 17], [3, 17], [3, 3]] as P2[];
  const objekte: SzObjekt[] = [];
  const xyz = (p: P2): Vec3 => [p[0], p[1], 0];
  for (let i = 0; i < 8; i++) {
    const a = punkte[i], b = punkte[(i + 1) % 8];
    const c = mitten[Math.floor(i / 2)];
    const m: P2 = [c[0] + (a[0] + b[0] - 2 * c[0]) / Math.SQRT2, c[1] + (a[1] + b[1] - 2 * c[1]) / Math.SQRT2];
    const def = i % 2 ? { art: "bogen3" as const, a: xyz(a), m: xyz(m), b: xyz(b) } : { art: "linie" as const, a: xyz(a), b: xyz(b) };
    const handle = (await k().anfrage("kurve", { def })).kurve;
    objekte.push({ id: `k${i}`, name: `k${i}`, art: "kurve", handle, ...basis, ebene: xy } as SzObjekt);
  }
  szene(objekte, { objekte: objekte.map((o) => o.id), teile: [] });
  const p = dxfLesen((await exportErstellen("dxf")).daten).polylinien[0];
  assert.ok(p.zu); assert.equal(p.punkte.length, 8);
  assert.equal(p.bulges!.filter(Boolean).length, 4);
  for (const b of p.bulges!.filter(Boolean)) assert.ok(nahe(b, Math.tan(Math.PI / 8), 1e-5));
  const svg = strFromU8((await exportErstellen("svg")).daten);
  assert.equal((svg.match(/ A /g) ?? []).length, 4);
  assert.deepEqual(svgLesen((await exportErstellen("svg")).daten).viewBox, [0, -20, 30, 20]);
});

// Block 30 × 20 × 10 mit Bohrung r 4 um (20, 15) – Deckfläche und Schnitt bei z 5 sind Rechteck + Kreis
async function block(): Promise<{ h: Handle; deckel: number; boden: number; mantel: number }> {
  const h = await abziehen(await quader([0, 0, 0], [30, 20, 10]), [await zylinder([20, 15, 0], 4, 10)]);
  const n = await k().anfrage("tessellieren", { handle: h, qualitaet: "export" });
  const zWerte = (f: { start: number; anzahl: number }) => Array.from(n.indizes.subarray(f.start, f.start + f.anzahl), (i) => n.positionen[3 * i + 2]);
  const deckel = n.flaechen.find((f) => zWerte(f).every((z) => nahe(z, 10, 1e-6)))!.tag;
  const boden = n.flaechen.find((f) => zWerte(f).every((z) => nahe(z, 0, 1e-6)))!.tag;
  const mantel = n.flaechen.find((f) => {
    const z = zWerte(f);
    return Math.min(...z) < 1e-6 && Math.max(...z) > 10 - 1e-6 && Array.from(n.indizes.subarray(f.start, f.start + f.anzahl)).every((i) => nahe(Math.hypot(n.positionen[3 * i] - 20, n.positionen[3 * i + 1] - 15), 4, 1e-4));
  })!.tag;
  return { h, deckel, boden, mantel };
}

await test(`[${kernArt}] SVG/DXF aus einer ebenen Fläche: Deckfläche → Rechteck 30 × 20 + Kreis r 4 (Welt-XY); Bodenfläche von unten gesehen (v = −y); Zylindermantel → Fehler „nicht eben“`, async () => {
  const b = await block();
  szene([koerper("Block", b.h)], { objekte: [], teile: [{ objekt: "Block", art: "flaeche", tag: b.deckel }] });
  const s = svgLesen((await exportErstellen("svg")).daten);
  istRechteck(s.pfade[0].punkte, [[0, 0], [30, 0], [30, -20], [0, -20]]);
  assert.ok(nahe(s.kreise[0].c[0], 20, 1e-4) && nahe(s.kreise[0].c[1], -15, 1e-4) && nahe(s.kreise[0].r, 4, 1e-4), JSON.stringify(s.kreise));
  szene([koerper("Block", b.h)], { objekte: [], teile: [{ objekt: "Block", art: "flaeche", tag: b.boden }] });
  const d = dxfLesen((await exportErstellen("dxf")).daten);
  istRechteck(d.polylinien[0].punkte, [[0, 0], [30, 0], [30, -20], [0, -20]]);
  assert.ok(nahe(d.kreise[0].c[0], 20, 1e-4) && nahe(d.kreise[0].c[1], -15, 1e-4) && nahe(d.kreise[0].r, 4, 1e-4));
  szene([koerper("Block", b.h)], { objekte: [], teile: [{ objekt: "Block", art: "flaeche", tag: b.mantel }] });
  await assert.rejects(exportErstellen("svg"), /nicht eben/);
});

await test(`[${kernArt}] SVG/DXF aus einem Ebenenschnitt: Ebene z = 5 gewählt → Schnitt des sichtbaren Blocks = Rechteck 30 × 20 + Kreis r 4; Ebene über dem Block → Fehler`, async () => {
  const b = await block();
  const ebene = (id: string, z: number) => ({ id, name: id, art: "ebene", ...basis, ebene: { ursprung: [0, 0, z], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, groesse: 50 }) as SzObjekt;
  szene([koerper("Block", b.h), ebene("E5", 5)], { objekte: ["E5"], teile: [] });
  const e = await exportErstellen("dxf");
  const d = dxfLesen(e.daten);
  assert.equal(d.polylinien.length, 1);
  istRechteck(d.polylinien[0].punkte, [[0, 0], [30, 0], [30, 20], [0, 20]]);
  assert.equal(d.kreise.length, 1);
  assert.ok(nahe(d.kreise[0].c[0], 20, 1e-4) && nahe(d.kreise[0].c[1], 15, 1e-4) && nahe(d.kreise[0].r, 4, 1e-4), JSON.stringify(d.kreise));
  assert.deepEqual(e.koerper, ["Block"]);
  szene([koerper("Block", b.h), ebene("E20", 20)], { objekte: ["E20"], teile: [] });
  await assert.rejects(exportErstellen("svg"), /schneidet keinen der Körper/);
});

// Entscheidung zur Alltagssprache: Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt es im Alltag
await test(`[${kernArt}] SVG/DXF-Hinweise: offener Schnitt durch einen Netzkörper, Kurven außerhalb einer Ebene – Werkstatt „Netz nicht dicht“ und „Skizzenebene“ wie bisher, „Geführt“ „STL-Teil nicht dicht“ und „Ebene der Skizze“`, async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const { fachwoerterIn } = await import("../src/befehle/woerter.ts");
  const ebene = { id: "E5", name: "E5", art: "ebene", ...basis, ebene: { ursprung: [0, 0, 5], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, groesse: 50 } as SzObjekt;
  const dreieck = { id: "n1", name: "Figur", art: "netz", netz: { positionen: new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 10]), indizes: new Uint32Array([0, 1, 2]) }, ...basis, druckbar: true } as unknown as SzObjekt;
  const xy = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  const linie = async (id: string, z: number) => ({ id, name: id, art: "kurve", handle: (await k().anfrage("kurve", { def: { art: "linie", a: [0, 0, z], b: [10, 0, z] } })).kurve, ...basis, ebene: xy }) as SzObjekt;
  const hinweise = async () => {
    szene([dreieck, ebene], { objekte: ["E5"], teile: [] });
    const schnitt = (await exportErstellen("svg")).hinweise;
    szene([await linie("L0", 0), await linie("L3", 3)], { objekte: ["L0", "L3"], teile: [] });
    return { schnitt, schief: (await exportErstellen("svg")).hinweise };
  };
  try {
    anordnungSetzen("werkstatt");
    const w = await hinweise();
    assert.ok(w.schnitt.includes("Schnitt durch „Figur“ hat einen offenen Zug (Netz nicht dicht)"), w.schnitt.join("; "));
    assert.ok(w.schief.includes("Nicht alle Kurven liegen in einer Ebene – senkrecht auf die Skizzenebene projiziert"), w.schief.join("; "));
    anordnungSetzen("gefuehrt");
    const g = await hinweise();
    assert.ok(g.schnitt.includes("Schnitt durch „Figur“ hat einen offenen Zug (STL-Teil nicht dicht)"), g.schnitt.join("; "));
    assert.ok(g.schief.includes("Nicht alle Kurven liegen in einer Ebene – senkrecht auf die Ebene der Skizze projiziert"), g.schief.join("; "));
    assert.deepEqual(fachwoerterIn([...g.schnitt, ...g.schief].join(" ")), []);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test(`[${kernArt}] Umfang: „auswahl“ ohne Auswahl → Fehler; „alle“ nimmt auch versteckte Körper; „sichtbar“ nur sichtbare`, async () => {
  const a = await quader([0, 0, 0], [10, 10, 10]), b = await quader([30, 0, 0], [10, 10, 10]);
  szene([koerper("A", a), koerper("B", b, { sichtbar: false })]);
  await assert.rejects(exportErstellen("stl", null, { umfang: "auswahl" }), /Kein Körper ausgewählt/);
  assert.equal(stlLesen((await exportErstellen("stl", null, { umfang: "alle" })).daten).dreiecke.length, 24);
  assert.equal(stlLesen((await exportErstellen("stl", null, { umfang: "sichtbar" })).daten).dreiecke.length, 12);
  szene([koerper("A", a), koerper("B", b)], { objekte: ["B"], teile: [] });
  assert.deepEqual((await exportErstellen("obj", null, {})).koerper, ["B"]);
});

console.log(`\n${n} Tests grün (${kernArt})`);
process.exit(0);
