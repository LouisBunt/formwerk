// Stapel und Verlauf per Fern (docs/fernsteuerung.md#stapel-verlauf-und-rezepte): Stapel mit Rollback und
// Prüf-Schritten, Objekt ändern, Verlauf mit Quellen, Marken und Teilschritten, Verlauf im Projekt, Ereignisse und
// Warten, monotoner Fortschritt, Projekt einfügen/zuletzt/wiederherstellen, Export je Objekt und mit Netzkörpern. Node
// mit WASM-Kern und echtem Verteiler
// (wie fern-befehl-test) – die Sollwerte sind analytisch (Quader, Hüllen, Volumen).
//   node scripts/fern-stapel-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { alsZustand, projektLesen, projektSchreiben, wiederherstellung } from "../src/app/projekt.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { aufraeumenPlanen, beiSchritt, k, kannVor, kannZurueck, kernSetzen, laden, lebendeHandles, mitEntsperren, rueckgaengig, schrittName, stand, uebernehmen, verlaufEintraege, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { Abbruch, abbrechen, aktiv, meldung, starten } from "../src/befehle/rahmen.ts";
import { bearbeitbar } from "../src/erzeuger/registry.ts";
import type { BefehlKurz } from "../src/fern/ergebnisse.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { weltHuelle } from "../src/fern/methoden-objekt.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import { type Ergebnis, type Methode, type StapelErgebnis, type Vec3 } from "../src/fern/protokoll.ts";
import { ausfuehren, type FernKontext, fehlerBild } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { aendern, leereSzene, mitObjekt, ohneObjekte, type SzObjekt } from "../src/szene/szene.ts";
import { VERLAUF_DATEI, VERLAUF_GRENZEN } from "../src/szene/verlauf-datei.ts";
import { Verlauf } from "../src/szene/verlauf.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { EINS, mal, plus } from "../src/werkzeuge/mathe.ts";
import { merkmalArtAnmelden, merkmaleNachrechnen } from "../src/werkzeuge/merkmale.ts";
import type { Merkmal } from "../src/daten/schema.ts";
import { unzipSync, zipSync } from "fflate";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden();
// Haken: beim nächsten Lesen eines Shapes (projektLesen) etwas auslösen – z. B. den Abbruch mitten im Lesen
let beimLesen: (() => void) | null = null;
let kernVerzoegerung = 0; // ms je Anfrage – wie der Worker-Kern der App (Antworten kommen nicht im selben Takt)
kernSetzen({
  anfrage: (art, d, o) => {
    if (art === "lesen" && beimLesen) {
      const f = beimLesen;
      beimLesen = null;
      f();
    }
    return kernVerzoegerung ? new Promise((r) => setTimeout(r, kernVerzoegerung)).then(() => roh.anfrage(art, d, o)) : roh.anfrage(art, d, o);
  },
} as KernV2);
katalogAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
(await import("../src/werkzeuge/export.ts")).exportAnmelden();
(await import("../src/werkzeuge/bohrung.ts")).bohrungAnmelden();
(await import("../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
regionenStarten();
(await import("../src/app/ebenen.ts")).ebenenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
methodenStapelAnmelden();
(await import("../src/erzeuger/ablauf.ts")).erzeugerMethodenAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const nahe = (a: number, b: number, rel = 1e-4) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * rel);
const naheVec = (a: readonly number[], b: readonly number[], tol = 1e-3) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]!) <= tol);

// ── Aufrufe wie vom Kleber ───────────────────────────────────────────────────────────────────────────────
const CLAUDE = { id: 1, name: "formwerk-mcp/claude-code" };
const kontext = (signal = new AbortController().signal, fortschritt?: FernKontext["fortschritt"]): FernKontext => ({ methode: "test", signal, client: { ...CLAUDE, cwd: null }, zeitlimitMs: 0, ...(fortschritt && { fortschritt }) });
async function rufen<M extends Methode>(m: M, p: Record<string, unknown> = {}, kx: FernKontext = kontext()): Promise<Ergebnis<M>> {
  return (await ausfuehren(m, p, kx)) as Ergebnis<M>;
}
async function intern(m: string, p: Record<string, unknown>): Promise<Record<string, unknown>> {
  return (await ausfuehren(m, p, kontext())) as Record<string, unknown>;
}
async function fehler(m: string, p: Record<string, unknown>, kuerzel: string, kx: FernKontext = kontext()) {
  try {
    const r = await ausfuehren(m, p, kx);
    assert.fail(`${m}: Fehler ${kuerzel} erwartet, kam ${JSON.stringify(r).slice(0, 300)}`);
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e;
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, kuerzel, `${m}: erwartet ${kuerzel}, kam ${f.kuerzel}: ${f.text}`);
    return { text: f.text, daten: (f.daten ?? {}) as Record<string, any> };
  }
}
const stapel = (p: Record<string, unknown>, kx?: FernKontext) => rufen("stapel.ausfuehren", p, kx) as Promise<StapelErgebnis>;
const neueSzene = async () => {
  await rufen("projekt.neu", { verwerfen: true });
  assert.equal(zustand.peek().szene.objekte.size, 0);
};
const objekt = (id: string) => zustand.peek().szene.objekte.get(id)!;
async function geo(id: string) {
  const g = await objektGeometrie(objekt(id));
  assert.ok(g, `${id}: ohne Geometrie`);
  return g;
}
// Kern-Handles nach dem Aufräumen (es wartet auf offene Antworten) – bis die Zahl zweimal gleich ist
async function handleZahl(): Promise<number> {
  for (let i = 0; i < 500 && aktiv.peek(); i++) await schlaf(2);
  let m = -1;
  for (let i = 0; i < 40; i++) {
    aufraeumenPlanen();
    await schlaf(60);
    const x = (await k().anfrage("status", {})).handles;
    if (x === m) return x;
    m = x;
  }
  assert.fail("Handle-Zahl kommt nicht zur Ruhe");
}
// Der Nutzer ändert direkt (Outliner, Gizmo): ein Schritt ohne Befehl → Quelle nutzer
const nutzerUmbenennen = (id: string, name: string) => uebernehmen(`${name} umbenennen`, { ...zustand.peek(), szene: aendern(zustand.peek().szene, id, (o) => ({ ...o, name })) });
const quader = (ecke: string, masse: string, hoehe: string, als?: string) => ({ befehl: "koerper.quader", antworten: [ecke, masse, hoehe], ...(als && { als }) });

// ══ Verlauf: Marken (rein) ═══════════════════════════════════════════════════════════════════════════════

