// Lesen, Messen, Bilder (docs/fernsteuerung.md#lesen-messen-bilder): messen (Ø, Mitte–Mitte, Wand, Abstand, Kollision,
// Überlappung, Winkel), Abfragen nach Topologie (konvex/konkav, angrenzend, Loch, Rolle, Länge, Fläche, Achse,
// naechsteZu, nicht/oder, sortieren), objekt.info (Nachbarflächen, Knick, Rollen, Netzkörper, ids, Schema) und pruefe
// mit messen im Stapel. Node mit WASM-Kern bzw. nativ und echtem Verteiler (wie fern-stapel-test) – alle Sollwerte
// analytisch (Quader, Zylinder, Tetraeder).
//   node scripts/fern-messen-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { regionenStarten } from "../src/app/regionen.ts";
import { k, kernSetzen, stand, uebernehmen, verlaufEintraege, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenMessenAnmelden } from "../src/fern/methoden-messen.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import { type Ergebnis, KNICK_GRAD, type Methode, type MessenBild, type StapelErgebnis } from "../src/fern/protokoll.ts";
import { selbstueberschneidungen, topologieRechnen } from "../src/fern/topologie.ts";
import { bildOptionenAufloesen, gelenkDrehung, schnittEbene } from "../src/fern/bildoptionen.ts";
import { weltHuelle } from "../src/fern/methoden-objekt.ts";
import { linealTeilung } from "../src/app/ansicht/lineal.ts";
import { ausfuehren, type FernKontext, fehlerBild } from "../src/fern/verteiler.ts";
import { KernFehler, type KernV2, type Matrix4 } from "../src/kern2/protokoll.ts";
import { mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden, EINS, invers, richtungAnwenden } from "../src/werkzeuge/mathe.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
// Ein Schalter lässt den Kern-Boolean scheitern (Fehler beim Überlappen gehen an den Client)
const rohKern = await kernLaden();
let booleanScheitert = false;
const anfragen = new Map<string, number>(); // Kern-Anfragen je Art (Kosten von messen mit „innen = 0“)
kernSetzen({
  anfrage: (art, d, o) => {
    anfragen.set(art, (anfragen.get(art) ?? 0) + 1);
    return art === "boolean" && booleanScheitert ? Promise.reject(new KernFehler({ code: "geometrie_fehlgeschlagen", text: "simuliert" })) : rohKern.anfrage(art, d, o);
  },
} as KernV2);
katalogAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
(await import("../src/werkzeuge/bohrung.ts")).bohrungAnmelden();
(await import("../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
(await import("../src/erzeuger/scharnier/befehl.ts")).scharnierAnmelden();
regionenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
methodenStapelAnmelden();
methodenMessenAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (a: number | undefined, b: number, tol = 1e-6, text = "") => assert.ok(a !== undefined && Math.abs(a - b) <= tol, `${text} ist ${a}, soll ${b} ± ${tol}`);
const naheVec = (a: readonly number[] | undefined, b: readonly number[], tol = 1e-6, text = "") => assert.ok(a && a.length === b.length && a.every((x, i) => Math.abs(x - b[i]!) <= tol), `${text} ist ${JSON.stringify(a)}, soll ${JSON.stringify(b)}`);

const kontext = (): FernKontext => ({ methode: "test", signal: new AbortController().signal, client: { id: 1, name: "formwerk-mcp/claude-code", cwd: null }, zeitlimitMs: 0 });
async function rufen<M extends Methode>(m: M, p: Record<string, unknown> = {}): Promise<Ergebnis<M>> {
  return (await ausfuehren(m, p, kontext())) as Ergebnis<M>;
}
async function fehler(m: string, p: Record<string, unknown>, kuerzel: string) {
  try {
    const r = await ausfuehren(m, p, kontext());
    assert.fail(`${m}: Fehler ${kuerzel} erwartet, kam ${JSON.stringify(r).slice(0, 300)}`);
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e;
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, kuerzel, `${m}: erwartet ${kuerzel}, kam ${f.kuerzel}: ${f.text}`);
    return { text: f.text, daten: (f.daten ?? {}) as Record<string, any> };
  }
}
const messen = (p: Record<string, unknown>) => rufen("messen", p) as Promise<MessenBild>;
const stapel = (p: Record<string, unknown>) => rufen("stapel.ausfuehren", p) as Promise<StapelErgebnis>;
const neueSzene = async () => {
  await rufen("projekt.neu", { verwerfen: true });
  assert.equal(zustand.peek().szene.objekte.size, 0);
};
const quader = (ecke: string, masse: string, hoehe: string, als?: string) => ({ befehl: "koerper.quader", antworten: [ecke, masse, hoehe], ...(als && { als }) });
const zylinder = (mitte: string, r: string, h: string, als?: string) => ({ befehl: "koerper.zylinder", antworten: [mitte, r, h], ...(als && { als }) });
const teile = (p: Record<string, unknown>) => rufen("teile.suchen", { detail: "voll", ...p }) as Promise<Ergebnis<"teile.suchen">>;

// Platte 80 × 60 × 10 (Mitte im Ursprung) mit Durchgangsbohrung Ø 20 in der Mitte – ein Körper
async function platteMitLoch(): Promise<string> {
  const r = await stapel({ schritte: [quader("@-40,-30,0", "80 60", "10", "$p"), zylinder("@0,0,0", "10", "12", "$z"), { befehl: "koerper.abziehen", auswahl: { objekte: ["$p", "$z"] } }], name: "Platte" });
  const id = r.aliase.$p!;
  assert.ok(zustand.peek().szene.objekte.has(id));
  return id;
}

// ══ Topologie (rein): Würfel aus einem Netz von Hand ═════════════════════════════════════════════════════════

await test("Topologie rein: Knick-Vorzeichen an einer konvexen und einer konkaven Kante (L-Profil), Naht = eine Fläche zweimal", async () => {
  // Zwei Flächen, die sich an der Kante x = 0, z = 0 (längs y) treffen: oben (z = 0, Normale +z) für x ∈ [0, 1] und
  // eine zweite Fläche – einmal nach unten weg (Außenkante: Normale −x… bei x = 0), einmal nach oben (Innenkante)
  const netz = (unten: boolean) => {
    // Fläche 1: Quadrat oben, x 0…1, y 0…1, z 0, Normale +z
    // Fläche 2: Wand bei x = 0, y 0…1, z 0…∓1; Außenkante: Wand nach unten, Normale −x; Innenkante: Wand nach oben, Normale +x
    const z2 = unten ? -1 : 1;
    const nx = unten ? -1 : 1;
    const positionen = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, /* Wand */ 0, 0, 0, 0, 1, 0, 0, 1, z2, 0, 0, z2]);
    const normalen = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, nx, 0, 0, nx, 0, 0, nx, 0, 0, nx, 0, 0]);
    const indizes = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    return { positionen, normalen, indizes, flaechen: [{ tag: 1, start: 0, anzahl: 6 }, { tag: 2, start: 6, anzahl: 6 }], kanten: [{ tag: 9, punkte: new Float32Array([0, 0, 0, 0, 1, 0]) }], fangpunkte: [], toleranz: 0.01 };
  };
  const info = { flaechen: [], kanten: [] };
  const aussen = topologieRechnen(netz(true), info).kanten.get(9)!;
  assert.deepEqual([...aussen.flaechen].sort(), [1, 2]);
  nahe(aussen.knick!, 90, 1e-4, "konvex");
  const innen = topologieRechnen(netz(false), info).kanten.get(9)!;
  nahe(innen.knick!, -90, 1e-4, "konkav");
  assert.ok(KNICK_GRAD === 10);
  // Tetraeder (geschlossen, ohne Überschneidung) und zwei sich durchdringende Dreiecke
  assert.equal(selbstueberschneidungen([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]), 0);
  assert.equal(selbstueberschneidungen([0, 0, 0, 2, 0, 0, 0, 2, 0, /* zweites */ 0.5, 0.5, -1, 0.5, 0.5, 1, 1.5, 0.5, 0], [0, 1, 2, 3, 4, 5]), 1);
});

