// Ausdrücke in Rezepten (src/rezepte/ausdruck.ts), Auswerten und die Regel „abgeschlossen“
// (src/rezepte/auswerten.ts), das Datenmodell (src/daten/rezept.ts). Rein, ohne Kern.
//   node scripts/rezept-ausdruck-test.ts
import assert from "node:assert/strict";
import { Rezept, REZEPT_GRENZEN, rezeptLesbar, RezeptParameter } from "../src/daten/rezept.ts";
import { projektPruefen } from "../src/daten/schema.ts";
import { AUSDRUCK_MAX, AusdruckFehler, ausdruckAuswerten, ausdruckNamen, textAuswerten, wertAuswerten, wertNamen, zahlText } from "../src/rezepte/ausdruck.ts";
import { abgeschlossenPruefen, befehlErlaubt, type Problem, RezeptFehler, rezeptPruefen, schritteAuswerten, werteBilden } from "../src/rezepte/auswerten.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));
const W = { innenbreite: 78, wand: 3, platte: 4, handy: 10, x: 2.5 };
const e = (t: string, w: Record<string, number> = W) => ausdruckAuswerten(t, w);
const wirft = (t: string, art: string, w: Record<string, number> = W) => assert.throws(() => e(t, w), (f: unknown) => f instanceof AusdruckFehler && f.art === art, `${t} → ${art}`);

test("Rechnen: Punkt vor Strich, Klammern, Vorzeichen, Dezimalpunkt, .5 und 5.", () => {
  assert.equal(e("1+2*3"), 7);
  assert.equal(e("(1+2)*3"), 9);
  assert.equal(e("-2*-3"), 6);
  assert.equal(e("--4"), 4);
  assert.equal(e("+5-2"), 3);
  assert.equal(e("10/4"), 2.5);
  assert.equal(e(".5+5."), 5.5);
  assert.equal(e(" innenbreite + 2 * wand "), 84);
  assert.equal(e("innenbreite/2+wand"), 42);
  assert.equal(e("x*2"), 5);
  assert.equal(e("10-3-2"), 5, "links assoziativ");
  assert.equal(e("100/10/2"), 5);
});
test("Funktionen und pi: min max abs round sqrt", () => {
  assert.equal(e("min(3, 2, 5)"), 2);
  assert.equal(e("max(innenbreite; 100)"), 100);
  assert.equal(e("abs(-7.5)"), 7.5);
  assert.equal(e("round(2.6)"), 3);
  assert.equal(e("round(2.567, 2)"), 2.57);
  assert.equal(e("sqrt(16)"), 4);
  assert.ok(Math.abs(e("pi") - Math.PI) < 1e-12);
  assert.ok(Math.abs(e("2*pi*sqrt(wand*wand)") - 6 * Math.PI * 1) < 1e-9 * 20);
  assert.equal(e("min(max(1,5),3)"), 3);
});
test("Fehler: Division durch 0, unbekannter Name mit Vorschlag, Syntax, Funktion, Wurzel, nicht endlich", () => {
  wirft("innenbreite/0", "null");
  wirft("1/(wand-3)", "null");
  wirft("innenbreit*2", "name");
  assert.throws(() => e("innenbreit*2"), (f: AusdruckFehler) => f.vorschlag === "innenbreite" && /meintest du „innenbreite“/.test(f.message) && f.bezeichner === "innenbreit");
  wirft("gibts", "name");
  wirft("1+", "syntax");
  wirft("(1+2", "syntax");
  wirft("1 2", "syntax");
  wirft("", "syntax");
  wirft("2 ** 3", "syntax");
  wirft("1,5+1", "syntax", {}); // Komma ist ein Trenner, kein Dezimalzeichen
  wirft("nope(2)", "funktion");
  wirft("min()", "funktion");
  wirft("abs(1,2)", "funktion");
  wirft("sqrt(-1)", "zahl");
  wirft("1e999", "syntax"); // keine Exponenten
  wirft("9".repeat(400) + "*9".repeat(0), "zahl"); // 10^400 = Infinity
});
test("Kein Code: Namen wie constructor/__proto__/this, Aufrufe, Punkt-Zugriffe, Klammern, Backticks – alles Fehler, nichts läuft", () => {
  for (const t of ["constructor", "__proto__", "toString", "this", "globalThis", "process", "hasOwnProperty", "Math.max(1,2)", "a.b", "[1]", "{}", "`1`", "'a'", "\"a\"", "x=1", "x;y", "1;process.exit(1)", "(function(){})()", "eval('1')", "Function('return 1')()", "import('fs')", "1&&2", "!1", "x?1:2"])
    assert.throws(() => e(t), (f: unknown) => f instanceof AusdruckFehler, t);
  assert.equal(Object.keys(globalThis).includes("gehackt"), false);
  // leere Werte: nur eigene Namen zählen (kein Prototyp)
  assert.throws(() => e("constructor", {}), (f: AusdruckFehler) => f.art === "name");
  assert.throws(() => e("toString", {}), (f: AusdruckFehler) => f.art === "name");
  // zu lang / zu tief
  assert.throws(() => e("1+".repeat(300) + "1"), (f: AusdruckFehler) => f.art === "syntax");
  assert.throws(() => e("(".repeat(100) + "1" + ")".repeat(100)), (f: AusdruckFehler) => f.art === "syntax");
});
test("Namen im Ausdruck, zahlText (Dezimalpunkt, kein Exponent)", () => {
  assert.deepEqual(ausdruckNamen("innenbreite/2 + max(wand, 2*pi)"), ["innenbreite", "wand"]);
  assert.equal(zahlText(1.5), "1.5");
  assert.equal(zahlText(-39), "-39");
  assert.equal(zahlText(0.1 + 0.2), "0.3");
  assert.equal(zahlText(1e-12), "0");
  assert.equal(zahlText(123456789012), "123456789012");
});
test("Werte: ganzer Wert wird Zahl, Teiltext mit Dezimalpunkt, $alias bleibt, tief und ohne die Eingabe zu ändern", () => {
  assert.equal(textAuswerten("${innenbreite+2*wand}", W), 84);
  assert.equal(textAuswerten("  ${wand}  ", W), 3);
  assert.equal(textAuswerten("@${-innenbreite/2},0,${platte}", W), "@-39,0,4");
  assert.equal(textAuswerten("@${x},${x*2}|$platte|oben", W), "@2.5,5|$platte|oben");
  assert.equal(textAuswerten("ohne", W), "ohne");
  assert.throws(() => textAuswerten("@${x", W), (f: AusdruckFehler) => f.art === "syntax");
  const eingabe = { a: ["${wand}", { b: "${platte*2}", c: "$halter", d: 5, e: true, f: null }] };
  const kopie = structuredClone(eingabe);
  assert.deepEqual(wertAuswerten(eingabe, W), { a: [3, { b: 8, c: "$halter", d: 5, e: true, f: null }] });
  assert.deepEqual(eingabe, kopie);
  assert.deepEqual([...wertNamen(eingabe)].sort(), ["platte", "wand"]);
});