await test("Verlauf rein: Marke pinnt Handles über kuerzen hinweg, zurücksetzen stellt Undo und Redo exakt her, zusammenfassen mit Teilen; Auswahl verschmilzt nur bei gleicher Herkunft", async () => {
  const leer = { objekte: [], teile: [] };
  const z = (h: number, ...weitere: number[]) => ({ szene: { objekte: new Map([[`o${h}`, { id: `o${h}`, art: "koerper", handle: h } as unknown as SzObjekt], ...weitere.map((w) => [`o${w}`, { id: `o${w}`, art: "koerper", handle: w } as unknown as SzObjekt] as const)]), gruppen: [], komponenten: [], variablen: [] }, auswahl: leer });
  const v = new Verlauf(z(1), { schritte: 3 });
  v.ausfuehren("A", z(2));
  v.ausfuehren("B", z(3));
  v.rueckgaengig(); // Redo: B
  const m = v.markeSetzen({ name: "Probe" });
  for (let i = 4; i <= 9; i++) v.ausfuehren(`S${i}`, z(i));
  // Schrittgrenze 3: vorne fiel weg – aber nie hinter die Marke (ihr Anker ist A, er bleibt im Undo)
  assert.ok(v.eintraege().eintraege.some((e) => e.name === "A"), "Anker der Marke abgeschnitten");
  assert.ok(v.lebendeHandles().includes(1) && v.lebendeHandles().includes(3), "Marke pinnt Start (1) und das Redo B (3)");
  assert.equal(v.seitMarke(m)?.length, 6);
  assert.ok(v.zuruecksetzen(m));
  assert.equal(v.zustand.szene.objekte.has("o2"), true);
  assert.equal(v.naechsterVor, "B", "Redo-Liste wiederhergestellt");
  assert.deepEqual(v.eintraege().eintraege.map((e) => e.name), ["Start", "A", "B"]);
  // zusammenfassen: drei Schritte → ein Eintrag mit drei Teilschritten; Undo geht einmal zurück
  v.ausfuehren("T1", z(10));
  v.ausfuehren("T2", z(11), true);
  v.ausfuehren("T3", z(12));
  assert.ok(v.zusammenfassen(m, "Stapel", { quelle: "fern", client: "x" }));
  const e = v.eintraege();
  // Grenze 3: der Start fiel vorn weg (er lag vor dem Anker A), A selbst blieb
  assert.deepEqual(e.eintraege.map((x) => x.name), ["A", "Stapel"]);
  assert.deepEqual(e.eintraege[1]!.teil?.map((t) => t.name), ["T1", "T2", "T3"]);
  assert.equal(e.eintraege[1]!.quelle, "fern");
  assert.ok(v.lebendeHandles().includes(10) && v.lebendeHandles().includes(11), "Teilschritte bleiben lebendig");
  v.rueckgaengig();
  assert.equal(v.zustand.szene.objekte.has("o2"), true);
  v.markeLoesen(m);
  assert.equal(v.marke(m.id), undefined);
  // Auswahl-Schritte verschmelzen nur bei gleicher Herkunft: wählt die Fernsteuerung nach dem Nutzer, bleibt seiner
  // stehen
  const w = new Verlauf(z(1));
  w.ausfuehren("A", z(2));
  w.ausfuehren("Auswahl", z(2), true, { quelle: "nutzer" });
  w.ausfuehren("Auswahl", z(2), true, { quelle: "nutzer" });
  w.ausfuehren("Auswahl", z(2), true, { quelle: "fern", client: "x" });
  w.ausfuehren("Auswahl", z(2), true, { quelle: "fern", client: "y" });
  w.ausfuehren("Auswahl", z(2), true, { quelle: "fern", client: "y" });
  assert.deepEqual(w.eintraege().eintraege.map((e) => `${e.name}/${e.quelle ?? "-"}/${e.client ?? "-"}`), ["Start/-/-", "A/-/-", "Auswahl/nutzer/-", "Auswahl/fern/x", "Auswahl/fern/y"]);
});

// ══ Stapel ═══════════════════════════════════════════════════════════════════════════════════════════════

await test("Stapel: 3 Quader, Vereinen, Abziehen, pruefe → EIN Verlaufsschritt; Undo per Identität wie vorher; Teilschritte lesbar", async () => {
  await neueSzene();
  const vorher = zustand.peek();
  const s0 = verlaufEintraege().eintraege.length;
  const r = await stapel({
    name: "Winkelblock",
    schritte: [
      quader("@0,0,0", "30 20", "10", "$basis"),
      quader("@25,0,0", "10 20", "10", "$anbau"),
      { befehl: "koerper.vereinen", auswahl: { objekte: ["$basis", "$anbau"] } },
      quader("@10,5,0", "5 5", "10", "$loch"),
      { befehl: "koerper.abziehen", auswahl: { objekte: ["$basis", "$loch"] } },
      // 30·20·10 + 10·20·10 − 5·20·10 (Überlappung) − 5·5·10 (Loch) = 6750
      { pruefe: { objekt: "$basis", min: [0, 0, 0], max: [35, 20, 10], volumen: 6750, gueltig: true } },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.zusammengefasst, true);
  assert.equal(r.neu.length, 1, "nur der Block bleibt neu (Anbau und Loch sind verbraucht)");
  assert.deepEqual(r.entfernt, []);
  assert.equal(r.aliase.$basis, r.neu[0]);
  assert.deepEqual(r.pruefungen, [{ index: 5, ok: true }]);
  assert.ok(nahe((await geo(r.neu[0]!)).volumen, 6750));
  const e = verlaufEintraege();
  assert.equal(e.eintraege.length, s0 + 1, "ein Verlaufsschritt");
  const letzter = e.eintraege.at(-1)!;
  assert.equal(letzter.name, "Winkelblock");
  assert.equal(letzter.quelle, "fern");
  assert.equal(letzter.client, CLAUDE.name);
  assert.ok((letzter.teil?.length ?? 0) >= 5, `Teilschritte: ${letzter.teil?.map((t) => t.name).join(", ")}`);
  const l = await rufen("verlauf.liste", {});
  assert.equal(l.schritte[0]!.name, "Winkelblock");
  assert.equal(l.schritte[0]!.teile, letzter.teil!.length);
  assert.ok(rueckgaengig());
  assert.equal(zustand.peek(), vorher, "Undo: Zustand per Identität wie vor dem Stapel");
  assert.ok(wiederholen());
});

await test("Stapel: Schritt 4 trifft 0 Kanten → stapel_fehler, zurückgesetzt, Handles wie vorher, Redo-Liste wiederhergestellt", async () => {
  await neueSzene();
  await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] });
  await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@20,0,0", "10 10", "10"] });
  assert.ok(rueckgaengig()); // Redo: der zweite Quader
  const vorher = zustand.peek();
  const vor = schrittName.peek().vor;
  const h0 = await handleZahl();
  const d = await fehler("stapel.ausfuehren", {
    schritte: [quader("@0,20,0", "10 10", "10", "$a"), quader("@5,20,0", "10 10", "10", "$b"), { befehl: "koerper.vereinen", auswahl: { objekte: ["$a", "$b"] } }, { befehl: "bearbeiten.rundung", auswahl: { teile: [{ objekt: "$a", art: "kante", filter: { z: 99 } }] }, antworten: ["1"] }],
  }, "stapel_fehler");
  assert.equal(d.daten.index, 3);
  assert.equal(d.daten.befehl, "bearbeiten.rundung");
  assert.equal(d.daten.kuerzel, "nicht_gefunden");
  assert.equal(d.daten.zurueckgesetzt, true);
  assert.equal(d.daten.angewendet, 0);
  assert.equal(d.daten.nichtGelaufen, 0);
  assert.match(d.text, /^Schritt 4 \(bearbeiten\.rundung\): .*alles zurückgesetzt/);
  assert.equal(zustand.peek(), vorher, "Zustand per Identität");
  assert.equal(kannVor.peek(), true);
  assert.equal(schrittName.peek().vor, vor, "Redo-Liste wiederhergestellt");
  assert.equal(await handleZahl(), h0, "Kern-Handles wie vorher (Zwischenstände aufgeräumt)");
  assert.ok(wiederholen(), "Redo geht noch");
});

