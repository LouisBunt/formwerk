// Befehlsregister: Suche (deutsch/englisch/Umlaute/Abkürzung), Vorschläge aus der Auswahl, Tasten-Ids passen.
import assert from "node:assert/strict";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { kernSetzen, laden } from "../src/app/zustand.ts";
import { abbrechen, anforderungsTasten, naechsteAnforderung, starten, Zeitlimit } from "../src/befehle/rahmen.ts";
import { alleBefehle, ausfuehrungSetzen, type Befehl, befehl, befehlAnmelden, KATEGORIEN, type KontextLage, normal, suchen, suchWoerter, vorschlaege } from "../src/befehle/register.ts";
import { auswahlLage, kontextWerkzeuge, KONTEXT_MAX } from "../src/befehle/kontext.ts";
import { BAJONETT_KATALOG } from "../src/erzeuger/bajonett/befehl.ts";
import { VASE_KATALOG } from "../src/erzeuger/vase/befehl.ts";
import { NETZ_BEFEHLE } from "../src/netz/befehle.ts";
import { reliefEintrag } from "../src/relief/stand.ts";
import { ANORDNUNG_LISTE, ANORDNUNGEN, anordnung, INSELORTE, kategorienInhalt, layoutFach, RAHMENORTE, REITER, reiterGemerkt, reiterInhalt } from "../src/app/ui/leisten.ts";
import { konflikte, nachschlagen, STANDARD } from "../src/befehle/tasten.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { bohrungAnmelden } from "../src/werkzeuge/bohrung.ts";
import { exportAnmelden } from "../src/werkzeuge/export.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { kollisionAnmelden } from "../src/werkzeuge/kollision.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";

katalogAnmelden();
let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));
const erster = (q: string, zuletzt?: string[]) => suchen(q, undefined, zuletzt)[0]?.id;

