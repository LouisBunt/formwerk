// Hinweise der Anordnung „Geführt“ (app/hinweise.ts): je Quelle ein Fall, Reihenfolge, Nächster Schritt, Pins, leere
// Szene.
import assert from "node:assert/strict";
import { hinweiseSammeln, naechsterSchritt, PINS_MAX, pinsAuswahl, type Quellen } from "../src/app/hinweise.ts";
import { leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));

const gemeinsam = { platzierung: EINS, sichtbar: true, gesperrt: false };
const koerper = (id: string, name: string, extra = {}): SzObjekt => ({ id, name, art: "koerper", handle: Number(id.replace(/\D/g, "") || 1), druckbar: true, flaechenFarben: [], ...gemeinsam, ...extra }) as SzObjekt;
const szeneMit = (...os: SzObjekt[]) => os.reduce((s, o) => mitObjekt(s, o), leereSzene());
const ohneQuellen: Quellen = { merkmale: () => [], erzeuger: () => null, info: () => undefined, netz: () => undefined, ebene: () => undefined };
const merkmal = (extra = {}) => ({ id: "m1", art: "bohrung", name: "Bohrung", orte: 1, verwaist: true, text: "verwaist", neuPlatzieren: null, loeschen: null, ...extra });

test("Szene ohne Befund → keine Hinweise, kein Nächster Schritt, keine Pins", () => {
  const s = szeneMit(koerper("a1", "Boden 1"), koerper("b2", "Deckel"));
  const h = hinweiseSammeln(s, { ...ohneQuellen, info: () => ({ gueltig: true }), merkmale: () => [merkmal({ verwaist: false })] });
  assert.deepEqual(h, []);
  assert.equal(naechsterSchritt(h), null);
  assert.deepEqual(pinsAuswahl(h), []);
  assert.deepEqual(hinweiseSammeln(leereSzene(), ohneQuellen), []);
});

test("Verwaistes Merkmal: „Bohrung an ‚Boden 1‘ hat ihren Ort verloren“, Neu platzieren – sonst Löschen", () => {
  const s = szeneMit(koerper("a1", "Boden 1"));
  const h = hinweiseSammeln(s, { ...ohneQuellen, merkmale: () => [merkmal()] });
  assert.equal(h.length, 1);
  assert.equal(h[0].text, "Bohrung an ‚Boden 1‘ hat ihren Ort verloren");
  assert.equal(h[0].objekt, "a1");
  assert.equal(h[0].schwere, "warn");
  assert.deepEqual(h[0].aktion, { art: "neuPlatzieren", name: "Neu platzieren", merkmal: "m1" });
  const geht_nicht = hinweiseSammeln(s, { ...ohneQuellen, merkmale: () => [merkmal({ neuPlatzieren: "kommt später" })] });
  assert.deepEqual(geht_nicht[0].aktion, { art: "loeschen", name: "Löschen", merkmal: "m1" });
});

test("Ebene ohne Bezug: verwaist im Objekt oder laut Ebenen-Anzeige – „‚Ebene 2‘ folgt nichts mehr“, Neu anhängen", () => {
  const e = (id: string, extra = {}): SzObjekt => ({ id, name: "Ebene 2", art: "ebene", ...gemeinsam, ...extra }) as unknown as SzObjekt;
  const a = hinweiseSammeln(szeneMit(e("e1", { verwaist: true })), ohneQuellen);
  assert.equal(a[0].text, "‚Ebene 2‘ folgt nichts mehr");
  assert.equal(a[0].aktion?.art, "neuAnhaengen");
  const b = hinweiseSammeln(szeneMit(e("e2")), { ...ohneQuellen, ebene: () => ({ verwaist: "Fläche weg" }) });
  assert.equal(b.length, 1);
  assert.deepEqual(hinweiseSammeln(szeneMit(e("e3")), { ...ohneQuellen, ebene: () => ({}) }), []);
});

test("STL-Teil nicht dicht: „STL-Teil nicht dicht – 12 offene Kanten“, Reparieren; ohne Bericht und bei dichtem Netz nichts", () => {
  const netz = { id: "n1", name: "Figur", art: "netz", netz: {}, ...gemeinsam } as unknown as SzObjekt;
  const s = szeneMit(netz);
  assert.equal(hinweiseSammeln(s, { ...ohneQuellen, netz: () => ({ geschlossen: false, offeneKanten: 12 }) })[0].text, "STL-Teil nicht dicht – 12 offene Kanten");
  assert.equal(hinweiseSammeln(s, { ...ohneQuellen, netz: () => ({ geschlossen: false, offeneKanten: 1 }) })[0].text, "STL-Teil nicht dicht – 1 offene Kante");
  assert.equal(hinweiseSammeln(s, { ...ohneQuellen, netz: () => ({ geschlossen: false, offeneKanten: 3 }) })[0].aktion?.art, "reparieren");
  assert.deepEqual(hinweiseSammeln(s, { ...ohneQuellen, netz: () => ({ geschlossen: true, offeneKanten: 0 }) }), []);
  assert.deepEqual(hinweiseSammeln(s, ohneQuellen), [], "Bericht fehlt (noch)");
});