// ══ Topologie am Kern ════════════════════════════════════════════════════════════════════════════════════════

await test("Quader: 12 konvexe Kanten, keine konkave; angrenzend an die oberste Fläche → 4 Kanten; Nachbarflächen der Kanten", async () => {
  await neueSzene();
  const id = (await stapel({ schritte: [quader("@0,0,0", "40 20", "10", "$q")] })).aliase.$q!;
  assert.equal((await teile({ objekt: id, art: "kante", filter: { kante: "konvex" } })).anzahl, 12);
  assert.equal((await teile({ objekt: id, art: "kante", filter: { kante: "konkav" } })).anzahl, 0);
  const oben = await teile({ objekt: id, art: "kante", filter: { angrenzend: { objekt: id, art: "flaeche", filter: { extrem: "oben" } } } });
  assert.equal(oben.anzahl, 4);
  for (const t of oben.treffer) nahe(t.mitte[2], 10, 1e-9, "Kante oben z");
  // Flächen an diesen Kanten: die oberste und die vier Seiten
  assert.equal((await teile({ objekt: id, art: "flaeche", filter: { angrenzend: { objekt: id, art: "kante", tags: oben.tags } } })).anzahl, 5);
  // Flächen neben der obersten: die vier Seiten (ohne sie selbst)
  assert.equal((await teile({ objekt: id, art: "flaeche", filter: { angrenzend: { objekt: id, art: "flaeche", filter: { extrem: "oben" } } } })).anzahl, 4);
  // objekt.info: jede Kante mit zwei Flächen und Knick +90°
  const info = await rufen("objekt.info", { id, kanten: true, flaechen: true });
  assert.equal(info.geometrie!.kanten!.length, 12);
  for (const e of info.geometrie!.kanten!) {
    assert.equal(e.flaechen?.length, 2, `Kante ${e.tag}: zwei Flächen`);
    nahe(e.knick, 90, 1e-3, `Knick ${e.tag}`);
  }
  assert.ok(info.geometrie!.flaechen!.every((f) => !f.loch));
  // kurz: Knick in Grad gerundet, Flächen je Kante
  const kurz = (await rufen("objekt.info", { id, kanten: { max: 2 }, detail: "kurz" })) as unknown as { kanten: { flaechen: number[]; knick: number }[]; mehr: true };
  assert.equal(kurz.kanten.length, 2);
  assert.equal(kurz.kanten[0]!.knick, 90);
});

