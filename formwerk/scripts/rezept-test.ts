// Rezepte (docs/fernsteuerung.md#rezepte) – anlegen, ändern und neu
// abspielen, Fehler mit Rollback, Aufnahme, Speichern/Laden, Direktbearbeitung, Regal. Node mit WASM-Kern bzw. fwkern und
// echtem Verteiler (wie fern-stapel-test); die Sollwerte sind analytisch (Quader, Hüllen, Abstände).
//   node scripts/rezept-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { aufraeumenPlanen, k, kernSetzen, laden, rueckgaengig, stand, uebernehmen, verlaufEintraege, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { aktiv, anforderung, antworten, meldung, naechsteAnforderung, starten } from "../src/befehle/rahmen.ts";
import { rezeptDirektAus, rezeptDirektEinrichten } from "../src/rezepte/direkt.ts";
import { rezeptErzeugerAnmelden } from "../src/erzeuger/rezept/befehl.ts";
import { bearbeitbar } from "../src/erzeuger/registry.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenMessenAnmelden } from "../src/fern/methoden-messen.ts";
import { weltHuelle } from "../src/fern/methoden-objekt.ts";
import { methodenRezeptAnmelden, type RegalRoh, regalAus, regalSetzen } from "../src/fern/methoden-rezept.ts";
import { aufnahmeLaeuft } from "../src/fern/methoden-rezept-aufnahme.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import type { Ergebnis, Methode } from "../src/fern/protokoll.ts";
import { ausfuehren, type FernKontext, fehlerBild } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { rollenLesen } from "../src/szene/rollen.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
(await import("../src/werkzeuge/export.ts")).exportAnmelden();
(await import("../src/werkzeuge/bohrung.ts")).bohrungAnmelden();
(await import("../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
regionenStarten();
(await import("../src/app/ebenen.ts")).ebenenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
methodenStapelAnmelden();
methodenMessenAnmelden();
(await import("../src/erzeuger/ablauf.ts")).erzeugerMethodenAnmelden();
rezeptErzeugerAnmelden();
methodenRezeptAnmelden();
(await import("../src/fern/methoden-rezept-aufnahme.ts")).aufnahmeAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  if (process.env.REZEPT_NUR && !new RegExp(process.env.REZEPT_NUR).test(name)) return; // nur ausgewählte Tests (Fehlersuche)
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const nahe = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) <= tol;
const naheVec = (a: readonly number[], b: readonly number[], tol = 1e-3) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]!) <= tol);

const CLAUDE = { id: 1, name: "formwerk-mcp/claude-code" };
const kontext = (signal = new AbortController().signal): FernKontext => ({ methode: "test", signal, client: { ...CLAUDE, cwd: null }, zeitlimitMs: 0 });
async function rufen<M extends Methode>(m: M, p: Record<string, unknown> = {}, kx: FernKontext = kontext()): Promise<Ergebnis<M>> {
  return (await ausfuehren(m, p, kx)) as Ergebnis<M>;
}
async function fehler(m: string, p: Record<string, unknown>, kuerzel: string, kx: FernKontext = kontext()) {
  try {
    const r = await ausfuehren(m, p, kx);
    assert.fail(`${m}: Fehler ${kuerzel} erwartet, kam ${JSON.stringify(r).slice(0, 400)}`);
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e;
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, kuerzel, `${m}: erwartet ${kuerzel}, kam ${f.kuerzel}: ${f.text}`);
    return { text: f.text, daten: (f.daten ?? {}) as Record<string, any> };
  }
}
const neueSzene = async () => {
  await rufen("projekt.neu", { verwerfen: true });
  assert.equal(zustand.peek().szene.objekte.size, 0);
};
const objekt = (ref: string): SzObjekt => {
  const s = zustand.peek().szene;
  return s.objekte.get(ref) ?? [...s.objekte.values()].find((o) => o.name === ref)!;
};
async function huelle(ref: string) {
  const h = await weltHuelle(objekt(ref));
  assert.ok(h, `${ref}: ohne Hülle`);
  return h;
}
const verlaufZahl = () => verlaufEintraege().eintraege.length;
const meldungText = () => (meldung.peek()?.art === "fehler" ? meldung.peek()!.text : "");
async function ruhe() {
  for (let i = 0; i < 500 && aktiv.peek(); i++) await schlaf(2);
}

// ── Beispiel-Rezept: Handyhalter (Platte, Block mit Hohlraum, zwei Senkungen, Fasen) ─────────────────────
const HALTER = {
  name: "Handyhalter",
  parameter: { innenbreite: { wert: 78, min: 20, max: 150, einheit: "mm", text: "lichte Breite für das Handy" }, handy: { wert: 10 }, wand: { wert: 3 }, platte: { wert: 4 } },
  schritte: [
    { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${innenbreite+2*wand}", 80, "${platte}"] }, als: "$platte" },
    { befehl: "koerper.quader", parameter: { mitte: [0, -31, 0], groesse: ["${innenbreite+2*wand}", 18, "${platte+handy+wand}"] }, als: "$block" },
    { befehl: "koerper.quader", parameter: { mitte: [0, -28.5, "${platte}"], groesse: ["${innenbreite}", 17, "${handy}"] }, als: "$hohlraum" },
    { befehl: "koerper.vereinen", auswahl: { objekte: ["$platte", "$block"] }, als: "$halter" },
    { befehl: "koerper.abziehen", auswahl: { objekte: ["$halter", "$hohlraum"] } },
    { befehl: "koerper.bohrung", parameter: { orte: [{ objekt: "$halter", rolle: "oben", punkt: [-20, 15, 4] }, { objekt: "$halter", rolle: "oben", punkt: [20, 15, 4] }], groesse: "M4", typ: "senkkopf" } },
    { befehl: "bearbeiten.fase", parameter: { kanten: { objekt: "$halter", art: "kante", filter: { kante: "konvex", nicht: { typ: "kreis" } } }, breite: 1 } },
    { pruefe: { objekt: "$halter", max: ["${innenbreite/2+wand}", 40, "${platte+handy+wand}"] } },
  ],
  ergebnis: ["$halter"],
};
const halterAnlegen = (extra: Record<string, unknown> = {}) => rufen("rezept.anlegen", { ...HALTER, ausgabe: "kurz", ...extra });
async function abstandHohlraum(ref = "Handyhalter") {
  const r = (await rufen("messen", { a: { objekt: ref, rolle: "hohlraum.links" }, b: { objekt: ref, rolle: "hohlraum.rechts" }, art: "abstand" })) as any;
  return r.abstand.min as number;
}
const zylinder = async (ref: string) => {
  const g = await objektGeometrie(objekt(ref), "welt", true);
  return g!.flaechen!.filter((f: any) => f.typ === "kegel" || f.typ === "zylinder").length;
};

// ══ 1. Anlegen, Ändern, Neu-Abspielen ═══════════════════════════════════════════════════════════════════

await test("Handyhalter anlegen: Hülle ±42/±40/0…17, ein Verlaufsschritt, Rezept-Teil mit Rollen; innenbreite 85 → ±45,5, Hohlraum-Abstand 85, Senkungen und Fasen da, Id und Name gleich, ein Schritt, Undo → 78; verschoben bleibt verschoben", async () => {
  await neueSzene();
  const v0 = verlaufZahl();
  const r = (await halterAnlegen()) as any;
  assert.equal(r.ok, true);
  assert.equal(verlaufZahl(), v0 + 1, "ein Verlaufsschritt");
  assert.equal(verlaufEintraege().eintraege.at(-1)!.name, "Rezept ‚Handyhalter‘");
  const s = zustand.peek().szene;
  assert.equal(s.objekte.size, 1, "nur das Ergebnis bleibt");
  assert.equal(s.rezepte?.length, 1);
  const halter = [...s.objekte.values()][0] as any;
  assert.equal(halter.name, "Handyhalter");
  assert.equal(halter.erzeuger.art, "rezept");
  assert.equal(halter.erzeuger.parameter.rezept, s.rezepte![0]!.id);
  assert.equal(halter.erzeuger.parameter.innenbreite, 78);
  const b = bearbeitbar(halter, "rezept");
  assert.ok(b.ok, "bearbeitbar");
  let h = await huelle("Handyhalter");
  assert.ok(naheVec(h.min, [-42, -40, 0]) && naheVec(h.max, [42, 40, 17]), JSON.stringify(h));
  { const ab = await abstandHohlraum(); assert.ok(nahe(ab, 78), "Hohlraum 78: " + ab); }
  const id = halter.id;
  const zyl0 = await zylinder("Handyhalter");
  assert.ok(zyl0 >= 2, "2 Senkungen");
  const flaechen0 = (await objektGeometrie(objekt("Handyhalter")))!.flaechenAnzahl;

  const v1 = verlaufZahl();
  const gesetzt = (await rufen("rezept.setzen", { id: "Handyhalter", parameter: { innenbreite: 85 } })) as any;
  assert.equal(gesetzt.ok, true);
  assert.match(gesetzt.geaendert, /innenbreite 78 → 85/);
  assert.equal(verlaufZahl(), v1 + 1, "ein Schritt");
  assert.equal(verlaufEintraege().eintraege.at(-1)!.name, "Rezept ‚Handyhalter‘: innenbreite 78 → 85");
  assert.equal(zustand.peek().szene.objekte.size, 1);
  assert.equal(objekt("Handyhalter").id, id, "Id bleibt");
  h = await huelle("Handyhalter");
  assert.ok(naheVec(h.min, [-45.5, -40, 0]) && naheVec(h.max, [45.5, 40, 17]), JSON.stringify(h));
  assert.ok(nahe(await abstandHohlraum(), 85), "Hohlraum 85");
  assert.equal(await zylinder("Handyhalter"), zyl0, "Senkungen noch da");
  assert.equal((await objektGeometrie(objekt("Handyhalter")))!.flaechenAnzahl, flaechen0, "Fasen noch da (gleiche Flächenzahl)");
  assert.equal((objekt("Handyhalter") as any).erzeuger.parameter.innenbreite, 85);

  assert.ok(rueckgaengig());
  assert.ok(nahe(await abstandHohlraum(), 78), "Undo → 78");
  assert.ok(wiederholen());
  assert.ok(nahe(await abstandHohlraum(), 85));

  // verschoben, dann 85 → bleibt dort
  await rufen("objekt.aendern", { ids: ["Handyhalter"], platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1] });
  h = await huelle("Handyhalter");
  assert.ok(nahe(h.min[0], 54.5), JSON.stringify(h));
  await rufen("rezept.setzen", { id: "Handyhalter", parameter: { innenbreite: 90 } });
  h = await huelle("Handyhalter");
  assert.ok(naheVec(h.min, [100 - 48, -40, 0]) && naheVec(h.max, [100 + 48, 40, 17]), `bleibt bei x=100: ${JSON.stringify(h)}`);
  assert.ok(nahe(await abstandHohlraum(), 90));
});

// Kern-Handles nach dem Aufräumen – bis die Zahl zweimal gleich ist
async function handleZahl(): Promise<number> {
  await ruhe();
  let m = -1;
  for (let i = 0; i < 40; i++) {
    aufraeumenPlanen();
    await schlaf(60);
    const x = (await k().anfrage("status", {})).handles;
    if (x === m) return x;
    m = x;
  }
  assert.fail("Handle-Zahl kommt nicht zur Ruhe");
}

// ══ 2. Fehler ═══════════════════════════════════════════════════════════════════════════════════════════

await test("Fehler: Schritt scheitert → stapel_fehler, Geometrie, Handles, Verlauf und Werte wie vorher; Wert über max → params, nichts abgespielt; fremde Objekt-Id/Name und Tags im Rezept → abgelehnt", async () => {
  await neueSzene();
  await halterAnlegen();
  const o0 = objekt("Handyhalter") as any;
  const h0 = await huelle("Handyhalter");
  const verlauf0 = verlaufZahl();
  const stand0 = stand.peek();
  const handles0 = await handleZahl();
  // wand 0.5: die Platte/Wand ist so dünn, dass etwas im Rezept scheitert (Fase 1 mm, Prüfung der Hülle …)
  const f = await fehler("rezept.setzen", { id: "Handyhalter", parameter: { wand: 0.5 } }, "stapel_fehler");
  assert.equal(f.daten.zurueckgesetzt, true, f.text);
  if (process.env.REZEPT_LOG) console.log("   Fehlertext:", f.text);
  assert.ok(typeof f.daten.index === "number", "Index des Schritts");
  assert.match(f.text, /Schritt \d+/);
  const o1 = objekt("Handyhalter") as any;
  assert.equal(o1, o0, "dasselbe Objekt (Identität)");
  assert.equal(o1.handle, o0.handle);
  assert.deepEqual(await huelle("Handyhalter"), h0);
  assert.equal(verlaufZahl(), verlauf0, "Verlauf unverändert");
  assert.equal(o1.erzeuger.parameter.wand, 3);
  assert.equal(zustand.peek().szene.objekte.size, 1);
  assert.equal(await handleZahl(), handles0, "Kern-Handles wie vorher");
  assert.ok(stand.peek() >= stand0);

  // über max → params mit dem Parameternamen, nichts abgespielt
  const v1 = verlaufZahl();
  const p = await fehler("rezept.setzen", { id: "Handyhalter", parameter: { innenbreite: 200 } }, "params");
  assert.equal(p.daten.probleme[0].pfad, "parameter.innenbreite");
  assert.match(p.text, /über dem Maximum 150/);
  assert.equal(verlaufZahl(), v1);
  assert.equal(objekt("Handyhalter"), o0);
  await fehler("rezept.setzen", { id: "Handyhalter", parameter: { gibtsnicht: 1 } }, "params");

  // fremde Objekt-Id / fremder Name / Tag
  await rufen("objekt.aendern", { ids: ["Handyhalter"], name: "Anderes" });
  const fremd = (s: Record<string, unknown>[]) => rufen("rezept.anlegen", { name: "Fremd", schritte: s, ergebnis: ["$a"] });
  const q = { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: [10, 10, 10] }, als: "$a" };
  const e1 = await fehler("rezept.anlegen", { name: "Fremd", schritte: [q, { befehl: "bearbeiten.fase", auswahl: { objekte: [o0.id] }, parameter: { kanten: { objekt: "$a", art: "kante", filter: { kante: "konvex" } }, breite: 1 } }], ergebnis: ["$a"] }, "params");
  assert.match(e1.text, /greift auf ‚.*‘ zu – erst als eigenen Schritt anlegen/);
  const e2 = await fehler("rezept.anlegen", { name: "Fremd", schritte: [q, { befehl: "bearbeiten.fase", auswahl: { objekte: ["Anderes"] }, parameter: { kanten: { objekt: "$a", art: "kante", filter: { kante: "konvex" } }, breite: 1 } }], ergebnis: ["$a"] }, "params");
  assert.match(e2.text, /‚Anderes‘/);
  const e3 = await fehler("rezept.anlegen", { name: "Fremd", schritte: [q, { befehl: "bearbeiten.fase", parameter: { kanten: { objekt: "$a", art: "kante", tag: 3 }, breite: 1 } }], ergebnis: ["$a"] }, "params");
  assert.match(e3.text, /Tags gelten nur bis/);
  const e4 = await fehler("rezept.anlegen", { name: "Fremd", schritte: [q, { befehl: "bearbeiten.fase", auswahl: { objekte: ["$b"] }, parameter: { kanten: { objekt: "$a", art: "kante", filter: { kante: "konvex" } }, breite: 1 } }], ergebnis: ["$a"] }, "params");
  assert.match(e4.text, /Alias ‚\$b‘ gibt es hier noch nicht/);
  void fremd;
  assert.equal(zustand.peek().szene.rezepte?.length, 1, "kein Rezept dazugekommen");
});