await test("Stapel bei vollem Verlauf (200 Schritte): die Marke bleibt erreichbar, Aufräumen lässt ihre Handles stehen", async () => {
  await neueSzene();
  const a = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] })).neu[0]!;
  const b = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@20,0,0", "5 5", "5"] })).neu[0]!;
  const handleA = (objekt(a) as { handle: number }).handle;
  // A löschen – sein Handle lebt nur noch im Undo; dann den Verlauf mit 198 Umbenennungen voll machen
  uebernehmen("A löschen", { ...zustand.peek(), szene: ohneObjekte(zustand.peek().szene, [a]) });
  for (let i = 0; i < 198; i++) nutzerUmbenennen(b, `B${i}`);
  assert.equal(verlaufEintraege().aktuell, 200, "Undo voll (200)");
  const vorher = zustand.peek();
  // Mitten im Stapel räumt der Kern auf (wie nach jedem Befehl) – die Schritte schieben „A anlegen“ aus dem Undo
  // (ausdrücklich gleich nach dem dritten Quader – sonst fiele das Aufräumen zufällig zwischen zwei Befehle oder nicht)
  let aufgeraeumt = 0;
  let quaderZahl = 0;
  const aus = beiSchritt((e) => {
    if (e.name !== "Quader" || ++quaderZahl !== 3) return;
    assert.ok(!verlaufEintraege().eintraege.some((x) => x.zustand.szene.objekte.has(a)), "„A anlegen“ ist aus dem Undo geschoben");
    void k().anfrage("aufraeumen", { lebend: lebendeHandles() }).then(() => aufgeraeumt++);
  });
  let d;
  try {
    d = await fehler("stapel.ausfuehren", { schritte: [quader("@0,30,0", "5 5", "5"), quader("@10,30,0", "5 5", "5"), quader("@20,30,0", "5 5", "5"), { pruefe: { volumen: 1 } }] }, "stapel_fehler");
  } finally {
    aus();
  }
  assert.ok(aufgeraeumt >= 1, "der Kern hat während des Stapels aufgeräumt");
  assert.equal(d.daten.zurueckgesetzt, true);
  assert.equal(d.daten.kuerzel, "pruefe");
  assert.equal(zustand.peek(), vorher);
  await handleZahl();
  assert.equal(verlaufEintraege().aktuell, 200, "der ganze Verlauf ist zurück");
  for (let i = 0; i < 199; i++) assert.ok(rueckgaengig());
  assert.ok(zustand.peek().szene.objekte.has(a), "A ist im Undo erreichbar");
  const info = await k().anfrage("info", { handle: handleA });
  assert.ok(nahe(info.volumen, 1000), "sein Handle lebt (nicht aufgeräumt)");
});

await test("pruefe mit falscher Hülle → zurückgesetzt, Ist/Soll im Fehler; pruefen: true → kein Verlaufsschritt", async () => {
  await neueSzene();
  const vorher = zustand.peek();
  const s0 = verlaufEintraege().eintraege.length;
  const d = await fehler("stapel.ausfuehren", { schritte: [quader("@0,0,0", "20 10", "5"), { pruefe: { min: [0, 0, 0], max: [20, 10, 6] } }] }, "stapel_fehler");
  assert.equal(d.daten.index, 1);
  assert.equal(d.daten.zurueckgesetzt, true);
  assert.deepEqual(d.daten.soll, { max: [20, 10, 6], min: [0, 0, 0] });
  assert.deepEqual((d.daten.ist as { max: Vec3 }).max, [20, 10, 5]);
  assert.match(d.text, /max ist 20; 10; 5, soll 20; 10; 6/);
  assert.equal(zustand.peek(), vorher);
  // Probelauf: gerechnet und berichtet (Hülle, Volumen), danach wie vorher – ohne Verlaufsschritt
  const r = (await stapel({ pruefen: true, ausgabe: "kurz", schritte: [quader("@0,0,0", "20 10", "5"), { pruefe: { volumen: 1000 } }] })) as unknown as BefehlKurz;
  assert.equal(r.probelauf, true);
  const neu = r.neu[0] as { min: Vec3; max: Vec3; volumen: number };
  assert.deepEqual([neu.min, neu.max, neu.volumen], [[0, 0, 0], [20, 10, 5], 1000]);
  assert.ok(r.warnungen?.some((w) => /Probelauf – zurückgesetzt/.test(w)));
  assert.equal(zustand.peek(), vorher, "Probelauf: Zustand wie vorher");
  assert.equal(verlaufEintraege().eintraege.length, s0, "Probelauf: kein Verlaufsschritt");
  // Probelauf auch am Befehl
  const b = await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "3"], pruefen: true, ausgabe: "kurz" }) as unknown as BefehlKurz;
  assert.equal(b.probelauf, true);
  assert.equal((b.neu[0] as { volumen: number }).volumen, 300);
  assert.equal(zustand.peek(), vorher, "Probelauf am Befehl: wie vorher");
});

await test("Probelauf: bricht der Nutzer mit Esc ab, wird nicht zurückgesetzt (zurueckgesetzt: false, grund); ohne ihn geht auch die Auswahl zurück", async () => {
  await neueSzene();
  const a = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] })).neu[0]!;
  await rufen("auswahl.setzen", { modus: "leeren" });
  const l0 = verlaufEintraege().eintraege.length;
  const anfrage = roh.anfrage;
  roh.anfrage = function (this: KernV2, art, daten, optionen) {
    const p = anfrage.call(this, art, daten, optionen);
    if (art === "primitiv") queueMicrotask(() => abbrechen("nutzer")); // der Nutzer drückt Esc, während der Quader entsteht
    return p;
  } as KernV2["anfrage"];
  let d;
  try {
    d = await fehler("befehl.ausfuehren", { id: "koerper.quader", auswahl: { objekte: [a] }, antworten: ["@20,0,0", "5 5", "5"], pruefen: true }, "abgebrochen");
  } finally {
    roh.anfrage = anfrage;
  }
  assert.deepEqual([d.daten.durch, d.daten.zurueckgesetzt, d.daten.grund], ["nutzer", false, "Der Nutzer hat übernommen (abgebrochen)"]);
  assert.match(d.text, /Probelauf nicht zurückgesetzt: Der Nutzer hat übernommen/);
  assert.deepEqual(zustand.peek().auswahl.objekte, [a], "der Auswahl-Schritt vor dem Befehl bleibt stehen");
  assert.equal(verlaufEintraege().eintraege.length, l0 + 1);
  assert.equal(zustand.peek().szene.objekte.size, 1, "der Quader kam nicht");
  // ohne den Nutzer: der Probelauf nimmt auch seine Auswahl zurück – kein Verlaufsschritt
  await rufen("auswahl.setzen", { modus: "leeren" });
  const l1 = verlaufEintraege().eintraege.length;
  const r = (await rufen("befehl.ausfuehren", { id: "koerper.quader", auswahl: { objekte: [a] }, antworten: ["@20,0,0", "5 5", "5"], pruefen: true })) as Ergebnis<"befehl.ausfuehren"> & { probelauf?: true };
  assert.equal(r.probelauf, true);
  assert.equal(r.neu.length, 1, "berichtet, was entstanden wäre");
  assert.deepEqual([verlaufEintraege().eintraege.length, zustand.peek().auswahl.objekte.length, zustand.peek().szene.objekte.size], [l1, 0, 1]);
});

