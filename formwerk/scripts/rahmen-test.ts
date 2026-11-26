// Befehls-Rahmen ohne Kern: Optionsgruppen und Tasten, Laufergebnis von
// starten, ereignisgesteuertes Warten auf die nächste Anforderung (Fernsteuerung), Ablehnung ohne Befehlsende.
// Dazu der Rahmen-Kern: Feldarten, Feld- und Text-Antworten ohne
// bzw. mit Enter, Gleichheitsregel, Prüfung gegen min/max, Fern-Kurzschrift bis zum Befehl, Kontext.parameter,
// interne Befehle, uebernehmen {ersetzen}, getippt/eingabe, Befehls-Undo.
// Eigene Test-Befehle und ein Schein-Zustand – so prüft der Test nur den Rahmen.
//   node scripts/rahmen-test.ts
import assert from "node:assert/strict";
import {
  Abbruch,
  abbrechen,
  aktiv,
  type Anforderung,
  anforderung,
  anforderungsTasten,
  type Antwort,
  antwortPruefen,
  antworten,
  type Ausfuehrung,
  eingabe,
  erweitertTeilen,
  type Feld,
  feldAntwort,
  feldSchluessel,
  feldSuchen,
  getippt,
  gleichheitsRegel,
  infoZeilen,
  type Kontext,
  leistenText,
  leistenZahlen,
  meldung,
  naechsteAnforderung,
  naechsteOption,
  rahmenEinrichten,
  rueckgaengigAntwort,
  starten,
  unveraendert,
  type WahlGruppe,
  type WahlOption,
  eingabeAbweisen,
  eingabeSatz,
  eingabeZuruecknehmen,
  folgeFelder,
  werteFuerFelder,
  zahlenVerteilen,
  Zeitlimit,
  zuletzt,
} from "../src/befehle/rahmen.ts";
import { alleBefehle, befehlAnmelden, direktSetzen, suchen } from "../src/befehle/register.ts";
import { anforderungBild, antwortAuslegen } from "../src/fern/antwort.ts";
import type { SkriptAntwort } from "../src/fern/protokoll.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { Zustand } from "../src/szene/szene.ts";