// ══ 3. Speichern und Laden ══════════════════════════════════════════════════════════════════════════════

await test("Speichern/Laden: Rezept bitgleich, Ergebnis bearbeitbar, Verlauf im Projekt; gleiche Werte → Volumen und Hülle bitgleich; 0.8-Projekt ohne Rezepte bleibt ohne", async () => {
  await neueSzene();
  await halterAnlegen();
  await rufen("rezept.setzen", { id: "Handyhalter", parameter: { innenbreite: 85 } });
  const rezept0 = JSON.stringify(zustand.peek().szene.rezepte);
  const g0 = await objektGeometrie(objekt("Handyhalter"));
  const daten = await projektSchreiben(zustand.peek());
  const { unzipSync } = await import("fflate");
  const json = JSON.parse(new TextDecoder().decode(unzipSync(daten)["Metadata/formwerk.json"]!));
  assert.equal(json.manifest.version, 3, "Format bleibt 3");
  assert.equal(json.rezepte.length, 1);
  await rufen("projekt.neu", { verwerfen: true });
  assert.equal(zustand.peek().szene.rezepte, undefined);
  laden(alsZustand(await projektLesen(daten)));
  assert.equal(JSON.stringify(zustand.peek().szene.rezepte), rezept0, "Rezept bitgleich");
  const o = objekt("Handyhalter") as any;
  assert.ok(bearbeitbar(o, "rezept").ok, "bearbeitbar");
  assert.equal(o.erzeuger.parameter.innenbreite, 85);
  assert.deepEqual(await objektGeometrie(o), g0, "gleiche Geometrie nach dem Laden");
  // Undo funktioniert dank Verlauf im Projekt: zurück zu 78
  assert.ok(rueckgaengig());
  assert.ok(nahe(await abstandHohlraum(), 78));
  assert.ok(wiederholen());
  // wieder schreiben: bitgleich
  const daten2 = await projektSchreiben(zustand.peek());
  assert.equal(JSON.stringify(JSON.parse(new TextDecoder().decode(unzipSync(daten2)["Metadata/formwerk.json"]!)).rezepte), rezept0);
  // gleiche Werte (über einen Umweg) → bitgleiches Ergebnis
  await rufen("rezept.setzen", { id: "Handyhalter", parameter: { innenbreite: 79 } });
  await rufen("rezept.setzen", { id: "Handyhalter", parameter: { innenbreite: 85 } });
  assert.deepEqual(await objektGeometrie(objekt("Handyhalter")), g0, "gleiche Werte, gleiches Volumen und gleiche Hülle");
  // ein Projekt ohne Rezepte schreibt kein rezepte-Feld
  await rufen("projekt.neu", { verwerfen: true });
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: [10, 10, 10] } });
  const leer = JSON.parse(new TextDecoder().decode(unzipSync(await projektSchreiben(zustand.peek()))["Metadata/formwerk.json"]!));
  assert.equal("rezepte" in leer, false);
});

// ══ 4. Ausdrücke ════════════════════════════════════════════════════════════════════════════════════════

await test("Ausdrücke: Division durch 0 und unbekannte Namen → params mit Parametername und Vorschlag; Texte mit ${…} werden mit Dezimalpunkt eingesetzt; setzen nimmt Ausdrücke über andere Werte", async () => {
  await neueSzene();
  const q = (extra: Record<string, unknown>) => ({ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${breite}", 10, 10], ...extra }, als: "$a" });
  const basis = { name: "Probe", parameter: { breite: { wert: 20, min: 5, max: 100 } }, ergebnis: ["$a"] };
  const e1 = await fehler("rezept.anlegen", { ...basis, schritte: [q({ mitte: ["${breite/0}", 0, 0] })] }, "params");
  assert.equal(e1.daten.probleme[0].pfad, "parameter.breite");
  assert.match(e1.text, /Division durch 0/);
  const e2 = await fehler("rezept.anlegen", { ...basis, schritte: [q({ mitte: ["${breit*2}", 0, 0] })] }, "params");
  assert.match(e2.text, /Unbekannter Name „breit“.*meintest du „breite“/);
  assert.equal(e2.daten.probleme[0].pfad, "parameter.breit");
  const e3 = await fehler("rezept.anlegen", { ...basis, schritte: [q({ mitte: ["${evil()}", 0, 0] })] }, "params");
  assert.match(e3.text, /Unbekannte Funktion „evil“/);
  const e4 = await fehler("rezept.anlegen", { ...basis, schritte: [q({ mitte: ["${process.exit(1)}", 0, 0] })] }, "params");
  assert.ok(e4.text.length > 0);
  assert.equal(zustand.peek().szene.objekte.size, 0);
  assert.equal(zustand.peek().szene.rezepte, undefined);
  // Text mit Einsetzung: Kurzschrift-Punkt in antworten
  const r = (await rufen("rezept.anlegen", {
    name: "Kurz",
    parameter: { breite: { wert: 20 } },
    schritte: [{ befehl: "koerper.quader", antworten: ["@${-breite/2},0,0", "${breite} 10", "${min(breite, 8)}"], als: "$a" }],
    ergebnis: ["$a"],
  })) as any;
  assert.equal(r.ok, true);
  let h = await huelle("Kurz");
  assert.ok(naheVec(h.min, [-10, 0, 0]) && naheVec(h.max, [10, 10, 8]), JSON.stringify(h));
  await rufen("rezept.setzen", { id: "Kurz", parameter: { breite: "${breite+10}" } });
  h = await huelle("Kurz");
  assert.ok(naheVec(h.min, [-15, 0, 0]) && naheVec(h.max, [15, 10, 8]), JSON.stringify(h));
  await fehler("rezept.setzen", { id: "Kurz", parameter: { breit: 3 } }, "params");
});

// ══ 5. Ändern, Löschen, Lesen, weitere Teile, mehrere Ergebnisse ═══════════════════════════════════════════

await test("Parameternamen: Groß-/Kleinbuchstaben gelten (lochD, Breite_2); ungültige Namen nennen die Regel in der Fehlermeldung", async () => {
  await neueSzene();
  const def = (name: string, extra: Record<string, unknown> = {}) => ({ name: "Namen", parameter: { [name]: { wert: 20 } }, ergebnis: ["$a"], schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: [`\${${name}}`, 10, 10] }, als: "$a" }], ...extra });
  // vorher abgewiesen: lochD (nur a–z klein), loch_d ging
  await rufen("rezept.anlegen", def("lochD"));
  const h = (id: string) => weltHuelle(zustand.peek().szene.objekte.get(id)!);
  const o = [...zustand.peek().szene.objekte.values()][0]!;
  assert.equal((await h(o.id))!.max[0]!, 10, "lochD = 20 → Quader ±10");
  await rufen("rezept.setzen", { id: "Namen", parameter: { lochD: 30 } });
  assert.equal((await h(o.id))!.max[0]!, 15);
  await neueSzene();
  await rufen("rezept.anlegen", def("Breite_2"));
  // ungültig: Bindestrich, Ziffer vorn, Umlaut, Leerzeichen – die Meldung nennt die Regel und den Namen, die Szene bleibt leer
  for (const name of ["loch-d", "1breite", "bräite", "mit leer"]) {
    await neueSzene();
    const f = await fehler("rezept.anlegen", { ...def("ok"), parameter: { [name]: { wert: 20 } } }, "params");
    assert.match(f.text, /Buchstaben/, `${name}: ${f.text}`);
    assert.match(f.text, /a–z|A–Z/, `${name}: ${f.text}`);
    assert.match(f.text, /Ziffern/, `${name}: ${f.text}`);
    assert.ok(f.text.includes(`„${name}“`), `${name}: der Name steht in der Meldung: ${f.text}`);
    assert.equal(zustand.peek().szene.objekte.size, 0);
  }
  // auch die Listenform und rezept.aufnehmen
  const l = await fehler("rezept.anlegen", { ...def("ok"), parameter: [{ name: "x-y", wert: 5 }] }, "params");
  assert.match(l.text, /Buchstaben.*Ziffern/);
  const a = await fehler("rezept.aufnehmen", { name: "Auf", parameter: { "x-y": 5 } }, "params");
  assert.match(a.text, /Buchstaben.*Ziffern/);
});

await test("aendern ersetzt Schritte und spielt alle Teile neu ab (scheitert es, bleibt das alte Rezept); anlegen {aus} macht ein weiteres Teil; lesen/szene.lesen listen; loeschen macht die Teile flach; erzeuger.setzen/schema auf ein Rezept-Teil", async () => {
  await neueSzene();
  const def = { name: "Block", parameter: { b: { wert: 20, min: 5, max: 60 }, h: { wert: 10 } }, ergebnis: ["$k"], schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, "${h}"] }, als: "$k" }] };
  await rufen("rezept.anlegen", def);
  const id1 = objekt("Block").id;
  // zweites Teil aus demselben Rezept: gleiche Geometrie am Ursprung, eigene Id, eigener Name
  const z = (await rufen("rezept.anlegen", { aus: "Block", parameter: { b: 30 } })) as any;
  assert.equal(z.neuesRezept, false);
  assert.equal(zustand.peek().szene.rezepte!.length, 1);
  assert.equal(zustand.peek().szene.objekte.size, 2);
  const id2 = [...zustand.peek().szene.objekte.keys()].find((i) => i !== id1)!;
  assert.equal(objekt(id2).name, "Block 2");
  assert.ok(naheVec((await huelle(id2)).max, [15, 5, 10]));
  await fehler("rezept.setzen", { id: zustand.peek().szene.rezepte![0]!.id, parameter: { b: 31 } }, "mehrdeutig"); // das Rezept hat zwei Teile: objekt nennen
  await rufen("rezept.setzen", { id: "Block 2", parameter: { b: 40 } });
  assert.ok(naheVec((await huelle(id2)).max, [20, 5, 10]));
  assert.ok(naheVec((await huelle(id1)).max, [10, 5, 10]), "das andere Teil bleibt");

  // lesen
  const liste = (await rufen("rezept.lesen", {})) as any;
  assert.equal(liste.rezepte.length, 1);
  assert.deepEqual(liste.rezepte[0].parameter, ["b", "h"], "Liste kurz: Parameternamen");
  assert.equal(liste.rezepte[0].teile, 2, "Liste kurz: Zahl der Teile");
  const szLesen = (await rufen("szene.lesen", { detail: "kurz" })) as any;
  assert.deepEqual(szLesen.rezepte.map((r: any) => [r.name, r.parameter, r.teile]), [["Block", ["b", "h"], 2]], "szene.lesen nennt die Rezepte");
  const einzeln = (await rufen("rezept.lesen", { id: "Block 2", detail: "voll" })) as any;
  assert.equal(einzeln.werte.b, 40);
  assert.equal(einzeln.rezept.schritte.length, 1);

  // aendern: höher (h*2) – beide Teile ziehen mit, ein Schritt
  const v0 = verlaufZahl();
  const neueSchritte = [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, "${h*2}"] }, als: "$k" }];
  const a = (await rufen("rezept.aendern", { id: "Block", schritte: neueSchritte })) as any;
  assert.equal(a.ok, true);
  assert.equal(verlaufZahl(), v0 + 1, "ein Schritt");
  assert.ok(naheVec((await huelle(id1)).max, [10, 5, 20]));
  assert.ok(naheVec((await huelle(id2)).max, [20, 5, 20]));
  assert.equal(objekt(id1).id, id1);
  // aendern scheitert → das alte Rezept bleibt, nichts ändert sich
  const alt = JSON.stringify(zustand.peek().szene.rezepte);
  const bad = [{ befehl: "bearbeiten.fase", auswahl: { objekte: ["$k"] }, parameter: { kanten: { objekt: "$k", art: "kante", filter: { kante: "konvex" } }, breite: 100 } }];
  await fehler("rezept.aendern", { id: "Block", schritte: [neueSchritte[0], ...bad] }, "stapel_fehler");
  assert.equal(JSON.stringify(zustand.peek().szene.rezepte), alt, "altes Rezept bleibt");
  assert.ok(naheVec((await huelle(id1)).max, [10, 5, 20]));
  // Parameterdefinition ändern (max) ohne Schritte
  await fehler("rezept.aendern", { id: "Block", parameter: { b: { wert: 20, min: 5, max: 30 }, h: { wert: 10 } } }, "params"); // Block 2 steht auf 40
  await rufen("rezept.aendern", { id: "Block", parameter: { b: { wert: 20, min: 5, max: 50 }, h: { wert: 10 } } });
  await fehler("rezept.setzen", { id: "Block 2", parameter: { b: 60 } }, "params");

  // erzeuger.setzen / erzeuger.schema auf ein Rezept-Teil
  const es = (await rufen("erzeuger.setzen", { id: "Block 2", parameter: { b: 25 } })) as any;
  assert.deepEqual(es.geaendert, [id2]);
  assert.ok(naheVec((await huelle(id2)).max, [12.5, 5, 20]));
  const sch = (await rufen("erzeuger.schema", { id: id2 })) as any;
  assert.equal(sch.erzeuger[0].art, "rezept");
  assert.equal(sch.erzeuger[0].parameter.properties.b.maximum, 50);
  await fehler("erzeuger.anlegen", { art: "rezept" }, "verboten");
  // szene.lesen: der Erzeuger zeigt die Rezept-Parameter ohne interne Felder
  const sz = (await rufen("objekt.info", { id: id2, parameter: true })) as any;
  const ep = JSON.stringify(sz.erzeuger ?? {});
  assert.ok(!/"lage"|"ergebnis"|"rezept":/.test(ep), ep);

  // loeschen: Teile werden flach (Rollen bleiben), das Rezept ist weg
  const l = (await rufen("rezept.loeschen", { id: "Block" })) as any;
  assert.equal(l.flach, 2);
  assert.equal(zustand.peek().szene.rezepte?.length ?? 0, 0);
  assert.equal((objekt(id1) as any).erzeuger, undefined);
  await fehler("rezept.setzen", { id: "Block", parameter: { b: 3 } }, "verboten"); // flaches Objekt namens Block
  await fehler("rezept.setzen", { id: "Gibtsnicht", parameter: { b: 3 } }, "nicht_gefunden");
});

await test("Mehrere Ergebnisse: ein Rezept mit Boden und Deckel → Satz in einer Gruppe, beide folgen den Werten; fehlt ein Teil, wird es nicht neu angelegt (Warnung)", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", {
    name: "Dose",
    parameter: { breite: { wert: 30, min: 10, max: 80 } },
    ergebnis: ["$boden", "$deckel"],
    schritte: [
      { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${breite}", 20, 10] }, als: "$boden" },
      { befehl: "koerper.quader", parameter: { mitte: [0, 30, 0], groesse: ["${breite}", 20, 4] }, als: "$deckel" },
    ],
  });
  const s = zustand.peek().szene;
  assert.equal(s.objekte.size, 2);
  assert.equal(s.gruppen.length, 1);
  const [boden, deckel] = [...s.objekte.values()] as any[];
  assert.equal(boden.erzeuger.satz.id, deckel.erzeuger.satz.id);
  assert.deepEqual([boden.name, deckel.name], ["Dose · boden", "Dose · deckel"]);
  assert.equal(boden.gruppe, s.gruppen[0]!.id);
  const { erzeugerZeile } = await import("../src/erzeuger/bearbeiten.ts");
  const ez = erzeugerZeile(s, boden);
  assert.deepEqual([ez?.art, ez?.bearbeitbar, ez?.satz?.teile.map((t) => t.name)], ["rezept", true, ["Dose · boden", "Dose · deckel"]], "Szenenbaum/Eigenschaften kennen das Paar");
  const info = (await rufen("objekt.info", { id: boden.id, parameter: true })) as any;
  assert.ok(!/"lage"|"ergebnis"/.test(JSON.stringify(info.erzeuger?.parameter ?? info.parameter ?? {})), "interne Parameter bleiben draußen");
  await rufen("rezept.setzen", { id: "Dose · deckel", parameter: { breite: 50 } });
  assert.ok(naheVec((await huelle("Dose · boden")).max, [25, 10, 10]));
  { const hd = await huelle("Dose · deckel"); assert.ok(naheVec(hd.max, [25, 40, 4]), JSON.stringify(hd)); }
  // Deckel gelöscht → setzen spielt nur den Boden neu ab
  const weg = zustand.peek();
  uebernehmen("Deckel löschen", { ...weg, szene: (await import("../src/szene/szene.ts")).ohneObjekte(weg.szene, [deckel.id]) });
  const r = (await rufen("rezept.setzen", { id: "Dose · boden", parameter: { breite: 60 } })) as any;
  assert.match(JSON.stringify(r.warnungen), /\$deckel fehlt in der Szene/);
  assert.ok(naheVec((await huelle("Dose · boden")).max, [30, 10, 10]));
  assert.equal(zustand.peek().szene.objekte.size, 1);
});

