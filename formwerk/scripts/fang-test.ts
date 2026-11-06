// Fangen (F11 A1, entwurf/funktionen/F11-praezision.md „Tests“) ohne Oberfläche und ohne Kern: fang.ts mit einer
// Projektions-Attrappe – Kamera orthografisch von oben, 1 px = 0,1 mm, Tiefe = 1000 − z, Verdeckung über Hüllquader.
// 1. Ecke/Mitte/Zentrum  2. Schnitt (Linie × Linie, Linie × Kreis exakt, windschief keiner)  3. Kante  4. Verdeckung
// 5. Hilfslinien (Merkpunkt, Schnitt zweier, Verweilen ≥ 250 ms)  6. Raster in Ebenenkoordinaten  7. Ziehen mit Fang
// (transform.ziehen: Δ voll in 3D, Achsensperre, Umschalt)  8. Filter  9. Zeit (p95 ≤ 2 ms). Dazu Fläche, Achsfrage
// (Fußpunkt), Greifpunkt, Fangarten aus den Einstellungen und Kreis × Kreis.
//   node scripts/fang-test.ts
import assert from "node:assert/strict";
import { exaktAnfordernSetzen, type FangAnsicht, fangExaktSetzen, type FangTreffer, fangpunkteSetzen, fangpunkteVergessen, fangUhrSetzen, fangVergessen, greifpunkt, merkpunkteLesen, merkpunktSetzen, punktMitFang, rastern } from "../src/app/ansicht/fang.ts";
import type { Anforderung } from "../src/befehle/rahmen.ts";
import type { Ebene, KantenInfo, Matrix4, Netz, Vec3 } from "../src/kern2/protokoll.ts";
import { einstellen, einstellungen } from "../src/zustand/einstellungen.ts";

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const EINS: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const nahe = (a: readonly number[], b: readonly number[], tol = 1e-9) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= tol);

// ── Attrappe der Ansicht ─────────────────────────────────────────────────────────────────────────────────────────
// Bild: x = 10·X, y = −10·Y (Bildschirm-y nach unten); Strahl von oben; verdeckt = ein Hüllquader liegt über dem Punkt
type Box = { id: string; min: Vec3; max: Vec3 };
let boxen: Box[] = [];
const ansicht: FangAnsicht = {
  projizieren: (p) => ({ x: p[0] * 10, y: -p[1] * 10, tiefe: 1000 - p[2] }),
  verdeckt: (p, o) => boxen.some((b) => !o.ohne.has(b.id) && p[0] >= b.min[0] - 1e-9 && p[0] <= b.max[0] + 1e-9 && p[1] >= b.min[1] - 1e-9 && p[1] <= b.max[1] + 1e-9 && b.max[2] > p[2] + 0.01),
};
// Treffer bei Bildpunkt (x, y) px: Strahl von oben; was er trifft, sagt der Test (art, Objekt, Höhe)
function treffer(x: number, y: number, t: Partial<FangTreffer> & { z?: number } = {}): FangTreffer {
  const p: Vec3 = [x / 10, -y / 10, t.z ?? 0];
  return { art: "bett", p, bildschirm: { x, y }, strahl: { ursprung: [p[0], p[1], 1000], richtung: [0, 0, -1] }, ...t };
}
const bild = (p: Vec3) => ({ x: p[0] * 10, y: -p[1] * 10 });
const frage = (f: Partial<Anforderung> = {}) => ({ fangOhne: [], ...f }) as Anforderung;