await test("Nutzer-Schritt mitten im Stapel → kein Rollback über ihn; angewendet stimmt; nichts zusammengefasst", async () => {
  await neueSzene();
  const r0 = await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] });
  const x = r0.neu[0]!;
  // Der Nutzer benennt um, während der zweite Quader im Kern entsteht (Quader = Kurve + hochziehen)
  const anfrage = roh.anfrage;
  let primitive = 0;
  roh.anfrage = function (this: KernV2, art, daten, optionen) {
    const p = anfrage.call(this, art, daten, optionen);
    if (art === "primitiv" && ++primitive === 2) nutzerUmbenennen(x, "Nutzer-Klotz");
    return p;
  } as KernV2["anfrage"];
  let d;
  try {
    d = await fehler("stapel.ausfuehren", { schritte: [quader("@20,0,0", "5 5", "5"), quader("@30,0,0", "5 5", "5"), { pruefe: { volumen: 1 } }] }, "stapel_fehler");
  } finally {
    roh.anfrage = anfrage;
  }
  assert.equal(d.daten.zurueckgesetzt, false);
  assert.match(String(d.daten.grund), /Der Nutzer hat übernommen \(Nutzer-Klotz umbenennen\)/);
  assert.equal(d.daten.angewendet, 2);
  assert.equal(d.daten.nichtGelaufen, 0);
  assert.equal(objekt(x).name, "Nutzer-Klotz", "der Schritt des Nutzers bleibt");
  assert.equal(zustand.peek().szene.objekte.size, 3, "die angewendeten Schritte bleiben");
  const namen = verlaufEintraege().eintraege.map((e) => `${e.name}:${e.quelle ?? "-"}`);
  assert.ok(namen.includes("Nutzer-Klotz umbenennen:nutzer"), namen.join(", "));
  // Erfolg mit dem Nutzer dazwischen: einzeln, mit Warnung
  primitive = 0;
  roh.anfrage = function (this: KernV2, art, daten, optionen) {
    const p = anfrage.call(this, art, daten, optionen);
    if (art === "primitiv" && ++primitive === 1) nutzerUmbenennen(x, "Wieder Nutzer");
    return p;
  } as KernV2["anfrage"];
  let r: StapelErgebnis;
  try {
    r = await stapel({ schritte: [quader("@40,0,0", "5 5", "5"), quader("@50,0,0", "5 5", "5")] });
  } finally {
    roh.anfrage = anfrage;
  }
  assert.equal(r.zusammengefasst, false);
  assert.ok(r.warnungen.some((w) => /Der Nutzer hat zwischendurch gearbeitet/.test(w)));
});

await test("Erzeuger im Stapel: anlegen mit Parametern, $geh.deckel, setzen mit Alias; skaliert → Erzeuger gesperrt", async () => {
  await neueSzene();
  const r = await stapel({ schritte: [{ erzeuger: { art: "gehaeuse", parameter: { breite: 60, tiefe: 40, hoehe: 25 }, als: "$geh" } }] });
  assert.equal(r.neu.length, 2, "Boden und Deckel");
  assert.ok(r.aliase.$geh && r.aliase["$geh.deckel"] && r.aliase["$geh.boden"], JSON.stringify(r.aliase));
  const boden = r.aliase["$geh.boden"]!;
  const b0 = await geo(boden);
  const r2 = await stapel({ aliase: r.aliase, schritte: [{ setzen: { id: "$geh.boden", parameter: { breite: 70 } } }] });
  assert.deepEqual(r2.geaendert.sort(), [...r.neu].sort(), "beide Teile neu gerechnet");
  const b1 = await geo(boden);
  assert.ok(nahe(b1.max[0] - b1.min[0], b0.max[0] - b0.min[0] + 10, 1e-6), "Breite +10");
  assert.ok(bearbeitbar(objekt(boden)).ok);
  const o = await rufen("objekt.aendern", { ids: ["$geh.boden"].map((x) => r.aliase[x]!), platzierung: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] });
  assert.ok(o.warnungen.some((w) => /skaliert/.test(w)), o.warnungen.join("; "));
  assert.equal(bearbeitbar(objekt(boden)).ok, false, "skaliert: Erzeuger gesperrt");
  await fehler("erzeuger.setzen", { id: boden, parameter: { breite: 80 } }, "verboten");
});

// ══ objekt.aendern ═══════════════════════════════════════════════════════════════════════════════════════

await test("objekt.aendern: Name, sichtbar, Farbe, neue Gruppe, ausrichten – je ein Schritt mit Quelle fern; Gesperrtes nur mit gesperrt: false", async () => {
  await neueSzene();
  const a = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@10,10,5", "20 10", "4"] })).neu[0]!;
  const b = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@-30,0,0", "10 10", "10"] })).neu[0]!;
  const len = () => verlaufEintraege().eintraege.length;
  let l0 = len();
  const r1 = await rufen("objekt.aendern", { ids: [a], name: "Platte" });
  assert.equal(r1.name, "Umbenennen: Platte");
  assert.equal(objekt(a).name, "Platte");
  assert.equal(len(), ++l0);
  assert.equal((await rufen("objekt.aendern", { ids: ["Platte"], sichtbar: false })).name, "Platte ausblenden");
  assert.equal(objekt(a).sichtbar, false);
  assert.equal(len(), ++l0);
  await rufen("objekt.aendern", { ids: [a], farbe: "#ff8800" });
  assert.equal(objekt(a).farbe, "#ff8800");
  await rufen("objekt.aendern", { ids: [a], farbe: null });
  assert.equal(objekt(a).farbe, undefined);
  l0 += 2;
  const g = await rufen("objekt.aendern", { ids: [a, b], gruppe: "Halter" });
  assert.equal(g.name, "Gruppe „Halter“: 2 Objekte");
  const gruppe = zustand.peek().szene.gruppen.find((x) => x.name === "Halter")!;
  assert.ok(gruppe && objekt(a).gruppe === gruppe.id && objekt(b).gruppe === gruppe.id, "neue Gruppe angelegt und zugeordnet");
  assert.equal(len(), ++l0);
  // Ausrichten: z min auf die Grundebene, x/y mittig zum Ursprung – je Objekt einzeln
  const aus = await rufen("objekt.aendern", { ids: [a, b], ausrichten: { z: "min", x: "mitte", y: "mitte" } });
  assert.equal(aus.name, "Ausrichten (z min, x/y mitte)");
  assert.equal(len(), ++l0);
  const ga = await geo(a);
  assert.ok(naheVec(ga.min, [-10, -5, 0]) && naheVec(ga.max, [10, 5, 4]), `${ga.min} ${ga.max}`);
  const gb = await geo(b);
  assert.ok(naheVec(gb.min, [-5, -5, 0]) && naheVec(gb.max, [5, 5, 10]));
  // ausrichten an einem Objekt: B oben bündig mit A (max z) – an der Hülle von A
  await rufen("objekt.aendern", { ids: [b], ausrichten: { z: "max", an: a } });
  assert.ok(nahe((await geo(b)).max[2], 4));
  // Gesperrt (1.0): Fern sperrt, ändert Gesperrtes nicht und entsperrt nicht – das kann nur der Nutzer (Schloss im
  // Szenenbaum)
  await rufen("objekt.aendern", { ids: [a], gesperrt: true });
  assert.equal(objekt(a).gesperrt, true);
  await fehler("objekt.aendern", { ids: [a], name: "X" }, "verboten");
  await fehler("objekt.aendern", { ids: [a], name: "X", gesperrt: false }, "verboten");
  await fehler("objekt.aendern", { ids: [a], gesperrt: false }, "verboten");
  await fehler("objekt.aendern", { ids: [a], ausrichten: { z: "min" } }, "verboten");
  await rufen("objekt.aendern", { ids: [a], gesperrt: true }); // nochmal sperren geht (nichts zu tun)
  assert.equal(objekt(a).gesperrt, true);
  // Der Nutzer entsperrt (wie das Schloss: mitEntsperren), dann geht die Änderung
  mitEntsperren(() => uebernehmen("A entsperren", { ...zustand.peek(), szene: mitObjekt(zustand.peek().szene, { ...objekt(a), gesperrt: false } as SzObjekt) }));
  await rufen("objekt.aendern", { ids: [a], name: "X" });
  assert.equal(objekt(a).name, "X");
  assert.equal(objekt(a).gesperrt, false);
  const e = verlaufEintraege().eintraege.at(-1)!;
  assert.deepEqual([e.quelle, e.client], ["fern", CLAUDE.name]);
  // kurz: Objekte mit Hülle und Volumen
  const k1 = (await rufen("objekt.aendern", { ids: [a], name: "Y", ausgabe: "kurz" })) as unknown as BefehlKurz;
  assert.equal(k1.schritt, "Umbenennen: Y");
  assert.equal((k1.geaendert[0] as { volumen: number }).volumen, 800);
  // Params: name nur bei einer Id, nichts zu ändern
  await fehler("objekt.aendern", { ids: [a, b], name: "Z" }, "params");
  await fehler("objekt.aendern", { ids: [a] }, "params");
});