let stand = { nr: 0 } as unknown as Zustand;
rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => stand, uebernehmen: (_name, neu) => (stand = neu) });

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  meldung.value = null;
  // Ein hängender Test soll scheitern, nicht das Skript blockieren – der Wächter geht danach weg, sonst hielte
  // er den Prozess nach dem letzten Test noch 5 s am Leben
  let waechter: ReturnType<typeof setTimeout> | undefined;
  const haengt = new Promise<never>((_, nein) => (waechter = setTimeout(() => nein(new Error(`${name}: hängt`)), 5000)));
  await Promise.race([f(), haengt]).finally(() => clearTimeout(waechter));
  assert.equal(aktiv.value, null, `${name}: ein Befehl läuft noch`);
  assert.equal(anforderung.value, null, `${name}: eine Anforderung steht noch`);
  n++;
  console.log(`✓ ${name}`);
};
const T = (id: string, ausfuehren?: Ausfuehrung) => befehlAnmelden({ id, name: `Test ${id}`, suchbegriffe: [], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Test", ausfuehren });
const erste = async () => (await naechsteAnforderung())!;
const FRAGE = { hinweis: "Warten", punkt: true, felder: [], fertigErlaubt: false };

// ── Test-Befehle ──────────────────────────────────────────────────────────
const GROESSEN = ["M2", "M2,5", "M3", "M4", "M5"];
T("test.gruppen", async (k) => {
  let groesse = "M3";
  let typ = "durchgang";
  for (;;) {
    const a = await k.frage({
      hinweis: "Stelle anklicken",
      punkt: true,
      fertigErlaubt: true,
      felder: [{ name: "Tiefe", einheit: "mm", platzhalter: "durch" }],
      fang: ["Zentrum"],
      info: [{ name: "Schaft", wert: `Ø für ${groesse} (ISO 273)` }],
      gruppen: [
        { id: "groesse", name: "Größe", taste: "g", optionen: GROESSEN.map((w) => ({ wert: w, name: w, an: w === groesse, gesperrt: w === "M2,5" })) },
        {
          id: "typ",
          name: "Typ",
          taste: "t",
          optionen: [
            { wert: "durchgang", name: "Durchgang", an: typ === "durchgang" },
            { wert: "senkkopf", name: "Senkkopf", taste: "k", an: typ === "senkkopf", hinweis: "DIN 74" },
          ],
        },
      ],
      wahl: [{ wert: "zurueck", name: "Letztes Loch weg", taste: "Rücktaste" }],
    });
    if (a.art === "wahl" && a.gruppe === "groesse") groesse = a.wert;
    else if (a.art === "wahl" && a.gruppe === "typ") typ = a.wert;
    else if (a.art === "fertig") return k.uebernehmen(`Bohrung ${groesse} ${typ}`, k.zustand());
  }
});
let quelleImBefehl: string | null = null;
T("test.warten", async (k) => {
  quelleImBefehl = k.quelle;
  for (;;) await k.frage(FRAGE);
});
T("test.warten2", async (k) => {
  for (;;) await k.frage({ ...FRAGE, hinweis: "Warten 2" });
});
T("test.langsam", async (k) => {
  await k.frage(FRAGE);
  await schlaf(20); // rechnet (Kern) – in der Zeit gibt es keine Anforderung
  await k.frage({ ...FRAGE, hinweis: "Zweiter Punkt" });
  await schlaf(200);
  k.uebernehmen("Langsam", k.zustand());
});
T("test.nichts", async (k) => void (await k.frage({ ...FRAGE, fertigErlaubt: true })));
T("test.fehler", async () => {
  throw Object.assign(new Error("Kaputt"), { code: "ungueltige_eingabe" });
});
T("test.kernAbbruch", async () => {
  throw Object.assign(new Error("Die Anfrage wurde abgebrochen."), { code: "abgebrochen" });
});
T("test.sofortFehler", (() => {
  throw new Error("sofort"); // nicht async: wirft beim Aufruf
}) as unknown as Ausfuehrung);
T("test.schlucken", async (k) => {
  try {
    await k.frage(FRAGE);
  } catch {
    return; // fängt den Abbruch selbst ab
  }
});
T("test.signalWerfen", async (k) => {
  await new Promise((r) => k.signal.addEventListener("abort", r, { once: true }));
  k.signal.throwIfAborted(); // wirft den Grund des Signals – muss ein Abbruch sein, keine Fehler-Meldung
});
T("test.spaeter");
T("test.direkt");
let direktZaehler = 0;
direktSetzen("test.direkt", () => void direktZaehler++);
T("test.direktFehler");
direktSetzen("test.direktFehler", () => {
  throw new Error("Direkt kaputt");
});
T("test.ablehnen", async (k) => {
  for (;;) {
    const a = await k.frage({ hinweis: "Punkt auf dem Körper", punkt: true, felder: [], fertigErlaubt: false });
    if (a.art === "punkt" && a.punkt.p[0] >= 0) return k.uebernehmen("Treffer", k.zustand());
    k.ablehnen("Kein Körper getroffen"); // nächste Frage zeigt den Grund, der Befehl läuft weiter
  }
});
T("test.ablehnenOffen", async (k) => {
  const antwort = k.frage({ hinweis: "Wert", punkt: false, felder: [{ name: "Wert" }], fertigErlaubt: false });
  await schlaf(5); // z. B. Vorschau gerechnet: so geht es nicht
  k.ablehnen("zu groß");
  const a = await antwort;
  if (a.art === "werte") k.uebernehmen(`Wert ${a.werte[0]}`, k.zustand());
});
T("test.ablehnenEnde", async (k) => {
  await k.frage(FRAGE);
  k.ablehnen("passt nicht");
});
// Ablehnen und Zurücknehmen: „zu groß“ auf der offenen Frage, dann wieder gültig (wie die Live-Prüfung des Lochs)
const zurueck: { k?: Kontext } = {};
T("test.zuruecknehmen", async (k) => {
  zurueck.k = k;
  for (;;) {
    const a = await k.frage({ hinweis: "Wert", punkt: false, felder: [{ name: "Wert" }], fertigErlaubt: true }, { danach: ["Höhe"] });
    if (a.art === "fertig") return;
  }
});

// Rahmen-Kern: ein Befehl mit allen Feldarten – Zahl und Text in der Leiste, Regler/Zahl/Schalter/Datei auf der Seite. Er
// übernimmt jede Feld-Antwort in seinen Stand und fragt neu; „fertig“ legt einen Schritt an. felderLog = was ankam.
interface FelderStand {
  tiefe: number;
  text: string;
  breite: number;
  hoehe: number;
  kursiv: boolean;
  schrift: string;
}
const FELDER_START: FelderStand = { tiefe: 20, text: "Hallo", breite: 40, hoehe: 5, kursiv: false, schrift: "" };
const felderLog: Antwort[] = [];
let felderFertigErlaubt = true;
T("test.felder", async (k) => {
  let s = { ...FELDER_START };
  for (;;) {
    const a = await k.frage({
      hinweis: "Maße einstellen – Enter übernimmt",
      punkt: false,
      felder: [
        { name: "Tiefe", einheit: "mm", wert: s.tiefe, min: 1 },
        { name: "Text", id: "text", art: "text", text: s.text },
        { name: "Breite", id: "breite", art: "regler", einheit: "mm", wert: s.breite, min: 10, max: 200, schritt: 1, ort: "seite", abschnitt: "Maße" },
        { name: "Höhe", id: "hoehe", wert: s.hoehe, min: 1, max: 50, ort: "seite", abschnitt: "Maße", startwert: 5 },
        { name: "Kursiv", id: "kursiv", art: "schalter", an: s.kursiv, ort: "seite" },
        { name: "Schrift", id: "schrift", art: "datei", text: s.schrift, endungen: [".ttf", ".otf"], ort: "seite" },
      ],
      fertigErlaubt: felderFertigErlaubt,
    });
    felderLog.push(a);
    if (a.art === "fertig") return k.uebernehmen(`Felder ${s.breite}×${s.tiefe}`, k.zustand());
    if (a.art === "werte") s = { ...s, tiefe: a.werte[0] };
    else if (a.art === "text") s = { ...s, text: a.text };
    else if (a.art === "feld" && a.feld === "breite") s = { ...s, breite: a.wert as number };
    else if (a.art === "feld" && a.feld === "hoehe") s = { ...s, hoehe: a.wert as number };
    else if (a.art === "feld" && a.feld === "kursiv") s = { ...s, kursiv: a.wert as boolean };
    else if (a.art === "feld" && a.feld === "schrift") s = { ...s, schrift: a.wert as string };
    else k.ablehnen(`unerwartet: ${JSON.stringify(a)}`);
  }
});
let parameterImBefehl: unknown = "nie gestartet";
T("test.parameter", async (k) => void (parameterImBefehl = k.parameter));
befehlAnmelden({
  id: "test.intern",
  name: "Test intern",
  suchbegriffe: ["internzug"],
  gruppe: "transform", typ: "werkzeug", kategorie: "bearbeiten",
  symbol: "·",
  beschreibung: "Ziehen (intern)",
  intern: true,
  ausfuehren: async (k) => {
    await k.frage({ ...FRAGE, hinweis: "Ziehen", fertigErlaubt: true });
    k.uebernehmen("Gezogen", k.zustand());
  },
});
T("test.ersetzen", async (k) => {
  k.uebernehmen("Duplizieren", k.zustand(), { ersetzen: true }); // noch kein eigener Schritt → ein neuer
  k.uebernehmen("Duplizieren + Verschieben", k.zustand(), { ersetzen: true }); // ersetzt den eigenen
});
// Gleicher Hinweis, gleicher Feldname – aber ein anderes Feld (Id): Getipptes gilt danach nicht mehr
T("test.ids", async (k) => {
  await k.frage({ hinweis: "Maß", punkt: false, felder: [{ name: "Maß", id: "x" }], fertigErlaubt: false });
  await k.frage({ hinweis: "Maß", punkt: false, felder: [{ name: "Maß", id: "y" }], fertigErlaubt: false });
});

// ── Optionen und Tasten (rein) ─────────────────────────────────────────────
const gruppe = (an: string | null, gesperrt: string[] = [], werte = ["M2", "M2,5", "M3", "M4"]): WahlGruppe => ({
  id: "groesse",
  name: "Größe",
  optionen: werte.map((w) => ({ wert: w, name: w, an: w === an, gesperrt: gesperrt.includes(w) })),
});

await test("naechsteOption: zyklisch vor und zurück, gesperrte übersprungen", () => {
  assert.equal(naechsteOption(gruppe("M3")), "M4");
  assert.equal(naechsteOption(gruppe("M3"), true), "M2,5");
  assert.equal(naechsteOption(gruppe("M4")), "M2", "hinten → vorne");
  assert.equal(naechsteOption(gruppe("M2"), true), "M4", "vorne → hinten");
  assert.equal(naechsteOption(gruppe("M2", ["M2,5"])), "M3");
  assert.equal(naechsteOption(gruppe("M3", ["M2,5"]), true), "M2");
  assert.equal(naechsteOption(gruppe("M4", ["M2", "M2,5"])), "M3", "über das Ende hinweg weiter springen");
  assert.equal(naechsteOption(gruppe(null)), "M2", "ohne gewählte: vorne");
  assert.equal(naechsteOption(gruppe(null), true), "M4", "ohne gewählte rückwärts: hinten");
  assert.equal(naechsteOption(gruppe(null, ["M2"])), "M2,5");
  assert.equal(naechsteOption(gruppe("M3", ["M2", "M2,5", "M4"])), "M3", "nichts anderes wählbar → bleibt");
  assert.equal(naechsteOption(gruppe("M3", [], ["M3"]), true), "M3");
  assert.throws(() => naechsteOption(gruppe(null, [], [])), /keine wählbare/);
  assert.throws(() => naechsteOption(gruppe("M2", ["M2", "M3"], ["M2", "M3"])), /keine wählbare/);
});

await test("anforderungsTasten: Optionen, Gruppen-Zyklus mit Umschalt, normierte Tasten", () => {
  const boolean = (["vereinen", "abziehen", "schneiden"] as const).map((w) => ({ wert: w, name: w, taste: w[0] === "a" ? "a" : w[0] }));
  const b = anforderungsTasten({ wahl: boolean, felder: [] });
  assert.deepEqual([...b.keys()].sort(), ["a", "s", "v"]);
  assert.deepEqual(b.get("a"), { wert: "abziehen" });

  const g: WahlGruppe = { ...gruppe("M3", ["M2,5"]), taste: "G" };
  const typ: WahlGruppe = { id: "typ", name: "Typ", taste: "t", optionen: [{ wert: "durchgang", name: "Durchgang", an: true }, { wert: "senkkopf", name: "Senkkopf", taste: "k" }] };
  const t = anforderungsTasten({ gruppen: [g, typ], wahl: [{ wert: "zurueck", name: "Zurück", taste: "Backspace" }], felder: [{ name: "Tiefe" }] });
  assert.deepEqual(t.get("g"), { gruppe: "groesse", wert: "M4" }, "Taste klein normiert");
  assert.deepEqual(t.get("Umschalt+g"), { gruppe: "groesse", wert: "M2" }, "Umschalt rückwärts, gesperrte übersprungen");
  assert.deepEqual(t.get("t"), { gruppe: "typ", wert: "senkkopf" });
  assert.deepEqual(t.get("Umschalt+t"), { gruppe: "typ", wert: "senkkopf" });
  assert.deepEqual(t.get("k"), { gruppe: "typ", wert: "senkkopf" });
  assert.deepEqual(t.get("Rücktaste"), { wert: "zurueck" }, "wie ausEreignis: Backspace → Rücktaste");
  assert.equal(t.size, 6);
  assert.equal(anforderungsTasten({}).size, 0);
  // gesperrte Optionen behalten ihre direkte Taste (der Befehl erklärt, warum es nicht geht)
  const gesperrt: WahlOption = { wert: "m8", name: "M8", taste: "8", gesperrt: true };
  assert.deepEqual(anforderungsTasten({ gruppen: [{ id: "x", name: "X", optionen: [{ wert: "m3", name: "M3", an: true }, gesperrt] }] }).get("8"), { gruppe: "x", wert: "m8" });
});

await test("anforderungsTasten wirft bei Doppelbelegung, reservierten Tasten und Ziffern neben Feldern", () => {
  const o = (taste: string, wert = taste) => ({ wert, name: wert, taste });
  const g = (id: string, taste?: string, ...optionen: WahlOption[]): WahlGruppe => ({ id, name: id, taste, optionen: optionen.length ? optionen : [{ wert: "a1", name: "A1", an: true }] });
  assert.throws(() => anforderungsTasten({ wahl: [o("a"), o("A", "anders")] }), /doppelt belegt/);
  assert.throws(() => anforderungsTasten({ wahl: [o("a")], gruppen: [g("typ", undefined, o("a", "andere"))] }), /doppelt belegt.*Option „a“.*Option „andere“/);
  assert.throws(() => anforderungsTasten({ gruppen: [g("eins", "g"), g("zwei", "g")] }), /doppelt belegt/);
  assert.throws(() => anforderungsTasten({ gruppen: [g("eins", "g", { wert: "a", name: "A", an: true, taste: "Umschalt+g" })] }), /doppelt belegt/, "Umschalt+Gruppentaste ist vergeben");
  assert.throws(() => anforderungsTasten({ gruppen: [g("eins", "Umschalt+g")] }), /doppelt belegt/, "Gruppentaste mit Umschalt hat keinen Rückwärtsweg");
  for (const t of ["Enter", "esc", "Tab", "Umschalt+Tab", "x", "y", "z", "Strg+z", "Strg+s", "F1"])
    assert.throws(() => anforderungsTasten({ wahl: [o(t)] }), /reserviert/, `Taste ${t}`);
  assert.throws(() => anforderungsTasten({ gruppen: [g("eins", "Enter")] }), /reserviert/);
  for (const t of ["1", ",", ".", "-"]) assert.throws(() => anforderungsTasten({ wahl: [o(t)], felder: [{ name: "Wert" }] }), /Zahleneingabe/, `Taste ${t}`);
  assert.equal(anforderungsTasten({ wahl: [o("1")], felder: [] }).size, 1, "ohne Felder sind Ziffern frei");
});

await test("anforderungsTasten: Gruppe ohne wählbare Option legt die übrigen Tasten nicht lahm", () => {
  const v = { wert: "x", name: "X", taste: "v" };
  // leere Liste (verfuegbar() liefert für einen Typ nichts): Gruppen-Taste ohne Ziel, v gilt weiter
  const leer = anforderungsTasten({ gruppen: [{ id: "groesse", name: "Größe", taste: "g", optionen: [] }], wahl: [v] });
  assert.deepEqual([...leer.entries()], [["v", { wert: "x" }]]);
  // alles gesperrt: die Gruppen-Taste bleibt bei der gewählten (der Befehl erklärt, warum nichts geht)
  const zu = anforderungsTasten({ gruppen: [{ ...gruppe("M3", ["M2", "M2,5", "M3", "M4"]), taste: "g" }], wahl: [v] });
  assert.deepEqual(zu.get("g"), { gruppe: "groesse", wert: "M3" });
  assert.deepEqual(zu.get("Umschalt+g"), { gruppe: "groesse", wert: "M3" });
  assert.deepEqual(zu.get("v"), { wert: "x" });
  assert.equal(anforderungsTasten({ gruppen: [{ ...gruppe(null, ["M2", "M2,5", "M3", "M4"]), taste: "g" }] }).size, 0, "nichts gewählt, nichts wählbar → kein Ziel");
  // Konflikte bleiben Konflikte, auch wenn die Gruppe gerade leer ist (sonst hinge der Fehler an den Daten)
  assert.throws(() => anforderungsTasten({ gruppen: [{ id: "groesse", name: "Größe", taste: "v", optionen: [] }], wahl: [v] }), /doppelt belegt/);
  assert.throws(() => anforderungsTasten({ gruppen: [{ id: "groesse", name: "Größe", taste: "Enter", optionen: [] }] }), /reserviert/);
});

await test("infoZeilen: Text zeilenweise, Name/Wert-Paare unverändert", () => {
  assert.deepEqual(infoZeilen(undefined), []);
  assert.deepEqual(infoZeilen("Schaft 3,4 mm\n\nKopf 6,5 mm"), [{ wert: "Schaft 3,4 mm" }, { wert: "Kopf 6,5 mm" }]);
  const zeilen = [{ name: "Schaft", wert: "3,4 mm (ISO 273)" }];
  assert.equal(infoZeilen(zeilen), zeilen);
});

// ── Ablauf ─────────────────────────────────────────────────────────────────
await test("Gruppen-Antworten: Gruppe kommt beim Befehl an, Felder/Info/Fang/Quelle kommen durch", async () => {
  const lauf = starten("test.gruppen");
  let f = await erste();
  assert.equal(f.quelle, "nutzer");
  assert.deepEqual(aktiv.value, { id: "test.gruppen", name: "Test test.gruppen", quelle: "nutzer" });
  assert.equal(f.felder[0].platzhalter, "durch");
  assert.deepEqual(f.fang, ["Zentrum"]);
  assert.deepEqual(infoZeilen(f.info), [{ name: "Schaft", wert: "Ø für M3 (ISO 273)" }]);
  assert.equal("abgelehnt" in f, false);
  // Taste G (wie die Tastatur): M3 → M4
  antworten({ art: "wahl", ...anforderungsTasten(f).get("g")! });
  f = (await naechsteAnforderung(f))!;
  assert.equal(f.gruppen![0].optionen.find((o) => o.an)?.wert, "M4");
  assert.equal(infoZeilen(f.info)[0].wert, "Ø für M4 (ISO 273)");
  // Umschalt+G zweimal: M4 → M3 → (M2,5 gesperrt) M2
  for (const _ of [1, 2]) {
    antworten({ art: "wahl", ...anforderungsTasten(f).get("Umschalt+g")! });
    f = (await naechsteAnforderung(f))!;
  }
  assert.equal(f.gruppen![0].optionen.find((o) => o.an)?.wert, "M2");
  antworten({ art: "wahl", gruppe: "typ", wert: "senkkopf" }); // Klick auf den Chip
  f = (await naechsteAnforderung(f))!;
  assert.equal(f.gruppen![1].optionen.find((o) => o.an)?.wert, "senkkopf");
  antworten({ art: "fertig" });
  assert.equal(await naechsteAnforderung(f), null, "Befehlsende → null");
  assert.deepEqual(await lauf, { status: "fertig", schritte: ["Bohrung M2 senkkopf"] });
  assert.equal(zuletzt.value[0], "test.gruppen");
});

await test("starten: fertig ohne Schritt, Quelle „fern“ an aktiv, Anforderung und Kontext", async () => {
  const lauf = starten("test.nichts", { quelle: "fern" });
  const f = await erste();
  assert.equal(f.quelle, "fern");
  assert.equal(aktiv.value?.quelle, "fern");
  antworten({ art: "fertig" });
  assert.deepEqual(await lauf, { status: "fertig", schritte: [] });
  const lauf2 = starten("test.warten", { quelle: "fern" });
  await erste();
  assert.equal(quelleImBefehl, "fern");
  abbrechen();
  await lauf2;
});

await test("starten: abgebrochen mit Grund (abbrechen, Klick-Ereignis, neuer Befehl, Signal, selbst geschluckt)", async () => {
  let lauf = starten("test.warten");
  await erste();
  abbrechen("fern");
  assert.deepEqual(await lauf, { status: "abgebrochen", grund: "fern", schritte: [] });

  lauf = starten("test.warten");
  await erste();
  abbrechen(new Event("click")); // Kopf.tsx: onClick={abbrechen}
  assert.equal((await lauf).grund, "nutzer");

  lauf = starten("test.warten");
  await erste();
  const zweiter = starten("test.warten2");
  assert.deepEqual(await lauf, { status: "abgebrochen", grund: "neuer_befehl", schritte: [] });
  assert.equal((await erste()).hinweis, "Warten 2");
  abbrechen();
  assert.equal((await zweiter).status, "abgebrochen");

  lauf = starten("test.signalWerfen");
  await schlaf(1);
  abbrechen("zeitlimit");
  assert.deepEqual(await lauf, { status: "abgebrochen", grund: "zeitlimit", schritte: [] });

  lauf = starten("test.schlucken");
  await erste();
  abbrechen("client");
  assert.deepEqual(await lauf, { status: "abgebrochen", grund: "client", schritte: [] }, "Abbruch abgefangen, nichts übernommen");

  assert.deepEqual(await starten("test.kernAbbruch"), { status: "abgebrochen", schritte: [] }, "Kern-Abbruch ohne eigenen: kein Grund");
  assert.equal(meldung.value, null, "Abbrüche sind keine Fehler-Meldung");
});

await test("starten: überholt – von drei schnellen Starts läuft nur der letzte", async () => {
  const a = starten("test.warten");
  const b = starten("test.warten2");
  const c = starten("test.warten2");
  assert.deepEqual(await b, { status: "ueberholt" });
  assert.equal((await a).grund, "neuer_befehl");
  await erste();
  assert.equal(aktiv.value?.id, "test.warten2");
  abbrechen();
  assert.equal((await c).status, "abgebrochen");
});

await test("starten: fehler mit Text und Code, Meldung „fehler“; nicht gebaut/unbekannt/direkt", async () => {
  assert.deepEqual(await starten("test.fehler"), { status: "fehler", meldung: "Kaputt", code: "ungueltige_eingabe", schritte: [] });
  assert.deepEqual(meldung.value, { text: "Kaputt", art: "fehler" });
  meldung.value = null;
  assert.deepEqual(await starten("test.sofortFehler"), { status: "fehler", meldung: "sofort", schritte: [] }, "synchron werfender Befehl hängt nicht");
  assert.equal(aktiv.value, null);

  const spaeter = await starten("test.spaeter");
  assert.equal(spaeter.status, "fehler");
  assert.equal(spaeter.code, "nicht_gebaut");
  assert.match(spaeter.meldung ?? "", /späteren Schritt/);
  assert.equal(meldung.peek()?.art, "info", "wie bisher nur ein Hinweis in der Oberfläche"); // peek: TS engt .value nach der Zuweisung auf null ein
  assert.equal((await starten("gibt.es.nicht")).code, "unbekannt");

  assert.deepEqual(await starten("test.direkt"), { status: "fertig" });
  assert.equal(direktZaehler, 1);
  meldung.value = null;
  assert.deepEqual(await starten("test.direktFehler"), { status: "fehler", meldung: "Direkt kaputt" });
  assert.equal(meldung.peek()?.art, "fehler");
});

await test("naechsteAnforderung: wartet ohne Abfrageschleife, sofort wenn schon da, null am Ende/ohne Befehl", async () => {
  assert.equal(await naechsteAnforderung(), null, "kein Befehl → null");
  const lauf = starten("test.langsam");
  const f1 = await erste();
  assert.equal(await naechsteAnforderung(), f1, "liegt schon an → sofort");
  assert.equal(await naechsteAnforderung(null), f1);
  let aenderungen = 0;
  const aus = anforderung.subscribe(() => aenderungen++);
  const t0 = performance.now();
  antworten({ art: "punkt", punkt: { p: [0, 0, 0] } });
  assert.equal(anforderung.value, null, "zwischen den Fragen rechnet der Befehl");
  const f2 = (await naechsteAnforderung(f1))!;
  assert.ok(performance.now() - t0 >= 15, "erst nach dem Rechnen");
  assert.equal(f2.hinweis, "Zweiter Punkt");
  assert.equal(aenderungen, 3, "Signal: Anfang, null, neue Frage – kein Abfragen dazwischen");
  aus();
  antworten({ art: "punkt", punkt: { p: [1, 0, 0] } });
  assert.equal(await naechsteAnforderung(f2), null, "Befehl endet → null");
  assert.equal((await lauf).status, "fertig");
  assert.equal(await naechsteAnforderung(f2), null, "danach sofort null");
});

await test("naechsteAnforderung: Zeitlimit und Signal werfen, der Befehl läuft weiter", async () => {
  const lauf = starten("test.langsam");
  const f1 = await erste();
  antworten({ art: "punkt", punkt: { p: [0, 0, 0] } });
  const f2 = (await naechsteAnforderung(f1))!;
  antworten({ art: "punkt", punkt: { p: [0, 0, 0] } }); // jetzt 200 ms Rechnen bis zum Ende
  await assert.rejects(naechsteAnforderung(f2, 10), (e) => e instanceof Zeitlimit && e.code === "zeitlimit");
  assert.equal(aktiv.value?.id, "test.langsam", "Zeitlimit bricht den Befehl nicht ab");
  const ac = new AbortController();
  const warten = naechsteAnforderung(f2, undefined, ac.signal);
  ac.abort();
  await assert.rejects(warten, (e) => e instanceof Abbruch && e.grund === "client");
  await assert.rejects(naechsteAnforderung(f2, undefined, ac.signal), Abbruch, "schon abgebrochenes Signal");
  assert.equal(aktiv.value?.id, "test.langsam");
  assert.equal(await naechsteAnforderung(f2), null);
  assert.deepEqual(await lauf, { status: "fertig", schritte: ["Langsam"] });
});

await test("naechsteAnforderung: übergroßes Zeitlimit gilt als keins (setTimeout liefe sonst über)", async () => {
  const warnungen: string[] = [];
  const merken = (w: Error) => void warnungen.push(w.name);
  process.on("warning", merken);
  const lauf = starten("test.warten");
  const f = await erste();
  const stand: unknown[] = ["wartet", "wartet", "wartet"];
  const warten = [2 ** 31, 3_000_000_000, Infinity].map((ms, i) =>
    naechsteAnforderung(f, ms).then(
      (x) => (stand[i] = x),
      (e) => (stand[i] = e),
    ),
  );
  await schlaf(20);
  assert.deepEqual(stand, ["wartet", "wartet", "wartet"], "kein sofortiges Zeitlimit");
  abbrechen();
  await Promise.all(warten);
  assert.deepEqual(stand, [null, null, null], "Befehlsende kommt wie ohne Zeitlimit an");
  await lauf;
  await schlaf(); // Warnungen kommen erst im nächsten Tick
  process.off("warning", merken);
  assert.deepEqual(warnungen.filter((w) => w === "TimeoutOverflowWarning"), []);
});

await test("naechsteAnforderung direkt aus den Abos von aktiv/anforderung (noch während starten läuft)", async () => {
  // Preact ruft Abos sofort: aktiv und die erste Frage feuern, bevor starten() zurückkehrt
  let ausAktiv: Promise<Anforderung | null> | undefined;
  let ausFrage: Promise<Anforderung | null> | undefined;
  let f0: Anforderung | undefined;
  const aus1 = aktiv.subscribe((a) => {
    if (a && !ausAktiv) ausAktiv = naechsteAnforderung();
  });
  const aus2 = anforderung.subscribe((f) => {
    if (f && !ausFrage) ausFrage = naechsteAnforderung((f0 = f));
  });
  const lauf = starten("test.langsam");
  aus1();
  aus2();
  assert.ok(ausAktiv && ausFrage && f0, "beide Abos liefen schon in starten()");
  assert.equal(await ausAktiv, f0, "ohne seit: die erste Frage");
  antworten({ art: "punkt", punkt: { p: [0, 0, 0] } });
  assert.equal((await ausFrage)?.hinweis, "Zweiter Punkt", "seit = erste Frage: wartet auf die zweite");
  abbrechen();
  assert.equal((await lauf).status, "abgebrochen");
});

await test("naechsteAnforderung folgt dem Lauf: fremder Befehl → null; wartender Start → seine erste Frage", async () => {
  // Nutzer startet während eines Fernlaufs etwas anderes: der Fernlauf endet, seine Frage kommt nicht
  const a = starten("test.warten", { quelle: "fern" });
  const fa = await erste();
  const warten = naechsteAnforderung(fa);
  const b = starten("test.warten2");
  assert.equal(await warten, null);
  assert.equal((await a).grund, "neuer_befehl");
  const fb = await erste();
  assert.equal(fb.hinweis, "Warten 2", "erst danach die Frage des neuen Befehls");
  assert.equal(fb.quelle, "nutzer");
  // Ohne `seit` gilt der jüngste Start, auch solange er noch auf das Aufräumen des vorigen wartet
  const c = starten("test.warten");
  const fc = await naechsteAnforderung();
  assert.equal(fc?.hinweis, "Warten");
  assert.equal(aktiv.value?.id, "test.warten");
  assert.equal((await b).status, "abgebrochen");
  // Ein überholter Start endet mit null
  const d = starten("test.warten2");
  const wartenD = naechsteAnforderung();
  const e = starten("test.warten");
  assert.equal(await wartenD, null);
  assert.equal((await d).status, "ueberholt");
  assert.equal((await c).grund, "neuer_befehl");
  await erste();
  abbrechen();
  await e;
});

await test("ablehnen: nächste Frage trägt den Grund, Befehl läuft weiter, keine Fehler-Meldung", async () => {
  const lauf = starten("test.ablehnen", { quelle: "fern" });
  const f1 = await erste();
  assert.equal(f1.abgelehnt, undefined);
  antworten({ art: "punkt", punkt: { p: [-5, 0, 0] } }); // daneben
  const f2 = (await naechsteAnforderung(f1))!;
  assert.deepEqual(f2.abgelehnt, { grund: "Kein Körper getroffen" });
  assert.equal(f2.hinweis, f1.hinweis);
  assert.equal(f2.quelle, "fern");
  assert.equal(aktiv.value?.id, "test.ablehnen", "Befehl läuft weiter");
  assert.equal(meldung.value, null, "keine Meldung „fehler“ (bedienen() in werkzeuge-test bliebe grün)");
  antworten({ art: "punkt", punkt: { p: [-1, 0, 0] } }); // wieder daneben
  const f3 = (await naechsteAnforderung(f2))!;
  assert.deepEqual(f3.abgelehnt, { grund: "Kein Körper getroffen" });
  antworten({ art: "punkt", punkt: { p: [5, 0, 0] } });
  assert.equal(await naechsteAnforderung(f3), null);
  const r = await lauf;
  assert.deepEqual(r, { status: "fertig", schritte: ["Treffer"] }, "Ablehnung verbraucht, nichts hängt am Ergebnis");
});

await test("ablehnen auf der offenen Frage: neues Objekt, Signal feuert, die Antwort erreicht den Befehl", async () => {
  const lauf = starten("test.ablehnenOffen");
  const f1 = await erste();
  let gefeuert = 0;
  const aus = anforderung.subscribe(() => gefeuert++);
  const f2 = (await naechsteAnforderung(f1))!;
  aus();
  assert.notEqual(f2, f1);
  assert.equal(anforderung.value, f2);
  assert.equal(gefeuert, 2, "Abo + ein Wechsel auf die abgelehnte Kopie");
  assert.deepEqual(f2.abgelehnt, { grund: "zu groß" });
  assert.equal(f1.abgelehnt, undefined, "das alte Objekt bleibt unverändert");
  assert.equal(f2.hinweis, "Wert");
  f1.beantworten({ art: "werte", werte: [3] }); // auch das alte Objekt (noch nicht neu gezeichnete Leiste) gilt
  assert.equal(anforderung.value, null, "die Kopie verschwindet mit der Antwort");
  assert.deepEqual(await lauf, { status: "fertig", schritte: ["Wert 3"] });
  assert.equal(meldung.value, null);
});

await test("ablehnen ohne weitere Frage: Laufergebnis trägt die Ablehnung", async () => {
  const lauf = starten("test.ablehnenEnde", { quelle: "fern" });
  await erste();
  antworten({ art: "fertig" });
  assert.deepEqual(await lauf, { status: "fertig", schritte: [], abgelehnt: { grund: "passt nicht" } });
});

await test("ablehnungZuruecknehmen: die offene Frage verliert den Grund (neues Objekt), mit Grund nur genau diesen; auch für die nächste Frage; folgeFelder bleiben", async () => {
  const lauf = starten("test.zuruecknehmen");
  const f1 = await erste();
  const k = zurueck.k!;
  assert.deepEqual(folgeFelder(f1), ["Höhe"]);
  k.ablehnen("zu groß");
  const f2 = anforderung.value!;
  assert.deepEqual(f2.abgelehnt, { grund: "zu groß" });
  k.ablehnungZuruecknehmen!("passt nicht");
  assert.equal(anforderung.value, f2, "anderer Grund: bleibt stehen");
  k.ablehnungZuruecknehmen!("zu groß");
  const f3 = anforderung.value!;
  assert.notEqual(f3, f2, "neues Objekt: das Signal feuert");
  assert.equal(f3.abgelehnt, undefined);
  assert.equal(f3.hinweis, "Wert");
  assert.deepEqual(folgeFelder(f3), ["Höhe"], "folgeFelder gelten auch für die Kopien");
  assert.deepEqual(folgeFelder(f2), ["Höhe"]);
  k.ablehnungZuruecknehmen!(); // nichts abgelehnt: nichts passiert
  assert.equal(anforderung.value, f3);
  k.ablehnen("x");
  k.ablehnungZuruecknehmen!(); // ohne Grund: jeder
  assert.equal(anforderung.value?.abgelehnt, undefined);
  // Ohne offene Frage (der Befehl rechnet) gilt es für die nächste: ablehnen, dann zurücknehmen → die nächste ist frei
  antworten({ art: "werte", werte: [1] });
  k.ablehnen("später");
  k.ablehnungZuruecknehmen!("später");
  const f4 = (await naechsteAnforderung(f3))!;
  assert.equal(f4.abgelehnt, undefined);
  antworten({ art: "fertig" });
  assert.deepEqual(await lauf, { status: "fertig", schritte: [] }, "keine Ablehnung am Ergebnis");
  assert.deepEqual(folgeFelder(null), []);
});

await test("eingabeAbweisen/eingabeZuruecknehmen: der Satz der Oberfläche steht an der Frage; Weitertippen nimmt nur ihn zurück, nicht den Grund des Befehls; auch die Abweisung durch antworten()", async () => {
  assert.equal(eingabeAbweisen("ohne Frage"), false, "kein Befehl: nichts");
  const lauf = starten("test.zuruecknehmen");
  await erste();
  const k = zurueck.k!;
  assert.equal(eingabeAbweisen("„4o“ ist keine Zahl"), true);
  assert.deepEqual(anforderung.value?.abgelehnt, { grund: "„4o“ ist keine Zahl" });
  eingabeZuruecknehmen();
  assert.equal(anforderung.value?.abgelehnt, undefined);
  k.ablehnen("Das Loch wäre größer als das Teil");
  eingabeZuruecknehmen();
  assert.deepEqual(anforderung.value?.abgelehnt, { grund: "Das Loch wäre größer als das Teil" }, "Grund des Befehls bleibt");
  eingabeAbweisen("leer");
  k.ablehnen("Befehl danach");
  eingabeZuruecknehmen();
  assert.deepEqual(anforderung.value?.abgelehnt, { grund: "Befehl danach" }, "was danach kam, bleibt");
  abbrechen();
  await lauf;
});

await test("Abbruch während abgelehnter Frage räumt die Kopie weg", async () => {
  const lauf = starten("test.ablehnen");
  const f1 = await erste();
  antworten({ art: "punkt", punkt: { p: [-5, 0, 0] } });
  const f2 = (await naechsteAnforderung(f1)) as Anforderung;
  assert.ok(f2.abgelehnt);
  abbrechen();
  assert.equal(anforderung.value, null);
  assert.equal((await lauf).status, "abgebrochen");
});

// ── Rahmen-Kern: Felder, Antworten, Gleichheitsregel ────────────────────────────────────────────────────

const naechste = async (f: Anforderung) => (await naechsteAnforderung(f))!;

await test("Regler ändert ohne Enter: Feld-Antwort kommt mit der Feld-Id an, der Befehl fragt neu, kein Schritt", async () => {
  felderLog.length = 0;
  const lauf = starten("test.felder");
  let f = await erste();
  assert.equal(antworten({ art: "feld", feld: "breite", wert: 60 }), true);
  f = await naechste(f);
  assert.deepEqual(felderLog, [{ art: "feld", feld: "breite", wert: 60 }]);
  assert.equal(feldSuchen(f, "breite")?.wert, 60, "die neue Frage zeigt den neuen Wert");
  // Name statt Id und normiert wie die Suche („Höhe“/„hoehe“): beim Befehl kommt immer die Id an
  antworten({ art: "feld", feld: "Höhe", wert: 12 });
  f = await naechste(f);
  assert.deepEqual(felderLog.at(-1), { art: "feld", feld: "hoehe", wert: 12 });
  antworten({ art: "feld", feld: "KURSIV", wert: true });
  f = await naechste(f);
  assert.deepEqual(felderLog.at(-1), { art: "feld", feld: "kursiv", wert: true });
  assert.equal(feldSuchen(f, "kursiv")?.an, true);
  antworten({ art: "feld", feld: "schrift", wert: "/usr/share/fonts/DejaVuSans.TTF" });
  f = await naechste(f);
  assert.deepEqual(felderLog.at(-1), { art: "feld", feld: "schrift", wert: "/usr/share/fonts/DejaVuSans.TTF" });
  // Gleicher Wert per Feld-Antwort: kommt an (keine Gleichheitsregel ohne Enter), der Befehl fragt weiter
  antworten({ art: "feld", feld: "breite", wert: 60 });
  f = await naechste(f);
  assert.deepEqual(felderLog.at(-1), { art: "feld", feld: "breite", wert: 60 });
  assert.equal(aktiv.value?.id, "test.felder");
  abbrechen();
  const r = await lauf;
  assert.equal(r.status, "abgebrochen");
  assert.deepEqual(r.schritte, []);
});

await test("Feld-Antwort, die nicht passt (min/max, Art, Endung, unbekannt): kommt nicht an, die Frage zeigt den Grund", async () => {
  felderLog.length = 0;
  const lauf = starten("test.felder");
  await erste();
  const abgelehnt = (a: Antwort, muster: RegExp) => {
    assert.equal(antworten(a), false, JSON.stringify(a));
    assert.match(anforderung.value?.abgelehnt?.grund ?? "", muster);
  };
  abgelehnt({ art: "feld", feld: "breite", wert: 5 }, /Feld „Breite“: 5 liegt unter dem kleinsten Wert 10/);
  abgelehnt({ art: "feld", feld: "breite", wert: 200.5 }, /Feld „Breite“: 200,5 liegt über dem größten Wert 200/);
  abgelehnt({ art: "feld", feld: "breite", wert: "40" }, /Feld „Breite“ nimmt eine Zahl/);
  abgelehnt({ art: "feld", feld: "breite", wert: Number.NaN }, /nimmt eine Zahl/);
  abgelehnt({ art: "feld", feld: "kursiv", wert: "an" }, /Feld „Kursiv“ ist ein Schalter/);
  abgelehnt({ art: "feld", feld: "schrift", wert: "/tmp/bild.png" }, /Feld „Schrift“: erlaubt sind \.ttf, \.otf/);
  abgelehnt({ art: "feld", feld: "schrift", wert: 3 }, /nimmt einen Dateipfad/);
  abgelehnt({ art: "feld", feld: "farbe", wert: 1 }, /Feld „farbe“ gibt es hier nicht \(Felder: Tiefe, text, breite, hoehe, kursiv, schrift\)/);
  abgelehnt({ art: "werte", werte: [0] }, /Feld „Tiefe“: 0 liegt unter dem kleinsten Wert 1/); // Zahlen der Leiste: min/max
  assert.deepEqual(felderLog, [], "nichts kam beim Befehl an");
  const f = anforderung.value!;
  antworten({ art: "feld", feld: "breite", wert: 10 }); // genau die Grenze geht
  const g = await naechste(f);
  assert.deepEqual(felderLog, [{ art: "feld", feld: "breite", wert: 10 }]);
  assert.equal(g.abgelehnt, undefined, "die nächste Frage ist nicht mehr abgelehnt");
  abbrechen();
  await lauf;
});

await test("Text-Feld: Enter im Textfeld der Leiste → „text“; Feld-Antwort darauf wird „text“; ohne Textfeld abgelehnt", async () => {
  felderLog.length = 0;
  const lauf = starten("test.felder");
  let f = await erste();
  antworten({ art: "text", text: "Gross" });
  f = await naechste(f);
  assert.deepEqual(felderLog, [{ art: "text", text: "Gross" }]);
  assert.equal(leistenText(f)?.text, "Gross");
  antworten({ art: "feld", feld: "text", wert: "Klein" });
  await naechste(f);
  assert.deepEqual(felderLog.at(-1), { art: "text", text: "Klein" });
  abbrechen();
  await lauf;
  const ohne = starten("test.warten");
  await erste();
  assert.equal(antworten({ art: "text", text: "x" }), false);
  assert.match(anforderung.value?.abgelehnt?.grund ?? "", /kein Textfeld/);
  abbrechen();
  await ohne;
});

await test("Gleichheitsregel: Enter mit unveränderten Werten = fertig (Zahlen, Text), geändert = Werte; ohne fertigErlaubt bleibt es Werte", async () => {
  felderLog.length = 0;
  let lauf = starten("test.felder");
  let f = await erste();
  antworten({ art: "werte", werte: [25] }); // geändert
  f = await naechste(f);
  assert.deepEqual(felderLog.at(-1), { art: "werte", werte: [25] });
  antworten({ art: "feld", feld: "Tiefe", wert: 25 }); // Feld-Antwort aufs Zahlenfeld der Leiste: „werte“, nie fertig
  f = await naechste(f);
  assert.deepEqual(felderLog.at(-1), { art: "werte", werte: [25] });
  antworten({ art: "werte", werte: [25] }); // Enter, unverändert → fertig
  assert.deepEqual(await lauf, { status: "fertig", schritte: ["Felder 40×25"] });
  assert.deepEqual(felderLog.at(-1), { art: "fertig" });
  lauf = starten("test.felder");
  await erste();
  antworten({ art: "text", text: "Hallo" }); // Text unverändert → fertig
  assert.deepEqual(await lauf, { status: "fertig", schritte: ["Felder 40×20"] });
  assert.deepEqual(felderLog.at(-1), { art: "fertig" });
  felderFertigErlaubt = false;
  try {
    lauf = starten("test.felder");
    f = await erste();
    antworten({ art: "werte", werte: [20] });
    await naechste(f);
    assert.deepEqual(felderLog.at(-1), { art: "werte", werte: [20] }, "ohne fertigErlaubt kein fertig");
    abbrechen();
    await lauf;
  } finally {
    felderFertigErlaubt = true;
  }
});

await test("unveraendert/gleichheitsRegel rein: nur Zahlenfelder der Leiste, `leer` zählt, gekürzt nur ohne Wert", () => {
  const felder: Feld[] = [{ name: "X", wert: 1 }, { name: "R", art: "regler", wert: 9 }, { name: "Y", leer: 0 }, { name: "Z" }];
  const a = { felder, fertigErlaubt: true };
  assert.deepEqual(leistenZahlen(a).map((x) => x.name), ["X", "Y", "Z"]);
  assert.equal(unveraendert(a, { art: "werte", werte: [1] }), true, "Y und Z ohne Wert dürfen fehlen");
  assert.equal(unveraendert(a, { art: "werte", werte: [1, 0] }), true, "leeres Y = sein `leer`");
  assert.equal(unveraendert(a, { art: "werte", werte: [1 + 1e-12] }), true, "Rundung");
  assert.equal(unveraendert(a, { art: "werte", werte: [2] }), false);
  assert.equal(unveraendert(a, { art: "werte", werte: [1, 3] }), false);
  assert.equal(unveraendert(a, { art: "werte", werte: [1, 0, 4] }), false, "Z hat nichts gezeigt");
  assert.equal(unveraendert({ felder: [{ name: "A", wert: 1 }, { name: "B", wert: 2 }] }, { art: "werte", werte: [1] }), false, "B zeigt einen Wert – fehlt er, ist es nicht unverändert");
  assert.equal(unveraendert({ felder: [{ name: "A" }] }, { art: "werte", werte: [0] }), false, "kein Feld zeigt einen Wert");
  assert.equal(unveraendert({ felder: [{ name: "T", art: "text", text: "Hallo" }] }, { art: "text", text: "Hallo" }), true);
  assert.equal(unveraendert({ felder: [{ name: "T", art: "text", text: "Hallo" }] }, { art: "text", text: "hallo" }), false);
  assert.equal(unveraendert({ felder: [{ name: "T", art: "text" }] }, { art: "text", text: "" }), false, "Textfeld ohne Text");
  assert.deepEqual(gleichheitsRegel(a, { art: "werte", werte: [1] }), { art: "fertig" });
  assert.deepEqual(gleichheitsRegel({ ...a, fertigErlaubt: false }, { art: "werte", werte: [1] }), { art: "werte", werte: [1] });
  assert.deepEqual(gleichheitsRegel(a, { art: "punkt", punkt: { p: [0, 0, 0] } }), { art: "punkt", punkt: { p: [0, 0, 0] } });
});

await test("feldAntwort/werteFuerFelder rein: übrige Felder wie angezeigt, leer und Kürzen wie die Leiste", () => {
  const a = { felder: [{ name: "X", wert: 1 }, { name: "Y", leer: 0 }, { name: "Z" }] as Feld[] };
  assert.deepEqual(feldAntwort(a, "Y", 5), { ok: true, antwort: { art: "werte", werte: [1, 5] } }, "Z leer am Ende: gekürzt");
  assert.deepEqual(feldAntwort(a, "z", 7), { ok: true, antwort: { art: "werte", werte: [1, 0, 7] } }, "Y leer → sein `leer`");
  assert.deepEqual(feldAntwort(a, "X", null), { ok: false, grund: "Mindestens eine Zahl angeben („_“ heißt Feld leer)" });
  const b = { felder: [{ name: "A" }, { name: "B", wert: 2 }] as Feld[] };
  assert.deepEqual(feldAntwort(b, "B", 3), { ok: false, grund: "Feld „A“ darf nicht leer bleiben" });
  assert.deepEqual(werteFuerFelder(b.felder, [1, 2, 3]), { ok: false, grund: "3 Zahlen, aber nur 2 Felder (A, B)" });
  assert.deepEqual(werteFuerFelder(b.felder, [4, null]), { ok: true, antwort: [4] });
  const seite = { felder: [{ name: "H", id: "h", ort: "seite", leer: 3 }, { name: "R", id: "r", art: "regler" }] as Feld[] };
  assert.deepEqual(feldAntwort(seite, "h", null), { ok: true, antwort: { art: "feld", feld: "h", wert: 3 } }, "leer auf der Seite → `leer`");
  assert.deepEqual(feldAntwort(seite, "r", null), { ok: false, grund: "Feld „R“ braucht einen Wert" });
  const zwei = { felder: [{ name: "Größe", id: "a" }, { name: "Groesse", id: "b" }] as Feld[] };
  assert.equal(feldSuchen(zwei, "groesse"), undefined, "normiert mehrdeutig → keins");
  assert.equal(feldSuchen(zwei, "Größe")?.id, "a", "genau eindeutig");
  assert.deepEqual(antwortPruefen(zwei, { art: "achse", achse: "x" }), { ok: true, antwort: { art: "achse", achse: "x" } }, "Punkte/Achsen/Wahl prüft der Befehl");
});

// Was in den Zahlenfeldern nicht geht, sagt einen Grund: keine Zahl (mit dem falschen Stück), zu viele Maße; ein Feld nur
// aus Leerzeichen ist leer; ein Trenner ohne zweites Maß („40;“) ist keine Reihe. Mit `danach` gehen überzählige Maße in
// `rest` (die Höhe beim Quader).
await test("zahlenVerteilen: Gründe (keine Zahl, zu viele), leere Felder aus Leerzeichen, „40;“ ist keine Reihe, `danach` gibt den Rest", () => {
  assert.deepEqual(zahlenVerteilen(["4o"]), { ok: false, feld: 0, warum: "keine_zahl", text: "4o" });
  assert.deepEqual(zahlenVerteilen(["40 2o", ""]), { ok: false, feld: 0, warum: "keine_zahl", text: "2o" });
  assert.deepEqual(zahlenVerteilen(["40 20 15", ""]), { ok: false, feld: 0, warum: "zu_viele", text: "40 20 15" });
  for (const t of ["40;", ";40", "40 ;", "x40"]) assert.equal(zahlenVerteilen([t, ""]).ok, false, `„${t}“`);
  assert.deepEqual(zahlenVerteilen(["   ", "5"]), { ok: true, texte: ["", "5"], rest: [] }, "nur Leerzeichen = leer");
  assert.deepEqual(zahlenVerteilen([" 40 ", ""]), { ok: true, texte: ["40", ""], rest: [] });
  assert.deepEqual(zahlenVerteilen(["40 20 15", ""], { danach: 1 }), { ok: true, texte: ["40", "20"], rest: ["15"] });
  assert.deepEqual(zahlenVerteilen(["40 20", ""], { danach: 1 }), { ok: true, texte: ["40", "20"], rest: [] }, "ohne Überzahl kein Rest");
  assert.deepEqual(zahlenVerteilen(["5 20"], { danach: 1 }), { ok: true, texte: ["5"], rest: ["20"] }, "ein einziges Feld (Zylinder: Radius) gibt die zweite Zahl an die Höhe");
  assert.deepEqual(zahlenVerteilen(["5 20"], { danach: 0 }), { ok: false, feld: 0, warum: "zu_viele", text: "5 20" }, "ein einziges Feld ohne Folgefrage (Kugel): abgewiesen");
  assert.deepEqual(zahlenVerteilen(["40 20 15 5", ""], { danach: 1 }), { ok: false, feld: 0, warum: "zu_viele", text: "40 20 15 5" });
  assert.deepEqual(zahlenVerteilen(["7", "20 15"], { danach: 1 }), { ok: true, texte: ["7", "20"], rest: ["15"] }, "auch aus dem letzten Feld");
});
await test("eingabeSatz: was nicht geht und was stattdessen zu tippen ist", () => {
  const namen = ["Breite", "Tiefe"];
  assert.equal(eingabeSatz({ warum: "keine_zahl", feld: 0, text: "4o" }, namen), "„4o“ ist keine Zahl – tipp nur Ziffern, zum Beispiel 15");
  assert.equal(eingabeSatz({ warum: "zu_viele", feld: 0, text: "1 2 3" }, namen), "Zu viele Zahlen – hier gehören nur Breite und Tiefe hinein");
  assert.equal(eingabeSatz({ warum: "zu_viele", feld: 1, text: "1 2" }, namen), "Zu viele Zahlen – hier gehört nur Tiefe hinein");
  assert.equal(eingabeSatz({ warum: "zu_viele", feld: 0, text: "1 2 3 4" }, namen, ["Höhe"]), "Zu viele Zahlen – hier gehören nur Breite, Tiefe und Höhe hinein");
  assert.equal(eingabeSatz({ warum: "fehlt", feld: 0 }, namen), "Breite fehlt – tipp dort eine Zahl");
  assert.equal(eingabeSatz({ warum: "leer", punkt: true }, namen), "Noch keine Zahl getippt – tipp Breite und Tiefe oder klick in die Ansicht");
  assert.equal(eingabeSatz({ warum: "leer", punkt: false }, ["Höhe"]), "Noch keine Zahl getippt – tipp Höhe");
});

await test("Fern-Kurzschrift bis zum Befehl: „breite=40“, „tiefe=30“, „text=\"…\"“, „kursiv=an“, {feld, wert}, „fertig“", async () => {
  felderLog.length = 0;
  const lauf = starten("test.felder", { quelle: "fern" });
  let f = await erste();
  const geben = async (roh: SkriptAntwort) => {
    const x = antwortAuslegen(roh, f);
    assert.ok(x.ok, x.ok ? "" : x.grund);
    f.beantworten(x.antwort);
    const n = await naechsteAnforderung(f);
    if (n) f = n;
  };
  await geben("breite=40"); // Regler auf der Seite: „feld“ – auch beim selben Wert (Skripte sagen „fertig“ selbst)
  await geben("tiefe=30"); // Zahlenfeld der Leiste: „werte“
  await geben('text="Hallo Welt"');
  await geben("kursiv=an");
  await geben({ feld: "hoehe", wert: "12" });
  await geben("fertig");
  assert.deepEqual(felderLog, [
    { art: "feld", feld: "breite", wert: 40 },
    { art: "werte", werte: [30] },
    { art: "text", text: "Hallo Welt" },
    { art: "feld", feld: "kursiv", wert: true },
    { art: "feld", feld: "hoehe", wert: 12 },
    { art: "fertig" },
  ]);
  assert.deepEqual(await lauf, { status: "fertig", schritte: ["Felder 40×30"] });
});

await test("Kontext.parameter: was starten mitgibt, kommt beim Befehl an; ohne: undefined", async () => {
  await starten("test.parameter", { parameter: { ids: ["o1"], basis: [1, 2, 3] } });
  assert.deepEqual(parameterImBefehl, { ids: ["o1"], basis: [1, 2, 3] });
  await starten("test.parameter");
  assert.equal(parameterImBefehl, undefined);
});

await test("intern: nicht in Suche, Liste und „zuletzt“; nie der jüngste Lauf, dem naechsteAnforderung folgt", async () => {
  assert.equal(alleBefehle().some((b) => b.id === "test.intern"), false);
  assert.equal(alleBefehle(true).some((b) => b.id === "test.intern"), true);
  assert.deepEqual(suchen("internzug"), []);
  assert.deepEqual(suchen("internzug", alleBefehle(true)), [], "auch mit allen Befehlen nicht in der Suche");
  await starten("test.parameter"); // der jüngste normale Lauf – zu Ende
  const lauf = starten("test.intern", { parameter: { ids: ["o1"] } });
  assert.equal(await naechsteAnforderung(), null, "ohne Anker folgt sie nicht dem internen Lauf");
  await schlaf();
  assert.equal(anforderung.value?.hinweis, "Ziehen");
  antworten({ art: "fertig" });
  assert.deepEqual(await lauf, { status: "fertig", schritte: ["Gezogen"] });
  assert.equal(zuletzt.value.includes("test.intern"), false);
});

await test("uebernehmen {ersetzen}: ersetzt nur den eigenen letzten Schritt – ein Undo-Schritt", async () => {
  const aufrufe: [string, boolean][] = [];
  rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => stand, uebernehmen: (name, neu, o) => (aufrufe.push([name, o?.ersetzen === true]), (stand = neu)) });
  try {
    assert.deepEqual(await starten("test.ersetzen"), { status: "fertig", schritte: ["Duplizieren + Verschieben"] });
    assert.deepEqual(aufrufe, [
      ["Duplizieren", false],
      ["Duplizieren + Verschieben", true],
    ]);
  } finally {
    rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => stand, uebernehmen: (_name, neu) => (stand = neu) });
  }
});

