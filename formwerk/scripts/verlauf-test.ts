// Verlauf mit Zurückspulen (F14 B4), rein ohne Kern: Verlauf.schritte/springen, die Zeitleiste der Werkstatt-Leiste
// (Chips, Lücke, Ziel, Tasten, Rand-Scrollen) und zustand.zurueckspulen mit verlaufStand.
//   node scripts/verlauf-test.ts
import assert from "node:assert/strict";
import { EINHEIT } from "../src/daten/schema.ts";
import { leererZustand, mitObjekt, type SzObjekt, type Zustand } from "../src/szene/szene.ts";
import { Verlauf } from "../src/szene/verlauf.ts";
import { luecke, lueckeNachTaste, randScroll, zeitleiste, zielIndex } from "../src/app/ui/verlauf-leiste.ts";

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};

const koerper = (id: string, handle: number): SzObjekt =>
  ({ id, name: id, art: "koerper", handle, platzierung: EINHEIT, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }) as SzObjekt;
const mit = (z: Zustand, o: SzObjekt): Zustand => ({ ...z, szene: mitObjekt(z.szene, o) });
const auswahl = (z: Zustand, id: string): Zustand => ({ ...z, auswahl: { objekte: [id], teile: [] } });
// Verlauf mit Geometrie-Schritten G1..Gn (Objekt o<i> mit Handle i)
function aufbauen(anzahl: number, grenzen = {}) {
  const v = new Verlauf(leererZustand(), grenzen);
  for (let i = 1; i <= anzahl; i++) v.ausfuehren(`G${i}`, mit(v.zustand, koerper(`o${i}`, i)));
  return v;
}

await test("schritte: alle Einträge von alt nach neu, `jetzt` ist der aktuelle", () => {
  const v = aufbauen(3);
  let s = v.schritte();
  assert.deepEqual(s.liste.map((e) => e.name), ["Start", "G1", "G2", "G3"]);
  assert.equal(s.jetzt, 3);
  assert.equal(s.gekuerzt, 0);
  v.rueckgaengig();
  v.rueckgaengig();
  s = v.schritte();
  assert.deepEqual(s.liste.map((e) => e.name), ["Start", "G1", "G2", "G3"], "die Zukunft steht dahinter");
  assert.equal(s.jetzt, 1);
});

await test("springen = so viele Einzelschritte: gleicher Zustand, kannZurueck/Vor, eine Epoche", () => {
  for (const ziel of [0, 1, 2, 4]) {
    const a = aufbauen(4);
    const b = aufbauen(4);
    // a: springen, b: einzeln
    const e0 = a.epoche;
    assert.ok(a.springen(ziel) || ziel === 4);
    while (b.schritte().jetzt > ziel) b.rueckgaengig();
    assert.equal(a.schritte().jetzt, ziel);
    assert.equal(a.zustand.szene.objekte.size, b.zustand.szene.objekte.size, `Ziel ${ziel}: Objekte`);
    assert.equal(a.kannZurueck, b.kannZurueck);
    assert.equal(a.kannVor, b.kannVor);
    assert.deepEqual(a.schritte().liste.map((e) => e.name), b.schritte().liste.map((e) => e.name));
    assert.equal(a.epoche - e0, ziel === 4 ? 0 : 1, "genau eine Epoche");
  }
  const v = aufbauen(4);
  v.springen(1);
  v.springen(4); // vor, über mehrere Schritte
  assert.equal(v.schritte().jetzt, 4);
  assert.equal(v.zustand.szene.objekte.size, 4);
  assert.ok(!v.kannVor);
});

await test("springen: Index außerhalb, der aktuelle und Nicht-Zahlen sind No-ops ohne Epoche", () => {
  const v = aufbauen(3);
  const e = v.epoche;
  for (const i of [-1, 4, 99, 3, 1.5, Number.NaN]) assert.equal(v.springen(i), false, `Index ${i}`);
  assert.equal(v.epoche, e);
  assert.equal(v.schritte().jetzt, 3);
});

await test("Weiterarbeiten nach dem Zurückspulen leert die Zukunft", () => {
  const v = aufbauen(4);
  v.springen(2);
  assert.equal(v.kannVor, true);
  v.ausfuehren("Neu", mit(v.zustand, koerper("neu", 99)));
  assert.equal(v.kannVor, false);
  assert.deepEqual(v.schritte().liste.map((e) => e.name), ["Start", "G1", "G2", "Neu"]);
});