// ── Datenmodell ──
const rezept = (extra: Record<string, unknown> = {}) => ({
  id: "r1",
  name: "Halter",
  version: 1,
  parameter: [{ name: "breite", wert: 20, min: 5, max: 100, einheit: "mm" }],
  schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${breite}", 10, 10] }, als: "$a" }],
  ergebnis: ["$a"],
  quelle: { client: "Claude", datum: "2026-11-03T08:00:00.000Z" },
  ...extra,
});
const schlecht = (extra: Record<string, unknown>, text: RegExp) => {
  const r = Rezept.safeParse(rezept(extra));
  assert.ok(!r.success, JSON.stringify(extra).slice(0, 80));
  assert.match(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" | "), text);
};
test("Datenmodell: gültiges Rezept, Grenzen und Fehler", () => {
  assert.ok(Rezept.safeParse(rezept()).success);
  schlecht({ name: "" }, /name/);
  schlecht({ name: "x".repeat(81) }, /name/);
  // Groß/klein gelten (lochD), Ziffer vorn, Bindestrich, Umlaut und Leerzeichen nicht; die Meldung nennt die Regel
  assert.ok(Rezept.safeParse(rezept({ parameter: [{ name: "Breite", wert: 1 }, { name: "lochD", wert: 2 }] })).success);
  for (const n of ["1breite", "x-y", "bräite", "a b"]) schlecht({ parameter: [{ name: n, wert: 1 }] }, new RegExp(`Parametername „${n}“ ungültig – erlaubt sind Buchstaben \\(a–z, A–Z\\), Ziffern und _`));
  schlecht({ parameter: [{ name: "Rezept", wert: 1 }] }, /reserviert/);
  schlecht({ parameter: [{ name: "a", wert: 1 }, { name: "a", wert: 2 }] }, /doppelt/);
  schlecht({ parameter: [{ name: "rezept", wert: 1 }] }, /reserviert/);
  schlecht({ parameter: [{ name: "lage", wert: 1 }] }, /reserviert/);
  schlecht({ parameter: [{ name: "a", wert: 1, min: 5 }] }, /unter min/);
  schlecht({ parameter: [{ name: "a", wert: 9, max: 5 }] }, /über max/);
  schlecht({ parameter: [{ name: "a", wert: 1, min: 9, max: 5 }] }, /min liegt über max/);
  schlecht({ parameter: Array.from({ length: REZEPT_GRENZEN.parameter + 1 }, (_, i) => ({ name: `p${i}`, wert: 1 })) }, /parameter/);
  schlecht({ schritte: [] }, /schritte/);
  schlecht({ schritte: Array.from({ length: 201 }, () => ({ befehl: "x" })) }, /schritte/);
  schlecht({ schritte: [{ befehl: "a", pruefe: {} }] }, /genau eins/);
  schlecht({ schritte: [{ als: "$a" }] }, /genau eins/);
  schlecht({ ergebnis: ["halter"] }, /Alias/);
  schlecht({ ergebnis: ["$a", "$a"] }, /doppelt/);
  schlecht({ ergebnis: [] }, /ergebnis/);
  schlecht({ quelle: { client: "x", datum: "gestern" } }, /datum/);
  schlecht({ schritte: [{ befehl: "x", parameter: { text: "a".repeat(REZEPT_GRENZEN.bytes) } }] }, /über 256 KB/);
  assert.ok(RezeptParameter.safeParse({ name: "a1_b", wert: 1, einheit: "°", schritt: 0.5, text: "x".repeat(120) }).success);
  assert.ok(!RezeptParameter.safeParse({ name: "a", wert: 1, text: "x".repeat(121) }).success);
  assert.ok(!RezeptParameter.safeParse({ name: "a", wert: 1, einheit: "m" }).success);
});
test("Projektschema: rezepte additiv und offen (neuere Version bitgleich), Ids eindeutig, höchstens 100", () => {
  const zeit = "2026-11-03T08:00:00Z";
  const basis = { manifest: { format: "formwerk-projekt", version: 3, app: "Formwerk 0.8.8", kern: "wasm", erstellt: zeit, geaendert: zeit }, objekte: [], gruppen: [], komponenten: [], variablen: [] };
  const ohne = projektPruefen(basis);
  assert.equal("rezepte" in ohne, false, "ältere Projekte bekommen kein Feld");
  const zukunft = rezept({ id: "r2", version: 2, neu: { x: [1, { y: 2 }] }, parameter: [{ name: "b", wert: 1, kurve: "weich" }] });
  const mit = projektPruefen({ ...basis, rezepte: [rezept(), zukunft] });
  assert.equal(JSON.stringify(mit.rezepte), JSON.stringify([rezept(), zukunft]));
  assert.deepEqual(mit.rezepte!.map(rezeptLesbar), [true, false]);
  assert.throws(() => projektPruefen({ ...basis, rezepte: [rezept(), rezept()] }), /Rezept-Id doppelt/);
  assert.throws(() => projektPruefen({ ...basis, rezepte: Array.from({ length: 101 }, (_, i) => rezept({ id: `r${i}` })) }), /rezepte/);
  assert.throws(() => projektPruefen({ ...basis, rezepte: [rezept({ schritte: [] })] }), /schritte/);
});

