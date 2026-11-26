// Schema-Tests: Projektformat 3 (2 über die Migration) und Einstellungen (src/daten/schema.ts, daten/migration.ts).
// Läuft mit `npm run test:schema`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import {
  BohrungVorgabenSchema, EINHEIT, EinstellungenSchema, einstellungenLesen, istListenJson, kanonischesJson, LISTEN_JSON_GRENZE, listenJson, masseOhneBezug,
  ohneAltlasten, PROJEKT_VERSION, ProjektFehler, projektPruefen, SKIZZEN_GRENZEN, skizzenModellFehler, VERWORFEN_GRENZE, verworfeneFelder, VORGABEN_GRENZEN,
} from "../src/daten/schema.ts";
import { migrationsText, projektMigrieren } from "../src/daten/migration.ts";
import { neuerHinweis, versionVergleichen } from "../src/daten/projektformat.ts";
import type { Info } from "../src/kern2/protokoll.ts";
import { anordnung } from "../src/app/ui/leisten.ts";
import { ANKER_KANTEN_MAX, ankerVon } from "../src/werkzeuge/punktanker.ts";
import { zeitBudget } from "./zeitbudget.ts";

const hash = "a".repeat(64);
const zeit = "2026-10-18T08:00:00Z";
const gut = {
  manifest: { format: "formwerk-projekt", version: 3, app: "Formwerk 0.8.6", kern: "wasm", erstellt: zeit, geaendert: zeit },
  objekte: [
    { id: "k1", name: "Halter", art: "koerper", shape: { hash, format: "brep-text", flaechenTags: [1, 2, 3], kantenTags: [4, 5] }, flaechenFarben: [[2, "#a78bfa"]], erzeuger: { art: "quader", parameter: { groesse: [10, 20, 30] } } },
    { id: "e1", name: "Ebene", art: "ebene", ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, gruppe: "g1" },
    { id: "m1", name: "Breite", art: "mass", massArt: "abstand", ziele: [{ objekt: "k1", tag: 1 }, { objekt: "k1", tag: 3 }], wert: 10, position: [5, -5, 0] },
    { id: "i1", name: "Kopie", art: "instanz", komponente: "c1", platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 40, 0, 0, 1] },
  ],
  gruppen: [{ id: "g1", name: "Hilfen" }],
  komponenten: [{ id: "c1", name: "Halter", objekte: ["k1"] }],
  variablen: [{ name: "wand", ausdruck: "2,4" }],
};

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));
const kaputt = (aenderung: (p: typeof gut) => unknown, text: RegExp) =>
  assert.throws(() => projektPruefen(aenderung(structuredClone(gut))), (e: Error) => e instanceof ProjektFehler && text.test(e.message));

