// Die eine Anmeldung für Plugins (docs/plugins.md#laden-und-anmelden): Erzeuger, Befehl, Ausführung, Skript-Hilfe und
// Taste in einem Aufruf – und das Abmelden nimmt genau das wieder weg. Dazu die mitgelieferten Plugins: Kern allein,
// Kern mit Plugins (Reihenfolge „Kern zuerst“), und zurück.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { alleBefehle, type Befehl, befehl } from "../src/befehle/register.ts";
import { alleBeispiele, SKRIPTE, skriptAnmelden } from "../src/befehle/skript.ts";
import { beiStandardAenderung, konflikte, nachschlagen, STANDARD, standardBelegung } from "../src/befehle/tasten.ts";
import { erzeugerArten, erzeugerDef } from "../src/erzeuger/registry.ts";
import type { BeliebigerErzeuger } from "../src/erzeuger/typen.ts";
import { MAGNET_DEF } from "../src/erzeuger/magnet/befehl.ts";
import type { SkriptHilfe } from "../src/fern/protokoll.ts";
import { angemeldetePlugins, registriere } from "../src/plugins/anmeldung.ts";
import { mitgelieferteAnmelden } from "../src/plugins/mitgeliefert.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));

const ids = () => alleBefehle(true).map((b) => b.id);
const tief = (x: unknown): boolean => !x || typeof x !== "object" || (Object.isFrozen(x) && Object.values(x).every(tief));
const stand = () => ({ befehle: ids().length, tasten: standardBelegung().length, erzeuger: erzeugerArten().length, plugins: angemeldetePlugins().length });

katalogAnmelden();
skriptAnmelden();
const KERN = ids();
const KERN_BEISPIELE = alleBeispiele().length;
const PLUGIN_BEFEHLE = ["koerper.inlay", "druck.magnet", "druck.scharnier", "druck.bajonett", "erzeuger.gehaeuse"];
const PLUGIN_TASTEN = [["i", "koerper.inlay"], ["j", "druck.scharnier"]];

test("Kern allein: kein Plugin-Befehl, kein Erzeuger, nur die Tasten des Kerns", () => {
  assert.deepEqual(stand(), { befehle: KERN.length, tasten: STANDARD.length, erzeuger: 0, plugins: 0 });
  assert.equal(standardBelegung(), STANDARD);
  for (const id of PLUGIN_BEFEHLE) assert.equal(befehl(id), undefined, id);
  for (const [taste] of PLUGIN_TASTEN) assert.equal(nachschlagen(standardBelegung(), taste, false), null, taste);
  assert.ok(Object.keys(SKRIPTE).every((id) => !PLUGIN_BEFEHLE.includes(id)), "SKRIPTE kennt keine Plugin-Befehle");
});

let gemeldet = 0;
const hoertAuf = beiStandardAenderung(() => gemeldet++);
let ab = mitgelieferteAnmelden();

test("Mitgeliefert: fünf Plugins, fünf Befehle hinter dem Kern, zwei Tasten, fünf Erzeuger (Gridfinity und Drehknopf sind Zell-Plugins)", () => {
  assert.deepEqual(stand(), { befehle: KERN.length + 5, tasten: STANDARD.length + 2, erzeuger: 5, plugins: 5 });
  assert.deepEqual(ids().slice(0, KERN.length), KERN, "Kern zuerst, in alter Reihenfolge");
  assert.deepEqual(ids().slice(KERN.length), PLUGIN_BEFEHLE);
  assert.deepEqual(standardBelegung().slice(0, STANDARD.length), STANDARD);
  assert.deepEqual(standardBelegung().slice(STANDARD.length).map((b) => [b.taste, b.befehl]), PLUGIN_TASTEN);
  assert.deepEqual(konflikte(standardBelegung()), []);
  for (const [taste, id] of PLUGIN_TASTEN) assert.equal(nachschlagen(standardBelegung(), taste, false), id);
  assert.equal(gemeldet, 2, "jede Taste meldet die Änderung");
});

test("Das Plugin-Regal reserviert genau die Ids der eingebauten Plugins (electron/plugin-regal.cjs EINGEBAUT)", () => {
  const { EINGEBAUT } = createRequire(import.meta.url)("../electron/plugin-regal.cjs") as { EINGEBAUT: readonly string[] };
  assert.deepEqual([...EINGEBAUT].sort(), angemeldetePlugins().map((p) => p.id).sort());
});