// ══ 3. Aufnahme ═════════════════════════════════════════════════════════════════════════════════════════

await test("Aufnahme: befehl/stapel/objekt/erzeuger eines Clients werden aufgezeichnet (${…} ausgewertet, Rezept unausgewertet), rohe Tags werden Rollen/Abfragen, fremde Objekte vor dem Aufruf abgelehnt, Schritte des Nutzers und Verlauf-Wechsel gesperrt; beenden = ein Schritt; mit anderen Werten trifft es dieselben Flächen", async () => {
  await neueSzene();
  // ein Objekt des Nutzers, das nicht dazugehört
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [200, 0, 0], groesse: [10, 10, 10] }, name: "Fremdes" });
  const fremdId = objekt("Fremdes").id;
  const v0 = verlaufZahl();
  const a = (await rufen("rezept.aufnehmen", { name: "Platte", parameter: { b: { wert: 40, min: 20, max: 100 }, h: { wert: 10 } } })) as any;
  assert.equal(a.ok, true);
  await fehler("rezept.aufnehmen", { name: "Zweite" }, "belegt");
  // ein anderer Client wird nicht aufgezeichnet
  const andere = { ...kontext(), client: { id: 2, name: "formwerk-cli", cwd: null } };
  await rufen("objekt.aendern", { ids: [fremdId], name: "Fremdes" }, andere as FernKontext);
  // 1) Quader mit Ausdrücken (ausgewertet beim Ausführen)
  const q = (await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 30, "${h}"] }, als: "$platte", ausgabe: "kurz" })) as any;
  const platte = q.neu[0].id as string;
  let h = await huelle(platte);
  assert.ok(naheVec(h.max, [20, 15, 10]), "Ausdruck mit Startwert b=40 ausgewertet: " + JSON.stringify(h));
  // 2) rohe Tags: die vier oberen Kanten, ein Auswahl-Teil, ein Punkt auf der Oberseite
  const kanten = (await rufen("teile.suchen", { objekt: platte, art: "kante", filter: { extrem: "oben" } })) as any;
  const tags = kanten.teile[0].tags as number[];
  assert.equal(tags.length, 4);
  const f1 = (await rufen("befehl.ausfuehren", { id: "bearbeiten.fase", parameter: { kanten: { objekt: platte, art: "kante", tags }, breite: 2 } })) as any;
  void f1;
  const flaechen1 = (await objektGeometrie(objekt(platte)))!.flaechenAnzahl;
  assert.equal(flaechen1, 10, "6 Flächen + 4 Fasen");
  // 3) objekt.aendern und ein Stapel mit zwei Schritten
  await rufen("objekt.aendern", { ids: [platte], farbe: "#336699" });
  const st = (await rufen("stapel.ausfuehren", { schritte: [{ befehl: "koerper.zylinder", parameter: { mitte: [0, 0, 10], radius: 3, hoehe: 5 }, als: "$stift" }, { befehl: "koerper.vereinen", auswahl: { objekte: ["$platte", "$stift"] } }], aliase: { $platte: platte } })) as any;
  void st;
  // fremde Objekte werden VOR dem Aufruf abgelehnt: nichts ändert sich
  const stand1 = stand.peek();
  const e1 = await fehler("befehl.ausfuehren", { id: "bearbeiten.fase", auswahl: { objekte: [fremdId] }, parameter: { kanten: { objekt: fremdId, art: "kante", filter: { kante: "konvex" } }, breite: 1 } }, "params");
  assert.match(e1.text, /„Fremdes“ gehört nicht dazu/);
  assert.equal(stand.peek(), stand1);
  // Befehle, die kein Rezept darf (Dateien …), laufen gar nicht erst
  assert.match((await fehler("befehl.ausfuehren", { id: "datei.exportieren", antworten: ["x.stl"] }, "verboten")).text, /geht „datei\.exportieren“ nicht/);
  // gesperrt: Verlauf zurück, Projekt neu
  await fehler("verlauf.rueckgaengig", {}, "verboten");
  await fehler("projekt.neu", { verwerfen: true }, "verboten");
  // beenden ohne ergebnis-Alias, den es nicht gibt
  await fehler("rezept.beenden", { ergebnis: ["$gibtsnicht"] }, "params");
  assert.ok(aufnahmeLaeuft());
  const b = (await rufen("rezept.beenden", { ergebnis: ["$platte"] })) as any;
  assert.equal(b.ok, true);
  assert.ok(!aufnahmeLaeuft());
  assert.equal(verlaufZahl(), v0 + 1, "die ganze Aufnahme ist EIN Verlaufsschritt");
  assert.equal(verlaufEintraege().eintraege.at(-1)!.name, "Rezept ‚Platte‘");
  const rezept = zustand.peek().szene.rezepte![0]!;
  if (process.env.REZEPT_LOG) console.log(JSON.stringify(rezept.schritte, null, 1));
  const text = JSON.stringify(rezept.schritte);
  assert.ok(!/"tags?":/.test(text), "keine Tags im Rezept: " + text);
  assert.ok(text.includes("${b}") && text.includes("${h}"), "Ausdrücke unausgewertet gespeichert");
  assert.equal(zustand.peek().szene.objekte.size, 2, "Fremdes + Platte (Zwischenobjekte weg)");
  assert.ok(objekt("Fremdes"), "das Objekt des Nutzers bleibt");
  assert.equal((objekt("Platte") as any).erzeuger.art, "rezept");
  assert.equal(objekt("Platte").id, platte);
  assert.equal(objekt("Platte").farbe, "#336699");

  // mit anderen Werten: dieselben Flächen (Fasen auf den vier oberen Kanten, Stift oben)
  await rufen("rezept.setzen", { id: "Platte", parameter: { b: 60, h: 14 } });
  h = await huelle("Platte");
  assert.ok(naheVec(h.min, [-30, -15, 0]) && nahe(h.max[2], 15), JSON.stringify(h)); // Platte 14, der Stift (z 10…15) ragt 1 mm heraus
  // Fase hängt an den oberen Kanten: Zahl der Fasenflächen (schräge ebene Flächen) bleibt 4
  const geo = (await objektGeometrie(objekt("Platte"), "welt", true))!;
  const schraeg = geo.flaechen!.filter((f: any) => f.typ === "eben" && f.ebene && Math.abs(f.ebene.normale[2]) > 0.3 && Math.abs(f.ebene.normale[2]) < 0.95).length;
  assert.equal(schraeg, 4, "vier Fasen");
  assert.ok(nahe((await huelle("Fremdes")).min[0], 195), "Fremdes unberührt");

  // abbrechen: verwerfen
  await rufen("rezept.aufnehmen", { name: "Weg", parameter: {} });
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: [5, 5, 5] }, als: "$x" });
  const v1 = verlaufZahl();
  const w = (await rufen("rezept.beenden", { verwerfen: true })) as any;
  assert.equal(w.verworfen, true);
  assert.equal(verlaufZahl(), v1, "verwerfen lässt die Objekte stehen (nichts zurückgesetzt)");
  assert.ok(!aufnahmeLaeuft());
});

await test("Aufnahme: arbeitet der Nutzer dazwischen, bleiben seine Schritte (und Objekte) draußen und der Verlauf einzeln; eine Aufnahme, die Vorhandenes anfasst, endet mit Fehler", async () => {
  await neueSzene();
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [100, 0, 0], groesse: [10, 10, 10] }, name: "Nutzer-Teil" });
  const nutzerId = objekt("Nutzer-Teil").id;
  await rufen("rezept.aufnehmen", { name: "Dazwischen", parameter: { b: { wert: 20 } } });
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$k" });
  // Der Nutzer: ein eigener Schritt (Umbenennen) und ein eigenes neues Objekt
  const z = zustand.peek();
  uebernehmen("Nutzer benennt um", { ...z, szene: (await import("../src/szene/szene.ts")).mitObjekt(z.szene, { ...(objekt(nutzerId) as SzObjekt), name: "Nutzer-Teil (neu)" } as SzObjekt) });
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 50, 0], groesse: [5, 5, 5] }, name: "Noch ein Nutzer-Teil" }, { ...kontext(), client: { id: 9, name: "Nutzer", cwd: null } } as FernKontext);
  const v1 = verlaufZahl();
  const b = (await rufen("rezept.beenden", { ergebnis: ["$k"] })) as any;
  assert.match(JSON.stringify(b.warnungen), /Der Nutzer hat zwischendurch gearbeitet/);
  assert.ok(verlaufZahl() >= v1 + 1 && verlaufZahl() > 4, "die Schritte stehen einzeln (kein Zusammenfassen über den Schritt des Nutzers)");
  assert.equal(objekt("Nutzer-Teil (neu)").id, nutzerId);
  assert.ok(objekt("Noch ein Nutzer-Teil"), "sein neues Objekt wurde nicht als Zwischenobjekt gelöscht");
  assert.equal((objekt("Dazwischen") as any).erzeuger.art, "rezept");

  // Eine Aufnahme, die Vorhandenes verändert (Boolean auf ein fremdes Objekt), endet mit Fehler – verwerfen geht immer
  await rufen("rezept.aufnehmen", { name: "Frech", parameter: {} });
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [100, 0, 0], groesse: [4, 4, 20] }, als: "$stab" });
  // der Stab (neu) vereint sich mit dem fremden Teil: „$stab“ gehört zur Aufnahme, das Ziel nicht – der Aufruf wird schon abgelehnt
  await fehler("befehl.ausfuehren", { id: "koerper.abziehen", auswahl: { objekte: [nutzerId, objekt("Dazwischen").id] } }, "params");
  await rufen("rezept.beenden", { verwerfen: true });
});

// ══ 6. Direkt bearbeitet (Rückfrage: übernehmen oder lösen) ══════════════════════════════════════════════

await test("Direktbearbeitung per Fern: Fase an einem Rezept-Teil braucht rezept: uebernehmen|loesen (sonst verboten, nichts geändert); uebernehmen hängt den Schritt ans Rezept (Tags werden Abfragen) und spielt neu ab – die Fase bleibt bei neuen Werten; loesen macht flach; Verschieben ohne Angabe geht", async () => {
  await neueSzene();
  const def = { name: "Block", parameter: { b: { wert: 20, min: 5, max: 60 } }, ergebnis: ["$k"], schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$k" }] };
  await rufen("rezept.anlegen", def);
  await rufen("rezept.anlegen", { aus: "Block" });
  await rufen("rezept.anlegen", { aus: "Block" });
  const [a, b2, b3] = [...zustand.peek().szene.objekte.values()] as any[];
  const fase = (id: string, extra: Record<string, unknown> = {}) => ({ id: "bearbeiten.fase", auswahl: { objekte: [id] }, parameter: { kanten: { objekt: id, art: "kante", filter: { kante: "konvex" } }, breite: 1 }, ausgabe: "kurz", ...extra });

  // ohne Angabe → verboten, nichts geändert
  const v0 = verlaufZahl();
  const vor = zustand.peek();
  const f = await fehler("befehl.ausfuehren", fase(a.id), "verboten");
  assert.match(f.text, /gehört zu Rezept „Block“ – rezept: "uebernehmen" hängt den Schritt an, "loesen" macht es flach/);
  assert.equal(verlaufZahl(), v0);
  assert.equal(objekt(a.id), vor.szene.objekte.get(a.id), "dasselbe Objekt");
  assert.equal((objekt(a.id) as any).erzeuger.art, "rezept");

  // Lage ändern ist keine Direktbearbeitung: ohne Angabe erlaubt, bleibt Rezept-Teil
  await rufen("befehl.ausfuehren", { id: "transform.verschieben", auswahl: { objekte: [b2.id] }, parameter: { um: [100, 0, 0] }, ausgabe: "kurz" });
  assert.equal((objekt(b2.id) as any).erzeuger?.art, "rezept", "verschoben ist noch ein Rezept-Teil");

  // loesen: flach, das Rezept bleibt unverändert
  const schritteVorher = zustand.peek().szene.rezepte![0]!.schritte.length;
  const l = (await rufen("befehl.ausfuehren", fase(b3.id, { rezept: "loesen" }))) as any;
  assert.match(JSON.stringify(l.warnungen), /Rezept gelöst/);
  assert.equal((objekt(b3.id) as any).erzeuger, undefined, "flach");
  assert.equal(zustand.peek().szene.rezepte![0]!.schritte.length, schritteVorher, "Rezept unverändert");

  // uebernehmen mit rohen Tags (teile.suchen): der Schritt kommt ins Rezept, als Abfrage
  const kanten = (await rufen("teile.suchen", { objekt: a.id, art: "kante", filter: { kante: "konvex" } })) as any;
  const tags = kanten.teile[0].tags as number[];
  const v1 = verlaufZahl();
  const u = (await rufen("befehl.ausfuehren", { id: "bearbeiten.fase", parameter: { kanten: { objekt: a.id, art: "kante", tags }, breite: 1 }, auswahl: { objekte: [a.id] }, rezept: "uebernehmen", ausgabe: "kurz" })) as any;
  assert.equal(u.ok, true);
  assert.match(JSON.stringify(u.warnungen), /Als Schritt ins Rezept ‚Block‘ übernommen/);
  assert.equal(verlaufZahl(), v1 + 1, "ein Schritt");
  assert.match(verlaufEintraege().eintraege.at(-1)!.name, /^Rezept ‚Block‘: \+ /);
  const rezept = zustand.peek().szene.rezepte![0]!;
  assert.equal(rezept.schritte.length, 2);
  assert.ok(!/"tags?":/.test(JSON.stringify(rezept.schritte[1])), "keine Tags im Rezept: " + JSON.stringify(rezept.schritte[1]));
  assert.equal((objekt(a.id) as any).erzeuger.art, "rezept", "bleibt Rezept-Teil");
  const flaechen = (await objektGeometrie(objekt(a.id)))!.flaechenAnzahl;
  assert.equal(flaechen, 26, "6 Flächen + 12 Fasen + 8 Ecken");
  // beide Teile bekommen das neue Rezept (Block 2 steht verschoben an x=100)
  assert.equal((await objektGeometrie(objekt(b2.id)))!.flaechenAnzahl, 26);
  assert.ok(nahe((await huelle(b2.id)).min[0], 90), "Block 2 bleibt verschoben");
  // neue Werte: die Fase ist noch da
  await rufen("rezept.setzen", { id: a.id, parameter: { b: 40 } });
  assert.equal((await objektGeometrie(objekt(a.id)))!.flaechenAnzahl, 26, "Fase noch da");
  assert.ok(nahe((await huelle(a.id)).max[0], 20));

  // Schritt mit Punkten an einem verschobenen Teil → verboten (er gälte in Rezept-Koordinaten); Block 2 steht bei x = 100
  const mitPunkt = await fehler("befehl.ausfuehren", { id: "koerper.bohrung", auswahl: { objekte: [b2.id] }, parameter: { orte: [[100, 0, 10]], groesse: "M3" }, rezept: "uebernehmen" }, "verboten");
  assert.match(mitPunkt.text, /aus seiner Rezept-Lage verschoben/);

  await fehler("rezept.setzen", { id: b3.id, parameter: { b: 30 } }, "verboten");
  assert.equal((objekt(a.id) as any).erzeuger.art, "rezept");

  // uebernehmen auf ein Objekt ohne Rezept: ganz normal ausgeführt
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 80, 0], groesse: [10, 10, 10] }, name: "Frei", ausgabe: "kurz" });
  const frei = objekt("Frei").id;
  const n = (await rufen("befehl.ausfuehren", fase(frei, { rezept: "uebernehmen" }))) as any;
  assert.equal(n.ok, true);
  assert.equal((objekt(frei) as any).erzeuger, undefined);
});

