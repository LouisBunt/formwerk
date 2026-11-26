// Szene-DB + Snapshot-Undo + Projekt 2.1 mit echtem Kern: Undo/Redo, Identität, Aufräumen, Grenzen; Gruppen,
// Verlauf.ersetzen, Matrizen; basis/netz speichern und laden, alte Projekte (Fixtures 0.3.1/0.4.0).
//   node scripts/szene-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { EINHEIT, projektPruefen, verworfeneFelder } from "../src/daten/schema.ts";
import type { Handle, KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import {
  auswahlErweitern, gruppenMitglieder, handlesVon, leererZustand, leereSzene, mitObjekt, type NetzDaten, ohneObjekte, platzieren, type Szene, type SzObjekt, unterschied,
  verbundKarte, type Zustand,
} from "../src/szene/szene.ts";
import { Verlauf } from "../src/szene/verlauf.ts";
import { anwenden, drehung, EINS, invers, istStarrOderGleichmaessig, matMal, ohneDrehung, saeubern, skalierung } from "../src/werkzeuge/mathe.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const k = await kernLaden();
// Projekt-Lesen/-Schreiben fragt den Kern über app/zustand (k()); die App-Aufräumrunde wird erst in den letzten Tests
// ausgelöst (laden) – sonst gäbe sie die Handles der lokalen Verläufe frei. Wer danach Körper außerhalb der Szene
// anlegt, wartet ein geplantes Aufräumen erst ab (handleZahl)
const app = await import("../src/app/zustand.ts");
const { meldung } = await import("../src/befehle/rahmen.ts");
app.kernSetzen(k);
const { alsZustand, netzDekodieren, netzKodieren, neuereVersion, projektLesen, projektMeldung, projektOeffnenAus, projektSchreiben } = await import("../src/app/projekt.ts");

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nah = (ist: number, soll: number, rel = 1e-6, was = "") => assert.ok(Math.abs(ist - soll) <= rel * Math.max(1, Math.abs(soll)), `${was}: ${ist} ≠ ${soll}`);

const koerper = (id: string, handle: number, mehr: Partial<SzObjekt> = {}): SzObjekt =>
  ({ id, name: id, art: "koerper", handle, platzierung: EINHEIT, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...mehr }) as SzObjekt;
const quader = async (a = 10) => (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [a, a, a] } })).koerper;
const mit = (z: Zustand, o: SzObjekt): Zustand => ({ ...z, szene: mitObjekt(z.szene, o) });
const volumen = async (h: Handle) => (await k.anfrage("info", { handle: h })).volumen;
const lebt = async (h: Handle) => k.anfrage("info", { handle: h }).then(() => true, () => false);

await test("Undo/Redo stellt identische Momentaufnahmen her", async () => {
  const v = new Verlauf(leererZustand());
  const a = await quader();
  v.ausfuehren("Quader", mit(v.zustand, koerper("a", a)));
  const nachA = v.zustand;
  const r = await k.anfrage("rundung", { koerper: a, kanten: [(await k.anfrage("info", { handle: a })).kanten[0].tag], radius: 1 });
  v.ausfuehren("Rundung", mit(v.zustand, koerper("a", r.koerper)));
  v.ausfuehren("Verschieben", { ...v.zustand, szene: platzieren(v.zustand.szene, "a", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 15, 0, 0, 1]) });
  const ende = v.zustand;
  assert.ok(v.rueckgaengig() && v.rueckgaengig());
  assert.equal(v.zustand, nachA);
  assert.ok(v.rueckgaengig() && !v.rueckgaengig());
  assert.equal(v.zustand.szene.objekte.size, 0);
  assert.ok(v.wiederholen() && v.wiederholen() && v.wiederholen() && !v.wiederholen());
  assert.equal(v.zustand, ende);
  assert.deepEqual((v.zustand.szene.objekte.get("a") as { platzierung: number[] }).platzierung[12], 15);
});

await test("Unterschied per Identität: nur Geändertes neu zeichnen", () => {
  const z0 = mit(mit(leererZustand(), koerper("a", 1)), koerper("b", 2));
  const s1 = platzieren(z0.szene, "b", EINHEIT.map((x, i) => (i === 13 ? 5 : x)));
  const s2 = ohneObjekte(mitObjekt(s1, koerper("c", 3)), ["a"]);
  assert.deepEqual(unterschied(z0.szene, s2), { neu: ["c"], geaendert: ["b"], entfernt: ["a"] });
  assert.equal(z0.szene.objekte.get("b")!.platzierung[13], 0, "alte Momentaufnahme blieb unverändert");
});

await test("Reine Auswahlschritte werden zusammengefasst", () => {
  const v = new Verlauf(mit(leererZustand(), koerper("a", 1)));
  v.ausfuehren("Körper", mit(v.zustand, koerper("b", 2)));
  for (const id of ["a", "b", "a"]) v.ausfuehren("Auswahl", { ...v.zustand, auswahl: { objekte: [id], teile: [] } }, true);
  assert.deepEqual(v.zustand.auswahl.objekte, ["a"]);
  v.rueckgaengig(); // ein Schritt für alle drei Klicks
  assert.equal(v.zustand.auswahl.objekte.length, 0);
  assert.equal(v.zustand.szene.objekte.size, 2);
});

await test("Aufräumen: Kern behält genau, was Szene + Undo + Redo brauchen", async () => {
  await k.anfrage("aufraeumen", { lebend: [] });
  const v = new Verlauf(leererZustand());
  const a = await quader();
  v.ausfuehren("A", mit(v.zustand, koerper("a", a)));
  const b = await quader();
  v.ausfuehren("B", mit(v.zustand, koerper("a", b))); // a ersetzt, nur noch im Undo
  v.rueckgaengig();
  const c = await quader();
  v.ausfuehren("C", mit(v.zustand, koerper("c", c))); // Redo (b) verfällt
  await quader(); // Vorschau-Rest, gehört niemandem
  const r = await k.anfrage("aufraeumen", { lebend: v.lebendeHandles() });
  assert.deepEqual(new Set(v.lebendeHandles()), new Set([a, c]));
  assert.equal(r.verbleibend, 2);
  assert.equal(r.freigegeben, 2);
});