await test("getippt/eingabe: Hülle um beiEingabe; neue Felder oder Befehlsende setzen zurück, Feld-Antworten nicht", async () => {
  const lauf = starten("test.felder");
  let f = await erste();
  f.beiEingabe?.([7]);
  assert.equal(getippt.value, true);
  assert.deepEqual(eingabe.value, [7]);
  f.beiEingabe?.([null]);
  assert.equal(getippt.value, false);
  f.beiEingabe?.([8]);
  antworten({ art: "feld", feld: "kursiv", wert: true }); // dieselben Felder: Getipptes bleibt
  f = await naechste(f);
  assert.equal(getippt.value, true);
  abbrechen();
  await lauf;
  assert.equal(getippt.value, false);
  assert.deepEqual(eingabe.value, []);
  // andere Gruppenwahl = neue Felder: zurück
  const l2 = starten("test.gruppen");
  const g = await erste();
  g.beiEingabe?.([3]);
  assert.equal(getippt.value, true);
  antworten({ art: "wahl", gruppe: "groesse", wert: "M4" });
  await naechste(g);
  assert.equal(getippt.value, false);
  abbrechen();
  await l2;
});

await test("feldSchluessel: Feld-Id, Art und Ort zählen, Werte nicht; Trennzeichen in Namen vermengen nichts", async () => {
  const h = (felder: Feld[]) => feldSchluessel({ hinweis: "Maß", felder });
  assert.notEqual(h([{ name: "Maß", id: "x" }]), h([{ name: "Maß", id: "y" }]));
  assert.notEqual(h([{ name: "Maß" }]), h([{ name: "Maß", art: "regler" }]));
  assert.notEqual(h([{ name: "Maß" }]), h([{ name: "Maß", ort: "seite" }]));
  assert.equal(h([{ name: "Maß" }]), h([{ name: "Maß", ort: "leiste", art: "zahl", id: "Maß" }]), "Vorgaben = ausdrücklich");
  assert.equal(h([{ name: "Maß", wert: 1 }]), h([{ name: "Maß", wert: 2, platzhalter: "x" }]), "Werte zählen nicht");
  assert.notEqual(h([{ name: "a,b" }]), h([{ name: "a" }, { name: "b" }]));
  assert.notEqual(feldSchluessel({ hinweis: "a|b", felder: [] }), feldSchluessel({ hinweis: "a", felder: [{ name: "b" }] }));
  // Im Lauf: neues Feld mit gleichem Namen → getippt/eingabe zurück
  const lauf = starten("test.ids");
  const f = await erste();
  f.beiEingabe?.([7]);
  assert.equal(getippt.value, true);
  antworten({ art: "werte", werte: [7] });
  const g = await naechste(f);
  assert.equal(feldSuchen(g, "y")?.name, "Maß");
  assert.equal(getippt.value, false);
  assert.deepEqual(eingabe.value, []);
  abbrechen();
  await lauf;
});

