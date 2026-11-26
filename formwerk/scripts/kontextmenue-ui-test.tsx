// Kontextmenü ohne Browser: In Werkstatt, Werkbank und Klassisch stehen die gewohnten Einträge an ihren alten Plätzen und die
// Werkzeuge, die zur Auswahl passen (bei zwei Körpern Verbinden, Abziehen in beide Richtungen, gemeinsamen Teil behalten),
// folgen nach einem Trenner darunter. In „Geführt“ stehen die Werkzeuge oben, mit ihren Alltagsnamen.
//   vite build --ssr scripts/kontextmenue-ui-test.tsx --outDir .ui-test/kontextmenue --emptyOutDir && node .ui-test/kontextmenue/kontextmenue-ui-test.js
import assert from "node:assert/strict";
import { render } from "preact-render-to-string";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { SzObjekt, Zustand } from "../src/szene/szene.ts";

const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });

const R = await import("../src/befehle/rahmen.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { ausfuehrungSetzen } = await import("../src/befehle/register.ts");
const { kernBereit, laden, zustand } = await import("../src/app/zustand.ts");
const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
const { KontextMenue, kontextMenueOeffnen, kontextMenueSchliessen, objektEintraege } = await import("../src/app/ui/Kontextmenue.tsx");
katalogAnmelden();
R.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => zustand.peek() as Zustand, uebernehmen: () => {} });

// Werkzeuge als gebaut melden und festhalten, mit welcher Auswahl sie anlaufen
const gestartet: { id: string; auswahl: string[] }[] = [];
for (const id of ["koerper.vereinen", "koerper.abziehen", "koerper.schneiden", "koerper.loch", "koerper.bohrung", "bearbeiten.schale", "bearbeiten.ausschnitt"])
  ausfuehrungSetzen(id, async (k) => void gestartet.push({ id, auswahl: [...k.zustand().auswahl.objekte] }));

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  kontextMenueSchliessen();
  gestartet.length = 0;
  n++;
  console.log(`✓ ${name}`);
};

const teil = (id: string, name: string, extra: Partial<SzObjekt> = {}): SzObjekt =>
  ({ id, name, art: "koerper", handle: 1, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...extra }) as unknown as SzObjekt;
const zeigen = (auswahl: string[], ...objekte: SzObjekt[]) =>
  laden({ szene: { objekte: new Map(objekte.map((o) => [o.id, o])), gruppen: [], komponenten: [], variablen: [] }, auswahl: { objekte: auswahl, teile: [] } });
type Liste = ReturnType<typeof objektEintraege>;
const namen = (l: Liste) => l.map((x) => (x === "—" ? "—" : x.name));
const eintrag = (l: Liste, testid: string) => l.find((x) => x !== "—" && x.testid === testid) as Exclude<Liste[number], "—">;
const heutige = ["Sperren", "Ausblenden", "—", "Duplizieren", "Löschen"];

await test("Zwei Körper gewählt: Teile verbinden, beide Abzieh-Richtungen, gemeinsamen Teil behalten, Trenner – dann die bisherigen Einträge in alter Reihenfolge", () => {
  zeigen(["a", "b"], teil("a", "Platte"), teil("b", "Stift"));
  const l = objektEintraege("a");
  assert.deepEqual(namen(l), [...heutige, "—", "Teile verbinden", "„Stift“ von „Platte“ abziehen", "„Platte“ von „Stift“ abziehen", "Nur den gemeinsamen Teil behalten"]);
  assert.deepEqual(
    l.map((x) => (x === "—" ? "—" : x.testid)),
    ["sperren", "sichtbar", "—", "duplizieren", "loeschen", "—", "werkzeug-koerper.vereinen", "abziehen", "abziehen-getauscht", "werkzeug-koerper.schneiden"],
  );
  assert.equal(namen(objektEintraege("b")).join("|"), namen(l).join("|"), "vom zweiten Teil aus dasselbe Menü");
});

await test("Gegenprobe: ein Körper gewählt → keine Abzieh-Einträge, die Werkzeuge Bohrung/Schale/Ausschnitt stehen unter den gewohnten Einträgen", () => {
  zeigen(["a"], teil("a", "Platte"), teil("b", "Stift"));
  const l = objektEintraege("a");
  assert.ok(!l.some((x) => x !== "—" && x.testid.startsWith("abziehen")), "kein Abziehen");
  assert.deepEqual(namen(l), [...heutige, "—", "Bohrung", "Schale", "Ausschnitt"]);
  assert.equal(eintrag(l, "werkzeug-bearbeiten.schale").titel, "Aushöhlen", "Tooltip = Alltagsname");
});

await test("Nichts gewählt → das Menü bleibt wie heute; sonst folgen die Werkzeuge nach genau einem weiteren Trenner", () => {
  zeigen([], teil("a", "Platte"));
  assert.deepEqual(namen(objektEintraege("a")), heutige);
  zeigen(["a"], teil("a", "Platte"));
  const l = objektEintraege("a");
  assert.notEqual(l[0], "—");
  assert.equal(l.filter((x) => x === "—").length, 2);
  assert.deepEqual(namen(l).slice(0, 5), heutige);
});

