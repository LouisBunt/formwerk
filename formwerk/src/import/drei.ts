// PLY, glTF/GLB und FBX über die three.js-Lader (examples/jsm/loaders, MIT) – sie laufen auch in Node (Tests); Texturen
// bekommen sie nie. Jedes Mesh (Dreiecke, keine Linien/Punkte) wird mit seiner Weltmatrix zu einem Teil. Achsen und
// Einheit rechnet erst der Import um (glTF ist laut Norm Y oben in Metern, FBX meist Y oben in cm).
// Dateien aus dem Netz: glTF und FBX werden geprüft, bevor der Lader Speicher nach ihren Angaben anlegt
// (gltfVorpruefen, fbxVorpruefen), und der Lader bekommt nur, was Formwerk nutzt (gltfBereinigen, fbxBereinigt) – was er
// sonst je Verweis, Verbindung oder Schicht noch einmal aufbaute (Animationen, Formziele, Skins, Bilder), zählte keine
// Prüfung. Vor dem Kopieren zählt szeneTeile Einzelteile, Dreiecke und Punkte (netzteile.ts).

import type { BufferGeometry, Matrix4, Object3D } from "three";
import { NETZ_TEILE_MAX, type NetzTeil, netzUmfangPruefen } from "./netzteile.ts";
import { deflateHoechstens, ZIP_GESAMT_SOCKEL } from "./zip.ts";
import { gebiet, tr } from "../sprache/sprache.ts";
import { FBX_ENTPACKT_MAX, fbxEntpacktGrenze, fbxSkelettLesen, hautFuerPunkte } from "./fbx-skelett.ts";
import { hautTransformieren } from "../netz/haut.ts";
import { istEinheit } from "../netz/netz.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const ab = (d: Uint8Array): ArrayBuffer => (d.byteOffset === 0 && d.byteLength === d.buffer.byteLength ? (d.buffer as ArrayBuffer) : (d.slice().buffer as ArrayBuffer));

function geometrieTeil(g: BufferGeometry, name: string, matrix?: { elements: number[] }): NetzTeil | null {
  const p = g.getAttribute("position");
  if (!p || p.count === 0) return null;
  const pos = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (matrix) {
      const e = matrix.elements;
      const nx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const ny = e[1] * x + e[5] * y + e[9] * z + e[13];
      const nz = e[2] * x + e[6] * y + e[10] * z + e[14];
      x = nx;
      y = ny;
      z = nz;
    }
    pos[3 * i] = x;
    pos[3 * i + 1] = y;
    pos[3 * i + 2] = z;
  }
  let ind: Uint32Array | undefined = g.index ? Uint32Array.from(g.index.array as ArrayLike<number>) : undefined;
  if (!ind && p.count % 3 !== 0) return null;
  // Spiegelnde Weltmatrix: Windung umdrehen
  if (matrix) {
    const e = matrix.elements;
    const det = e[0] * (e[5] * e[10] - e[9] * e[6]) - e[4] * (e[1] * e[10] - e[9] * e[2]) + e[8] * (e[1] * e[6] - e[5] * e[2]);
    if (det < 0) {
      const n = ind ? ind.length : p.count;
      const neu = new Uint32Array(n);
      for (let i = 0; i < n; i += 3) {
        neu[i] = ind ? ind[i] : i;
        neu[i + 1] = ind ? ind[i + 2] : i + 2;
        neu[i + 2] = ind ? ind[i + 1] : i + 1;
      }
      ind = neu;
    }
  }
  return { name, positionen: pos, ...(ind && { indizes: ind }) };
}

type Knoten3D = Object3D & { isMesh?: boolean; isSkinnedMesh?: boolean; isLine?: boolean; isPoints?: boolean; geometry?: BufferGeometry; drawMode?: number; isInstancedMesh?: boolean; count?: number; getMatrixAt?: (i: number, z: Matrix4) => void };

// Jedes Mesh wird je Knoten (und je Instanz) kopiert – Knoten können sich ein Mesh teilen, eine Instanz-Liste kann
// lang sein. Darum erst zählen, dann kopieren (netzteile.ts, NETZ_*_MAX). Ein Knoten hängt in three.js an genau einem
// Eltern-Knoten (die Lader merken sich jeden Knoten einmal und hängen ihn um): Verweise auf Knoten vervielfachen sich
// nicht – die Wurzeln, die der glTF-Lader klonte, nimmt gltfBereinigen vorher heraus.
// `jeTeil` (FBX-Skelett): je übernommenem Teil das Objekt des Laders – das Teil, das es zurückgibt, wird übernommen.
export function szeneTeile(wurzel: Object3D, wo: string, jeTeil?: (o: Object3D, t: NetzTeil, g: BufferGeometry) => NetzTeil): { teile: NetzTeil[]; uebersprungen: number } {
  wurzel.updateMatrixWorld(true);
  let teileSumme = 0, dreieckeSumme = 0, punkteSumme = 0;
  wurzel.traverse((o) => {
    const m = o as Knoten3D;
    if (m.isLine || m.isPoints || !m.isMesh || !m.geometry) return;
    const p = m.geometry.getAttribute("position");
    if (!p || p.count === 0) return;
    const kopien = m.isInstancedMesh && m.getMatrixAt && m.count ? m.count : 1;
    teileSumme += kopien;
    dreieckeSumme += (kopien * (m.geometry.index ? m.geometry.index.count : p.count)) / 3;
    punkteSumme += kopien * p.count;
  });
  netzUmfangPruefen(wo, teileSumme, dreieckeSumme, punkteSumme);
  const teile: NetzTeil[] = [];
  let uebersprungen = 0;
  wurzel.traverse((o) => {
    const m = o as Knoten3D;
    if (m.isLine || m.isPoints) {
      uebersprungen++;
      return;
    }
    if (!m.isMesh || !m.geometry) return;
    if (m.isInstancedMesh && m.getMatrixAt && m.count) {
      // Instanzen (glTF EXT_mesh_gpu_instancing): je Instanz Weltmatrix × Instanzmatrix
      const im = o.matrixWorld.clone();
      for (let i = 0; i < m.count; i++) {
        m.getMatrixAt(i, im);
        const t = geometrieTeil(m.geometry, m.count > 1 ? `${o.name} ${i + 1}`.trim() : o.name, im.premultiply(o.matrixWorld));
        if (t) teile.push(t);
      }
      return;
    }
    const t = geometrieTeil(m.geometry, o.name, o.matrixWorld);
    if (t) teile.push(jeTeil ? jeTeil(o, t, m.geometry) : t);
  });
  return { teile, uebersprungen };
}

export async function plyLesen(d: Uint8Array, wo = "PLY"): Promise<NetzTeil[]> {
  const { PLYLoader } = await import("three/examples/jsm/loaders/PLYLoader.js");
  let g: BufferGeometry;
  try {
    g = new PLYLoader().parse(ab(d));
  } catch (e) {
    throw fehler(tr`„${wo}“ ließ sich nicht lesen (${e instanceof Error ? e.message : e})`);
  }
  // Flächen laut Kopf („element face N“): mit Flächenfarben/-UVs liefert der Lader eine Dreieckssuppe ohne Index
  const kopf = new TextDecoder("latin1").decode(d.subarray(0, Math.min(d.byteLength, 4096)));
  const ende = kopf.indexOf("end_header");
  const flaechen = Number(/^element\s+face\s+(\d+)/m.exec(ende >= 0 ? kopf.slice(0, ende) : kopf)?.[1] ?? 0);
  const p = g.getAttribute("position");
  if (!flaechen || (g.index ? g.index.count === 0 : !p || p.count < 3)) throw fehler(tr`„${wo}“ enthält keine Flächen – nur eine Punktwolke (Scan); erst in einem Netz-Programm vernetzen`);
  const t = geometrieTeil(g, "");
  if (!t) throw fehler(tr`„${wo}“ enthält keine Dreiecke`);
  return [t];
}

