// Brücke Zelle → Erzeuger-Rahmen (docs/plugins.md#bausteine): aus der Beschreibung eines Plugins wird ein gewöhnlicher
// Erzeuger. Hier mit einer Attrappe statt der Zelle – Schema, Fragen, Katalog, Skript-Hilfe, jede Abweisung,
// Plan und Bau über die Zelle, An- und Abmelden. Die echte Zelle prüft e2e/bruecke.spec.ts.
// node scripts/bruecke-test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { alleBefehle, befehl } from "../src/befehle/register.ts";
import { nachschlagen, STANDARD, standardBelegung } from "../src/befehle/tasten.ts";
import { antwortAnwenden, gleicheWerte, planen } from "../src/erzeuger/ablauf.ts";
import { erzeugerAbmelden, erzeugerAnmelden, erzeugerArten, erzeugerDef, erzeugerLesbar, parameterLesen } from "../src/erzeuger/registry.ts";
import type { BauOptionen, Parameter } from "../src/erzeuger/typen.ts";
import { konsole, konsoleFehler, konsoleLeeren, konsoleSchreiben, konsoleVon } from "../src/plugins/konsole.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { angemeldetePlugins } from "../src/plugins/anmeldung.ts";
import { ART, BRUECKE_GRENZEN, type ZellenSeite, zellenArt, zellenBefehl, zellenBefehlFuer, zellenErzeuger, zellenFragenStand, zellenPluginAnmelden } from "../src/plugins/bruecke.ts";
import { ART as LEITUNG_ART, type Beschreibung, datenLaenge, NORMAL_MAX, type PluginBau, PluginFehler, type PluginPlan } from "../src/plugins/leitung.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";
import type { TeilCache } from "../src/werkzeuge/werkzeugbau.ts";

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};

interface Rufe {
  plan: { art: string; p: unknown }[];
  bauen: { art: string; plan: unknown; kern: unknown; signal: unknown; schluessel: string[]; stufe?: string; cache?: TeilCache; fortschritt?: (a: number, t?: string) => void }[];
}
const attrappe = (
  erzeuger: Beschreibung[],
  o: { plan?: (art: string, p: unknown) => PluginPlan; bau?: (art: string, plan: unknown) => PluginBau; id?: string; version?: string; mitgeliefert?: boolean } = {},
): ZellenSeite & { rufe: Rufe } => {
  const rufe: Rufe = { plan: [], bauen: [] };
  return {
    rufe,
    // Vorgabe mitgeliefert: die Arten bleiben, wie das Plugin sie nennt (der Namensraum fremder Plugins hat eigene Tests)
    plugin: { id: o.id ?? "probe", name: "Probe", ...(o.version && { version: o.version }), mitgeliefert: o.mitgeliefert ?? true },
    beschreibungen: async () => erzeuger,
    async plan(art, p) {
      rufe.plan.push({ art, p });
      return o.plan ? o.plan(art, p) : { plan: p, info: [], hinweise: [], vorschau: "voll" };
    },
    async bauen(art, plan, w = {}) {
      rufe.bauen.push({ art, plan, kern: w.kern, signal: w.signal, schluessel: Object.keys(w).sort(), stufe: w.stufe, cache: w.cache, fortschritt: w.fortschritt });
      return o.bau ? o.bau(art, plan) : { teile: [], info: [], hinweise: [] };
    },
  };
};
const hat = { plan: true, kurz: false, migrieren: false };
const b = (mehr: Record<string, unknown> = {}): Beschreibung => ({ art: "klotz", version: 1, name: "Klotz", parameter: { breite: { typ: "mm", start: 20, min: 1 } }, hat, ...mehr }) as Beschreibung;
const mitParam = (d: unknown, key = "x") => b({ parameter: { [key]: d } });
const wirft = (f: () => unknown, muster: RegExp) =>
  assert.throws(f, (e: unknown) => {
    assert.ok(e instanceof PluginFehler, `PluginFehler erwartet, ist ${e}`);
    assert.match((e as Error).message, muster);
    return true;
  });
const leer = attrappe([]);
const ab = (mehr?: Record<string, unknown>) => zellenErzeuger(leer, b(mehr));

const VOLL = b({
  art: "regal-kiste",
  version: 3,
  name: "  Regalkiste  ",
  parameter: {
    breite: { typ: "mm", start: 40, min: 10, max: 400, name: "Breite" },
    neigung: { typ: "grad", start: 5, min: 0, max: 45, schritt: 0.5, regler: true, name: "Neigung", abschnitt: "Form" },
    faecher: { typ: "anzahl", start: 2, min: 1, max: 12 },
    deckel: { typ: "schalter", start: false, name: "Deckel", abschnitt: "Extras" },
    titel: { typ: "text", start: "A", max: 12 },
    stil: { typ: "wahl", start: "glatt", werte: ["glatt", { wert: "waben", name: "Waben", hinweis: "sechseckig" }], ort: "leiste" },
  },
  katalog: { kategorie: "grundkoerper", symbol: "▣▣▣", suchbegriffe: ["Kiste", "  Regal ", 7, "kiste"], beschreibung: "Eine Kiste fürs Regal" },
  taste: "Umschalt+F9",
  masse: { x: { param: "breite" }, z: { param: "faecher", faktor: 20, schritt: 20 } },
  kopplung: { stil: { waben: { deckel: true, faecher: 4 } } },
  mehrteilVorschau: true,
  beispiele: [{ antworten: ["breite=60", 3, "fertig"], ergebnis: "Kiste 60 mm", erwartet: { neu: 1, volumen: 100, min: [0, 0, 0], max: [60, 60, 10] } }],
});

await test("Beschreibung → Erzeuger: Art, Version, Befehl, Vorgaben, Maße, Kopplung", () => {
  const e = zellenErzeuger(leer, VOLL);
  assert.equal(e.def.art, "probe--regal-kiste");
  assert.equal(e.def.version, 3);
  assert.equal(e.def.name, "Regalkiste");
  assert.equal(e.def.befehl, "erzeuger.probe.regalKiste");
  assert.equal(e.katalog.id, e.def.befehl);
  assert.deepEqual(e.def.vorgaben(), { breite: 40, neigung: 5, faecher: 2, deckel: false, titel: "A", stil: "glatt" });
  assert.notEqual(e.def.vorgaben(), e.def.vorgaben(), "jede Vorgabe ist eine frische Kopie");
  assert.deepEqual(e.def.masse, { x: { param: "breite", faktor: 1 }, z: { param: "faecher", faktor: 20, schritt: 20 } });
  assert.deepEqual(e.def.kopplung, { stil: { waben: { deckel: true, faecher: 4 } } });
  assert.equal(e.def.mehrteilVorschau, true);
  assert.equal(e.taste, "Umschalt+F9");
  const schlicht = ab();
  for (const f of ["masse", "kopplung", "mehrteilVorschau"] as const) assert.equal(f in schlicht.def, false, f);
  assert.equal(schlicht.taste, undefined);
});

await test("zellenBefehl: Bindestriche werden zu Binnenmajuskeln", () => {
  assert.equal(zellenBefehl("klotz"), "erzeuger.klotz");
  assert.equal(zellenBefehl("regal-kiste"), "erzeuger.regalKiste");
  assert.equal(zellenBefehl("a-1-b"), "erzeuger.a1B");
  assert.equal(zellenBefehl("a--b"), "erzeuger.a.b", "„--“ trennt Plugin und Art");
});

await test("Schema: Grenzen, ganze Zahlen, Wahl, Text – Meldungen auf Deutsch, Unbekanntes fällt weg", () => {
  const { schema, vorgaben } = zellenErzeuger(leer, VOLL).def;
  const gut = { ...vorgaben(), breite: 400, faecher: 12, stil: "waben", fremd: 1 };
  const r = schema.safeParse(gut);
  assert.ok(r.success);
  assert.equal("fremd" in (r.data as object), false);
  const meldung = (p: Record<string, unknown>) => {
    const x = schema.safeParse({ ...vorgaben(), ...p });
    assert.equal(x.success, false);
    return x.success ? "" : `${x.error.issues[0].path.join(".")}: ${x.error.issues[0].message}`;
  };
  assert.equal(meldung({ breite: 9.99 }), "breite: mindestens 10");
  assert.equal(meldung({ breite: 400.5 }), "breite: höchstens 400");
  assert.equal(meldung({ breite: "40" }), "breite: Zahl erwartet");
  assert.equal(meldung({ breite: Number.NaN }), "breite: Zahl erwartet");
  assert.equal(meldung({ faecher: 2.5 }), "faecher: ganze Zahl erwartet");
  assert.equal(meldung({ deckel: 1 }), "deckel: an oder aus erwartet");
  assert.equal(meldung({ titel: "x".repeat(13) }), "titel: höchstens 12 Zeichen");
  assert.equal(meldung({ titel: 5 }), "titel: Text erwartet");
  assert.equal(meldung({ stil: "rund" }), "stil: erlaubt: glatt, waben");
  // Fehlende Schlüssel bekommen den Startwert – wie bei den eingebauten Erzeugern (.default), Prüfung
  assert.deepEqual(schema.parse({ breite: 40 }), { ...vorgaben(), breite: 40 }, "fehlende Parameter: Startwert");
});

