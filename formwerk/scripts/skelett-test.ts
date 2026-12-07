// Skelett und Hautgewichte aus geskinnten FBX (import/fbx-skelett.ts, netz/haut.ts) und „An Gliederpuppe anpassen“:
//   node scripts/skelett-test.ts
// Alle Dateien sind hier selbst gebaut (Binär-FBX, wie sie ein Exporter schreibt): ein Arm aus drei Ringen mit Ober-
// und Unterarm-Knochen. Sollwerte aus dem Aufbau der Datei (Einheit cm, Y oben → mm, Z oben).
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { strToU8 } from "fflate";
import { kernSetzen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { dateiImportieren } from "../src/import/ablauf.ts";
import { fbxLesen } from "../src/import/drei.ts";
import { fbxSkelettLesen } from "../src/import/fbx-skelett.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { HAUT_JE_PUNKT, type Haut, hautVon, type Knochen } from "../src/netz/haut.ts";
import { AnpassenFehler, anpassenRechnen, type FigurPlan, figurSkelett, HELM_LUFT_UMFANG, innenUmfang, quellGelenke } from "../src/cosplay/anpassen.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { dateiAnmelden } from "../src/werkzeuge/datei.ts";
import { k, rueckgaengig, uebernehmen } from "../src/app/zustand.ts";
import { anforderung, antworten, meldung, starten } from "../src/befehle/rahmen.ts";
import { ANPASSEN_BEFEHL, anpassenMeldungen, cosplayBefehleAnmelden } from "../src/cosplay/befehl.ts";
import { hautSetzen, hautTransformieren, hautVerschweissen } from "../src/netz/haut.ts";
import { netzObjekt, netzVorbereiten } from "../src/netz/objekte.ts";
import { leererZustand, mitObjekt, neueId } from "../src/szene/szene.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const nahe = (ist: number, soll: number, msg = "", eps = 1e-6) => assert.ok(Math.abs(ist - soll) <= eps, `${msg}: ${ist} ≠ ${soll}`);

// ── Binär-FBX bauen (Knoten mit Eigenschaften und Kindern, Fassung 7400) ──
const verketten = (teile: readonly Uint8Array[]) => {
  const aus = new Uint8Array(teile.reduce((s, t) => s + t.length, 0));
  let p = 0;
  for (const t of teile) (aus.set(t, p), (p += t.length));
  return aus;
};
interface FbxKnoten {
  name: string;
  props: Uint8Array[];
  kinder?: FbxKnoten[];
}
const u32 = (x: number) => new Uint8Array(new Uint32Array([x]).buffer);
const L = (x: number) => {
  const b = new Uint8Array(9);
  b[0] = 76;
  new DataView(b.buffer).setBigInt64(1, BigInt(x), true);
  return b;
};
const D = (x: number) => {
  const b = new Uint8Array(9);
  b[0] = 68;
  new DataView(b.buffer).setFloat64(1, x, true);
  return b;
};
const I = (x: number) => {
  const b = new Uint8Array(5);
  b[0] = 73;
  new DataView(b.buffer).setInt32(1, x, true);
  return b;
};
const S = (s: string) => verketten([strToU8("S"), u32(strToU8(s, true).length), strToU8(s, true)]);
const feld = (typ: "d" | "i", werte: ArrayLike<number>, packen = true) => {
  const roh = new Uint8Array(typ === "d" ? Float64Array.from(werte).buffer : Int32Array.from(werte).buffer);
  const daten = packen ? new Uint8Array(deflateSync(roh)) : roh;
  return verketten([strToU8(typ), u32(werte.length), u32(packen ? 1 : 0), u32(daten.length), daten]);
};
const eins = (name: string, prop: Uint8Array): FbxKnoten => ({ name, props: [prop] });
const C = (von: number, nach: number): FbxKnoten => ({ name: "C", props: [S("OO"), L(von), L(nach)] });
function fbxDatei(liste: FbxKnoten[]): Uint8Array {
  const knoten = (k: FbxKnoten, ab: number): Uint8Array => {
    const name = strToU8(k.name);
    const props = verketten(k.props);
    let p = ab + 13 + name.length + props.length;
    const kinder: Uint8Array[] = [];
    for (const c of k.kinder ?? []) {
      kinder.push(knoten(c, p));
      p += kinder[kinder.length - 1].length;
    }
    if (k.kinder?.length) (kinder.push(new Uint8Array(13)), (p += 13));
    return verketten([u32(p), u32(k.props.length), u32(props.length), Uint8Array.from([name.length]), name, props, ...kinder]);
  };
  const teile: Uint8Array[] = [strToU8("Kaydara FBX Binary  \0"), Uint8Array.from([0x1a, 0]), u32(7400)];
  let p = 27;
  for (const k of liste) {
    teile.push(knoten(k, p));
    p += teile[teile.length - 1].length;
  }
  return verketten([...teile, new Uint8Array(13 + 176)]);
}
const verschoben = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const EINS = verschoben(0, 0, 0);

// Arm aus drei Ringen (x = 0, 10, 20 cm; Querschnitt 2 × 2 cm, Y oben), 10 Vierecke. Knochen: Oberarm (Gelenk bei 0),
// Unterarm (bei 10, Kind des Oberarms), drei Zusatzknochen am Unterarm nur für Punkt 4 (Ring 1, Ecke (−1, −1)).
// Gewichte: Ring 0 ganz Oberarm, Ring 1 halb/halb, Ring 2 ganz Unterarm; Punkt 4 dazu 0,2 / 0,1 / 0,05 (der fünfte fällt
// weg, die vier größten werden auf Summe 1 gebracht). Ein Index außerhalb (99) wird übergangen.
const ECKEN: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const RINGE = [0, 10, 20];
const KONTROLLPUNKTE = RINGE.flatMap((x) => ECKEN.flatMap(([y, z]) => [x, y, z]));
function vielecke(): number[] {
  const v: number[][] = [[0, 3, 2, 1], [8, 9, 10, 11]];
  for (let s = 0; s < 2; s++) for (let c = 0; c < 4; c++) v.push([s * 4 + c, s * 4 + ((c + 1) % 4), (s + 1) * 4 + ((c + 1) % 4), (s + 1) * 4 + c]);
  return v.flatMap((q) => q.map((i, j) => (j === q.length - 1 ? -(i + 1) : i)));
}
const KNOCHEN = [
  { id: 1001, name: "Oberarm", eltern: 0, link: EINS, indizes: [0, 1, 2, 3, 4, 5, 6, 7], gewichte: [1, 1, 1, 1, 0.5, 0.5, 0.5, 0.5] },
  { id: 1002, name: "Unterarm", eltern: 1001, link: verschoben(10, 0, 0), indizes: [4, 5, 6, 7, 8, 9, 10, 11], gewichte: [0.5, 0.5, 0.5, 0.5, 1, 1, 1, 1] },
  { id: 1003, name: "Zusatz1", eltern: 1002, link: verschoben(0, 5, 0), indizes: [4], gewichte: [0.2] },
  { id: 1004, name: "Zusatz2", eltern: 1002, link: verschoben(0, 0, 3), indizes: [4, 99], gewichte: [0.1, 1] },
  { id: 1005, name: "Zusatz3", eltern: 1002, link: verschoben(20, 0, 0), indizes: [4], gewichte: [0.05] },
];
// `anbau`: dazu ein starres Teil ohne Skin (Dreieck, Geometrie 110, Modell 210) unter dem Unterarm-Knochen
// `zOben`: GlobalSettings UpAxis = 2 – der Lader dreht dann die ganze Szene an der Wurzel
function armFbx(o: { haut?: boolean; geometrieVersatz?: number; packen?: boolean; anbau?: boolean; zOben?: boolean } = {}): Uint8Array {
  const haut = o.haut ?? true;
  const p70 = o.geometrieVersatz ? [{ name: "Properties70", props: [], kinder: [{ name: "P", props: [S("GeometricTranslation"), S("Vector3D"), S("Vector"), S(""), D(o.geometrieVersatz), D(0), D(0)] }] }] : [];
  return fbxDatei([
    ...(o.zOben ? [{ name: "GlobalSettings", props: [], kinder: [{ name: "Properties70", props: [], kinder: [{ name: "P", props: [S("UpAxis"), S("int"), S("Integer"), S(""), I(2)] }] }] }] : []),
    {
      name: "Objects",
      props: [],
      kinder: [
        { name: "Geometry", props: [L(100), S("Arm\0\x01Geometry"), S("Mesh")], kinder: [eins("Vertices", feld("d", KONTROLLPUNKTE, o.packen ?? true)), eins("PolygonVertexIndex", feld("i", vielecke(), o.packen ?? true))] },
        { name: "Model", props: [L(200), S("Arm\0\x01Model"), S("Mesh")], kinder: [eins("Version", I(232)), ...p70] },
        ...KNOCHEN.map((k) => ({ name: "Model", props: [L(k.id), S(`${k.name}\0\x01Model`), S("LimbNode")], kinder: [eins("Version", I(232))] })),
        ...(o.anbau
          ? [
              { name: "Geometry", props: [L(110), S("Platte\0\x01Geometry"), S("Mesh")], kinder: [eins("Vertices", feld("d", [12, 3, 0, 14, 3, 0, 12, 5, 0])), eins("PolygonVertexIndex", feld("i", [0, 1, -3]))] },
              { name: "Model", props: [L(210), S("Platte\0\x01Model"), S("Mesh")], kinder: [eins("Version", I(232))] },
            ]
          : []),
        ...(haut
          ? [
              { name: "Deformer", props: [L(300), S("Haut\0\x01Deformer"), S("Skin")], kinder: [eins("Version", I(101))] },
              ...KNOCHEN.map((k, i) => ({
                name: "Deformer",
                props: [L(301 + i), S(`${k.name}\0\x01SubDeformer`), S("Cluster")],
                kinder: [eins("Indexes", feld("i", k.indizes, o.packen ?? true)), eins("Weights", feld("d", k.gewichte, o.packen ?? true)), eins("Transform", feld("d", EINS)), eins("TransformLink", feld("d", k.link))],
              })),
            ]
          : []),
      ],
    },
    {
      name: "Connections",
      props: [],
      kinder: [C(200, 0), C(100, 200), ...KNOCHEN.map((k) => C(k.id, k.eltern)), ...(o.anbau ? [C(210, 1002), C(110, 210)] : []), ...(haut ? [C(300, 100), ...KNOCHEN.map((_, i) => C(301 + i, 300)), ...KNOCHEN.map((k, i) => C(k.id, 301 + i))] : [])],
    },
  ]);
}

// Erwartete Gewichte je Knochenname für einen Punkt der Datei (x, y, z in cm, Y oben)
function sollGewichte(x: number, y: number, z: number): Record<string, number> {
  if (x === 0) return { Oberarm: 1 };
  if (x === 20) return { Unterarm: 1 };
  if (y === -1 && z === -1) return { Oberarm: 0.5 / 1.3, Unterarm: 0.5 / 1.3, Zusatz1: 0.2 / 1.3, Zusatz2: 0.1 / 1.3 };
  return { Oberarm: 0.5, Unterarm: 0.5 };
}
function istGewichte(h: Haut, i: number): Record<string, number> {
  const aus: Record<string, number> = {};
  for (let k = 0; k < HAUT_JE_PUNKT; k++) {
    const g = h.gewichte[i * HAUT_JE_PUNKT + k];
    if (g > 0) aus[h.knochen[h.indizes[i * HAUT_JE_PUNKT + k]].name] = g;
  }
  return aus;
}
function gewichteGleich(ist: Record<string, number>, soll: Record<string, number>, msg: string) {
  assert.deepEqual(Object.keys(ist).sort(), Object.keys(soll).sort(), msg);
  for (const k of Object.keys(soll)) nahe(ist[k], soll[k], `${msg} ${k}`, 1e-6);
}

await test("FBX ohne Skin: kein Skelett; mit Skin: dieselben Punkte und Dreiecke wie ohne (bestehender Import unverändert)", async () => {
  const ohne = await fbxLesen(armFbx({ haut: false }), "arm.fbx");
  const mit = await fbxLesen(armFbx(), "arm.fbx");
  assert.equal(fbxSkelettLesen(armFbx({ haut: false })), null);
  assert.equal(ohne.teile.length, 1);
  assert.equal(ohne.teile[0].haut, undefined);
  assert.deepEqual(ohne.warnungen, []);
  assert.deepEqual(mit.warnungen, []);
  assert.deepEqual(Array.from(mit.teile[0].positionen), Array.from(ohne.teile[0].positionen));
  assert.deepEqual(mit.teile[0].indizes && Array.from(mit.teile[0].indizes), ohne.teile[0].indizes && Array.from(ohne.teile[0].indizes));
  assert.equal(mit.mmJeEinheit, ohne.mmJeEinheit);
});

for (const packen of [true, false])
  await test(`Knochen (Name, Elternteil, Bindepose) und je Punkt bis zu vier Gewichte (Felder ${packen ? "gepackt" : "ungepackt"})`, async () => {
    const r = await fbxLesen(armFbx({ packen }), "arm.fbx");
    const h = r.teile[0].haut!;
    assert.ok(h, "Haut am Netzteil");
    assert.deepEqual(h.knochen.map((k) => k.name), KNOCHEN.map((k) => k.name));
    assert.deepEqual(h.knochen.map((k) => k.eltern), [-1, 0, 1, 1, 1]);
    for (const [i, k] of KNOCHEN.entries()) assert.deepEqual(Array.from(h.knochen[i].bindung), k.link, k.name);
    const p = r.teile[0].positionen;
    assert.equal(h.gewichte.length, (p.length / 3) * HAUT_JE_PUNKT);
    for (let i = 0; i < p.length / 3; i++) gewichteGleich(istGewichte(h, i), sollGewichte(p[3 * i], p[3 * i + 1], p[3 * i + 2]), `Punkt ${i} (${p[3 * i]}, ${p[3 * i + 1]}, ${p[3 * i + 2]})`);
  });

await test("Geometrie-Verschiebung im Modell: Punkte des Laders finden ihre Kontrollpunkte trotzdem", async () => {
  const r = await fbxLesen(armFbx({ geometrieVersatz: 5 }), "arm.fbx");
  assert.deepEqual(r.warnungen, []);
  const p = r.teile[0].positionen, h = r.teile[0].haut!;
  assert.deepEqual([Math.min(...p.filter((_, i) => i % 3 === 0)), Math.max(...p.filter((_, i) => i % 3 === 0))], [5, 25], "der Lader verschiebt die Punkte");
  for (let i = 0; i < p.length / 3; i++) gewichteGleich(istGewichte(h, i), sollGewichte(p[3 * i] - 5, p[3 * i + 1], p[3 * i + 2]), `Punkt ${i}`);
});

await test("Starres Anbauteil ohne Skin unter einem Knochen hängt ganz an diesem Knochen", async () => {
  const r = await fbxLesen(armFbx({ anbau: true }), "arm.fbx");
  const platte = r.teile.find((t) => t.name === "Platte")!;
  assert.ok(platte?.haut, "Haut am Anbauteil");
  for (let i = 0; i < platte.positionen.length / 3; i++) gewichteGleich(istGewichte(platte.haut!, i), { Unterarm: 1 }, `Plattenpunkt ${i}`);
  // ohne Skin in der Datei gibt es keine Knochen – auch das Anbauteil bleibt ohne
  assert.ok((await fbxLesen(armFbx({ anbau: true, haut: false }), "arm.fbx")).teile.every((t) => !t.haut));
});

await test("Z-oben-Datei: der Lader dreht die Szene – die Knochen drehen mit (Unterarm-Gelenk = Mitte von Ring 1)", async () => {
  const warn = console.warn;
  console.warn = () => {};
  const r = await fbxLesen(armFbx({ zOben: true }), "arm.fbx").finally(() => (console.warn = warn));
  const p = r.teile[0].positionen, h = r.teile[0].haut!;
  // Ring 1 sind die Kontrollpunkte 4…7 – der Lader liefert sie mehrfach (je Vieleck); Mitte über alle Vorkommen
  const ring = [0, 1, 2].map(() => [] as number[]);
  for (let i = 0; i < p.length / 3; i++) if (istGewichte(h, i).Unterarm > 0 && istGewichte(h, i).Oberarm > 0) for (let a = 0; a < 3; a++) ring[a].push(p[3 * i + a]);
  const mitte = ring.map((w) => w.reduce((s, x) => s + x, 0) / w.length);
  const gelenk = h.knochen[1].bindung.slice(12, 15);
  for (let a = 0; a < 3; a++) nahe(gelenk[a], mitte[a], `Achse ${a}`);
  // (0, 5, 0) wird zu (0, 0, −5): −90° um X
  const z1 = h.knochen[2].bindung.slice(12, 15);
  [0, 0, -5].forEach((w, a) => nahe(z1[a], w, `Zusatz1 ${a}`));
});

// ── An Gliederpuppe anpassen: Rechnung (cosplay/anpassen.ts) ──
// Ein Skelett im Stil der Exporte (Schlüsselnamen als Endung, Ellbogen, Handgelenk und Beine ohne Namen), dessen
// Gelenke genau auf den Gelenken der Figur liegen – oder davon abgewandelt.
const COSPLAY = (await import("../plugins/cosplay/plugin.js" as string)) as { figurPlanen: (p: object) => { ok: boolean; plan: FigurPlan }; FIGUR_VORGABEN: object };
const PLAN = COSPLAY.figurPlanen({ ...COSPLAY.FIGUR_VORGABEN }).plan;
const COSPLAY_KOPFUMFANG = (COSPLAY.FIGUR_VORGABEN as { kopfumfang: number }).kopfumfang;
const EINHEIT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
type P3 = [number, number, number];
const figur = figurSkelett(PLAN, EINHEIT).punkte;
// Knochen: [Name, Eltern-Name, Lage]
function wowSkelett(g: Record<string, P3>): Knochen[] {
  const liste: [string, string | null, P3][] = [["bone_0_Root", null, g.becken], ["bone_1_SpineLow", "bone_0_Root", g.becken], ["bone_2_Head", "bone_1_SpineLow", g.kopf]];
  let nr = 3;
  for (const [s, e] of [["links", "L"], ["rechts", "R"]] as const) {
    const sb = `bone_${nr++}_Shoulder${e}`, arm = `bone_${nr++}_Arm${e}`, ell = `bone_${nr++}`, hand = `bone_${nr++}`, finger = `bone_${nr++}_IndexFinger${e}`;
    liste.push([sb, "bone_1_SpineLow", [g.halsansatz[0] + (e === "L" ? 30 : -30), g.halsansatz[1], g.halsansatz[2]]], [arm, sb, g[`schulter-${s}`]], [ell, arm, g[`ellbogen-${s}`]], [hand, ell, g[`handgelenk-${s}`]], [finger, hand, g[`handEnde-${s}`]]);
    const h = `bone_${nr++}`, k = `bone_${nr++}`, f = `bone_${nr++}`, z = `bone_${nr++}`;
    liste.push([h, "bone_0_Root", g[`huefte-${s}`]], [k, h, g[`knie-${s}`]], [f, k, g[`knoechel-${s}`]], [z, f, g[`fussEnde-${s}`]]);
  }
  const namen = liste.map((x) => x[0]);
  return liste.map(([name, eltern, p]) => ({ name, eltern: eltern === null ? -1 : namen.indexOf(eltern), bindung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p[0], p[1], p[2], 1] }));
}
// Punkte je Stück: auf dem Knochen bei Anteil t und daneben (`seitlich`, Standard 20 mm in X)
function probe(g: Record<string, P3>, knochen: Knochen[], stuecke: [string, string, string, number][], seitlich: P3 = [20, 0, 0]): { positionen: Float32Array; haut: Haut } {
  const pos: number[] = [], ind: number[] = [], gew: number[] = [];
  for (const [von, nach, kn, t] of stuecke) {
    const a = g[von], b = g[nach], i = knochen.findIndex((k) => k.name === kn);
    assert.ok(i >= 0, kn);
    for (const d of [0, 1]) {
      pos.push(a[0] + t * (b[0] - a[0]) + d * seitlich[0], a[1] + t * (b[1] - a[1]) + d * seitlich[1], a[2] + t * (b[2] - a[2]) + d * seitlich[2]);
      ind.push(i, 0, 0, 0);
      gew.push(1, 0, 0, 0);
    }
  }
  return { positionen: Float32Array.from(pos), haut: { knochen, indizes: Uint16Array.from(ind), gewichte: Float32Array.from(gew) } };
}
const KNOCHEN_UNTERARM_L = (k: Knochen[]) => k[k.findIndex((x) => x.name.endsWith("_ArmL")) + 1].name;
const STUECKE = (k: Knochen[]): [string, string, string, number][] => [
  ["becken", "halsansatz", "bone_1_SpineLow", 0.5],
  ["kopf", "kopfOben", "bone_2_Head", 1],
  ["schulter-links", "ellbogen-links", k.find((x) => x.name.endsWith("_ArmL"))!.name, 0.5],
  ["ellbogen-links", "handgelenk-links", KNOCHEN_UNTERARM_L(k), 0.5],
  ["knie-rechts", "knoechel-rechts", k[k.findIndex((x) => x.name.endsWith("_ArmR")) + 5].name, 0.3],
];