test("Körper ungültig: „… letzten Schritt zurücknehmen?“ – nur wenn die Info es sagt, nie ohne Info", () => {
  const s = szeneMit(koerper("a1", "Boden 1"));
  const h = hinweiseSammeln(s, { ...ohneQuellen, info: () => ({ gueltig: false }) });
  assert.equal(h[0].text, "Körper ist ungültig – letzten Schritt zurücknehmen?");
  assert.equal(h[0].aktion?.art, "rueckgaengig");
  assert.deepEqual(hinweiseSammeln(s, ohneQuellen), []);
});

test("Teil aus mehreren Stücken: Hinweis in Alltagssprache mit Rat „↶ Rückgängig und kleiner bohren“ und Knopf Rückgängig; bei einem Stück oder ohne Angabe nichts", () => {
  const s = szeneMit(koerper("a1", "Quader 1"));
  const h = hinweiseSammeln(s, { ...ohneQuellen, info: () => ({ gueltig: true, stuecke: 2 }) });
  assert.equal(h.length, 1);
  assert.equal(h[0].id, "getrennt:a1");
  assert.equal(h[0].objekt, "a1");
  assert.equal(h[0].schwere, "warn");
  assert.equal(h[0].titel, "Das Teil ist zerfallen");
  assert.equal(h[0].text, "‚Quader 1‘ besteht aus 2 losen Stücken – ↶ Rückgängig und kleiner bohren");
  assert.deepEqual(h[0].aktion, { art: "rueckgaengig", name: "Rückgängig" });
  assert.equal(naechsterSchritt(h)?.id, "getrennt:a1", "der Hinweis ist der nächste Schritt – dann kommt kein „Fertig zum Drucken?“");
  assert.equal(pinsAuswahl(h).length, 1);
  assert.equal(hinweiseSammeln(s, { ...ohneQuellen, info: () => ({ gueltig: true, stuecke: 1 }) }).length, 0, "ein Stück: alles gut");
  assert.equal(hinweiseSammeln(s, { ...ohneQuellen, info: () => ({ gueltig: true }) }).length, 0, "Zahl der Stücke unbekannt: kein Hinweis");
  assert.equal(hinweiseSammeln(s, { ...ohneQuellen, info: () => ({ gueltig: true, stuecke: 0 }) }).length, 0, "nichts übrig ist kein Zerfall");
  // ungültig und zerfallen: beide Hinweise, der ungültige zuerst
  assert.deepEqual(hinweiseSammeln(s, { ...ohneQuellen, info: () => ({ gueltig: false, stuecke: 3 }) }).map((x) => x.id), ["ungueltig:a1", "getrennt:a1"]);
  // Zahlwort: drei Stücke
  assert.match(hinweiseSammeln(s, { ...ohneQuellen, info: () => ({ gueltig: true, stuecke: 3 }) })[0].text, /aus 3 losen Stücken/);
});

test("Erzeuger gesperrt und Satz-Hinweise: Text wörtlich, Info ohne Knopf", () => {
  const s = szeneMit(koerper("a1", "Kasten"));
  const z = { art: "gehaeuse", name: "Gehäuse", kurz: "", bearbeitbar: false, grund: "Skaliert – Parameter ändern ist gesperrt", satz: { teile: [], hinweise: ["Deckel und Boden passen nicht zusammen", "Zweiter Hinweis"] }, pluginFehlt: null };
  const h = hinweiseSammeln(s, { ...ohneQuellen, erzeuger: () => z });
  assert.deepEqual(h.map((x) => [x.text, x.schwere, x.aktion]), [["Skaliert – Parameter ändern ist gesperrt", "info", undefined], ["Deckel und Boden passen nicht zusammen", "info", undefined], ["Zweiter Hinweis", "info", undefined]]);
  assert.equal(naechsterSchritt(h), null, "Infos ohne Knopf sind kein nächster Schritt");
});

test("Reihenfolge: Warnungen vor Infos; Nächster Schritt = erste Warnung mit Knopf; Pins höchstens 3, nur Warnungen", () => {
  const s = szeneMit(koerper("a1", "Kasten"), koerper("b2", "Boden"), koerper("c3", "Deckel"), koerper("d4", "Griff"));
  const q: Quellen = {
    ...ohneQuellen,
    erzeuger: (_s, o) => (o.id === "a1" ? { art: "g", name: "Gehäuse", kurz: "", bearbeitbar: false, grund: "gesperrt", satz: null, pluginFehlt: null } : null),
    merkmale: (o) => (o.id === "b2" ? [merkmal(), merkmal({ id: "m2", name: "Magnettasche" })] : []),
    info: (h) => (h === 3 ? { gueltig: false } : { gueltig: true }),
  };
  const h = hinweiseSammeln(s, q);
  assert.deepEqual(h.map((x) => x.schwere), ["warn", "warn", "warn", "info"]);
  assert.equal(h[3].objekt, "a1");
  assert.equal(naechsterSchritt(h)?.id, "merkmal:b2:m1");
  assert.equal(pinsAuswahl(h).length, PINS_MAX);
  assert.ok(pinsAuswahl(h).every((x) => x.schwere === "warn"));
  assert.equal(new Set(h.map((x) => x.id)).size, h.length, "Ids eindeutig");
});

console.log(`\nAlle ${n} Hinweis-Tests bestanden.`);