test("Normalisieren: Umlaute, ß, Satzzeichen", () => {
  assert.equal(normal("Größe/Löschen!"), "groesse loeschen");
  assert.equal(normal("  Druck-Check "), "druck check");
});
test("Suche findet deutsch, englisch, mit/ohne Umlaut, Abkürzung", () => {
  assert.equal(erster("hoch"), "koerper.hochziehen");
  assert.equal(erster("extrude"), "koerper.hochziehen");
  assert.equal(erster("fillet"), "bearbeiten.rundung");
  assert.equal(erster("lösch"), "bearbeiten.loeschen");
  assert.equal(erster("losch"), "bearbeiten.loeschen");
  assert.equal(erster("loesch"), "bearbeiten.loeschen");
  assert.equal(erster("hzi"), "koerper.hochziehen");
  assert.equal(erster("rechteck"), "kurven.rechteck");
  assert.equal(erster("box"), "koerper.quader");
  assert.deepEqual(suchen("xyzqq"), []);
  assert.equal(suchen("").length, alleBefehle().length);
});
test("Suche findet die Bohrung über Loch-, Schrauben- und Normbegriffe", () => {
  for (const q of ["bohrung", "bohr", "hole", "loch", "m3", "M8", "senkung", "senkkopf", "countersink", "schraube", "screw", "mutter", "einsatz", "heat insert", "gewinde", "kernloch"])
    assert.equal(erster(q), "koerper.bohrung", `„${q}“`);
  assert.equal(erster("lösch"), "bearbeiten.loeschen", "„loch“ als Suchbegriff darf Löschen nicht verdrängen");
});
test("Fertige Befehle und zuletzt benutzte stehen vorne", () => {
  ausfuehrungSetzen("bearbeiten.fase", async () => {});
  // Gleiche Punktzahl (beides Suchbegriffe mit „abschr…“/„schräg“), fertig gewinnt: Fase vor Ausformschräge (kommt bald)
  assert.equal(suchen("abschr")[0].id, "bearbeiten.fase", "„abschrägen“ (fertig) zuerst");
  assert.equal(suchen("ab")[0].id, "koerper.abziehen", "Name „Abziehen“ schlägt Suchbegriff „abschrägen“");
  assert.equal(erster("e", ["koerper.kugel"]), erster("e", ["koerper.kugel"])); // stabil
});
test("Auswahl schlägt Werkzeug vor (nur fertige)", () => {
  ausfuehrungSetzen("bearbeiten.rundung", async () => {});
  const v = vorschlaege(["kante"]).map((b) => b.id);
  assert.deepEqual(v.sort(), ["bearbeiten.fase", "bearbeiten.rundung"]);
  assert.deepEqual(vorschlaege([]), []);
});
test("Taste L startet die Bohrung (ohne laufenden Befehl), im Befehl ist l frei", () => {
  assert.deepEqual(STANDARD.filter((t) => t.befehl === "koerper.bohrung").map((t) => `${t.ebene}:${t.taste}`), ["ansicht:l"]);
  assert.equal(nachschlagen(STANDARD, "l", false), "koerper.bohrung");
  assert.equal(nachschlagen(STANDARD, "l", true), null);
  assert.deepEqual(konflikte(STANDARD), []);
});
test("Jede Taste zeigt auf einen Befehl oder eine Rahmen-Aktion", () => {
  const rahmen = /^(befehl|auswahl|befehle|ansicht|app|hilfe)\./; // Aktionen des Rahmens, keine Katalog-Befehle
  for (const t of STANDARD) assert.ok(befehl(t.befehl) || rahmen.test(t.befehl), `Taste ${t.taste} → unbekannter Befehl ${t.befehl}`);
});
test("Options-Tasten im Befehl: Befehlsebene und Globales reserviert, Boolean V/A/S frei", () => {
  // Die Tastatur prüft Optionen vor der Belegung – eine Option auf Enter oder Strg+z würde sie verdecken
  for (const t of STANDARD.filter((x) => x.ebene !== "ansicht"))
    assert.throws(() => anforderungsTasten({ wahl: [{ wert: "w", name: "W", taste: t.taste }] }), /reserviert/, `${t.taste} (${t.befehl})`);
  const boolean = ["v", "a", "s"].map((taste) => ({ wert: taste, name: taste, taste }));
  assert.equal(anforderungsTasten({ wahl: boolean, felder: [] }).size, 3);
  // Ansicht-Tasten (g, e, b …) sind während eines Befehls frei – dort liegen die Gruppen der Bohrung
  assert.equal(anforderungsTasten({ gruppen: [{ id: "groesse", name: "Größe", taste: "g", optionen: [{ wert: "M3", name: "M3", an: true }] }] }).size, 2);
});

