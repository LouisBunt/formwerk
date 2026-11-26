// 1.0 Feinschliff (Liste kleiner Wünsche): Objekt-Sperre (rein, im Rahmen, per Fern), Komma in Funktionen (zahlLesen,
// kommaHinweis), „Im Slicer öffnen“ (Einstellung, Suche in electron/slicer.cjs). Node mit WASM-Kern und echtem Verteiler.
//   node scripts/schliff-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { regionenStarten } from "../src/app/regionen.ts";
import { kernSetzen, laden, mitEntsperren, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { kommaHinweis, meldung, starten, zahlenVerteilen, zahlLesen } from "../src/befehle/rahmen.ts";
import { befehl } from "../src/befehle/register.ts";
import { SKRIPTE } from "../src/befehle/skript.ts";
import { einstellungenLesen } from "../src/daten/schema.ts";
import { SLICER_NAME, SLICER_STANDARD, SLICER_WAHL } from "../src/daten/slicer.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import { ausfuehren, type FernKontext, fehlerBild } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { GesperrtFehler, mitSperre, sperreAnwenden } from "../src/szene/sperre.ts";
import { mitObjekt, ohneObjekte, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { sperreUmschalten } from "../src/werkzeuge/sperre.ts";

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
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../src/werkzeuge/sperre.ts")).sperreAnmelden();
regionenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
methodenStapelAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const kontext = (): FernKontext => ({ methode: "test", signal: new AbortController().signal, client: { id: 1, name: "formwerk-mcp/claude-code", cwd: null }, zeitlimitMs: 0 });
const rufen = (m: string, p: Record<string, unknown> = {}) => ausfuehren(m, p, kontext()) as Promise<any>;
async function fehler(m: string, p: Record<string, unknown>, kuerzel: string) {
  try {
    const r = await ausfuehren(m, p, kontext());
    assert.fail(`${m}: Fehler ${kuerzel} erwartet, kam ${JSON.stringify(r).slice(0, 300)}`);
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e;
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, kuerzel, `${m}: erwartet ${kuerzel}, kam ${f.kuerzel}: ${f.text}`);
    return { text: f.text, daten: (f.daten ?? {}) as Record<string, any> };
  }
}
const objekt = (id: string) => zustand.peek().szene.objekte.get(id)!;
const waehlen = (ids: string[]) => uebernehmen("Auswahl", { ...zustand.peek(), auswahl: { objekte: ids, teile: [] } }, true);
async function quader(name: string, x = 0): Promise<string> {
  const r = await rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [x, 0, 0], groesse: [10, 10, 10] }, name });
  return (r.neu[0].id ?? r.neu[0]) as string;
}

// ── Objekt-Sperre ─────────────────────────────────────────────────────────────────────────────────────────
await test("Sperre rein: Löschen und Bewegen werfen GesperrtFehler, Umbenennen geht; verlorene Sperre bleibt stehen, entsperren nur ausdrücklich", () => {
  const o = { id: "a", name: "Platte", art: "kurve", handle: 1, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: true } as unknown as SzObjekt;
  const s: Szene = { objekte: new Map([["a", o]]), gruppen: [], komponenten: [], variablen: [] };
  assert.throws(() => sperreAnwenden(s, ohneObjekte(s, ["a"])), (e: unknown) => e instanceof GesperrtFehler && e.was === "loeschen" && /„Platte“ ist gesperrt – Löschen erst nach dem Entsperren/.test(e.message));
  const bewegt = mitObjekt(s, { ...o, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] } as SzObjekt);
  assert.throws(() => sperreAnwenden(s, bewegt), (e: unknown) => e instanceof GesperrtFehler && e.was === "bewegen");
  const umbenannt = mitObjekt(s, { ...o, name: "Neu" } as SzObjekt);
  assert.equal(sperreAnwenden(s, umbenannt), umbenannt);
  const verloren = mitObjekt(s, { ...o, gesperrt: false } as SzObjekt);
  assert.equal(sperreAnwenden(s, verloren).objekte.get("a")!.gesperrt, true, "Neubau ohne Sperre: Sperre bleibt");
  assert.equal(sperreAnwenden(s, verloren, true).objekte.get("a")!.gesperrt, false, "ausdrücklich entsperrt");
  assert.deepEqual(mitSperre(s, ["a", "x"], true).geaendert, [], "schon gesperrt, unbekannte Id übergangen");
});