await test("Fragen: Zahl in der Leiste, Regler/Schalter/Text rechts, Wahl als Gruppe, Werte aus den Parametern", () => {
  const { vorgaben } = zellenErzeuger(leer, VOLL).def;
  const fragen = zellenErzeuger(leer, VOLL).def.fragen!;
  const f = fragen({ ...vorgaben(), breite: 55, deckel: true, titel: "B", stil: "waben" });
  assert.deepEqual(f.felder, [
    { id: "breite", name: "Breite", ort: "leiste", art: "zahl", einheit: "mm", min: 10, max: 400, wert: 55 },
    { id: "neigung", name: "Neigung", ort: "seite", abschnitt: "Form", art: "regler", einheit: "°", min: 0, max: 45, schritt: 0.5, wert: 5 },
    { id: "faecher", name: "faecher", ort: "leiste", art: "zahl", einheit: "×", min: 1, max: 12, schritt: 1, wert: 2 },
    { id: "deckel", name: "Deckel", ort: "seite", abschnitt: "Extras", art: "schalter", an: true },
    { id: "titel", name: "titel", ort: "seite", art: "text", text: "B" },
  ]);
  assert.deepEqual(f.gruppen, [
    {
      id: "stil",
      name: "stil",
      ort: "leiste",
      optionen: [
        { wert: "glatt", name: "glatt", an: false },
        { wert: "waben", name: "Waben", hinweis: "sechseckig", an: true },
      ],
    },
  ]);
  // Werte falschen Typs (kaputte Datei) fallen auf den Start zurück; ohne Wahl keine Gruppen
  assert.equal((fragen({ breite: "x" } as never).felder ?? [])[0].wert, 40);
  assert.equal("gruppen" in ab().def.fragen!({ breite: 20 }), false);
  const viele = zellenErzeuger(leer, mitParam({ typ: "wahl", start: "a", werte: ["a", "b", "c", "d", "e"] })).def.fragen!({ x: "a" });
  assert.equal(viele.gruppen?.[0].kompakt, true);
});

await test("Katalog und Skript-Hilfe: gekürzt, eindeutig, mit Vorgaben", () => {
  const e = zellenErzeuger(leer, VOLL);
  assert.deepEqual(e.katalog, {
    id: "erzeuger.probe.regalKiste",
    name: "Regalkiste",
    gruppe: "erzeuger",
    typ: "baustein",
    kategorie: "grundkoerper",
    symbol: "▣▣",
    suchbegriffe: ["regalkiste", "kiste", "regal"],
    beschreibung: "Eine Kiste fürs Regal",
  });
  assert.deepEqual(e.skript.ablauf, ["breite=<mm>, neigung=<°>, faecher=<Anzahl>, deckel=an|aus, titel=<Text>, stil=glatt|waben ändern; fertig übernimmt"]);
  assert.deepEqual(e.skript.beispiele, [{ antworten: ["breite=60", 3, "fertig"], ergebnis: "Kiste 60 mm", erwartet: { neu: 1, volumen: 100, min: [0, 0, 0], max: [60, 60, 10] } }]);
  assert.equal("ohneBeispiel" in e.skript, false);
  const s = ab();
  assert.deepEqual({ k: s.katalog.kategorie, s: s.katalog.symbol, b: s.katalog.beschreibung, w: s.katalog.suchbegriffe }, { k: "vorlagen", s: "◇", b: "Klotz", w: ["klotz"] });
  assert.equal(s.skript.ohneBeispiel, "Das Plugin liefert kein Beispiel.");
  assert.deepEqual(ab({ parameter: {} }).skript.ablauf, ["fertig übernimmt"]);
  assert.equal(ab({ katalog: { kategorie: "werkzeuge" } }).katalog.kategorie, "vorlagen", "fremde Kategorien gibt es nicht");
  assert.equal(ab({ katalog: { suchbegriffe: Array.from({ length: 50 }, (_, i) => `w${i}`) } }).katalog.suchbegriffe.length, 20);
});

await test("Abgewiesen: Art, Version, Name, Parameter-Namen und -Arten", () => {
  for (const art of ["", "Klotz", "1klotz", "-klotz", "klotz_a", "klotz.a", "k".repeat(65), 7, null]) wirft(() => ab({ art }), /Die Art eines Erzeugers beginnt mit einem Kleinbuchstaben/);
  for (const version of [0, 1.5, "1", undefined]) wirft(() => ab({ version }), /Erzeuger „klotz“: version muss eine ganze Zahl ab 1 sein\./);
  for (const name of ["", "   ", 5, undefined]) wirft(() => ab({ name }), /Erzeuger „klotz“: name fehlt\./);
  for (const parameter of [undefined, null, [], "x"]) wirft(() => ab({ parameter }), /Erzeuger „klotz“: parameter fehlt\./);
  wirft(() => zellenErzeuger(leer, null as never), /Die Art eines Erzeugers/);
  for (const key of ["1a", "a-b", "a b", "ä", "__proto__x".replace("x", "")]) wirft(() => zellenErzeuger(leer, mitParam({ typ: "mm", start: 1 }, key)), /der Name beginnt mit einem Buchstaben/);
  for (const d of [5, null, [], {}, { typ: "farbe", start: 1 }]) wirft(() => zellenErzeuger(leer, mitParam(d)), /Erzeuger „klotz“, Parameter „x“: mit fw\.zahl, fw\.mm, fw\.grad, fw\.anzahl, fw\.schalter, fw\.text oder fw\.wahl beschreiben\./);
  wirft(() => zellenErzeuger(leer, mitParam({ typ: "liste", start: [] })), /Listen-Parameter gibt es für Plugins noch nicht\./);
  const viele = Object.fromEntries(Array.from({ length: BRUECKE_GRENZEN.parameter + 1 }, (_, i) => [`p${i}`, { typ: "mm", start: 1 }]));
  wirft(() => ab({ parameter: viele }), /höchstens 100 Parameter/);
  assert.equal(Object.keys(ab({ parameter: Object.fromEntries(Object.entries(viele).slice(1)) }).def.vorgaben()).length, 100);
});

await test("Abgewiesen: Zahlen, Schalter, Text, Wahl", () => {
  const p = (d: unknown, muster: RegExp) => wirft(() => zellenErzeuger(leer, mitParam(d)), muster);
  p({ typ: "mm", start: "1" }, /der Startwert muss eine Zahl sein/);
  p({ typ: "mm", start: Number.POSITIVE_INFINITY }, /der Startwert muss eine Zahl sein/);
  p({ typ: "mm", start: 1, min: "0" }, /min muss eine Zahl sein/);
  p({ typ: "grad", start: 1, max: null }, /max muss eine Zahl sein/);
  p({ typ: "mm", start: 5, min: 10, max: 1 }, /min liegt über max/);
  p({ typ: "mm", start: 1, schritt: 0 }, /schritt muss größer als 0 sein/);
  p({ typ: "mm", start: 0, min: 1 }, /der Startwert liegt außerhalb von min und max/);
  p({ typ: "mm", start: 9, max: 8 }, /der Startwert liegt außerhalb von min und max/);
  p({ typ: "mm", start: 1, regler: true, min: 0 }, /ein Regler braucht min und max/);
  p({ typ: "anzahl", start: 1.5 }, /eine Anzahl kennt nur ganze Zahlen/);
  p({ typ: "anzahl", start: 1, schritt: 0.5 }, /eine Anzahl kennt nur ganze Zahlen/);
  p({ typ: "schalter", start: 1 }, /der Startwert muss an \(true\) oder aus \(false\) sein/);
  p({ typ: "text", start: 5 }, /der Startwert muss ein Text sein/);
  p({ typ: "text", start: "", max: 0 }, /max muss eine ganze Zahl ab 1 sein/);
  p({ typ: "text", start: "abc", max: 2 }, /der Startwert ist länger als erlaubt/);
  p({ typ: "wahl", start: "a" }, /eine Wahl braucht 1 bis 50 Werte/);
  p({ typ: "wahl", start: "a", werte: [] }, /eine Wahl braucht 1 bis 50 Werte/);
  p({ typ: "wahl", start: "w0", werte: Array.from({ length: 51 }, (_, i) => `w${i}`) }, /eine Wahl braucht 1 bis 50 Werte/);
  p({ typ: "wahl", start: "a", werte: ["a", 5] }, /jeder Wert ist ein Text/);
  p({ typ: "wahl", start: "a", werte: ["a", ""] }, /jeder Wert ist ein Text/);
  p({ typ: "wahl", start: "a", werte: ["a", { wert: "a" }] }, /ein Wert steht doppelt in der Wahl/);
  p({ typ: "wahl", start: "c", werte: ["a", "b"] }, /der Startwert ist keiner der Werte/);
  // Text: max ist höchstens die Grenze der Brücke
  const lang = zellenErzeuger(leer, mitParam({ typ: "text", start: "", max: 99_999 })).def.schema;
  assert.equal(lang.safeParse({ x: "a".repeat(BRUECKE_GRENZEN.text) }).success, true);
  assert.equal(lang.safeParse({ x: "a".repeat(BRUECKE_GRENZEN.text + 1) }).success, false);
});