await test("zeitleiste: nur Geometrie-Schritte als Chips, Marker hinter dem aktuellen, Zukunft gedämpft", () => {
  const v = new Verlauf(leererZustand());
  v.ausfuehren("A", mit(v.zustand, koerper("a", 1)));
  v.ausfuehren("Auswahl", auswahl(v.zustand, "a"), true);
  v.ausfuehren("B", mit(v.zustand, koerper("b", 2)));
  v.ausfuehren("Auswahl", auswahl(v.zustand, "b"), true);
  v.ausfuehren("C", mit(v.zustand, koerper("c", 3)));
  let z = zeitleiste(v.schritte());
  assert.deepEqual(z.chips.map((c) => c.name), ["A", "B", "C"], "kein Start, keine Auswahl-Einträge");
  assert.deepEqual(z.chips.map((c) => c.nr), [1, 2, 3], "Nummern ohne Lücken (Auswahl zählt nicht)");
  assert.equal(z.luecke, 3);
  assert.ok(z.chips.every((c) => !c.zukunft));
  // der Marker steht auf einem Auswahl-Eintrag: hinter dem Geometrie-Schritt davor
  v.springen(v.schritte().liste.findIndex((e) => e.name === "Auswahl")); // erster Auswahl-Eintrag (nach A)
  z = zeitleiste(v.schritte());
  assert.equal(z.luecke, 1);
  assert.deepEqual(z.chips.map((c) => c.zukunft), [false, true, true]);
  // der Anfang
  v.springen(0);
  z = zeitleiste(v.schritte());
  assert.equal(z.luecke, 0);
  assert.ok(z.chips.every((c) => c.zukunft));
});

await test("zielIndex: Lücke 0 = Anfang, Lücke n = Index des n-ten Chips; Springen landet dort", () => {
  const v = new Verlauf(leererZustand());
  v.ausfuehren("A", mit(v.zustand, koerper("a", 1)));
  v.ausfuehren("Auswahl", auswahl(v.zustand, "a"), true);
  v.ausfuehren("B", mit(v.zustand, koerper("b", 2)));
  const z = zeitleiste(v.schritte());
  assert.equal(zielIndex(z, 0), 0);
  assert.equal(zielIndex(z, 1), 1);
  assert.equal(zielIndex(z, 2), 3);
  assert.equal(zielIndex(z, 9), 3, "über das Ende klemmt");
  assert.equal(zielIndex(z, -3), 0);
  v.springen(zielIndex(z, 1));
  assert.deepEqual([...v.zustand.szene.objekte.keys()], ["a"]);
  assert.equal(zeitleiste(v.schritte()).luecke, 1);
});

await test("nr bleibt beim Kürzen; „… N ältere“; ersetzen hält den Chip an Ort und Stelle", () => {
  const v = aufbauen(8, { schritte: 5 });
  const z = zeitleiste(v.schritte());
  assert.equal(z.aeltere, 3, "drei Schritte fielen heraus");
  assert.deepEqual(z.chips.map((c) => c.nr), [3, 4, 5, 6, 7, 8], "die Nummern laufen weiter; der älteste Rest (3) ist zugleich der Anfang");
  assert.equal(zielIndex(z, 0), zielIndex(z, 1), "Lücke 0 und 1 sind nach dem Kürzen derselbe Stand");
  assert.equal(z.chips[z.chips.length - 1].nr, 8);
  assert.equal(z.luecke, z.chips.length);
  // ersetzen (Nachjustieren): derselbe Chip, anderer Name, gleiche Nummer
  const w = aufbauen(3);
  const vorher = zeitleiste(w.schritte());
  w.ersetzen("G3 neu", mit(w.zustand, koerper("o3b", 33)));
  const nachher = zeitleiste(w.schritte());
  assert.equal(nachher.chips.length, vorher.chips.length);
  assert.equal(nachher.chips[2].name, "G3 neu");
  assert.equal(nachher.chips[2].nr, vorher.chips[2].nr);
  assert.equal(nachher.luecke, 3);
});

await test("ersetzen auf einem Auswahl-Eintrag macht einen eigenen Chip mit neuer Nummer", () => {
  const v = new Verlauf(leererZustand());
  v.ausfuehren("A", mit(v.zustand, koerper("a", 1)));
  v.ausfuehren("Auswahl", auswahl(v.zustand, "a"), true);
  v.ersetzen("B", mit(v.zustand, koerper("b", 2)));
  assert.deepEqual(zeitleiste(v.schritte()).chips.map((c) => [c.nr, c.name]), [[1, "A"], [2, "B"]]);
});

await test("luecke: Zahl der Chips, deren Mitte links vom Zeiger liegt; Tasten und Rand-Scrollen", () => {
  const mitten = [50, 150, 250];
  assert.equal(luecke(mitten, 0), 0);
  assert.equal(luecke(mitten, 100), 1);
  assert.equal(luecke(mitten, 250), 2, "genau auf der Mitte noch davor");
  assert.equal(luecke(mitten, 1000), 3);
  assert.equal(luecke([], 10), 0);
  const v = aufbauen(3);
  v.springen(2);
  const z = zeitleiste(v.schritte());
  assert.equal(lueckeNachTaste(z, "ArrowLeft"), 1);
  assert.equal(lueckeNachTaste(z, "ArrowRight"), 3);
  assert.equal(lueckeNachTaste(z, "Home"), 0);
  assert.equal(lueckeNachTaste(z, "End"), 3);
  assert.equal(lueckeNachTaste(z, "a"), null);
  assert.equal(lueckeNachTaste(zeitleiste(aufbauen(3).schritte()), "ArrowRight"), null, "am Ende");
  assert.equal(randScroll(10, 0, 500), -8);
  assert.equal(randScroll(495, 0, 500), 8);
  assert.equal(randScroll(250, 0, 500), 0);
});

