// Meldungen des Befehls „Druckfertig“ (druckfertigText fürs Einzelstück, alleText für viele Stücke) mit den neuen
// Wandwerten: dünnste Stelle in Welt-mm, 1 %-Wert, Flächenanteil unter der Mindestwand, dünne Vorlage, nicht messbare
// Stellen. Reine Text-Tests mit Bericht-Attrappen, kein Rechenkern nötig.
//   Warnung erst ab 1 % der Fläche (einzelne Grate sind keine); alte Berichte ohne die neuen Felder: Meldung wie früher.
//   node scripts/netz-druckfertig-meldung-test.ts
import assert from "node:assert/strict";
import { alleText, anteilProzent, aufsBettHalten, druckfertigText, WARN_ANTEIL } from "../src/netz/druckfertig-befehl.ts";
import type { DruckfertigBericht } from "../src/netz/druckfertig.ts";

let n = 0;
const test = (name: string, f: () => void) => {
  try {
    f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name}`);
};

const bericht = (o: Partial<DruckfertigBericht> = {}): DruckfertigBericht => ({
  dicke: 2, geschlossen: true, offeneKanten: 0, teile: 1, innenteile: 0, bereinigt: 0, ueberschneidungen: 0,
  duennste: 1.8, gemessen: 1000, stellenUnterMindest: 0, mindest: 0.9, aufloesung: 0.5, dreiecke: 100, volumen: 1,
  wandPerzentil1: 1.9, anteilUnterMindest: 0, duennsteStelle: [1, 2, 3], ungueltigeStellen: 0, vorlageUnterMindest: null,
  ...o,
});
const verschiebung = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
// 90° um Z (Spalten): x → y, y → −x
const drehung = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1];

test("1. Dünnste Wand mit Lage in Welt-mm: Platzierung wird eingerechnet (Verschiebung, Drehung)", () => {
  const t = druckfertigText("Brust", bericht({ duennste: 1.25, duennsteStelle: [1, 2, 3] }), verschiebung(100, 200, 300));
  assert.match(t.text, /dünnste Wand 1,25 mm \(bei 101 \| 202 \| 303 mm\)/);
  const d = druckfertigText("Brust", bericht({ duennsteStelle: [1, 2, 0] }), drehung);
  assert.match(d.text, /\(bei 8 \| 1 \| 0 mm\)/, d.text); // x' = −2 + 10, y' = 1
  const ohne = druckfertigText("Brust", bericht({ duennsteStelle: [0.5, 0, 0] }));
  assert.match(ohne.text, /\(bei 0,5 \| 0 \| 0 mm\)/, "ohne Platzierung: Maß des Teils");
  const nirgends = druckfertigText("Brust", bericht({ duennste: null, duennsteStelle: null, wandPerzentil1: null }));
  assert.match(nirgends.text, /keine Gegenwand gemessen/);
  assert.doesNotMatch(nirgends.text, /bei .* mm\)|der Fläche dünner/);
});

test("2. 1 %-Wert: „1 % der Fläche dünner als P mm“", () => {
  const t = druckfertigText("Brust", bericht({ wandPerzentil1: 1.95 }));
  assert.match(t.text, /1 % der Fläche dünner als 1,95 mm/);
});

test("3. Stellen unter der Mindestwand nennen den Flächenanteil; Warnung erst ab 1 %", () => {
  const grat = druckfertigText("Brust", bericht({ stellenUnterMindest: 3, anteilUnterMindest: 0.004 }));
  assert.match(grat.text, /3 Stellen unter der Mindestwand von 0,9 mm \(0,4 % der Fläche\)/);
  assert.equal(grat.warnung, false, "einzelne Grate sind keine Warnung");
  const winzig = druckfertigText("Brust", bericht({ stellenUnterMindest: 1, anteilUnterMindest: 0.00004 }));
  assert.match(winzig.text, /1 Stelle unter der Mindestwand von 0,9 mm \(weniger als 0,1 % der Fläche\)/);
  assert.equal(winzig.warnung, false);
  const grenze = druckfertigText("Brust", bericht({ stellenUnterMindest: 10, anteilUnterMindest: WARN_ANTEIL }));
  assert.equal(grenze.warnung, true, "ab 1 % warnt es");
  const viel = druckfertigText("Brust", bericht({ stellenUnterMindest: 900, anteilUnterMindest: 0.42 }));
  assert.match(viel.text, /900 Stellen unter der Mindestwand von 0,9 mm \(42 % der Fläche\)/);
  assert.equal(viel.warnung, true);
  const keine = druckfertigText("Brust", bericht());
  assert.match(keine.text, /keine Stelle unter der Mindestwand von 0,9 mm gefunden/);
  assert.equal(keine.warnung, false);
});

test("3b. Text und Warnschwelle stimmen überein: 0,96 % steht als „0,96 %“ ohne Warnung, nie als „1 %“; 1,04 % steht als „1 %“ und warnt", () => {
  const knapp = druckfertigText("Brust", bericht({ stellenUnterMindest: 40, anteilUnterMindest: 0.0096 }));
  assert.match(knapp.text, /\(0,96 % der Fläche\)/);
  assert.equal(knapp.warnung, false);
  const drueber = druckfertigText("Brust", bericht({ stellenUnterMindest: 40, anteilUnterMindest: 0.0104 }));
  assert.match(drueber.text, /\(1 % der Fläche\)/);
  assert.equal(drueber.warnung, true);
  // Rundung darf die Schwelle nie überspringen: knapp unter 1 % wird auf 0,99 gedeckelt
  assert.equal(anteilProzent(0.00996), "0,99 %");
  assert.equal(anteilProzent(WARN_ANTEIL), "1 %");
  // Für viele Stücke gilt dasselbe
  const stueck = (anteil: number) => alleText({ gesamt: 1, fertig: [{ name: "A", bericht: bericht({ stellenUnterMindest: 40, anteilUnterMindest: anteil }) }], gescheitert: [], offen: [], abgebrochen: false, hautWeg: false, sekunden: 5 }, 0.9, 2);
  assert.match(stueck(0.0096).text, /\(0,96 % der Fläche\)/);
  assert.equal(stueck(0.0096).warnung, false);
  assert.equal(stueck(0.0104).warnung, true);
});

test("4. Dünne Vorlage: Hinweis nach außen zu verdicken; ohne Wert oder bei 0 nichts", () => {
  const t = druckfertigText("Brust", bericht({ vorlageUnterMindest: 0.35 }));
  assert.match(t.text, /35 % der Vorlage ist schon dünner als 0,9 mm – nach innen verdicken macht das nicht dicker; nach außen verdicken/);
  assert.doesNotMatch(druckfertigText("Brust", bericht({ vorlageUnterMindest: 0 })).text, /Vorlage/);
  assert.doesNotMatch(druckfertigText("Brust", bericht({ vorlageUnterMindest: null })).text, /Vorlage/);
});

test("5. Nicht messbare Stellen: nur ein kurzer Hinweis, keine Warnung", () => {
  const t = druckfertigText("Brust", bericht({ ungueltigeStellen: 12 }));
  assert.match(t.text, /an 12 Stellen ließ sich die Wand nicht messen \(nicht mitgezählt\)/);
  assert.equal(t.warnung, false);
  assert.match(druckfertigText("Brust", bericht({ ungueltigeStellen: 1 })).text, /an 1 Stelle ließ sich/);
  assert.doesNotMatch(druckfertigText("Brust", bericht()).text, /nicht messen/);
});

test("6. Alter Bericht ohne die neuen Felder: Meldung wie früher, jede Stelle warnt", () => {
  const alt = bericht({ stellenUnterMindest: 2 }) as Partial<DruckfertigBericht>;
  for (const f of ["wandPerzentil1", "anteilUnterMindest", "duennsteStelle", "ungueltigeStellen", "vorlageUnterMindest"] as const) delete alt[f];
  const t = druckfertigText("Brust", alt as DruckfertigBericht);
  assert.match(t.text, /dünnste Wand 1,8 mm · 2 Stellen unter der Mindestwand von 0,9 mm · gerechnet/);
  assert.doesNotMatch(t.text, /bei .* mm\)|der Fläche|Vorlage|nicht messen|undefined|NaN/);
  assert.equal(t.warnung, true);
  const ohne = { ...alt, stellenUnterMindest: 0 } as DruckfertigBericht;
  assert.equal(druckfertigText("Brust", ohne).warnung, false);
});

test("7. Viele Stücke: schlechtestes Stück genannt, Warnung nur bei nennenswertem Anteil", () => {
  const leer = { gesamt: 3, gescheitert: [], offen: [], abgebrochen: false, hautWeg: false, sekunden: 5 };
  const leicht = [
    { name: "Arm", bericht: bericht({ stellenUnterMindest: 2, anteilUnterMindest: 0.002 }) },
    { name: "Bein", bericht: bericht({ stellenUnterMindest: 5, anteilUnterMindest: 0.006 }) },
    { name: "Kopf", bericht: bericht() },
  ];
  const a = alleText({ ...leer, fertig: leicht }, 0.9, 2);
  assert.match(a.text, /7 Stellen unter der Mindestwand von 0,9 mm in 2 Stücken, am meisten in „Bein“ \(0,6 % der Fläche\)/);
  assert.equal(a.warnung, false, "nur Grate: keine Warnung");
  const schwer = [...leicht.slice(0, 2), { name: "Helm", bericht: bericht({ stellenUnterMindest: 400, anteilUnterMindest: 0.3, duennste: 0.4 }) }];
  const b = alleText({ ...leer, fertig: schwer }, 0.9, 2);
  assert.match(b.text, /am meisten in „Helm“ \(30 % der Fläche\)/);
  assert.match(b.text, /dünnste Wand 0,4 mm \(„Helm“\)/);
  assert.equal(b.warnung, true);
  const sauber = alleText({ ...leer, fertig: [leicht[2], leicht[2]] }, 0.9, 2);
  assert.match(sauber.text, /keine Stelle unter der Mindestwand von 0,9 mm gefunden/);
  assert.equal(sauber.warnung, false);
});

test("8. Viele Stücke: dünne Vorlagen und nicht messbare Stellen zusammengefasst; alte Berichte warnen wie früher", () => {
  const leer = { gesamt: 3, gescheitert: [], offen: [], abgebrochen: false, hautWeg: false, sekunden: 5 };
  const fertig = [
    { name: "Arm", bericht: bericht({ vorlageUnterMindest: 0.1, ungueltigeStellen: 3 }) },
    { name: "Bein", bericht: bericht({ vorlageUnterMindest: 0.4, ungueltigeStellen: 4 }) },
    { name: "Kopf", bericht: bericht() },
  ];
  const t = alleText({ ...leer, fertig }, 0.9, 2);
  assert.match(t.text, /bei 2 Stücken ist die Vorlage schon dünner als 0,9 mm, am meisten „Bein“ \(40 %\) – nach innen verdicken macht das nicht dicker; nach außen verdicken/);
  assert.match(t.text, /an 7 Stellen ließ sich die Wand nicht messen/);
  assert.equal(t.warnung, false);
  const alt = bericht({ stellenUnterMindest: 1 }) as Partial<DruckfertigBericht>;
  for (const f of ["wandPerzentil1", "anteilUnterMindest", "duennsteStelle", "ungueltigeStellen", "vorlageUnterMindest"] as const) delete alt[f];
  const a = alleText({ ...leer, fertig: [{ name: "Alt", bericht: alt as DruckfertigBericht }] }, 0.9, 2);
  assert.match(a.text, /1 Stelle unter der Mindestwand von 0,9 mm in 1 Stück/);
  assert.doesNotMatch(a.text, /undefined|NaN|am meisten/);
  assert.equal(a.warnung, true);
});

test("8b. Verdeckte Stellen (sich durchdringende Teile) werden genannt; geteilter Verlauf sagt es in der Schlusszeile", () => {
  const t = druckfertigText("Brust", bericht({ verdeckteDuennste: 0.5, verdeckteUnterMindest: 7 })).text;
  assert.match(t, /wo sich Teile durchdringen, ist ein Teil für sich an 7 Stellen nur 0,5 mm dick \(zusammen evtl\. dicker\)/);
  assert.doesNotMatch(druckfertigText("Brust", bericht({ verdeckteDuennste: 2, verdeckteUnterMindest: 0 })).text, /durchdringen, ist/);
  const leer = { gesamt: 2, gescheitert: [], offen: [], abgebrochen: false, hautWeg: false, sekunden: 5, fertig: [{ name: "A", bericht: bericht() }] };
  assert.match(alleText(leer, 0.9, 2).text, /Rückgängig bringt alle Stücke zurück/);
  assert.match(alleText({ ...leer, geteilt: true }, 0.9, 2).text, /Rückgängig nimmt die Stücke in mehreren Schritten zurück/);
});

test("8c. Stück lag auf dem Bett (Zerleger, Drucklage): bleibt nach dem Verdicken auf dem Bett; ein Teil an der Figur wandert nicht", () => {
  const netz = (zs: number[]) => ({ positionen: Float32Array.from(zs.flatMap((z, i) => [i, 0, z])), indizes: new Uint32Array(0) });
  const platte = netz([0, 0, 0]), dick = netz([-1.2, 0, 1.2]); // offene Platte, nach beiden Seiten verdickt
  const eins = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const nah = (a: number[], b: number[], was: string) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) < 1e-6), `${was}: ${a} ≠ ${b}`);
  nah(aufsBettHalten(platte, dick, eins).slice(12), [0, 0, 1.2, 1], "um die halbe Wand angehoben");
  const oben = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 500, 1];
  assert.equal(aufsBettHalten(platte, dick, oben), oben, "nicht auf dem Bett: unverändert");
  nah(aufsBettHalten(platte, netz([0.09, 0.5, 2]), eins).slice(12), [0, 0, -0.09, 1], "schwebt knapp darüber: wieder aufs Bett");
  assert.equal(aufsBettHalten(platte, netz([0, 0.5, 2]), eins), eins, "Unterkante gleich: unverändert");
  // gedreht (90° um X: y → z): Unterkante aus der Welt-Z gerechnet
  const gedreht = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
  const quer = { positionen: Float32Array.from([0, 0, 0, 1, 0, 0]), indizes: new Uint32Array(0) };
  const querDick = { positionen: Float32Array.from([0, -1.2, 0, 1, 1.2, 0]), indizes: new Uint32Array(0) };
  nah(aufsBettHalten(quer, querDick, gedreht).slice(12), [0, 0, 1.2, 1], "gedreht");
});

test("8d. Doppelt liegende Flächen und Überlappung werden genannt", () => {
  const t = druckfertigText("Kopf", bericht({ doppelflaechen: 3, ueberlappung: 2500 })).text;
  assert.match(t, /3 doppelt liegende Flächen ohne Dicke beidseitig verdickt/);
  assert.match(t, /überlappen sich um 2,5 cm³/);
  assert.doesNotMatch(druckfertigText("Kopf", bericht({ doppelflaechen: 0, ueberlappung: 0.2 })).text, /doppelt liegende|überlappen/);
});

test("9. Alltagssprache: keine Fachwörter in den neuen Sätzen", () => {
  const t = druckfertigText("Brust", bericht({ stellenUnterMindest: 50, anteilUnterMindest: 0.2, vorlageUnterMindest: 0.3, ungueltigeStellen: 4 })).text;
  assert.doesNotMatch(t, /Perzentil|Netz|Windung|Manifold|Normale|Topologie/i);
});

test("10. Richtung je Stück im Ergebnis: die Abschlussmeldung bleibt gleich, Fachwörter fehlen auch mit Richtungsangabe", () => {
  const stueck = (name: string, richtung: "innen" | "aussen" | "offen") => ({ name, bericht: bericht(), richtung: { name, richtung, grund: "gemessen" as const, anteil: 0.4 } });
  const e = { gesamt: 2, fertig: [stueck("Dünn", "aussen"), stueck("Dick", "innen")], gescheitert: [], offen: [], abgebrochen: false, hautWeg: false, sekunden: 1 };
  const ohne = alleText({ ...e, fertig: e.fertig.map(({ name, bericht }) => ({ name, bericht })) }, 0.9, 2);
  assert.equal(alleText(e, 0.9, 2).text, ohne.text);
  assert.doesNotMatch(alleText(e, 0.9, 2).text, /Perzentil|Netz|Windung|Manifold|Normale|Topologie|Vorwahl/i);
});

console.log(`${n} Prüfungen „Druckfertig-Meldung“ bestanden.`);