await test("Sperre in der App: Entf und Verschieben melden die Sperre (nichts geändert), Schloss/Befehl entsperrt, dann geht es; Rückgängig nimmt die Sperre zurück", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const a = await quader("Platte");
  waehlen([a]);
  assert.match(sperreUmschalten([a])!, /„Platte“ gesperrt/);
  assert.equal(objekt(a).gesperrt, true);
  const r = await starten("bearbeiten.loeschen");
  assert.equal(r.status, "fehler");
  assert.equal(r.code, "gesperrt");
  assert.match(meldung.value!.text, /„Platte“ ist gesperrt – Löschen erst nach dem Entsperren \(Schloss im Szenenbaum\)/);
  assert.ok(zustand.peek().szene.objekte.has(a));
  const v = await starten("transform.verschieben");
  assert.equal(v.status, "fehler");
  assert.match(v.meldung!, /Verschieben, Drehen und Skalieren erst nach dem Entsperren/);
  // auch ein Schritt an allen Befehlen vorbei (uebernehmen) kommt nicht durch
  assert.throws(() => uebernehmen("weg", { ...zustand.peek(), szene: ohneObjekte(zustand.peek().szene, [a]) }), GesperrtFehler);
  assert.ok(zustand.peek().szene.objekte.has(a));
  // der Befehl „Sperren/Entsperren“: alle gesperrt → entsperren
  befehl("objekt.sperren")!.direkt!();
  assert.equal(objekt(a).gesperrt, false);
  rueckgaengig();
  assert.equal(objekt(a).gesperrt, true, "Rückgängig sperrt wieder");
  mitEntsperren(() => sperreUmschalten([a], false));
  assert.equal(objekt(a).gesperrt, false);
  waehlen([a]);
  assert.equal((await starten("bearbeiten.loeschen")).status, "fertig");
  assert.ok(!zustand.peek().szene.objekte.has(a));
});

// Entscheidung zur Alltagssprache: Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teile“
await test("Sperren ohne passende Auswahl: die Werkstatt sagt „Netzkörper“ wie bisher, „Geführt“ „STL-Teile“", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  await rufen("projekt.neu", { verwerfen: true });
  try {
    anordnungSetzen("werkstatt");
    meldung.value = null;
    assert.equal(sperreUmschalten([]), null);
    assert.equal(meldung.peek()?.text, "Sperren: erst Körper, Netzkörper, Kurven, Ebenen oder Skizzen wählen");
    anordnungSetzen("gefuehrt");
    meldung.value = null;
    assert.equal(sperreUmschalten([]), null);
    assert.equal(meldung.peek()?.text, "Sperren: erst Körper, STL-Teile, Kurven, Ebenen oder Skizzen wählen");
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("Sperre per Fern: Löschen, Verschieben, Stapel und objekt.aendern platzierung → verboten mit klarer Meldung; sperren geht, entsperren nicht", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const a = await quader("Halter");
  const b = await quader("Frei", 30);
  await rufen("objekt.aendern", { ids: [a], gesperrt: true });
  assert.equal(objekt(a).gesperrt, true);
  const e1 = await fehler("befehl.ausfuehren", { id: "bearbeiten.loeschen", auswahl: { objekte: [a] } }, "verboten");
  assert.match(e1.text, /„Halter“ ist gesperrt/);
  assert.match(String(e1.daten.stattdessen), /Nutzer/);
  await fehler("befehl.ausfuehren", { id: "transform.verschieben", auswahl: { objekte: [a] }, antworten: ["10 0 0"] }, "verboten");
  await fehler("objekt.aendern", { ids: [a], platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] }, "verboten");
  const st = await fehler("stapel.ausfuehren", { schritte: [{ befehl: "bearbeiten.loeschen", auswahl: { objekte: [b, a] } }] }, "stapel_fehler");
  assert.match(st.text, /gesperrt/);
  assert.ok(zustand.peek().szene.objekte.has(a) && zustand.peek().szene.objekte.has(b), "Stapel zurückgesetzt");
  const e2 = await fehler("objekt.aendern", { ids: [a], gesperrt: false }, "verboten");
  assert.match(e2.text, /entsperren kann nur der Nutzer/);
  assert.equal(objekt(a).gesperrt, true);
  // ein freies Objekt löscht Fern weiter
  await rufen("befehl.ausfuehren", { id: "bearbeiten.loeschen", auswahl: { objekte: [b] } });
  assert.ok(!zustand.peek().szene.objekte.has(b));
  // Hilfe für Terminal/MCP: Sperren über objekt.aendern
  assert.equal(SKRIPTE["objekt.sperren"]?.fern, false);
  assert.match(String(SKRIPTE["objekt.sperren"]?.stattdessen), /objekt\.aendern/);
});