await test("Grenzen: Schritte und Speicher", () => {
  const v = new Verlauf(leererZustand(), { schritte: 5 });
  for (let i = 1; i <= 9; i++) v.ausfuehren(`S${i}`, mit(v.zustand, koerper(`o${i}`, i)));
  let zurueck = 0;
  while (v.rueckgaengig()) zurueck++;
  assert.equal(zurueck, 5);
  // 1 MB je Shape, 3 MB Budget für Shapes, die nur Undo noch hält
  const w = new Verlauf(leererZustand(), { bytes: 3 * 2 ** 20, groesse: () => 2 ** 20 });
  for (let i = 1; i <= 8; i++) w.ausfuehren(`T${i}`, mit(w.zustand, koerper("x", i))); // ersetzt x jedes Mal
  const nurUndo = w.lebendeHandles().filter((h) => h !== 8);
  assert.ok(nurUndo.length <= 3, `zu viel Undo-Speicher: ${nurUndo.length} Shapes`);
});

// ── Schema 2.1 / Matrizen ──────────────────────────────────────────────────────────────────────────────
const netzObjekt = (id: string, netz: NetzDaten, mehr: Partial<SzObjekt> = {}): SzObjekt =>
  ({ id, name: id, art: "netz", netz, platzierung: EINHEIT, sichtbar: true, gesperrt: false, druckbar: true, ...mehr }) as SzObjekt;
// Tetraeder 10 mm (V = 1000/6), Dreiecke nach außen
const tetraeder = (): NetzDaten => ({ positionen: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]), indizes: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) });

await test("Merkmale: basisHandle gehört zur Szene – Verlauf und Aufräumen halten ihn", async () => {
  await k.anfrage("aufraeumen", { lebend: [] });
  const q = await quader(20);
  const loch = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [10, 10, -1], achse: [0, 0, 1], radius: 3, hoehe: 22 } })).koerper;
  const b = (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [loch] })).koerper;
  const v = new Verlauf(leererZustand());
  v.ausfuehren("Bohrung", mit(v.zustand, koerper("g", b, { basisHandle: q })));
  assert.deepEqual(handlesVon(v.zustand.szene), [b, q]);
  const r = await k.anfrage("aufraeumen", { lebend: v.lebendeHandles() });
  assert.equal(r.verbleibend, 2, "Ergebnis und Basis bleiben, das Werkzeug geht");
  assert.ok((await lebt(q)) && (await lebt(b)) && !(await lebt(loch)));
  nah(await volumen(b), 8000 - Math.PI * 9 * 20, 1e-6, "basis − Werkzeug");
});

await test("Verlauf.ersetzen: Duplizieren + Verschieben ist ein Undo-Schritt, der Start bleibt", () => {
  const z0 = leererZustand();
  const v = new Verlauf(z0);
  const z1 = mit(z0, koerper("a", 1));
  v.ersetzen("Erstes", z1); // vor dem ersten Schritt: neuer Schritt, der Start wird nie ersetzt
  assert.ok(v.kannZurueck && v.naechsterZurueck === "Erstes");
  const z2 = mit(z1, koerper("b", 2));
  v.ausfuehren("Duplizieren", z2);
  v.rueckgaengig();
  v.wiederholen();
  const e = v.epoche;
  const z3 = { ...z2, szene: platzieren(z2.szene, "b", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1]) };
  v.ersetzen("Duplizieren + Verschieben", z3);
  assert.equal(v.zustand, z3);
  assert.equal(v.naechsterZurueck, "Duplizieren + Verschieben");
  assert.ok(v.epoche > e, "Epoche zählt (Aufräumen, Neuzeichnen)");
  assert.ok(!v.kannVor, "Redo verfällt");
  assert.ok(v.rueckgaengig());
  assert.equal(v.zustand, z1, "ein Schritt zurück nimmt beides");
  assert.ok(v.wiederholen());
  assert.equal(v.zustand, z3);
  // Ersetzen eines Auswahl-Schritts macht ihn zum echten Schritt (wird nicht mehr zusammengefasst)
  v.ausfuehren("Auswahl", { ...z3, auswahl: { objekte: ["a"], teile: [] } }, true);
  v.ersetzen("Verschieben", { ...z3, szene: platzieren(z3.szene, "a", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 7, 0, 1]) });
  v.ausfuehren("Auswahl", { ...v.zustand, auswahl: { objekte: ["b"], teile: [] } }, true);
  assert.ok(v.rueckgaengig() && v.zustand.szene.objekte.get("a")!.platzierung[13] === 7, "Auswahl nach dem Ersetzen ist ein eigener Schritt");
});

await test("Speichergrenze zählt Netze, die nur das Undo hält", () => {
  const mb = (): NetzDaten => ({ positionen: new Float32Array(3 * 43690), indizes: new Uint32Array(3 * 43690) }); // ≈ 1 MB
  const v = new Verlauf(leererZustand(), { bytes: 3 * 2 ** 20 }); // ohne Größen-Schätzer für Shapes
  const netze: NetzDaten[] = [];
  for (let i = 0; i < 8; i++) {
    netze.push(mb());
    v.ausfuehren(`N${i}`, mit(v.zustand, netzObjekt("n", netze[i])));
  }
  let schritte = 0;
  while (v.rueckgaengig()) schritte++;
  assert.ok(schritte <= 4 && schritte >= 3, `Undo-Schritte mit Netzen: ${schritte}`);
  // Geteilte Netze (Verschieben) kosten nichts extra
  const w = new Verlauf(leererZustand(), { bytes: 2 ** 20 });
  const eins = mb();
  w.ausfuehren("N", mit(w.zustand, netzObjekt("n", eins)));
  for (let i = 1; i <= 20; i++) w.ausfuehren(`V${i}`, { ...w.zustand, szene: platzieren(w.zustand.szene, "n", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i, 0, 0, 1]) });
  let alle = 0;
  while (w.rueckgaengig()) alle++;
  assert.equal(alle, 21);
});

