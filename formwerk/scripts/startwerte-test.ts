// Startwerte (druckerfrei): die Tabelle als Schnappschuss, tief eingefroren, jede Zahl > 0 außer dem Kernloch, und
// jede Zahl im Quelltext mit „war: …“ kommentiert.
//   node scripts/startwerte-test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STARTWERTE, startwertPfade } from "../src/daten/startwerte.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));

// Ändert sich ein Startwert, ändert sich die Geometrie neuer Teile: dann hier und in den Tests der Erzeuger nachziehen
const SCHNAPPSCHUSS: Record<string, number> = {
  "zugabe.loch": 0.2, "zugabe.kopf": 0.25, "zugabe.kopfTiefe": 0.2, "zugabe.sechskant": 0.25, "zugabe.mutterTiefe": 0.3,
  "zugabe.einschmelz": 0.1, "zugabe.kernloch": 0, "zugabe.opferschicht": 0.2,
  "spiel.gleiten": 0.2, "spiel.gehaeuse": 0.2, "spiel.scharnier": 0.3, "spiel.inlayK": 0.05, "spiel.knopfStufe": 0.1, "spiel.bohrungLiegend": 0.1,
  "fase.bodenfaseGehaeuse": 0.4, "fase.bodenfaseGridfinity": 0.4,
  "grenze.wand": 0.9, "grenze.steg": 0.4, "grenze.spalt": 0.4,
  "hoehe.magnetDecke": 0.4, "hoehe.magnetLuft": 0.3, "hoehe.knopfKerbe": 0.8, "hoehe.restboden": 0.6, "hoehe.axialMin": 0.4,
  "hoehe.deckplatteMin": 0.8, "hoehe.inlayRest": 0.6,
  "linie.rille": 0.5, "linie.zeigerBreite": 0.9, "linie.saeuleZuschlag": 1.8, "linie.masshaltigMin": 1.35,
  "ablage.abstand": 6, "ablage.exportAbstand": 10, "ablage.ausschnittLuecke": 15,
  "bajonett.nasenTiefe": 1.5, "bajonett.nasenHoehe": 3, "bajonett.nasenLage": 3, "bajonett.halsWand": 2, "bajonett.deckplatte": 2,
  "bajonett.einfuehrung": 0.5, "bajonett.rastSanft": 0.2, "bajonett.rastFest": 0.35, "bajonett.rastRadius": 1, "bajonett.verankerung": 0.3,
  "bajonett.stegMin": 3, "bajonett.restWand": 1.5, "bajonett.randMin": 2, "bajonett.ablageAbstand": 10, "bajonett.kernUeberstand": 0.01,
  "bajonett.winkelRaster": 5, "bajonett.vorschauRuhe": 300,
  "scharnier.durchmesser": 6, "scharnier.stift": 1.75, "scharnier.stiftSpiel": 0.05, "scharnier.axialRaster": 0.05,
  "scharnier.kegelRadiusMin": 1.5, "scharnier.versatzZugabe": 0.5, "scharnier.einbindungMin": 1,
  "magnet.spiel.pressen": 0.2, "magnet.spiel.eingeschlossen": 0.3, "magnet.spiel.kleben": 0.45,
  "magnet.luftOffen.pressen": 0.1, "magnet.luftOffen.kleben": 0.2, "magnet.sockelSpitze": 0.5,
  "zerleger.bettX": 250, "zerleger.bettY": 210, "zerleger.bettZ": 210,
};

test("Startwert-Tabelle als Schnappschuss", () => assert.deepEqual(startwertPfade(), SCHNAPPSCHUSS));

test("Jede Zahl ist endlich und > 0, nur das Kernloch ist 0", () => {
  for (const [pfad, v] of Object.entries(startwertPfade())) {
    assert.ok(Number.isFinite(v), pfad);
    if (pfad === "zugabe.kernloch") assert.equal(v, 0);
    else assert.ok(v > 0, `${pfad} = ${v}`);
  }
});

test("Tief eingefroren: kein Teil lässt sich ändern", () => {
  const offen: string[] = [];
  const gehen = (o: object, pfad: string) => {
    if (!Object.isFrozen(o)) offen.push(pfad || "STARTWERTE");
    for (const [k, v] of Object.entries(o)) if (typeof v === "object" && v !== null) gehen(v, `${pfad}${pfad ? "." : ""}${k}`);
  };
  gehen(STARTWERTE, "");
  assert.deepEqual(offen, []);
  assert.throws(() => {
    (STARTWERTE.spiel as { gehaeuse: number }).gehaeuse = 1;
  }, TypeError);
  assert.equal(STARTWERTE.spiel.gehaeuse, 0.2);
});

test("Jede Zahl trägt im Quelltext einen Kommentar „war: …“", () => {
  const quelle = readFileSync(new URL("../src/daten/startwerte.ts", import.meta.url), "utf8");
  const zeilen = quelle.split("\n").filter((z) => /^\s+[A-Za-z]+: -?\d/.test(z));
  assert.equal(zeilen.length, Object.keys(SCHNAPPSCHUSS).length, "eine Zeile je Zahl");
  for (const z of zeilen) assert.match(z, /\/\/ .*war: /, z.trim());
});

console.log(`\n${n} Tests grün`);