await test("Direktbearbeitung durch den Nutzer: die Frage kommt VOR dem Übernehmen; Nein → flach (Hinweis), Ja → Schritt im Rezept, neu abgespielt; interne Befehle und die Lage fragen nicht; Esc übernimmt nichts", async () => {
  rezeptDirektEinrichten();
  try {
    await neueSzene();
    const def = { name: "Klotz", parameter: { b: { wert: 20, min: 5, max: 60 } }, ergebnis: ["$k"], schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$k" }] };
    await rufen("rezept.anlegen", def);
    await rufen("rezept.anlegen", { aus: "Klotz" });
    const [a, c] = [...zustand.peek().szene.objekte.values()] as any[];
    const kantenVon = async (id: string) => (((await rufen("teile.suchen", { objekt: id, art: "kante", filter: { kante: "konvex" } })) as any).teile[0].tags as number[]);
    const faseStarten = async (id: string) => {
      await rufen("auswahl.setzen", { teile: [{ objekt: id, art: "kante", tags: await kantenVon(id) }] });
      const v = verlaufZahl();
      const ende = starten("bearbeiten.fase", { quelle: "nutzer" });
      let f = await naechsteAnforderung(undefined, 5000);
      assert.ok(f, "die Fase fragt nach der Breite");
      for (let n = 0; n < 6 && f && !/Rezept-Teil/.test(f.hinweis); n++) {
        assert.ok(antworten(f.felder.length ? { art: "werte", werte: [1] } : { art: "fertig" }), `Antwort auf „${f.hinweis}“`);
        f = await naechsteAnforderung(f, 5000);
      }
      return { ende, f: f!, v };
    };

    // Nein
    let r = await faseStarten(a.id);
    const v0 = r.v;
    const stand0 = zustand.peek();
    assert.match(r.f.hinweis, /„Klotz“ ist ein Rezept-Teil – als Schritt ins Rezept übernehmen\?/);
    assert.deepEqual(r.f.wahl!.map((o) => o.wert), ["ja", "nein"]);
    assert.equal(verlaufZahl(), v0, "vor dem Übernehmen: noch nichts übernommen");
    assert.equal(objekt(a.id), stand0.szene.objekte.get(a.id));
    assert.ok(antworten({ art: "wahl", wert: "nein" }));
    await r.ende;
    assert.equal(verlaufZahl(), v0 + 1);
    assert.equal((objekt(a.id) as any).erzeuger, undefined, "Nein: flach");
    assert.equal(zustand.peek().szene.rezepte![0]!.schritte.length, 1, "Rezept unverändert");
    await ruhe();

    // Esc bei der Frage: nichts wird übernommen
    r = await faseStarten(c.id);
    const v1 = r.v;
    (await import("../src/befehle/rahmen.ts")).abbrechen("nutzer");
    assert.equal((await r.ende).status, "abgebrochen");
    assert.equal(verlaufZahl(), v1);
    assert.equal((objekt(c.id) as any).erzeuger.art, "rezept", "Esc: unverändert");
    await ruhe();

    // Ja
    r = await faseStarten(c.id);
    assert.ok(antworten({ art: "wahl", wert: "ja" }));
    await r.ende;
    for (let n = 0; n < 400 && zustand.peek().szene.rezepte![0]!.schritte.length < 2; n++) await schlaf(10); // das Abspielen läuft nach dem Befehl
    await ruhe();
    assert.equal(zustand.peek().szene.rezepte![0]!.schritte.length, 2, "Schritt im Rezept");
    assert.equal(verlaufEintraege().eintraege.at(-1)!.name, "Rezept ‚Klotz‘: + Fase");
    assert.equal(verlaufEintraege().eintraege.at(-1)!.quelle, "nutzer", "Schritt des Nutzers");
    assert.equal((objekt(c.id) as any).erzeuger.art, "rezept");
    assert.equal((await objektGeometrie(objekt(c.id)))!.flaechenAnzahl, 26);
    await rufen("rezept.setzen", { id: c.id, parameter: { b: 40 } });
    assert.equal((await objektGeometrie(objekt(c.id)))!.flaechenAnzahl, 26, "Fase bleibt bei neuen Werten");

    // Lage ändern fragt nichts
    const v2 = verlaufZahl();
    await rufen("auswahl.setzen", { objekte: [c.id] });
    const lauf = starten("transform.verschieben", { quelle: "nutzer" });
    let f = await naechsteAnforderung(undefined, 5000);
    for (let n = 0; n < 5 && f; n++) {
      assert.doesNotMatch(f.hinweis, /Rezept-Teil/);
      antworten(f.punkt && !f.felder.length ? { art: "punkt", punkt: { p: [n === 0 ? 0 : 5, 0, 0] } } : f.felder.length ? { art: "werte", werte: [5, 0, 0] } : { art: "fertig" });
      f = await naechsteAnforderung(f, 1500);
    }
    await lauf;
    await ruhe();
    assert.ok(verlaufZahl() > v2, "Verschieben übernommen");
    assert.equal((objekt(c.id) as any).erzeuger.art, "rezept", "bleibt Rezept-Teil");
    void anforderung;
  } finally {
    rezeptDirektAus();
  }
});

await test("Panel: scheitert das Abspielen (Enter des Nutzers), steht der Grund am Feld – das Panel öffnet sich mit den versuchten Werten; das Teil bleibt, wie es war", async () => {
  await neueSzene();
  await halterAnlegen();
  const { erzeugerBearbeitenAnmelden } = await import("../src/erzeuger/ablauf.ts");
  erzeugerBearbeitenAnmelden();
  const { rezeptSetzenNutzer } = await import("../src/fern/methoden-rezept.ts");
  const halter = objekt("Handyhalter") as any;
  const v0 = verlaufZahl();
  await rezeptSetzenNutzer(halter.id, { wand: 0.5 }); // Schritt 7 (Fase 1 mm) passt nicht mehr
  const f = await naechsteAnforderung(undefined, 5000);
  assert.ok(f, "das Panel öffnet sich neu");
  assert.match(f.hinweis, /Rezept ‚Handyhalter‘ – Werte ändern/);
  assert.match(f.abgelehnt?.grund ?? "", /Schritt 7 \(bearbeiten\.fase\)/, "der Grund steht am Feld");
  assert.equal(f.felder.find((x) => x.id === "wand")?.wert, 0.5, "mit den versuchten Werten");
  assert.equal(verlaufZahl(), v0, "nichts übernommen");
  assert.equal(objekt("Handyhalter"), halter);
  assert.equal(meldungText(), "", "kein zweiter Fehlertext in der Statusleiste nötig") ;
  // Korrektur im Panel → Enter spielt ab
  assert.ok(antworten({ art: "feld", feld: "wand", wert: 4 }));
  const g = await naechsteAnforderung(f, 5000);
  assert.equal(g?.abgelehnt, undefined);
  assert.ok(antworten({ art: "fertig" }));
  for (let n = 0; n < 500 && (objekt("Handyhalter") as any).erzeuger.parameter.wand !== 4; n++) await schlaf(10);
  await ruhe();
  assert.equal((objekt("Handyhalter") as any).erzeuger.parameter.wand, 4);
  assert.equal(verlaufEintraege().eintraege.at(-1)!.name, "Rezept ‚Handyhalter‘: wand 3 → 4");
});

await test("Lage: gedreht (um Z) und verschoben bleibt bearbeitbar – die Lage wandert mit; skaliert oder gespiegelt ist gesperrt wie bei jedem Erzeuger (verboten mit Grund)", async () => {
  await neueSzene();
  await halterAnlegen();
  const id = objekt("Handyhalter").id;
  // 90° um Z und 100 mm nach +X: Matrix (Spalten): x→y, y→−x
  const dreh = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1];
  await rufen("objekt.aendern", { ids: [id], platzierung: dreh });
  let h = await huelle(id);
  assert.ok(naheVec(h.min, [60, -42, 0]) && naheVec(h.max, [140, 42, 17]), JSON.stringify(h));
  assert.ok(bearbeitbar(objekt(id), "rezept").ok, "gedreht + verschoben: bearbeitbar");
  await rufen("rezept.setzen", { id, parameter: { innenbreite: 90 } });
  h = await huelle(id);
  assert.ok(naheVec(h.min, [60, -48, 0]) && naheVec(h.max, [140, 48, 17]), `die Lage wandert mit: ${JSON.stringify(h)}`);
  assert.ok(nahe(await abstandHohlraum(), 90));
  // skaliert → gesperrt
  const skaliert = dreh.map((v, i) => (i < 3 ? v * 2 : i >= 4 && i < 7 ? v * 2 : i >= 8 && i < 11 ? v * 2 : v));
  await rufen("objekt.aendern", { ids: [id], platzierung: skaliert });
  const f = await fehler("rezept.setzen", { id, parameter: { innenbreite: 80 } }, "verboten");
  assert.match(f.text, /skaliert/);
  const f2 = await fehler("erzeuger.setzen", { id, parameter: { innenbreite: 80 } }, "verboten");
  assert.match(f2.text, /skaliert/);
  // gespiegelt → gesperrt
  await rufen("objekt.aendern", { ids: [id], platzierung: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
  assert.match((await fehler("rezept.setzen", { id, parameter: { innenbreite: 80 } }, "verboten")).text, /gespiegelt/);
});

await test("Allowlist: ein Rezept mit Dateibefehl wird weder angelegt noch aus dem Regal geholt noch aus einem fremden Projekt abgespielt – es läuft nichts", async () => {
  await neueSzene();
  const boese = { name: "Böse", parameter: { b: { wert: 5 } }, ergebnis: ["$a"], schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 5, 5] }, als: "$a" }, { befehl: "datei.importieren", antworten: ["~/geheim.stl"] }] };
  const f = await fehler("rezept.anlegen", boese, "params");
  assert.match(f.text, /„datei\.importieren“ ist in Rezepten nicht erlaubt/);
  assert.equal(zustand.peek().szene.objekte.size, 0);
  // ein fremdes Projekt mit so einem Rezept (von Hand in die Szene gelegt, wie nach dem Öffnen): setzen läuft nichts
  await rufen("rezept.anlegen", { name: "Gut", parameter: boese.parameter, ergebnis: ["$a"], schritte: [boese.schritte[0]] });
  const z = zustand.peek();
  const gut = z.szene.rezepte![0]!;
  uebernehmen("Fremdes Rezept", { ...z, szene: { ...z.szene, rezepte: [{ ...gut, schritte: boese.schritte as never }] } });
  const vorher = zustand.peek();
  const g = await fehler("rezept.setzen", { id: "Gut", parameter: { b: 8 } }, "params");
  assert.match(g.text, /„datei\.importieren“ ist in Rezepten nicht erlaubt/);
  assert.equal(zustand.peek(), vorher, "nichts lief, nichts änderte sich");
});

// ══ 7. Regal ════════════════════════════════════════════════════════════════════════════════════════════

const regalModul = createRequire(import.meta.url)("../electron/rezepte-regal.cjs") as { liste(o: string): Promise<unknown>; lesen(o: string, id: string): Promise<string>; schreiben(o: string, id: string, t: string, u: boolean): Promise<void> };
function regalRoh(ordner: string): RegalRoh {
  const antwort = async <T>(f: () => Promise<T>) => {
    try {
      return { ok: true as const, wert: await f() };
    } catch (e) {
      return { ok: false as const, code: ((e as { code?: string }).code ?? "intern") as never, text: String((e as Error).message) };
    }
  };
  return { liste: () => antwort(() => regalModul.liste(ordner)) as never, lesen: (id) => antwort(() => regalModul.lesen(ordner, id)), schreiben: (id, text, ueb) => antwort(() => regalModul.schreiben(ordner, id, text, ueb)) as never };
}

await test("Regal: ablegen (ohne Lage), zweites Ablegen → datei_existiert, ueberschreiben; in einem neuen Projekt anlegen {aus: regal} → gleiche Hülle; Regal-Datei mit fremder Objekt-Id, Müll, zu groß, Pfadtricks → abgelehnt; nichts läuft von selbst", async () => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "regal-"));
  try {
    regalSetzen(regalAus(regalRoh(ordner)));
    await neueSzene();
    await halterAnlegen();
    const rid = zustand.peek().szene.rezepte![0]!.id;
    assert.equal(((await rufen("rezept.regal", {})) as any).rezepte.length, 0);
    await rufen("rezept.ablegen", { id: "Handyhalter" });
    const datei = path.join(ordner, `${rid}.json`);
    assert.ok(fs.existsSync(datei), "Datei <id>.json");
    const roh = JSON.parse(fs.readFileSync(datei, "utf8"));
    assert.equal(roh.name, "Handyhalter");
    assert.equal("lage" in roh, false, "ohne Lage");
    const liste = (await rufen("rezept.regal", {})) as any;
    assert.deepEqual(liste.rezepte.map((r: any) => [r.id, r.name, r.parameter]), [[rid, "Handyhalter", ["innenbreite", "handy", "wand", "platte"]]]);
    const d = await fehler("rezept.ablegen", { id: "Handyhalter" }, "datei_existiert");
    assert.match(d.text, /ersetzen nur mit ueberschreiben/);
    await rufen("rezept.ablegen", { id: "Handyhalter", ueberschreiben: true });

    // neues Projekt: eine Kopie aus dem Regal
    await neueSzene();
    assert.equal(zustand.peek().szene.rezepte, undefined);
    const r = (await rufen("rezept.anlegen", { aus: `regal:${rid}` })) as any;
    assert.equal(r.ok, true);
    const h = await huelle("Handyhalter");
    assert.ok(naheVec(h.min, [-42, -40, 0]) && naheVec(h.max, [42, 40, 17]), JSON.stringify(h));
    assert.equal(zustand.peek().szene.rezepte!.length, 1, "Kopie im Projekt");
    assert.ok(nahe(await abstandHohlraum(), 78));
    await rufen("rezept.setzen", { id: "Handyhalter", parameter: { innenbreite: 90 } });
    assert.ok(nahe(await abstandHohlraum(), 90));
    // das Regal bleibt, wie es war (Vorlage, keine Bindung)
    assert.equal(JSON.parse(fs.readFileSync(datei, "utf8")).parameter[0].wert, 78);
    // dasselbe Rezept noch einmal aus dem Regal → kein zweites Rezept, ein zweites Teil
    const zweites = (await rufen("rezept.anlegen", { aus: `regal:${rid}` })) as any;
    assert.equal(zweites.ok, true);
    assert.equal(zustand.peek().szene.rezepte!.length, 1, "gleiches Rezept wird nicht doppelt");
    assert.equal(zustand.peek().szene.objekte.size, 2);

    // Regal-Dateien sind Daten
    const schreibe = (id: string, inhalt: unknown) => fs.writeFileSync(path.join(ordner, `${id}.json`), typeof inhalt === "string" ? inhalt : JSON.stringify(inhalt));
    const gut = JSON.parse(fs.readFileSync(datei, "utf8"));
    schreibe("fremd", { ...gut, id: "fremd", name: "Fremd", schritte: [...gut.schritte, { befehl: "bearbeiten.fase", auswahl: { objekte: ["Platte"] }, parameter: { kanten: { objekt: "$halter", art: "kante", filter: { kante: "konvex" } }, breite: 1 } }] });
    schreibe("muell", "{nicht json");
    schreibe("schema", { ...gut, id: "schema", name: "Schema", parameter: "kaputt" });
    schreibe("gross", JSON.stringify({ ...gut, id: "gross", name: "Gross", pad: "x".repeat(300 * 1024) }));
    const vorher = zustand.peek();
    const e1 = await fehler("rezept.anlegen", { aus: "regal:fremd" }, "params");
    assert.match(e1.text, /greift auf ‚Platte‘ zu/);
    await fehler("rezept.anlegen", { aus: "regal:muell" }, "params");
    await fehler("rezept.anlegen", { aus: "regal:schema" }, "params");
    await fehler("rezept.anlegen", { aus: "regal:gross" }, "zu_gross");
    await fehler("rezept.anlegen", { aus: "regal:../../etc/passwd" }, "params");
    await fehler("rezept.anlegen", { aus: "regal:gibtsnicht" }, "nicht_gefunden");
    assert.equal(zustand.peek(), vorher, "nichts hat sich geändert (und nichts lief)");
    const l2 = (await rufen("rezept.regal", {})) as any;
    assert.ok(l2.rezepte.find((x: any) => x.id === "muell")?.ungueltig, "kaputte Datei steht mit ungueltig in der Liste");
    assert.ok(l2.rezepte.find((x: any) => x.id === "gross")?.ungueltig);
    // Version 2 aus dem Regal: nur lesbar → nicht anlegen
    schreibe("neuer", { ...gut, id: "neuer", name: "Neuer", version: 2 });
    const e2 = await fehler("rezept.anlegen", { aus: "regal:neuer" }, "verboten");
    assert.match(e2.text, /neueren Formwerk-Version/);
  } finally {
    regalSetzen(undefined);
    fs.rmSync(ordner, { recursive: true, force: true });
  }
  await fehler("rezept.regal", {}, "nicht_gebaut");
});