await test("Gruppen: leer gewordene fallen beim Löschen weg, Mitglieder samt Untergruppen", () => {
  const g = (id: string, eltern?: string) => ({ id, name: id, offen: true, ...(eltern && { eltern }) });
  let s: Szene = { ...leereSzene(), gruppen: [g("satz"), g("teile", "satz"), g("leer"), g("unter", "teile"), g("frei")] };
  for (const [id, gruppe] of [["a", "teile"], ["b", "satz"], ["c", undefined], ["d", "frei"]] as const) s = mitObjekt(s, koerper(id, 1, gruppe ? { gruppe } : {}));
  s = mitObjekt(s, { id: "m", name: "m", art: "mass", massArt: "abstand", ziele: [{ objekt: "d", tag: 1 }, { objekt: "c", tag: 1 }], wert: 1, position: [0, 0, 0], platzierung: EINHEIT, sichtbar: true, gesperrt: false, gruppe: "frei" } as SzObjekt);
  assert.deepEqual(gruppenMitglieder(s, "satz"), ["a", "b"], "Untergruppe zählt mit");
  assert.deepEqual(gruppenMitglieder(s, "teile"), ["a"]);
  assert.deepEqual(gruppenMitglieder(s, "leer"), []);
  const s1 = ohneObjekte(s, ["c"]); // Maß m (Gruppe frei) fällt mit, d hält „frei“
  assert.equal(s1.gruppen, s.gruppen, "nichts leer geworden → gleiche Liste");
  assert.ok(!s1.objekte.has("m"));
  const s2 = ohneObjekte(s, ["a"]);
  assert.deepEqual(s2.gruppen.map((x) => x.id), ["satz", "leer", "frei"], "teile leer → weg, samt (schon leerer) Untergruppe; vorher leere bleibt");
  const s3 = ohneObjekte(s2, ["b"]);
  assert.deepEqual(s3.gruppen.map((x) => x.id), ["leer", "frei"]);
  const s4 = ohneObjekte(s, ["d", "c"]); // d und Maß m (beide „frei“)
  assert.deepEqual(s4.gruppen.map((x) => x.id), ["satz", "teile", "leer", "unter"]);
  // Kreis in den Gruppen (kaputte Datei) hängt nicht
  const kreis: Szene = { ...mitObjekt(leereSzene(), koerper("x", 1, { gruppe: "k1" })), gruppen: [g("k1", "k2"), g("k2", "k1")] };
  assert.deepEqual(gruppenMitglieder(kreis, "k2"), ["x"]);
  assert.deepEqual(ohneObjekte(kreis, ["x"]).gruppen, []);
  // Greifen-Stubs
  const ids = ["a", "b"];
  const erw = auswahlErweitern(s, ids);
  assert.deepEqual(erw, ids);
  assert.notEqual(erw, ids, "neue Liste");
  assert.equal(verbundKarte(s).size, 0);
});

