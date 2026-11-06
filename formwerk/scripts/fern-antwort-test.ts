import { netzBefehleAnmelden } from "../src/netz/befehle.ts";
// Fern-Kurzschrift (src/fern/antwort.ts) gegen künstliche Anforderungen: Punkte, Zahlen mit leeren Feldern,
// Achsen, Optionen und Gruppen, die JSON-Formen, Reihenfolge der Regeln und das Abbild der Anforderung – mit den
// Feldarten des Rahmen-Kerns G2a (W1-1): „feld=wert“, Text in Anführungszeichen, {feld, wert}, {text}. Dazu die
// Skript-Hilfen (src/befehle/skript.ts) ohne Kern – gültige Params, Verweise, Anmeldung – und der Verteiler der
// Oberfläche (src/fern/verteiler.ts): strenge Params, Sperre für ändernde Aufrufe, Fehlerbild. Die Beispiele selbst
// laufen mit Kern in scripts/fern-befehl-test.ts.
//   node scripts/fern-antwort-test.ts
import assert from "node:assert/strict";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { Abbruch, type Antwort } from "../src/befehle/rahmen.ts";
import { befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { alleBeispiele, SKRIPTE, skriptAnmelden } from "../src/befehle/skript.ts";
import { type AnforderungDaten, anforderungBild, antwortAuslegen, beispiele } from "../src/fern/antwort.ts";
import { type FernClientInfo, istMethode, paramsPruefen, SkriptAntwort } from "../src/fern/protokoll.ts";
import { ausfuehren, FernFehler, type FernKontext, fehlerBild, fernBelegt, fernOffen, fernSteuert, methodeAnmelden } from "../src/fern/verteiler.ts";
import { KernFehler } from "../src/kern2/protokoll.ts";

let n = 0;
const test = (name: string, f: () => void) => {
  f();
  n++;
  console.log(`✓ ${name}`);
};

const basis: AnforderungDaten = { hinweis: "Frage", punkt: false, felder: [], fertigErlaubt: false };
const frage = (x: Partial<AnforderungDaten>): AnforderungDaten => ({ ...basis, ...x });
const ja = (a: Parameters<typeof antwortAuslegen>[0], f: AnforderungDaten, hilfe = {}): Antwort => {
  const r = antwortAuslegen(a, f, hilfe);
  assert.ok(r.ok, `erwartet ok für ${JSON.stringify(a)}: ${r.ok ? "" : r.grund}`);
  return r.antwort;
};
const nein = (a: Parameters<typeof antwortAuslegen>[0], f: AnforderungDaten, muster?: RegExp, hilfe = {}): string => {
  const r = antwortAuslegen(a, f, hilfe);
  assert.ok(!r.ok, `erwartet Ablehnung für ${JSON.stringify(a)}, bekam ${JSON.stringify(r.ok && r.antwort)}`);
  if (muster) assert.match(r.grund, muster);
  return r.grund;
};

const rechteck = frage({ hinweis: "Gegenecke setzen – oder Breite ⇥ Tiefe tippen", punkt: true, felder: [{ name: "Breite", einheit: "mm" }, { name: "Tiefe", einheit: "mm" }] });
const verschieben = frage({ hinweis: "Ziel", punkt: true, felder: [{ name: "X", leer: 0 }, { name: "Y", leer: 0 }, { name: "Z", leer: 0 }], achsen: true });
const bohrung = frage({
  hinweis: "Lochort anklicken",
  punkt: true,
  felder: [{ name: "Tiefe", platzhalter: "durch" }],
  fertigErlaubt: true,
  fang: ["Zentrum"],
  gruppen: [
    { id: "groesse", name: "Größe", taste: "g", optionen: [{ wert: "M2", name: "M2" }, { wert: "M2.5", name: "M2,5" }, { wert: "M3", name: "M3", an: true }, { wert: "M8", name: "M8", gesperrt: true }] },
    { id: "typ", name: "Typ", taste: "t", optionen: [{ wert: "durchgang", name: "Durchgang", an: true }, { wert: "senkkopf", name: "Senkkopf" }, { wert: "mutter", name: "Mutter" }] },
    { id: "passung", name: "Passung", optionen: [{ wert: "fein", name: "Fein" }, { wert: "mittel", name: "Mittel", an: true }, { wert: "grob", name: "Grob" }] },
  ],
  info: [{ name: "Loch", wert: "Ø 3,4 mm (ISO 273 mittel)" }],
});
const boolean = frage({ hinweis: "Art wählen", fertigErlaubt: true, wahl: [{ wert: "vereinen", name: "Vereinen", taste: "v", an: true }, { wert: "abziehen", name: "Abziehen", taste: "a" }, { wert: "schneiden", name: "Schneiden", taste: "s" }] });
// G2a: alle Feldarten – Zahlen und Text in der Leiste, Regler/Schalter/Datei/Text auf der Seite, dazu eine Gruppe
const HOEHE_FELD = { name: "Höhe", id: "hoehe", art: "regler", wert: 5, min: 1, max: 50, schritt: 0.5, ort: "seite", abschnitt: "Maße", startwert: 5 } as Parameters<typeof frage>[0] extends { felder?: (infer F)[] } ? F : never;
const textFrage = frage({
  hinweis: "Text setzen",
  felder: [
    { name: "Breite", id: "breite", einheit: "mm", wert: 30, min: 10, max: 200 },
    { name: "Tiefe", einheit: "mm", wert: 20 },
    { name: "Text", id: "text", art: "text", text: "" },
    { name: "Höhe", id: "hoehe", art: "regler", wert: 5, min: 1, max: 50, schritt: 0.5, ort: "seite", abschnitt: "Maße", startwert: 5 },
    { name: "Kursiv", id: "kursiv", art: "schalter", an: false, ort: "seite" },
    { name: "Schrift", id: "schrift", art: "datei", endungen: [".ttf", ".otf"], ort: "seite" },
    { name: "Notiz", id: "notiz", art: "text", ort: "seite" },
  ],
  fertigErlaubt: true,
  gruppen: [{ id: "stil", name: "Stil", optionen: [{ wert: "fett", name: "Fett", an: true }, { wert: "duenn", name: "Dünn" }] }],
});

test("Punkt: @x,y,z, @x,y (z = 0), mit Objekt und Tag, Leerzeichen", () => {
  assert.deepEqual(ja("@1.5,-2,3", rechteck), { art: "punkt", punkt: { p: [1.5, -2, 3] } });
  assert.deepEqual(ja("@10, 20", rechteck), { art: "punkt", punkt: { p: [10, 20, 0] } });
  assert.deepEqual(ja(" @0,0,5|o1|7 ", rechteck), { art: "punkt", punkt: { p: [0, 0, 5], objekt: "o1", tag: 7 } });
  assert.deepEqual(ja("@1e1,0,0|region:abc:0", rechteck), { art: "punkt", punkt: { p: [10, 0, 0], objekt: "region:abc:0" } });
  nein("@1,2,3,4", rechteck, /kein Punkt/);
  nein("@1;2", rechteck, /kein Punkt/);
  nein("@a,b", rechteck);
  nein("@1,2,3||7", rechteck, /Objekt-Id/);
  nein("@1,2,3|o1|x", rechteck, /Tag/);
  nein("@1,2,3|o1|0", rechteck, /Tag/);
  nein("@0,0,0", boolean, /keinen Punkt/);
});

test("Punkt als JSON: Objekt muss existieren, Fang muss erlaubt sein", () => {
  const hilfe = { objektDa: (id: string) => id === "o1" };
  assert.deepEqual(ja({ punkt: [1, 2, 3], objekt: "o1", tag: 4, normale: [0, 0, 1] }, rechteck, hilfe), { art: "punkt", punkt: { p: [1, 2, 3], objekt: "o1", tag: 4, normale: [0, 0, 1] } });
  nein({ punkt: [1, 2, 3], objekt: "o9" }, rechteck, /o9/, hilfe);
  nein("@1,2,3|o9", rechteck, /o9/, hilfe);
  assert.deepEqual(ja({ punkt: [0, 0, 0], fang: "zentrum" }, bohrung), { art: "punkt", punkt: { p: [0, 0, 0], fang: "Zentrum" } }, "Fang normiert auf die Schreibweise der Anforderung");
  nein({ punkt: [0, 0, 0], fang: "Ecke" }, bohrung, /Fang „Ecke“ ist hier nicht erlaubt/);
  assert.equal((ja({ punkt: [0, 0, 0] }, bohrung) as Extract<Antwort, { art: "punkt" }>).punkt.fang, undefined, "ohne Fang: freier Klick, der Befehl entscheidet");
  nein({ punkt: [0, 0, 0], tag: 3 }, rechteck, /Tag braucht das Objekt/);
});

test("Zahlen: Leerraum/Semikolon, Dezimalkomma, Ausdrücke, Einheiten", () => {
  assert.deepEqual(ja("40 20", rechteck), { art: "werte", werte: [40, 20] });
  assert.deepEqual(ja("40;20", rechteck), { art: "werte", werte: [40, 20] });
  assert.deepEqual(ja("2,5", rechteck), { art: "werte", werte: [2.5] });
  assert.deepEqual(ja("40/2 1cm", rechteck), { art: "werte", werte: [20, 10] });
  assert.deepEqual(ja("-5", rechteck), { art: "werte", werte: [-5] });
  assert.deepEqual(ja(12, rechteck), { art: "werte", werte: [12] });
  assert.deepEqual(ja({ werte: [3, 4] }, rechteck), { art: "werte", werte: [3, 4] });
  nein("1 2 3", rechteck, /3 Zahlen, aber nur 2 Felder/);
  nein(5, boolean, /keine Zahlen/);
});

test("Leere Felder: „_“/null nimmt `leer`, ohne `leer` nur am Ende (gekürzt) – wie die Befehlsleiste", () => {
  assert.deepEqual(ja("_ 5", verschieben), { art: "werte", werte: [0, 5] });
  assert.deepEqual(ja("10 _ 5", verschieben), { art: "werte", werte: [10, 0, 5] });
  assert.deepEqual(ja({ werte: [null, null, 2] }, verschieben), { art: "werte", werte: [0, 0, 2] });
  assert.deepEqual(ja("40 _", rechteck), { art: "werte", werte: [40] }, "am Ende einfach weggelassen");
  nein("_ 20", rechteck, /Feld „Breite“ darf nicht leer bleiben/);
  nein("_", rechteck, /Mindestens eine Zahl/);
  nein({ werte: [null] }, verschieben, /Mindestens eine Zahl/);
});

test("fertig/enter/ok/„“ und {fertig:true}; Achsen x/y/z und {achse}", () => {
  for (const t of ["", "fertig", "Enter", "OK", " ok "]) assert.deepEqual(ja(t, boolean), { art: "fertig" });
  assert.deepEqual(ja({ fertig: true }, boolean), { art: "fertig" });
  nein("fertig", rechteck, /kein „fertig“/);
  nein({ fertig: true }, rechteck, /kein „fertig“/);
  assert.deepEqual(ja("x", verschieben), { art: "achse", achse: "x" });
  assert.deepEqual(ja("Z", verschieben), { art: "achse", achse: "z" });
  assert.deepEqual(ja({ achse: "y" }, verschieben), { art: "achse", achse: "y" });
  nein("x", rechteck, /keine Achse/);
  nein({ achse: "x" }, rechteck, /keine Achse/);
});

test("Optionen ohne Gruppe: Wert, Name, Taste – normiert", () => {
  assert.deepEqual(ja("abziehen", boolean), { art: "wahl", wert: "abziehen" });
  assert.deepEqual(ja("Schneiden", boolean), { art: "wahl", wert: "schneiden" });
  assert.deepEqual(ja("a", boolean), { art: "wahl", wert: "abziehen" }, "Taste");
  assert.deepEqual(ja({ wahl: "vereinen" }, boolean), { art: "wahl", wert: "vereinen" });
  nein("verschmelzen", boolean, /Option „verschmelzen“ gibt es hier nicht/);
});

test("Gruppen: „gruppe=wert“, {wahl, gruppe}, eindeutige Werte auch ohne Gruppe, gesperrte kommen an", () => {
  assert.deepEqual(ja("groesse=M2.5", bohrung), { art: "wahl", wert: "M2.5", gruppe: "groesse" });
  assert.deepEqual(ja("Größe = m2,5", bohrung), { art: "wahl", wert: "M2.5", gruppe: "groesse" }, "Gruppe über den Namen, Wert normiert");
  assert.deepEqual(ja("typ=Senkkopf", bohrung), { art: "wahl", wert: "senkkopf", gruppe: "typ" });
  assert.deepEqual(ja({ wahl: "grob", gruppe: "passung" }, bohrung), { art: "wahl", wert: "grob", gruppe: "passung" });
  assert.deepEqual(ja("M3", bohrung), { art: "wahl", wert: "M3", gruppe: "groesse" }, "über alle Gruppen eindeutig");
  assert.deepEqual(ja("mutter", bohrung), { art: "wahl", wert: "mutter", gruppe: "typ" });
  assert.deepEqual(ja("M8", bohrung), { art: "wahl", wert: "M8", gruppe: "groesse" }, "gesperrt: der Befehl sagt, warum nicht");
  nein("farbe=rot", bohrung, /Optionsgruppe „farbe“ gibt es hier nicht \(Gruppen: groesse, typ, passung\)/);
  nein("typ=M3", bohrung, /„M3“ gibt es in „Typ“ nicht/);
  nein({ wahl: "x", gruppe: "groesse" }, bohrung);
});

test("Mehrdeutige Option verlangt „gruppe=wert“", () => {
  const f = frage({ gruppen: [{ id: "a", name: "A", optionen: [{ wert: "klein", name: "Klein", an: true }] }, { id: "b", name: "B", optionen: [{ wert: "klein", name: "Klein", an: true }] }] });
  nein("klein", f, /mehrdeutig: a=klein, b=klein – „gruppe=wert“/);
  assert.deepEqual(ja("b=klein", f), { art: "wahl", wert: "klein", gruppe: "b" });
});

test("Reihenfolge: Zahlen nur mit Feldern, sonst Option; „fertig“/„x“ ohne Erlaubnis fallen auf eine gleichnamige Option", () => {
  const zahlenOptionen = frage({ wahl: [{ wert: "5", name: "Fünf", taste: "f" }, { wert: "10", name: "Zehn", taste: "z" }] });
  assert.deepEqual(ja("5", zahlenOptionen), { art: "wahl", wert: "5" }, "ohne Felder ist „5“ eine Option");
  const mitFertig = frage({ wahl: [{ wert: "ok", name: "OK", taste: "o" }] });
  assert.deepEqual(ja("ok", mitFertig), { art: "wahl", wert: "ok" });
  const mitX = frage({ gruppen: [{ id: "achse", name: "Achse", optionen: [{ wert: "x", name: "X", an: true }, { wert: "y", name: "Y" }] }] });
  assert.deepEqual(ja("y", mitX), { art: "wahl", wert: "y", gruppe: "achse" });
  // Felder und Optionen zugleich: Zahl → werte, Wort → Option
  const beides = frage({ felder: [{ name: "Höhe" }], wahl: [{ wert: "symmetrisch", name: "Symmetrisch", taste: "m" }] });
  assert.deepEqual(ja("12", beides), { art: "werte", werte: [12] });
  assert.deepEqual(ja("symmetrisch", beides), { art: "wahl", wert: "symmetrisch" });
  nein("quatsch", rechteck, /weder Zahl noch Option.*passend wäre: @x,y,z \| <Breite> <Tiefe>/);
});

test("Gründe nennen die passende Kurzschrift", () => {
  const g = nein("abziehen", rechteck);
  assert.match(g, /passend wäre: @x,y,z \| <Breite> <Tiefe>/);
  assert.deepEqual(beispiele(bohrung), ["@x,y,z", "<Tiefe>", "fertig", "groesse=M2", "typ=senkkopf", "passung=fein"]);
  assert.deepEqual(beispiele(boolean), ["fertig", "vereinen", "abziehen", "schneiden"]);
  assert.deepEqual(beispiele(verschieben), ["@x,y,z", "<X> <Y> <Z>", "x"]);
});

test("AnforderungBild: reine Daten, leere Listen statt fehlender Felder, nur gesetzte Schlüssel", () => {
  const b = anforderungBild({ ...bohrung, quelle: "fern", basis: [1, 2, 3], abgelehnt: { grund: "daneben" } }, "koerper.bohrung");
  assert.equal(b.befehl, "koerper.bohrung");
  assert.equal(b.quelle, "fern");
  assert.deepEqual(b.felder, [{ name: "Tiefe", platzhalter: "durch" }]);
  assert.deepEqual(b.wahl, []);
  assert.deepEqual(b.gruppen[0], { id: "groesse", name: "Größe", taste: "g", optionen: [{ wert: "M2", name: "M2" }, { wert: "M2.5", name: "M2,5" }, { wert: "M3", name: "M3", an: true }, { wert: "M8", name: "M8", gesperrt: true }] });
  assert.equal("kompakt" in b.gruppen[0], false);
  assert.deepEqual(b.info, [{ name: "Loch", wert: "Ø 3,4 mm (ISO 273 mittel)" }]);
  assert.deepEqual(b.fang, ["Zentrum"]);
  assert.deepEqual(b.basis, [1, 2, 3]);
  assert.deepEqual(b.abgelehnt, { grund: "daneben" });
  assert.equal(b.achsen, false);
  assert.equal(JSON.stringify(b), JSON.stringify(structuredClone(b)), "keine Funktionen, nichts Undefiniertes");
  const r = anforderungBild({ ...rechteck, info: "Zeile 1\nZeile 2" }, "kurven.rechteck");
  assert.equal(r.quelle, "nutzer");
  assert.deepEqual(r.info, [{ wert: "Zeile 1" }, { wert: "Zeile 2" }]);
  assert.equal("fang" in r || "basis" in r || "achse" in r || "abgelehnt" in r, false);
  const mitAchse = anforderungBild(frage({ hinweis: "Höhe", punkt: true, felder: [{ name: "Höhe" }], achse: { ursprung: [0, 0, 0], richtung: [0, 0, 1] } }), "koerper.hochziehen");
  assert.deepEqual(mitAchse.achse, { ursprung: [0, 0, 0], richtung: [0, 0, 1] });
  assert.deepEqual(anforderungBild(boolean, "koerper.boolean").wahl[0], { wert: "vereinen", name: "Vereinen", taste: "v", an: true });
});

test("Was zod als SkriptAntwort durchlässt, legt die Auslegung ohne Ausnahme aus", () => {
  const faelle: unknown[] = [
    "", "@1,2", "40 20", "x", "groesse=M3", 7, { punkt: [1, 2, 3] }, { werte: [1, null] }, { wahl: "M3" }, { fertig: true }, { achse: "z" },
    "breite=40", 'text="Hallo"', '"Hallo"', '"', '"\\"', "kursiv=an", "=5", "breite=", { feld: "breite", wert: 40 }, { feld: "kursiv", wert: "an" }, { feld: "x", wert: true }, { text: "Hallo" },
  ];
  for (const f of faelle) {
    const a = SkriptAntwort.parse(f);
    for (const anf of [rechteck, verschieben, bohrung, boolean, basis, textFrage]) assert.equal(typeof antwortAuslegen(a, anf).ok, "boolean");
  }
});

// ── G2a: Felder (W1-1) ───────────────────────────────────────────────────────────────────────────────────

test("G2a „feld=wert“ auf ein Zahlenfeld der Leiste: „werte“ (übrige wie angezeigt), min/max, Ausdrücke, „_“", () => {
  assert.deepEqual(ja("breite=40", textFrage), { art: "werte", werte: [40, 20] });
  assert.deepEqual(ja("Breite = 2,5cm", textFrage), { art: "werte", werte: [25, 20] });
  assert.deepEqual(ja("tiefe=50/2", textFrage), { art: "werte", werte: [30, 25] });
  assert.deepEqual(ja('breite="45"', textFrage), { art: "werte", werte: [45, 20] }, "Zahl in Anführungszeichen geht auch");
  assert.deepEqual(ja({ feld: "breite", wert: 40 }, textFrage), { art: "werte", werte: [40, 20] });
  assert.deepEqual(ja({ feld: "Tiefe", wert: "12" }, textFrage), { art: "werte", werte: [30, 12] });
  nein("breite=5", textFrage, /Feld „Breite“: 5 liegt unter dem kleinsten Wert 10/);
  nein("breite=abc", textFrage, /Feld „Breite“ nimmt eine Zahl, nicht „abc“/);
  nein("breite=_", textFrage, /Feld „Breite“ darf nicht leer bleiben/);
  nein({ feld: "breite", wert: true }, textFrage, /Feld „Breite“ nimmt eine Zahl/);
  // Mit `leer` wie in der Leiste: leere Felder davor nehmen ihr `leer`, leere dahinter fallen weg
  assert.deepEqual(ja("y=5", verschieben), { art: "werte", werte: [0, 5] });
  assert.deepEqual(ja("Z=2", verschieben), { art: "werte", werte: [0, 0, 2] });
  nein("y=_", verschieben, /Mindestens eine Zahl/);
});

test("G2a Text: „text=\"…\"“, „\"…\"“, {text}, Rest bis zum Ende, Escapes; ohne Textfeld nicht", () => {
  assert.deepEqual(ja('text="Hallo"', textFrage), { art: "text", text: "Hallo" });
  assert.deepEqual(ja('"Hallo"', textFrage), { art: "text", text: "Hallo" });
  assert.deepEqual(ja("Text=Hallo Welt", textFrage), { art: "text", text: "Hallo Welt" }, "ohne Anführungszeichen: der Rest");
  assert.deepEqual(ja('"  a=b @ fertig "', textFrage), { art: "text", text: "  a=b @ fertig " }, "Leerzeichen, = und Wörter im Zitat bleiben Text");
  assert.deepEqual(ja('"Sag \\"Hi\\"\\n"', textFrage), { art: "text", text: 'Sag "Hi"\n' });
  assert.deepEqual(ja('""', textFrage), { art: "text", text: "" });
  assert.deepEqual(ja({ text: "Grüße" }, textFrage), { art: "text", text: "Grüße" });
  assert.deepEqual(ja({ feld: "text", wert: "x" }, textFrage), { art: "text", text: "x" });
  assert.deepEqual(ja('notiz="weiter"', textFrage), { art: "feld", feld: "notiz", wert: "weiter" }, "weiteres Textfeld (Seite) → feld");
  assert.deepEqual(ja("notiz=", textFrage), { art: "feld", feld: "notiz", wert: "" });
  nein('"kaputt', textFrage, /kein gültiger Text in Anführungszeichen/);
  nein('"a"b"', textFrage, /kein gültiger Text in Anführungszeichen/);
  nein('"Hallo"', rechteck, /nimmt keinen Text/);
  nein({ text: "Hallo" }, rechteck, /nimmt keinen Text/);
  nein({ feld: "text", wert: 5 }, textFrage, /Feld „Text“ nimmt einen Text/);
});

test("G2a Regler, Schalter, Datei auf der Seite: „feld“ mit der Id, an/aus-Wörter, Endungen, min/max", () => {
  assert.deepEqual(ja("hoehe=12", textFrage), { art: "feld", feld: "hoehe", wert: 12 });
  assert.deepEqual(ja("Höhe=12,5", textFrage), { art: "feld", feld: "hoehe", wert: 12.5 });
  assert.deepEqual(ja({ feld: "hoehe", wert: 7 }, textFrage), { art: "feld", feld: "hoehe", wert: 7 });
  nein("hoehe=99", textFrage, /Feld „Höhe“: 99 liegt über dem größten Wert 50/);
  nein("hoehe=_", textFrage, /Feld „Höhe“ braucht einen Wert/);
  for (const w of ["an", "ein", "ja", "true", "1", "AN", '"an"']) assert.deepEqual(ja(`kursiv=${w}`, textFrage), { art: "feld", feld: "kursiv", wert: true }, w);
  for (const w of ["aus", "nein", "false", "0"]) assert.deepEqual(ja(`kursiv=${w}`, textFrage), { art: "feld", feld: "kursiv", wert: false }, w);
  nein("kursiv=vielleicht", textFrage, /Feld „Kursiv“ ist ein Schalter – an oder aus/);
  assert.deepEqual(ja({ feld: "kursiv", wert: true }, textFrage), { art: "feld", feld: "kursiv", wert: true });
  assert.deepEqual(ja({ feld: "kursiv", wert: "aus" }, textFrage), { art: "feld", feld: "kursiv", wert: false });
  assert.deepEqual(ja({ feld: "kursiv", wert: 1 }, textFrage), { art: "feld", feld: "kursiv", wert: true });
  nein({ feld: "kursiv", wert: 2 }, textFrage, /Schalter/);
  assert.deepEqual(ja('schrift="/usr/share/fonts/x.TTF"', textFrage), { art: "feld", feld: "schrift", wert: "/usr/share/fonts/x.TTF" });
  assert.deepEqual(ja("schrift=C:\\Windows\\Fonts\\arial.ttf", textFrage), { art: "feld", feld: "schrift", wert: "C:\\Windows\\Fonts\\arial.ttf" });
  nein("schrift=/tmp/bild.png", textFrage, /Feld „Schrift“: erlaubt sind \.ttf, \.otf/);
});

test("G2a Reihenfolge: Gruppe vor Feld, unbekannter Name nennt Gruppen und Felder, Zahlen nur für die Leiste", () => {
  assert.deepEqual(ja("stil=duenn", textFrage), { art: "wahl", wert: "duenn", gruppe: "stil" });
  const beides = frage({ felder: [{ name: "Stil", id: "stil", art: "text", ort: "seite" }], gruppen: [{ id: "stil", name: "Stil", optionen: [{ wert: "fett", name: "Fett", an: true }] }] });
  assert.deepEqual(ja("stil=fett", beides), { art: "wahl", wert: "fett", gruppe: "stil" }, "die Gruppe hat Vorrang");
  assert.deepEqual(ja({ feld: "stil", wert: "kursiv" }, beides), { art: "feld", feld: "stil", wert: "kursiv" }, "{feld} meint immer das Feld");
  nein("farbe=rot", textFrage, /Optionsgruppe „farbe“ gibt es hier nicht \(Gruppen: stil\) und kein Feld „farbe“ \(Felder: breite, Tiefe, text, hoehe, kursiv, schrift, notiz\)/);
  nein({ feld: "farbe", wert: 1 }, textFrage, /Feld „farbe“ gibt es hier nicht \(Felder: breite, Tiefe/);
  assert.deepEqual(ja("40 25", textFrage), { art: "werte", werte: [40, 25] }, "Zahlen der Reihe nach: nur die Zahlenfelder der Leiste");
  nein("40 25 3", textFrage, /3 Zahlen, aber nur 2 Felder \(Breite, Tiefe\)/);
  nein("5", textFrage, /Feld „Breite“: 5 liegt unter dem kleinsten Wert 10/);
  const nurSeite = frage({ hinweis: "Parameter", felder: [{ name: "Höhe", id: "hoehe", ort: "seite" }], fertigErlaubt: true });
  nein("12", nurSeite, /„12“ passt nicht – Felder einzeln mit „feld=wert“ setzen/);
  nein(12, nurSeite, /keine Zahlen der Reihe nach/);
  nein({ werte: [12] }, nurSeite, /keine Zahlen der Reihe nach/);
  assert.deepEqual(ja("hoehe=12", nurSeite), { art: "feld", feld: "hoehe", wert: 12 });
  assert.deepEqual(ja("fertig", nurSeite), { art: "fertig" });
});

test("G2a Beispiele und Abbild: Leisten-Zahlen, Text in Anführungszeichen, zwei Einzelfelder; alle Feld-Schlüssel, rueckgaengig", () => {
  assert.deepEqual(beispiele(textFrage), ["<Breite> <Tiefe>", '"<Text>"', "hoehe=<Höhe>", "kursiv=an", "fertig", "stil=duenn"]);
  assert.deepEqual(beispiele(frage({ felder: [{ name: "Kursiv", id: "kursiv", art: "schalter", an: true }, { name: "Schrift", id: "schrift", art: "datei" }] })), ["kursiv=aus", 'schrift="<Schrift>"']);
  const b = anforderungBild({ ...textFrage, rueckgaengig: "zurueck", wahl: [{ wert: "zurueck", name: "Zurück", taste: "Rücktaste" }] }, "test.text");
  assert.deepEqual(b.felder[0], { name: "Breite", id: "breite", einheit: "mm", wert: 30, min: 10, max: 200 });
  assert.deepEqual(b.felder[2], { name: "Text", id: "text", art: "text", text: "" });
  assert.deepEqual(b.felder[3], { name: "Höhe", id: "hoehe", art: "regler", wert: 5, min: 1, max: 50, schritt: 0.5, ort: "seite", abschnitt: "Maße", startwert: 5 });
  // Protokoll 2: kein Profilpfad mehr im Abbild, auch wenn der Rahmen (vor F13) noch einen setzt
  const mitProfil = anforderungBild(frage({ felder: [{ ...HOEHE_FELD, profilwert: { pfad: "passung.spielGehaeuse", herkunft: "Startwert" } } as typeof HOEHE_FELD] }), "test.text");
  assert.equal("profilwert" in mitProfil.felder[0]!, false);
  assert.deepEqual(b.felder[4], { name: "Kursiv", id: "kursiv", art: "schalter", an: false, ort: "seite" });
  assert.deepEqual(b.felder[5], { name: "Schrift", id: "schrift", art: "datei", endungen: [".ttf", ".otf"], ort: "seite" });
  assert.equal(b.rueckgaengig, "zurueck");
  assert.equal("rueckgaengig" in anforderungBild(textFrage, "test.text"), false);
  assert.equal(JSON.stringify(b), JSON.stringify(structuredClone(b)), "keine Funktionen, nichts Undefiniertes");
  assert.notEqual(b.felder[5].endungen, textFrage.felder[5].endungen, "Kopie, nicht dieselbe Liste");
});

test("G2a Protokoll: neue Antwortformen und erzeuger.setzen prüfen ihre Params streng; einmessen.* entfällt (v2)", () => {
  assert.ok(paramsPruefen("befehl.ausfuehren", { id: "x", antworten: ["breite=40", 'text="Hallo"', { feld: "breite", wert: 40 }, { feld: "kursiv", wert: true }, { text: "Hallo" }] }).ok);
  assert.equal(paramsPruefen("befehl.ausfuehren", { id: "x", antworten: [{ feld: "", wert: 1 }] }).ok, false);
  assert.equal(paramsPruefen("befehl.ausfuehren", { id: "x", antworten: [{ text: "a", feld: "b" }] }).ok, false);
  assert.ok(paramsPruefen("erzeuger.setzen", { id: "o1", parameter: { breite: 120, bauteile: '{"v":1}', deckel: true, mitte: [0, 0, 0] } }).ok);
  assert.equal(paramsPruefen("erzeuger.setzen", { id: "o1", parameter: {} }).ok, false, "mindestens ein Parameter");
  assert.equal(paramsPruefen("erzeuger.setzen", { id: "o1" }).ok, false);
  assert.equal(paramsPruefen("erzeuger.setzen", { id: "o1", parameter: { breite: 1 }, extra: 1 }).ok, false);
  assert.ok(paramsPruefen("erzeuger.setzen", { id: "Gehäuse 1", parameter: { breite: 1 }, ausgabe: "kurz" }).ok, "Name statt Id, kurze Ausgabe");
  assert.ok(istMethode("erzeuger.setzen"));
  for (const m of ["einmessen.lesen", "einmessen.setzen", "druck.check"]) assert.equal(istMethode(m), false, `${m} entfällt (druckerfrei)`);
});

// ── Skript-Hilfen ────────────────────────────────────────────────────────────────────────────────────────

test("Skript-Hilfen: Beispiele sind gültige Params, Antworten gültige SkriptAntworten, erwartet ist prüfbar", () => {
  assert.ok(alleBeispiele().length >= 20);
  for (const { id, nr, beispiel } of alleBeispiele()) {
    const name = `${id} #${nr + 1}`;
    for (const schritt of [...(beispiel.aufbau ?? []), { id, antworten: beispiel.antworten }]) {
      const r = paramsPruefen("befehl.ausfuehren", { id: schritt.id, antworten: schritt.antworten });
      assert.ok(r.ok, `${name}: ${JSON.stringify(!r.ok && r.probleme)}`);
      for (const a of schritt.antworten) assert.ok(SkriptAntwort.safeParse(a).success, `${name}: ${JSON.stringify(a)}`);
    }
    if (beispiel.teile) assert.ok(paramsPruefen("teile.suchen", { objekt: "o1", art: beispiel.teile.art, filter: beispiel.teile.filter }).ok, `${name}: teile`);
    const e = beispiel.erwartet;
    assert.ok(e && Object.keys(e).length > 0, `${name}: ohne erwartet kein Test`);
    if (e.volumen !== undefined) assert.ok(Number.isFinite(e.volumen) && e.volumen > 0, `${name}: volumen`);
    assert.ok(beispiel.ergebnis.length > 5, `${name}: ergebnis in Worten`);
  }
});

test("Skript-Hilfen: fern:false ohne Beispiele, stattdessen ist eine Fern-Methode; Bohrung mit Beispielen; alles eingefroren", () => {
  for (const [id, h] of Object.entries(SKRIPTE)) {
    assert.ok(Object.isFrozen(h) && Object.isFrozen(h.ablauf) && Object.isFrozen(h.beispiele), `${id}: nicht eingefroren`);
    assert.ok(h.ablauf.length >= 1 && h.ablauf.every((z) => z.trim()), `${id}: Ablauf`);
    if (h.fern === false) {
      assert.deepEqual(h.beispiele, [], `${id}: fern:false hat keine Beispiele`);
      if (h.stattdessen !== undefined) assert.ok(istMethode(h.stattdessen), `${id}: ${h.stattdessen} ist keine Methode`);
    } else assert.ok(h.beispiele.length >= 1 || !!h.ohneBeispiel, `${id}: mindestens ein Beispiel (oder ohneBeispiel mit Grund)`);
  }
  assert.equal(SKRIPTE["datei.exportieren"].stattdessen, "export.datei");
  assert.ok(SKRIPTE["koerper.bohrung"].beispiele.length >= 3, "Bohrung: Beispiele M3 Durchgang, Senkkopf, Einschmelz");
  assert.throws(() => ((SKRIPTE["koerper.quader"].beispiele as unknown[]).length = 0));
});

test("skriptAnmelden: hängt die Hilfen an angemeldete Befehle, überspringt unbekannte, mehrfach aufrufbar", () => {
  skriptAnmelden(); // vor dem Katalog: nichts zu tun, kein Fehler
  katalogAnmelden();
  netzBefehleAnmelden();
  assert.equal(befehl("koerper.quader")?.skript, undefined);
  skriptAnmelden();
  skriptAnmelden();
  assert.equal(befehl("koerper.quader")?.skript, SKRIPTE["koerper.quader"]);
  assert.equal(befehl("datei.speichern")?.skript?.fern, false);
  for (const id of Object.keys(SKRIPTE)) assert.ok(befehl(id), `Hilfe zu ${id}, den der Katalog nicht kennt`);
  // Ohne Eintrag in SKRIPTE keine Hilfe – eine nur hier angemeldete Id (seit F11 A3 hat transform.drehen eine)
  befehlAnmelden({ id: "test.spaeter", name: "spaeter", suchbegriffe: [], gruppe: "messen", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Test" });
  skriptAnmelden();
  assert.equal(befehl("test.spaeter")?.skript, undefined, "nicht gebaut: keine Hilfe");
});

// ── Verteiler ────────────────────────────────────────────────────────────────────────────────────────────

const atest = async (name: string, f: () => Promise<void>) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const kontext = (name = "test", signal = new AbortController().signal): FernKontext => ({ methode: "test", signal, client: { id: 1, name, cwd: null } satisfies FernClientInfo, zeitlimitMs: 0 });
const runde = () => new Promise((r) => setImmediate(r));
const fernFehler = (kuerzel: string) => (e: unknown) => e instanceof FernFehler && e.kuerzel === kuerzel;

await atest("Verteiler: Anzeige-Signale der Fern-Befehle beginnen leer (methoden-befehl.ts setzt sie)", async () => {
  assert.equal(fernSteuert.peek(), null);
  assert.equal(fernOffen.peek(), null);
});

await atest("Verteiler: unbekannte Methode, strenge Params (unbekannte Schlüssel, Grenzen) mit Problemen", async () => {
  methodeAnmelden("verlauf.rueckgaengig", (p) => ({ kannZurueck: true, kannVor: true, zurueck: null, vor: null, stand: 7, ausgefuehrt: p.schritte ?? 1 }));
  assert.throws(() => methodeAnmelden("verlauf.rueckgaengig", () => ({ kannZurueck: true, kannVor: true, zurueck: null, vor: null, stand: 7, ausgefuehrt: 1 })), /doppelt/);
  await assert.rejects(ausfuehren("befehl.ausfuehren", { id: "koerper.quader" }, kontext()), fernFehler("methode_unbekannt"));
  await assert.rejects(ausfuehren("_intern.gibtsnicht", {}, kontext()), fernFehler("methode_unbekannt"));
  const e = await ausfuehren("verlauf.rueckgaengig", { schritte: 0, quatsch: 1 }, kontext()).catch((x: unknown) => x);
  assert.ok(e instanceof FernFehler && e.kuerzel === "params");
  const probleme = (e.daten?.probleme ?? []) as { pfad: string; text: string }[];
  // v2: ein unbekannter Schlüssel steht unter seinem eigenen Namen, mit Vorschlag und den erlaubten (F12 §A3)
  assert.deepEqual(probleme.map((x) => x.pfad).sort(), ["quatsch", "schritte"]);
  // B: bis (Stand oder Marke) ist dazugekommen
  assert.match(probleme.find((x) => x.pfad === "quatsch")!.text, /^unbekannter Schlüssel „quatsch“ – Erlaubt: schritte, bis, erwarteterStand$/);
  assert.match(e.message, /quatsch/);
  assert.deepEqual(fehlerBild(e).daten, { probleme });
  assert.equal(((await ausfuehren("verlauf.rueckgaengig", { schritte: 3 }, kontext())) as { ausgefuehrt: number }).ausgefuehrt, 3);
  assert.equal(((await ausfuehren("verlauf.rueckgaengig", undefined, kontext())) as { ausgefuehrt: number }).ausgefuehrt, 1, "fehlende Params = {}");
});

await atest("Verteiler: ändernde Aufrufe nacheinander (fernBelegt), lesende daneben, Abbruch in der Warteschlange", async () => {
  const log: string[] = [];
  const weiter: (() => void)[] = [];
  methodeAnmelden("auswahl.setzen", async (p, kx) => {
    log.push(`start ${kx.client.name}`);
    await new Promise<void>((r) => weiter.push(r));
    log.push(`ende ${kx.client.name}`);
    return { auswahl: { objekte: p.objekte === "alle" ? [] : (p.objekte ?? []), teile: [] }, stand: 1 };
  });
  methodeAnmelden("verlauf.lesen", () => ({ liste: [], jetzt: 0, gekuerzt: 0, epoche: 0, kannZurueck: false, kannVor: false, zurueck: null, vor: null, stand: 1 }));
  const a = ausfuehren("auswahl.setzen", { objekte: ["o1"] }, kontext("a"));
  const b = ausfuehren("auswahl.setzen", { objekte: ["o2"] }, kontext("b"));
  const ab = new AbortController();
  const c = ausfuehren("auswahl.setzen", { objekte: ["o3"] }, kontext("c", ab.signal)).catch((x: unknown) => x);
  await runde();
  assert.deepEqual(log, ["start a"]);
  assert.deepEqual(fernBelegt.peek(), { client: "a", methode: "auswahl.setzen" });
  assert.equal(((await ausfuehren("verlauf.lesen", {}, kontext("leser"))) as { stand: number }).stand, 1, "lesend trotz Sperre");
  ab.abort("zeitlimit");
  const fehlerC = await c;
  assert.ok(fehlerC instanceof Abbruch && fehlerC.grund === "zeitlimit", "wartender Aufruf endet mit dem Abbruchgrund");
  assert.deepEqual(fehlerBild(fehlerC, ab.signal), { kuerzel: "abgebrochen", text: "Aufruf abgebrochen", daten: { durch: "zeitlimit" } });
  weiter.shift()!();
  assert.deepEqual(await a, { auswahl: { objekte: ["o1"], teile: [] }, stand: 1 });
  await runde();
  assert.deepEqual(log, ["start a", "ende a", "start b"], "c kam nie dran");
  assert.equal(fernBelegt.peek()?.client, "b");
  weiter.shift()!();
  await b;
  assert.equal(fernBelegt.peek(), null);
  const schonAb = new AbortController();
  schonAb.abort(new Abbruch("nutzer"));
  await assert.rejects(ausfuehren("auswahl.setzen", {}, kontext("d", schonAb.signal)), (x: unknown) => x instanceof Abbruch && x.grund === "nutzer");
  await assert.rejects(ausfuehren("verlauf.lesen", {}, kontext("d", schonAb.signal)), (x: unknown) => x instanceof Abbruch);
  assert.deepEqual(log, ["start a", "ende a", "start b", "ende b"]);
});

await atest("Verteiler: Fehlerbild für Kern-Fehler, Abbrüche und Fremdes", async () => {
  assert.deepEqual(fehlerBild(new KernFehler({ code: "geometrie_fehlgeschlagen", text: "kein Ergebnis" })), { kuerzel: "kern_fehler", text: "kein Ergebnis", daten: { kernCode: "geometrie_fehlgeschlagen" } });
  assert.equal(fehlerBild(new KernFehler({ code: "abgebrochen", text: "abgebrochen" })).kuerzel, "abgebrochen");
  assert.deepEqual(fehlerBild(new Abbruch("nutzer")).daten, { durch: "nutzer" });
  const ab = new AbortController();
  ab.abort("client");
  assert.deepEqual(fehlerBild(Object.assign(new Error("x"), { name: "AbortError" }), ab.signal).daten, { durch: "client" });
  assert.deepEqual(fehlerBild(new FernFehler("belegt", "läuft", { hinweis: "warten" })), { kuerzel: "belegt", text: "läuft", daten: { hinweis: "warten" } });
  assert.equal(new FernFehler("gibt_es_nicht" as "intern", "x").kuerzel, "intern");
  assert.deepEqual(fehlerBild(new TypeError("kaputt")), { kuerzel: "intern", text: "Interner Fehler: kaputt" });
  assert.equal(fehlerBild("roh").kuerzel, "intern");
});

console.log(`\nAlle ${n} Antwort- und Verteiler-Tests bestanden.`);