// Merkmal-Art „testloch“ (wie scripts/merkmale-test.ts): Sackloch Radius r, Tiefe `tiefe` längs −achse – abgezogen
// wird π r² · tiefe
merkmalArtAnmelden({
  art: "testloch",
  werkzeuge: (m, orte) => orte.map((o) => ({ art: "zylinder", basis: plus(o.p, mal(o.achse, 0.5)), achse: mal(o.achse, -1), radius: m.parameter.r as number, hoehe: (o.tiefe ?? 1) + 0.5, rolle: "schaft" })),
});

await test("objekt.aendern ausrichten: bewegt der Nutzer das Objekt während des Rechnens → stand_veraltet, seine Lage bleibt; danach exakt ausgerichtet", async () => {
  await neueSzene();
  const a = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] })).neu[0]!;
  // 45° um z gedreht: die Hülle misst der Kern eingebacken – genau dort greift der Nutzer ein (Gizmo, ohne Befehl)
  const c = Math.SQRT1_2;
  await rufen("objekt.aendern", { ids: [a], platzierung: [c, c, 0, 0, -c, c, 0, 0, 0, 0, 1, 0, 0, 0, 5, 1] });
  const nutzerLage = [c, c, 0, 0, -c, c, 0, 0, 0, 0, 1, 0, 30, 0, 5, 1];
  const orig = roh.anfrage;
  let eingegriffen = false;
  roh.anfrage = ((art: string, daten: unknown, o: unknown) => {
    if (art === "einbacken" && !eingegriffen) {
      eingegriffen = true;
      uebernehmen("Verschieben", { ...zustand.peek(), szene: aendern(zustand.peek().szene, a, (x) => ({ ...x, platzierung: nutzerLage })) });
    }
    return (orig as (...x: unknown[]) => Promise<unknown>).call(roh, art, daten, o);
  }) as typeof roh.anfrage;
  try {
    const f = await fehler("objekt.aendern", { ids: [a], ausrichten: { z: "min", x: "mitte", y: "mitte" } }, "stand_veraltet");
    assert.match(f.text, /während des Rechnens geändert/);
  } finally {
    roh.anfrage = orig;
  }
  assert.ok(eingegriffen);
  assert.deepEqual(objekt(a).platzierung, nutzerLage, "die Lage des Nutzers bleibt");
  assert.deepEqual([verlaufEintraege().eintraege.at(-1)!.name, verlaufEintraege().eintraege.at(-1)!.quelle], ["Verschieben", "nutzer"]);
  // ohne Eingriff: Grundebene, mittig – die Hülle des gedrehten Würfels ist 10·√2 breit
  await rufen("objekt.aendern", { ids: [a], ausrichten: { z: "min", x: "mitte", y: "mitte" } });
  const h = (await weltHuelle(objekt(a)))!;
  const w = 5 * Math.SQRT2;
  assert.ok(naheVec(h.min, [-w, -w, 0]) && naheVec(h.max, [w, w, 10]), `${h.min} ${h.max}`);
});

await test("objekt.aendern merkmal: Loch versetzen und entfernen – je ein Schritt, Volumen analytisch", async () => {
  await neueSzene();
  const platte = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "40 20", "10"] })).neu[0]!;
  const o = objekt(platte) as Extract<SzObjekt, { art: "koerper" }>;
  const m: Merkmal = { id: "loch1", art: "testloch", version: 1, parameter: { r: 2 }, orte: [{ p: [-10, 0, 10], achse: [0, 0, 1], x: [1, 0, 0], tiefe: 4 }], flaechen: [] }; // lokal: der Quader sitzt um seine Mitte (Quader-Erzeuger), Welt (10, 10, 10)
  const r = await merkmaleNachrechnen(k(), { basis: o.handle, merkmale: [m] });
  uebernehmen("Loch", { ...zustand.peek(), szene: mitObjekt(zustand.peek().szene, { ...o, handle: r.handle, basisHandle: o.handle, merkmale: r.merkmale }) });
  const soll = 8000 - Math.PI * 4 * 4;
  assert.ok(nahe((await geo(platte)).volumen, soll));
  const l0 = verlaufEintraege().eintraege.length;
  // Versetzen auf die Oberseite bei x = 30 (Fläche per Abfrage): gleiches Volumen, Lochrand jetzt dort
  const v = await rufen("objekt.aendern", { ids: [platte], merkmal: { id: "loch1", ort: { art: "flaeche", filter: { extrem: "oben" }, punkt: [30, 10, 10] } } });
  assert.equal(v.name, `Merkmal versetzen: ${o.name}`);
  assert.equal(verlaufEintraege().eintraege.length, l0 + 1);
  assert.ok(nahe((await geo(platte)).volumen, soll), "Versetzen ändert das Volumen nicht");
  const kreise = (await rufen("objekt.info", { id: platte, kanten: { filter: { typ: "kreis", z: 10 } } })).geometrie!.kanten!;
  assert.deepEqual(kreise.map((x) => [x.kreis!.mitte, x.kreis!.radius]), [[[30, 10, 10], 2]], "Lochrand oben bei x = 30");
  // neben der Fläche → params; nicht eben (Lochwand) → verboten
  await fehler("objekt.aendern", { ids: [platte], merkmal: { id: "loch1", ort: { art: "flaeche", filter: { extrem: "oben" }, punkt: [30, 10, 11] } } }, "params");
  // Entfernen: volle Platte
  await rufen("objekt.aendern", { ids: [platte], merkmal: { id: "loch1", entfernen: true } });
  assert.ok(nahe((await geo(platte)).volumen, 8000));
  assert.ok(rueckgaengig());
  assert.ok(nahe((await geo(platte)).volumen, soll), "Undo bringt das Loch zurück");
  await fehler("objekt.aendern", { ids: [platte], merkmal: { id: "gibtsnicht", entfernen: true } }, "nicht_gefunden");
});

// ══ Verlauf ══════════════════════════════════════════════════════════════════════════════════════════════