// ── Testkörper als Fangdaten (wie das Netz der Tessellierung: Fangpunkte, Kantenpolylinien, Toleranz) ────────────────
let tag = 1;
function quader(id: string, min: Vec3, max: Vec3, name = id) {
  const e = (i: number): Vec3 => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
  const paare = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const kanten = paare.map(([a, b]) => ({ tag: tag++, punkte: new Float32Array([...e(a), ...e(b)]) }));
  const fangpunkte: Netz["fangpunkte"] = [
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ art: "ecke" as const, p: e(i), tag: kanten[0].tag })),
    ...paare.map(([a, b], i) => ({ art: "kantenmitte" as const, p: e(a).map((v, j) => (v + e(b)[j]) / 2) as Vec3, tag: kanten[i].tag })),
  ];
  fangpunkteSetzen(id, { fangpunkte, kanten, toleranz: 0.02 }, EINS, name);
  boxen.push({ id, min, max });
}
// Kreis als Polylinie (64 Strecken) – mit exakten Kern-Daten, wenn `exakt`
function kreis(id: string, m: Vec3, r: number, exakt = true, name = id) {
  const k = tag++;
  const punkte = new Float32Array(65 * 3);
  for (let i = 0; i <= 64; i++) punkte.set([m[0] + r * Math.cos((i / 64) * 2 * Math.PI), m[1] + r * Math.sin((i / 64) * 2 * Math.PI), m[2]], i * 3);
  fangpunkteSetzen(id, { fangpunkte: [{ art: "zentrum", p: m, tag: k }], kanten: [{ tag: k, punkte }], toleranz: 0.02 }, EINS, name);
  if (exakt) fangExaktSetzen(id, [{ tag: k, typ: "kreis", a: [m[0] + r, m[1], m[2]], b: [m[0] + r, m[1], m[2]], kreis: { mitte: m, normale: [0, 0, 1], radius: r } } as KantenInfo], EINS);
}
// Strecke als Kurve: nur die Endpunkte fangen (die Mitte läge sonst genau im Schnitt der Diagonalen)
function linie(id: string, a: Vec3, b: Vec3, name = id) {
  const k = tag++;
  fangpunkteSetzen(id, { fangpunkte: [{ art: "ecke", p: a, tag: k }, { art: "ecke", p: b, tag: k }], kanten: [{ tag: k, punkte: new Float32Array([...a, ...b]) }], toleranz: 0.02 }, EINS, name);
}
// Zylinder r um (mx, my), Höhe h: Zentren unten/oben, Kreise unten/oben, Naht
function zylinder(id: string, mx: number, my: number, r: number, h: number) {
  const unten = tag++, oben = tag++, naht = tag++;
  const ring = (z: number) => {
    const p = new Float32Array(65 * 3);
    for (let i = 0; i <= 64; i++) p.set([mx + r * Math.cos((i / 64) * 2 * Math.PI), my + r * Math.sin((i / 64) * 2 * Math.PI), z], i * 3);
    return p;
  };
  fangpunkteSetzen(
    id,
    {
      fangpunkte: [
        { art: "zentrum", p: [mx, my, 0], tag: unten },
        { art: "zentrum", p: [mx, my, h], tag: oben },
        { art: "ecke", p: [mx + r, my, 0], tag: naht },
        { art: "ecke", p: [mx + r, my, h], tag: naht },
        { art: "kantenmitte", p: [mx + r, my, h / 2], tag: naht },
      ],
      kanten: [{ tag: unten, punkte: ring(0) }, { tag: oben, punkte: ring(h) }, { tag: naht, punkte: new Float32Array([mx + r, my, 0, mx + r, my, h]) }],
      toleranz: 0.02,
    },
    EINS,
    id,
  );
  boxen.push({ id, min: [mx - r, my - r, 0], max: [mx + r, my + r, h] });
}
const leeren = () => {
  fangVergessen();
  boxen = [];
};

// ══ 1. Ecke, Mitte, Zentrum ═══════════════════════════════════════════════════════════════════════════════════════
await test("1 Quader 20×20×10: 5 px neben (20,20,10) → Ecke genau; 8 px neben (10,0,10) → Mitte; Zylinder r 4 bei (40,0) → Zentrum (40,0,h)", () => {
  leeren();
  quader("q", [0, 0, 0], [20, 20, 10], "Platte");
  zylinder("z", 40, 0, 4, 12);
  const e = bild([20, 20, 10]);
  const p = punktMitFang(ansicht, treffer(e.x + 3, e.y + 4, { art: "koerper", objekt: "q", flaeche: 1, z: 10 }), frage());
  assert.equal(p.fang, "Ecke");
  assert.deepEqual(p.p, [20, 20, 10], "die obere Ecke (kameranäher) statt der deckungsgleichen unteren");
  assert.equal(p.fangText, "Ecke · ‚Platte‘");
  assert.deepEqual(p.quelle, { objekt: "q", art: "punkt", tag: p.quelle!.tag });
  const m = bild([10, 0, 10]);
  const q = punktMitFang(ansicht, treffer(m.x, m.y + 8), frage());
  assert.equal(q.fang, "Mitte");
  assert.deepEqual(q.p, [10, 0, 10]);
  assert.equal(q.fangText, "Mitte · Kante von ‚Platte‘");
  const z = bild([40, 0, 12]);
  const c = punktMitFang(ansicht, treffer(z.x + 2, z.y - 3, { art: "koerper", objekt: "z", flaeche: 1, z: 12 }), frage());
  assert.equal(c.fang, "Zentrum");
  assert.deepEqual(c.p, [40, 0, 12]);
});