await test("mathe: Drehung, Skalierung, Inverse, Säubern – exakt", () => {
  const z: Vec3 = [0, 0, 1];
  let m = EINS;
  for (let i = 0; i < 4; i++) m = matMal(drehung(z, 90), m);
  assert.deepEqual(m, EINS, "4 × 90° = EINS");
  assert.deepEqual(anwenden(drehung(z, 90, [10, 0, 0]), [20, 0, 0]), [10, 10, 0], "um einen Punkt, exakt");
  let a = EINS;
  for (let i = 0; i < 8; i++) a = matMal(drehung(z, 45), a);
  assert.notDeepEqual(a, EINS, "ohne Säubern bleibt Rauschen");
  assert.deepEqual(saeubern(a), EINS, "8 × 45° + saeubern = EINS");
  assert.deepEqual(drehung([0, 0, -1], 90), drehung(z, -90), "Achse umdrehen = Winkel umdrehen");
  assert.deepEqual(drehung([0, 0, 2], 360), EINS);
  // Inverse: auch ungleichmäßig skaliert, geschert, gespiegelt
  const schief: Matrix4 = [2, 0.3, 0, 0, 0, 1, 0.1, 0, 0.2, 0, -3, 0, 5, -7, 9, 1];
  for (const x of [schief, matMal(drehung([1, 2, 3], 37, [4, 5, 6]), skalierung(2.5, [1, 1, 1])), drehung([1, 1, 0], 123)]) {
    const e = matMal(x, invers(x));
    e.forEach((v, i) => nah(v, EINS[i], 1e-12, `M·M⁻¹[${i}]`));
  }
  assert.throws(() => invers([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]), /nicht umkehrbar/);
  assert.deepEqual(anwenden(skalierung(2, [1, 1, 1]), [2, 1, 1]), [3, 1, 1]);
  assert.equal(ohneDrehung(matMal(skalierung(2), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1])), 2);
  assert.equal(ohneDrehung(drehung(z, 90)), null);
  assert.equal(ohneDrehung(skalierung(-1)), null, "Punktspiegelung ist nicht „ohne Drehung“");
  // Säubern: ungleichmäßige Skalierung bleibt, Spiegelung bleibt gespiegelt, Verschiebung wird nur gerundet
  const ungleich: Matrix4 = [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1 + 0.2, 0, 0, 1];
  assert.deepEqual(saeubern(ungleich), ungleich);
  // Kleine, deutlich ungleiche Achsen sind nicht „gleichmäßig“ (relativ zum eigenen Maßstab prüfen)
  const klein: Matrix4 = [0.001, 0, 0, 0, 0, 0.0014, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, 1];
  assert.deepEqual(saeubern(klein), klein);
  const kleinGedreht = matMal(drehung([1, 2, 3], 30), skalierung(0.001)).map((v, i) => (i === 0 ? v + 1e-17 : v));
  const ks = saeubern(kleinGedreht);
  assert.ok(istStarrOderGleichmaessig(ks, 1e-14), "kleiner gleichmäßiger Maßstab wird orthonormiert");
  nah(Math.hypot(ks[0], ks[1], ks[2]), 0.001, 1e-12, "Maßstab 0,001 bleibt");
  const spiegel = matMal(drehung([1, 1, 1], 45), [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const ss = saeubern(spiegel.map((v, i) => (i < 11 && i % 4 !== 3 ? v + 1e-10 : v)));
  const det = (q: Matrix4) => q[0] * (q[5] * q[10] - q[9] * q[6]) - q[4] * (q[1] * q[10] - q[9] * q[2]) + q[8] * (q[1] * q[6] - q[5] * q[2]);
  nah(det(ss), -1, 1e-12, "det nach Säubern");
  assert.ok(istStarrOderGleichmaessig(ss, 1e-14), "orthonormal");
  assert.ok(!drehung(z, 180).some((v) => Object.is(v, -0)) && !saeubern(a).some((v) => Object.is(v, -0)), "kein −0");
});

await test(`istStarrOderGleichmaessig stimmt mit einbacken überein (${kernArt})`, async () => {
  const q = await quader(10);
  const r = drehung([1, 2, 3], 37, [4, 5, 6]);
  const rausch = (m: Matrix4, e: number) => m.map((v, i) => (i < 11 && i % 4 !== 3 ? v + e * ((i % 3) - 1) : v));
  const faelle: [string, Matrix4][] = [
    ["starr", r],
    ["gleichmäßig 2,5", matMal(r, skalierung(2.5))],
    ["gespiegelt", matMal(r, [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])],
    ["Rauschen 1e-13", rausch(r, 1e-13)],
    ["Rauschen 1e-6", rausch(r, 1e-6)],
    ["ungleichmäßig", [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]],
    ["geschert", [1, 0, 0, 0, 0.1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]],
    ["nicht affin", [1, 0, 0, 0.1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]],
    ["8 × 45° gesäubert", saeubern(Array.from({ length: 8 }).reduce<Matrix4>((m) => matMal(drehung([0, 1, 1], 45), m), EINS))],
  ];
  for (const [name, m] of faelle) {
    const kern = await k.anfrage("einbacken", { handle: q, matrix: m }).then(() => true, () => false);
    assert.equal(istStarrOderGleichmaessig(m), kern, `${name}: mathe ${istStarrOderGleichmaessig(m)}, Kern ${kern}`);
  }
});

// Nur der WASM-Kern merkt sich info je Shape (Shapes sind unveränderlich). Die Wächter der Verträge („Eingabekörper
// bleibt unverändert“, Dauerlauf) fragen darum mit frisch – würde frisch das Gemerkte zurückgeben, sähen sie nie, dass eine
// Anfrage ein Eingabe-Shape doch verändert hat. Hier wird der Körper hinter dem Merkzettel ausgetauscht.
if (kernArt === "wasm")
  await test("WASM-Kern: info mit frisch rechnet am Gemerkten vorbei, info ohne frisch liefert das Gemerkte – ein hinter dem Merkzettel veränderter Körper fällt nur frisch auf", async () => {
    const a = await quader(10), b = await quader(20);
    const eintraege = (k as unknown as { eintraege: Map<Handle, { form: unknown }> }).eintraege;
    nah((await k.anfrage("info", { handle: a })).volumen, 1000, 1e-9, "gemerkt");
    const eigene = eintraege.get(a)!.form;
    eintraege.get(a)!.form = eintraege.get(b)!.form; // „a“ hat sich verändert, ohne dass der Merkzettel es weiß
    try {
      nah((await k.anfrage("info", { handle: a, frisch: true })).volumen, 8000, 1e-9, "frisch rechnet die Form neu");
      nah((await k.anfrage("info", { handle: a })).volumen, 1000, 1e-9, "ohne frisch bleibt es beim Gemerkten");
    } finally {
      eintraege.get(a)!.form = eigene;
    }
    nah((await k.anfrage("info", { handle: a, frisch: true })).volumen, 1000, 1e-9, "wieder die eigene Form");
  });

// ── Projekt 2.1 mit echtem Kern ───────────────────────────────────────────────────────────────────────
const zipJson = (d: Uint8Array) => JSON.parse(strFromU8(unzipSync(d)["Metadata/formwerk.json"]));
const mitJson = (d: Uint8Array, f: (p: { objekte: Record<string, unknown>[] }) => void) => {
  const teile = unzipSync(d);
  const p = zipJson(d);
  f(p);
  teile["Metadata/formwerk.json"] = strToU8(JSON.stringify(p));
  return zipSync(teile);
};
// Vergleich ohne Prüfsummen und BREP-Format (fwkern schreibt ein brep-text-Projekt als brep-bin zurück)
const ohneHash = (objekte: Record<string, unknown>[]) =>
  JSON.stringify(objekte, (schluessel, wert) => (schluessel === "hash" ? "…" : schluessel === "format" && String(wert).startsWith("brep-") ? "brep" : wert));
// „Halter“ der Fixtures: Quader 30 × 20 × 10, die vier oberen Kanten mit r = 1,5 gerundet (Gehrung an den Ecken):
// V = 6000 − (1 − π/4)·r²·U + 8·r³·(5/6 − π/4), U = 100 (Umfang oben)
const V_HALTER = 6000 - (1 - Math.PI / 4) * 1.5 ** 2 * 100 + 8 * 1.5 ** 3 * (5 / 6 - Math.PI / 4);

await test(`Alte Projekte (0.3.1 / 0.4.0) laden über die Migration (Format 2 → 3) und speichern gleich (${kernArt})`, async () => {
  // Beide Kerne lesen brep-text und brep-bin (der WASM-Kern inzwischen auch brep-bin – vorher nur brep-text)
  const fixtures = ["projekt-0.3.1", "projekt-0.4.0", "projekt-0.4.0-nativ"];
  for (const f of fixtures) {
    const datei = new Uint8Array(readFileSync(new URL(`./daten/${f}.3mf`, import.meta.url)));
    const alt = zipJson(datei);
    const szene = await projektLesen(datei);
    // druckerfrei: wie in der Datei bis auf die Migration – ohne den Pseudo-Erzeuger zylinder v1, ohne drucker/material
    // an Körpern
    const erwartet = alt.objekte.map((o: Record<string, unknown> & { erzeuger?: { art: string } }) => {
      const x = structuredClone(o);
      if (x.erzeuger?.art === "zylinder") delete x.erzeuger;
      if (x.art === "koerper" || x.art === "netz") delete x.drucker, delete x.material;
      return x;
    });
    // Jedes Objekt wie in der Datei (statt shape das Handle)
    assert.deepEqual([...szene.objekte.keys()], alt.objekte.map((o: { id: string }) => o.id), f);
    for (const o of erwartet) {
      const { shape: _s, ...rest } = o;
      const { handle: _h, ...sz } = szene.objekte.get(o.id) as SzObjekt & { handle?: number };
      assert.deepEqual(sz, rest, `${f}: ${o.id}`);
    }
    assert.deepEqual([szene.gruppen, szene.komponenten, szene.variablen], [alt.gruppen, alt.komponenten, alt.variablen]);
    const h = (id: string) => (szene.objekte.get(id) as { handle: Handle }).handle;
    assert.equal(h("k1"), h("k3"), "gleiches Shape, gleiche Tags → ein Handle");
    nah(await volumen(h("k1")), V_HALTER, 1e-9, `${f}: Halter`);
    nah(await volumen(h("k2")), Math.PI * 25 * 12, 1e-9, `${f}: Bolzen`);
    nah((await k.anfrage("info", { handle: h("f1") })).flaeche, 16 * Math.PI, 1e-6, `${f}: Scheibe`);
    // Wieder speichern: alles gleich bis auf die Prüfsummen (der Kern schreibt das BREP neu)
    const neu = zipJson(await projektSchreiben(alsZustand(szene)));
    assert.equal(ohneHash(neu.objekte), ohneHash(erwartet), `${f}: Objekte`);
    assert.equal(neu.manifest.version, 3, `${f}: geschrieben wird Format 3`);
    assert.deepEqual(verworfeneFelder(neu, projektPruefen(neu)), [], `${f}: was diese Version schreibt, kennt sie auch (kein Hinweis „neuere Version“)`);
    assert.deepEqual([neu.gruppen, neu.komponenten, neu.variablen], [alt.gruppen, alt.komponenten, alt.variablen]);
  }
});

await test(`Roundtrip 2.1: basis, Merkmal, Netz, Druckhilfe, unbekannter Erzeuger (${kernArt})`, async () => {
  const q = await quader(20);
  const loch = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [10, 10, -1], achse: [0, 0, 1], radius: 3, hoehe: 22 } })).koerper;
  const b = (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [loch] })).koerper;
  const mantel = (await k.anfrage("info", { handle: b })).flaechen.filter((f) => f.typ === "zylinder").map((f) => f.tag);
  assert.equal(mantel.length > 0, true);
  const zukunft = { zukunft: { a: [1, { c: 2, b: 1 }] }, art: "gehaeuse", parameter: { breite: 20, liste: '{"teile":[{"x":1}],"v":1}' }, version: 42, satz: { id: "s1", rolle: "boden", partner: ["h"], neu: true } };
  const merkmal = { id: "m1", art: "bohrung", version: 1, parameter: { groesse: "M6", d_schaft: 6 }, orte: [{ p: [10, 10, 20], achse: [0, 0, 1], x: [1, 0, 0], tiefe: 20, anker: { bezug: "deckel", u: 10, v: 10, richtung: [0, 0, 1] } }], flaechen: mantel };
  const tet = tetraeder();
  let s = leereSzene();
  s = mitObjekt(s, koerper("g", b, { basisHandle: q, erzeuger: zukunft, merkmale: [merkmal], druckOben: [0, 0, -1], einheit: "u1", einlagen: [{ id: "e1", art: "magnet", mitte: [5, 5, 2], achse: [0, 0, 1], unten: -1, oben: 1, eingeschlossen: true, parameter: { d: 6 } }] } as Partial<SzObjekt>));
  s = mitObjekt(s, koerper("h", q, { name: "Rohling" }));
  s = mitObjekt(s, koerper("o", q, { druckbar: false, einheit: "u1" } as Partial<SzObjekt>));
  s = mitObjekt(s, netzObjekt("n1", tet, { druckOben: [0, 1, 0] } as Partial<SzObjekt>));
  s = mitObjekt(s, netzObjekt("n2", tet, { platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 30, 0, 0, 1], druckbar: false }));
  const datei = await projektSchreiben(alsZustand(s));
  const teile = unzipSync(datei);
  const p = zipJson(datei);
  const dateienUnter = (pfad: string) => Object.keys(teile).filter((x) => x.startsWith(pfad));
  // Dateien: was diese Version schreibt, kennt sie auch – beim Lesen streift das Schema kein Feld ab
  assert.deepEqual(verworfeneFelder(p, projektPruefen(p)), []);
  assert.equal(dateienUnter("Formwerk/netze/").length, 1, "gleiches Netz nur einmal");
  assert.equal(dateienUnter("Formwerk/shapes/").length, 2, "q (Basis von g, Shape von h und o) nur einmal, dazu b");
  const g = p.objekte.find((o: { id: string }) => o.id === "g");
  assert.equal(g.basis.hash, p.objekte.find((o: { id: string }) => o.id === "h").shape.hash);
  assert.equal(JSON.stringify(g.erzeuger), JSON.stringify(zukunft), "Erzeuger bitgleich geschrieben");
  assert.deepEqual(p.objekte.find((o: { id: string }) => o.id === "n1").netz, { hash: p.objekte.find((o: { id: string }) => o.id === "n2").netz.hash, format: "netz-f32", punkte: 4, dreiecke: 4 });
  // Slicer-Netz: g, h und das sichtbare druckbare Netz n1 – nicht o (Druckhilfe), nicht n2 (nicht druckbar)
  assert.equal(strFromU8(teile["3D/3dmodel.model"]).match(/<object /g)?.length, 3);

  const z = await projektLesen(datei);
  const gz = z.objekte.get("g") as SzObjekt & { art: "koerper" };
  assert.equal(gz.basisHandle, (z.objekte.get("h") as { handle: Handle }).handle, "basis und gleiches Shape → ein Handle");
  nah(await volumen(gz.basisHandle!), 8000, 1e-9, "basis");
  nah(await volumen(gz.handle), 8000 - Math.PI * 9 * 20, 1e-6, "Ergebnis");
  assert.equal(JSON.stringify(gz.erzeuger), JSON.stringify(zukunft), "Erzeuger bitgleich gelesen");
  assert.deepEqual(gz.merkmale, [merkmal]);
  assert.deepEqual([gz.druckOben, gz.einheit, gz.einlagen?.[0].id], [[0, 0, -1], "u1", "e1"]);
  assert.deepEqual([(z.objekte.get("o") as SzObjekt & { art: "koerper" }).druckbar, (z.objekte.get("o") as SzObjekt & { art: "koerper" }).einheit], [false, "u1"]);
  const n1 = z.objekte.get("n1") as SzObjekt & { art: "netz" };
  const n2 = z.objekte.get("n2") as SzObjekt & { art: "netz" };
  assert.equal(n1.netz, n2.netz, "ein Netz im Speicher");
  assert.deepEqual([...n1.netz.positionen], [...tet.positionen]);
  assert.deepEqual([...n1.netz.indizes], [...tet.indizes]);
  assert.deepEqual(handlesVon(z), [gz.handle, gz.basisHandle, gz.basisHandle, gz.basisHandle]);
  // Zweites Speichern: dieselben Objekte (bis auf neu geschriebene BREP-Prüfsummen), der Erzeuger bitgleich
  const p2 = zipJson(await projektSchreiben(alsZustand(z)));
  assert.equal(ohneHash(p2.objekte), ohneHash(p.objekte));
  assert.equal(JSON.stringify(p2.objekte.find((o: { id: string }) => o.id === "g").erzeuger), JSON.stringify(zukunft));
});

