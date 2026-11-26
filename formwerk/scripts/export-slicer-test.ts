// Export „Für den Slicer speichern“ (Geführte Anordnung): Befehlskarte mit OK-Knopf, Hinweis je Anzahl Teile,
// Format fest 3MF, Umfang „alles Sichtbare“ auch bei Auswahl, alle Gruppen unter „Mehr“, Werkstatt-Gedächtnis
// unberührt. Ohne Kern: die Teile sind Platzhalter, es wird nur die Frage des Befehls geprüft.
//   node scripts/export-slicer-test.ts
import assert from "node:assert/strict";
import { abbrechen, type Antwort, antworten, meldung, naechsteAnforderung, starten, type Anforderung, type WahlGruppe } from "../src/befehle/rahmen.ts";
import { kernSetzen, laden, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import * as befehlModul from "../src/export/befehl.ts";
import { fachwoerterIn } from "../src/befehle/woerter.ts";
import { leereSzene, LEERE_AUSWAHL, type Auswahl, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { boxNetz } from "../src/werkzeuge/ausschnitt-plan.ts";
import { netzObjekt } from "../src/netz/objekte.ts";
import { exportAnmelden } from "../src/werkzeuge/export.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name}`);
};

// Funktionen aus src/export/befehl.ts: fehlt eine, scheitert nur der Test, der sie braucht
const ding = <T>(name: string): T => {
  const v = (befehlModul as unknown as Record<string, unknown>)[name];
  assert.ok(v !== undefined, `${name} fehlt in src/export/befehl.ts`);
  return v as T;
};

const SLICER_OK = "Für den Slicer speichern";
const hinweisEinTeil = "Dein Teil als 3MF-Datei für den Slicer speichern";

// Teile als Platzhalter (kein Kern nötig: Zählung und Frage lesen nur die Szene)
const koerper = (id: string): SzObjekt => ({ id, name: id, art: "koerper", handle: 1, platzierung: [...EINS], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }) as unknown as SzObjekt;
function szeneMit(anzahl: number, auswahl: Auswahl = LEERE_AUSWAHL) {
  const os = Array.from({ length: anzahl }, (_, i) => koerper(`k${i}`));
  const s: Szene = { ...leereSzene(), objekte: new Map(os.map((o) => [o.id, o])) };
  laden({ szene: s, auswahl });
}

const aktiv = (g: WahlGruppe | undefined) => g?.optionen.find((o) => o.an)?.wert;

// Teile als Netz: sie lassen sich ohne Kern wirklich exportieren (der Kern dieser Datei wirft bei jedem Aufruf)
function netzSzene(anzahl: number, auswahl: Auswahl = LEERE_AUSWAHL) {
  const os: SzObjekt[] = Array.from({ length: anzahl }, (_, i) => netzObjekt(`Teil ${i}`, boxNetz({ min: [i * 30, 0, 0], max: [i * 30 + 20, 10, 5] }), { id: `n${i}` }) as SzObjekt);
  laden({ szene: { ...leereSzene(), objekte: new Map(os.map((o) => [o.id, o])) }, auswahl });
}
const gruppeVon = (f: Anforderung | null | undefined, id: string) => f?.gruppen?.find((g) => g.id === id);

// Ein ganzer Lauf bis zum Schreiben: Antworten nacheinander, dann Enter. Der Speichern-Dialog ist eine Attrappe der
// Desktop-Brücke: `pfad` ist, was er liefert (null = der Nutzer hat abgebrochen); `dialoge` sind die vorgeschlagenen
// Dateinamen, `weitere` die Pfade der Dateien daneben.
async function lauf(o: { parameter?: Record<string, unknown>; antworten?: Antwort[]; pfad: string | null }) {
  const dialoge: string[] = [];
  const weitere: string[] = [];
  const vorher = Object.getOwnPropertyDescriptor(globalThis, "window");
  const bruecke = {
    async speichern(vorschlag: string) {
      dialoge.push(vorschlag);
      return o.pfad;
    },
    async speichernNeu(pfad: string) {
      weitere.push(pfad);
      return pfad;
    },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { formwerk: bruecke } });
  try {
    const l = starten("datei.exportieren", o.parameter ? { parameter: o.parameter } : undefined);
    let f = (await naechsteAnforderung())!;
    const karten = [f];
    for (const a of o.antworten ?? []) {
      antworten(a);
      f = (await naechsteAnforderung(f))!;
      karten.push(f);
    }
    antworten({ art: "fertig" });
    const ergebnis = await l;
    return { karten, dialoge, weitere, ergebnis };
  } finally {
    if (vorher) Object.defineProperty(globalThis, "window", vorher);
    else Reflect.deleteProperty(globalThis, "window");
  }
}
const SLICER = { slicer: true };