// ══ 2. Schnitt ════════════════════════════════════════════════════════════════════════════════════════════════════
await test("2 Schnitt: Diagonalen (0,0)–(20,20) × (0,20)–(20,0) → (10,10,0) ≤ 1e-9; Linie y = 5 × Kreis r 10 → (√75, 5, 0) ≤ 1e-9; windschief → keiner", () => {
  leeren();
  linie("a", [0, 0, 0], [20, 20, 0], "Linie 1");
  linie("b", [0, 20, 0], [20, 0, 0], "Linie 2");
  const s = bild([10, 10, 0]);
  const p = punktMitFang(ansicht, treffer(s.x + 4, s.y - 3), frage());
  assert.equal(p.fang, "Schnitt");
  assert.ok(nahe(p.p, [10, 10, 0]), JSON.stringify(p.p));
  assert.equal(p.fangText, "Schnitt · ‚Linie 1‘ / ‚Linie 2‘");
  assert.equal(p.quelle?.art, "kante");
  assert.equal(p.quelle?.zweites?.objekt, "b");

  leeren();
  kreis("k", [0, 0, 0], 10, true, "Kreis 1");
  linie("l", [-20, 5, 0], [20, 5, 0], "Linie 2");
  const r = bild([Math.sqrt(75), 5, 0]);
  const q = punktMitFang(ansicht, treffer(r.x - 5, r.y + 2), frage());
  assert.equal(q.fang, "Schnitt");
  assert.ok(nahe(q.p, [Math.sqrt(75), 5, 0]), JSON.stringify(q.p));
  assert.equal(q.fangText, "Schnitt · ‚Kreis 1‘ / ‚Linie 2‘");
  // Ohne Kern-Daten: Netznäherung (≈), auf die Sehnentoleranz genau
  leeren();
  kreis("k", [0, 0, 0], 10, false, "Kreis 1");
  linie("l", [-20, 5, 0], [20, 5, 0], "Linie 2");
  const g = punktMitFang(ansicht, treffer(r.x - 5, r.y + 2), frage());
  assert.equal(g.fang, "Schnitt");
  assert.match(g.fangText!, /^Schnitt ≈/);
  assert.ok(nahe(g.p, [Math.sqrt(75), 5, 0], 0.02), JSON.stringify(g.p));

  leeren();
  linie("a", [0, 0, 0], [20, 20, 0]);
  linie("b", [0, 20, 5], [20, 0, 5]);
  const w = punktMitFang(ansicht, treffer(s.x + 4, s.y - 3), frage());
  assert.notEqual(w.fang, "Schnitt", "windschief: nur im Bild gekreuzt");
});

await test("2b Kreis × Kreis exakt: r 10 um (0,0) und r 10 um (10,0) → (5, ±√75, 0)", () => {
  leeren();
  kreis("k1", [0, 0, 0], 10);
  kreis("k2", [10, 0, 0], 10);
  const o = bild([5, Math.sqrt(75), 0]);
  const p = punktMitFang(ansicht, treffer(o.x + 3, o.y + 3), frage());
  assert.equal(p.fang, "Schnitt");
  assert.ok(nahe(p.p, [5, Math.sqrt(75), 0]), JSON.stringify(p.p));
});

