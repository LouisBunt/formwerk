// Bearbeiten-Oberfläche (verwaiste Merkmale, Kontextknöpfe): erzeuger/bearbeiten.ts rein und mit Kern. Abnahme: Umschalt+E
// öffnet den Erzeuger,
// der Outliner-Doppelklick ebenso; skaliertes Objekt → Meldung (nichts startet, kein Schritt); verwaistes Merkmal
// sichtbar und löschbar (ein Schritt, Undo stellt her); Kontextknöpfe in fester Reihenfolge mit dem Ziel im Knopf. Seit
// 0.8.6 (druckerfrei) ohne Druckhilfen und Passproben. Sollwerte analytisch (Quadervolumen,
// π r² t), nie aus dem Code selbst.
//   node scripts/bearbeiten-test.ts               → rein + Kern (WASM), danach Kern nativ (eigener Prozess)
//   node scripts/bearbeiten-test.ts --kern=nativ  → rein + Kern (fwkern)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { effect } from "@preact/signals";
import { z } from "zod";
import { kernSetzen, laden, rueckgaengig, schrittName, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Antwort, anforderung, antworten, type Kontext, meldung, starten } from "../src/befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { EINHEIT, type Erzeuger, type Merkmal } from "../src/daten/schema.ts";
import { erzeugerAusfuehrung, erzeugerBearbeitenAusfuehrung } from "../src/erzeuger/ablauf.ts";
import {
  auswahlKnoepfe,
  bearbeitenAnmelden,
  einstieg,
  erzeugerZeile,
  merkmalBedienungAbmelden,
  merkmalBedienungAnmelden,
  merkmalLoeschen,
  merkmalNeuPlatzieren,
  merkmalZeilen,
  outlinerDoppelklick,
  outlinerMarke,
  parameterAendern,
  VERWAIST,
} from "../src/erzeuger/bearbeiten.ts";
import { erzeugerAnmelden, GESPIEGELT, SKALIERT } from "../src/erzeuger/registry.ts";
import type { BeliebigerErzeuger, Bezug, ErzeugerDef } from "../src/erzeuger/typen.ts";
import type { Anfragen, Art, Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { handlesVon, leereSzene, leererZustand, mitObjekt, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { EINS, laenge, mal, minus, plus, skalierung, verschiebung } from "../src/werkzeuge/mathe.ts";
import { merkmalArtAnmelden, merkmaleNachrechnen } from "../src/werkzeuge/merkmale.ts";
import { transformAnmelden } from "../src/werkzeuge/transform.ts";
import { eigentumEinrichten } from "../src/werkzeuge/werkzeugbau.ts";
import { vorgabenMerken } from "../src/zustand/einstellungen.ts";

const kernArg = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1];
const kernArt = kernArg ?? "wasm";

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (ist: number, soll: number, rel = 1e-6) => Math.abs(ist - soll) <= 1e-9 + rel * Math.abs(soll);
const istNahe = (ist: number, soll: number, was: string, rel = 1e-6) => assert.ok(nahe(ist, soll, rel), `${was}: ist ${ist}, soll ${soll}`);
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
// Meldungstext (über peek: nach „meldung.value = null“ engt TS sonst auf null ein)
const meldText = () => (meldung.peek() as { text: string } | null)?.text ?? "";

type K = Extract<SzObjekt, { art: "koerper" }>;
const koerper = (id: string, handle: Handle, extra: Partial<K> = {}): K => ({ id, name: id, art: "koerper", handle, platzierung: [...EINHEIT], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...extra });
const szeneAus = (...os: SzObjekt[]): Szene => os.reduce((s, o) => mitObjekt(s, o), leereSzene());
const zustandAus = (auswahl: string[], ...os: SzObjekt[]) => ({ szene: szeneAus(...os), auswahl: { objekte: auswahl, teile: [] } });

// ── Test-Erzeuger „pruefquader“: Quader breite × tiefe × hoehe mit Bezugsflächen rechts und oben; ohneRechts nimmt die
// Rolle „rechts“ weg (ein Merkmal dort wird verwaist) ─────────────────────────────────────────────────────────
const PSchema = z.object({ breite: z.number().min(5).max(300), tiefe: z.number().min(5).max(300), hoehe: z.number().min(2).max(100), ohneRechts: z.boolean() });
type PP = z.infer<typeof PSchema>;
const NORMALE: Record<string, Vec3> = { rechts: [1, 0, 0], oben: [0, 0, 1] };
const rahmenVon = (p: PP): Record<string, Bezug["rahmen"]> => ({
  rechts: { ursprung: [p.breite, 0, 0], u: [0, 1, 0], v: [0, 0, 1] }, // n = u × v = +X
  oben: { ursprung: [0, 0, p.hoehe], u: [1, 0, 0], v: [0, 1, 0] },
});
const PROBE: ErzeugerDef<PP, PP> = {
  art: "pruefquader",
  version: 1,
  befehl: "test.pruefquader",
  name: "Prüfquader",
  schema: PSchema,
  vorgaben: () => ({ breite: 30, tiefe: 20, hoehe: 10, ohneRechts: false }),
  plan: (p) => ({ ok: true, plan: p }),
  bauen: async (kern, p, o) => {
    const h = await o.cache.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [p.breite, p.tiefe, p.hoehe] });
    const i = await kern.anfrage("info", { handle: h }, { signal: o.signal });
    const r = rahmenVon(p);
    const bezuege: Bezug[] = [];
    for (const rolle of ["rechts", "oben"]) {
      if (rolle === "rechts" && p.ohneRechts) continue;
      const tag = i.flaechen.find((f) => f.ebene && laenge(minus(f.ebene.normale, NORMALE[rolle])) < 1e-9)!.tag;
      bezuege.push({ rolle, tag, rahmen: r[rolle] });
    }
    return { teile: [{ rolle: "kasten", name: "Prüfquader", handle: h, anordnung: EINS, druckbar: true, bezuege }], info: [], hinweise: [] };
  },
  fragen: () => ({
    felder: [
      { id: "breite", name: "Breite", einheit: "mm" },
      { id: "tiefe", name: "Tiefe", einheit: "mm" },
      { id: "hoehe", name: "Höhe", einheit: "mm" },
    ],
  }),
};
const PROBE_DEF = PROBE as unknown as BeliebigerErzeuger;
const probeErzeuger = (p: Partial<PP> = {}, extra: Partial<Erzeuger> = {}): Erzeuger => ({ art: "pruefquader", version: 1, parameter: { breite: 30, tiefe: 20, hoehe: 10, ohneRechts: false, ...p }, ...extra });