// glTF vor dem Lader: three.js legt Speicher nach den Zahlen im JSON an, bevor szeneTeile zählen kann – eine
// Instanz-Liste (EXT_mesh_gpu_instancing) mit 50 Mio. Einträgen füllt 3,2 GB, ein Accessor ohne Daten (mit Nullen
// gefüllt, auch „sparse“) beliebig viel. Und er baut je Verweis noch einmal auf, was dieselben Daten nennt: je Animations-
// kanal Zeiten und Werte als neue Float32Array (20 Kanäle auf 1 MB: +170 MB), je bufferView eine Kopie ihres Ausschnitts
// (100 Ausschnitte über 1 MB: +110 MB), je Wurzel der Szene, die schon einen Eltern hat, einen Klon samt allem darunter
// (eine Kette aus 600 Knoten, jeder auch Wurzel: 180 000 Knoten aus 14 KB), je Bild ein dekodiertes Bild.
// Darum bekommt der Lader nur, was Formwerk nutzt (gltfBereinigen): die Standardszene mit jeder Wurzel einmal und nur,
// wenn sie nicht schon Kind eines Knotens darunter ist (so erscheint sie, wie die Norm es will, unter ihrem Eltern), die
// Knoten (Lage, Kinder, Netz, Instanzen), die Netze (Punkte, Indizes, Art) und Accessoren, Datenbereiche und Puffer –
// keine Animationen, Skins, Formziele, Materialien, Bilder, Kameras, Lichter. Was dann bleibt, wird gezählt, wie der
// Lader es anlegt: Einzelteile, Dreiecke und Punkte wie szeneTeile (jedes Primitiv je erreichbarem Knoten und Instanz),
// die Werte, die er ohne Daten anlegt (höchstens so viele, wie 25 Mio. Punkte haben), die Datenbereiche (je bufferView
// eine Kopie: zusammen höchstens das Doppelte der Datei, mindestens 64 MB – echte Dateien teilen ihre Puffer, zusammen
// also höchstens einmal die Datei) und die Knoten (je Knoten ein Objekt samt Zusagen, ≈ 6 KB: höchstens so viele, wie
// Formwerk Einzelteile liest). Kein lesbares JSON: das meldet der Lader.
// Gezählt wird nur, was die Form hat, die glTF verlangt (gltfForm): der Lader rechnet auch mit einer Anzahl oder einem
// Verweis als Text ("5000000", "0") und mit einem Objekt statt einer Liste – die Zählung sähe darin nichts. Ebenso
// verweist eine Datei nur auf eingebettete Daten (data:): andere Verweise lüde der Lader nach (Netz, Gerätedateien).
// Erweiterungen: nur die aus GLTF_ERWEITERUNGEN gehen weiter, an jeder Stelle (Liste der Datei, Knoten, Datenbereiche) –
// jede andere legte der Lader in userData ab, und je Klon eines Netzes kopiert Object3D.copy userData tief (1 MB an einem
// Primitiv, 20 Knoten auf dasselbe Netz: +361 MB). Die Listen extensionsUsed/-Required sucht er gegeneinander ab
// (80 000 × 80 000 Namen: 5 s) – weiter geht nur, was davon in GLTF_ERWEITERUNGEN steht, je einmal. Meshopt: ohne Decoder
// nimmt der Lader die Rückfalldaten oder meldet, dass er einen braucht. Draco: ohne Decoder läse er Nullen statt der
// Punkte – abgelehnt, wo der Lader bisher scheiterte (in extensionsUsed oder an einem Primitiv der Szene).
// Namen von Knoten und Netzen gekürzt wie beim Übernehmen (NAME_MAX im Import): der Lader bereinigt den Netznamen je
// Primitiv neu (1 MB Name × 200 Primitive: 1,8 s).
const GLTF_NULLWERTE_MAX = 75_000_000;
const GLTF_INSTANZEN = "EXT_mesh_gpu_instancing";
const GLTF_MESHOPT = ["EXT_meshopt_compression", "KHR_meshopt_compression"];
const GLTF_ERWEITERUNGEN = [GLTF_INSTANZEN, "KHR_mesh_quantization", ...GLTF_MESHOPT];
const GLTF_DRACO = "KHR_draco_mesh_compression";
const GLTF_NAME_MAX = 180;
export const GLTF_KNOTEN_MAX = NETZ_TEILE_MAX;
const GLTF_SICHTEN_FAKTOR = 2;
// Als Map: ein Typ wie „constructor“ träfe in einem Objekt eine geerbte Funktion, und die Summe würde NaN
const GLTF_KOMPONENTEN: ReadonlyMap<unknown, number> = new Map([["SCALAR", 1], ["VEC2", 2], ["VEC3", 3], ["VEC4", 4], ["MAT2", 4], ["MAT3", 9], ["MAT4", 16]]);
type GltfAccessor = { bufferView?: number; count?: number; type?: string; sparse?: unknown };
type GltfInstanzen = { attributes?: Record<string, number> };
type GltfKnoten = { mesh?: number; children?: number[]; extensions?: { EXT_mesh_gpu_instancing?: GltfInstanzen } & Record<string, unknown> } & Record<string, unknown>;
type GltfPrimitiv = { attributes?: Record<string, number>; indices?: number; mode?: number } & Record<string, unknown>;
export type Gltf = {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfKnoten[];
  meshes?: ({ primitives?: GltfPrimitiv[] } & Record<string, unknown>)[];
  accessors?: GltfAccessor[];
  bufferViews?: { byteLength?: number }[];
  buffers?: { uri?: unknown }[];
  images?: { uri?: unknown }[];
} & Record<string, unknown>;
function gltfForm(j: Gltf, wo: string): void {
  const kaputt = () => fehler(tr`„${wo}“ ist beschädigt: Eine Anzahl, ein Verweis oder eine Liste darin hat nicht die Form, die glTF verlangt.`);
  const feld = (x: unknown): Record<string, unknown> => (x !== null && typeof x === "object" ? (x as Record<string, unknown>) : {});
  const liste = (x: unknown): unknown[] => {
    if (x !== undefined && !Array.isArray(x)) throw kaputt();
    return (x ?? []) as unknown[];
  };
  const ganz = (x: unknown) => {
    if (x !== undefined && !(typeof x === "number" && Number.isInteger(x) && x >= 0)) throw kaputt();
  };
  for (const a of liste(j.accessors)) {
    ganz(feld(a).count);
    ganz(feld(a).bufferView);
  }
  for (const v of liste(j.bufferViews)) for (const z of ["buffer", "byteOffset", "byteLength"]) ganz(feld(v)[z]);
  for (const m of liste(j.meshes))
    for (const p of liste(feld(m).primitives)) {
      ganz(feld(p).indices);
      ganz(feld(p).mode);
      for (const i of Object.values(feld(feld(p).attributes))) ganz(i);
    }
  for (const k of liste(j.nodes)) {
    ganz(feld(k).mesh);
    for (const c of liste(feld(k).children)) ganz(c);
    for (const i of Object.values(feld(feld(feld(feld(k).extensions).EXT_mesh_gpu_instancing).attributes))) ganz(i);
  }
  ganz(j.scene);
  for (const s of liste(j.scenes)) for (const k of liste(feld(s).nodes)) ganz(k);
  // Nur Puffer: Bilder gibt gltfBereinigen nie an den Lader weiter, ihre Verweise laden also nichts nach
  for (const q of liste(j.buffers)) {
    const uri = feld(q).uri;
    if (uri !== undefined && !(typeof uri === "string" && /^data:/i.test(uri))) throw fehler(tr`„${wo}“ verweist auf externe Dateien (.bin, Texturen) – bitte als .glb (alles in einer Datei) exportieren`);
  }
}