// ══ Maßprofil: ganze Figur als Rezept ══════════════════════════════════════════════════════════════════════

await test("Ergebnis-Grenze 64: 29 Ergebnisse werden angenommen, 65 abgelehnt; die Cosplay-Figur (29 Teile) lässt sich als Rezept „Louis“ anlegen, ablegen, aus dem Regal holen, speichern/laden und mit anderen Maßen neu bauen", async () => {
  // a) Grenze: n Quader, jeder ein Ergebnis
  const viele = (n: number) => {
    const al = Array.from({ length: n }, (_, i) => `$q${i + 1}`);
    return { name: `Viele ${n}`, ergebnis: al, schritte: al.map((a, i) => ({ befehl: "koerper.quader", parameter: { mitte: [i * 3, 0, 0], groesse: [2, 2, 2] }, als: a })) };
  };
  await neueSzene();
  const ok29 = (await rufen("rezept.anlegen", viele(29))) as any;
  assert.equal(ok29.ok, true);
  assert.equal(zustand.peek().szene.objekte.size, 29);
  assert.equal(zustand.peek().szene.rezepte![0]!.ergebnis.length, 29);
  await neueSzene();
  await fehler("rezept.anlegen", viele(65), "params");
  assert.equal(zustand.peek().szene.objekte.size, 0, "abgelehnt: nichts angelegt");

  // b) die echte Cosplay-Figur über die Zelle
  const entladen = await zellenPluginLaden("cosplay");
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "regal-"));
  try {
    const C = (await import("../plugins/cosplay/plugin.js" as string)) as { FIGUR_VORGABEN: Record<string, unknown>; figurPlanen(p: Record<string, unknown>): { ok: boolean; plan: { teile: { rolle: string }[] } } };
    const rollen = C.figurPlanen({ ...C.FIGUR_VORGABEN }).plan.teile.map((t) => t.rolle);
    assert.equal(rollen.length, 29);
    const aliase = rollen.map((r) => `$figur.${r}`);
    const FIGUR = {
      name: "Louis",
      parameter: { koerpergroesse: { wert: 1750, min: 900, max: 2300, einheit: "mm" } },
      ergebnis: aliase,
      schritte: [{ erzeuger: { art: "cosplay--figur", parameter: { koerpergroesse: "${koerpergroesse}", beinlaenge: "${koerpergroesse*0.46}", armlaenge: "${koerpergroesse*0.33}" }, als: "$figur" } }],
    };
    await neueSzene();
    regalSetzen(regalAus(regalRoh(ordner)));
    const a = (await rufen("rezept.anlegen", FIGUR)) as any;
    assert.equal(a.ok, true);
    const hoehe = async () => {
      let z = -Infinity;
      for (const o of zustand.peek().szene.objekte.values()) z = Math.max(z, (await weltHuelle(o))!.max[2]!);
      return z;
    };
    const teile = () => [...zustand.peek().szene.objekte.values()];
    assert.equal(teile().length, 29);
    assert.ok(teile().every((o) => (o as any).erzeuger?.art === "rezept"));
    assert.ok(Math.abs((await hoehe()) - 1750) < 1.5, `Körperhöhe 1750, ist ${await hoehe()}`);
    assert.equal(zustand.peek().szene.rezepte![0]!.ergebnis.length, 29);

    // ablegen und im Regal sehen
    await rufen("rezept.ablegen", { id: "Louis" });
    const liste = (await rufen("rezept.regal", {})) as any;
    assert.deepEqual(liste.rezepte.map((r: any) => [r.name, r.parameter]), [["Louis", ["koerpergroesse"]]]);

    // mit anderen Maßen neu bauen
    await rufen("rezept.setzen", { id: teile()[0]!.id, parameter: { koerpergroesse: 1850 } });
    assert.equal(teile().length, 29);
    assert.ok(Math.abs((await hoehe()) - 1850) < 1.5, `Körperhöhe 1850, ist ${await hoehe()}`);

    // speichern und laden: die Figur bleibt ein Rezept und folgt weiter den Maßen
    const datei = await projektSchreiben(zustand.peek());
    laden(alsZustand(await projektLesen(datei)));
    await ruhe();
    assert.equal(zustand.peek().szene.rezepte?.[0]?.ergebnis.length, 29);
    assert.equal(teile().length, 29);
    await rufen("rezept.setzen", { id: teile()[3]!.id, parameter: { koerpergroesse: 1600 } });
    assert.ok(Math.abs((await hoehe()) - 1600) < 1.5, `Körperhöhe 1600, ist ${await hoehe()}`);

    // in einem neuen Projekt aus dem Regal holen
    await neueSzene();
    const rid = liste.rezepte[0].id;
    const neu = (await rufen("rezept.anlegen", { aus: `regal:${rid}` })) as any;
    assert.equal(neu.ok, true);
    assert.equal(teile().length, 29);
    assert.ok(Math.abs((await hoehe()) - 1750) < 1.5, `aus dem Regal: Körperhöhe 1750, ist ${await hoehe()}`);
  } finally {
    regalSetzen(undefined);
    fs.rmSync(ordner, { recursive: true, force: true });
    entladen();
  }
});

// ══ Regressionen ════════════════════════════════════════════════

const KLOTZ = { name: "Klotz", parameter: { b: { wert: 20, min: 2, max: 60 } }, ergebnis: ["$k"], schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$k" }] };

await test("scheitert das Abbilden nach den Schritten (zwei Ergebnisse = ein Objekt), wird alles zurückgesetzt – keine Reste, kein Verlaufsschritt", async () => {
  await neueSzene();
  const v0 = verlaufZahl();
  const e = await fehler("rezept.anlegen", { name: "Doppelt", parameter: {}, ergebnis: ["$a", "$b"], schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: [10, 10, 10] }, als: "$a" }, { befehl: "bearbeiten.fase", parameter: { kanten: { objekt: "$a", art: "kante", filter: { kante: "konvex" } }, breite: 1 }, als: "$b" }] }, "stapel_fehler");
  assert.match(e.text, /dasselbe Objekt/);
  assert.equal(zustand.peek().szene.objekte.size, 0, "kein Rest-Körper");
  assert.equal(verlaufZahl(), v0, "kein Verlaufsschritt");
  assert.equal(zustand.peek().szene.rezepte?.length ?? 0, 0);
});

await test("offenLassen an einem Rezept-Teil braucht ebenfalls rezept: loesen – sonst verboten, nichts geändert", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const k = objekt("Klotz");
  const vorher = zustand.peek();
  const e = await fehler("befehl.ausfuehren", { id: "bearbeiten.fase", offenLassen: true, auswahl: { objekte: [k.id] }, parameter: { kanten: { objekt: k.id, art: "kante", filter: { kante: "konvex" } }, breite: 1 } }, "verboten");
  assert.match(e.text, /gehört zu Rezept „Klotz“/);
  assert.equal(zustand.peek().szene, vorher.szene, "nichts geändert");
  assert.equal((objekt(k.id) as any).erzeuger.art, "rezept");
  const r = (await rufen("befehl.ausfuehren", { id: "bearbeiten.fase", offenLassen: true, rezept: "loesen", auswahl: { objekte: [k.id] }, parameter: { kanten: { objekt: k.id, art: "kante", filter: { kante: "konvex" } }, breite: 1 } })) as any;
  assert.equal(r.status, "fertig");
  assert.equal((objekt(k.id) as any).erzeuger, undefined, "loesen: flach");
});

await test("rezept: uebernehmen|loesen wirkt auch am Stapel-Schritt", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const k = objekt("Klotz");
  await rufen("stapel.ausfuehren", { schritte: [{ befehl: "bearbeiten.fase", rezept: "uebernehmen", parameter: { kanten: { objekt: k.id, art: "kante", filter: { kante: "konvex" } }, breite: 1 } }] });
  assert.equal(zustand.peek().szene.rezepte![0]!.schritte.length, 2, "uebernehmen: Schritt im Rezept");
  assert.equal((objekt(k.id) as any).erzeuger.art, "rezept");
  await rufen("stapel.ausfuehren", { schritte: [{ befehl: "bearbeiten.fase", rezept: "loesen", parameter: { kanten: { objekt: k.id, art: "kante", filter: { extrem: "unten" } }, breite: 0.3 } }] });
  assert.equal((objekt(k.id) as any).erzeuger, undefined, "loesen: flach");
});

await test("Neu-Abspielen behält die Auswahl", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const k = objekt("Klotz");
  await rufen("auswahl.setzen", { objekte: [k.id] });
  await rufen("rezept.setzen", { id: k.id, parameter: { b: 30 } });
  assert.deepEqual(zustand.peek().auswahl.objekte, [k.id], "die Auswahl bleibt");
});

await test("das eigene Abspielen des Nutzers (Panel) ist EIN Verlaufsschritt – ein Undo stellt alles wieder her", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const k = objekt("Klotz");
  const vorher = zustand.peek().szene;
  const v0 = verlaufZahl();
  const { rezeptSetzenNutzer } = await import("../src/fern/methoden-rezept.ts");
  await rezeptSetzenNutzer(k.id, { b: 30 });
  await ruhe();
  assert.ok(nahe((await huelle(k.id)).max[0], 15));
  assert.equal(verlaufZahl(), v0 + 1, "ein Schritt");
  assert.equal(verlaufEintraege().eintraege.at(-1)!.quelle, "nutzer");
  rueckgaengig();
  assert.equal(zustand.peek().szene.objekte.size, 1, "keine Zwischenobjekte nach einem Undo");
  assert.equal(objekt(k.id), vorher.objekte.get(k.id));
});

await test("scheitert beim „Ja“ des Nutzers erst das zweite Exemplar, bleibt alles beim Alten (Rezept, beide Teile, Verlauf)", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  await rufen("rezept.anlegen", { aus: "Klotz", parameter: { b: 4 } });
  const [a, c] = [...zustand.peek().szene.objekte.values()] as any[];
  const vorher = zustand.peek().szene;
  const v0 = verlaufZahl();
  const { nutzerKontext, schrittAnhaengen } = await import("../src/fern/methoden-rezept.ts");
  let gescheitert = false;
  try {
    await schrittAnhaengen({ befehl: "bearbeiten.fase", parameter: { kanten: { objekt: a.id, art: "kante", filter: { kante: "konvex" } }, breite: 3 }, teile: [a] }, nutzerKontext(), { vomNutzer: true, herkunft: { quelle: "nutzer" } });
  } catch {
    gescheitert = true;
  }
  assert.ok(gescheitert, "Fase 3 mm passt nicht an den 4 mm breiten Klotz");
  assert.equal(verlaufZahl(), v0, "kein Schritt bleibt");
  assert.equal(zustand.peek().szene.rezepte![0]!.schritte.length, 1, "Rezept unverändert");
  assert.equal(objekt(a.id), vorher.objekte.get(a.id));
  assert.equal(objekt(c.id), vorher.objekte.get(c.id));
});

await test("Aufnahme mit erzeuger.setzen über die Objekt-Id → im Rezept steht der Alias", async () => {
  await neueSzene();
  await rufen("rezept.aufnehmen", { name: "Kiste", parameter: { b: { wert: 60 } } });
  const g = (await rufen("erzeuger.anlegen", { art: "gehaeuse", parameter: { breite: 50, tiefe: 40, hoehe: 25 }, als: "$geh" })) as any;
  const ids = (g.neu ?? g.objekte ?? []).map((x: any) => (typeof x === "string" ? x : x.id)) as string[];
  const boden = ids.map((id) => zustand.peek().szene.objekte.get(id)!).find((o: any) => o?.erzeuger?.satz?.rolle === "boden") ?? zustand.peek().szene.objekte.get(ids[0]!)!;
  await rufen("erzeuger.setzen", { id: boden.id, parameter: { breite: "${b}" } });
  const b = (await rufen("rezept.beenden", { ergebnis: ["$geh"] })) as any;
  assert.equal(b.ok, true);
  const setzen = zustand.peek().szene.rezepte![0]!.schritte.find((s) => "setzen" in s) as any;
  assert.ok(setzen, "setzen-Schritt aufgezeichnet");
  assert.match(setzen.setzen.id, /^\$/, "Alias statt Id: " + JSON.stringify(setzen));
});

await test("Rezept-Grenze (100) gilt auch für Kopien aus dem Regal und für projekt.einfuegen – das Projekt bleibt speicherbar", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const r0 = zustand.peek().szene.rezepte![0]!;
  const viele = Array.from({ length: 100 }, (_, i) => ({ ...r0, id: `r-viele-${i}`, name: `Klotz ${i}` }));
  const z = zustand.peek();
  uebernehmen("100 Rezepte", { ...z, szene: { ...z.szene, rezepte: viele } });
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "regal-"));
  try {
    regalSetzen(regalAus(regalRoh(ordner)));
    fs.writeFileSync(path.join(ordner, "anders.json"), JSON.stringify({ ...r0, id: "anders", name: "Anders", parameter: [{ name: "b", wert: 7 }] }));
    const v = verlaufZahl();
    await fehler("rezept.anlegen", { aus: "regal:anders" }, "zu_gross");
    assert.equal(verlaufZahl(), v);
    assert.equal(zustand.peek().szene.rezepte!.length, 100);
  } finally {
    regalSetzen(undefined);
    fs.rmSync(ordner, { recursive: true, force: true });
  }
  const { szenenEinfuegen } = await import("../src/fern/methoden-szene.ts");
  const quelle = { ...zustand.peek().szene, objekte: new Map(), rezepte: [{ ...r0, id: "r-fremd", name: "Fremd" }] };
  assert.throws(() => szenenEinfuegen(zustand.peek().szene, quelle as any), (e: any) => fehlerBild(e).kuerzel === "zu_gross");
  await projektSchreiben(zustand.peek()); // speicherbar
});

