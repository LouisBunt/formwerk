// App-Rahmen ohne Browser: Einstellungs-Schema alt → neu, eigene Tastenbelegung mit Konfliktprüfung
// (und dass Tastatur und Menü sie benutzen), Maus-Presets, Zuletzt-Liste, Autosave-Takt, Sitzungsangaben, Vorschaubild
// im 3MF, Thema-Farben, Menü-Tastatur (Alt allein, Trenner überspringen), Ungespeichert-Nachfrage – und SSR-Rauchtests
// von Menüleiste, Startfenster, Einstellungsfenster und Nachfrage.
// Dazu die Dateien (am Ende): Autosave und wartende Wiederherstellung gegen die echte Sitzungsablage
// des Hauptprozesses (electron/sitzung.cjs), Sicherung ohne info.json, Projekt aus einer neueren Formwerk-Version
// (Warnung beim Öffnen, Rückfrage vor dem Überschreiben, Teile außerhalb von Formwerk/ und im Verlauf, Altlasten),
// Schreibfehler und fehlgeschlagene Sicherungskopie – und die Wettläufe: ein verspäteter Autosave gegen das
// Wiederherstellen (auch mit seiner Antwort vor der Entscheidung), ein Autosave, den Speichern von Hand überholt, eine Fern-Speicherbestätigung nach einem Projektwechsel, gescheiterte Entscheidungen (auch per Fern),
// Wiederherstellen und Verwerfen derselben Sicherung zugleich, eine Sicherung, die anderswo entschieden wurde,
// Speichern und Beenden während einer Entscheidung (auch mit Weiterarbeiten), eine Entscheidung ohne Antwort (Frist),
// Speichern (per Fern und von Hand) während eines Projektwechsels; dazu Angaben am Verlauf selbst, die das Schema
// abstreift.
// Aufruf aus formwerk/ (wie test:oberflaeche2):
//   vite build --ssr scripts/rahmen-ui-test.tsx --outDir .ui-test/rahmen --emptyOutDir && node .ui-test/rahmen/rahmen-ui-test.js

import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { render } from "preact-render-to-string";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { SzObjekt, Zustand } from "../src/szene/szene.ts";

// Einstellungen lesen localStorage schon beim Laden, die Tastatur fragt das document – beides vor den Modulen
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });
Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelectorAll: () => [], querySelector: () => null, activeElement: null } });

const S = await import("../src/daten/schema.ts");
const T = await import("../src/befehle/tasten.ts");
const R = await import("../src/befehle/rahmen.ts");
const E = await import("../src/zustand/einstellungen.ts");
const N = await import("../src/app/ansicht/navigation.ts");
const P = await import("../src/app/projekt.ts");
const B = await import("../src/app/berechnung.ts");
const Tast = await import("../src/app/tastatur.ts");
const M = await import("../src/app/ui/Menue.tsx");
const St = await import("../src/app/ui/Startfenster.tsx");
const Ei = await import("../src/app/ui/Einstellungen.tsx");
const Pm = await import("../src/app/ui/ParameterFenster.tsx");
const { Titelleiste } = await import("../src/app/ui/Kopf.tsx");
const { App2 } = await import("../src/app/ui/App2.tsx");
const { zeigerBewegt } = await import("../src/app/ui/Befehlssuche.tsx");
const Z = await import("../src/app/zustand.ts");
const H = await import("../src/app/hilfe/zustand.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
katalogAnmelden();
R.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => Z.zustand.peek() as Zustand, uebernehmen: () => {} });

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const ev = (key: string, code: string, m: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) =>
  ({ key, code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, target: null, preventDefault() {}, stopPropagation() {}, ...m }) as unknown as KeyboardEvent;
const zuruecksetzen = () => (E.einstellungen.value = S.einstellungenLesen({}));

// ── Schema alt → neu ─────────────────────────────────────────────────────────────────────────────────────────
await test("Schema: Stand 1 lädt weiter, „plasticity“ (alter Standard) wird „formwerk“, gewählte Presets bleiben", () => {
  const alt = S.einstellungenLesen({ version: 1, raster: 2, maus: "plasticity", zuletztGeoeffnet: ["/a/x.3mf", "/b/y.3mf", 3], leistungsHud: true });
  assert.equal(alt.version, 2);
  assert.equal(alt.maus, "formwerk", "1 → 2: der nie wählbare Standard heißt jetzt formwerk (Mitte dreht)");
  assert.equal(alt.raster, 2);
  assert.ok(alt.leistungsHud);
  assert.deepEqual(alt.zuletztGeoeffnet, [{ pfad: "/a/x.3mf" }, { pfad: "/b/y.3mf" }], "Texte werden Einträge, Kaputtes fällt einzeln weg");
  assert.equal(S.einstellungenLesen({ version: 1, maus: "fusion" }).maus, "fusion");
  assert.equal(S.einstellungenLesen({ version: 2, maus: "plasticity" }).maus, "plasticity", "Stand 2: Plasticity ist gewählt");
  // neue Felder mit Standardwerten (Blender: Autosave 2 min, eine Sicherung)
  const e = S.einstellungenLesen(undefined);
  assert.deepEqual([e.einheit, e.autosave, e.autosaveMinuten, e.sicherungen, e.zuletztAnzahl, e.startfenster, e.maus, e.ortho, e.rasterZeigen], ["mm", true, 2, 1, 10, true, "formwerk", false, true]);
  assert.deepEqual(e.tasten, []);
  // Kaputtes fällt einzeln zurück
  const k = S.einstellungenLesen({ version: 2, einheit: "fuss", autosaveMinuten: 0.1, sicherungen: 11, zuletztAnzahl: 31, startfenster: "ja", raster: 3 });
  assert.deepEqual([k.einheit, k.autosaveMinuten, k.sicherungen, k.zuletztAnzahl, k.startfenster, k.raster], ["mm", 2, 1, 10, true, 3]);
});
await test("Schema: eigene Tasten nur normiert, je Ebene + Befehl eine; Ergebnis übersteht JSON und parse", () => {
  const e = S.einstellungenLesen({
    tasten: [
      { taste: "Strg+Umschalt+f", befehl: "befehle.suchen", ebene: "ansicht" },
      { taste: "strg+F", befehl: "ansicht.alles", ebene: "ansicht" }, // nicht normiert
      { taste: "", befehl: "bearbeiten.versatz", ebene: "ansicht" }, // entfernt
      { taste: "q", befehl: "Kaputt Id", ebene: "ansicht" },
      { taste: "q", befehl: "koerper.boolean", ebene: "nirgends" },
      { taste: "F5", befehl: "befehle.suchen", ebene: "ansicht" }, // gleicher Schlüssel: der spätere gewinnt
    ],
    oberflaeche: { thema: { v: 1, daten: { vorlage: "zaribo", akzent: "#ff7a00" } } },
    zuletztGeoeffnet: [{ pfad: "/p/a.3mf", name: "a", zeit: "2026-10-22T10:00:00.000Z" }],
  });
  assert.deepEqual(e.tasten, [{ taste: "", befehl: "bearbeiten.versatz", ebene: "ansicht" }, { taste: "F5", befehl: "befehle.suchen", ebene: "ansicht" }]);
  assert.deepEqual(S.EinstellungenSchema.parse(e), e);
  assert.deepEqual(S.einstellungenLesen(JSON.parse(JSON.stringify(e))), e);
  assert.deepEqual(S.themaLesen(e), { farbwelt: "orange", akzent: "#ff7a00", speedLines: true }, "v1 → v2, frühere Id „zaribo“ → „orange“");
  assert.deepEqual(S.themaLesen(S.einstellungenLesen({ oberflaeche: { thema: { v: 3, daten: { farbwelt: "hell" } } } })), { farbwelt: "lavendel", speedLines: true }, "fremde Version → Standard");
  assert.deepEqual(S.themaLesen(S.einstellungenLesen({ oberflaeche: { thema: { v: 1, daten: { vorlage: "lila", akzent: "rot" } } } })), { farbwelt: "lavendel", speedLines: true });
});

// ── Tastenbelegung ───────────────────────────────────────────────────────────────────────────────────────────
await test("Tasten: Standard mit Strg+, und F11 konfliktfrei; Setzen, Zurücksetzen, Konflikte, Übernehmen", () => {
  assert.deepEqual(T.konflikte(T.STANDARD), []);
  assert.equal(T.nachschlagen(T.STANDARD, "Strg+,", false), "app.einstellungen");
  assert.equal(T.nachschlagen(T.STANDARD, "F11", true), "ansicht.vollbild");
  // gleich dem Standard → kein eigener Eintrag
  assert.deepEqual(T.tasteSetzen([], "datei.speichern", "global", "Strg+S"), []);
  const eigen = T.tasteSetzen([], "datei.speichern", "global", "Strg+Umschalt+w");
  assert.deepEqual(eigen, [{ taste: "Strg+Umschalt+w", befehl: "datei.speichern", ebene: "global" }]);
  assert.deepEqual(T.tastenFuer(T.zusammenfuehren(T.STANDARD, eigen), "datei.speichern"), ["Strg+Umschalt+w"]);
  assert.deepEqual(T.tasteZuruecksetzen(eigen, "datei.speichern", "global"), []);
  // Konflikt: g (Verschieben) für Bohrung
  const k = T.konflikteVon(T.tasteSetzen([], "koerper.bohrung", "ansicht", "g"), "koerper.bohrung", "ansicht");
  assert.equal(k.length, 1);
  assert.equal(k[0].taste, "g");
  assert.deepEqual([k[0].a.befehl, k[0].b.befehl].sort(), ["koerper.bohrung", "transform.verschieben"]);
  // global gegen jede Ebene: Strg+z an „Alles zeigen“ (ansicht) stößt an Rückgängig (global)
  assert.equal(T.konflikteVon(T.tasteSetzen([], "ansicht.alles", "ansicht", "Strg+z"), "ansicht.alles", "ansicht").length, 1);
  // Übernehmen: g wandert zur Bohrung, Verschieben hat keine Taste mehr; l (alte Bohrungstaste) ist frei
  const neu = T.tasteUebernehmen([], "koerper.bohrung", "ansicht", "g");
  const w = T.zusammenfuehren(T.STANDARD, neu);
  assert.deepEqual(T.konflikte(w), []);
  assert.equal(T.nachschlagen(w, "g", false), "koerper.bohrung");
  assert.deepEqual(T.tastenFuer(w, "transform.verschieben"), []);
  assert.equal(T.nachschlagen(w, "l", false), null);
  // Wiederholen hat zwei Tasten: nimmt man ihm Strg+y, behält es Strg+Umschalt+z
  const w2 = T.zusammenfuehren(T.STANDARD, T.tasteUebernehmen([], "ansicht.alles", "ansicht", "Strg+y"));
  assert.deepEqual(T.konflikte(w2), []);
  assert.deepEqual(T.tastenFuer(w2, "bearbeiten.wiederholen"), ["Strg+Umschalt+z"]);
});
await test("Tasten: Tastatur und Menü nehmen die eigene Belegung (Umbelegen wirkt sofort)", () => {
  zuruecksetzen();
  Z.sucheOffen.value = false;
  Tast.tasteGedrueckt(ev(" ", "Space"));
  assert.equal(Z.sucheOffen.value, true, "Standard: Leertaste sucht");
  Z.sucheOffen.value = false;
  E.tastenSetzen(T.tasteSetzen([], "befehle.suchen", "ansicht", "F5"));
  Tast.tasteGedrueckt(ev(" ", "Space"));
  assert.equal(Z.sucheOffen.value, false, "Leertaste ist jetzt frei");
  Tast.tasteGedrueckt(ev("F5", "F5"));
  assert.equal(Z.sucheOffen.value, true, "F5 sucht");
  Z.sucheOffen.value = false;
  assert.equal(M.kuerzel("befehle.suchen"), "F5");
  // Ein offenes Menü (modal) bekommt alle Tasten – die Tastatur der Ansicht tut nichts
  Tast.menueOffen.value = 0;
  Tast.tasteGedrueckt(ev("F5", "F5"));
  assert.equal(Z.sucheOffen.value, false);
  Tast.menueOffen.value = null;
  // Fokus im Einstellungsfenster: dessen Tasten
  Tast.tasteGedrueckt({ ...ev("F5", "F5"), target: { closest: (s: string) => (s === ".rahmen-fenster" ? {} : null) } } as unknown as KeyboardEvent);
  assert.equal(Z.sucheOffen.value, false);
  // Strg+, öffnet die Einstellungen, F1 die Hilfe (1.0: Hilfe-Fenster statt Tastenkürzel, scripts/hilfe-test.tsx)
  Tast.tasteGedrueckt(ev(",", "Comma", { ctrlKey: true }));
  assert.equal(Tast.einstellungenOffen.value, "allgemein");
  Tast.einstellungenOffen.value = null;
  Tast.tasteGedrueckt(ev("F1", "F1"));
  assert.equal(H.hilfeOffen.value?.abschnitt, "erste-schritte");
  H.hilfeOffen.value = null;
  zuruecksetzen();
});

await test("↺ zurück auf den Standard prüft Konflikte (Standardtaste inzwischen vergeben)", () => {
  // n bleibt frei (j ist das Scharnier)
  let eigene = T.tasteSetzen([], "transform.verschieben", "ansicht", "n");
  eigene = T.tasteSetzen(eigene, "transform.drehen", "ansicht", "g");
  assert.deepEqual(T.konflikte(T.zusammenfuehren(T.STANDARD, eigene)), []);
  const k = T.konflikteVon(T.tasteZuruecksetzen(eigene, "transform.verschieben", "ansicht"), "transform.verschieben", "ansicht");
  assert.equal(k.length, 1, "g gehört jetzt Drehen");
  assert.equal(k[0].taste, "g");
  const w = T.zusammenfuehren(T.STANDARD, T.zuruecksetzenUebernehmen(eigene, "transform.verschieben", "ansicht"));
  assert.deepEqual(T.konflikte(w), []);
  assert.equal(T.nachschlagen(w, "g", false), "transform.verschieben");
  assert.deepEqual(T.tastenFuer(w, "transform.drehen"), []);
});

// ── Maus-Presets ─────────────────────────────────────────────────────────────────────────────────────────────
await test("Maus-Navigation: Formwerk/Blender Mitte dreht, ⇧ schiebt, Strg zoomt; Fusion umgekehrt; Plasticity rechts", () => {
  const o = { umschalt: false, strg: false, alt: false };
  for (const p of ["formwerk", "blender"] as const) {
    assert.deepEqual(N.mausBelegung(p, o), { mitte: "drehen", rechts: "keine", rad: "zoomen" });
    assert.equal(N.mausBelegung(p, { ...o, umschalt: true }).mitte, "schieben");
    assert.equal(N.mausBelegung(p, { ...o, strg: true }).mitte, "zoomen");
    assert.equal(N.rechtsFuerKamera(p), false);
  }
  assert.equal(N.mausBelegung("fusion", o).mitte, "schieben");
  assert.equal(N.mausBelegung("fusion", { ...o, umschalt: true }).mitte, "drehen");
  assert.deepEqual(N.mausBelegung("plasticity", o), { mitte: "schieben", rechts: "drehen", rad: "zoomen" });
  assert.equal(N.mausBelegung("plasticity", { ...o, umschalt: true }).rechts, "schieben");
  assert.equal(N.mausBelegung("plasticity", { ...o, alt: true }).rechts, "zoomen");
  assert.equal(N.rechtsFuerKamera("plasticity"), true);
  const A = { NONE: 0, ROTATE: 1, TRUCK: 2, DOLLY: 8 };
  assert.deepEqual(N.kameraTasten(N.mausBelegung("plasticity", o), A), { left: 0, middle: 2, right: 1, wheel: 8 });
  assert.deepEqual(N.kameraTasten(N.mausBelegung("formwerk", { ...o, umschalt: true }), A), { left: 0, middle: 2, right: 0, wheel: 8 });
  E.einstellen("maus", "fusion");
  assert.equal(N.mausPreset.value, "fusion");
  zuruecksetzen();
});

// ── Zuletzt, Autosave, Sitzung, Vorschaubild ─────────────────────────────────────────────────────────────────
await test("Zuletzt geöffnet: neu vorne, doppelt rückt nach vorn, Länge begrenzt; Anzeige neueste zuerst", () => {
  const a = { pfad: "/a.3mf" };
  const b = { pfad: "/b.3mf" };
  const c = { pfad: "/c.3mf" };
  assert.deepEqual(P.zuletztEinreihen([a, b], c, 10), [c, a, b]);
  assert.deepEqual(P.zuletztEinreihen([a, b, c], { pfad: "/b.3mf", name: "B" }, 10), [{ pfad: "/b.3mf", name: "B" }, a, c]);
  assert.deepEqual(P.zuletztEinreihen([a, b, c], { pfad: "/d.3mf" }, 2), [{ pfad: "/d.3mf" }, a]);
  assert.deepEqual(P.zuletztEinreihen([a], b, 0), []);
  E.einstellen("zuletztGeoeffnet", [a, b, c]); // gespeichert: älteste zuerst
  E.einstellen("zuletztAnzahl", 2);
  assert.deepEqual(P.zuletztListe.value, [c, b]);
  zuruecksetzen();
});
await test("Autosave: nur wenn an, geändert, ungespeichert und das Intervall um ist", () => {
  const o = { an: true, minuten: 2, jetzt: 200_000, zuletzt: 80_000, geaendert: true, ungespeichert: true };
  assert.equal(P.autosaveFaellig(o), true, "120 s = 2 min");
  assert.equal(P.autosaveFaellig({ ...o, jetzt: 199_999 }), false);
  assert.equal(P.autosaveFaellig({ ...o, an: false }), false);
  assert.equal(P.autosaveFaellig({ ...o, geaendert: false }), false);
  assert.equal(P.autosaveFaellig({ ...o, ungespeichert: false }), false);
  assert.deepEqual(P.sitzungInfoLesen(JSON.stringify({ name: "Halter", pfad: "/h.3mf", zeit: "2026-10-22T10:00:00Z", objekte: 3 })), { name: "Halter", pfad: "/h.3mf", zeit: "2026-10-22T10:00:00Z", objekte: 3 });
  assert.equal(P.sitzungInfoLesen(JSON.stringify({ name: "x" })), null, "ohne Zeit keine Sitzung");
  assert.equal(P.sitzungInfoLesen("{kaputt"), null);
  assert.equal(P.sitzungInfoLesen(JSON.stringify({ name: "x", zeit: "t", pfad: "" }))?.pfad, null);
});
await test("Vorschaubild: Metadata/thumbnail.png mit Inhaltstyp png und Thumbnail-Beziehung, nicht doppelt", () => {
  const teile: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8('<Types xmlns="x">\n  <Default Extension="rels" ContentType="a"/>\n</Types>'),
    "_rels/.rels": strToU8('<Relationships xmlns="y">\n  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="t"/>\n</Relationships>'),
  };
  const bild = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  P.vorschaubildEintragen(teile, bild);
  P.vorschaubildEintragen(teile, bild);
  assert.equal(teile[P.VORSCHAUBILD], bild);
  const typen = strFromU8(teile["[Content_Types].xml"]);
  assert.equal(typen.match(/Extension="png"/g)?.length, 1);
  assert.match(typen, /ContentType="image\/png"/);
  const rels = strFromU8(teile["_rels/.rels"]);
  assert.equal(rels.match(/metadata\/thumbnail/g)?.length, 1);
  assert.match(rels, /Target="\/Metadata\/thumbnail.png"/);
  assert.ok(rels.trimEnd().endsWith("</Relationships>"));
});
await test("Ungespeichert-Nachfrage: Verwerfen = weiter, Abbrechen = stehen bleiben, ohne Änderungen keine Frage", async () => {
  P.gespeicherterZustand.value = Z.zustand.peek();
  P.projektPfad.value = null;
  assert.equal(P.ungespeichert.value, false);
  assert.equal(await P.ungespeichertKlaeren("Öffnen"), true, "nichts zu verlieren");
  P.gespeicherterZustand.value = null;
  P.projektPfad.value = "/h.3mf"; // Datei offen, Stand nicht gespeichert
  assert.equal(P.ungespeichert.value, true);
  let w = P.ungespeichertKlaeren("Neues Projekt");
  assert.ok(P.nachfrage.value, "Nachfrage steht");
  assert.match(render(<St.NachfrageFenster />), /Ungespeicherte Änderungen gehen sonst verloren/);
  assert.equal(Tast.rahmenModal(), true, "die Nachfrage ist modal");
  P.nachfrage.value!.antworten("verwerfen");
  assert.equal(await w, true);
  assert.equal(P.nachfrage.value, null);
  w = P.ungespeichertKlaeren("Öffnen");
  (P.nachfrage.peek() as { antworten(x: string): void }).antworten("abbrechen");
  assert.equal(await w, false);
  P.projektPfad.value = null;
  P.gespeicherterZustand.value = Z.zustand.peek();
});

await test("Gespeichert/geöffnet in der Desktop-App → Zuletzt-Liste, ohne Signal-Zyklus", async () => {
  const w = globalThis as { window?: unknown };
  w.window = { formwerk: { projektLesenPfad: async () => ({ name: "", pfad: "", daten: new Uint8Array() }) } };
  const fehler: unknown[] = [];
  const merken = (f: unknown) => void fehler.push(f);
  process.on("unhandledRejection", merken);
  try {
    P.projektPfad.value = "/projekte/halter.3mf";
    P.projektName.value = "halter";
    P.gespeicherterZustand.value = { ...Z.zustand.peek() }; // wirft „Cycle detected“, wenn der Effekt die Einstellungen abonniert
    assert.deepEqual(P.zuletztListe.value.map((e) => [e.pfad, e.name]), [["/projekte/halter.3mf", "halter"]]);
    P.gespeicherterZustand.value = { ...Z.zustand.peek() }; // nochmal gespeichert: bleibt ein Eintrag
    assert.equal(P.zuletztListe.value.length, 1);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(fehler.map(String), [], "kein „Cycle detected“");
  } finally {
    process.off("unhandledRejection", merken);
    delete w.window;
    P.projektPfad.value = null;
    P.projektName.value = "Neues Projekt";
    P.gespeicherterZustand.value = Z.zustand.peek();
    zuruecksetzen();
  }
});
await test("Wiederherstellen fragt bei ungespeicherter Arbeit – Abbrechen lässt Szene und Angebot stehen", async () => {
  P.wiederherstellung.value = { info: { name: "Alt", pfad: null, zeit: "2026-10-22T10:00:00.000Z", objekte: 1 }, daten: new Uint8Array() };
  P.gespeicherterZustand.value = null;
  P.projektPfad.value = "/jetzt.3mf";
  const vorher = Z.zustand.peek();
  const w = P.wiederherstellen();
  assert.ok(P.nachfrage.value, "Nachfrage vor dem Ersetzen");
  (P.nachfrage.peek() as { antworten(x: string): void }).antworten("abbrechen");
  assert.equal(await w, false);
  assert.equal(Z.zustand.peek(), vorher, "Szene unverändert");
  assert.ok(P.wiederherstellung.value, "Angebot bleibt");
  P.wiederherstellung.value = null;
  P.projektPfad.value = null;
  P.gespeicherterZustand.value = Z.zustand.peek();
});