// Ohne Felder, die nichts enthalten (der Lader fragt „!== undefined“)
const mitWerten = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, w]) => w !== undefined)) as T;
const istObjekt = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
// Nur die genannten Felder; was kein Objekt ist, bleibt, wie es ist (daran scheitert der Lader wie bisher)
const nur = <T>(o: T, felder: readonly string[]): T => (istObjekt(o) ? (Object.fromEntries(felder.filter((f) => o[f] !== undefined).map((f) => [f, o[f]])) as T) : o);
const jeObjekt =
  <T>(f: (o: T & Record<string, unknown>) => T) =>
  (o: T): T =>
    istObjekt(o) ? f(o as T & Record<string, unknown>) : o;

// Die Knoten, die der Lader für die Szene lädt: von den Wurzeln über die Kinder, jeder einmal (er merkt sich jeden Knoten)
function gltfErreichbar(j: Gltf, wurzeln: readonly number[]): Set<number> {
  const knoten = j.nodes ?? [];
  const da = new Set<number>();
  const offen = [...wurzeln];
  while (offen.length) {
    const k = offen.pop()!;
    if (da.has(k) || !knoten[k]) continue;
    da.add(k);
    for (const c of knoten[k].children ?? []) offen.push(c);
  }
  return da;
}

/** Das JSON, das der Lader bekommt: nur, was Formwerk nutzt (Form vorher geprüft, gltfForm). */
export function gltfBereinigen(j: Gltf): Gltf {
  const szene = j.scenes?.[j.scene ?? 0];
  // Jede Wurzel einmal; eine, die Kind eines geladenen Knotens ist, steht dort (der Lader klonte sie sonst)
  const genannt = [...new Set(szene?.nodes ?? [])];
  const kinder = new Set<number>();
  for (const k of gltfErreichbar(j, genannt)) for (const c of j.nodes?.[k]?.children ?? []) kinder.add(c);
  const wurzeln = genannt.filter((k) => !kinder.has(k));
  const name = (n: unknown) => (typeof n === "string" ? n.slice(0, GLTF_NAME_MAX) : n);
  const erweiterungen = (l: unknown) => {
    const da = Array.isArray(l) ? GLTF_ERWEITERUNGEN.filter((e) => l.includes(e)) : [];
    return da.length ? da : undefined;
  };
  const knoten = jeObjekt<GltfKnoten>((k) => {
    const inst = istObjekt(k.extensions) ? k.extensions[GLTF_INSTANZEN] : undefined;
    return mitWerten({ name: name(k.name), matrix: k.matrix, translation: k.translation, rotation: k.rotation, scale: k.scale, children: k.children, mesh: k.mesh, extensions: inst ? { [GLTF_INSTANZEN]: nur(inst, ["attributes"]) } : undefined });
  });
  const primitiv = jeObjekt<GltfPrimitiv>((p) => mitWerten({ attributes: p.attributes?.POSITION === undefined ? {} : { POSITION: p.attributes.POSITION }, indices: p.indices, mode: p.mode } as GltfPrimitiv));
  const sparse = jeObjekt<unknown>((s) => mitWerten({ count: s.count, indices: nur(s.indices, ["bufferView", "byteOffset", "componentType"]), values: nur(s.values, ["bufferView", "byteOffset"]) }));
  const sicht = jeObjekt<Record<string, unknown>>((v) => {
    const e = istObjekt(v.extensions) ? v.extensions : {};
    const meshopt = GLTF_MESHOPT.filter((n) => e[n]).map((n) => [n, nur(e[n], ["buffer", "byteOffset", "byteLength", "byteStride", "count", "mode", "filter"])]);
    return mitWerten({ ...nur(v, ["buffer", "byteOffset", "byteLength", "byteStride"]), extensions: meshopt.length ? Object.fromEntries(meshopt) : undefined });
  });
  return mitWerten({
    asset: nur(j.asset, ["version"]),
    extensionsUsed: erweiterungen(j.extensionsUsed),
    extensionsRequired: erweiterungen(j.extensionsRequired),
    scene: szene ? 0 : undefined,
    scenes: szene ? [{ nodes: wurzeln }] : undefined,
    nodes: j.nodes?.map(knoten),
    meshes: j.meshes?.map(jeObjekt((m) => mitWerten({ name: name(m.name), primitives: m.primitives?.map(primitiv) }))),
    accessors: j.accessors?.map(jeObjekt((a) => mitWerten({ ...nur(a, ["bufferView", "byteOffset", "componentType", "normalized", "count", "type", "min", "max"]), sparse: sparse(a.sparse) }))),
    bufferViews: j.bufferViews?.map(sicht),
    buffers: j.buffers?.map((b) => nur(b, ["uri", "byteLength", "type"])),
  });
}

// Draco: ohne Decoder (Formwerk hat keinen) scheiterte der Lader an der Erweiterung in extensionsUsed und an jedem
// Primitiv der Szene, das sie trägt. Bereinigt käme er nicht mehr dorthin und läse die Punkte als Nullen – darum hier
// abgelehnt, genau dort, wo er scheiterte. `j`: bereinigt (die Szene), `roh`: wie in der Datei (die Primitive).
function gltfDraco(roh: Gltf, j: Gltf): boolean {
  if (Array.isArray(roh.extensionsUsed) && roh.extensionsUsed.includes(GLTF_DRACO)) return true;
  for (const k of gltfErreichbar(j, j.scenes?.[0]?.nodes ?? [])) {
    const mesh = j.nodes?.[k]?.mesh;
    const prims = mesh === undefined ? undefined : roh.meshes?.[mesh]?.primitives;
    if (Array.isArray(prims) && prims.some((p) => istObjekt(p) && istObjekt(p.extensions) && p.extensions[GLTF_DRACO])) return true;
  }
  return false;
}

/**
 * Prüft das JSON einer glTF-Datei (Form, Umfang) und liefert, was der Lader bekommt; null, wenn es kein JSON ist.
 * `dateiBytes`: Größe der ganzen Datei (für die Datenbereiche).
 */