// ── Auswerten ──
const R = Rezept.parse(rezept());
test("werteBilden: Startwerte, Überschreiben (Zahl, Text, Ausdruck, {wert}), min/max, unbekannte Namen mit Vorschlag", () => {
  assert.deepEqual(werteBilden(R, {}), { breite: 20 });
  assert.deepEqual(werteBilden(R, { breite: 33 }), { breite: 33 });
  assert.deepEqual(werteBilden(R, { breite: "40.5" }), { breite: 40.5 });
  assert.deepEqual(werteBilden(R, { breite: "${breite+10}" }), { breite: 30 });
  assert.deepEqual(werteBilden(R, { breite: { wert: 12 } }), { breite: 12 });
  const f = (g: Record<string, unknown>) => {
    try {
      werteBilden(R, g);
    } catch (x) {
      return x as RezeptFehler;
    }
    assert.fail("kein Fehler");
  };
  assert.equal(f({ breite: 101 }).kuerzel, "params");
  assert.equal((f({ breite: 101 }).daten.probleme as { pfad: string }[])[0]!.pfad, "parameter.breite");
  assert.match(f({ breite: 4 }).message, /unter dem Minimum 5 mm/);
  assert.match(f({ breit: 5 }).message, /meintest du „breite“/);
  assert.match(f({ breite: "abc" }).message, /braucht eine Zahl/);
  assert.match(f({ breite: Number.NaN }).message, /braucht eine Zahl/);
  assert.match(f({ breite: "${nix}" }).message, /Unbekannter Name/);
});
test("schritteAuswerten: Zahlen eingesetzt, jeder Schritt gegen StapelSchritt geprüft", () => {
  const s = schritteAuswerten(R, { breite: 30 });
  assert.deepEqual(((s[0] as unknown) as { parameter: { groesse: unknown } }).parameter.groesse, [30, 10, 10]);
  const kaputt = Rezept.parse(rezept({ schritte: [{ befehl: "koerper.quader", als: "halter-ohne-dollar" }] }));
  assert.throws(() => schritteAuswerten(kaputt, { breite: 30 }), (f: RezeptFehler) => f.kuerzel === "params" && /schritte\[0\]/.test(JSON.stringify(f.daten)));
  const div = Rezept.parse(rezept({ schritte: [{ befehl: "koerper.quader", parameter: { mitte: ["${breite/0}", 0, 0] }, als: "$a" }] }));
  assert.throws(() => schritteAuswerten(div, { breite: 30 }), (f: RezeptFehler) => (f.daten.probleme as { pfad: string }[])[0]!.pfad === "parameter.breite");
});
test("abgeschlossen: nur $Aliase früherer Schritte; fremde Ids/Namen, unbekannte Aliase, Tags, ergebnis ohne Alias → params", () => {
  const ok = (schritte: unknown[], ergebnis = ["$a"]) => abgeschlossenPruefen({ name: "T", schritte: schritte as never, ergebnis });
  const q = { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: [1, 1, 1] }, als: "$a" };
  ok([q]);
  ok([q, { befehl: "bearbeiten.fase", parameter: { kanten: { objekt: "$a", art: "kante", filter: { kante: "konvex" } }, breite: 1 } }]);
  ok([q, { befehl: "bearbeiten.fase", auswahl: { objekte: ["$a"], teile: [{ objekt: "$a", rolle: "oben" }] }, antworten: ["@0,0,1|$a|oben", { punkt: [0, 0, 1], objekt: "$a" }] }]);
  ok([q, { objekt: { ids: ["$a"], ausrichten: { z: "min", an: "ursprung" } } }, { pruefe: { objekt: "$a", volumen: 1 } }, { setzen: { id: "$a", parameter: { x: 1 } } }]);
  ok([q, { erzeuger: { art: "gehaeuse", als: "$g" } }, { pruefe: { objekt: "$g.deckel", gueltig: true } }], ["$a", "$g"]);
  const nein = (schritte: unknown[], text: RegExp, ergebnis = ["$a"]) => assert.throws(() => ok(schritte, ergebnis), (f: RezeptFehler) => f.kuerzel === "params" && text.test(f.message), text.source);
  nein([q, { befehl: "x", auswahl: { objekte: ["omvzz420n0"] } }], /greift auf ‚omvzz420n0‘ zu – erst als eigenen Schritt anlegen/);
  nein([q, { befehl: "x", auswahl: { objekte: ["Platte"] } }], /‚Platte‘/);
  nein([q, { befehl: "x", parameter: { profil: "Skizze" } }], /‚Skizze‘/);
  nein([q, { befehl: "x", parameter: { orte: [{ objekt: "Platte", rolle: "oben", punkt: [0, 0, 0] }] } }], /‚Platte‘/);
  nein([q, { befehl: "x", antworten: ["@0,0,0|Platte|oben"] }], /‚Platte‘/);
  nein([q, { pruefe: { objekt: "Platte", gueltig: true } }], /‚Platte‘/);
  nein([q, { setzen: { id: "Platte", parameter: { x: 1 } } }], /‚Platte‘/);
  nein([q, { objekt: { ids: ["Platte"], sichtbar: false } }], /‚Platte‘/);
  nein([q, { pruefe: { messen: { a: { objekt: "Platte" }, b: { objekt: "$a" } }, abstand: 1 } }], /‚Platte‘/);
  nein([{ befehl: "x", auswahl: { objekte: ["$a"] } }, q], /Alias ‚\$a‘ gibt es hier noch nicht/);
  nein([q, { befehl: "x", auswahl: { objekte: ["$b.deckel"] } }], /‚\$b\.deckel‘/);
  nein([q, { befehl: "x", parameter: { kanten: { objekt: "$a", art: "kante", tag: 4 } } }], /Tags gelten nur bis/);
  nein([q, { befehl: "x", auswahl: { teile: [{ objekt: "$a", art: "flaeche", tags: [1, 2] }] } }], /Tags gelten nur bis/);
  nein([q, { befehl: "x", auswahl: { objekte: ["${nix}"] } }], /greift auf/);
  nein([q], /Ergebnis \$halter wird in keinem Schritt/, ["$halter"]);
  assert.throws(() => rezeptPruefen({ name: "T", parameter: [], schritte: [{ ...q, parameter: { groesse: ["${nix}", 1, 1] } }] as never, ergebnis: ["$a"] }), (f: RezeptFehler) => /Unbekannter Name „nix“/.test(f.message));
});