await test("Netz: fehlt, beschädigt, passt nicht; Kodierung prüft", async () => {
  const datei = await projektSchreiben(alsZustand({ ...leereSzene(), objekte: new Map([["n", netzObjekt("n", tetraeder())]]) }));
  const pfad = Object.keys(unzipSync(datei)).find((x) => x.startsWith("Formwerk/netze/"))!;
  const ohne = unzipSync(datei);
  delete ohne[pfad];
  await assert.rejects(projektLesen(zipSync(ohne)), /Netz [0-9a-f]{8} fehlt im Projekt/);
  const kaputt = unzipSync(datei);
  kaputt[pfad] = kaputt[pfad].slice();
  kaputt[pfad][20] ^= 1;
  await assert.rejects(projektLesen(zipSync(kaputt)), /beschädigt \(Prüfsumme\)/);
  await assert.rejects(projektLesen(mitJson(datei, (p) => ((p.objekte[0].netz as { dreiecke: number }).dreiecke = 5))), /passt nicht zu n/);
  assert.throws(() => netzKodieren({ positionen: new Float32Array(9), indizes: new Uint32Array([0, 1, 3]) }), /Index außerhalb/);
  assert.throws(() => netzKodieren({ positionen: new Float32Array([0, 0, Number.NaN]), indizes: new Uint32Array([0, 0, 0]) }), /endliche/);
  assert.throws(() => netzDekodieren(new Uint8Array(13)), /Kennung|Länge/);
  const t = netzKodieren(tetraeder());
  assert.deepEqual([...netzDekodieren(t).indizes], [...tetraeder().indizes]);
  assert.throws(() => netzDekodieren(t.subarray(0, t.length - 4)), /Länge/);
});

