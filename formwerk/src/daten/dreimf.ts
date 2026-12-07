// 3MF mit mehreren Teilen (je Exporteinheit ein Objekt + Build-Item) – das, was Slicer zum Drucken brauchen.
// Netze werden verschweißt (gemeinsame Eckpunkte), damit Slicer sie als dicht erkennen – aufgetrennte Kanten eines
// reparierten Netzes bleiben dabei getrennt (analyse/netz.ts verschweissen). Seit 0.8.6 ohne
// Pausen-Metadaten: Pausen und Farbwechsel nennt die Export-Meldung, eingetragen werden sie im Slicer. Dazu ein binäres
// STL aus denselben Netzen.
// Die Dreieckswindung bringt der Aufrufer mit (gegen den Uhrzeigersinn von außen gesehen; nach einer Spiegelung
// muss er sie umkehren – werkzeuge/export.ts).

import { strToU8, zipSync } from "fflate";
import { verschweissen } from "../analyse/netz.ts";
import type { NetzTeil } from "../export/netzformate.ts";
import type { Matrix4 } from "../kern2/protokoll.ts";

export type { NetzTeil };

export interface DreiMfItem {
  objektIndex: number;
  matrix?: Matrix4;
}

const EINS_M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;
const istEins = (m: Matrix4): boolean => EINS_M.every((v, i) => Math.abs(m[i] - v) <= 1e-9);
const transformAttr = (m: Matrix4 | undefined): string => {
  if (!m || istEins(m)) return "";
  const w = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10], m[12], m[13], m[14]].map((v) => +v.toFixed(6));
  return ` transform="${w.join(" ")}"`;
};

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
const xml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

// 3MF mit geteilten Objekten und instanziierten <item transform="..."/>-Einträgen (3MF Core Spec 1.2.3)
export function dreiMfInstanziert(objekte: readonly NetzTeil[], items: readonly DreiMfItem[]): Uint8Array {
  const z = (v: number) => +v.toFixed(5);
  const out = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<model unit="millimeter" xml:lang="de-DE" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">`,
    `<metadata name="Application">Formwerk 2.0</metadata>`,
    `<resources>`,
  ];
  objekte.forEach((t, i) => {
    const { punkte, dreiecke } = verschweissen(t.positionen, t.indizes);
    out.push(`<object id="${i + 1}" type="model" name="${xml(t.name)}"><mesh><vertices>`);
    for (let j = 0; j < punkte.length; j += 3) out.push(`<vertex x="${z(punkte[j])}" y="${z(punkte[j + 1])}" z="${z(punkte[j + 2])}"/>`);
    out.push(`</vertices><triangles>`);
    for (let j = 0; j < dreiecke.length; j += 3) out.push(`<triangle v1="${dreiecke[j]}" v2="${dreiecke[j + 1]}" v3="${dreiecke[j + 2]}"/>`);
    out.push(`</triangles></mesh></object>`);
  });
  out.push(`</resources><build>`, ...items.map((it) => `<item objectid="${it.objektIndex + 1}"${transformAttr(it.matrix)}/>`), `</build></model>`);
  return zipSync({
    "[Content_Types].xml": strToU8(CONTENT_TYPES),
    "_rels/.rels": strToU8(RELS),
    "3D/3dmodel.model": strToU8(out.join("\n")),
  });
}

export function dreiMf(teile: NetzTeil[]): Uint8Array {
  return dreiMfInstanziert(teile, teile.map((_, i) => ({ objektIndex: i })));
}

// Binäres STL: 80 Byte Kopf, Dreieckszahl, je Dreieck Normale (aus der Windung), 3 Ecken, 2 Byte Attribut.
// Alle Teile in einer Datei (STL kennt keine Objekte und keine Pausen).
export function stlBinaer(teile: readonly NetzTeil[], kopf = "Formwerk 2.0"): Uint8Array {
  let n = 0;
  for (const t of teile) n += Math.floor(t.indizes.length / 3);
  const aus = new Uint8Array(84 + 50 * n);
  aus.set(strToU8(kopf).subarray(0, 80));
  const dv = new DataView(aus.buffer);
  dv.setUint32(80, n, true);
  let o = 84;
  for (const t of teile) {
    const p = t.positionen, ix = t.indizes;
    for (let i = 0; i + 2 < ix.length; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      if (l > 0) (nx /= l), (ny /= l), (nz /= l);
      for (const w of [nx, ny, nz, p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]]) {
        dv.setFloat32(o, w, true);
        o += 4;
      }
      o += 2; // Attribut 0
    }
  }
  return aus;
}