// Merkmal-Art „r2loch“ (nur Test): Sackloch r, Tiefe `tiefe` längs −achse; Werkzeug ragt 0,5 mm aus der Fläche
merkmalArtAnmelden({
  art: "r2loch",
  werkzeuge: (m, orte) => orte.map((o) => ({ art: "zylinder", basis: plus(o.p, mal(o.achse, 0.5)), achse: mal(o.achse, -1), radius: m.parameter.r as number, hoehe: (o.tiefe ?? 1) + 0.5, rolle: "schaft" })),
});
const loch = (r: number, t: number) => Math.PI * r * r * t;
// Loch r 2, Tiefe 4 in der rechten Wand bei (u, v) = (10, 5) – am 30 × 20 × 10-Quader also bei (30, 10, 5), Achse +X
const MERKMAL: Merkmal = {
  id: "m1",
  art: "r2loch",
  version: 1,
  parameter: { r: 2 },
  orte: [{ p: [30, 10, 5], achse: [1, 0, 0], x: [0, 1, 0], tiefe: 4, anker: { bezug: "rechts", u: 10, v: 5, richtung: [0, 0, 1] } }],
  flaechen: [],
};

// ── Umgebung ────────────────────────────────────────────────────────────────────────────────────────────────
katalogAnmelden();
grundwerkzeugeAnmelden();
transformAnmelden(); // Vereinen/Abziehen/Schneiden (verbinden.ts) und Aufs Bett
erzeugerAnmelden(PROBE);
befehlAnmelden({ id: PROBE.befehl, name: PROBE.name, suchbegriffe: [], gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "□", beschreibung: "Test-Erzeuger" });
ausfuehrungSetzen(PROBE.befehl, erzeugerAusfuehrung(PROBE_DEF));
bearbeitenAnmelden();