await test("Quader mit Tasche: 8 konkave Kanten (4 am Boden, 4 in den Ecken), die übrigen 16 konvex; nicht/oder; sortieren", async () => {
  await neueSzene();
  // 40 × 40 × 10, Tasche 20 × 20 × 5 von oben in der Mitte
  // (ein Startpunkt mit z ≠ 0 lag früher auf der Zeichenebene – darum erst bauen, dann um 5 nach oben schieben)
  const r = await stapel({ schritte: [quader("@-20,-20,0", "40 40", "10", "$b"), quader("@-10,-10,0", "20 20", "10", "$t"), { befehl: "transform.verschieben", auswahl: { objekte: ["$t"] }, antworten: ["0 0 5"] }, { befehl: "koerper.abziehen", auswahl: { objekte: ["$b", "$t"] } }] });
  const id = r.aliase.$b!;
  const konkav = await teile({ objekt: id, art: "kante", filter: { kante: "konkav" } });
  assert.equal(konkav.anzahl, 8);
  assert.equal(konkav.treffer.filter((t) => Math.abs(t.mitte[2] - 5) < 1e-9).length, 4, "Boden der Tasche");
  assert.equal(konkav.treffer.filter((t) => Math.abs(t.mitte[2] - 7.5) < 1e-9).length, 4, "senkrechte Ecken");
  assert.equal((await teile({ objekt: id, art: "kante", filter: { kante: "konvex" } })).anzahl, 16);
  // nicht: konkav ohne die senkrechten (richtung z) → 4; oder: konkav oder z 10 (Rand oben 4 + außen oben 4) → 16
  assert.equal((await teile({ objekt: id, art: "kante", filter: { kante: "konkav", nicht: { richtung: [0, 0, 1] } } })).anzahl, 4);
  assert.equal((await teile({ objekt: id, art: "kante", filter: { oder: [{ kante: "konkav" }, { z: 10 }] } })).anzahl, 16);
  // sortieren z: unten zuerst; laenge: längste zuerst (40)
  const z = await teile({ objekt: id, art: "kante", filter: { sortieren: "z" } });
  assert.ok(z.treffer.every((t, i) => i === 0 || t.mitte[2] >= z.treffer[i - 1]!.mitte[2]));
  nahe((await teile({ objekt: id, art: "kante", filter: { sortieren: "laenge" }, max: 1 })).treffer[0]!.laenge, 40);
  // Fläche: der Taschenboden hat 400 mm², laenge 20 trifft die 8 Taschenkanten oben und unten (4 + 4 waagrecht)
  assert.equal((await teile({ objekt: id, art: "flaeche", filter: { flaeche: 400, normale: [0, 0, 1] } })).anzahl, 1);
  assert.equal((await teile({ objekt: id, art: "kante", filter: { laenge: 20, richtung: [1, 0, 0] } })).anzahl, 4);
});

await test("Platte mit Bohrung: loch findet nur die Bohrung und ihre zwei Kreiskanten; Ø 20, Mitte–Mitte 40, Wand 30 bzw. 20, Achse", async () => {
  await neueSzene();
  const id = await platteMitLoch();
  const loch = await teile({ objekt: id, art: "flaeche", filter: { loch: true } });
  assert.equal(loch.anzahl, 1);
  assert.equal(loch.treffer[0]!.typ, "zylinder");
  assert.equal((await teile({ objekt: id, art: "flaeche", filter: { loch: false } })).anzahl, 6, "6 ebene Seiten");
  const kanten = await teile({ objekt: id, art: "kante", filter: { loch: true } });
  assert.equal(kanten.anzahl, 2);
  assert.ok(kanten.treffer.every((t) => t.typ === "kreis" && Math.abs(t.radius! - 10) < 1e-6));
  // achse: Zylinder mit Achse z
  assert.equal((await teile({ objekt: id, art: "flaeche", filter: { achse: [0, 0, -1] } })).anzahl, 1);
  // Ø der Bohrung
  const d = await messen({ a: { objekt: id, art: "flaeche", filter: { loch: true }, anzahl: 1 } });
  assert.equal(d.a.was, "flaeche");
  nahe(d.a.durchmesser, 20, 1e-6, "Ø");
  naheVec(d.a.achse!.richtung.map(Math.abs), [0, 0, 1], 1e-9);
  // Mitte–Mitte: Achse der Bohrung zur rechten Außenfläche (x = 40)
  const rechts = { objekt: id, art: "flaeche", filter: { normale: [1, 0, 0] }, anzahl: 1 };
  const m = await messen({ a: { objekt: id, art: "flaeche", filter: { loch: true } }, b: rechts });
  nahe(m.mitte?.abstand, 40, 1e-6, "Mitte–Mitte");
  nahe(m.abstand?.min, 30, 1e-6, "kürzester Abstand Bohrung–Rand");
  // die Achse (z) liegt parallel zur Ebene x = 40: Winkel Gerade–Ebene 0°
  nahe(m.winkel, 0, 1e-6, "Winkel Achse–Ebene");
  assert.equal(m.parallel, true);
  // Wand vom Bohrungsrand nach außen: in x 30, in y 20 – exakt (ebene Gegenfläche)
  const wx = await messen({ a: { objekt: id, punkt: [10, 0, 5] }, art: "wand" });
  nahe(wx.wand!.wand, 30, 1e-6, "Wand x");
  assert.equal(wx.wand!.exakt, true);
  naheVec(wx.wand!.nach, [40, 0, 5], 1e-6);
  const gegen = (await teile({ objekt: id, art: "flaeche", filter: { normale: [1, 0, 0] } })).tags[0];
  assert.equal(wx.wand!.gegen, gegen);
  nahe((await messen({ a: { objekt: id, punkt: [0, 10, 5] }, art: "wand" })).wand!.wand, 20, 1e-6, "Wand y");
  // Wand von der Deckfläche: 10 (Platte)
  nahe((await messen({ a: { objekt: id, art: "flaeche", filter: { extrem: "oben" } }, art: "wand" })).wand!.wand, 10, 1e-6, "Wand z");
  // Punkt neben dem Körper → params; Punkt allein auf dem Körper → die Fläche dort
  await fehler("messen", { a: { objekt: id, punkt: [10, 0, 50] }, art: "wand" }, "params");
  const p = await messen({ a: { objekt: id, punkt: [40, 0, 5] } });
  assert.equal(p.a.was, "flaeche");
  assert.equal(p.a.tag, gegen);
});

