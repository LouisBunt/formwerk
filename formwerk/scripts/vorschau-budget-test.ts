// Budget der Vorschau beim Ziehen und Tippen: je Wert höchstens EINE Rechnung im Kern und EIN Vorschau-Netz – auch
// für einen Wert, den der Kern nicht bauen kann.
// Die Ansicht meldet beim Ziehen je Bild einen Zeigerpunkt, der Befehl rundet ihn aufs Raster – im selben Rasterschritt
// ist es also viele Bilder lang derselbe Wert. Rechnete die Vorschau ihn jedes Mal neu (so war es: bei 12 Bildern je
// Schritt 115 statt 10 Rechnungen und Netze), ist der Kern die ganze Zeit mit Wiederholungen beschäftigt: der nächste
// Wert wartet hinter einer Wiederholung, und das Loslassen wartet, bis eine schon gezeigte Vorschau noch einmal
// fertig gerechnet ist. Gezählt werden die Anfragen an den Kern, nicht Millisekunden – das Budget gilt bei jeder Last.
// Bedient wird wie die Ansicht es tut (starten mit den Parametern des Griffs, Zeigerpunkte mit `roh`, Loslassen =
// Punkt), die Bindung läuft mit einer Ansicht-Attrappe, damit auch das Vernetzen der Vorschau echt angefragt wird.
// Sollwerte: Zahl der Rasterschritte bzw. der verschiedenen getippten Werte; Volumen analytisch.
//   node scripts/vorschau-budget-test.ts [--kern=nativ] [--nur=<Teil des Testnamens>]
import assert from "node:assert/strict";
import { ansichtBinden2 } from "../src/app/ansicht/bindung2.ts";
import { k, kernSetzen, neu as projektNeu, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { aktiv, type Anforderung, anforderung, antworten, meldung, starten } from "../src/befehle/rahmen.ts";
import type { Anfragen, Art, Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { mitObjekt, neueId, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";
import { kantenZiel } from "../src/werkzeuge/kantengriff.ts";
import { VERSATZ_ID } from "../src/werkzeuge/pushpull.ts";
import { einstellungen } from "../src/zustand/einstellungen.ts";
import { warteRuhig } from "./zeitbudget.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}

// Kern mit Zähler: Anfragen je Art (Netze getrennt nach Qualität), dazu wie viele gerade offen sind
const roh = await kernLaden();
let gezaehlt = new Map<string, number>();
let offen = 0;
// Anfragen dieser Art kommen erst nach BREMSE_MS im Kern an – wie eine Rechnung, die länger dauert als der nächste
// Tastendruck (der WASM-Kern rechnet hier ohne Worker, sein Ergebnis wäre sonst sofort da)
let gebremst: Art | null = null;
const BREMSE_MS = 30;
const kern: KernV2 = {
  anfrage(art, daten, o) {
    const name = art === "tessellieren" ? `tessellieren:${(daten as Anfragen["tessellieren"]).qualitaet}` : art;
    gezaehlt.set(name, (gezaehlt.get(name) ?? 0) + 1);
    offen++;
    const los = art === gebremst ? new Promise((r) => setTimeout(r, BREMSE_MS)) : Promise.resolve();
    return los.then(() => roh.anfrage(art, daten, o)).finally(() => offen--);
  },
};
const zahl = (name: Art | "tessellieren:vorschau" | "tessellieren:anzeige") => gezaehlt.get(name) ?? 0;
kernSetzen(kern);
// Die Sollwerte zählen Rasterschritte von 1 mm – das Raster setzt der Test selbst, unabhängig von der Vorgabe
einstellungen.value = { ...einstellungen.value, raster: 1 };
katalogAnmelden();
grundwerkzeugeAnmelden();
// Ansicht-Attrappe (Node ohne WebGL): merkt Gezeichnetes, alle anderen Aufrufe schluckt sie
const gezeichnet = new Set<string>();
const teile: Record<string | symbol, unknown> = {
  koerperSetzen: (id: string) => gezeichnet.add(id),
  linienSetzen: (id: string) => gezeichnet.add(id),
  entfernen: (id: string) => gezeichnet.delete(id),
  ids: () => [...gezeichnet],
  koerperAnzahl: () => gezeichnet.size,
};
ansichtBinden2(new Proxy(teile, { get: (t, p) => (p in t ? t[p] : () => {}), set: (t, p, v) => ((t[p] = v), true) }) as unknown as Parameters<typeof ansichtBinden2>[0]);

let n = 0;
const nur = process.argv.find((a) => a.startsWith("--nur="))?.slice(6);
const test = async (name: string, f: () => Promise<void>) => {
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
type Koerper = Extract<SzObjekt, { art: "koerper" }>;
// Ruhe: keine Anfrage offen – 15 ms lang (zwischen Rechnung und Netz der Vorschau liegt nur ein Takt)
const ruhe = () => warteRuhig(() => offen === 0, 15, "der Kern wird nicht ruhig");
async function warteAuf<T>(f: () => T | null | undefined | false, was: string): Promise<T> {
  for (let i = 0; i < 20_000; i++) {
    const v = f();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 1));
  }
  throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.peek()?.text ?? "–"})`);
}
const nahe = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

// Quader 20 × 20 × 10 mit Ecke im Ursprung, als Körper in einer leeren Szene. Gebaut über k() wie ein Befehl: solange
// dort eine Anfrage offen ist, räumt die Oberfläche nicht auf – das neue Handle steht in der Szene, bevor sie es könnte.
async function quaderSzene(): Promise<Koerper> {
  projektNeu();
  await ruhe();
  const handle: Handle = (await k().anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [20, 20, 10] } })).koerper;
  const o: Koerper = { id: neueId(), name: "Quader", art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] };
  uebernehmen("Quader", { szene: mitObjekt(zustand.peek().szene, o), auswahl: { objekte: [o.id], teile: [] } });
  await ruhe();
  return o;
}
const koerper = (id: string) => zustand.peek().szene.objekte.get(id) as Koerper;
const volumen = async (id: string) => (await k().anfrage("info", { handle: koerper(id).handle })).volumen;
// Zug am Wandpfeil der Oberseite (Mitte 10/10/10, Normale +Z) starten; liefert die Frage des Zugs und den Lauf
async function wandZug(o: Koerper) {
  const info = await k().anfrage("info", { handle: o.handle });
  const oben = info.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.999)!;
  const lauf = starten(VERSATZ_ID, { parameter: { flaechen: [{ objekt: o.id, art: "flaeche", tag: oben.tag }], griff: true, basis: [10, 10, 10], normale: [0, 0, 1], mitte: [10, 10, 10] } });
  const frage = await warteAuf(() => anforderung.peek()?.zug && anforderung.peek(), "Frage des Zugs");
  await ruhe();
  return { lauf, frage };
}
const zeiger = (weg: number) => ({ p: [10, 10, 10 + weg] as Vec3, roh: [10, 10, 10 + weg] as Vec3 });
// Zug am Kantengriff der oberen Vorderkante (y = 0, z = 10, Länge 20); `zeigerAuf` legt den Zeiger auf den Zugweg
async function kantenZug(o: Koerper) {
  const info = await k().anfrage("info", { handle: o.handle });
  const kante = info.kanten.find((x) => Math.abs(x.mitte[1]) < 1e-9 && Math.abs(x.mitte[2] - 10) < 1e-9)!;
  const ziel = kantenZiel(info, kante.tag, o.platzierung)!;
  const lauf = starten("bearbeiten.rundung", { parameter: { objekt: o.id, kanten: [kante.tag], griff: true, basis: ziel.punkt, richtung: ziel.richtung } });
  const frage = await warteAuf(() => anforderung.peek()?.zug && anforderung.peek(), "Frage des Zugs");
  await ruhe();
  const zeigerAuf = (weg: number) => {
    const p: Vec3 = [ziel.punkt[0] + weg * ziel.richtung[0], ziel.punkt[1] + weg * ziel.richtung[1], ziel.punkt[2] + weg * ziel.richtung[2]];
    return { p, roh: p };
  };
  return { lauf, frage, zeigerAuf };
}
async function fertig(lauf: Promise<unknown>, id: string, alt: Handle) {
  await lauf;
  assert.equal(aktiv.peek(), null);
  assert.notEqual((meldung.peek() as { art?: string } | null)?.art, "fehler", meldung.peek()?.text);
  await warteAuf(() => koerper(id).handle !== alt, "Schritt übernommen");
  await ruhe();
}

const SCHRITTE = 10, BILDER_JE_SCHRITT = 12;
await test(`[${kernArt}] Wand ziehen über ${SCHRITTE} Rasterschritte, ${BILDER_JE_SCHRITT} Zeigerbilder je Schritt: ${SCHRITTE} Rechnungen und ${SCHRITTE} Vorschau-Netze – nicht eins je Bild`, async () => {
  const o = await quaderSzene();
  const { lauf, frage } = await wandZug(o);
  gezaehlt = new Map();
  const t0 = performance.now();
  // langsame Maus: nach jedem Bild ist der Kern fertig – jede Wiederholung desselben Werts käme also wirklich an
  for (let i = 1; i <= SCHRITTE * BILDER_JE_SCHRITT; i++) {
    frage.beiBewegung!(zeiger(i / BILDER_JE_SCHRITT));
    await ruhe();
  }
  const ms = performance.now() - t0;
  assert.equal(zahl("flaechenVersetzen"), SCHRITTE, `Rechnungen im Kern: ${zahl("flaechenVersetzen")} für ${SCHRITTE} verschiedene Werte`);
  assert.equal(zahl("tessellieren:vorschau"), SCHRITTE, `Vorschau-Netze: ${zahl("tessellieren:vorschau")} für ${SCHRITTE} verschiedene Werte`);
  antworten({ art: "punkt", punkt: zeiger(SCHRITTE) });
  await fertig(lauf, o.id, o.handle);
  assert.equal(zahl("flaechenVersetzen"), SCHRITTE, "Loslassen übernimmt die gezeigte Vorschau, ohne neu zu rechnen");
  nahe(await volumen(o.id), 20 * 20 * (10 + SCHRITTE));
  console.log(`  ${SCHRITTE * BILDER_JE_SCHRITT} Zeigerbilder in ${ms.toFixed(0)} ms (mit Warten auf den Kern je Bild)`);
});

await test(`[${kernArt}] Zwei Zeigerbilder im selben Rasterschritt, dann Loslassen: eine Rechnung – das Loslassen wartet auf keine Wiederholung`, async () => {
  const o = await quaderSzene();
  const { lauf, frage } = await wandZug(o);
  gezaehlt = new Map();
  frage.beiBewegung!(zeiger(3)); // die Rechnung für 3 mm beginnt
  frage.beiBewegung!(zeiger(3.2)); // nächstes Bild, derselbe Rasterschritt – sie läuft noch
  antworten({ art: "punkt", punkt: zeiger(3.2) });
  await fertig(lauf, o.id, o.handle);
  assert.equal(zahl("flaechenVersetzen"), 1, `Rechnungen im Kern: ${zahl("flaechenVersetzen")}`);
  // Das Ergebnis kommt erst nach dem Loslassen: es wird das neue Teil – ein Vorschau-Netz davon sähe niemand mehr
  assert.equal(zahl("tessellieren:vorschau"), 0, `Vorschau-Netze nach dem Loslassen: ${zahl("tessellieren:vorschau")}`);
  assert.equal(zahl("tessellieren:anzeige"), 1, "ein Netz für das neue Teil");
  nahe(await volumen(o.id), 20 * 20 * 13);
});

await test(`[${kernArt}] Rundung ziehen und loslassen, bevor die Vorschau da ist: eine Rechnung, ein Netz für das neue Teil – kein Vorschau-Netz mehr`, async () => {
  const o = await quaderSzene();
  const { frage, lauf, zeigerAuf } = await kantenZug(o);
  gezaehlt = new Map();
  frage.beiBewegung!(zeigerAuf(2)); // die Rechnung für 2 mm beginnt
  antworten({ art: "punkt", punkt: zeigerAuf(2) });
  await fertig(lauf, o.id, o.handle);
  assert.equal(zahl("rundung"), 1, `Rechnungen im Kern: ${zahl("rundung")}`);
  assert.equal(zahl("tessellieren:vorschau"), 0, `Vorschau-Netze nach dem Loslassen: ${zahl("tessellieren:vorschau")}`);
  assert.equal(zahl("tessellieren:anzeige"), 1, "ein Netz für das neue Teil");
  nahe(await volumen(o.id), 20 * 20 * 10 - (1 - Math.PI / 4) * 2 * 2 * 20);
});

await test(`[${kernArt}] Boolean-Dialog: A (Abziehen) und gleich Enter – eine Rechnung, ein Netz für das neue Teil, kein Vorschau-Netz mehr`, async () => {
  const o = await quaderSzene();
  // zweiter Quader 10 × 10 × 10, ragt an der Ecke 15/15/5 zur Hälfte in jeder Richtung hinein: gemeinsam 5 × 5 × 5
  const handle: Handle = (await k().anfrage("primitiv", { def: { art: "quader", ecke: [15, 15, 5], groesse: [10, 10, 10] } })).koerper;
  const w: Koerper = { id: neueId(), name: "Werkzeug", art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] };
  uebernehmen("Werkzeug", { szene: mitObjekt(zustand.peek().szene, w), auswahl: { objekte: [o.id, w.id], teile: [] } });
  await ruhe();
  const lauf = starten("koerper.boolean");
  const frage = await warteAuf(() => anforderung.peek()?.wahl?.length === 3 && anforderung.peek(), "Frage nach der Art");
  await ruhe(); // die Vorschau der Vorgabe „Vereinen“ steht
  gezaehlt = new Map();
  gebremst = "boolean"; // Enter kommt, während der Kern noch abzieht
  antworten({ art: "wahl", wert: "abziehen" });
  await warteAuf(() => anforderung.peek() && anforderung.peek() !== frage, "Frage nach dem Wechsel");
  antworten({ art: "fertig" });
  await fertig(lauf, o.id, o.handle);
  gebremst = null;
  assert.equal(zahl("boolean"), 1, `Rechnungen im Kern: ${zahl("boolean")}`);
  assert.equal(zahl("tessellieren:vorschau"), 0, `Vorschau-Netze nach Enter: ${zahl("tessellieren:vorschau")}`);
  assert.equal(zahl("tessellieren:anzeige"), 1, "ein Netz für das neue Teil");
  nahe(await volumen(o.id), 20 * 20 * 10 - 5 * 5 * 5);
});

await test(`[${kernArt}] Rundung tippen: die Vorgabe 1 noch einmal getippt rechnet nicht neu; „1“ → „1,5“ sind zwei Rechnungen und zwei Vorschau-Netze, Enter übernimmt die gezeigte`, async () => {
  const o = await quaderSzene();
  const info = await k().anfrage("info", { handle: o.handle });
  // obere Vorderkante: y = 0, z = 10, Länge 20
  const kante = info.kanten.find((x) => Math.abs(x.mitte[1]) < 1e-9 && Math.abs(x.mitte[2] - 10) < 1e-9)!;
  uebernehmen("Auswahl", { ...zustand.peek(), auswahl: { objekte: [], teile: [{ objekt: o.id, art: "kante", tag: kante.tag }] } }, true);
  await ruhe();
  gezaehlt = new Map();
  const lauf = starten("bearbeiten.rundung");
  const frage: Anforderung = await warteAuf(
    () => anforderung.peek()?.felder.filter((f) => f.ort !== "seite").length === 1 && anforderung.peek(),
    "Frage nach dem Radius",
  );
  await ruhe();
  assert.equal(zahl("rundung"), 1, "Vorschau mit der Vorgabe 1 mm");
  // getippt „1“, „1,“ (noch keine Zahl), „1,5“ – wie die Befehlsleiste es meldet
  for (const werte of [[1], [null], [1.5]]) {
    frage.beiEingabe!(werte);
    await ruhe();
  }
  assert.equal(zahl("rundung"), 2, `Rechnungen im Kern: ${zahl("rundung")} für die Werte 1 und 1,5`);
  assert.equal(zahl("tessellieren:vorschau"), 2, `Vorschau-Netze: ${zahl("tessellieren:vorschau")}`);
  antworten({ art: "werte", werte: [1.5] });
  await fertig(lauf, o.id, o.handle);
  assert.equal(zahl("rundung"), 2, "Enter übernimmt die gezeigte Vorschau");
  // Rundung r an einer Kante der Länge 20 nimmt (1 − π/4)·r²·20 weg
  nahe(await volumen(o.id), 20 * 20 * 10 - (1 - Math.PI / 4) * 1.5 * 1.5 * 20);
});

await test(`[${kernArt}] Rundung über die Grenze gezogen: der nicht baubare Radius wird einmal gerechnet, nicht je Zeigerbild; zurück im Baubaren steht nach dem Loslassen die Rundung`, async () => {
  // die Nachbarflächen der Kante sind 10 hoch und 20 tief – Radius 12 passt nicht
  const o = await quaderSzene();
  const { frage, lauf, zeigerAuf } = await kantenZug(o);
  gezaehlt = new Map();
  // Raster des Kantengriffs 0,5 mm: sechs Bilder im selben Schritt 12 mm
  for (const weg of [11.9, 12, 12.05, 12.1, 12.15, 12.2]) {
    frage.beiBewegung!(zeigerAuf(weg));
    await ruhe();
  }
  assert.equal(zahl("rundung"), 1, `Rechnungen für den nicht baubaren Radius: ${zahl("rundung")}`);
  assert.equal(zahl("tessellieren:vorschau"), 0, "keine Vorschau, also kein Netz");
  for (const weg of [2, 2.1]) {
    frage.beiBewegung!(zeigerAuf(weg));
    await ruhe();
  }
  assert.equal(zahl("rundung"), 2, `Rechnungen nach dem Zurückziehen auf 2 mm: ${zahl("rundung")}`);
  assert.equal(zahl("tessellieren:vorschau"), 1);
  antworten({ art: "punkt", punkt: zeigerAuf(2.1) });
  await fertig(lauf, o.id, o.handle);
  assert.equal(zahl("rundung"), 2, "Loslassen übernimmt die gezeigte Vorschau");
  nahe(await volumen(o.id), 20 * 20 * 10 - (1 - Math.PI / 4) * 2 * 2 * 20);
});

assert.ok(n > 0, `--nur=${nur} trifft keinen Test`);
console.log(`\n${nur ? `${n} von 6 Tests` : `Alle ${n} Tests`} des Vorschau-Budgets bestanden (Kern ${kernArt}).`);
process.exit(0);