test("Allowlist: Rezepte bauen nur Geometrie – keine Dateien, kein Verlauf, keine Ansicht, kein Text mit Schriftdatei, kein Bild-Relief", () => {
  for (const ok of ["koerper.quader", "koerper.bohrung", "kurven.rechteck", "ebene.versetzt", "transform.verschieben", "bearbeiten.fase", "bearbeiten.versatz", "erzeuger.gehaeuse", "druck.scharnier", "gridfinity.behaelter", "messen.abstand", "netz.boolean"]) assert.ok(befehlErlaubt(ok), ok);
  for (const nein of ["datei.importieren", "datei.exportieren", "datei.oeffnen", "datei.speichern", "datei.neu", "relief.bild", "erzeuger.text", "erzeuger.bearbeiten", "bearbeiten.rueckgaengig", "bearbeiten.wiederholen", "bearbeiten.kopieren", "bearbeiten.einfuegen", "ansicht.alles", "ansicht.schnitt", "koerper.", "koerper", "", "eval", "kurven", "Datei.importieren", "koerper.quader ", "x.koerper.quader"]) assert.ok(!befehlErlaubt(nein), `„${nein}“ darf nicht erlaubt sein`);
  const rezeptMit = (schritte: unknown[]) => ({ name: "T", parameter: [], schritte: schritte as never, ergebnis: ["$a"] });
  const q = { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: [1, 1, 1] }, als: "$a" };
  assert.doesNotThrow(() => rezeptPruefen(rezeptMit([q])));
  assert.throws(() => rezeptPruefen(rezeptMit([{ befehl: "datei.importieren", antworten: ["~/geheim.stl"], als: "$a" }])), (f: RezeptFehler) => f.kuerzel === "params" && /„datei\.importieren“ ist in Rezepten nicht erlaubt/.test(f.message));
  assert.throws(() => rezeptPruefen(rezeptMit([q, { erzeuger: { art: "text", parameter: { schrift: "/etc/passwd" }, als: "$b" } }])), (f: RezeptFehler) => /Erzeuger „text“ ist in Rezepten nicht erlaubt/.test(f.message));
  assert.throws(() => rezeptPruefen(rezeptMit([q, { erzeuger: { art: "relief", als: "$b" } }])), (f: RezeptFehler) => /relief/.test(f.message));
  assert.doesNotThrow(() => rezeptPruefen(rezeptMit([q, { erzeuger: { art: "gehaeuse", als: "$b" } }])));
});