await test(`Gleiche Bytes, andere Tags → zwei Handles mit ihren Tags (${kernArt})`, async () => {
  const q = await quader(10);
  const datei = await projektSchreiben(mit(mit(leererZustand(), koerper("a", q)), koerper("b", q)));
  const umgetaggt = mitJson(datei, (p) => {
    const shape = p.objekte[1].shape as { flaechenTags: number[]; kantenTags: number[] };
    shape.flaechenTags = shape.flaechenTags.map((t) => t + 1000);
    shape.kantenTags = shape.kantenTags.map((t) => t + 1000);
  });
  const z = await projektLesen(umgetaggt);
  const [a, b] = ["a", "b"].map((id) => (z.objekte.get(id) as { handle: Handle }).handle);
  assert.notEqual(a, b);
  const tags = async (h: Handle) => (await k.anfrage("info", { handle: h })).flaechen.map((f) => f.tag).sort((x, y) => x - y);
  assert.deepEqual((await tags(b)).map((t) => t - 1000), await tags(a));
});

await test("Basis ohne Merkmale wird nicht geschrieben (statt das Speichern scheitern zu lassen)", async () => {
  const q = await quader(10);
  const r = await quader(12);
  const p = zipJson(await projektSchreiben(mit(leererZustand(), koerper("x", q, { basisHandle: r, merkmale: [] } as Partial<SzObjekt>))));
  assert.equal(p.objekte[0].basis, undefined);
  assert.equal(Object.keys(unzipSync(await projektSchreiben(mit(leererZustand(), koerper("x", q, { basisHandle: r } as Partial<SzObjekt>))))).filter((x) => x.startsWith("Formwerk/shapes/")).length, 1);
});

// Zuletzt (löst die App-Aufräumrunde aus): app/zustand reicht `ersetzen` an den Verlauf durch
await test("App-Zustand: uebernehmen {ersetzen} ist ein Schritt", () => {
  app.laden(leererZustand());
  const z1 = mit(leererZustand(), koerper("a", 1));
  app.uebernehmen("Duplizieren", z1);
  const z2 = { ...z1, szene: platzieren(z1.szene, "a", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1]) };
  app.uebernehmen("Duplizieren + Verschieben", z2, false, { ersetzen: true });
  assert.equal(app.zustand.value, z2);
  assert.equal(app.schrittName.value.zurueck, "Duplizieren + Verschieben");
  assert.ok(app.rueckgaengig());
  assert.equal(app.zustand.value.szene.objekte.size, 0, "ein Undo nimmt beides");
  assert.ok(!app.kannZurueck.value);
});

// Der Kern der App-Zustände ist hier eine Attrappe, die jede Anfrage mitschreibt: so lässt sich prüfen, was zustand.ts
// wann an den Kern schickt (Sichern, Aufräumen), ohne die Handles der anderen Tests zu berühren
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function mitAttrappe<T>(antwort: (art: string, daten: unknown) => Promise<unknown> | unknown, f: () => Promise<T>): Promise<T> {
  await pause(80); // ein vom Test davor geplantes Aufräumen ist durch, bevor die Attrappe eintritt
  app.kernSetzen({ anfrage: async (art: string, daten: unknown) => antwort(art, daten) } as unknown as KernV2);
  try {
    return await f();
  } finally {
    app.laden(leererZustand());
    await pause(80); // das dabei geplante Aufräumen gehört noch der Attrappe
    app.kernSetzen(k);
  }
}