export function gltfVorpruefen(jsonText: string, wo: string, dateiBytes = jsonText.length): Gltf | null {
  let roh: Gltf;
  try {
    roh = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!roh || typeof roh !== "object") return null;
  gltfForm(roh, wo);
  const j = gltfBereinigen(roh);
  if (gltfDraco(roh, j)) throw fehler(tr`„${wo}“ ist mit Draco komprimiert – das liest Formwerk nicht. Bitte ohne Draco-Kompression exportieren.`);
  const z = (n: number) => n.toLocaleString(gebiet());
  const zuGross = (text: string) => Object.assign(new Error(tr`„${wo}“ ist zu groß: ${text}`), { code: "zu_gross" });
  const accessoren = j.accessors ?? [];
  const anzahl = (i: number | undefined) => (i === undefined ? 0 : (accessoren[i]?.count ?? 0));
  let nullwerte = 0;
  accessoren.forEach((a, i) => {
    if (a && (a.bufferView === undefined || a.sparse !== undefined)) nullwerte += anzahl(i) * (GLTF_KOMPONENTEN.get(a.type) ?? 16);
  });
  const erreichbar = gltfErreichbar(j, j.scenes?.[0]?.nodes ?? []);
  let teile = 0, dreiecke = 0, punkte = 0;
  for (const i of erreichbar) {
    const k = j.nodes![i];
    const prims = k.mesh !== undefined ? j.meshes?.[k.mesh]?.primitives : undefined;
    if (!prims) continue;
    const inst = k.extensions?.EXT_mesh_gpu_instancing?.attributes;
    const kopien = inst ? Math.max(1, anzahl(Object.values(inst)[0])) : 1; // der Lader nimmt die Zahl des ersten
    for (const p of prims) {
      const n = anzahl(p?.indices ?? p?.attributes?.POSITION);
      const mode = p?.mode ?? 4;
      teile += kopien;
      dreiecke += kopien * (mode === 4 ? n / 3 : mode === 5 || mode === 6 ? Math.max(0, n - 2) : 0);
      punkte += kopien * anzahl(p?.attributes?.POSITION);
    }
  }
  netzUmfangPruefen(wo, teile, Math.floor(dreiecke), punkte);
  if (nullwerte > GLTF_NULLWERTE_MAX) throw zuGross(tr`Sie verlangt Platz für ${z(nullwerte)} Zahlen, die nicht in der Datei stehen – Formwerk legt höchstens ${z(GLTF_NULLWERTE_MAX)} an.`);
  const sichten = (j.bufferViews ?? []).reduce((s, v) => s + (v?.byteLength ?? 0), 0);
  const sichtenMax = Math.max(ZIP_GESAMT_SOCKEL, GLTF_SICHTEN_FAKTOR * dateiBytes);
  const mb = (b: number) => `${z(Math.max(1, Math.round(b / 1024 ** 2)))} MB`;
  if (sichten > sichtenMax) throw zuGross(tr`Ihre Datenbereiche ergäben zusammen ${mb(sichten)} – aus einer Datei dieser Größe liest Formwerk höchstens ${mb(sichtenMax)}.`);
  if (erreichbar.size > GLTF_KNOTEN_MAX) throw zuGross(tr`Ihre Szene hat ${z(erreichbar.size)} Knoten – Formwerk liest höchstens ${z(GLTF_KNOTEN_MAX)} aus einer Datei.`);
  return j;
}

// GLB: die Blöcke so durchgehen wie der Lader (GLTFBinaryExtension) – Gesamtlänge aus dem Kopf, je Block Länge und Art;
// vom Datenblock (BIN) gilt der letzte. Der Lader nimmt den letzten JSON-Block, die Norm erlaubt genau einen: mehrere
// sind mehrdeutig (die Prüfung läse einen anderen als der Lader) und darum ein Fehler. Wo der Lader scheiterte (Fassung
// 1, ein Block über das Dateiende, kein JSON), scheitert das Lesen hier mit seiner Meldung – er bekommt die Datei nie.
function glbBloecke(d: Uint8Array, wo: string): { json: string; bin: Uint8Array | null } {
  const nicht = (grund: string) => fehler(tr`„${wo}“ ließ sich nicht lesen (${grund})`);
  if (d.byteLength < 12) throw nicht(tr("GLB-Kopf unvollständig"));
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (dv.getUint32(4, true) < 2) throw nicht(tr("GLB der Fassung 1"));
  const laenge = dv.getUint32(8, true);
  let json: string | null = null;
  let bin: Uint8Array | null = null;
  for (let i = 12; i < laenge; ) {
    if (i + 8 > d.byteLength) throw nicht(tr("ein GLB-Block reicht über das Dateiende hinaus"));
    const n = dv.getUint32(i, true), art = dv.getUint32(i + 4, true);
    i += 8;
    if (art === 0x4e4f534a) {
      if (json !== null) throw fehler(tr`„${wo}“ ist beschädigt: Sie enthält mehr als eine Beschreibung der Szene (JSON-Block) – welche gilt, ist nicht eindeutig.`);
      if (i + n > d.byteLength) throw nicht(tr("ein GLB-Block reicht über das Dateiende hinaus"));
      json = new TextDecoder().decode(d.subarray(i, i + n));
    } else if (art === 0x004e4942) bin = d.subarray(i, Math.min(i + n, d.byteLength));
    i += n;
  }
  if (json === null) throw nicht(tr("keine Beschreibung der Szene im GLB"));
  return { json, bin };
}

// GLB aus dem bereinigten JSON und dem Datenblock der Datei (je auf 4 Byte aufgefüllt, wie die Norm es will)
function glbNeu(j: Gltf, bin: Uint8Array | null): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(j));
  const jl = (json.length + 3) & ~3, bl = bin ? (bin.length + 3) & ~3 : 0;
  const aus = new Uint8Array(12 + 8 + jl + (bin ? 8 + bl : 0));
  const dv = new DataView(aus.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, aus.length, true);
  dv.setUint32(12, jl, true);
  dv.setUint32(16, 0x4e4f534a, true);
  aus.set(json, 20);
  aus.fill(0x20, 20 + json.length, 20 + jl);
  if (bin) {
    dv.setUint32(20 + jl, bl, true);
    dv.setUint32(24 + jl, 0x004e4942, true);
    aus.set(bin, 28 + jl);
  }
  return aus.buffer;
}