// ── Regressionen aus 0.9.1 (auch aus Fuzz-Läufen) ───────────────────────────────────────────────────────
const meldung = (t: string, w: Record<string, number> = W): AusdruckFehler => {
  try {
    e(t, w);
  } catch (f) {
    assert.ok(f instanceof AusdruckFehler, `${t}: ${f}`);
    return f;
  }
  return assert.fail(`${t}: kein Fehler`);
};
test("fuzz-N2: Ausdruck in einem gegebenen Wert (Tippfehler, /0, fehlende }) → params mit pfad, nicht intern", () => {
  for (const [g, text] of [["${breit/5}", /meintest du „breite“/], ["${breite/0}", /Division durch 0/], ["${(breite", /fehlt/]] as const) {
    assert.throws(() => werteBilden(R, { breite: g }), (f: unknown) => f instanceof RezeptFehler && f.kuerzel === "params" && (f.daten.probleme as Problem[])[0]!.pfad === "parameter.breite" && text.test(f.message), g);
  }
});
test("Parameter „pi“ ist reserviert (Konstante), „min“ bleibt erlaubt", () => {
  const mitPi = { name: "Pi", parameter: [{ name: "pi", wert: 5 }], schritte: [{ befehl: "koerper.quader", parameter: { groesse: ["${pi}", 1, 1] }, als: "$a" }], ergebnis: ["$a"] } as never;
  assert.throws(() => rezeptPruefen(mitPi), (e: unknown) => e instanceof RezeptFehler && e.kuerzel === "params" && /reserviert \(Konstante pi\)/.test(e.message));
  assert.equal(RezeptParameter.safeParse({ name: "min", wert: 5 }).success, true);
});
test("ein älteres Projekt mit einem Rezept-Parameter „pi“ lädt weiter (die Reservierung greift erst beim Anlegen/Abspielen)", () => {
  const zeit = "2026-11-03T08:00:00Z";
  const basis = { manifest: { format: "formwerk-projekt", version: 3, app: "Formwerk 0.8.9", kern: "wasm", erstellt: zeit, geaendert: zeit }, objekte: [], gruppen: [], komponenten: [], variablen: [] };
  const alt = { id: "r1", name: "Alt", version: 1, quelle: { client: "Claude", datum: zeit }, parameter: [{ name: "pi", wert: 3 }], schritte: [{ befehl: "koerper.quader", parameter: { groesse: [10, 10, 10] }, als: "$a" }], ergebnis: ["$a"] };
  const p = projektPruefen({ ...basis, rezepte: [alt] });
  assert.equal(p.rezepte?.[0]?.parameter[0]?.name, "pi");
});
test("Unicode-Minus, × und ÷ wie in zahlLesen; Gedankenstrich bleibt Fehler, Meldung zeigt den Originaltext", () => {
  assert.equal(e("5−2"), 3);
  assert.equal(e("2×3"), 6);
  assert.equal(e("6÷4"), 1.5);
  assert.equal(e("−wand"), -3);
  wirft("5–2", "syntax");
  assert.match(meldung("5−").message, /„5−“/);
});
test("Zu große Werte und Literale → zahl; zahlText nie mit Exponent", () => {
  assert.throws(() => textAuswerten("@${1000000*1000000*1000000*1000000},0", {}), (f: unknown) => f instanceof AusdruckFehler && f.art === "zahl");
  wirft(`min(${"9".repeat(400)},5)`, "zahl");
  wirft(`5/${"9".repeat(400)}`, "zahl");
  assert.equal(zahlText(123456789012), "123456789012");
  assert.equal(zahlText(1e21), "1000000000000000000000");
  assert.equal(zahlText(-1e24).includes("e"), false);
});
test("round nimmt nur ganze Stellen von −15 bis 15", () => {
  wirft("round(1,0.5)", "funktion");
  wirft("round(1.5,400)", "funktion");
  wirft("round(5,-400)", "funktion");
  assert.equal(e("round(1234,-2)"), 1200);
  assert.equal(e("round(2.567, 2)"), 2.57);
});
test("Fehlerposition bei fehlender „)“", () => {
  assert.match(meldung("(1+2").message, /bei Zeichen 5/);
  assert.match(meldung("min(1 2)").message, /bei Zeichen 7/);
  assert.match(meldung("(1 2)").message, /bei Zeichen 4/);
});
test("Vorschläge und Meldungen bei Namen", () => {
  assert.equal(meldung("y", { x: 1 }).vorschlag, undefined);
  assert.equal(meldung("q", { a: 1, b: 2 }).vorschlag, undefined);
  assert.equal(meldung("innenbreit").vorschlag, "innenbreite");
  assert.equal(meldung("Pi").vorschlag, "pi");
  assert.match(meldung("sqrt").message, /sqrt\(/);
  assert.match(meldung("innenbreite (2)").message, /ist ein Parameter/);
  const zwoelf = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, i]));
  assert.match(meldung("zzzzzz", zwoelf).message, /4 weitere/);
});
test("Meldung bei fehlender „}“ bleibt kurz", () => {
  const lang = "@${a" + "x".repeat(100000);
  assert.throws(() => textAuswerten(lang, { a: 1 }), (f: unknown) => f instanceof AusdruckFehler && f.art === "syntax" && f.message.length < 300 && f.ausdruck.length < 300);
  assert.throws(() => wertNamen({ t: lang }), (f: unknown) => f instanceof AusdruckFehler && f.art === "syntax" && f.message.length < 300);
});
test("Tief verschachtelte Schritte → Schema-Fehler bzw. params, nie RangeError; 30 Ebenen im Wert gehen", () => {
  const tief = (n: number) => JSON.parse("[".repeat(n) + "]".repeat(n)) as unknown;
  const r = (x: unknown) => rezept({ schritte: [{ befehl: "koerper.quader", parameter: { x }, als: "$a" }], ergebnis: ["$a"] });
  assert.equal(Rezept.safeParse(r(tief(5000))).success, false);
  assert.throws(() => rezeptPruefen(r(tief(5000)) as never), (f: unknown) => f instanceof RezeptFehler && f.kuerzel === "params");
  assert.throws(() => wertAuswerten(tief(5000), {}), (f: unknown) => f instanceof AusdruckFehler && f.art === "syntax");
  assert.throws(() => wertNamen(tief(5000)), (f: unknown) => f instanceof AusdruckFehler && f.art === "syntax");
  assert.deepEqual(wertAuswerten(tief(30), {}), tief(30));
  assert.equal(Rezept.safeParse(r(tief(20))).success, true);
  // fremdes Objekt in 25-fach verschachteltem nicht → params; noch tiefer → params statt still angenommen
  const q = { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: [1, 1, 1] }, als: "$k" };
  const mitNicht = (n: number) => {
    let f: Record<string, unknown> = { objekt: "Platte", art: "kante", filter: { kante: "konvex" } };
    for (let i = 0; i < n; i++) f = { nicht: f };
    return [q, { befehl: "bearbeiten.fase", parameter: { kanten: { objekt: "$k", art: "kante", filter: f }, breite: 1 } }];
  };
  assert.throws(() => abgeschlossenPruefen({ name: "T", schritte: mitNicht(25) as never, ergebnis: ["$k"] }), (f: unknown) => f instanceof RezeptFehler && f.kuerzel === "params" && /‚Platte‘/.test(f.message));
  assert.throws(() => abgeschlossenPruefen({ name: "T", schritte: mitNicht(60) as never, ergebnis: ["$k"] }), (f: unknown) => f instanceof RezeptFehler && f.kuerzel === "params");
});
test("Fuzz mit festem Seed – Bezugswerte, nur AusdruckFehler, zahlText ohne Exponent, JSON-Werte", () => {
  let s = 0x9e3779b9; // mulberry32
  const zufall = () => ((s = (s + 0x6d2b79f5) | 0), (((s ^ (s >>> 15)) * (1 | s)) >>> 0) / 2 ** 32);
  const wahl = <T,>(a: readonly T[]): T => a[Math.floor(zufall() * a.length)]!;
  const FW = { innenbreite: 78, wand: 3, platte: 4, x: 2.5 };
  const namen = Object.keys(FW);
  const gen = (tiefe: number): [string, number] => {
    const r = zufall();
    if (tiefe > 5 || r < 0.3) {
      if (zufall() < 0.5) {
        const n = wahl(namen);
        return [n, FW[n as keyof typeof FW]];
      }
      const v = Math.floor(zufall() * 1000) / (zufall() < 0.5 ? 1 : 10);
      return [String(v), v];
    }
    if (r < 0.4) {
      const [t, v] = gen(tiefe + 1);
      return [/^[-\w.]+$/.test(t) ? `-${t}` : `-(${t})`, -v];
    }
    if (r < 0.5) {
      const [t, v] = gen(tiefe + 1);
      return [`(${t})`, v];
    }
    if (r < 0.6) {
      const a = gen(tiefe + 1);
      const b = gen(tiefe + 1);
      return [`min(${a[0]}, ${b[0]})`, Math.min(a[1], b[1])];
    }
    if (r < 0.65) {
      const a = gen(tiefe + 1);
      return [`abs(${a[0]})`, Math.abs(a[1])];
    }
    const op = wahl(["+", "-", "*", "/"] as const);
    const a = gen(tiefe + 1);
    const b = gen(tiefe + 1);
    return [`(${a[0]})${wahl(["", " "])}${op}${wahl(["", " "])}(${b[0]})`, op === "+" ? a[1] + b[1] : op === "-" ? a[1] - b[1] : op === "*" ? a[1] * b[1] : a[1] / b[1]];
  };
  let gleich = 0;
  for (let k = 0; k < 1500; k++) {
    const [t, v] = gen(0);
    if (t.length > AUSDRUCK_MAX) continue;
    try {
      const r = ausdruckAuswerten(t, FW);
      assert.ok(Number.isFinite(v) && Math.abs(r - v) <= 1e-9 * Math.max(1, Math.abs(v)), `${t}: ${r} ≠ ${v}`);
      assert.equal(textAuswerten("${" + t + "}", FW), r);
      assert.ok(ausdruckNamen(t).every((n) => namen.includes(n)));
      gleich++;
    } catch (f) {
      assert.ok(f instanceof AusdruckFehler && (f.art === "null" || f.art === "zahl"), `${t}: ${f}`);
    }
  }
  assert.ok(gleich > 1000, `nur ${gleich} gerechnet`);
  // Rangfolge und Assoziativität ohne Klammern
  for (let k = 0; k < 300; k++) {
    const a = 1 + Math.floor(zufall() * 9);
    const b = 1 + Math.floor(zufall() * 9);
    const c = 1 + Math.floor(zufall() * 9);
    assert.equal(e(`${a}-${b}-${c}`, {}), a - b - c);
    assert.equal(e(`${a}+${b}*${c}`, {}), a + b * c);
    assert.ok(Math.abs(e(`${a}/${b}/${c}`, {}) - a / b / c) < 1e-12);
    assert.equal(e(`-${a}*${b}`, {}), -a * b);
  }
  const zeichen = [..."0123456789.+-*/(),; abcpixyz_$`'\"[]{}=!?&|^%~\\\n\t−×÷", "min", "max", "sqrt(", "round(", "constructor", "__proto__", "pi", "${", "}"];
  for (let k = 0; k < 8000; k++) {
    const t = Array.from({ length: 1 + Math.floor(zufall() * 30) }, () => wahl(zeichen)).join("");
    try {
      assert.ok(Number.isFinite(ausdruckAuswerten(t, FW)));
    } catch (f) {
      assert.ok(f instanceof AusdruckFehler, `${JSON.stringify(t)}: ${f}`);
    }
    try {
      textAuswerten(t, FW);
    } catch (f) {
      assert.ok(f instanceof AusdruckFehler, `text ${JSON.stringify(t)}: ${f}`);
    }
  }
  for (let k = 0; k < 3000; k++) {
    const n = (zufall() - 0.5) * 10 ** Math.floor(zufall() * 31 - 6);
    const t = zahlText(n);
    assert.ok(!/e/i.test(t), `${n} → ${t}`);
    assert.ok(Math.abs(Number.parseFloat(t) - n) <= 1e-9 + 1e-15 * Math.abs(n), `${n} → ${t}`);
  }
  const json = (tiefe: number): unknown => {
    const r = zufall();
    if (tiefe > 6 || r < 0.35) return wahl<unknown>([1, -2.5, "${wand*2}", "@${x},0", "text", "${", null, true, "$a"]);
    if (r < 0.65) return Array.from({ length: Math.floor(zufall() * 4) }, () => json(tiefe + 1));
    return Object.fromEntries(Array.from({ length: Math.floor(zufall() * 4) }, (_, i) => [wahl(["a", "b", "objekt", "constructor"]) + i, json(tiefe + 1)]));
  };
  for (let k = 0; k < 500; k++) {
    const j = json(0);
    const vorher = JSON.stringify(j);
    try {
      assert.ok([...wertNamen(j)].every((n) => namen.includes(n)));
      wertAuswerten(j, FW);
    } catch (f) {
      assert.ok(f instanceof AusdruckFehler, `${vorher}: ${f}`);
    }
    assert.equal(JSON.stringify(j), vorher, "Eingabe unverändert");
  }
});

console.log(`\n${n} Rezept-Ausdruck-Tests grün`);