await test("Fern-Verlauf (rückgängig, springen) hebt die Sperre des Nutzers nicht auf und entfernt nichts Gesperrtes; sein eigenes Rückgängig darf es", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const a = await quader("Block");
  sperreUmschalten([a], true); // der Nutzer sperrt
  assert.equal(objekt(a).gesperrt, true);
  const e1 = await fehler("verlauf.rueckgaengig", { schritte: 1 }, "verboten");
  assert.match(e1.text, /„Block“ ist gesperrt – dieser Verlaufsschritt höbe die Sperre auf/);
  assert.deepEqual(e1.daten.gesperrt, ["Block"]);
  assert.equal(objekt(a).gesperrt, true, "nichts zurückgenommen");
  await fehler("verlauf.rueckgaengig", { schritte: 2 }, "verboten"); // bis vor das Anlegen: weg wäre es
  const v = await rufen("verlauf.lesen");
  await fehler("verlauf.springen", { index: 0, epoche: v.epoche }, "verboten");
  assert.equal(objekt(a).gesperrt, true);
  // ein freies Objekt danach: dessen Schritt nimmt Fern weiter zurück
  const b = await quader("Frei", 40);
  assert.equal((await rufen("verlauf.rueckgaengig", { schritte: 1 })).ausgefuehrt, 1);
  assert.ok(!zustand.peek().szene.objekte.has(b));
  // Strg+Z des Nutzers: erlaubt (wie bisher)
  rueckgaengig();
  assert.equal(objekt(a).gesperrt, false, "sein Rückgängig nimmt die Sperre zurück");
});

await test("gesperrte Folgeebene wandert nicht mit ihrem Bezug – der Schritt am Bezug wird abgelehnt (Sperre auf dem nachgeführten Stand)", () => {
  const e = (z: number) => ({ ursprung: [0, 0, z], normale: [0, 0, 1], xRichtung: [1, 0, 0] });
  const basis = { id: "eb", name: "Bezugsebene", art: "ebene", platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, ebene: e(0) } as unknown as SzObjekt;
  const folge = { id: "ef", name: "Folgeebene", art: "ebene", platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: true, ebene: e(5), bezug: { art: "ebene", ziele: [{ objekt: "eb" }], versatz: 5 } } as unknown as SzObjekt;
  laden({ szene: { objekte: new Map([["eb", basis], ["ef", folge]]), gruppen: [], komponenten: [], variablen: [] }, auswahl: { objekte: [], teile: [] } });
  const z = zustand.peek();
  assert.throws(() => uebernehmen("Bezug hoch", { ...z, szene: mitObjekt(z.szene, { ...basis, ebene: e(10) } as SzObjekt) }), (x: unknown) => x instanceof GesperrtFehler && x.was === "bewegen" && x.namen.includes("Folgeebene"));
  assert.deepEqual((objekt("ef") as { ebene: { ursprung: number[] } }).ebene.ursprung, [0, 0, 5], "Folgeebene bleibt bei Z = 5");
  assert.deepEqual((objekt("eb") as { ebene: { ursprung: number[] } }).ebene.ursprung, [0, 0, 0], "nichts übernommen");
  // ungesperrt folgt sie wie bisher
  mitEntsperren(() => sperreUmschalten(["ef"], false));
  const z2 = zustand.peek();
  uebernehmen("Bezug hoch", { ...z2, szene: mitObjekt(z2.szene, { ...basis, ebene: e(10) } as SzObjekt) });
  assert.deepEqual((objekt("ef") as { ebene: { ursprung: number[] } }).ebene.ursprung, [0, 0, 15]);
});