await test("Zwei Quader: Abstand 4 ohne Kollision; überlappend: Kollision und Überlappung exakt 500 mm³; Winkel 90° und parallel", async () => {
  await neueSzene();
  const r = await stapel({ schritte: [quader("@0,0,0", "10 10", "10", "$a"), quader("@14,0,0", "10 10", "10", "$b"), quader("@5,0,0", "10 10", "10", "$c")] });
  const [a, b, c] = [r.aliase.$a!, r.aliase.$b!, r.aliase.$c!];
  const ab = await messen({ a: { objekt: a }, b: { objekt: b } });
  nahe(ab.abstand!.min, 4, 1e-6, "Abstand");
  naheVec(ab.abstand!.delta.map(Math.abs), [4, 0, 0], 1e-6);
  assert.equal(ab.kollision, false);
  assert.equal(ab.ueberlappung, undefined);
  const ac = await messen({ a: { objekt: a }, b: { objekt: c }, art: "ueberlappung" });
  assert.equal(ac.kollision, true);
  nahe(ac.ueberlappung!.volumen, 500, 1e-6, "Überlappung");
  naheVec(ac.ueberlappung!.min, [5, 0, 0], 1e-6);
  naheVec(ac.ueberlappung!.max, [10, 10, 10], 1e-6);
  // ohne Überlappung: 0; berühren sich die Körper nur (Fläche an Fläche): ebenfalls 0, Kollision
  nahe((await messen({ a: { objekt: a }, b: { objekt: b }, art: "ueberlappung" })).ueberlappung!.volumen, 0);
  const d10 = (await stapel({ schritte: [quader("@10,20,0", "10 10", "10", "$d")] })).aliase.$d!;
  const ber = await messen({ a: { objekt: (await stapel({ schritte: [quader("@0,20,0", "10 10", "10", "$e")] })).aliase.$e! }, b: { objekt: d10 }, art: "ueberlappung" });
  assert.equal(ber.kollision, true);
  nahe(ber.ueberlappung!.volumen, 0);
  // scheitert der Kern-Boolean, ist das kein „0 mm³“, sondern ein Fehler
  booleanScheitert = true;
  try {
    assert.equal((await fehler("messen", { a: { objekt: a }, b: { objekt: c }, art: "ueberlappung" }, "kern_fehler")).daten.kernCode, "geometrie_fehlgeschlagen");
  } finally {
    booleanScheitert = false;
  }
  // Winkel: oben ⟂ rechts; oben ∥ unten (Normalen 180°)
  const oben = { objekt: a, art: "flaeche", filter: { extrem: "oben" }, anzahl: 1 };
  nahe((await messen({ a: oben, b: { objekt: a, art: "flaeche", filter: { normale: [1, 0, 0] } }, art: "winkel" })).winkel, 90, 1e-9);
  const ou = await messen({ a: oben, b: { objekt: a, art: "flaeche", filter: { extrem: "unten" } } });
  nahe(ou.winkel, 180, 1e-9);
  assert.equal(ou.parallel, true);
  nahe(ou.abstand!.min, 10, 1e-6);
  // ein Körper allein: Volumen, Fläche, Hülle, Schwerpunkt
  const e = await messen({ a: { objekt: a } });
  nahe(e.a.volumen, 1000, 1e-6);
  nahe(e.a.flaeche, 600, 1e-6);
  naheVec(e.a.schwerpunkt, [5, 5, 5], 1e-6);
  // Punkt–Punkt und Punkt–Körper
  nahe((await messen({ a: { punkt: [0, 0, 0] }, b: { punkt: [3, 4, 0] } })).abstand!.min, 5);
  nahe((await messen({ a: { punkt: [0, 0, 20] }, b: { objekt: a } })).abstand!.min, 10, 1e-6);
  // Kante: Länge; zwei Treffer sind für messen einer zu viel
  nahe((await messen({ a: { objekt: a, art: "kante", filter: { naechsteZu: [10, 0, 5] } } })).a.laenge, 10, 1e-9, "Kantenlänge");
  assert.equal((await fehler("messen", { a: { objekt: a, art: "kante", filter: { richtung: [0, 0, 1], extrem: "rechts" } } }, "nicht_gefunden")).daten.treffer, 2);
});

