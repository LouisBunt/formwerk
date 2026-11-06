// Tastenbelegung: Normierung, Ereignisse (deutsches Layout), Konflikte, Ebenen, eigene Belegung – und die
// Tastatur der Oberfläche 2.0 (app/tastatur.ts) mit Optionsgruppen: Gruppen-Taste weiter, Umschalt zurück,
// Feldfokus, Escape-Reihenfolge, falsch belegte Tasten, Fernsteuerung (nur Esc, nichts löst den Browser aus),
// Plus-Taste, Ablehnung nach der letzten Frage als Meldung, Fang-Filter der Ansicht (bindung2.ts).
import assert from "node:assert/strict";
import type { Antwort, WahlGruppe } from "../src/befehle/rahmen.ts";
import { ausEreignis, konflikte, nachschlagen, normieren, STANDARD, zusammenfuehren } from "../src/befehle/tasten.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { Zustand } from "../src/szene/szene.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));
const ev = (key: string, code: string, m: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) =>
  ({ key, code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...m });

test("Standardbelegung ist konfliktfrei", () => assert.deepEqual(konflikte(STANDARD), []));
test("Normieren", () => {
  assert.equal(normieren("umschalt+STRG+Z"), "Strg+Umschalt+z");
  assert.equal(normieren("ctrl+shift+s"), "Strg+Umschalt+s");
  assert.equal(normieren(" "), "Leertaste");
  assert.equal(normieren("f3"), "F3");
  assert.equal(normieren("Delete"), "Entf");
});
test("Ereignisse: Ziffern über code, deutsches z/y nach Beschriftung", () => {
  assert.equal(ausEreignis(ev("!", "Digit1", { shiftKey: true })), "Umschalt+1");
  assert.equal(ausEreignis(ev("z", "KeyY", { ctrlKey: true })), "Strg+z"); // QWERTZ: Taste „Z“ hat code KeyY
  assert.equal(ausEreignis(ev("Z", "KeyY", { ctrlKey: true, shiftKey: true })), "Strg+Umschalt+z");
  assert.equal(ausEreignis(ev("˙", "KeyH", { altKey: true })), "Alt+h");
  assert.equal(ausEreignis(ev(" ", "Space")), "Leertaste");
  assert.equal(ausEreignis(ev("Shift", "ShiftLeft", { shiftKey: true })), null);
});
test("Ebenen: Befehl überdeckt Ansicht, global gilt immer", () => {
  assert.equal(nachschlagen(STANDARD, "Escape", false), "auswahl.aufheben");
  assert.equal(nachschlagen(STANDARD, "Escape", true), "befehl.abbrechen");
  assert.equal(nachschlagen(STANDARD, "x", false), "kurven.trimmen"); // F11 B5: Schere ohne Befehl, Achse im Befehl
  assert.equal(nachschlagen(STANDARD, "a", false), "kurven.bogen"); // F11 B4
  assert.equal(nachschlagen(STANDARD, "x", true), "befehl.achseX");
  assert.equal(nachschlagen(STANDARD, "g", true), null); // kein Verschieben mitten im Befehl
  assert.equal(nachschlagen(STANDARD, "l", false), "koerper.bohrung"); // L wie Loch (H ist Ausblenden)
  assert.equal(nachschlagen(STANDARD, "l", true), null); // im Befehl frei für Optionen
  assert.equal(nachschlagen(STANDARD, "Strg+z", true), "bearbeiten.rueckgaengig");
});
test("Eigene Belegung ersetzt, entfernt und meldet Konflikte", () => {
  const eigen = zusammenfuehren(STANDARD, [
    { taste: "Strg+Umschalt+p", befehl: "befehle.suchen", ebene: "ansicht" },
    { taste: "", befehl: "messen.abstand", ebene: "ansicht" },
  ]);
  assert.equal(nachschlagen(eigen, "Leertaste", false), null);
  assert.equal(nachschlagen(eigen, "Strg+Umschalt+p", false), "befehle.suchen");
  assert.equal(nachschlagen(eigen, "m", false), null);
  const k = konflikte(zusammenfuehren(STANDARD, [{ taste: "Strg+z", befehl: "transform.verschieben", ebene: "ansicht" }]));
  assert.equal(k.length, 1);
  assert.equal(k[0].taste, "Strg+z");
});