test("gültiges Projekt mit Standardwerten", () => {
  const p = projektPruefen(gut);
  assert.equal(p.einheit, "mm");
  const k = p.objekte[0];
  assert.ok(k.art === "koerper" && k.druckbar && k.sichtbar && !k.gesperrt);
  assert.deepEqual(k.platzierung, EINHEIT);
});
test("falsche Version / Format abgelehnt", () => {
  kaputt((p) => ({ ...p, manifest: { ...p.manifest, version: 4 } }), /manifest\.version/);
  kaputt((p) => ({ ...p, manifest: { ...p.manifest, format: "x" } }), /manifest\.format/);
});
test("Matrix, Hash, Farbe, Tags geprüft", () => {
  kaputt((p) => ((p.objekte[3] as { platzierung: number[] }).platzierung = [1, 2, 3], p), /platzierung/);
  kaputt((p) => ((p.objekte[0] as { shape: { hash: string } }).shape.hash = "xyz", p), /hash/);
  kaputt((p) => ((p.objekte[0] as { flaechenFarben: unknown[] }).flaechenFarben = [[2, "violett"]], p), /flaechenFarben/);
  kaputt((p) => ((p.objekte[0] as { shape: { flaechenTags: number[] } }).shape.flaechenTags = [0], p), /flaechenTags/);
  kaputt((p) => ((p.objekte[2] as { position: unknown }).position = [0, 0, Number.NaN], p), /position/);
});
test("Verweise müssen aufgehen", () => {
  kaputt((p) => (p.objekte.push({ ...p.objekte[1] }), p), /doppelt/);
  kaputt((p) => ((p.objekte[1] as { gruppe: string }).gruppe = "fehlt", p), /Gruppe fehlt fehlt/);
  kaputt((p) => ((p.objekte[3] as { komponente: string }).komponente = "c9", p), /Komponente c9 fehlt/);
  kaputt((p) => ((p.objekte[2] as { ziele: { objekt: string }[] }).ziele[0].objekt = "weg", p), /Maß-Ziel weg/);
  kaputt((p) => (p.komponenten[0].objekte.push("weg"), p), /Objekt weg fehlt/);
  kaputt((p) => ({ ...p, gruppen: [{ id: "a", name: "A", eltern: "b" }, { id: "b", name: "B", eltern: "a" }] }), /Kreis/);
  kaputt((p) => (p.variablen.push({ name: "wand", ausdruck: "3" }), p), /Variablenname doppelt/);
  kaputt((p) => (p.variablen.push({ name: "2x", ausdruck: "3" }), p), /variablen/);
});
test("Tags, Hierarchie, Maße, Matrizen, Ebenen", () => {
  type O = Record<string, unknown> & { shape?: { flaechenTags: number[]; kantenTags: number[] } };
  const o = (p: typeof gut, i: number) => p.objekte[i] as unknown as O;
  kaputt((p) => ((o(p, 0).shape!.kantenTags = [1, 5]), p), /eindeutig/); // Kante 1 = Fläche 1
  kaputt((p) => ((o(p, 0).flaechenFarben = [[9, "#ffffff"]]), p), /unbekannte Fläche 9/);
  kaputt((p) => (p.komponenten.push({ ...p.komponenten[0] }), p), /Komponenten-Id doppelt/);
  kaputt((p) => (p.gruppen.push({ ...p.gruppen[0] }), p), /Gruppen-Id doppelt/);
  kaputt((p) => ({ ...p, gruppen: [{ id: "g1", name: "A", eltern: "nirgends" }] }), /Eltern nirgends fehlen/);
  kaputt((p) => (p.komponenten[0].objekte.push("i1"), p), /enthält sich selbst/); // c1 enthält Instanz von c1
  kaputt((p) => {
    p.objekte.push({ id: "i2", name: "B", art: "instanz", komponente: "c1" } as never);
    p.komponenten.push({ id: "c2", name: "C2", objekte: ["i1"] }); // c2 → c1 …
    p.komponenten[0].objekte.push("i3"); // … c1 → c2
    p.objekte.push({ id: "i3", name: "C", art: "instanz", komponente: "c2" } as never);
    return p;
  }, /enthält sich selbst/);
  kaputt((p) => ((o(p, 2).ziele = [{ objekt: "m1" }]), (o(p, 2).massArt = "radius"), p), /genau eine|sich selbst/);
  kaputt((p) => ((o(p, 2).ziele = [{ objekt: "k1", tag: 99 }, { objekt: "k1", tag: 1 }]), p), /Tag 99 gibt es an k1 nicht/);
  kaputt((p) => ((o(p, 2).wert = -3), p), /wert/);
  kaputt((p) => ((o(p, 2).massArt = "winkel"), (o(p, 2).wert = 400), p), /über 360/);
  kaputt((p) => ((o(p, 3).platzierung = new Array(16).fill(0)), p), /nicht affin/);
  kaputt((p) => ((o(p, 3).platzierung = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]), p), /nicht umkehrbar/);
  kaputt((p) => ((o(p, 1).ebene = { ursprung: [0, 0, 0], normale: [0, 0, 0], xRichtung: [1, 0, 0] }), p), /Einheitsvektoren/);
  kaputt((p) => ((o(p, 1).ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [0, 0, 1] }), p), /senkrecht/);
  // 1.1: Punktmaß mit Anker (Kanten-Tags) und Punkt + Fläche; ein Anker-Tag, den es nicht mehr gibt, lädt trotzdem
  // (das Maß zeigt „Bezug verloren“); eine unbekannte Anker-Art und leere Kanten nicht
  const anker = structuredClone(gut);
  o(anker, 2).ziele = [{ objekt: "k1", punkt: [0, 0, 0], anker: { art: "ecke", kanten: [4, 5, 77] } }, { objekt: "k1", tag: 1 }];
  const gelesen = projektPruefen(anker).objekte[2] as Extract<ReturnType<typeof projektPruefen>["objekte"][number], { art: "mass" }>;
  assert.deepEqual(gelesen.ziele[0].anker, { art: "ecke", kanten: [4, 5, 77] });
  o(anker, 2).ziele = [{ objekt: "k1", punkt: [0, 0, 0], verloren: true }, { objekt: "k1", punkt: [1, 0, 0], anker: { art: "zentrum", kanten: [4] } }];
  assert.equal((projektPruefen(anker).objekte[2] as typeof gelesen).ziele[0].verloren, true);
  kaputt((p) => ((o(p, 2).ziele = [{ objekt: "k1", punkt: [0, 0, 0], anker: { art: "flaeche", kanten: [4] } }, { objekt: "k1", tag: 1 }]), p), /anker|art|Invalid/i);
  kaputt((p) => ((o(p, 2).ziele = [{ objekt: "k1", punkt: [0, 0, 0], anker: { art: "ecke", kanten: [] } }, { objekt: "k1", tag: 1 }]), p), /kanten|Too small|>=1/i);
  // höchstens ANKER_KANTEN_MAX Kanten – dieselbe Grenze, die ankerVon einhält (Spitze mit 20 Kanten)
  const kanten = (n: number) => Array.from({ length: n }, (_, i) => i + 4);
  o(anker, 2).ziele = [{ objekt: "k1", punkt: [0, 0, 0], anker: { art: "ecke", kanten: kanten(ANKER_KANTEN_MAX) } }, { objekt: "k1", tag: 1 }];
  assert.equal((projektPruefen(anker).objekte[2] as typeof gelesen).ziele[0].anker!.kanten.length, 16);
  kaputt((p) => ((o(p, 2).ziele = [{ objekt: "k1", punkt: [0, 0, 0], anker: { art: "ecke", kanten: kanten(ANKER_KANTEN_MAX + 1) } }, { objekt: "k1", tag: 1 }]), p), /kanten|Too big|<=16/i);
  const spitze = ankerVon({ kanten: kanten(20).map((tag, j) => ({ tag, typ: "linie", laenge: 10, a: [0, 0, 10], b: [Math.cos(j), Math.sin(j), 0], mitte: [0, 0, 5] })) } as unknown as Info, [0, 0, 10]);
  assert.equal(spitze?.kanten.length, ANKER_KANTEN_MAX, "ankerVon nimmt höchstens die Grenze");
  // Ungleichmäßig skaliert ist in der Szene erlaubt
  const ok = structuredClone(gut);
  (ok.objekte[3] as unknown as O).platzierung = [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  projektPruefen(ok);
});
test("Einstellungen: Standard, Teilwerte, Kaputtes", () => {
  assert.equal(einstellungenLesen(undefined).raster, 1);
  const e = einstellungenLesen({ leistungsHud: true, maus: "blender" });
  assert.ok(e.leistungsHud && e.maus === "blender" && e.fangen);
  const teil = einstellungenLesen({ maus: "trackball", leistungsHud: true, raster: -1 }); // nur Kaputtes fällt zurück
  assert.ok(teil.maus === "formwerk" && teil.raster === 1 && teil.leistungsHud);
  assert.equal(einstellungenLesen("Unsinn").version, 2);
});
const BOHRUNG_STANDARD = {
  groesse: "M3", typ: "durchgang", passung: "normal", gewindeArt: "schneiden", ende: "wand", seite: "hier",
  mutter: false, mutterFlach: false, tropfen: "auto", opferschicht: true,
  // druckerfrei: Zugaben als Werte mit Startwert (daten/startwerte.ts) und „Zugaben aus (Normmaß)“
  zugabe: { loch: 0.2, kopf: 0.25, kopfTiefe: 0.2, sechskant: 0.25, mutterTiefe: 0.3, einschmelz: 0.1, kernloch: 0, opferschicht: 0.2 }, zugabenAus: false,
};
// druckerfrei (0.8.6): Druckerfelder alter Stände (Drucker, Material, Preset, Zugaben aus, Einmessliste) fallen beim
// Lesen still weg
const DRUCKER_FELDER = ["drucker", "material", "druckZugabenAus", "preset", "eingemessen"];
test("Einstellungen: Bohrungs-Vorgaben mit Standardwerten, keine Druckerfelder", () => {
  const e = einstellungenLesen(undefined);
  assert.deepEqual(e.bohrung, BOHRUNG_STANDARD);
  for (const k of DRUCKER_FELDER) assert.ok(!Object.hasOwn(e, k), k);
  // Alter Speicherstand ohne die neuen Felder: alte Werte bleiben, neue kommen dazu
  const alt = einstellungenLesen({ version: 1, leistungsHud: true, raster: 2, maus: "fusion" });
  assert.ok(alt.leistungsHud && alt.raster === 2 && alt.maus === "fusion");
  assert.deepEqual(alt.bohrung, BOHRUNG_STANDARD);
  // Gültige Werte kommen durch
  const gut = einstellungenLesen({ bohrung: { groesse: "M2.5", typ: "senkkopf", passung: "lose" } });
  assert.deepEqual(gut.bohrung, { ...BOHRUNG_STANDARD, groesse: "M2.5", typ: "senkkopf", passung: "lose" });
});
test("Einstellungen v2 mit drucker/eingemessen (0.8.x): gelesen, die Felder sind weg, der Rest bleibt", () => {
  const roh = {
    version: 2, raster: 2, drucker: "zaribo-cht0.5", material: "PETG", druckZugabenAus: true, preset: { "zaribo-cht0.5": "schlaf" },
    eingemessen: [{ name: "zugabe.bohrung", drucker: "zaribo-cht0.5", material: "PLA", preset: "standard", wert: 0.12, datum: "2026-10-20", quelle: "Lochlehre" }],
    befehlsVorgaben: { "koerper.bohrung": { groesse: "M4" } }, bohrung: { groesse: "M4" },
  };
  const e = einstellungenLesen(roh);
  for (const k of DRUCKER_FELDER) assert.ok(!Object.hasOwn(e, k), k);
  assert.ok(e.raster === 2 && e.bohrung.groesse === "M4");
  assert.deepEqual(e.befehlsVorgaben, { "koerper.bohrung": { groesse: "M4" } });
  assert.deepEqual(EinstellungenSchema.parse(e), e, "gespeichert wird ohne die alten Felder");
});
test("prefault: verschachtelte Blöcke bekommen ihre inneren Standardwerte (zod 4)", () => {
  // .default({}) hätte hier {} geliefert – darum .prefault({})
  assert.deepEqual(EinstellungenSchema.shape.bohrung.parse(undefined), BOHRUNG_STANDARD);
  assert.deepEqual(EinstellungenSchema.parse({}).bohrung, BOHRUNG_STANDARD);
  assert.deepEqual(BohrungVorgabenSchema.default({} as never).parse(undefined), {}, "Falle ist weg? Dann kann der Kommentar in schema.ts weg");
  assert.deepEqual(EinstellungenSchema.parse({ bohrung: { typ: "mutter" } }).bohrung, { ...BOHRUNG_STANDARD, typ: "mutter" });
});
test("Einstellungen: kaputte Unterfelder fallen einzeln zurück", () => {
  const e = einstellungenLesen({ bohrung: { groesse: "M7", typ: "senkkopf", passung: 3, tropfen: "an", mutter: "ja", unbekannt: 1 }, raster: 5 });
  assert.deepEqual(e.bohrung, { ...BOHRUNG_STANDARD, typ: "senkkopf", tropfen: "an" }); // nur M7, 3 und "ja" fallen zurück
  assert.equal(e.raster, 5);
  for (const kaputt of [null, "Unsinn", 42, [], [1, 2]]) assert.deepEqual(einstellungenLesen({ bohrung: kaputt }).bohrung, BOHRUNG_STANDARD, String(kaputt));
  // Ergebnis ist selbst wieder gültig (wird so gespeichert und beim nächsten Start gelesen)
  assert.deepEqual(EinstellungenSchema.parse(e), e);
  assert.deepEqual(einstellungenLesen(JSON.parse(JSON.stringify(e))), e);
});
test("Projekt: Format 3 – geschrieben wird 3, drucker/material gibt es nicht mehr", () => {
  assert.equal(PROJEKT_VERSION, 3);
  const p = projektPruefen({ ...gut, drucker: "bear-cht1.0", material: "PETG" });
  assert.ok(!Object.hasOwn(p, "drucker") && !Object.hasOwn(p, "material"), "fremde Felder fallen weg");
  // Format 2 nimmt projektPruefen nur über die Migration (0.8.x lehnt umgekehrt 3 ab)
  kaputt((p) => ({ ...p, manifest: { ...p.manifest, version: 2 } }), /beschädigt oder zu neu[\s\S]*manifest\.version/);
  kaputt((p) => ({ ...p, manifest: { ...p.manifest, version: 4 } }), /manifest\.version/);
});
test("Projekt: Format 2 (0.8.x) wird beim Lesen 3 – Drucker, Schnappschuss, Ohren und Proben weg", () => {
  const alt = {
    ...structuredClone(gut),
    manifest: { ...gut.manifest, version: 2, app: "Formwerk 0.8.0" },
    drucker: "zaribo-cht0.5", material: "PLA",
    objekte: [
      ...structuredClone(gut.objekte),
      {
        id: "g1", name: "Boden 1", art: "koerper", gruppe: "g1", shape: { hash, format: "brep-bin", flaechenTags: [1], kantenTags: [] }, drucker: "zaribo-cht0.5", material: "PLA",
        erzeuger: { art: "testart", version: 1, parameter: { spiel: 0 }, satz: { id: "s1", rolle: "boden", partner: ["p1"] }, profil: { drucker: "zaribo-cht0.5", material: "PLA", preset: "standard", zugabenAus: false, werte: { "passung.spielGehaeuse": 0.25 }, herkunft: {} } },
      },
      { id: "p1", name: "Probe 1", art: "koerper", shape: { hash, format: "brep-bin", flaechenTags: [1], kantenTags: [] }, druckbar: false, erzeuger: { art: "gehaeuse-probe", version: 1, parameter: {}, satz: { id: "s1", rolle: "probe", partner: ["g1"] } } },
      { id: "o1", name: "Brim-Ohren · Boden 1", art: "koerper", shape: { hash, format: "brep-bin", flaechenTags: [1], kantenTags: [] }, druckbar: false, druckhilfe: { an: "g1", veraltet: false } },
      { id: "z1", name: "Zylinder 1", art: "koerper", shape: { hash, format: "brep-bin", flaechenTags: [1], kantenTags: [] }, erzeuger: { art: "zylinder", version: 1, parameter: { radius: 5, hoehe: 10 } } },
    ],
  };
  // die Test-Art „testart“ v2 rechnet „0 = Profil“ in den Wert des Schnappschusses um
  const defVon = (art: string) => (art === "testart" ? { version: 2, migrieren: (p: Record<string, unknown>, _von: number, k?: { profil?: { werte: Record<string, number> } }) => ({ ...p, spiel: k?.profil?.werte["passung.spielGehaeuse"] ?? 0.2 }) } : undefined);
  const m = projektMigrieren(alt, defVon);
  assert.deepEqual([m.bericht.vonVersion, m.bericht.erzeuger, m.bericht.ohren, m.bericht.proben], [2, 1, 1, 1]);
  assert.equal(migrationsText(m.bericht), "Aus 0.8 übernommen: 1 Erzeuger umgestellt · 1 Brim-Ohren entfernt · 1 Probestück flach");
  const p = projektPruefen(m.roh);
  assert.equal(p.manifest.version, 3);
  const g1 = p.objekte.find((o) => o.id === "g1") as Record<string, unknown> & { erzeuger: Record<string, unknown> & { satz: { partner: string[] } } };
  assert.deepEqual([g1.erzeuger.version, g1.erzeuger.parameter, g1.erzeuger.satz.partner], [2, { spiel: 0.25 }, []]);
  assert.ok(!("profil" in g1.erzeuger) && !("drucker" in g1) && !("material" in g1));
  assert.ok(!p.objekte.some((o) => o.id === "o1"), "Brim-Ohren gelöscht");
  const p1 = p.objekte.find((o) => o.id === "p1") as Record<string, unknown>;
  assert.ok(p1 && !("erzeuger" in p1) && p1.name === "Probe 1", "Probestück flach, Name bleibt");
  assert.ok(!("erzeuger" in (p.objekte.find((o) => o.id === "z1") as Record<string, unknown>)), "Pseudo-Erzeuger zylinder v1 weg");
  assert.equal(alt.manifest.version, 2, "die Eingabe bleibt unverändert");
  // Format 3 kommt unverändert zurück, ohne Meldung
  const drei = projektMigrieren(structuredClone(gut), defVon);
  assert.deepEqual(drei.roh, gut);
  assert.equal(migrationsText(drei.bericht), null);
});

