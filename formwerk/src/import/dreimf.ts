// 3MF und AMF lesen (F0-2). 3MF: ZIP mit 3D/3dmodel.model (Ziel aus _rels/.rels), Einheit aus <model unit>, je
// <build><item> ein Teil – Komponenten (auch aus anderen Modelldateien, Production-Erweiterung p:path wie bei Bambu/Prusa)
// samt Transformationen aufgelöst. Farben, Materialien und Slicer-Metadaten werden ignoriert. AMF: XML (auch gezippt),
// je <object> ein Teil, Einheit aus <amf unit>; Konstellationen nur mit Verschiebung (Drehung → Warnung).
// Große Netze: Punkte und Dreiecke per regulärem Ausdruck je Objekt-Block statt als Baum (Speicher).

import { strFromU8, unzipSync } from "fflate";
import { type Affin, AFFIN_EINS, affinMal, type NetzTeil, teilTransformieren, zusammenfassen } from "./netzteile.ts";
import { attribute } from "./xml.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

// mm je Einheit laut 3MF-/AMF-Spezifikation
export const XML_EINHEITEN: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

export interface MehrteilErgebnis {
  teile: NetzTeil[];
  mmJeEinheit: number; // Einheit der Datei in mm
  einheit: string; // wie in der Datei
  warnungen: string[];
}

function zipLesen(d: Uint8Array, wo: string): Record<string, Uint8Array> {
  try {
    return unzipSync(d);
  } catch (e) {
    throw fehler(`„${wo}“ ist kein lesbares ZIP (beschädigt oder abgeschnitten: ${e instanceof Error ? e.message : e})`);
  }
}
const ohneSchraeg = (p: string) => p.replace(/^\/+/, "");

function zahl(s: string | undefined, wo: string): number {
  const v = Number(s);
  if (s === undefined || s.trim() === "" || !Number.isFinite(v)) throw fehler(`${wo}: ungültige Zahl „${s ?? ""}“`);
  return v;
}

function transform(s: string | undefined): Affin {
  if (!s) return AFFIN_EINS;
  const w = s.trim().split(/\s+/).map(Number);
  if (w.length !== 12 || !w.every(Number.isFinite)) throw fehler(`3MF: ungültige Transformation „${s}“`);
  return w;
}

interface ObjektRoh {
  name: string;
  mesh?: NetzTeil;
  komponenten: { pfad: string; id: string; m: Affin }[];
}

function modellObjekte(text: string, pfad: string): Map<string, ObjektRoh> {
  const objekte = new Map<string, ObjektRoh>();
  for (const o of text.matchAll(/<(?:\w+:)?object\b([^>]*?)(\/?)>([\s\S]*?)(?:<\/(?:\w+:)?object>|(?=<(?:\w+:)?object\b)|$)/g)) {
    const a = attribute(o[1]);
    const koerper = o[2] === "/" ? "" : o[3];
    const id = a.id;
    if (!id) continue;
    const roh: ObjektRoh = { name: a.name ?? "", komponenten: [] };
    const mesh = /<(?:\w+:)?mesh\b[\s\S]*?<\/(?:\w+:)?mesh>/.exec(koerper)?.[0];
    if (mesh) {
      const pos: number[] = [];
      for (const v of mesh.matchAll(/<(?:\w+:)?vertex\b([^>]*)>/g)) {
        const va = attribute(v[1]);
        pos.push(zahl(va.x, "3MF-Punkt"), zahl(va.y, "3MF-Punkt"), zahl(va.z, "3MF-Punkt"));
      }
      const ind: number[] = [];
      const n = pos.length / 3;
      for (const t of mesh.matchAll(/<(?:\w+:)?triangle\b([^>]*)>/g)) {
        const ta = attribute(t[1]);
        const v1 = Number(ta.v1), v2 = Number(ta.v2), v3 = Number(ta.v3);
        if (![v1, v2, v3].every((x) => Number.isInteger(x) && x >= 0 && x < n)) throw fehler(`3MF: Dreieck mit ungültiger Punktnummer in Objekt ${id}`);
        ind.push(v1, v2, v3);
      }
      roh.mesh = { name: roh.name, positionen: Float32Array.from(pos), indizes: Uint32Array.from(ind) };
    }
    for (const c of koerper.matchAll(/<(?:\w+:)?component\b([^>]*)>/g)) {
      const ca = attribute(c[1]);
      const ziel = Object.entries(ca).find(([k]) => k === "path" || k.endsWith(":path"))?.[1];
      roh.komponenten.push({ pfad: ziel ? ohneSchraeg(ziel) : pfad, id: ca.objectid, m: transform(ca.transform) });
    }
    objekte.set(id, roh);
  }
  return objekte;
}