// ── Komma in Funktionen ───────────────────────────────────────────────────────────────────────────────────
// Tour und Hilfe sagen „Maße tippen („40 20“) und Enter“ – in der Leiste galt bisher je Feld
// eine Zahl, „40 20“ im ersten Feld war ein Fehler. Mehrere Maße in einem Feld füllen jetzt dieses und die folgenden.
await test("zahlenVerteilen: „40 20“, „40x20“, „40;20“ in einem Feld füllen dieses und die folgenden – was bisher eine Zahl war, bleibt eine", () => {
  const ok = (texte: string[]) => {
    const v = zahlenVerteilen(texte);
    assert.ok(v.ok, `${JSON.stringify(texte)} abgelehnt`);
    return v.texte.map((t) => (t === "" ? null : zahlLesen(t)));
  };
  const nein = (texte: string[]) => {
    const v = zahlenVerteilen(texte);
    assert.ok(!v.ok, `${JSON.stringify(texte)} angenommen`);
    return v.feld;
  };
  // mehrere Maße in einem Feld
  for (const t of ["40 20", "40x20", "40 x 20", "40X20", "40;20", "40; 20", "40  20", " 40 20 ", "40mm 20mm", "40 mm 20 mm", "4cm 2cm"]) assert.deepEqual(ok([t, ""]), [40, 20], t);
  assert.deepEqual(ok(["40 20 10", "", ""]), [40, 20, 10]);
  assert.deepEqual(ok(["40 20", "", ""]), [40, 20, null], "das dritte Feld bleibt leer (Vorgabe des Feldes)");
  assert.deepEqual(ok(["40 20", "7", "5"]), [40, 20, 5], "die Reihe gilt – auch über ein schon gefülltes Feld");
  assert.deepEqual(ok(["12", "40 20", ""]), [12, 40, 20], "ab dem Feld, in dem getippt wurde");
  assert.deepEqual(ok(["40,5 20", ""]), [40.5, 20], "Dezimalkomma bleibt Dezimalkomma");
  assert.deepEqual(ok(["max(1; 5) 20", ""]), [5, 20], "Trenner nur außerhalb von Klammern");
  assert.deepEqual(ok(["2*3 20", ""]), [6, 20]);
  assert.deepEqual(ok(["-5 -3", ""]).length, 2);
  // was für sich schon eine Zahl oder Rechnung ist, bleibt ein Feld (wie bisher)
  for (const [t, soll] of [["40", 40], ["40 + 20", 60], ["40 -5", 35], ["40×20", 800], ["40 * 20", 800], ["max(1; 5)", 5], ["2 cm", 20]] as [string, number][]) assert.deepEqual(ok([t, "9"]), [soll, 9], t);
  assert.deepEqual(ok(["", ""]), [null, null]);
  // zu viele Maße für die übrigen Felder, oder gar keine Zahl: dieses Feld ist falsch
  assert.equal(nein(["40 20"]), 0, "ein Feld, zwei Maße");
  assert.equal(nein(["40 20 10", ""]), 0);
  assert.equal(nein(["12", "40 20"]), 1);
  assert.equal(nein(["abc", ""]), 0);
  assert.equal(nein(["40 x", ""]), 0);
  assert.equal(nein(["40 20 quatsch", "", ""]), 0);
  assert.equal(nein(["1", "2", "3 4"]), 2);
});

await test("zahlLesen: Dezimalkomma wie bisher, Funktionen wie in Rezepten – Komma trennt Argumente, mit „;“ ist es Dezimalkomma", () => {
  const fall: [string, number | null][] = [
    ["1,5", 1.5], ["40,5 + 2", 42.5], ["(1,5)", 1.5], ["2 cm", 20], ["150%", 1.5], ["-(-3)", 3],
    ["max(1,5)", 5], ["max(1,5; 2)", 2], ["max(1.5, 2)", 2], ["min(3; 4,5)", 3], ["max(1;2;3)", 3], ["sqrt(16) + 1", 5], ["2*max(1, 3)cm", 60],
    ["abc", null], ["1e3", null], ["max()", null], ["abs(-2,5)", null], ["foo(1)", null], ["constructor(1)", null], ["max(1", null],
  ];
  for (const [t, soll] of fall) assert.equal(zahlLesen(t), soll, t);
  assert.ok(Math.abs(zahlLesen("pi")! - Math.PI) < 1e-12);
  assert.equal(zahlLesen("round(2,345; 2)"), 2.35);
  assert.equal(zahlLesen("(".repeat(60) + "1" + ")".repeat(60)), null, "Tiefe begrenzt");
});