await test("innen = 0 auch nach Push/Pull: der Kern erkennt „innen“ auch im Compound (seit 1.2), messen sagt 0, Kollision, Überlappung", async () => {
  await neueSzene();
  // Platte 20 × 20 × 10 ab dem Ursprung, Oberseite +2 (Push/Pull) → Welt [0, 20]² × [0, 12]; Würfel 2 mm frei darin
  const r = await stapel({ schritte: [quader("@0,0,0", "20 20", "10", "$q"), { befehl: "bearbeiten.versatz", auswahl: { teile: [{ objekt: "$q", art: "flaeche", filter: { extrem: "oben" } }] }, antworten: ["2"] }, quader("@9,9,0", "2 2", "2", "$k"), { befehl: "transform.verschieben", auswahl: { objekte: ["$k"] }, antworten: ["0 0 5"] }] });
  const q = zustand.peek().szene.objekte.get(r.aliase.$q!) as Extract<SzObjekt, { art: "koerper" }>;
  const iq = await messen({ a: { objekt: q.id } });
  nahe(iq.a.volumen, 20 * 20 * 12, 1e-6, "Dicke 12");
  naheVec(iq.a.max, [20, 20, 12], 1e-6);
  // Hintergrund (beide Kerne): flaechenVersetzen liefert einen Compound – oberste Form im brep-text „Co“, nicht „So“ –, und
  // BRepExtrema_DistShapeShape erkennt „innen“ nur an einem Solid (roh 6 mm bis zur nächsten Deckfläche). Seit 1.2 prüft
  // der Kern die Solids des Compounds selbst: Abstand 0, innen
  const brep = new TextDecoder().decode((await k().anfrage("schreiben", { handle: q.handle, format: "brep-text" })).daten);
  const arten = brep.slice(brep.indexOf("TShapes")).split("\n").map((z) => z.trim()).filter((z) => /^(Ve|Ed|Wi|Fa|Sh|So|Co)$/.test(z));
  assert.equal(arten.at(-1), "Co", "Push/Pull-Ergebnis ist ein Compound");
  const lokal = anwenden(invers(q.platzierung as Matrix4), [10, 10, 6]);
  const roh = await k().anfrage("messen", { a: { punkt: lokal }, b: { handle: q.handle } });
  nahe(roh.abstand, 0, 1e-9, "Kern roh");
  assert.equal(roh.innen, true, "Kern meldet innen");
  // messen (Welt): Punkt innen → 0, außen unverändert; der Würfel darin kollidiert, Überlappung = sein Volumen
  const innen = await messen({ a: { punkt: [10, 10, 6] }, b: { objekt: q.id } });
  nahe(innen.abstand!.min, 0, 1e-9, "Punkt innen");
  naheVec(innen.abstand!.von, [10, 10, 6], 1e-9);
  nahe((await messen({ a: { punkt: [3, 4, 0.5] }, b: { objekt: q.id } })).abstand!.min, 0, 1e-9, "Punkt innen nahe am Boden");
  nahe((await messen({ a: { punkt: [10, 10, 15] }, b: { objekt: q.id } })).abstand!.min, 3, 1e-6, "Punkt außen");
  const kq = await messen({ a: { objekt: r.aliase.$k! }, b: { objekt: q.id }, art: "ueberlappung" });
  naheVec(kq.a.min, [9, 9, 5], 1e-6, "Würfel");
  nahe(kq.abstand!.min, 0, 1e-9, "Würfel innen");
  assert.equal(kq.kollision, true, "innen liegender Körper kollidiert");
  nahe(kq.ueberlappung!.volumen, 8, 1e-6, "Überlappung = Volumen des Würfels");
  // die andere Reihenfolge ebenso
  nahe((await messen({ a: { objekt: q.id }, b: { objekt: r.aliase.$k! } })).abstand!.min, 0, 1e-9, "Reihenfolge");
  // Fläche und Kante des Würfels innen ebenso 0 (vorher 6 bzw. 4 – nur Punkte und Körper waren umgangen); eine
  // Fläche außen misst weiter zum Rand
  const wk = zustand.peek().szene.objekte.get(r.aliase.$k!) as Extract<SzObjekt, { art: "koerper" }>;
  const iw = await k().anfrage("info", { handle: wk.handle });
  const deckel = iw.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.5)!;
  for (const a of [{ objekt: wk.id, art: "flaeche", tag: deckel.tag }, { objekt: wk.id, art: "kante", tag: iw.kanten[0]!.tag }]) {
    nahe((await messen({ a, b: { objekt: q.id } })).abstand!.min, 0, 1e-9, `${a.art} innen`);
    nahe((await messen({ a: { objekt: q.id }, b: a })).abstand!.min, 0, 1e-9, `${a.art} innen, andere Reihenfolge`);
  }
  // Kosten (1.2): innen entscheidet der Kern in der einen messen-Anfrage – kein Boolean, keine Kern-Info mehr
  for (const [was, p] of [["Körper", { a: { objekt: r.aliase.$k! }, b: { objekt: q.id } }], ["Punkt", { a: { punkt: [10, 10, 6] }, b: { objekt: q.id } }]] as const) {
    await messen(p); // Infos der Objekte liegen danach im Zwischenspeicher wie in der App
    anfragen.clear();
    nahe((await messen(p)).abstand!.min, 0, 1e-9, was);
    assert.equal(anfragen.get("messen") ?? 0, 1, `${was}: ${JSON.stringify(Object.fromEntries(anfragen))}`);
    assert.equal(anfragen.get("boolean") ?? 0, 0, `${was}: ${JSON.stringify(Object.fromEntries(anfragen))}`);
    assert.equal(anfragen.get("info") ?? 0, 0, `${was}: ${JSON.stringify(Object.fromEntries(anfragen))}`);
  }
  // ein Punkt außerhalb der Platte: ebenso
  anfragen.clear();
  nahe((await messen({ a: { punkt: [30, 10, 6] }, b: { objekt: q.id } })).abstand!.min, 10, 1e-6, "Punkt neben der Platte");
  assert.equal(anfragen.get("boolean") ?? 0, 0, "außerhalb der Hülle: kein Boolean");
});

await test("Messen an einem verschobenen Körper rechnet in Welt-mm (Kopie eingebacken, danach frei); kurz rundet", async () => {
  await neueSzene();
  const r = await stapel({ schritte: [quader("@0,0,0", "10 10", "10", "$a"), quader("@20,0,0", "10 10", "10", "$b"), { befehl: "transform.verschieben", auswahl: { objekte: ["$b"] }, antworten: ["5 0 0"] }] });
  const vorher = (await k().anfrage("status", {})).handles;
  const m = await messen({ a: { objekt: r.aliase.$a! }, b: { objekt: r.aliase.$b! } });
  nahe(m.abstand!.min, 15, 1e-6, "Abstand nach Verschieben");
  const kurz = (await rufen("messen", { a: { objekt: r.aliase.$a! }, b: { punkt: [10.12345678, 5, 5] }, detail: "kurz" })) as unknown as { abstand: { min: number } };
  assert.equal(kurz.abstand.min, 0.123);
  // die Kopien sind wieder frei (höchstens das, was das Aufräumen ohnehin übernimmt)
  assert.ok((await k().anfrage("status", {})).handles <= vorher + 1);
});