await test("trennt sich der aufnehmende Client, endet seine Aufnahme – ein neuer Client kann wieder aufnehmen", async () => {
  await neueSzene();
  const { fernClients } = await import("../src/fern/verteiler.ts");
  fernClients.value = [{ id: 1, name: CLAUDE.name }];
  try {
    await rufen("rezept.aufnehmen", { name: "Verwaist", parameter: {} });
    assert.ok(aufnahmeLaeuft());
    fernClients.value = [{ id: 7, name: CLAUDE.name }]; // Neustart: neue Verbindung, die alte ist weg
    assert.ok(!aufnahmeLaeuft(), "Aufnahme des getrennten Clients ist beendet");
    const neu = { ...kontext(), client: { id: 7, name: CLAUDE.name, cwd: null } } as FernKontext;
    await rufen("rezept.aufnehmen", { name: "Neu", parameter: {} }, neu);
    assert.ok(aufnahmeLaeuft());
    await rufen("rezept.beenden", { verwerfen: true }, neu);
  } finally {
    fernClients.value = [];
  }
});

// ══ Regressionen aus 0.9.1 ══════════════════════════════════════════════════════════════════════════════

const DREI = { name: "Drei", parameter: { b: { wert: 30, min: 10, max: 150 } }, ergebnis: ["$k"], schritte: [
  { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 20, 4] }, als: "$k" },
  { befehl: "koerper.quader", parameter: { mitte: [0, 30, 0], groesse: ["${b}", 20, 4] }, als: "$z1" },
  { befehl: "koerper.quader", parameter: { mitte: [0, 60, 0], groesse: ["${b}", 20, 4] }, als: "$z2" },
  { befehl: "koerper.vereinen", auswahl: { objekte: ["$k", "$z1", "$z2"] } },
] };

await test("Esc während des Abspielens durch den Nutzer setzt ganz zurück – keine Zwischenobjekte, Verlauf und Teil wie vorher", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", DREI);
  const teil = objekt("Drei") as any;
  const n0 = zustand.peek().szene.objekte.size;
  const v0 = verlaufZahl();
  const handle0 = teil.handle;
  const { rezeptSetzenNutzer } = await import("../src/fern/methoden-rezept.ts");
  const { abbrechen } = await import("../src/befehle/rahmen.ts");
  let fertig = false;
  let gedrueckt = false;
  const lauf = rezeptSetzenNutzer(teil.id, { b: 90 }).then(() => void (fertig = true));
  while (!fertig && !gedrueckt) {
    const a = aktiv.peek();
    if (a && a.quelle === "fern" && zustand.peek().szene.objekte.size >= n0 + 1) {
      abbrechen("nutzer"); // wie tastatur.ts: ferngesteuert → Esc
      gedrueckt = true;
    }
    await new Promise((r) => setImmediate(r));
  }
  await lauf;
  await ruhe();
  if (kernArt === "nativ") assert.ok(gedrueckt, "Esc während eines Schritts (nativer Kern läuft nebenher)");
  if (!gedrueckt) return; // WASM rechnet synchron im Prozess – dort gibt es keinen Augenblick für Esc
  const s = zustand.peek().szene;
  assert.equal(s.objekte.size, n0, `keine Zwischenobjekte: ${[...s.objekte.values()].map((o) => o.name).join(", ")}`);
  assert.equal(verlaufZahl(), v0, "kein Verlaufsschritt");
  assert.equal((s.objekte.get(teil.id) as any).handle, handle0, "Teil unverändert");
  assert.match(meldung.peek()?.text ?? "", /abgebrochen – nichts geändert/);
  assert.equal(aktiv.peek(), null, "kein Panel geöffnet");
});

await test("ein Rezept-Schritt ohne auswahl erbt nicht die Auswahl des Nutzers – Duplizieren ohne eigene Auswahl scheitert, das Ergebnis hängt nicht von der Auswahl ab", async () => {
  await neueSzene();
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [50, 0, 0], groesse: [6, 6, 6] }, name: "Fremd" });
  await rufen("auswahl.setzen", { objekte: ["Fremd"] });
  const vorher = zustand.peek();
  const e = await fehler("rezept.anlegen", { name: "Kopierer", parameter: {}, ergebnis: ["$x"], schritte: [{ befehl: "bearbeiten.duplizieren", als: "$x" }] }, "stapel_fehler");
  assert.match(e.text, /ausgewählt|Auswahl/i, e.text);
  assert.equal(zustand.peek().szene, vorher.szene, "nichts geändert");
  assert.deepEqual(zustand.peek().auswahl, vorher.auswahl, "Auswahl wie vorher");
  // ein normales Rezept läuft mit gewähltem Fremdobjekt genau wie ohne
  await rufen("rezept.anlegen", DREI);
  const h = await huelle("Drei");
  assert.ok(naheVec(h.min, [-15, -10, 0]) && naheVec(h.max, [15, 70, 4]), JSON.stringify(h));
  await rufen("auswahl.setzen", { objekte: ["Fremd"] });
  await rufen("rezept.setzen", { id: "Drei", parameter: { b: 40 } });
  assert.ok(nahe((await huelle("Drei")).max[0], 20));
  assert.deepEqual(zustand.peek().auswahl.objekte, [objekt("Fremd").id], "die Auswahl bleibt");
  assert.equal(zustand.peek().szene.objekte.size, 2, "nur Fremd und das Teil");
});

await test("Aufnahme schreibt die Auswahl in den Schritt (Fase auf gewählten Kanten folgt den Werten); beenden spielt zur Probe ab – ein nicht abspielbares Rezept wird nicht gespeichert", async () => {
  await neueSzene();
  await rufen("rezept.aufnehmen", { name: "Platte", parameter: { b: { wert: 40, min: 20, max: 100 } } });
  const q = (await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 30, 10] }, als: "$platte", ausgabe: "kurz" })) as any;
  const platte = q.neu[0].id as string;
  await rufen("auswahl.setzen", { teile: [{ objekt: platte, art: "kante", filter: { extrem: "oben" } }] });
  assert.equal(((await rufen("befehl.ausfuehren", { id: "bearbeiten.fase", antworten: ["2", "fertig"] })) as any).status, "fertig");
  await rufen("rezept.beenden", { ergebnis: ["$platte"] });
  const r = zustand.peek().szene.rezepte![0]!;
  const fase = r.schritte[1] as any;
  assert.ok(fase.auswahl?.teile?.length, "Auswahl im Schritt: " + JSON.stringify(fase));
  assert.ok(!/"tags?":/.test(JSON.stringify(fase)), "Tags als Abfrage: " + JSON.stringify(fase));
  await rufen("auswahl.setzen", { modus: "leeren" });
  await rufen("rezept.setzen", { id: platte, parameter: { b: 60 } });
  assert.ok(nahe((await huelle(platte)).max[0], 30));
  assert.equal((await objektGeometrie(objekt(platte)))!.flaechenAnzahl, 10, "die Fase ist da");
  // Probe beim Beenden: ein Stapel-Schritt ohne auswahl verlässt sich auf die Auswahl – das Rezept spielt nicht ab
  await neueSzene();
  await rufen("rezept.aufnehmen", { name: "Kaputt", parameter: { b: { wert: 40, min: 20, max: 100 } } });
  const q2 = (await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 30, 10] }, als: "$p", ausgabe: "kurz" })) as any;
  await rufen("auswahl.setzen", { teile: [{ objekt: q2.neu[0].id, art: "kante", filter: { extrem: "oben" } }] });
  await rufen("stapel.ausfuehren", { schritte: [{ befehl: "bearbeiten.fase", antworten: ["2", "fertig"] }] });
  const vorher = zustand.peek().szene;
  const e = await fehler("rezept.beenden", { ergebnis: ["$p"] }, "params");
  assert.match(e.text, /Schritt 2/, e.text);
  assert.equal(e.daten.probleme[0].pfad, "schritte[1]");
  assert.equal(zustand.peek().szene, vorher, "nichts geändert, nichts gespeichert");
  assert.equal(zustand.peek().szene.rezepte?.length ?? 0, 0);
  assert.equal(aufnahmeLaeuft(), true, "die Aufnahme läuft weiter (verwerfen oder weiterarbeiten)");
  await rufen("rezept.beenden", { verwerfen: true });
});

await test("Aufnahme lehnt Erzeuger text/relief/rezept und den 201. Schritt schon vor dem Aufruf ab – der Stand bleibt", async () => {
  await neueSzene();
  await rufen("rezept.aufnehmen", { name: "Grenzen", parameter: {} });
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: [10, 10, 10] }, als: "$k" });
  const s0 = stand.peek();
  assert.match((await fehler("erzeuger.anlegen", { art: "relief", parameter: {} }, "verboten")).text, /Aufnahme.*„relief“/);
  assert.match((await fehler("stapel.ausfuehren", { schritte: [{ erzeuger: { art: "text", parameter: {}, als: "$t" } }] }, "verboten")).text, /Aufnahme.*„text“/);
  assert.equal(stand.peek(), s0, "nichts lief");
  const schritte = Array.from({ length: 200 }, (_, i) => ({ objekt: { ids: ["$k"], name: `k${i}` } }));
  const e = await fehler("stapel.ausfuehren", { schritte, aliase: { $k: objekt("$k")?.id ?? zustand.peek().auswahl.objekte[0] } }, "zu_gross");
  assert.match(e.text, /200/);
  assert.equal(stand.peek(), s0, "nichts lief");
  await rufen("rezept.beenden", { verwerfen: true });
});