// ── Schema 2.1: Einstellungen ───────────────────────────────────────────────────────────────────────────
test("2.1 Einstellungen: neue Felder mit Standardwerten, alter Stand bleibt", () => {
  const e = einstellungenLesen(undefined);
  assert.deepEqual(e.befehlsVorgaben, {});
  assert.equal(e.oberflaeche.thema, undefined);
  assert.equal(e.oberflaeche.layout, undefined);
  // Stand von 0.4.0 (ohne die neuen Felder): alles bleibt, die neuen kommen leer dazu
  const alt = einstellungenLesen({ version: 1, raster: 2, drucker: "bear-cht1.0", material: "PETG", bohrung: { groesse: "M4" } });
  assert.ok(alt.raster === 2 && alt.bohrung.groesse === "M4");
  assert.deepEqual(alt.befehlsVorgaben, {});
});
test("2.1 Einstellungen: Befehls-Vorgaben – generisch, robust, begrenzt", () => {
  const e = einstellungenLesen({
    befehlsVorgaben: {
      "koerper.bohrung": { groesse: "M3", tiefe: 5, durch: true, ort: [1, 2, 3], liste: '{"v":1}', kaputt: { a: 1 }, "2x": 1, __proto__x: 1 },
      "druck.brimOhren": { radius: 6 },
      Falsch: { a: 1 }, // Befehls-Id beginnt groß
      "druck.leer": "kein Objekt",
    },
  });
  assert.deepEqual(e.befehlsVorgaben, { "koerper.bohrung": { groesse: "M3", tiefe: 5, durch: true, ort: [1, 2, 3], liste: '{"v":1}' }, "druck.brimOhren": { radius: 6 } });
  // „__proto__“ aus JSON wird nie zum Prototyp
  const p = einstellungenLesen(JSON.parse('{"befehlsVorgaben":{"__proto__":{"a":1},"koerper.bohrung":{"__proto__":1,"a":2}}}'));
  assert.deepEqual(Object.keys(p.befehlsVorgaben), ["koerper.bohrung"]);
  assert.deepEqual(p.befehlsVorgaben["koerper.bohrung"], { a: 2 });
  assert.equal(Object.getPrototypeOf(p.befehlsVorgaben), Object.prototype);
  // Gesamtgröße begrenzt: vorne fällt zuerst weg
  const gross = "x".repeat(60 * 1024);
  const v = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`test.b${i}`, { t: gross }]));
  const b = einstellungenLesen({ befehlsVorgaben: v }).befehlsVorgaben;
  assert.ok(JSON.stringify(b).length <= VORGABEN_GRENZEN.bytes, "unter der Grenze");
  assert.equal(Object.keys(b).at(-1), "test.b11", "die zuletzt angelegten bleiben");
  assert.ok(!("test.b0" in b));
  // zu langer Text (> 64 KB) fällt als Wert weg
  assert.deepEqual(einstellungenLesen({ befehlsVorgaben: { "a.b": { t: "x".repeat(LISTEN_JSON_GRENZE + 1), u: 1 } } }).befehlsVorgaben, { "a.b": { u: 1 } });
});
test("2.1 Einstellungen: Oberflächen-Speicher (Thema/Layout) versioniert und begrenzt", () => {
  const thema = { v: 1, daten: { vorlage: "zaribo", akzent: "#ff7a00", farben: { hintergrund: "#101010" }, liste: [1, "a", null, true] } };
  const e = einstellungenLesen({ oberflaeche: { thema, layout: { v: 2, daten: { panels: [{ id: "regler", dock: "rechts" }] } } } });
  assert.deepEqual(e.oberflaeche.thema, thema);
  assert.equal(e.oberflaeche.layout?.v, 2);
  // ein kaputtes Fach kostet nur dieses Fach
  const k = einstellungenLesen({ oberflaeche: { thema, layout: { v: 0, daten: {} } } });
  assert.deepEqual(k.oberflaeche.thema, thema);
  assert.equal(k.oberflaeche.layout, undefined);
  for (const kaputt of [{ v: 1 }, { v: 1.5, daten: 1 }, { v: 1, daten: { x: Number.POSITIVE_INFINITY } }, { v: 1, daten: { f: () => 1 } }, { v: 1, daten: "x".repeat(LISTEN_JSON_GRENZE) }])
    assert.equal(einstellungenLesen({ oberflaeche: { thema: kaputt } }).oberflaeche.thema, undefined, JSON.stringify(kaputt)?.slice(0, 40));
  let tief: unknown = 1;
  for (let i = 0; i < 40; i++) tief = [tief];
  assert.equal(einstellungenLesen({ oberflaeche: { thema: { v: 1, daten: tief } } }).oberflaeche.thema, undefined, "zu tief");
  for (const roh of [null, "x", [], 3]) assert.deepEqual(einstellungenLesen({ oberflaeche: roh }).oberflaeche, { thema: undefined, layout: undefined });
});
test("2.1 Einstellungen: Ergebnis ist selbst gültig und übersteht JSON", () => {
  const e = einstellungenLesen({
    befehlsVorgaben: { "druck.passprobe": { lage1: "umgedreht", rand: 2.5 } },
    oberflaeche: { thema: { v: 1, daten: { akzent: "#00ff00" } } },
  });
  assert.deepEqual(EinstellungenSchema.parse(e), e);
  assert.deepEqual(einstellungenLesen(JSON.parse(JSON.stringify(e))), e);
});