// ══ 1. rein ═════════════════════════════════════════════════════════════════════════════════════════════════

await test("Anmelden: Umschalt+E = Ausführung aus dem Erzeuger-Rahmen, merkmal.entfernen ist intern (nicht in Suche/Fern), Skript-Hilfe bleibt", () => {
  assert.equal(befehl("erzeuger.bearbeiten")?.ausfuehren, erzeugerBearbeitenAusfuehrung);
  assert.equal(befehl("erzeuger.bearbeiten")?.skript?.stattdessen, "erzeuger.setzen");
  const m = befehl("merkmal.entfernen");
  assert.ok(m?.ausfuehren && m.intern && m.nichtInLeiste);
  bearbeitenAnmelden(); // zweimal: nichts doppelt
});

await test("Erzeuger-Zeile: Name, Kurzfassung aus den Leistenfeldern, Satz; skaliert/gespiegelt/neuer/unbekannt gesperrt mit Grund; flach → keine", () => {
  const o = koerper("a", 1, { name: "Kasten", erzeuger: probeErzeuger() });
  const s = szeneAus(o);
  const e = erzeugerZeile(s, o)!;
  assert.deepEqual({ ...e, satz: e.satz }, { art: "pruefquader", name: "Prüfquader", kurz: "Breite 30 · Tiefe 20 · Höhe 10", bearbeitbar: true, grund: null, satz: null, pluginFehlt: null });
  // skaliert: gesperrt (mit Grund), die Werte stehen trotzdem da
  const sk = koerper("a", 1, { name: "Kasten", erzeuger: probeErzeuger(), platzierung: skalierung(2) });
  const es = erzeugerZeile(szeneAus(sk), sk)!;
  assert.equal(es.bearbeitbar, false);
  assert.ok(es.grund?.includes(SKALIERT), es.grund ?? "");
  assert.equal(es.kurz, "Breite 30 · Tiefe 20 · Höhe 10");
  const sp = koerper("a", 1, { name: "Kasten", erzeuger: probeErzeuger(), platzierung: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
  assert.ok(erzeugerZeile(szeneAus(sp), sp)!.grund?.includes(GESPIEGELT));
  // verschoben und um Z gedreht: weiter bearbeitbar (Platzierung ist nicht Geometrie)
  const vg = koerper("a", 1, { erzeuger: probeErzeuger(), platzierung: verschiebung([40, 5, 0]) });
  assert.equal(erzeugerZeile(szeneAus(vg), vg)!.bearbeitbar, true);
  // neuere Version: nur lesbar, keine Kurzfassung (Schema unbekannt)
  const nv = koerper("a", 1, { erzeuger: probeErzeuger({}, { version: 7 }) });
  const en = erzeugerZeile(szeneAus(nv), nv)!;
  assert.equal(en.bearbeitbar, false);
  assert.match(en.grund ?? "", /neuerer Formwerk-Version/);
  assert.equal(en.kurz, "");
  // unbekannte Art: die Art als Name
  const ua = koerper("a", 1, { erzeuger: { art: "zukunft", version: 1, parameter: {} } });
  assert.equal(erzeugerZeile(szeneAus(ua), ua)!.name, "zukunft");
  // flach: keine Erzeuger-Zeile
  assert.equal(erzeugerZeile(s, koerper("f", 1)), null);
  // eigene Kurzfassung der Definition (Eurorack: „8 TE · 6 Bauteile“) hat Vorrang
  const mitKurz = { ...PROBE, art: "r2kurz", befehl: "test.r2kurz", kurz: (p: PP) => `${p.breite} × ${p.tiefe} × ${p.hoehe}` };
  erzeugerAnmelden(mitKurz as ErzeugerDef<PP, PP>);
  const ok2 = koerper("k", 1, { erzeuger: { ...probeErzeuger(), art: "r2kurz" } });
  assert.equal(erzeugerZeile(szeneAus(ok2), ok2)!.kurz, "30 × 20 × 10");
});

await test("Erzeuger-Zeile: Satz nennt die Mitglieder, ein gelöschter Partner steht in den Hinweisen", () => {
  const satz = (rolle: string, partner: string[]) => probeErzeuger({}, { satz: { id: "s1", rolle, partner } });
  const b = koerper("b", 1, { name: "Boden", erzeuger: satz("boden", ["d", "weg"]) });
  const d = koerper("d", 2, { name: "Deckel", erzeuger: satz("deckel", ["b"]) });
  const e = erzeugerZeile(szeneAus(b, d), b)!;
  assert.deepEqual(e.satz?.teile.map((t) => `${t.name}:${t.rolle}`), ["Boden:boden", "Deckel:deckel"]);
  assert.match(e.satz!.hinweise.join(" "), /gelöscht/);
});

await test("Einstieg und Outliner-Marke: Erzeuger ✎, gesperrt blass mit Grund, verwaist !, flach ohne", () => {
  const a = koerper("a", 1, { name: "Kasten", erzeuger: probeErzeuger() });
  const sk = koerper("s", 2, { name: "Groß", erzeuger: probeErzeuger(), platzierung: skalierung(1.5) });
  const f = koerper("f", 3, { name: "Flach" });
  const v = koerper("v", 5, { name: "Mit Loch", basisHandle: 5, merkmale: [{ ...MERKMAL, verwaist: true }] });
  const s = szeneAus(a, sk, f, v);
  assert.deepEqual(einstieg(s, "a"), { art: "erzeuger", id: "a" });
  const g = einstieg(s, "s");
  assert.ok(g.art === "gesperrt" && g.grund.includes(SKALIERT));
  assert.deepEqual(einstieg(s, "f"), { art: "nichts", id: "f", grund: "„Flach“ ist nicht parametrisch – nur direkt bearbeitbar" }); // Werkstatt-Wort („Geführt“: „hat keine Maße zum Ändern“)
  assert.equal(einstieg(s, "fehlt").art, "nichts");
  assert.deepEqual(outlinerMarke(s, a), { zeichen: "✎", titel: "Prüfquader – Doppelklick: Parameter ändern", warn: false, gesperrt: false });
  assert.equal(outlinerMarke(s, sk)?.gesperrt, true);
  assert.equal(outlinerMarke(s, f), null);
  assert.deepEqual([outlinerMarke(s, v)?.zeichen, outlinerMarke(s, v)?.warn], ["!", true]);
});

await test("Merkmale: verwaist sichtbar mit „neu platzieren oder löschen“; Neu platzieren nur mit angemeldeter Funktion", () => {
  const o = koerper("v", 5, { name: "Kasten", basisHandle: 5, merkmale: [{ ...MERKMAL, verwaist: true }, { ...MERKMAL, id: "m2", orte: [MERKMAL.orte[0], MERKMAL.orte[0]] }] });
  const [m1, m2] = merkmalZeilen(o);
  assert.deepEqual([m1.verwaist, m1.text, m1.loeschen, m1.orte], [true, VERWAIST, null, 1]);
  assert.match(m1.neuPlatzieren ?? "", /Neu platzieren kommt mit der Funktion für „r2loch“/);
  assert.deepEqual([m2.verwaist, m2.text, m2.orte, m2.neuPlatzieren], [false, "aktiv", 2, "nicht verwaist"]);
  assert.match(m2.loeschen ?? "", /nur verwaiste/);
  assert.deepEqual(merkmalZeilen(koerper("x", 1)), []);
  const gerufen: string[] = [];
  merkmalBedienungAnmelden({ art: "r2loch", name: "Testloch", neuPlatzieren: (ob, m) => void gerufen.push(`${ob}/${m}`) });
  laden(zustandAus([], o));
  const [n1] = merkmalZeilen(o);
  assert.deepEqual([n1.name, n1.neuPlatzieren], ["Testloch", null]);
  merkmalNeuPlatzieren("v", "m1");
  merkmalNeuPlatzieren("v", "m2"); // nicht verwaist: nur Meldung
  assert.deepEqual(gerufen, ["v/m1"]);
  merkmalBedienungAbmelden("r2loch");
  merkmalBedienungAnmelden({ art: "r2loch", name: "Testloch" }); // für die Kern-Tests: Name ohne Neu platzieren
});

await test("Kontextleiste: ab zwei Körpern Vereinen, Abziehen von ‚Ziel‘, Schneiden vorn; mit einem Körper keine Booleans", () => {
  const a = koerper("a", 1, { name: "A" });
  const b = koerper("b", 2, { name: "B" });
  const c = koerper("c", 3, { name: "C" });
  const ids = (k: ReturnType<typeof auswahlKnoepfe>) => k.map((x) => x.id);
  // ein Körper: nichts, was zwei braucht – Verschieben, Drehen … nach Rang
  const eins = auswahlKnoepfe(zustandAus(["a"], a, b));
  assert.ok(eins.length > 0 && eins.length <= 9);
  for (const id of ["koerper.vereinen", "koerper.abziehen", "koerper.schneiden", "koerper.boolean"]) assert.ok(!ids(eins).includes(id), `${id} bei einem Körper`);
  assert.equal(eins[0].id, "transform.verschieben");
  // zwei und drei Körper: Kombinieren vorn, Ziel = der erste; danach Anordnen nach Rang, nichts nur für einen Körper
  const zwei = auswahlKnoepfe(zustandAus(["b", "a"], a, b));
  assert.deepEqual(ids(zwei).slice(0, 3), ["koerper.vereinen", "koerper.abziehen", "koerper.schneiden"]);
  assert.deepEqual(zwei.slice(0, 3).map((x) => x.name), ["Vereinen", "Abziehen von ‚B‘", "Schneiden"]);
  const rest = ids(zwei).slice(3);
  assert.deepEqual(rest.filter((id) => ["transform.verschieben", "transform.drehen", "transform.aufBett"].includes(id)), ["transform.verschieben", "transform.drehen", "transform.aufBett"]);
  for (const id of ["transform.skalieren", "koerper.bohrung", "bearbeiten.schale", "bearbeiten.ausschnitt"]) assert.ok(!rest.includes(id), `${id} bei zwei Körpern`);
  assert.equal(rest.at(-1), "transform.aufBett");
  assert.ok(zwei.every((x) => x.gesperrt === undefined));
  assert.equal(auswahlKnoepfe(zustandAus(["c", "a", "b"], a, b, c))[1].name, "Abziehen von ‚C‘");
  // Gruppieren steht an seinem Rang, sobald es den Befehl gibt
  befehlAnmelden({ id: "auswahl.gruppieren", name: "Gruppieren", suchbegriffe: [], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "anordnen", kontext: { rang: 4, wenn: ["mehrere"] }, symbol: "▣", beschreibung: "Test" });
  ausfuehrungSetzen("auswahl.gruppieren", async () => {});
  assert.deepEqual(ids(auswahlKnoepfe(zustandAus(["a", "b"], a, b))).slice(0, 5), ["koerper.vereinen", "koerper.abziehen", "koerper.schneiden", "auswahl.gruppieren", "transform.verschieben"]);
  // Körper mit Erzeuger: „Parameter ändern“ vorn – gesperrt (skaliert) mit Grund
  const e = koerper("e", 4, { name: "E", erzeuger: probeErzeuger() });
  assert.deepEqual([auswahlKnoepfe(zustandAus(["e"], e))[0].id, auswahlKnoepfe(zustandAus(["e"], e))[0].name], ["erzeuger.bearbeiten", "Parameter ändern"]);
  const skaliert = koerper("f", 5, { name: "F", erzeuger: probeErzeuger(), platzierung: skalierung(2) });
  assert.match(auswahlKnoepfe(zustandAus(["f"], skaliert))[0].gesperrt ?? "", /skaliert/);
});

// ══ 2. Kern ═════════════════════════════════════════════════════════════════════════════════════════════════
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden();
const kern: KernV2 = { anfrage: <A extends Art>(art: A, daten: Anfragen[A], o?: Parameters<KernV2["anfrage"]>[2]) => roh.anfrage(art, daten, o) };
kernSetzen(kern);
const gesehen = new Set<Handle>(); // Obermenge von Szene ∪ Verlauf: die Eigentumsregel gibt nie etwas davon frei
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
console.log(`Kern: ${kernArt}`);

async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 10000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldText() ?? "–"})`);
    await schlaf(2);
  }
}
const fertig: Antwort = { art: "fertig" };
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const objekt = (id: string) => zustand.value.szene.objekte.get(id) as K;
const volumen = async (h: Handle) => (await kern.anfrage("info", { handle: h })).volumen;
const waehlen = (ids: string[]) => uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: ids, teile: [] } }, true);
// Einen Lauf bis zu seinem Ende bedienen (die Antworten der Reihe nach)
async function bedienen(lauf: Promise<unknown> | null, ...liste: Antwort[]) {
  assert.ok(lauf, "kein Lauf gestartet");
  for (const a of liste) {
    const f = await warteAuf(() => anforderung.value, "Anforderung");
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  return lauf;
}
befehlAnmelden({ id: "test.aufbau", name: "Aufbau", suchbegriffe: [], gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "·", beschreibung: "Test" });
ausfuehrungSetzen("test.aufbau", (k: Kontext) => (k.parameter as (k: Kontext) => Promise<void>)(k));
async function imBefehl(f: (k: Kontext) => Promise<void>) {
  const r = await starten("test.aufbau", { parameter: f });
  assert.equal(r.status, "fertig", `Aufbau: ${r.meldung ?? ""}`);
}
// Neue Prüfquader 30 × 20 × 10 über ihren Befehl („zuletzt benutzt“ dafür zurückgesetzt); liefert die Id
async function neueProbe(): Promise<string> {
  laden(leererZustand());
  vorgabenMerken(PROBE.befehl, { breite: 30, tiefe: 20, hoehe: 10, ohneRechts: false });
  const r = (await bedienen(starten(PROBE.befehl), fertig)) as { status: string; schritte?: string[] };
  assert.equal(r.status, "fertig");
  const ids = [...zustand.value.szene.objekte.keys()];
  assert.equal(ids.length, 1);
  istNahe(await volumen(objekt(ids[0]).handle), 30 * 20 * 10, "neue Probe");
  return ids[0];
}

await test(`[${kernArt}] „Parameter ändern“ (c) und Umschalt+E (b) öffnen den Erzeuger: vorbelegt, Enter = EIN Schritt, Id bleibt; unverändert = kein Schritt`, async () => {
  const id = await neueProbe();
  waehlen([id]);
  const vorher = schrittName.value.zurueck;
  // (c) Knopf in den Eigenschaften
  const lauf = parameterAendern(id);
  const f = await warteAuf(() => anforderung.value, "Frage");
  assert.equal(aktiv.value?.id, "erzeuger.bearbeiten");
  assert.equal(f.hinweis, "Prüfquader bearbeiten – Werte ändern, Enter übernimmt");
  assert.deepEqual(f.felder.map((x) => x.wert), [30, 20, 10], "Felder zeigen die aktuellen Werte");
  await bedienen(lauf, tippen(45, 20, 10), fertig);
  assert.equal(schrittName.value.zurueck, "Prüfquader geändert");
  assert.deepEqual([...zustand.value.szene.objekte.keys()], [id], "Id bleibt, kein zweites Objekt");
  istNahe(await volumen(objekt(id).handle), 45 * 20 * 10, "nach Parameter ändern");
  // (b) Umschalt+E = Befehl erzeuger.bearbeiten auf der Auswahl; Enter ohne Änderung: kein Schritt
  const r = (await bedienen(starten("erzeuger.bearbeiten"), fertig)) as { schritte?: string[] };
  assert.deepEqual(r.schritte ?? [], []);
  assert.notEqual(vorher, schrittName.value.zurueck);
  assert.equal(schrittName.value.zurueck, "Prüfquader geändert");
});

await test(`[${kernArt}] Outliner-Doppelklick (d) öffnet den Erzeuger; Esc lässt nichts zurück`, async () => {
  const id = await neueProbe();
  const szene = zustand.value.szene;
  const lauf = outlinerDoppelklick(id);
  const f = await warteAuf(() => anforderung.value, "Frage");
  assert.match(f.hinweis, /^Prüfquader bearbeiten/);
  antworten(tippen(50, 20, 10)); // Vorschau rechnet …
  await warteAuf(() => anforderung.value && anforderung.value !== f, "Frage nach der Antwort");
  abbrechen("nutzer"); // … Esc
  await lauf;
  assert.equal(aktiv.value, null);
  assert.equal(zustand.value.szene, szene, "Szene unverändert");
  istNahe(await volumen(objekt(id).handle), 30 * 20 * 10, "nach Esc");
});

await test(`[${kernArt}] Skaliertes Objekt → Meldung „skaliert – …“ über Doppelklick, Umschalt+E und Knopf; nichts startet, kein Schritt`, async () => {
  const id = await neueProbe();
  uebernehmen("Skalieren", { szene: mitObjekt(zustand.value.szene, { ...objekt(id), platzierung: skalierung(2) }), auswahl: { objekte: [id], teile: [] } });
  const z0 = zustand.value;
  const schritt = schrittName.value.zurueck;
  meldung.value = null;
  assert.equal(outlinerDoppelklick(id), null, "Doppelklick startet nichts");
  assert.ok(meldText().includes(SKALIERT), meldText());
  assert.equal(aktiv.value, null);
  meldung.value = null;
  assert.equal(parameterAendern(id), null);
  assert.ok(meldText().includes(SKALIERT));
  meldung.value = null;
  const r = await starten("erzeuger.bearbeiten"); // Umschalt+E
  assert.equal(r.status, "fertig");
  assert.deepEqual(r.schritte ?? [], []);
  assert.ok(meldText().includes(SKALIERT), meldText());
  assert.equal(zustand.value, z0);
  assert.equal(schrittName.value.zurueck, schritt);
});

await test(`[${kernArt}] Verwaistes Merkmal: sichtbar, löschbar als EIN Schritt (Handle bleibt), Undo stellt her; aktive löscht der Befehl nicht`, async () => {
  const id = await neueProbe();
  // Merkmal an der rechten Wand anlegen (Anker im Rahmen „rechts“), wie es eine Merkmal-Funktion täte
  await imBefehl(async (k) => {
    const o = objekt(id);
    const i = await k.kern.anfrage("info", { handle: o.handle });
    const tag = i.flaechen.find((f) => f.ebene && laenge(minus(f.ebene.normale, [1, 0, 0])) < 1e-9)!.tag;
    const r = await merkmaleNachrechnen(k.kern, { basis: o.handle, merkmale: [MERKMAL], bezuege: [{ rolle: "rechts", tag, rahmen: rahmenVon({ breite: 30, tiefe: 20, hoehe: 10, ohneRechts: false }).rechts }], belegen: (h) => k.belegen(h) });
    k.uebernehmen("Merkmal", { szene: mitObjekt(k.zustand().szene, { ...o, handle: r.handle, basisHandle: o.handle, merkmale: r.merkmale }), auswahl: { objekte: [id], teile: [] } });
  });
  istNahe(await volumen(objekt(id).handle), 6000 - loch(2, 4), "mit Loch");
  assert.equal(merkmalZeilen(objekt(id))[0].verwaist, false);
  // Bezugsrolle weg (Erzeuger ohne „rechts“) → verwaist: nicht abgezogen, Daten erhalten
  const s = await starten(PROBE.befehl, { parameter: { setzen: { id, parameter: { ohneRechts: true } } } });
  assert.equal(s.status, "fertig", s.meldung);
  const o = objekt(id);
  const [m] = merkmalZeilen(o);
  assert.deepEqual([m.verwaist, m.text, m.name], [true, VERWAIST, "Testloch"]);
  assert.equal(outlinerMarke(zustand.value.szene, o)?.warn, true);
  istNahe(await volumen(o.handle), 6000, "verwaist = nicht abgezogen");
  // löschen: EIN Schritt, Handle unverändert, Merkmale und basis weg
  const handle = o.handle;
  const r = await merkmalLoeschen(id, "m1");
  assert.equal(r?.status, "fertig", r?.meldung);
  assert.deepEqual(r?.schritte, ["Merkmal „Testloch“ gelöscht"]);
  const neu = objekt(id);
  assert.equal(neu.handle, handle);
  assert.equal(neu.merkmale, undefined);
  assert.equal(neu.basisHandle, undefined);
  assert.equal(neu.erzeuger?.art, "pruefquader", "Erzeuger bleibt");
  assert.deepEqual(merkmalZeilen(neu), []);
  istNahe(await volumen(neu.handle), 6000, "nach Löschen");
  // Undo stellt das verwaiste Merkmal wieder her
  assert.ok(rueckgaengig());
  assert.equal(objekt(id).merkmale?.[0].verwaist, true);
  assert.equal(objekt(id).basisHandle, handle);
  // ein aktives Merkmal löscht der Befehl nicht (das änderte Geometrie und Tags)
  const s2 = await starten(PROBE.befehl, { parameter: { setzen: { id, parameter: { ohneRechts: false } } } });
  assert.equal(s2.status, "fertig");
  assert.equal(objekt(id).merkmale?.[0].verwaist, undefined, "wieder aktiv");
  const vorher = zustand.value;
  const r2 = await merkmalLoeschen(id, "m1");
  assert.equal(r2?.status, "fehler");
  assert.match(r2?.meldung ?? "", /nicht verwaist/);
  assert.equal(zustand.value, vorher);
  // ohne Parameter, unbekanntes Objekt oder Merkmal: Fehler, nichts geändert
  for (const p of [undefined, { objekt: "fehlt", merkmal: "m1" }, { objekt: id, merkmal: "fehlt" }]) {
    const x = await starten("merkmal.entfernen", { parameter: p });
    assert.equal(x.status, "fehler", JSON.stringify(p));
    assert.equal(zustand.value, vorher);
  }
});

await test(`[${kernArt}] Kontextknopf „Abziehen von ‚A‘“ führt sofort aus – 20³-Würfel mit 10 mm Überlappung → 4000, Ziel bleibt`, async () => {
  laden(leererZustand());
  await imBefehl(async (k) => {
    const q = async (x: number) => {
      const h = (await k.kern.anfrage("primitiv", { def: { art: "quader", ecke: [x, 0, 0], groesse: [20, 20, 20] } })).koerper;
      k.belegen(h);
      return h;
    };
    const a = koerper("a", await q(0), { name: "A" });
    const b = koerper("b", await q(10), { name: "B" });
    k.uebernehmen("Aufbau", { szene: szeneAus(a, b), auswahl: { objekte: ["a", "b"], teile: [] } });
  });
  const k = auswahlKnoepfe(zustand.value);
  assert.equal(k[1].name, "Abziehen von ‚A‘");
  const r = await starten(k[1].id); // der Klick: nutzerStarten(id) ohne Fragen
  assert.equal(r.status, "fertig", r.meldung);
  assert.deepEqual([...zustand.value.szene.objekte.keys()], ["a"]);
  istNahe(await volumen(objekt("a").handle), 8000 - 4000, "A − B");
  assert.equal(objekt("a").name, "A");
});

console.log(`\nAlle ${n} Bearbeiten-Tests bestanden (Kern: ${kernArt}).`);

if (!kernArg) {
  const addon = fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
  if (process.env.FORMWERK_OHNE_NATIV === "1") console.log("⚠ FORMWERK_OHNE_NATIV=1 – nativer Durchlauf übersprungen");
  else if (!existsSync(process.env.FW_ADDON_PATH ?? addon)) console.log("⚠ fwkern nicht gebaut (npm run build:kern) – nativer Durchlauf übersprungen");
  else {
    const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "--kern=nativ"], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
process.exit(0);
