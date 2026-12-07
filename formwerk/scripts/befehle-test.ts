// Befehlsregister: Suche (deutsch/englisch/Umlaute/Abkürzung), Vorschläge aus der Auswahl, Tasten-Ids passen.
import assert from "node:assert/strict";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { kernSetzen, laden } from "../src/app/zustand.ts";
import { abbrechen, anforderungsTasten, naechsteAnforderung, starten, Zeitlimit } from "../src/befehle/rahmen.ts";
import { alleBefehle, ausfuehrungSetzen, type Befehl, befehl, befehlAnmelden, beschreibungIn, ersatzwoerter, KATEGORIEN, type KontextLage, normal, suchen, suchWoerter, vorschlaege } from "../src/befehle/register.ts";
import { ALLTAG_BESCHREIBUNG } from "../src/befehle/alltag.ts";
import { fachwoerterIn } from "../src/befehle/woerter.ts";
import { auswahlLage, kontextmenueWerkzeuge, kontextWerkzeuge, KONTEXT_MAX, KONTEXTMENUE_MAX, passendeWerkzeuge } from "../src/befehle/kontext.ts";
import { regionen } from "../src/app/regionen.ts";
import { schrittFuer, uebungsSchritte } from "../src/app/hilfe/uebung.ts";
import { BAJONETT_KATALOG } from "../src/erzeuger/bajonett/befehl.ts";
import { NETZ_BEFEHLE } from "../src/netz/befehle.ts";
import { mitgelieferteAnmelden } from "../src/plugins/mitgeliefert.ts";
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
import { zellenPluginLaden } from "./zellen-plugin.ts";