// ── Schema 2.1: Projekt ──────────────────────────────────────────────────────────────────────────────
const hashB = "b".repeat(64);
const hashN = "c".repeat(64);
const anker = { bezug: "wand-links", u: 10, v: 5, richtung: [0, 0, 1] };
const neu21 = () => ({
  ...structuredClone(gut),
  objekte: [
    ...structuredClone(gut.objekte),
    {
      id: "g1k", name: "Gehäuse", art: "koerper", gruppe: "g1",
      shape: { hash: hashB, format: "brep-bin", flaechenTags: [1, 2, 3, 7, 8], kantenTags: [4, 5] },
      basis: { hash, format: "brep-bin", flaechenTags: [1, 2, 3], kantenTags: [4, 5] },
      erzeuger: {
        art: "gehaeuse", version: 1, parameter: { breite: 80, oeffnungen: '{"liste":[],"v":1}' },
        satz: { id: "s1", rolle: "boden", partner: ["g1d"] },
        bezugsFlaechen: [{ tag: 2, rolle: "wand-links" }],
      },
      merkmale: [
        { id: "m1", art: "bohrung", version: 1, parameter: { groesse: "M3", d_schaft: 3.4 }, orte: [{ p: [0, 0, 10], achse: [0, 0, 1], x: [1, 0, 0], flaeche: 2, tiefe: 4, anker: structuredClone(anker) }], flaechen: [7, 8] },
        { id: "m2", art: "bohrung", parameter: { groesse: "M4" }, orte: [{ p: [5, 0, 10], achse: [0, 0, 1], x: [1, 0, 0] }], flaechen: [99], verwaist: true },
      ],
      druckbar: true, druckOben: [0, 0, -1], einheit: "pip-1",
      einlagen: [{ id: "e1", art: "magnet", mitte: [10, 10, 2], achse: [0, 0, 1], unten: -1, oben: 2, radius: 3.1, eingeschlossen: true, markierung: "aussen", paar: "p1", parameter: { groesse: "6x2" } }],
      flaechenFarben: [[7, "#ff0000"]],
    },
    { id: "o1", name: "Gehäuse-Partner", art: "koerper", shape: { hash, format: "brep-bin", flaechenTags: [1], kantenTags: [] }, druckbar: false, einheit: "pip-1" },
    { id: "n1", name: "Netz", art: "netz", netz: { hash: hashN, format: "netz-f32", punkte: 4, dreiecke: 4 }, druckOben: [0, 1, 0], einlagen: [{ id: "f1", art: "farbwechsel", ereignis: "farbwechsel", mitte: [0, 0, 3], achse: [0, 0, 1], unten: 0, oben: 0 }] },
  ],
});
test("2.1 Projekt: Roundtrip mit allen neuen Feldern", () => {
  const roh = neu21();
  const p = projektPruefen(roh);
  const g = p.objekte.find((o) => o.id === "g1k");
  assert.ok(g?.art === "koerper" && g.basis?.hash === hash && g.merkmale?.length === 2 && g.einheit === "pip-1");
  // druckerfrei: Druckerfelder (drucker, material, druckhilfe, Einlage.raster) gibt es nicht mehr – fremd, fallen beim
  // Prüfen weg
  const mitAlt = neu21();
  Object.assign(mitAlt.objekte.find((o) => o.id === "g1k")!, { drucker: "bear-0.4", material: "PLA", druckhilfe: { an: "o1", veraltet: false } });
  ((mitAlt.objekte.find((o) => o.id === "g1k") as { einlagen: Record<string, unknown>[] }).einlagen[0]).raster = { drucker: "zaribo-cht0.5", preset: "standard", schicht: 0.25, erste: 0.2 };
  const ga = projektPruefen(mitAlt).objekte.find((o) => o.id === "g1k") as Record<string, unknown> & { einlagen: Record<string, unknown>[] };
  for (const k of ["drucker", "material", "druckhilfe"]) assert.ok(!Object.hasOwn(ga, k), k);
  assert.ok(!Object.hasOwn(ga.einlagen[0], "raster"), "Einlage.raster");
  assert.equal(g.merkmale![1].version, 1, "Merkmal-Version mit Standard");
  assert.equal(g.einlagen![0].eingeschlossen, true);
  const n1 = p.objekte.find((o) => o.id === "n1");
  assert.ok(n1?.art === "netz" && n1.druckbar && n1.netz.dreiecke === 4 && n1.einlagen?.[0].ereignis === "farbwechsel");
  // wiedergelesen gleich, und die geschriebene Form liest sich wieder genauso
  const zurueck = JSON.parse(JSON.stringify(p));
  assert.deepEqual(projektPruefen(zurueck), p);
  assert.equal(JSON.stringify(projektPruefen(zurueck)), JSON.stringify(p), "auch die Reihenfolge der Schlüssel");
});
test("2.1 Projekt: unbekannte Erzeuger-Version lädt und bleibt bitgleich", () => {
  const roh = neu21();
  const zukunft = {
    zukunftsFeld: { tief: [1, { b: 2, a: 1 }] }, // fremdes Feld vorne
    parameter: { z: 1, a: "x", liste: '{"v":7,"neu":[1,2]}' },
    art: "gehaeuse",
    satz: { partner: [], id: "s9", rolle: "deckel", seit: "v3" }, // fremdes Feld im Satz
    version: 99,
    profil: { werte: {}, herkunft: {}, drucker: "zaribo-cht0.9", material: "ASA", preset: "turbo", zugabenAus: true, extra: 1 },
    bezugsFlaechen: [{ rolle: "wand-links", tag: 2, normale: [1, 0, 0] }],
  };
  (roh.objekte.find((o) => o.id === "g1k") as { erzeuger: unknown }).erzeuger = zukunft;
  const p = projektPruefen(roh);
  const e = (p.objekte.find((o) => o.id === "g1k") as { erzeuger: unknown }).erzeuger;
  assert.equal(JSON.stringify(e), JSON.stringify(zukunft), "bitgleich: Inhalt und Reihenfolge");
  assert.equal(JSON.stringify(projektPruefen(JSON.parse(JSON.stringify(p))).objekte), JSON.stringify(p.objekte), "und beim nächsten Speichern wieder");
  // Alte Erzeuger ohne Version: Standard 1 (hinten angehängt, der Rest bleibt in seiner Reihenfolge)
  const ohne = projektPruefen({ ...structuredClone(gut) });
  assert.deepEqual((ohne.objekte[0] as { erzeuger: object }).erzeuger, { art: "quader", parameter: { groesse: [10, 20, 30] }, version: 1 });
});
test("1.1.1 Maße ohne Bezug: masseOhneBezug nennt genau die Maße, die die Prüfung wegen ihres Bezugs ablehnt – ohne sie ist das Projekt gültig; andere Fehler bleiben", () => {
  type Liste = Parameters<typeof masseOhneBezug>[0];
  const mass = (id: string, ziele: unknown[], mehr: Record<string, unknown> = {}) => ({ id, name: id, art: "mass", massArt: "abstand", ziele, wert: 1, position: [0, 0, 0], ...mehr });
  assert.deepEqual(masseOhneBezug(gut.objekte as unknown as Liste), [], "alle Bezüge da");
  const p = structuredClone(gut) as unknown as { objekte: Record<string, unknown>[] };
  p.objekte.push(
    mass("mKette", [{ objekt: "mTag", punkt: [0, 0, 0] }, { objekt: "k1", punkt: [1, 0, 0] }]), // hängt an mTag (steht dahinter): fällt mit
    mass("mTag", [{ objekt: "k1", tag: 99 }, { objekt: "k1", tag: 1 }]), // Tag 99 gibt es an k1 nicht
    mass("mKante", [{ objekt: "k1", tag: 4 }, { objekt: "k1", tag: 1 }]), // Kante 4 gibt es
    mass("mEbene", [{ objekt: "e1", tag: 1 }, { objekt: "k1", tag: 1 }]), // Ziel ist kein Körper (mehr)
    mass("mFehlt", [{ objekt: "weg", punkt: [0, 0, 0] }, { objekt: "k1", punkt: [1, 0, 0] }]), // Ziel fehlt
    mass("mPunkt", [{ objekt: "k1", punkt: [0, 0, 0], anker: { art: "ecke", kanten: [4, 77] } }, { objekt: "k1", punkt: [1, 0, 0] }]), // Anker-Tag weg: kein Fehler
  );
  for (const text of [/mTag: Tag 99 gibt es an k1 nicht/, /mEbene: Tag 1 gibt es an e1 nicht/, /mFehlt: Maß-Ziel weg fehlt/])
    assert.throws(() => projektPruefen(structuredClone(p)), (e: Error) => e instanceof ProjektFehler && text.test(e.message), String(text));
  // mKette lehnt die Prüfung erst ab, wenn mTag fehlt – darum sucht masseOhneBezug, bis nichts mehr dazukommt
  assert.throws(() => projektPruefen({ ...p, objekte: p.objekte.filter((o) => !["mTag", "mEbene", "mFehlt"].includes(o.id as string)) }), /mKette: Maß-Ziel mTag fehlt/);
  const ohne = masseOhneBezug(p.objekte as unknown as Liste).map((o) => o.id);
  assert.deepEqual(ohne, ["mKette", "mTag", "mEbene", "mFehlt"]);
  const bereinigt = { ...p, objekte: p.objekte.filter((o) => !ohne.includes(o.id as string)) };
  assert.deepEqual(projektPruefen(bereinigt).objekte.map((o) => o.id), ["k1", "e1", "m1", "i1", "mKante", "mPunkt"]);
  // Kein Bezugsfehler: bleibt stehen und bleibt ein Fehler
  const selbst = { ...bereinigt, objekte: [...bereinigt.objekte, mass("mSelbst", [{ objekt: "mSelbst", punkt: [0, 0, 0] }, { objekt: "k1", punkt: [1, 0, 0] }])] };
  assert.deepEqual(masseOhneBezug(selbst.objekte as unknown as Liste), []);
  assert.throws(() => projektPruefen(selbst), /mSelbst: Maß zeigt auf sich selbst/);
  const winkel = { ...bereinigt, objekte: [...bereinigt.objekte, mass("mWinkel", [{ objekt: "k1", tag: 1 }], { massArt: "winkel" })] };
  assert.deepEqual(masseOhneBezug(winkel.objekte as unknown as Liste), []);
  assert.throws(() => projektPruefen(winkel), /mWinkel: Winkel braucht zwei Flächen oder Kanten/);
});
test("2.1 Projekt: superRefine – Merkmale, basis, Einlagen, Netz", () => {
  type O = Record<string, unknown> & { merkmale: Record<string, unknown>[]; einlagen: Record<string, unknown>[] };
  const neuKaputt = (f: (o: Record<string, O>) => void, text: RegExp) => {
    const roh = neu21();
    f(Object.fromEntries(roh.objekte.map((o) => [o.id, o as unknown as O])));
    assert.throws(() => projektPruefen(roh), (e: Error) => e instanceof ProjektFehler && text.test(e.message), String(text));
  };
  projektPruefen(neu21()); // Ausgang gültig – auch mit verwaistem Merkmal, dessen Fläche 99 es nicht gibt
  neuKaputt((o) => (o.g1k.merkmale[0].flaechen = [7, 42]), /Merkmal m1 nennt unbekannte Fläche 42/);
  neuKaputt((o) => (o.g1k.merkmale[1].verwaist = false), /Merkmal m2 nennt unbekannte Fläche 99/);
  neuKaputt((o) => (o.g1k.merkmale[1].id = "m1"), /Merkmal-Id doppelt: m1/);
  neuKaputt((o) => (o.g1k.merkmale = []), /basis ohne Merkmale/);
  neuKaputt((o) => delete (o.g1k as Record<string, unknown>).merkmale, /basis ohne Merkmale/);
  neuKaputt((o) => (o.g1k.merkmale[0].orte = []), /orte/);
  neuKaputt((o) => ((o.g1k.merkmale[0].orte as { achse: number[] }[])[0].achse = [0, 0, 2]), /Einheitsvektor/);
  neuKaputt((o) => ((o.g1k.merkmale[0].orte as { anker: { richtung: number[] } }[])[0].anker.richtung = [0, 0, 0]), /Einheitsvektor/);
  neuKaputt((o) => (o.g1k.einlagen = [...o.g1k.einlagen, { ...o.g1k.einlagen[0] }]), /Einlage-Id doppelt: e1/);
  neuKaputt((o) => (o.g1k.einlagen[0].unten = 3), /unten liegt über oben/);
  neuKaputt((o) => (o.g1k.druckOben = [0, 0, 0]), /druckOben/);
  neuKaputt((o) => (o.n1.netz = { hash: hashN, format: "stl", punkte: 4, dreiecke: 4 }), /netz/);
  neuKaputt((o) => (o.n1.netz = { hash: hashN, format: "netz-f32", punkte: 0, dreiecke: 4 }), /netz/);
  neuKaputt((o) => (o.m1.ziele = [{ objekt: "n1", tag: 1 }, { objekt: "k1", tag: 1 }]), /Tag 1 gibt es an n1 nicht/);
});
test("2.1 Projekt: Listen-JSON kanonisch und ≤ 64 KB", () => {
  assert.equal(kanonischesJson({ b: 1, a: { d: [3, { z: 1, y: -0 }], c: 1.23456789 }, x: undefined }), '{"a":{"c":1.234568,"d":[3,{"y":0,"z":1}]},"b":1}');
  assert.equal(listenJson({ v: 1, teile: [{ y: 2, x: 0.1 + 0.2 }] }), '{"teile":[{"x":0.3,"y":2}],"v":1}');
  assert.ok(istListenJson('{"teile":[],"v":1}'));
  assert.ok(!istListenJson('{"v":1, "teile":[]}'), "Leerzeichen/Reihenfolge: nicht kanonisch");
  assert.ok(!istListenJson('{"teile":[]}'), "ohne Version");
  assert.ok(!istListenJson("Unsinn"));
  for (const kaputt of [{ v: 0 }, { v: 1.5 }, { v: 1, x: Number.NaN }, { v: 1, f: new Date() }]) assert.throws(() => listenJson(kaputt as never), String(kaputt.v));
  // Große Zahlen liefen bei x·1e6 über (1e303 → null); jetzt endlich, idempotent, ≤ 5e-7 genau
  for (const x of [1e303, -1e303, 1e21 + 1, 4503599627.370497, 9007199254.740993, 123456789.1234567, 0.1 + 0.2, 5e-7, -5e-7, 1e-7, 2.5e-6]) {
    const t = kanonischesJson({ x });
    const y = (JSON.parse(t) as { x: number }).x;
    assert.ok(Number.isFinite(y) && Math.abs(y - x) <= 5e-7 + Math.abs(x) * 1e-15, `${x} → ${t}`);
    assert.equal(kanonischesJson(JSON.parse(t)), t, `idempotent: ${x}`);
  }
  assert.ok(istListenJson(listenJson({ v: 1, x: 1e303 })) && listenJson({ v: 1, x: 1e303 }).includes("1e+303"));
  const fast = { v: 1, t: "x".repeat(LISTEN_JSON_GRENZE - 20) };
  assert.ok(listenJson(fast).length <= LISTEN_JSON_GRENZE);
  assert.throws(() => listenJson({ v: 1, t: "x".repeat(LISTEN_JSON_GRENZE) }), /64 KB/);
  assert.throws(() => listenJson({ v: 1, t: "ä".repeat(LISTEN_JSON_GRENZE / 2) }), /64 KB/, "Bytes zählen (UTF-8), nicht Zeichen");
  // Im Projekt: ein Parametertext über 64 KB ist ein Fehler, genau 64 KB gehen
  kaputt((p) => (((p.objekte[0] as { erzeuger: { parameter: Record<string, unknown> } }).erzeuger.parameter.liste = "x".repeat(LISTEN_JSON_GRENZE + 1)), p), /64 KB/);
  const genau = structuredClone(gut);
  (genau.objekte[0] as { erzeuger: { parameter: Record<string, unknown> } }).erzeuger.parameter.liste = "x".repeat(LISTEN_JSON_GRENZE);
  projektPruefen(genau);
  // Kanonische Liste übersteht das Projekt bitgleich
  const l = listenJson({ v: 1, oeffnungen: [{ art: "klinke", x: 10.2, y: 20 }] });
  const mit = structuredClone(gut);
  (mit.objekte[0] as { erzeuger: { parameter: Record<string, unknown> } }).erzeuger.parameter.oeffnungen = l;
  assert.equal((projektPruefen(JSON.parse(JSON.stringify(projektPruefen(mit)))).objekte[0] as { erzeuger: { parameter: Record<string, unknown> } }).erzeuger.parameter.oeffnungen, l);
});
// Skizze gegen präparierte Dateien: Bezüge passender Art je Bedingung/Maß, keine doppelten, Obergrenzen
test("Skizze: Bezüge je Bedingungs-/Maßart geprüft, Obergrenzen", () => {
  const skizze = {
    id: "s1", name: "Skizze 1", art: "skizze", ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] },
    modell: {
      version: 1, naechste: 9,
      punkte: [{ n: 1, u: 0, v: 0 }, { n: 2, u: 10, v: 0 }, { n: 3, u: 0, v: 5 }],
      elemente: [{ n: 4, art: "linie", p: [1, 2] }, { n: 5, art: "kreis", p: [3], r: 2 }],
      bedingungen: [{ n: 6, art: "waagrecht", refs: [4] }],
      masse: [{ n: 7, art: "radius", refs: [5], wert: 2, lage: [0, 5] }, { n: 8, art: "abstand", refs: [3, 4], wert: 5, lage: [0, 2] }],
    },
  };
  const mit = (f: (m: typeof skizze.modell) => void) => (p: typeof gut) => {
    const s = structuredClone(skizze);
    f(s.modell);
    return { ...p, objekte: [...p.objekte, s] };
  };
  assert.equal(projektPruefen(mit(() => {})(structuredClone(gut))).objekte.length, 5);
  kaputt(mit((m) => (m.bedingungen[0].refs = [5])), /waagrecht 6: Bezüge passen nicht \(Linie\)/);
  kaputt(mit((m) => (m.masse[0].refs = [4])), /radius 7: Bezüge passen nicht \(Kreis\/Bogen\)/);
  kaputt(mit((m) => (m.masse[1].refs = [5, 3])), /abstand 8: Bezüge passen nicht \(Punkt \+ Punkt oder Punkt \+ Linie oder Linie \+ Punkt\)/);
  kaputt(mit((m) => m.bedingungen.push({ n: 9, art: "parallel", refs: [4, 4] })), /parallel 9: Bezug doppelt/);
  kaputt(mit((m) => m.bedingungen.push({ n: 9, art: "symmetrisch", refs: [1, 2] })), /symmetrisch 9: Bezüge passen nicht/);
  kaputt(mit((m) => (m.elemente[0].p = [1, 1])), /linie 4: Punkt doppelt/);
  kaputt(mit((m) => (m.naechste = 2e9)), /naechste/);
  kaputt(mit((m) => {
    m.punkte = Array.from({ length: SKIZZEN_GRENZEN.punkte + 1 }, (_, i) => ({ n: i + 1, u: i, v: 0 }));
    m.elemente = []; m.bedingungen = []; m.masse = []; m.naechste = SKIZZEN_GRENZEN.punkte + 2;
  }), /punkte/);
  kaputt(mit((m) => {
    m.bedingungen = Array.from({ length: SKIZZEN_GRENZEN.bedingungen + 1 }, (_, i) => ({ n: 100 + i, art: "waagrecht", refs: [4] }));
    m.naechste = SKIZZEN_GRENZEN.bedingungen + 200;
  }), /bedingungen/);
});
// Versatz-Ketten präpariert (Ziel = Quelle läuft bei jedem Lösen weiter, Kreise und doppelte Ziele)
test("Versatz-Ketten – Ziel = Quelle, doppeltes Ziel, Kreis und Doppelte abgelehnt; Versatz vom Versatz gilt", () => {
  const modell = (masse: unknown[]) => ({
    version: 1, naechste: 30,
    punkte: Array.from({ length: 6 }, (_, i) => ({ n: i + 1, u: i % 2 ? 10 : 0, v: 2 * Math.floor(i / 2) })),
    elemente: [{ n: 7, art: "linie", p: [1, 2] }, { n: 8, art: "linie", p: [3, 4] }, { n: 9, art: "linie", p: [5, 6] }],
    bedingungen: [],
    masse,
  });
  const v = (n: number, quellen: number[], ziele: number[]) => ({ n, art: "versatz", refs: [quellen[0], ziele[0] === quellen[0] ? 9 : ziele[0]], wert: 2, lage: [0, 0], quellen, ziele, seite: 1 });
  const mit = (masse: unknown[]) => (p: typeof gut) => ({
    ...p,
    objekte: [...p.objekte, { id: "s1", name: "Skizze 1", art: "skizze", ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, modell: modell(masse) }],
  });
  assert.equal(projektPruefen(mit([v(20, [7], [8]), v(21, [8], [9])])(structuredClone(gut))).objekte.length, 5, "Versatz vom Versatz");
  kaputt(mit([v(20, [7], [7])]), /versatz 20: ein Ziel ist zugleich Quelle/);
  kaputt(mit([v(20, [7], [9]), v(21, [8], [9])]), /versatz 21: Element 9 ist schon Ziel von versatz 20/);
  kaputt(mit([v(20, [7], [8]), v(21, [8], [7])]), /Versatz im Kreis/);
  kaputt(mit([v(20, [7, 7], [8, 9])]), /versatz 20: Element doppelt in der Kette/);
});
// Die Prüfung der Bezüge ist linear – eine Datei an den Obergrenzen lud vorher erst nach Sekunden
test("Skizze an den Obergrenzen (20 000 Punkte, 40 000 Bedingungen) prüft in < 300 ms", () => {
  const N = SKIZZEN_GRENZEN.punkte;
  const m = {
    version: 1, naechste: 4 * N + 1,
    punkte: Array.from({ length: N }, (_, i) => ({ n: i + 1, u: i, v: 0 })),
    elemente: Array.from({ length: N - 1 }, (_, i) => ({ n: N + 1 + i, art: "linie" as const, p: [i + 1, i + 2] })),
    bedingungen: Array.from({ length: SKIZZEN_GRENZEN.bedingungen }, (_, i) => ({ n: 2 * N + 1 + i, art: "deckungsgleich" as const, refs: [N, N - 1] })),
    masse: [],
  };
  let fehler: string[] = [];
  const z = zeitBudget("skizzenModellFehler an den Obergrenzen", 300, () => (fehler = skizzenModellFehler(m as never)), { laeufe: 1, aufwaermen: 0, versuche: 2 });
  if (z.uebersprungen) fehler = skizzenModellFehler(m as never);
  assert.deepEqual(fehler, []);
});
test("Alte Projekte (Fixtures 0.3.1 / 0.4.0, Format 2) laden über die Migration – sonst unverändert", () => {
  for (const f of ["projekt-0.3.1", "projekt-0.4.0", "projekt-0.4.0-nativ"]) {
    const json = strFromU8(unzipSync(new Uint8Array(readFileSync(new URL(`./daten/${f}.3mf`, import.meta.url))))["Metadata/formwerk.json"]);
    const roh = JSON.parse(json);
    const p = projektPruefen(projektMigrieren(roh, () => undefined).roh);
    // erwartet: dieselbe Datei mit Format 3, ohne Drucker/Material (Projekt und Körper) und ohne den Pseudo-Erzeuger
    // zylinder v1 – Zeichen für Zeichen
    const soll = structuredClone(roh);
    soll.manifest.version = 3;
    delete soll.drucker;
    delete soll.material;
    for (const o of soll.objekte) {
      if (o.erzeuger?.art === "zylinder") delete o.erzeuger;
      if (o.art === "koerper" || o.art === "netz") delete o.drucker, delete o.material;
    }
    assert.equal(JSON.stringify(p, null, 1), JSON.stringify(soll, null, 1), f);
    assert.equal(p.objekte.length, 8);
  }
});