// ── Thema ────────────────────────────────────────────────────────────────────────────────────────────────────
await test("Thema: Mischen, Akzent-Töne, Anwenden am Wurzelelement, Setzen und Zurücksetzen", () => {
  assert.equal(Ei.mischen("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(Ei.mischen("#a855f7", "#ffffff", 0), "#a855f7");
  assert.equal(Ei.mischen("#a855f7", "#000000", 1), "#000000");
  assert.deepEqual(Object.keys(Ei.akzentTokens("#ff7a00", false)), ["--accent", "--accent-hi", "--accent-bg", "--accent-border", "--accent-sel"]);
  assert.equal(Ei.akzentTokens("#ff7a00", false)["--accent-bg"], Ei.mischen("#ff7a00", "#000000", 0.82));
  const stil = new Map<string, string>();
  const wurzel = { dataset: {} as Record<string, string>, style: { setProperty: (k: string, v: string) => void stil.set(k, v), removeProperty: (k: string) => void stil.delete(k) } } as unknown as HTMLElement;
  Ei.themaAnwenden({ farbwelt: "rot", akzent: "#00ff00", farben: { hintergrund: "#101010" }, speedLines: true }, wurzel);
  assert.equal(wurzel.dataset.farbwelt, "rot");
  assert.equal(stil.get("--accent"), "#00ff00");
  assert.equal(stil.get("--ansicht-hintergrund"), "#101010");
  Ei.themaAnwenden({ farbwelt: "midnight", speedLines: false }, wurzel);
  assert.deepEqual([...stil.keys()].sort(), ["--ansicht-hintergrund", "--dim", "--knopf-primaer-grund"], "Die Farbwelt überschreibt nichts außer der 3D-Fläche (Standard = --void), der gedämpften Beschriftung und dem Knopfgrund (Kontrast ≥ 4,5:1, 1.0)");
  assert.equal(stil.get("--ansicht-hintergrund"), "#080a0d");
  Ei.themaAnwenden({ farbwelt: "lavendel", speedLines: true }, wurzel);
  assert.equal(stil.get("--accent"), "#5a4cff");
  assert.equal(stil.get("--ansicht-hintergrund"), "#000000");
  E.themaSetzen({ farbwelt: "hell", akzent: "#123456" });
  assert.deepEqual(E.thema.value, { farbwelt: "hell", akzent: "#123456", speedLines: true });
  E.themaSetzen({ akzent: null, hintergrund: "#222222" });
  assert.deepEqual(E.thema.value, { farbwelt: "hell", farben: { hintergrund: "#222222" }, speedLines: true });
  E.themaSetzen({ farbwelt: "rot" });
  assert.deepEqual(E.thema.value, { farbwelt: "rot", speedLines: true }, "Akzent und 3D-Fläche gelten je Farbwelt");
  E.themaSetzen({ farbwelt: "hell" });
  assert.deepEqual(E.thema.value, { farbwelt: "hell", farben: { hintergrund: "#222222" }, speedLines: true });
  E.einstellen("maus", "fusion");
  E.bereichZuruecksetzen("aussehen");
  assert.deepEqual([E.thema.value, E.einstellungen.value.maus], [{ farbwelt: "lavendel", speedLines: true }, "formwerk"]);
  E.einstellen("raster", 5);
  E.einstellen("einheit", "zoll");
  E.bereichZuruecksetzen("allgemein");
  assert.deepEqual([E.einstellungen.value.raster, E.einstellungen.value.einheit], [1, "mm"]);
  assert.equal(E.massText(12.5, "mm"), "12,5 mm");
  assert.equal(E.massText(25.4, "zoll"), "1 in");
  assert.equal(E.massText(1, "zoll"), "0,039 in");
  zuruecksetzen();
});

// ── Menü-Tastatur ────────────────────────────────────────────────────────────────────────────────────────────
await test("Menü: Alt allein öffnet, Alt+Taste/Zeiger nicht; ↑/↓ überspringen Trenner", () => {
  const a = M.altAllein();
  a.runter({ key: "Alt" });
  assert.equal(a.hoch({ key: "Alt" }), true);
  a.runter({ key: "Alt" });
  a.runter({ key: "h" });
  assert.equal(a.hoch({ key: "Alt" }), false, "Alt+H ist Alles einblenden, kein Menü");
  a.runter({ key: "Alt" });
  a.zeiger();
  assert.equal(a.hoch({ key: "Alt" }), false, "Alt+Klick (Fenster ziehen) öffnet kein Menü");
  const liste = [{ name: "a" }, "—", { name: "b" }, "—"] as const;
  assert.equal(M.naechster(liste, 0, 1), 2);
  assert.equal(M.naechster(liste, 2, 1), 0, "rundum");
  assert.equal(M.naechster(liste, 0, -1), 2);
  assert.equal(M.naechster(liste, -1, 1), 0);
  assert.deepEqual(M.MENUES.map((m) => m.name), ["Datei", "Bearbeiten", "Ansicht", "Hilfe"]);
});

// ── SSR-Rauchtests ───────────────────────────────────────────────────────────────────────────────────────────
await test("SSR Titelleiste: Menüleiste mit vier Menüen, Schnellknöpfe, offenes Datei-Menü mit Kürzeln aus der Belegung", () => {
  let h = render(<Titelleiste />);
  for (const id of ["datei", "bearbeiten", "ansicht", "hilfe"]) assert.match(h, new RegExp(`data-testid="menue-${id}"`));
  assert.match(h, /data-testid="rueckgaengig"/);
  assert.match(h, /data-testid="wiederholen"/);
  assert.doesNotMatch(h, /menue-liste-/, "zu ist zu");
  Tast.menueOffen.value = 0;
  h = render(<Titelleiste />);
  assert.match(h, /data-testid="menue-liste-datei"/);
  for (const name of ["Neu …", "Meine Projekte …", "Öffnen …", "Zuletzt geöffnet", "Speichern", "Speichern unter …", "Importieren …", "Exportieren …", "Einstellungen …", "Beenden"]) assert.ok(h.includes(name), name);
  assert.match(h, /data-testid="menue-eintrag-datei\.projekte"/);
  const zeile = (id: string) => h.slice(h.indexOf(`data-testid="menue-eintrag-${id}"`), h.indexOf("</button>", h.indexOf(`data-testid="menue-eintrag-${id}"`)));
  assert.match(zeile("datei.speichern"), /Strg\+S/);
  assert.match(zeile("datei.importieren"), /Strg\+I/);
  assert.match(zeile("datei.exportieren"), /Strg\+E/);
  assert.match(zeile("app.einstellungen"), /Strg\+,/);
  assert.match(zeile("zuletzt"), /›/);
  // Umbelegt → steht so im Menü
  E.tastenSetzen(T.tasteSetzen([], "datei.speichern", "global", "Strg+Umschalt+w"));
  h = render(<Titelleiste />);
  assert.match(zeile("datei.speichern"), /Strg\+⇧W/);
  zuruecksetzen();
  Tast.menueOffen.value = 1;
  h = render(<Titelleiste />);
  for (const name of ["Rückgängig", "Wiederholen", "Duplizieren", "Löschen", "Alles auswählen", "Auswahl aufheben", "Befehlssuche …", "Parameter …"]) assert.ok(h.includes(name), name);
  assert.match(h, /data-testid="menue-eintrag-app\.parameter"/);
  Tast.menueOffen.value = 2;
  h = render(<Titelleiste />);
  for (const name of ["Standardansichten", "Orthografisch", "Alles zeigen", "Auswahl zeigen", "Raster", "Leistungs-HUD", "Vollbild"]) assert.ok(h.includes(name), name);
  assert.match(h, /aria-checked="true"[^>]*data-testid="menue-eintrag-ansicht.raster"/, "Raster an (Haken)");
  Tast.menueOffen.value = 3;
  h = render(<Titelleiste />);
  for (const name of ["Tastenkürzel", "Protokoll öffnen", "Über Formwerk"]) assert.ok(h.includes(name), name);
  Tast.menueOffen.value = null;
});
await test("SSR Startfenster: Vorlagen, Öffnen/Importieren, Zuletzt-Hinweis, Ziehen-Hinweis; Wiederherstellen nach Absturz", () => {
  assert.equal(render(<St.Startfenster />), "", "zu");
  Tast.startfensterOffen.value = "neu";
  let h = render(<St.Startfenster />);
  for (const id of ["start-vorlage-leer", "start-vorlage-erzeuger.gehaeuse", "start-vorlage-druck.eurorack", "start-vorlage-relief.bild", "start-oeffnen", "start-importieren"]) assert.match(h, new RegExp(`data-testid="${id}"`), id);
  assert.match(h, /Zuletzt geöffnet/);
  assert.match(h, /aufs Fenster ziehen/);
  assert.match(h, /leere Szene/, "über Datei → Neu: Esc = leere Szene");
  assert.match(h, /Beim Start zeigen/);
  assert.doesNotMatch(h, /start-wiederherstellen/);
  P.wiederherstellung.value = { info: { name: "Halter", pfad: null, zeit: "2026-10-22T10:00:00.000Z", objekte: 4 }, daten: new Uint8Array() };
  Tast.startfensterOffen.value = "start";
  h = render(<St.Startfenster />);
  assert.match(h, /data-testid="start-wiederherstellen"/);
  assert.match(h, /Halter/);
  assert.match(h, /4 Objekte/);
  assert.match(h, /schließen/, "beim Start: Esc schließt nur");
  assert.match(h, /data-testid="start-zurueck"/);
  // Über Datei → Meine Projekte …: zeigt „Zurück zum Projekt“ und markiert das offene Projekt
  P.projektPfad.value = "/tmp/mein-projekt.3mf";
  E.einstellen("zuletztGeoeffnet", [{ pfad: "/tmp/mein-projekt.3mf", name: "Mein Projekt", zeit: "2026-10-22T10:00:00.000Z" }]);
  Tast.projekteZeigen();
  assert.equal(Tast.startfensterOffen.value, "projekte");
  h = render(<St.Startfenster />);
  assert.match(h, /Zurück zum Projekt/);
  assert.match(h, /zurück zum Projekt/);
  assert.match(h, /class="s-karte offen"/);
  assert.match(h, /class="s-offen">Offen</);
  P.projektPfad.value = null;
  P.wiederherstellung.value = null;
  Tast.startfensterOffen.value = null;
  zuruecksetzen();
});
await test("SSR Einstellungen: drei Bereiche, Felder je Bereich, Tastenkürzel-Tabelle mit eigener Taste", () => {
  assert.equal(render(<Ei.EinstellungenFenster />), "");
  Tast.einstellungenOffen.value = "allgemein";
  let h = render(<Ei.EinstellungenFenster />);
  for (const id of ["einst-bereich-allgemein", "einst-bereich-aussehen", "einst-bereich-tasten", "einst-einheit-mm", "einst-einheit-zoll", "einst-raster", "einst-autosave", "einst-autosaveMinuten", "einst-sicherungen", "einst-zuletztAnzahl", "einst-startfenster", "einst-reset-allgemein"])
    assert.match(h, new RegExp(`data-testid="${id}"`), id);
  assert.match(h, /class="rahmen-fenster einstellungen"/, "Tasten im Fenster gehören dem Fenster");
  assert.match(h, /data-testid="einst-suche"/, "Globale Einstellungs-Suche im Fensterkopf");
  Tast.einstellungenOffen.value = "aussehen";
  h = render(<Ei.EinstellungenFenster />);
  for (const id of ["einst-farbwelt-lavendel", "einst-farbwelt-midnight", "einst-farbwelt-hell", "einst-farbwelt-orange", "einst-farbwelt-rot", "einst-akzent", "einst-hintergrund", "einst-speedlines", "einst-maus-formwerk", "einst-maus-blender", "einst-maus-fusion", "einst-maus-plasticity"])
    assert.match(h, new RegExp(`data-testid="${id}"`), id);
  assert.match(h, /class="e-layout-bild"/, "Visuelle Anordnungsvorschau");
  assert.match(h, /class="e-maus-bild"/, "Visuelle Maus-Vorschau");
  assert.match(h, /aria-checked="true"[^>]*data-testid="einst-maus-formwerk"/);
  Tast.einstellungenOffen.value = "tasten";
  E.tastenSetzen(T.tasteSetzen([], "datei.speichern", "global", "Strg+Umschalt+w"));
  h = render(<Ei.EinstellungenFenster />);
  const i = h.indexOf('data-testid="einst-taste-datei.speichern"');
  assert.ok(i > 0);
  const zeile = h.slice(i, h.indexOf('class="e-t-zeile', i));
  assert.match(zeile, /Strg\+⇧W/);
  assert.match(zeile, /einst-taste-standard-datei.speichern/, "eigen → ↺ zum Standard");
  assert.doesNotMatch(h, /einst-taste-befehl.abbrechen/, "Befehls-Ebene (Esc, Enter …) nicht belegbar");
  const zeilen = Ei.tastenZeilen();
  assert.ok(zeilen.some((z) => z.befehl === "koerper.quader" && z.ebene === "ansicht"), "Befehle ohne Standardtaste lassen sich belegen");
  assert.equal(new Set(zeilen.map((z) => `${z.ebene}|${z.befehl}`)).size, zeilen.length);
  Tast.einstellungenOffen.value = null;
  zuruecksetzen();
});
await test("SSR ParameterFenster: leerer Hinweis, Variablen mit Ergebnis und Kreisbezug-Fehler", () => {
  assert.equal(render(<Pm.ParameterFenster />), "", "zu");
  Tast.parameterZeigen();
  let h = render(<Pm.ParameterFenster />);
  assert.match(h, /data-testid="parameter-fenster"/);
  assert.match(h, /data-testid="param-leer"/);
  assert.match(h, /data-testid="param-neu-name"/);
  Z.laden({
    szene: {
      objekte: new Map(),
      gruppen: [],
      komponenten: [],
      variablen: [
        { name: "innen", ausdruck: "40" },
        { name: "wand", ausdruck: "2,4" },
        { name: "aussen", ausdruck: "innen + 2 * wand" },
        { name: "x", ausdruck: "y + 1" },
        { name: "y", ausdruck: "x + 1" },
      ],
    },
    auswahl: { objekte: [], teile: [] },
  });
  h = render(<Pm.ParameterFenster />);
  assert.match(h, /data-testid="param-zeile-aussen"/);
  assert.match(h, /= 44,8/);
  assert.match(h, /Kreisbezug/);
  Tast.parameterOffen.value = false;
  Z.laden({ szene: { objekte: new Map(), gruppen: [], komponenten: [], variablen: [] }, auswahl: { objekte: [], teile: [] } });
});
await test("SSR App2: Rahmen hängt drin, Statusleiste zeigt „Raster 1 cm“, Einheit und Fangschritt im Tooltip (druckerfrei)", () => {
  E.einstellen("einheit", "zoll");
  E.einstellen("raster", 2.54);
  const h = render(<App2 />);
  assert.match(h, /role="menubar"/);
  assert.match(h, /title="Einheit Zoll · Fangschritt 0,1 in"/);
  assert.match(h, /data-testid="raster-status">Raster 1 cm</);
  assert.doesNotMatch(h, /drucker-wahl|Druckerwahl/);
  zuruecksetzen();
  // Stil: die Farbwelten setzen ihre Variablen aus stil/farbwelten.ts (themen.css gibt es nicht mehr)
  const css = readFileSync("src/stil/app2.css", "utf8");
  assert.doesNotMatch(css, /themen\.css/);
});

await test("Befehlssuche: nur echte Mausbewegung wählt eine Zeile (ruhender Zeiger beim Öffnen/Tippen nicht)", () => {
  assert.equal(zeigerBewegt(null, { x: 700, y: 400 }), false); // erstes Ereignis nach dem Öffnen: nur merken
  assert.equal(zeigerBewegt({ x: 700, y: 400 }, { x: 700, y: 400 }), false); // Liste rückt unter dem Zeiger
  assert.equal(zeigerBewegt({ x: 700, y: 400 }, { x: 701, y: 400 }), true);
  assert.equal(zeigerBewegt({ x: 700, y: 400 }, { x: 700, y: 399 }), true);
});

// ── Dateien ────────────────────────────────────────────────────────────────────────────────
// Die Brücke dieser Tests ist die echte Sitzungsablage des Hauptprozesses (electron/sitzung.cjs) auf einem Temp-Ordner;
// „Absturz“ heißt: neue Ablage auf demselben Ordner, Oberfläche wie frisch gestartet. Der Kern-Ersatz nennt nur seinen
// Status – die Projekte hier bestehen aus Ebenen (kein Shape, also keine Geometrie-Anfrage). Kommt zuletzt: der
// Kern gilt danach als bereit.
const Sz = await import("../src/szene/szene.ts");
const { dateiAnmelden } = await import("../src/werkzeuge/datei.ts");
const { VERSION } = await import("../src/version.ts");
const { sitzungsAblage } = createRequire(pathToFileURL(`${process.cwd()}/`))("./electron/sitzung.cjs") as {
  sitzungsAblage(o: { ordner: string }): { schreiben(d: Uint8Array, i: string, m?: number): Promise<void>; lesen(): Promise<unknown>; loeschen(m?: number): Promise<void>; entscheiden(k: string, w: string): Promise<unknown> };
};
dateiAnmelden(); // datei.speichern wie in der App
Z.kernSetzen({
  anfrage: async (art: string) => {
    if (art === "status") return { kern: "wasm", version: "Ersatz", handles: 0 };
    throw Object.assign(new Error(`Der Kern-Ersatz kennt „${art}“ nicht`), { code: "nicht_unterstuetzt" });
  },
} as unknown as KernV2);

const fenster = globalThis as { window?: unknown };
const ebene = (id: string, name: string) => ({ id, name, art: "ebene", ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, platzierung: S.EINHEIT, sichtbar: true, gesperrt: false }) as unknown as SzObjekt;
const mitEbenen = (...namen: string[]): Zustand => ({ szene: { ...Sz.leereSzene(), objekte: new Map(namen.map((name, i) => [`e${i + 1}`, ebene(`e${i + 1}`, name)])) }, auswahl: Sz.LEERE_AUSWAHL });
const objektNamen = () => [...Z.zustand.peek().szene.objekte.values()].map((o) => o.name);
// Oberfläche wie frisch gestartet: leere Szene, kein Projekt, nichts ungespeichert, kein Angebot
function frisch() {
  Z.laden(Sz.leererZustand());
  P.projektPfad.value = null;
  P.projektName.value = "Neues Projekt";
  P.gespeicherterZustand.value = Z.zustand.peek();
  P.wiederherstellung.value = null;
  R.meldung.value = null;
}
// Ungespeichertes Projekt `name` mit diesen Ebenen
function arbeiten(name: string, ...ebenen: string[]) {
  Z.laden(mitEbenen(...ebenen));
  P.projektName.value = name;
  P.gespeicherterZustand.value = null;
}
const warte = async (bedingung: () => boolean, was: string) => {
  for (let i = 0; i < 600 && !bedingung(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(bedingung(), `${was}: nicht eingetreten`);
};
// Start (bzw. Neustart nach einem Absturz) auf dem Nutzerordner: neue Ablage wie ein neuer Hauptprozess
function starten(nutzer: string) {
  const ablage = sitzungsAblage({ ordner: nutzer });
  fenster.window = {
    formwerk: {
      sitzungSchreiben: (d: Uint8Array, i: string, m?: number) => ablage.schreiben(Buffer.from(d), i, m),
      sitzungLesen: () => ablage.lesen(),
      sitzungLoeschen: (m?: number) => ablage.loeschen(m),
      sitzungEntscheiden: (k: string, w: string) => ablage.entscheiden(k, w),
    },
  };
  frisch();
  return P.sitzungPruefen();
}
const laufend = (nutzer: string, datei = "projekt.3mf") => join(nutzer, "autosave", datei);
const wartend = (nutzer: string, nr: number) => join(nutzer, "autosave-vorher", String(nr), "projekt.3mf");
// Namen der Objekte in einer Sicherungsdatei
const namenIn = async (datei: string) => [...(await P.projektLesen(new Uint8Array(readFileSync(datei)), { verlauf: false })).objekte.values()].map((o) => o.name);

await test("Dateien: ein Autosave ersetzt die wartende Wiederherstellung nicht, ein zweiter Absturz vor der Entscheidung verliert sie nicht; Verwerfen und Wiederherstellen räumen genau sie weg", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    // Sitzung 1: „Halter“ mit einer Ebene, ungespeichert – Autosave, dann Absturz
    await starten(nutzer);
    assert.equal(P.wiederherstellung.peek(), null, "frischer Nutzerordner");
    arbeiten("Halter", "Ebene Alt");
    assert.equal(await P.autosaveJetzt(), true);
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Alt"]);
    const standA = readFileSync(laufend(nutzer));

    // Sitzung 2: der Stand wird angeboten. Entschieden wird nicht, gearbeitet wird an etwas anderem – der Autosave läuft
    await starten(nutzer);
    const a = P.wiederherstellung.peek()!;
    assert.deepEqual([a.info.name, a.info.objekte, a.info.unvollstaendig, a.kennung, a.weitere], ["Halter", 1, undefined, "1", undefined]);
    arbeiten("Anderes", "Ebene Neu", "Ebene Neu 2");
    assert.equal(await P.autosaveJetzt(), true);
    assert.ok(readFileSync(wartend(nutzer, 1)).equals(standA), "die wartende Wiederherstellung liegt bitgleich da");
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Neu", "Ebene Neu 2"]);
    assert.equal(P.wiederherstellung.peek(), a, "das Angebot steht weiter");
    // gespeichert: der Autosave dieser Sitzung ist überholt und fällt weg – die wartende bleibt
    P.gespeicherterZustand.value = Z.zustand.peek();
    assert.equal(await P.autosaveJetzt(), true);
    assert.equal(existsSync(laufend(nutzer)), false);
    assert.ok(readFileSync(wartend(nutzer, 1)).equals(standA));
    // wieder ungespeichert, Autosave, zweiter Absturz – ohne dass über „Halter“ entschieden wäre
    P.gespeicherterZustand.value = null;
    assert.equal(await P.autosaveJetzt(), true);

    // Sitzung 3: beide warten, die jüngere zuerst
    await starten(nutzer);
    const b = P.wiederherstellung.peek()!;
    assert.deepEqual([b.info.name, b.info.objekte, b.kennung, b.weitere], ["Anderes", 2, "2", 1]);
    assert.ok(readFileSync(wartend(nutzer, 1)).equals(standA), "„Halter“ hat auch den zweiten Absturz überstanden");
    // Verwerfen nimmt genau diese weg, die ältere rückt nach
    P.wiederherstellungVerwerfen();
    await warte(() => P.wiederherstellung.peek()?.kennung === "1", "die nächste wartende wird angeboten");
    assert.equal(existsSync(wartend(nutzer, 2)), false);
    assert.ok(readFileSync(wartend(nutzer, 1)).equals(standA));
    assert.deepEqual([P.wiederherstellung.peek()!.info.name, P.wiederherstellung.peek()!.weitere], ["Halter", undefined]);
    // Wiederherstellen: die Szene ist da und ungespeichert; die Sicherung ist jetzt der Autosave dieser Sitzung
    assert.equal(await P.wiederherstellen(), true);
    assert.deepEqual([objektNamen(), P.projektName.value, P.ungespeichert.value, P.wiederherstellung.peek()], [["Ebene Alt"], "Halter", true, null]);
    assert.match(R.meldung.value!.text, /^Wiederhergestellt: Halter – 1 Objekte \(Stand .+\)\. Noch nicht gespeichert\.$/);
    assert.equal(R.meldung.value!.art, "info");
    assert.equal(existsSync(join(nutzer, "autosave-vorher")), false, "nichts wartet mehr");
    assert.ok(readFileSync(laufend(nutzer)).equals(standA));

    // Absturz gleich nach dem Wiederherstellen: der Stand wird wieder angeboten – und lässt sich endgültig verwerfen
    await starten(nutzer);
    assert.deepEqual([P.wiederherstellung.peek()?.info.name, P.wiederherstellung.peek()?.kennung], ["Halter", "1"]);
    P.wiederherstellungVerwerfen();
    await warte(() => !existsSync(join(nutzer, "autosave-vorher")), "verworfen");
    assert.equal(P.wiederherstellung.peek(), null);
    await starten(nutzer);
    assert.equal(P.wiederherstellung.peek(), null);
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Sicherung ohne brauchbare info.json bleibt und wird angeboten – Name aus dem Dateinamen, Zeit von der Datei, Objekte gezählt, als unvollständig gekennzeichnet", async () => {
  for (const [fall, zerstoeren] of [
    ["fehlt", (n: string) => rmSync(laufend(n, "info.json"))],
    ["kaputt", (n: string) => writeFileSync(laufend(n, "info.json"), "{kap")],
    ["ohne Zeit", (n: string) => writeFileSync(laufend(n, "info.json"), JSON.stringify({ name: "Halter" }))],
  ] as const) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    try {
      await starten(nutzer);
      arbeiten("Halter", "Ebene 1", "Ebene 2");
      assert.equal(await P.autosaveJetzt(), true);
      zerstoeren(nutzer);
      const stand = new Date("2026-11-15T08:30:00.000Z");
      utimesSync(laufend(nutzer), stand, stand);
      await starten(nutzer);
      const w = P.wiederherstellung.peek();
      assert.ok(w, `${fall}: wird angeboten`);
      assert.deepEqual(w.info, { name: "projekt", pfad: null, zeit: "2026-11-15T08:30:00.000Z", objekte: 2, unvollstaendig: true }, fall);
      Tast.startfensterOffen.value = "start";
      const h = render(<St.Startfenster />);
      Tast.startfensterOffen.value = null;
      assert.match(h, /data-testid="start-wiederherstellen"/, fall);
      assert.match(h, /Autosave von „projekt“ · 2 Objekte · Stand /, fall);
      assert.match(h, /data-testid="start-wieder-unvollstaendig"> · unvollständig: die Angaben zur Sicherung fehlen, Name und Stand stammen aus der Datei</, fall);
      // „alles gespeichert“ (leere Szene, nichts zu verlieren) löscht sie nicht
      assert.equal(await P.autosaveJetzt(), true);
      assert.deepEqual(await namenIn(wartend(nutzer, 1)), ["Ebene 1", "Ebene 2"], `${fall}: liegt noch da`);
      // und sie lässt sich wiederherstellen
      assert.equal(await P.wiederherstellen(), true);
      assert.deepEqual(objektNamen(), ["Ebene 1", "Ebene 2"], fall);
    } finally {
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
  // Was die Datei hergibt, wenn sie nicht einmal ein Projekt ist
  assert.deepEqual(P.sitzungInfoAusDatei({ daten: new Uint8Array([1, 2, 3]) }), { name: "Sicherung", pfad: null, zeit: "", objekte: 0, unvollstaendig: true });
  // Mehrere wartende: das Startfenster sagt es
  P.wiederherstellung.value = { info: { name: "Halter", pfad: null, zeit: "2026-10-22T10:00:00.000Z", objekte: 4 }, daten: new Uint8Array(), kennung: "3", weitere: 2 };
  Tast.startfensterOffen.value = "start";
  const h = render(<St.Startfenster />);
  assert.match(h, /data-testid="start-wieder-weitere"> · danach warten 2 weitere Sicherungen</);
  assert.doesNotMatch(h, /start-wieder-unvollstaendig/);
  P.wiederherstellung.value = { info: { name: "Halter", pfad: null, zeit: "2026-10-22T10:00:00.000Z", objekte: 4 }, daten: new Uint8Array(), kennung: "3", weitere: 1 };
  assert.match(render(<St.Startfenster />), /danach wartet 1 weitere Sicherung</);
  P.wiederherstellung.value = null;
  Tast.startfensterOffen.value = null;
});

// Projektdatei von Hand: eine Ebene (Name `objekt`); `mehr` legt dazu, was erst eine neuere Formwerk-Version schreibt –
// ein Feld am Objekt, eins am Projekt und eine eigene Datei im Container
const ZEIT = "2026-11-16T10:00:00.000Z";
function projektDatei(app: string, mehr = false, objekt = "Ebene"): Uint8Array {
  const projekt = {
    manifest: { format: "formwerk-projekt", version: 3, app, kern: "wasm Ersatz", erstellt: ZEIT, geaendert: ZEIT },
    einheit: "mm",
    objekte: [{ ...ebene("e1", objekt), ...(mehr && { glanz: 0.5 }) }],
    gruppen: [],
    komponenten: [],
    variablen: [],
    ...(mehr && { beleuchtung: { art: "studio" } }),
  };
  return zipSync({ "Metadata/formwerk.json": strToU8(JSON.stringify(projekt)), ...(mehr && { "Formwerk/extras.json": strToU8("{}") }) });
}

await test("Dateien: Projekt aus einer neueren Formwerk-Version – Warnung beim Öffnen, Rückfrage vor dem ersten Überschreiben (Speichern unter als sicherer Weg); ein Projekt dieser Version löst nichts aus", async () => {
  assert.match(VERSION, /^\d+\.\d+/, "der Test rechnet mit der Paketversion (vite define)");
  const hinweis = `Dieses Projekt stammt aus Formwerk 99.0, neuer als Formwerk ${VERSION}: 3 Angaben darin kennt diese Version nicht (objekte[0].glanz, beleuchtung, Formwerk/extras.json). Beim Speichern über die Datei gingen sie verloren. „Speichern unter …“ lässt das Original unverändert.`;
  const geschrieben: (string | null)[] = [];
  fenster.window = { formwerk: { speichern: async (_vorschlag: string, _daten: Uint8Array, pfad: string | null) => (geschrieben.push(pfad), pfad ?? "/p/kopie.3mf") } };
  const oeffnen = (name: string, daten: Uint8Array) => P.projektOeffnenAus({ name, pfad: `/p/${name}`, daten }, { text: (n) => `${name} geöffnet – ${n} Objekte` });
  // Speichern starten und die Rückfrage beantworten
  const speichernMit = async (wahl: "unter" | "ueberschreiben" | "abbrechen") => {
    const lauf = R.starten("datei.speichern");
    await warte(() => P.ueberschreibenFrage.value !== null, "Rückfrage vor dem Überschreiben");
    assert.equal(Tast.rahmenModal(), true, "die Rückfrage ist modal");
    P.ueberschreibenFrage.value!.antworten(wahl);
    assert.equal((await lauf).status, "fertig");
    assert.equal(P.ueberschreibenFrage.value, null);
  };
  try {
    frisch();
    // Öffnen: die Szene lädt (nichts wird abgelehnt), die Meldung ist eine Warnung und nennt, was verloren ginge
    assert.equal(await oeffnen("neu.3mf", projektDatei("Formwerk 99.0", true)), 1);
    assert.deepEqual(R.meldung.value, { text: `neu.3mf geöffnet – 1 Objekte · ${hinweis}`, art: "warnung" });
    assert.deepEqual(P.neuereVersion.value, { text: hinweis });
    assert.equal(P.ungespeichert.value, false, "geöffnet heißt nicht geändert");
    // Speichern (Strg+S): erst die Rückfrage – als Dialog mit dem Hinweis und den drei Wegen
    const lauf = R.starten("datei.speichern");
    await warte(() => P.ueberschreibenFrage.value !== null, "Rückfrage vor dem Überschreiben");
    const h = render(<St.NachfrageFenster />);
    assert.match(h, /data-testid="ueberschreiben-frage"/);
    assert.match(h, /„neu“ überschreiben\?/);
    assert.ok(h.includes("objekte[0].glanz, beleuchtung, Formwerk/extras.json"), h);
    for (const id of ["ueberschreiben-abbrechen", "ueberschreiben-trotzdem", "ueberschreiben-unter"]) assert.match(h, new RegExp(`data-testid="${id}"`), id);
    assert.match(h, /class="primaer"[^>]*data-testid="ueberschreiben-unter"/, "der sichere Weg ist der vorgeschlagene");
    // Abbrechen: nichts geschrieben, der Hinweis gilt weiter
    P.ueberschreibenFrage.value!.antworten("abbrechen");
    assert.equal((await lauf).status, "fertig");
    assert.deepEqual([geschrieben, P.neuereVersion.value, P.projektPfad.value], [[], { text: hinweis }, "/p/neu.3mf"]);
    assert.equal(render(<St.NachfrageFenster />), "");
    // Speichern unter: neue Datei, das Original bleibt; danach stammt das Projekt von dieser Version – keine Frage mehr
    await speichernMit("unter");
    assert.deepEqual([geschrieben, P.projektPfad.value, P.neuereVersion.value], [[null], "/p/kopie.3mf", null]);
    assert.deepEqual(R.meldung.value, { text: "Gespeichert: /p/kopie.3mf", art: "info" });
    assert.equal((await R.starten("datei.speichern")).status, "fertig");
    assert.deepEqual(geschrieben, [null, "/p/kopie.3mf"]);
    // Trotzdem überschreiben: gefragt wird nur beim ersten Mal
    await oeffnen("neu.3mf", projektDatei("Formwerk 99.0", true));
    await speichernMit("ueberschreiben");
    assert.deepEqual([geschrieben.at(-1), P.neuereVersion.value], ["/p/neu.3mf", null]);
    assert.equal((await R.starten("datei.speichern")).status, "fertig");
    assert.deepEqual(geschrieben.slice(-2), ["/p/neu.3mf", "/p/neu.3mf"]);
    // „Speichern unter“ von Hand fragt nicht (es überschreibt nichts)
    await oeffnen("neu.3mf", projektDatei("Formwerk 99.0", true));
    assert.equal((await R.starten("datei.speichernUnter")).status, "fertig");
    assert.deepEqual([geschrieben.at(-1), P.neuereVersion.value], [null, null]);
    // Neuere Version ohne erkennbar Unbekanntes: Hinweis und Rückfrage genauso
    await oeffnen("nur-neuer.3mf", projektDatei("Formwerk 99.0"));
    const nurNeuer = `Dieses Projekt stammt aus Formwerk 99.0, neuer als Formwerk ${VERSION}. Beim Speichern über die Datei kann verloren gehen, was diese Version noch nicht kennt. „Speichern unter …“ lässt das Original unverändert.`;
    assert.deepEqual(R.meldung.value, { text: `nur-neuer.3mf geöffnet – 1 Objekte · ${nurNeuer}`, art: "warnung" });
    await speichernMit("abbrechen");
    // Ein anderes Projekt öffnen oder „Neu“ nimmt den Hinweis weg
    frisch();
    assert.equal(P.neuereVersion.value, null);
    // Projekt dieser Version (und einer älteren): keine Warnung, keine Rückfrage
    for (const app of [`Formwerk ${VERSION}`, "Formwerk 0.9.1"]) {
      const vorher = geschrieben.length;
      await oeffnen("alt.3mf", projektDatei(app));
      assert.deepEqual([R.meldung.value, P.neuereVersion.value], [{ text: "alt.3mf geöffnet – 1 Objekte", art: "info" }, null], app);
      assert.equal((await R.starten("datei.speichern")).status, "fertig");
      assert.deepEqual([geschrieben.length, geschrieben.at(-1), P.ueberschreibenFrage.value], [vorher + 1, "/p/alt.3mf", null], app);
    }
  } finally {
    delete fenster.window;
    frisch();
  }
});

await test("Dateien: der Hinweis „neuere Version“ übersteht Autosave, Absturz und Wiederherstellen – die Rückfrage kommt danach trotzdem", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await starten(nutzer);
    await P.projektOeffnenAus({ name: "neu.3mf", pfad: "/p/neu.3mf", daten: projektDatei("Formwerk 99.0", true) });
    const hinweis = P.neuereVersion.value!.text;
    Z.uebernehmen("Umbenennen", mitEbenen("Ebene geändert")); // bearbeitet: der Hinweis bleibt (kein neues Projekt)
    assert.deepEqual(P.neuereVersion.value, { text: hinweis });
    assert.equal(await P.autosaveJetzt(), true);
    // Absturz, Neustart, Wiederherstellen
    await starten(nutzer);
    assert.equal(P.neuereVersion.value, null);
    assert.equal(P.wiederherstellung.peek()?.info.neuer, hinweis);
    assert.equal(await P.wiederherstellen(), true);
    assert.deepEqual([objektNamen(), P.projektPfad.value, P.neuereVersion.value], [["Ebene geändert"], "/p/neu.3mf", { text: hinweis }]);
    assert.equal(R.meldung.value?.art, "warnung");
    assert.ok(R.meldung.value?.text.endsWith(` · ${hinweis}`), R.meldung.value?.text);
    const lauf = R.starten("datei.speichern");
    await warte(() => P.ueberschreibenFrage.value !== null, "Rückfrage nach dem Wiederherstellen");
    P.ueberschreibenFrage.value!.antworten("abbrechen");
    await lauf;
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: eine Sicherung von Montag wiederherstellen, nachdem die Projektdatei am Dienstag neuer gespeichert wurde – das Angebot sagt es, und das erste Strg+S fragt, statt den neueren Stand still zu ersetzen", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const datei = join(nutzer, "halter.3mf");
  try {
    // Montag: halter.3mf geöffnet, ungespeichert weitergearbeitet, Autosave, Absturz
    writeFileSync(datei, projektDatei(`Formwerk ${VERSION}`, false, "Ebene Montag gespeichert"));
    await starten(nutzer);
    await P.projektOeffnenAus({ name: "halter.3mf", pfad: datei, daten: new Uint8Array(readFileSync(datei)) });
    Z.uebernehmen("Umbenennen", mitEbenen("Ebene Montag ungespeichert"));
    assert.equal(await P.autosaveJetzt(), true);
    // Dienstag: die Datei wird (in einer Sitzung, in der das Angebot stehen blieb) neuer gespeichert
    writeFileSync(datei, projektDatei(`Formwerk ${VERSION}`, false, "Ebene Dienstag"));
    const dienstag = new Date(Math.ceil(Date.now() / 1000) * 1000 + 60_000);
    utimesSync(datei, dienstag, dienstag);
    await starten(nutzer);
    const w = P.wiederherstellung.peek()!;
    assert.equal(w.dateiNeuer, dienstag.toISOString(), "die Sitzungsablage nennt die Änderungszeit der Datei");
    Tast.startfensterOffen.value = "start";
    const h = render(<St.Startfenster />);
    Tast.startfensterOffen.value = null;
    assert.match(h, /data-testid="start-wieder-datei-neuer"> · die Datei „halter\.3mf“ wurde danach noch einmal gespeichert \(/);
    // Wiederherstellen: der Stand von Montag ist da, die Meldung warnt
    const geschrieben: (string | null)[] = [];
    (fenster.window as { formwerk: Record<string, unknown> }).formwerk.speichern = async (_v: string, _d: Uint8Array, pfad: string | null) => (geschrieben.push(pfad), pfad);
    assert.equal(await P.wiederherstellen(), true);
    assert.deepEqual([objektNamen(), P.projektPfad.value], [["Ebene Montag ungespeichert"], datei]);
    assert.equal(R.meldung.value?.art, "warnung");
    assert.match(R.meldung.value?.text ?? "", /„halter\.3mf“ wurde nach dieser Sicherung noch einmal gespeichert/);
    // Strg+S fragt; Abbrechen schreibt nichts
    const lauf = R.starten("datei.speichern");
    await warte(() => P.ueberschreibenFrage.value !== null, "Rückfrage vor dem Überschreiben der neueren Datei");
    assert.match(P.ueberschreibenFrage.value!.text, /„halter\.3mf“ wurde nach dieser Sicherung noch einmal gespeichert/);
    P.ueberschreibenFrage.value!.antworten("abbrechen");
    await lauf;
    assert.deepEqual(geschrieben, []);
    // ausdrücklich überschreiben: geschrieben, danach fragt es nicht mehr
    const lauf2 = R.starten("datei.speichern");
    await warte(() => P.ueberschreibenFrage.value !== null, "Rückfrage");
    P.ueberschreibenFrage.value!.antworten("ueberschreiben");
    assert.equal((await lauf2).status, "fertig");
    assert.equal((await R.starten("datei.speichern")).status, "fertig");
    assert.deepEqual([geschrieben, P.ueberschreibenFrage.value], [[datei, datei], null]);
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Schreibfehler beim Speichern – klare Meldung ohne Brücken-Vorspann, das Projekt bleibt ungespeichert, „Beenden“ geht nicht weiter; Sicherungskopie nicht angelegt → gespeichert mit Warnung, „Beenden“ hält einmal an", async () => {
  const VOLL = "„halter.3mf“ wurde nicht gespeichert: kein Platz mehr auf dem Datenträger (ENOSPC). Die bisherige Datei ist unverändert.";
  const KOPIE = "Sicherungskopie „halter (Sicherung 1).3mf“ ließ sich nicht anlegen: kein Platz mehr auf dem Datenträger (ENOSPC)";
  const beenden = async (wahl: "speichern" | "verwerfen" | "abbrechen") => {
    const p = P.ungespeichertKlaeren("Beenden");
    P.nachfrage.value!.antworten(wahl);
    return p;
  };
  try {
    // So meldet Electron einen Fehler des Hauptprozesses (main.cjs „speichern“, atomar.cjs schreibMeldung)
    fenster.window = { formwerk: { speichern: async () => Promise.reject(new Error(`Error invoking remote method 'speichern': Error: ${VOLL}`)) } };
    frisch();
    arbeiten("halter", "Ebene");
    P.projektPfad.value = "/p/halter.3mf";
    const r = await R.starten("datei.speichern");
    assert.deepEqual([r.status, R.meldung.value], ["fehler", { text: VOLL, art: "fehler" }]);
    assert.deepEqual([P.ungespeichert.value, P.gespeicherterZustand.value, P.projektPfad.value], [true, null, "/p/halter.3mf"], "nichts gilt als gespeichert");
    assert.equal(await beenden("speichern"), false, "Speichern gescheitert: das Fenster bleibt offen");
    assert.deepEqual(R.meldung.value, { text: VOLL, art: "fehler" });
    // Gespeichert, aber die Sicherungskopie der bisherigen Datei fehlt: Warnung hinter „Gespeichert: …“
    fenster.window = { formwerk: { speichern: async () => "/p/halter.3mf", speichernMitSicherung: async (_v: string, _d: Uint8Array, pfad: string | null) => ({ pfad: pfad ?? "/p/halter.3mf", warnung: KOPIE }) } };
    assert.equal((await R.starten("datei.speichern")).status, "fertig");
    assert.deepEqual(R.meldung.value, { text: `Gespeichert: /p/halter.3mf · ${KOPIE}`, art: "warnung" });
    assert.equal(P.ungespeichert.value, false, "gespeichert ist der Stand trotzdem");
    // Über „Beenden“ gespeichert: einmal anhalten, damit die Warnung zu lesen ist – beim zweiten Mal weiter
    Z.uebernehmen("Umbenennen", mitEbenen("Ebene 2"));
    assert.equal(await beenden("speichern"), false);
    assert.deepEqual(R.meldung.value, { text: `Gespeichert: /p/halter.3mf · ${KOPIE} – „Beenden“ angehalten, noch einmal wählen macht weiter`, art: "warnung" });
    assert.equal(await P.ungespeichertKlaeren("Beenden"), true);
    // Ohne Warnung des Hauptprozesses (Pfad statt { pfad, warnung }): schlichte Info
    fenster.window = { formwerk: { speichern: async () => "/p/halter.3mf", speichernMitSicherung: async () => "/p/halter.3mf" } };
    Z.uebernehmen("Umbenennen", mitEbenen("Ebene 3"));
    assert.equal(await beenden("speichern"), true);
    assert.deepEqual(R.meldung.value, { text: "Gespeichert: /p/halter.3mf", art: "info" });
  } finally {
    delete fenster.window;
    frisch();
  }
});

await test("Dateien: bricht der Nutzer ab – den Speichern-Dialog, die Rückfrage vor dem Überschreiben oder die Nachfrage „Änderungen speichern?“ –, sagt Formwerk es in einem Satz: nichts gespeichert bzw. abgebrochen, das Teil ist noch da; wer nicht selbst abbricht (eine neue Nachfrage löst die alte ab) oder verwirft, hört nichts davon", async () => {
  const NICHTS = { text: "Nichts gespeichert – dein Teil ist noch da.", art: "info" };
  const ABGEBROCHEN = { text: "Abgebrochen – dein Teil ist noch da.", art: "info" };
  try {
    fenster.window = { formwerk: { speichern: async () => null } }; // der Dialog wird geschlossen: kein Pfad
    frisch();
    arbeiten("halter", "Ebene");
    for (const id of ["datei.speichern", "datei.speichernUnter"]) {
      assert.equal((await R.starten(id)).status, "fertig", id);
      assert.deepEqual(R.meldung.value, NICHTS, id);
      assert.deepEqual([P.ungespeichert.value, P.projektPfad.value], [true, null], `${id}: nichts gilt als gespeichert`);
      R.meldung.value = null;
    }
    // Nachfrage „Speichern“, dann den Dialog schließen: der Stand bleibt ungespeichert, die Nachfrage meldet nicht noch einmal
    let w = P.ungespeichertKlaeren("Öffnen");
    P.nachfrage.value!.antworten("speichern");
    assert.equal(await w, false);
    assert.deepEqual(R.meldung.value, NICHTS);
    // Nachfrage „Abbrechen“
    R.meldung.value = null;
    w = P.ungespeichertKlaeren("Öffnen");
    P.nachfrage.value!.antworten("abbrechen");
    assert.equal(await w, false);
    assert.deepEqual(R.meldung.value, ABGEBROCHEN);
    // „Nicht speichern“ ist kein Abbruch: nichts zu melden
    R.meldung.value = null;
    w = P.ungespeichertKlaeren("Öffnen");
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await w, true);
    assert.equal(R.meldung.value, null);
    // Eine zweite Nachfrage löst die erste ab: das Abbrechen der ersten ist keine Wahl des Nutzers
    const erste = P.ungespeichertKlaeren("Öffnen");
    const zweite = P.ungespeichertKlaeren("Neues Projekt");
    assert.equal(await erste, false);
    assert.equal(R.meldung.value, null, "keine Meldung, solange die zweite Nachfrage offen ist");
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await zweite, true);
    // Rückfrage vor dem Überschreiben (Projekt aus einer neueren Version): Abbrechen schreibt nichts und sagt es
    P.projektPfad.value = "/p/halter.3mf";
    P.neuereVersion.value = { text: "Neuer als diese Version." };
    const lauf = R.starten("datei.speichern");
    await warte(() => P.ueberschreibenFrage.value !== null, "Rückfrage vor dem Überschreiben");
    P.ueberschreibenFrage.value!.antworten("abbrechen");
    assert.equal((await lauf).status, "fertig");
    assert.deepEqual(R.meldung.value, NICHTS);
    // Gegenprobe: ein Dialog mit Pfad speichert und sagt es wie bisher
    P.neuereVersion.value = null;
    fenster.window = { formwerk: { speichern: async () => "/p/halter.3mf" } };
    assert.equal((await R.starten("datei.speichern")).status, "fertig");
    assert.deepEqual(R.meldung.value, { text: "Gespeichert: /p/halter.3mf", art: "info" });
  } finally {
    P.neuereVersion.value = null;
    delete fenster.window;
    frisch();
  }
});

// ── Dateien: Wettläufe und Fehler um Autosave, Wiederherstellen und Speichern per Fern ─────────────────────────────
// Die Fern-Methoden der Oberfläche (fern/methoden-szene.ts) laufen hier über den Verteiler wie vom Kleber
// (electron/fernsteuerung.cjs); die Gegenseite – Sperren und Schreiben im Hauptprozess – prüft scripts/fern-server-test.mjs.
const { methodenSzeneAnmelden } = await import("../src/fern/methoden-szene.ts");
const { ausfuehren } = await import("../src/fern/verteiler.ts");
methodenSzeneAnmelden();
const fern = (methode: string, params: unknown) => ausfuehren(methode, params, { methode, signal: new AbortController().signal, client: { id: 1, name: "test", cwd: null }, zeitlimitMs: 0 }) as Promise<Record<string, unknown>>;
const bruecke = () => (fenster.window as { formwerk: Record<string, unknown> }).formwerk;
const keineRechte = async () => Promise.reject(new Error("Error invoking remote method 'sitzung-entscheiden': Error: keine Schreibrechte für den Ordner oder die Datei (EACCES)"));

await test("Dateien: ein Autosave, der noch schreibt (Vorschaubild dauert), während eine andere Sicherung wiederhergestellt wird, ersetzt sie danach nicht – sie bleibt der Autosave dieser Sitzung", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const bild = P.vorschaubildQuelle.holen;
  try {
    // Sitzung 1: „Alt“, Autosave, Absturz
    await starten(nutzer);
    arbeiten("Alt", "Ebene Alt");
    assert.equal(await P.autosaveJetzt(), true);
    // Sitzung 2: „Alt“ wird angeboten; gearbeitet wird an „Neu“ – dessen Autosave hängt am Vorschaubild
    await starten(nutzer);
    arbeiten("Neu", "Ebene Neu");
    let bildFertig: (() => void) | null = null;
    P.vorschaubildQuelle.holen = () => new Promise((ok) => (bildFertig = () => ok(null)));
    const autosave = P.autosaveJetzt();
    await warte(() => bildFertig !== null, "der Autosave wartet aufs Vorschaubild");
    P.vorschaubildQuelle.holen = bild;
    // Währenddessen „Alt“ wiederherstellen („Neu“ wird verworfen): die Sicherung ist jetzt der Autosave dieser Sitzung
    const wieder = P.wiederherstellen();
    await warte(() => P.nachfrage.value !== null, "Ungespeichert-Nachfrage");
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await wieder, true);
    assert.deepEqual([objektNamen(), await namenIn(laufend(nutzer))], [["Ebene Alt"], ["Ebene Alt"]]);
    // Erst jetzt kommt das Bild: der verspätete Autosave von „Neu“ schreibt nicht – ohne Fehlermeldung
    R.meldung.value = null;
    bildFertig!();
    assert.equal(await autosave, false);
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Alt"], "nicht vom verspäteten Autosave ersetzt");
    assert.equal(R.meldung.value, null);
    // Absturz: angeboten wird „Alt“, nicht „Neu“
    await starten(nutzer);
    assert.equal(P.wiederherstellung.peek()?.info.name, "Alt");
  } finally {
    P.vorschaubildQuelle.holen = bild;
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: bestätigt übernommene Sicherung ist der Autosave dieser Sitzung – „Letzte Sicherung öffnen“ findet sie, solange das Projekt dasselbe ist; ohne Bestätigung gilt sie nicht als Autosave", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await starten(nutzer);
    arbeiten("Halter", "Ebene Halter");
    assert.equal(await P.autosaveJetzt(), true);
    // Absturz, Neustart: wiederherstellen (echte Kennung, bestätigt) – danach kein eigener Autosave
    await starten(nutzer);
    const w = P.wiederherstellung.peek()!;
    assert.equal(w.kennung, "1");
    assert.equal(await P.wiederherstellen(), true);
    assert.equal(P.wiederherstellung.peek(), null);
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Halter" }, "die übernommene Sicherung ist das Rettungsziel");
    assert.equal(P.autosaveStand.peek()?.daten, w.daten);
    // ein anderes Projekt geladen: der Stand gehört nicht dazu
    Z.laden(mitEbenen("Andere Ebene"));
    assert.equal(B.sicherungsZiel(), null);

    // nicht bestätigt (keine Rechte): das Angebot bleibt das Ziel, übernommen als Autosave ist nichts
    await starten(nutzer);
    arbeiten("Halter", "Ebene Halter");
    assert.equal(await P.autosaveJetzt(), true);
    await starten(nutzer);
    const v = P.wiederherstellung.peek()!;
    const echt = bruecke().sitzungEntscheiden;
    bruecke().sitzungEntscheiden = keineRechte;
    assert.equal(await P.wiederherstellen(), true);
    assert.notEqual(P.autosaveStand.peek()?.daten, v.daten, "unbestätigt wird die Sicherung nicht als Autosave gemerkt");
    assert.equal(P.wiederherstellung.peek(), v, "das Angebot bleibt");
    // Rettungsziel ist der gleich danach geschriebene Autosave des geladenen Stands – er ist der neueste
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Halter" });
    bruecke().sitzungEntscheiden = echt;
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Angebot von gestern stehen gelassen, heute am selben Projekt weitergearbeitet (Autosave) – „Letzte Sicherung öffnen“ nimmt den Stand von heute; wer doch die Sicherung von gestern wiederherstellt, verliert den von heute nicht: er wartet danach als Wiederherstellung und das Angebot sagt, woher er kommt", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    // Sitzung 1: „Halter“, Autosave, Absturz
    await starten(nutzer);
    arbeiten("Halter", "Ebene Gestern");
    assert.equal(await P.autosaveJetzt(), true);
    // Sitzung 2: das Angebot bleibt stehen, am selben Projekt wird weitergearbeitet – der Autosave von heute läuft
    await starten(nutzer);
    const gestern = P.wiederherstellung.peek()!;
    arbeiten("Halter", "Ebene Heute 1", "Ebene Heute 2");
    assert.equal(await P.autosaveJetzt(), true);
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Halter" }, "der Autosave von heute ist neuer als die wartende Sicherung");
    // Doch die Sicherung von gestern wiederherstellen, die Arbeit von heute dabei „verwerfen“
    const wieder = P.wiederherstellen();
    await warte(() => P.nachfrage.value !== null, "Ungespeichert-Nachfrage");
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await wieder, true);
    assert.deepEqual([objektNamen(), await namenIn(laufend(nutzer))], [["Ebene Gestern"], ["Ebene Gestern"]]);
    // Der Stand von heute liegt noch da – als Wiederherstellung, angeboten mit seinem Stand
    const heute = P.wiederherstellung.peek();
    assert.notEqual(heute, gestern);
    assert.deepEqual([heute?.info.name, heute?.info.objekte, heute?.kennung, heute?.beiseite], ["Halter", 2, "2", true]);
    assert.deepEqual(await namenIn(wartend(nutzer, 2)), ["Ebene Heute 1", "Ebene Heute 2"]);
    Tast.startfensterOffen.value = "start";
    const h = render(<St.Startfenster />);
    Tast.startfensterOffen.value = null;
    assert.match(h, /Beim Wiederherstellen beiseitegelegt:<\/b> der vorige Stand von „Halter“ · 2 Objekte · Stand /);
    assert.doesNotMatch(h, /endete nicht sauber/);
    // und er lässt sich zurückholen – der Stand von gestern wartet dann seinerseits
    const zurueck = P.wiederherstellen();
    await warte(() => P.nachfrage.value !== null, "Ungespeichert-Nachfrage");
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await zurueck, true);
    assert.deepEqual([objektNamen(), P.wiederherstellung.peek()?.info.objekte], [["Ebene Heute 1", "Ebene Heute 2"], 1]);
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: scheitert die Entscheidung im Hauptprozess (keine Rechte), bleibt das Angebot und die Meldung sagt es; Wiederherstellen bringt den Stand trotzdem; der nächste Versuch gelingt", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await starten(nutzer);
    arbeiten("Halter", "Ebene Halter");
    assert.equal(await P.autosaveJetzt(), true);
    await starten(nutzer);
    const w = P.wiederherstellung.peek()!;
    const echt = bruecke().sitzungEntscheiden;
    bruecke().sitzungEntscheiden = keineRechte;
    assert.equal(await P.wiederherstellungVerwerfen(), false);
    assert.equal(P.wiederherstellung.peek(), w, "das Angebot bleibt");
    assert.deepEqual(R.meldung.value, { text: "Die Sicherung „Halter“ ließ sich nicht verwerfen: keine Schreibrechte für den Ordner oder die Datei (EACCES) – sie bleibt und wird weiter angeboten", art: "fehler" });
    assert.ok(existsSync(wartend(nutzer, 1)));
    // Wiederherstellen: der Stand ist da; die Sicherung wartet weiter, das sagt die Meldung
    assert.equal(await P.wiederherstellen(), true);
    assert.deepEqual([objektNamen(), P.wiederherstellung.peek()], [["Ebene Halter"], w]);
    assert.deepEqual(R.meldung.value, { text: "Die Sicherung „Halter“ ließ sich nicht übernehmen: keine Schreibrechte für den Ordner oder die Datei (EACCES) – sie bleibt und wird weiter angeboten", art: "fehler" });
    assert.ok(existsSync(wartend(nutzer, 1)));
    // es geht wieder
    bruecke().sitzungEntscheiden = echt;
    assert.equal(await P.wiederherstellungVerwerfen(), true);
    assert.deepEqual([P.wiederherstellung.peek(), existsSync(join(nutzer, "autosave-vorher"))], [null, false]);
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: projekt.wiederherstellen per Fern wartet die Entscheidung ab – nach verwerfen:true ist die nächste wartende schon angeboten; scheitert die Entscheidung, kommt sie als Fehler zurück und das Angebot bleibt", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    // zwei Abstürze vor jeder Entscheidung: „Halter“ wartet als 1, „Anderes“ als 2
    await starten(nutzer);
    arbeiten("Halter", "Ebene Halter");
    assert.equal(await P.autosaveJetzt(), true);
    await starten(nutzer);
    arbeiten("Anderes", "Ebene Anderes");
    assert.equal(await P.autosaveJetzt(), true);
    await starten(nutzer);
    assert.deepEqual([P.wiederherstellung.peek()?.info.name, P.wiederherstellung.peek()?.weitere], ["Anderes", 1]);
    const v = await fern("projekt.wiederherstellen", { verwerfen: true });
    assert.equal(v.verworfen, true);
    assert.equal(P.wiederherstellung.peek()?.info.name, "Halter", "gleich nach der Antwort ist die nächste angeboten");
    const r = await fern("projekt.wiederherstellen", {});
    assert.deepEqual([r.wiederhergestellt, objektNamen(), P.wiederherstellung.peek()], [true, ["Ebene Halter"], null]);
    assert.deepEqual([await namenIn(laufend(nutzer)), existsSync(join(nutzer, "autosave-vorher"))], [["Ebene Halter"], false]);
    // Absturz gleich danach: „Halter“ wartet wieder. Der Hauptprozess kann gerade nicht entscheiden
    await starten(nutzer);
    bruecke().sitzungEntscheiden = keineRechte;
    await assert.rejects(() => fern("projekt.wiederherstellen", { verwerfen: true }), (e: { kuerzel?: string; message?: string }) => e.kuerzel === "befehl_fehler" && /^Die Sicherung „Halter“ ließ sich nicht verwerfen: keine Schreibrechte/.test(e.message ?? ""));
    assert.equal(P.wiederherstellung.peek()?.info.name, "Halter");
    const f = await fern("projekt.wiederherstellen", {}).then(() => null, (e: { kuerzel?: string; message?: string; daten?: { wiederhergestellt?: boolean } }) => e);
    assert.deepEqual([f?.kuerzel, f?.daten?.wiederhergestellt, objektNamen(), P.wiederherstellung.peek()?.info.name], ["befehl_fehler", true, ["Ebene Halter"], "Halter"]);
    assert.match(f?.message ?? "", /^Wiederhergestellt \(noch nicht gespeichert\), aber: Die Sicherung „Halter“ ließ sich nicht übernehmen/);
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Speichern per Fern – der Hinweis „neuere Version“ geht an den Hauptprozess; kommt die Bestätigung erst, nachdem ein anderes Projekt geöffnet wurde, behält dieses Pfad, Name und Hinweis (und Strg+S fragt weiter)", async () => {
  const geschrieben: (string | null)[] = [];
  fenster.window = { formwerk: { speichern: async (_v: string, _d: Uint8Array, pfad: string | null) => (geschrieben.push(pfad), pfad) } };
  try {
    frisch();
    await P.projektOeffnenAus({ name: "a.3mf", pfad: "/p/a.3mf", daten: projektDatei("Formwerk 99.0", true) });
    const hinweisA = P.neuereVersion.value!.text;
    const d = await fern("_intern.projektDaten", { params: {} });
    assert.deepEqual([d.neuer, d.pfad, d.name], [hinweisA, "/p/a.3mf", "a"], "projektDaten nennt den Hinweis (fernsteuerung.cjs sperrt damit das Überschreiben)");
    // Während der Hauptprozess schreibt, öffnet der Nutzer B (auch aus einer neueren Version)
    await P.projektOeffnenAus({ name: "b.3mf", pfad: "/p/b.3mf", daten: projektDatei("Formwerk 98.0", true) });
    const hinweisB = P.neuereVersion.value;
    assert.notEqual(hinweisB?.text, hinweisA);
    await fern("_intern.projektGespeichert", { pfad: "/p/a.3mf", marke: d.marke });
    assert.deepEqual([P.projektPfad.value, P.projektName.value, P.neuereVersion.value, P.ungespeichert.value], ["/p/b.3mf", "b", hinweisB, false]);
    // Strg+S auf B fragt weiter, statt a.3mf (oder b.3mf) ohne Rückfrage zu ersetzen
    const lauf = R.starten("datei.speichern");
    await warte(() => P.ueberschreibenFrage.value !== null, "Rückfrage für B");
    P.ueberschreibenFrage.value!.antworten("abbrechen");
    await lauf;
    assert.deepEqual(geschrieben, []);
    // Ohne Wechsel gilt die Bestätigung: Pfad und Name der neuen Datei, die Datei stammt jetzt von dieser Version
    const d2 = await fern("_intern.projektDaten", { params: {} });
    await fern("_intern.projektGespeichert", { pfad: "/p/b-kopie.3mf", marke: d2.marke });
    assert.deepEqual([P.projektPfad.value, P.projektName.value, P.neuereVersion.value, P.ungespeichert.value], ["/p/b-kopie.3mf", "b-kopie", null, false]);
  } finally {
    delete fenster.window;
    frisch();
  }
});