test("Jeder Plugin-Befehl ist ausführbar und bringt eine eingefrorene Skript-Hilfe mit gültigen Beispielen mit", () => {
  for (const id of PLUGIN_BEFEHLE) {
    const b = befehl(id)!;
    assert.equal(typeof b.ausfuehren, "function", id);
    assert.ok(b.skript && b.skript.ablauf.length > 0, `${id}: Ablauf`);
    assert.ok(tief(b.skript), `${id}: eingefroren`);
    assert.ok(b.skript.beispiele.length > 0 || b.skript.ohneBeispiel, `${id}: Beispiel oder Grund`);
    for (const e of b.skript.beispiele) {
      assert.ok(Array.isArray(e.antworten) && e.ergebnis.length > 0, `${id}: Beispiel`);
      for (const a of e.aufbau ?? []) assert.ok(befehl(a.id), `${id}: Aufbau nennt ${a.id}`);
    }
  }
  const plugin = alleBeispiele().filter((x) => PLUGIN_BEFEHLE.includes(x.id));
  assert.equal(alleBeispiele().length, KERN_BEISPIELE + plugin.length);
  assert.deepEqual([...new Set(plugin.map((x) => x.id))], PLUGIN_BEFEHLE.filter((id) => befehl(id)!.skript!.beispiele.length), "Beispiele der Plugins hinter denen des Kerns");
});

test("Zweimal anmelden ändert nichts; Abmelden lässt den reinen Kern zurück; wieder anmelden stellt alles her", () => {
  const vorher = stand();
  const nochmal = mitgelieferteAnmelden();
  assert.deepEqual(stand(), vorher);
  nochmal();
  assert.deepEqual(stand(), { befehle: KERN.length, tasten: STANDARD.length, erzeuger: 0, plugins: 0 });
  assert.deepEqual(ids(), KERN);
  assert.equal(standardBelegung(), STANDARD);
  assert.equal(alleBeispiele().length, KERN_BEISPIELE);
  ab(); // schon abgemeldet: tut nichts
  assert.deepEqual(ids(), KERN);
  ab = mitgelieferteAnmelden();
  assert.deepEqual(stand(), vorher);
  assert.deepEqual(ids().slice(KERN.length), PLUGIN_BEFEHLE);
  ab();
  assert.deepEqual(ids(), KERN);
});

// ── Ein erfundenes Plugin ───────────────────────────────────────────────────────────────────────────────────────────
const katalog = (id: string): Befehl => ({ id, name: "Probe", gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "◇", suchbegriffe: ["probe"], beschreibung: "Probe" });
const art = (a: string): BeliebigerErzeuger => ({ ...MAGNET_DEF, art: a, befehl: "probe.eins" }) as unknown as BeliebigerErzeuger;
const hilfe = (): SkriptHilfe => ({ ablauf: ["Maße"], beispiele: [{ antworten: ["fertig"], ergebnis: "Probe" }] });
const leer = () => {
  assert.deepEqual(stand(), { befehle: KERN.length, tasten: STANDARD.length, erzeuger: 0, plugins: 0 });
  assert.equal(befehl("probe.eins"), undefined);
  assert.equal(erzeugerDef("probe"), undefined);
};

test("Ein Plugin: alles an, alles wieder ab – auch das, was `start` anmeldet", () => {
  let gestartet = 0, beendet = 0;
  const s = hilfe();
  const weg = registriere({
    id: "probe", name: "Probe", erzeuger: [art("probe")],
    befehle: [{ katalog: katalog("probe.eins"), ausfuehrung: async () => {}, skript: s, taste: "Umschalt+F9" }],
    start: () => (gestartet++, () => void beendet++),
  });
  assert.deepEqual(angemeldetePlugins(), [{ id: "probe", name: "Probe", befehle: ["probe.eins"] }]);
  assert.equal(typeof befehl("probe.eins")?.ausfuehren, "function");
  assert.equal(befehl("probe.eins")?.skript, s);
  assert.ok(tief(s), "Skript-Hilfe eingefroren");
  assert.equal(erzeugerDef("probe")?.art, "probe");
  assert.equal(nachschlagen(standardBelegung(), "Umschalt+F9", false), "probe.eins");
  assert.equal(alleBeispiele().at(-1)?.id, "probe.eins");
  assert.equal(registriere({ id: "probe", name: "anders" }), weg, "dieselbe Id: derselbe Aufruf");
  assert.equal(gestartet, 1);
  weg();
  weg();
  assert.equal(beendet, 1);
  leer();
});

test("Ein altes Abmelden nimmt eine neue Anmeldung derselben Id nicht mit", () => {
  const alt = registriere({ id: "probe", name: "Probe", befehle: [{ katalog: katalog("probe.eins") }] });
  alt();
  const neu = registriere({ id: "probe", name: "Probe", befehle: [{ katalog: katalog("probe.eins") }] });
  alt();
  assert.ok(befehl("probe.eins"));
  neu();
  leer();
});