await test("Rollen: Gehäuse-Bezugsflächen in objekt.info und als Abfrage; {objekt, rolle} als Teil; unbekannte Rolle nennt die vorhandenen", async () => {
  await neueSzene();
  const r = await stapel({ schritte: [{ erzeuger: { art: "gehaeuse", parameter: { breite: 60, tiefe: 40, hoehe: 30 }, als: "$g" } }] });
  const boden = r.aliase.$g!;
  const info = (await rufen("objekt.info", { id: boden, detail: "kurz" })) as unknown as { rollen?: string[] };
  assert.ok(info.rollen?.includes("boden-aussen"), JSON.stringify(info.rollen));
  const f = await teile({ objekt: boden, art: "flaeche", filter: { rolle: "boden-aussen" } });
  assert.equal(f.anzahl, 1);
  nahe(f.treffer[0]!.normale![2], -1, 1e-9, "Boden zeigt nach unten");
  // als Teil im Messen: Wand des Bodens = Bodendicke (> 0)
  const w = await messen({ a: { objekt: boden, rolle: "boden-aussen" }, art: "wand" });
  assert.ok(w.wand!.wand > 0.5 && w.wand!.wand < 10, `Bodendicke ${w.wand!.wand}`);
  const e = await fehler("teile.suchen", { objekt: boden, art: "flaeche", filter: { rolle: "gibtsnicht" } }, "nicht_gefunden").catch(() => null);
  // rolle in einer Abfrage ohne Treffer ist kein Fehler (leer); als Teilbezug schon
  if (e) assert.fail("Abfrage mit unbekannter Rolle ist leer, kein Fehler");
  const d = await fehler("messen", { a: { objekt: boden, rolle: "gibtsnicht" } }, "nicht_gefunden");
  assert.equal(d.daten.was, "rolle");
  assert.ok((d.daten.rollen as string[]).includes("boden-aussen"));
  // Kanten an einer Rolle
  assert.ok((await teile({ objekt: boden, art: "kante", filter: { angrenzend: { rolle: "boden-aussen" } } })).anzahl >= 4);
  // falsche Art → params
  await fehler("teile.suchen", { objekt: boden, art: "kante", filter: { rolle: "boden-aussen" } }, "params");
});

await test("naechsteZu: genau das Teil am Punkt (≤ 1 mm), sonst nicht_gefunden; im Befehl als Abfrage", async () => {
  await neueSzene();
  const id = (await stapel({ schritte: [quader("@0,0,0", "20 20", "10", "$q")] })).aliase.$q!;
  const f = await teile({ objekt: id, art: "flaeche", filter: { naechsteZu: [5, 5, 10.4] } });
  assert.equal(f.anzahl, 1);
  nahe(f.treffer[0]!.mitte[2], 10);
  const kante = await teile({ objekt: id, art: "kante", filter: { naechsteZu: [10, 0.3, 10] } });
  assert.equal(kante.anzahl, 1);
  naheVec(kante.treffer[0]!.mitte, [10, 0, 10], 1e-9);
  await fehler("teile.suchen", { objekt: id, art: "flaeche", filter: { naechsteZu: [5, 5, 13] } }, "nicht_gefunden");
  // Fase an genau dieser Kante (Abfrage im Befehl)
  const r = await rufen("befehl.ausfuehren", { id: "bearbeiten.fase", auswahl: { teile: [{ objekt: id, art: "kante", filter: { naechsteZu: [10, 0, 10] } }] }, antworten: ["1"] });
  assert.equal(r.lauf?.status, "fertig");
  const v = (await rufen("objekt.info", { id })).geometrie!.volumen;
  nahe(v, 4000 - 0.5 * 20, 1e-6, "eine Fase 1 × 1 über 20 mm");
});

await test("objekt.info: Netzkörper (dicht, Dreiecke, Volumen; offen: offeneKanten), ids mehrere, Schema des Erzeugers, Fangpunkte {art, max}", async () => {
  await neueSzene();
  // Tetraeder 0/0/0, 6/0/0, 0/6/0, 0/0/6: V = 36, um +10 x verschoben
  const tetra = { id: "nTetra", name: "Tetra", art: "netz", netz: { positionen: new Float32Array([0, 0, 0, 6, 0, 0, 0, 6, 0, 0, 0, 6]), indizes: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) }, platzierung: [...EINS.slice(0, 12), 10, 0, 0, 1], sichtbar: true, gesperrt: false, druckbar: true } as unknown as SzObjekt;
  const offen = { id: "nOffen", name: "Offen", art: "netz", netz: { positionen: new Float32Array([0, 0, 0, 6, 0, 0, 0, 6, 0, 0, 0, 6]), indizes: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2]) }, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true } as unknown as SzObjekt;
  uebernehmen("Netze", { szene: mitObjekt(mitObjekt(zustand.peek().szene, tetra), offen), auswahl: { objekte: [], teile: [] } });
  const t = (await rufen("objekt.info", { id: "nTetra", detail: "kurz" })) as unknown as Record<string, any>;
  assert.equal(t.dicht, true);
  assert.equal(t.dreiecke, 4);
  assert.equal(t.punkte, 4);
  nahe(t.volumen, 36, 0.1);
  assert.equal(t.offeneKanten, 0);
  assert.equal(t.komponenten, 1);
  naheVec(t.min, [10, 0, 0]);
  naheVec(t.max, [16, 6, 6]);
  const o = (await rufen("objekt.info", { id: "nOffen", detail: "kurz" })) as unknown as Record<string, any>;
  assert.equal(o.dicht, false);
  assert.equal(o.offeneKanten, 3);
  assert.equal(o.volumen, undefined);
  assert.ok(o.hinweise?.length);
  // voll: mit Selbstüberschneidungen
  assert.equal((await rufen("objekt.info", { id: "nTetra" })).netz?.selbstueberschneidungen, 0);
  // messen am Netzkörper: Volumen, Schwerpunkt (Tetraeder: Mittel der Ecken), Wand
  const m = await messen({ a: { objekt: "nTetra" } });
  nahe(m.a.volumen, 36, 1e-4);
  naheVec(m.a.schwerpunkt, [11.5, 1.5, 1.5], 1e-4);
  nahe((await messen({ a: { objekt: "nTetra", punkt: [11, 1, 0] }, art: "wand" })).wand!.wand, 4, 1e-4, "Wand im Tetraeder von unten (x + y + z = 6)");
  // Abstand zu Netzkörpern kann der Kern nicht: verboten mit Weg
  const r = await stapel({ schritte: [quader("@-20,0,0", "5 5", "5", "$q")] });
  assert.equal((await fehler("messen", { a: { objekt: r.aliase.$q! }, b: { objekt: "nTetra" } }, "verboten")).daten.stattdessen !== undefined, true);
  // ids: mehrere auf einmal (kurz mit einem Stand)
  const viele = (await rufen("objekt.info", { ids: ["nTetra", r.aliase.$q!], detail: "kurz" })) as unknown as { objekte: { id: string; stand?: number }[]; stand: number };
  assert.deepEqual(viele.objekte.map((x) => x.id), ["nTetra", r.aliase.$q!]);
  assert.ok(viele.objekte.every((x) => x.stand === undefined));
  assert.equal(viele.stand, stand.peek());
  await fehler("objekt.info", { id: "nTetra", ids: ["nTetra"] }, "params");
  await fehler("objekt.info", {}, "params");
  // Fangpunkte: nur Ecken, höchstens 3
  const fang = (await rufen("objekt.info", { id: r.aliase.$q!, fangpunkte: { art: ["ecke"], max: 3 }, detail: "kurz" })) as unknown as { fangpunkte: { art: string }[] };
  assert.equal(fang.fangpunkte.length, 3);
  assert.ok(fang.fangpunkte.every((f) => f.art === "Ecke"));
});