await test("verlauf.liste mit Quellen und Seiten; Marke + zuruecksetzen; über einen Nutzer-Schritt → verboten; bis Stand/Marke", async () => {
  await neueSzene();
  const a = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] })).neu[0]!;
  const name0 = objekt(a).name;
  nutzerUmbenennen(a, "Vom Nutzer");
  const l = await rufen("verlauf.liste", { max: 2 });
  assert.deepEqual(l.schritte.map((s) => [s.name, s.quelle]), [["Vom Nutzer umbenennen", "nutzer"], ["Quader", "fern"]]);
  assert.equal(l.schritte[1]!.client, CLAUDE.name);
  assert.deepEqual(l.schritte[1]!.objekte, [a]);
  assert.equal(l.mehr, true);
  assert.equal(l.weiter?.ab, 2);
  assert.equal((await rufen("verlauf.liste", { ab: 2 })).schritte.at(-1)!.index, 0);
  // Marke, zwei Fern-Schritte, zurück zur Marke: Zustand und Redo wie bei der Marke
  const m = await rufen("verlauf.marke", { name: "vorher" });
  const vorher = zustand.peek();
  await rufen("objekt.aendern", { ids: [a], name: "Fern 1" });
  await rufen("objekt.aendern", { ids: [a], name: "Fern 2" });
  const z = await rufen("verlauf.zuruecksetzen", { marke: m.marke });
  assert.equal(z.zurueckgesetzt, true);
  assert.equal(zustand.peek(), vorher);
  // Über einen Schritt des Nutzers hinweg: verboten mit seinen Schritten – auchNutzer geht
  await rufen("objekt.aendern", { ids: [a], name: "Fern 3" });
  nutzerUmbenennen(a, "Nutzer 2");
  const d = await fehler("verlauf.zuruecksetzen", { marke: m.marke }, "verboten");
  assert.deepEqual(d.daten.schritte, ["Nutzer 2 umbenennen"]);
  await rufen("verlauf.zuruecksetzen", { marke: m.marke, auchNutzer: true });
  assert.equal(zustand.peek(), vorher);
  await fehler("verlauf.zuruecksetzen", { marke: "m-gibtsnicht" }, "nicht_gefunden");
  // bis: Stand eines Eintrags bzw. eine Marke
  const quaderStand = verlaufEintraege().eintraege.find((e) => e.name === "Quader")!.stand!;
  await rufen("objekt.aendern", { ids: [a], name: "N1" });
  await rufen("objekt.aendern", { ids: [a], name: "N2" });
  const u = await rufen("verlauf.rueckgaengig", { bis: quaderStand });
  assert.equal(u.ausgefuehrt, 3, "N2, N1, die Umbenennung des Nutzers zurück");
  assert.equal(objekt(a).name, name0);
  const w = await rufen("verlauf.wiederholen", { bis: verlaufEintraege().eintraege.at(-1)!.stand! });
  assert.equal(w.ausgefuehrt, 3);
  const m2 = await rufen("verlauf.marke", {});
  await rufen("objekt.aendern", { ids: [a], name: "N3" });
  assert.equal((await rufen("verlauf.rueckgaengig", { bis: m2.marke })).ausgefuehrt, 1);
  await fehler("verlauf.rueckgaengig", { schritte: 1, bis: 3 }, "params");
});

await test("Verlauf im Projekt: speichern, öffnen, Undo bringt Zwischenstände samt gelöschtem Körper; Fern-Öffnen ebenso; 64-MB-Grenze kürzt", async () => {
  assert.deepEqual([VERLAUF_GRENZEN.schritte, VERLAUF_GRENZEN.bytes], [30, 64 * 2 ** 20], "Verlauf im Projekt: 30 Schritte, 64 MB");
  await neueSzene();
  const a = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] })).neu[0]!; // 1000
  await rufen("befehl.ausfuehren", { id: "transform.verschieben", auswahl: { objekte: [a] }, antworten: ["5 _ _"] });
  const b = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@20,0,0", "10 10", "5"] })).neu[0]!; // 500
  await rufen("befehl.ausfuehren", { id: "bearbeiten.loeschen", auswahl: { objekte: [b] } });
  const name0 = objekt(a).name;
  nutzerUmbenennen(a, "Erster");
  const namen = verlaufEintraege().eintraege.map((e) => e.name);
  const gesamt = async () => {
    let v = 0;
    for (const o of zustand.peek().szene.objekte.values()) if (o.art === "koerper") v += (await objektGeometrie(o))!.volumen;
    return v;
  };
  const daten = await projektSchreiben(zustand.peek());
  const teile = unzipSync(daten);
  assert.ok(teile[VERLAUF_DATEI], "verlauf.json im 3MF");
  const datei = JSON.parse(new TextDecoder().decode(teile[VERLAUF_DATEI]!));
  assert.equal(datei.version, 1);
  assert.deepEqual(datei.schritte.map((x: { name: string }) => x.name), namen);
  assert.deepEqual([datei.schritte[datei.aktuell].name, datei.schritte[datei.aktuell].quelle], ["Erster umbenennen", "nutzer"]);
  assert.equal(datei.schritte[1].quelle, "fern");
  await neueSzene();
  laden(alsZustand(await projektLesen(daten)));
  assert.equal(objekt(a).name, "Erster");
  assert.ok(nahe(await gesamt(), 1000));
  assert.ok(rueckgaengig());
  assert.equal(objekt(a).name, name0);
  assert.ok(rueckgaengig());
  assert.ok(nahe(await gesamt(), 1500), "der gelöschte Quader ist zurück (Shape aus dem Verlauf der Datei)");
  assert.ok(nahe((await geo(b)).max[2], 5));
  assert.ok(rueckgaengig());
  assert.ok(nahe(await gesamt(), 1000));
  assert.ok(nahe((await geo(a)).min[0], 5), "verschoben");
  assert.ok(rueckgaengig());
  assert.ok(nahe((await geo(a)).min[0], 0), "vor dem Verschieben");
  assert.ok(rueckgaengig() && rueckgaengig() === false, "zurück bis zum Start, nicht weiter");
  assert.ok(wiederholen() && wiederholen() && wiederholen() && wiederholen() && wiederholen() && !wiederholen(), "und wieder vor bis zum gespeicherten Stand");
  assert.equal(objekt(a).name, "Erster");
  // Fern: _intern.projektLaden baut den Verlauf ebenso auf
  await neueSzene();
  await intern("_intern.projektLaden", { params: { pfad: "/tmp/verlauf.3mf", verwerfen: true }, daten });
  assert.equal(verlaufEintraege().aktuell, 5, "Start + 5 Schritte");
  // Grenze: Bytes so klein, dass nur Schritte ohne neue Shapes passen – das Löschen ja, davor bräuchte es den Quader
  const alt = VERLAUF_GRENZEN.bytes;
  VERLAUF_GRENZEN.bytes = 1;
  try {
    const knapp = JSON.parse(new TextDecoder().decode(unzipSync(await projektSchreiben(zustand.peek()))[VERLAUF_DATEI]!));
    assert.deepEqual(knapp.schritte.map((x: { name: string }) => x.name), namen.slice(-2), "gekürzt: was neue Shapes bräuchte, fällt weg");
  } finally {
    VERLAUF_GRENZEN.bytes = alt;
  }
  // ohne Einstellung: kein Verlauf in der Datei
  const { einstellen } = await import("../src/zustand/einstellungen.ts");
  einstellen("verlaufImProjekt", false);
  try {
    assert.equal(unzipSync(await projektSchreiben(zustand.peek()))[VERLAUF_DATEI], undefined);
  } finally {
    einstellen("verlaufImProjekt", true);
  }
  // Grenzfall: fehlt das Shape eines alten Schritts (der später gelöschte Quader b), fallen er und alle ferneren weg –
  // mit Hinweis, das Projekt öffnet trotzdem; Rückgängig reicht bis davor
  const ohneShape = unzipSync(daten);
  const bSchritt = (datei.schritte as { objekte?: { id: string; shape?: { hash: string } }[] }[]).findIndex((x) => x.objekte?.some((o) => o.id === b));
  const bHash = datei.schritte[bSchritt].objekte.find((o: { id: string }) => o.id === b).shape.hash as string;
  assert.ok(ohneShape[`Formwerk/shapes/${bHash}.brep`], "das Shape von b liegt nur wegen des Verlaufs in der Datei");
  delete ohneShape[`Formwerk/shapes/${bHash}.brep`];
  await neueSzene();
  meldung.value = null;
  laden(alsZustand(await projektLesen(zipSync(ohneShape))));
  assert.equal(objekt(a).name, "Erster", "das Projekt öffnet");
  assert.equal(verlaufEintraege().eintraege.length, datei.schritte.length - bSchritt - 1, "nur die Schritte nach dem fehlenden");
  assert.match(meldung.peek()?.text ?? "", new RegExp(`^Verlauf: ${bSchritt + 1} Schritte fehlen in der Datei`));
  assert.ok(rueckgaengig() && objekt(a).name === name0);
  assert.equal(rueckgaengig(), false, "davor ist nichts mehr");
  // ein Objekt passt nicht zum Schema: sein Schritt fällt weg – bleibt nur der jetzige, kommt trotzdem der Hinweis
  const schemaKaputt = unzipSync(daten);
  const d2 = JSON.parse(new TextDecoder().decode(schemaKaputt[VERLAUF_DATEI]!));
  d2.schritte[d2.aktuell - 1].objekte = [{ quatsch: 1 }];
  schemaKaputt[VERLAUF_DATEI] = new TextEncoder().encode(JSON.stringify(d2));
  await neueSzene();
  meldung.value = null;
  laden(alsZustand(await projektLesen(zipSync(schemaKaputt))));
  assert.equal(objekt(a).name, "Erster");
  assert.equal(kannZurueck.peek(), false);
  assert.match(meldung.peek()?.text ?? "", new RegExp(`^Verlauf: ${d2.aktuell} Schritte fehlen`));
});