// ══ 3. Kante ══════════════════════════════════════════════════════════════════════════════════════════════════════
await test("3 Kante: Zeiger über (7,0,10) auf der Vorderkante → Kante, y = 0 und z = 10 exakt (obere statt der deckungsgleichen unteren)", () => {
  leeren();
  quader("q", [0, 0, 0], [20, 20, 10], "Platte");
  const k = bild([7, 0, 10]);
  const p = punktMitFang(ansicht, treffer(k.x + 0.3, k.y + 2, { art: "koerper", objekt: "q", flaeche: 1, z: 10 }), frage());
  assert.equal(p.fang, "Kante");
  assert.equal(p.p[1], 0);
  assert.equal(p.p[2], 10);
  assert.ok(Math.abs(p.p[0] - 7.03) < 1e-9, String(p.p[0]));
  assert.equal(p.fangText, "Kante · ‚Platte‘");
  assert.equal(p.quelle?.art, "kante");
});

// ══ 4. Verdeckung ═════════════════════════════════════════════════════════════════════════════════════════════════
await test("4 Verdeckung: Ecke (0,0,0) eines Quaders unter einem zweiten → nicht gefangen; der obere ausgeblendet → gefangen", () => {
  leeren();
  quader("unten", [0, 0, -10], [20, 20, 0], "Unten");
  quader("oben", [-5, -5, 0], [25, 25, 10], "Oben");
  const e = bild([0, 0, 0]);
  const p = punktMitFang(ansicht, treffer(e.x + 2, e.y + 2, { art: "koerper", objekt: "oben", flaeche: 99, z: 10 }), frage());
  assert.notEqual(p.fang, "Ecke");
  assert.equal(p.fang, "Fläche", "unter dem Zeiger liegt die Oberseite des oberen");
  // Ausblenden: der obere meldet keine Fangpunkte mehr und verdeckt nichts
  fangpunkteVergessen("oben");
  boxen = boxen.filter((b) => b.id !== "oben");
  const q = punktMitFang(ansicht, treffer(e.x + 2, e.y + 2, { art: "koerper", objekt: "unten", flaeche: 98, z: 0 }), frage());
  assert.equal(q.fang, "Ecke");
  assert.deepEqual(q.p, [0, 0, 0]);
});

// ══ 5. Hilfslinien ════════════════════════════════════════════════════════════════════════════════════════════════
await test("5 Hilfslinie: Merkpunkt (20,20,0), Zeiger bei (35; 20,3) → (35,20,0); Merkpunkte (20,0,0) und (0,30,0) → Schnitt (20,30,0)", () => {
  leeren();
  merkpunktSetzen({ p: [20, 20, 0], art: "Ecke" });
  const h = bild([35, 20.3, 0]);
  const p = punktMitFang(ansicht, treffer(h.x, h.y), frage());
  assert.equal(p.fang, "Hilfslinie");
  assert.deepEqual(p.p, [35, 20, 0]);
  assert.equal(p.fangText, "X von Ecke");
  // Entlang der Linie im Raster (relativ zum Merkpunkt): 35,4 → 35; ohne Raster ungerundet
  const r1 = bild([35.4, 20.3, 0]);
  assert.deepEqual(punktMitFang(ansicht, treffer(r1.x, r1.y), frage()).p, [35, 20, 0]);
  const ohneRaster = punktMitFang(ansicht, treffer(r1.x, r1.y), frage({ fang: ["Hilfslinie"] }));
  assert.equal(ohneRaster.fang, "Hilfslinie");
  assert.ok(nahe(ohneRaster.p, [35.4, 20, 0], 1e-12), JSON.stringify(ohneRaster.p));
  leeren();
  merkpunktSetzen({ p: [20, 0, 0], art: "Ecke" });
  merkpunktSetzen({ p: [0, 30, 0], art: "Mitte" });
  const s = bild([20.2, 30.3, 0]);
  const q = punktMitFang(ansicht, treffer(s.x, s.y), frage());
  assert.equal(q.fang, "Hilfslinie");
  assert.deepEqual(q.p, [20, 30, 0]);
  assert.equal(q.fangText, "Schnitt Y von Ecke / X von Mitte");
  // Im Zeichenbefehl die u/v der Zeichenebene, sonst Welt-X/Y/Z; die Basis der Frage zählt wie ein Merkpunkt
  leeren();
  const b = bild([10, 3.2, 0]);
  const r = punktMitFang(ansicht, treffer(b.x, b.y), frage({ basis: [0, 3, 0], zeichenEbene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } }));
  assert.equal(r.fang, "Hilfslinie");
  assert.deepEqual(r.p, [10, 3, 0]);
  assert.equal(r.fangText, "X von Basis");
  // Ein Merkpunkt oben auf einem Körper (20,20,10) richtet eine Skizze auf dem Bett aus: die Linie liegt in der
  // Zeichenebene (durch (20,20,0)), der Punkt auch – ohne Zeichenebene bleibt sie auf seiner Höhe
  leeren();
  merkpunktSetzen({ p: [20, 20, 10], art: "Ecke" });
  const bett = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  const o = punktMitFang(ansicht, treffer(h.x, h.y), frage({ zeichenEbene: bett }));
  assert.equal(o.fang, "Hilfslinie");
  assert.deepEqual(o.p, [35, 20, 0]);
  assert.equal(o.fangText, "X von Ecke");
  assert.deepEqual(punktMitFang(ansicht, treffer(h.x, h.y), frage()).p, [35, 20, 10]);
});