await test("objekt.info schema: Erzeuger-Parameter als JSON-Schema ohne interne", async () => {
  await neueSzene();
  const r = await stapel({ schritte: [{ erzeuger: { art: "gehaeuse", als: "$g" } }] });
  const i = (await rufen("objekt.info", { id: r.aliase.$g!, schema: true, detail: "kurz" })) as unknown as { schema: { properties: Record<string, unknown> } };
  assert.ok("breite" in i.schema.properties && "hoehe" in i.schema.properties, Object.keys(i.schema.properties).join(","));
  assert.ok(JSON.stringify(i.schema).length < 8000);
});

await test("Stapel: pruefe mit messen (Ø, Wand, Abstand) – daneben → zurückgesetzt mit ist/soll", async () => {
  await neueSzene();
  const vorher = verlaufEintraege().eintraege.length;
  const ok = await stapel({
    schritte: [
      quader("@-40,-30,0", "80 60", "10", "$p"),
      zylinder("@0,0,0", "10", "12", "$z"),
      { befehl: "koerper.abziehen", auswahl: { objekte: ["$p", "$z"] } },
      { pruefe: { messen: { a: { objekt: "$p", art: "flaeche", filter: { loch: true }, anzahl: 1 } }, durchmesser: 20 } },
      { pruefe: { messen: { a: { objekt: "$p", punkt: [10, 0, 5] }, art: "wand" }, wand: 30 } },
    ],
  });
  assert.deepEqual(ok.pruefungen.map((p) => p.ok), [true, true]);
  assert.equal(verlaufEintraege().eintraege.length, vorher + 1);
  const r = await fehler("stapel.ausfuehren", { schritte: [quader("@0,0,0", "10 10", "10", "$a"), quader("@14,0,0", "10 10", "10", "$b"), { pruefe: { messen: { a: { objekt: "$a" }, b: { objekt: "$b" } }, abstand: 5 } }] }, "stapel_fehler");
  assert.equal(r.daten.zurueckgesetzt, true);
  assert.deepEqual(r.daten.soll, { abstand: 5 });
  assert.deepEqual(r.daten.ist, { abstand: 4 });
  await fehler("stapel.ausfuehren", { schritte: [{ pruefe: { messen: { a: { punkt: [0, 0, 0] }, b: { punkt: [1, 0, 0] } } } }] }, "params");
});

await test("Stapel: Aliase auch tief in Abfragen (angrenzend, nicht) und Messzielen – Fase an den Kanten der Deckfläche von $q", async () => {
  await neueSzene();
  const r = await stapel({
    schritte: [
      quader("@0,0,0", "20 20", "10", "$q"),
      { befehl: "bearbeiten.fase", auswahl: { teile: [{ objekt: "$q", art: "kante", filter: { angrenzend: { objekt: "$q", art: "flaeche", filter: { extrem: "oben" } }, nicht: { angrenzend: { objekt: "$q", art: "flaeche", filter: { extrem: "unten" } } } }, anzahl: 4 }] }, antworten: ["1"] },
      { pruefe: { messen: { a: { objekt: "$q", art: "flaeche", filter: { angrenzend: { objekt: "$q", art: "flaeche", filter: { extrem: "unten" } }, normale: [1, 0, 0] } }, b: { objekt: "$q", art: "flaeche", filter: { normale: [-1, 0, 0] } } }, abstand: 20 } },
    ],
  });
  // vier Fasen 1 × 1 rund um die Deckfläche: Prismen je ½ · 20, an jeder der vier Ecken überlappen zwei um
  // ∫₀¹ (1 − w)² dw = 1/3 → 40 − 4/3
  const v = (await rufen("objekt.info", { id: r.aliase.$q! })).geometrie!.volumen;
  nahe(v, 4000 - 40 + 4 / 3, 1e-6, "Volumen nach vier Fasen");
});

// ══ Prüfbild-Optionen ohne three.js (das Bild selbst prüft e2e/fern-bild.spec.ts) ═════════════════════════