await test("App-Zustand: Aufräumen wartet auf jede offene Anfrage – das Handle einer noch laufenden Anfrage kennt der Verlauf noch nicht und darf nicht frei werden", async () => {
  const log: string[] = [];
  let gesehen: string[] = [];
  await mitAttrappe(
    async (art) => {
      log.push(`${art}:start`);
      if (art === "lesen") await pause(250);
      log.push(`${art}:ende`);
      return art === "lesen" ? { handle: 7 } : {};
    },
    async () => {
      const lesen = app.k().anfrage("lesen", { daten: new Uint8Array(1), format: "brep-bin" } as never);
      app.aufraeumenPlanen();
      await lesen;
      for (let i = 0; i < 100 && !log.includes("aufraeumen:ende"); i++) await pause(20);
      gesehen = [...log]; // danach räumt mitAttrappe selbst noch einmal auf
    },
  );
  assert.deepEqual(gesehen, ["lesen:start", "lesen:ende", "aufraeumen:start", "aufraeumen:ende"], "das Aufräumen lief, während „lesen“ noch offen war");
});

await test("App-Zustand: ein Schritt sichert alle neuen Handles, nicht nur das erste – und ein gescheitertes Sichern wird beim nächsten Schritt wiederholt (bis dahin gilt das Handle als unbestätigt)", async () => {
  const gesendet: Handle[][] = [];
  let platteVoll = true;
  await mitAttrappe(
    async (art, daten) => {
      if (art !== "sichern") return {};
      gesendet.push([...(daten as { handles: Handle[] }).handles].sort((a, b) => a - b));
      if (platteVoll) throw new Error("Platte voll");
      return { gesichert: gesendet.at(-1)!.length };
    },
    async () => {
      app.laden(leererZustand());
      app.uebernehmen("Zwei Körper", mit(mit(app.zustand.value, koerper("p", 9001)), koerper("q", 9002)));
      await pause(30);
      assert.deepEqual(gesendet, [[9001, 9002]], "beide neuen Handles gehen in einer Anfrage ans Sichern");
      assert.deepEqual(app.unbestaetigt([9001, 9002]), [9001, 9002], "gescheitert: noch nicht bestätigt");
      platteVoll = false;
      app.uebernehmen("Dritter Körper", mit(app.zustand.value, koerper("r", 9003)));
      await pause(30);
      assert.deepEqual(gesendet.at(-1), [9001, 9002, 9003], "die gescheiterten Handles kommen mit dem nächsten Schritt noch einmal");
      assert.deepEqual(app.unbestaetigt([9001, 9002, 9003]), [], "jetzt bestätigt");
      const anzahl = gesendet.length;
      app.uebernehmen("Verschoben", { ...app.zustand.value, szene: platzieren(app.zustand.value.szene, "r", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1]) });
      await pause(30);
      assert.equal(gesendet.length, anzahl, "bestätigte Handles werden nicht noch einmal gesichert");
    },
  );
});

// Dateien: eine Datei mit Angaben, die diese Version nicht kennt (neuere Formwerk-Version, gleiches Format)
await test(`Projekt aus einer neueren Formwerk-Version (${kernArt}): lädt alles Bekannte, der Hinweis nennt, was beim Speichern verloren ginge – ohne das Fremde löst dieselbe Datei nichts aus`, async () => {
  let s = leereSzene();
  s = mitObjekt(s, koerper("k", await quader(12), { name: "Klotz" }));
  s = mitObjekt(s, netzObjekt("n", tetraeder()));
  const datei = await projektSchreiben(alsZustand(s));
  // von dieser Version geschrieben: nichts
  const eigen = await projektLesen(datei);
  app.laden(alsZustand(eigen));
  assert.equal(neuereVersion.value, null);
  assert.equal(projektMeldung(eigen), null);
  // dieselbe Datei, wie eine neuere Version sie schriebe: Feld am Körper, Feld am Projekt, eigene Datei im Container
  const teile = unzipSync(datei);
  const p = zipJson(datei);
  p.objekte[0].glanz = 0.5;
  p.beleuchtung = { art: "studio" };
  const z = await projektLesen(zipSync({ ...teile, "Metadata/formwerk.json": strToU8(JSON.stringify(p)), "Formwerk/extras.json": strToU8("{}") }));
  assert.deepEqual([...z.objekte.keys()], ["k", "n"], "geladen wird trotzdem alles, was diese Version kennt");
  nah(await volumen((z.objekte.get("k") as { handle: Handle }).handle), 12 ** 3, 1e-9, "Klotz");
  assert.equal(neuereVersion.value, null, "erst das Laden setzt den Hinweis");
  app.laden(alsZustand(z));
  // In Node-Tests heißt diese Version „dev“ (nicht vergleichbar): der Hinweis nennt die Angaben ohne Versionsvergleich
  const hinweis = "Dieses Projekt enthält 3 Angaben, die diese Formwerk-Version nicht kennt (objekte[0].glanz, beleuchtung, Formwerk/extras.json). Beim Speichern über die Datei gingen sie verloren. „Speichern unter …“ lässt das Original unverändert.";
  assert.deepEqual(neuereVersion.value, { text: hinweis });
  assert.equal(projektMeldung(z), hinweis);
  assert.equal(projektMeldung(z), null, "die Meldung kommt einmal");
  // Speichern schreibt nur, was diese Version kennt – darum die Rückfrage vor dem Überschreiben (app/projekt.ts)
  const wieder = unzipSync(await projektSchreiben(app.zustand.peek()));
  assert.deepEqual([zipJson(zipSync(wieder)).beleuchtung, zipJson(zipSync(wieder)).objekte[0].glanz, wieder["Formwerk/extras.json"]], [undefined, undefined, undefined]);
  // ein anderes Projekt (Neu, Öffnen): der Hinweis ist weg
  app.laden(leererZustand());
  assert.equal(neuereVersion.value, null);
});