export function dreimfLesen(d: Uint8Array, wo = "3MF"): MehrteilErgebnis {
  const dateien = zipLesen(d, wo);
  const namen = Object.keys(dateien);
  let haupt = "3D/3dmodel.model";
  const rels = dateien["_rels/.rels"];
  if (rels) {
    const ziel = /<Relationship\b[^>]*Type="[^"]*\/3dmodel"[^>]*>/i.exec(strFromU8(rels))?.[0];
    const t = ziel ? attribute(ziel).Target : undefined;
    if (t) haupt = ohneSchraeg(t);
  }
  if (!dateien[haupt]) haupt = namen.find((n) => /\.model$/i.test(n) && /^3D\//i.test(n)) ?? haupt;
  if (!dateien[haupt]) throw fehler(`„${wo}“ ist keine 3MF-Datei – 3D/3dmodel.model fehlt`);
  const text = strFromU8(dateien[haupt]);
  const modellTag = /<(?:\w+:)?model\b([^>]*)>/.exec(text)?.[1] ?? "";
  const einheitText = attribute(modellTag).unit ?? "millimeter"; // auch unit='inch' (einfache Anführungszeichen)
  const mm = XML_EINHEITEN[einheitText];
  const warnungen: string[] = [];
  if (mm === undefined) throw fehler(`3MF: unbekannte Einheit „${einheitText}“`);

  const modelle = new Map<string, Map<string, ObjektRoh>>();
  const modell = (pfad: string) => {
    let m = modelle.get(pfad);
    if (!m) {
      const roh = dateien[pfad];
      if (!roh) throw fehler(`3MF: Modelldatei ${pfad} fehlt`);
      m = modellObjekte(strFromU8(roh), pfad);
      modelle.set(pfad, m);
    }
    return m;
  };
  modell(haupt);

  // Objekt mit Komponenten → Liste von Netzen in der Lage m (Tiefe begrenzt: Kreise in kaputten Dateien)
  const aufloesen = (pfad: string, id: string, m: Affin, tiefe: number, aus: NetzTeil[]) => {
    if (tiefe > 32) throw fehler("3MF: Komponenten zu tief verschachtelt (Kreis?)");
    const o = modell(pfad).get(id);
    if (!o) throw fehler(`3MF: Objekt ${id} fehlt${pfad !== haupt ? ` in ${pfad}` : ""}`);
    if (o.mesh && o.mesh.positionen.length) aus.push(teilTransformieren(o.mesh, m));
    for (const c of o.komponenten) aufloesen(c.pfad, c.id, affinMal(c.m, m), tiefe + 1, aus);
  };

  const teile: NetzTeil[] = [];
  const build = /<(?:\w+:)?build\b[^>]*>([\s\S]*?)<\/(?:\w+:)?build>/.exec(text)?.[1] ?? "";
  const items = [...build.matchAll(/<(?:\w+:)?item\b([^>]*)>/g)].map((x) => attribute(x[1]));
  if (!items.length) {
    // Ohne <build> (manche Exporter): jedes Objekt, das keine Komponente eines anderen ist
    const benutzt = new Set([...modell(haupt).values()].flatMap((o) => o.komponenten.filter((c) => c.pfad === haupt).map((c) => c.id)));
    for (const id of modell(haupt).keys()) if (!benutzt.has(id)) items.push({ objectid: id });
  }
  for (const it of items) {
    const netze: NetzTeil[] = [];
    const ziel = Object.entries(it).find(([k]) => k === "path" || k.endsWith(":path"))?.[1];
    const pfad = ziel ? ohneSchraeg(ziel) : haupt;
    aufloesen(pfad, it.objectid, transform(it.transform), 0, netze);
    const leer = netze.every((n) => !(n.indizes?.length ?? n.positionen.length));
    if (leer) continue;
    const name = modell(pfad).get(it.objectid)?.name ?? "";
    teile.push(netze.length === 1 ? { ...netze[0], name } : zusammenfassen(netze, name));
  }
  if (!teile.length) throw fehler(`„${wo}“ enthält keine Dreiecke`);
  return { teile, mmJeEinheit: mm, einheit: einheitText, warnungen };
}