await test("Abgewiesen: Maße, Kopplung, Beispiele", () => {
  const zwei = { breite: { typ: "mm", start: 20 }, stil: { typ: "wahl", start: "a", werte: ["a", "b"] }, n: { typ: "anzahl", start: 1, min: 1 } };
  const m = (masse: unknown, muster: RegExp) => wirft(() => ab({ parameter: zwei, masse }), muster);
  m(5, /masse: erwartet \{ x, y, z \}/);
  m({ w: { param: "breite" } }, /„w“ ist keine Achse/);
  m({ x: "breite" }, /x braucht \{ param, faktor \}/);
  m({ x: { param: "stil" } }, /x: „stil“ ist kein Zahl-Parameter/);
  m({ x: { param: "fehlt" } }, /x: „fehlt“ ist kein Zahl-Parameter/);
  m({ y: { param: "breite", faktor: 0 } }, /y: faktor muss eine Zahl ungleich 0 sein/);
  m({ z: { param: "breite", schritt: -1 } }, /z: schritt muss größer als 0 sein/);
  assert.equal("masse" in ab({ parameter: zwei, masse: {} }).def, false);
  const k = (kopplung: unknown, muster: RegExp) => wirft(() => ab({ parameter: zwei, kopplung }), muster);
  k([], /kopplung: erwartet/);
  k({ breite: {} }, /„breite“ ist keine Wahl/);
  k({ stil: 5 }, /stil braucht/);
  k({ stil: { c: {} } }, /stil: „c“ ist keiner der Werte/);
  k({ stil: { a: 5 } }, /stil\.a braucht/);
  k({ stil: { a: { stil: "b" } } }, /stil\.a: „stil“ ist kein anderer Parameter/);
  k({ stil: { a: { fehlt: 1 } } }, /stil\.a: „fehlt“ ist kein anderer Parameter/);
  k({ stil: { a: { n: 0 } } }, /stil\.a\.n: mindestens 1\./);
  k({ stil: { a: { breite: "x" } } }, /stil\.a\.breite: Zahl erwartet\./);
  const bsp = (beispiele: unknown, muster: RegExp) => wirft(() => ab({ beispiele }), muster);
  bsp({}, /beispiele: erwartet eine Liste mit höchstens 10 Beispielen/);
  bsp(Array.from({ length: 11 }, () => ({ antworten: ["fertig"], ergebnis: "x" })), /höchstens 10 Beispielen/);
  bsp([{ ergebnis: "x" }], /Beispiel 1 braucht antworten/);
  bsp([{ antworten: [], ergebnis: "x" }], /Beispiel 1 braucht antworten/);
  bsp([{ antworten: ["fertig"], ergebnis: "x" }, { antworten: [true], ergebnis: "x" }], /Beispiel 2: jede Antwort ist ein Text oder eine Zahl/);
  bsp([{ antworten: ["fertig"] }], /Beispiel 1 braucht ergebnis/);
  bsp([{ antworten: ["fertig"], ergebnis: "x", erwartet: 5 }], /erwartet ist \{ neu, volumen, min, max \}/);
  bsp([{ antworten: ["fertig"], ergebnis: "x", erwartet: { neu: 1.5 } }], /erwartet\.neu muss eine Zahl ab 0 sein/);
  bsp([{ antworten: ["fertig"], ergebnis: "x", erwartet: { volumen: -1 } }], /erwartet\.volumen muss eine Zahl ab 0 sein/);
  bsp([{ antworten: ["fertig"], ergebnis: "x", erwartet: { min: [0, 0] } }], /erwartet\.min besteht aus drei Zahlen/);
});

await test("plan: ohne plan im Plugin sind die Parameter der Plan – die Zelle wird nicht gefragt", async () => {
  const z = attrappe([]);
  const { def } = zellenErzeuger(z, b({ hat: { ...hat, plan: false } }));
  const p = { breite: 30 };
  const r = await def.plan(p);
  assert.deepEqual(r, { ok: true, plan: { roh: { breite: 30 }, vorschau: "voll" } });
  assert.ok(r.ok && (r.plan as { roh: unknown }).roh !== p, "Kopie, nicht dasselbe Objekt");
  assert.equal(z.rufe.plan.length, 0);
});

await test("plan: über die Zelle; Info nur, wenn es welche gibt; PluginFehler wird zur Absage am Feld", async () => {
  let antwort: () => PluginPlan = () => ({ plan: { b: 30 }, info: [], hinweise: [], vorschau: "voll" });
  const z = attrappe([], { plan: () => antwort() });
  const { def } = zellenErzeuger(z, b());
  assert.deepEqual(await def.plan({ breite: 30 }), { ok: true, plan: { roh: { b: 30 }, vorschau: "voll" } });
  assert.deepEqual(z.rufe.plan, [{ art: "klotz", p: { breite: 30 } }]);
  antwort = () => ({ plan: 1, info: [{ name: "Wand", wert: "2 mm" }], hinweise: ["eng"], vorschau: "umriss" });
  assert.deepEqual(await def.plan({ breite: 30 }), { ok: true, plan: { roh: 1, vorschau: "umriss" }, info: [{ name: "Wand", wert: "2 mm" }], hinweise: ["eng"] });
  antwort = () => {
    throw new PluginFehler("Zu schmal", { feld: "breite" });
  };
  assert.deepEqual(await def.plan({ breite: 30 }), { ok: false, fehler: "Zu schmal", feld: "breite" });
  antwort = () => {
    throw new PluginFehler("Zu schmal", { feld: "gibtsnicht" });
  };
  assert.deepEqual(await def.plan({ breite: 30 }), { ok: false, fehler: "Zu schmal" }, "ein Feld, das kein Parameter ist, fällt weg");
  antwort = () => {
    throw new PluginFehler("Das Plugin antwortet nicht.", { code: "gestoert" });
  };
  assert.deepEqual(await def.plan({ breite: 30 }), { ok: false, fehler: "Das Plugin antwortet nicht." });
  antwort = () => {
    throw new TypeError("kaputt");
  };
  await assert.rejects(Promise.resolve(def.plan({ breite: 30 })), TypeError, "andere Fehler laufen durch");
});

await test("bauen: Kern und Signal gehen an die Zelle, belegen nur für die Ergebnisse, Vorgaben je Teil", async () => {
  const bau: PluginBau = {
    teile: [
      { rolle: "kiste", name: "Kiste", handle: 11 },
      { rolle: "deckel", name: "Deckel", handle: 12, anordnung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 30, 1], druckbar: false, druckOben: [0, 0, -1] },
    ],
    info: [{ wert: "2 Teile" }],
    hinweise: ["Deckel liegt lose"],
  };
  const z = attrappe([], { bau: () => bau });
  const { def } = zellenErzeuger(z, b());
  const kern = { anfrage: async () => ({}) } as unknown as KernV2;
  const ab = new AbortController();
  const belegt: number[] = [];
  const o = { signal: ab.signal, cache: {}, belegen: (h: number) => void belegt.push(h) } as unknown as BauOptionen;
  const r = await def.bauen(kern, { roh: { b: 30 }, vorschau: "voll" }, o);
  assert.deepEqual(belegt, [11, 12]);
  assert.deepEqual(r, {
    teile: [
      { rolle: "kiste", name: "Kiste", handle: 11, anordnung: [...EINS], druckbar: true },
      { rolle: "deckel", name: "Deckel", handle: 12, anordnung: bau.teile[1].anordnung, druckbar: false, druckOben: [0, 0, -1] },
    ],
    info: [{ wert: "2 Teile" }],
    hinweise: ["Deckel liegt lose"],
  });
  assert.notEqual(r.teile[0].anordnung, EINS, "die Einheitsmatrix wird kopiert");
  assert.equal(z.rufe.bauen.length, 1);
  assert.equal(z.rufe.bauen[0].kern, kern);
  assert.equal(z.rufe.bauen[0].signal, ab.signal);
  assert.deepEqual(z.rufe.bauen[0].schluessel, ["cache", "fortschritt", "kern", "signal", "stufe"], "belegen bleibt im Kern");
  assert.equal(z.rufe.bauen[0].stufe, "voll");
  assert.deepEqual(z.rufe.bauen[0].plan, { b: 30 });
  // Fehler der Zelle laufen durch – belegt wird dann nichts
  const kaputt = zellenErzeuger(attrappe([], { bau: () => { throw new PluginFehler("abgebrochen", { code: "abgebrochen" }); } }), b()).def; // prettier-ignore
  belegt.length = 0;
  await assert.rejects(Promise.resolve(kaputt.bauen(kern, { roh: {}, vorschau: "voll" }, o)), PluginFehler);
  assert.deepEqual(belegt, []);
});