await test("die Probe in rezept.beenden trifft per Auto-Boolean nicht die eigenen Ergebnisse – Rechteck + Hochziehen (Standard) lässt sich speichern", async () => {
  await neueSzene();
  await rufen("rezept.aufnehmen", { name: "Block", parameter: { h: { wert: 10, min: 2, max: 50 } } });
  const k = (await rufen("befehl.ausfuehren", { id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"], als: "$r", ausgabe: "kurz" })) as any;
  await rufen("befehl.ausfuehren", { id: "koerper.hochziehen", antworten: ["${h}"], auswahl: { objekte: [k.neu[0].id] }, als: "$block", ausgabe: "kurz" });
  const n0 = zustand.peek().szene.objekte.size;
  await rufen("rezept.beenden", { ergebnis: ["$block"] });
  assert.equal(aufnahmeLaeuft(), false, "gespeichert");
  assert.equal(zustand.peek().szene.rezepte?.length, 1);
  const s = zustand.peek().szene;
  assert.ok([...s.objekte.values()].every((o) => o.sichtbar !== false || o.art !== "koerper"), "nichts bleibt ausgeblendet");
  assert.ok(s.objekte.size <= n0, "keine Reste der Probe");
});

await test("endet ein offener Lauf ohne befehl.antworten (Esc, Client weg), gibt die Rezept-Prüfung ihre Marke gleich frei", async () => {
  const { offeneRezeptPruefungen } = await import("../src/fern/methoden-rezept.ts");
  const { abbrechen } = await import("../src/befehle/rahmen.ts");
  const { fernClientsMelden } = await import("../src/fern/methoden-befehl.ts");
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  await rufen("auswahl.setzen", { modus: "leeren" });
  assert.equal(((await rufen("befehl.ausfuehren", { id: "koerper.bohrung", offenLassen: true })) as any).status, "wartet");
  assert.equal(offeneRezeptPruefungen(), 1);
  abbrechen("nutzer"); // Esc
  await ruhe();
  await schlaf(5);
  assert.equal(offeneRezeptPruefungen(), 0, "Esc: Marke frei");
  assert.equal(((await rufen("befehl.ausfuehren", { id: "koerper.bohrung", offenLassen: true })) as any).status, "wartet");
  assert.equal(offeneRezeptPruefungen(), 1);
  fernClientsMelden([]); // die Verbindung ist weg
  await ruhe();
  await schlaf(5);
  assert.equal(offeneRezeptPruefungen(), 0, "Client getrennt: Marke frei");
  // der normale Weg bleibt: befehl.antworten beendet den Lauf und prüft mit der Marke
  const k = objekt("Klotz");
  assert.equal(((await rufen("befehl.ausfuehren", { id: "koerper.bohrung", offenLassen: true })) as any).status, "wartet");
  const e = await fehler("befehl.antworten", { antworten: [`@0,0,10|${k.id}`, "fertig"] }, "verboten");
  assert.match(e.text, /nichts geändert/);
  assert.equal(offeneRezeptPruefungen(), 0);
  await ruhe();
});

await test("offenLassen ohne Teil, das Rezept-Teil kommt erst in befehl.antworten → verboten, nichts geändert; mit rezept: loesen → flach", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const k = objekt("Klotz");
  await rufen("auswahl.setzen", { modus: "leeren" });
  const vorher = zustand.peek().szene;
  const v0 = verlaufZahl();
  assert.equal(((await rufen("befehl.ausfuehren", { id: "koerper.bohrung", offenLassen: true })) as any).status, "wartet");
  const e = await fehler("befehl.antworten", { antworten: [`@0,0,10|${k.id}`, "fertig"] }, "verboten");
  assert.match(e.text, /gehört zu Rezept „Klotz“/);
  assert.match(e.text, /nichts geändert/);
  assert.equal((objekt(k.id) as any).erzeuger?.art, "rezept", "bleibt Rezept-Teil");
  assert.equal((objekt(k.id) as any).handle, (vorher.objekte.get(k.id) as any).handle, "Geometrie unverändert");
  assert.equal(verlaufZahl(), v0, "kein Verlaufsschritt");
  await ruhe();
  // mit rezept: loesen darf es flach werden
  assert.equal(((await rufen("befehl.ausfuehren", { id: "koerper.bohrung", offenLassen: true, rezept: "loesen" })) as any).status, "wartet");
  assert.equal(((await rufen("befehl.antworten", { antworten: [`@0,0,10|${k.id}`, "fertig"] })) as any).status, "fertig");
  assert.equal((objekt(k.id) as any).erzeuger, undefined, "loesen: flach");
});

await test("uebernehmen an einem gedrehten Teil – eine Abfrage über Richtungen (Normale) gälte in Weltkoordinaten: verboten mit Grund, nichts geändert; ungedreht trifft sie dieselbe Fläche", async () => {
  const KF = { name: "KlotzFase", parameter: { b: { wert: 20, min: 2, max: 60 } }, ergebnis: ["$k"], schritte: [
    { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$k" },
    { befehl: "bearbeiten.fase", parameter: { kanten: { objekt: "$k", art: "kante", filter: { kante: "konvex", angrenzend: { rolle: "oben" } } }, breite: 2 } },
  ] };
  await neueSzene();
  await rufen("rezept.anlegen", KF);
  const id = objekt("KlotzFase").id;
  await rufen("objekt.aendern", { ids: [id], platzierung: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
  const fasenFlaeche = async () => {
    const g = (await objektGeometrie(objekt(id), "welt", true, true)) as any;
    const rollen = new Set(rollenLesen(objekt(id) as any).flatMap((r) => (r.tags.length === 1 ? r.tags : [])));
    return g.flaechen.find((x: any) => x.typ === "eben" && !rollen.has(x.tag) && x.ebene.normale[2] > 0.3); // eine obere Fase (ohne Rolle)
  };
  const f = await fasenFlaeche();
  assert.ok(f, "obere Fasenfläche");
  const vorher = zustand.peek().szene;
  const e = await fehler("befehl.ausfuehren", { id: "bearbeiten.versatz", rezept: "uebernehmen", parameter: { flaechen: { objekt: id, art: "flaeche", tag: f.tag }, abstand: 1 } }, "verboten");
  assert.match(e.text, /gedreht/);
  assert.equal(zustand.peek().szene, vorher, "nichts geändert");
  assert.equal(zustand.peek().szene.rezepte![0]!.schritte.length, 2, "kein Schritt im Rezept");
  if (kernArt !== "nativ") return; // Wand ziehen an schrägen Flächen kann nur der Desktop-Kern
  // zurückgedreht (Rezept-Lage): derselbe Schritt geht und bleibt bei neuen Werten an seiner Fläche
  await rufen("objekt.aendern", { ids: [id], platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
  // Rezept-Normale = R⁻¹·Welt-Normale (R: 90° um Z, x → y)
  const nw = f.ebene.normale as number[];
  const nr = [nw[1]!, -nw[0]!, nw[2]!];
  const flaecheZu = async (n: number[]) => ((await objektGeometrie(objekt(id), "welt", true, true)) as any).flaechen.find((x: any) => x.typ === "eben" && naheVec(x.ebene.normale, n, 1e-3));
  const ziel = await flaecheZu(nr);
  assert.ok(ziel, "Fase in Rezept-Lage");
  try {
    await rufen("befehl.ausfuehren", { id: "bearbeiten.versatz", rezept: "uebernehmen", parameter: { flaechen: { objekt: id, art: "flaeche", tag: ziel.tag }, abstand: -0.5 } });
  } catch (x) {
    // fwkern scheitert hier je nach Vorgeschichte (Tags/Zustand des Kerns) an der Fase selbst – das ist nicht der geprüfte Fehler
    const fb = fehlerBild(x);
    assert.equal(fb.kuerzel, "stapel_fehler", fb.text);
    assert.match(fb.text, /OpenCascade/, fb.text);
    console.log(`  (Kern: ${fb.text.slice(0, 80)} – Geometrie-Teil übersprungen)`);
    return;
  }
  assert.equal(zustand.peek().szene.rezepte![0]!.schritte.length, 3);
  await rufen("rezept.setzen", { id, parameter: { b: 30 } });
  // die versetzte Fase liegt 0,5 mm weiter innen als ihr Spiegelbild
  const spiegel = Math.abs(nr[1]!) > 0.5 ? [nr[0]!, -nr[1]!, nr[2]!] : [-nr[0]!, nr[1]!, nr[2]!];
  const abstand = (x: any, n: number[]) => x.mitte[0] * n[0]! + x.mitte[1] * n[1]! + x.mitte[2] * n[2]!;
  const a1 = await flaecheZu(nr);
  const a2 = await flaecheZu(spiegel);
  assert.ok(a1 && a2 && nahe(abstand(a1, nr) - abstand(a2, spiegel), -0.5, 1e-2), `dieselbe Fläche versetzt: ${a1 && abstand(a1, nr)} / ${a2 && abstand(a2, spiegel)}`);
});

await test("Regal – FIFO, Verweis auf /dev/zero und .tmp-Verweis lenken nichts um und hängen nicht; Windows-Gerätenamen und Ids mit Sonderzeichen", async () => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "regal-sonder-"));
  const opfer = path.join(ordner, "..", `${path.basename(ordner)}-opfer.txt`);
  fs.writeFileSync(opfer, "unverändert");
  const { execFileSync } = await import("node:child_process");
  execFileSync("mkfifo", [path.join(ordner, "fifo.json")]);
  fs.symlinkSync("/dev/zero", path.join(ordner, "null.json"));
  fs.symlinkSync(opfer, path.join(ordner, "b.json.tmp"));
  const frist = <T,>(p: Promise<T>, was: string) => Promise.race([p, new Promise<never>((_, nein) => setTimeout(() => nein(new Error(`${was} hängt`)), 2000))]);
  try {
    const l = (await frist(regalModul.liste(ordner), "liste")) as { id: string; ungueltig?: string }[];
    assert.ok(l.find((x) => x.id === "fifo")?.ungueltig, JSON.stringify(l));
    assert.ok(l.find((x) => x.id === "null")?.ungueltig, JSON.stringify(l));
    await assert.rejects(frist(regalModul.lesen(ordner, "null"), "lesen"), (e: any) => e.code === "params");
    await assert.rejects(frist(regalModul.lesen(ordner, "fifo"), "lesen"), (e: any) => e.code === "params");
    await frist(regalModul.schreiben(ordner, "b", JSON.stringify({ name: "B" }), false), "schreiben");
    assert.equal(fs.readFileSync(opfer, "utf8"), "unverändert", "der .tmp-Verweis lenkt das Schreiben nicht um");
    assert.equal(JSON.parse(fs.readFileSync(path.join(ordner, "b.json"), "utf8")).name, "B");
    assert.ok(!fs.readdirSync(ordner).some((n) => n.endsWith(".tmp") && n !== "b.json.tmp"), "keine Reste");
    // Reservierte Gerätenamen (Windows) sind keine Regal-Ids
    for (const id of ["nul", "CON", "aux", "com1", "LPT9"]) await assert.rejects(regalModul.schreiben(ordner, id, JSON.stringify({ name: id }), false), (e: any) => e.code === "params", id);
    // ein Rezept mit Sonderzeichen oder Gerätenamen in der Id lässt sich ablegen und wieder holen
    regalSetzen(regalAus(regalRoh(ordner)));
    await neueSzene();
    for (const rid of ["r:1", "nul"]) {
      const r = { ...KLOTZ, id: rid, name: `Klotz ${rid}`, version: 1, parameter: [{ name: "b", wert: 20, min: 2, max: 60 }], quelle: { client: "x", datum: new Date().toISOString() } };
      uebernehmen("Rezept", { ...zustand.peek(), szene: { ...zustand.peek().szene, rezepte: [...(zustand.peek().szene.rezepte ?? []), r as never] } });
      const id = zustand.peek().szene.rezepte!.find((x) => x.name === r.name)!.id;
      await rufen("rezept.ablegen", { id });
    }
    const regal = ((await rufen("rezept.regal", {})) as any).rezepte as { id: string; name: string }[];
    for (const name of ["Klotz r:1", "Klotz nul"]) {
      const e = regal.find((x) => x.name === name);
      assert.ok(e, `${name} im Regal: ${JSON.stringify(regal)}`);
      await rufen("rezept.anlegen", { aus: `regal:${e.id}` } as never);
    }
  } finally {
    regalSetzen(undefined);
    fs.rmSync(ordner, { recursive: true, force: true });
    fs.rmSync(opfer, { force: true });
  }
});

await test("rezept.lesen ohne id und rezept.regal listen kurz (Parameternamen, Teilzahl) und blättern mit ab – je Seite ≤ 1 KB über das MCP-Kappen", async () => {
  const { kappen } = await import("../src/fern/ausgabe.ts");
  await neueSzene();
  const parameter = Array.from({ length: 30 }, (_, i) => ({ name: `wert_${i}`, wert: i, min: 0, max: 1000, text: "ein recht langer Text zum Parameter" }));
  const rezepte = Array.from({ length: 60 }, (_, i) => ({ ...KLOTZ, id: `r${i}`, name: `Rezept ${i}`, version: 1, parameter: [...parameter, { name: "b", wert: 20 }], quelle: { client: "x", datum: new Date().toISOString() } }));
  uebernehmen("Rezepte", { ...zustand.peek(), szene: { ...zustand.peek().szene, rezepte: rezepte as never } });
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "regal-liste-"));
  for (const r of rezepte) fs.writeFileSync(path.join(ordner, `${r.id}.json`), JSON.stringify(r));
  regalSetzen(regalAus(regalRoh(ordner)));
  try {
    for (const methode of ["rezept.lesen", "rezept.regal"] as const) {
      const gesehen = new Set<string>();
      let ab = 0;
      for (let seite = 0; seite < 100 && ab !== undefined; seite++) {
        const r = (await rufen(methode, { ab })) as any;
        assert.ok(Array.isArray(r.rezepte[0]?.parameter) && typeof r.rezepte[0].parameter[0] === "string", `${methode}: Parameternamen`);
        if (methode === "rezept.lesen") assert.equal(typeof r.rezepte[0].teile, "number", "Teilzahl statt Namen");
        const k = kappen(r, 1024, ab, new Set(["rezepte"]));
        assert.ok(JSON.stringify(k.wert).length <= 1024, `${methode} ab ${ab}: ${JSON.stringify(k.wert).length} Zeichen`);
        for (const e of (k.wert as any).rezepte) gesehen.add(e.id);
        ab = (k.wert as any).weiter?.ab;
      }
      assert.equal(gesehen.size, 60, `${methode}: alle 60 über ab erreichbar`);
    }
  } finally {
    regalSetzen(undefined);
    fs.rmSync(ordner, { recursive: true, force: true });
  }
});

await test("anlegen {aus} mit anderen Werten lässt das Rezept (samt Lage des ersten Anlegens) unverändert – dasselbe Objekt", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const r0 = zustand.peek().szene.rezepte![0]!;
  await rufen("rezept.anlegen", { aus: r0.id, parameter: { b: 40 } } as never);
  assert.equal(zustand.peek().szene.rezepte!.length, 1);
  assert.equal(zustand.peek().szene.rezepte![0], r0, "dasselbe Rezept-Objekt");
  assert.equal([...zustand.peek().szene.objekte.values()].filter((o: any) => o.erzeuger?.art === "rezept").length, 2);
});

await test("die Antwort auf die Rezept-Frage zählt nicht zu den Antworten des Nutzers – ein zweites Übernehmen im selben Lauf bekommt kein {wahl: ja}", async () => {
  const { befehlAnmelden, ausfuehrungSetzen } = await import("../src/befehle/register.ts");
  const { uebernahmeHakenSetzen } = await import("../src/befehle/rahmen.ts");
  befehlAnmelden({ id: "test.zweimal", name: "Zweimal", suchbegriffe: [], gruppe: "bearbeiten", typ: "baustein", kategorie: "vorlagen", symbol: "2", beschreibung: "Test: zwei Übernahmen" });
  ausfuehrungSetzen("test.zweimal", async (k) => {
    const flach = (z: any, name: string) => {
      const o = [...z.szene.objekte.values()].find((x: any) => x.art === "koerper")!;
      return { ...z, szene: { ...z.szene, objekte: new Map(z.szene.objekte).set(o.id, { ...o, name, erzeuger: undefined }) } };
    };
    const w = await k.frage({ hinweis: "Wert", punkt: false, felder: [{ name: "Wert", einheit: "mm" }], fertigErlaubt: false } as never);
    void w;
    k.uebernehmen("Eins", flach(k.zustand(), "Eins"));
    for (let i = 0; i < 400 && anforderung.peek(); i++) await schlaf(5); // die Rezept-Frage ist beantwortet
    k.uebernehmen("Zwei", flach(k.zustand(), "Zwei"));
  });
  const gesehen: unknown[][] = [];
  uebernahmeHakenSetzen((i) => {
    gesehen.push([...i.antworten]);
    return i.frage({ hinweis: "Ins Rezept?", punkt: false, felder: [], fertigErlaubt: false, wahl: [{ wert: "ja", name: "Ja" }, { wert: "nein", name: "Nein" }] } as never).then(() => "uebernehmen" as const);
  });
  try {
    await neueSzene();
    await rufen("rezept.anlegen", KLOTZ);
    const ende = starten("test.zweimal", { quelle: "nutzer" });
    let f = await naechsteAnforderung(undefined, 5000);
    assert.ok(antworten({ art: "werte", werte: [7] }));
    for (let n = 0; n < 2; n++) {
      f = await naechsteAnforderung(f, 5000);
      assert.ok(f && /Ins Rezept/.test(f.hinweis), `Rezept-Frage ${n + 1}`);
      assert.ok(antworten({ art: "wahl", wert: "ja" }));
    }
    await ende;
    assert.equal(gesehen.length, 2);
    assert.deepEqual(gesehen[1]!.map((a: any) => a.art), ["werte"], `nur die Antwort des Nutzers: ${JSON.stringify(gesehen[1])}`);
  } finally {
    rezeptDirektAus();
    await ruhe();
  }
});

await test("Neu-Abspielen bildet Flächenfarbe und gewählte Fläche über die Rolle ab (Tags sind danach neu); eine gewählte Kante fällt mit Warnung weg", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const k = objekt("Klotz") as any;
  const oben = (o: any) => rollenLesen(o).find((r) => r.name === "oben")!.tags[0]!;
  const t0 = oben(k);
  const z = zustand.peek();
  uebernehmen("Farbe", { ...z, szene: { ...z.szene, objekte: new Map(z.szene.objekte).set(k.id, { ...k, flaechenFarben: [[t0, "#ff0000"]] }) } });
  const kanten = ((await rufen("teile.suchen", { objekt: k.id, art: "kante", filter: { kante: "konvex" } })) as any).teile[0].tags as number[];
  await rufen("auswahl.setzen", { teile: [{ objekt: k.id, art: "flaeche", tag: t0 }, { objekt: k.id, art: "kante", tag: kanten[0] }] });
  const r = (await rufen("rezept.setzen", { id: k.id, parameter: { b: 30 } })) as any;
  const k2 = objekt(k.id) as any;
  const t1 = oben(k2);
  assert.deepEqual(k2.flaechenFarben, [[t1, "#ff0000"]], `Farbe wieder auf „oben“ (Tag ${t0} → ${t1})`);
  assert.deepEqual(zustand.peek().auswahl.teile, [{ objekt: k.id, art: "flaeche", tag: t1 }], "gewählte Fläche wieder gewählt, Kante weg");
  assert.ok((r.warnungen ?? []).some((w: string) => /Kante/.test(w)), `Warnung zur Kante: ${JSON.stringify(r.warnungen)}`);
});

