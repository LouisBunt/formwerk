// Abgleich der beiden Fern-Tabellen: src/fern/protokoll.ts (Oberfläche, CLI, MCP) gegen electron/fern/methoden.cjs
// und pfade.cjs (Transport). Weicht eine Seite ab, prüft der Server anders als die Oberfläche – das fällt sonst erst
// im Betrieb auf. Läuft ohne Electron und ohne Kern:  node scripts/fern-protokoll-test.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { ENDUNGEN, FAEHIGKEITEN, FEHLER, FERN_PROTOKOLL, METHODEN, METHODEN_NAMEN, PARAMS } from "../src/fern/protokoll.ts";

const require = createRequire(import.meta.url);
const transport = require("../electron/fern/methoden.cjs");
const pfade = require("../electron/fern/pfade.cjs");

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));
const sortiert = (o: object) => Object.keys(o).sort();

test("Protokollversion gleich (2: druckerfrei)", () => {
  assert.equal(transport.FERN_PROTOKOLL, FERN_PROTOKOLL);
  assert.equal(FERN_PROTOKOLL, 2);
});

test("Fähigkeiten gleich (hallo und Sidecar melden sie, der MCP schickt neue Params nur danach)", () => {
  assert.deepEqual([...transport.FAEHIGKEITEN], [...FAEHIGKEITEN]);
  for (const f of FAEHIGKEITEN) assert.match(f, /^[a-z]+\.[a-z]+\.[a-zA-Z]+$/, `${f}: „methode.param“`);
});

test("Dieselben Methoden auf beiden Seiten, Params-Schema für jede", () => {
  assert.deepEqual(sortiert(transport.METHODEN), [...METHODEN_NAMEN].sort());
  assert.deepEqual(sortiert(PARAMS), [...METHODEN_NAMEN].sort());
});

test("Je Methode: Ort, Schlange, Zeitlimits und Dateiparameter gleich", () => {
  for (const name of METHODEN_NAMEN) {
    const ts = METHODEN[name] as (typeof METHODEN)[typeof name] & { datei?: object };
    const cjs = transport.methodeEintrag(name);
    assert.ok(cjs, `${name}: fehlt im Transport`);
    assert.equal(cjs.ziel, ts.ziel, `${name}: ziel`);
    assert.equal(cjs.schlange, ts.aendert, `${name}: schlange ≠ aendert`);
    assert.equal(cjs.zeitlimitMs, ts.zeitlimitMs, `${name}: zeitlimitMs`);
    assert.equal(cjs.maxZeitlimitMs, ts.maxZeitlimitMs, `${name}: maxZeitlimitMs`);
    assert.ok(ts.zeitlimitMs <= ts.maxZeitlimitMs, `${name}: Standard über Obergrenze`);
    assert.deepEqual(cjs.datei ?? null, ts.datei ?? null, `${name}: datei`);
  }
});

test("Fehlercodes gleich (Kürzel und Nummern), Nummern eindeutig", () => {
  assert.deepEqual({ ...transport.FEHLER }, { ...FEHLER });
  const nummern = Object.values(FEHLER);
  assert.equal(new Set(nummern).size, nummern.length);
});

test("Erlaubte Dateiendungen je Zweck gleich", () => {
  assert.deepEqual(sortiert(pfade.ENDUNGEN), sortiert(ENDUNGEN));
  for (const zweck of Object.keys(ENDUNGEN) as (keyof typeof ENDUNGEN)[])
    assert.deepEqual([...pfade.ENDUNGEN[zweck]].sort(), [...ENDUNGEN[zweck]].sort(), `Endungen ${zweck}`);
});

test("Allowlist lässt nur echte Einträge durch", () => {
  for (const name of ["toString", "__proto__", "constructor", "_intern.x", "", 42]) assert.equal(transport.methodeEintrag(name), null, String(name));
});

console.log(`\n${n} Fern-Protokoll-Tests grün`);