const stand = () => ({ befehle: alleBefehle(true).length, tasten: standardBelegung().length, erzeuger: erzeugerArten().length, plugins: angemeldetePlugins().length });

await test("anmelden: Erzeuger, Befehl, Ausführung, Skript-Hilfe und freie Taste – abmelden nimmt alles wieder weg", async () => {
  const vorher = stand();
  const z = attrappe([VOLL, b()]);
  const abmelden = await zellenPluginAnmelden(z);
  assert.deepEqual(stand(), { befehle: vorher.befehle + 2, tasten: vorher.tasten + 1, erzeuger: vorher.erzeuger + 2, plugins: vorher.plugins + 1 });
  assert.deepEqual(angemeldetePlugins().at(-1), { id: "probe", name: "Probe", befehle: ["erzeuger.probe.regalKiste", "erzeuger.probe.klotz"] });
  assert.equal(erzeugerDef("probe--regal-kiste")?.befehl, "erzeuger.probe.regalKiste");
  const k = befehl("erzeuger.probe.regalKiste");
  assert.equal(typeof k?.ausfuehren, "function");
  assert.equal(k?.skript?.beispiele.length, 1);
  assert.ok(Object.isFrozen(k?.skript), "die Skript-Hilfe ist eingefroren");
  assert.equal(nachschlagen(standardBelegung(), "Umschalt+F9", false), "erzeuger.probe.regalKiste");
  abmelden();
  assert.deepEqual(stand(), vorher);
  assert.equal(befehl("erzeuger.probe.regalKiste"), undefined);
  assert.equal(erzeugerDef("probe--klotz"), undefined);
  assert.equal(nachschlagen(standardBelegung(), "Umschalt+F9", false), null);
  abmelden(); // zweimal schadet nicht
  assert.deepEqual(stand(), vorher);
});

await test("anmelden: eine vergebene Taste fällt weg, der Befehl bleibt", async () => {
  const belegt = STANDARD.find((x) => x.ebene !== "befehl")!;
  const vorher = stand();
  const abmelden = await zellenPluginAnmelden(attrappe([b({ taste: belegt.taste })]));
  assert.deepEqual(stand(), { ...vorher, befehle: vorher.befehle + 1, erzeuger: vorher.erzeuger + 1, plugins: vorher.plugins + 1 });
  assert.equal(nachschlagen(standardBelegung(), belegt.taste, false), belegt.befehl);
  abmelden();
  assert.deepEqual(stand(), vorher);
});

await test("Zahl ohne Einheit, fester Hinweis, feste Info und eigene Hilfe des Plugins", () => {
  const e = zellenErzeuger(
    leer,
    b({
      parameter: { anteil: { typ: "zahl", start: 0.5, min: 0.15, max: 1, schritt: 0.01, regler: true, name: "Anteil" }, faktor: { typ: "zahl", start: 2 } },
      hinweis: "  Regler ändern, Enter übernimmt  ",
      info: [{ name: "Profil", wert: "Anteil des Nenn-Ø" }, { wert: "ohne Namen" }],
      hilfe: { ablauf: ["anteil als Ø-Anteil 0.15…1 ändern; fertig übernimmt"], hinweise: ["Alle = 1 ergibt den Zylinder."] },
    }),
  );
  const f = e.def.fragen!({ anteil: 0.7, faktor: 3 });
  assert.deepEqual(f.felder, [
    { id: "anteil", name: "Anteil", ort: "seite", art: "regler", min: 0.15, max: 1, schritt: 0.01, wert: 0.7 },
    { id: "faktor", name: "faktor", ort: "leiste", art: "zahl", wert: 3 },
  ]);
  assert.equal(f.hinweis, "Regler ändern, Enter übernimmt");
  assert.deepEqual(f.info, [{ name: "Profil", wert: "Anteil des Nenn-Ø" }, { wert: "ohne Namen" }]);
  assert.equal(e.def.schema.safeParse({ anteil: 0.1, faktor: 2 }).success, false);
  assert.equal(e.def.schema.safeParse({ anteil: 0.155, faktor: 2.5 }).success, true, "zahl ist nicht ganzzahlig");
  assert.deepEqual(e.skript.ablauf, ["anteil als Ø-Anteil 0.15…1 ändern; fertig übernimmt"]);
  assert.deepEqual(e.skript.hinweise, ["Alle = 1 ergibt den Zylinder.", "Erzeuger aus einem Plugin. Parameter ändern (Umschalt+E) baut ihn neu; Esc verwirft die Vorschau."]);
  assert.deepEqual(zellenErzeuger(leer, mitParam({ typ: "zahl", start: 1 })).skript.ablauf, ["x=<Zahl> ändern; fertig übernimmt"]);
  // ohne Angaben bleibt alles wie zuvor
  const ohne = ab().def.fragen!({ breite: 20 });
  assert.equal("hinweis" in ohne || "info" in ohne, false);
  wirft(() => ab({ hinweis: 7 }), /hinweis/);
  wirft(() => ab({ info: "x" }), /info/);
  wirft(() => ab({ info: [{ name: "ohne Wert" }] }), /info/);
  wirft(() => ab({ info: Array.from({ length: BRUECKE_GRENZEN.info + 1 }, () => ({ wert: "x" })) }), /info/);
  wirft(() => ab({ hilfe: [] }), /hilfe/);
  wirft(() => ab({ hilfe: { ablauf: "x" } }), /ablauf/);
  wirft(() => ab({ hilfe: { hinweise: [1] } }), /hinweise/);
});

await test("Herkunft: das Plugin steht am Erzeuger; Arten ausgezogener Erzeuger behält nur ihr Plugin, jedes andere bekommt den Namensraum", () => {
  assert.deepEqual(ab().def.plugin, { id: "probe", name: "Probe" });
  assert.deepEqual(zellenErzeuger(attrappe([], { id: "kiste", version: "1.2.0" }), b()).def.plugin, { id: "kiste", name: "Probe", version: "1.2.0" });
  assert.equal(ab({ art: "vase" }).def.art, "probe--vase", "ein anderes Plugin nennt eine Art „vase“: Namensraum, kein Streit");
  assert.equal(zellenErzeuger(attrappe([], { id: "vase" }), b({ art: "vase" })).def.art, "vase");
});

await test("anmelden: scheitert ganz – falsche Beschreibung, doppelte Art; gleiche Art in zwei Plugins: zwei Namensräume", async () => {
  const vorher = stand();
  await assert.rejects(zellenPluginAnmelden(attrappe([b(), mitParam({ typ: "liste", start: [] })])), /Listen-Parameter/);
  assert.deepEqual(stand(), vorher);
  await assert.rejects(zellenPluginAnmelden(attrappe([b(), b()])), /klotz/);
  assert.deepEqual(stand(), vorher);
  // „a--b“ (Trenner im Namensraum) ist keine Art – das ganze Plugin scheitert
  await assert.rejects(zellenPluginAnmelden(attrappe([b({ art: "a-b" }), b({ art: "a--b" })])), /Art eines Erzeugers/);
  assert.deepEqual(stand(), vorher);
  const erstes = await zellenPluginAnmelden(attrappe([b()]));
  const zweites = await zellenPluginAnmelden(attrappe([b()], { id: "zweites" }));
  assert.ok(erzeugerDef("zweites--klotz") && erzeugerDef("probe--klotz"), "gleiche Art, zwei Plugins: zwei Namensräume");
  zweites();
  assert.deepEqual(stand(), { ...vorher, befehle: vorher.befehle + 1, erzeuger: vorher.erzeuger + 1, plugins: vorher.plugins + 1 });
  erstes();
  assert.deepEqual(stand(), vorher);
  // Ein Plugin ohne Erzeuger ist erlaubt
  const leeres = await zellenPluginAnmelden(attrappe([]));
  assert.equal(stand().plugins, vorher.plugins + 1);
  leeres();
  assert.deepEqual(stand(), vorher);
});