export async function gltfLesen(d: Uint8Array, wo = "glTF"): Promise<{ teile: NetzTeil[]; warnungen: string[] }> {
  const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
  const istGlb = d[0] === 0x67 && d[1] === 0x6c && d[2] === 0x54 && d[3] === 0x46;
  let daten: ArrayBuffer | Gltf;
  if (istGlb) {
    const { json, bin } = glbBloecke(d, wo);
    const j = gltfVorpruefen(json, wo, d.byteLength);
    if (!j) throw fehler(tr`„${wo}“ ließ sich nicht lesen (die Beschreibung der Szene ist kein JSON)`);
    daten = glbNeu(j, bin);
  } else {
    const text = new TextDecoder().decode(d);
    if (/"uri"\s*:\s*"(?!data:)/.test(text)) throw fehler(tr`„${wo}“ verweist auf externe Dateien (.bin, Texturen) – bitte als .glb (alles in einer Datei) exportieren`);
    const j = gltfVorpruefen(text, wo, d.byteLength);
    if (!j) throw fehler(tr`„${wo}“ ließ sich nicht lesen (kein JSON)`);
    daten = j; // als Objekt: der Lader nimmt es, wie es ist
  }
  const gltf = await new Promise<{ scene?: Object3D }>((ok, nein) => {
    try {
      new GLTFLoader().parse(daten as ArrayBuffer, "", ok as (g: unknown) => void, (e: unknown) => nein(e));
    } catch (e) {
      nein(e);
    }
  }).catch((e: unknown) => {
    throw fehler(tr`„${wo}“ ließ sich nicht lesen (${e instanceof Error ? e.message : String(e)})`);
  });
  const { teile, uebersprungen } = gltf.scene ? szeneTeile(gltf.scene, wo) : { teile: [], uebersprungen: 0 };
  if (!teile.length) throw fehler(tr`„${wo}“ enthält keine Dreiecksnetze`);
  return { teile, warnungen: uebersprungen ? [tr`${uebersprungen} Linien/Punkt-Objekte übersprungen`] : [] };
}

// Binär-FBX vor dem Lader prüfen: gepackte Zahlenfelder (Kodierung ≠ 0) entpackt der Lader mit fflate ohne Grenze – ein
// Feld, das 10 Zahlen angibt, kann so Gigabytes liefern (wie eine Zip-Bombe). Darum geht hier jeder Knoten durch, genau so
// wie der Lader ihn liest (BinaryParser in FBXLoader.js), und jedes gepackte Feld muss sich mit höchstens seiner
// Angabe (Zahl × Bytes je Zahl) entpacken lassen. Alle zusammen höchstens FBX_ENTPACKT_MAX – so viel, wie eine
// ungepackte FBX an der Eingabegrenze des Hauptprozesses (1 GB) enthalten kann – und wie bei Zip-Einträgen höchstens das
// ZIP_GESAMT_FAKTOR-Fache der Datei (mindestens ZIP_GESAMT_SOCKEL): echte FBX geben in gepackten Feldern höchstens das
// 1,6-Fache ihrer Größe an (gemessen an 22 echten Binär-FBX); ohne diese Grenze ergäbe eine Datei von 1 MB ehrlich 1 GB
// Zahlen, die der Lader anlegt. Kommt der Gang nicht bis zum Fuß, ist die Datei beschädigt – auch dort, wo der Lader
// weiterläse: ein gepacktes Feld über das Dateiende kürzt er still und entpackt den Rest ohne Grenze. Was hier nicht
// geprüft ist, bekommt der Lader nie. Ergebnis (für Tests): gepackte Felder, und ob es eine Binär-FBX war (sonst nichts
// zu prüfen: ASCII-FBX, Fassungen, die der Lader ablehnt).
// Namen liest die Prüfung wie der Lader (fbxName): „Deformer\0x“ und „Deformer“ mit BOM davor sind für ihn „Deformer“.
// Vielecke: der Lader zerlegt jedes mit mehr als drei Ecken per Erdschnitt (earcut), der bei entarteten Vielecken
// quadratisch rechnet (4 000 Ecken auf drei Punkten: 0,5 s) – gezählt wird darum Ecken² je Vieleck ab fünf Ecken,
// zusammen höchstens FBX_VIELECKE_MAX (≈ 1,5 s im ungünstigsten Fall). Echte Dateien liegen weit darunter (Vierecke
// zählen nicht, ein Deckel aus 64 Ecken zählt 4 096). Die Ecken stehen in jedem Zahlenfeld namens PolygonVertexIndex,
// in jeder Zahlenart, die der Lader dort nimmt (Int32, Int64, Float, Double); ein Vieleck endet, wo er es beendet – bei
// einem Wert < 0 (−0 und NaN sind kein Ende).
// Modelle: je Knoten „Model“ legt der Lader ein Objekt an (≈ 2,7 KB) – höchstens FBX_MODELLE_MAX, wie Knoten im glTF.
// Listen, die der Lader mit forEach durchgeht (die Verbindungen; als Text auch Zahlenfelder und PoseNode): ein Knoten
// gleichen Namens mit einer Zahl als Id setzte einen Eintrag an dieser Stelle – die Liste würde bis zu 4 Mrd. lang, und
// forEach ginge jede Stelle durch (≈ 21 ns je Stelle: 85 s aus einer Datei von 1 KB). Kein Exporter schreibt solche
// Knoten: die Datei ist beschädigt.
// `aendern` (für fbxBereinigt): sammelt, was der Lader nicht bekommen soll – [Versatz, Länge] von Namen und Texten.
export const FBX_VIELECKE_MAX = 50_000_000;
export const FBX_MODELLE_MAX = NETZ_TEILE_MAX;
const FBX_KENNUNG = "Kaydara FBX Binary  \0"; // sprache: fest
const FBX_FEST: Readonly<Record<string, number>> = { C: 1, Y: 2, F: 4, I: 4, D: 8, L: 8 }; // Bytes je Einzelwert
// Was Formwerk aus einer FBX nicht nutzt, der Lader aber je Verbindung, Schicht oder Verweis noch einmal aufbaut:
// Formänderer und Skins (je Verbindung die ganze Geometrie bzw. je Paar Skelett–Modell Knochen und Gewichte),
// Animationen (je Stapel Kopien der Kurven), Materialien mit Texturen und Bildern (die er von der Platte oder aus dem Netz
// lüde), je Schicht Normalen, UVs, Farben und Materialnummern (je Schicht ein Gang über alle Ecken). Namen gleich lang
// unkenntlich gemacht (alle Bytes des Namens): der Lader findet die Teile nicht, alle Versätze in der Datei bleiben.
const FBX_UNGENUTZT = new Set([tr("Deformer"), "AnimationStack", "AnimationLayer", "AnimationCurveNode", "AnimationCurve", tr("Material"), tr("Texture"), "LayeredTexture", tr("Video"), "LayerElementNormal", "LayerElementUV", "LayerElementColor", "LayerElementMaterial"]);
const FBX_NURBS = "NurbsCurve"; // Geometrie-Art, die der Lader mit Grad² Schritten je Punkt abtastet – Formwerk liest keine Kurven
// Ob der Lader eine Zahl als Vieleck-Ende nimmt (Wert < 0), je Art so gelesen wie er sie liest
const FBX_ENDE: Readonly<Record<string, (v: DataView, an: number) => boolean>> = {
  i: (v, an) => v.getInt32(an, true) < 0,
  l: (v, an) => v.getInt32(an + 4, true) < 0, // getInt64: negativ genau dann, wenn das höchste Bit gesetzt ist
  f: (v, an) => v.getFloat32(an, true) < 0,
  d: (v, an) => v.getFloat64(an, true) < 0,
};
const UTF8 = new TextDecoder();
// Ein Text, wie ihn der Lader liest (BinaryReader.getString): bis zum ersten Nullbyte, dann als UTF-8 (ein BOM am
// Anfang fällt dabei weg)
function fbxName(d: Uint8Array, an: number, n: number): string {
  let b = d.subarray(an, Math.min(an + n, d.byteLength));
  const nul = b.indexOf(0);
  if (nul >= 0) b = b.subarray(0, nul);
  for (const x of b) if (x >= 0x80) return UTF8.decode(b);
  return String.fromCharCode(...b);
}
function vieleckZaehler(wo: string) {
  let ecken = 0, groesstes = 0, summe = 0;
  return {
    // eine Ecke; `ende`: hier schließt der Lader das Vieleck
    wert(ende: boolean) {
      ecken++;
      if (!ende) return;
      if (ecken > 4) {
        summe += ecken * ecken;
        groesstes = Math.max(groesstes, ecken);
        if (summe > FBX_VIELECKE_MAX)
          throw Object.assign(new Error(tr`„${wo}“ ist zu groß: Ihre Vielecke haben zusammen zu viele Ecken (das größte bisher ${groesstes.toLocaleString(gebiet())}), um sie in Dreiecke zu zerlegen – bitte vor dem Export triangulieren.`), { code: "zu_gross" });
      }
      ecken = 0;
    },
    feldEnde: () => void (ecken = 0), // ein offenes Vieleck am Ende baut der Lader nicht
  };
}
function modellZaehler(wo: string) {
  let n = 0;
  return () => {
    if (++n > FBX_MODELLE_MAX) throw Object.assign(new Error(tr`„${wo}“ ist zu groß: Sie enthält mehr als ${FBX_MODELLE_MAX.toLocaleString(gebiet())} Modelle – so viele liest Formwerk nicht aus einer Datei.`), { code: "zu_gross" });
  };
}
const fbxListe = (wo: string, name: string) => fehler(tr`„${wo}“ ist beschädigt: Ein Knoten „${name}“ steht, wo der Lader eine Liste führt.`);
export function fbxVorpruefen(d: Uint8Array, wo: string, aendern?: [number, number][]): { felder: number; durch: boolean } {
  let felder = 0;
  const halt = { felder, durch: false };
  if (d.byteLength < 27 || new TextDecoder("latin1").decode(d.subarray(0, 21)) !== FBX_KENNUNG) return halt; // ASCII-FBX: nichts gepackt
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const version = dv.getUint32(23, true);
  if (version < 6400) return halt; // lehnt der Lader selbst ab
  const breit = version >= 7500; // Knotenkopf mit 64-Bit-Feldern
  const ende = d.byteLength;
  // wie BinaryParser.endOfContent: dahinter steht nur der Fuß (mindestens 160 + 16 Byte)
  const amEnde = (o: number) => (ende % 16 === 0 ? ((o + 160 + 16) & ~0xf) >= ende : o + 160 + 16 >= ende);
  const zuGross = (text: string) => Object.assign(new Error(`„${wo}“ ${text}`), { code: "zu_gross" });
  const grenze = fbxEntpacktGrenze(ende);
  const grenzeText =
    grenze < FBX_ENTPACKT_MAX
      ? tr`ist zu groß: Ihre gepackten Felder ergäben mehr als ${Math.round(grenze / 1024 ** 2).toLocaleString(gebiet())} MB – so viel liest Formwerk aus einer Datei dieser Größe nicht.`
      : tr`ist zu groß: Ihre gepackten Felder ergäben mehr als ${FBX_ENTPACKT_MAX / 1024 ** 3} GB – so viel liest Formwerk aus einer Datei nicht.`;
  const kaputt = (was: string) => fehler(tr`„${wo}“ ist beschädigt: ${was}.`);
  const vielecke = vieleckZaehler(wo);
  const modell = modellZaehler(wo);
  let o = 27;
  let entpackt = 0;
  const offen: number[] = []; // Ende der offenen Knoten
  const zahl = () => {
    if (breit) {
      if (o + 8 > ende) return null;
      const w = dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 2 ** 32;
      o += 8;
      return w;
    }
    if (o + 4 > ende) return null;
    o += 4;
    return dv.getUint32(o - 4, true);
  };
  for (;;) {
    if (offen.length && o >= offen[offen.length - 1]) {
      offen.pop();
      continue;
    }
    if (!offen.length && amEnde(o)) return { felder, durch: true };
    const knotenEnde = zahl(), eigenschaften = zahl();
    if (knotenEnde === null || eigenschaften === null || zahl() === null || o + 1 > ende) throw kaputt(tr("Sie endet mitten in einem Knoten"));
    const name = fbxName(d, o + 1, d[o]);
    if (aendern && FBX_UNGENUTZT.has(name)) aendern.push([o + 1, d[o]]);
    o += 1 + d[o];
    if (knotenEnde === 0) continue; // Null-Satz
    if (name === "Model") modell();
    if (name === "connections") throw fbxListe(wo, name);
    for (let i = 0; i < eigenschaften; i++) {
      if (o + 1 > ende) throw kaputt(tr("Sie endet mitten in einem Knoten"));
      const typ = String.fromCharCode(d[o++]);
      if (FBX_FEST[typ]) o += FBX_FEST[typ];
      else if (typ === "S" || typ === "R") {
        if (o + 4 > ende) throw kaputt(tr("Sie endet mitten in einem Knoten"));
        const n = dv.getUint32(o, true);
        // Die dritte Eigenschaft einer Geometrie ist ihre Art (gelesen bis zum ersten Nullbyte: länger als 16 Byte ohne
        // eines ist sie nie „NurbsCurve“)
        if (aendern && i === 2 && typ === "S" && name === "Geometry" && (n <= 16 || d.subarray(o + 4, o + 20).includes(0)) && fbxName(d, o + 4, Math.min(n, 16)) === FBX_NURBS) aendern.push([o + 4, n]);
        o += 4 + n;
      } else if ("bcdfil".includes(typ)) {
        if (o + 12 > ende) throw kaputt(tr("Sie endet mitten in einem Knoten"));
        const laenge = dv.getUint32(o, true), kodierung = dv.getUint32(o + 4, true), gepackt = dv.getUint32(o + 8, true);
        const groesse = typ === "d" || typ === "l" ? 8 : typ === "f" || typ === "i" ? 4 : 1;
        const bytes = laenge * groesse;
        o += 12;
        // Wahrheitswerte (b, c) sind für den Lader nie < 0: sie schließen kein Vieleck
        const istEnde = name === "PolygonVertexIndex" ? FBX_ENDE[typ] : undefined;
        if (kodierung === 0) {
          if (istEnde) for (let a = o, b = Math.min(o + bytes, ende) - groesse; a <= b; a += groesse) vielecke.wert(istEnde(dv, a));
          vielecke.feldEnde();
          o += bytes;
          continue;
        }
        if (o + gepackt > ende) throw kaputt(tr("Ein gepacktes Feld reicht über das Dateiende hinaus"));
        entpackt += bytes;
        if (entpackt > grenze) throw zuGross(grenzeText);
        // zlib: 2 Byte Kopf (Deflate, ohne Wörterbuch), dahinter der Strom und 4 Byte Prüfsumme – wie fflate unzlibSync.
        // Ein Kopf, den fflate ablehnt, oder weniger als 6 Byte: der Lader entpackt nichts davon
        const z = d.subarray(o, o + gepackt);
        const kopfGut = z.length >= 6 && (z[0] & 15) === 8 && z[0] >> 4 <= 7 && ((z[0] << 8) | z[1]) % 31 === 0 && !(z[1] & 32);
        // Vielecke im entpackten Feld: je Zahl ihre Bytes, auch über die Grenzen der Stücke hinweg
        const rest = new Uint8Array(8), restDv = new DataView(rest.buffer);
        let im = 0;
        const stueck = (s: Uint8Array) => {
          for (const b of s) {
            rest[im++] = b;
            if (im === groesse) (vielecke.wert(istEnde!(restDv, 0)), (im = 0));
          }
        };
        let n = 0;
        try {
          n = kopfGut ? deflateHoechstens(z.subarray(2, z.length - 4), bytes, istEnde ? stueck : undefined) : 0;
        } catch (f) {
          if ((f as { code?: string }).code === "zu_gross") throw f;
          throw kaputt(tr("Ein gepacktes Feld lässt sich nicht entpacken"));
        }
        vielecke.feldEnde();
        if (n < 0) throw zuGross(tr`ist beschädigt oder absichtlich so gebaut, dass sie beim Öffnen den Speicher füllt: Ein gepacktes Feld darin ist entpackt größer als angegeben.`);
        o += gepackt;
        felder++;
      } else throw kaputt(tr("Ein Feld darin hat eine unbekannte Art"));
    }
    offen.push(knotenEnde);
  }
}

// ASCII-FBX: Zeile für Zeile so, wie der TextParser in FBXLoader.js sie liest – dieselbe Aufteilung, dieselben Ausdrücke,
// eine Zeile zählt nur mit genau so vielen Tabs davor, wie Knoten offen sind. Wo er abbräche (ein Wert oder eine
// Fortsetzung außerhalb jedes Knotens), endet auch die Prüfung. Geprüft wird, was er dabei aufbaut:
// - Fortsetzungszeilen (kein Knoten, kein Wert, kein Ende, vorn kein Leerraum und keine „}“) hängt er an das Zahlenfeld
//   („a“) des obersten Knotens. Ist es schon eine Liste – die Zeile davor endete ohne „,“ –, macht er daraus erst wieder
//   Text aus allen Zahlen und dann wieder eine Liste: je Zeile das ganze Feld (10 000 Zahlen × 4 000 Zeilen: 1 s, eine
//   Datei von 400 KB: Minuten). Das FBX-SDK bricht nur hinter „,“ um; eine solche Zeile ist beschädigt.
// - Knoten „a“, „connections“ und „PoseNode“ mit einer Zahl als Id: siehe oben (Listen).
// - Vielecke aus dem Feld „a“ jedes Knotens PolygonVertexIndex, gelesen wie parseNumberArray (an „,“ getrennt, parseFloat);
//   ein Vieleck endet bei einem Wert < 0 – „-0“, „-“ und „--1“ beenden keines.
// - Modelle: Knoten „Model“.
// Was ein Feld „a“ gerade ist, bestimmt, was eine Fortsetzung kostet: nichts (undefined), Text (endete auf „,“), Liste
// (geparst) oder ein Objekt (ein Wert aus Properties70 namens „a“).
const FBX_KOMMENTAR = /^[\s\t]*;/, FBX_LEER = /^[\s\t]*$/, FBX_WEITER = /^[^\s\t}]/;
const FBX_BEGINN = /(\w+):(.*)\{/y, FBX_WERT = /(\w+):[\s\t\r\n](.*)/y;
type FbxFeld = { art: "nichts" | "text" | "liste" | "objekt"; stuecke: string[]; liste: string; angehaengt: number };
type FbxTextKnoten = { name: string; a: FbxFeld };
function fbxTextPruefen(text: string, wo: string): void {
  const kaputt = (was: string) => fehler(tr`„${wo}“ ist beschädigt: ${was}.`);
  const vielecke = vieleckZaehler(wo);
  const modell = modellZaehler(wo);
  const stapel: FbxTextKnoten[] = [];
  // Den Text eines Felds braucht nur die Zählung der Vielecke
  const merken = (k: FbxTextKnoten) => k.name === "PolygonVertexIndex";
  const setzen = (k: FbxTextKnoten, art: FbxFeld["art"], stuecke: string[] = []) => void (k.a = { art, stuecke: merken(k) ? stuecke : [], liste: "", angehaengt: 0 });
  const parsen = (k: FbxTextKnoten, s: () => string) => void (k.a = { art: "liste", stuecke: [], liste: merken(k) ? s() : "", angehaengt: 0 });
  const zaehlen = (k: FbxTextKnoten) => {
    if (!merken(k) || k.a.art !== "liste") return;
    const s = k.a.liste;
    for (let von = 0; ; ) {
      const bis = s.indexOf(",", von);
      vielecke.wert(parseFloat(bis < 0 ? s.slice(von) : s.slice(von, bis)) < 0);
      if (bis < 0) break;
      von = bis + 1;
    }
    for (let i = 0; i < k.a.angehaengt; i++) vielecke.wert(false); // angehängter Text „…,“ ist keine Zahl
    vielecke.feldEnde();
  };
  const zeilen = text.split(/[\r\n]+/);
  for (let z = 0; z < zeilen.length; z++) {
    const zeile = zeilen[z];
    if (FBX_KOMMENTAR.test(zeile) || FBX_LEER.test(zeile)) continue;
    const tiefe = stapel.length;
    let t = 0;
    while (zeile.charCodeAt(t) === 9) t++;
    let m: RegExpExecArray | null = null;
    if (t === tiefe) {
      FBX_BEGINN.lastIndex = t;
      m = FBX_BEGINN.exec(zeile);
    }
    if (m) {
      // Ein Knoten; seine Id ist der erste Wert hinter dem Namen (parseNodeAttr: eine Zahl, wenn parseInt eine findet)
      const name = m[1];
      const komma = m[2].indexOf(",");
      const id = (komma < 0 ? m[2] : m[2].slice(0, komma)).trim().replace(/^"/, "").replace(/"$/, "");
      if (tiefe > 0 && (name === "a" || name === "connections" || (name === "PoseNode" && id !== "" && !Number.isNaN(parseInt(id))))) throw fbxListe(wo, name);
      if (name === "Model") modell();
      stapel.push({ name, a: { art: "nichts", stuecke: [], liste: "", angehaengt: 0 } });
      continue;
    }
    if (t === tiefe) {
      FBX_WERT.lastIndex = t;
      m = FBX_WERT.exec(zeile);
    }
    if (m) {
      if (!tiefe) break; // ein Wert außerhalb jedes Knotens: hier bricht der Lader ab
      const k = stapel[tiefe - 1];
      let wert = m[2].replace(/^"/, "").replace(/"$/, "").trim();
      if (m[1] === "Content" && wert === ",") {
        if (z + 1 >= zeilen.length) break; // keine Zeile dahinter: der Lader bricht ab
        wert = zeilen[z + 1].replace(/"/g, "").replace(/,$/, "").trim();
      }
      if (k.name === "Properties70") {
        // Ein Wert in Properties70 landet beim Knoten darüber, unter dem Namen vor dem ersten „",“
        if (tiefe < 2) break; // dort ist kein Knoten: der Lader bricht ab
        if (wert.split('",')[0].trim().replace(/^"/, "").replace(/\s/, "_") === "a") setzen(stapel[tiefe - 2], "objekt");
        continue;
      }
      if (m[1] !== "a") continue;
      const offen = wert.endsWith(",");
      if (k.a.art === "liste" && offen) k.a.angehaengt++; // an die Liste gehängt, als ein Eintrag
      else if (offen) setzen(k, "text", [wert]);
      else parsen(k, () => wert);
      continue;
    }
    // Ende eines Knotens; auf oberster Ebene liest der Lader „\t{-1}}“ als Ende – danach bricht er bei jedem Inhalt ab
    if (tiefe ? t === tiefe - 1 && zeile[t] === "}" : zeile.startsWith("\t{-1}}")) {
      if (!tiefe) break;
      zaehlen(stapel.pop()!);
      continue;
    }
    if (FBX_WEITER.test(zeile)) {
      if (!tiefe) break; // eine Fortsetzung außerhalb jedes Knotens: hier bricht der Lader ab
      const k = stapel[tiefe - 1];
      if (k.a.art === "liste") throw kaputt(tr("Eine Zeile setzt ein schon abgeschlossenes Zahlenfeld fort"));
      // An nichts oder ein Objekt hängt der Lader als „undefined…“ bzw. „[object Object]…“ an
      const stuecke = k.a.art === "text" ? k.a.stuecke : [k.a.art === "objekt" ? "[object Object]" : "undefined"];
      stuecke.push(zeile);
      if (zeile.endsWith(",")) setzen(k, "text", stuecke);
      else parsen(k, () => stuecke.join(""));
    }
  }
  while (stapel.length) zaehlen(stapel.pop()!);
}

// ASCII-FBX: dieselben Teile per Zeile – ein Knoten oder Wert beginnt mit seinem Namen und „:“ (TextParser in
// FBXLoader.js); die Art einer Geometrie ist der dritte Wert hinter dem Namen. Danach prüft fbxTextPruefen, was der
// Lader aus dem bereinigten Text aufbaut.
function fbxTextBereinigt(text: string, wo: string): string {
  const namen = [...FBX_UNGENUTZT].join("|");
  let aus = text.replace(new RegExp(`^([\\t ]*)(${namen}):`, "gm"), (_, vor: string, name: string) => `${vor}${"_".repeat(name.length)}:`);
  aus = aus.replace(/^([\t ]*Geometry:)(.*)\{/gm, (zeile: string, vor: string, werte: string) => {
    const teile = werte.split(",");
    if (teile.length < 3 || teile[2].trim().replace(/^"/, "").replace(/"$/, "") !== FBX_NURBS) return zeile;
    const an = vor.length + teile.slice(0, 2).join(",").length + 1 + teile[2].indexOf(FBX_NURBS);
    return zeile.slice(0, an) + "_".repeat(FBX_NURBS.length) + zeile.slice(an + FBX_NURBS.length);
  });
  fbxTextPruefen(aus, wo);
  return aus;
}

/** Was der Lader von einer FBX bekommt: geprüft (fbxVorpruefen), die ungenutzten Teile unkenntlich – gleich lang. */
export function fbxBereinigt(d: Uint8Array, wo: string): Uint8Array {
  const aendern: [number, number][] = [];
  const { durch } = fbxVorpruefen(d, wo, aendern);
  if (!durch) {
    // ASCII-FBX (oder eine Fassung, die der Lader ablehnt: die bleibt, wie sie ist)
    if (d.byteLength >= 27 && new TextDecoder("latin1").decode(d.subarray(0, 21)) === FBX_KENNUNG) return d;
    const text = new TextDecoder().decode(d);
    const aus = fbxTextBereinigt(text, wo);
    return aus === text ? d : new TextEncoder().encode(aus);
  }
  if (!aendern.length) return d;
  const kopie = d.slice();
  for (const [an, n] of aendern) kopie.fill(0x5f, an, Math.min(an + n, kopie.length)); // „_“
  return kopie;
}

// Ob die Bytes den (ASCII-)Text enthalten
function enthaelt(d: Uint8Array, t: string): boolean {
  const b = Array.from(t, (c) => c.charCodeAt(0));
  for (let i = d.indexOf(b[0]); i >= 0 && i + b.length <= d.length; i = d.indexOf(b[0], i + 1)) if (b.every((x, j) => d[i + j] === x)) return true;
  return false;
}

// FBX: GlobalSettings.UnitScaleFactor = cm je Dateieinheit (fehlt: 1, also cm) → mmJeEinheit = 10 × Faktor
export async function fbxLesen(d: Uint8Array, wo = "FBX"): Promise<{ teile: NetzTeil[]; warnungen: string[]; mmJeEinheit: number }> {
  const { FBXLoader } = await import("three/examples/jsm/loaders/FBXLoader.js");
  const sauber = fbxBereinigt(d, wo);
  let gruppe: Object3D;
  try {
    gruppe = new FBXLoader().parse(ab(sauber), "");
  } catch (e) {
    throw fehler(tr`„${wo}“ ließ sich nicht lesen (${e instanceof Error ? e.message : e}) – FBX ab Version 7 (2011) wird unterstützt`);
  }
  // Skelett und Hautgewichte (fbx-skelett.ts): nur aus Binär-FBX, die fbxBereinigt eben geprüft hat
  const binaer = d.byteLength >= 27 && new TextDecoder("latin1").decode(d.subarray(0, 21)) === FBX_KENNUNG;
  let skelett: ReturnType<typeof fbxSkelettLesen> = null;
  const warnungen: string[] = [];
  try {
    if (binaer) skelett = fbxSkelettLesen(d);
  } catch {
    warnungen.push(tr("Das Skelett in der Datei ließ sich nicht lesen – das Netz kommt ohne Knochen"));
  }
  let ohneGegenstueck = 0;
  const jeTeil = skelett
    ? (o: Object3D, t: NetzTeil, g: BufferGeometry): NetzTeil => {
        const h = hautFuerPunkte(skelett, Number((o as Object3D & { ID?: unknown }).ID), g.getAttribute("position").array);
        if (!h) return t;
        ohneGegenstueck += h.fehlend;
        // Bindepose (TransformLink) ist in den Koordinaten der Datei – die Punkte des Teils in Weltlage (Weltmatrix ×
        // Geometrie). Dazwischen steht nur, was der Lader über alles setzt (Z-oben-Dateien dreht er an der Wurzel).
        return { ...t, haut: istEinheit(gruppe.matrixWorld.elements) ? h.haut : hautTransformieren(h.haut, gruppe.matrixWorld.elements) };
      }
    : undefined;
  const { teile, uebersprungen } = szeneTeile(gruppe, wo, jeTeil);
  if (!teile.length) throw fehler(tr`„${wo}“ enthält keine Dreiecksnetze`);
  const f = Number(gruppe.userData?.unitScaleFactor);
  if (uebersprungen) warnungen.unshift(tr`${uebersprungen} Linien/Punkt-Objekte übersprungen`);
  if (skelett) warnungen.push(...skelett.hinweise);
  if (ohneGegenstueck) warnungen.push(tr`${ohneGegenstueck.toLocaleString(gebiet())} Punkte hängen an keinem Knochen (ohne Gegenstück im Skelett der Datei)`);
  if (!binaer && enthaelt(d, '"Skin"')) warnungen.push(tr("Das Skelett dieser Text-FBX wird nicht gelesen – für Skelett und Hautgewichte als Binär-FBX exportieren")); // sprache: fest
  return { teile, warnungen, mmJeEinheit: Number.isFinite(f) && f > 0 ? 10 * f : 10 };
}
