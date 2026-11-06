// Rezept-Regal und Rezept-Panel ohne Browser (F12 F5/F4): das Regal steht in allen vier Anordnungen, zeigt die Rezepte des
// Projekts (und das Regal, wenn es eins gibt), das Panel baut seine Felder aus den Parametern des Rezepts (Name, Einheit,
// min/max, Startwert), min/max greifen, ein Fehler steht am Feld; die Aufnahme hat ihr Kennzeichen; die Farben des Regals
// kommen nur aus Tokens und sind in beiden Farbwelten lesbar.
//   vite build --ssr scripts/rezept-ui-test.tsx --outDir .ui-test/rezept --emptyOutDir && node .ui-test/rezept/rezept-ui-test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { render } from "preact-render-to-string";
import type { Rezept } from "../src/daten/rezept.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { SzObjekt, Zustand } from "../src/szene/szene.ts";

const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });

const R = await import("../src/befehle/rahmen.ts");
const { App2 } = await import("../src/app/ui/App2.tsx");
const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
const { ANORDNUNG_LISTE } = await import("../src/app/ui/leisten.ts");
const { RezeptRegal, Aufnahmekennzeichen } = await import("../src/app/ui/RezeptRegal.tsx");
const { rezeptDef, rezeptErzeugerAnmelden, rezeptFelder } = await import("../src/erzeuger/rezept/befehl.ts");
const { erzeugerWerte } = await import("../src/erzeuger/bearbeiten.ts");
const { regalListe, regalFehler } = await import("../src/rezepte/aktionen.ts");
const { regalSetzen, regalAus } = await import("../src/fern/methoden-rezept.ts");
const { aufnahmeStatus } = await import("../src/fern/methoden-rezept-aufnahme.ts");
const { laden, zustand } = await import("../src/app/zustand.ts");
const { Eigenschaften } = await import("../src/app/ui/Seiten.tsx");
const { FARBWELT_LISTE, farbweltVariablen } = await import("../src/stil/farbwelten.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
katalogAnmelden();
rezeptErzeugerAnmelden();
R.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => zustand.peek() as Zustand, uebernehmen: () => {} });

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  if (R.aktiv.value) {
    R.abbrechen("test");
    await R.naechsteAnforderung();
  }
  n++;
  console.log(`✓ ${name}`);
};

const rezept: Rezept = {
  id: "r1",
  name: "Handyhalter",
  version: 1,
  parameter: [
    { name: "innenbreite", wert: 78, min: 20, max: 150, einheit: "mm", text: "lichte Breite für das Handy" },
    { name: "wand", wert: 3, min: 1, max: 8, einheit: "mm", schritt: 0.5 },
    { name: "fasen", wert: 2, einheit: "×" },
  ],
  schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${innenbreite}", 10, 10] }, als: "$k" }],
  ergebnis: ["$k"],
  quelle: { client: "Claude", datum: "2026-11-03T08:00:00.000Z" },
};
const teil = (id: string, name: string): SzObjekt =>
  ({ id, name, art: "koerper", handle: 1, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], erzeuger: { art: "rezept", version: 1, parameter: { rezept: "r1", ergebnis: "$k", lage: "[]", innenbreite: 85, wand: 3, fasen: 2 } } }) as unknown as SzObjekt;
const zeigen = (rezepte: Rezept[], ...objekte: SzObjekt[]) =>
  laden({ szene: { objekte: new Map(objekte.map((o) => [o.id, o])), gruppen: [], komponenten: [], variablen: [], ...(rezepte.length && { rezepte }) }, auswahl: { objekte: objekte.map((o) => o.id).slice(0, 1), teile: [] } });