// ── Tastatur der Oberfläche 2.0 ───────────────────────────────────────────
// Ohne Browser: ein Schein-document (Befehlsleisten-Felder, Fokus) und ein Speicher statt localStorage
// (Einstellungen) – beides vor dem Laden von tastatur.ts, daher dynamisch importiert.
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });
const dom: { felder: unknown[]; fokus: unknown } = { felder: [], fokus: null };
const feld = { value: "", focus: () => void (dom.fokus = feld), dispatchEvent: () => true, classList: { add() {}, remove() {} } };
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: { querySelectorAll: () => dom.felder, querySelector: () => null, get activeElement() { return dom.fokus; } },
});
const R = await import("../src/befehle/rahmen.ts");
const { befehlAnmelden, befehl: befehlVon } = await import("../src/befehle/register.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const Tast = await import("../src/app/tastatur.ts");
R.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => ({}) as Zustand, uebernehmen: () => {} }); // ohne Kern (zustand.ts bräuchte einen)

const gehoert: Antwort[] = [];
const B = (id: string, gruppen: () => WahlGruppe[]) =>
  befehlAnmelden({
    id,
    name: `Test ${id}`,
    suchbegriffe: [],
    gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten",
    symbol: "·",
    beschreibung: "Test",
    ausfuehren: async (k) => {
      for (;;) {
        const a = await k.frage({
          hinweis: "Stelle anklicken",
          punkt: true,
          fertigErlaubt: true,
          felder: [{ name: "Tiefe", einheit: "mm", platzhalter: "durch" }],
          gruppen: gruppen(),
          wahl: [{ wert: "zurueck", name: "Letztes Loch weg", taste: "Rücktaste" }],
        });
        gehoert.push(a);
        if (a.art === "wahl" && a.gruppe) wahl.set(a.gruppe, a.wert);
        if (a.art === "fertig") return;
      }
    },
  });
const wahl = new Map<string, string>();
const an = (g: string, w: string, vorgabe: string) => (wahl.get(g) ?? vorgabe) === w;
const GROESSEN = ["M2", "M2,5", "M3", "M4"];
B("test.tasten", () => [
  { id: "groesse", name: "Größe", taste: "g", optionen: GROESSEN.map((w) => ({ wert: w, name: w, an: an("groesse", w, "M3"), gesperrt: w === "M2,5" })) },
  {
    id: "typ",
    name: "Typ",
    taste: "t",
    kompakt: true,
    optionen: [
      { wert: "durchgang", name: "Durchgang", an: an("typ", "durchgang", "durchgang") },
      { wert: "senkkopf", name: "Senkkopf", taste: "k", an: an("typ", "senkkopf", "durchgang") },
    ],
  },
  { id: "ende", name: "Ende", taste: "d", ort: "seite", optionen: [{ wert: "wand", name: "Wand", an: true }, { wert: "alles", name: "alles" }] },
]);
// Falsch vergeben: zwei Gruppen auf „g“ – die Oberfläche warnt, statt umzufallen
B("test.doppelt", () => [
  { id: "a", name: "A", taste: "g", optionen: [{ wert: "1", name: "eins", an: true }, { wert: "2", name: "zwei" }] },
  { id: "b", name: "B", taste: "g", optionen: [{ wert: "x", name: "ix", an: true }, { wert: "y", name: "ypsilon" }] },
]);

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const druecken = async (key: string, code: string, m: Parameters<typeof ev>[2] = {}) => {
  const e = { ...ev(key, code, m), target: null, verhindert: false, preventDefault() { e.verhindert = true; }, stopPropagation() {} };
  Tast.tasteGedrueckt(e as unknown as KeyboardEvent);
  await schlaf(); // der Befehl stellt seine nächste Frage
  return e;
};
const letzte = () => gehoert.at(-1);
const atest = async (name: string, f: () => Promise<void>) => {
  gehoert.length = 0;
  wahl.clear();
  dom.felder = [];
  dom.fokus = null;
  await f();
  assert.equal(R.aktiv.value, null, `${name}: ein Befehl läuft noch`);
  n++;
  console.log(`✓ ${name}`);
};
// Startet und wartet auf die erste Frage. Das Laufergebnis eingepackt – ein async-Rückgabewert, der selbst ein
// Promise ist, würde sonst bis zum Befehlsende abgewartet.
const los = async (id: string, quelle?: "nutzer" | "fern") => {
  const lauf = R.starten(id, { quelle });
  assert.ok(await R.naechsteAnforderung(), "erste Frage fehlt");
  return { lauf };
};