// Der Rahmen braucht einen Kern im Kontext, gerufen wird er in diesen Tests nicht (nur die Frage läuft)
kernSetzen({
  anfrage: async () => {
    throw new Error("Dieser Test ruft keinen Kern");
  },
} as unknown as KernV2);
katalogAnmelden();
exportAnmelden();

await test("exportGruppen mit erweitert: jede Gruppe erweitert; ohne Option keine", () => {
  const gruppen = ding<(f: string, w: unknown, u: string, h: boolean, o?: { erweitert?: boolean }) => WahlGruppe[]>("exportGruppen");
  const mit = gruppen("3mf", befehlModul.VORGABE_WAHL, "sichtbar", false, { erweitert: true });
  assert.ok(mit.length >= 4, `Gruppen: ${mit.length}`);
  assert.ok(mit.every((g) => g.erweitert === true), "jede Gruppe mit erweitert");
  const ohne = gruppen("3mf", befehlModul.VORGABE_WAHL, "sichtbar", false);
  assert.ok(ohne.every((g) => g.erweitert !== true), "ohne Option keine Gruppe erweitert");
});

await test("slicerHinweis: 0 Teile → „Nichts zu speichern“, 1 Teil, 3 Teile", () => {
  const hinweis = ding<(u: string) => string>("slicerHinweis");
  szeneMit(0);
  assert.equal(hinweis("sichtbar"), "Nichts zu speichern – erst ein Teil bauen");
  szeneMit(1);
  assert.equal(hinweis("sichtbar"), hinweisEinTeil);
  szeneMit(3);
  assert.equal(hinweis("sichtbar"), "Deine 3 Teile als 3MF-Datei für den Slicer speichern");
});

await test("Slicer-Lauf: Karte mit OK „Für den Slicer speichern“, Format 3MF, Umfang alles Sichtbare, auch mit Auswahl", async () => {
  befehlModul.wahlVergessen();
  szeneMit(2, { ...LEERE_AUSWAHL, objekte: ["k0"] });
  const lauf = starten("datei.exportieren", { parameter: { slicer: true } });
  const f1 = (await naechsteAnforderung())!;
  assert.equal(f1.okText, SLICER_OK);
  assert.equal(f1.hinweis, "Deine 2 Teile als 3MF-Datei für den Slicer speichern");
  assert.equal(aktiv(f1.gruppen?.find((g) => g.id === "format")), "3mf");
  assert.equal(aktiv(f1.gruppen?.find((g) => g.id === "umfang")), "sichtbar");
  assert.ok(f1.gruppen?.find((g) => g.id === "umfang")?.optionen.find((o) => o.wert === "auswahl")?.gesperrt !== true, "Auswahl bleibt wählbar");
  assert.ok(f1.gruppen?.every((g) => g.erweitert === true), "alle Gruppen unter Mehr");
  abbrechen();
  await lauf;
});

await test("Gegenprobe: normaler Export (ohne Parameter) hat keinen OK-Text, nimmt das gemerkte Format und keine Mehr-Gruppen", async () => {
  befehlModul.wahlVergessen();
  befehlModul.wahlMerken("stl", befehlModul.wahlLesen("stl").wahl);
  szeneMit(1);
  const lauf = starten("datei.exportieren");
  const f1 = (await naechsteAnforderung())!;
  assert.equal(f1.okText, undefined);
  assert.equal(f1.hinweis.includes("für den Slicer"), false);
  assert.equal(aktiv(f1.gruppen?.find((g) => g.id === "format")), "stl");
  assert.ok(f1.gruppen?.every((g) => g.erweitert !== true), "keine Gruppe unter Mehr");
  abbrechen();
  await lauf;
});