await test("intern als allererster Lauf: naechsteAnforderung ohne Anker folgt ihm nicht (frische Rahmen-Instanz)", async () => {
  // Eigene Modul-Instanz des Rahmens (Abfrage-Teil in der URL): dort wurde noch nie ein normaler Befehl gestartet
  const url = `${new URL("../src/befehle/rahmen.ts", import.meta.url).href}?frisch`;
  const frisch = (await import(url)) as typeof import("../src/befehle/rahmen.ts");
  frisch.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => stand, uebernehmen: () => {} });
  const lauf = frisch.starten("test.intern");
  await schlaf();
  assert.equal(frisch.anforderung.value?.hinweis, "Ziehen", "der interne Befehl fragt");
  assert.equal(await frisch.naechsteAnforderung(), null);
  assert.equal(await frisch.naechsteAnforderung(undefined, 50), null, "auch nicht nach dem Warten");
  frisch.antworten({ art: "fertig" });
  assert.deepEqual(await lauf, { status: "fertig", schritte: ["Gezogen"] });
  assert.equal(frisch.anforderung.value, null);
});

await test("rueckgaengigAntwort: die Option aus `rueckgaengig`, nur wenn wählbar – sonst null (Strg+Z wie bisher)", () => {
  const wahl = [{ wert: "zurueck", name: "Letztes Loch weg", taste: "Rücktaste" }];
  assert.deepEqual(rueckgaengigAntwort({ rueckgaengig: "zurueck", wahl }), { art: "wahl", wert: "zurueck" });
  assert.equal(rueckgaengigAntwort({ wahl }), null);
  assert.equal(rueckgaengigAntwort({ rueckgaengig: "zurueck", wahl: [{ ...wahl[0], gesperrt: true }] }), null);
  assert.equal(rueckgaengigAntwort({ rueckgaengig: "weg", wahl }), null);
  assert.equal(rueckgaengigAntwort(null), null);
});