// ── Dateien: Projekt mit Angaben, die diese Version nicht kennt (neuere Formwerk-Version, gleiches Format) ──
test("Dateien: verworfeneFelder nennt genau, was das Schema abstreift – offene Objekte (Erzeuger) behalten Unbekanntes; ein Projekt ohne Fremdes: nichts", () => {
  assert.deepEqual(verworfeneFelder(gut, projektPruefen(gut)), []);
  const neu = structuredClone(gut) as Record<string, any>;
  neu.manifest.thema = "dunkel"; // am Manifest
  neu.objekte[0].shape.dichte = 1.2; // am Shape-Verweis
  neu.objekte[0].erzeuger.zukunft = { a: 1 }; // Erzeuger sind offen: das bleibt erhalten, zählt also nicht
  neu.objekte[0].oberflaeche = "matt"; // am Körper
  neu.objekte[2].ziele[1].toleranz = 0.1; // am Ziel eines Maßes
  neu.gruppen[0].farbe = "#ff0000";
  neu.variablen[0].einheit = "mm";
  neu.beleuchtung = { art: "studio", staerke: 2 }; // am Projekt selbst – ein ganzer Zweig zählt einmal
  const p = projektPruefen(neu);
  assert.deepEqual((p.objekte[0] as { erzeuger?: { zukunft?: unknown } }).erzeuger?.zukunft, { a: 1 });
  // in der Reihenfolge der Datei
  assert.deepEqual(verworfeneFelder(neu, p), ["manifest.thema", "objekte[0].shape.dichte", "objekte[0].oberflaeche", "objekte[2].ziele[1].toleranz", "gruppen[0].farbe", "variablen[0].einheit", "beleuchtung"]);
  assert.deepEqual(verworfeneFelder(neu, p, 2), ["manifest.thema", "objekte[0].shape.dichte"], "begrenzt");
  // Standardwerte, die das Prüfen ergänzt (einheit, platzierung, sichtbar …), sind kein Verlust
  const knapp = { manifest: gut.manifest, objekte: [{ id: "e", name: "E", art: "ebene", ebene: gut.objekte[1].ebene }] };
  assert.deepEqual(verworfeneFelder(knapp, projektPruefen(knapp)), []);
  // viele Objekte mit je einem fremden Feld: bei der Grenze ist Schluss
  const viele = { manifest: gut.manifest, objekte: Array.from({ length: VERWORFEN_GRENZE + 50 }, (_, i) => ({ id: `e${i}`, name: "E", art: "ebene", ebene: gut.objekte[1].ebene, neu: i })) };
  const liste = verworfeneFelder(viele, projektPruefen(viele));
  assert.deepEqual([liste.length, liste[0], liste.at(-1)], [VERWORFEN_GRENZE, "objekte[0].neu", `objekte[${VERWORFEN_GRENZE - 1}].neu`]);
});
test("Dateien: neuerHinweis – neuere Formwerk-Version und/oder unbekannte Angaben → Text mit dem sicheren Weg; gleiche oder ältere Version ohne Fremdes → null", () => {
  const von = (app: string) => ({ manifest: { ...gut.manifest, app } });
  const SICHER = "„Speichern unter …“ lässt das Original unverändert.";
  // nichts: diese Version, eine ältere, eine Entwicklungsfassung, unlesbare Angaben
  for (const [datei, app] of [["Formwerk 1.2", "1.2"], ["Formwerk 1.2.0", "1.2"], ["Formwerk 1.1.9", "1.2"], ["Formwerk 0.8.6", "1.2"], ["Formwerk 1.3", "dev"], ["Formwerk dev", "1.2"], ["Fremdwerk 9", "1.2"]]) {
    assert.equal(neuerHinweis(von(datei), { app }), null, `${datei} in ${app}`);
    assert.equal(neuerHinweis(von(datei), { app, felder: [], dateien: [] }), null);
  }
  assert.equal(neuerHinweis(null, { app: "1.2" }), null);
  // neuere Version, nichts Unbekanntes erkannt – auch ein Patch-Stand zählt
  for (const [datei, v] of [["Formwerk 1.3", "1.3"], ["Formwerk 1.2.1", "1.2.1"], ["Formwerk 2.0", "2.0"]]) {
    assert.deepEqual(neuerHinweis(von(datei), { app: "1.2" }), {
      von: v,
      unbekannt: [],
      text: `Dieses Projekt stammt aus Formwerk ${v}, neuer als Formwerk 1.2. Beim Speichern über die Datei kann verloren gehen, was diese Version noch nicht kennt. ${SICHER}`,
    });
  }
  // neuere Version mit Unbekanntem: Felder und Container-Dateien, gezählt und genannt
  assert.deepEqual(neuerHinweis(von("Formwerk 1.3"), { app: "1.2", felder: ["objekte[0].glanz"], dateien: ["Formwerk/extras.json"] }), {
    von: "1.3",
    unbekannt: ["objekte[0].glanz", "Formwerk/extras.json"],
    text: `Dieses Projekt stammt aus Formwerk 1.3, neuer als Formwerk 1.2: 2 Angaben darin kennt diese Version nicht (objekte[0].glanz, Formwerk/extras.json). Beim Speichern über die Datei gingen sie verloren. ${SICHER}`,
  });
  // Unbekanntes ohne erkennbar neuere Version (Entwicklungsfassung, fremder Schreiber): trotzdem nicht still
  assert.equal(neuerHinweis(von("Formwerk 1.2"), { app: "1.2", felder: ["glanz"] })?.text, `Dieses Projekt enthält 1 Angabe, die Formwerk 1.2 nicht kennt (glanz). Beim Speichern über die Datei ginge sie verloren. ${SICHER}`);
  assert.equal(neuerHinweis(von("Formwerk 1.3"), { app: "dev", dateien: ["Formwerk/a.bin", "Formwerk/b.bin"] })?.text, `Dieses Projekt enthält 2 Angaben, die diese Formwerk-Version nicht kennt (Formwerk/a.bin, Formwerk/b.bin). Beim Speichern über die Datei gingen sie verloren. ${SICHER}`);
  // mehr als drei: die ersten drei, der Rest gezählt; an der Grenze „mindestens“; lange Pfade gekürzt
  const fuenf = ["a", "b", "c", "d", "e"];
  assert.match(neuerHinweis(von("Formwerk 1.3"), { app: "1.2", felder: fuenf })!.text, /: 5 Angaben darin kennt diese Version nicht \(a, b, c und 2 weitere\)\. /);
  assert.match(neuerHinweis(von("Formwerk 1.3"), { app: "1.2", felder: fuenf, mehr: true })!.text, /: mindestens 5 Angaben darin kennt diese Version nicht \(a, b, c und mindestens 2 weitere\)\. /);
  const lang = `objekte[0].${"x".repeat(100)}`;
  assert.ok(neuerHinweis(von("Formwerk 1.3"), { app: "1.2", felder: [lang] })!.text.includes(`(${lang.slice(0, 59)}…)`));
});
test("Dateien: Versionen mit Vorabversion (semver) – 1.3.0-rc.1 > 1.2.0, 1.2.0-rc.1 < 1.2.0, Build-Angaben zählen nicht, fehlende Teile zählen als 0; „dev“ und Unlesbares bleiben unvergleichbar", () => {
  // aufsteigend, die Vorabversionen wie in semver.org §11
  const reihe = ["0.96", "1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0", "1.0.1-rc.1", "1.0.1", "1.2.0-rc.1", "1.2", "1.3.0-rc.1", "1.3.0-rc.2", "1.3.0", "10.0-alpha"];
  for (let i = 0; i < reihe.length; i++) for (let j = 0; j < reihe.length; j++) assert.equal(versionVergleichen(reihe[i], reihe[j]), Math.sign(i - j), `${reihe[i]} vs ${reihe[j]}`);
  assert.equal(versionVergleichen("1.2.0+build.5", "1.2.0"), 0, "Build-Angaben zählen nicht");
  assert.equal(versionVergleichen("1.3.0-rc.1+abc.7", "1.3.0-rc.1"), 0);
  assert.equal(versionVergleichen("1.2.0-rc.1+x", "1.2.0"), -1);
  assert.equal(versionVergleichen("v1.3.0-rc.1", "1.2.0"), 1);
  for (const x of ["dev", "1.2.0-", "1.2.0-rc..1", "1.2.0-01", "1.2.0+", "1.2.0-rc+", "1.2.0-ä", "1.2.0+a..b", "-rc.1", "v", ""]) assert.equal(versionVergleichen(x, "1.2.0"), null, JSON.stringify(x));
  // der Hinweis „aus einer neueren Version“ folgt dem Vergleich
  const von = (app: string) => ({ manifest: { ...gut.manifest, app } });
  assert.equal(neuerHinweis(von("Formwerk 1.3.0-rc.1"), { app: "1.2.0" })?.von, "1.3.0-rc.1");
  assert.equal(neuerHinweis(von("Formwerk 1.3.0"), { app: "1.3.0-rc.2" })?.von, "1.3.0", "auch in einer Vorabversion dieser Version");
  assert.match(neuerHinweis(von("Formwerk 1.3.0-rc.1"), { app: "1.2.0" })!.text, /^Dieses Projekt stammt aus Formwerk 1\.3\.0-rc\.1, neuer als Formwerk 1\.2\.0\. /);
  for (const [datei, app] of [["Formwerk 1.2.0-rc.1", "1.2.0"], ["Formwerk 1.2.0+build.7", "1.2.0"], ["Formwerk 1.2.0", "1.2.0+build.7"], ["Formwerk 1.3.0-rc.1", "dev"]]) assert.equal(neuerHinweis(von(datei), { app }), null, `${datei} in ${app}`);
});
test("Dateien: bekannte Altlasten (drucker/material aus 0.8, Druckhilfe, Raster der Einlagen) streift diese Version bewusst ab – sie zählen nicht als Unbekanntes, auch in einem Format-3-Projekt; ein Feld gleichen Namens, aber anderen Aufbaus schon", () => {
  const alt = neu21() as Record<string, any>;
  alt.drucker = "bear-cht1.0";
  alt.material = "PETG";
  Object.assign(alt.objekte[0], { drucker: "zaribo-cht0.5", material: "PLA", druckhilfe: { art: "brimOhren" } });
  const g = alt.objekte.find((o: { id: string }) => o.id === "g1k");
  g.einlagen[0].raster = 0.2;
  const p = projektPruefen(alt);
  assert.deepEqual(verworfeneFelder(alt, p).sort(), ["drucker", "material", "objekte[0].drucker", "objekte[0].druckhilfe", "objekte[0].material", `objekte[${alt.objekte.indexOf(g)}].einlagen[0].raster`].sort(), "das Schema streift sie ab");
  assert.deepEqual(verworfeneFelder(ohneAltlasten(alt), p), [], "als Altlast genommen");
  assert.equal(alt.drucker, "bear-cht1.0", "die Eingabe bleibt unverändert");
  // daneben ein wirklich unbekanntes Feld: nur das zählt
  alt.objekte[0].glanz = 0.5;
  assert.deepEqual(verworfeneFelder(ohneAltlasten(alt), projektPruefen(alt)), ["objekte[0].glanz"]);
  // material als Objekt (so könnte eine neuere Version ein Aussehen speichern) ist keine 0.8-Angabe
  const neu = structuredClone(gut) as Record<string, any>;
  neu.objekte[0].material = { farbe: "#ffffff", glanz: 0.3 };
  neu.material = { standard: "matt" };
  assert.deepEqual(verworfeneFelder(ohneAltlasten(neu), projektPruefen(neu)), ["objekte[0].material", "material"]);
});
test("Einstellungen: Willkommensschritt nur bei frischem Speicher – vorhandene Einstellungen ohne das Feld sind ein bestehender Nutzer", () => {
  assert.equal(einstellungenLesen(null).willkommen, true, "frischer Nutzerordner (leerer Speicher)");
  assert.equal(einstellungenLesen(undefined).willkommen, true);
  assert.equal(einstellungenLesen({ version: 2, maus: "formwerk" }).willkommen, false, "bestehender Nutzer nach dem Update");
  assert.equal(einstellungenLesen({}).willkommen, false, "auch ein leeres Objekt ist schon gespeichert worden");
  assert.equal(einstellungenLesen({ version: 1, maus: "plasticity" }).willkommen, false, "zusammen mit der Maus-Migration");
  assert.equal(einstellungenLesen({ version: 1, maus: "plasticity" }).maus, "formwerk");
  // nach einem Absturz vor der Wahl kommt er wieder; nach der Wahl nicht
  assert.equal(einstellungenLesen({ version: 2, willkommen: true }).willkommen, true);
  assert.equal(einstellungenLesen({ version: 2, willkommen: false }).willkommen, false);
});
test("Einstellungen ohne Versionsfeld (Stand vor der Versionierung): „plasticity“ wird „formwerk“, alles andere und ab Stand 2 bleibt", () => {
  const maus = (roh: object) => einstellungenLesen(roh).maus;
  assert.equal(maus({ maus: "plasticity" }), "formwerk", "ohne Versionsfeld");
  assert.equal(maus({ version: 1, maus: "plasticity" }), "formwerk");
  assert.equal(maus({ version: 2, maus: "plasticity" }), "plasticity", "ab Stand 2 ist es eine bewusste Wahl");
  for (const m of ["formwerk", "blender", "fusion", "einfach"]) assert.equal(maus({ maus: m }), m, m);
  const e = einstellungenLesen({ maus: "plasticity", raster: 2, leistungsHud: true });
  assert.ok(e.raster === 2 && e.leistungsHud, "die übrigen Werte bleiben");
  assert.equal(e.willkommen, false, "ein bestehender Nutzer");
  assert.equal(e.version, 2);
});
test("Einstellungen lesen: was kein Objekt ist, wirft nie und gibt die Vorgaben; ein kaputter Wert fällt einzeln zurück, der Rest bleibt", () => {
  for (const roh of [null, undefined, 42, "Unsinn", true, [], [1, 2]]) {
    const e = einstellungenLesen(roh);
    assert.ok(e.maus === "formwerk" && e.raster === 1 && e.version === 2, String(roh));
  }
  assert.equal(einstellungenLesen(null).willkommen, true, "leerer Speicher: frischer Nutzer");
  const e = einstellungenLesen({ version: 2, maus: "trackball", raster: "groß", leistungsHud: true, willkommen: false });
  assert.ok(e.maus === "formwerk" && e.raster === 1, "kaputte Werte: Vorgabe");
  assert.ok(e.leistungsHud && e.willkommen === false && e.version === 2, "der Rest bleibt");
});
test("Einstellungen: ein kaputter Wert im Feld „willkommen“ oder ein Speicher, der kein Objekt ist, gilt als bestehender Nutzer", () => {
  for (const kaputt of ["ja", 1, 0, null, [], {}, "true"]) {
    assert.equal(einstellungenLesen({ version: 2, willkommen: kaputt }).willkommen, false, `willkommen: ${JSON.stringify(kaputt)}`);
  }
  for (const roh of ["text", 42, true, false, [], [1, 2], ""]) {
    assert.equal(einstellungenLesen(roh).willkommen, false, `Speicher: ${JSON.stringify(roh)}`);
  }
  assert.equal(einstellungenLesen(null).willkommen, true, "nur wirklich nichts gespeichert ist frisch");
});
test("Einstellungen: Vorgaben ohne Wahl – Willkommensschritt an, Maus „formwerk“, Anordnung Werkstatt (Werkstatt-Schutz)", () => {
  const e = EinstellungenSchema.parse({});
  assert.equal(e.willkommen, true);
  assert.equal(e.maus, "formwerk");
  assert.equal(anordnung(e), "werkstatt");
  assert.equal(anordnung(einstellungenLesen({ version: 2, maus: "formwerk" })), "werkstatt");
});
console.log(`\nAlle ${n} Schema-Tests bestanden.`);