await test("5b Merkpunkt durch Verweilen: ≥ 250 ms über einer Ecke → Merkpunkt (höchstens 4, der älteste fällt weg); 200 ms → keiner", () => {
  leeren();
  quader("q", [0, 0, 0], [20, 20, 10]);
  let jetzt = 1000;
  fangUhrSetzen(() => jetzt);
  const ueber = (p: Vec3, ms: number) => {
    const b = bild(p);
    punktMitFang(ansicht, treffer(b.x + 1, b.y + 1, { art: "koerper", objekt: "q", flaeche: 1, z: 10 }), frage());
    jetzt += ms;
  };
  const weg = () => punktMitFang(ansicht, treffer(900, 900), frage());
  ueber([0, 0, 10], 200);
  weg();
  assert.equal(merkpunkteLesen().length, 0, "200 ms reichen nicht");
  ueber([20, 0, 10], 260);
  weg();
  assert.deepEqual(merkpunkteLesen().map((m) => m.p), [[20, 0, 10]]);
  for (const p of [[20, 20, 10], [0, 20, 10], [0, 0, 10], [10, 0, 10]] as Vec3[]) {
    ueber(p, 300);
    weg();
  }
  assert.deepEqual(merkpunkteLesen().map((m) => m.p), [[20, 20, 10], [0, 20, 10], [0, 0, 10], [10, 0, 10]]);
  fangUhrSetzen(() => performance.now());
});