await test("Namensraum: Plugins bekommen <id>--<art>, nur die ausgezogenen Arten (ALT_ARTEN) ihres Plugins bleiben; die Zelle hört ihre eigene", async () => {
  const fremd = (id: string) => attrappe([], { id, mitgeliefert: false });
  const kiste = fremd("kistenbau");
  const e = zellenErzeuger(kiste, b({ art: "kiste" }));
  assert.equal(e.def.art, "kistenbau--kiste");
  assert.equal(e.def.befehl, "erzeuger.kistenbau.kiste");
  assert.equal(e.katalog.id, e.def.befehl);
  assert.deepEqual(e.def.plugin, { id: "kistenbau", name: "Probe" });
  const plan = await e.def.plan({ breite: 20 });
  assert.equal(plan.ok, true);
  assert.deepEqual(kiste.rufe.plan.map((r) => r.art), ["kiste"], "die Zelle kennt ihre Art ohne Namensraum");
  assert.equal(zellenErzeuger(fremd("kiste"), b({ art: "kiste" })).def.art, "kiste--kiste", "auch wenn Art und Plugin gleich heißen");
  assert.equal(zellenErzeuger(attrappe([], { id: "kistenbau" }), b({ art: "kiste" })).def.art, "kistenbau--kiste", "auch mitgeliefert: mit Namensraum");
  assert.equal(zellenArt({ id: "a" }, "b"), "a--b");
  assert.equal(zellenArt({ id: "a", mitgeliefert: true }, "b"), "a--b");
  assert.equal(zellenArt({ id: "vase", mitgeliefert: true }, "vase"), "vase", "ausgezogene Art: ohne Namensraum");
  assert.equal(zellenArt({ id: "deko", mitgeliefert: true }, "kugel"), "deko--kugel", "trifft nie den Grundkörper „kugel“");
  assert.equal(zellenArt({ id: "vase" }, "vase"), "vase--vase", "nicht mitgeliefert: immer mit Namensraum");
  assert.equal(zellenBefehl("kisten-bau--box-hoch"), "erzeuger.kistenBau.boxHoch");
  // Eindeutig (Grenzfälle des Namensraums): verschiedene Paare ergeben nie dieselbe Art oder denselben Befehl
  const paare: [string, string][] = [["kisten", "bau-box"], ["kisten-bau", "box"], ["kiste", "kiste-gross"], ["kiste-gross", "kiste-gross"], ["kiste", "gross"], ["kiste-zwei", "a"], ["kistezwei", "a"], ["a-b", "x"], ["ab", "x"]];
  const arten = paare.map(([id, art]) => zellenArt({ id }, art));
  const befehle = arten.map(zellenBefehl);
  assert.equal(new Set(arten).size, paare.length, arten.join(" "));
  assert.equal(new Set(befehle).size, paare.length, befehle.join(" "));
  // Zu lang für eine Befehls-Kennung (64 Zeichen, daten/schema.ts)
  wirft(() => zellenErzeuger(fremd("a".repeat(40)), b({ art: "b".repeat(30) })), /zu langen Befehl/);
  // Dieselbe Art-Regel in Brücke, Leitung und Laufzeit der Zelle
  assert.equal(LEITUNG_ART.source, ART.source);
  assert.ok(readFileSync(new URL("../electron/zelle/laufzeit.js", import.meta.url), "utf8").includes(`const ART = /${ART.source}/;`), "laufzeit.js hat dieselbe Art-Regel");
  for (const art of ["3d", "-a", "a-", "A", "a_b", "a--b", "box-2", "a".repeat(49)]) wirft(() => zellenErzeuger(leer, b({ art })), /Art eines Erzeugers/);
  for (const art of ["a", "a1", "a-b", "m3-mutter", "a".repeat(48)]) assert.equal(zellenErzeuger(leer, b({ art })).def.art, `probe--${art}`);
});

await test("Zuordnung: ein Objekt eines anderen Plugins wird nie nachgerechnet – auch nicht von einem eingebauten Erzeuger", () => {
  const def = zellenErzeuger(attrappe([], { id: "neu", mitgeliefert: false }), b({ art: "klotz" })).def;
  erzeugerAnmelden(def);
  try {
    assert.equal(erzeugerLesbar({ art: "neu--klotz", version: 1, plugin: { id: "neu", name: "Neu" } }).ok, true);
    const fremd = erzeugerLesbar({ art: "neu--klotz", version: 1, plugin: { id: "alt", name: "Alt" } });
    assert.equal(fremd.ok, false);
    assert.equal(!fremd.ok && fremd.sperre, "plugin_fehlt");
    assert.match(!fremd.ok ? fremd.grund : "", /Plugin „Alt“ fehlt – nur lesbar \(die Art „neu--klotz“ gehört jetzt zu „Probe“\)/);
    assert.equal(erzeugerLesbar({ art: "neu--klotz", version: 1 }).ok, true, "ohne Plugin-Angabe: wie bisher");
  } finally {
    erzeugerAbmelden("neu--klotz");
  }
  // Ein eingebauter Erzeuger (ohne Plugin) unter einer Art, die ein Plugin-Objekt trägt: gesperrt statt nachgerechnet
  const eingebaut = { ...def, art: "ding", plugin: undefined };
  erzeugerAnmelden(eingebaut);
  try {
    const r = erzeugerLesbar({ art: "ding", version: 1, plugin: { id: "ding", name: "Ding" } });
    assert.equal(!r.ok && r.sperre, "plugin_fehlt");
    assert.equal(erzeugerLesbar({ art: "ding", version: 1 }).ok, true);
  } finally {
    erzeugerAbmelden("ding");
  }
});


// ── Stufen, Dialog nach den Werten, Teil-Cache ──

const PLATTE = (mehr: Record<string, unknown> = {}) =>
  b({
    art: "platte",
    hat: { ...hat, fragen: true },
    parameter: {
      n: { typ: "anzahl", start: 2, min: 1, max: 50, name: "Zellen", regler: true },
      art: { typ: "wahl", start: "duenn", werte: [{ wert: "duenn", name: "dünn" }, { wert: "boden", name: "mit Boden" }], taste: "a", ort: "leiste" },
      magnete: { typ: "schalter", start: false, taste: "m", name: "Magnete" },
      deckel: { typ: "schalter", start: true, name: "Deckel" },
      loch: { typ: "mm", start: 6.5, min: 5.8, max: 7.2, schritt: 0.05, startwert: true, abschnitt: "Passung", ort: "seite", platzhalter: "Ø" },
      masse: { typ: "text", start: "", max: 2000, versteckt: true },
      anpassung: { typ: "wahl", start: "fein", werte: ["fein", "spec", "fest"] },
    },
    ...mehr,
  });