await test("kommaHinweis: max(1,5) = max(1; 5) – für 1,5 schreibe 1.5; nichts bei Leerzeichen, Semikolon oder ohne Funktion", () => {
  assert.equal(kommaHinweis("max(1,5)"), "max(1,5) = max(1; 5) – für 1,5 schreibe 1.5");
  assert.equal(kommaHinweis("2 * min(10,25, 4)"), "min(10,25, 4) = min(10; 25; 4) – für 10,25 schreibe 10.25");
  for (const t of ["1,5", "max(1, 5)", "max(1,5; 2)", "max(1.5,2)", "max(1,2.5)", "(1,5)", ""]) assert.equal(kommaHinweis(t), null, t);
});

// ── Im Slicer öffnen ─────────────────────────────────────────────────────────────────────────────────────
await test("Slicer-Einstellung: Standard OrcaSlicer, Kaputtes fällt zurück; Befehl „Im Slicer öffnen“ im Katalog (Datei, nicht per Fern)", () => {
  assert.equal(SLICER_STANDARD, "orca");
  assert.deepEqual(einstellungenLesen({}).slicer, { wahl: "orca" });
  assert.deepEqual(einstellungenLesen({ slicer: { wahl: "prusa" } }).slicer, { wahl: "prusa" });
  assert.deepEqual(einstellungenLesen({ slicer: { wahl: "drucker", pfad: "/bin/sh" } }).slicer, { wahl: "orca" }, "einen Pfad nimmt die Oberfläche nicht an");
  assert.deepEqual([...SLICER_WAHL], Object.keys(SLICER_NAME));
  const b = befehl("datei.imSlicer")!;
  assert.equal(b.kategorie, "datei");
  assert.ok(b.ausfuehren, "ausgeführt von werkzeuge/datei.ts");
  assert.equal(SKRIPTE["datei.imSlicer"]?.fern, false);
});