katalogAnmelden();
mitgelieferteAnmelden(); // die Erzeuger-Plugins melden ihre Befehle und Tasten selbst an
await zellenPluginLaden("vase"); // … die Vase als Zell-Plugin (plugins/vase)
await zellenPluginLaden("gridfinity"); // … und Gridfinity (plugins/gridfinity)
await zellenPluginLaden("drehknopf"); // … und der Drehknopf (plugins/drehknopf)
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
  for (const q of ["bohrung", "bohr", "hole", "m3", "M8", "senkung", "senkkopf", "countersink", "schraube", "screw", "mutter", "einsatz", "heat insert", "gewinde", "kernloch"])
    assert.equal(erster(q), "koerper.bohrung", `„${q}“`);
  assert.equal(erster("lösch"), "bearbeiten.loeschen", "„loch“ als Suchbegriff darf Löschen nicht verdrängen");
  // „Loch“ ist der Name des einfachen runden Lochs: es steht vorn, die Bohrung gleich dahinter
  for (const q of ["loch", "rundes loch", "durchbohren"]) assert.equal(erster(q), "koerper.loch", `„${q}“`);
  assert.ok(suchen("loch").slice(0, 3).some((b) => b.id === "koerper.bohrung"), "die Bohrung bleibt unter „loch“ vorn");
});
test("Suche kennt deutsche Ersatzwörter (vereinigen, verbinden, subtrahieren, bohren, Loch …)", () => {
  // vorher: „vereinigen“ → 0 Treffer (der Befehl heißt Vereinen)
  for (const q of ["vereinigen", "vereinig", "zusammenfügen", "teile vereinigen", "verschmelzen"]) assert.equal(erster(q), "koerper.vereinen", `„${q}“`);
  // „verbinden“ ist auch das Alltagswort des Boolean-Befehls – der darf davor stehen, Vereinen gleich dahinter
  for (const q of ["verbinden", "union"]) assert.ok(suchen(q).slice(0, 2).some((b) => b.id === "koerper.vereinen"), `„${q}“ → Vereinen unter den ersten zwei`);
  assert.ok(suchen("körper vereinigen").slice(0, 3).some((b) => b.id === "koerper.vereinen"), "„körper vereinigen“: Vereinen unter den ersten drei");
  for (const q of ["subtrahieren", "abziehen", "abzug", "wegnehmen", "differenz"]) assert.equal(erster(q), "koerper.abziehen", `„${q}“`);
  for (const q of ["bohren", "bohrloch", "loch", "löcher", "durchgangsloch"]) {
    const ids = suchen(q).slice(0, 3).map((b) => b.id);
    assert.ok(ids.includes("koerper.bohrung") && ids.includes("koerper.loch"), `„${q}“ → Bohrung und Loch vorn: ${ids}`);
  }
  assert.ok(suchen("abrunden").slice(0, 3).some((b) => b.id === "bearbeiten.rundung"), "„abrunden“ → bearbeiten.rundung unter den ersten drei");
  assert.ok(suchen("anfasen").slice(0, 3).some((b) => b.id === "bearbeiten.fase"), "„anfasen“ → bearbeiten.fase unter den ersten drei");
  assert.ok(suchen("aushöhlen").slice(0, 3).some((b) => b.id === "bearbeiten.schale"), "„aushöhlen“ → bearbeiten.schale unter den ersten drei");
  assert.ok(suchen("rotieren").slice(0, 3).some((b) => b.id === "transform.drehen"), "„rotieren“ → transform.drehen unter den ersten drei");
  assert.ok(suchen("vervielfältigen").slice(0, 3).some((b) => b.id === "transform.muster"), "„vervielfältigen“ → transform.muster unter den ersten drei");
  assert.deepEqual(ersatzwoerter("hoch"), [], "kein Ersatz für Wörter ohne Eintrag");
  assert.deepEqual(ersatzwoerter("körper vereinigen"), [], "Sätze werden Wort für Wort gewertet");
  // direkte Treffer gehen vor Ersatzwörtern: der Name zählt voll
  assert.equal(erster("vereinen"), "koerper.vereinen");
  assert.equal(erster("rundung"), "bearbeiten.rundung");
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
  assert.deepEqual(v.sort(), ["bearbeiten.fase", "bearbeiten.rundung", "druck.scharnier"]); // das Scharnier bringt seine Ausführung als Plugin mit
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

// ── Bausteine und Werkzeuge als Daten, Kontextleiste, Layout-Varianten ─────────────────────────────────────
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
  assert.deepEqual(ids("vorlagen"), [BAJONETT_KATALOG.id, "bauteile.drehknopf", "druck.eurorack", "erzeuger.gehaeuse", "erzeuger.text", "gridfinity.behaelter", "gridfinity.grundplatte", reliefEintrag().id, "erzeuger.stempel", "erzeuger.vase"].sort());
  assert.deepEqual([...new Set(alleBefehle(true).filter((b) => b.typ === "baustein").map((b) => b.kategorie))].sort(), ["grundkoerper", "vorlagen"]);
});
test("kontextWerkzeuge: die 8 Auswahl-Lagen (alle Werkzeuge gebaut gedacht, eine Fläche gezeichnet), höchstens 9, Netz nie „Wand ziehen“", () => {
  const gebaut = alleBefehle().map((b) => ({ ...b, ausfuehren: b.ausfuehren ?? (async () => {}) }) as Befehl);
  const liste = (lage: KontextLage, erzeuger = false) => kontextWerkzeuge({ lage, erzeuger, geschlossen: true }, gebaut, "gefuehrt").map((b) => b.id);
  assert.deepEqual(liste("leer"), ["kurven.rechteck", "kurven.kreis", "kurven.polylinie", "kurven.bogen", "ebene.versetzt", "messen.abstand"]); // mit Bogen
  assert.deepEqual(liste("koerper"), ["transform.verschieben", "transform.drehen", "transform.skalieren", "transform.spiegeln", "transform.muster", "koerper.loch", "koerper.bohrung", "bearbeiten.schale", "bearbeiten.ausschnitt"]); // das Loch verdrängt „Auf den Boden“
  assert.deepEqual(liste("koerper", true), ["erzeuger.bearbeiten", "transform.verschieben", "transform.drehen", "transform.skalieren", "transform.spiegeln", "transform.muster", "koerper.loch", "koerper.bohrung", "bearbeiten.schale", "bearbeiten.ausschnitt"]);
  assert.deepEqual(liste("mehrere"), ["koerper.vereinen", "koerper.abziehen", "koerper.schneiden", "transform.verschieben", "transform.drehen", "transform.spiegeln", "transform.muster", "transform.aufBett", "messen.kollisionen"]);
  assert.deepEqual(liste("eben"), ["bearbeiten.versatz", "koerper.hochziehen", "koerper.loch", "koerper.bohrung", "bearbeiten.schale", "ebene.versetzt", "erzeuger.text", "druck.magnet", "messen.mass"]);
  assert.deepEqual(liste("rund"), ["bearbeiten.versatz", "messen.mass", "messen.abstand"]); // Push/Pull und Körpermaß auch rund
  assert.deepEqual(liste("kante"), ["bearbeiten.rundung", "bearbeiten.fase", "ebene.winkel", "messen.mass", "druck.scharnier"]);
  assert.deepEqual(liste("kurve"), ["koerper.hochziehen", "transform.verschieben", "transform.drehen", "kurven.bogen", "kurven.trimmen", "koerper.bohrung", "koerper.inlay"]); // mit Bogen und Trimmen
  assert.deepEqual(liste("netz"), ["transform.verschieben", "transform.drehen", "transform.skalieren", "transform.spiegeln", "koerper.bohrung", "netz.reparieren", "netz.schneiden", "netz.boolean", "netz.umwandeln"]);
  for (const lage of ["leer", "koerper", "mehrere", "eben", "rund", "kante", "kurve", "netz"] as const) assert.ok(liste(lage).length <= KONTEXT_MAX);
  assert.ok(!liste("netz").includes("bearbeiten.versatz"));
  // Nicht gebaut → nie in der Leiste (nur in der Suche)
  const ohne = gebaut.map((b) => (b.id === "transform.spiegeln" ? { ...b, ausfuehren: undefined } : b));
  assert.ok(!kontextWerkzeuge({ lage: "koerper", erzeuger: false }, ohne).some((b) => b.id === "transform.spiegeln"));
});
test("„Fläche hochziehen“ steht nur zur Wahl, wenn eine geschlossene gezeichnete Fläche da ist – in jeder Anordnung, Leiste und im Kontextmenü; sonst bleibt alles gleich", () => {
  const gebaut = alleBefehle().map((b) => ({ ...b, ausfuehren: b.ausfuehren ?? (async () => {}) }) as Befehl);
  const ids = (bs: readonly Befehl[]) => bs.map((b) => b.id);
  const H = "koerper.hochziehen";
  const formen = (bs: readonly Befehl[]) => bs.filter((b) => ["formen", "kanten", "kombinieren"].includes(b.kategorie)).slice(0, KONTEXTMENUE_MAX);
  for (const a of ["gefuehrt", "werkstatt", "werkbank", "klassisch"] as const)
    for (const lage of ["leer", "koerper", "mehrere", "eben", "rund", "kante", "kurve", "netz"] as const) {
      const mit = passendeWerkzeuge(lage, gebaut, a, true), ohne = passendeWerkzeuge(lage, gebaut, a, false);
      assert.equal(ids(mit).includes(H), lage === "eben" || lage === "kurve", `${a}/${lage}: mit gezeichneter Fläche wie bisher`);
      // ohne geschlossene Fläche fehlt genau „Fläche hochziehen“; die übrigen bleiben in ihrer Reihenfolge und rücken auf
      assert.deepEqual(ids(ohne), ids(mit).filter((id) => id !== H), `${a}/${lage}: passend`);
      for (const erzeuger of [false, true]) assert.deepEqual(ids(kontextWerkzeuge({ lage, erzeuger, geschlossen: false }, gebaut, a)), [...(erzeuger ? ["erzeuger.bearbeiten"] : []), ...ids(ohne).slice(0, KONTEXT_MAX)], `${a}/${lage}: Vorschläge`);
      assert.deepEqual(ids(kontextmenueWerkzeuge({ lage, geschlossen: false }, gebaut, a)), ids(formen(ohne)), `${a}/${lage}: Kontextmenü`);
      assert.deepEqual(ids(kontextmenueWerkzeuge({ lage, geschlossen: true }, gebaut, a)), ids(formen(mit)), `${a}/${lage}: Kontextmenü mit Fläche`);
    }
  // Eine offene Linie gewählt, „Geführt“: „Was möchtest du tun?“ ohne „Fläche hochziehen“
  assert.deepEqual(ids(kontextWerkzeuge({ lage: "kurve", erzeuger: false, geschlossen: false }, gebaut, "gefuehrt")), ["transform.verschieben", "transform.drehen", "kurven.bogen", "kurven.trimmen", "koerper.bohrung", "koerper.inlay"]);
  // Ohne Angabe gilt, was die App gezeichnet findet: ihre gezeichneten Flächen (app/regionen.ts) – dieselben wie bei
  // „Nächster Schritt“ und im Befehl selbst
  const vorher = regionen.peek();
  try {
    regionen.value = [];
    assert.ok(!ids(passendeWerkzeuge("kurve", gebaut, "werkstatt")).includes(H));
    assert.ok(!ids(kontextWerkzeuge({ lage: "kurve", erzeuger: false }, gebaut, "gefuehrt")).includes(H));
    assert.ok(!ids(kontextmenueWerkzeuge({ lage: "eben" }, gebaut, "klassisch")).includes(H));
    regionen.value = [{ id: "region:0,0,1,0:0", handle: 7, ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: ["k"] }];
    assert.ok(ids(passendeWerkzeuge("kurve", gebaut, "werkstatt")).includes(H));
    assert.ok(ids(kontextWerkzeuge({ lage: "kurve", erzeuger: false }, gebaut, "gefuehrt")).includes(H));
    assert.ok(ids(kontextmenueWerkzeuge({ lage: "eben" }, gebaut, "klassisch")).includes(H));
  } finally {
    regionen.value = vorher;
  }
});
test("„Loch“ steht nur in der Anordnung „Geführt“ in Leisten, Listen und Kontextvorschlägen; die Suche findet es überall (in den anderen Anordnungen zuletzt)", () => {
  const gebaut = alleBefehle().map((b) => ({ ...b, ausfuehren: b.ausfuehren ?? (async () => {}) }) as Befehl);
  const ohneLoch = gebaut.filter((b) => b.id !== "koerper.loch");
  const ids = (bs: readonly Befehl[]) => bs.map((b) => b.id);
  assert.deepEqual(befehl("koerper.loch")?.nurAnordnung, ["gefuehrt"]);
  const lagen: KontextLage[] = ["leer", "koerper", "mehrere", "eben", "rund", "kante", "kurve", "netz"];
  for (const a of ["werkstatt", "werkbank", "klassisch"] as const) {
    // Kontextvorschläge (höchstens neun), Kontextmenü und Hervorhebung: genau wie ohne den Befehl
    for (const lage of lagen) {
      for (const erzeuger of [false, true]) assert.deepEqual(ids(kontextWerkzeuge({ lage, erzeuger }, gebaut, a)), ids(kontextWerkzeuge({ lage, erzeuger }, ohneLoch)), `${a}/${lage}: Vorschläge`);
      assert.deepEqual(ids(kontextmenueWerkzeuge({ lage }, gebaut, a)), ids(kontextmenueWerkzeuge({ lage }, ohneLoch)), `${a}/${lage}: Kontextmenü`);
      assert.deepEqual(ids(passendeWerkzeuge(lage, gebaut, a)), ids(passendeWerkzeuge(lage, ohneLoch)), `${a}/${lage}: passend`);
    }
    const koerper = ids(kontextWerkzeuge({ lage: "koerper", erzeuger: false }, gebaut, a));
    assert.ok(!koerper.includes("koerper.loch") && koerper.includes("transform.aufBett") && koerper.length === KONTEXT_MAX, `${a}: „Auf den Boden legen“ ist wieder unter den neun`);
    // Band der Werkstatt / Werkbank und Werkzeugliste von Klassisch
    for (const r of REITER) assert.deepEqual(reiterInhalt(r, gebaut, a).map((g) => [g.name, ids(g.befehle)]), reiterInhalt(r, ohneLoch).map((g) => [g.name, ids(g.befehle)]), `${a}/${r.id}: Band`);
    assert.ok(!reiterInhalt(REITER[0], gebaut, a).some((g) => g.name === "Formen" && g.befehle.some((b) => b.id === "koerper.loch")));
    assert.deepEqual(kategorienInhalt(gebaut, undefined, a).map((k) => [k.kategorie, ids(k.befehle)]), kategorienInhalt(ohneLoch).map((k) => [k.kategorie, ids(k.befehle)]), `${a}: Liste`);
  }
  // Geführt: alles wie bisher – „Was möchtest du tun?“ (kontextWerkzeuge) und Kontextmenü mit dem Loch
  assert.deepEqual(ids(kontextWerkzeuge({ lage: "koerper", erzeuger: false }, gebaut, "gefuehrt")), ["transform.verschieben", "transform.drehen", "transform.skalieren", "transform.spiegeln", "transform.muster", "koerper.loch", "koerper.bohrung", "bearbeiten.schale", "bearbeiten.ausschnitt"]);
  assert.ok(ids(kontextWerkzeuge({ lage: "eben", erzeuger: false }, gebaut, "gefuehrt")).includes("koerper.loch"));
  assert.ok(ids(kontextmenueWerkzeuge({ lage: "koerper" }, gebaut, "gefuehrt")).includes("koerper.loch"));
  assert.ok(reiterInhalt(REITER[0], gebaut, "gefuehrt").some((g) => g.name === "Formen" && g.befehle.some((b) => b.id === "koerper.loch")));
  assert.ok(kategorienInhalt(gebaut, undefined, "gefuehrt").some((k) => k.befehle.some((b) => b.id === "koerper.loch")));
  // ohne Angabe der Anordnung wird nicht ausgewählt (Tests, Werkzeuge ohne Oberfläche)
  assert.ok(ids(kontextWerkzeuge({ lage: "koerper", erzeuger: false }, gebaut)).includes("koerper.loch"));
  // Ohne Angabe der Anordnung wird die Suche nicht umgestellt
  for (const q of ["loch", "rundes loch", "durchbohren"]) assert.equal(erster(q), "koerper.loch", q);
});
test("Befehlssuche: ein auf andere Anordnungen beschränkter Befehl steht hinter allen übrigen Treffern, bleibt aber findbar", () => {
  const gebaut = alleBefehle().map((b) => ({ ...b, ausfuehren: b.ausfuehren ?? (async () => {}) }) as Befehl);
  const ohneLoch = gebaut.filter((b) => b.id !== "koerper.loch");
  const ids = (bs: readonly Befehl[]) => bs.map((b) => b.id);
  assert.ok(!normal(befehl("koerper.loch")!.suchbegriffe.join(" ")).includes("durchmesser"), "„durchmesser“ ist kein Suchwort des Lochs mehr");
  // Anfangsstücke aller Namen, Alltagsnamen und Suchbegriffe: der erste Treffer ist in den drei gewohnten Anordnungen derselbe wie ohne das Loch
  const anfragen = new Set<string>();
  for (const b of gebaut) {
    for (const t of [b.name, ...(b.alltag ? [b.alltag] : []), ...b.suchbegriffe]) {
      const w = normal(t);
      for (let l = 1; l <= Math.min(7, w.length); l++) anfragen.add(w.slice(0, l));
      for (const wort of w.split(" ")) for (let l = 1; l <= Math.min(7, wort.length); l++) anfragen.add(wort.slice(0, l));
    }
  }
  assert.ok(anfragen.size > 1000, `Anfragen: ${anfragen.size}`);
  for (const a of ["werkstatt", "werkbank", "klassisch"] as const) {
    for (const q of anfragen) {
      const mit = suchen(q, gebaut, [], a).filter((b) => b.id !== "koerper.loch");
      assert.deepEqual(ids(mit.slice(0, 6)), ids(suchen(q, ohneLoch, [], a).slice(0, 6)), `${a}: „${q}“`);
      const alle = suchen(q, gebaut, [], a);
      if (alle.length > 1) assert.notEqual(alle[0]!.id, "koerper.loch", `${a}: „${q}“ – das Loch steht nie vor anderen Treffern`);
    }
    // die genannten Beispiele
    assert.equal(suchen("loch", gebaut, [], a)[0]!.id, "koerper.bohrung", `${a}: loch`);
    assert.equal(suchen("l", gebaut, [], a)[0]!.id, suchen("l", ohneLoch)[0]!.id, `${a}: l`);
    assert.equal(suchen("lo", gebaut, [], a)[0]!.id, "bearbeiten.loeschen", `${a}: lo`);
    assert.equal(suchen("dur", gebaut, [], a)[0]!.id, suchen("dur", ohneLoch)[0]!.id, `${a}: dur`);
    assert.equal(suchen("mess", gebaut, [], a)[0]!.id, suchen("mess", ohneLoch)[0]!.id, `${a}: mess`);
    // … und das Loch bleibt findbar: ganz hinten bei den Treffern
    for (const q of ["loch", "rundes loch", "durchbohren"]) {
      const l = ids(suchen(q, gebaut, [], a));
      assert.equal(l[l.length - 1], "koerper.loch", `${a}: „${q}“ – das Loch steht zuletzt`);
    }
    assert.equal(ids(suchen("", gebaut, [], a)).at(-1), "koerper.loch", `${a}: auch ohne Eingabe zuletzt`);
  }
  // „Geführt“: „loch“ findet das Loch zuerst, wie es dort gedacht ist
  for (const q of ["loch", "rundes loch", "durchbohren"]) assert.equal(suchen(q, gebaut, [], "gefuehrt")[0]!.id, "koerper.loch", `gefuehrt: ${q}`);
  assert.equal(suchen("loch", gebaut, [], "gefuehrt")[1]!.id, "koerper.bohrung");
  // Vorschläge bei leerer Suche: bei gewählter Fläche ohne das Loch – außer in „Geführt“
  for (const a of ["werkstatt", "werkbank", "klassisch"] as const) {
    assert.ok(!ids(vorschlaege(["flaeche"], gebaut, a)).includes("koerper.loch"), `${a}: Vorschläge`);
    assert.deepEqual(ids(vorschlaege(["flaeche"], gebaut, a)), ids(vorschlaege(["flaeche"], ohneLoch)), `${a}: Vorschläge wie ohne Loch`);
  }
  assert.ok(ids(vorschlaege(["flaeche"], gebaut, "gefuehrt")).includes("koerper.loch"));
  assert.ok(ids(vorschlaege(["flaeche"], gebaut)).includes("koerper.loch"), "ohne Anordnung wird nicht ausgewählt");
});
// Die Suche wie in der App: alle mitgelieferten Zell-Plugins, also auch Stapelboxen, Lochwand und Deko – nur für diesen Fall
const wieInDerApp = [await zellenPluginLaden("stapelboxen"), await zellenPluginLaden("lochwand"), await zellenPluginLaden("deko")];
test("Übung außerhalb von „Geführt“, Schritt „Loch“: das Wort, das die Karte tippen lässt, findet nur „Rundes Loch bohren“ – Enter startet es; die gewohnten Treffer bleiben", () => {
  const gebaut = alleBefehle().map((b) => ({ ...b, ausfuehren: b.ausfuehren ?? (async () => {}) }) as Befehl);
  const ohneLoch = gebaut.filter((b) => b.id !== "koerper.loch");
  const ids = (bs: readonly Befehl[]) => bs.map((b) => b.id);
  const lochSchritt = uebungsSchritte().find((s) => s.befehl === "koerper.loch" && s.index === 0)!;
  for (const a of ["werkstatt", "werkbank", "klassisch"] as const) {
    // „Loch“ getippt: der Eintrag heißt „Loch“ (daneben klein „Rundes Loch bohren“) und steht hinter allen übrigen
    // Treffern – Enter startete etwas anderes, und die Liste zeigt höchstens zwölf Zeilen
    const loch = suchen("loch", gebaut, [], a);
    assert.equal(loch.at(-1)!.id, "koerper.loch", `${a}: „loch“`);
    assert.notEqual(loch[0]!.id, "koerper.loch", `${a}: „loch“`);
    assert.deepEqual([loch.at(-1)!.name, loch.at(-1)!.alltag], ["Loch", "Rundes Loch bohren"]);
    // Die Karte der Übung lässt ein Wort tippen, das nur das Loch findet: einziger Treffer, Enter startet ihn
    const text = schrittFuer(lochSchritt, a).text;
    const wort = /tipp „([^“]+)“/.exec(text)?.[1];
    assert.ok(wort, `${a}: kein getipptes Wort in „${text}“`);
    assert.deepEqual(ids(suchen(wort, gebaut, [], a)), ["koerper.loch"], `${a}: „${wort}“`);
    assert.deepEqual(ids(suchen(wort, gebaut, ["koerper.bohrung", "bearbeiten.loeschen"], a)), ["koerper.loch"], `${a}: „${wort}“ nach anderen Befehlen`);
    assert.match(text, /drück Enter/, a);
    assert.match(text, /„Rundes Loch bohren“/, `${a}: der Name aus der Zeile der Liste`);
    // Werkstatt-Schutz: die gewohnten Treffer verschiebt nichts – mit und ohne das Loch dieselbe Liste, das Loch zuletzt
    for (const q of ["l", "lo", "loe", "loch", "dur", "durch", "mess"]) {
      const mit = ids(suchen(q, gebaut, [], a));
      assert.deepEqual(mit.filter((id) => id !== "koerper.loch"), ids(suchen(q, ohneLoch, [], a)), `${a}: „${q}“`);
      if (mit.includes("koerper.loch")) assert.equal(mit.at(-1), "koerper.loch", `${a}: „${q}“`);
    }
  }
});
for (const ab of wieInDerApp) ab();
test("Alltagsnamen: jedes Werkzeug mit Kontext hat einen; die Beispiele aus dem Design stehen", () => {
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
// Entscheidung zur Alltagssprache: die Beschreibung im Katalog ist der Wortlaut der Werkstatt (auch Werkbank, Klassisch,
// Terminal); „Geführt“ zeigt die aus befehle/alltag.ts, wo der Katalog ein Fachwort trägt
test("Beschreibungen für „Geführt“: je Werkzeug mit Kontext, ersetzt eine Beschreibung mit Fachwort, gilt nur in „Geführt“", () => {
  assert.ok(Object.keys(ALLTAG_BESCHREIBUNG).length >= 11);
  for (const [id, text] of Object.entries(ALLTAG_BESCHREIBUNG)) {
    const b = befehl(id);
    assert.ok(b?.kontext, `${id}: kein Werkzeug mit Kontext`);
    assert.equal(b.beschreibungAlltag, text, `${id}: hängt beim Anmelden am Befehl`);
    assert.ok(fachwoerterIn(b.beschreibung).length > 0, `${id}: „${b.beschreibung}“ trägt kein Fachwort – dann braucht „Geführt“ keine eigene Beschreibung`);
    assert.deepEqual(fachwoerterIn(text), [], `${id}: Fachwort in „${text}“`);
    for (const a of ["werkstatt", "werkbank", "klassisch", undefined] as const) assert.equal(beschreibungIn(b, a), b.beschreibung, `${id} in ${a ?? "ohne Anordnung"}`);
    assert.equal(beschreibungIn(b, "gefuehrt"), text, id);
  }
  // ohne eigene Fassung gilt auch in „Geführt“ die des Katalogs
  assert.equal(beschreibungIn(befehl("bearbeiten.rundung")!, "gefuehrt"), "Kanten runden, Radius am Griff oder als Zahl");
  // Gegenprobe: der Katalog trägt wieder den Wortlaut der Werkstatt
  assert.equal(befehl("koerper.hochziehen")!.beschreibung, "Region oder Fläche zu einem Körper ziehen, mit Auto-Boolean");
  assert.equal(befehl("ebene.versetzt")!.beschreibung, "Konstruktionsebene parallel zu einer ebenen Fläche, einer anderen Ebene oder dem Boden – Versatz ziehen oder tippen; sie folgt ihrem Bezug");
  assert.equal(befehl("netz.reparieren")!.beschreibung, "Netzkörper dicht machen: verschweißen, Innenflächen und Entartetes entfernen, Löcher schließen, Normalen ausrichten");
  assert.equal(befehl("koerper.inlay")!.beschreibung, "Region auf einer waagrechten Körperfläche als Tasche und farbigen Einleger erzeugen oder ändern");
});
test("Wortsuche: ganze Sätze („Loch für M3-Schraube“), Füllwörter zählen nicht, Alltagsname ist Suchbegriff", () => {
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
test("Anordnungen: Klassisch zeigt alle Kategorien links; jede Anordnung hat Raster-Orte und Elemente; Standard Werkstatt", () => {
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
  assert.equal(anordnung(e({ v: 1, daten: { variante: "dunkel" } })), "werkstatt");
  assert.equal(anordnung(e({ v: 2, daten: { anordnung: "gefuehrt" } })), "gefuehrt");
  assert.equal(anordnung(e({ v: 2, daten: { anordnung: "gibt-es-nicht" } })), "werkstatt");
  assert.equal(anordnung(e({ v: 3, daten: { anordnung: "klassisch" } })), "klassisch", "v3 (1.0, mit Panels)");
  assert.equal(anordnung(e({ v: 99, daten: { anordnung: "klassisch" } })), "werkstatt", "fremde Version");
  assert.equal(anordnung(e(layoutFach("werkbank", "anordnen"))), "werkbank");
  assert.equal(reiterGemerkt(e(layoutFach("werkstatt", "messen"))), "messen");
  assert.equal(reiterGemerkt(e({ v: 2, daten: { anordnung: "werkstatt", reiter: "druck" } })), "modellieren", "unbekannter Reiter");
  assert.equal(reiterGemerkt(e({ v: 1, daten: { variante: "klassisch" } })), "modellieren");
});
test("Reiter: jedes Werkzeug und jeder Baustein der Leisten steht in genau einem Abschnitt; Druck und Toleranzen gibt es nicht", () => {
  assert.deepEqual(REITER.map((r) => r.id), ["modellieren", "bearbeiten", "anordnen", "messen", "erzeuger"]);
  const alle = alleBefehle();
  const inLeiste = alle.filter((b) => !b.nichtInLeiste && !["datei", "bearbeiten", "ansicht"].includes(b.kategorie));
  const ids = new Set([...inLeiste.map((b) => b.id), ...REITER.flatMap((r) => r.abschnitte.flatMap((a) => a.ids ?? []))]);
  const vorkommen = new Map<string, string[]>();
  for (const r of REITER) for (const a of reiterInhalt(r, alle)) for (const b of a.befehle) vorkommen.set(b.id, [...(vorkommen.get(b.id) ?? []), `${r.id}/${a.name}`]);
  for (const id of ids) assert.equal(vorkommen.get(id)?.length, 1, `${id}: ${JSON.stringify(vorkommen.get(id))}`);
  for (const id of vorkommen.keys()) assert.ok(ids.has(id), `${id} gehört in keinen Reiter`);
  for (const r of REITER) for (const a of r.abschnitte) for (const id of a.ids ?? []) assert.ok(befehl(id), `Reiter ${r.id}: ${id} gibt es nicht`);
  // Stichproben: welche Befehle in welchem Abschnitt der Reiter stehen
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
(await import("../src/werkzeuge/formen.ts")).formenAnmelden();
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