await test("Das Regal steht in allen vier Anordnungen (Werkstatt, Werkbank, Geführt, Klassisch) – Form, Titel und Zeile des Rezepts", () => {
  zeigen([rezept], teil("t1", "Handyhalter"));
  const formen: Record<string, string> = { werkstatt: "spalte", klassisch: "spalte", gefuehrt: "gefuehrt", werkbank: "karte" };
  assert.deepEqual(ANORDNUNG_LISTE.map((a) => a.id).sort(), Object.keys(formen).sort());
  for (const a of ANORDNUNG_LISTE) {
    anordnungSetzen(a.id);
    const h = render(<App2 />);
    assert.match(h, new RegExp(`data-testid="rezept-regal" data-form="${formen[a.id]}"`), `${a.id}: Regal da`);
    assert.equal((h.match(/data-testid="rezept-regal"/g) ?? []).length, 1, `${a.id}: genau einmal`);
    if (a.id === "gefuehrt") assert.match(h, /MEINE REZEPTE/);
    else assert.match(h, /REZEPTE <span class="zahl">1<\/span>/);
    if (a.id !== "werkbank") {
      assert.match(h, /data-testid="rezept-r1"/, `${a.id}: Zeile`);
      assert.match(h, />Handyhalter<\/button>/);
      assert.match(h, /1 Teil · 3 Maße/);
      assert.match(h, /data-testid="rezept-aendern-r1"/);
      assert.match(h, /data-testid="rezept-neu-r1"/);
    } else assert.match(h, /data-testid="rezept-regal-kopf"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*data-testid="rezept-regal-kopf"/, "Werkbank: Karte zu");
  }
  anordnungSetzen("werkstatt");
});

await test("Leer: nichts zu zeigen, kein leerer Block; mit Regal-Vorlagen erscheint der Block auch ohne Rezepte (Hinweis); ohne Preload kein Regal-Abschnitt, mit Regal die Vorlagen, Fehler und kaputte Dateien", async () => {
  zeigen([], teil("t1", "Anderes"));
  assert.equal(render(<RezeptRegal form="spalte" />), "", "ohne Rezepte, Regal und Aufnahme: nichts");
  assert.doesNotMatch(render(<App2 />), /data-testid="rezept-regal"/);
  regalSetzen(regalAus({ liste: async () => ({ ok: true, wert: [] }), lesen: async () => ({ ok: false, code: "nicht_gefunden", text: "x" }), schreiben: async () => ({ ok: true, wert: undefined }) }));
  regalListe.value = [{ id: "a1", name: "Dose", parameter: ["breite", "hoehe"] }];
  let h = render(<RezeptRegal form="spalte" />);
  assert.match(h, /data-testid="rezepte-leer"/, "Hinweis statt Liste");
  assert.match(h, /data-testid="regal-holen-a1"/);
  regalListe.value = null;
  regalSetzen(undefined);
  zeigen([rezept], teil("t1", "Handyhalter"));
  h = render(<RezeptRegal form="spalte" />);
  assert.doesNotMatch(h, /data-testid="regal-liste"/, "kein Regal im reinen Browser");
  regalSetzen(regalAus({ liste: async () => ({ ok: true, wert: [] }), lesen: async () => ({ ok: false, code: "nicht_gefunden", text: "x" }), schreiben: async () => ({ ok: true, wert: undefined }) }));
  regalListe.value = [
    { id: "a1", name: "Dose", parameter: ["breite", "hoehe"] },
    { id: "k1", name: "Kaputt", parameter: [], ungueltig: "kein JSON" },
  ];
  h = render(<RezeptRegal form="spalte" />);
  assert.match(h, /REGAL <span class="zahl">2<\/span>/);
  assert.match(h, /data-testid="regal-holen-a1"/);
  assert.match(h, /data-testid="regal-k1"[^>]*>[\s\S]*kaputt: kein JSON/);
  assert.match(h, /<button[^>]*disabled[^>]*data-testid="regal-holen-k1"/, "kaputte Datei lässt sich nicht holen");
  assert.match(h, /data-testid="rezept-regal-r1"/, "↥ Ins Regal legen");
  regalFehler.value = "Regal nicht lesbar";
  assert.match(render(<RezeptRegal form="spalte" />), /role="alert">Regal nicht lesbar/);
  regalFehler.value = null;
  regalListe.value = null;
  regalSetzen(undefined);
});