// ── Oberflächen-Felder: Schrittanzeige, Beschriftung des OK-Knopfs, Einklappen unter „Mehr“ ──────────────────
await test("erweitertTeilen: ohne Einklappen alles sofort, sonst getrennt in gleicher Reihenfolge; leer bleibt leer", () => {
  const liste = [{ id: "a" }, { id: "b", erweitert: true as const }, { id: "c" }, { id: "d", erweitert: true as const }];
  assert.deepEqual(erweitertTeilen(liste, false), { sofort: liste, mehr: [] });
  const t = erweitertTeilen(liste, true);
  assert.deepEqual(t.sofort.map((x) => x.id), ["a", "c"]);
  assert.deepEqual(t.mehr.map((x) => x.id), ["b", "d"]);
  assert.deepEqual(erweitertTeilen([], true), { sofort: [], mehr: [] }, "Gegenprobe: leere Liste");
  assert.deepEqual(erweitertTeilen([], false), { sofort: [], mehr: [] });
});

const oberflaechenFrage = (): Anforderung => ({
  hinweis: "Fläche anklicken",
  punkt: true,
  felder: [{ name: "Durchmesser", id: "d", einheit: "mm", wert: 6 }, { name: "Tiefe", id: "t", ort: "seite", erweitert: true }],
  fertigErlaubt: true,
  gruppen: [{ id: "ende", name: "Ende", optionen: [{ wert: "durch", name: "durch", an: true }, { wert: "wand", name: "Wand" }], ort: "seite", erweitert: true }],
  schritt: { nummer: 1, von: 2 },
  okText: "Loch bohren",
  beantworten() {},
});