// ══ 6. Raster in Ebenenkoordinaten ════════════════════════════════════════════════════════════════════════════════
await test("6 Raster auf einer Zeichenebene mit Ursprung (5,5; 5,5; 10), Raster 1: roh (7,4; 8,6; 10) → (7,5; 8,5; 10); mit Strg roh", () => {
  leeren();
  einstellen("raster", 1);
  const e: Ebene = { ursprung: [5.5, 5.5, 10], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
  assert.deepEqual(rastern(e, [7.4, 8.6, 10], 1), [7.5, 8.5, 10]);
  const t = { ...treffer(74, -86, { z: 10 }), ebene: e };
  const p = punktMitFang(ansicht, t, frage({ zeichenEbene: e }));
  assert.equal(p.fang, "Raster");
  assert.deepEqual(p.p, [7.5, 8.5, 10]);
  const roh = punktMitFang(ansicht, { ...t, mod: { umschalt: false, strg: true } }, frage({ zeichenEbene: e }));
  assert.equal(roh.fang, undefined);
  assert.deepEqual(roh.p, [7.4, 8.6, 10]);
  // Bett ohne Zeichenebene: wie bisher in Weltkoordinaten; eine gedrehte Ebene rastert in ihren u/v
  assert.deepEqual(punktMitFang(ansicht, treffer(123, -77), frage()).p, [12, 8, 0]);
  const schraeg: Ebene = { ursprung: [1, 2, 3], normale: [0, -1, 0], xRichtung: [1, 0, 0] }; // u = X, v = n × x = Z
  assert.deepEqual(rastern(schraeg, [3.7, 2, 5.2], 1), [4, 2, 5]); // u = 2,7 → 3, v = 2,2 → 2 (relativ zu (1, 2, 3))
  // Konstruktionsebene getroffen: Raster in ihren Koordinaten
  const ke = { ...treffer(74, -86, { z: 10, art: "ebene", objekt: "e1" }), ebene: e };
  assert.deepEqual(punktMitFang(ansicht, ke, frage()).p, [7.5, 8.5, 10]);
});

// ══ 7. Ziehen mit Fang (transform.ziehen) ═════════════════════════════════════════════════════════════════════════
await test("7 Ziehen: Quader A an (10,10,10) gegriffen, Ziel Ecke B (30,0,5) → Δ = (20,−10,−5); Sperre X → (20,0,0); Umschalt → kein Fang", async () => {
  leeren();
  const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
  const Z = await import("../src/app/ansicht/ziehen.ts");
  const H = await import("../src/app/hilfen.ts");
  const R = await import("../src/befehle/rahmen.ts");
  const S = await import("../src/szene/szene.ts");
  const { kernSetzen, laden, zustand } = await import("../src/app/zustand.ts");
  // Körper ziehen braucht keinen Kern (nur Matrizen) – ein Kern, der nur Pflege-Anfragen beantwortet, beweist es
  kernSetzen({ anfrage: async (art: string) => (art === "aufraeumen" || art === "sichern" ? {} : Promise.reject(new Error(`Kern im Fang-Test: ${art}`))) } as never);
  katalogAnmelden();
  Z.ziehenAnmelden();
  const koerper = (id: string, name: string) => ({ id, name, art: "koerper" as const, handle: 1, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] });
  laden({ szene: S.mitObjekt(S.mitObjekt(S.leereSzene(), koerper("A", "Quader 1")), koerper("B", "Quader 2")), auswahl: S.LEERE_AUSWAHL });
  quader("A", [0, 0, 0], [10, 10, 10], "Quader 1");
  quader("B", [30, -10, 0], [40, 0, 5], "Quader 2");
  const versatz = () => H.vorschauBewegung.value!.matrix.slice(12, 15);
  const ziel = bild([30, 0, 5]);
  const zug = (mod = { umschalt: false, strg: false }) => {
    const f = R.anforderung.value!;
    const t = { ...treffer(ziel.x + 3, ziel.y - 2, { z: 10, mod }), roh: [ziel.x / 10 + 0.3, -ziel.y / 10 + 0.2, 10] as Vec3 };
    f.beiBewegung!(punktMitFang(ansicht, t, f));
  };
  const lauf = R.starten(Z.ZIEHEN_ID, { parameter: { ids: ["A"], basis: [10, 10, 10] } });
  zug();
  assert.deepEqual(versatz(), [20, -10, -5], "voll in 3D: die Zielecke liegt tiefer");
  assert.match(H.zugAnzeige.value!.text, /X \+20 {2}Y −10 {2}Z −5 mm {2}· Ecke ‚Quader 2‘/);
  const schlaf = () => new Promise((r) => setTimeout(r, 0));
  R.antworten({ art: "achse", achse: "x" });
  await schlaf(); // die nächste Frage kommt nach der Antwort
  zug();
  assert.deepEqual(versatz(), [20, 0, 0], "Sperre X: auf die Achse projiziert");
  R.abbrechen("nutzer");
  await lauf;
  assert.deepEqual(zustand.peek().szene.objekte.get("A")!.platzierung, EINS, "Esc: nichts übernommen");
  // Neuer Zug mit Umschalt: kein Fang – 1/10 der Strecke im 0,1-mm-Raster, in der Zugebene
  const lauf2 = R.starten(Z.ZIEHEN_ID, { parameter: { ids: ["A"], basis: [10, 10, 10] } });
  zug({ umschalt: true, strg: false });
  assert.deepEqual(versatz(), [2, -1, 0], "Umschalt: kein Fang");
  assert.doesNotMatch(H.zugAnzeige.value!.text, /Ecke/);
  // Ohne Umschalt fängt er wieder; der Klick übernimmt das gefangene Δ als einen Schritt
  zug();
  const f = R.anforderung.value!;
  f.beantworten({ art: "punkt", punkt: punktMitFang(ansicht, { ...treffer(ziel.x + 3, ziel.y - 2, { z: 10 }), roh: [30.3, 0.2, 10] }, f) });
  await lauf2;
  assert.deepEqual(zustand.peek().szene.objekte.get("A")!.platzierung.slice(12, 15), [20, -10, -5], "ein Schritt mit dem gefangenen Δ");
});