await test("Aufnahme: das Kennzeichen „● Aufnahme“ in der Leiste, mit Name und Zahl der Schritte; weg, wenn keine läuft", () => {
  aufnahmeStatus.value = null;
  assert.equal(render(<Aufnahmekennzeichen />), "");
  aufnahmeStatus.value = { name: "Platte", schritte: 3, client: "Claude" };
  const h = render(<Aufnahmekennzeichen />);
  assert.match(h, /data-testid="rezept-aufnahme"/);
  assert.match(h, /● <\/span> Aufnahme „Platte“ · 3|Aufnahme „Platte“/);
  assert.match(h, /title="Claude nimmt das Rezept „Platte“ auf/);
  zeigen([], teil("t1", "Anderes"));
  assert.match(render(<RezeptRegal form="spalte" />), /data-testid="rezept-aufnahme"/, "während der Aufnahme erscheint der Block auch ohne Rezepte");
  zeigen([rezept], teil("t1", "Handyhalter"));
  assert.match(render(<RezeptRegal form="spalte" />), /data-testid="rezept-aufnahme"/);
  // 1.0: „Aufnahme beenden“ steht da, solange aufgenommen wird – in Regal und Statusleiste mit eigener Testid
  assert.match(h, /data-testid="aufnahme-beenden-regal"[^>]*>Aufnahme beenden</);
  assert.match(render(<Aufnahmekennzeichen ort="leiste" />), /data-testid="aufnahme-beenden-leiste"/);
  anordnungSetzen("werkbank");
  const karte = render(<RezeptRegal form="karte" />);
  assert.match(karte, /data-testid="aufnahme-beenden-regal"/, "Werkbank: auch bei zugeklappter Karte");
  assert.ok(!/<button[^>]*rz-kopf[^>]*>(?:(?!<\/button>).)*<button/s.test(karte), "kein Knopf im Kopf-Knopf");
  anordnungSetzen("werkstatt");
  aufnahmeStatus.value = null;
  assert.ok(!render(<Aufnahmekennzeichen ort="leiste" />).includes("Aufnahme beenden"), "ohne Aufnahme kein Knopf");
});

await test("1.0-Review: Rechtsklick auf ein anderes Objekt bei laufendem Werkzeug – Löschen/Duplizieren (wirken auf die Auswahl) sind gesperrt, Sperren nimmt das angeklickte", async () => {
  const { objektEintraege } = await import("../src/app/ui/Kontextmenue.tsx");
  zeigen([rezept], teil("t1", "Handyhalter"), teil("t2", "Zweiter"));
  assert.deepEqual(zustand.peek().auswahl.objekte, ["t1"]);
  (await import("../src/erzeuger/ablauf.ts")).erzeugerBearbeitenAnmelden();
  const ende = R.starten("erzeuger.bearbeiten", { quelle: "nutzer", parameter: { id: "t1" } });
  await R.naechsteAnforderung(undefined, 2000);
  assert.ok(R.aktiv.value, "ein Werkzeug läuft");
  const titel = (l: ReturnType<typeof objektEintraege>, t: string) => (l.find((x) => x !== "—" && x.testid === t) as { titel?: string; gesperrt?: boolean });
  const fremd = objektEintraege("t2");
  for (const t of ["loeschen", "duplizieren"]) {
    assert.equal(titel(fremd, t).gesperrt, true, t);
    assert.match(titel(fremd, t).titel ?? "", /Erst den laufenden Befehl beenden/, t);
  }
  assert.equal(titel(fremd, "sperren").gesperrt, false, "Sperren wirkt direkt aufs angeklickte Objekt");
  assert.doesNotMatch(titel(objektEintraege("t1"), "loeschen").titel ?? "", /laufenden Befehl/, "das gewählte Objekt: Löschen meint die Auswahl – passt");
  R.abbrechen("test");
  await ende;
});

await test("1.0 Kontextmenü: Objekt (Parameter ändern, Ins Regal legen beim Rezept-Teil, Sperren, Ausblenden, Duplizieren, Löschen) und Rezept (Werte ändern, Weiteres Teil, Ins Regal legen)", async () => {
  const { objektEintraege, rezeptEintraege, kontextMenueOeffnen, KontextMenue } = await import("../src/app/ui/Kontextmenue.tsx");
  regalSetzen(regalAus({ liste: async () => ({ ok: true, wert: [] }), lesen: async () => ({ ok: false, code: "nicht_gefunden", text: "x" }), schreiben: async () => ({ ok: true, wert: undefined }) }));
  zeigen([rezept], teil("t1", "Handyhalter"));
  const namen = (l: ReturnType<typeof objektEintraege>) => l.map((x) => (x === "—" ? "—" : `${x.name}${x.gesperrt ? " (aus)" : ""}`));
  assert.deepEqual(namen(objektEintraege("t1")), ["Parameter ändern", "Ins Regal legen", "—", "Sperren", "Ausblenden", "—", "Duplizieren (aus)", "Löschen (aus)"], "ohne Kern: Duplizieren/Löschen aus");
  const gesperrt = { ...teil("t1", "Handyhalter"), gesperrt: true } as SzObjekt;
  zeigen([rezept], gesperrt);
  const l = objektEintraege("t1");
  assert.equal((l[3] as { name: string }).name, "Entsperren");
  assert.equal((l.at(-1) as { gesperrt?: boolean; titel?: string }).gesperrt, true);
  assert.match((l.at(-1) as { titel: string }).titel, /gesperrt – erst entsperren/);
  assert.deepEqual(namen(rezeptEintraege("r1")), ["Werte ändern", "Weiteres Teil", "Ins Regal legen"]);
  regalSetzen(undefined);
  assert.deepEqual(namen(rezeptEintraege("r1")), ["Werte ändern", "Weiteres Teil"], "ohne Regal (Browser) kein „Ins Regal legen“");
  kontextMenueOeffnen(10, 20, "Handyhalter", objektEintraege("t1"));
  const h = render(<KontextMenue />);
  assert.match(h, /role="menu" aria-label="Kontextmenü: Handyhalter"/);
  assert.match(h, /data-testid="kontext-sperren"[^>]*>.*Entsperren/);
  (await import("../src/app/ui/Kontextmenue.tsx")).kontextMenueSchliessen();
  assert.equal(render(<KontextMenue />), "");
});

await test("Panel: Felder aus den Parametern (Name, Einheit, min/max, Schritt, Startwert, Abschnitt); die Eigenschaften zeigen die Werte und „Ins Regal legen“", () => {
  const felder = rezeptFelder(rezept, { innenbreite: 85, wand: 3, fasen: 2 });
  assert.deepEqual(felder.map((f) => f.id), ["innenbreite", "wand", "fasen"]);
  assert.deepEqual([felder[0]!.wert, felder[0]!.min, felder[0]!.max, felder[0]!.einheit, felder[0]!.startwert], [85, 20, 150, "mm", 78]);
  assert.deepEqual([felder[1]!.schritt, felder[2]!.einheit, felder[2]!.min], [0.5, "×", undefined]);
  assert.ok(felder.every((f) => f.ort === "seite" && f.abschnitt === "Rezept ‚Handyhalter‘"));
  // fragen() des Erzeugers = dieselben Felder (die Werte-Chips der Eigenschaften)
  zeigen([rezept], teil("t1", "Handyhalter"));
  const o = zustand.peek().szene.objekte.get("t1")!;
  assert.deepEqual(erzeugerWerte(o).map((w) => [w.name, w.text]), [["innenbreite", "85"], ["wand", "3"], ["fasen", "2"]]);
  const h = render(<Eigenschaften />);
  assert.match(h, /Rezept/);
  assert.match(h, /data-testid="rezept-ins-regal"/);
  assert.match(h, /data-testid="parameter-aendern"/);
  assert.equal(rezeptDef.art, "rezept");
});

await test("Panel: min/max greifen (Rahmen lehnt ab), ein Fehler steht am Feld (abgelehnt), Enter ohne Änderung schließt ohne Schritt", async () => {
  zeigen([rezept], teil("t1", "Handyhalter"));
  const { erzeugerBearbeitenAnmelden } = await import("../src/erzeuger/ablauf.ts");
  erzeugerBearbeitenAnmelden();
  const ende = R.starten("erzeuger.bearbeiten", { quelle: "nutzer", parameter: { id: "t1" } });
  const f = await R.naechsteAnforderung(undefined, 2000);
  assert.ok(f, "das Panel fragt");
  assert.match(f.hinweis, /Rezept ‚Handyhalter‘ – Werte ändern, Enter spielt neu ab/);
  assert.equal(f.felder.length, 3);
  assert.equal(R.antworten({ art: "feld", feld: "innenbreite", wert: 500 }), false, "über max 150: abgelehnt");
  assert.match(R.anforderung.peek()?.abgelehnt?.grund ?? "", /150/);
  assert.equal(R.antworten({ art: "feld", feld: "innenbreite", wert: 90 }), true);
  let g = await R.naechsteAnforderung(f, 2000);
  assert.equal(g?.felder.find((x) => x.id === "innenbreite")?.wert, 90, "das Feld zeigt den neuen Wert");
  assert.equal(R.antworten({ art: "feld", feld: "innenbreite", wert: 85 }), true); // zurück auf den Wert des Teils
  g = await R.naechsteAnforderung(g, 2000);
  // Enter ohne Änderung: der Befehl endet ohne Schritt
  assert.equal(R.antworten({ art: "fertig" }), true);
  const r = await ende;
  assert.deepEqual(r.schritte, [], "nichts übernommen");
});

await test("Farben: .rz-* nur mit Tokens (keine festen Farben), alle Tokens gibt es, und in beiden Farbwelten sind Name, Meta und Titel lesbar (≥ 4,5:1)", () => {
  const css = readFileSync("src/stil/anordnungen.css", "utf8");
  const a = css.indexOf("/* Rezept-Regal (F12 F5)");
  assert.ok(a > 0, "Abschnitt da");
  const teilCss = css.slice(a);
  assert.doesNotMatch(teilCss.replace(/box-shadow:[^;]*;/g, ""), /#[0-9a-f]{3,8}\b|rgba?\(/i, "feste Farbe im Regal");
  const tokensCss = readFileSync("src/stil/tokens.css", "utf8");
  const verwendet = [...new Set([...teilCss.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]!))];
  const definiert = new Set([...tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]!));
  for (const t of verwendet) assert.ok(definiert.has(t), `Token ${t} gibt es nicht`);
  const basis: Record<string, string> = {};
  for (const m of tokensCss.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) basis[m[1]!] = m[2]!.replace(/\/\*.*?\*\//g, "").trim();
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const kontrast = (x: string, y: string) => (Math.max(lum(x), lum(y)) + 0.05) / (Math.min(lum(x), lum(y)) + 0.05);
  assert.ok(FARBWELT_LISTE.length >= 2);
  for (const w of FARBWELT_LISTE) {
    const alle = { ...basis, ...farbweltVariablen({ farbwelt: w.id, speedLines: true }) };
    const lesen = (name: string, tiefe = 0): string => {
      const v = alle[name];
      const r = typeof v === "string" ? /^var\((--[a-z0-9-]+)\)$/.exec(v) : null;
      return v === undefined || tiefe > 8 ? "" : r ? lesen(r[1]!, tiefe + 1) : v;
    };
    // Zeile: Name (--text) und Meta (--meta) auf dem Panel; Titel (--dim) auf dem Panel; Knopf (--text-soft) auf --card-alt; Hinweis (--accent-hi) auf --card-alt
    for (const [vorn, hinten] of [["--text", "--panel"], ["--meta", "--panel"], ["--dim", "--panel"], ["--text-soft", "--card-alt"], ["--accent-hi", "--card-alt"], ["--text", "--accent-bg"]] as const)
      assert.ok(kontrast(lesen(vorn), lesen(hinten)) >= 4.5, `${w.id}: ${vorn} auf ${hinten} ${kontrast(lesen(vorn), lesen(hinten)).toFixed(2)}`);
    assert.ok(kontrast(lesen("--danger"), lesen("--panel")) >= 3, `${w.id}: --danger auf --panel`);
  }
});

console.log(`\n${n} Rezept-UI-Tests grün`);