test("Schlägt die Anmeldung fehl, bleibt nichts vom Plugin zurück", () => {
  assert.throws(() => registriere({ id: "Probe", name: "x" }), /Plugin-Id/);
  assert.throws(() => registriere({ id: "probe plugin", name: "x" }), /Plugin-Id/);
  // belegte Taste (G gehört dem Verschieben)
  assert.throws(() => registriere({ id: "probe", name: "x", erzeuger: [art("probe")], befehle: [{ katalog: katalog("probe.eins"), taste: "g" }] }), /schon belegt: transform\.verschieben/);
  leer();
  // Befehl, den der Kern schon hat – der zuvor angemeldete Befehl und der Erzeuger gehen wieder
  assert.throws(() => registriere({ id: "probe", name: "x", erzeuger: [art("probe")], befehle: [{ katalog: katalog("probe.eins"), taste: "Umschalt+F9" }, { katalog: katalog("kurven.rechteck") }] }), /doppelt angemeldet: kurven\.rechteck/);
  leer();
  assert.notEqual(befehl("kurven.rechteck")?.name, "Probe");
  // doppelte Erzeuger-Art
  assert.throws(() => registriere({ id: "probe", name: "x", erzeuger: [art("probe"), art("probe")] }), /doppelt angemeldet: probe/);
  leer();
  // `start` wirft
  assert.throws(() => registriere({ id: "probe", name: "x", befehle: [{ katalog: katalog("probe.eins"), taste: "Umschalt+F9" }], start: () => { throw new Error("kaputt"); } }), /kaputt/);
  leer();
  // zwei Plugins wollen dieselbe Taste: das zweite scheitert, das erste bleibt
  const eins = registriere({ id: "probe", name: "x", befehle: [{ katalog: katalog("probe.eins"), taste: "Umschalt+F9" }] });
  assert.throws(() => registriere({ id: "probe-zwei", name: "y", befehle: [{ katalog: katalog("probe.zwei"), taste: "Umschalt+F9" }] }), /schon belegt: probe\.eins/);
  assert.equal(befehl("probe.zwei"), undefined);
  assert.deepEqual(angemeldetePlugins().map((p) => p.id), ["probe"]);
  eins();
  leer();
});

test("Vorab angemeldete Teile (Tests) lässt die Anmeldung stehen – auch beim Abmelden", () => {
  const k = katalog("probe.eins");
  const weg0 = registriere({ id: "probe-vorab", name: "x", befehle: [{ katalog: k }] });
  const weg = registriere({ id: "probe", name: "x", befehle: [{ katalog: k, taste: "Umschalt+F9" }] });
  weg();
  assert.equal(befehl("probe.eins"), k, "gehört weiter dem ersten");
  assert.equal(nachschlagen(standardBelegung(), "Umschalt+F9", false), null);
  weg0();
  leer();
});

test("Der Katalogeintrag ist nach dem Abmelden wieder, wie er kam – auch wenn ihn schon jemand angemeldet hatte", () => {
  const k = katalog("probe.eins");
  delete k.ausfuehren;
  delete k.skript;
  const erste = async () => {};
  const weg0 = registriere({ id: "probe-vorab", name: "x", befehle: [{ katalog: k, ausfuehrung: erste }] });
  const weg = registriere({ id: "probe", name: "x", befehle: [{ katalog: k, ausfuehrung: async () => {}, skript: hilfe() }] });
  assert.notEqual(k.ausfuehren, erste);
  weg();
  assert.equal(k.ausfuehren, erste, "die Ausführung des ersten gilt wieder");
  assert.ok(!("skript" in k));
  weg0();
  assert.ok(!("ausfuehren" in k) && !("skript" in k));
  leer();
});

test("Wirft ein Schritt beim Abmelden, laufen die übrigen trotzdem; der Fehler kommt danach", () => {
  let danach = 0;
  const weg = registriere({
    id: "probe", name: "x", erzeuger: [art("probe")], befehle: [{ katalog: katalog("probe.eins"), taste: "Umschalt+F9" }],
    start: () => () => { danach++; throw new Error("Abbau kaputt"); },
  });
  assert.throws(weg, /Abbau kaputt/);
  assert.equal(danach, 1);
  leer();
  weg(); // schon abgemeldet
  leer();
});

test("Eine Skript-Hilfe mit Kreis friert ein, ohne zu hängen", () => {
  const s = hilfe() as SkriptHilfe & { selbst?: unknown };
  s.selbst = s;
  const weg = registriere({ id: "probe", name: "x", befehle: [{ katalog: katalog("probe.eins"), skript: s }] });
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.beispiele[0]));
  weg();
  leer();
});

test("Scheitert ein mitgeliefertes Plugin, bleibt keines angemeldet", () => {
  // J gehört dem Scharnier, dem dritten der Liste (Inlay und Magnet sind dann schon angemeldet) – hier hält es schon ein anderes Plugin
  const eins = registriere({ id: "probe", name: "x", befehle: [{ katalog: katalog("probe.eins"), taste: "j" }] });
  assert.throws(() => mitgelieferteAnmelden(), /schon belegt: probe\.eins/);
  assert.deepEqual(angemeldetePlugins().map((p) => p.id), ["probe"]);
  assert.deepEqual(ids(), [...KERN, "probe.eins"]);
  assert.equal(erzeugerArten().length, 0);
  assert.equal(standardBelegung().length, STANDARD.length + 1);
  eins();
  leer();
  mitgelieferteAnmelden()(); // danach geht es wieder
  leer();
});

hoertAuf();
console.log(`plugin-anmeldung-test: ${n}/${n} grün`);