await test("Nur „slicer: true“ macht den Slicer-Lauf; „slicer: false“ ist der normale Export mit dem gemerkten Format", async () => {
  befehlModul.wahlVergessen();
  befehlModul.wahlMerken("stl", befehlModul.wahlLesen("stl").wahl);
  szeneMit(1);
  for (const parameter of [{ slicer: false }, { slicer: "ja" }, {}]) {
    const l = starten("datei.exportieren", { parameter });
    const f1 = (await naechsteAnforderung())!;
    assert.equal(f1.okText, undefined, JSON.stringify(parameter));
    assert.equal(aktiv(gruppeVon(f1, "format")), "stl", JSON.stringify(parameter));
    abbrechen();
    await l;
  }
});

await test("Auswahl: ohne Auswahl abgelehnt, mit gewählten Teilen zählt nur die Auswahl, eine gewählte Fläche allein gilt auch als Auswahl", async () => {
  befehlModul.wahlVergessen();
  befehlModul.wahlMerken("stl", befehlModul.wahlLesen("stl").wahl);
  // Nichts gewählt: „Auswahl“ ist gesperrt und wird abgelehnt, der Umfang bleibt
  netzSzene(3);
  let l = starten("datei.exportieren");
  let f1 = (await naechsteAnforderung())!;
  assert.equal(aktiv(gruppeVon(f1, "umfang")), "sichtbar");
  assert.equal(gruppeVon(f1, "umfang")?.optionen.find((o) => o.wert === "auswahl")?.gesperrt, true);
  antworten({ art: "wahl", gruppe: "umfang", wert: "auswahl" });
  let f2 = (await naechsteAnforderung(f1))!;
  assert.match(f2.abgelehnt?.grund ?? "", /^Nichts ausgewählt/);
  assert.equal(aktiv(gruppeVon(f2, "umfang")), "sichtbar", "der Umfang bleibt");
  abbrechen();
  await l;
  // Ein Teil von dreien gewählt: Auswahl ist vorgewählt und zählt nur dieses eine
  netzSzene(3, { ...LEERE_AUSWAHL, objekte: ["n1"] });
  l = starten("datei.exportieren");
  f1 = (await naechsteAnforderung())!;
  assert.equal(aktiv(gruppeVon(f1, "umfang")), "auswahl");
  assert.match(f1.hinweis, /^1 Teil exportieren als STL/);
  antworten({ art: "wahl", gruppe: "umfang", wert: "sichtbar" });
  f2 = (await naechsteAnforderung(f1))!;
  assert.match(f2.hinweis, /^3 Teile exportieren als STL/);
  abbrechen();
  await l;
  // Nur eine Fläche gewählt (kein ganzes Teil): „Auswahl“ ist trotzdem wählbar und vorgewählt
  netzSzene(3, { objekte: [], teile: [{ objekt: "n1", art: "flaeche", tag: 1 }] });
  l = starten("datei.exportieren");
  f1 = (await naechsteAnforderung())!;
  assert.equal(aktiv(gruppeVon(f1, "umfang")), "auswahl");
  assert.notEqual(gruppeVon(f1, "umfang")?.optionen.find((o) => o.wert === "auswahl")?.gesperrt, true);
  abbrechen();
  await l;
});

await test("Slicer-Lauf abgebrochen: das gemerkte Format der Werkstatt bleibt stl", async () => {
  befehlModul.wahlVergessen();
  befehlModul.wahlMerken("stl", befehlModul.wahlLesen("stl").wahl);
  szeneMit(1);
  const lauf = starten("datei.exportieren", { parameter: { slicer: true } });
  await naechsteAnforderung();
  abbrechen();
  await lauf;
  assert.equal(befehlModul.wahlLesen().format, "stl");
});

