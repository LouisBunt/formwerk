// Härte des FBX-Skelett-Lesers (import/fbx-skelett.ts, netz/haut.ts) gegen absichtlich gebaute Dateien: jede ist klein,
// keine darf den Import einfrieren oder den Speicher füllen – feste Grenzen, klare Meldung statt Hänger oder Absturz.
//   node scripts/fbx-haerte-test.ts [Teil des Testnamens]
// Alle Dateien sind hier selbst gebaut (Binär-FBX 7400, Muster wie in scripts/skelett-test.ts), dazu je eine Zeit- oder
// Speicherschranke, die die alte Fassung weit verfehlte.
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { strToU8 } from "fflate";
import { fbxLesen } from "../src/import/drei.ts";
import { fbxSkelettLesen, hautFuerPunkte } from "../src/import/fbx-skelett.ts";
import { umrechnen } from "../src/import/netzteile.ts";
import { HAUT_JE_PUNKT, type Haut, hautVerschweissen, PunktSuche } from "../src/netz/haut.ts";

let n = 0;
const nur = process.argv[2]; // optional: nur Tests, deren Name diesen Text enthält
const test = async (name: string, f: () => Promise<void> | void) => {
  if (nur && !name.includes(nur)) return;
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name}`);
};
const ms = (f: () => unknown) => {
  const t = performance.now();
  f();
  return performance.now() - t;
};
const puffer = () => process.memoryUsage().arrayBuffers;
const MB = 1024 * 1024;

// ── Binär-FBX bauen ──
const verketten = (teile: readonly Uint8Array[]) => {
  const aus = new Uint8Array(teile.reduce((s, t) => s + t.length, 0));
  let p = 0;
  for (const t of teile) (aus.set(t, p), (p += t.length));
  return aus;
};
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
const S = (s: string) => verketten([strToU8("S"), u32(strToU8(s, true).length), strToU8(s, true)]);
const R = (d: Uint8Array) => verketten([strToU8("R"), u32(d.length), d]);
const feld = (typ: "d" | "i", werte: ArrayLike<number>) => {
  const roh = new Uint8Array(typ === "d" ? Float64Array.from(werte).buffer : Int32Array.from(werte).buffer);
  const daten = new Uint8Array(deflateSync(roh));
  return verketten([strToU8(typ), u32(werte.length), u32(1), u32(daten.length), daten]);
};
// Knoten: Eigenschaften, Kinder; `roh`: Bytes ab einem Versatz selbst bauen (für kaputte Aufbauten)
interface K {
  name: string;
  props: Uint8Array[];
  kinder?: Teil[];
  propLaenge?: (wahr: number) => number; // falsche propertyListLen im Kopf
}
type Teil = K | ((ab: number) => Uint8Array);
const eins = (name: string, prop: Uint8Array): K => ({ name, props: [prop] });
const C = (von: number, nach: number): K => ({ name: "C", props: [S("OO"), L(von), L(nach)] });
function knoten(t: Teil, ab: number): Uint8Array {
  if (typeof t === "function") return t(ab);
  const name = strToU8(t.name);
  const props = verketten(t.props);
  let p = ab + 13 + name.length + props.length;
  const kinder: Uint8Array[] = [];
  for (const c of t.kinder ?? []) {
    kinder.push(knoten(c, p));
    p += kinder[kinder.length - 1].length;
  }
  if (t.kinder?.length) (kinder.push(new Uint8Array(13)), (p += 13));
  return verketten([u32(p), u32(t.props.length), u32(t.propLaenge ? t.propLaenge(props.length) : props.length), Uint8Array.from([name.length]), name, props, ...kinder]);
}
function fbxDatei(liste: Teil[]): Uint8Array {
  const teile: Uint8Array[] = [strToU8("Kaydara FBX Binary  \0"), Uint8Array.from([0x1a, 0]), u32(7400)];
  let p = 27;
  for (const k of liste) {
    teile.push(knoten(k, p));
    p += teile[teile.length - 1].length;
  }
  return verketten([...teile, new Uint8Array(13 + 176)]);
}
const EINS = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const geometrie = (id: number, ecken: ArrayLike<number>, vielecke: number[]): K => ({
  name: "Geometry",
  props: [L(id), S(`G${id}\0\x01Geometry`), S("Mesh")],
  kinder: [eins("Vertices", feld("d", ecken)), eins("PolygonVertexIndex", feld("i", vielecke))],
});
const netzModell = (id: number, versatz?: number): K => ({
  name: "Model",
  props: [L(id), S(`M${id}\0\x01Model`), S("Mesh")],
  kinder: versatz === undefined ? [] : [{ name: "Properties70", props: [], kinder: [{ name: "P", props: [S("GeometricTranslation"), S("Vector3D"), S("Vector"), S(""), D(versatz), D(0), D(0)] }] }],
});
const knochenModell = (id: number): K => ({ name: "Model", props: [L(id), S(`Knochen${id}\0\x01Model`), S("LimbNode")] });
const skin = (id: number): K => ({ name: "Deformer", props: [L(id), S(`Haut${id}\0\x01Deformer`), S("Skin")] });
const cluster = (id: number, indizes: ArrayLike<number>, gewichte: ArrayLike<number>, link = EINS): K => ({
  name: "Deformer",
  props: [L(id), S(`C${id}\0\x01SubDeformer`), S("Cluster")],
  kinder: [eins("Indexes", feld("i", indizes)), eins("Weights", feld("d", gewichte)), eins("Transform", feld("d", EINS)), eins("TransformLink", feld("d", link))],
});
// Ein Dreieck (Geometrie 100, Modell 200) mit Skin 300 und einem Knochen 1001 (Cluster 301)
const DREIECK = [0, 0, 0, 1, 0, 0, 0, 1, 0];
const dreieckObjekte = (): K[] => [geometrie(100, DREIECK, [0, 1, -3]), netzModell(200), knochenModell(1001), skin(300), cluster(301, [0, 1, 2], [1, 1, 1])];
const dreieckVerbindungen = (): K[] => [C(200, 0), C(100, 200), C(1001, 0), C(300, 100), C(301, 300), C(1001, 301)];

// ══ 1 · Überlappende Knoten: kein exponentielles Lesen ══════════════════════════════════════════════════════
// Unter „Connections“ k Stufen: B endet dort, wo die Kinder seines Kinds Z beginnen; Z reicht bis zum Ende der Kette.
// Die Prüfung (fbxVorpruefen) und der Lader gehen das linear durch – die alte Fassung las je Stufe den Rest doppelt
// (k = 22: 7 s, k = 30: eine halbe Stunde).
function ketteFbx(k: number): Uint8Array {
  const kette = (ab: number): Uint8Array => {
    const kopf = (ende: number, name: string) => verketten([u32(ende), u32(0), u32(0), Uint8Array.from([1]), strToU8(name)]);
    const blattAn = ab + k * 28;
    const ende = blattAn + 14;
    const teile: Uint8Array[] = [];
    for (let i = 0; i < k; i++) {
      const b = ab + i * 28;
      teile.push(kopf(b + 28, "B"), kopf(ende, "Z"));
    }
    teile.push(kopf(ende, "L"));
    return verketten(teile);
  };
  return fbxDatei([
    { name: "Objects", props: [], kinder: dreieckObjekte() },
    { name: "Connections", props: [], kinder: [...dreieckVerbindungen(), kette] },
  ]);
}

await test("Überlappende Knoten (30 Stufen, ~1,8 KB): Skelett-Leser bricht sofort mit „beschädigt“ ab, der Import kommt in Sekunden durch – ohne Knochen, mit Meldung", async () => {
  const d = ketteFbx(30);
  assert.ok(d.byteLength < 3000, `klein: ${d.byteLength}`);
  let fehler: unknown = null;
  const t = ms(() => {
    try {
      fbxSkelettLesen(d);
    } catch (e) {
      fehler = e;
    }
  });
  assert.ok(t < 1000, `Skelett-Leser ${t.toFixed(0)} ms`);
  assert.match(String(fehler), /überlappen/);
  const t0 = performance.now();
  const r = await fbxLesen(d, "kette.fbx");
  assert.ok(performance.now() - t0 < 5000, "Import in Sekunden");
  assert.equal(r.teile.length, 1);
  assert.equal(r.teile[0].haut, undefined);
  assert.ok(r.warnungen.some((w) => /Skelett in der Datei ließ sich nicht lesen/.test(w)), r.warnungen.join(" | "));
});

// ══ 2 · Falsche propertyListLen: keine ungeprüften Felder ═══════════════════════════════════════════════════
// „Objects“ trägt eine R-Eigenschaft, im Kopf steht aber propertyListLen = 5 (nur Typ und Länge). Für Prüfung und Lader
// sind die Bytes darin Rohdaten – die alte Fassung las sie als Knoten: eine Geometrie mit 4 Mio. Kontrollpunkten
// (32 MB, nie gezählt) samt Skin, entpackt und je Modell angelegt.
function rFbx(punkte: number): Uint8Array {
  const kopfLaenge = 13 + "Objects".length;
  const objekte = (ab: number): Uint8Array => {
    const innenAb = ab + kopfLaenge + 5;
    const innen: Uint8Array[] = [];
    let p = innenAb;
    for (const k of [geometrie(100, new Float64Array(3 * punkte), [0, 1, -3]), netzModell(200), knochenModell(1001), skin(300), cluster(301, [0, 1, 2], [1, 1, 1])]) {
      innen.push(knoten(k, p));
      p += innen[innen.length - 1].length;
    }
    return knoten({ name: "Objects", props: [R(verketten(innen))], propLaenge: () => 5 }, ab);
  };
  return fbxDatei([objekte, { name: "Connections", props: [], kinder: dreieckVerbindungen() }]);
}

await test("propertyListLen umgangen: Bytes einer R-Eigenschaft werden nie als Knoten gelesen – kein Skelett, nichts Großes angelegt", () => {
  const d = rFbx(4_000_000);
  assert.ok(d.byteLength < 200_000, `klein: ${d.byteLength}`);
  const vorher = puffer();
  const s = fbxSkelettLesen(d);
  const zuwachs = puffer() - vorher;
  assert.equal(s, null, "die versteckten Skins zählen nicht");
  assert.ok(zuwachs < 8 * MB, `ArrayBuffer +${(zuwachs / MB).toFixed(0)} MB`);
});

// ══ 3 · Viele Modelle auf einer großen Geometrie ═════════════════════════════════════════════════════════════
// Eine Geometrie mit 200 000 Kontrollpunkten (gepackt ~ 10 KB) und einem Dreieck, 40 Netz-Modelle darauf unter einem
// Knochen (starr), dazu irgendwo ein Skin. Die alte Fassung legte je Modell Kontrollpunkte und Gewichte an (40 × 7 MB).
function vieleModelleFbx(modelle: number, versetzt: boolean): Uint8Array {
  const ecken = new Float64Array(3 * 200_000);
  ecken.set(DREIECK);
  const ids = Array.from({ length: modelle }, (_, i) => 5000 + i);
  return fbxDatei([
    {
      name: "Objects",
      props: [],
      kinder: [...dreieckObjekte(), geometrie(110, ecken, [0, 1, -3]), ...ids.map((id, i) => netzModell(id, versetzt ? i + 1 : undefined))],
    },
    { name: "Connections", props: [], kinder: [...dreieckVerbindungen(), ...ids.flatMap((id) => [C(id, 1001), C(110, id)])] },
  ]);
}
// so ruft der Import hautFuerPunkte: je Netz des Laders mit dessen Punkten (hier: die drei des Dreiecks, ggf. versetzt)
function alleTeile(d: Uint8Array, modelle: number, versetzt: boolean) {
  const s = fbxSkelettLesen(d)!;
  const haeute: (Haut | null)[] = [];
  for (let i = 0; i < modelle; i++) {
    const roh = Float32Array.from(DREIECK, (x, j) => (versetzt && j % 3 === 0 ? x + i + 1 : x));
    haeute.push(hautFuerPunkte(s, 5000 + i, roh)?.haut ?? null);
  }
  return { s, haeute };
}

await test("40 Modelle teilen eine Geometrie mit 200 000 Punkten: einmal nachgeschlagen, Gewichte stimmen, alle teilen eine Knochenliste", () => {
  const d = vieleModelleFbx(40, false);
  const vorher = puffer();
  const { s, haeute } = alleTeile(d, 40, false);
  const zuwachs = puffer() - vorher;
  assert.ok(zuwachs < 40 * MB, `ArrayBuffer +${(zuwachs / MB).toFixed(0)} MB`);
  for (const h of haeute) {
    assert.ok(h, "jedes Teil hat seine Haut");
    assert.deepEqual([...h.gewichte], [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], "starr am Knochen");
    assert.equal(h.knochen, haeute[0]!.knochen, "eine Knochenliste für alle");
  }
  assert.equal(s.knochen.length, 1);
});

await test("40 Modelle, jedes in eigener Geometrie-Lage: Nachschlagen begrenzt (Meldung), Speicher bleibt klein", () => {
  const d = vieleModelleFbx(40, true);
  const vorher = puffer();
  const { s, haeute } = alleTeile(d, 40, true);
  const zuwachs = puffer() - vorher;
  assert.ok(zuwachs < 60 * MB, `ArrayBuffer +${(zuwachs / MB).toFixed(0)} MB`);
  const mit = haeute.filter(Boolean).length;
  assert.ok(mit >= 2 && mit < 40, `einige Teile mit Haut: ${mit}`);
  assert.deepEqual([...haeute[0]!.gewichte.subarray(0, 4)], [1, 0, 0, 0], "die ersten stimmen");
  assert.ok(s.hinweise.some((h) => /ohne Knochen/.test(h)), s.hinweise.join(" | "));
});

// ══ 4 · Viele Skins auf einer Geometrie und einem Cluster ════════════════════════════════════════════════════
// 100 000 Punkte, ein Cluster mit 500 000 Indizes und Gewichten, dazu S Skins, die alle an dieser Geometrie und diesem
// Cluster hängen. Die alte Fassung entpackte und rechnete je Skin neu (Zeit ∝ Skins).
function vieleSkinsFbx(skins: number): Uint8Array {
  const punkte = 100_000;
  const ecken = Float64Array.from({ length: 3 * punkte }, (_, i) => i % 3 === 0 ? Math.floor(i / 3) : 0);
  const ix = Int32Array.from({ length: 500_000 }, (_, i) => i % punkte);
  const w = Float64Array.from({ length: 500_000 }, () => 0.5);
  const ids = Array.from({ length: skins }, (_, i) => 3000 + i);
  return fbxDatei([
    { name: "Objects", props: [], kinder: [geometrie(100, ecken, [0, 1, -3]), netzModell(200), knochenModell(1001), cluster(301, ix, w), ...ids.map(skin)] },
    { name: "Connections", props: [], kinder: [C(200, 0), C(100, 200), C(1001, 0), C(1001, 301), ...ids.flatMap((id) => [C(id, 100), C(301, id)])] },
  ]);
}

await test("60 Skins auf einer Geometrie und einem Cluster: so schnell wie einer (jedes Feld einmal entpackt, je Geometrie ein Skin)", () => {
  const ein = vieleSkinsFbx(1), viele = vieleSkinsFbx(60);
  assert.ok(viele.byteLength < 2_000_000, `klein: ${viele.byteLength}`);
  fbxSkelettLesen(ein); // aufwärmen
  const t1 = Math.min(ms(() => fbxSkelettLesen(ein)), ms(() => fbxSkelettLesen(ein)));
  let s: ReturnType<typeof fbxSkelettLesen> = null;
  const t60 = ms(() => (s = fbxSkelettLesen(viele)));
  assert.ok(t60 < 4 * t1 + 200, `60 Skins ${t60.toFixed(0)} ms, einer ${t1.toFixed(0)} ms`);
  const h = hautFuerPunkte(s!, 200, Float32Array.from([5, 0, 0]))!;
  assert.equal(h.fehlend, 0);
  assert.equal(h.haut.gewichte.reduce((a, b) => a + b, 0), 1, "Gewichte auf Summe 1");
  assert.deepEqual([...h.haut.indizes], [0, 0, 0, 0]);
});

// ══ 5 · Mehr als 125 000 Verbindungen ════════════════════════════════════════════════════════════════════════
await test("130 000 Verbindungen (etwa viele Animationskurven): das Skelett wird gelesen, kein Stapelüberlauf", async () => {
  const fuell = Array.from({ length: 130_000 }, (_, i) => C(9_000_000 + i, 8_000_000 + (i % 7)));
  const d = fbxDatei([
    { name: "Objects", props: [], kinder: dreieckObjekte() },
    { name: "Connections", props: [], kinder: [...dreieckVerbindungen(), ...fuell] },
  ]);
  const s = fbxSkelettLesen(d);
  assert.ok(s, "Skelett da");
  assert.equal(s.knochen.length, 1);
  const r = await fbxLesen(d, "verbindungen.fbx");
  assert.ok(r.teile[0].haut, "Teil mit Haut");
  assert.ok(!r.warnungen.some((w) => /ließ sich nicht lesen/.test(w)), r.warnungen.join(" | "));
});

// ══ 5b · Dieselbe Verbindung vielfach ══════════════════════════════════════════════════════════════════════
// Ein Cluster mit 1 Mio. Indizes, die Zeile „Cluster → Skin“ aber D-mal unter Connections. Vorher lief die
// Gewichtsschleife je Wiederholung erneut über alle Indizes (Zeit ∝ D) und trug denselben Knochen mehrfach ein.
function dublettenFbx(dubletten: number): Uint8Array {
  const punkte = 1000;
  const ecken = Float64Array.from({ length: 3 * punkte }, (_, i) => (i % 3 === 0 ? Math.floor(i / 3) : 0));
  const ix = Int32Array.from({ length: 1_000_000 }, (_, i) => i % punkte);
  const w = new Float64Array(1_000_000).fill(0.1);
  return fbxDatei([
    { name: "Objects", props: [], kinder: [geometrie(100, ecken, [0, 1, -3]), netzModell(200), knochenModell(1001), skin(300), cluster(301, ix, w)] },
    { name: "Connections", props: [], kinder: [C(200, 0), C(100, 200), C(1001, 0), C(300, 100), C(1001, 301), ...Array.from({ length: dubletten }, () => C(301, 300))] },
  ]);
}

await test("Dieselbe Verbindung Cluster → Skin 300-mal: so schnell wie einmal, Knochen nur einmal gewichtet", () => {
  const ein = dublettenFbx(1), viele = dublettenFbx(300);
  assert.ok(viele.byteLength < 2_000_000, `klein: ${viele.byteLength}`);
  fbxSkelettLesen(ein); // aufwärmen
  const t1 = Math.min(ms(() => fbxSkelettLesen(ein)), ms(() => fbxSkelettLesen(ein)));
  let s: ReturnType<typeof fbxSkelettLesen> = null;
  const tn = ms(() => (s = fbxSkelettLesen(viele)));
  assert.ok(tn < 4 * t1 + 200, `300 Dubletten ${tn.toFixed(0)} ms, eine ${t1.toFixed(0)} ms`);
  assert.equal(s!.knochen.length, 1);
  // Dreieck, Gewicht 1 je Punkt, Verbindung doppelt: der Knochen steht einmal mit vollem Gewicht, nicht zweimal mit 0,5
  const d = fbxDatei([
    { name: "Objects", props: [], kinder: dreieckObjekte() },
    { name: "Connections", props: [], kinder: [...dreieckVerbindungen(), C(301, 300)] },
  ]);
  const h = hautFuerPunkte(fbxSkelettLesen(d)!, 200, Float32Array.from([1, 0, 0]))!;
  assert.deepEqual([...h.haut.gewichte], [1, 0, 0, 0], "ein Knochen, nicht mehrfach eingetragen");
});

// ══ 6 · Ein Skelett für alle Teile ═══════════════════════════════════════════════════════════════════════════
// 30 Dreiecke unter einem Knochen eines Skeletts mit 300 Knochen, Z oben (der Lader dreht an der Wurzel → jede Haut wird
// umgerechnet). Vorher hatte danach jedes Teil seine eigene Kopie aller Knochen.
await test("Teile einer FBX teilen dasselbe Skelett – auch nach Weltmatrix und Umrechnen (mm, Z oben)", async () => {
  const B = 300, P = 30;
  const knochen = Array.from({ length: B }, (_, i) => 1001 + i);
  const teile = Array.from({ length: P }, (_, i) => 5000 + i);
  const d = fbxDatei([
    { name: "GlobalSettings", props: [], kinder: [{ name: "Properties70", props: [], kinder: [{ name: "P", props: [S("UpAxis"), S("int"), S("Integer"), S(""), verketten([strToU8("I"), u32(2)])] }] }] },
    {
      name: "Objects",
      props: [],
      kinder: [
        geometrie(100, DREIECK, [0, 1, -3]),
        netzModell(200),
        skin(300),
        ...knochen.map(knochenModell),
        ...knochen.map((_, i) => cluster(10_000 + i, [i % 3], [1])),
        ...teile.flatMap((id, i) => [geometrie(20_000 + i, DREIECK.map((x, j) => (j % 3 === 0 ? x + 2 * i : x)), [0, 1, -3]), netzModell(id)]),
      ],
    },
    {
      name: "Connections",
      props: [],
      kinder: [C(200, 0), C(100, 200), C(300, 100), ...knochen.flatMap((k, i) => [C(k, i ? k - 1 : 0), C(10_000 + i, 300), C(k, 10_000 + i)]), ...teile.flatMap((id, i) => [C(id, 1001), C(20_000 + i, id)])],
    },
  ]);
  const r = await fbxLesen(d, "teile.fbx");
  assert.equal(r.teile.length, P + 1);
  const listen = new Set(r.teile.map((t) => t.haut?.knochen));
  assert.equal(listen.size, 1, "eine Knochenliste");
  assert.equal([...listen][0]!.length, B);
  const um = r.teile.map((t) => umrechnen(t, 10, "y"));
  assert.equal(new Set(um.map((t) => t.haut?.knochen)).size, 1, "auch nach dem Umrechnen");
  assert.notEqual(um[0].haut!.knochen, r.teile[0].haut!.knochen, "umgerechnet ist ein anderes (geteiltes) Skelett");
});

// ══ 7 · Punkte über ihre Bits finden, ohne Zeichenketten ═════════════════════════════════════════════════════
await test("PunktSuche: erster von gleichen Punkten gewinnt, −0 ≠ 0, fehlend = −1", () => {
  const p = Float32Array.from([1, 2, 3, 0, 0, 0, 1, 2, 3, -0, 0, 0, NaN, 1, 1]);
  const s = new PunktSuche(p);
  const b = new Uint32Array(p.buffer);
  assert.equal(s.finden(b[6], b[7], b[8]), 0);
  assert.equal(s.finden(b[3], b[4], b[5]), 1);
  assert.equal(s.finden(b[9], b[10], b[11]), 3);
  assert.equal(s.finden(b[12], b[13], b[14]), 4);
  const f = new Uint32Array(Float32Array.from([7, 7, 7]).buffer);
  assert.equal(s.finden(f[0], f[1], f[2]), -1);
});

await test("Haut eines geskinnten Netzes mit 1 Mio. Dreiecken (3 Mio. Lader-Punkte): Zuordnen und Verschweißen je unter 1,5 s", () => {
  const eindeutig = 500_000;
  const ecken = Float64Array.from({ length: 3 * eindeutig }, (_, i) => (i % 3 === 0 ? i / 3 : i % 3 === 1 ? (i * 7) % 1000 : 0.5));
  const ix = Int32Array.from({ length: eindeutig }, (_, i) => i);
  const d = fbxDatei([
    { name: "Objects", props: [], kinder: [geometrie(100, ecken, [0, 1, -3]), netzModell(200), knochenModell(1001), skin(300), cluster(301, ix, new Float64Array(eindeutig).fill(1))] },
    { name: "Connections", props: [], kinder: dreieckVerbindungen() },
  ]);
  const s = fbxSkelettLesen(d)!;
  // Dreieckssuppe wie vom Lader: 3 Mio. Punkte, jeder Kontrollpunkt sechsmal
  const suppe = new Float32Array(3 * 3 * 1_000_000);
  for (let i = 0; i < suppe.length / 3; i++) for (let a = 0; a < 3; a++) suppe[3 * i + a] = ecken[3 * ((i * 7) % eindeutig) + a];
  let h: Haut | null = null;
  const tZuordnen = ms(() => (h = hautFuerPunkte(s, 200, suppe)!.haut));
  assert.ok(tZuordnen < 1500, `Zuordnen ${tZuordnen.toFixed(0)} ms`);
  assert.equal(h!.gewichte.length, 3_000_000 * HAUT_JE_PUNKT);
  const neu = new Float32Array(ecken);
  let v: Haut | null = null;
  const tSchweissen = ms(() => (v = hautVerschweissen(suppe, h!, neu)));
  assert.ok(tSchweissen < 1500, `Verschweißen ${tSchweissen.toFixed(0)} ms`);
  assert.equal(v!.gewichte[HAUT_JE_PUNKT * 1234], 1);
});

console.log(`${n} Härte-Tests grün`);
process.exit(0);