await atest("Gruppen-Taste schaltet weiter, Umschalt zurück, gesperrte übersprungen", async () => {
  const { lauf } = await los("test.tasten");
  const e = await druecken("g", "KeyG");
  assert.ok(e.verhindert, "g nicht abgefangen");
  assert.deepEqual(letzte(), { art: "wahl", gruppe: "groesse", wert: "M4" });
  await druecken("g", "KeyG"); // M4 → vorne
  assert.deepEqual(letzte(), { art: "wahl", gruppe: "groesse", wert: "M2" });
  await druecken("G", "KeyG", { shiftKey: true }); // M2 → hinten
  assert.deepEqual(letzte(), { art: "wahl", gruppe: "groesse", wert: "M4" });
  await druecken("G", "KeyG", { shiftKey: true });
  assert.deepEqual(letzte(), { art: "wahl", gruppe: "groesse", wert: "M3" });
  await druecken("G", "KeyG", { shiftKey: true }); // M2,5 ist gesperrt
  assert.deepEqual(letzte(), { art: "wahl", gruppe: "groesse", wert: "M2" });
  await druecken("d", "KeyD"); // Seiten-Gruppe: Taste gilt genauso
  assert.deepEqual(letzte(), { art: "wahl", gruppe: "ende", wert: "alles" });
  R.antworten({ art: "fertig" });
  assert.equal((await lauf).status, "fertig");
});

await atest("Options-Taste direkt, Rücktaste (flache Wahl), kompakte Gruppe per Taste", async () => {
  const { lauf } = await los("test.tasten");
  await druecken("k", "KeyK");
  assert.deepEqual(letzte(), { art: "wahl", gruppe: "typ", wert: "senkkopf" });
  await druecken("Backspace", "Backspace");
  assert.deepEqual(letzte(), { art: "wahl", wert: "zurueck" });
  await druecken("t", "KeyT"); // Senkkopf → zyklisch wieder Durchgang
  assert.deepEqual(letzte(), { art: "wahl", gruppe: "typ", wert: "durchgang" });
  R.antworten({ art: "fertig" });
  await lauf;
});

await atest("Feld fokussiert: Buchstaben gehören dem Feld; Ziffer ohne Fokus springt ins erste Feld", async () => {
  const { lauf } = await los("test.tasten");
  dom.felder = [feld];
  feld.value = "";
  await druecken("5", "Digit5");
  assert.equal(dom.fokus, feld, "Ziffer hat das Feld nicht fokussiert");
  assert.equal(feld.value, "5");
  const vorher = gehoert.length;
  const e = await druecken("g", "KeyG");
  assert.equal(gehoert.length, vorher, "g im Feld hat eine Option gewählt");
  assert.equal(e.verhindert, false, "g im Feld abgefangen");
  dom.fokus = null;
  await druecken("g", "KeyG");
  assert.deepEqual(letzte(), { art: "wahl", gruppe: "groesse", wert: "M4" });
  await druecken("Escape", "Escape");
  assert.equal((await lauf).status, "abgebrochen");
});