// ══ Ereignisse, Warten, Fortschritt ══════════════════════════════════════════════════════════════════════

await test("ereignisse.warten wacht bei einem Schritt des Nutzers auf; szene.lesen {seit} zeigt ihn mit quelle nutzer; zu alt → voll", async () => {
  await neueSzene();
  const a = (await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] })).neu[0]!;
  const s0 = stand.peek();
  const ohne = await rufen("ereignisse.warten", { maxMs: 0 });
  const t0 = Date.now();
  const w = rufen("ereignisse.warten", { seit: ohne.letzte, arten: ["stand"], maxMs: 5000 });
  setTimeout(() => nutzerUmbenennen(a, "Neu"), 30);
  const r = await w;
  assert.ok(Date.now() - t0 < 2000, "wacht auf, wartet nicht die Frist ab");
  assert.equal(r.ereignisse.length, 1);
  assert.deepEqual([r.ereignisse[0]!.art, r.ereignisse[0]!.wer, r.ereignisse[0]!.text, r.ereignisse[0]!.stand], ["stand", "nutzer", "Neu umbenennen", stand.peek()]);
  const d = (await rufen("szene.lesen", { seit: s0, detail: "kurz" })) as unknown as { geaendert: { id: string; name: string }[]; neu: unknown[]; entfernt: string[]; schritte: { name: string; quelle: string }[] };
  assert.deepEqual(d.geaendert.map((o) => [o.id, o.name]), [[a, "Neu"]]);
  assert.deepEqual(d.schritte.map((s) => [s.name, s.quelle]), [["Neu umbenennen", "nutzer"]]);
  assert.deepEqual([d.neu, d.entfernt], [[], []]);
  // nichts Neues: Frist läuft ab, leere Liste
  const leer = await rufen("ereignisse.warten", { seit: r.letzte, arten: ["stand"], maxMs: 50 });
  assert.deepEqual(leer.ereignisse, []);
  // Befehl-Ereignisse: Start und Ende mit Quelle
  const vor = (await rufen("ereignisse.warten", { maxMs: 0 })).letzte;
  await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@20,0,0", "5 5", "5"] });
  const b = await rufen("ereignisse.warten", { seit: vor, arten: ["befehl"], maxMs: 0 });
  assert.deepEqual(b.ereignisse.map((e) => [e.text, e.wer]), [["Start: Quader", "fern"], ["Ende: Quader", "fern"]]);
  // seit zu alt: volle Kurzform mit voll: true
  const alt = (await rufen("szene.lesen", { seit: 1, detail: "kurz" })) as unknown as { voll?: boolean; objekte: unknown[] };
  assert.equal(alt.voll, true);
  assert.equal(alt.objekte.length, 2);
});

await test("Fortschritt monoton: Stapel meldet Schritt i/n samt Unterfortschritt, endet bei 1", async () => {
  await neueSzene();
  const gesehen: [number | undefined, string][] = [];
  await stapel({ schritte: [quader("@0,0,0", "5 5", "5"), quader("@10,0,0", "5 5", "5"), quader("@20,0,0", "5 5", "5"), { pruefe: { volumen: 125 } }] }, kontext(undefined, (a, t) => gesehen.push([a, t])));
  const zahlen = gesehen.map(([a]) => a).filter((a): a is number => a !== undefined);
  assert.ok(zahlen.length >= 4, JSON.stringify(gesehen));
  for (let i = 1; i < zahlen.length; i++) assert.ok(zahlen[i]! >= zahlen[i - 1]!, `nicht monoton: ${zahlen.join(" ")}`);
  assert.equal(zahlen.at(-1), 1);
  assert.ok(gesehen.some(([, t]) => t === "Schritt 2/4: koerper.quader"), JSON.stringify(gesehen));
});

await test("warteBisFrei: wartet auf den Befehl des Nutzers – endet er, läuft der Aufruf; sonst danach belegt", async () => {
  await neueSzene();
  void starten("koerper.quader"); // der Nutzer beginnt einen Quader und klickt nicht weiter
  for (let i = 0; i < 100 && !aktiv.peek(); i++) await schlaf(2);
  assert.equal(aktiv.peek()?.quelle, "nutzer");
  const t0 = Date.now();
  await fehler("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "5 5", "5"], warteBisFrei: 0.2 }, "belegt");
  assert.ok(Date.now() - t0 >= 180, "hat gewartet");
  setTimeout(() => abbrechen("nutzer"), 50);
  const r = await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "5 5", "5"], warteBisFrei: 5 });
  assert.equal(r.neu.length, 1, "nach dem Esc des Nutzers lief der Befehl");
});

// ══ Projekt und Export ═══════════════════════════════════════════════════════════════════════════════════

await test("projekt.einfuegen: ein Schritt, neue Ids bei Kollision (Satz-Partner nachgezogen), Erzeuger bearbeitbar", async () => {
  await neueSzene();
  const g = await stapel({ schritte: [{ erzeuger: { art: "gehaeuse", parameter: { breite: 50, tiefe: 30, hoehe: 20 }, als: "$g" } }, quader("@100,0,0", "10 10", "10")] });
  const daten = await projektSchreiben(zustand.peek());
  const l0 = verlaufEintraege().eintraege.length;
  const r = (await intern("_intern.projektEinfuegen", { params: { pfad: "/tmp/gehaeuse.3mf" }, daten })) as Ergebnis<"projekt.einfuegen">;
  assert.equal(verlaufEintraege().eintraege.length, l0 + 1, "ein Schritt");
  assert.equal(verlaufEintraege().eintraege.at(-1)!.name, "Einfügen: gehaeuse");
  assert.equal(r.neu.length, 3);
  assert.equal(r.umbenannt > 0, true, "dieselbe Datei noch einmal: alle Ids kollidieren");
  assert.equal(zustand.peek().szene.objekte.size, 6);
  for (const id of r.neu) assert.ok(!g.neu.includes(id), "neue Ids");
  const kopie = r.neu.map(objekt).filter((o) => o.art === "koerper" && o.erzeuger?.satz);
  assert.equal(kopie.length, 2);
  for (const o of kopie) {
    const satz = (o as { erzeuger: { satz: { id: string; partner: string[] } } }).erzeuger.satz;
    assert.ok(satz.partner.every((p) => r.neu.includes(p)), "Satz-Partner zeigen auf die eingefügten Teile");
    assert.ok(!g.neu.some((id) => (objekt(id) as { erzeuger?: { satz?: { id: string } } }).erzeuger?.satz?.id === satz.id), "eigene Satz-Id");
    assert.ok(bearbeitbar(o).ok, "Erzeuger bearbeitbar");
  }
  assert.deepEqual([...zustand.peek().auswahl.objekte].sort(), [...r.neu].sort(), "die eingefügten Objekte sind ausgewählt");
  const deckel = kopie.find((o) => (o as { erzeuger: { satz: { rolle: string } } }).erzeuger.satz.rolle === "deckel")!;
  const vorher = (await geo(g.aliase["$g.deckel"]!)).max;
  await rufen("erzeuger.setzen", { id: deckel.id, parameter: { breite: 60 } });
  assert.deepEqual((await geo(g.aliase["$g.deckel"]!)).max, vorher, "das Original bleibt");
});

