// App-Rahmen (F0-4, Plan §11) ohne Browser: Einstellungs-Schema alt → neu, eigene Tastenbelegung mit Konfliktprüfung
// (und dass Tastatur und Menü sie benutzen), Maus-Presets, Zuletzt-Liste, Autosave-Takt, Sitzungsangaben, Vorschaubild
// im 3MF, Thema-Farben, Menü-Tastatur (Alt allein, Trenner überspringen), Ungespeichert-Nachfrage – und SSR-Rauchtests
// von Menüleiste, Startfenster, Einstellungsfenster und Nachfrage.
// Aufruf aus formwerk/ (wie test:oberflaeche2):
//   vite build --ssr scripts/rahmen-ui-test.tsx --outDir .ui-test/rahmen --emptyOutDir && node .ui-test/rahmen/rahmen-ui-test.js

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strFromU8, strToU8 } from "fflate";
import { render } from "preact-render-to-string";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { Zustand } from "../src/szene/szene.ts";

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
const Tast = await import("../src/app/tastatur.ts");
const M = await import("../src/app/ui/Menue.tsx");
const St = await import("../src/app/ui/Startfenster.tsx");
const Ei = await import("../src/app/ui/Einstellungen.tsx");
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
  assert.deepEqual(S.themaLesen(e), { farbwelt: "zaribo", akzent: "#ff7a00", speedLines: true }, "v1 → v2 (F14)");
  assert.deepEqual(S.themaLesen(S.einstellungenLesen({ oberflaeche: { thema: { v: 3, daten: { farbwelt: "hell" } } } })), { farbwelt: "lavendel", speedLines: true }, "fremde Version → Standard (Runde 2)");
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

await test("GPT-Fund 6: ↺ zurück auf den Standard prüft Konflikte (Standardtaste inzwischen vergeben)", () => {
  // n bleibt nach Plan §5.6 frei (j ist seit F7 das Scharnier)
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

await test("GPT-Fund 1: Gespeichert/geöffnet in der Desktop-App → Zuletzt-Liste, ohne Signal-Zyklus", async () => {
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
await test("GPT-Fund 2: Wiederherstellen fragt bei ungespeicherter Arbeit – Abbrechen lässt Szene und Angebot stehen", async () => {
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
  Ei.themaAnwenden({ farbwelt: "voron", akzent: "#00ff00", farben: { hintergrund: "#101010" }, speedLines: true }, wurzel);
  assert.equal(wurzel.dataset.farbwelt, "voron");
  assert.equal(stil.get("--accent"), "#00ff00");
  assert.equal(stil.get("--ansicht-hintergrund"), "#101010");
  Ei.themaAnwenden({ farbwelt: "midnight", speedLines: false }, wurzel);
  assert.deepEqual([...stil.keys()].sort(), ["--ansicht-hintergrund", "--dim", "--knopf-primaer-grund"], "Runde 1 überschreibt nichts außer der 3D-Fläche (Standard = --void), der gedämpften Beschriftung und dem Knopfgrund (Kontrast ≥ 4,5:1, 1.0)");
  assert.equal(stil.get("--ansicht-hintergrund"), "#080a0d");
  Ei.themaAnwenden({ farbwelt: "lavendel", speedLines: true }, wurzel);
  assert.equal(stil.get("--accent"), "#5a4cff");
  assert.equal(stil.get("--ansicht-hintergrund"), "#000000");
  E.themaSetzen({ farbwelt: "hell", akzent: "#123456" });
  assert.deepEqual(E.thema.value, { farbwelt: "hell", akzent: "#123456", speedLines: true });
  E.themaSetzen({ akzent: null, hintergrund: "#222222" });
  assert.deepEqual(E.thema.value, { farbwelt: "hell", farben: { hintergrund: "#222222" }, speedLines: true });
  E.themaSetzen({ farbwelt: "voron" });
  assert.deepEqual(E.thema.value, { farbwelt: "voron", speedLines: true }, "Akzent und 3D-Fläche gelten je Farbwelt");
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
  for (const name of ["Neu …", "Öffnen …", "Zuletzt geöffnet", "Speichern", "Speichern unter …", "Importieren …", "Exportieren …", "Einstellungen …", "Beenden"]) assert.ok(h.includes(name), name);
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
  for (const name of ["Rückgängig", "Wiederholen", "Duplizieren", "Löschen", "Alles auswählen", "Auswahl aufheben", "Befehlssuche …"]) assert.ok(h.includes(name), name);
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
  P.wiederherstellung.value = null;
  Tast.startfensterOffen.value = null;
});
await test("SSR Einstellungen: drei Bereiche, Felder je Bereich, Tastenkürzel-Tabelle mit eigener Taste", () => {
  assert.equal(render(<Ei.EinstellungenFenster />), "");
  Tast.einstellungenOffen.value = "allgemein";
  let h = render(<Ei.EinstellungenFenster />);
  for (const id of ["einst-bereich-allgemein", "einst-bereich-aussehen", "einst-bereich-tasten", "einst-einheit-mm", "einst-einheit-zoll", "einst-raster", "einst-autosave", "einst-autosaveMinuten", "einst-sicherungen", "einst-zuletztAnzahl", "einst-startfenster", "einst-reset-allgemein"])
    assert.match(h, new RegExp(`data-testid="${id}"`), id);
  assert.match(h, /class="rahmen-fenster einstellungen"/, "Tasten im Fenster gehören dem Fenster");
  Tast.einstellungenOffen.value = "aussehen";
  h = render(<Ei.EinstellungenFenster />);
  for (const id of ["einst-farbwelt-lavendel", "einst-farbwelt-midnight", "einst-farbwelt-hell", "einst-farbwelt-zaribo", "einst-farbwelt-voron", "einst-akzent", "einst-hintergrund", "einst-speedlines", "einst-maus-formwerk", "einst-maus-blender", "einst-maus-fusion", "einst-maus-plasticity"])
    assert.match(h, new RegExp(`data-testid="${id}"`), id);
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
await test("SSR App2: Rahmen hängt drin, Statusleiste zeigt „Raster 1 cm“, Einheit und Fangschritt im Tooltip (F13)", () => {
  E.einstellen("einheit", "zoll");
  E.einstellen("raster", 2.54);
  const h = render(<App2 />);
  assert.match(h, /role="menubar"/);
  assert.match(h, /title="Einheit Zoll · Fangschritt 0,1 in"/);
  assert.match(h, /data-testid="raster-status">Raster 1 cm</);
  assert.doesNotMatch(h, /drucker-wahl|Druckerwahl/);
  zuruecksetzen();
  // Stil: die Farbwelten setzen ihre Variablen aus stil/farbwelten.ts (themen.css gibt es seit F14 nicht mehr)
  const css = readFileSync("src/stil/app2.css", "utf8");
  assert.doesNotMatch(css, /themen\.css/);
});

await test("Befehlssuche: nur echte Mausbewegung wählt eine Zeile (ruhender Zeiger beim Öffnen/Tippen nicht)", () => {
  assert.equal(zeigerBewegt(null, { x: 700, y: 400 }), false); // erstes Ereignis nach dem Öffnen: nur merken
  assert.equal(zeigerBewegt({ x: 700, y: 400 }, { x: 700, y: 400 }), false); // Liste rückt unter dem Zeiger
  assert.equal(zeigerBewegt({ x: 700, y: 400 }, { x: 701, y: 400 }), true);
  assert.equal(zeigerBewegt({ x: 700, y: 400 }, { x: 700, y: 399 }), true);
});

console.log(`\nAlle ${n} Rahmen-Tests bestanden.`);