await atest("Escape schließt zuerst die Ausklappliste, dann bricht es den Befehl ab", async () => {
  const { lauf } = await los("test.tasten");
  Tast.offeneListe.value = "typ";
  assert.equal(Tast.listeOffen(), "typ");
  await druecken("Escape", "Escape");
  assert.equal(Tast.offeneListe.value, null, "Liste noch offen");
  assert.ok(R.aktiv.value, "Escape hat den Befehl schon abgebrochen");
  await druecken("Escape", "Escape");
  const r = await lauf;
  assert.equal(r.status, "abgebrochen");
  assert.equal(r.grund, "nutzer");
  Tast.offeneListe.value = "typ"; // ohne Befehl gilt eine liegengebliebene Liste nicht
  assert.equal(Tast.listeOffen(), null);
  Tast.offeneListe.value = null;
});

await atest("Doppelt belegte Taste: Konsolenwarnung (einmal), kein Absturz, Knöpfe bleiben", async () => {
  const warnungen: string[] = [];
  const warn = console.warn;
  console.warn = (t: string) => void warnungen.push(t);
  try {
    const { lauf } = await los("test.doppelt");
    await druecken("g", "KeyG");
    await druecken("g", "KeyG");
    assert.equal(gehoert.length, 0, "eine falsch belegte Taste hat geantwortet");
    assert.equal(warnungen.length, 1, `Warnungen: ${warnungen.join(" | ")}`);
    assert.match(warnungen[0], /doppelt belegt/);
    R.antworten({ art: "wahl", gruppe: "b", wert: "y" }); // Klick auf einen Chip geht weiter
    await schlaf();
    assert.deepEqual(letzte(), { art: "wahl", gruppe: "b", wert: "y" });
    await druecken("Escape", "Escape");
    await lauf;
  } finally {
    console.warn = warn;
  }
});

await atest("Ferngesteuert: Tasten, Enter und Strg+Z beantworten nichts, Escape bricht ab (grund nutzer)", async () => {
  const { lauf } = await los("test.tasten", "fern");
  assert.equal(R.anforderung.value?.quelle, "fern");
  const tasten = [["g", "KeyG", {}], ["k", "KeyK", {}], ["Backspace", "Backspace", {}], ["Enter", "Enter", {}], [" ", "Space", {}], ["Tab", "Tab", {}], ["z", "KeyY", { ctrlKey: true }]] as const;
  for (const [k, c, m] of tasten) {
    const e = await druecken(k, c, m);
    // Auch der Browser tut nichts: Enter/Leertaste klickten sonst den Knopf mit dem Fokus (Werkzeug, ↶, „‹ 0.1“)
    assert.equal(e.verhindert, true, `„${k}“ nicht verhindert – der fokussierte Knopf löste aus`);
  }
  Tast.bestaetigen(); // OK-Knopf: Fern-Anforderungen beantwortet nur der Client
  await schlaf();
  assert.equal(gehoert.length, 0, `beantwortet: ${JSON.stringify(gehoert)}`);
  assert.ok(R.aktiv.value, "der Fern-Befehl wurde abgebrochen");
  assert.equal(R.aktiv.value?.id, "test.tasten", "ein Nutzerbefehl hat den Fernbefehl verdrängt");
  const e = await druecken("Escape", "Escape");
  assert.ok(e.verhindert);
  const r = await lauf;
  assert.equal(r.status, "abgebrochen");
  assert.equal(r.grund, "nutzer");
});