await test("electron/slicer.cjs: OrcaSlicer zuerst (PATH, dann Flatpak, dann AppImage), gewählter vor den übrigen, eigenes Programm, zuletzt das Standardprogramm", async () => {
  const s = createRequire(import.meta.url)("../electron/slicer.cjs");
  const nie = { befehlDa: () => null, appImageSuchen: () => null, flatpakDa: () => false };
  assert.equal(s.REIHE[0], "orca");
  assert.deepEqual(s.finden("orca", { ...nie, befehlDa: (b: string) => (b === "orca-slicer" ? "/usr/bin/orca-slicer" : null) }), { name: "OrcaSlicer", befehl: "/usr/bin/orca-slicer", args: [], wo: "/usr/bin/orca-slicer" });
  assert.equal(s.finden("orca", { ...nie, appImageSuchen: () => "/home/x/Applications/OrcaSlicer.AppImage" }).befehl, "/home/x/Applications/OrcaSlicer.AppImage");
  assert.deepEqual(s.finden("orca", { ...nie, flatpakDa: (id: string) => id === "io.github.softfever.OrcaSlicer" }).args, ["run", "io.github.softfever.OrcaSlicer"]);
  assert.equal(s.finden("orca", nie), null);
  // Flatpak schlägt ein loses AppImage (Programme aus beschreibbaren Ordnern nachrangig)
  assert.equal(s.finden("orca", { ...nie, appImageSuchen: () => "/home/x/Applications/OrcaSlicer.AppImage", flatpakDa: () => true }).befehl, "flatpak");
  // which/flatpak mit Zeitlimit (hängt flatpak, blockiert der Hauptprozess nicht ewig)
  assert.ok(s.ZEITLIMIT_MS > 0 && s.ZEITLIMIT_MS <= 5000);
  assert.equal(s.flatpakDa("gibt.es.nicht.Formwerk"), false);
  assert.equal(s.befehlDa("sh", "relativ:/usr/bin:/bin")?.endsWith("/sh"), true); // PATH ohne which, relative Teile übersprungen
  assert.equal(s.befehlDa("gibt-es-nicht-formwerk", "/usr/bin"), null);
  // AppImage-Suche in einem Heimordner: nur ~/Applications, ~/.local/bin, ~/.local/opt/*; die neueste ausführbare
  // gewinnt, nicht ausführbare zählen nicht, ~/Downloads nie
  const heim = fs.mkdtempSync(path.join(os.tmpdir(), "fw-slicer-"));
  try {
    fs.mkdirSync(path.join(heim, "Applications"));
    fs.mkdirSync(path.join(heim, "Downloads"));
    const alt = path.join(heim, "Downloads", "OrcaSlicer_Linux_V2.2.0.AppImage");
    const neu = path.join(heim, "Applications", "OrcaSlicer-2.3.0-x86_64.AppImage");
    const nicht = path.join(heim, "Applications", "OrcaSlicer-9.AppImage");
    fs.writeFileSync(alt, "");
    fs.writeFileSync(neu, "");
    fs.writeFileSync(nicht, "");
    fs.chmodSync(alt, 0o755);
    fs.chmodSync(neu, 0o755);
    fs.utimesSync(alt, new Date(2026, 0, 1), new Date(2026, 0, 1));
    assert.equal(s.appImageSuchen(/^orca[-_ ]?slicer.*\.appimage$/i, heim), neu);
    fs.utimesSync(alt, new Date(2030, 0, 1), new Date(2030, 0, 1)); // neuer, aber in Downloads → zählt nicht
    assert.equal(s.appImageSuchen(/^orca[-_ ]?slicer.*\.appimage$/i, heim), neu);
    fs.mkdirSync(path.join(heim, ".local", "opt", "Orca"), { recursive: true });
    const opt = path.join(heim, ".local", "opt", "Orca", "OrcaSlicer-2.4.AppImage");
    fs.writeFileSync(opt, "");
    fs.chmodSync(opt, 0o755);
    fs.utimesSync(opt, new Date(2031, 0, 1), new Date(2031, 0, 1));
    assert.equal(s.appImageSuchen(/^orca[-_ ]?slicer.*\.appimage$/i, heim), opt);
    assert.deepEqual(s.APPIMAGE_ORDNER(heim).map(([o]: [string]) => path.relative(heim, o)), ["Applications", ".local/bin", ".local/opt"]);
    assert.equal(s.appImageSuchen(/^prusa[-_ ]?slicer.*\.appimage$/i, heim), null);
    assert.equal(s.pfadGueltig(neu), true);
    assert.equal(s.pfadGueltig(nicht), false);
    assert.equal(s.pfadGueltig("relativ/OrcaSlicer"), false);
    // eigenes Programm: startet es mit der Datei (hier /bin/true); kaputter Pfad → nächster bzw. Standardprogramm
    const datei = path.join(heim, "teil.3mf");
    fs.writeFileSync(datei, "");
    if (fs.existsSync("/bin/true")) assert.equal(await s.slicerStarten(datei, { wahl: "eigen", pfad: "/bin/true" }), "true");
    const geoeffnet: string[] = [];
    assert.equal(await s.slicerStarten(datei, { wahl: "system", pfad: "" }, { oeffnen: async (d: string) => (geoeffnet.push(d), "") }), "Standardprogramm");
    assert.deepEqual(geoeffnet, [datei]);
    await assert.rejects(() => s.slicerStarten(datei, { wahl: "system" }, { oeffnen: async () => "keins" }), /Kein Slicer gefunden \(keins\)/);
    assert.deepEqual(s.slicerFinden("system", ""), { name: "Standardprogramm", wo: "Standardprogramm für .3mf" });
    assert.equal(s.slicerFinden("eigen", nicht), null);
  } finally {
    fs.rmSync(heim, { recursive: true, force: true });
  }
});

console.log(`\n${n} Schliff-Tests grün (Kern ${kernArt})`);
process.exit(0);