await test("feldSchluessel: schritt, okText und erweitert setzen Getipptes nicht zurück; ein anderer Hinweis schon", () => {
  const mit = oberflaechenFrage();
  const ohne: Anforderung = { ...mit, felder: mit.felder.map(({ erweitert: _e, ...x }) => x), gruppen: mit.gruppen!.map(({ erweitert: _e, ...g }) => g) };
  delete ohne.schritt;
  delete ohne.okText;
  assert.equal(feldSchluessel(mit), feldSchluessel(ohne));
  assert.equal(feldSchluessel({ ...mit, schritt: { nummer: 2, von: 2 } } as Anforderung), feldSchluessel(mit), "nächster Schritt, gleiche Felder");
  assert.notEqual(feldSchluessel({ ...mit, hinweis: "Tiefe eingeben" }), feldSchluessel(mit), "Gegenprobe: anderer Hinweis");
});

await test("anforderungBild: schritt, okText und erweitert gehen nicht über den Draht, der Hinweis schon", () => {
  const bild = anforderungBild(oberflaechenFrage(), "test.loch");
  const text = JSON.stringify(bild);
  // Feld.schritt (Raster der Pfeiltasten) geht weiter über den Draht – gemeint ist hier Anforderung.schritt
  assert.ok(!("schritt" in bild) && !("okText" in bild), "schritt/okText im Fern-Abbild");
  assert.ok(!text.includes('"erweitert"') && !text.includes("Loch bohren") && !text.includes('"von"'), "Oberflächen-Felder im Fern-Abbild");
  assert.equal(bild.hinweis, "Fläche anklicken", "Gegenprobe: der Hinweis ist drin");
  assert.ok(text.includes('"Durchmesser"') && text.includes('"ende"'), "Felder und Gruppen selbst bleiben im Abbild");
});

// Kontext-Typ bleibt für Befehle nutzbar, die nur das Alte kennen (kein Pflichtfeld dazugekommen)
const _alt: (k: Kontext) => Promise<void> = async (k) => void (await k.frage({ hinweis: "", punkt: true, felder: [], fertigErlaubt: false, wahl: [{ wert: "a", name: "A", taste: "a", an: true }] }));
void _alt;

console.log(`\nAlle ${n} Rahmen-Tests bestanden.`);