// ── F13 A2: Bausteine und Werkzeuge als Daten, Kontextleiste, Layout-Varianten ─────────────────────────────
for (const b of NETZ_BEFEHLE) if (!befehl(b.id)) befehlAnmelden(b);
test("Jeder Befehl hat typ und kategorie (passend zueinander), Ids eindeutig, keine Gruppe „druck“", () => {
  const alle = alleBefehle(true);
  assert.ok(alle.length > 50, `nur ${alle.length} Befehle`);
  for (const b of alle) {
    assert.ok(b.typ === "baustein" || b.typ === "werkzeug", `${b.id}: typ`);
    const k = KATEGORIEN.find((x) => x.id === b.kategorie);
    assert.ok(k, `${b.id}: kategorie ${b.kategorie}`);
    assert.equal(k.typ, b.typ, `${b.id}: ${b.kategorie} ist ${k.typ}`);
    assert.notEqual(b.gruppe as string, "druck", `${b.id}: Gruppe „druck“`);
  }
  assert.equal(new Set(alle.map((b) => b.id)).size, alle.length);
  assert.ok(!KATEGORIEN.some((k) => (k.id as string) === "druck"));
  // Ohne typ/kategorie (oder unpassend) nimmt das Register keinen Befehl an
  const ohne = { id: "test.ohne", name: "x", suchbegriffe: [], gruppe: "bearbeiten", symbol: "·", beschreibung: "" } as unknown as Befehl;
  assert.throws(() => befehlAnmelden(ohne), /typ und kategorie fehlen/);
  assert.throws(() => befehlAnmelden({ ...ohne, typ: "baustein", kategorie: "anordnen" }), /passt nicht/);
  assert.equal(befehl("test.ohne"), undefined);
});
test("Bausteine sind genau Grundkörper und Vorlagen", () => {
  const ids = (k: string) => alleBefehle(true).filter((b) => b.typ === "baustein" && b.kategorie === k).map((b) => b.id).sort();
  assert.deepEqual(ids("grundkoerper"), ["koerper.kugel", "koerper.quader", "koerper.zylinder"]);
  assert.deepEqual(ids("vorlagen"), [BAJONETT_KATALOG.id, "bauteile.drehknopf", "druck.eurorack", "erzeuger.gehaeuse", "erzeuger.text", "gridfinity.behaelter", "gridfinity.grundplatte", reliefEintrag().id, "erzeuger.stempel", VASE_KATALOG.id].sort());
  assert.deepEqual([...new Set(alleBefehle(true).filter((b) => b.typ === "baustein").map((b) => b.kategorie))].sort(), ["grundkoerper", "vorlagen"]);
});
test("kontextWerkzeuge: die 8 Auswahl-Lagen (alle Werkzeuge gebaut gedacht), höchstens 9, Netz nie „Wand ziehen“", () => {
  const gebaut = alleBefehle().map((b) => ({ ...b, ausfuehren: b.ausfuehren ?? (async () => {}) }) as Befehl);
  const liste = (lage: KontextLage, erzeuger = false) => kontextWerkzeuge({ lage, erzeuger }, gebaut).map((b) => b.id);
  assert.deepEqual(liste("leer"), ["kurven.rechteck", "kurven.kreis", "kurven.polylinie", "kurven.bogen", "ebene.versetzt", "messen.abstand"]); // F11 B4: Bogen
  assert.deepEqual(liste("koerper"), ["transform.verschieben", "transform.drehen", "transform.skalieren", "transform.spiegeln", "transform.muster", "koerper.bohrung", "bearbeiten.schale", "bearbeiten.ausschnitt", "transform.aufBett"]);
  assert.deepEqual(liste("koerper", true), ["erzeuger.bearbeiten", "transform.verschieben", "transform.drehen", "transform.skalieren", "transform.spiegeln", "transform.muster", "koerper.bohrung", "bearbeiten.schale", "bearbeiten.ausschnitt", "transform.aufBett"]);
  assert.deepEqual(liste("mehrere"), ["koerper.vereinen", "koerper.abziehen", "koerper.schneiden", "transform.verschieben", "transform.drehen", "transform.spiegeln", "transform.muster", "transform.aufBett", "messen.kollisionen"]);
  assert.deepEqual(liste("eben"), ["bearbeiten.versatz", "koerper.hochziehen", "koerper.bohrung", "bearbeiten.schale", "ebene.versetzt", "erzeuger.text", "druck.magnet", "messen.mass"]);
  assert.deepEqual(liste("rund"), ["bearbeiten.versatz", "messen.mass", "messen.abstand"]); // F11 B6/B3: Push/Pull und Körpermaß auch rund
  assert.deepEqual(liste("kante"), ["bearbeiten.rundung", "bearbeiten.fase", "ebene.winkel", "messen.mass", "druck.scharnier"]);
  assert.deepEqual(liste("kurve"), ["koerper.hochziehen", "transform.verschieben", "transform.drehen", "kurven.bogen", "kurven.trimmen", "koerper.bohrung", "koerper.inlay"]); // F11 B4/B5
  assert.deepEqual(liste("netz"), ["transform.verschieben", "transform.drehen", "transform.skalieren", "transform.spiegeln", "koerper.bohrung", "netz.reparieren", "netz.schneiden", "netz.boolean", "netz.umwandeln"]);
  for (const lage of ["leer", "koerper", "mehrere", "eben", "rund", "kante", "kurve", "netz"] as const) assert.ok(liste(lage).length <= KONTEXT_MAX);
  assert.ok(!liste("netz").includes("bearbeiten.versatz"));
  // Nicht gebaut → nie in der Leiste (nur in der Suche)
  const ohne = gebaut.map((b) => (b.id === "transform.spiegeln" ? { ...b, ausfuehren: undefined } : b));
  assert.ok(!kontextWerkzeuge({ lage: "koerper", erzeuger: false }, ohne).some((b) => b.id === "transform.spiegeln"));
});
test("F14 Alltagsnamen: jedes Werkzeug mit Kontext hat einen; die Beispiele aus dem Design stehen", () => {
  for (const b of alleBefehle().filter((x) => x.kontext)) assert.ok(b.alltag && b.alltag.length >= 6, `${b.id}: alltag fehlt`);
  const a = (id: string) => befehl(id)?.alltag;
  assert.equal(a("bearbeiten.rundung"), "Kanten weicher machen");
  assert.equal(a("bearbeiten.fase"), "Kanten anschrägen");
  assert.equal(a("koerper.bohrung"), "Loch für eine Schraube");
  assert.equal(a("koerper.vereinen"), "Teile verbinden");
  assert.equal(a("koerper.abziehen"), "Ein Teil vom anderen abziehen");
  assert.equal(a("netz.schneiden"), "Teil zerschneiden");
  assert.equal(a("transform.aufBett"), "Flach auf den Boden legen");
  assert.equal(a("messen.abstand"), "Etwas nachmessen");
  assert.equal(a("bearbeiten.versatz"), "Wand verschieben");
  assert.equal(a("bearbeiten.schale"), "Aushöhlen");
  assert.equal(a("transform.muster"), "Vervielfältigen");
  assert.equal(a("transform.skalieren"), "Größer oder kleiner machen");
  assert.equal(a("druck.magnet"), "Platz für Magnete");
  assert.equal(a("druck.scharnier"), "Gelenk anbringen");
  assert.equal(a("ebene.versetzt"), "Hilfsebene anlegen");
  assert.equal(a("bearbeiten.ausschnitt"), "Stelle als eigenes Teil herauslösen");
  // ein eigener Alltagsname gewinnt gegen die Tabelle; ohne beides bleibt das Feld leer (Anzeige nimmt dann den Namen)
  assert.equal(befehl("koerper.quader")?.alltag, undefined);
});
test("F14 Wortsuche: ganze Sätze („Loch für M3-Schraube“), Füllwörter zählen nicht, Alltagsname ist Suchbegriff", () => {
  assert.equal(erster("Loch für M3-Schraube"), "koerper.bohrung");
  assert.equal(erster("Kanten weicher machen"), "bearbeiten.rundung");
  assert.equal(erster("kanten anschrägen"), "bearbeiten.fase");
  assert.equal(erster("Ich möchte ein Loch für eine Schraube machen"), "koerper.bohrung");
  assert.equal(erster("flach auf den boden legen"), "transform.aufBett");
  assert.equal(erster("etwas nachmessen"), "messen.abstand");
  assert.equal(erster("platz für magnete"), "druck.magnet");
  assert.equal(erster("teile verbinden"), "koerper.vereinen");
  assert.equal(erster("ein teil vom anderen abziehen"), "koerper.abziehen");
  assert.equal(erster("größer oder kleiner machen"), "transform.skalieren");
  // Einzelne Wörter verhalten sich wie vorher
  assert.equal(erster("hoch"), "koerper.hochziehen");
  assert.equal(erster("rundung"), "bearbeiten.rundung");
  assert.deepEqual(suchWoerter("Loch für M3-Schraube"), ["loch", "m3", "schraube"]);
  assert.deepEqual(suchWoerter("Kanten weicher machen"), ["kanten", "weicher"]);
  assert.deepEqual(suchWoerter("rundung"), [], "ohne Leerzeichen keine Wortsuche");
  assert.deepEqual(suchen("für mit der die das"), [], "nur Füllwörter finden nichts");
});
test("auswahlLage: Teile vor Objekten, Kanten vor Flächen, eben/rund aus der Info, Körper vor Netz vor Kurve", () => {
  const k = (id: string, extra = {}): SzObjekt => ({ id, name: id, art: "koerper", handle: 1, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...extra }) as SzObjekt;
  const kurve = { id: "c", name: "c", art: "kurve", handle: 2, platzierung: EINS, sichtbar: true, gesperrt: false } as SzObjekt;
  const netz = { id: "n", name: "n", art: "netz", platzierung: EINS, sichtbar: true, gesperrt: false } as unknown as SzObjekt;
  let s = leereSzene();
  for (const o of [k("a"), k("b", { erzeuger: { art: "quader", version: 1, parameter: {} } }), kurve, netz]) s = mitObjekt(s, o);
  const lage = (objekte: string[], teile: { objekt: string; art: "flaeche" | "kante"; tag: number }[] = [], art = () => "eben" as const) => auswahlLage({ szene: s, auswahl: { objekte, teile } }, art);
  assert.equal(lage([]).lage, "leer");
  assert.deepEqual([lage(["a"]).lage, lage(["a"]).erzeuger], ["koerper", false]);
  assert.deepEqual([lage(["b"]).lage, lage(["b"]).erzeuger], ["koerper", true]);
  assert.equal(lage(["a", "b"]).lage, "mehrere");
  assert.equal(lage(["n"]).lage, "netz");
  assert.equal(lage(["c"]).lage, "kurve");
  assert.equal(lage(["region:1"]).lage, "kurve");
  assert.equal(lage([], [{ objekt: "a", art: "flaeche", tag: 3 }]).lage, "eben");
  assert.equal(auswahlLage({ szene: s, auswahl: { objekte: [], teile: [{ objekt: "a", art: "flaeche", tag: 3 }] } }, () => "rund").lage, "rund");
  assert.equal(lage([], [{ objekt: "a", art: "flaeche", tag: 3 }, { objekt: "a", art: "kante", tag: 4 }]).lage, "kante");
});
test("Anordnungen (F14): Klassisch zeigt alle Kategorien links; jede Anordnung hat Raster-Orte und Elemente; Standard Werkstatt", () => {
  const klassisch = kategorienInhalt(alleBefehle()).map((k) => k.kategorie);
  for (const k of ["grundkoerper", "vorlagen", "zeichnen", "konstruktion", "formen", "kanten", "kombinieren", "anordnen", "messen"]) assert.ok(klassisch.includes(k as never), k);
  assert.ok(!klassisch.includes("datei" as never) && !klassisch.includes("ansicht" as never));
  assert.deepEqual(ANORDNUNG_LISTE.map((a) => a.id), ["werkstatt", "werkbank", "gefuehrt", "klassisch"]);
  for (const a of ANORDNUNG_LISTE) {
    assert.equal(ANORDNUNGEN[a.id], a);
    // jedes Element steht höchstens einmal; Orte sind bekannte Orte; das Raster nennt jeden Rahmenort mit Elementen
    const els = Object.values(a.orte).flat();
    assert.equal(new Set(els).size, els.length, `${a.id}: Element doppelt`);
    for (const ort of Object.keys(a.orte)) assert.ok([...RAHMENORTE, ...INSELORTE].includes(ort as never), `${a.id}: Ort ${ort}`);
    if (a.raster) {
      const flaechen = new Set(a.raster.flaechen.flatMap((z) => z.split(" ")));
      assert.ok(flaechen.has("ansicht"), `${a.id}: Ansicht im Raster`);
      for (const ort of RAHMENORTE) assert.equal(flaechen.has(ort), !!a.orte[ort], `${a.id}: ${ort} im Raster ⇔ belegt`);
    }
  }
  const e = (layout: unknown) => ({ oberflaeche: { layout } }) as Parameters<typeof anordnung>[0];
  assert.equal(anordnung(e(undefined)), "werkstatt", "Standard");
  assert.equal(anordnung(e({ v: 1, daten: { variante: "getrennt" } })), "werkstatt", "v1 getrennt war nur der Standard");
  assert.equal(anordnung(e({ v: 1, daten: { variante: "klassisch" } })), "klassisch");
  assert.equal(anordnung(e({ v: 1, daten: { variante: "louis-dunkel" } })), "werkstatt");
  assert.equal(anordnung(e({ v: 2, daten: { anordnung: "gefuehrt" } })), "gefuehrt");
  assert.equal(anordnung(e({ v: 2, daten: { anordnung: "gibt-es-nicht" } })), "werkstatt");
  assert.equal(anordnung(e({ v: 3, daten: { anordnung: "klassisch" } })), "klassisch", "v3 (1.0, mit Panels)");
  assert.equal(anordnung(e({ v: 99, daten: { anordnung: "klassisch" } })), "werkstatt", "fremde Version");
  assert.equal(anordnung(e(layoutFach("werkbank", "anordnen"))), "werkbank");
  assert.equal(reiterGemerkt(e(layoutFach("werkstatt", "messen"))), "messen");
  assert.equal(reiterGemerkt(e({ v: 2, daten: { anordnung: "werkstatt", reiter: "druck" } })), "modellieren", "unbekannter Reiter");
  assert.equal(reiterGemerkt(e({ v: 1, daten: { variante: "klassisch" } })), "modellieren");
});
test("Reiter (F14): jedes Werkzeug und jeder Baustein der Leisten steht in genau einem Abschnitt; Druck und Toleranzen gibt es nicht", () => {
  assert.deepEqual(REITER.map((r) => r.id), ["modellieren", "bearbeiten", "anordnen", "messen", "erzeuger"]);
  const alle = alleBefehle();
  const inLeiste = alle.filter((b) => !b.nichtInLeiste && !["datei", "bearbeiten", "ansicht"].includes(b.kategorie));
  const ids = new Set([...inLeiste.map((b) => b.id), ...REITER.flatMap((r) => r.abschnitte.flatMap((a) => a.ids ?? []))]);
  const vorkommen = new Map<string, string[]>();
  for (const r of REITER) for (const a of reiterInhalt(r, alle)) for (const b of a.befehle) vorkommen.set(b.id, [...(vorkommen.get(b.id) ?? []), `${r.id}/${a.name}`]);
  for (const id of ids) assert.equal(vorkommen.get(id)?.length, 1, `${id}: ${JSON.stringify(vorkommen.get(id))}`);
  for (const id of vorkommen.keys()) assert.ok(ids.has(id), `${id} gehört in keinen Reiter`);
  for (const r of REITER) for (const a of r.abschnitte) for (const id of a.ids ?? []) assert.ok(befehl(id), `Reiter ${r.id}: ${id} gibt es nicht`);
  // Beispiele aus dem Entwurf
  const name = (r: string, a: string) => reiterInhalt(REITER.find((x) => x.id === r)!, alle).find((x) => x.name === a)!.befehle.map((b) => b.name);
  assert.deepEqual(name("bearbeiten", "Kanten & Flächen"), ["Rundung", "Fase", "Wand ziehen"]);
  assert.ok(name("modellieren", "Formen").includes("Hochziehen") && !name("modellieren", "Formen").includes("Wand ziehen"));
  assert.deepEqual(name("bearbeiten", "Körper"), ["Duplizieren", "Löschen"]);
  assert.ok(reiterInhalt(REITER[1], alle).some((a) => a.auswahl && a.name === "Auswahl"), "Modus-Chips im Reiter Bearbeiten");
});