// Befehls-Undo (G2a, F2-Fund F4; I-Mitte W1): nennt die Frage `rueckgaengig`, beantwortet Strg+Z sie mit dieser Wahl
befehlAnmelden({
  id: "test.undo",
  name: "Test Undo",
  suchbegriffe: [],
  gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten",
  symbol: "·",
  beschreibung: "Test",
  ausfuehren: async (k) => {
    for (;;) {
      const a = await k.frage({ hinweis: "Stelle anklicken", punkt: true, fertigErlaubt: true, felder: [], gruppen: [], wahl: [{ wert: "zurueck", name: "Letztes Loch weg", taste: "Rücktaste" }], rueckgaengig: "zurueck" });
      gehoert.push(a);
      if (a.art === "fertig") return;
    }
  },
});
await atest("Befehls-Undo: Strg+Z beantwortet die Rückgängig-Wahl der Frage, der Befehl läuft weiter; im Feld gehört Strg+Z dem Feld", async () => {
  const { lauf } = await los("test.undo");
  const e = await druecken("z", "KeyY", { ctrlKey: true });
  assert.ok(e.verhindert, "Strg+Z nicht abgefangen");
  assert.deepEqual(letzte(), { art: "wahl", wert: "zurueck" });
  assert.equal(R.aktiv.value?.id, "test.undo", "Strg+Z hat den Befehl abgebrochen");
  dom.felder = [feld];
  dom.fokus = feld;
  const vorher = gehoert.length;
  const e2 = await druecken("z", "KeyY", { ctrlKey: true });
  assert.equal(gehoert.length, vorher, "Strg+Z im Feld hat den Befehl beantwortet");
  assert.equal(e2.verhindert, false, "Strg+Z im Feld abgefangen (Text-Undo des Felds)");
  dom.fokus = null;
  R.antworten({ art: "fertig" });
  assert.equal((await lauf).status, "fertig");
});

await atest("Plus-Taste (normieren wirft) bringt die Tastatur nicht zum Absturz", async () => {
  const { lauf } = await los("test.tasten");
  for (const [k, c] of [["+", "BracketRight"], ["+", "NumpadAdd"]] as const) {
    const e = await druecken(k, c); // ohne Feldfokus: keine Belegung, nichts verhindert
    assert.equal(e.verhindert, false);
    dom.felder = [feld];
    dom.fokus = feld;
    await druecken(k, c); // im Feld (Ausdruck „3+2“): das Zeichen gehört dem Feld
    dom.felder = [];
    dom.fokus = null;
  }
  assert.equal(gehoert.length, 0);
  await druecken("Escape", "Escape");
  assert.equal((await lauf).status, "abgebrochen");
});

// Ablehnung, nach der keine Frage mehr kommt (k.ablehnen kurz vor dem Ende): der Nutzer-Start zeigt sie
befehlAnmelden({
  id: "test.ablehnung",
  name: "Test Ablehnung",
  suchbegriffe: [],
  gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten",
  symbol: "·",
  beschreibung: "Test",
  ausfuehren: async (k) => {
    const a = await k.frage({ hinweis: "Orte anklicken", punkt: true, fertigErlaubt: true, felder: [] });
    if (a.art === "fertig") return k.ablehnen("Kein Ort gewählt – nichts gebohrt");
    k.ablehnen("Daneben"); // keine Frage offen: hängt am Lauf, bis der Nutzer abbricht
    await new Promise((_, nein) => k.signal.addEventListener("abort", () => nein(k.signal.reason)));
  },
});
await atest("Ablehnung nach der letzten Frage: Nutzer-Start (auch Umschalt+R) zeigt sie als Meldung", async () => {
  R.meldung.value = null;
  const lauf = Tast.nutzerStarten("test.ablehnung");
  assert.ok(await R.naechsteAnforderung());
  R.antworten({ art: "fertig" });
  const r = await lauf;
  assert.equal(r.status, "fertig");
  assert.deepEqual(r.abgelehnt, { grund: "Kein Ort gewählt – nichts gebohrt" });
  assert.deepEqual(R.meldung.value, { text: "Test Ablehnung: Kein Ort gewählt – nichts gebohrt", art: "info" });
  // Taste „Befehl wiederholen“ startet über denselben Weg
  R.meldung.value = null;
  R.zuletzt.value = ["test.ablehnung"];
  await druecken("R", "KeyR", { shiftKey: true });
  assert.equal(R.aktiv.value?.id, "test.ablehnung", "Umschalt+R hat nicht gestartet");
  R.antworten({ art: "fertig" });
  await schlaf(10);
  assert.equal(R.meldung.peek()?.text, "Test Ablehnung: Kein Ort gewählt – nichts gebohrt"); // peek: TS engte .value auf null ein
  // Ohne Ablehnung keine Meldung; nach einem Abbruch durch den Nutzer auch nicht (er weiß, was er tat)
  R.meldung.value = null;
  const ohne = Tast.nutzerStarten("test.tasten");
  assert.ok(await R.naechsteAnforderung());
  R.antworten({ art: "fertig" });
  assert.equal((await ohne).status, "fertig");
  const ab = Tast.nutzerStarten("test.ablehnung");
  assert.ok(await R.naechsteAnforderung());
  R.antworten({ art: "punkt", punkt: { p: [0, 0, 0] } });
  await schlaf();
  R.abbrechen("nutzer");
  const rab = await ab;
  assert.equal(rab.status, "abgebrochen");
  assert.deepEqual(rab.abgelehnt, { grund: "Daneben" });
  assert.equal(R.meldung.value, null);
});