await test("ein abgelehnter zweiter Befehl (belegt) löscht die Prüfung des offenen Laufs nicht; ein Maß an zwei Ergebnissen wird an beiden nachgeführt", async () => {
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const k = objekt("Klotz");
  await rufen("auswahl.setzen", { modus: "leeren" });
  const vorher = zustand.peek().szene;
  assert.equal(((await rufen("befehl.ausfuehren", { id: "koerper.bohrung", offenLassen: true })) as any).status, "wartet");
  await fehler("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [50, 0, 0], groesse: [5, 5, 5] } }, "belegt");
  await fehler("befehl.antworten", { antworten: [`@0,0,10|${k.id}`, "fertig"] }, "verboten");
  assert.equal((objekt(k.id) as any).erzeuger?.art, "rezept", "bleibt Rezept-Teil");
  assert.equal((objekt(k.id) as any).handle, (vorher.objekte.get(k.id) as any).handle);
  await ruhe();
  // Maß zwischen „oben“ von Boden und Deckel
  await neueSzene();
  await rufen("rezept.anlegen", { name: "Dose", parameter: { breite: { wert: 30, min: 10, max: 80 } }, ergebnis: ["$boden", "$deckel"], schritte: [
    { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${breite}", 20, 10] }, als: "$boden" },
    { befehl: "koerper.quader", parameter: { mitte: [0, 30, 0], groesse: ["${breite}", 20, 4] }, als: "$deckel" },
  ] });
  const teile = [...zustand.peek().szene.objekte.values()].filter((o: any) => o.erzeuger?.art === "rezept") as any[];
  assert.equal(teile.length, 2);
  const oben = (o: any) => rollenLesen(o).find((r) => r.name === "oben")!.tags[0]!;
  const z = zustand.peek();
  const mass = { id: "m1", name: "Maß", art: "mass", sichtbar: true, gesperrt: false, massArt: "abstand", ziele: teile.map((t) => ({ objekt: t.id, tag: oben(t) })), wert: 6, position: [0, 15, 12] };
  uebernehmen("Maß", { ...z, szene: { ...z.szene, objekte: new Map(z.szene.objekte).set("m1", mass as never) } });
  await rufen("rezept.setzen", { id: teile[0].id, parameter: { breite: 40 } });
  const m = zustand.peek().szene.objekte.get("m1") as any;
  assert.ok(m, "das Maß bleibt");
  assert.deepEqual(m.ziele.map((x: any) => x.tag), teile.map((t) => oben(objekt(t.id))), "beide Bezüge auf den neuen „oben“-Flächen");
});

// ══ 1.0 Kleinkram: Aufnahme beenden aus der Leiste, Lösch-Hinweis ═════════════════════════════════════════
await test("1.0 Aufnahme beenden (Nutzer): speichern macht aus dem zuletzt angelegten Objekt das Rezept-Teil (ein Schritt des Nutzers), verwerfen lässt alles stehen; danach kennt der Client keine Aufnahme mehr", async () => {
  const { aufnahmeBeendenNutzer, aufnahmeStatus } = await import("../src/fern/methoden-rezept-aufnahme.ts");
  await neueSzene();
  assert.deepEqual(await aufnahmeBeendenNutzer(true), { ok: false, text: "Es läuft keine Aufnahme" });
  await rufen("rezept.aufnehmen", { name: "Leiste", parameter: { b: { wert: 30 } } });
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 5] }, als: "$k" });
  assert.equal(aufnahmeStatus.value?.schritte, 1);
  const r = await aufnahmeBeendenNutzer(true);
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /Rezept ‚Leiste‘ gespeichert – 1 Schritte/);
  assert.equal(aufnahmeStatus.value, null);
  assert.ok(!aufnahmeLaeuft());
  const teil = objekt("Leiste") as any;
  assert.equal(teil.erzeuger.art, "rezept");
  assert.equal(verlaufEintraege().eintraege.at(-1)!.quelle, "nutzer", "der Schritt gehört dem Nutzer");
  await fehler("rezept.beenden", {}, "nicht_gefunden");
  // verwerfen: nichts gespeichert, die Objekte bleiben
  await rufen("rezept.aufnehmen", { name: "Weg2", parameter: {} });
  await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [50, 0, 0], groesse: [5, 5, 5] }, als: "$x", name: "Bleibt" });
  const v = (await aufnahmeBeendenNutzer(false));
  assert.equal(v.ok, true);
  assert.match(v.text, /verworfen – nichts gespeichert/);
  assert.ok(objekt("Bleibt"), "Objekt bleibt stehen");
  assert.ok(!(zustand.peek().szene.rezepte ?? []).some((x) => x.name === "Weg2"));
});

await test("1.0 Lösch-Hinweis: ein Rezept-Teil löschen nennt die verlorenen Werte, das Rezept bleibt im Projekt, Rückgängig holt das Teil zurück", async () => {
  const { loeschHinweis } = await import("../src/rezepte/zugriff.ts");
  await neueSzene();
  await rufen("rezept.anlegen", KLOTZ);
  const k0 = objekt("Klotz");
  await rufen("rezept.setzen", { id: k0.id, parameter: { b: 24 } });
  assert.equal(loeschHinweis(zustand.peek().szene, ["gibtsnicht"]), null);
  uebernehmen("Auswahl", { ...zustand.peek(), auswahl: { objekte: [k0.id], teile: [] } }, true);
  const r = await starten("bearbeiten.loeschen");
  assert.equal(r.status, "fertig");
  assert.ok(!zustand.peek().szene.objekte.has(k0.id));
  assert.match(meldung.value?.text ?? "", /^Rezept-Teil „Klotz“ gelöscht – seine Werte \(b 24\) sind weg · das Rezept ‚Klotz‘ bleibt im Projekt/);
  assert.match(meldung.value!.text, /Rückgängig \(Strg\+Z\) holt es zurück$/);
  assert.equal((zustand.peek().szene.rezepte ?? []).filter((x) => x.name === "Klotz").length, 1, "das Rezept bleibt");
  rueckgaengig();
  assert.ok(zustand.peek().szene.objekte.has(k0.id), "Rückgängig holt das Teil zurück");
  // Zwei Ergebnisse (Satz): das andere bleibt stehen – der Hinweis sagt es
  await neueSzene();
  await rufen("rezept.anlegen", { name: "Dose", parameter: { breite: { wert: 30 } }, ergebnis: ["$boden", "$deckel"], schritte: [
    { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${breite}", 20, 10] }, als: "$boden" },
    { befehl: "koerper.quader", parameter: { mitte: [0, 30, 0], groesse: ["${breite}", 20, 4] }, als: "$deckel" },
  ] });
  const teile = [...zustand.peek().szene.objekte.values()].filter((o: any) => o.erzeuger?.art === "rezept");
  const h = loeschHinweis(zustand.peek().szene, [teile[0]!.id])!;
  assert.match(h, new RegExp(`„${teile[1]!.name}“ aus demselben Satz bleibt stehen`));
});

// ══ Rezept mit Bild- oder SVG-Stempel über einen Neustart ══════════════════════════════════════════════
// Der Stempel liest Bild und SVG in Rezepten und per Fern nur, wenn der Nutzer die Datei selbst gewählt hat – Formwerk
// merkt sich das auf diesem Rechner (stempel/gewaehlt.ts, nie im Projekt). Zwei Kindprozesse sind zwei Sitzungen wie vor
// und nach einem Neustart: dasselbe localStorage (node --localstorage-file; in der App der Speicher im Nutzerordner) und
// derselbe Projektordner. Gelesen wird über den Haken des Stempels, der Buch führt.
const NEUSTART = process.argv.find((a) => a.startsWith("--neustart="))?.slice("--neustart=".length);
const NEUSTART_TEST = "Kindprozess einer Sitzung mit Stempel-Rezept";
const LOGO = "/home/nutzer/Bilder/Mein Logo ä.svg"; // wählt der Nutzer in Sitzung 1
const FREMD = "/home/nutzer/Bilder/fremd.png"; // hat er nie gewählt
const LOGO_REZEPT = { name: "Logo-Stempel", parameter: { b: { wert: 40, min: 10, max: 120 } }, ergebnis: ["$s"], schritte: [{ erzeuger: { art: "stempel", parameter: { quelle: "kontur", kontur: LOGO, breite: "${b}", griff: "ohne" }, als: "$s" } }] };
const FREMD_SCHRITTE = [{ erzeuger: { art: "stempel", parameter: { quelle: "bild", bild: FREMD, breite: "${b}", griff: "ohne" }, als: "$f" } }];

if (NEUSTART) {
  await test(NEUSTART_TEST, async () => {
    const projektDatei = path.join(process.env.FW_NEUSTART_ORDNER!, "projekt.3mf");
    assert.equal(typeof globalThis.localStorage?.getItem, "function", "kein localStorage – den Kindprozess mit --localstorage-file starten");
    const S = await import("../src/stempel/befehl.ts");
    S.stempelAnmelden();
    (await import("../src/erzeuger/ablauf.ts")).erzeugerBearbeitenAnmelden();
    const { antwortAuslegen } = await import("../src/fern/antwort.ts");
    const gelesen: string[] = [];
    const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20"><path d="M0 0H40V20H0Z"/></svg>`;
    S.stempelHaken.lesen = async (pfad) => (gelesen.push(pfad), { name: pfad.split("/").pop()!, pfad, daten: new TextEncoder().encode(SVG) });
    S.stempelHaken.dekodieren = async (d) => ({ breite: 10, hoehe: 10, grau: new Float32Array(100), name: d.name, pfad: d.pfad, quelle: { breite: 10, hoehe: 10 } });
    // Abgelehnt: nichts angelegt, kein Rezept dazu – der Grund zurück
    const stand = () => JSON.stringify([[...zustand.peek().szene.objekte.keys()], (zustand.peek().szene.rezepte ?? []).map((x) => x.id)]);
    const abgelehnt = async (m: string, p: Record<string, unknown>) => {
      const vorher = stand();
      let r: unknown;
      try {
        r = await ausfuehren(m, p, kontext());
      } catch (e) {
        assert.equal(stand(), vorher, `${m}: die Szene hat sich geändert`);
        return fehlerBild(e).text;
      }
      assert.fail(`${m}: Ablehnung erwartet, kam ${JSON.stringify(r).slice(0, 300)}`);
    };
    // Der Grund nennt den vollen Pfad und den Weg zur Freigabe
    const mitWeg = (text: string, pfad: string, motiv: string, feld: string) =>
      assert.ok(text.includes(`„${pfad}“ nicht gelesen:`) && text.includes(`Stempel öffnen (Befehlssuche „Stempel“), Motiv „${motiv}“, bei „${feld}“ auf „Wählen …“`), text);
    // SVG 40 × 20 auf Breite b, Rand 3: Platte (b + 6) × (b/2 + 6), ohne Griff 3 + 2 hoch
    const huelleBei = async (ref: string, b: number) => {
      const h = await huelle(ref);
      assert.ok(naheVec(h.min, [-(b + 6) / 2, -(b / 2 + 6) / 2, 0]) && naheVec(h.max, [(b + 6) / 2, (b / 2 + 6) / 2, 5]), `b ${b}: ${JSON.stringify(h)}`);
    };

    if (NEUSTART === "1") {
      // Sitzung 1 – ein kaputter Eintrag im Speicher zählt wie keiner
      localStorage.setItem("formwerk.stempel.dateien", "{kaputt");
      await neueSzene();
      mitWeg((await abgelehnt("rezept.anlegen", LOGO_REZEPT))!, LOGO, "Kontur", "SVG-Datei");
      assert.deepEqual(gelesen, [], "gelesen, bevor der Nutzer die Datei gewählt hat");
      // Der Nutzer wählt die Datei im Stempel (getippt oder „Wählen …“ – beides kommt als Feld-Antwort des Nutzers)
      await ruhe();
      const lauf = starten(S.STEMPEL_BEFEHL, { quelle: "nutzer" });
      let f = await naechsteAnforderung(undefined, 10000);
      // (Zahlen gleich den Vorgaben wären in der Leiste ein Enter – Gleichheitsregel –, darum andere)
      for (const a of ["quelle=kontur", { art: "feld", feld: "kontur", wert: LOGO }, "griff=ohne", "30 2", "fertig"] as const) {
        assert.ok(f, `der Stempel endete vor ${JSON.stringify(a)}: ${JSON.stringify(await Promise.race([lauf, schlaf(0)]))} ${meldungText()}`);
        const x = typeof a === "string" ? antwortAuslegen(a, f) : ({ ok: true, antwort: a } as const);
        assert.ok(x.ok, JSON.stringify(x));
        assert.ok(antworten(x.antwort), JSON.stringify(a));
        if (a !== "fertig") f = await naechsteAnforderung(f, 10000);
      }
      assert.equal((await lauf).status, "fertig", meldungText());
      assert.deepEqual(gelesen, [LOGO]);
      // Jetzt geht das Rezept – angelegt per Fern, wie es ein Assistent täte
      await neueSzene();
      await rufen("rezept.anlegen", LOGO_REZEPT);
      await huelleBei("Logo-Stempel", 40);
      fs.writeFileSync(projektDatei, await projektSchreiben(zustand.peek()));
      return;
    }

    // Sitzung 2 (neuer Prozess): Projekt öffnen – noch nichts gelesen, nichts zwischengespeichert
    laden(alsZustand(await projektLesen(new Uint8Array(fs.readFileSync(projektDatei)))));
    const teil = objekt("Logo-Stempel");
    assert.equal(teil?.art === "koerper" && teil.erzeuger?.art, "rezept");
    // Werte ändern im Panel (der Weg des Nutzers): die Datei ist gemerkt, also geht es
    const { rezeptSetzenNutzer } = await import("../src/fern/methoden-rezept.ts");
    await rezeptSetzenNutzer(teil.id, { b: 60 });
    const panel = await naechsteAnforderung(undefined, 5000); // scheitert das Abspielen, öffnet sich das Panel mit dem Grund
    assert.equal(panel, null, `abgelehnt: ${panel?.abgelehnt?.grund}`);
    await ruhe();
    await huelleBei(teil.id, 60);
    assert.deepEqual(gelesen, [LOGO], "in dieser Sitzung von der Platte gelesen");
    // Ebenso per Fern, und ein weiteres Teil aus dem Rezept (Klick des Nutzers in der Rezept-Liste)
    await rufen("rezept.setzen", { id: teil.id, parameter: { b: 50 } });
    await huelleBei(teil.id, 50);
    const { rezeptTeilNeu } = await import("../src/rezepte/aktionen.ts");
    const eigenes = zustand.peek().szene.rezepte![0]!;
    await rezeptTeilNeu(eigenes.id);
    assert.equal(meldungText(), "");
    assert.equal(zustand.peek().szene.objekte.size, 2);
    // Ein fremdes Rezept mit einem Pfad, den der Nutzer nie gewählt hat: per Fern abgelehnt …
    mitWeg((await abgelehnt("rezept.anlegen", { name: "Fremd", parameter: { b: { wert: 30 } }, ergebnis: ["$f"], schritte: FREMD_SCHRITTE }))!, FREMD, "Bild", "Bild");
    // … und spielt der Nutzer es selbst ab (etwa aus einer fremden Projektdatei), ebenso – mit vollem Pfad und dem Weg
    const z = zustand.peek();
    const fremd = { ...eigenes, id: "r-fremd", name: "Fremd", parameter: [{ name: "b", wert: 30 }], ergebnis: ["$f"], schritte: FREMD_SCHRITTE };
    uebernehmen("Rezept aus einer fremden Datei", { ...z, szene: { ...z.szene, rezepte: [eigenes, fremd as never] } });
    const vorher = stand();
    await rezeptTeilNeu("r-fremd");
    mitWeg(meldungText(), FREMD, "Bild", "Bild");
    assert.equal(stand(), vorher, "nichts angelegt");
    assert.deepEqual(gelesen, [LOGO], "die fremde Datei wurde nie gelesen");
  });
} else {
  await test("Eigenes Rezept mit SVG-Stempel nach einem Neustart: Sitzung 1 wählt die Datei im Stempel, legt das Rezept an und speichert; Sitzung 2 (neuer Prozess) ändert die Werte im Panel und per Fern und holt ein weiteres Teil – geht, die Datei ist gemerkt; ein fremdes Rezept mit nie gewähltem Pfad bleibt abgelehnt, per Fern und beim eigenen Abspielen, mit vollem Pfad und dem Weg zur Freigabe", async () => {
    const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "formwerk-neustart-"));
    try {
      for (const sitzung of ["1", "2"]) {
        const r = spawnSync(process.execPath, [`--localstorage-file=${path.join(ordner, "speicher.sqlite")}`, ...process.execArgv, fileURLToPath(import.meta.url), `--kern=${kernArt}`, `--neustart=${sitzung}`], {
          encoding: "utf8",
          timeout: 150_000,
          env: { ...process.env, REZEPT_NUR: `^${NEUSTART_TEST}$`, FW_NEUSTART_ORDNER: ordner },
        });
        assert.ok(r.status === 0 && r.stdout.includes(`✓ ${NEUSTART_TEST}`), `Sitzung ${sitzung}: Exit ${r.status}\n${r.stdout}\n${r.stderr}`);
      }
    } finally {
      fs.rmSync(ordner, { recursive: true, force: true });
    }
  });
}

console.log(`\n${n} Rezept-Tests grün (Kern ${kernArt})`);
process.exit(0);
