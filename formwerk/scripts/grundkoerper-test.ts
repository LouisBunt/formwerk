// Grundkörper parametrisch, Quader über die Mitte, Startpunkt-Z – gegen den Kern, wie per Fern bedient
// (befehl.ausfuehren mit Kurzschrift, erzeuger.setzen = Umschalt+E ohne Dialog). Sollwerte analytisch:
//   1. bezug=mitte, @0,0,0, 40 20, 10 → Hülle (−20, −10, 0)–(20, 10, 10), V 8 000, Erzeuger „quader“
//   2. Breite 60 (erzeuger.setzen bzw. Umschalt+E) → V 12 000, die Mitte bleibt (x −30 … 30)
//   3. Zylinder r 5 h 10 auf der Oberseite eines Quaders (z = 10) → Achse +Z; Radius 7 → V = 490π
//   4. leere Szene @0,0,4, 40 20, 10 → Z 4 … 14, Warnung „Zeichenebene auf Z = 4 angehoben“ („Geführt“: „Zeichenfläche …“)
//   5. Platte 100×100×4 (Oberseite z = 4), gleicher Aufruf → auf der Fläche, ohne Warnung
//   6. Rechteck mit Mitte @10,10,0, 20 10 → Ecken (0, 5) … (20, 15)
//   node scripts/grundkoerper-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { kernSetzen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { aktiv, anforderung, eingabeSatz, folgeFelder, leistenZahlen, meldung, starten, naechsteAnforderung, antworten, zahlenVerteilen } from "../src/befehle/rahmen.ts";
import { skriptAnmelden, SKRIPTE } from "../src/befehle/skript.ts";
import { erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { bearbeitenAnmelden } from "../src/erzeuger/bearbeiten.ts";
import { grundRahmen, KUGEL, QUADER, ZYLINDER } from "../src/erzeuger/grundkoerper.ts";
import { bearbeitbar, erzeugerDef } from "../src/erzeuger/registry.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { GEGENECKE_AUF_LINIE, GEGENECKE_DIESELBE, grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
bearbeitenAnmelden();
skriptAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
erzeugerMethodenAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const naheVec = (a: readonly number[], b: readonly number[], tol = 1e-6) => assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= tol), `${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "grundkoerper-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
const befehl = async (id: string, antworten: string[], auswahl?: string[]) => {
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id, antworten, ...(auswahl && { auswahl: { objekte: auswahl } }) });
  assert.equal(r.status, "fertig", `${id}: ${JSON.stringify(r).slice(0, 400)}`);
  assert.deepEqual(r.warnungen, [], r.warnungen.join("; "));
  return r;
};
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as Extract<SzObjekt, { art: "koerper" }>;
const geo = async (id: string) => (await objektGeometrie(zustand.peek().szene.objekte.get(id)!))!;
const neu = async () => rufen("projekt.neu", { verwerfen: true });

await test("Erzeuger quader v1 · zylinder v2 · kugel v2 angemeldet, mit Maß-Abbildung (Maße am Objekt) und Befehl", () => {
  assert.equal(erzeugerDef("quader")?.version, 1);
  assert.equal(erzeugerDef("zylinder")?.version, 2);
  assert.equal(erzeugerDef("kugel")?.version, 2);
  assert.deepEqual(QUADER.masse, { x: { param: "breite", faktor: 1 }, y: { param: "tiefe", faktor: 1 }, z: { param: "hoehe", faktor: 1 } });
  assert.deepEqual([ZYLINDER.masse?.x, ZYLINDER.masse?.y], [{ param: "radius", faktor: 0.5 }, { param: "radius", faktor: 0.5 }]);
  assert.deepEqual(KUGEL.masse?.z, { param: "radius", faktor: 0.5 });
  assert.deepEqual([QUADER.befehl, ZYLINDER.befehl, KUGEL.befehl], ["koerper.quader", "koerper.zylinder", "koerper.kugel"]);
  // Rahmen: Boden, Höhe positiv → Einheitsdrehung; negativ → um x gedreht (y und z umgekehrt)
  const boden = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  assert.deepEqual(grundRahmen(boden, [1, 2, 3], 5), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1]);
  assert.deepEqual(grundRahmen(boden, [1, 2, 3], -5), [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 1, 2, 3, 1]);
});

let quaderId = "";
await test("1. bezug=mitte, @0,0,0, „40 20“, „10“ → Hülle (−20, −10, 0)–(20, 10, 10), V 8 000, Erzeuger quader, Rahmen am Ursprung", async () => {
  await neu();
  const r = await befehl("koerper.quader", ["bezug=mitte", "@0,0,0", "40 20", "10"]);
  assert.equal(r.neu.length, 1);
  quaderId = r.neu[0];
  const g = await geo(quaderId);
  nahe(g.volumen, 8000);
  naheVec(g.min, [-20, -10, 0]);
  naheVec(g.max, [20, 10, 10]);
  const o = objekt(quaderId);
  assert.deepEqual([o.erzeuger?.art, o.erzeuger?.version, o.erzeuger?.parameter], ["quader", 1, { breite: 40, tiefe: 20, hoehe: 10 }]);
  // Bezugsrollen der sechs Flächen (Ebenen und Merkmale folgen ihnen beim Neurechnen)
  assert.deepEqual(o.erzeuger?.bezugsFlaechen?.map((b) => b.rolle).sort(), ["oben", "unten", "wand-hinten", "wand-links", "wand-rechts", "wand-vorne"]);
  assert.deepEqual(o.platzierung, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.ok(bearbeitbar(o).ok);
  assert.equal(meldung.peek(), null, "keine Warnung auf dem Boden");
});

await test("2. Breite 60 (erzeuger.setzen = Umschalt+E ohne Dialog) → V 12 000, die Mitte bleibt; Umschalt+E im Dialog: Höhe 15", async () => {
  await rufen("erzeuger.setzen", { id: quaderId, parameter: { breite: 60 } });
  let g = await geo(quaderId);
  nahe(g.volumen, 12000);
  naheVec(g.min, [-30, -10, 0]);
  naheVec(g.max, [30, 10, 10]);
  // wie Umschalt+E: erzeuger.bearbeiten mit dem Quader gewählt, „Höhe“ setzen, Enter
  const lauf = starten("erzeuger.bearbeiten", { parameter: { id: quaderId } });
  let f = await naechsteAnforderung(undefined, 5000);
  assert.ok(f?.felder.some((x) => x.id === "hoehe"));
  antworten({ art: "feld", feld: "hoehe", wert: 15 });
  f = await naechsteAnforderung(f, 5000);
  antworten({ art: "fertig" });
  assert.equal((await lauf).status, "fertig");
  g = await geo(quaderId);
  nahe(g.volumen, 60 * 20 * 15);
  naheVec(g.max, [30, 10, 15]);
  assert.deepEqual(objekt(quaderId).erzeuger?.parameter, { breite: 60, tiefe: 20, hoehe: 15 });
});

await test("3. Zylinder r 5 h 10 auf der Oberseite eines Quaders (Punkt z = 10, ohne Tag) → Achse +Z ab z = 10; Radius 7 → V = 490π", async () => {
  await neu();
  await befehl("koerper.quader", ["@-20,-20,0", "40 40", "10"]);
  meldung.value = null;
  const r = await befehl("koerper.zylinder", ["@0,0,10", "5", "10"]);
  assert.equal(meldung.peek(), null, "auf der Fläche: keine Warnung");
  const id = r.neu[0];
  const o = objekt(id);
  assert.deepEqual([o.erzeuger?.art, o.erzeuger?.version, o.erzeuger?.parameter], ["zylinder", 2, { radius: 5, hoehe: 10 }]);
  assert.deepEqual(o.erzeuger?.bezugsFlaechen?.map((b) => b.rolle).sort(), ["mantel", "oben", "unten"]);
  assert.deepEqual(o.platzierung, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 10, 1]); // Rahmen der Oberseite, +Z
  let g = await geo(id);
  nahe(g.volumen, 250 * Math.PI, 1e-6);
  naheVec(g.min, [-5, -5, 10]);
  naheVec(g.max, [5, 5, 20]);
  await rufen("erzeuger.setzen", { id, parameter: { radius: 7 } });
  g = await geo(id);
  nahe(g.volumen, 490 * Math.PI, 1e-6);
  naheVec(g.min, [-7, -7, 10]);
});

await test("4. Leere Szene: @0,0,4, „40 20“, „10“ → Z 4 … 14, Warnung „Zeichenebene auf Z = 4 angehoben“ – in „Geführt“ „Zeichenfläche“", async () => {
  await neu();
  const r = await befehl("koerper.quader", ["@0,0,4", "40 20", "10"]);
  const g = await geo(r.neu[0]);
  naheVec(g.min, [0, 0, 4]);
  naheVec(g.max, [40, 20, 14]);
  assert.deepEqual(meldung.peek(), { text: "Zeichenebene auf Z = 4 angehoben", art: "warnung" });
  assert.equal(r.meldung?.text, "Zeichenebene auf Z = 4 angehoben"); // per Fern als info (Fern-Protokoll 2 stuft „warnung“ ab)
  // Unter dem Boden: abgesenkt
  const u = await befehl("koerper.quader", ["@50,0,-3", "10 10", "3"]);
  naheVec((await geo(u.neu[0])).min, [50, 0, -3]);
  assert.equal(meldung.peek()?.text, "Zeichenebene auf Z = −3 abgesenkt");
  // „Geführt“ sagt „Zeichenfläche“ (Entscheidung zur Alltagssprache: die Werkstatt behält ihr Wort)
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  try {
    anordnungSetzen("gefuehrt");
    await befehl("koerper.quader", ["@80,0,4", "10 10", "3"]);
    assert.equal(meldung.peek()?.text, "Zeichenfläche auf Z = 4 angehoben");
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("5. Platte 100×100×4 (Oberseite z = 4), gleicher Aufruf → auf der Fläche (Z 4 … 14), ohne Warnung", async () => {
  await neu();
  await befehl("koerper.quader", ["@-50,-50,0", "100 100", "4"]);
  meldung.value = null;
  const r = await befehl("koerper.quader", ["@0,0,4", "40 20", "10"]);
  const g = await geo(r.neu[0]);
  naheVec(g.min, [0, 0, 4]);
  naheVec(g.max, [40, 20, 14]);
  assert.equal(meldung.peek(), null);
});

await test("5b. Startpunkt auf einer Ecke (Oberseite, Wand und Vorderseite gehen durch ihn) → die Oberseite gewinnt (Normale wie die Zeichenebene)", async () => {
  await neu();
  await befehl("koerper.quader", ["@0,0,0", "60 40", "20"]);
  meldung.value = null;
  const r = await befehl("koerper.quader", ["@0,0,20", "60 40", "5"]);
  const g = await geo(r.neu[0]);
  naheVec(g.min, [0, 0, 20]);
  naheVec(g.max, [60, 40, 25]);
  assert.equal(meldung.peek(), null);
});

await test("6. Rechteck mit Mitte @10,10,0, „20 10“ → Ecken (0, 5) … (20, 15); Bezug per Klick-Gegenecke symmetrisch", async () => {
  await neu();
  const r = await befehl("kurven.rechteck", ["bezug=mitte", "@10,10,0", "20 10"]);
  const g = await geo(r.neu[0]);
  naheVec(g.min, [0, 5, 0]);
  naheVec(g.max, [20, 15, 0]);
  assert.equal(r.regionen?.length, 1);
  // Gegenecke als Punkt: (15, 12) → Spiegelpunkt (5, 8) – in einer neuen Szene (sonst ginge es in dieselbe
  // Skizze, die dann als „geändert“ zählt)
  await neu();
  const p = await befehl("kurven.rechteck", ["bezug=mitte", "@10,10,0", "@15,12,0"]);
  const h = await geo(p.neu[0]);
  naheVec(h.min, [5, 8, 0]);
  naheVec(h.max, [15, 12, 0]);
});

// Doppelklick auf den Boden: die zweite Ecke an derselben Stelle (oder auf der Linie durch die erste) gibt kein Rechteck –
// sie zählt nicht, ein Satz sagt es, der Befehl fragt weiter nach der Gegenecke. Quader und Rechteck gleich. Nur der
// Quader kündigt die Höhe als nächste Frage an („40 20 15“ in einem Feld).
await test("Gegenecke an derselben Stelle (Doppelklick) bzw. auf der Linie: ein Satz, der Befehl fragt weiter – Quader und Rechteck; nur der Quader kündigt die Höhe an", async () => {
  const klick = (p: Vec3) => ({ art: "punkt" as const, punkt: { p } });
  for (const id of ["koerper.quader", "kurven.rechteck"]) {
    await neu();
    meldung.value = null;
    const lauf = starten(id);
    let f = (await naechsteAnforderung())!;
    antworten(klick([0, 0, 0]));
    f = (await naechsteAnforderung(f))!;
    const hinweis = f.hinweis;
    assert.deepEqual(folgeFelder(f), id === "koerper.quader" ? ["Höhe"] : [], `${id}: angekündigte Felder`);
    antworten(klick([0, 0, 0]));
    f = (await naechsteAnforderung(f))!;
    assert.equal(aktiv.value?.id, id, `${id}: der Befehl läuft weiter`);
    assert.equal(f.abgelehnt?.grund, GEGENECKE_DIESELBE);
    assert.equal(f.hinweis, hinweis, "weiter die Gegenecke");
    assert.equal(meldung.value, null, "keine Fehlermeldung");
    antworten(klick([10, 0, 0]));
    f = (await naechsteAnforderung(f))!;
    assert.equal(f.abgelehnt?.grund, GEGENECKE_AUF_LINIE);
    antworten(klick([40, 20, 0]));
    if (id === "koerper.quader") {
      f = (await naechsteAnforderung(f))!;
      assert.equal(f.felder[0]?.name, "Höhe");
      antworten({ art: "werte", werte: [15] });
    }
    const r = await lauf;
    assert.equal(r.status, "fertig", `${id}: ${JSON.stringify(r)}`);
    const o = [...zustand.peek().szene.objekte.values()].find((x) => x.art !== "ebene")!;
    const g = await geo(o.id);
    naheVec(g.min, [0, 0, 0]);
    naheVec(g.max, [40, 20, id === "koerper.quader" ? 15 : 0]);
  }
  assert.equal(anforderung.value, null);
});

// Mehrere Maße in einem Zug („5 20“): Der Zylinder kündigt die Höhe nach dem Radius an und nimmt sie mit; wo nach der
// Zahl nichts mehr kommt (Kreis, Kugel, Rechteck), sagt die Leiste in einem Satz, was hineingehört.
await test("Zahlen in einem Zug: Zylinder „5 20“ → Radius und Höhe; Kreis, Kugel und Rechteck weisen Überzähliges mit einem Satz ab", async () => {
  const klick = (p: Vec3) => ({ art: "punkt" as const, punkt: { p } });
  const felderVon = async (id: string, ersterKlick: Vec3) => {
    await neu();
    const lauf = starten(id);
    let f = (await naechsteAnforderung())!;
    antworten(klick(ersterKlick));
    f = (await naechsteAnforderung(f))!;
    return { lauf, f };
  };
  // Zylinder: Radius, dann die Höhe als angekündigte nächste Frage
  {
    const { lauf, f } = await felderVon("koerper.zylinder", [0, 0, 0]);
    assert.deepEqual(leistenZahlen(f).map((x) => x.name), ["Radius"]);
    assert.deepEqual(folgeFelder(f), ["Höhe"]);
    assert.deepEqual(zahlenVerteilen(["5 20"], { danach: folgeFelder(f).length }), { ok: true, texte: ["5"], rest: ["20"] });
    antworten({ art: "werte", werte: [5] });
    const g = (await naechsteAnforderung(f))!;
    assert.equal(g.felder[0]?.name, "Höhe", "die nächste Frage hat genau das angekündigte Feld");
    antworten({ art: "werte", werte: [20] });
    assert.equal((await lauf).status, "fertig");
    const o = [...zustand.peek().szene.objekte.values()].find((x) => x.art === "koerper")!;
    naheVec((await geo(o.id)).max, [5, 5, 20]);
  }
  // ohne Folgefrage: Überzähliges wird abgewiesen, der Satz nennt das einzige Feld
  for (const [id, klickPunkt, feld, satz] of [
    ["koerper.kugel", [0, 0, 0], "Radius", "Zu viele Zahlen – hier gehört nur Radius hinein"],
    ["kurven.kreis", [0, 0, 0], "Radius", "Zu viele Zahlen – hier gehört nur Radius hinein"],
    ["kurven.rechteck", [0, 0, 0], "Breite", "Zu viele Zahlen – hier gehören nur Breite und Tiefe hinein"],
  ] as const) {
    const { lauf, f } = await felderVon(id, [...klickPunkt]);
    const namen = leistenZahlen(f).map((x) => x.name);
    assert.equal(namen[0], feld, `${id}: erstes Feld`);
    assert.deepEqual(folgeFelder(f), [], `${id}: nichts angekündigt`);
    const v = zahlenVerteilen(["5 20 7", ""].slice(0, namen.length), { danach: 0 });
    assert.equal(v.ok, false, `${id}: „5 20 7“ passt nicht`);
    if (!v.ok) assert.equal(eingabeSatz(v, namen, folgeFelder(f)), satz);
    assert.equal(zahlenVerteilen(["5 20"].concat(namen.length > 1 ? [""] : []), { danach: 0 }).ok, namen.length > 1, `${id}: „5 20“ ${namen.length > 1 ? "füllt beide Felder" : "passt nicht"}`);
    antworten({ art: "werte", werte: namen.length > 1 ? [40, 20] : [5] });
    assert.equal((await lauf).status, "fertig", id);
  }
  assert.equal(anforderung.value, null);
});

await test("Quader mit Mitte und negativer Höhe → Hülle nach unten, Höhe positiv gespeichert, Rahmen gedreht", async () => {
  await neu();
  const r = await befehl("koerper.quader", ["bezug=mitte", "@0,0,0", "10 6", "-4"]);
  const o = objekt(r.neu[0]);
  assert.deepEqual(o.erzeuger?.parameter, { breite: 10, tiefe: 6, hoehe: 4 });
  const g = await geo(r.neu[0]);
  naheVec(g.min, [-5, -3, -4]);
  naheVec(g.max, [5, 3, 0]);
  // Breite ändern bleibt symmetrisch und nach unten
  await rufen("erzeuger.setzen", { id: r.neu[0], parameter: { breite: 20 } });
  const h = await geo(r.neu[0]);
  naheVec(h.min, [-10, -3, -4]);
  naheVec(h.max, [10, 3, 0]);
});

await test("Kugel: Erzeuger kugel v2 (Radius) – Mittelpunkt daneben hebt die Ebene; Radius 15 → V = 4 500π", async () => {
  await neu();
  const r = await befehl("koerper.kugel", ["@0,0,10", "10"]);
  const id = r.neu[0];
  const e = objekt(id).erzeuger!;
  assert.deepEqual([e.art, e.version, e.parameter], ["kugel", 2, { radius: 10 }]);
  assert.deepEqual(e.bezugsFlaechen?.map((b) => b.rolle), ["kugel"]);
  naheVec((await geo(id)).min, [-10, -10, 0]);
  await rufen("erzeuger.setzen", { id, parameter: { radius: 15 } });
  nahe((await geo(id)).volumen, 4500 * Math.PI, 1e-5);
});

await test("Skript-Hilfe: koerper.quader und kurven.rechteck nennen „bezug=mitte“ und die Beispiele 1, 4, 6 mit erwartet", () => {
  const q = SKRIPTE["koerper.quader"];
  assert.ok(q.ablauf[0].includes("bezug=mitte"));
  assert.ok(q.beispiele.some((b) => b.antworten.join("|") === "bezug=mitte|@0,0,0|40 20|10" && b.erwartet?.volumen === 8000));
  assert.ok(q.beispiele.some((b) => b.antworten.join("|") === "@0,0,4|40 20|10" && b.erwartet?.meldung === "Zeichenebene auf Z = 4 angehoben"));
  assert.ok(SKRIPTE["kurven.rechteck"].beispiele.some((b) => b.antworten.join("|") === "bezug=mitte|@10,10,0|20 10" && JSON.stringify(b.erwartet?.min) === "[0,5,0]"));
});

console.log(`\nAlle ${n} Grundkörper-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