await test("Dialog: fragen(p) versteckt, begrenzt, sperrt und benennt – nur für die Werte, zu denen der Plan kam", async () => {
  let ueber = (p: Parameter): unknown => ({
    hinweis: `Platte ${p.n}`,
    verstecken: p.magnete ? [] : ["loch"],
    felder: { n: { max: 10, platzhalter: "max 10" } },
    optionen: { magnete: { true: { gesperrt: p.art === "duenn", hinweis: "nur mit Boden" } }, anpassung: { fest: { versteckt: p.anpassung !== "fest" } } },
    info: [{ name: "Raster", wert: `${p.n} Zellen` }],
  });
  const z = attrappe([], { plan: (_a, p) => ({ plan: p, info: [], hinweise: [], vorschau: "voll", fragen: ueber(p as Parameter) }) });
  const { def, skript } = zellenErzeuger(z, PLATTE());
  const p0 = def.vorgaben();
  assert.equal(p0.masse, "", "versteckte Parameter haben ihre Vorgabe");
  assert.ok(!skript.ablauf.join().includes("masse"), "und stehen nicht in der Skript-Hilfe");
  // vor dem Plan: der feste Dialog – alles außer Verstecktem
  const fest = def.fragen!(p0);
  assert.deepEqual(fest.felder.map((f) => f.id), ["n", "deckel", "loch"]);
  assert.deepEqual(fest.gruppen!.map((g) => g.id), ["art", "magnete", "anpassung"]);
  assert.deepEqual(fest.felder[2], { id: "loch", name: "loch", ort: "seite", abschnitt: "Passung", art: "zahl", einheit: "mm", min: 5.8, max: 7.2, schritt: 0.05, platzhalter: "Ø", startwert: 6.5, wert: 6.5 });
  assert.deepEqual(fest.gruppen![0], { id: "art", name: "art", ort: "leiste", taste: "a", optionen: [{ wert: "duenn", name: "dünn", an: true }, { wert: "boden", name: "mit Boden", an: false }] });
  // nach dem Plan: die Überlagerung zu genau diesen Werten
  await def.plan(p0);
  const f = def.fragen!(p0);
  assert.equal(f.hinweis, "Platte 2");
  assert.deepEqual(f.felder.map((x) => x.id), ["n", "deckel"], "Magnetloch nur mit Magneten");
  assert.deepEqual([f.felder[0].min, f.felder[0].max, f.felder[0].platzhalter], [1, 10, "max 10"]);
  assert.deepEqual(f.gruppen!.find((g) => g.id === "magnete"), {
    id: "magnete", name: "Magnete", ort: "leiste", taste: "m",
    optionen: [{ wert: "true", name: "an", hinweis: "nur mit Boden", gesperrt: true, an: false }, { wert: "false", name: "aus", an: true }],
  }); // prettier-ignore
  assert.deepEqual(f.gruppen!.find((g) => g.id === "anpassung")!.optionen.map((o) => o.wert), ["fein", "spec"]);
  assert.deepEqual(f.info, [{ name: "Raster", wert: "2 Zellen" }]);
  // andere Werte ohne Plan: der feste Dialog (nie die Überlagerung fremder Werte)
  assert.equal(def.fragen!({ ...p0, n: 3 }).hinweis, undefined);
  // die gewählte Option bleibt sichtbar, auch wenn fragen(p) sie versteckt
  ueber = () => ({ optionen: { anpassung: { fest: { versteckt: true } } } });
  const p1 = { ...p0, anpassung: "fest" };
  await def.plan(p1);
  assert.deepEqual(def.fragen!(p1).gruppen!.find((g) => g.id === "anpassung")!.optionen.map((o) => [o.wert, o.an]), [["fein", false], ["spec", false], ["fest", true]]);
  // Schalter mit Taste: eine Wahl an/aus – die Antwort setzt den Wahrheitswert
  const r = antwortAnwenden(def, def.fragen!(p0), p0, { art: "wahl", gruppe: "magnete", wert: "true" });
  assert.ok(r.ok && r.p.magnete === true);
});

await test("Dialog: eine falsche Überlagerung lässt den Plan scheitern – mit Grund, auch in der Konsole", async () => {
  let ueber: unknown = {};
  const z = attrappe([], { id: "platten", plan: (_a, p) => ({ plan: p, info: [], hinweise: [], vorschau: "voll", fragen: ueber }) });
  const { def } = zellenErzeuger(z, PLATTE());
  konsoleLeeren("platten");
  for (const [roh, muster] of [
    [{ felder: { art: { max: 1 } } }, /felder: „art“ ist kein Zahl-Parameter/],
    [{ felder: { n: { min: 5, max: 2 } } }, /min liegt über max/],
    [{ unbekannt: 1 }, /„unbekannt“ kennt Formwerk nicht/],
    [{ optionen: { art: { gibts: {} } } }, /„gibts“ ist keiner der Werte/],
    [{ optionen: { deckel: { true: {} } } }, /„deckel“ ist keine Wahl/],
    [{ verstecken: ["gibts"] }, /verstecken: „gibts“ ist kein Parameter/],
    [{ optionen: { art: { duenn: { gesperrt: "ja" } } } }, /gesperrt ist ja \(true\) oder nein/],
    [[], /erwartet \{ hinweis/],
  ] as const) {
    ueber = roh;
    const r = await def.plan(def.vorgaben());
    assert.ok(!r.ok && muster.test(r.fehler), `${JSON.stringify(roh)} → ${r.ok ? "ok" : r.fehler}`);
  }
  assert.equal(konsole.value.platten?.length, 8);
  assert.match(konsole.value.platten![0].text, /Erzeuger „platte“, fragen\(p\)/);
});

await test("Tasten: ein Kleinbuchstabe, nicht doppelt, mit Stufen nicht V", () => {
  wirft(() => zellenErzeuger(leer, mitParam({ typ: "wahl", start: "a", werte: ["a", "b"], taste: "A" })), /taste ist ein Kleinbuchstabe/);
  wirft(() => zellenErzeuger(leer, mitParam({ typ: "schalter", start: true, taste: "ab" })), /taste ist ein Kleinbuchstabe/);
  wirft(() => zellenErzeuger(leer, b({ parameter: { a: { typ: "wahl", start: "x", werte: ["x"], taste: "q" }, c: { typ: "schalter", start: true, taste: "q" } } })), /doppelt belegt/);
  wirft(() => zellenErzeuger(leer, b({ stufen: true, parameter: { a: { typ: "schalter", start: true, taste: "v" } } })), /doppelt belegt.*Vorschau/);
  assert.equal(zellenErzeuger(leer, b({ parameter: { a: { typ: "schalter", start: true, taste: "v" } } })).def.art, "probe--klotz", "ohne Stufen ist V frei");
  wirft(() => zellenErzeuger(leer, mitParam({ typ: "mm", start: 1, platzhalter: 3 })), /platzhalter ist ein Text/);
  wirft(() => zellenErzeuger(leer, mitParam({ typ: "mm", start: 1, startwert: "ja" })), /startwert ist ja/);
  wirft(() => zellenErzeuger(leer, mitParam({ typ: "mm", start: 1, versteckt: 1 })), /versteckt ist ja/);
});

await test("Stufen: mit stufen läuft der Erzeuger durch die Vorschau-Hülle (erzeuger/stufen.ts), ohne nicht", () => {
  const mit = zellenErzeuger(leer, b({ stufen: true }));
  assert.equal(typeof Object.getOwnPropertyDescriptor(mit.def, "ausfuehren")?.get, "function", "ausfuehren als Getter der Hülle");
  assert.equal(typeof mit.def.ausfuehren, "function");
  const ohne = zellenErzeuger(leer, b());
  assert.equal(ohne.def.ausfuehren, undefined);
  assert.equal(typeof ohne.ausfuehrung, "function");
});

await test("Bau: Stufe und Fortschritt gehen an die Zelle; Cache-Schlüssel im Namensraum des Erzeugers; geliehene Körper belegt nur der Cache", async () => {
  const bau: PluginBau = { teile: [{ rolle: "a", name: "A", handle: 21, geliehen: true }, { rolle: "b", name: "B", handle: 21, geliehen: true }, { rolle: "c", name: "C", handle: 22 }], info: [], hinweise: [] };
  const z = attrappe([], { id: "kisten", mitgeliefert: false, bau: () => bau });
  const { def } = zellenErzeuger(z, b());
  const schluessel: string[] = [];
  const cache = { werkzeug: async () => 5, teil: async (s: string) => (schluessel.push(s), 6) } as unknown as TeilCache;
  const belegt: number[] = [];
  const o = { signal: new AbortController().signal, cache, belegen: (h: number) => void belegt.push(h) } as unknown as BauOptionen;
  const r = await def.bauen({} as KernV2, { roh: 1, vorschau: "voll" }, o);
  assert.deepEqual(r.teile.map((t) => t.handle), [21, 21, 22], "ein Körper darf mehreren Teilen gehören");
  assert.deepEqual(belegt, [22]);
  const ruf = z.rufe.bauen[0];
  assert.equal(ruf.stufe, "voll");
  assert.equal(typeof ruf.fortschritt, "function");
  assert.equal(await ruf.cache!.teil("fuss", async () => 1), 6);
  assert.equal(await ruf.cache!.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [1, 1, 1] }), 5);
  assert.deepEqual(schluessel, ["zelle:kisten:0:klotz|fuss"], "Präfix mit Code-Stand (ohne Angabe 0)");
});