// ── AMF ──────────────────────────────────────────────────────────────────────────────────────────────────
export function amfLesen(d: Uint8Array, wo = "AMF"): MehrteilErgebnis {
  let text: string;
  if (d[0] === 0x50 && d[1] === 0x4b) {
    const dateien = zipLesen(d, wo);
    const name = Object.keys(dateien).find((n) => /\.amf$/i.test(n)) ?? Object.keys(dateien)[0];
    if (!name) throw fehler(`„${wo}“: leeres ZIP`);
    text = strFromU8(dateien[name]);
  } else text = strFromU8(d);
  const kopf = /<amf\b([^>]*)>/i.exec(text);
  if (!kopf) throw fehler(`„${wo}“ ist keine AMF-Datei – <amf> fehlt`);
  const einheitText = attribute(kopf[1]).unit ?? "millimeter";
  const mm = XML_EINHEITEN[einheitText.toLowerCase()];
  if (mm === undefined) throw fehler(`AMF: unbekannte Einheit „${einheitText}“`);
  const warnungen: string[] = [];
  const zahlIn = (s: string, tag: string) => {
    const m = new RegExp(`<${tag}>\\s*([^<]*)<\\/${tag}>`).exec(s);
    return m ? zahl(m[1], `AMF <${tag}>`) : 0;
  };
  const objekte = new Map<string, NetzTeil>();
  for (const o of text.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
    const id = attribute(o[1]).id ?? String(objekte.size);
    const name = /<metadata\s+type="name"\s*>([^<]*)<\/metadata>/.exec(o[2])?.[1]?.trim() ?? "";
    const pos: number[] = [];
    for (const v of o[2].matchAll(/<vertex>([\s\S]*?)<\/vertex>/g)) {
      const c = /<coordinates>([\s\S]*?)<\/coordinates>/.exec(v[1])?.[1] ?? "";
      pos.push(zahlIn(c, "x"), zahlIn(c, "y"), zahlIn(c, "z"));
    }
    const n = pos.length / 3;
    const ind: number[] = [];
    for (const t of o[2].matchAll(/<triangle>([\s\S]*?)<\/triangle>/g)) {
      const v = [zahlIn(t[1], "v1"), zahlIn(t[1], "v2"), zahlIn(t[1], "v3")];
      if (!v.every((x) => Number.isInteger(x) && x >= 0 && x < n)) throw fehler(`AMF: Dreieck mit ungültiger Punktnummer in Objekt ${id}`);
      ind.push(...v);
    }
    if (ind.length) objekte.set(id, { name, positionen: Float32Array.from(pos), indizes: Uint32Array.from(ind) });
  }
  const teile: NetzTeil[] = [];
  const instanzen = [...text.matchAll(/<instance\b([^>]*)>([\s\S]*?)<\/instance>/g)];
  if (instanzen.length) {
    let gedreht = 0;
    for (const i of instanzen) {
      const o = objekte.get(attribute(i[1]).objectid ?? "");
      if (!o) continue;
      if (["rx", "ry", "rz"].some((t) => zahlIn(i[2], t) !== 0)) gedreht++;
      const m: Affin = [1, 0, 0, 0, 1, 0, 0, 0, 1, zahlIn(i[2], "deltax"), zahlIn(i[2], "deltay"), zahlIn(i[2], "deltaz")];
      teile.push(teilTransformieren(o, m));
    }
    if (gedreht) warnungen.push(`${gedreht} Instanzen mit Drehung – nur verschoben übernommen`);
  } else teile.push(...objekte.values());
  if (!teile.length) throw fehler(`„${wo}“ enthält keine Dreiecke`);
  return { teile, mmJeEinheit: mm, einheit: einheitText, warnungen };
}
