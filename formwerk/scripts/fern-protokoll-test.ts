// Abgleich der beiden Fern-Tabellen: src/fern/protokoll.ts (Oberfläche, CLI, MCP) gegen electron/fern/methoden.cjs
// und pfade.cjs (Transport). Weicht eine Seite ab, prüft der Server anders als die Oberfläche – das fällt sonst erst
// im Betrieb auf. Läuft ohne Electron und ohne Kern:  node scripts/fern-protokoll-test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ENDUNGEN, FAEHIGKEITEN, FEHLER, FERN_PROTOKOLL, METHODEN, METHODEN_NAMEN, PARAMS } from "../src/fern/protokoll.ts";
import { FAEHIGKEIT_ELEMENTE, FAEHIGKEIT_PARAMS, FAEHIGKEIT_REGELN, FAEHIGKEIT_TOPOLOGIE, paramsFuerApp } from "../src/fern/abgleich.ts";

const require = createRequire(import.meta.url);
const transport = require("../electron/fern/methoden.cjs");
const pfade = require("../electron/fern/pfade.cjs");

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));
const sortiert = (o: object) => Object.keys(o).sort();

test("Protokollversion gleich (3: neutrale Namen auf der Leitung)", () => {
  assert.equal(transport.FERN_PROTOKOLL, FERN_PROTOKOLL);
  assert.equal(FERN_PROTOKOLL, 3);
});

test("Vertrag Protokoll 3: umbenannte Live-Felder (grund „nutzer“, nutzerGewaehlt) stehen im Vertrag, die alten nicht", () => {
  const quelle = readFileSync(new URL("../src/fern/protokoll.ts", import.meta.url), "utf8");
  assert.match(quelle, /grund\?: "nutzer" \| "auto";/);
  assert.match(quelle, /nutzerGewaehlt\?: string\[\]/);
  assert.doesNotMatch(quelle, /louisGewaehlt|"louis"/);
  assert.equal((FEHLER as Record<string, number>).version, transport.FEHLER.version, "Fehlercode version auf beiden Seiten");
  assert.equal(typeof (FEHLER as Record<string, number>).version, "number");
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

// Eine Fähigkeit nützt nur, wenn der MCP sie vor dem Senden prüft (src/fern/abgleich.ts): sonst geht der neue Param
// ungeprüft an eine ältere App, und die lehnt ihn über ihr strictObject ab, statt dass der MCP mit „version“ abbricht
// (1.1: objekt.aendern.darstellung fehlte so)
const NUR_GEMELDET = new Set(["rezept.anlegen.ausdruck"]); // nur angekündigt (fern-ausgabe-test), kein eigener Param
const SONDERPRUEFUNG = new Set([FAEHIGKEIT_TOPOLOGIE, FAEHIGKEIT_ELEMENTE, FAEHIGKEIT_REGELN]); // eigene Prüfung in paramsFuerApp
// Im Schema, aber noch nicht gebaut (die App lehnt ab, methoden-szene.ts): der MCP hält den Param zurück, bis eine App die
// Fähigkeit meldet
const NOCH_NICHT_GEMELDET = new Set(["export.datei.feinheit"]);
test("Jede Fähigkeit prüft der MCP (FAEHIGKEIT_PARAMS): ein neuer Param heißt methode.param", () => {
  const geprueft = new Set(FAEHIGKEIT_PARAMS.map((f) => f.faehigkeit));
  for (const f of FAEHIGKEITEN) {
    if (NUR_GEMELDET.has(f) || SONDERPRUEFUNG.has(f)) continue;
    assert.ok(geprueft.has(f), `${f}: fehlt in FAEHIGKEIT_PARAMS (src/fern/abgleich.ts)`);
    const i = f.lastIndexOf(".");
    const methode = f.slice(0, i), param = f.slice(i + 1);
    const form = (PARAMS[methode as keyof typeof PARAMS] as unknown as { shape?: Record<string, unknown> }).shape;
    if (form && param in form) assert.ok(FAEHIGKEIT_PARAMS.some((x) => x.methode === methode && x.param === param && x.faehigkeit === f), `${f}: Param ${param} von ${methode} ohne eigenen Eintrag`);
  }
  for (const x of FAEHIGKEIT_PARAMS) assert.ok(FAEHIGKEITEN.includes(x.faehigkeit) || NOCH_NICHT_GEMELDET.has(x.faehigkeit), `${x.methode}.${x.param}: Fähigkeit ${x.faehigkeit} meldet die App nicht`);
});

test("Darstellung (1.1) geht an eine App ohne die Fähigkeit nicht ungeprüft – auch nicht als Stapel- oder Rezeptschritt", () => {
  const alt = FAEHIGKEITEN.filter((f) => f !== "objekt.aendern.darstellung");
  assert.equal(paramsFuerApp("objekt.aendern", { ids: ["a"], darstellung: "quader" }, alt).fehlt, "objekt.aendern.darstellung");
  assert.equal(paramsFuerApp("objekt.aendern", { ids: ["a"], darstellung: null }, alt).fehlt, "objekt.aendern.darstellung");
  assert.equal(paramsFuerApp("objekt.aendern", { ids: ["a"], darstellung: "quader" }, FAEHIGKEITEN).fehlt, undefined);
  assert.equal(paramsFuerApp("objekt.aendern", { ids: ["a"], sichtbar: false }, alt).fehlt, undefined);
  const schritte = [{ befehl: "koerper.quader", antworten: ["@0,0,0", "10 10 10"] }, { objekt: { ids: ["a"], darstellung: "konvex" } }];
  assert.equal(paramsFuerApp("stapel.ausfuehren", { schritte }, alt).fehlt, "objekt.aendern.darstellung");
  assert.equal(paramsFuerApp("stapel.ausfuehren", { schritte: schritte.slice(0, 1) }, alt).fehlt, undefined);
  // rezept.aendern nimmt Schritte (formwerk_rezept {aktion: "aendern"}), rezept.setzen nicht
  for (const m of ["rezept.anlegen", "rezept.aendern"]) assert.equal(paramsFuerApp(m, { id: "r", schritte }, alt).fehlt, "objekt.aendern.darstellung", m);
  assert.equal(paramsFuerApp("rezept.aendern", { id: "r", schritte: schritte.slice(0, 1) }, alt).fehlt, undefined);
});

// Ein Eintrag in FAEHIGKEIT_PARAMS wirkt nur, wenn seine Methode den Param überhaupt hat (der
// Eintrag „rezept.setzen schritte“ prüfte nichts – das strictObject von rezept.setzen kennt schritte nicht)
test("Jeder Eintrag in FAEHIGKEIT_PARAMS nennt einen Param, den seine Methode hat", () => {
  for (const x of FAEHIGKEIT_PARAMS) {
    const form = (PARAMS[x.methode as keyof typeof PARAMS] as unknown as { shape?: Record<string, unknown> } | undefined)?.shape;
    assert.ok(form, `${x.methode}: keine Methode mit Params`);
    assert.ok(x.param in form, `${x.methode}.${x.param}: ${x.methode} hat keinen Param ${x.param}`);
  }
});

console.log(`\n${n} Fern-Protokoll-Tests grün`);