await test("Anpassen: Quelle mit den Gelenken der Figur – Gelenke werden gefunden, jeder Punkt bleibt (Heldenhaftigkeit 0, ½, 1)", () => {
  const k = wowSkelett(figur);
  const { positionen, haut } = probe(figur, k, STUECKE(k));
  const q = quellGelenke(haut, positionen);
  for (const [n, p] of Object.entries(figur)) for (let a = 0; a < 3; a++) nahe(q.punkte[n][a], p[a], `${n}[${a}]`, 1e-6);
  assert.equal(q.ohneRolle, 0);
  for (const h of [0, 0.5, 1]) {
    const r = anpassenRechnen(positionen, haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    for (let i = 0; i < positionen.length; i++) nahe(r.positionen[i], positionen[i], `h=${h} [${i}]`, 1e-3);
    assert.deepEqual(r.hinweise, []);
  }
});

await test("Lange Kette unbekannter Knochen (30 000 unter dem Kopf, etwa Haare): Gelenke in unter 2 s, alle zählen zum Kopf", () => {
  const k = wowSkelett(figur);
  const kopf = k.findIndex((x) => x.name.endsWith("_Head"));
  const lang: Knochen[] = [...k];
  for (let i = 0; i < 30_000; i++) lang.push({ name: `Zopf${i}`, eltern: i === 0 ? kopf : lang.length - 1, bindung: [...k[kopf].bindung] });
  const q = probe(figur, lang, STUECKE(lang));
  const t = performance.now();
  const r = quellGelenke(q.haut, q.positionen);
  const ms = performance.now() - t;
  assert.ok(ms < 2000, `${Math.round(ms)} ms`);
  assert.equal(r.abschnittJeKnochen[lang.length - 1], "kopf");
  assert.equal(r.ohneRolle, 0);
});

await test("Anpassen: Quelle um 90° gedreht (schaut nach +X wie Modelle aus dem Spiel) – landet trotzdem genau auf der Figur", () => {
  // Drehung um Z: (x, y, z) → (−y, x, z)
  const dreh = (p: P3): P3 => [-p[1], p[0], p[2]];
  const gedreht = Object.fromEntries(Object.entries(figur).map(([n, p]) => [n, dreh(p)])) as Record<string, P3>;
  const k = wowSkelett(gedreht);
  const quelle = probe(gedreht, k, STUECKE(k), dreh([20, 0, 0])), soll = probe(figur, wowSkelett(figur), STUECKE(wowSkelett(figur)));
  const r = anpassenRechnen(quelle.positionen, quelle.haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
  for (let i = 0; i < soll.positionen.length; i++) nahe(r.positionen[i], soll.positionen[i], `[${i}]`, 1e-3);
});

await test("Anpassen: Unterarm der Quelle 1,5× so lang – nur Unterarm-Punkte wandern; Heldenhaftigkeit 0 / ½ / 1 analytisch", () => {
  // Handgelenk und Hand der Quelle entlang des Unterarms verschoben: Unterarm 1,5× so lang, Hand gleich
  const g = { ...figur };
  const e = figur["ellbogen-links"], w = figur["handgelenk-links"];
  const d: P3 = [0.5 * (w[0] - e[0]), 0.5 * (w[1] - e[1]), 0.5 * (w[2] - e[2])];
  g["handgelenk-links"] = [w[0] + d[0], w[1] + d[1], w[2] + d[2]];
  g["handEnde-links"] = [figur["handEnde-links"][0] + d[0], figur["handEnde-links"][1] + d[1], figur["handEnde-links"][2] + d[2]];
  const k = wowSkelett(g);
  const { positionen, haut } = probe(g, k, STUECKE(k));
  const zLaenge = Math.hypot(w[0] - e[0], w[1] - e[1], w[2] - e[2]);
  const achse = [0, 1, 2].map((a) => (w[a] - e[a]) / zLaenge);
  // Unterarm-Punkte (3. Stück, Nummern 6 und 7): auf der Quellachse bei 0,5 · 1,5 L vom Ellbogen bzw. 20 mm seitlich
  for (const [h, abstand] of [[0, 0.5 * zLaenge], [1, 0.75 * zLaenge], [0.5, 0.5 * (0.5 + 0.75) * zLaenge]] as const) {
    const r = anpassenRechnen(positionen, haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    for (let a = 0; a < 3; a++) nahe(r.positionen[3 * 6 + a], e[a] + abstand * achse[a], `h=${h} Unterarm auf der Achse [${a}]`, 1e-3);
    // alle übrigen Punkte bleiben
    for (let i = 0; i < positionen.length / 3; i++) if (i !== 6 && i !== 7) for (let a = 0; a < 3; a++) nahe(r.positionen[3 * i + a], positionen[3 * i + a], `h=${h} Punkt ${i}`, 1e-3);
  }
});

await test("Anpassen: fehlt ein Schlüsselknochen, nennt die Ablehnung ihn", () => {
  const k = wowSkelett(figur).map((x) => (x.name.endsWith("_Head") ? { ...x, name: "bone_2" } : x));
  const { positionen, haut } = probe(figur, k, [["becken", "halsansatz", "bone_1_SpineLow", 0.5]]);
  assert.throws(() => quellGelenke(haut, positionen), (f: Error) => f instanceof AnpassenFehler && /fehlen Knochen für: Kopf/.test(f.message));
});

// ── Füße, Helm, zweites Anpassen ──
// Quelle mit hohem Fußgelenk (wie Spielfiguren): Knöchel 120 mm höher, Zehen und Sohle bleiben am Boden. Stiefel = Punkte
// am Fußknochen vom Knöchel senkrecht bis zum Boden; Beinschiene = Punkte am Unterschenkel.
const HOCH = 120;
const FIG = figurSkelett(PLAN, EINHEIT);
function hoherKnoechel(): Record<string, P3> {
  const g: Record<string, P3> = { ...figur };
  for (const s of ["links", "rechts"]) {
    const k = figur[`knoechel-${s}`];
    g[`knoechel-${s}`] = [k[0], k[1], k[2] + HOCH];
    g[`boden-${s}`] = [k[0], k[1], figur[`fussEnde-${s}`][2]];
  }
  return g;
}
const beinKnochen = (k: Knochen[], s: "links" | "rechts") => {
  const a = k.findIndex((x) => x.name.endsWith(s === "links" ? "_ArmL" : "_ArmR"));
  return { knie: k[a + 5].name, fuss: k[a + 6].name };
};
const STIEFEL = (k: Knochen[]): [string, string, string, number][] =>
  (["links", "rechts"] as const).flatMap((s): [string, string, string, number][] => [
    [`knoechel-${s}`, `boden-${s}`, beinKnochen(k, s).fuss, 0.5],
    [`knoechel-${s}`, `boden-${s}`, beinKnochen(k, s).fuss, 1],
    [`knoechel-${s}`, `fussEnde-${s}`, beinKnochen(k, s).fuss, 1],
  ]);
const SCHIENE = (k: Knochen[]): [string, string, string, number][] => [["knie-links", "knoechel-links", beinKnochen(k, "links").knie, 0.5]];
// Helm: Ring aus `anzahl` Punkten (Radius r, Bogen in Grad, Mitte vorne) um die Kopfachse auf der Höhe des größten
// Kopfumfangs der Figur, ganz am Kopfknochen
function mitRing(q: { positionen: Float32Array; haut: Haut }, g: Record<string, P3>, r: number, bogen = 360, anzahl = 72, hoeheAbs?: number): { positionen: Float32Array; haut: Haut } {
  const kopf = q.haut.knochen.findIndex((x) => x.name.endsWith("_Head"));
  const hz = hoeheAbs ?? g.kopf[2] + FIG.kopf.anteil * (g.kopfOben[2] - g.kopf[2]);
  const pos = [...q.positionen], ind = [...q.haut.indizes], gew = [...q.haut.gewichte];
  for (let i = 0; i < anzahl; i++) {
    const w = ((-90 - bogen / 2 + (bogen * i) / (bogen < 360 ? anzahl - 1 : anzahl)) * Math.PI) / 180;
    pos.push(g.kopf[0] + r * Math.cos(w), g.kopf[1] + r * Math.sin(w), hz);
    ind.push(kopf, 0, 0, 0);
    gew.push(1, 0, 0, 0);
  }
  return { positionen: Float32Array.from(pos), haut: { ...q.haut, indizes: Uint16Array.from(ind), gewichte: Float32Array.from(gew) } };
}
// Umfang eines Rings (Kreis) aus seinen Punkten: 2π · mittlerer Abstand von der Mitte
function ringUmfang(p: Float32Array, ab: number, anzahl: number): number {
  const m = [0, 1, 2].map((a) => Array.from({ length: anzahl }, (_, i) => p[3 * (ab + i) + a]).reduce((x, y) => x + y, 0) / anzahl);
  let r = 0;
  for (let i = 0; i < anzahl; i++) r += Math.hypot(p[3 * (ab + i)] - m[0], p[3 * (ab + i) + 1] - m[1], p[3 * (ab + i) + 2] - m[2]);
  return (2 * Math.PI * r) / anzahl;
}

await test("Füße: Quelle mit hohem Fußgelenk – der Stiefel steht auf der Sohle der Puppe (± 2 mm), die Beinschiene bleibt unverzerrt", () => {
  const g = hoherKnoechel();
  const k = wowSkelett(g);
  const stiefel = STIEFEL(k), schiene = SCHIENE(k);
  const q = probe(g, k, [...STUECKE(k), ...schiene, ...stiefel]);
  // dazu ein Punkt 110 mm unter dem Knöchel, der zu ¾ am Unterschenkel und zu ¼ am Fuß hängt (sein Unterschenkel-Anteil
  // allein landete schon unter dem Boden)
  const kl = g["knoechel-links"], b = beinKnochen(k, "links");
  const positionen = Float32Array.from([...q.positionen, kl[0], kl[1], kl[2] - 110]);
  const haut: Haut = { knochen: k, indizes: Uint16Array.from([...q.haut.indizes, k.findIndex((x) => x.name === b.knie), k.findIndex((x) => x.name === b.fuss), 0, 0]), gewichte: Float32Array.from([...q.haut.gewichte, 0.75, 0.25, 0, 0]) };
  const abSchiene = 2 * STUECKE(k).length, abStiefel = abSchiene + 2 * schiene.length;
  const sohle = figur["fussEnde-links"][2];
  for (const h of [0, 0.5, 1]) {
    const r = anpassenRechnen(positionen, haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    for (const [s, ab] of [["links", abStiefel], ["rechts", abStiefel + 6]] as const) {
      const tiefst = Math.min(...Array.from({ length: 6 }, (_, i) => r.positionen[3 * (ab + i) + 2]));
      nahe(tiefst, figur[`fussEnde-${s}`][2], `h=${h} tiefster Stiefelpunkt ${s} auf der Sohle`, 2);
      assert.ok((r.fuesse[s] ?? 0) > 50, `h=${h} Füße ${s} angehoben: ${r.fuesse[s]}`);
    }
    // nichts unter dem Boden
    for (let i = 0; i < r.positionen.length / 3; i++) assert.ok(r.positionen[3 * i + 2] >= sohle - 2, `h=${h} Punkt ${i} unter dem Boden: ${r.positionen[3 * i + 2]}`);
    if (h === 0) {
      // Beinschiene (Mitte des Unterschenkels, auf der Achse und 20 mm daneben): genau auf der Mitte des Puppen-Unterschenkels
      const kn = figur["knie-links"], kz = figur["knoechel-links"];
      for (const [i, dx] of [[abSchiene, 0], [abSchiene + 1, 20]] as const)
        for (let a = 0; a < 3; a++) nahe(r.positionen[3 * i + a], (kn[a] + kz[a]) / 2 + (a === 0 ? dx : 0), `Beinschiene ${i}[${a}]`, 1e-3);
    }
  }
});

await test("Füße: steht die Quelle schon richtig (Gelenke der Figur), wird nichts angehoben", () => {
  const g: Record<string, P3> = { ...figur };
  for (const s of ["links", "rechts"]) g[`boden-${s}`] = [figur[`knoechel-${s}`][0], figur[`knoechel-${s}`][1], figur[`fussEnde-${s}`][2]];
  const k = wowSkelett(g);
  const { positionen, haut } = probe(g, k, [...STUECKE(k), ...STIEFEL(k)]);
  const r = anpassenRechnen(positionen, haut, PLAN, EINHEIT, { heldenhaftigkeit: 0.5 });
  assert.deepEqual(r.fuesse, {});
  for (let i = 0; i < positionen.length; i++) nahe(r.positionen[i], positionen[i], `[${i}]`, 1e-3);
});

await test("Füße: Quelle nur mit Beinschiene (endet 20 mm unter dem Knöchel, Rand zu 0,3 am Fuß) – wird nicht bis zur Sohle gestreckt", () => {
  const k = wowSkelett(figur);
  const q = probe(figur, k, SCHIENE(k));
  const kl = figur["knoechel-links"], b = beinKnochen(k, "links");
  const ki = k.findIndex((x) => x.name === b.knie), fi = k.findIndex((x) => x.name === b.fuss);
  const rand = [[0, 0], [20, 0], [0, 20]].map(([dx, dy]) => [kl[0] + dx, kl[1] + dy, kl[2] - 20]);
  const positionen = Float32Array.from([...q.positionen, ...rand.flat()]);
  const haut: Haut = {
    knochen: k,
    indizes: Uint16Array.from([...q.haut.indizes, ...rand.flatMap(() => [ki, fi, 0, 0])]),
    gewichte: Float32Array.from([...q.haut.gewichte, ...rand.flatMap(() => [0.7, 0.3, 0, 0])]),
  };
  assert.ok(kl[2] - figur["fussEnde-links"][2] > 60, "Voraussetzung: Knöchel der Puppe hoch genug");
  const r = anpassenRechnen(positionen, haut, PLAN, EINHEIT, { heldenhaftigkeit: 0.5 });
  assert.deepEqual(r.fuesse, {}, "nichts gestreckt");
  // der Rand bleibt knapp unter dem Knöchel, statt bis zur Sohle gezogen zu werden (ein Teilnetz kennt den Boden nicht,
  // deshalb kein Vergleich auf den mm)
  const sohle = figur["fussEnde-links"][2], ab = q.positionen.length / 3;
  for (let i = ab; i < ab + 3; i++) assert.ok(r.positionen[3 * i + 2] > sohle + (kl[2] - sohle) / 2, `Rand ${i} bei ${r.positionen[3 * i + 2]}, Sohle ${sohle}`);
});

await test("Figur liegt (um X gedreht): Ergebnis = gedrehtes Ergebnis der stehenden Figur – Höhe, Füße und Heldenhaftigkeit gelten entlang „oben“ der Figur", () => {
  // Quelle nur in der Höhe 1,15× (Breite und Tiefe wie die Figur): misst das Anpassen die Höhe an der falschen Achse,
  // kommt ein anderes Verhältnis heraus
  const g = Object.fromEntries(Object.entries(hoherKnoechel()).map(([n, p]) => [n, [p[0], p[1], 1.15 * p[2]]])) as Record<string, P3>;
  const k = wowSkelett(g);
  const q = probe(g, k, [...STUECKE(k), ...STIEFEL(k)]);
  const R = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]; // (x, y, z) → (x, −z, y)
  const dreh = (p: ArrayLike<number>) => {
    const o = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) o.set([p[i], -p[i + 2], p[i + 1]], i);
    return o;
  };
  for (const h of [0, 0.5]) {
    const steht = anpassenRechnen(q.positionen, q.haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    const liegt = anpassenRechnen(dreh(q.positionen), hautTransformieren(q.haut, R), PLAN, R, { heldenhaftigkeit: h });
    const soll = dreh(steht.positionen);
    for (let i = 0; i < soll.length; i++) nahe(liegt.positionen[i], soll[i], `h=${h} [${i}]`, 0.05);
    assert.deepEqual(Object.keys(liegt.fuesse).sort(), Object.keys(steht.fuesse).sort());
  }
});

await test("Helm: Ring um den Quellkopf – innen Kopfumfang + Polster bei Heldenhaftigkeit 0 (± 2 mm), Quell-Proportion bei 1", () => {
  const k = wowSkelett(figur);
  const basis = probe(figur, k, STUECKE(k));
  const R = 115; // Quellhelm innen ≈ 723 mm Umfang – deutlich größer als der Kopf der Puppe (570 mm)
  const { positionen, haut } = mitRing(basis, figur, R);
  const ab = basis.positionen.length / 3;
  const ziel = FIG.kopf.umfang + HELM_LUFT_UMFANG;
  nahe(FIG.kopf.umfang, COSPLAY_KOPFUMFANG, "Kopfumfang der Figur", 1e-6);
  for (const [h, soll] of [[0, ziel], [0.5, (ziel + 2 * Math.PI * R) / 2], [1, 2 * Math.PI * R]] as const) {
    const r = anpassenRechnen(positionen, haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    nahe(ringUmfang(r.positionen, ab, 72), soll, `h=${h} Innenumfang`, 2);
    assert.ok(r.helm, `h=${h} Helm erkannt`);
    nahe(r.helm!.umfang, soll, `h=${h} gemeldeter Umfang`, 2);
    nahe(r.helm!.ziel, ziel, `h=${h} Ziel`, 1e-6);
  }
  // nur ein Bogen vorn (Visier, 120°): kein Helm, der Kopf bleibt beim Verhältnis der Körperhöhen
  const visier = mitRing(basis, figur, R, 120, 24);
  assert.equal(anpassenRechnen(visier.positionen, visier.haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 }).helm, null);
});

for (const KAMM of [150, 300]) await test(`Helm: Kamm von ${KAMM} mm und Ring neben der Sollhöhe – Messschnitt bleibt auf der Höhe des Kopfumfangs (± 2 mm)`, () => {
  const k = wowSkelett(figur);
  const basis = probe(figur, k, STUECKE(k));
  const R = 115;
  const hSoll = figur.kopf[2] + FIG.kopf.anteil * (figur.kopfOben[2] - figur.kopf[2]);
  const kopfKnochen = k.findIndex((x) => x.name.endsWith("_Head"));
  // Kamm: Punkte am Kopfknochen KAMM mm über dem Scheitel; ein größerer Ring (r 160) dort, wo der Schnitt bei einer um den
  // Kamm verlängerten Achse landete (gleicher Anteil, längere Achse)
  const kammZ = figur.kopfOben[2] + KAMM;
  const falsch = figur.kopf[2] + FIG.kopf.anteil * (kammZ - figur.kopf[2]);
  assert.ok(Math.abs(falsch - hSoll) > 20, "Fallenhöhe weicht ab");
  let q = mitRing(basis, figur, R, 360, 72, hSoll);
  q = mitRing(q, figur, 160, 360, 72, falsch);
  const pos = [...q.positionen, figur.kopfOben[0], figur.kopfOben[1], kammZ], ind = [...q.haut.indizes, kopfKnochen, 0, 0, 0], gew = [...q.haut.gewichte, 1, 0, 0, 0];
  const haut: Haut = { ...q.haut, indizes: Uint16Array.from(ind), gewichte: Float32Array.from(gew) };
  const r = anpassenRechnen(Float32Array.from(pos), haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
  assert.ok(r.helm);
  nahe(r.helm!.umfang, FIG.kopf.umfang + HELM_LUFT_UMFANG, "Innenumfang am Kopf", 2);
  // und der Ring auf der Kopfhöhe selbst steht danach auf Kopf + Polster (der Ring daneben war kein Maßstab)
  nahe(ringUmfang(r.positionen, basis.positionen.length / 3, 72), FIG.kopf.umfang + HELM_LUFT_UMFANG, "Ring auf Kopfumfang-Höhe", 2);
});

await test("Helm: offen (C-Form, 270°-Bogen) – Lücke zählt als Bogen, nicht als Sehne (± 2 mm)", () => {
  const k = wowSkelett(figur);
  const basis = probe(figur, k, STUECKE(k));
  const R = 115, ab = basis.positionen.length / 3;
  const ziel = FIG.kopf.umfang + HELM_LUFT_UMFANG;
  // 270°-Bogen mit Punkten alle 5°; derselbe Ring geschlossen: beide müssen auf dieselben Lagen skaliert werden
  const bogen = mitRing(basis, figur, R, 270, 55), ganz = mitRing(basis, figur, R, 360, 72);
  const r = anpassenRechnen(bogen.positionen, bogen.haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
  const rg = anpassenRechnen(ganz.positionen, ganz.haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
  assert.ok(r.helm, "offener Helm erkannt");
  nahe(r.helm!.umfang, ziel, "gemeldeter Umfang", 2);
  for (let j = 0; j < 55; j++) {
    const i = (j + 9) % 72; // Bogen beginnt bei −225°, der Kreis bei −270°, beide in 5°-Schritten
    for (let a = 0; a < 2; a++) nahe(r.positionen[3 * (ab + j) + a], rg.positionen[3 * (ab + i) + a], `Bogenpunkt ${j}[${a}]`, 0.5);
  }
});

// Ring flach in der XY-Ebene (Achse Z), Punkte nach Winkeln (Grad) und Halbachsen
function flachRing(winkel: number[], rx: number, ry: number): { pos: number[]; auswahl: () => boolean } {
  const pos: number[] = [];
  for (const w of winkel) pos.push(rx * Math.cos((w * Math.PI) / 180), ry * Math.sin((w * Math.PI) / 180), 50);
  return { pos, auswahl: () => true };
}
const viereck = (w0: number, w1: number, n: number) => Array.from({ length: n }, (_, i) => w0 + ((w1 - w0) * i) / (n - 1));
const vieleck = (pos: number[]) => pos.reduce((t, _, i) => (i % 3 ? t : t + Math.hypot(pos[(i + 3) % pos.length] - pos[i], pos[(i + 4) % pos.length] - pos[i + 1])), 0);

await test("Innenumfang: offener Ring (270° und 300° Bogen) = 2π·R (± 1 mm), ohne Lücke nichts erfunden", () => {
  const R = 115;
  for (const bogen of [270, 300]) {
    const { pos, auswahl } = flachRing(viereck(0, bogen, bogen / 5 + 1), R, R);
    nahe(innenUmfang(pos, auswahl, [0, 0, 0], [0, 0, 100], 50, 5)!, 2 * Math.PI * R, `Bogen ${bogen}°`, 1);
  }
  // 180° Bogen: umschließt die Achse nicht – kein Ring
  const halb = flachRing(viereck(0, 180, 37), R, R);
  assert.equal(innenUmfang(halb.pos, halb.auswahl, [0, 0, 0], [0, 0, 100], 50, 5), null);
});

await test("Innenumfang: geschlossener, grob vernetzter Ring ohne Lücke – Ellipse 100×70 mm bleibt beim Vieleck (± 1 mm)", () => {
  for (const n of [16, 24, 200]) {
    const { pos, auswahl } = flachRing(Array.from({ length: n }, (_, i) => (360 * i) / n), 50, 35);
    nahe(innenUmfang(pos, auswahl, [0, 0, 0], [0, 0, 100], 50, 5)!, vieleck(pos), `${n} Punkte`, 1);
  }
});

await test("Bloßer Kopf: Körper mit Kopf ohne Helm wird nicht auf Polster-Maß gebracht und meldet keinen Helm", () => {
  const k = wowSkelett(figur);
  const basis = probe(figur, k, STUECKE(k));
  const R = 115, ab = basis.positionen.length / 3;
  const ring = mitRing(basis, figur, R);
  // Halspunkte mitten unter dem Kopf: der Kopf ist zum Hals geschlossen
  const hals = k.findIndex((x) => x.name.endsWith("_Neck"));
  const kopfIdx = k.findIndex((x) => x.name.endsWith("_Head"));
  const nur = hals >= 0 ? hals : kopfIdx;
  const pos = [...ring.positionen], ind = [...ring.haut.indizes], gew = [...ring.haut.gewichte];
  for (let i = 0; i < 6; i++) {
    const w = (i * Math.PI) / 3;
    pos.push(figur.kopf[0] + 25 * Math.cos(w), figur.kopf[1] + 25 * Math.sin(w), figur.kopf[2] - 30);
    ind.push(nur, 0, 0, 0);
    gew.push(1, 0, 0, 0);
  }
  const haut: Haut = { ...ring.haut, indizes: Uint16Array.from(ind), gewichte: Float32Array.from(gew) };
  const r = anpassenRechnen(Float32Array.from(pos), haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
  assert.equal(r.helm, null, "kein Helm erkannt");
  assert.deepEqual(anpassenMeldungen(r).filter((x) => /Helm|Kopf/.test(x)), []);
  // der Kopf wird wie der Rest skaliert (Quelle = Figur → Verhältnis 1), nicht auf 570 mm + Polster
  nahe(ringUmfang(r.positionen, ab, 72), 2 * Math.PI * R, "Kopfumfang unverändert", 2);
  // mit offenem Hals (Helm allein) bleibt es ein Helm
  const helm = anpassenRechnen(ring.positionen, ring.haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
  assert.ok(helm.helm);
  assert.ok(anpassenMeldungen(helm).some((x) => x.startsWith("Helm")));
  // Meldung bei unsicherem Kopf: neutral, ohne „Helm“
  const neutral = anpassenMeldungen({ fuesse: {}, helm: { umfang: 608, ziel: 608, kopfumfang: 570, unsicher: true } });
  assert.equal(neutral.length, 1);
  assert.ok(!/Helm/.test(neutral[0]) && /Kopfbereich/.test(neutral[0]), neutral[0]);
});

// Ganzer Körper (acht Abschnitte, jeder mit Gewicht über ½) plus Helmring
function koerperStuecke(k: Knochen[]): [string, string, string, number][] {
  const l = k.findIndex((x) => x.name.endsWith("_ArmL")), r = k.findIndex((x) => x.name.endsWith("_ArmR"));
  const aus: [string, string, string, number][] = [["kopf", "kopfOben", "bone_2_Head", 1]];
  // dicht belegt (wie ein Körpernetz): der Kopf hat hier nur einen kleinen Anteil der Gewichte
  for (let t = 0.05; t < 1; t += 0.05) {
    aus.push(["becken", "halsansatz", "bone_1_SpineLow", t]);
    for (const [i, s] of [[l, "links"], [r, "rechts"]] as const) {
      aus.push([`schulter-${s}`, `ellbogen-${s}`, k[i].name, t], [`ellbogen-${s}`, `handgelenk-${s}`, k[i + 1].name, t], [`handgelenk-${s}`, `handEnde-${s}`, k[i + 2].name, t]);
      aus.push([`huefte-${s}`, `knie-${s}`, k[i + 4].name, t], [`knie-${s}`, `knoechel-${s}`, k[i + 5].name, t], [`knoechel-${s}`, `fussEnde-${s}`, k[i + 6].name, t]);
    }
  }
  return aus;
}

await test("Körper mit Helmring (ohne Hals): Helm wird erkannt, ≥ 8 Abschnitte → unsicher, neutrale Meldung – Helm allein ist sicher", () => {
  const k = wowSkelett(figur);
  const koerper = mitRing(probe(figur, k, koerperStuecke(k)), figur, 115);
  const r = anpassenRechnen(koerper.positionen, koerper.haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
  assert.ok(r.helm, "Helm erkannt");
  assert.equal(r.helm!.unsicher, true);
  const m = anpassenMeldungen(r).filter((x) => /Helm|Kopf/.test(x));
  assert.equal(m.length, 1);
  assert.ok(m[0].startsWith("Kopfbereich") && !/Helm/.test(m[0]), m[0]);
  // Helm allein (wenige Abschnitte): sicher
  const allein = mitRing(probe(figur, k, STUECKE(k)), figur, 115);
  assert.equal(anpassenRechnen(allein.positionen, allein.haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 }).helm!.unsicher, undefined);
});

await test("Körper samt Helm in einem Netz: Hals im Helm gilt nicht als bloßer Kopf – Helm wird auf Kopfumfang + Polster gebracht", () => {
  const k = wowSkelett(figur);
  const hals = k.findIndex((x) => x.name.endsWith("_Neck")), kopfIdx = k.findIndex((x) => x.name.endsWith("_Head"));
  const nur = hals >= 0 ? hals : kopfIdx;
  const koerper = mitRing(probe(figur, k, koerperStuecke(k)), figur, 115);
  const ab = koerper.positionen.length / 3 - 72;
  const pos = [...koerper.positionen], ind = [...koerper.haut.indizes], gew = [...koerper.haut.gewichte];
  // Hals: Röhre mitten unter dem Helm; Halsschutz: weiter Kranz (Radius 160) darunter, am Kopfknochen
  for (let i = 0; i < 12; i++) {
    const w = (i * Math.PI) / 6;
    pos.push(figur.kopf[0] + 25 * Math.cos(w), figur.kopf[1] + 25 * Math.sin(w), figur.kopf[2] - 30);
    ind.push(nur, 0, 0, 0); gew.push(1, 0, 0, 0);
    pos.push(figur.kopf[0] + 160 * Math.cos(w), figur.kopf[1] + 160 * Math.sin(w), figur.kopf[2] - 30);
    ind.push(kopfIdx, 0, 0, 0); gew.push(1, 0, 0, 0);
  }
  const haut: Haut = { ...koerper.haut, indizes: Uint16Array.from(ind), gewichte: Float32Array.from(gew) };
  const r = anpassenRechnen(Float32Array.from(pos), haut, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
  assert.ok(r.helm, "Helm erkannt");
  nahe(r.helm!.umfang, FIG.kopf.umfang + HELM_LUFT_UMFANG, "Innenumfang am Kopf", 2);
  nahe(ringUmfang(r.positionen, ab, 72), FIG.kopf.umfang + HELM_LUFT_UMFANG, "Helmring", 2);
});

await test("Zweites Anpassen mit derselben Figur ≈ Identität (± 0,01 mm) bei Heldenhaftigkeit 0, ½, 1 – die Haut des Ergebnisses sitzt auf den neuen Lagen", () => {
  // Quelle weit weg von der Figur: hohes Fußgelenk, größerer Helm, Unterarm 1,5× und Hand 1,4× so lang
  const g = hoherKnoechel();
  const e = figur["ellbogen-links"], w = figur["handgelenk-links"], he = figur["handEnde-links"];
  g["handgelenk-links"] = [0, 1, 2].map((a) => e[a] + 1.5 * (w[a] - e[a])) as P3;
  g["handEnde-links"] = [0, 1, 2].map((a) => g["handgelenk-links"][a] + 1.4 * (he[a] - w[a])) as P3;
  const k = wowSkelett(g);
  const hand: [string, string, string, number][] = [["handgelenk-links", "handEnde-links", k.find((x) => x.name.endsWith("_IndexFingerL"))!.name, 0], ["handgelenk-links", "handEnde-links", k[k.findIndex((x) => x.name.endsWith("_ArmL")) + 2].name, 0.6]];
  const { positionen, haut } = mitRing(probe(g, k, [...STUECKE(k), ...SCHIENE(k), ...STIEFEL(k), ...hand]), g, 110);
  for (const h of [0, 0.5, 1]) {
    const r1 = anpassenRechnen(positionen, haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    assert.notDeepEqual(Array.from(r1.positionen), Array.from(positionen), "die erste Runde ändert etwas");
    // Gewichte gleich, Knochen auf den Gelenken der Figur
    assert.equal(r1.haut.gewichte, haut.gewichte);
    assert.equal(r1.haut.indizes, haut.indizes);
    const gel = quellGelenke({ ...r1.haut, ursprung: undefined }, r1.positionen).punkte;
    for (const n of ["becken", "kopf", "schulter-links", "ellbogen-links", "handgelenk-links", "huefte-rechts", "knie-rechts", "knoechel-rechts"]) for (let a = 0; a < 3; a++) nahe(gel[n][a], figur[n][a], `h=${h} Gelenk ${n}[${a}]`, 1e-3);
    for (const kn of r1.haut.knochen) {
      const b = kn.bindung;
      for (const [x, y] of [[0, 4], [0, 8], [4, 8]]) nahe(b[x] * b[y] + b[x + 1] * b[y + 1] + b[x + 2] * b[y + 2], 0, `h=${h} ${kn.name} Achsen senkrecht`, 1e-9);
    }
    const r2 = anpassenRechnen(r1.positionen, r1.haut, PLAN, EINHEIT, { heldenhaftigkeit: h });
    for (let i = 0; i < positionen.length; i++) nahe(r2.positionen[i], r1.positionen[i], `h=${h} [${i}]`, 0.01);
    if (h === 0) {
      // auch ohne Ursprung (nur die Knochen auf den neuen Lagen) bleibt bei 0 alles, wo es ist
      const r3 = anpassenRechnen(r1.positionen, { ...r1.haut, ursprung: undefined }, PLAN, EINHEIT, { heldenhaftigkeit: 0 });
      for (let i = 0; i < positionen.length; i++) nahe(r3.positionen[i], r1.positionen[i], `ohne Ursprung [${i}]`, 0.01);
    }
  }
});

await test("Meldungen in Alltagssprache: Füße angehoben / abgesenkt, Helm auf den Kopf gebracht", () => {
  assert.deepEqual(anpassenMeldungen({ fuesse: {}, helm: null }), []);
  assert.deepEqual(anpassenMeldungen({ fuesse: { links: 144.6, rechts: 140 }, helm: null }), ["Füße um 145 mm angehoben, damit die Sohlen auf dem Boden der Puppe stehen"]);
  assert.deepEqual(anpassenMeldungen({ fuesse: { links: -12.2, rechts: 0.3 }, helm: null }), ["Füße um 12 mm abgesenkt, damit die Sohlen auf dem Boden der Puppe stehen"]);
  assert.deepEqual(anpassenMeldungen({ fuesse: { links: 0.4 }, helm: { umfang: 607.8, ziel: 607.7, kopfumfang: 570 } }), ["Helm auf deinen Kopf gebracht: innen 608 mm Umfang (Kopfumfang 570 mm + 38 mm für Polster)"]);
  assert.deepEqual(anpassenMeldungen({ fuesse: {}, helm: { umfang: 665.2, ziel: 607.7, kopfumfang: 570 } }), ["Helm innen 665 mm Umfang – für deinen Kopf mit Polster wären es 608 mm (Heldenhaftigkeit 0 %)"]);
});

// ── Import in die Szene (Kern nötig) ──
async function kernLaden(): Promise<KernV2> {
  const { setOC } = await import("replicad");
  const oc = await (await import("replicad-opencascadejs")).default({ print: () => {} });
  setOC(oc);
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
if (!befehl("datei.importieren")) befehlAnmelden({ id: "datei.importieren", name: "Importieren", suchbegriffe: ["import"], gruppe: "datei", typ: "werkzeug", kategorie: "bearbeiten", symbol: "⇩", beschreibung: "Dateien einfügen" });
grundwerkzeugeAnmelden();
dateiAnmelden();
type NetzObjekt = Extract<SzObjekt, { art: "netz" }>;

await test("Import: Netzkörper trägt die Haut – Knochen in mm und Z oben, Gewichte an den verschweißten Punkten", async () => {
  const e = await dateiImportieren({ name: "arm.fbx", daten: armFbx() });
  const o = zustand.value.szene.objekte.get(e.koerper[0].id) as NetzObjekt;
  assert.equal(o.art, "netz");
  const h = hautVon(o.netz)!;
  assert.ok(h, "Haut an den Netzdaten");
  // Datei (x, y, z) cm, Y oben → (10x, −10z, 10y) mm
  const mm = (x: number, y: number, z: number) => [10 * x, -10 * z, 10 * y];
  for (const [i, k] of KNOCHEN.entries()) {
    const b = h.knochen[i].bindung;
    const t = mm(k.link[12], k.link[13], k.link[14]);
    for (let a = 0; a < 3; a++) nahe(b[12 + a], t[a], `${k.name} Gelenk ${a}`);
  }
  const p = o.netz.positionen;
  assert.equal(p.length / 3, 12, "verschweißt: 12 Punkte");
  for (let i = 0; i < 12; i++) gewichteGleich(istGewichte(h, i), sollGewichte(p[3 * i] / 10, p[3 * i + 2] / 10, -p[3 * i + 1] / 10), `Netzpunkt ${i}`);
});

// ── Befehl „An Gliederpuppe anpassen“ ──
const entladen = await zellenPluginLaden("cosplay");
cosplayBefehleAnmelden();
const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function frageDa(): Promise<void> {
  for (let t = 0; !anforderung.value; t++) {
    if (t > 5000) throw new Error(`keine Frage (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
// Netzteil mit Skelett: je Stück drei Punkte (auf dem Knochen, 20 mm daneben in X und in Y) als ein Dreieck
async function netzMitHaut(g: Record<string, P3>, name: string, mehr: (k: Knochen[]) => [string, string, string, number][] = () => []): Promise<NetzObjekt> {
  const k = wowSkelett(g);
  const stuecke = [...STUECKE(k), ...mehr(k)];
  const pos: number[] = [], ind: number[] = [], gew: number[] = [];
  for (const [von, nach, kn, t] of stuecke)
    for (const d of [[0, 0, 0], [20, 0, 0], [0, 20, 0]]) {
      const a = g[von], b = g[nach];
      pos.push(...[0, 1, 2].map((i) => a[i] + t * (b[i] - a[i]) + d[i]));
      ind.push(k.findIndex((x) => x.name === kn), 0, 0, 0);
      gew.push(1, 0, 0, 0);
    }
  const positionen = Float32Array.from(pos);
  const { netz } = await netzVorbereiten(positionen, Uint32Array.from({ length: pos.length / 3 }, (_, i) => i));
  hautSetzen(netz, hautVerschweissen(positionen, { knochen: k, indizes: Uint16Array.from(ind), gewichte: Float32Array.from(gew) }, netz.positionen));
  const o = netzObjekt(name, netz);
  uebernehmen("Netz", { ...zustand.value, szene: mitObjekt(zustand.value.szene, o) });
  return o;
}
async function figurTeil(platzierung: number[]): Promise<string> {
  const handle = await k().anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 10, 10] } });
  const o = { id: neueId(), name: "Rumpf", art: "koerper", handle, platzierung, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], erzeuger: { art: "cosplay--figur", version: 1, parameter: { ...COSPLAY.FIGUR_VORGABEN } } } as unknown as SzObjekt;
  uebernehmen("Figur", { ...zustand.value, szene: mitObjekt(zustand.value.szene, o) });
  return o.id;
}
const auswaehlen = (...ids: string[]) => uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: ids, teile: [] } }, true);

await test("Befehl: Netzteil + Figur (500 mm weiter in X) → neues Netzteil genau auf der Figur, ein Rückgängig-Schritt", async () => {
  uebernehmen("Leeren", leererZustand());
  const versetzt = Object.fromEntries(Object.entries(figur).map(([n, p]) => [n, [p[0] + 500, p[1], p[2]] as P3]));
  const netz = await netzMitHaut(versetzt, "Schiene");
  const f = await figurTeil([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 500, 0, 0, 1]);
  auswaehlen(netz.id, f);
  const lauf = starten(ANPASSEN_BEFEHL);
  await frageDa();
  assert.match(anforderung.value!.hinweis, /Heldenhaftigkeit/);
  antworten({ art: "werte", werte: [50] });
  const e = await lauf;
  assert.equal(e.status, "fertig", meldung.value?.text);
  assert.deepEqual(e.schritte, ["An Gliederpuppe anpassen"]);
  const neu = zustand.value.szene.objekte.get(zustand.value.auswahl.objekte[0]) as NetzObjekt;
  assert.equal(neu.art, "netz");
  assert.equal(neu.name, "Schiene angepasst");
  assert.notEqual(neu.id, netz.id);
  // gleiche Gelenke (nur verschoben, wie die Figur): jeder Punkt bleibt
  assert.equal(neu.netz.positionen.length, netz.netz.positionen.length);
  for (let i = 0; i < neu.netz.positionen.length; i++) nahe(neu.netz.positionen[i], netz.netz.positionen[i], `[${i}]`, 1e-2);
  assert.equal(zustand.value.szene.objekte.size, 3);
  rueckgaengig();
  assert.equal(zustand.value.szene.objekte.size, 2, "ein Schritt zurück: das neue Teil ist weg");
});

await test("Befehl: hohes Fußgelenk → Meldung „Füße um … mm angehoben“; das Ergebnis trägt eine Haut und lässt sich noch einmal anpassen (≈ gleich)", async () => {
  uebernehmen("Leeren", leererZustand());
  const netz = await netzMitHaut(hoherKnoechel(), "Stiefel", STIEFEL);
  const f = await figurTeil(EINHEIT);
  const lauf = async (id: string) => {
    auswaehlen(id, f);
    const l = starten(ANPASSEN_BEFEHL);
    await frageDa();
    antworten({ art: "werte", werte: [50] });
    const e = await l;
    assert.equal(e.status, "fertig", meldung.value?.text);
    return zustand.value.szene.objekte.get(zustand.value.auswahl.objekte[0]) as NetzObjekt;
  };
  const eins = await lauf(netz.id);
  assert.match(meldung.value!.text, /Füße um \d+ mm angehoben, damit die Sohlen auf dem Boden der Puppe stehen/);
  const h = hautVon(eins.netz);
  assert.ok(h?.ursprung, "Haut mit Ursprung am Ergebnis");
  const zwei = await lauf(eins.id);
  assert.equal(zwei.name, "Stiefel angepasst angepasst");
  assert.equal(zwei.netz.positionen.length, eins.netz.positionen.length);
  for (let i = 0; i < zwei.netz.positionen.length; i++) nahe(zwei.netz.positionen[i], eins.netz.positionen[i], `[${i}]`, 1e-2);
});

await test("Befehl: ohne Figur in der Auswahl → Meldung, kein Schritt", async () => {
  uebernehmen("Leeren", leererZustand());
  const netz = await netzMitHaut(figur, "Schiene");
  auswaehlen(netz.id);
  const e = await starten(ANPASSEN_BEFEHL);
  assert.equal(e.status, "fehler");
  assert.match(meldung.value!.text, /Gliederpuppe wählen/);
  assert.deepEqual(e.schritte, []);
});
entladen();

console.log(`\n${n} Tests bestanden`);
process.exit(0);