await test("Felder: einheit: false am Feld, Einheit in der Überlagerung; Befehls-Kennung des eingebauten Vorgängers; lange Hilfetexte", async () => {
  const z = attrappe([], { plan: (_a, p) => ({ plan: p, info: [], hinweise: [], vorschau: "voll", fragen: (p as Parameter).mm ? { felder: { hoehe: { einheit: "mm", name: "Höhe", min: 7 } } } : { felder: { hoehe: { einheit: null } } } }) });
  const desc = b({
    hat: { ...hat, fragen: true },
    parameter: { nx: { typ: "anzahl", start: 2, min: 1, max: 100, einheit: false, name: "Breite (Zellen)" }, hoehe: { typ: "mm", start: 3, name: "Höhe (u)" }, mm: { typ: "schalter", start: false } },
    hilfe: { hinweise: ["x".repeat(900)] },
  });
  const { def, skript } = zellenErzeuger(z, desc);
  const fest = def.fragen!(def.vorgaben());
  assert.equal(fest.felder[0].einheit, undefined, "anzahl ohne „×“");
  assert.equal(fest.felder[1].einheit, "mm");
  await def.plan(def.vorgaben());
  assert.equal(def.fragen!(def.vorgaben()).felder[1].einheit, undefined, "Überlagerung null: ohne Einheit");
  const p = { ...def.vorgaben(), mm: true };
  await def.plan(p);
  assert.deepEqual([def.fragen!(p).felder[1].einheit, def.fragen!(p).felder[1].name, def.fragen!(p).felder[1].min], ["mm", "Höhe", 7]);
  assert.equal(skript.hinweise?.[0].length, 900, "Hilfetexte bis 1000 Zeichen");
  wirft(() => zellenErzeuger(leer, mitParam({ typ: "anzahl", start: 1, einheit: true })), /einheit kennt nur false/);
  // ALT_ARTEN: das mitgelieferte Gridfinity behält gridfinity.behaelter; derselbe Name als fremdes Plugin nicht
  assert.equal(zellenBefehlFuer({ id: "gridfinity", mitgeliefert: true }, "gridfinity-behaelter"), "gridfinity.behaelter");
  assert.equal(zellenBefehlFuer({ id: "gridfinity", mitgeliefert: true }, "gridfinity-grundplatte"), "gridfinity.grundplatte");
  assert.equal(zellenBefehlFuer({ id: "gridfinity" }, "gridfinity-behaelter"), "erzeuger.gridfinity.gridfinityBehaelter");
  assert.equal(zellenBefehlFuer({ id: "vase", mitgeliefert: true }, "vase"), "erzeuger.vase");
  assert.equal(zellenErzeuger(attrappe([], { id: "gridfinity" }), b({ art: "gridfinity-behaelter" })).katalog.id, "gridfinity.behaelter");
  assert.equal(zellenErzeuger(attrappe([], { id: "andere" }), b({ art: "gridfinity-behaelter" })).def.art, "andere--gridfinity-behaelter", "die Art gehört Gridfinity – ein anderes Plugin bekommt den Namensraum");
});

await test("Prüfung: Cache-Schlüssel tragen den Code-Stand; fragen(p) ohne Plan wird nachgeladen; Stufen brauchen einen Parameter, „vorschau“ ist vergeben", async () => {
  // Code-Stand: nach einem Code-Tausch nimmt der laufende Befehl keine Körper des alten Codes
  let stand = 0;
  const schluessel: string[] = [];
  const bau: PluginBau = { teile: [{ rolle: "a", name: "A", handle: 1 }], info: [], hinweise: [] };
  const zc = Object.defineProperty(attrappe([], { id: "kisten", mitgeliefert: false, bau: () => bau }), "codeStand", { get: () => stand }) as ReturnType<typeof attrappe> & { readonly codeStand: number };
  const { def } = zellenErzeuger(zc, b());
  const cache = { werkzeug: async () => 5, teil: async (sch: string) => (schluessel.push(sch), 6) } as unknown as TeilCache;
  const o = { signal: new AbortController().signal, cache, belegen: () => {} } as unknown as BauOptionen;
  for (const n of [0, 1]) {
    stand = n;
    await def.bauen({} as KernV2, { roh: 1, vorschau: "voll" }, o);
    await zc.rufe.bauen.at(-1)!.cache!.teil("fuss", async () => 1);
  }
  assert.deepEqual(schluessel, ["zelle:kisten:0:klotz|fuss", "zelle:kisten:1:klotz|fuss"]);
  // fragen nachladen: Werte ohne Plan (ein Objekt der Szene) – erst der feste Dialog, dann die Überlagerung der Zelle
  let fragenRufe = 0;
  let antwort: unknown = { hinweis: "nachgeladen", verstecken: ["loch"] };
  const zf = Object.assign(attrappe([], { id: "platten" }), {
    async fragen(_art: string, _p: unknown) {
      fragenRufe++;
      if (antwort instanceof Error) throw antwort;
      return antwort;
    },
  });
  const pdef = zellenErzeuger(zf, PLATTE()).def;
  const p = { ...pdef.vorgaben(), n: 7 };
  const vorher = zellenFragenStand.value;
  assert.equal(pdef.fragen!(p).hinweis, undefined, "zuerst der feste Dialog");
  assert.equal(pdef.fragen!(p).hinweis, undefined);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fragenRufe, 1, "ein Ruf je Wertesatz, auch bei mehreren Lesern");
  assert.ok(zellenFragenStand.value > vorher, "Leser zeichnen neu");
  const f = pdef.fragen!(p);
  assert.equal(f.hinweis, "nachgeladen");
  assert.ok(!f.felder.some((x) => x.id === "loch"));
  // eine falsche Überlagerung: Konsole, fester Dialog, kein neuer Ruf für diese Werte
  antwort = { unbekannt: 1 };
  konsoleLeeren("platten");
  const q = { ...p, n: 8 };
  pdef.fragen!(q);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(pdef.fragen!(q).hinweis, undefined);
  assert.match(konsoleVon("platten").at(-1)?.text ?? "", /kennt Formwerk nicht/);
  antwort = new PluginFehler("weg");
  const r = { ...p, n: 9 };
  pdef.fragen!(r);
  await new Promise((r) => setTimeout(r, 10));
  pdef.fragen!(r);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fragenRufe, 3, "nach einem Fehler kein zweiter Versuch für dieselben Werte");
  // Nach einem Code-Tausch gilt keine Überlagerung des alten Codes: wieder der feste Dialog, dann neu geholt
  let zStand = 0;
  let zAntwort = "alt";
  const zs = Object.defineProperty(Object.assign(attrappe([], { id: "tausch" }), { fragen: async () => ({ hinweis: zAntwort }) }), "codeStand", { get: () => zStand });
  const tdef = zellenErzeuger(zs, PLATTE()).def;
  const tp = tdef.vorgaben();
  tdef.fragen!(tp);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tdef.fragen!(tp).hinweis, "alt");
  zStand = 1;
  zAntwort = "neu";
  assert.equal(tdef.fragen!(tp).hinweis, undefined, "nach dem Tausch nicht mehr die alte Überlagerung");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tdef.fragen!(tp).hinweis, "neu");
  // Stufen
  wirft(() => zellenErzeuger(leer, b({ stufen: true, parameter: {} })), /stufen braucht mindestens einen Parameter/);
  wirft(() => zellenErzeuger(leer, b({ stufen: true, parameter: { vorschau: { typ: "schalter", start: true } } })), /„vorschau“ ist mit stufen vergeben/);
  assert.equal(zellenErzeuger(leer, b({ parameter: { vorschau: { typ: "schalter", start: true } } })).def.art, "probe--klotz", "ohne Stufen frei");
});

await test("Konsole: eine Plugin-Id wie „constructor“ trifft nie Object.prototype (Prüfung)", () => {
  assert.deepEqual(konsoleVon("constructor"), []);
  konsoleSchreiben("constructor", { art: "start", text: "kaputt" });
  konsoleSchreiben("constructor", { art: "plan", text: "noch einmal" });
  assert.deepEqual(konsoleVon("constructor").map((e) => e.text), ["kaputt", "noch einmal"]);
  assert.deepEqual(konsoleVon("tostring"), []);
  konsoleLeeren("constructor");
  assert.deepEqual(konsoleVon("constructor"), []);
});

await test("Prüfung: ein später ergänzter Parameter – gespeicherte Objekte ohne den Schlüssel bekommen den Startwert statt „nur lesbar“", () => {
  const { def } = zellenErzeuger(leer, b({ parameter: { breite: { typ: "mm", start: 20, min: 1 }, deckel: { typ: "schalter", start: false }, form: { typ: "wahl", start: "rund", werte: ["rund", "eckig"] } } }));
  const r = parameterLesen(def, { version: 1, parameter: { breite: 30 } });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.ok && r.p, { breite: 30, deckel: false, form: "rund" });
  // Vorhandene Werte prüft das Schema weiter
  const falsch = parameterLesen(def, { version: 1, parameter: { breite: 0 } });
  assert.ok(!falsch.ok && /breite/.test(falsch.grund));
});