await test("Slicer-Lauf erbt weder „je Objekt eine Datei“ noch das gemerkte Format der Werkstatt: eine 3MF-Datei, Karte mit OK", async () => {
  befehlModul.wahlVergessen();
  netzSzene(2);
  befehlModul.wahlMerken("3mf", { ...befehlModul.VORGABE_WAHL, jeObjekt: true });
  befehlModul.wahlMerken("stl", { ...befehlModul.VORGABE_WAHL, jeObjekt: true }); // zuletzt benutzt: STL
  const r = await lauf({ parameter: SLICER, pfad: "/ablage/Teil.3mf" });
  const f1 = r.karten[0];
  assert.equal(f1.okText, SLICER_OK, "die Slicer-Karte, nicht die des gemerkten STL");
  assert.equal(aktiv(gruppeVon(f1, "format")), "3mf");
  assert.equal(aktiv(gruppeVon(f1, "dateien")), "eine", "das gemerkte „je Objekt eine“ gilt hier nicht");
  assert.equal(r.dialoge.length, 1);
  assert.match(r.dialoge[0], /\.3mf$/);
  assert.deepEqual(r.weitere, [], "keine zweite Datei");
  // und die Werkstatt behält, was sie sich gemerkt hatte
  assert.equal(befehlModul.wahlLesen().format, "stl");
  assert.equal(befehlModul.wahlLesen("3mf").wahl.jeObjekt, true);
  assert.equal(befehlModul.wahlLesen("stl").wahl.jeObjekt, true);
});

await test("Gegenprobe: mit gemerktem „je Objekt eine“ schreibt der normale 3MF-Export zwei Dateien", async () => {
  befehlModul.wahlVergessen();
  netzSzene(2);
  befehlModul.wahlMerken("3mf", { ...befehlModul.VORGABE_WAHL, jeObjekt: true });
  const r = await lauf({ pfad: "/ablage/Teil.3mf" });
  assert.equal(r.karten[0].okText, undefined);
  assert.equal(aktiv(gruppeVon(r.karten[0], "dateien")), "je");
  assert.equal(r.dialoge.length, 1);
  assert.equal(r.weitere.length, 1, "die zweite Datei neben der ersten");
});

await test("Slicer-Lauf ohne Änderung merkt nichts; was unter Mehr geändert wird, wird gemerkt (Format, Umfang, Wahl)", async () => {
  const start = () => {
    befehlModul.wahlVergessen();
    netzSzene(2);
    befehlModul.wahlMerken("obj", { ...befehlModul.VORGABE_WAHL, flach: true });
  };
  // nichts geändert: die Werkstatt bleibt bei OBJ, mit ihrer Wahl
  start();
  await lauf({ parameter: SLICER, pfad: "/ablage/Teil.3mf" });
  assert.equal(befehlModul.wahlLesen().format, "obj");
  assert.equal(befehlModul.wahlLesen("obj").wahl.flach, true);
  assert.equal(befehlModul.wahlLesen("3mf").wahl.flach, false, "nichts für 3MF gemerkt");
  // Umfang unter Mehr geändert: der Lauf wird gemerkt – ab jetzt steht 3MF vorn
  start();
  await lauf({ parameter: SLICER, antworten: [{ art: "wahl", gruppe: "umfang", wert: "alle" }], pfad: "/ablage/Teil.3mf" });
  assert.equal(befehlModul.wahlLesen().format, "3mf", "Umfang geändert → gemerkt");
  // Format unter Mehr auf STL umgestellt: STL wird das gemerkte Format
  start();
  const r = await lauf({ parameter: SLICER, antworten: [{ art: "wahl", gruppe: "format", wert: "stl" }], pfad: "/ablage/Teil.stl" });
  assert.equal(r.karten[1].okText, undefined, "nach dem Wechsel die normale Karte");
  assert.equal(befehlModul.wahlLesen().format, "stl", "Format geändert → gemerkt");
  // Flach legen unter Mehr angeschaltet: 3MF mit dieser Wahl wird gemerkt
  start();
  await lauf({ parameter: SLICER, antworten: [{ art: "wahl", gruppe: "flach", wert: "an" }], pfad: "/ablage/Teil.3mf" });
  assert.equal(befehlModul.wahlLesen().format, "3mf", "Wahl geändert → gemerkt");
  assert.equal(befehlModul.wahlLesen("3mf").wahl.flach, true);
  // Dateien unter Mehr auf „je Objekt“ gestellt: ebenso
  start();
  const j = await lauf({ parameter: SLICER, antworten: [{ art: "wahl", gruppe: "dateien", wert: "je" }], pfad: "/ablage/Teil.3mf" });
  assert.equal(befehlModul.wahlLesen("3mf").wahl.jeObjekt, true);
  assert.equal(j.weitere.length, 1, "je Objekt eine Datei");
});