await test("7b Greifpunkt: Druck 4 px neben der eigenen Ecke (10,10,10) → Basis genau dort; Strg → keiner", () => {
  leeren();
  quader("A", [0, 0, 0], [10, 10, 10]);
  quader("B", [30, -10, 0], [40, 0, 5]);
  const e = bild([10, 10, 10]);
  assert.deepEqual(greifpunkt(ansicht, { x: e.x - 3, y: e.y + 2 }, ["A"]), [10, 10, 10]);
  assert.equal(greifpunkt(ansicht, { x: e.x - 3, y: e.y + 2 }, ["B"]), null, "nur eigene Punkte");
  assert.equal(greifpunkt(ansicht, { x: e.x - 3, y: e.y + 2 }, ["A"], { umschalt: false, strg: true }), null);
});

// ══ 8. Filter, Einstellungen, Fläche, Achse ═══════════════════════════════════════════════════════════════════════
await test("8 Filter: fang [„Zentrum“] liefert nie Schnitt, Kante, Hilfslinie oder Fläche; Fangarten aus den Einstellungen; Achsfrage → Fußpunkt", () => {
  leeren();
  linie("a", [0, 0, 0], [20, 20, 0]);
  linie("b", [0, 20, 0], [20, 0, 0]);
  quader("q", [40, 0, 0], [60, 20, 10]);
  merkpunktSetzen({ p: [0, 30, 0], art: "Ecke" });
  const nur = frage({ fang: ["Zentrum"] });
  const s = bild([10, 10, 0]);
  for (const t of [treffer(s.x + 2, s.y), treffer(bild([50, 0, 10]).x, 1, { art: "koerper", objekt: "q", flaeche: 1, z: 10 }), treffer(150, -300)]) {
    const p = punktMitFang(ansicht, t, nur);
    assert.ok(p.fang === undefined, `mit Filter: ${p.fang}`);
  }
  // Fangarten einzeln aus: Schnitt aus → an derselben Stelle nur noch die Kante
  einstellen("fangArten", { Schnitt: false });
  assert.equal(punktMitFang(ansicht, treffer(s.x + 2, s.y), frage()).fang, "Kante");
  einstellen("fangArten", {});
  assert.equal(punktMitFang(ansicht, treffer(s.x + 2, s.y), frage()).fang, "Schnitt");
  // einstellungen.fangen = false: Stufen 1–4 aus, das Raster bleibt
  einstellen("fangen", false);
  assert.equal(punktMitFang(ansicht, treffer(s.x + 2, s.y), frage()).fang, "Raster");
  einstellen("fangen", true);
  // Fläche: Strahltreffer auf einem Körper ohne Punkte in der Nähe
  const fl = punktMitFang(ansicht, treffer(500, -100, { art: "koerper", objekt: "q", flaeche: 7, z: 10, normale: [0, 0, 1] }), frage());
  assert.equal(fl.fang, "Fläche");
  assert.deepEqual(fl.quelle, { objekt: "q", art: "flaeche", tag: 7 });
  // Achsfrage (Höhe beim Hochziehen): Fangpunkt → Fußpunkt auf der Achse, sonst 0,5-mm-Raster
  const achse = { ursprung: [0, 50, 0] as Vec3, richtung: [0, 0, 1] as Vec3 };
  const e = bild([60, 20, 10]);
  const h = punktMitFang(ansicht, treffer(e.x + 2, e.y, { z: 3.3 }), frage({ achse }));
  assert.equal(h.fang, "Ecke");
  assert.deepEqual(h.p, [0, 50, 10]);
  assert.match(h.fangText!, /^Höhe bis Ecke/);
  assert.deepEqual(punktMitFang(ansicht, { ...treffer(0, -500), p: [0, 50, 3.3] }, frage({ achse })).p, [0, 50, 3.5]);
});