// ── App-Zustand: zurueckspulen, verlaufStand, Weiterarbeiten ──────────────────────────────────────────────
const app = await import("../src/app/zustand.ts");
await test("zurueckspulen: ein Zug, verlaufStand folgt, Auswahl/Szene des Ziels; Weiterarbeiten verwirft den Rest", () => {
  app.neu();
  for (let i = 1; i <= 5; i++) app.uebernehmen(`S${i}`, mit(app.zustand.value, koerper(`o${i}`, i)));
  assert.equal(zeitleiste(app.verlaufStand.value).chips.length, 5);
  const ep = app.verlaufStand.value.epoche;
  assert.ok(app.zurueckspulen(2));
  assert.equal(app.verlaufStand.value.epoche, ep + 1, "eine Epoche für den ganzen Sprung");
  assert.equal(app.zustand.value.szene.objekte.size, 2);
  assert.ok(app.kannZurueck.value && app.kannVor.value);
  assert.equal(zeitleiste(app.verlaufStand.value).luecke, 2);
  assert.equal(app.zurueckspulen(2), false, "derselbe Stand: kein Sprung");
  // Strg+Y bewegt den Marker um einen Chip
  assert.ok(app.wiederholen());
  assert.equal(zeitleiste(app.verlaufStand.value).luecke, 3);
  // Weiterarbeiten
  assert.ok(app.zurueckspulen(1));
  app.uebernehmen("Neu", mit(app.zustand.value, koerper("neu", 9)));
  const z = zeitleiste(app.verlaufStand.value);
  assert.deepEqual(z.chips.map((c) => c.name), ["S1", "Neu"]);
  assert.ok(!app.kannVor.value);
  // Neu/Öffnen: „Anfang“
  app.neu();
  assert.equal(zeitleiste(app.verlaufStand.value).chips.length, 0);
  assert.equal(app.verlaufStand.value.jetzt, 0);
});

await test("Nacharbeit R4: Verlauf im Projekt speichert unveränderte Rezepte nicht je Schritt neu, zählt sie gegen das Budget und liest sie richtig zurück", async () => {
  const { VERLAUF_GRENZEN, verlaufSchreiben, verlaufVormerken } = await import("../src/szene/verlauf-datei.ts");
  const rezept = (i: number, extra = "") => ({ id: `r${i}`, name: `Rezept ${i}${extra}`, version: 1, parameter: [], schritte: [{ befehl: "koerper.quader", als: "$k", notiz: "x".repeat(2000) }], ergebnis: ["$k"], quelle: { client: "t", datum: "2026-11-03T00:00:00.000Z" } });
  const v = new Verlauf(leererZustand());
  const mitRezepten = (z: Zustand, r: unknown[]): Zustand => ({ ...z, szene: { ...z.szene, rezepte: r as never } });
  let liste = Array.from({ length: 20 }, (_, i) => rezept(i));
  v.ausfuehren("Zwanzig", mitRezepten(v.zustand, liste));
  for (let k = 0; k < 5; k++) {
    liste = liste.map((r, i) => (i === k ? rezept(i, ` v${k}`) : r)); // je Schritt ändert sich EIN Rezept
    v.ausfuehren(`Ändern ${k}`, mitRezepten(v.zustand, liste));
  }
  const schreibe = () => verlaufSchreiben(v.eintraege(), { shapeRef: () => Promise.reject(new Error("kein Shape")), netzRef: () => Promise.reject(new Error("kein Netz")), dateien: {} });
  const roh = (await schreibe())!;
  const datei = JSON.parse(new TextDecoder().decode(roh));
  const groesse = roh.byteLength;
  assert.ok(groesse < 20 * 2100, `Verlauf ${groesse} B – unveränderte Rezepte nicht je Schritt (sonst ≈ ${5 * 20 * 2100})`);
  // zurücklesen: jeder Schritt hat genau seine Rezeptliste
  const plan = (await verlaufVormerken(roh, { vormerken: async () => true, netz: async () => null }))!;
  const gebaut = plan.bauen(v.zustand.szene, () => 0 as never);
  const soll = v.eintraege().eintraege.map((e) => JSON.stringify(e.zustand.szene.rezepte ?? []));
  assert.deepEqual(gebaut.eintraege.map((e) => JSON.stringify(e.zustand.szene.rezepte ?? [])), soll.slice(soll.length - gebaut.eintraege.length));
  assert.equal(datei.schritte.length, gebaut.eintraege.length);
  // Budget: die Rezept-Bytes zählen mit – bei knapper Grenze fallen ferne Schritte weg statt die Datei aufzublähen
  const alt = VERLAUF_GRENZEN.bytes;
  VERLAUF_GRENZEN.bytes = 3 * 2100;
  try {
    const knapp = JSON.parse(new TextDecoder().decode((await schreibe())!));
    assert.ok(knapp.schritte.length < datei.schritte.length, `${knapp.schritte.length} Schritte trotz Grenze`);
  } finally {
    VERLAUF_GRENZEN.bytes = alt;
  }
});

console.log(`\nAlle ${n} Verlauf-Tests bestanden.`);
process.exit(0);