// Meldungen über Befehlswechsel (Restpunkt 0.8): eine Meldung gilt bis zum nächsten Arbeitsschritt
befehlAnmelden({ id: "test.meldetFehler", name: "Test Fehler", suchbegriffe: [], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Test", ausfuehren: async () => { throw new Error("Kante fehlt"); } });
befehlAnmelden({ id: "test.meldetInfo", name: "Test Info", suchbegriffe: [], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Test", ausfuehren: async () => void (R.meldung.value = { text: "Öffnet 0° … 180°", art: "info" }) });
await atest("Meldungen: Befehlswechsel und Esc räumen ab; Fehler und Warnungen bleiben nach ihrem Befehl lesbar", async () => {
  // Fehler bleibt nach dem Ende seines Befehls stehen – ohne Ablaufzeit
  R.meldung.value = null;
  assert.equal((await R.starten("test.meldetFehler")).status, "fehler");
  assert.deepEqual(R.meldung.value, { text: "Kante fehlt", art: "fehler" });
  assert.equal(R.MELDUNG_DAUER.fehler, null); assert.equal(R.MELDUNG_DAUER.warnung, null); assert.equal(R.MELDUNG_DAUER.info, 4000);
  // Der nächste Befehl räumt ihn ab, sobald er startet (nicht erst, wenn er etwas meldet)
  const { lauf } = await los("test.tasten");
  assert.equal(R.meldung.value, null, "Fehler des vorigen Befehls steht noch über dem neuen");
  await druecken("Escape", "Escape");
  assert.equal((await lauf).status, "abgebrochen");
  // Eine eigene Meldung überlebt das Ende ihres Befehls; der nächste Start räumt sie ab
  assert.equal((await R.starten("test.meldetInfo")).status, "fertig");
  assert.equal(R.meldung.peek()?.text, "Öffnet 0° … 180°");
  const zwei = await los("test.tasten");
  assert.equal(R.meldung.value, null, "Info des vorigen Befehls steht noch");
  // Esc während eines Befehls räumt eine Warnung ab, die währenddessen kam
  R.meldung.value = { text: "Schließt nur bis 92,8°", art: "warnung", punkt: [0, 0, 0] };
  await druecken("Escape", "Escape");
  assert.equal((await zwei.lauf).status, "abgebrochen");
  assert.equal(R.meldung.value, null, "Esc hat die Warnung nicht abgeräumt");
  // Esc ohne Befehl (Auswahl aufheben) räumt einen stehenden Fehler ab
  await R.starten("test.meldetFehler");
  assert.equal(R.meldung.peek()?.art, "fehler");
  await druecken("Escape", "Escape");
  assert.equal(R.meldung.value, null, "Esc ohne Befehl hat den Fehler nicht abgeräumt");
});

// Fang-Filter (Anforderung.fang, Bohrung: nur „Zentrum“) – mit einer Attrappe der Ansicht: 10 px je mm
const { fangErlaubt, fangpunkteSetzen, punktMitFang } = await import("../src/app/ansicht/bindung2.ts");
const fangFrage: { fang?: string[] } = {};
befehlAnmelden({
  id: "test.fang",
  name: "Test Fang",
  suchbegriffe: [],
  gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten",
  symbol: "·",
  beschreibung: "Test",
  ausfuehren: async (k) => void (await k.frage({ hinweis: "Stelle anklicken", punkt: true, fertigErlaubt: true, felder: [], ...fangFrage })),
});
await atest("Fang-Filter: nur erlaubte Fangarten, ohne Raster kein Rasterfang", async () => {
  assert.equal(fangErlaubt(null, "Ecke"), true);
  assert.equal(fangErlaubt({}, "Raster"), true);
  assert.equal(fangErlaubt({ fang: ["Zentrum"] }, "Zentrum"), true);
  assert.equal(fangErlaubt({ fang: ["Zentrum"] }, "Ecke"), false);
  assert.equal(fangErlaubt({ fang: [] }, "Raster"), false);
  const ansicht = { projizieren: (p: readonly number[]) => ({ x: p[0] * 10, y: p[1] * 10 }) };
  fangpunkteSetzen("fang-probe", { fangpunkte: [{ p: [0, 0, 0], art: "ecke", tag: 1 }, { p: [1, 0, 0], art: "zentrum", tag: 2 }] }, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const treffer = (x: number, y: number, art: "koerper" | "bett") => ({ art, objekt: art === "koerper" ? "fang-probe" : undefined, p: [x / 10, y / 10, 0] as [number, number, number], strahl: { ursprung: [0, 0, 9] as [number, number, number], richtung: [0, 0, -1] as [number, number, number] }, bildschirm: { x, y } });
  const fang = async (f: string[] | undefined, x: number, y: number, art: "koerper" | "bett" = "koerper") => {
    if (f) fangFrage.fang = f;
    else delete fangFrage.fang;
    const { lauf } = await los("test.fang");
    const p = punktMitFang(ansicht, treffer(x, y, art));
    R.antworten({ art: "fertig" });
    await lauf;
    return p;
  };
  // Nahe der Ecke (3 px), das Zentrum 7 px weiter: ohne Filter gewinnt die Ecke, mit „Zentrum“ das Zentrum
  assert.deepEqual([(await fang(undefined, 3, 2)).fang], ["Ecke"]);
  const z = await fang(["Zentrum"], 3, 2);
  assert.equal(z.fang, "Zentrum");
  assert.deepEqual(z.p, [1, 0, 0]);
  // Nur die Ecke in Reichweite: mit Filter bleibt der rohe Punkt auf der Fläche
  const roh = await fang(["Zentrum"], -6, 5);
  assert.equal(roh.fang, undefined);
  assert.deepEqual(roh.p, [-0.6, 0.5, 0]);
  // Aufs Bett ohne Fangpunkt: Raster nur, wenn erlaubt
  assert.equal((await fang(undefined, 300, 300, "bett")).fang, "Raster");
  const bett = await fang(["Zentrum"], 304, 296, "bett");
  assert.equal(bett.fang, undefined);
  assert.deepEqual(bett.p, [30.4, 29.6, 0]);
  fangpunkteSetzen("fang-probe", { fangpunkte: [] }, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
});

// F13 A1: H blendet die Auswahl aus, Alt+H alles ein – die Tasten waren belegt, aber ohne Aktion. Jetzt gilt für die
// ganze Standardbelegung: jede Taste hat eine Aktion der Oberfläche (tastatur.ts) oder einen Befehl im Katalog.
test("Jede belegte Taste hat eine Aktion oder einen Befehl – H und Alt+H blenden aus/ein (F13 A1)", () => {
  assert.equal(nachschlagen(STANDARD, "h", false), "ansicht.ausblenden");
  assert.equal(nachschlagen(STANDARD, "Alt+h", false), "ansicht.allesEinblenden");
  assert.ok(Tast.istAktion("ansicht.ausblenden") && Tast.istAktion("ansicht.allesEinblenden") && Tast.istAktion("ansicht.lineal"));
  katalogAnmelden();
  const ohne = STANDARD.filter((t) => !Tast.istAktion(t.befehl) && !befehlVon(t.befehl)).map((t) => `${t.taste} → ${t.befehl}`);
  assert.deepEqual(ohne, []);
});

console.log(`\nAlle ${n} Tasten-Tests bestanden.`);
