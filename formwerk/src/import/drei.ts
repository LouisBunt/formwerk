// PLY, glTF/GLB und FBX über die three.js-Lader (examples/jsm/loaders, MIT) – sie laufen auch in Node (Tests), solange
// keine Texturen geladen werden müssen. Jedes Mesh (Dreiecke, keine Linien/Punkte) wird mit seiner Weltmatrix zu einem
// Teil. Achsen und Einheit rechnet erst der Import um (glTF ist laut Norm Y oben in Metern, FBX meist Y oben in cm).

import type { BufferGeometry, Matrix4, Object3D } from "three";
import type { NetzTeil } from "./netzteile.ts";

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

function szeneTeile(wurzel: Object3D): { teile: NetzTeil[]; uebersprungen: number } {
  wurzel.updateMatrixWorld(true);
  const teile: NetzTeil[] = [];
  let uebersprungen = 0;
  wurzel.traverse((o) => {
    const m = o as Object3D & { isMesh?: boolean; isSkinnedMesh?: boolean; isLine?: boolean; isPoints?: boolean; geometry?: BufferGeometry; drawMode?: number };
    if (m.isLine || m.isPoints) {
      uebersprungen++;
      return;
    }
    if (!m.isMesh || !m.geometry) return;
    const inst = o as Object3D & { isInstancedMesh?: boolean; count?: number; getMatrixAt?: (i: number, z: Matrix4) => void };
    if (inst.isInstancedMesh && inst.getMatrixAt && inst.count) {
      // Instanzen (glTF EXT_mesh_gpu_instancing): je Instanz Weltmatrix × Instanzmatrix
      const im = o.matrixWorld.clone();
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, im);
        const t = geometrieTeil(m.geometry, inst.count > 1 ? `${o.name} ${i + 1}`.trim() : o.name, im.premultiply(o.matrixWorld));
        if (t) teile.push(t);
      }
      return;
    }
    const t = geometrieTeil(m.geometry, o.name, o.matrixWorld);
    if (t) teile.push(t);
  });
  return { teile, uebersprungen };
}

export async function plyLesen(d: Uint8Array, wo = "PLY"): Promise<NetzTeil[]> {
  const { PLYLoader } = await import("three/examples/jsm/loaders/PLYLoader.js");
  let g: BufferGeometry;
  try {
    g = new PLYLoader().parse(ab(d));
  } catch (e) {
    throw fehler(`„${wo}“ ließ sich nicht lesen (${e instanceof Error ? e.message : e})`);
  }
  // Flächen laut Kopf („element face N“): mit Flächenfarben/-UVs liefert der Lader eine Dreieckssuppe ohne Index
  const kopf = new TextDecoder("latin1").decode(d.subarray(0, Math.min(d.byteLength, 4096)));
  const ende = kopf.indexOf("end_header");
  const flaechen = Number(/^element\s+face\s+(\d+)/m.exec(ende >= 0 ? kopf.slice(0, ende) : kopf)?.[1] ?? 0);
  const p = g.getAttribute("position");
  if (!flaechen || (g.index ? g.index.count === 0 : !p || p.count < 3)) throw fehler(`„${wo}“ enthält keine Flächen – nur eine Punktwolke (Scan); erst in einem Netz-Programm vernetzen`);
  const t = geometrieTeil(g, "");
  if (!t) throw fehler(`„${wo}“ enthält keine Dreiecke`);
  return [t];
}

export async function gltfLesen(d: Uint8Array, wo = "glTF"): Promise<{ teile: NetzTeil[]; warnungen: string[] }> {
  const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
  const istGlb = d[0] === 0x67 && d[1] === 0x6c && d[2] === 0x54 && d[3] === 0x46;
  const daten: ArrayBuffer | string = istGlb ? ab(d) : new TextDecoder().decode(d);
  if (!istGlb && /"uri"\s*:\s*"(?!data:)/.test(daten as string)) {
    throw fehler(`„${wo}“ verweist auf externe Dateien (.bin, Texturen) – bitte als .glb (alles in einer Datei) exportieren`);
  }
  const gltf = await new Promise<{ scene: Object3D }>((ok, nein) => {
    try {
      new GLTFLoader().parse(daten, "", ok as (g: unknown) => void, (e: unknown) => nein(e));
    } catch (e) {
      nein(e);
    }
  }).catch((e: unknown) => {
    throw fehler(`„${wo}“ ließ sich nicht lesen (${e instanceof Error ? e.message : String(e)})`);
  });
  const { teile, uebersprungen } = szeneTeile(gltf.scene);
  if (!teile.length) throw fehler(`„${wo}“ enthält keine Dreiecksnetze`);
  return { teile, warnungen: uebersprungen ? [`${uebersprungen} Linien/Punkt-Objekte übersprungen`] : [] };
}

// FBX: GlobalSettings.UnitScaleFactor = cm je Dateieinheit (fehlt: 1, also cm) → mmJeEinheit = 10 × Faktor
export async function fbxLesen(d: Uint8Array, wo = "FBX"): Promise<{ teile: NetzTeil[]; warnungen: string[]; mmJeEinheit: number }> {
  const { FBXLoader } = await import("three/examples/jsm/loaders/FBXLoader.js");
  let gruppe: Object3D;
  try {
    gruppe = new FBXLoader().parse(ab(d), "");
  } catch (e) {
    throw fehler(`„${wo}“ ließ sich nicht lesen (${e instanceof Error ? e.message : e}) – FBX ab Version 7 (2011) wird unterstützt`);
  }
  const { teile, uebersprungen } = szeneTeile(gruppe);
  if (!teile.length) throw fehler(`„${wo}“ enthält keine Dreiecksnetze`);
  const f = Number(gruppe.userData?.unitScaleFactor);
  return { teile, warnungen: uebersprungen ? [`${uebersprungen} Linien/Punkt-Objekte übersprungen`] : [], mmJeEinheit: Number.isFinite(f) && f > 0 ? 10 * f : 10 };
}