await test("Unter Mehr auf STL umgestellt: ab dann der normale Hinweis und kein OK-Text Für den Slicer", async () => {
  befehlModul.wahlVergessen();
  szeneMit(1);
  const lauf = starten("datei.exportieren", { parameter: { slicer: true } });
  const f1 = (await naechsteAnforderung())!;
  antworten({ art: "wahl", gruppe: "format", wert: "stl" });
  const f2 = (await naechsteAnforderung(f1))!;
  assert.match(f2.hinweis, /^1 Teil exportieren als STL/);
  assert.equal(f2.okText, undefined);
  assert.equal(aktiv(f2.gruppen?.find((g) => g.id === "format")), "stl");
  abbrechen();
  await lauf;
});

await test("Erfolgssignal: ein abgebrochener Export (Esc im Dialog) meldet nichts; vor jedem Lauf ist es leer", async () => {
  const signal = ding<{ value: unknown }>("exportGeschrieben");
  signal.value = null;
  befehlModul.wahlVergessen();
  szeneMit(1);
  const lauf = starten("datei.exportieren", { parameter: { slicer: true } });
  await naechsteAnforderung();
  abbrechen();
  await lauf;
  assert.equal(signal.value, null);
  // ebenso im normalen Export
  const lauf2 = starten("datei.exportieren");
  await naechsteAnforderung();
  abbrechen();
  await lauf2;
  assert.equal(signal.value, null);
});

await test("Abgebrochener Speichern-Dialog: nichts gilt als exportiert, die Meldung sagt es; mit Pfad gilt der Export als geschrieben", async () => {
  const signal = ding<{ value: Szene | null }>("exportGeschrieben");
  for (const parameter of [SLICER, undefined]) {
    const art = parameter ? "Slicer" : "normal";
    befehlModul.wahlVergessen();
    netzSzene(1);
    signal.value = null;
    // Dialog zu: der Hauptprozess liefert keinen Pfad
    const r = await lauf({ parameter, pfad: null });
    assert.equal(r.dialoge.length, 1, art);
    assert.equal(signal.value, null, `${art}: abgebrochen gilt nicht als exportiert`);
    assert.equal(meldung.value?.text, "Nichts gespeichert – dein Teil ist unverändert.", art);
    // Gegenprobe: Dialog bestätigt
    netzSzene(1);
    signal.value = null;
    await lauf({ parameter, pfad: "/ablage/Teil.3mf" });
    assert.equal(signal.value, zustand.peek().szene, `${art}: geschrieben gilt als exportiert`);
    assert.match(meldung.value?.text ?? "", /^Gespeichert: \/ablage\/Teil\.3mf/, art);
  }
});

await test("Alle neuen Texte bestehen den Alltagssprache-Wächter (keine Fachwörter)", () => {
  szeneMit(0);
  const hinweis = ding<(u: string) => string>("slicerHinweis");
  const texte = [hinweis("sichtbar"), hinweisEinTeil, "Deine 3 Teile als 3MF-Datei für den Slicer speichern", SLICER_OK];
  for (const t of texte) assert.deepEqual(fachwoerterIn(t), [], `Fachwort in „${t}“`);
});

console.log(`${n} Tests grün`);