// ══ 8b. Neue Geometrie ═════════════════════════════════════════════════════════════════════════════════════════════
await test("8b Neue Geometrie mit denselben Kanten-Tags und derselben Lage (Bohrung r 10 → r 5): die alten exakten Kanten gelten nicht weiter, eine späte Antwort für die alte wird verworfen", () => {
  leeren();
  const angefordert: string[] = [];
  exaktAnfordernSetzen((id) => angefordert.push(id));
  const k = tag++;
  const ring = (r: number) => {
    const p = new Float32Array(65 * 3);
    for (let i = 0; i <= 64; i++) p.set([r * Math.cos((i / 64) * 2 * Math.PI), r * Math.sin((i / 64) * 2 * Math.PI), 0], i * 3);
    return p;
  };
  const exakt = (r: number) => [{ tag: k, typ: "kreis", a: [r, 0, 0], b: [r, 0, 0], kreis: { mitte: [0, 0, 0], normale: [0, 0, 1], radius: r } } as KantenInfo];
  const kanteBei = (y: number) => punktMitFang(ansicht, treffer(0, -y * 10 - 0.2), frage());
  fangpunkteSetzen("b", { fangpunkte: [{ art: "zentrum", p: [0, 0, 0], tag: k }], kanten: [{ tag: k, punkte: ring(10) }], toleranz: 0.02 }, EINS, "Bohrung", 1);
  fangExaktSetzen("b", exakt(10), EINS, 1);
  const p10 = kanteBei(10);
  assert.equal(p10.fang, "Kante");
  assert.ok(Math.abs(Math.hypot(...p10.p) - 10) <= 1e-9, `exakt auf r 10: ${p10.p}`);
  // dieselbe Bohrung, neu gerechnet mit r 5 (Tag und Lage gleich, Geometrie 2)
  fangpunkteSetzen("b", { fangpunkte: [{ art: "zentrum", p: [0, 0, 0], tag: k }], kanten: [{ tag: k, punkte: ring(5) }], toleranz: 0.02 }, EINS, "Bohrung", 2);
  const p5 = kanteBei(5);
  assert.equal(p5.fang, "Kante");
  assert.ok(Math.abs(Math.hypot(...p5.p) - 5) <= 0.01, `auf dem neuen Kreis r 5, nicht dem alten r 10: ${p5.p}`);
  assert.deepEqual(angefordert, ["b"], "die exakten Kanten der neuen Geometrie werden geholt");
  fangExaktSetzen("b", exakt(10), EINS, 1); // späte Antwort für die alte Geometrie
  assert.ok(Math.abs(Math.hypot(...kanteBei(5).p) - 5) <= 0.01, "die alte Antwort gilt nicht");
  fangExaktSetzen("b", exakt(5), EINS, 2);
  assert.ok(Math.abs(Math.hypot(...kanteBei(5).p) - 5) <= 1e-9, "die neue Antwort gilt exakt");
  exaktAnfordernSetzen(null);
});

// ══ 9. Zeit ═══════════════════════════════════════════════════════════════════════════════════════════════════════
await test("9 Zeit: 100 Quader und 20 Zylinder, 1000 Aufrufe → p95 ≤ 2 ms", () => {
  leeren();
  for (let i = 0; i < 100; i++) quader(`q${i}`, [(i % 10) * 25, Math.floor(i / 10) * 25, 0], [(i % 10) * 25 + 20, Math.floor(i / 10) * 25 + 20, 10]);
  for (let i = 0; i < 20; i++) zylinder(`z${i}`, 270 + (i % 4) * 12, (i >> 2) * 12, 4, 12);
  const zeiten: number[] = [];
  let seed = 7;
  const zufall = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 1000; i++) {
    const t = treffer(zufall() * 3200, -zufall() * 2500, { z: 10 });
    const t0 = performance.now();
    punktMitFang(ansicht, t, frage());
    zeiten.push(performance.now() - t0);
  }
  zeiten.sort((a, b) => a - b);
  const p95 = zeiten[Math.floor(0.95 * zeiten.length)];
  console.log(`  p95 ${p95.toFixed(3)} ms, Median ${zeiten[500].toFixed(3)} ms`);
  assert.ok(p95 <= 2, `p95 ${p95} ms`);
});

assert.equal(einstellungen.peek().fangen, true);
console.log(`\nAlle ${n} Fang-Tests bestanden.`);
process.exit(0);