await test("Werkstatt, Werkbank, Klassisch: dieselbe Reihenfolge wie vor den Werkzeug-Einträgen, auch mit Erzeuger – „Parameter ändern“ bleibt in Zeile 1", () => {
  for (const a of ["werkstatt", "werkbank", "klassisch"] as const) {
    anordnungSetzen(a);
    zeigen(["a"], teil("a", "Platte"));
    assert.deepEqual(namen(objektEintraege("a")).slice(0, 5), heutige, a);
    zeigen(["a"], teil("a", "Platte", { erzeuger: { art: "unbekannt", parameter: {}, version: 1 } } as Partial<SzObjekt>));
    const l = objektEintraege("a");
    assert.deepEqual(namen(l).slice(0, 7), ["Parameter ändern", "—", ...heutige], a);
    assert.equal(l.indexOf(eintrag(l, "parameter")), 0);
    assert.equal(l.indexOf(eintrag(l, "duplizieren")), 5, `${a}: Duplizieren sitzt wie früher`);
    assert.deepEqual(namen(l).slice(7), ["—", "Bohrung", "Schale", "Ausschnitt"], a);
  }
  anordnungSetzen("werkstatt");
});

await test("Tastenkürzel im Menü stehen in der Schreibweise der Tooltips („H“, „⇧D“, „Entf“, „⇧E“)", () => {
  anordnungSetzen("werkstatt");
  zeigen(["a"], teil("a", "Platte", { erzeuger: { art: "unbekannt", parameter: {}, version: 1 } } as Partial<SzObjekt>));
  const l = objektEintraege("a");
  assert.equal(eintrag(l, "sichtbar").taste, "H");
  assert.equal(eintrag(l, "duplizieren").taste, "⇧D");
  assert.equal(eintrag(l, "loeschen").taste, "Entf");
  assert.equal(eintrag(l, "parameter").taste, "⇧E");
});

await test("Geführt: die Werkzeuge stehen oben, mit Alltagsnamen (Loch, Bohrung, Schale, Ausschnitt), darunter die gewohnten Einträge", () => {
  anordnungSetzen("gefuehrt");
  zeigen(["a"], teil("a", "Platte"));
  assert.deepEqual(namen(objektEintraege("a")), ["Rundes Loch bohren", "Loch für eine Schraube", "Aushöhlen", "Stelle als eigenes Teil herauslösen", "—", ...heutige]);
  zeigen(["a", "b"], teil("a", "Platte"), teil("b", "Stift"));
  assert.deepEqual(namen(objektEintraege("a")), ["Teile verbinden", "„Stift“ von „Platte“ abziehen", "„Platte“ von „Stift“ abziehen", "Nur den gemeinsamen Teil behalten", "—", ...heutige]);
  anordnungSetzen("werkstatt");
});

await test("Abziehen tauschen: der Eintrag setzt die Auswahl auf [zweites, erstes] und startet Abziehen", async () => {
  zeigen(["a", "b", "x"], teil("a", "Platte"), teil("b", "Stift"));
  // „x“ gibt es nicht in der Szene; der Rest der Auswahl bleibt hinter den beiden Körpern erhalten
  const l = objektEintraege("a");
  eintrag(l, "abziehen").tun();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(gestartet.pop(), { id: "koerper.abziehen", auswahl: ["a", "b", "x"] }, "ohne Tausch bleibt die Auswahl");
  eintrag(l, "abziehen-getauscht").tun();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(zustand.peek().auswahl.objekte, ["b", "a", "x"], "Auswahl getauscht, Rest bleibt");
  assert.deepEqual(gestartet.pop(), { id: "koerper.abziehen", auswahl: ["b", "a", "x"] });
});

await test("Drei Körper: ein Abzieh-Eintrag in Alltagssprache; fremdes Teil und nicht bereiter Kern sperren die Werkzeuge", () => {
  zeigen(["a", "b", "c"], teil("a", "A"), teil("b", "B"), teil("c", "C"));
  const l = objektEintraege("a");
  assert.deepEqual(namen(l).slice(5), ["—", "Teile verbinden", "Ein Teil vom anderen abziehen", "Nur den gemeinsamen Teil behalten"]);
  assert.equal(eintrag(l, "werkzeug-koerper.abziehen").gesperrt, true, "Kern noch nicht bereit");
  kernBereit.value = true;
  assert.equal(eintrag(objektEintraege("a"), "werkzeug-koerper.abziehen").gesperrt, false);
  // Teil, das nicht zur Auswahl gehört: die Werkzeuge wirkten auf die Auswahl, also gesperrt
  zeigen(["a", "b"], teil("a", "A"), teil("b", "B"), teil("c", "C"));
  assert.equal(eintrag(objektEintraege("c"), "abziehen").gesperrt, true, "fremdes Teil");
  assert.equal(eintrag(objektEintraege("a"), "abziehen").gesperrt, false);
  kernBereit.value = false;
});

await test("Das Menü zeigt die Einträge mit ihren Testids in der Reihenfolge", () => {
  zeigen(["a", "b"], teil("a", "Platte"), teil("b", "Stift"));
  kontextMenueOeffnen(10, 20, "2 Objekte", objektEintraege("a"));
  const h = render(<KontextMenue />);
  const ids = [...h.matchAll(/data-testid="(kontext-[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ["kontext-sperren", "kontext-sichtbar", "kontext-duplizieren", "kontext-loeschen", "kontext-werkzeug-koerper.vereinen", "kontext-abziehen", "kontext-abziehen-getauscht", "kontext-werkzeug-koerper.schneiden"]);
  assert.match(h, /„Stift“ von „Platte“ abziehen/);
});

console.log(`${n} Tests bestanden`);
process.exit(0);