await test("Prüfung: Werte unabhängig von der Schlüsselreihenfolge gleich; Absagen (fw.fehler) nicht in der Konsole; Überlagerungen ohne Nachlade-Schleife", async () => {
  assert.equal(gleicheWerte({ a: 1, b: "x", c: true }, { c: true, b: "x", a: 1 }), true, "alte Reihenfolge aus einem Projekt vor dem Umzug");
  assert.equal(gleicheWerte({ a: 1, b: 2 }, { a: 1, b: 3 }), false);
  assert.equal(gleicheWerte({ a: 1 }, { a: 1, b: 2 }), false);
  assert.equal(gleicheWerte({ a: 1, b: 2 }, { a: 1, c: 2 }), false);
  konsoleLeeren("absage");
  konsoleFehler("absage", "plan", new PluginFehler("Zu schmal", { nutzer: true }));
  konsoleFehler("absage", "plan", new PluginFehler("Programmfehler (plugin.js:3)"));
  assert.deepEqual(konsoleVon("absage").map((e) => e.text), ["Programmfehler (plugin.js:3)"]);
  // Mehr Wertesätze, als der Speicher hält: verdrängte holt die Brücke nicht gleich wieder (keine Schleife)
  let rufe = 0;
  const z = Object.assign(attrappe([], { id: "viele" }), { fragen: async () => (rufe++, { hinweis: "h" }) });
  const def = zellenErzeuger(z, PLATTE()).def;
  const p0 = def.vorgaben();
  for (let i = 0; i < 1100; i += 8) {
    for (let j = i; j < Math.min(i + 8, 1100); j++) def.fragen!({ ...p0, n: (j % 50) + 1, loch: 5.8 + j / 1000 });
    await new Promise((r) => setTimeout(r, 2));
  }
  const nachErstem = rufe;
  assert.equal(nachErstem, 1100, "jeder Wertesatz einmal");
  for (let j = 0; j < 1100; j++) def.fragen!({ ...p0, n: (j % 50) + 1, loch: 5.8 + j / 1000 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rufe, nachErstem, "verdrängte Wertesätze werden in der Pause nicht neu geholt");
});

await test("Zahl mit Auswahl: Feld und Wahl gleichen Namens, Taste, Überlagerung; die Wahl setzt die Zahl", async () => {
  const passung = { typ: "mm", start: 0, min: -0.5, max: 0.5, schritt: 0.05, taste: "p", auswahl: [{ wert: -0.1, name: "fester", hinweis: "−0,1 mm" }, { wert: 0, name: "Sitz" }, { wert: 0.1 }] };
  const { def } = zellenErzeuger(leer, b({ parameter: { breite: { typ: "mm", start: 20, min: 1 }, passung } }));
  const f = def.fragen!(def.vorgaben());
  assert.deepEqual(f.felder.map((x) => x.id), ["breite", "passung"], "das Zahlfeld bleibt");
  const g = f.gruppen?.find((x) => x.id === "passung");
  assert.ok(g, "dazu die Wahl gleichen Namens");
  assert.equal(g!.taste, "p");
  assert.deepEqual(g!.optionen.map((o) => [o.wert, o.name, !!o.an]), [["-0.1", "fester", false], ["0", "Sitz", true], ["0.1", "0,1", false]]);
  // Die Wahl setzt die Zahl; ein Zwischenwert lässt keine Option an
  const r = antwortAnwenden(def, f, def.vorgaben(), { art: "wahl", gruppe: "passung", wert: "-0.1" });
  assert.ok(r.ok);
  assert.equal(r.ok && r.p.passung, -0.1);
  const zwischen = def.fragen!({ ...def.vorgaben(), passung: 0.05 }).gruppen!.find((x) => x.id === "passung")!;
  assert.ok(zwischen.optionen.every((o) => !o.an), "0,05 ist keine Auswahl");
  // Überlagerung: Optionen der Auswahl sperren/umbenennen wie bei einer Wahl
  const z = attrappe([], { plan: (_a, p) => ({ plan: p, info: [], hinweise: [], vorschau: "voll", fragen: { optionen: { passung: { "0.1": { gesperrt: true, hinweis: "zu locker" } } } } }) });
  const mit = zellenErzeuger(z, b({ hat: { ...hat, fragen: true }, parameter: { passung } })).def;
  await mit.plan(mit.vorgaben());
  const o = mit.fragen!(mit.vorgaben()).gruppen!.find((x) => x.id === "passung")!.optionen.find((x) => x.wert === "0.1")!;
  assert.deepEqual([o.gesperrt, o.hinweis], [true, "zu locker"]);
  // Falsche Beschreibungen
  wirft(() => zellenErzeuger(leer, mitParam({ ...passung, auswahl: [] })), /auswahl ist eine Liste mit 1 bis 20/);
  wirft(() => zellenErzeuger(leer, mitParam({ ...passung, auswahl: [{ wert: 1 }] })), /außerhalb von min und max/);
  wirft(() => zellenErzeuger(leer, mitParam({ ...passung, auswahl: [{ wert: 0 }, { wert: 0 }] })), /doppelt in der Auswahl/);
  wirft(() => zellenErzeuger(leer, mitParam({ typ: "anzahl", start: 1, auswahl: [{ wert: 1.5 }] })), /ganze Auswahlwerte/);
  wirft(() => zellenErzeuger(leer, mitParam({ typ: "mm", start: 1, taste: "p" })), /Taste gibt es bei Zahlen nur mit auswahl/);
  wirft(() => zellenErzeuger(leer, b({ parameter: { passung, art2: { typ: "wahl", start: "a", werte: ["a", "b"], taste: "p" } } })), /Taste „p“ doppelt belegt: Gruppe „passung“/);
});

await test("normalisieren: Teiländerungen geprüft, unbekannte Schlüssel abgelehnt, nichts geändert = dasselbe Objekt; planen nennt die Werte", async () => {
  const parameter = { vorlage: { typ: "wahl", start: "m", werte: ["s", "m", "frei"] }, vorlageAngewandt: { typ: "text", start: "m", versteckt: true }, breite: { typ: "mm", start: 30, min: 1, max: 100 } };
  const MASS: Record<string, number> = { s: 10, m: 30 };
  let antwort: (p: Record<string, unknown>) => unknown = (p) => (p.vorlage !== p.vorlageAngewandt ? { vorlageAngewandt: p.vorlage, ...(MASS[p.vorlage as string] && { breite: MASS[p.vorlage as string] }) } : null);
  const rufe: unknown[] = [];
  const z: ZellenSeite = { ...attrappe([]), normalisieren: async (_art, p) => (rufe.push(p), antwort(p as Record<string, unknown>)) };
  assert.equal(zellenErzeuger(z, b({ parameter })).def.normalisieren, undefined, "ohne hat.normalisieren keiner");
  const { def } = zellenErzeuger(z, b({ hat: { ...hat, normalisieren: true }, parameter }));
  const p0 = def.vorgaben();
  assert.equal(await def.normalisieren!(p0), p0, "nichts zu tun: dasselbe Objekt");
  // Die Leitung lässt jeden gültigen Wertesatz als Antwort durch: der größte (alle Parameter Text in voller Länge, lange
  // Schlüssel) liegt unter ihrer Grenze (mit der Grenze von fragen(p) scheiterte er früher)
  const groesster = Object.fromEntries(Array.from({ length: BRUECKE_GRENZEN.parameter }, (_, i) => [`${"k".repeat(60)}${String(i).padStart(4, "0")}`, "x".repeat(BRUECKE_GRENZEN.text)]));
  assert.ok(datenLaenge(groesster, NORMAL_MAX) < NORMAL_MAX / 2, "NORMAL_MAX deckt BRUECKE_GRENZEN mit Abstand");
  const s = await def.normalisieren!({ ...p0, vorlage: "s" });
  assert.deepEqual(s, { vorlage: "s", vorlageAngewandt: "s", breite: 10 });
  assert.equal(await def.normalisieren!(s), s, "idempotent");
  // planen: angeglichene Werte in `werte`, ohne Änderung keine
  const r = await planen(def, { ...p0, vorlage: "s" });
  assert.ok(r.ok && r.werte);
  assert.deepEqual(r.ok && r.werte, s);
  assert.deepEqual(r.ok && (r.plan as { roh: unknown }).roh, s, "geplant wird mit den angeglichenen Werten");
  const ohne = await planen(def, p0);
  assert.ok(ohne.ok && ohne.werte === undefined);
  // Falsches aus der Zelle
  antwort = () => ({ fremd: 1 });
  assert.match(((await planen(def, p0)) as { fehler: string }).fehler, /„fremd“ ist kein Parameter/);
  antwort = () => ({ breite: 500 });
  const zuGross = await planen(def, p0);
  assert.ok(!zuGross.ok);
  assert.equal(!zuGross.ok && zuGross.feld, "breite", "Schemafehler nennt das Feld");
  antwort = () => 7;
  assert.match(((await planen(def, p0)) as { fehler: string }).fehler, /erwartet die geänderten Werte/);
  // Absage des Plugins (fw.fehler mit Feld) wird zur Absage mit Feld
  antwort = () => {
    throw new PluginFehler("Vorlage S passt nicht", { feld: "vorlage", nutzer: true });
  };
  const absage = await planen(def, p0);
  assert.ok(!absage.ok);
  assert.equal(!absage.ok && absage.fehler, "Vorlage S passt nicht");
  assert.equal(!absage.ok && absage.feld, "vorlage");
});

console.log(`bruecke-test: ${n}/${n} grün`);