await test("Lineal: Schritt 1/2/5 · 10^k mm mit ≥ 56 px, Teilstriche ≥ 5 px (4 px/mm → 2 cm)", async () => {
  assert.deepEqual(linealTeilung(0.25), { schrittMm: 20, teilMm: 2, stellen: 0 }); // 4 px/mm: 2 cm, Striche je 2 mm (8 px)
  assert.deepEqual(linealTeilung(1), { schrittMm: 100, teilMm: 10, stellen: 0 }); // 1 px/mm
  assert.equal(linealTeilung(0.01).schrittMm, 1); // 100 px/mm: 1 mm, Zahlen „0,1“ cm
  assert.equal(linealTeilung(0.01).stellen, 1);
  assert.equal(linealTeilung(0.05).schrittMm, 5); // 20 px/mm → 2,8 mm nötig → 5 mm
});

await test("Prüfbild-Optionen: Schnitt als Ebene, Kacheln und raster, Namen → Ids, Hervorheben → Tags; Gelenk eines Scharniers (S2) um die Knöchelachse", async () => {
  await neueSzene();
  assert.deepEqual(schnittEbene({ achse: "z", wert: 5 }), { normale: [0, 0, 1], ursprung: [0, 0, 5] });
  assert.deepEqual(schnittEbene({ achse: "x", wert: -3, behalten: "ueber" }), { normale: [-1, -0, -0], ursprung: [-3, 0, 0] });
  // Scharnier S2 wie das Skript-Beispiel: Kiste 60 × 40 × 30, Deckel 60 × 40 × 4 obenauf, vordere Oberkante
  const r = await stapel({
    schritte: [
      quader("@0,0,0", "60 40", "30", "$kiste"),
      quader("@0,0,0", "60 40", "4", "$deckel"),
      { befehl: "transform.verschieben", auswahl: { objekte: ["$deckel"] }, antworten: ["_ _ 30"] },
      { befehl: "druck.scharnier", auswahl: { teile: [{ objekt: "$kiste", art: "kante", filter: { typ: "linie", z: 30, extrem: "vorne" } }] }, antworten: ["8 5 50 0.35", "bauart=kegel", "passung=normal", "lage=mittig", "fertig"] },
    ],
  });
  const deckel = r.aliase.$deckel!;
  const [d] = await gelenkDrehung({ satz: deckel, winkel: 90 });
  assert.equal(d!.id, deckel, "die Klappe dreht");
  // Nach dem Bauen liegt der Deckel in Druckstellung flach vor der Kiste (um 180° aufgeklappt, Achse ∥ x bei y −6,5,
  // z 17). +90° hebt ihn an: er steht senkrecht, seine jetzt obere Seite (+z) zeigt zur Kiste (+y); die Vorderkante
  // (46,5 vor der Achse) steht dann 17 + 46,5 = 63,5 hoch, die Platte (z 0…4, also 17…13 unter der Achse) liegt bei
  // y = −6,5 − 17 … −6,5 − 13
  naheVec(richtungAnwenden(d!.matrix as never, [0, 0, 1]), [0, 1, 0], 1e-9, "Normale der Oberseite");
  const h = await weltHuelle(zustand.peek().szene.objekte.get(deckel)!, d!.matrix as never);
  assert.ok(h && Math.abs(h.max[2] - 63.5) < 0.05 && h.min[1] > -23.6 && h.max[1] - h.min[1] < 22, JSON.stringify(h));
  // über die Kiste (Grundteil) geht es genauso; negativ senkt die Klappe
  const [k2] = await gelenkDrehung({ satz: r.aliase.$kiste!, winkel: -90 });
  assert.equal(k2!.id, deckel);
  naheVec(richtungAnwenden(k2!.matrix as never, [0, 0, 1]), [0, -1, 0], 1e-9);
  // Optionen: raster → vier Kacheln, Namen → Ids, hervorheben → Tags, kacheln mit Gelenk
  const kisteName = zustand.peek().szene.objekte.get(r.aliase.$kiste!)!.name;
  const o = await bildOptionenAufloesen({ ansicht: "raster", nur: [kisteName], hervorheben: [{ objekt: deckel }, { objekt: r.aliase.$kiste!, art: "flaeche", filter: { extrem: "oben" } }] }, kontext());
  assert.deepEqual(o.kacheln.map((k) => k.ansicht), ["iso", "vorne", "oben", "rechts"]);
  assert.deepEqual([o.breite, o.hoehe, o.projektion], [1024, 768, "ortho"]);
  assert.deepEqual(o.nur, [r.aliase.$kiste!]);
  assert.deepEqual(o.hervorheben!.objekte, [deckel]);
  assert.equal(o.hervorheben!.flaechen.get(r.aliase.$kiste!)?.length, 1);
  const k = await bildOptionenAufloesen({ kacheln: [{ ansicht: "iso" }, { ansicht: "iso", gelenk: { satz: deckel, winkel: 90 } }] }, kontext());
  assert.equal(k.kacheln[1]!.drehungen?.[0]?.id, deckel);
  assert.equal((await bildOptionenAufloesen({}, kontext())).projektion, "perspektive", "aktuell: wie die Ansicht im Fenster");
  await assert.rejects(bildOptionenAufloesen({ gelenk: { satz: r.aliase.$kiste!.slice(0, -1), winkel: 1 } }, kontext()));
  // ein Objekt ohne Satz → nicht_gefunden
  const q = (await stapel({ schritte: [quader("@100,0,0", "5 5", "5", "$einzeln")] })).aliase.$einzeln!;
  await assert.rejects(gelenkDrehung({ satz: q, winkel: 90 }), /keinem Paar/);
});

console.log(`\n${n} Messen-Tests grün (${kernArt})`);
process.exit(0);