// ── Dateien: Entscheidungen über dieselbe Sicherung nacheinander (Startfenster und Fern), Aufräumen danach ──────────
// Ein Tor hält etwas zurück, bis der Test es öffnet
function tor() {
  let auf = () => {};
  const zu = new Promise<void>((ok) => (auf = ok));
  return { zu, auf: () => auf() };
}
// Wie starten, aber wie die App: was start.tsx tut (sitzungStarten – Sitzungsprüfung, danach „ungespeichert“ an den
// Hauptprozess und das Aufräumen, sobald alles gespeichert ist) und der Rahmen von App2 (rahmenStarten – Autosave-Takt,
// Nachfrage beim Schließen). Liefert stop (beides), rahmenStop (nur App2: sie hängt aus), das Schließen-Anfragen des
// Hauptprozesses, wie oft das Schließen bestätigt wurde, was zuletzt als „ungespeichert“ gemeldet wurde und wie oft
// das Fenster direkt geschlossen werden sollte (plattform.fenster("zu"))
async function startenMitRahmen(nutzer: string) {
  const ablage = sitzungsAblage({ ordner: nutzer });
  let schliessen: (() => void) | null = null;
  let bestaetigt = 0;
  const gemeldet: boolean[] = [];
  const zu: string[] = [];
  fenster.window = {
    addEventListener() {},
    removeEventListener() {},
    formwerk: {
      sitzungSchreiben: (d: Uint8Array, i: string, m?: number) => ablage.schreiben(Buffer.from(d), i, m),
      sitzungLesen: () => ablage.lesen(),
      sitzungLoeschen: (m?: number) => ablage.loeschen(m),
      sitzungEntscheiden: (k: string, w: string) => ablage.entscheiden(k, w),
      beiSchliessenAnfrage: (f: () => void) => void (schliessen = f),
      schliessenBestaetigt: () => void bestaetigt++,
      ungespeichertMelden: (ja: boolean) => void gemeldet.push(ja),
      fenster: (a: string) => void zu.push(a),
    },
  };
  frisch();
  const sitzung = P.sitzungStarten();
  const rahmen = P.rahmenStarten();
  await warte(() => schliessen !== null, "Rahmen eingerichtet");
  return { stop: () => (rahmen(), sitzung()), rahmenStop: rahmen, schliessen: () => schliessen!(), bestaetigt: () => bestaetigt, gemeldet: () => gemeldet.at(-1), zu };
}
// Die Antwort des Hauptprozesses auf eine Entscheidung bleibt hinter dem Tor – entschieden ist dort schon
function entscheidenHinterTor(t: { zu: Promise<void> }) {
  const echt = bruecke().sitzungEntscheiden as (k: string, w: string) => Promise<unknown>;
  bruecke().sitzungEntscheiden = async (k: string, w: string) => {
    const s = await echt(k, w);
    await t.zu;
    return s;
  };
}
// Sitzung mit „Halter“ (Autosave), Absturz, Neustart: „Halter“ wird angeboten
async function halterAngeboten(nutzer: string) {
  await starten(nutzer);
  arbeiten("Halter", "Ebene Halter");
  assert.equal(await P.autosaveJetzt(), true);
  await starten(nutzer);
  assert.equal(P.wiederherstellung.peek()?.info.name, "Halter");
}
// Ausgang eines Aufrufs: gelungen (nicht false) oder der Fehlertext – wiederherstellungVerwerfen meldet ein Scheitern
// mit false und der Meldung
const ausgang = (p: Promise<unknown>): Promise<string> =>
  p.then(
    (x) => (x === false ? `nein: ${R.meldung.peek()?.text ?? ""}` : "gelungen"),
    (e: unknown) => `fehler: ${e instanceof Error ? e.message : String(e)}`,
  );