// Beschädigtes oder fehlendes Shape beim Öffnen: Meldung, Szene danach, Reste im Kern.
// Zwei Körper: a wird zuerst gelesen (Handle im Kern), b ist der kaputte – so fiele ein Rest von a auf.
const handleZahl = async () => {
  let vorher = -1;
  for (;;) {
    const jetzt = (await k.anfrage("status", {})).handles;
    if (jetzt === vorher) return jetzt;
    vorher = jetzt;
    await new Promise((r) => setTimeout(r, 120)); // ein geplantes Aufräumen (app/zustand) abwarten
  }
};
const sha256Hex = async (d: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", d as Uint8Array<ArrayBuffer>))].map((b) => b.toString(16).padStart(2, "0")).join("");
// erwartetRot: das heutige Verhalten ist falsch; die Bedingungen des richtigen Verhaltens (Meldung nennt das Shape, keine
// Reste) sind geschrieben und müssen noch scheitern – wird der Fall behoben, schlägt der Test an und die Marke fällt weg.
type Shapeprobe = { name: string; erwartet: RegExp; erwartetRot?: string; aendern: (teile: Record<string, Uint8Array>, pfadB: string, p: { objekte: { shape: { hash: string } }[] }) => Promise<void> | void };
const shapeproben: Shapeprobe[] = [
  { name: "Bytes passen nicht zur Prüfsumme", erwartet: /^Shape [0-9a-f]{8} ist beschädigt \(Prüfsumme\)$/, aendern: (t, pf) => { t[pf] = t[pf].slice(); t[pf][t[pf].length >> 1] ^= 1; } },
  { name: "Shape fehlt im Projekt", erwartet: /^Shape [0-9a-f]{8} fehlt im Projekt$/, aendern: (t, pf) => { delete t[pf]; } },
  { name: "Shape ist leer", erwartet: /^Shape [0-9a-f]{8} ist beschädigt \(Prüfsumme\)$/, aendern: (t, pf) => { t[pf] = new Uint8Array(0); } },
  {
    name: "Kern kann die Bytes nicht lesen (Prüfsumme stimmt)",
    erwartet: /^Shape [0-9a-f]{8} lässt sich nicht lesen \(beschädigt\)$/,
    aendern: async (t, pf, p) => {
      const muell = strToU8("das ist kein B-Rep, nur Text ".repeat(20));
      const hash = await sha256Hex(muell);
      delete t[pf];
      t[`Formwerk/shapes/${hash}.brep`] = muell;
      p.objekte[1].shape.hash = hash;
    },
  },
];
for (const probe of shapeproben) {
  await test(`Öffnen mit kaputtem Shape (${kernArt}): ${probe.name} – Meldung, Szene bleibt, keine Reste im Kern`, async () => {
    // Erst ein noch geplantes Aufräumen der App abwarten (der vorige Test lud eine Szene): es liefe sonst, während die
    // beiden Körper hier außerhalb der Szene leben, und gäbe sie frei, bevor projektSchreiben sie liest
    await handleZahl();
    const z0 = mit(mit(leererZustand(), koerper("a", await quader(10))), koerper("b", await quader(12)));
    const datei = await projektSchreiben(z0);
    const pfadB = `Formwerk/shapes/${zipJson(datei).objekte[1].shape.hash}.brep`;
    const teile = unzipSync(datei);
    const p = zipJson(datei);
    await probe.aendern(teile, pfadB, p);
    teile["Metadata/formwerk.json"] = strToU8(JSON.stringify(p));
    const kaputtDatei = zipSync(teile);

    // Vorherige Szene: ein anderes Projekt, das schon offen ist
    const vorherDatei = await projektSchreiben(mit(leererZustand(), koerper("alt", await quader(7))));
    app.laden(alsZustand(await projektLesen(vorherDatei)));
    const offenVorher = app.zustand.peek();
    const meldungVorher = meldung.value;
    const hinweisVorher = neuereVersion.value;
    const handleVorher = await handleZahl();

    let fehler: unknown;
    await projektOeffnenAus({ name: "kaputt.3mf", pfad: "/tmp/kaputt.3mf", daten: kaputtDatei }).catch((f) => (fehler = f));
    assert.ok(fehler instanceof Error, "das Öffnen scheitert mit einem Fehler");
    assert.doesNotMatch(fehler.message, /undefined|\[object|at .*\.(ts|js):\d+/, "Meldung ohne Rohtext oder Stapel");
    console.log(`    Meldung: ${fehler.message.split("\n")[0]}`);
    if (!probe.erwartetRot) assert.match(fehler.message, probe.erwartet);

    assert.equal(app.zustand.peek(), offenVorher, "die vorherige Szene bleibt unverändert offen");
    assert.deepEqual([...app.zustand.peek().szene.objekte.keys()], ["alt"]);
    assert.equal(meldung.value, meldungVorher, "nichts Halbes gemeldet");
    assert.equal(neuereVersion.value, hinweisVorher);
    nah(await volumen((app.zustand.peek().szene.objekte.get("alt") as { handle: Handle }).handle), 343, 1e-9, "das alte Shape lebt noch");
    const handleDanach = await k.anfrage("status", {}).then((s) => s.handles);
    const text = fehler.message;
    const richtig = () => {
      assert.match(text, /Shape [0-9a-f]{8} (ist beschädigt|fehlt im Projekt|lässt sich nicht lesen)/, "Meldung nennt das Shape und sagt, was damit ist");
      assert.equal(handleDanach, handleVorher, `im Kern bleiben keine Reste (Handles ${handleVorher} → ${handleDanach})`);
    };
    if (!probe.erwartetRot) richtig();
    else {
      assert.throws(richtig, assert.AssertionError, `erwartet rot (${probe.erwartetRot}) – ist es jetzt grün, die Marke entfernen`);
      console.log(`    ERWARTET ROT: ${probe.erwartetRot} (Handles ${handleVorher} → ${handleDanach})`);
    }
    // Der Rest ist kein Dauerschaden: das nächste Aufräumen gibt ihn frei
    app.aufraeumenPlanen();
    assert.equal(await handleZahl(), handleVorher, "nach dem nächsten Aufräumen ist der Kern wieder sauber");
  });
}

console.log(`\nAlle ${n} Szene-Tests bestanden (${kernArt}).`);
process.exit(0);