await test("projekt.einfuegen/oeffnen: bricht der Client während des Lesens ab, ändert sich danach nichts mehr", async () => {
  await neueSzene();
  await stapel({ schritte: [quader("@0,0,0", "10 10", "10"), quader("@20,0,0", "10 10", "10")] });
  const daten = await projektSchreiben(zustand.peek());
  for (const m of ["_intern.projektEinfuegen", "_intern.projektLaden"] as const) {
    const st = stand.peek();
    const n0 = zustand.peek().szene.objekte.size;
    const ac = new AbortController();
    // Abbruch, während das Projekt gelesen wird (nach dem Sperren, vor dem Übernehmen)
    beimLesen = () => ac.abort(new Abbruch("client"));
    const f = await fehler(m, { params: m === "_intern.projektLaden" ? { pfad: "/tmp/x.3mf", verwerfen: true } : { pfad: "/tmp/x.3mf" }, daten }, "abgebrochen", kontext(ac.signal));
    assert.equal(f.daten.durch, "client");
    assert.equal(stand.peek(), st, `${m}: kein Schritt nach dem Abbruch`);
    assert.equal(zustand.peek().szene.objekte.size, n0);
  }
});

await test("Export: ohne ids nimmt Netzkörper mit, jeObjekt liefert je Teil eine Datei, umfang", async () => {
  await neueSzene();
  await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] });
  const netz = { id: "nTest", name: "Netz", art: "netz", netz: { positionen: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), indizes: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) }, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true } as unknown as SzObjekt;
  uebernehmen("Netz", { szene: mitObjekt(zustand.peek().szene, netz), auswahl: { objekte: [], teile: [] } });
  const e = await intern("_intern.exportDaten", { params: { pfad: "/tmp/x.stl" } });
  assert.equal((e.koerper as string[]).length, 2, "Körper und Netzkörper");
  assert.ok((e.objekte as { id: string; name: string }[]).some((o) => o.id === "nTest" && o.name === "Netz"));
  assert.equal(e.dateien, undefined);
  const j = await intern("_intern.exportDaten", { params: { pfad: "/tmp/x.stl", jeObjekt: true } });
  assert.equal((j.dateien as unknown[]).length, 2);
  // nur die Auswahl bzw. alle
  await rufen("auswahl.setzen", { objekte: ["nTest"] });
  assert.deepEqual((await intern("_intern.exportDaten", { params: { pfad: "/tmp/x.stl" } })).koerper, ["nTest"]);
  assert.equal(((await intern("_intern.exportDaten", { params: { pfad: "/tmp/x.stl", umfang: "sichtbar" } })).koerper as string[]).length, 2);
  await fehler("_intern.exportDaten", { params: { pfad: "/tmp/x.stl", feinheit: "fein" } }, "nicht_gebaut");
  await neueSzene();
  await fehler("_intern.exportDaten", { params: { pfad: "/tmp/x.stl" } }, "nicht_gefunden");
});

await test("projekt.zuletzt und projekt.wiederherstellen (Sicherung laden bzw. verwerfen)", async () => {
  const z = await rufen("projekt.zuletzt", {});
  assert.ok(Array.isArray(z.projekte));
  await fehler("projekt.wiederherstellen", {}, "nicht_gefunden");
  await neueSzene();
  await rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] });
  const daten = await projektSchreiben(zustand.peek());
  wiederherstellung.value = { info: { name: "Gerettet", pfad: null, zeit: new Date().toISOString(), objekte: 1 }, daten };
  await fehler("projekt.wiederherstellen", {}, "ungespeichert");
  await neueSzene();
  const r = await rufen("projekt.wiederherstellen", {});
  assert.deepEqual([r.wiederhergestellt, r.objekte, r.projekt.name, r.projekt.ungespeichert], [true, 1, "Gerettet", true]);
  assert.equal(wiederherstellung.peek(), null);
  wiederherstellung.value = { info: { name: "Weg", pfad: null, zeit: new Date().toISOString(), objekte: 1 }, daten };
  const v = await rufen("projekt.wiederherstellen", { verwerfen: true });
  assert.deepEqual([v.wiederhergestellt, v.verworfen], [false, true]);
  assert.equal(wiederherstellung.peek(), null);
});

// Stabilitäts-Durchgang 1.1: „Zuletzt geöffnet“/„Wiederherstellen“ fragt „Ungespeichert?“, wenn der Nutzer während des
// Lesens etwas ändert. Solange die Nachfrage offen war, standen die gelesenen Handles in keinem Verlauf – das
// Kern-Aufräumen gab sie frei, das geöffnete Projekt zeigte auf tote Shapes. Jetzt wird nach der Antwort neu gelesen.
await test("projektOeffnenAus: Änderung während des Lesens → Nachfrage; nach „Verwerfen“ ist das Projekt heil (Volumen 30·20·5, speicherbar)", async () => {
  const { gespeicherterZustand, nachfrage, projektOeffnenAus } = await import("../src/app/projekt.ts");
  const koerper = (id: string, handle: number) => ({ id, name: id, art: "koerper", handle, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }) as unknown as SzObjekt;
  const quader = async (g: [number, number, number]) => (await k().anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: g } })).koerper;
  const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));
  laden(alsZustand(mitObjekt(leereSzene(), koerper("platte", await quader([30, 20, 5])))));
  const datei = await projektSchreiben(zustand.peek());
  // neue Sitzung: ein Würfel, gespeichert (die erste Nachfrage entfällt wie nach Strg+S)
  laden(alsZustand(mitObjekt(leereSzene(), koerper("wuerfel", await quader([10, 10, 10])))));
  gespeicherterZustand.value = zustand.peek();
  await schlaf(200); // geplantes Aufräumen abwarten
  const vorher = zustand.peek();
  kernVerzoegerung = 20;
  try {
    // Der Nutzer verschiebt den Würfel, während der Kern das erste Shape liest
    beimLesen = () => {
      const o = zustand.peek().szene.objekte.get("wuerfel")!;
      uebernehmen("Verschieben", { szene: mitObjekt(zustand.peek().szene, { ...o, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] } as SzObjekt), auswahl: zustand.peek().auswahl });
    };
    const oeffnen = projektOeffnenAus({ name: "Platte.3mf", pfad: "", daten: datei }, { vorher });
    for (let i = 0; i < 300 && !nachfrage.peek(); i++) await schlaf(10);
    assert.equal(nachfrage.peek()?.was, "Öffnen", "Nachfrage „Ungespeichert“");
    await schlaf(250); // der Nutzer überlegt – in der Zeit läuft das geplante Kern-Aufräumen
    nachfrage.peek()!.antworten("verwerfen");
    assert.equal(await oeffnen, 1);
  } finally {
    kernVerzoegerung = 0;
    beimLesen = null;
  }
  const geladen = zustand.peek().szene.objekte.get("platte") as Extract<SzObjekt, { art: "koerper" }>;
  assert.ok(Math.abs((await k().anfrage("info", { handle: geladen.handle })).volumen - 30 * 20 * 5) < 1e-6);
  await projektSchreiben(zustand.peek()); // vorher: „Handle … ist unbekannt oder freigegeben“
  gespeicherterZustand.value = zustand.peek();
});

console.log(`\n${n} Stapel-/Verlauf-Tests grün (Kern ${kernArt})`);
process.exit(0);