await test("Dateien: Wiederherstellen und Verwerfen derselben Sicherung zugleich (Startfenster und Fern, in beiden Richtungen) – genau eine Entscheidung gilt, die andere scheitert mit „nicht mehr vorhanden“; ist der Stand geladen, ist er auch gesichert", async () => {
  const faelle: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
    ["Startfenster stellt wieder her, Fern verwirft", () => P.wiederherstellen(), () => fern("projekt.wiederherstellen", { verwerfen: true })],
    ["Fern stellt wieder her, Startfenster verwirft", () => fern("projekt.wiederherstellen", {}), () => P.wiederherstellungVerwerfen()],
    ["Startfenster verwirft, Startfenster stellt wieder her", () => P.wiederherstellungVerwerfen(), () => P.wiederherstellen()],
  ]; // zwei Fernaufrufe laufen ohnehin nacheinander (Schlange im Verteiler)
  for (const [fall, a, b] of faelle) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    try {
      await halterAngeboten(nutzer);
      const wieder = /wieder her/.test(fall.split(",")[0]!) ? 0 : 1; // welcher der beiden Aufrufe wiederherstellt
      const ergebnisse = await Promise.all([ausgang(a()), ausgang(b())]);
      const gelungen = ergebnisse.filter((x) => x === "gelungen").length;
      assert.equal(gelungen, 1, `${fall}: ${ergebnisse.join(" | ")}`);
      const anderer = ergebnisse.find((x) => x !== "gelungen")!;
      assert.match(anderer, /nicht mehr vorhanden/, `${fall}: ${anderer}`);
      const geladen = ergebnisse[wieder] === "gelungen";
      assert.deepEqual([objektNamen(), P.wiederherstellung.peek(), existsSync(join(nutzer, "autosave-vorher"))], [geladen ? ["Ebene Halter"] : [], null, false], fall);
      // Geladen heißt gesichert: „Halter“ ist der Autosave dieser Sitzung – stürzt die App jetzt ab, wird er angeboten
      if (geladen) assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Halter"], fall);
      await starten(nutzer);
      assert.equal(P.wiederherstellung.peek()?.info.name, geladen ? "Halter" : undefined, fall);
    } finally {
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

await test("Dateien: Wiederherstellen wartet auf eine laufende Entscheidung – arbeitet der Nutzer währenddessen weiter, wird vor dem Ersetzen noch einmal gefragt (Abbrechen lässt Arbeit und Angebot stehen)", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await halterAngeboten(nutzer);
    const w = P.wiederherstellung.peek();
    const t = tor();
    const belegt = P.nachEntscheidungen(() => t.zu); // eine andere Entscheidung läuft noch
    const wieder = P.wiederherstellen(); // nichts zu verlieren: keine Nachfrage, wartet in der Kette
    await new Promise((ok) => setTimeout(ok, 20));
    arbeiten("Neu", "Ebene Neu"); // inzwischen ungespeicherte Arbeit
    t.auf();
    await belegt;
    await warte(() => P.nachfrage.value !== null, "Nachfrage vor dem Ersetzen der neuen Arbeit");
    P.nachfrage.value!.antworten("abbrechen");
    assert.equal(await wieder, false);
    assert.deepEqual([objektNamen(), P.wiederherstellung.peek()], [["Ebene Neu"], w], "die Arbeit bleibt, das Angebot auch");
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: ist die Sicherung beim Wiederherstellen nicht mehr da (anderswo entschieden), scheitert die Entscheidung klar mit „nicht mehr vorhanden“ statt still zu gelingen – das Angebot geht, und der geladene Stand wird sofort gesichert (Startfenster und Fern)", async () => {
  for (const weg of ["Startfenster", "Fern"]) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    try {
      await halterAngeboten(nutzer);
      // ein anderer Weg (zweites Fenster, von Hand) nimmt die Sicherung fort, ohne dass diese Oberfläche es erfährt
      rmSync(join(nutzer, "autosave-vorher"), { recursive: true });
      R.meldung.value = null;
      if (weg === "Startfenster") {
        assert.equal(await P.wiederherstellen(), true, "der Stand ist geladen");
        const m = R.meldung.peek();
        assert.equal(m?.art, "fehler");
        assert.match(m?.text ?? "", /^Die Sicherung „Halter“ ist nicht mehr vorhanden/);
      } else {
        const f = await fern("projekt.wiederherstellen", {}).then(() => null, (e: { kuerzel?: string; message?: string; daten?: { wiederhergestellt?: boolean } }) => e);
        assert.deepEqual([f?.kuerzel, f?.daten?.wiederhergestellt], ["befehl_fehler", true]);
        assert.match(f?.message ?? "", /^Wiederhergestellt \(noch nicht gespeichert\), aber: Die Sicherung „Halter“ ist nicht mehr vorhanden/);
      }
      assert.deepEqual([objektNamen(), P.wiederherstellung.peek()], [["Ebene Halter"], null], weg);
      // gesichert: der Autosave dieser Sitzung trägt den geladenen Stand – ein Absturz jetzt verliert ihn nicht
      assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Halter"], weg);
      await starten(nutzer);
      assert.equal(P.wiederherstellung.peek()?.info.name, "Halter", weg);
    } finally {
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

await test("Dateien: läuft beim Wiederherstellen gerade ein Autosave (für den Stand davor), folgt der angestoßene gleich nach ihm – auch dann ist der geladene Stand gesichert, wenn seine Sicherung nicht mehr vorhanden war", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const bild = P.vorschaubildQuelle.holen;
  try {
    await halterAngeboten(nutzer);
    // gearbeitet wird an „Neu“ – sein Autosave hängt am Vorschaubild
    arbeiten("Neu", "Ebene Neu");
    const t = tor();
    const b = bildHinterTor(t);
    const autosave = P.autosaveJetzt();
    await warte(() => b.wartet, "der Autosave von „Neu“ wartet aufs Vorschaubild");
    P.vorschaubildQuelle.holen = bild;
    // „Halter“ nimmt ein anderer Weg fort; Wiederherstellen lädt den Stand trotzdem („Neu“ wird verworfen)
    rmSync(join(nutzer, "autosave-vorher"), { recursive: true });
    const wieder = P.wiederherstellen();
    await warte(() => P.nachfrage.value !== null, "Ungespeichert-Nachfrage");
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await wieder, true);
    assert.deepEqual(objektNamen(), ["Ebene Halter"]);
    // Der laufende Autosave gehört zu „Neu“ und schreibt nichts; gleich nach ihm sichert der angestoßene „Halter“
    t.auf();
    assert.equal(await autosave, false);
    const info = laufend(nutzer, "info.json");
    await warte(() => existsSync(info) && P.sitzungInfoLesen(readFileSync(info, "utf8"))?.name === "Halter", "„Halter“ ist gesichert");
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Halter"]);
    // erst weiter, wenn keiner mehr läuft: ein weiterer Autosave läuft dann ganz durch
    for (let i = 0; i < 200 && !(await P.autosaveJetzt()); i++) await new Promise((ok) => setTimeout(ok, 10));
  } finally {
    P.vorschaubildQuelle.holen = bild;
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Speichern, während die Antwort auf das Wiederherstellen aussteht – das Aufräumen mit der alten Marke weist der Hauptprozess ab; nach der Entscheidung wird es mit der neuen nachgeholt, der gespeicherte Stand erscheint nicht wieder als Wiederherstellung", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
  try {
    await starten(nutzer);
    arbeiten("Alt", "Ebene Alt");
    assert.equal(await P.autosaveJetzt(), true);
    rahmen = await startenMitRahmen(nutzer); // Absturz, Neustart mit Rahmen: „Alt“ wird angeboten
    assert.equal(P.wiederherstellung.peek()?.info.name, "Alt");
    const t = tor();
    entscheidenHinterTor(t);
    const wieder = P.wiederherstellen();
    await warte(() => existsSync(laufend(nutzer)), "im Hauptprozess entschieden: die Sicherung ist der Autosave dieser Sitzung");
    // Strg+S auf den wiederhergestellten Stand: „alles gespeichert“ räumt den Autosave weg – noch mit der alten Marke
    P.gespeicherterZustand.value = Z.zustand.peek();
    await new Promise((ok) => setTimeout(ok, 50));
    assert.ok(existsSync(laufend(nutzer)), "mit der alten Marke abgewiesen");
    t.auf();
    assert.equal(await wieder, true);
    await warte(() => !existsSync(laufend(nutzer)) && P.autosaveStand.peek() === null, "mit der neuen Marke aufgeräumt");
    rahmen.stop();
    rahmen = null;
    await starten(nutzer); // Absturz: nichts anzubieten, der Stand ist gespeichert
    assert.equal(P.wiederherstellung.peek(), null);
  } finally {
    rahmen?.stop();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Bearbeiten und Speichern, während die Antwort auf das Wiederherstellen aussteht – der weggeräumte Autosave wird nicht nachträglich mit dem älteren Wiederherstellungsstand besetzt; „Letzte Sicherung öffnen“ zieht ihn der Projektdatei nicht vor", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
  try {
    await starten(nutzer);
    arbeiten("Alt", "Ebene Alt");
    assert.equal(await P.autosaveJetzt(), true);
    rahmen = await startenMitRahmen(nutzer);
    // frischer Start: noch kein Autosave dieser Sitzung
    assert.equal(P.autosaveStand.peek(), null);
    const t = tor();
    entscheidenHinterTor(t);
    const wieder = P.wiederherstellen();
    await warte(() => existsSync(laufend(nutzer)), "im Hauptprozess entschieden: die Sicherung ist der Autosave dieser Sitzung");
    // Weiterarbeiten und Speichern, solange die Antwort aussteht
    const sz = Z.zustand.peek().szene;
    Z.uebernehmen("Umbenennen", { szene: { ...sz, objekte: new Map([...sz.objekte].map(([id, o]) => [id, { ...o, name: `${o.name} geändert` }])) }, auswahl: Sz.LEERE_AUSWAHL });
    P.gespeicherterZustand.value = Z.zustand.peek();
    t.auf();
    assert.equal(await wieder, true);
    await warte(() => !existsSync(laufend(nutzer)) && P.autosaveStand.peek() === null, "mit der neuen Marke aufgeräumt");
    assert.equal(P.autosaveStand.peek(), null, "der überholte Wiederherstellungsstand ist kein Autosave");
    assert.equal(B.sicherungsZiel(), null, "kein Ziel, das älter ist als der gespeicherte Stand");
  } finally {
    rahmen?.stop();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

// Alle Ebenen umbenennen – ein neuer Stand desselben Projekts
function weiterArbeiten(zusatz: string) {
  const sz = Z.zustand.peek().szene;
  Z.uebernehmen("Umbenennen", { szene: { ...sz, objekte: new Map([...sz.objekte].map(([id, o]) => [id, { ...o, name: `${o.name} ${zusatz}` }])) }, auswahl: Sz.LEERE_AUSWAHL });
}

await test("Dateien: ein Autosave, der noch serialisiert, während der Nutzer weiterarbeitet, speichert und weiter ändert, ist überholt – er schreibt nicht, und „Letzte Sicherung öffnen“ zieht seinen älteren Stand der neueren Projektdatei nicht vor (auch wenn erst das Schreiben dauert)", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const bild = P.vorschaubildQuelle.holen;
  let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
  try {
    rahmen = await startenMitRahmen(nutzer);
    // Stand A eines gespeicherten Projekts, ungespeichert geändert
    arbeiten("Teil", "Ebene");
    P.projektPfad.value = "/p/teil.3mf";
    // Der Autosave von A wartet beim Serialisieren aufs Vorschaubild
    const t = tor();
    const b = bildHinterTor(t);
    const schreiben = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
    let schreibvorgaenge = 0;
    bruecke().sitzungSchreiben = (d: Uint8Array, i: string, m?: number) => (schreibvorgaenge++, schreiben(d, i, m));
    const autosave = P.autosaveJetzt();
    await warte(() => b.wartet, "der Autosave von A serialisiert noch");
    P.vorschaubildQuelle.holen = bild;
    // Weiterarbeiten zu B, B speichern, weiterarbeiten zu C
    weiterArbeiten("B");
    P.gespeicherterZustand.value = Z.zustand.peek();
    weiterArbeiten("C");
    assert.equal(P.ungespeichert.value, true);
    t.auf();
    assert.equal(await autosave, false, "der Autosave von A ist älter als das Speichern und wird verworfen");
    // Der Stand von jetzt (C) ist ungespeichert: er wird gleich gesichert, nicht erst nach dem nächsten Takt – an den
    // Hauptprozess geht nur er, A nie
    await bisNamenIn(laufend(nutzer), ["Ebene B C"], "der jetzige Stand wird gleich gesichert");
    await warte(() => P.autosaveStand.peek() !== null, "C als Autosave gemerkt");
    bruecke().sitzungSchreiben = schreiben;
    assert.equal(schreibvorgaenge, 1, "A geht gar nicht erst an den Hauptprozess, nur C");
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Teil" }, "Rettungsziel ist die neuere, ungespeicherte Arbeit");

    // Dasselbe, nur dauert erst das Schreiben im Hauptprozess: das Speichern kommt, während A geschrieben wird
    const t2 = tor();
    const echt = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
    let schreibt = false;
    bruecke().sitzungSchreiben = async (d: Uint8Array, i: string, m?: number) => {
      const fertig = echt(d, i, m);
      schreibt = true;
      await t2.zu;
      return fertig;
    };
    const autosave2 = P.autosaveJetzt();
    await warte(() => schreibt, "der Autosave von C wird geschrieben");
    bruecke().sitzungSchreiben = echt;
    weiterArbeiten("D");
    P.gespeicherterZustand.value = Z.zustand.peek();
    weiterArbeiten("E");
    t2.auf();
    assert.equal(await autosave2, false, "auch nach dem Schreiben verworfen");
    // Der überholte Autosave geht weg; der Stand von jetzt (E) ist ungespeichert und wird gleich danach gesichert – ein
    // Autosave, der nach dem Speichern beginnt, gilt wie immer
    await bisNamenIn(laufend(nutzer), ["Ebene B C D E"], "der jetzige Stand ersetzt den überholten Autosave");
    await warte(() => P.autosaveStand.peek() !== null, "als Autosave gemerkt");
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Teil" });
  } finally {
    rahmen?.stop();
    P.vorschaubildQuelle.holen = bild;
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: ein Autosave, der noch serialisiert, während ein anderes Projekt geladen wird, schreibt nichts mehr – der Stand des vorigen geht nie an den Hauptprozess; ist die neue Arbeit ungespeichert, wird sie gleich gesichert, nicht erst nach dem nächsten Takt", async () => {
  const bild = P.vorschaubildQuelle.holen;
  for (const fall of ["Öffnen einer Datei", "Neu mit ungespeicherter Arbeit"]) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    try {
      await starten(nutzer);
      arbeiten("Alt", "Ebene Alt");
      // Der Autosave von „Alt“ wartet beim Serialisieren aufs Vorschaubild
      const t = tor();
      const b = bildHinterTor(t);
      const schreiben = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
      const geschrieben: Uint8Array[] = [];
      bruecke().sitzungSchreiben = (d: Uint8Array, i: string, m?: number) => (geschrieben.push(d), schreiben(d, i, m));
      const autosave = P.autosaveJetzt();
      await warte(() => b.wartet, `${fall}: der Autosave von „Alt“ serialisiert noch`);
      P.vorschaubildQuelle.holen = bild;
      // Projektwechsel, ohne dass über eine Wiederherstellung zu entscheiden wäre
      if (fall === "Öffnen einer Datei") await P.projektOeffnenAus({ name: "neu.3mf", pfad: "/p/neu.3mf", daten: projektDatei("Formwerk 98.0", false, "Ebene Neu") });
      else arbeiten("Zweites", "Ebene Zweites");
      t.auf();
      assert.equal(await autosave, false, `${fall}: der Stand von „Alt“ gehört nicht mehr in den Autosave`);
      if (fall === "Neu mit ungespeicherter Arbeit") await bisNamenIn(laufend(nutzer), ["Ebene Zweites"], `${fall}: die neue Arbeit wird gleich gesichert`);
      else await new Promise((ok) => setTimeout(ok, 50));
      const namen = await Promise.all(geschrieben.map(async (d) => [...(await P.projektLesen(d, { verlauf: false })).objekte.values()].map((o) => o.name)));
      assert.deepEqual(namen, fall === "Öffnen einer Datei" ? [] : [["Ebene Zweites"]], `${fall}: „Alt“ ging nie an den Hauptprozess`);
      if (fall === "Öffnen einer Datei") assert.equal(existsSync(laufend(nutzer)), false, `${fall}: nichts liegt als Autosave auf dem Datenträger`);
    } finally {
      P.vorschaubildQuelle.holen = bild;
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

// Die Antwort auf das Schreiben eines Autosaves bleibt hinter dem Tor – im Hauptprozess ist er schon geschrieben
function schreibenHinterTor(t: { zu: Promise<void> }) {
  const echt = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
  const zustand = { geschrieben: false };
  bruecke().sitzungSchreiben = async (d: Uint8Array, i: string, m?: number) => {
    await echt(d, i, m);
    zustand.geschrieben = true;
    bruecke().sitzungSchreiben = echt;
    await t.zu;
  };
  return zustand;
}
// Gespeichertes Projekt „Teil“ (Stand S in der Datei)
function teilGespeichert() {
  arbeiten("Teil", "Ebene");
  P.projektPfad.value = "/p/teil.3mf";
  P.gespeicherterZustand.value = Z.zustand.peek();
}

await test("Dateien: Rückgängig und Wiederholen machen einen früher erfassten Speicherstand nicht jünger – bestätigt ein Speichern per Fern danach den älteren Stand, bleibt der Autosave der neueren, ungespeicherten Arbeit", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await starten(nutzer);
    teilGespeichert();
    // A erfassen (Speichern per Fern, die Bestätigung steht aus), dann weiter zu B; der Autosave von B wartet auf die Antwort
    weiterArbeiten("A");
    const d = await fern("_intern.projektDaten", { params: {} });
    weiterArbeiten("B");
    const t = tor();
    const s = schreibenHinterTor(t);
    const autosave = P.autosaveJetzt();
    await warte(() => s.geschrieben, "der Autosave von B ist geschrieben");
    // Rückgängig zu A, Wiederholen zu B – dann bestätigt das Speichern A
    Z.rueckgaengig();
    Z.wiederholen();
    await fern("_intern.projektGespeichert", { pfad: "/p/teil.3mf", marke: d.marke });
    assert.deepEqual([objektNamen(), P.ungespeichert.value], [["Ebene A B"], true]);
    t.auf();
    assert.equal(await autosave, true, "B ist neuer als die Datei (A) und bleibt gesichert");
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene A B"]);
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Teil" });
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: wird ein überholter Autosave weggeräumt, während der jetzige Stand ungespeichert ist, folgt gleich ein neuer – die Sicherung bleibt nicht aus", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await starten(nutzer);
    teilGespeichert();
    // B ist automatisch gesichert; der Autosave von C ist geschrieben, seine Antwort steht aus
    weiterArbeiten("B");
    assert.equal(await P.autosaveJetzt(), true);
    weiterArbeiten("C");
    const t = tor();
    const s = schreibenHinterTor(t);
    const autosave = P.autosaveJetzt();
    await warte(() => s.geschrieben, "der Autosave von C ist geschrieben");
    // D per Fern erfassen, zurück zu B, dann bestätigt das Speichern D
    weiterArbeiten("D");
    const d = await fern("_intern.projektDaten", { params: {} });
    Z.rueckgaengig();
    Z.rueckgaengig();
    await fern("_intern.projektGespeichert", { pfad: "/p/teil.3mf", marke: d.marke });
    assert.deepEqual([objektNamen(), P.ungespeichert.value], [["Ebene B"], true]);
    // C ist älter als die Datei (D) und geht weg – danach wird B wieder gesichert
    t.auf();
    assert.equal(await autosave, false);
    await bisNamenIn(laufend(nutzer), ["Ebene B"], "der ungespeicherte Stand B ist wieder gesichert");
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: kommt die Antwort auf das Wegräumen eines überholten Autosaves erst, nachdem eine Sicherung wiederhergestellt und bestätigt ist, bleibt diese das Rettungsziel", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await halterAngeboten(nutzer); // „Halter“ ohne Projektpfad wartet
    teilGespeichert();
    weiterArbeiten("A");
    // Der Autosave von A ist geschrieben, seine Antwort steht aus; inzwischen B gespeichert, weiter zu C
    const tA = tor();
    const s = schreibenHinterTor(tA);
    const autosave = P.autosaveJetzt();
    await warte(() => s.geschrieben, "der Autosave von A ist geschrieben");
    weiterArbeiten("B");
    P.gespeicherterZustand.value = Z.zustand.peek();
    weiterArbeiten("C");
    // A antwortet und ist überholt: das Wegräumen ist im Hauptprozess geschehen, seine Antwort steht aus
    const tL = tor();
    const echtLoeschen = bruecke().sitzungLoeschen as (m?: number) => Promise<void>;
    let geloescht = false;
    bruecke().sitzungLoeschen = async (m?: number) => {
      await echtLoeschen(m);
      geloescht = true;
      bruecke().sitzungLoeschen = echtLoeschen;
      await tL.zu;
    };
    tA.auf();
    await warte(() => geloescht, "im Hauptprozess weggeräumt");
    // „Halter“ wiederherstellen (C verwerfen) und bestätigt bekommen
    const wieder = P.wiederherstellen();
    await warte(() => P.nachfrage.value !== null, "Ungespeichert-Nachfrage");
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await wieder, true);
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Halter" });
    // Erst jetzt kommt die Antwort auf das Wegräumen
    tL.auf();
    assert.equal(await autosave, false);
    assert.deepEqual([P.autosaveStand.peek()?.info.name, B.sicherungsZiel()], ["Halter", { art: "autosave", name: "Halter" }]);
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Halter"]);
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: ein Autosave, dessen Antwort aussteht, während eine Sicherung wiederhergestellt wird, und der vor der Entscheidung antwortet, gehört zum vorigen Projekt – er ändert nichts, die übernommene Sicherung bleibt das Rettungsziel", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await halterAngeboten(nutzer);
    const w = P.wiederherstellung.peek()!;
    // Gearbeitet wird an „Neu“ (ohne Projektpfad); sein Autosave ist im Hauptprozess geschrieben, die Antwort bleibt aus
    arbeiten("Neu", "Ebene Neu");
    const tA = tor();
    const echt = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
    let geschrieben = false;
    bruecke().sitzungSchreiben = async (d: Uint8Array, i: string, m?: number) => {
      await echt(d, i, m);
      geschrieben = true;
      await tA.zu;
    };
    const autosave = P.autosaveJetzt();
    await warte(() => geschrieben, "der Autosave von „Neu“ ist im Hauptprozess geschrieben");
    bruecke().sitzungSchreiben = echt;
    // Währenddessen „Halter“ wiederherstellen; im Hauptprozess entschieden, die Antwort bleibt hinter ihrem Tor
    const tW = tor();
    const echtEntscheiden = bruecke().sitzungEntscheiden as (k: string, x: string) => Promise<unknown>;
    let entschieden = false;
    bruecke().sitzungEntscheiden = async (k: string, x: string) => {
      const s = await echtEntscheiden(k, x);
      entschieden = true;
      await tW.zu;
      return s;
    };
    const wieder = P.wiederherstellen();
    await warte(() => P.nachfrage.value !== null, "Ungespeichert-Nachfrage");
    P.nachfrage.value!.antworten("verwerfen");
    await warte(() => entschieden, "im Hauptprozess entschieden");
    // Erst antwortet der Autosave von „Neu“, dann die Entscheidung
    tA.auf();
    assert.equal(await autosave, false, "die Antwort gehört zum vorigen Projekt");
    tW.auf();
    assert.equal(await wieder, true);
    bruecke().sitzungEntscheiden = echtEntscheiden;
    assert.deepEqual(objektNamen(), ["Ebene Halter"]);
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Halter"], "auf dem Datenträger ist die Sicherung der Autosave");
    assert.equal(P.autosaveStand.peek()?.daten, w.daten, "die übernommene Sicherung ist als Autosave gemerkt");
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Halter" }, "ohne Projektpfad bleibt sie das Rettungsziel");
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

// Namen der Objekte in der Sicherungsdatei, sobald sie `soll` sind (die Sicherung läuft im Hintergrund)
async function bisNamenIn(datei: string, soll: string[], was: string) {
  let ist: string[] | null = null;
  for (let i = 0; i < 300; i++) {
    ist = existsSync(datei) ? await namenIn(datei).catch(() => null) : null;
    if (JSON.stringify(ist) === JSON.stringify(soll)) return;
    await new Promise((ok) => setTimeout(ok, 10));
  }
  assert.deepEqual(ist, soll, was);
}

await test("Dateien: antwortet das Wegräumen des Autosaves erst, nachdem ein später geschriebener Autosave geantwortet hat, bleibt dieser gemerkt – er liegt auf dem Datenträger und bleibt das Rettungsziel", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
  try {
    rahmen = await startenMitRahmen(nutzer);
    arbeiten("Neu", "Ebene A");
    assert.equal(await P.autosaveJetzt(), true);
    // Alles gespeichert: das Aufräumen löscht den Autosave, die Antwort darauf bleibt aus
    const t = tor();
    const echt = bruecke().sitzungLoeschen as (m?: number) => Promise<void>;
    let geloescht = false;
    bruecke().sitzungLoeschen = async (m?: number) => {
      await echt(m);
      geloescht = true;
      await t.zu;
    };
    P.gespeicherterZustand.value = Z.zustand.peek();
    await warte(() => geloescht, "im Hauptprozess gelöscht");
    bruecke().sitzungLoeschen = echt;
    // Weitergearbeitet: der neue Autosave wird nach dem Löschen geschrieben und antwortet zuerst
    weiterArbeiten("B");
    assert.equal(await P.autosaveJetzt(), true);
    t.auf();
    await new Promise((ok) => setTimeout(ok, 30));
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene A B"], "auf dem Datenträger liegt der neue Autosave");
    const gemerkt = P.autosaveStand.peek();
    assert.deepEqual(gemerkt && [...(await P.projektLesen(gemerkt.daten, { verlauf: false })).objekte.values()].map((o) => o.name), ["Ebene A B"], "er ist als Autosave gemerkt");
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Neu" });
  } finally {
    rahmen?.stop();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: „Letzte Sicherung öffnen“ – sichert ein Autosave während der Nachfrage den verworfenen Stand oder räumt ein Speichern den Autosave weg, ist danach der geöffnete Stand gesichert und bleibt das Rettungsziel", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
  try {
    rahmen = await startenMitRahmen(nutzer);
    arbeiten("Neu", "Ebene A");
    assert.equal(await P.autosaveJetzt(), true);
    weiterArbeiten("B");
    // Während der Nachfrage sichert der Takt den Stand, der gleich verworfen wird
    const oeffnen = P.autosaveOeffnen();
    await warte(() => P.nachfrage.value !== null, "Ungespeichert-Nachfrage");
    assert.equal(await P.autosaveJetzt(), true);
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await oeffnen, true);
    assert.deepEqual(objektNamen(), ["Ebene A"]);
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Neu" }, "der geöffnete Stand ist das Rettungsziel");
    await bisNamenIn(laufend(nutzer), ["Ebene A"], "auf dem Datenträger liegt der geöffnete Stand, nicht der verworfene");

    // Während der Nachfrage wird gespeichert (etwa per Fern): das Aufräumen nimmt den Autosave weg
    weiterArbeiten("C");
    const oeffnen2 = P.autosaveOeffnen();
    await warte(() => P.nachfrage.value !== null, "Ungespeichert-Nachfrage");
    P.gespeicherterZustand.value = Z.zustand.peek();
    await warte(() => !existsSync(laufend(nutzer)) && P.autosaveStand.peek() === null, "aufgeräumt");
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await oeffnen2, true);
    assert.deepEqual([objektNamen(), P.ungespeichert.value], [["Ebene A"], true]);
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Neu" });
    await bisNamenIn(laufend(nutzer), ["Ebene A"], "der geöffnete, ungespeicherte Stand ist gesichert");
    for (let i = 0; i < 200 && !(await P.autosaveJetzt()); i++) await new Promise((ok) => setTimeout(ok, 10));
  } finally {
    rahmen?.stop();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: antwortet ein Autosave des vorigen Projekts erst nach Öffnen oder Neu, bleibt sein Stand nicht als Sicherung liegen – nach einem Absturz wird nur angeboten, was zum zuletzt geöffneten Projekt gehört, und dessen Ungespeichertes ist gesichert", async () => {
  for (const fall of ["Öffnen einer Datei", "Neu mit ungespeicherter Arbeit"]) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
    try {
      rahmen = await startenMitRahmen(nutzer);
      arbeiten("Alt", "Ebene Alt");
      // Der Autosave von „Alt“ ist im Hauptprozess geschrieben, die Antwort bleibt aus
      const t = tor();
      const echt = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
      let geschrieben = false;
      bruecke().sitzungSchreiben = async (d: Uint8Array, i: string, m?: number) => {
        await echt(d, i, m);
        geschrieben = true;
        await t.zu;
      };
      const autosave = P.autosaveJetzt();
      await warte(() => geschrieben, `${fall}: der Autosave von „Alt“ ist geschrieben`);
      bruecke().sitzungSchreiben = echt;
      // Projektwechsel ohne Entscheidung über eine Wiederherstellung (die Nachfrage ist beantwortet)
      if (fall === "Öffnen einer Datei") await P.projektOeffnenAus({ name: "neu.3mf", pfad: "/p/neu.3mf", daten: projektDatei("Formwerk 98.0", false, "Ebene Neu") });
      else arbeiten("Zweites", "Ebene Zweites");
      t.auf();
      assert.equal(await autosave, false, `${fall}: die Antwort gehört zum vorigen Projekt`);
      if (fall === "Öffnen einer Datei") await warte(() => !existsSync(laufend(nutzer)), `${fall}: der Stand von „Alt“ ist weggeräumt`);
      else await bisNamenIn(laufend(nutzer), ["Ebene Zweites"], `${fall}: an seiner Stelle liegt der Stand des neuen Projekts`);
      for (let i = 0; i < 200 && P.ungespeichert.peek() && !(await P.autosaveJetzt()); i++) await new Promise((ok) => setTimeout(ok, 10));
      rahmen.stop();
      rahmen = null;
      await starten(nutzer); // Absturz
      assert.equal(P.wiederherstellung.peek()?.info.name, fall === "Öffnen einer Datei" ? undefined : "Zweites", fall);
    } finally {
      rahmen?.stop();
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

await test("Dateien: Beenden („verwerfen“), während die Antwort auf das Wiederherstellen aussteht – das Schließen wartet die Entscheidung ab und räumt mit der neuen Marke auf; beim nächsten Start ist nichts anzubieten", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
  try {
    await starten(nutzer);
    arbeiten("Alt", "Ebene Alt");
    assert.equal(await P.autosaveJetzt(), true);
    rahmen = await startenMitRahmen(nutzer);
    const t = tor();
    entscheidenHinterTor(t);
    const wieder = P.wiederherstellen();
    await warte(() => existsSync(laufend(nutzer)), "im Hauptprozess entschieden");
    // Der Hauptprozess fragt beim Schließen; der wiederhergestellte Stand ist ungespeichert → Nachfrage → verwerfen
    rahmen.schliessen();
    await warte(() => P.nachfrage.value !== null, "Nachfrage beim Beenden");
    P.nachfrage.value!.antworten("verwerfen");
    await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(rahmen.bestaetigt(), 0, "das Schließen wartet auf die laufende Entscheidung");
    t.auf();
    assert.equal(await wieder, true);
    await warte(() => rahmen!.bestaetigt() === 1, "geschlossen");
    assert.equal(existsSync(laufend(nutzer)), false, "bewusst beendet: der Autosave dieser Sitzung ist weg");
    rahmen.stop();
    rahmen = null;
    await starten(nutzer);
    assert.equal(P.wiederherstellung.peek(), null);
  } finally {
    rahmen?.stop();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

// Der Nutzer (oder ein Fernbefehl) arbeitet weiter: jedes Objekt heißt danach „… geändert“
const umbenennen = () => {
  const sz = Z.zustand.peek().szene;
  Z.uebernehmen("Umbenennen", { szene: { ...sz, objekte: new Map([...sz.objekte].map(([id, o]) => [id, { ...o, name: `${o.name} geändert` }])) }, auswahl: Sz.LEERE_AUSWAHL });
};
const NICHT_BEENDET = "Nicht beendet: inzwischen hat sich etwas geändert – bitte noch einmal beenden";

await test("Dateien: Beenden („verwerfen“), während die Antwort auf das Wiederherstellen aussteht, und der Nutzer arbeitet währenddessen weiter – über die neue Arbeit wurde nicht gefragt: das Fenster bleibt offen, der Autosave auch, die Meldung sagt, noch einmal zu beenden (ob die Antwort kommt oder das Warten an seiner Frist endet); unverändert schließt es nach der Frist wie bisher", async () => {
  const fristen = { ...P.fristen };
  for (const fall of ["die Antwort kommt", "das Warten endet an der Frist", "unverändert, das Warten endet an der Frist"]) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
    try {
      P.fristen.schliessenWarten = fall === "die Antwort kommt" ? 5000 : 80;
      await starten(nutzer);
      arbeiten("Alt", "Ebene Alt");
      assert.equal(await P.autosaveJetzt(), true);
      rahmen = await startenMitRahmen(nutzer);
      const t = tor();
      entscheidenHinterTor(t);
      const wieder = P.wiederherstellen();
      await warte(() => existsSync(laufend(nutzer)), `${fall}: im Hauptprozess entschieden`);
      R.meldung.value = null;
      rahmen.schliessen();
      await warte(() => P.nachfrage.value !== null, `${fall}: Nachfrage beim Beenden`);
      P.nachfrage.value!.antworten("verwerfen");
      await new Promise((ok) => setTimeout(ok, 0)); // die Antwort ist angekommen, das Schließen wartet
      if (fall.startsWith("unverändert")) {
        // nichts geändert: nach der Frist geschlossen, ohne Aufräumen – der Autosave bleibt fürs nächste Mal
        await warte(() => rahmen!.bestaetigt() === 1, `${fall}: geschlossen`);
        assert.ok(existsSync(laufend(nutzer)), fall);
        t.auf();
        assert.equal(await wieder, true);
        await warte(() => !existsSync(laufend(nutzer)), `${fall}: kommt die Antwort doch noch, räumt das ausstehende Aufräumen auf`);
        continue;
      }
      umbenennen(); // es wird weitergearbeitet, während das Schließen wartet
      if (fall === "die Antwort kommt") {
        await new Promise((ok) => setTimeout(ok, 50));
        assert.equal(rahmen.bestaetigt(), 0, `${fall}: das Schließen wartet noch`);
        t.auf();
        assert.equal(await wieder, true);
      }
      await warte(() => R.meldung.peek()?.text === NICHT_BEENDET, `${fall}: Meldung`);
      assert.deepEqual([rahmen.bestaetigt(), R.meldung.peek()?.art, objektNamen(), existsSync(laufend(nutzer))], [0, "warnung", ["Ebene Alt geändert"], true], `${fall}: offen, Arbeit und Autosave bleiben`);
      if (fall !== "die Antwort kommt") {
        t.auf();
        assert.equal(await wieder, true);
        await new Promise((ok) => setTimeout(ok, 20));
        assert.deepEqual([rahmen.bestaetigt(), existsSync(laufend(nutzer))], [0, true], `${fall}: das ausstehende Aufräumen lässt den Autosave stehen`);
      }
      // Noch einmal beenden: gefragt wird über den Stand von jetzt – verworfen, geschlossen, aufgeräumt
      rahmen.schliessen();
      await warte(() => P.nachfrage.value !== null, `${fall}: neue Nachfrage`);
      P.nachfrage.value!.antworten("verwerfen");
      await warte(() => rahmen!.bestaetigt() === 1, `${fall}: geschlossen`);
      assert.equal(existsSync(laufend(nutzer)), false, `${fall}: bewusst beendet`);
    } finally {
      rahmen?.stop();
      Object.assign(P.fristen, fristen);
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

await test("Dateien: Beenden – ändert sich die Szene, während die Nachfrage offen ist (per Fern), gilt „verwerfen“ nicht für sie: nicht beendet, die Meldung sagt es, der Autosave bleibt; eine andere Auswahl zählt nicht", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
  try {
    rahmen = await startenMitRahmen(nutzer);
    arbeiten("Neu", "Ebene Neu");
    assert.equal(await P.autosaveJetzt(), true);
    // nur eine andere Auswahl, während die Nachfrage offen ist: beendet, aufgeräumt
    rahmen.schliessen();
    await warte(() => P.nachfrage.value !== null, "Nachfrage");
    Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: ["e1"], teile: [] } }, true);
    P.nachfrage.value!.antworten("verwerfen");
    await warte(() => rahmen!.bestaetigt() === 1, "eine andere Auswahl zählt nicht");
    assert.equal(existsSync(laufend(nutzer)), false);
    // die Szene ändert sich, während die Nachfrage offen ist: nicht beendet
    assert.equal(await P.autosaveJetzt(), true);
    R.meldung.value = null;
    rahmen.schliessen();
    await warte(() => P.nachfrage.value !== null, "zweite Nachfrage");
    umbenennen();
    P.nachfrage.value!.antworten("verwerfen");
    await warte(() => R.meldung.peek()?.text === NICHT_BEENDET, "Meldung");
    assert.deepEqual([rahmen.bestaetigt(), objektNamen(), existsSync(laufend(nutzer))], [1, ["Ebene Neu geändert"], true]);
  } finally {
    rahmen?.stop();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

// Bis p erfüllt ist – hängt es länger als ms, scheitert der Test, statt mit ihm zu hängen
async function bis<T>(p: Promise<T>, ms: number, was: string): Promise<T> {
  let uhr: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, nein) => (uhr = setTimeout(() => nein(new Error(`${was}: hängt`)), ms)))]);
  } finally {
    clearTimeout(uhr);
  }
}
// Meldungen, wenn die Antwort auf eine Entscheidung erst nach ihrer Frist kommt
const SPAET_VERWORFEN = (name: string) => `Die Sicherung „${name}“ wurde doch noch verworfen – die Antwort kam erst nach der Frist`;
const SPAET_UEBERNOMMEN = (name: string) => `Die Sicherung „${name}“ wurde doch noch übernommen – die Antwort kam erst nach der Frist; sie ist jetzt die automatische Sicherung dieser Sitzung`;

await test("Dateien: eine Entscheidung, die der Hauptprozess nie beantwortet, scheitert nach ihrer Frist sichtbar – das Angebot bleibt (Wiederherstellen: der Stand ist geladen und wird gesichert), die Kette geht weiter, auch per Fern; kommt eine Antwort erst nach der Frist, zählt von ihr nur, was der Hauptprozess getan hat (Marke, Meldung) – das Angebot bleibt", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const fristen = { ...P.fristen };
  try {
    // zwei Abstürze vor jeder Entscheidung: „Anderes“ wird angeboten, „Halter“ wartet dahinter
    await starten(nutzer);
    arbeiten("Halter", "Ebene Halter");
    assert.equal(await P.autosaveJetzt(), true);
    await starten(nutzer);
    arbeiten("Anderes", "Ebene Anderes");
    assert.equal(await P.autosaveJetzt(), true);
    await starten(nutzer);
    const w = P.wiederherstellung.peek()!;
    assert.deepEqual([w.info.name, w.weitere], ["Anderes", 1]);
    P.fristen.entscheidung = 100;
    const echt = bruecke().sitzungEntscheiden;
    bruecke().sitzungEntscheiden = () => new Promise(() => {}); // antwortet nie
    // Verwerfen: nach der Frist false, die Meldung sagt es, das Angebot bleibt
    const t0 = performance.now();
    assert.equal(await bis(P.wiederherstellungVerwerfen(), 3000, "Verwerfen ohne Antwort"), false);
    assert.ok(performance.now() - t0 >= 90, "erst nach der Frist");
    assert.deepEqual(R.meldung.value, { text: "Die Sicherung „Anderes“ ließ sich nicht verwerfen: keine Antwort binnen 100 ms – sie bleibt und wird weiter angeboten", art: "fehler" });
    assert.equal(P.wiederherstellung.peek(), w, "das Angebot bleibt");
    // Wiederherstellen läuft danach (die Kette geht weiter): der Stand ist da, die Entscheidung scheitert sichtbar – und
    // gesichert wird er trotzdem (der Autosave wartet nicht hinter der Entscheidung)
    assert.equal(await bis(P.wiederherstellen(), 3000, "Wiederherstellen ohne Antwort"), true);
    assert.deepEqual([objektNamen(), P.wiederherstellung.peek()], [["Ebene Anderes"], w]);
    assert.equal(R.meldung.value?.text, "Die Sicherung „Anderes“ ließ sich nicht übernehmen: keine Antwort binnen 100 ms – sie bleibt und wird weiter angeboten");
    await warte(() => existsSync(laufend(nutzer, "info.json")) && P.sitzungInfoLesen(readFileSync(laufend(nutzer, "info.json"), "utf8"))?.name === "Anderes", "der geladene Stand ist gesichert");
    for (let i = 0; i < 200 && !(await P.autosaveJetzt()); i++) await new Promise((ok) => setTimeout(ok, 10)); // keiner läuft mehr
    // Per Fern: der Hauptprozess antwortet wieder – die nächste Entscheidung läuft und gilt
    bruecke().sitzungEntscheiden = echt;
    const v = await bis(fern("projekt.wiederherstellen", { verwerfen: true }), 3000, "Fern nach der Frist");
    assert.equal(v.verworfen, true);
    assert.equal(existsSync(join(nutzer, "autosave-vorher", "2")), false);
    const h = P.wiederherstellung.peek()!;
    assert.equal(h.info.name, "Halter", "gleich nach der Antwort ist die nächste angeboten");
    // Späte Antwort: der Hauptprozess entscheidet, seine Antwort kommt erst nach der Frist – das Angebot bleibt (für die
    // Oberfläche ist die Entscheidung gescheitert), die Meldung sagt, was doch noch geschah
    const t = tor();
    entscheidenHinterTor(t);
    let angekommen = false;
    const spaet = bruecke().sitzungEntscheiden as (k: string, w: string) => Promise<unknown>;
    bruecke().sitzungEntscheiden = (k: string, x: string) => spaet(k, x).finally(() => void (angekommen = true));
    assert.equal(await bis(P.wiederherstellungVerwerfen(), 3000, "Verwerfen mit später Antwort"), false);
    assert.match(R.meldung.value?.text ?? "", /^Die Sicherung „Halter“ ließ sich nicht verwerfen: keine Antwort binnen 100 ms/);
    t.auf();
    await warte(() => angekommen, "die späte Antwort ist da");
    await new Promise((ok) => setTimeout(ok, 20));
    assert.deepEqual([P.wiederherstellung.peek(), R.meldung.value], [h, { text: SPAET_VERWORFEN("Halter"), art: "info" }], "das Angebot bleibt – die Antwort (kein Angebot mehr) nimmt es nicht");
    // Was der Hauptprozess doch entschieden hat, zeigt die nächste Entscheidung: „nicht mehr vorhanden“, das Angebot geht
    bruecke().sitzungEntscheiden = echt;
    assert.equal(await P.wiederherstellungVerwerfen(), false);
    assert.deepEqual([P.wiederherstellung.peek(), R.meldung.value?.art], [null, "fehler"]);
    assert.match(R.meldung.value?.text ?? "", /^Die Sicherung „Halter“ ist nicht mehr vorhanden/);
  } finally {
    Object.assign(P.fristen, fristen);
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

// ── Dateien: Speichern, während ein anderes Projekt geöffnet wird ───────────────────────────────────────────────────
// Namen der Objekte in Projektdaten
const namenAus = async (d: Uint8Array) => [...(await P.projektLesen(d, { verlauf: false })).objekte.values()].map((o) => o.name);
// Das Vorschaubild hält projektSchreiben auf, bis das Tor aufgeht (wie ein langsames Bild) – liefert, ob es wartet
function bildHinterTor(t: { zu: Promise<void> }) {
  const zustand = { wartet: false };
  P.vorschaubildQuelle.holen = async () => {
    zustand.wartet = true;
    await t.zu;
    return null;
  };
  return zustand;
}

await test("Dateien: Speichern per Fern, während der Nutzer ein anderes Projekt öffnet – Ziel, Name und Hinweis sind die des Projekts, dessen Stand geschrieben wird (festgehalten mit ihm, vor dem Warten): nie A's Bytes unter B's Pfad; die Bestätigung lässt B, wie es ist", async () => {
  const bild = P.vorschaubildQuelle.holen;
  try {
    frisch();
    await P.projektOeffnenAus({ name: "a.3mf", pfad: "/p/a.3mf", daten: projektDatei("Formwerk 99.0", true, "Ebene A") });
    const hinweisA = P.neuereVersion.value!.text;
    // Das Serialisieren von A dauert (Vorschaubild); währenddessen öffnet der Nutzer B (Zuletzt)
    const t = tor();
    const b = bildHinterTor(t);
    const daten = fern("_intern.projektDaten", { params: {} });
    await warte(() => b.wartet, "Fern schreibt A");
    P.vorschaubildQuelle.holen = bild;
    await P.projektOeffnenAus({ name: "b.3mf", pfad: "/p/b.3mf", daten: projektDatei("Formwerk 98.0", false, "Ebene B") });
    const hinweisB = P.neuereVersion.value;
    assert.notEqual(hinweisB?.text, hinweisA);
    t.auf();
    const d = await daten;
    assert.deepEqual([d.pfad, d.name, d.neuer, await namenAus(d.daten as Uint8Array)], ["/p/a.3mf", "a", hinweisA, ["Ebene A"]], "A's Stand mit A's Ziel und Hinweis (fernsteuerung.cjs schreibt dorthin bzw. sperrt damit)");
    // Die Bestätigung kommt für A – B behält Pfad, Name, Hinweis und „gespeichert“
    await fern("_intern.projektGespeichert", { pfad: "/p/a.3mf", marke: d.marke });
    assert.deepEqual([P.projektPfad.value, P.projektName.value, P.neuereVersion.value, P.ungespeichert.value, objektNamen()], ["/p/b.3mf", "b", hinweisB, false, ["Ebene B"]]);
  } finally {
    P.vorschaubildQuelle.holen = bild;
    frisch();
  }
});

await test("Dateien: Speichern von Hand, während der Nutzer ein anderes Projekt öffnet – A's Bytes landen unter A's Pfad und Namen (Serialisieren dauert), B behält Pfad, Name, Hinweis und „gespeichert“ (auch wenn erst das Dateischreiben dauert); eine Rückfrage für A, beantwortet nach dem Öffnen von B, schreibt nichts", async () => {
  const bild = P.vorschaubildQuelle.holen;
  const geschrieben: { pfad: string | null; vorschlag: string; namen: string[] }[] = [];
  let schreibTor: { zu: Promise<void> } | null = null;
  let schreibtGerade = false;
  fenster.window = {
    formwerk: {
      speichern: async (vorschlag: string, d: Uint8Array, pfad: string | null) => {
        schreibtGerade = true;
        if (schreibTor) await schreibTor.zu;
        geschrieben.push({ pfad, vorschlag, namen: await namenAus(d) });
        return pfad ?? "/p/neu.3mf";
      },
    },
  };
  const oeffnenB = async () => {
    await P.projektOeffnenAus({ name: "b.3mf", pfad: "/p/b.3mf", daten: projektDatei("Formwerk 98.0", false, "Ebene B") });
    return P.neuereVersion.value;
  };
  const bBleibt = (hinweisB: unknown, was: string) => assert.deepEqual([P.projektPfad.value, P.projektName.value, P.neuereVersion.value, P.ungespeichert.value, objektNamen()], ["/p/b.3mf", "b", hinweisB, false, ["Ebene B"]], was);
  try {
    frisch();
    // 1. Das Serialisieren dauert (Vorschaubild); währenddessen öffnet der Nutzer B
    await P.projektOeffnenAus({ name: "a.3mf", pfad: "/p/a.3mf", daten: projektDatei(`Formwerk ${VERSION}`, false, "Ebene A") });
    const t = tor();
    const b = bildHinterTor(t);
    const lauf = R.starten("datei.speichern");
    await warte(() => b.wartet, "A wird serialisiert");
    P.vorschaubildQuelle.holen = bild;
    const hinweisB = await oeffnenB();
    t.auf();
    await lauf; // laden() bricht den laufenden Befehl ab – geschrieben wird trotzdem
    assert.deepEqual(geschrieben, [{ pfad: "/p/a.3mf", vorschlag: "a.3mf", namen: ["Ebene A"] }], "A's Bytes unter A's Pfad, nicht unter B's");
    bBleibt(hinweisB, "nach verzögertem Serialisieren");
    assert.match(R.meldung.value?.text ?? "", /^Gespeichert: \/p\/a\.3mf/);
    // 2. Erst das Dateischreiben dauert; währenddessen öffnet der Nutzer B – die Bestätigung trifft B nicht
    await P.projektOeffnenAus({ name: "a.3mf", pfad: "/p/a.3mf", daten: projektDatei(`Formwerk ${VERSION}`, false, "Ebene A") });
    const t2 = tor();
    schreibTor = t2;
    schreibtGerade = false;
    const lauf2 = R.starten("datei.speichern");
    await warte(() => schreibtGerade, "die Datei wird geschrieben");
    const hinweisB2 = await oeffnenB();
    t2.auf();
    await lauf2;
    assert.deepEqual(geschrieben.at(-1), { pfad: "/p/a.3mf", vorschlag: "a.3mf", namen: ["Ebene A"] });
    bBleibt(hinweisB2, "nach verzögertem Dateischreiben");
    schreibTor = null;
    // 3. Rückfrage für A (neuere Version) steht; der Nutzer öffnet B und antwortet dann „überschreiben“: die Antwort
    // galt A – nichts geschrieben, B unberührt
    await P.projektOeffnenAus({ name: "a.3mf", pfad: "/p/a.3mf", daten: projektDatei("Formwerk 99.0", true, "Ebene A") });
    const vorher = geschrieben.length;
    const lauf3 = R.starten("datei.speichern");
    await warte(() => P.ueberschreibenFrage.value !== null, "Rückfrage für A");
    const frage = P.ueberschreibenFrage.value!;
    const hinweisB3 = await oeffnenB();
    frage.antworten("ueberschreiben");
    await lauf3;
    assert.equal(geschrieben.length, vorher, "nichts geschrieben");
    bBleibt(hinweisB3, "nach der Rückfrage");
    assert.match(R.meldung.value?.text ?? "", /nicht gespeichert/i);
  } finally {
    P.vorschaubildQuelle.holen = bild;
    delete fenster.window;
    frisch();
  }
});

// Projektdatei mit weiteren Container-Teilen
const mitTeilen = (basis: Uint8Array, teile: Record<string, Uint8Array>) => zipSync({ ...unzipSync(basis), ...teile });
const projektJson = (datei: Uint8Array) => JSON.parse(strFromU8(unzipSync(datei)["Metadata/formwerk.json"])) as Record<string, unknown> & { objekte: Record<string, unknown>[] };

await test("Dateien: Teile, die Speichern nicht zurückschreibt, melden sich auch ohne vergleichbare Version – Dateien außerhalb von Formwerk/, Felder an Objekten im Verlauf, ein Verlauf, den diese Version nicht lesen kann; was Formwerk selbst neu schreibt, zählt nicht", async () => {
  const oeffnen = (name: string, daten: Uint8Array) => P.projektOeffnenAus({ name, pfad: `/p/${name}`, daten }, { text: (n) => `${name} geöffnet – ${n} Objekte` });
  const selbst = { "Metadata/thumbnail.png": new Uint8Array([137, 80, 78, 71]), "3D/3dmodel.model": strToU8("<model/>"), "[Content_Types].xml": strToU8("<Types/>"), "_rels/.rels": strToU8("<Relationships/>") };
  const verlauf = (glanz: boolean, version = 1) => strToU8(JSON.stringify({ version, aktuell: 1, schritte: [{ name: "Ebene anlegen", objekte: [{ ...ebene("e1", "Ebene vorher"), ...(glanz && { glanz: 0.5 }) }] }, { name: "Umbenennen" }] }));
  const basis = projektDatei(`Formwerk ${VERSION}`);
  try {
    frisch();
    // nur, was Formwerk selbst schreibt (Slicer-Netz, Vorschaubild, Verlauf): nichts
    assert.equal(await oeffnen("eigen.3mf", mitTeilen(basis, { ...selbst, "Formwerk/verlauf.json": verlauf(false) })), 1);
    assert.deepEqual([R.meldung.value, P.neuereVersion.value], [{ text: "eigen.3mf geöffnet – 1 Objekte", art: "info" }, null]);
    // eine Datei außerhalb von Formwerk/ und ein Feld an einem Objekt im Verlauf
    await oeffnen("fremd.3mf", mitTeilen(basis, { ...selbst, "Metadata/zusatz.json": strToU8("{}"), "Formwerk/verlauf.json": verlauf(true) }));
    const text = `Dieses Projekt enthält 2 Angaben, die Formwerk ${VERSION} nicht kennt (verlauf.schritte[0].objekte[0].glanz, Metadata/zusatz.json). Beim Speichern über die Datei gingen sie verloren. „Speichern unter …“ lässt das Original unverändert.`;
    assert.deepEqual([P.neuereVersion.value, R.meldung.value], [{ text }, { text: `fremd.3mf geöffnet – 1 Objekte · ${text}`, art: "warnung" }]);
    // ein Verlauf in einem neueren Format: er ginge ganz verloren
    await oeffnen("verlauf2.3mf", mitTeilen(basis, { "Formwerk/verlauf.json": verlauf(false, 2) }));
    assert.equal(P.neuereVersion.value?.text, `Dieses Projekt enthält 1 Angabe, die Formwerk ${VERSION} nicht kennt (Formwerk/verlauf.json). Beim Speichern über die Datei ginge sie verloren. „Speichern unter …“ lässt das Original unverändert.`);
    // ein kaputter Verlauf ist kein Hinweis auf eine neuere Version
    await oeffnen("kaputt.3mf", mitTeilen(basis, { "Formwerk/verlauf.json": strToU8("{kap") }));
    assert.equal(P.neuereVersion.value, null);
  } finally {
    frisch();
  }
});

await test("Dateien: was das Schema am Verlauf selbst abstreift (Wurzel, Schritte, Gruppen, Komponenten, Variablen, Auswahl), meldet sich – auch bei „Formwerk dev“ (keine vergleichbare Version); ein Projekt dieser Version mit echtem Verlauf (Gruppen, Komponenten, Variablen, Auswahl) löst nichts aus", async () => {
  const oeffnen = (name: string, daten: Uint8Array) => P.projektOeffnenAus({ name, pfad: `/p/${name}`, daten }, { text: (n) => `${name} geöffnet – ${n} Objekte` });
  type Roh = { schritte: Record<string, unknown>[] } & Record<string, unknown>;
  const verlauf = (aendern: (v: Roh) => void) => {
    const v: Roh = { version: 1, aktuell: 1, schritte: [{ name: "Gruppieren", objekte: [ebene("e1", "Ebene vorher")], gruppen: [{ id: "g1", name: "Gruppe", offen: true }] }, { name: "Umbenennen" }] };
    aendern(v);
    return strToU8(JSON.stringify(v));
  };
  const dev = projektDatei("Formwerk dev");
  const eine = (feld: string) => `Dieses Projekt enthält 1 Angabe, die Formwerk ${VERSION} nicht kennt (${feld}). Beim Speichern über die Datei ginge sie verloren. „Speichern unter …“ lässt das Original unverändert.`;
  const faelle: [string, (v: Roh) => void][] = [
    ["verlauf.schritte[0].gruppen[0].farbe", (v) => Object.assign((v.schritte[0]!.gruppen as Record<string, unknown>[])[0]!, { farbe: "#ff0000" })],
    ["verlauf.lesezeichen", (v) => (v.lesezeichen = [1])],
    ["verlauf.schritte[1].dauer", (v) => (v.schritte[1]!.dauer = 5)],
    ["verlauf.schritte[0].komponenten[0].stil", (v) => (v.schritte[0]!.komponenten = [{ id: "k1", name: "K", objekte: ["e1"], stil: "glatt" }])],
    ["verlauf.schritte[0].variablen[0].einheit", (v) => (v.schritte[0]!.variablen = [{ name: "breite", ausdruck: "10", einheit: "mm" }])],
    ["verlauf.schritte[0].auswahl.teile[0].farbe", (v) => (v.schritte[0]!.auswahl = { objekte: ["e1"], teile: [{ objekt: "e1", art: "flaeche", tag: 1, farbe: 2 }] })],
    ["verlauf.schritte[0].auswahl.modus", (v) => (v.schritte[0]!.auswahl = { objekte: ["e1"], teile: [], modus: "kante" })],
  ];
  try {
    frisch();
    // ohne Zusatz: nichts (der Verlauf dieser Version)
    await oeffnen("dev.3mf", mitTeilen(dev, { "Formwerk/verlauf.json": verlauf(() => {}) }));
    assert.deepEqual([P.neuereVersion.value, R.meldung.value], [null, { text: "dev.3mf geöffnet – 1 Objekte", art: "info" }]);
    for (const [feld, aendern] of faelle) {
      await oeffnen("dev.3mf", mitTeilen(dev, { "Formwerk/verlauf.json": verlauf(aendern) }));
      assert.deepEqual([P.neuereVersion.value?.text, R.meldung.value?.art], [eine(feld), "warnung"], feld);
    }
    // Ein Projekt dieser Version, gespeichert mit echtem Verlauf: Gruppen, Komponenten, Variablen, Auswahl – keine Warnung
    frisch();
    Z.laden(mitEbenen("E1", "E2"));
    const sz = () => Z.zustand.peek().szene;
    Z.uebernehmen("Gruppieren", { szene: { ...sz(), gruppen: [{ id: "g1", name: "Gruppe", offen: false }] }, auswahl: { objekte: ["e1"], teile: [] } });
    Z.uebernehmen("Komponente", { szene: { ...sz(), komponenten: [{ id: "k1", name: "Teil", objekte: ["e1", "e2"] }], variablen: [{ name: "breite", ausdruck: "10" }] }, auswahl: { objekte: ["e1", "e2"], teile: [] } });
    Z.uebernehmen("Umbenennen", { szene: { ...sz(), objekte: new Map([...sz().objekte].map(([id, o]) => [id, id === "e1" ? { ...o, name: "E1 neu" } : o])) }, auswahl: Sz.LEERE_AUSWAHL });
    assert.equal(Z.rueckgaengig(), true); // auch ein Schritt nach vorn (Wiederholen) steht im Verlauf
    const eigen = await P.projektSchreiben();
    const v = JSON.parse(strFromU8(unzipSync(eigen)["Formwerk/verlauf.json"]!)) as Roh;
    assert.ok(v.schritte.length >= 4 && v.schritte.some((s) => s.gruppen) && v.schritte.some((s) => s.komponenten) && v.schritte.some((s) => s.variablen) && v.schritte.some((s) => s.auswahl), JSON.stringify(v).slice(0, 400));
    await oeffnen("eigen.3mf", eigen);
    assert.deepEqual([P.neuereVersion.value, R.meldung.value], [null, { text: "eigen.3mf geöffnet – 2 Objekte", art: "info" }]);
  } finally {
    frisch();
  }
});

await test("Dateien: ein Projekt dieser Version im Format 3 mit alten drucker/material-Angaben (bewusst verworfene Altlasten) löst keine Warnung und keine Rückfrage aus", async () => {
  const geschrieben: (string | null)[] = [];
  fenster.window = { formwerk: { speichern: async (_v: string, _d: Uint8Array, pfad: string | null) => (geschrieben.push(pfad), pfad) } };
  try {
    frisch();
    const p = projektJson(projektDatei(`Formwerk ${VERSION}`));
    const alt = zipSync({ "Metadata/formwerk.json": strToU8(JSON.stringify({ ...p, drucker: "bear-cht1.0", material: "PETG", objekte: p.objekte.map((o) => ({ ...o, drucker: "bear-cht1.0", material: "PETG" })) })) });
    assert.equal(await P.projektOeffnenAus({ name: "alt.3mf", pfad: "/p/alt.3mf", daten: alt }, { text: (n) => `alt.3mf geöffnet – ${n} Objekte` }), 1);
    assert.deepEqual([R.meldung.value, P.neuereVersion.value], [{ text: "alt.3mf geöffnet – 1 Objekte", art: "info" }, null]);
    assert.equal((await R.starten("datei.speichern")).status, "fertig");
    assert.deepEqual([geschrieben, P.ueberschreibenFrage.value], [["/p/alt.3mf"], null], "gespeichert ohne Rückfrage");
  } finally {
    delete fenster.window;
    frisch();
  }
});

// ── Dateien: verspätete Antworten, Sitzung ohne App2, Notsicherung ──────────────────────────
// Die Fehlergrenze um App2 (ui/Fehlergrenze.tsx) mit der echten Sitzungsablage. Scheitert App2, bleibt von der
// Oberfläche, was start.tsx tut (sitzungStarten), und die Ersatzansicht.
const F = await import("../src/app/ui/Fehlergrenze.tsx");
// Fehlergrenze ohne DOM: der Stand liegt im Objekt, setState mischt ihn ein (wie in kernband-ui-test)
function grenze(o: { neuLaden?: () => void } = {}) {
  const g = new F.Fehlergrenze({ fristMs: 3000, ...o });
  g.state = { kaputt: true, sicherung: "offen" };
  g.setState = ((s: Partial<typeof g.state>) => void Object.assign(g.state, s)) as typeof g.setState;
  return g;
}
// Knopf der Ersatzansicht über seine Test-Id – sein onClick
function knopfVon(v: unknown, id: string): (() => void) | null {
  if (Array.isArray(v)) {
    for (const x of v) {
      const f = knopfVon(x, id);
      if (f) return f;
    }
    return null;
  }
  if (!v || typeof v !== "object" || !("props" in v)) return null;
  const p = (v as { props: Record<string, unknown> }).props;
  return p["data-testid"] === id ? (p.onClick as () => void) : knopfVon(p.children, id);
}
// Bis die Bedingung (auch eine, die Dateien liest) gilt – höchstens rund 3 s
async function bisGilt(bedingung: () => Promise<boolean> | boolean, was: string) {
  for (let i = 0; i < 600; i++) {
    if (await bedingung()) return;
    await new Promise((ok) => setTimeout(ok, 5));
  }
  assert.fail(`${was}: nicht eingetreten`);
}

await test("Dateien: kommt die Antwort auf eine Entscheidung erst nach ihrer Frist doch noch (der Hauptprozess war belegt), gilt ihre Marke – der Ersatz-Autosave wird mit ihr nachgeholt, und jeder weitere gelingt; die Meldung sagt, dass die Sicherung doch noch übernommen bzw. verworfen wurde, das Angebot bleibt bis zur nächsten Entscheidung", async () => {
  for (const wahl of ["wiederherstellen", "verwerfen"] as const) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    const fristen = { ...P.fristen };
    try {
      await halterAngeboten(nutzer);
      const w = P.wiederherstellung.peek()!;
      P.fristen.entscheidung = 100;
      // Wie im Hauptprozess (sitzung.cjs): alles der Reihe nach. Die Entscheidung dauert länger als die Frist der
      // Oberfläche (Durchschreiben auf einem langsamen Datenträger) – was danach kommt, wartet hinter ihr
      const t = tor();
      const echtEntscheiden = bruecke().sitzungEntscheiden as (k: string, x: string) => Promise<unknown>;
      const echtSchreiben = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
      let kette: Promise<unknown> = Promise.resolve();
      const nacheinander = <T,>(f: () => Promise<T>): Promise<T> => {
        const p = kette.then(f);
        kette = p.catch(() => {});
        return p;
      };
      let beantwortet = false;
      bruecke().sitzungEntscheiden = (k: string, x: string) =>
        nacheinander(async () => {
          await t.zu;
          return echtEntscheiden(k, x);
        }).finally(() => void (beantwortet = true));
      bruecke().sitzungSchreiben = (d: Uint8Array, i: string, m?: number) => nacheinander(() => echtSchreiben(d, i, m));
      if (wahl === "wiederherstellen") {
        assert.equal(await bis(P.wiederherstellen(), 3000, "Wiederherstellen"), true);
        assert.equal(R.meldung.value?.text, "Die Sicherung „Halter“ ließ sich nicht übernehmen: keine Antwort binnen 100 ms – sie bleibt und wird weiter angeboten");
        umbenennen(); // weitergearbeitet, während der Hauptprozess noch entscheidet (der Ersatz-Autosave wartet hinter ihm)
      } else {
        assert.equal(await bis(P.wiederherstellungVerwerfen(), 3000, "Verwerfen"), false);
        assert.equal(R.meldung.value?.text, "Die Sicherung „Halter“ ließ sich nicht verwerfen: keine Antwort binnen 100 ms – sie bleibt und wird weiter angeboten");
      }
      t.auf();
      await warte(() => beantwortet, `${wahl}: die späte Antwort ist da`);
      if (wahl === "wiederherstellen") {
        // Der Ersatz-Autosave kam mit der alten Marke hinter der Entscheidung an – abgewiesen, aber kein Fehlschlag des
        // Stands: mit der neuen gleich noch einmal, mit dem Stand von jetzt
        await bisGilt(async () => JSON.stringify(await namenIn(laufend(nutzer)).catch(() => [])) === JSON.stringify(["Ebene Halter geändert"]), "der Stand von jetzt ist gesichert");
        assert.deepEqual(R.meldung.value, { text: SPAET_UEBERNOMMEN("Halter"), art: "info" });
      } else {
        await new Promise((ok) => setTimeout(ok, 20));
        assert.deepEqual(R.meldung.value, { text: SPAET_VERWORFEN("Halter"), art: "info" });
        assert.equal(existsSync(wartend(nutzer, 1)), false, "im Hauptprozess verworfen");
        arbeiten("Neu", "Ebene Neu");
      }
      assert.equal(P.wiederherstellung.peek(), w, `${wahl}: das Angebot bleibt`);
      // Jeder weitere Autosave gelingt (mit der veralteten Marke wiese ihn der Hauptprozess ab)
      umbenennen();
      let gesichert = false;
      for (let i = 0; i < 200 && !gesichert; i++) if (!(gesichert = await P.autosaveJetzt())) await new Promise((ok) => setTimeout(ok, 10));
      assert.ok(gesichert, `${wahl}: der nächste Autosave gelingt`);
      // Was der Hauptprozess doch entschieden hat, zeigt die nächste Entscheidung: „nicht mehr vorhanden“, das Angebot geht
      assert.equal(await P.wiederherstellungVerwerfen(), false);
      assert.deepEqual([P.wiederherstellung.peek(), R.meldung.value?.art], [null, "fehler"]);
      assert.match(R.meldung.value?.text ?? "", /^Die Sicherung „Halter“ ist nicht mehr vorhanden/);
    } finally {
      Object.assign(P.fristen, fristen);
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

await test("Dateien: weist der Hauptprozess einen Autosave als veraltet ab, weil inzwischen eine neue Marke gilt (die Sitzung wurde neu gelesen), folgt gleich einer mit der neuen – ohne Fehlermeldung, ohne auf den Takt zu warten", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await starten(nutzer);
    arbeiten("Neu", "Ebene Neu");
    // Der Autosave ist unterwegs, aber noch nicht im Hauptprozess angekommen
    const t = tor();
    const echt = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
    const marken: (number | undefined)[] = [];
    bruecke().sitzungSchreiben = async (d: Uint8Array, i: string, m?: number) => {
      marken.push(m);
      if (marken.length === 1) await t.zu;
      return echt(d, i, m);
    };
    const autosave = P.autosaveJetzt();
    await warte(() => marken.length === 1, "der erste Autosave ist unterwegs");
    await P.sitzungPruefen(); // neue Marke
    t.auf();
    assert.equal(await autosave, false, "mit der alten Marke abgewiesen");
    await bisNamenIn(laufend(nutzer), ["Ebene Neu"], "der Stand von jetzt ist gleich danach gesichert");
    assert.equal(marken.length, 2);
    assert.notEqual(marken[0], marken[1], "der zweite kam mit der neuen Marke");
    assert.equal(R.meldung.value, null, "kein Fehlschlag des Stands – keine Meldung");
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: gilt beim Schreiben eines Autosaves schon eine neue Marke (die Sitzung wurde während des Serialisierens neu gelesen), geht der Stand nicht mit der alten hinaus – er wird gleich mit der neuen gesichert", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const bild = P.vorschaubildQuelle.holen;
  try {
    await starten(nutzer);
    arbeiten("Neu", "Ebene Neu");
    const t = tor();
    const b = bildHinterTor(t);
    const echt = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
    const marken: (number | undefined)[] = [];
    bruecke().sitzungSchreiben = (d: Uint8Array, i: string, m?: number) => (marken.push(m), echt(d, i, m));
    const autosave = P.autosaveJetzt();
    await warte(() => b.wartet, "der Autosave serialisiert noch");
    P.vorschaubildQuelle.holen = bild;
    await P.sitzungPruefen(); // neue Marke, während er serialisiert
    t.auf();
    assert.equal(await autosave, false, "mit der alten Marke wird nichts geschrieben");
    await bisNamenIn(laufend(nutzer), ["Ebene Neu"], "der Stand von jetzt ist gleich danach gesichert");
    assert.equal(marken.length, 1, "an den Hauptprozess ging nur der Autosave mit der neuen Marke");
    assert.equal(R.meldung.value, null);
  } finally {
    P.vorschaubildQuelle.holen = bild;
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: scheitert die Oberfläche schon beim ersten Zeichnen (App2 hängt nie ein), prüft der Start die Sitzung trotzdem – die Notsicherung wartet auf die Prüfung und lässt die Sicherung der vorigen Oberfläche unangetastet; scheitert die Prüfung (keine gültige Marke), sichert sie gar nicht", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    // Oberfläche 1: „Halter“, ungespeichert, Autosave
    await starten(nutzer);
    arbeiten("Halter", "Ebene Halter");
    assert.equal(await P.autosaveJetzt(), true);
    const standA = readFileSync(laufend(nutzer));
    // Sie stürzt ab, der Hauptprozess lädt sie neu (dieselbe Ablage) – die neue scheitert beim ersten Zeichnen: es läuft
    // nur, was start.tsx tut, und die Fehlergrenze
    frisch();
    let stop = P.sitzungStarten();
    assert.equal(await F.notsicherungSpeichern(), true, "gesichert – nach der Prüfung, mit ihrer Marke");
    assert.ok(readFileSync(wartend(nutzer, 1)).equals(standA), "die Sicherung der vorigen Oberfläche wartet bitgleich");
    assert.equal(P.wiederherstellung.peek()?.info.name, "Halter", "und wird angeboten");
    assert.equal(existsSync(laufend(nutzer)), false, "nichts ungespeichert: die Notsicherung räumt nur ihren eigenen Autosave weg");
    stop();
    // Oberfläche 2 arbeitet an „Zweiter“ (Autosave), lädt neu – und die Prüfung scheitert (die Brücke wirft): ohne
    // gültige Marke keine Notsicherung, der liegengebliebene Autosave bleibt, wie er ist
    arbeiten("Zweiter", "Ebene Zweiter");
    assert.equal(await P.autosaveJetzt(), true);
    const standB = readFileSync(laufend(nutzer));
    frisch();
    bruecke().sitzungLesen = async () => {
      throw new Error("Error invoking remote method 'sitzung-lesen': Error: kaputt");
    };
    stop = P.sitzungStarten();
    assert.equal(await F.notsicherungSpeichern(), false);
    assert.ok(readFileSync(laufend(nutzer)).equals(standB), "weder überschrieben noch weggeräumt");
    assert.ok(readFileSync(wartend(nutzer, 1)).equals(standA));
    stop();
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: ließ sich die Sitzung nicht prüfen (keine gültige Marke), räumt auch das Aufräumen der Oberfläche den Autosave nicht weg – er bleibt, wie er ist, und die Meldung sagt, dass die automatische Sicherung aus ist (auch nach einer früheren Meldung, wenn dazwischen eine Prüfung gelang; aber nur einmal, solange sie aus ist)", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await starten(nutzer);
    arbeiten("Zweiter", "Ebene Zweiter");
    assert.equal(await P.autosaveJetzt(), true);
    const stand = readFileSync(laufend(nutzer));
    // Neu geladen, nichts ungespeichert: sonst räumt die Oberfläche den Autosave ihrer Sitzung weg – aber ihre Prüfung scheitert
    frisch();
    const loeschen = bruecke().sitzungLoeschen as (m?: number) => Promise<void>;
    let geloescht = 0;
    bruecke().sitzungLoeschen = (m?: number) => (geloescht++, loeschen(m));
    bruecke().sitzungLesen = async () => {
      throw new Error("Error invoking remote method 'sitzung-lesen': Error: kaputt");
    };
    const stop = P.sitzungStarten();
    await P.sitzungPruefen().catch(() => {});
    await new Promise((ok) => setTimeout(ok, 50));
    stop();
    assert.equal(geloescht, 0, "ohne gültige Marke fragt die Oberfläche den Hauptprozess nicht einmal");
    assert.ok(readFileSync(laufend(nutzer)).equals(stand), "der Autosave liegt unverändert da");
    // Die Meldung sagt es – auch wenn sie in einer früheren Sitzungsprüfung schon kam: dazwischen war eine gelungen
    assert.deepEqual(R.meldung.value, { text: "Die automatische Sicherung ist aus: die letzte Sitzung ließ sich nicht prüfen – bitte von Hand speichern.", art: "warnung" });
    // Einmal, solange die Sicherung aus ist: scheitert die nächste Prüfung auch, kommt sie nicht noch einmal
    R.meldung.value = null;
    await P.sitzungPruefen();
    assert.equal(R.meldung.value, null, "keine zweite Meldung, solange keine Prüfung gelang");
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: zwei Sitzungsprüfungen überholen sich (die Antwort der ersten kommt zuletzt) – es gelten Marke und Angebot der zweiten: der Autosave wird nicht als veraltet abgewiesen, ein inzwischen entschiedenes Angebot kehrt nicht zurück", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await halterAngeboten(nutzer);
    // Die erste Prüfung ist im Hauptprozess gelesen (Angebot „Halter“), ihre Antwort bleibt hinter dem Tor
    const t = tor();
    const echt = bruecke().sitzungLesen as () => Promise<unknown>;
    let gelesen = false;
    bruecke().sitzungLesen = async () => {
      const s = await echt();
      gelesen = true;
      await t.zu;
      return s;
    };
    P.wiederherstellung.value = null;
    const erste = P.sitzungPruefen();
    await warte(() => gelesen, "die erste Prüfung ist gelesen");
    // Inzwischen ist über „Halter“ anderswo entschieden; die zweite Prüfung liest neu und antwortet sofort
    rmSync(join(nutzer, "autosave-vorher"), { recursive: true });
    bruecke().sitzungLesen = echt;
    await P.sitzungPruefen();
    assert.equal(P.wiederherstellung.peek(), null);
    t.auf();
    await erste;
    assert.equal(P.wiederherstellung.peek(), null, "das Angebot der überholten Prüfung kommt nicht zurück");
    // gesichert wird mit der Marke der zweiten
    R.meldung.value = null;
    arbeiten("Neu", "Ebene Neu");
    assert.equal(await P.autosaveJetzt(), true);
    assert.deepEqual([await namenIn(laufend(nutzer)), R.meldung.value], [["Ebene Neu"], null]);
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: eine Sitzungsprüfung, die erst antwortet, nachdem eine spätere gescheitert ist, setzt nichts mehr – die Sitzung gilt nicht als geprüft: das Aufräumen unterbleibt, der Autosave bleibt liegen", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await starten(nutzer);
    arbeiten("Zweiter", "Ebene Zweiter");
    assert.equal(await P.autosaveJetzt(), true);
    const stand = readFileSync(laufend(nutzer));
    frisch(); // nichts ungespeichert: ist die Sitzung geprüft, räumt die Oberfläche ihren Autosave weg
    const loeschen = bruecke().sitzungLoeschen as (m?: number) => Promise<void>;
    let geloescht = 0;
    bruecke().sitzungLoeschen = (m?: number) => (geloescht++, loeschen(m));
    // Die erste Prüfung (die des Starts) hängt und wäre in Ordnung; die zweite scheitert
    const t = tor();
    let aufrufe = 0;
    bruecke().sitzungLesen = async () => {
      if (++aufrufe === 1) {
        await t.zu;
        return { marke: 7, angebot: null };
      }
      throw new Error("Error invoking remote method 'sitzung-lesen': Error: kaputt");
    };
    const stop = P.sitzungStarten();
    await P.sitzungPruefen();
    t.auf();
    await new Promise((ok) => setTimeout(ok, 50));
    stop();
    assert.equal(aufrufe, 2);
    assert.equal(geloescht, 0, "die überholte Prüfung gibt der Oberfläche keine gültige Marke");
    assert.ok(readFileSync(laufend(nutzer)).equals(stand), "der Autosave liegt unverändert da");
  } finally {
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: scheitert eine überholte Sitzungsprüfung erst, nachdem eine spätere gelungen ist, behält die Oberfläche deren Marke und meldet nicht, die automatische Sicherung sei aus – der nächste Autosave geht mit der Marke hinaus", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const warnen = console.warn;
  try {
    await starten(nutzer);
    const echt = bruecke().sitzungLesen as () => Promise<{ marke?: number }>;
    const t = tor();
    let aufrufe = 0;
    let markeZweite: number | undefined;
    bruecke().sitzungLesen = async () => {
      if (++aufrufe === 1) {
        await t.zu;
        throw new Error("Error invoking remote method 'sitzung-lesen': Error: kaputt");
      }
      const s = await echt();
      markeZweite = s.marke;
      return s;
    };
    const erste = P.sitzungPruefen(); // hängt und scheitert zuletzt
    await P.sitzungPruefen();
    const protokoll: string[] = [];
    console.warn = (...x: unknown[]) => void protokoll.push(x.map(String).join(" "));
    t.auf();
    await erste;
    console.warn = warnen;
    assert.equal(typeof markeZweite, "number");
    // Die spätere Prüfung ist gelungen, die Sicherung läuft: weder die Meldung noch das Protokoll sagen etwas anderes
    assert.equal(R.meldung.value, null, "keine Meldung „Die automatische Sicherung ist aus …“");
    assert.deepEqual(protokoll.filter((z) => /keine automatische Sicherung/.test(z)), [], "keine Protokollzeile „keine automatische Sicherung“");
    const schreiben = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
    const marken: (number | undefined)[] = [];
    bruecke().sitzungSchreiben = (d: Uint8Array, i: string, m?: number) => (marken.push(m), schreiben(d, i, m));
    arbeiten("Neu", "Ebene Neu");
    assert.equal(await P.autosaveJetzt(), true);
    assert.deepEqual(marken, [markeZweite], "die Marke der gelungenen Prüfung, nicht „keine“");
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Neu"]);
  } finally {
    console.warn = warnen;
    R.meldung.value = null;
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: die Notsicherung wartet einen laufenden Autosave ab (er schreibt seinen älteren Stand) und sichert danach den jetzigen – auch vor dem Neuladen, innerhalb der Frist der Ersatzansicht", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const bild = P.vorschaubildQuelle.holen;
  try {
    await starten(nutzer);
    for (const weg of ["Notsicherung", "Neu laden"] as const) {
      arbeiten("Halter", "Ebene Halter");
      const t = tor();
      const b = bildHinterTor(t);
      const autosave = P.autosaveJetzt();
      await warte(() => b.wartet, `${weg}: der Autosave wartet aufs Vorschaubild`);
      umbenennen(); // per Fern weitergearbeitet, während er schreibt
      let fertig = false;
      let geladen = 0;
      const g = grenze({ neuLaden: () => void geladen++ });
      const not = weg === "Notsicherung" ? F.notsicherungSpeichern().then((ja) => ((fertig = true), ja)) : null;
      if (weg === "Neu laden") knopfVon(g.render(), "fehlergrenze-neu-laden")!();
      await new Promise((ok) => setTimeout(ok, 30));
      assert.deepEqual([fertig, geladen], [false, 0], `${weg}: wartet auf den laufenden Autosave, statt gleich aufzugeben`);
      t.auf();
      assert.equal(await autosave, true, `${weg}: der laufende schreibt seinen Stand`);
      if (not) assert.equal(await not, true);
      else await warte(() => geladen === 1, "danach neu geladen");
      assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Halter geändert"], `${weg}: danach der jetzige Stand`);
      P.vorschaubildQuelle.holen = bild;
    }
  } finally {
    P.vorschaubildQuelle.holen = bild;
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: ein Befehl, der Schritte übernimmt und auf den nächsten Klick wartet (wie Trimmen), hält Autosave und Notsicherung nicht auf – gesichert wird der zuletzt übernommene Stand; nur solange der Befehl rechnet, wird nicht gesichert, und was dabei nicht drankam, folgt von selbst, sobald er wieder wartet", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const Reg = await import("../src/befehle/register.ts");
  const id = "kurven.trimmen";
  const echt = Reg.befehl(id)!.ausfuehren!;
  const punkt = { art: "punkt", punkt: { p: [0, 0, 0] } } as never;
  let lauf: Promise<unknown> | null = null;
  try {
    await starten(nutzer);
    arbeiten("Skizze", "Ebene 0");
    assert.equal(await P.autosaveJetzt(), true);
    // Aufbau wie das Trimmen: je Klick ein übernommener Schritt, dann die nächste Frage; vor dem Schritt rechnet er
    let rechnen: ReturnType<typeof tor> | null = null;
    let rechnet = false;
    Reg.ausfuehrungSetzen(id, async (k) => {
      for (let i = 1; ; i++) {
        if (rechnen) {
          rechnet = true;
          await rechnen.zu;
          rechnet = false;
        }
        Z.uebernehmen(`Trimmen ${i}`, mitEbenen("Ebene 0", ...Array.from({ length: i }, (_, j) => `Schritt ${j + 1}`)));
        const r = await k.frage({ hinweis: "Nächste Kurve wählen", punkt: true, felder: [], fertigErlaubt: true } as never);
        if (r.art === "fertig") return;
      }
    });
    lauf = R.starten(id);
    await warte(() => R.anforderung.value !== null, "Frage");
    for (let i = 0; i < 3; i++) {
      const f = R.anforderung.value!;
      f.beantworten(punkt);
      await warte(() => R.anforderung.value !== null && R.anforderung.value !== f, "nächste Frage");
    }
    assert.deepEqual([R.aktiv.value?.id, P.ungespeichert.value], [id, true]);
    // Der Befehl wartet auf den Klick: der übernommene Stand wird gesichert – vom Takt wie von der Notsicherung
    assert.equal(await P.autosaveJetzt(), true, "Autosave, während der Befehl wartet");
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene 0", "Schritt 1", "Schritt 2", "Schritt 3", "Schritt 4"]);
    const f = R.anforderung.value!;
    f.beantworten(punkt);
    await warte(() => R.anforderung.value !== null && R.anforderung.value !== f, "nächste Frage");
    assert.equal(await P.autosaveNachsichern(), true, "Notsicherung, während der Befehl wartet");
    assert.deepEqual((await namenIn(laufend(nutzer))).length, 6);
    // Der Befehl rechnet: kein Autosave, bis er wieder wartet – dann folgt der aufgeschobene von selbst, ohne den Takt
    rechnen = tor();
    R.anforderung.value!.beantworten(punkt);
    await warte(() => rechnet, "der Befehl rechnet");
    assert.equal(await P.autosaveJetzt(), false, "nicht, solange der Befehl rechnet");
    assert.deepEqual((await namenIn(laufend(nutzer))).length, 6);
    rechnen.auf();
    rechnen = null;
    await bisNamenIn(laufend(nutzer), ["Ebene 0", "Schritt 1", "Schritt 2", "Schritt 3", "Schritt 4", "Schritt 5", "Schritt 6"], "der aufgeschobene Autosave folgt, sobald der Befehl wieder wartet");
    await warte(() => P.autosaveStand.peek()?.info.objekte === 7, "als Autosave gemerkt");
  } finally {
    R.abbrechen();
    await lauf;
    Reg.ausfuehrungSetzen(id, echt);
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: bekommt ein wartender Befehl eine Eingabe, während der Autosave noch auf die Sitzungsprüfung wartet, wird der Autosave nur aufgeschoben – sobald der Befehl wieder wartet, folgt er von selbst mit dem Stand von dann, nicht erst mit dem nächsten Takt (und nur einmal)", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const Reg = await import("../src/befehle/register.ts");
  const id = "kurven.trimmen";
  const echt = Reg.befehl(id)!.ausfuehren!;
  const punkt = { art: "punkt", punkt: { p: [0, 0, 0] } } as never;
  let lauf: Promise<unknown> | null = null;
  try {
    await starten(nutzer);
    arbeiten("Skizze", "Ebene 0");
    // Aufbau wie das Trimmen: je Klick ein übernommener Schritt, dann die nächste Frage; vor dem Schritt rechnet er
    let rechnen: ReturnType<typeof tor> | null = null;
    let rechnet = false;
    Reg.ausfuehrungSetzen(id, async (k) => {
      for (let i = 1; ; i++) {
        if (rechnen) {
          rechnet = true;
          await rechnen.zu;
          rechnet = false;
        }
        Z.uebernehmen(`Trimmen ${i}`, mitEbenen("Ebene 0", ...Array.from({ length: i }, (_, j) => `Schritt ${j + 1}`)));
        const r = await k.frage({ hinweis: "Nächste Kurve wählen", punkt: true, felder: [], fertigErlaubt: true } as never);
        if (r.art === "fertig") return;
      }
    });
    lauf = R.starten(id);
    await warte(() => R.anforderung.value !== null, "Frage");
    // Die Sitzung wird neu geprüft, ihre Antwort steht aus: der Autosave beginnt, während der Befehl wartet, und wartet
    // auf die Prüfung
    const t = tor();
    const lesen = bruecke().sitzungLesen as () => Promise<unknown>;
    bruecke().sitzungLesen = async () => {
      await t.zu;
      return lesen();
    };
    const pruefung = P.sitzungPruefen();
    const schreiben = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
    let geschrieben = 0;
    bruecke().sitzungSchreiben = (d: Uint8Array, i: string, m?: number) => (geschrieben++, schreiben(d, i, m));
    const autosave = P.autosaveJetzt();
    // Inzwischen klickt der Nutzer: als die Prüfung antwortet, rechnet der Befehl
    rechnen = tor();
    R.anforderung.value!.beantworten(punkt);
    await warte(() => rechnet, "der Befehl rechnet");
    t.auf();
    await pruefung;
    assert.equal(await autosave, false, "nicht, solange der Befehl rechnet");
    assert.equal(geschrieben, 0);
    // Der Befehl wartet wieder: der aufgeschobene Autosave folgt von selbst, mit dem Stand von jetzt
    rechnen.auf();
    rechnen = null;
    await bisNamenIn(laufend(nutzer), ["Ebene 0", "Schritt 1", "Schritt 2"], "der aufgeschobene Autosave folgt, sobald der Befehl wieder wartet");
    await warte(() => P.autosaveStand.peek()?.info.objekte === 3, "als Autosave gemerkt");
    assert.equal(geschrieben, 1);
    // Damit ist er erledigt: die nächste Eingabe (der Befehl übernimmt und wartet wieder) sichert nicht noch einmal von selbst
    const f = R.anforderung.value!;
    f.beantworten(punkt);
    await warte(() => R.anforderung.value !== null && R.anforderung.value !== f, "nächste Frage");
    for (let i = 0; i < 20 && geschrieben === 1; i++) await new Promise((ok) => setTimeout(ok, 10));
    assert.deepEqual([geschrieben, objektNamen().length], [1, 4], "ohne neuen Aufschub kein weiteres Schreiben");
  } finally {
    R.abbrechen();
    await lauf;
    Reg.ausfuehrungSetzen(id, echt);
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

// ── Dateien: Autosave während Fern-Abläufen, die zur Marke zurücksetzen ─────────────────────────────────────────────
// Probelauf (pruefen), scheiternder Stapel, Stopp im Live-Modus und Rezept-Abweisung übernehmen Schritte und setzen danach
// zur Marke von vorher zurück – diese Stände sind nie übernommen. Wird der Autosave fällig, während so ein Fern-Aufruf
// läuft, sichert er nur den Stand von vorher – noch während des Aufrufs, sobald kein Befehl rechnet, falls die Arbeit davor
// noch nicht gesichert ist – und danach den zurückgesetzten: kein Schreiben trägt einen Zwischenstand, und nach einem
// Absturz wird der Stand von vorher angeboten. Die Aufrufe gehen über den echten Verteiler; der Rahmen übernimmt die
// Schritte eines Fern-Befehls mit der Herkunft „fern“ wie in der App (nur über solche Schritte setzt ein Ablauf zurück).
const { methodenBefehlAnmelden } = await import("../src/fern/methoden-befehl.ts");
const { methodenStapelAnmelden } = await import("../src/fern/methoden-stapel.ts");
const { methodenRezeptAnmelden } = await import("../src/fern/methoden-rezept.ts");
const { liveHakenSetzen } = await import("../src/fern/verteiler.ts");
const Live = await import("../src/fern/live.ts");
const Befehle = await import("../src/befehle/register.ts");
methodenBefehlAnmelden();
methodenStapelAnmelden();
methodenRezeptAnmelden();
// Steht für einen beliebigen Befehl – die Tests setzen seine Ausführung (probeBefehl) und danach die alte zurück
const PROBE_BEFEHL = "kurven.trimmen";
const rahmenWieInDerApp = () =>
  R.rahmenEinrichten({ kern: Z.k, zustand: () => Z.zustand.peek(), uebernehmen: (n, z, o) => Z.mitHerkunft(R.aktiv.peek()?.quelle === "fern" ? { quelle: "fern", client: "test" } : { quelle: "nutzer" }, () => Z.uebernehmen(n, z, false, o)) });
const rahmenDieserTests = () => R.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => Z.zustand.peek() as Zustand, uebernehmen: () => {} });
// Lauf i des Befehls rechnet, bis tore[i] aufgeht (ohne Tor gar nicht), und übernimmt dann staende[i] – steht dort ein
// Fehler, scheitert er. `rechnet`: der Lauf, der gerade rechnet (−1: keiner)
function probeBefehl(staende: (Zustand | Error)[], tore: Partial<Record<number, ReturnType<typeof tor>>> = {}) {
  const lauf = { n: 0, rechnet: -1 };
  Befehle.ausfuehrungSetzen(PROBE_BEFEHL, async (k) => {
    const i = lauf.n++;
    const t = tore[i];
    if (t) {
      lauf.rechnet = i;
      try {
        await new Promise<void>((ok, nein) => {
          k.signal.addEventListener("abort", () => nein(k.signal.reason), { once: true });
          void t.zu.then(ok);
        });
      } finally {
        lauf.rechnet = -1;
      }
    }
    const s = staende[i];
    if (!s || s instanceof Error) throw s ?? new Error("kein Stand für diesen Lauf");
    k.uebernehmen(`Probe ${i + 1}`, s);
  });
  return lauf;
}
const namenJson = (d: Uint8Array): string[] => projektJson(d).objekte.map((o) => String(o.name));
// Die Namen jeder Sicherung, die an den Hauptprozess geht
function schreibenAufzeichnen(): string[][] {
  const liste: string[][] = [];
  const echt = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
  bruecke().sitzungSchreiben = (d: Uint8Array, i: string, m?: number) => (liste.push(namenJson(d)), echt(d, i, m));
  return liste;
}
// Ungespeichertes Projekt „Teil“: gesichert ist „Ebene 0“, danach hat der Nutzer „Ebene 1“ angelegt (noch nicht gesichert)
const VORHER = ["Ebene 0", "Ebene 1"];
async function teilMitArbeit(nutzer: string) {
  await starten(nutzer);
  arbeiten("Teil", "Ebene 0");
  assert.equal(await P.autosaveJetzt(), true);
  Z.uebernehmen("Ebene", mitEbenen(...VORHER));
}
// Nach dem Ablauf: zurückgesetzt, der aufgeschobene Autosave hat den Stand von vorher gesichert (nicht erst der nächste
// Takt), keine Sicherung trug einen Zwischenstand („Probe …“) – und nach einem Absturz wird der Stand von vorher angeboten
async function vorherGesichert(nutzer: string, geschrieben: string[][], was: string, vorher = VORHER) {
  assert.deepEqual(objektNamen(), vorher, `${was}: zurückgesetzt`);
  // die Namen aus der Datei selbst (ohne Kern: das Rezept-Teil ist ein Körper)
  const aufDerPlatte = () => {
    try {
      return JSON.stringify(namenJson(readFileSync(laufend(nutzer))));
    } catch {
      return null; // noch keine (oder eine halb geschriebene) Datei
    }
  };
  for (let i = 0; i < 300 && aufDerPlatte() !== JSON.stringify(vorher); i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(aufDerPlatte(), JSON.stringify(vorher), `${was}: der aufgeschobene Autosave folgt mit dem zurückgesetzten Stand`);
  await warte(() => P.autosaveStand.peek()?.info.objekte === vorher.length, `${was}: als Autosave gemerkt`);
  assert.deepEqual(geschrieben.filter((n) => n.some((x) => x.startsWith("Probe"))), [], `${was}: keine Sicherung trägt einen Zwischenstand`);
  await starten(nutzer);
  const w = P.wiederherstellung.peek();
  assert.deepEqual(w && namenJson(w.daten), vorher, `${was}: nach einem Absturz angeboten`);
}
type FernFehlerBild = { kuerzel?: string; message?: string; daten?: { zurueckgesetzt?: boolean } };
const fehlerVon = (p: Promise<unknown>): Promise<FernFehlerBild | null> => p.then(() => null, (f: FernFehlerBild) => f);

await test("Dateien: wird der Autosave während eines Probelaufs per Fern (pruefen: true) fällig, sichert er nie dessen Stand – während sein Befehl rechnet, wird er aufgeschoben (befehl.ausfuehren, stapel.ausfuehren); danach, während der Probelauf sein Ergebnis baut, sichern Takt und Notsicherung sofort den Stand von vorher, ohne auf ihn zu warten; nach dem Zurücksetzen gesichert und nach einem Absturz angeboten wird der Stand von vorher", async () => {
  for (const weg of ["befehl.ausfuehren", "stapel.ausfuehren", "Takt, während der Probelauf sein Ergebnis baut", "Notsicherung, während der Probelauf sein Ergebnis baut"] as const) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
    const kern = Z.k();
    rahmenWieInDerApp();
    const t = tor();
    try {
      await teilMitArbeit(nutzer);
      const geschrieben = schreibenAufzeichnen();
      if (weg === "befehl.ausfuehren" || weg === "stapel.ausfuehren") {
        const lauf = probeBefehl([mitEbenen(...VORHER, "Probe")], { 0: t });
        const r = weg === "befehl.ausfuehren" ? fern(weg, { id: PROBE_BEFEHL, pruefen: true }) : fern(weg, { pruefen: true, schritte: [{ befehl: PROBE_BEFEHL }] });
        await warte(() => lauf.rechnet === 0, `${weg}: der Befehl des Probelaufs rechnet`);
        assert.equal(await P.autosaveJetzt(), false, `${weg}: der Takt kommt, während er rechnet – aufgeschoben`);
        t.auf();
        assert.ok(((await r).warnungen as string[]).includes("Probelauf – zurückgesetzt, nichts übernommen"), weg);
      } else {
        // Der Probelauf übernimmt eine Kurve; sein Ergebnis nennt danach die Regionen, und die rechnet der Kern, bis das Tor
        // aufgeht. In dieser Zeit kommen Takt bzw. Notsicherung: kein Befehl rechnet, aber der Probelauf setzt gleich zurück
        let regionenGefragt = false;
        Z.kernSetzen({
          anfrage: async (art: string, d: unknown, o: unknown) => {
            if (art === "schreiben") return { daten: strToU8("brep"), format: "brep-text", flaechenTags: [], kantenTags: [] };
            if (art !== "regionen") return kern.anfrage(art as never, d as never, o as never);
            regionenGefragt = true;
            await t.zu;
            return { regionen: [] };
          },
        } as unknown as KernV2);
        // je Fall ein eigenes Handle – die Regionen derselben Kurven merkt sich die Oberfläche (dann fragte sie den Kern nicht)
        const kurve = { id: "k1", name: "Probe", art: "kurve", handle: weg.startsWith("Takt") ? 7 : 8, platzierung: S.EINHEIT, sichtbar: true, gesperrt: false, ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } } as unknown as SzObjekt;
        const z = mitEbenen(...VORHER);
        probeBefehl([{ ...z, szene: { ...z.szene, objekte: new Map([...z.szene.objekte, ["k1", kurve]]) } }]);
        const r = fern("befehl.ausfuehren", { id: PROBE_BEFEHL, pruefen: true });
        await warte(() => regionenGefragt, "der Probelauf baut sein Ergebnis");
        assert.deepEqual([R.aktiv.peek(), objektNamen()], [null, [...VORHER, "Probe"]]);
        // Neu laden und Schließen warten nur kurz auf die Notsicherung: sie wartet nicht auf den Probelauf, sondern sichert
        // sofort den zuletzt übernommenen Stand – den von vorher, mit der Arbeit des Nutzers. Ebenso der Takt in dieser Lücke:
        // die Arbeit davor ist noch nicht gesichert
        if (weg.startsWith("Takt")) assert.equal(await P.autosaveJetzt(), true, "der Takt sichert sofort");
        else assert.equal(await F.notsicherungSpeichern(), true, "die Notsicherung sichert sofort");
        assert.deepEqual(await namenIn(laufend(nutzer)), VORHER, `${weg}: den Stand von vorher, ohne den Probelauf`);
        t.auf();
        assert.ok(((await r).warnungen as string[]).includes("Probelauf – zurückgesetzt, nichts übernommen"), weg);
      }
      await vorherGesichert(nutzer, geschrieben, weg);
    } finally {
      t.auf(); // wartet ein Fern-Aufruf noch am Tor, endet er (sonst hielte er die Sperre)
      if (Z.k() !== kern) Z.kernSetzen(kern);
      Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
      rahmenDieserTests();
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

await test("Dateien: scheitert ein Stapel per Fern und setzt zurück, sichert ein Autosave, der währenddessen fällig wurde, nur den Stand von vorher, nie den Zwischenstand", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  rahmenWieInDerApp();
  const t = tor();
  try {
    await teilMitArbeit(nutzer);
    const geschrieben = schreibenAufzeichnen();
    // Schritt 1 rechnet, bis das Tor aufgeht, und übernimmt „Probe 1“; Schritt 2 scheitert
    const lauf = probeBefehl([mitEbenen(...VORHER, "Probe 1"), new Error("Probe gescheitert")], { 0: t });
    const r = fehlerVon(fern("stapel.ausfuehren", { schritte: [{ befehl: PROBE_BEFEHL }, { befehl: PROBE_BEFEHL }] }));
    await warte(() => lauf.rechnet === 0, "Schritt 1 rechnet");
    assert.equal(await P.autosaveJetzt(), false, "der Takt kommt, während Schritt 1 rechnet – aufgeschoben");
    t.auf();
    const f = await r;
    assert.deepEqual([f?.kuerzel, f?.daten?.zurueckgesetzt], ["stapel_fehler", true], f?.message);
    await vorherGesichert(nutzer, geschrieben, "scheiternder Stapel");
  } finally {
    t.auf(); // wartet ein Fern-Aufruf noch am Tor, endet er (sonst hielte er die Sperre)
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Stopp im Live-Modus – stoppt der Nutzer einen Stapel, während er rechnet, sichert ein Autosave, der dabei fällig wurde, nur den Stand von vorher; wurde in einer Pause gesichert (der Nutzer ist dran) oder schreibt der Autosave noch, wird nach dem Stopp gleich der zurückgesetzte Stand gesichert", async () => {
  for (const weg of ["Stopp beim Rechnen", "Stopp in der Pause", "Stopp in der Pause, der Autosave schreibt noch"] as const) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
    const bild = P.vorschaubildQuelle.holen;
    const bildTor = tor();
    rahmenWieInDerApp();
    liveHakenSetzen(Live.liveVerteilerHaken);
    const t = tor();
    try {
      await teilMitArbeit(nutzer);
      const geschrieben = schreibenAufzeichnen();
      let autosave: Promise<boolean> | null = null;
      // Schritt 1 übernimmt „Probe 1“, Schritt 2 „Probe 2“; es rechnet Schritt 2 (Stopp beim Rechnen) bzw. Schritt 1, während
      // der Nutzer anhält – vor Schritt 2 wartet der Stapel dann an der Pause
      const lauf = probeBefehl([mitEbenen(...VORHER, "Probe 1"), mitEbenen(...VORHER, "Probe 1", "Probe 2")], weg === "Stopp beim Rechnen" ? { 1: t } : { 0: t });
      const r = fehlerVon(fern("stapel.ausfuehren", { schritte: [{ befehl: PROBE_BEFEHL }, { befehl: PROBE_BEFEHL }] }));
      if (weg === "Stopp beim Rechnen") {
        await warte(() => lauf.rechnet === 1 && objektNamen().includes("Probe 1"), "Schritt 1 ist übernommen, Schritt 2 rechnet");
        assert.equal(await P.autosaveJetzt(), false, "der Takt kommt, während Schritt 2 rechnet – aufgeschoben");
      } else {
        await warte(() => lauf.rechnet === 0, "Schritt 1 rechnet");
        Live.livePauseSetzen("nutzer");
        t.auf();
        await warte(() => Live.liveGehalten.peek() > 0, "der Stapel wartet an der Pause");
        assert.deepEqual(objektNamen(), [...VORHER, "Probe 1"]);
        if (weg === "Stopp in der Pause") {
          assert.equal(await P.autosaveJetzt(), true, "in der Pause ist der Nutzer dran: gesichert wird");
          geschrieben.length = 0; // gezählt wird ab dem Stopp
        } else {
          const b = bildHinterTor(bildTor);
          autosave = P.autosaveJetzt();
          await warte(() => b.wartet, "der Autosave der Pause wartet aufs Vorschaubild");
        }
      }
      Live.liveStopp();
      const f = await r;
      assert.deepEqual([f?.kuerzel, f?.daten?.zurueckgesetzt], ["gestoppt", true], `${weg}: ${f?.message}`);
      if (autosave) {
        // Erst jetzt schreibt er den Stand der Pause zu Ende – gleich danach folgt der zurückgesetzte
        bildTor.auf();
        assert.equal(await autosave, true);
        geschrieben.length = 0;
      }
      await vorherGesichert(nutzer, geschrieben, weg);
    } finally {
      t.auf(); // wartet ein Fern-Aufruf noch am Tor, endet er (sonst hielte er die Sperre)
      bildTor.auf();
      P.vorschaubildQuelle.holen = bild;
      Live.liveFreigeben();
      Live.livePause.value = null;
      liveHakenSetzen(null);
      Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
      rahmenDieserTests();
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

await test("Dateien: macht ein Fern-Befehl ein Rezept-Teil flach (ohne rezept: …) und wird deshalb zurückgesetzt, sichert ein Autosave, der währenddessen fällig wurde, nur den Stand von vorher – mit dem Rezept-Teil, wie es war", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  const kern = Z.k();
  rahmenWieInDerApp();
  // Das Rezept-Teil ist ein Körper: der Kern-Ersatz schreibt hier auch sein Shape (ausgeblendet braucht es kein Netz)
  Z.kernSetzen({ anfrage: (art: string, d: unknown, o: unknown) => (art === "schreiben" ? Promise.resolve({ daten: strToU8("brep"), format: "brep-text", flaechenTags: [], kantenTags: [] }) : kern.anfrage(art as never, d as never, o as never)) } as unknown as KernV2);
  const t = tor();
  try {
    await starten(nutzer);
    const rezept = { id: "r1", name: "Halter", version: 1, parameter: [], schritte: [{ befehl: "koerper.quader" }], ergebnis: ["$k"], quelle: { client: "test", datum: "2026-11-23T08:00:00.000Z" } };
    const teil = { id: "t1", name: "Halter", art: "koerper", handle: 1, platzierung: S.EINHEIT, sichtbar: false, gesperrt: false, druckbar: true, flaechenFarben: [], erzeuger: { art: "rezept", version: 1, parameter: { rezept: "r1", ergebnis: "$k", lage: "[]" } } } as unknown as SzObjekt;
    const mitTeil = (o: SzObjekt, ...ebenen: string[]): Zustand => {
      const z = mitEbenen(...ebenen);
      return { ...z, szene: { ...z.szene, objekte: new Map([["t1", o], ...z.szene.objekte]), rezepte: [rezept] } as unknown as Zustand["szene"] };
    };
    Z.laden(mitTeil(teil, "Ebene 0"));
    P.projektName.value = "Teil";
    P.gespeicherterZustand.value = null;
    assert.equal(await P.autosaveJetzt(), true);
    Z.uebernehmen("Ebene", mitTeil(teil, "Ebene 0", "Ebene 1"));
    const vorher = ["Halter", "Ebene 0", "Ebene 1"];
    const geschrieben = schreibenAufzeichnen();
    // Der Befehl macht das Teil flach (ohne Erzeuger) – ohne rezept: "loesen" weist der Rezept-Haken das ab
    const lauf = probeBefehl([mitTeil({ ...teil, name: "Probe (flach)", erzeuger: undefined } as unknown as SzObjekt, "Ebene 0", "Ebene 1")], { 0: t });
    const r = fehlerVon(fern("befehl.ausfuehren", { id: PROBE_BEFEHL }));
    await warte(() => lauf.rechnet === 0, "der Befehl rechnet");
    assert.equal(await P.autosaveJetzt(), false, "der Takt kommt, während er rechnet – aufgeschoben");
    t.auf();
    const f = await r;
    assert.deepEqual([f?.kuerzel, f?.daten?.zurueckgesetzt], ["verboten", true], f?.message);
    await vorherGesichert(nutzer, geschrieben, "Rezept-Abweisung", vorher);
  } finally {
    t.auf(); // wartet ein Fern-Aufruf noch am Tor, endet er (sonst hielte er die Sperre)
    if (Z.k() !== kern) Z.kernSetzen(kern);
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

// ── Dateien: Autosave während eigener Abläufe des Nutzers – und die Notsicherung mitten in einem Ablauf ─────────────────
// Das eigene Abspielen eines Rezepts – „Weiteres Teil“ (Kontextmenü, Regal, Befehlssuche), „Ins Projekt holen“ aus dem
// Regal, neue Werte im Panel, die Direktbearbeitung („Ja – ins Rezept“) und die Probe beim Beenden einer Aufnahme – rechnet
// dieselben Stapel wie per Fern, aber ohne Fern-Aufruf. Auch dabei trägt kein Schreiben einen Stand, den der Ablauf noch
// verwerfen kann: gesichert und nach einem Absturz angeboten wird der Stand davor oder das Ergebnis. Das Rezept zeichnet in
// Schritt 1 eine Kurve – ein Zwischenobjekt; das Ergebnis des Schritts nennt ihre Regionen, und die rechnet der Kern: eine
// Lücke, in der kein Befehl rechnet – und legt in Schritt 2 den Körper an. Verglichen werden die Stände mit Kurven und
// Körpern samt Handle: ein Neu-Abspielen ändert die Form, nicht den Namen.
const { createHash } = await import("node:crypto");
const Aktionen = await import("../src/rezepte/aktionen.ts");
const Direkt = await import("../src/rezepte/direkt.ts");
const Aufnahme = await import("../src/fern/methoden-rezept-aufnahme.ts");
const RezeptFern = await import("../src/fern/methoden-rezept.ts");
Aufnahme.aufnahmeAnmelden();
(await import("../src/erzeuger/rezept/befehl.ts")).rezeptErzeugerAnmelden(); // Rezept-Teile sind bearbeitbar wie in der App
// Kern-Ersatz für Kurven und Körper: schreibt je Handle eigene Bytes (die Sicherung nennt ihren Hash, handleVonHash führt
// zurück); die n-te Regionen-Anfrage wartet an regionenTore[n], falls dort ein Tor steht
const handleVonHash = new Map<string, number>();
function formenKern(kern: KernV2) {
  const st = { regionenTore: [] as (ReturnType<typeof tor> | undefined)[], regionenGefragt: 0 };
  Z.kernSetzen({
    anfrage: async (art: string, d: unknown, o: unknown) => {
      if (art === "schreiben") {
        const h = (d as { handle: number }).handle;
        const daten = strToU8(`brep ${h}`);
        handleVonHash.set(createHash("sha256").update(daten).digest("hex"), h);
        return { daten, format: "brep-text", flaechenTags: [], kantenTags: [] };
      }
      if (art === "regionen") {
        const t = st.regionenTore[st.regionenGefragt++];
        if (t) await t.zu;
        return { regionen: [] };
      }
      return kern.anfrage(art as never, d as never, o as never);
    },
  } as unknown as KernV2);
  return st;
}
const EBENE_Z = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
// ausgeblendet: der Autosave braucht für den Körper dann kein Netz vom Kern-Ersatz
const koerperObjekt = (id: string, name: string, handle: number) => ({ id, name, art: "koerper", handle, platzierung: S.EINHEIT, sichtbar: false, gesperrt: false, druckbar: true, flaechenFarben: [] }) as unknown as SzObjekt;
const kurveObjekt = (id: string, name: string, handle: number) => ({ id, name, art: "kurve", handle, platzierung: S.EINHEIT, sichtbar: true, gesperrt: false, ebene: EBENE_Z }) as unknown as SzObjekt;
const mitObjekt = (z: Zustand, o: SzObjekt): Zustand => ({ ...z, szene: { ...z.szene, objekte: new Map(z.szene.objekte).set(o.id, o) } });
// Bild eines Stands bzw. einer Sicherung: die Namen, Kurven und Körper mit ihrem Handle („Klotz#503“)
const standBild = (z: Zustand = Z.zustand.peek()): string[] => [...z.szene.objekte.values()].map((o) => ("handle" in o ? `${o.name}#${o.handle}` : o.name));
const dateiBild = (d: Uint8Array): string[] =>
  projektJson(d).objekte.map((o) => {
    const h = (o.shape as { hash?: string } | undefined)?.hash;
    return h ? `${String(o.name)}#${handleVonHash.get(h) ?? "?"}` : String(o.name);
  });
const platteBild = (nutzer: string): string[] | null => {
  try {
    return dateiBild(readFileSync(laufend(nutzer)));
  } catch {
    return null; // noch keine (oder eine halb geschriebene) Datei
  }
};
// Das Bild jeder Sicherung, die an den Hauptprozess geht
function sicherungenAufzeichnen(): string[][] {
  const liste: string[][] = [];
  const echt = bruecke().sitzungSchreiben as (d: Uint8Array, i: string, m?: number) => Promise<void>;
  bruecke().sitzungSchreiben = (d: Uint8Array, i: string, m?: number) => (liste.push(dateiBild(d)), echt(d, i, m));
  return liste;
}
// Lauf i des Befehls rechnet, bis tore[i] aufgeht (ohne Tor gar nicht), und tut dann, was wirkung(i) sagt: eine Kurve oder
// einen Körper dazulegen (je Lauf ein neues Handle, gemerkt in handles[i]), den Stand umbauen – oder scheitern
let naechstesHandle = 500; // die Regionen derselben Kurven merkt sich die Oberfläche: je Lauf eigene Handles
type Wirkung = "kurve" | "koerper" | Error | ((z: Zustand) => Zustand);
function ablaufBefehl(wirkung: (i: number) => Wirkung, tore: Partial<Record<number, ReturnType<typeof tor>>> = {}) {
  const lauf = { n: 0, rechnet: -1, handles: [] as number[] };
  Befehle.ausfuehrungSetzen(PROBE_BEFEHL, async (k) => {
    const i = lauf.n++;
    const t = tore[i];
    if (t) {
      lauf.rechnet = i;
      try {
        await new Promise<void>((ok, nein) => {
          k.signal.addEventListener("abort", () => nein(k.signal.reason), { once: true });
          void t.zu.then(ok);
        });
      } finally {
        lauf.rechnet = -1;
      }
    }
    const w = wirkung(i);
    if (w instanceof Error) throw w;
    const z = Z.zustand.peek();
    if (typeof w === "function") return k.uebernehmen(`Probe ${i + 1}`, w(z));
    const h = naechstesHandle++;
    lauf.handles[i] = h;
    k.uebernehmen(`Probe ${i + 1}`, mitObjekt(z, w === "kurve" ? kurveObjekt(`t${h}`, `Kurve ${i}`, h) : koerperObjekt(`t${h}`, `Teil ${i}`, h)));
  });
  return lauf;
}
// Rezept „Klotz“: Schritt 1 zeichnet eine Kurve, Schritt 2 legt den Körper an – er ist das Ergebnis
const KLOTZ = { id: "rk", name: "Klotz", version: 1, parameter: [{ name: "b", wert: 20, min: 5, max: 60 }], schritte: [{ befehl: PROBE_BEFEHL, als: "$s" }, { befehl: PROBE_BEFEHL, als: "$k" }], ergebnis: ["$k"], quelle: { client: "test", datum: "2026-11-23T08:00:00.000Z" } };
const kurveDannKoerper = (i: number): Wirkung => (i % 2 === 0 ? "kurve" : "koerper");
// Ungespeichertes Projekt „Teil“ mit den Rezepten: „Ebene 0“ und was `vorbereiten` anlegt ist gesichert, danach hat der
// Nutzer „Ebene 1“ angelegt (noch nicht gesichert)
async function teilMitRezept(nutzer: string, o: { rezepte?: unknown[]; vorbereiten?: () => Promise<void> } = {}) {
  await starten(nutzer);
  const z = mitEbenen("Ebene 0");
  Z.laden({ ...z, szene: { ...z.szene, rezepte: o.rezepte ?? [KLOTZ] } as unknown as Zustand["szene"] });
  P.projektName.value = "Teil";
  P.gespeicherterZustand.value = null;
  await o.vorbereiten?.();
  assert.equal(await P.autosaveJetzt(), true);
  Z.uebernehmen("Ebene", mitObjekt(Z.zustand.peek(), ebene("e2", "Ebene 1")));
}
// Am Ende jedes Tests – auch eines, der mittendrin scheiterte: Tore auf, ein laufender Befehl ab, und höchstens 3 s auf das
// Ende des Ablaufs warten (sonst liefe er in den nächsten Test hinein)
async function ablaufAbwarten(tore: ReturnType<typeof tor>[], laeuft: Promise<unknown> | null) {
  for (const t of tore) t.auf();
  R.abbrechen();
  if (laeuft) await Promise.race([laeuft.then(() => {}, () => {}), new Promise((ok) => setTimeout(ok, 3000))]);
}
// Der Takt kam, während ein Schritt rechnete: sobald der Schritt fertig ist, sichert der aufgeschobene – noch im Ablauf – die
// übernommene Arbeit von davor (`vorher`), nie den Zwischenstand. In der Lücke danach (kein Befehl rechnet) schreibt ein
// weiterer Takt nichts, auch nicht kurz danach: sie ist schon gesichert
async function nurVorherGesichert(nutzer: string, geschrieben: string[][], vorher: string[], was: string) {
  await bisGilt(() => JSON.stringify(platteBild(nutzer)) === JSON.stringify(vorher), `${was}: die Arbeit von vorher ist gesichert, während der Ablauf noch läuft`);
  assert.equal(R.aktiv.peek(), null, `${was}: kein Befehl rechnet`);
  const n = geschrieben.length;
  assert.equal(await P.autosaveJetzt(), false, `${was}: der Takt kommt – schon gesichert, aufgeschoben`);
  for (let i = 0; i < 20 && geschrieben.length === n; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(geschrieben.length, n, `${was}: nichts weiter geschrieben`);
  assert.deepEqual(geschrieben.filter((g) => JSON.stringify(g) !== JSON.stringify(vorher)), [], `${was}: kein Zwischenstand`);
}
// Nach dem Ablauf: auf der Platte liegt `ende` (als Autosave gemerkt), jede Sicherung trug einen übernommenen Stand
// (`erlaubt`), und nach einem Absturz wird `ende` angeboten
async function nurUebernommenGesichert(nutzer: string, geschrieben: string[][], erlaubt: string[][], ende: string[], was: string) {
  for (let i = 0; i < 300 && JSON.stringify(platteBild(nutzer)) !== JSON.stringify(ende); i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(platteBild(nutzer), ende, `${was}: gesichert`);
  await warte(() => P.autosaveStand.peek()?.info.objekte === ende.length, `${was}: als Autosave gemerkt`);
  const fremd = geschrieben.filter((g) => !erlaubt.some((e) => JSON.stringify(e) === JSON.stringify(g)));
  assert.deepEqual(fremd, [], `${was}: keine Sicherung trägt einen Zwischenstand`);
  await starten(nutzer);
  const w = P.wiederherstellung.peek();
  assert.deepEqual(w && dateiBild(w.daten), ende, `${was}: nach einem Absturz angeboten`);
}

await test("Dateien: eigenes Abspielen eines Rezepts ohne Fern-Aufruf – „Weiteres Teil“ und „Ins Projekt holen“ (Regal): wird der Autosave fällig, während ein Schritt rechnet, sichert er, sobald der Schritt fertig ist, die Arbeit von vorher – ein weiterer Takt, während dessen Ergebnis entsteht, nichts mehr –, das neue Teil erst am Ende des Abspielens; kein Schreiben trägt einen Zwischenstand, gesichert und nach einem Absturz angeboten wird das neue Teil – scheitert ein Schritt, der Stand von vorher", async () => {
  for (const weg of ["Weiteres Teil", "Ins Projekt holen", "Weiteres Teil, Schritt 2 scheitert"] as const) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
    const kern = Z.k();
    rahmenWieInDerApp();
    const t0 = tor();
    const regionen = tor();
    const regal = weg === "Ins Projekt holen";
    const scheitert = weg.endsWith("scheitert");
    let laeuft: Promise<unknown> | null = null;
    try {
      if (regal) RezeptFern.regalSetzen({ liste: async () => [], lesen: async () => structuredClone(KLOTZ) as never, schreiben: async () => {} });
      await teilMitRezept(nutzer, { rezepte: regal ? [] : [KLOTZ] });
      const k = formenKern(kern);
      const vorher = standBild();
      const geschrieben = sicherungenAufzeichnen();
      const lauf = ablaufBefehl((i) => (i === 1 && scheitert ? new Error("Schritt 2 scheitert (Probe)") : kurveDannKoerper(i)), { 0: t0 });
      k.regionenTore[0] = regionen;
      const abspielen = Aktionen.rezeptTeilNeu(regal ? "regal:rk" : "rk");
      laeuft = abspielen;
      await warte(() => lauf.rechnet === 0, `${weg}: Schritt 1 rechnet`);
      assert.equal(await P.autosaveJetzt(), false, `${weg}: der Takt kommt, während Schritt 1 rechnet – aufgeschoben`);
      t0.auf();
      await warte(() => k.regionenGefragt === 1, `${weg}: Schritt 1 ist fertig, sein Ergebnis nennt die Regionen der Kurve`);
      assert.deepEqual(standBild(), [...vorher, `s#${lauf.handles[0]}`], `${weg}: die Kurve ist übernommen`);
      await nurVorherGesichert(nutzer, geschrieben, vorher, `${weg}, zwischen den Schritten`);
      regionen.auf();
      await bis(abspielen, 5000, `${weg}: das Abspielen endet`);
      const ende = scheitert ? vorher : [...vorher, `Klotz#${lauf.handles[1]}`];
      assert.deepEqual(standBild(), ende, `${weg}: ${R.meldung.peek()?.text}`);
      await nurUebernommenGesichert(nutzer, geschrieben, [vorher, ende], ende, weg);
    } finally {
      await ablaufAbwarten([t0, regionen], laeuft);
      if (regal) RezeptFern.regalSetzen(undefined);
      if (Z.k() !== kern) Z.kernSetzen(kern);
      Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
      rahmenDieserTests();
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

await test("Dateien: neue Werte im Panel – das Rezept-Teil spielt ohne Fern-Aufruf neu ab: wird der Autosave fällig, während ein Schritt rechnet, sichert er, sobald der Schritt fertig ist, die Arbeit von vorher – ein weiterer Takt, während dessen Ergebnis entsteht, nichts mehr –, die neue Form erst am Ende; gesichert und nach einem Absturz angeboten wird das Teil mit seiner neuen Form, nie ein Zwischenstand", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  const kern = Z.k();
  rahmenWieInDerApp();
  const t2 = tor();
  const regionen = tor();
  let laeuft: Promise<unknown> | null = null;
  try {
    const k = formenKern(kern);
    const lauf = ablaufBefehl(kurveDannKoerper, { 2: t2 });
    await teilMitRezept(nutzer, { vorbereiten: () => Aktionen.rezeptTeilNeu("rk") });
    const teil = [...Z.zustand.peek().szene.objekte.values()].find((o) => o.name === "Klotz");
    assert.ok(teil, "das Teil ist angelegt");
    assert.equal(lauf.n, 2);
    const vorher = standBild();
    assert.deepEqual(vorher, ["Ebene 0", `Klotz#${lauf.handles[1]}`, "Ebene 1"]);
    const geschrieben = sicherungenAufzeichnen();
    const n0 = k.regionenGefragt;
    k.regionenTore[n0] = regionen;
    const setzen = RezeptFern.rezeptSetzenNutzer(teil.id, { b: 30 });
    laeuft = setzen;
    await warte(() => lauf.rechnet === 2, "Schritt 1 rechnet");
    assert.equal(await P.autosaveJetzt(), false, "der Takt kommt, während Schritt 1 rechnet – aufgeschoben");
    t2.auf();
    await warte(() => k.regionenGefragt === n0 + 1, "Schritt 1 ist fertig, sein Ergebnis nennt die Regionen der Kurve");
    await nurVorherGesichert(nutzer, geschrieben, vorher, "zwischen den Schritten");
    regionen.auf();
    await bis(setzen, 5000, "das Abspielen endet");
    const ende = ["Ebene 0", `Klotz#${lauf.handles[3]}`, "Ebene 1"];
    assert.deepEqual(standBild(), ende, R.meldung.peek()?.text);
    await nurUebernommenGesichert(nutzer, geschrieben, [vorher, ende], ende, "Werte im Panel");
  } finally {
    await ablaufAbwarten([t2, regionen], laeuft);
    if (Z.k() !== kern) Z.kernSetzen(kern);
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Direktbearbeitung „Ja – ins Rezept“ – der Schritt kommt ans Rezept, beide Teile spielen ohne Fern-Aufruf neu ab: zwischen den Teilen ist das erste schon neu, das zweite noch alt; dieser Stand wird nie gesichert – Takt und Notsicherung sichern dort den Stand von vorher; gesichert wird das Ergebnis bzw., scheitert das zweite Teil, der Stand von vorher", async () => {
  for (const fall of ["gelingt", "das zweite Teil scheitert"] as const) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
    const kern = Z.k();
    rahmenWieInDerApp();
    const t5 = tor();
    const regionen = tor();
    const zuEnde = () => /^(Rezept ‚Klotz‘: \+|Nicht ins Rezept übernommen)/.test(R.meldung.value?.text ?? "");
    let laeuft: Promise<unknown> | null = null;
    try {
      const k = formenKern(kern);
      let teile: string[] = [];
      // Läufe 0–3 legen die Teile „Klotz“ und „Klotz 2“ an (Kurve, Körper); 4 ist der Befehl des Nutzers, der „Klotz“ flach
      // macht; dann je Teil Kurve, Körper und der angehängte Schritt (er legt einen Körper dazu): 5–7 und 8–10
      const lauf = ablaufBefehl((i) => {
        if (i === 4) return (z) => mitObjekt(z, { ...z.szene.objekte.get(teile[0]!)!, erzeuger: undefined } as unknown as SzObjekt);
        if (i === 9 && fall !== "gelingt") return new Error("Das zweite Teil scheitert (Probe)");
        return [0, 2, 5, 8].includes(i) ? "kurve" : "koerper";
      }, { 5: t5 });
      await teilMitRezept(nutzer, {
        vorbereiten: async () => {
          await Aktionen.rezeptTeilNeu("rk");
          await Aktionen.rezeptTeilNeu("rk");
        },
      });
      teile = [...Z.zustand.peek().szene.objekte.values()].filter((o) => o.art === "koerper").map((o) => o.id);
      assert.deepEqual(standBild(), ["Ebene 0", `Klotz#${lauf.handles[1]}`, `Klotz 2#${lauf.handles[3]}`, "Ebene 1"]);
      Z.uebernehmen("Auswahl", { ...Z.zustand.peek(), auswahl: { objekte: [teile[0]!], teile: [] } }, true);
      const vorher = standBild();
      const geschrieben = sicherungenAufzeichnen();
      Direkt.rezeptDirektEinrichten();
      const befehl = R.starten(PROBE_BEFEHL, { quelle: "nutzer" });
      await warte(() => R.anforderung.value?.wahl?.some((w) => w.wert === "ja") === true, "die Frage „als Schritt ins Rezept übernehmen?“");
      const ja = R.anforderung.value!.wahl!.find((w) => w.wert === "ja")!;
      assert.ok(!ja.gesperrt, `„Ja – ins Rezept“ geht: ${ja.hinweis}`);
      R.anforderung.value!.beantworten({ art: "wahl", wert: "ja" });
      laeuft = (async () => {
        for (let i = 0; i < 400 && !zuEnde(); i++) await new Promise((ok) => setTimeout(ok, 10));
      })();
      assert.equal((await bis(befehl, 3000, "der Befehl des Nutzers endet")).status, "fertig");
      await warte(() => lauf.rechnet === 5, "„Klotz“ spielt neu ab, Schritt 1 rechnet");
      assert.equal(await P.autosaveJetzt(), false, "der Takt kommt, während Schritt 1 rechnet – aufgeschoben");
      // Die Kurve von „Klotz“ fragt die Regionen ohne Tor, die von „Klotz 2“ wartet
      const n0 = k.regionenGefragt;
      k.regionenTore[n0 + 1] = regionen;
      t5.auf();
      await warte(() => k.regionenGefragt === n0 + 2, "„Klotz“ ist neu, „Klotz 2“ hat seine Kurve – ihr Ergebnis nennt die Regionen");
      assert.deepEqual(standBild(), ["Ebene 0", `Klotz#${lauf.handles[6]}`, `Klotz 2#${lauf.handles[3]}`, "Ebene 1", `s#${lauf.handles[8]}`], "zwischen den Teilen");
      await nurVorherGesichert(nutzer, geschrieben, vorher, "zwischen den Teilen");
      assert.equal(await F.notsicherungSpeichern(), true, "Notsicherung zwischen den Teilen");
      assert.deepEqual(platteBild(nutzer), vorher, "die Notsicherung trägt den Stand von vorher – nicht den, in dem „Klotz“ schon neu ist");
      regionen.auf();
      await warte(zuEnde, "das Abspielen ist zu Ende");
      const ende = fall === "gelingt" ? ["Ebene 0", `Klotz#${lauf.handles[6]}`, `Klotz 2#${lauf.handles[9]}`, "Ebene 1"] : vorher;
      assert.deepEqual(standBild(), ende, `${fall}: ${R.meldung.value?.text}`);
      await nurUebernommenGesichert(nutzer, geschrieben, [vorher, ende], ende, `Direktbearbeitung, ${fall}`);
    } finally {
      await ablaufAbwarten([t5, regionen], laeuft);
      Direkt.rezeptDirektAus();
      if (Z.k() !== kern) Z.kernSetzen(kern);
      Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
      rahmenDieserTests();
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
    }
  }
});

await test("Dateien: „Aufnahme beenden“ – die Probe spielt das neue Rezept ohne Fern-Aufruf ab und setzt zurück: wird der Autosave fällig, während ihr Schritt rechnet oder danach, während dessen Ergebnis entsteht, sichert er nie den Stand der Probe; gesichert und nach einem Absturz angeboten wird das Rezept-Teil", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  const kern = Z.k();
  rahmenWieInDerApp();
  const t2 = tor();
  const regionen = tor();
  let laeuft: Promise<unknown> | null = null;
  try {
    const k = formenKern(kern);
    // Läufe 0 und 1 zeichnet die Aufnahme auf (Kurve, Körper), 2 und 3 sind die Probe
    const lauf = ablaufBefehl(kurveDannKoerper, { 2: t2 });
    await teilMitRezept(nutzer, { rezepte: [] });
    await fern("rezept.aufnehmen", { name: "Leiste", parameter: {} });
    await fern("befehl.ausfuehren", { id: PROBE_BEFEHL, als: "$s" });
    await fern("befehl.ausfuehren", { id: PROBE_BEFEHL, als: "$k" });
    const vorEnde = standBild();
    assert.deepEqual(vorEnde, ["Ebene 0", "Ebene 1", `s#${lauf.handles[0]}`, `k#${lauf.handles[1]}`]);
    const geschrieben = sicherungenAufzeichnen();
    const n0 = k.regionenGefragt;
    k.regionenTore[n0] = regionen;
    const beenden = Aufnahme.aufnahmeBeendenNutzer(true);
    laeuft = beenden;
    await warte(() => lauf.rechnet === 2, "die Probe rechnet ihren Schritt 1");
    assert.equal(await P.autosaveJetzt(), false, "der Takt kommt, während die Probe rechnet – aufgeschoben");
    t2.auf();
    await warte(() => k.regionenGefragt === n0 + 1, "Schritt 1 der Probe ist fertig, sein Ergebnis nennt die Regionen der Kurve");
    await nurVorherGesichert(nutzer, geschrieben, vorEnde, "in der Probe");
    regionen.auf();
    const r = await bis(beenden, 5000, "„Aufnahme beenden“ endet");
    assert.equal(r.ok, true, r.text);
    const ende = standBild();
    assert.deepEqual(ende, ["Ebene 0", "Ebene 1", `Leiste#${lauf.handles[1]}`]);
    // Nach der Probe sichert der aufgeschobene Autosave den Stand von dann – das Rezept-Teil spätestens der nächste Takt
    for (let i = 0; i < 300 && !(await P.autosaveJetzt()); i++) await new Promise((ok) => setTimeout(ok, 10));
    await nurUebernommenGesichert(nutzer, geschrieben, [vorEnde, ende], ende, "Aufnahme beenden");
  } finally {
    await ablaufAbwarten([t2, regionen], laeuft);
    Aufnahme.aufnahmeVergessen();
    if (Z.k() !== kern) Z.kernSetzen(kern);
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Neu laden in der Ersatzansicht, während ein Probelauf per Fern sein Ergebnis baut – die Notsicherung wartet nicht auf ihn (Neu laden wartet nur kurz), sie sichert sofort den Stand von vorher: beim Neuladen liegt er auf der Platte, mit der Arbeit des Nutzers und ohne den Probelauf", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  const kern = Z.k();
  rahmenWieInDerApp();
  const regionen = tor();
  let laeuft: Promise<unknown> | null = null;
  try {
    await teilMitArbeit(nutzer);
    const k = formenKern(kern);
    const geschrieben = sicherungenAufzeichnen();
    ablaufBefehl(() => "kurve");
    k.regionenTore[0] = regionen;
    const r = fern("befehl.ausfuehren", { id: PROBE_BEFEHL, pruefen: true });
    laeuft = r;
    await warte(() => k.regionenGefragt === 1, "der Probelauf baut sein Ergebnis");
    assert.deepEqual([R.aktiv.peek(), objektNamen()], [null, [...VORHER, "Kurve 0"]]);
    let beimNeuladen: string[] | null | undefined;
    const g = grenze({ neuLaden: () => void (beimNeuladen = platteBild(nutzer)) });
    knopfVon(g.render(), "fehlergrenze-neu-laden")!();
    await bisGilt(() => beimNeuladen !== undefined, "neu geladen");
    assert.deepEqual([beimNeuladen, g.state.sicherung], [VORHER, "gesichert"], "beim Neuladen liegt der Stand von vorher auf der Platte");
    regionen.auf();
    assert.ok(((await bis(r, 5000, "der Probelauf endet")).warnungen as string[]).includes("Probelauf – zurückgesetzt, nichts übernommen"));
    await nurUebernommenGesichert(nutzer, geschrieben, [VORHER], VORHER, "Neu laden");
  } finally {
    await ablaufAbwarten([regionen], laeuft);
    if (Z.k() !== kern) Z.kernSetzen(kern);
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: „Notsicherung speichern“ (die Ersatzansicht bleibt offen) zwischen zwei Schritten eines Stapels per Fern – gesichert wird sofort der Stand von vorher; gelingt der Stapel danach, folgt sein Ergebnis von selbst, nicht erst mit dem nächsten Takt", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  const kern = Z.k();
  rahmenWieInDerApp();
  const regionen = tor();
  let laeuft: Promise<unknown> | null = null;
  try {
    await teilMitArbeit(nutzer);
    const k = formenKern(kern);
    const geschrieben = sicherungenAufzeichnen();
    const lauf = ablaufBefehl(kurveDannKoerper);
    k.regionenTore[0] = regionen;
    const r = fern("stapel.ausfuehren", { schritte: [{ befehl: PROBE_BEFEHL }, { befehl: PROBE_BEFEHL }] });
    laeuft = r;
    await warte(() => k.regionenGefragt === 1, "Schritt 1 ist übernommen, sein Ergebnis nennt die Regionen der Kurve");
    assert.equal(await F.notsicherungSpeichern(), true, "die Notsicherung sichert sofort");
    assert.deepEqual(platteBild(nutzer), VORHER, "den Stand von vorher – mit der Arbeit des Nutzers, ohne den Stapel");
    regionen.auf();
    assert.notEqual((await bis(r, 5000, "der Stapel endet")).zusammengefasst, false, "ein Verlaufsschritt");
    const ende = [...VORHER, `Kurve 0#${lauf.handles[0]}`, `Teil 1#${lauf.handles[1]}`];
    assert.deepEqual(standBild(), ende);
    await nurUebernommenGesichert(nutzer, geschrieben, [VORHER, ende], ende, "Notsicherung im Stapel");
  } finally {
    await ablaufAbwarten([regionen], laeuft);
    if (Z.k() !== kern) Z.kernSetzen(kern);
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: wird der Takt während eines Stapels per Fern fällig – in einer Lücke oder während ein Schritt rechnet –, sichert er noch im Stapel die vorher übernommene Arbeit des Nutzers, ohne den Stapel und nie einen Zwischenstand; stürzt die App dann ab, wird diese Arbeit angeboten; das Ergebnis des Stapels folgt von selbst, sobald er zu Ende ist", async () => {
  for (const weg of ["Takt in einer Lücke", "Takt, während ein Schritt rechnet"] as const) {
    const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
    const kopie = mkdtempSync(join(tmpdir(), "formwerk-rahmen-")); // die Platte, wie ein Absturz mitten im Stapel sie hinterließe
    const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
    const kern = Z.k();
    rahmenWieInDerApp();
    const t0 = tor();
    const regionen = tor();
    const rechnen = weg === "Takt, während ein Schritt rechnet";
    let laeuft: Promise<unknown> | null = null;
    try {
      await teilMitArbeit(nutzer);
      const k = formenKern(kern);
      const geschrieben = sicherungenAufzeichnen();
      // Schritt 1 zeichnet eine Kurve (im zweiten Fall rechnet er vorher, bis t0 aufgeht); ihr Ergebnis nennt die Regionen,
      // und die rechnet der Kern, bis das Tor aufgeht – eine Lücke, in der kein Befehl rechnet. Schritt 2 legt den Körper an
      const lauf = ablaufBefehl(kurveDannKoerper, rechnen ? { 0: t0 } : {});
      k.regionenTore[0] = regionen;
      const r = fern("stapel.ausfuehren", { schritte: [{ befehl: PROBE_BEFEHL }, { befehl: PROBE_BEFEHL }] });
      laeuft = r;
      if (rechnen) {
        await warte(() => lauf.rechnet === 0, "Schritt 1 rechnet");
        assert.equal(await P.autosaveJetzt(), false, `${weg}: der Takt kommt, während Schritt 1 rechnet – aufgeschoben`);
        t0.auf();
      }
      await warte(() => k.regionenGefragt === 1, `${weg}: Schritt 1 ist übernommen, sein Ergebnis nennt die Regionen der Kurve`);
      assert.deepEqual([R.aktiv.peek(), objektNamen()], [null, [...VORHER, "Kurve 0"]], `${weg}: der Stapel läuft`);
      // In der Lücke sichert der Takt sofort; der aufgeschobene folgt von selbst, sobald Schritt 1 fertig ist – ohne neuen Takt
      if (!rechnen) assert.equal(await P.autosaveJetzt(), true, `${weg}: der Takt sichert sofort`);
      await bisGilt(() => JSON.stringify(platteBild(nutzer)) === JSON.stringify(VORHER), `${weg}: die Arbeit des Nutzers ist gesichert, während der Stapel noch läuft`);
      assert.deepEqual(geschrieben, [VORHER], `${weg}: gesichert ist nur sie – ohne die Kurve des Stapels`);
      // Schon gesichert: ein weiterer Takt im Stapel schreibt nichts
      assert.equal(await P.autosaveJetzt(), false, `${weg}: ein weiterer Takt – aufgeschoben`);
      for (let i = 0; i < 20; i++) await new Promise((ok) => setTimeout(ok, 5));
      assert.equal(geschrieben.length, 1, `${weg}: nichts weiter geschrieben`);
      cpSync(nutzer, join(kopie, "absturz"), { recursive: true }); // jetzt stürzt die App ab
      regionen.auf();
      assert.notEqual((await bis(r, 5000, `${weg}: der Stapel endet`)).zusammengefasst, false, "ein Verlaufsschritt");
      const ende = [...VORHER, `Kurve 0#${lauf.handles[0]}`, `Teil 1#${lauf.handles[1]}`];
      assert.deepEqual(standBild(), ende);
      await nurUebernommenGesichert(nutzer, geschrieben, [VORHER, ende], ende, weg);
      // Nach dem Absturz mitten im Stapel wird die Arbeit des Nutzers angeboten, ohne den Stapel
      await starten(join(kopie, "absturz"));
      const w = P.wiederherstellung.peek();
      assert.deepEqual(w && dateiBild(w.daten), VORHER, `${weg}: nach dem Absturz mitten im Stapel angeboten`);
    } finally {
      await ablaufAbwarten([t0, regionen], laeuft);
      if (Z.k() !== kern) Z.kernSetzen(kern);
      Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
      rahmenDieserTests();
      delete fenster.window;
      frisch();
      rmSync(nutzer, { recursive: true, force: true });
      rmSync(kopie, { recursive: true, force: true });
    }
  }
});

await test("Dateien: wartet ein Autosave auf eine hängende Sitzungsprüfung, und derweil übernimmt ein Probelauf per Fern seinen Schritt und baut sein Ergebnis, schreibt der Autosave nach der Prüfung nicht diesen Stand, sondern den von vorher mit der Arbeit des Nutzers; nach dem Zurücksetzen bleibt es der Stand von vorher", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  const kern = Z.k();
  rahmenWieInDerApp();
  const regionen = tor();
  const pruefungTor = tor();
  let laeuft: Promise<unknown> | null = null;
  try {
    await teilMitArbeit(nutzer);
    const k = formenKern(kern);
    const geschrieben = sicherungenAufzeichnen();
    const lesen = bruecke().sitzungLesen as () => Promise<unknown>;
    bruecke().sitzungLesen = async () => {
      await pruefungTor.zu;
      return lesen();
    };
    const pruefung = P.sitzungPruefen();
    const autosave = P.autosaveJetzt(); // beginnt mit dem Stand von vorher und wartet auf die Prüfung
    ablaufBefehl(() => "kurve");
    k.regionenTore[0] = regionen;
    const r = fern("befehl.ausfuehren", { id: PROBE_BEFEHL, pruefen: true });
    laeuft = r;
    await warte(() => k.regionenGefragt === 1, "der Probelauf baut sein Ergebnis");
    pruefungTor.auf();
    await pruefung;
    assert.equal(await autosave, true, "nach der Prüfung gesichert: der Stand von vorher – den des Probelaufs kann er noch verwerfen");
    assert.deepEqual(geschrieben, [VORHER], "geschrieben ist nur der Stand von vorher");
    regionen.auf();
    assert.ok(((await bis(r, 5000, "der Probelauf endet")).warnungen as string[]).includes("Probelauf – zurückgesetzt, nichts übernommen"));
    await nurUebernommenGesichert(nutzer, geschrieben, [VORHER], VORHER, "Sitzungsprüfung hängt");
  } finally {
    await ablaufAbwarten([pruefungTor, regionen], laeuft);
    if (Z.k() !== kern) Z.kernSetzen(kern);
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: ein Stapel per Fern mit einem Schritt ohne Befehl (objekt), danach ein Befehl, der rechnet und scheitert – auch der Stand nach dem Schritt ohne Befehl ist vorläufig: kein Autosave schreibt ihn, gesichert wird nur der Stand von vorher", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  const kern = Z.k();
  rahmenWieInDerApp();
  const t0 = tor();
  let laeuft: Promise<unknown> | null = null;
  try {
    await teilMitArbeit(nutzer);
    formenKern(kern);
    const geschrieben = sicherungenAufzeichnen();
    const lauf = ablaufBefehl(() => new Error("Schritt 2 scheitert (Probe)"), { 0: t0 });
    const r = fehlerVon(fern("stapel.ausfuehren", { schritte: [{ objekt: { ids: ["e2"], name: "Probe objekt" } }, { befehl: PROBE_BEFEHL }] }));
    laeuft = r;
    await warte(() => lauf.rechnet === 0, "Schritt 2 rechnet");
    assert.deepEqual(objektNamen(), ["Ebene 0", "Probe objekt"], "der Schritt ohne Befehl ist übernommen");
    assert.equal(await P.autosaveJetzt(), false, "der Takt kommt, während Schritt 2 rechnet – aufgeschoben");
    t0.auf();
    const f = await bis(r, 5000, "der Aufruf endet");
    assert.deepEqual([f?.kuerzel, f?.daten?.zurueckgesetzt], ["stapel_fehler", true], f?.message);
    await nurUebernommenGesichert(nutzer, geschrieben, [VORHER], VORHER, "Schritt ohne Befehl im Stapel");
  } finally {
    await ablaufAbwarten([t0], laeuft);
    if (Z.k() !== kern) Z.kernSetzen(kern);
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: ein offener Fern-Befehl (offenLassen) macht erst mit befehl.antworten ein Rezept-Teil flach und wird deshalb zurückgesetzt – ein Autosave, der dabei fällig wurde, sichert nur den Stand von vorher, nie den flachen", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  const kern = Z.k();
  rahmenWieInDerApp();
  const t = tor();
  let laeuft: Promise<unknown> | null = null;
  try {
    await starten(nutzer);
    formenKern(kern);
    const rezept = { id: "r1", name: "Halter", version: 1, parameter: [], schritte: [{ befehl: "koerper.quader" }], ergebnis: ["$k"], quelle: { client: "test", datum: "2026-11-23T08:00:00.000Z" } };
    const teil = { ...(koerperObjekt("t1", "Halter", 1) as object), erzeuger: { art: "rezept", version: 1, parameter: { rezept: "r1", ergebnis: "$k", lage: "[]" } } } as unknown as SzObjekt;
    const mitTeil = (o: SzObjekt, ...ebenen: string[]): Zustand => {
      const z = mitEbenen(...ebenen);
      return { ...z, szene: { ...z.szene, objekte: new Map([["t1", o], ...z.szene.objekte]), rezepte: [rezept] } as unknown as Zustand["szene"] };
    };
    Z.laden(mitTeil(teil, "Ebene 0"));
    P.projektName.value = "Teil";
    P.gespeicherterZustand.value = null;
    assert.equal(await P.autosaveJetzt(), true);
    Z.uebernehmen("Ebene", mitObjekt(Z.zustand.peek(), ebene("e2", "Ebene 1")));
    const vorher = standBild();
    const geschrieben = sicherungenAufzeichnen();
    // Der Befehl fragt erst (offen), rechnet nach der Antwort und macht dann das Teil flach (ohne Erzeuger)
    let rechnet = false;
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, async (k) => {
      await k.frage({ hinweis: "Weiter?", punkt: true, felder: [], fertigErlaubt: true } as never);
      rechnet = true;
      try {
        await new Promise<void>((ok, nein) => {
          k.signal.addEventListener("abort", () => nein(k.signal.reason), { once: true });
          void t.zu.then(ok);
        });
      } finally {
        rechnet = false;
      }
      const z = Z.zustand.peek();
      k.uebernehmen("Probe (flach)", mitObjekt(z, { ...z.szene.objekte.get("t1")!, name: "Probe (flach)", erzeuger: undefined } as unknown as SzObjekt));
    });
    assert.equal((await bis(fern("befehl.ausfuehren", { id: PROBE_BEFEHL, offenLassen: true }), 5000, "der Befehl bleibt offen")).status, "wartet");
    const r = fehlerVon(fern("befehl.antworten", { antworten: ["fertig"] }));
    laeuft = r;
    await warte(() => rechnet, "der Befehl rechnet nach der Antwort");
    assert.equal(await P.autosaveJetzt(), false, "der Takt kommt, während er rechnet – aufgeschoben");
    t.auf();
    const f = await bis(r, 5000, "der Aufruf endet");
    assert.deepEqual([f?.kuerzel, f?.daten?.zurueckgesetzt], ["verboten", true], f?.message);
    assert.deepEqual(standBild(), vorher, "zurückgesetzt");
    await nurUebernommenGesichert(nutzer, geschrieben, [vorher], vorher, "offener Befehl");
  } finally {
    await ablaufAbwarten([t], laeuft);
    if (Z.k() !== kern) Z.kernSetzen(kern);
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: Pause im Live-Modus – ein Autosave, der aufgeschoben wurde, weil ein Schritt eines Stapels per Fern rechnete, folgt von selbst, sobald der Stapel an der Pause hält (der Nutzer ist dran), mit dem Stand der Pause; stoppt der Nutzer danach, wird gleich der zurückgesetzte Stand gesichert", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const echt = Befehle.befehl(PROBE_BEFEHL)!.ausfuehren!;
  rahmenWieInDerApp();
  liveHakenSetzen(Live.liveVerteilerHaken);
  const t = tor();
  let laeuft: Promise<unknown> | null = null;
  try {
    await teilMitArbeit(nutzer);
    const geschrieben = schreibenAufzeichnen();
    const lauf = probeBefehl([mitEbenen(...VORHER, "Probe 1"), mitEbenen(...VORHER, "Probe 1", "Probe 2")], { 0: t });
    const r = fehlerVon(fern("stapel.ausfuehren", { schritte: [{ befehl: PROBE_BEFEHL }, { befehl: PROBE_BEFEHL }] }));
    laeuft = r;
    await warte(() => lauf.rechnet === 0, "Schritt 1 rechnet");
    assert.equal(await P.autosaveJetzt(), false, "der Takt kommt, während Schritt 1 rechnet – aufgeschoben");
    Live.livePauseSetzen("nutzer");
    t.auf();
    await warte(() => Live.liveGehalten.peek() > 0, "der Stapel wartet an der Pause");
    await bisNamenIn(laufend(nutzer), [...VORHER, "Probe 1"], "der aufgeschobene Autosave folgt in der Pause, ohne Takt");
    Live.liveStopp();
    const f = await bis(r, 5000, "der Stapel endet");
    assert.deepEqual([f?.kuerzel, f?.daten?.zurueckgesetzt], ["gestoppt", true], f?.message);
    geschrieben.length = 0; // gezählt wird ab dem Stopp
    await vorherGesichert(nutzer, geschrieben, "Pause, dann Stopp");
  } finally {
    if (Live.liveGehalten.peek() > 0) Live.liveStopp(); // hält der Stapel noch an der Pause (der Test scheiterte), endet er
    await ablaufAbwarten([t], laeuft);
    Live.liveFreigeben();
    Live.livePause.value = null;
    liveHakenSetzen(null);
    Befehle.ausfuehrungSetzen(PROBE_BEFEHL, echt);
    rahmenDieserTests();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: der echte Trimmen-Befehl – nach jedem Klick ist der Schritt übernommen und der Befehl wartet; der Autosave sichert dann die Skizze, wie sie übernommen ist, nicht das Teilstück, das unter dem Zeiger hervorgehoben ist", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  const Sk = await import("../src/skizze/skizze.ts");
  const { leeresModell } = await import("../src/skizze/modell.ts");
  const Mo = await import("../src/skizze/modus.ts");
  const SkB = await import("../src/skizze/befehle.ts");
  SkB.skizzenBefehleAnmelden(); // wie start.tsx: das echte Trimmen
  // Der Rahmen übernimmt die Schritte wie in der App (app/zustand.ts) – mit dem Rahmen dieses Tests täte k.uebernehmen nichts
  R.rahmenEinrichten({ kern: Z.k, zustand: () => Z.zustand.peek(), uebernehmen: (n, z, o) => Z.uebernehmen(n, z, false, o) });
  let lauf: Promise<unknown> | null = null;
  try {
    await starten(nutzer);
    // Skizze mit zwei Linien über Kreuz, (0,0)–(20,20) und (0,20)–(20,0), ungespeichert, im Skizzenmodus
    const b = new Sk.Bau(leeresModell());
    const eins = b.linie(b.punkt([0, 0]), b.punkt([20, 20]));
    const zwei = b.linie(b.punkt([0, 20]), b.punkt([20, 0]));
    const ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } as Parameters<typeof Sk.neueSkizze>[2];
    const skizze: SzObjekt = { ...Sk.neueSkizze(Sz.leereSzene(), "s1", ebene, undefined), modell: b.modell };
    Z.laden({ szene: { ...Sz.leereSzene(), objekte: new Map([["s1", skizze]]) }, auswahl: Sz.LEERE_AUSWAHL });
    P.projektName.value = "Kreuz";
    P.gespeicherterZustand.value = null;
    Mo.skizzeBetreten("s1");
    lauf = R.starten("kurven.trimmen");
    await warte(() => R.anforderung.value !== null, "Frage des Trimmens");
    // Klick auf die obere Hälfte der ersten Linie: sie fällt bis zum Schnittpunkt weg – ein übernommener Schritt
    const f = R.anforderung.value!;
    f.beantworten({ art: "punkt", punkt: { p: [15, 15, 0], objekt: "s1", tag: eins } });
    await warte(() => R.anforderung.value !== null && R.anforderung.value !== f, "der Befehl wartet auf den nächsten Klick");
    assert.deepEqual([R.aktiv.value?.id, Z.schrittName.value.zurueck, P.ungespeichert.value], ["kurven.trimmen", "Trimmen", true]);
    // Der Zeiger steht über der zweiten Linie: ihr Teilstück ist hervorgehoben (Vorschau), übernommen ist es nicht
    R.anforderung.value!.beiBewegung!({ p: [5, 15, 0], objekt: "s1", tag: zwei });
    assert.ok(SkB.trimmHervorhebung.value?.length, "die Vorschau zeigt ein Teilstück");
    assert.equal(await P.autosaveJetzt(), true, "der Befehl wartet: gesichert wird");
    const gesichert = (await P.projektLesen(new Uint8Array(readFileSync(laufend(nutzer))), { verlauf: false })).objekte.get("s1") as Extract<SzObjekt, { art: "skizze" }>;
    const linien = gesichert.modell.elemente
      .map((e) => {
        const l = Sk.formVon(gesichert.modell, e);
        return l.art === "linie" ? [e.n, [...l.a], [...l.b]] : [e.n, l.art];
      })
      .sort((x, y) => Number(x[0]) - Number(y[0]));
    assert.deepEqual(linien, [[eins, [0, 0], [10, 10]], [zwei, [0, 20], [20, 0]]], "die erste Linie endet am Schnittpunkt, die zweite ist ganz");
    assert.equal(R.aktiv.value?.id, "kurven.trimmen", "der Befehl läuft weiter");
  } finally {
    R.abbrechen();
    await lauf;
    Mo.skizzeVerlassen();
    R.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => Z.zustand.peek() as Zustand, uebernehmen: () => {} });
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: solange der Kern nicht bereit ist (er startet noch), wird nichts gesichert – weder vom Takt noch von der Notsicherung; danach geht es wieder", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  try {
    await starten(nutzer);
    arbeiten("Teil", "Ebene Teil");
    Z.kernBereit.value = false;
    assert.equal(await P.autosaveJetzt(), false);
    assert.equal(await P.autosaveNachsichern(), false);
    assert.equal(existsSync(laufend(nutzer)), false, "nichts geschrieben");
    assert.equal(R.meldung.value, null, "und kein Fehlschlag gemeldet");
    Z.kernBereit.value = true;
    assert.equal(await P.autosaveJetzt(), true);
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene Teil"]);
  } finally {
    Z.kernBereit.value = true;
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

await test("Dateien: hängt App2 nach einem Fehler aus, meldet die Oberfläche „ungespeichert“ weiter – ändert Fern danach die Szene, fragt der Hauptprozess beim Schließen, und die Ersatzansicht sichert erst; „Beenden“ geht immer über die Notsicherung", async () => {
  const nutzer = mkdtempSync(join(tmpdir(), "formwerk-rahmen-"));
  let rahmen: Awaited<ReturnType<typeof startenMitRahmen>> | null = null;
  try {
    rahmen = await startenMitRahmen(nutzer);
    // ein gespeichertes Projekt: nichts ungespeichert
    Z.laden(mitEbenen("Ebene A"));
    P.projektPfad.value = "/p/a.3mf";
    P.projektName.value = "a";
    P.gespeicherterZustand.value = Z.zustand.peek();
    await warte(() => rahmen!.gemeldet() === false, "„gespeichert“ gemeldet");
    // App2 wirft beim Zeichnen: ihr Rahmen hängt aus, die Ersatzansicht übernimmt das Schließen
    rahmen.rahmenStop();
    const g = grenze();
    const fehler = console.error;
    console.error = () => {}; // der Fehler geht ins Protokoll – hier nicht auf die Konsole
    try {
      g.componentDidCatch(new Error("Zeichnen kaputt (Probe)"));
    } finally {
      console.error = fehler;
    }
    // per Fern geändert: der Hauptprozess erfährt es – sonst schlösse er ohne zu fragen, und die Arbeit wäre weg
    umbenennen();
    await warte(() => rahmen!.gemeldet() === true, "„ungespeichert“ gemeldet, obwohl App2 fehlt");
    // Schließen: der Hauptprozess fragt, die Ersatzansicht sichert und bestätigt
    rahmen.schliessen();
    await warte(() => rahmen!.bestaetigt() === 1, "nach der Notsicherung bestätigt");
    assert.deepEqual(await namenIn(laufend(nutzer)), ["Ebene A geändert"]);
    // „Beenden“: nie gleich zu – erst die Notsicherung, dann bestätigt
    umbenennen();
    knopfVon(g.render(), "fehlergrenze-beenden")!();
    await warte(() => rahmen!.bestaetigt() === 2, "„Beenden“: nach der Notsicherung bestätigt");
    assert.deepEqual([rahmen.zu, await namenIn(laufend(nutzer))], [[], ["Ebene A geändert geändert"]]);
  } finally {
    rahmen?.stop();
    delete fenster.window;
    frisch();
    rmSync(nutzer, { recursive: true, force: true });
  }
});

console.log(`\nAlle ${n} Rahmen-Tests bestanden.`);