// ── Options-Tasten der echten Befehle (am Ende: das Anmelden der Werkzeuge ändert Suche und Vorschläge oben) ──
// Jeder Befehl läuft mit einem Schein-Kern (lehnt alles ab) und zwei gewählten Körpern bis zu seiner ersten
// Frage; deren Tasten müssen sich so belegen lassen, wie es die Tastatur über anforderungsTasten tut. Wer vorher
// den Kern braucht, endet mit Fehler und fällt hier heraus. Neue Werkzeug-Module hier mit anmelden.
// BEKANNT: Konflikte außerhalb des Rahmens, die noch offen sind (Text des erwarteten Fehlers).
const BEKANNT: Record<string, RegExp> = {}; // (Export STL/STEP „s“ doppelt: behoben, STEP hat jetzt „p“)
grundwerkzeugeAnmelden();
bohrungAnmelden();
exportAnmelden();
(await import("../src/werkzeuge/huellkoerper.ts")).huellkoerperAnmelden();
kollisionAnmelden();
kernSetzen({ anfrage: () => Promise.reject(Object.assign(new Error("Schein-Kern"), { code: "schein" })) } as KernV2);
const koerper = (id: string, handle: number): SzObjekt => ({ id, name: id, art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] });
const szene = mitObjekt(mitObjekt(leereSzene(), koerper("ziel", 1)), koerper("werkzeug", 2));
const geprueft: string[] = [];
for (const b of alleBefehle().filter((x) => x.ausfuehren)) {
  laden({ szene, auswahl: { objekte: ["ziel", "werkzeug"], teile: [] } }); // jeder Befehl auf demselben Stand
  const lauf = starten(b.id);
  const f = await naechsteAnforderung(undefined, 200).catch((e) => (e instanceof Zeitlimit ? null : Promise.reject(e)));
  abbrechen();
  await lauf;
  if (!f?.wahl?.length && !f?.gruppen?.length) continue;
  geprueft.push(b.id);
  const bekannt = BEKANNT[b.id];
  if (!bekannt) assert.doesNotThrow(() => anforderungsTasten(f), `${b.id}: Options-Tasten`);
  else
    try {
      anforderungsTasten(f);
      console.log(`  Hinweis: ${b.id} hat keinen Tasten-Konflikt mehr – Eintrag in BEKANNT streichen`);
    } catch (e) {
      assert.match((e as Error).message, bekannt, `${b.id}: anderer Konflikt als der bekannte`);
    }
}
// Boolean (V/A/S), Export (3/S/S) und Bohrung (Gruppen) zeigen Optionen – fehlt einer, prüft der Test nichts mehr
for (const id of ["koerper.boolean", "datei.exportieren", "koerper.bohrung", "messen.kollisionen"]) assert.ok(geprueft.includes(id), `${id} nicht bis zur Frage gekommen (geprüft: ${geprueft.join(", ")})`);
// Bohrung: jede Gruppen-Kombination (alle Typen, Gewindeart, Mutter mit, Tiefe) belegt ihre Tasten ohne Konflikt –
// die Gruppen kommen und gehen mit dem Typ. Ohne Kern: Optionen wählen braucht keinen.
{
  laden({ szene, auswahl: { objekte: [], teile: [] } });
  const lauf = starten("koerper.bohrung");
  let f = await naechsteAnforderung(undefined, 500);
  const antwort = async (gruppe: string, wert: string) => {
    f!.beantworten({ art: "wahl", gruppe, wert });
    f = await naechsteAnforderung(f, 500);
    assert.ok(f, `Bohrung nach ${gruppe}=${wert} beendet`);
    assert.equal(f.abgelehnt, undefined, `${gruppe}=${wert}: ${f.abgelehnt?.grund}`);
    assert.doesNotThrow(() => anforderungsTasten(f!), `Bohrung ${gruppe}=${wert}: Options-Tasten`);
    return f;
  };
  const typen = ["durchgang", "zylinderkopf", "linsenkopf", "senkkopf", "mutter", "einschmelz", "gewinde"];
  const gruppenJe: Record<string, string[]> = {};
  for (const t of typen) gruppenJe[t] = (await antwort("typ", t)).gruppen!.map((g) => g.id);
  await antwort("gewindeArt", "eindrehen");
  await antwort("typ", "senkkopf");
  await antwort("mutter", "mit");
  await antwort("mutterform", "flach");
  const tiefe = await antwort("ende", "tiefe");
  assert.equal(tiefe.felder[0].wert !== undefined, true, "Tiefe ohne Vorschlag");
  assert.ok(tiefe.gruppen!.find((g) => g.id === "mutter")!.optionen.find((o) => o.wert === "mit")!.gesperrt, "Mutter „mit“ bei Sackloch nicht gesperrt");
  assert.deepEqual(gruppenJe.durchgang, ["groesse", "typ", "passung", "ende", "tropfen"]);
  assert.deepEqual(gruppenJe.gewinde, ["groesse", "typ", "gewindeArt", "ende"]);
  assert.deepEqual(gruppenJe.zylinderkopf, ["groesse", "typ", "passung", "ende", "seite", "mutter", "tropfen", "opferschicht"]);
  assert.deepEqual(gruppenJe.mutter, ["groesse", "typ", "passung", "ende", "seite", "mutterform", "tropfen", "opferschicht"]);
  abbrechen();
  assert.equal((await lauf).status, "abgebrochen");
}
n++;
console.log(`✓ Options-Tasten der echten Befehle ohne Konflikt (${geprueft.join(", ")}; bekannt offen: ${Object.keys(BEKANNT).join(", ") || "–"})`);
console.log(`\nAlle ${n} Befehls-Tests bestanden.`);
