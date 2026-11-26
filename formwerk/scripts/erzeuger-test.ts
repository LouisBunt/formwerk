// Erzeuger-Rahmen und Listen-Parameter mit dem
// Pilot-Erzeuger „probequader“ (nur hier im Test). Sollwerte analytisch, nie aus dem Code selbst.
// Abnahme: neu → bearbeiten (1 Schritt, IDs bleiben) → speichern/laden → Undo → Satz mit 2 Teilen → ein Partner
// flach → skaliert = Bearbeiten gesperrt; unbekannte Version = nur lesen; kein Profil-Schnappschuss mehr (druckerfrei);
// nachDuplizieren rein; Cache-Treffer ohne Kernaufruf; Eigentum: Serie mit gemeinsamem Handle, Übernehmen + Esc, Undo
// nach Verdrängen, Handle-Zahl vorher = nachher; Fern erzeuger.setzen.
//   node scripts/erzeuger-test.ts               → rein + Kern (WASM), danach Kern nativ (eigener Prozess)
//   node scripts/erzeuger-test.ts --kern=nativ  → rein + Kern (fwkern)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { effect } from "@preact/signals";
import { z } from "zod";
import { vorschauKoerper } from "../src/app/hilfen.ts";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { kernSetzen, laden, offeneAnfragen, rueckgaengig, schrittName, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { abbrechen, aktiv, type Anforderung, type Antwort, anforderung, antworten, meldung, starten } from "../src/befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { STARTWERTE } from "../src/daten/startwerte.ts";
import { EINHEIT, type Erzeuger } from "../src/daten/schema.ts";
import {
  antwortAnwenden,
  erzeugerAusfuehrung,
  erzeugerBearbeitenAnmelden,
  erzeugerBearbeitenAusfuehrung,
  erzeugerMethodenAnmelden,
  fragenMitWerten,
  gekoppelt,
  kopplungAnwenden,
  letztenErzeugerLaufVergessen,
  letzterErzeugerLauf,
  startParameter,
  teileZuordnen,
} from "../src/erzeuger/ablauf.ts";
import { listeAus, type ListenDef, listenGleich, listenParam, listeLesen, listeSchreiben } from "../src/erzeuger/param.ts";
import { bearbeitbar, erzeugerAnmelden, erzeugerDef, erzeugerLesbar, parameterLesen, platzierungPruefen } from "../src/erzeuger/registry.ts";
import { nachDuplizieren, satzAufloesen } from "../src/erzeuger/satz.ts";
import type { BeliebigerErzeuger, ErzeugerDef, TeilErgebnis } from "../src/erzeuger/typen.ts";
import { ausfuehren, fehlerBild, type FernKontext } from "../src/fern/verteiler.ts";
import type { Anfragen, Art, Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { handlesVon, leereSzene, mitObjekt, ohneObjekte, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { drehung, skalierung, verschiebung } from "../src/werkzeuge/mathe.ts";
import { eigentumEinrichten, sicherFreigeben } from "../src/werkzeuge/werkzeugbau.ts";
import { einstellen, einstellungen, vorgabenMerken } from "../src/zustand/einstellungen.ts";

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

// ── Pilot „probequader“ (nur Test) ──────────────────────────────────────────────────────────────────────────
// Quader breite × tiefe × hoehe mit Löchern (Liste), wahlweise Deckel (Satz) oder Serie (anzahl, gemeinsames Handle).
// v1 kannte `anzahl` nicht; die Löcher-Liste v1 hieß `punkte` ([x, y], r = 1).
const LOECHER: ListenDef<{ bohrungen: { x: number; y: number; r: number }[] }> = {
  version: 2,
  schema: z.object({ bohrungen: z.array(z.object({ x: z.number(), y: z.number(), r: z.number().positive() })).max(20) }),
  migrieren: (alt, von) => (von === 1 ? { bohrungen: ((alt.punkte as [number, number][] | undefined) ?? []).map(([x, y]) => ({ x, y, r: 1 })) } : alt),
};
const KEINE = listeSchreiben(LOECHER, { bohrungen: [] });
const Schema = z.object({
  breite: z.number().min(2).max(200),
  tiefe: z.number().min(2).max(200),
  hoehe: z.number().min(1).max(100),
  deckel: z.boolean(),
  anzahl: z.number().int().min(1).max(8),
  loecher: listenParam(LOECHER),
});
type P = z.infer<typeof Schema>;
type Plan = P & { rand: number; bohrungen: { x: number; y: number; r: number }[] };
const PROBE: ErzeugerDef<P, Plan> = {
  art: "probequader",
  version: 2,
  befehl: "test.probequader",
  name: "Probequader",
  schema: Schema,
  vorgaben: () => ({ breite: 20, tiefe: 10, hoehe: 10, deckel: false, anzahl: 1, loecher: KEINE }),
  migrieren: (alt, von) => (von === 1 ? { ...alt, anzahl: 1 } : alt),
  plan: (p) => {
    if (p.deckel && p.anzahl > 1) return { ok: false, fehler: "Deckel nur bei einem Teil", feld: "anzahl" };
    const bohrungen = listeAus(LOECHER, p.loecher).bohrungen;
    for (const b of bohrungen) if (b.x - b.r <= 0 || b.x + b.r >= p.breite || b.y - b.r <= 0 || b.y + b.r >= p.tiefe) return { ok: false, fehler: "Loch ragt aus dem Quader", feld: "loecher" };
    const rand = STARTWERTE.spiel.gehaeuse; // Deckelspiel je Seite (Startwert 0,2)
    return { ok: true, plan: { ...p, rand, bohrungen }, info: [{ name: "Spiel", wert: `${rand} mm je Seite` }] };
  },
  bauen: async (kern, pl, o) => {
    const box = await o.cache.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [pl.breite, pl.tiefe, pl.hoehe] });
    let koerper = box;
    if (pl.bohrungen.length) {
      const ws = await Promise.all(pl.bohrungen.map((b) => o.cache.werkzeug({ art: "zylinder", basis: [b.x, b.y, -0.5], achse: [0, 0, 1], radius: b.r, hoehe: pl.hoehe + 1, rolle: "schaft" })));
      const r = await kern.anfrage("boolean", { art: "abziehen", ziel: box, werkzeuge: ws }, { signal: o.signal });
      o.belegen(r.koerper);
      koerper = r.koerper;
    }
    const oben = (await kern.anfrage("info", { handle: koerper }, { signal: o.signal })).flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!;
    const bezuege = [{ rolle: "oben", tag: oben.tag, rahmen: { ursprung: [0, 0, pl.hoehe] as Vec3, u: [1, 0, 0] as Vec3, v: [0, 1, 0] as Vec3 } }];
    const teile: TeilErgebnis[] = Array.from({ length: pl.anzahl }, (_, i) => ({ rolle: `teil-${i + 1}`, name: "Probequader", handle: koerper, anordnung: verschiebung([i * (pl.breite + 5), 0, 0]), druckbar: true, bezuege }));
    if (pl.deckel) {
      const lid = await o.cache.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [pl.breite + 2 * pl.rand, pl.tiefe + 2 * pl.rand, 2] });
      teile.push({ rolle: "deckel", name: "Deckel", handle: lid, anordnung: verschiebung([0, pl.tiefe + 5, 0]), druckbar: true, druckOben: [0, 0, -1] });
    }
    return { teile, info: [{ name: "Volumen", wert: `${pl.breite * pl.tiefe * pl.hoehe} mm³` }], hinweise: [] };
  },
  fragen: () => ({
    felder: [
      { id: "breite", name: "Breite", einheit: "mm", min: 2, max: 200 },
      { id: "tiefe", name: "Tiefe", einheit: "mm", min: 2, max: 200 },
      { id: "hoehe", name: "Höhe", einheit: "mm", min: 1, max: 100 },
      { id: "anzahl", name: "Anzahl", art: "regler", ort: "seite", min: 1, max: 8, schritt: 1 },
      { id: "loecher", name: "Löcher", art: "text", ort: "seite" },
    ],
    gruppen: [{ id: "deckel", name: "Deckel", taste: "d", optionen: [{ wert: "true", name: "mit" }, { wert: "false", name: "ohne" }] }],
  }),
};
const DEF = PROBE as unknown as BeliebigerErzeuger;
const pilotVolumen = (b: number, t: number, h: number, loecher: { r: number }[] = []) => b * t * h - loecher.reduce((s, l) => s + Math.PI * l.r * l.r * h, 0);

// ── Umgebung ────────────────────────────────────────────────────────────────────────────────────────────────
erzeugerAnmelden(PROBE);
befehlAnmelden({ id: "test.probequader", name: "Probequader", suchbegriffe: [], gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "□", beschreibung: "Pilot-Erzeuger (nur Test)" });
ausfuehrungSetzen("test.probequader", erzeugerAusfuehrung(DEF));
// Katalog-Eintrag wie in der App (katalog.ts), Ausführung und Skript-Hilfe aus dem Paket
befehlAnmelden({ id: "erzeuger.bearbeiten", name: "Erzeuger bearbeiten", suchbegriffe: [], gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "✎", beschreibung: "Test" });
erzeugerBearbeitenAnmelden();
assert.equal(befehl("erzeuger.bearbeiten")?.ausfuehren, erzeugerBearbeitenAusfuehrung);
assert.equal(befehl("erzeuger.bearbeiten")?.skript?.stattdessen, "erzeuger.setzen");
erzeugerMethodenAnmelden();
const grundeinstellung = () => {
  einstellen("befehlsVorgaben", {});
};
grundeinstellung();

// ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────────

await test("Listen-Parameter: kanonisch und versioniert, Rundreise, v1 migriert, v3 nur lesbar, 64 KB, listenParam macht kanonisch", () => {
  const t = listeSchreiben(LOECHER, { bohrungen: [{ y: 2, x: 1.23456789, r: 0.5 }] });
  assert.equal(t, '{"bohrungen":[{"r":0.5,"x":1.234568,"y":2}],"v":2}');
  const r = listeLesen(LOECHER, t);
  assert.ok(r.ok && !r.migriert);
  assert.deepEqual(r.ok && r.wert, { bohrungen: [{ r: 0.5, x: 1.234568, y: 2 }] });
  const alt = listeLesen(LOECHER, '{"v":1,"punkte":[[3,4]]}');
  assert.ok(alt.ok && alt.migriert);
  assert.deepEqual(alt.ok && alt.wert, { bohrungen: [{ x: 3, y: 4, r: 1 }] });
  const neu = listeLesen(LOECHER, '{"v":3,"bohrungen":[]}');
  assert.ok(!neu.ok && neu.nurLesen && /neueren Formwerk-Version/.test(neu.grund));
  assert.ok(!listeLesen(LOECHER, "kein json").ok);
  assert.ok(!listeLesen(LOECHER, '{"bohrungen":[]}').ok, "ohne v");
  assert.throws(() => listeSchreiben(LOECHER, { bohrungen: Array.from({ length: 30 }, () => ({ x: 1, y: 1, r: 1 })) }), /Liste/);
  const gross = JSON.stringify({ v: 2, bohrungen: [], fuell: "x".repeat(70_000) });
  assert.match((listeLesen(LOECHER, gross) as { grund: string }).grund, /über 64 KB/);
  // zod: nicht kanonische Eingabe → kanonisch, alte Version → aktuelle
  assert.equal(listenParam(LOECHER).parse('{ "v": 2, "bohrungen": [ { "y": 2, "x": 1, "r": 1 } ] }'), '{"bohrungen":[{"r":1,"x":1,"y":2}],"v":2}');
  assert.equal(listenParam(LOECHER).parse('{"v":1,"punkte":[[1,2]]}'), '{"bohrungen":[{"r":1,"x":1,"y":2}],"v":2}');
  const fehl = listenParam(LOECHER).safeParse('{"v":9,"bohrungen":[]}');
  assert.ok(!fehl.success && (fehl.error.issues[0] as { params?: { nurLesen?: boolean } }).params?.nurLesen);
  assert.ok(listenGleich('{"v":2,"bohrungen":[]}', '{"bohrungen":[],"v":2}'));
  // Erst das Runden macht ungültig (r = 1e-7 > 0 → 0): nicht annehmen statt später unlesbar
  assert.throws(() => listeSchreiben(LOECHER, { bohrungen: [{ x: 1, y: 1, r: 1e-7 }] }), /Runden/);
  const gerundet = listenParam(LOECHER).safeParse('{"v":2,"bohrungen":[{"x":1,"y":1,"r":1e-7}]}');
  assert.ok(!gerundet.success && /Runden/.test(gerundet.error.issues[0].message));
});

await test("Registry: doppelt wirft; unbekannte Art/neuere Version nur lesbar; v1 migriert; Liste v3 sperrt; skaliert/gespiegelt", () => {
  assert.throws(() => erzeugerAnmelden(PROBE), /doppelt/);
  const fremd = erzeugerLesbar({ art: "zukunft", version: 1 });
  assert.ok(!fremd.ok && fremd.sperre === "unbekannt" && /neuerer Formwerk-Version/.test(fremd.grund));
  // Fehlt das Plugin, sagt die Sperre, welches – nach den Daten am Erzeuger oder der Tabelle der ausgezogenen Arten
  const ohnePlugin = erzeugerLesbar({ art: "kiste-gross", version: 1, plugin: { id: "kiste", name: "Regalkisten", version: "1.0.0" } });
  assert.deepEqual(ohnePlugin, { ok: false, sperre: "plugin_fehlt", grund: "Plugin „Regalkisten“ fehlt – nur lesbar" });
  assert.match((erzeugerLesbar({ art: "kiste-gross", version: 1, plugin: { id: "kiste" } }) as { grund: string }).grund, /Plugin „kiste“ fehlt/);
  if (!erzeugerDef("vase")) assert.deepEqual(erzeugerLesbar({ art: "vase", version: 1 }), { ok: false, sperre: "plugin_fehlt", grund: "Plugin „Vase“ fehlt – nur lesbar" });
  // Namensraum (Nachtrag): eine fremde Herkunft rechnet nie nach – auch nicht ein angemeldeter Erzeuger derselben Art
  assert.deepEqual(erzeugerLesbar({ art: "probequader", version: 2, plugin: { id: "weg" } }), { ok: false, sperre: "plugin_fehlt", grund: "Plugin „weg“ fehlt – nur lesbar" });
  const neuer = erzeugerLesbar({ art: "probequader", version: 3 });
  assert.ok(!neuer.ok && neuer.sperre === "neuer" && /neuerer Formwerk-Version/.test(neuer.grund));
  const v1 = parameterLesen(DEF, { version: 1, parameter: { breite: 5, tiefe: 5, hoehe: 5, deckel: false, loecher: '{"v":1,"punkte":[]}' } });
  assert.ok(v1.ok && v1.migriert);
  assert.deepEqual(v1.ok && v1.p, { breite: 5, tiefe: 5, hoehe: 5, deckel: false, anzahl: 1, loecher: KEINE });
  const liste3 = parameterLesen(DEF, { version: 2, parameter: { breite: 5, tiefe: 5, hoehe: 5, deckel: false, anzahl: 1, loecher: '{"v":3,"bohrungen":[]}' } });
  assert.ok(!liste3.ok && liste3.sperre === "neuer");
  assert.equal(platzierungPruefen(drehung([1, 1, 0], 33, [5, 5, 5])), null, "gedreht + verschoben bleibt bearbeitbar");
  assert.equal(platzierungPruefen(skalierung(2))?.sperre, "skaliert");
  assert.match(platzierungPruefen(skalierung(2))?.grund ?? "", /skaliert – Skalierung zurücksetzen oder einbacken \(macht flach\)/);
  assert.equal(platzierungPruefen([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])?.sperre, "gespiegelt");
  assert.equal(platzierungPruefen([1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])?.sperre, "skaliert", "ungleichmäßig");
});

// Szene-Bausteine (Handles nur Zahlen – rein)
const erz = (p: Partial<P> = {}, satz?: Erzeuger["satz"]): Erzeuger => ({ art: "probequader", version: 2, parameter: { breite: 20, tiefe: 10, hoehe: 10, deckel: false, anzahl: 1, loecher: KEINE, ...p }, ...(satz && { satz }) });
const koerper = (id: string, handle: Handle, e?: Erzeuger, extra: Partial<Extract<SzObjekt, { art: "koerper" }>> = {}): Extract<SzObjekt, { art: "koerper" }> => ({ id, name: id, art: "koerper", handle, platzierung: [...EINHEIT], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...(e && { erzeuger: e }), ...extra });
const szeneAus = (...o: SzObjekt[]): Szene => o.reduce((s, x) => mitObjekt(s, x), leereSzene());

await test("Satz auflösen: flach, gelöscht, mehrdeutig; nachDuplizieren als reine Funktion", () => {
  const s = szeneAus(
    koerper("boden", 1, erz({}, { id: "s1", rolle: "teil-1", partner: ["deckel", "weg", "flach"] })),
    koerper("deckel", 2, erz({}, { id: "s1", rolle: "deckel", partner: ["boden"] })),
    koerper("flach", 3), // Direktbearbeitung: kein Erzeuger mehr
    koerper("kopie", 4, erz({}, { id: "s1", rolle: "deckel", partner: ["boden"] })), // kopiert ohne nachDuplizieren
  );
  const a = satzAufloesen(s, "boden");
  assert.deepEqual(a.mitglieder.map((m) => m.id), ["boden"], "Deckel ist mehrdeutig");
  assert.deepEqual(a.flach.map((m) => m.id), ["flach"]);
  assert.deepEqual(a.fehlend, ["weg"]);
  assert.deepEqual(a.mehrdeutig.map((m) => m.id).sort(), ["deckel", "kopie"]);
  assert.equal(a.hinweise.length, 4);
  const ohneKopie = satzAufloesen(ohneObjekte(s, ["kopie"]), "boden");
  assert.deepEqual(ohneKopie.mitglieder.map((m) => m.id), ["boden", "deckel"]);
  // nachDuplizieren: Boden + Deckel kopiert → neue gemeinsame Satz-Id, Partner zeigen auf die Kopien
  const zu = new Map([["boden", "b2"], ["deckel", "d2"]]);
  const kopien = [koerper("b2", 1, erz({}, { id: "s1", rolle: "teil-1", partner: ["deckel", "weg"] })), koerper("d2", 2, erz({}, { id: "s1", rolle: "deckel", partner: ["boden"] })), koerper("x", 5)];
  let n2 = 0;
  const [b2, d2, x] = nachDuplizieren(kopien, zu, () => `neu${++n2}`) as Extract<SzObjekt, { art: "koerper" }>[];
  assert.deepEqual(b2.erzeuger?.satz, { id: "neu1", rolle: "teil-1", partner: ["d2"] });
  assert.deepEqual(d2.erzeuger?.satz, { id: "neu1", rolle: "deckel", partner: ["b2"] });
  assert.equal(x, kopien[2], "ohne Satz unverändert (gleiches Objekt)");
  // nur der Deckel kopiert → eigener Satz mit Rolle „deckel“, ohne Partner; Original unberührt
  const [allein] = nachDuplizieren([kopien[1]], new Map([["deckel", "d2"]])) as Extract<SzObjekt, { art: "koerper" }>[];
  assert.deepEqual([allein.erzeuger?.satz?.rolle, allein.erzeuger?.satz?.partner], ["deckel", []], "Einzelkopie: Rolle bleibt, ohne Partner");
  assert.notEqual(allein.erzeuger?.satz?.id, "s1", "eigene Satz-Id");
  assert.equal(allein.erzeuger?.art, "probequader");
  assert.equal(kopien[1].erzeuger?.satz?.id, "s1", "rein: Eingabe unverändert");
});

// druckerfrei: Was das Druckerprofil an Passung lieferte, sind Parameter mit Startwert; eine Wahl (Passung eng/normal)
// setzt ihre Zahlen (ErzeugerDef.kopplung), danach sind sie frei änderbar
await test("Kopplung: Wahl setzt ihre Zahlen (Dialog und setzen ohne Dialog), eigene Zahl gewinnt, danach frei", () => {
  const Sch = z.object({ passung: z.enum(["eng", "normal", "frei"]), spiel: z.number().min(0).max(1) });
  const def = { schema: Sch, kopplung: { passung: { eng: { spiel: 0.15 }, normal: { spiel: 0.2 } } } } as unknown as BeliebigerErzeuger;
  assert.deepEqual(gekoppelt(def, "passung", "eng"), { spiel: 0.15 });
  assert.deepEqual(gekoppelt(def, "passung", "frei"), {}, "Option ohne Kopplung");
  assert.deepEqual(gekoppelt({}, "passung", "eng"), {}, "Erzeuger ohne Kopplung");
  // setzen ohne Dialog: geänderte Wahl → Zahl folgt; Zahl im Auftrag gewinnt; unveränderte Wahl → Zahl bleibt
  assert.deepEqual(kopplungAnwenden(def, { passung: "normal", spiel: 0.27 }, { passung: "eng" }), { passung: "eng", spiel: 0.15 });
  assert.deepEqual(kopplungAnwenden(def, { passung: "normal", spiel: 0.27 }, { passung: "eng", spiel: 0.3 }), { passung: "eng", spiel: 0.3 });
  assert.deepEqual(kopplungAnwenden(def, { passung: "eng", spiel: 0.27 }, { passung: "eng" }), { passung: "eng", spiel: 0.27 });
  // Dialog: Wahl → Zahl, danach das Feld frei
  const f = {
    felder: [{ id: "spiel", name: "Spiel", einheit: "mm" as const, min: 0, max: 1, ort: "seite" as const }],
    gruppen: [{ id: "passung", name: "Passung", optionen: [{ wert: "eng", name: "eng" }, { wert: "normal", name: "normal" }, { wert: "frei", name: "frei" }] }],
  };
  const p0 = { passung: "normal", spiel: 0.2 };
  const w = antwortAnwenden(def, f, p0, { art: "wahl", gruppe: "passung", wert: "eng" });
  assert.ok(w.ok && w.p.passung === "eng" && w.p.spiel === 0.15, JSON.stringify(w));
  const x = antwortAnwenden(def, f, w.ok ? w.p : p0, { art: "feld", feld: "spiel", wert: 0.12 });
  assert.ok(x.ok && x.p.passung === "eng" && x.p.spiel === 0.12, "Zahl frei nach der Wahl");
});

await test("Antworten → Parameter (werte, feld, text, wahl), Schema lehnt ab; Felder zeigen Werte; Start mit „zuletzt benutzt“", () => {
  const p0 = startParameter(DEF);
  assert.deepEqual(p0, { breite: 20, tiefe: 10, hoehe: 10, deckel: false, anzahl: 1, loecher: KEINE });
  const f = fragenMitWerten(PROBE.fragen!(p0 as P), p0);
  assert.deepEqual(f.felder.map((x) => x.wert ?? x.text), [20, 10, 10, 1, KEINE]);
  assert.deepEqual(f.gruppen![0].optionen.map((o) => o.an), [false, true]);
  const r1 = antwortAnwenden(DEF, f, p0, { art: "werte", werte: [30, 15] });
  assert.ok(r1.ok && r1.p.breite === 30 && r1.p.tiefe === 15 && r1.p.hoehe === 10);
  const r2 = antwortAnwenden(DEF, f, p0, { art: "wahl", gruppe: "deckel", wert: "true" });
  assert.ok(r2.ok && r2.p.deckel === true);
  const r3 = antwortAnwenden(DEF, f, p0, { art: "feld", feld: "anzahl", wert: 3 });
  assert.ok(r3.ok && r3.p.anzahl === 3);
  const r4 = antwortAnwenden(DEF, f, p0, { art: "feld", feld: "loecher", wert: '{"v":1,"punkte":[[5,5]]}' });
  assert.ok(r4.ok && r4.p.loecher === '{"bohrungen":[{"r":1,"x":5,"y":5}],"v":2}', "Liste kanonisch und migriert");
  const r5 = antwortAnwenden(DEF, f, p0, { art: "feld", feld: "anzahl", wert: 2.5 });
  assert.ok(!r5.ok && /anzahl/.test(r5.grund));
  assert.ok(!antwortAnwenden(DEF, f, p0, { art: "punkt", punkt: { p: [0, 0, 0] } }).ok);
  assert.ok(!antwortAnwenden(DEF, f, p0, { art: "feld", feld: "farbe", wert: 1 }).ok);
  // „zuletzt benutzt“: gemerkte Werte über den Vorgaben, ein ungültiger bzw. fremder fällt einzeln weg
  vorgabenMerken("test.probequader", { breite: 44, tiefe: 999, unbekannt: 1 });
  const p1 = startParameter(DEF);
  assert.equal(p1.breite, 44);
  assert.equal(p1.tiefe, 10, "999 liegt über max");
  assert.equal("unbekannt" in p1, false);
  einstellen("befehlsVorgaben", {});
});

await test("Zuordnung: Einzelteil ↔ erstes Teil, neue Rolle relativ, entfallene Rolle, verlorener Partner verhindert Neuanlage", () => {
  const t = (rolle: string, x: number): TeilErgebnis => ({ rolle, name: rolle, handle: 9, anordnung: verschiebung([x, 0, 0]), druckbar: true });
  const allein = szeneAus(koerper("a", 1, erz(), { platzierung: verschiebung([100, 0, 0]) }));
  const z1 = teileZuordnen(satzAufloesen(allein, "a"), [t("teil-1", 0), t("deckel", 30)]);
  assert.equal(z1.liste[0].objekt?.id, "a");
  assert.deepEqual(z1.liste[1].platzierung.slice(12, 15), [130, 0, 0], "Deckel relativ zum vorhandenen Teil");
  const satz = szeneAus(koerper("a", 1, erz({}, { id: "s", rolle: "teil-1", partner: ["d"] })), koerper("d", 2, erz({}, { id: "s", rolle: "deckel", partner: ["a"] })));
  const z2 = teileZuordnen(satzAufloesen(satz, "a"), [t("teil-1", 0)]);
  assert.deepEqual(z2.entfallen.map((m) => m.id), ["d"]);
  const verloren = szeneAus(koerper("a", 1, erz({}, { id: "s", rolle: "teil-1", partner: ["d"] })), koerper("d", 2));
  const z3 = teileZuordnen(satzAufloesen(verloren, "a"), [t("teil-1", 0), t("deckel", 30)]);
  assert.equal(z3.liste.length, 1);
  assert.deepEqual(z3.ausgelassen.map((x) => x.rolle), ["deckel"]);
});

// ── 2. Kern: der Pilot im Befehlsrahmen ─────────────────────────────────────────────────────────────────────
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden();
const anfragen = new Map<string, number>();
const k0 = new Set<Handle>(); // alles, was über K0 freigegeben wurde
const kern: KernV2 = {
  anfrage<A extends Art>(art: A, daten: Anfragen[A], o?: Parameters<KernV2["anfrage"]>[2]) {
    anfragen.set(art, (anfragen.get(art) ?? 0) + 1);
    if (art === "freigeben") for (const h of (daten as Anfragen["freigeben"]).handles) k0.add(h);
    return roh.anfrage(art, daten, o);
  },
};
kernSetzen(kern);
const zahl = (art: string) => anfragen.get(art) ?? 0;
// Lebend-Menge für die Eigentumsregel: alle je gesehenen Szenen-Handles (Obermenge von Szene ∪ Verlauf – sicher)
const gesehen = new Set<Handle>();
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 10000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
// Befehl starten und der Reihe nach beantworten (wie Tippen/Klicken)
async function bedienen(id: string, ...liste: Antwort[]) {
  return bedienenMit(id, undefined, ...liste);
}
async function bedienenMit(id: string, parameter: unknown, ...liste: Antwort[]) {
  meldung.value = null;
  const lauf = parameter === undefined ? starten(id) : starten(id, { parameter });
  const gesehenF: Anforderung[] = [];
  for (const a of liste) {
    const f = await warteAuf(() => anforderung.value, `Anforderung in ${id}`);
    gesehenF.push(f);
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  const r = await lauf;
  assert.equal(aktiv.value, null, `${id} läuft noch`);
  return { r, gesehen: gesehenF };
}
// Nach einem Lauf: keine Anfrage offen, Aufräumen der Epoche gelaufen
async function ruhe() {
  await schlaf(120);
  await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value, "Ruhe");
  await schlaf(20);
}
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const fertig: Antwort = { art: "fertig" };
type K = Extract<SzObjekt, { art: "koerper" }>;
const koerperListe = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
const objekt = (id: string) => zustand.value.szene.objekte.get(id) as K;
const volumen = async (h: Handle) => (await kern.anfrage("info", { handle: h })).volumen;
const lebt = async (h: Handle) => (await kern.anfrage("info", { handle: h }).then(() => true, (e) => ((e as { code?: string }).code === "nicht_gefunden" ? false : Promise.reject(e))));
const handleZahl = async () => (await kern.anfrage("status", {})).handles;
const waehlen = (ids: string[]) => uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: ids, teile: [] } }, true);
const setzenZu = (o: SzObjekt) => uebernehmen("Testzustand", { szene: mitObjekt(zustand.value.szene, o), auswahl: zustand.value.auswahl });
const kx = (signal = new AbortController().signal): FernKontext => ({ methode: "erzeuger.setzen", signal, client: { id: 7, name: "test", cwd: null }, zeitlimitMs: 0 });
const setzen = (id: string, parameter: Record<string, unknown>, extra: Record<string, unknown> = {}) => ausfuehren("erzeuger.setzen", { id, parameter, ...extra }, kx()) as Promise<{ id: string; geaendert: string[]; info: { name?: string; wert: string }[]; hinweise: string[]; stand: number }>;
async function setzenFehler(id: string, parameter: Record<string, unknown>, kuerzel: string, extra: Record<string, unknown> = {}) {
  try {
    await setzen(id, parameter, extra);
  } catch (e) {
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, kuerzel, `erwartet ${kuerzel}, kam ${f.kuerzel}: ${f.text}`);
    return f;
  }
  assert.fail(`erwartet: Fehler ${kuerzel}`);
}
const neueSzene = () => laden(alsZustand(leereSzene()));

console.log(`Kern: ${kernArt}`);
let pilot = ""; // Id des Pilot-Objekts über mehrere Tests

await test(`[${kernArt}] Neu: ein Schritt, Erzeuger mit Parametern (ohne Profil-Schnappschuss), Volumen; „zuletzt benutzt“`, async () => {
  grundeinstellung();
  neueSzene();
  const { r } = await bedienen("test.probequader", tippen(30, 20, 10), fertig);
  assert.equal(r.status, "fertig");
  assert.deepEqual(r.schritte, ["Probequader"]);
  const [o] = koerperListe();
  pilot = o.id;
  assert.equal(o.name, "Probequader 1");
  assert.deepEqual(o.erzeuger?.parameter, { breite: 30, tiefe: 20, hoehe: 10, deckel: false, anzahl: 1, loecher: KEINE });
  assert.equal(o.erzeuger?.version, 2);
  assert.ok(!Object.hasOwn(o.erzeuger ?? {}, "profil"), "seit 0.8.6 ohne Schnappschuss");
  assert.equal(o.erzeuger?.bezugsFlaechen?.[0].rolle, "oben");
  assert.equal(o.erzeuger?.satz, undefined, "ein Teil: kein Satz");
  istNahe(await volumen(o.handle), 6000, "30 × 20 × 10");
  assert.deepEqual(zustand.value.auswahl.objekte, [o.id], "neues Teil ausgewählt");
  assert.equal(einstellungen.value.befehlsVorgaben["test.probequader"]?.breite, 30, "gemerkt");
});

await test(`[${kernArt}] Bearbeiten: EIN Schritt, Id/Name/Platzierung bleiben, Farben und Maße auf alten Tags weg (Hinweis), Undo`, async () => {
  const o0 = objekt(pilot);
  const info0 = await kern.anfrage("info", { handle: o0.handle });
  const oben = info0.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!.tag;
  const unten = info0.flaechen.find((f) => f.ebene && f.ebene.normale[2] < -0.99)!.tag;
  setzenZu({ ...o0, platzierung: drehung([0, 0, 1], 90, [0, 0, 0]).map((v, i) => (i === 12 ? v + 50 : v)), flaechenFarben: [[oben, "#ff0000"]] });
  setzenZu({ id: "mass1", name: "Höhe", art: "mass", platzierung: [...EINHEIT], sichtbar: true, gesperrt: false, massArt: "abstand", ziele: [{ objekt: pilot, tag: oben }, { objekt: pilot, tag: unten }], wert: 10, position: [0, 0, 0] });
  const vorher = zustand.value;
  const alt = objekt(pilot);
  waehlen([pilot]);
  const { r } = await bedienen("test.probequader", tippen(40, 20, 10), fertig);
  assert.deepEqual(r.schritte, ["Probequader geändert"]);
  assert.equal(schrittName.value.zurueck, "Probequader geändert");
  const o = objekt(pilot);
  assert.equal(o.id, pilot);
  assert.equal(o.name, alt.name);
  assert.deepEqual(o.platzierung, alt.platzierung, "Platzierung bleibt");
  assert.notEqual(o.handle, alt.handle);
  assert.equal(o.erzeuger?.parameter.breite, 40);
  istNahe(await volumen(o.handle), 8000, "40 × 20 × 10");
  assert.deepEqual(o.flaechenFarben, [], "Farbe auf alter Fläche entfernt");
  assert.equal(zustand.value.szene.objekte.has("mass1"), false, "Maß auf alten Flächen entfernt");
  assert.match(meldung.value?.text ?? "", /Flächenfarbe auf alten Flächen entfernt.*Maß auf alten Flächen entfernt/);
  assert.equal(koerperListe().length, 1);
  // Bearbeiten ohne Änderung: kein Schritt
  const stand0 = zustand.value;
  await bedienen("test.probequader", fertig);
  assert.equal(zustand.value, stand0, "Enter unverändert beim Bearbeiten: nichts");
  // ein Rückgängig = vor dem Bearbeiten
  rueckgaengig();
  assert.equal(zustand.value.szene, vorher.szene);
  assert.equal(objekt(pilot).handle, alt.handle);
  istNahe(await volumen(alt.handle), 6000, "alter Körper lebt");
  wiederholen();
  assert.equal(objekt(pilot).erzeuger?.parameter.breite, 40);
});

await test(`[${kernArt}] Speichern/Laden: Parameter überleben, Bearbeiten nach dem Laden ergibt dasselbe Volumen`, async () => {
  const vor = objekt(pilot);
  const szene = await projektLesen(await projektSchreiben(zustand.value));
  laden(alsZustand(szene));
  const nach = objekt(pilot);
  assert.deepEqual(nach.erzeuger, vor.erzeuger);
  assert.deepEqual(nach.platzierung, vor.platzierung);
  istNahe(await volumen(nach.handle), 8000, "geladen");
  const b = await setzen(pilot, { breite: 30 });
  assert.deepEqual(b.geaendert, [pilot]);
  istNahe(await volumen(objekt(pilot).handle), 6000, "wie beim ersten Bau mit 30");
  assert.ok(!b.info.some((z) => z.name === "Profil"), "keine Profil-Zeile mehr");
  assert.ok(b.info.some((z) => z.name === "Spiel" && /je Seite/.test(z.wert)));
  const u = await setzen(pilot, { breite: 30 });
  assert.deepEqual(u.geaendert, [], "unverändert: kein Schritt");
});

await test(`[${kernArt}] Cache-Treffer ohne Kernaufruf: 20 → 31 → 30 → 31 baut den Quader nur dreimal`, async () => {
  einstellen("befehlsVorgaben", {});
  waehlen([]);
  const p0 = zahl("primitiv");
  const lauf = starten("test.probequader");
  let f = await warteAuf(() => anforderung.value, "Frage");
  let zuletzt = await warteAuf(() => vorschauKoerper.value, "Vorschau 20");
  for (const b of [31, 30, 31]) {
    antworten(tippen(b, 20, 10));
    f = await warteAuf(() => anforderung.value !== f && anforderung.value, "nächste Frage");
    const davor = zuletzt;
    zuletzt = await warteAuf(() => vorschauKoerper.value !== davor && vorschauKoerper.value, `Vorschau ${b}`);
  }
  abbrechen();
  await lauf;
  assert.equal(zahl("primitiv") - p0, 3, "20, 31 und 30 je einmal – das zweite 31 aus dem Teil-Cache");
  await ruhe();
});

await test(`[${kernArt}] Eigentum: Übernehmen, dann Esc – Übernommenes lebt, Vorschau per K0 weg, Handle-Zahl vorher = nachher`, async () => {
  await ruhe();
  const vorher = await handleZahl();
  const h1 = objekt(pilot).handle;
  waehlen([pilot]);
  const lauf = starten("test.probequader");
  let f = await warteAuf(() => anforderung.value, "Frage");
  antworten(tippen(33, 20, 10));
  f = await warteAuf(() => anforderung.value !== f && anforderung.value, "nächste Frage");
  const h2 = await warteAuf(() => vorschauKoerper.value !== null && vorschauKoerper.value !== h1 && vorschauKoerper.value, "Vorschau");
  abbrechen();
  assert.equal((await lauf).status, "abgebrochen");
  await ruhe();
  assert.ok(k0.has(h2), "Vorschau über sicherFreigeben (K0) weg");
  assert.ok(!k0.has(h1), "Übernommenes nie per K0");
  assert.ok(await lebt(h1));
  assert.equal(await lebt(h2), false);
  assert.equal(await handleZahl(), vorher, "Handle-Zahl vorher = nachher");
});

await test(`[${kernArt}] Eigentum: Undo nach Verdrängen – verdrängte Vorschau per K0 weg, alter Stand lebt, Redo auch`, async () => {
  // Mit Löchern: das Ergebnis ist ein Boolean (gehört dem Lauf), nicht der Quader aus dem Cache
  await setzen(pilot, { loecher: '{"v":2,"bohrungen":[{"x":5,"y":5,"r":1}]}' });
  const h1 = objekt(pilot).handle;
  istNahe(await volumen(h1), pilotVolumen(30, 20, 10, [{ r: 1 }]), "mit Loch");
  waehlen([pilot]);
  const lauf = starten("test.probequader");
  let f = await warteAuf(() => anforderung.value, "Frage");
  antworten(tippen(35, 20, 10));
  f = await warteAuf(() => anforderung.value !== f && anforderung.value, "nächste Frage");
  const p1 = await warteAuf(() => vorschauKoerper.value !== null && vorschauKoerper.value !== h1 && vorschauKoerper.value, "Vorschau 35");
  antworten(tippen(36, 20, 10));
  f = await warteAuf(() => anforderung.value !== f && anforderung.value, "nächste Frage");
  const p2 = await warteAuf(() => vorschauKoerper.value !== null && vorschauKoerper.value !== p1 && vorschauKoerper.value, "Vorschau 36");
  await schlaf(30);
  assert.ok(k0.has(p1), "verdrängte Vorschau sofort per K0");
  antworten(fertig);
  await lauf;
  assert.equal(objekt(pilot).handle, p2, "fertige Vorschau übernommen, nicht neu gerechnet");
  await ruhe();
  rueckgaengig();
  assert.equal(objekt(pilot).handle, h1);
  istNahe(await volumen(h1), pilotVolumen(30, 20, 10, [{ r: 1 }]), "Undo: alter Körper lebt");
  wiederholen();
  istNahe(await volumen(p2), pilotVolumen(36, 20, 10, [{ r: 1 }]), "Redo: neuer Körper lebt");
  await setzen(pilot, { loecher: KEINE, breite: 30 });
});

await test(`[${kernArt}] Satz mit 2 Teilen: Boden + Deckel, Gruppe, druckOben; Bearbeiten rechnet beide in EINEM Schritt`, async () => {
  neueSzene();
  einstellen("befehlsVorgaben", {});
  waehlen([]);
  await bedienen("test.probequader", { art: "wahl", gruppe: "deckel", wert: "true" }, fertig);
  const teile = koerperListe();
  assert.equal(teile.length, 2);
  const boden = teile.find((t) => t.erzeuger?.satz?.rolle === "teil-1")!;
  const deckel = teile.find((t) => t.erzeuger?.satz?.rolle === "deckel")!;
  assert.equal(boden.erzeuger!.satz!.id, deckel.erzeuger!.satz!.id);
  assert.deepEqual(boden.erzeuger!.satz!.partner, [deckel.id]);
  assert.deepEqual(deckel.erzeuger!.satz!.partner, [boden.id]);
  assert.ok(boden.gruppe && boden.gruppe === deckel.gruppe, "eine Szenengruppe");
  assert.equal(zustand.value.szene.gruppen.find((g) => g.id === boden.gruppe)?.name, "Probequader 1");
  assert.deepEqual(deckel.druckOben, [0, 0, -1]);
  assert.deepEqual(deckel.platzierung.slice(12, 15), [0, 15, 0], "Deckel neben dem Boden (Drucklage)");
  const rand = STARTWERTE.spiel.gehaeuse;
  istNahe(await volumen(deckel.handle), (20 + 2 * rand) * (10 + 2 * rand) * 2, "Deckel mit Spiel je Seite");
  // Bearbeiten über Fern am Boden: beide neu, Ids bleiben, ein Schritt
  const schritt = schrittName.value.zurueck;
  const b = await setzen(boden.id, { breite: 40 });
  assert.deepEqual(new Set(b.geaendert), new Set([boden.id, deckel.id]));
  istNahe(await volumen(objekt(deckel.id).handle), (40 + 2 * rand) * (10 + 2 * rand) * 2, "Deckel rechnet mit");
  istNahe(await volumen(objekt(boden.id).handle), 4000, "Boden");
  assert.equal(schrittName.value.zurueck, "Probequader geändert");
  rueckgaengig();
  assert.equal(schrittName.value.zurueck, schritt, "ein Schritt für beide");
  wiederholen();
  // Deckel abwählen → Deckel entfällt im selben Schritt, Satz löst sich
  const ohne = await setzen(boden.id, { deckel: false });
  assert.deepEqual(ohne.geaendert, [boden.id]);
  assert.equal(zustand.value.szene.objekte.has(deckel.id), false);
  assert.equal(objekt(boden.id).erzeuger?.satz, undefined);
  assert.ok(ohne.hinweise.some((h) => /entfällt/.test(h)));
  rueckgaengig();
});

await test(`[${kernArt}] Skalierter Partner rechnet nicht mit: Deckel bleibt (Regel je Teil), Boden neu`, async () => {
  const boden = koerperListe().find((t) => t.erzeuger?.satz?.rolle === "teil-1")!;
  const deckel = koerperListe().find((t) => t.erzeuger?.satz?.rolle === "deckel")!;
  setzenZu({ ...deckel, platzierung: skalierung(1.5) });
  const b = await setzen(boden.id, { breite: 30 });
  assert.deepEqual(b.geaendert, [boden.id]);
  assert.equal(objekt(deckel.id).handle, deckel.handle, "skalierter Deckel unverändert");
  assert.ok(b.hinweise.some((h) => /Deckel.*skaliert/.test(h)), b.hinweise.join(" | "));
  istNahe(await volumen(objekt(boden.id).handle), 3000, "Boden 30 × 10 × 10");
  rueckgaengig();
  rueckgaengig();
  assert.deepEqual(objekt(deckel.id).platzierung, deckel.platzierung);
});

await test(`[${kernArt}] Ein Partner flach: der Deckel bleibt unverändert, der Boden rechnet allein, Hinweise`, async () => {
  const boden = koerperListe().find((t) => t.erzeuger?.satz?.rolle === "teil-1")!;
  const deckel = koerperListe().find((t) => t.erzeuger?.satz?.rolle === "deckel")!;
  const { erzeuger: _weg, ...flach } = deckel;
  void _weg;
  setzenZu(flach as SzObjekt); // wie nach einer Direktbearbeitung (flach())
  const b = await setzen(boden.id, { breite: 25 }, { trotzdem: true });
  assert.deepEqual(b.geaendert, [boden.id]);
  assert.equal(objekt(deckel.id).handle, deckel.handle, "flacher Partner unverändert");
  assert.deepEqual(objekt(boden.id).erzeuger?.satz?.partner, [deckel.id], "verlorener Partner bleibt genannt");
  assert.equal(objekt(boden.id).erzeuger?.satz?.rolle, "teil-1", "Rolle bleibt");
  assert.ok(b.hinweise.some((h) => /flach/.test(h)) && b.hinweise.some((h) => /nicht neu angelegt/.test(h)), b.hinweise.join(" | "));
  istNahe(await volumen(objekt(boden.id).handle), 2500, "Boden 25 × 10 × 10");
  // Noch einmal: wieder kein neuer Deckel, der Boden bleibt Boden
  await setzen(boden.id, { breite: 26 }, { trotzdem: true });
  assert.equal(koerperListe().length, 2);
  istNahe(await volumen(objekt(boden.id).handle), 2600, "Boden 26 × 10 × 10");
});

await test(`[${kernArt}] Gelöschter Partner, zweimal bearbeitet: der Deckel bleibt Deckel, der Boden entsteht nicht neu`, async () => {
  neueSzene();
  einstellen("befehlsVorgaben", {});
  waehlen([]);
  await bedienen("test.probequader", { art: "wahl", gruppe: "deckel", wert: "true" }, fertig);
  const boden = koerperListe().find((t) => t.erzeuger?.satz?.rolle === "teil-1")!;
  const deckel = koerperListe().find((t) => t.erzeuger?.satz?.rolle === "deckel")!;
  uebernehmen("Löschen", { szene: ohneObjekte(zustand.value.szene, [boden.id]), auswahl: { objekte: [], teile: [] } });
  const rand = STARTWERTE.spiel.gehaeuse;
  for (const b of [30, 31]) {
    const r = await setzen(deckel.id, { breite: b });
    assert.deepEqual(r.geaendert, [deckel.id]);
    assert.equal(koerperListe().length, 1, "kein neuer Boden");
    assert.equal(objekt(deckel.id).erzeuger?.satz?.rolle, "deckel");
    istNahe(await volumen(objekt(deckel.id).handle), (b + 2 * rand) * (10 + 2 * rand) * 2, `Deckel bleibt Deckel (${b})`);
  }
});

await test(`[${kernArt}] Skaliert/gespiegelt = Bearbeiten gesperrt (Befehl, Umschalt+E, Fern); unbekannte Version nur lesen, bitgleich gespeichert`, async () => {
  const boden = koerperListe().find((t) => t.erzeuger)!;
  setzenZu({ ...boden, platzierung: skalierung(2) });
  assert.equal(bearbeitbar(objekt(boden.id)).ok, false);
  waehlen([boden.id]);
  const stand0 = zustand.value;
  await bedienen("test.probequader");
  assert.match(meldung.value?.text ?? "", /skaliert – Skalierung zurücksetzen oder einbacken \(macht flach\)/);
  assert.equal(zustand.value, stand0, "kein Schritt");
  await bedienen("erzeuger.bearbeiten");
  assert.match(meldung.value?.text ?? "", /skaliert/);
  const f = await setzenFehler(boden.id, { breite: 30 }, "verboten");
  assert.match(f.text, /skaliert/);
  setzenZu({ ...objekt(boden.id), platzierung: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
  assert.match((await setzenFehler(boden.id, { breite: 30 }, "verboten")).text, /gespiegelt/);
  setzenZu({ ...objekt(boden.id), platzierung: [...EINHEIT] });
  // Erzeuger aus einer neueren Version: nur lesen, Daten bleiben bitgleich (auch unbekannte Felder)
  const zukunft = { art: "probequader", version: 3, parameter: { breite: 1, neu: "x" }, morgen: { a: [1, 2] } } as unknown as Erzeuger;
  setzenZu({ ...objekt(boden.id), erzeuger: zukunft });
  const g = bearbeitbar(objekt(boden.id));
  assert.ok(!g.ok && g.sperre === "neuer" && /neuerer Formwerk-Version/.test(g.grund));
  assert.match((await setzenFehler(boden.id, { breite: 30 }, "verboten")).text, /neuerer Formwerk-Version/);
  const fremd = { art: "unbekannt-xyz", version: 1, parameter: {} } as Erzeuger;
  setzenZu(koerper("fremd", objekt(boden.id).handle, fremd));
  assert.equal(bearbeitbar(objekt("fremd")).ok, false);
  const szene = await projektLesen(await projektSchreiben(zustand.value));
  assert.equal(JSON.stringify((szene.objekte.get(boden.id) as K).erzeuger), JSON.stringify(zukunft), "bitgleich zurück");
  assert.equal(JSON.stringify((szene.objekte.get("fremd") as K).erzeuger), JSON.stringify(fremd));
});

await test(`[${kernArt}] Eigentum: Serie mit gemeinsamem Handle – ein Teil gelöscht, das andere bleibt gültig`, async () => {
  neueSzene();
  einstellen("befehlsVorgaben", {});
  waehlen([]);
  await bedienen("test.probequader", tippen(10, 10, 10), { art: "feld", feld: "anzahl", wert: 2 }, fertig);
  const [a, b] = koerperListe();
  assert.equal(a.handle, b.handle, "Serie teilt sich ein Handle");
  assert.deepEqual(b.platzierung.slice(12, 15), [15, 0, 0]);
  assert.equal(a.erzeuger?.satz?.id, b.erzeuger?.satz?.id);
  uebernehmen("Löschen", { szene: ohneObjekte(zustand.value.szene, [a.id]), auswahl: { objekte: [], teile: [] } });
  await ruhe();
  assert.deepEqual(await sicherFreigeben(kern, [b.handle]), [], "K0 verweigert: das andere Teil hält es");
  istNahe(await volumen(b.handle), 1000, "übriges Teil gültig");
  // Bearbeiten des übrigen Teils: der gelöschte Partner entsteht nicht neu
  const r = await setzen(b.id, { hoehe: 12 });
  assert.deepEqual(r.geaendert, [b.id]);
  assert.equal(koerperListe().length, 1);
  assert.ok(r.hinweise.some((h) => /gelöscht/.test(h)));
  istNahe(await volumen(objekt(b.id).handle), 1200, "10 × 10 × 12");
});

await test(`[${kernArt}] Handle-Zahl vorher = nachher: neuer Satz mit 5 Vorschauen, dann Esc`, async () => {
  await ruhe();
  const vorher = await handleZahl();
  einstellen("befehlsVorgaben", {});
  waehlen([]);
  const stand0 = zustand.value;
  await ruhe();
  const vorher2 = await handleZahl();
  const lauf = starten("test.probequader");
  let f = await warteAuf(() => anforderung.value, "Frage");
  antworten({ art: "wahl", gruppe: "deckel", wert: "true" });
  for (const b of [21, 22, 23, 24]) {
    f = await warteAuf(() => anforderung.value !== f && anforderung.value, "nächste Frage");
    antworten(tippen(b, 10, 10));
  }
  await warteAuf(() => anforderung.value !== f && anforderung.value, "letzte Frage");
  await schlaf(50);
  abbrechen();
  assert.equal((await lauf).status, "abgebrochen");
  await ruhe();
  assert.equal(await handleZahl(), vorher2, "nach Esc wie vorher");
  assert.equal(vorher2, vorher);
  assert.equal(zustand.value.szene, stand0.szene);
});

await test(`[${kernArt}] Fern erzeuger.setzen: Liste, params/befehl_fehler mit Feld, nicht_gefunden, stand_veraltet, belegt; Umschalt+E`, async () => {
  const [o] = koerperListe();
  const r = await setzen(o.id, { loecher: '{ "v": 2, "bohrungen": [ { "y": 5, "x": 5, "r": 1 } ] }' });
  assert.equal(objekt(o.id).erzeuger?.parameter.loecher, '{"bohrungen":[{"r":1,"x":5,"y":5}],"v":2}', "kanonisch gespeichert");
  istNahe(await volumen(objekt(o.id).handle), pilotVolumen(10, 10, 12, [{ r: 1 }]), "Loch abgezogen");
  assert.equal(typeof r.stand, "number");
  const unbekannt = await setzenFehler(o.id, { farbe: 3 }, "params");
  assert.equal((unbekannt.daten as { probleme: { pfad: string }[] }).probleme[0].pfad, "parameter.farbe");
  const typ = await setzenFehler(o.id, { breite: "breit" }, "params");
  assert.equal((typ.daten as { probleme: { pfad: string }[] }).probleme[0].pfad, "parameter.breite");
  const liste3 = await setzenFehler(o.id, { loecher: '{"v":3,"bohrungen":[]}' }, "params");
  assert.match(liste3.text, /nur lesbar/);
  const plan = await setzenFehler(o.id, { deckel: true, anzahl: 2 }, "befehl_fehler");
  assert.equal((plan.daten as { feld?: string }).feld, "anzahl");
  const raus = await setzenFehler(o.id, { loecher: '{"v":2,"bohrungen":[{"x":0.5,"y":5,"r":1}]}' }, "befehl_fehler");
  assert.equal((raus.daten as { feld?: string }).feld, "loecher");
  await setzenFehler("gibtsnicht", { breite: 3 }, "nicht_gefunden");
  await setzenFehler(o.id, { breite: 3 }, "stand_veraltet", { erwarteterStand: 1 });
  // Der Nutzer bedient einen Befehl → belegt, sein Befehl läuft weiter
  const lauf = starten("test.probequader");
  await warteAuf(() => anforderung.value, "Frage");
  await setzenFehler(o.id, { breite: 3 }, "belegt");
  assert.ok(aktiv.value, "der Befehl des Nutzers läuft noch");
  abbrechen();
  await lauf;
  // Umschalt+E: „Erzeuger bearbeiten“ verteilt nach der Art
  waehlen([o.id]);
  await bedienen("erzeuger.bearbeiten", tippen(12, 10, 12), fertig);
  istNahe(await volumen(objekt(o.id).handle), pilotVolumen(12, 10, 12, [{ r: 1 }]), "über erzeuger.bearbeiten");
  assert.equal(schrittName.value.zurueck, "Probequader geändert");
  await ruhe();
});

// Regler-Redo (wie Blenders „Adjust Last Operation“): Parameter ändern direkt nach dem Lauf
// ersetzt dessen Verlaufsschritt. Sollwerte analytisch: Volumen B × T × H, Undo-Stände nach Zahl der Schritte.
await test(`[${kernArt}] Regler-Redo: Nachjustieren direkt danach ersetzt den Schritt; jeder andere Schritt (auch ein Auswahl-Klick) bricht es`, async () => {
  grundeinstellung();
  neueSzene();
  letztenErzeugerLaufVergessen();
  const leer = zustand.value.szene;
  const { r: r1 } = await bedienen("test.probequader", tippen(30, 20, 10), fertig);
  assert.deepEqual(r1.schritte, ["Probequader"]);
  const [o] = koerperListe();
  const l1 = letzterErzeugerLauf();
  assert.ok(l1 && l1.name === "Probequader" && l1.zustand === zustand.value && l1.ids.join() === o.id);
  assert.deepEqual(l1.parameter, { breite: 30, tiefe: 20, hoehe: 10, deckel: false, anzahl: 1, loecher: KEINE }, "letzte Werte");
  // 1. gleich danach (das neue Teil ist gewählt → Einstieg a): ersetzt „Probequader“, kein neuer Schritt
  const h1 = o.handle;
  const { r: r2 } = await bedienen("test.probequader", tippen(40, 20, 10), fertig);
  assert.deepEqual(r2.schritte, [], "am Rahmen vorbei ersetzt – kein eigener Schritt");
  assert.equal(schrittName.value.zurueck, "Probequader", "Name des ersetzten Schritts bleibt");
  assert.equal(objekt(o.id).name, "Probequader 1");
  istNahe(await volumen(objekt(o.id).handle), 8000, "40 × 20 × 10");
  assert.equal(objekt(o.id).erzeuger?.parameter.breite, 40);
  assert.equal(einstellungen.value.befehlsVorgaben["test.probequader"]?.breite, 40, "letzte Werte je Befehl");
  await bedienen("test.probequader", tippen(50, 20, 10), fertig); // noch einmal: ersetzt wieder
  istNahe(await volumen(objekt(o.id).handle), 10000, "50 × 20 × 10");
  assert.equal(schrittName.value.zurueck, "Probequader");
  // EIN Undo nimmt Erzeugen und alles Nachjustieren zurück; Redo bringt den letzten Stand
  assert.ok(rueckgaengig());
  assert.equal(zustand.value.szene, leer, "vor dem Erzeugen");
  assert.equal(koerperListe().length, 0);
  assert.ok(wiederholen());
  istNahe(await volumen(objekt(o.id).handle), 10000, "Redo");
  assert.notEqual(objekt(o.id).handle, h1);
  // 2. ein Auswahl-Klick dazwischen bricht es (Blender: jeder andere Schritt) → normales Bearbeiten
  waehlen([]);
  waehlen([o.id]);
  const { r: r2b } = await bedienen("test.probequader", tippen(50, 20, 12), fertig);
  assert.deepEqual(r2b.schritte, ["Probequader geändert"]);
  assert.ok(rueckgaengig() && rueckgaengig(), "Auswahl-Schritt und Bearbeiten einzeln zurück");
  assert.equal(objekt(o.id).erzeuger?.parameter.hoehe, 10);
  assert.ok(wiederholen() && wiederholen());
  // 3. eine andere Änderung dazwischen (Verschieben) → normales Bearbeiten: neuer Schritt
  setzenZu({ ...objekt(o.id), platzierung: verschiebung([5, 0, 0]) });
  const { r: r3 } = await bedienen("test.probequader", tippen(20, 20, 10), fertig);
  assert.deepEqual(r3.schritte, ["Probequader geändert"]);
  istNahe(await volumen(objekt(o.id).handle), 4000, "20 × 20 × 10");
  // … und das Nachjustieren gleich danach ersetzt jetzt „Probequader geändert“
  await bedienen("test.probequader", tippen(25, 20, 10), fertig);
  assert.equal(schrittName.value.zurueck, "Probequader geändert");
  assert.ok(rueckgaengig());
  assert.equal(objekt(o.id).erzeuger?.parameter.breite, 50, "ein Undo = vor dem Bearbeiten");
  assert.deepEqual(objekt(o.id).platzierung, verschiebung([5, 0, 0]));
  // 4. nach einem Undo nicht: der Stand ist nicht mehr der des Laufs → neuer Schritt
  await bedienen("test.probequader", tippen(30, 20, 10), fertig);
  assert.equal(schrittName.value.zurueck, "Probequader geändert");
  assert.ok(rueckgaengig());
  assert.equal(objekt(o.id).erzeuger?.parameter.breite, 50);
  assert.ok(wiederholen());
  // 5. Fern (erzeuger.setzen) ersetzt nie und vergisst den letzten Lauf: danach wieder ein neuer Schritt
  await setzen(o.id, { breite: 35 });
  assert.equal(letzterErzeugerLauf(), null);
  waehlen([o.id]);
  const { r: r5 } = await bedienen("test.probequader", tippen(36, 20, 10), fertig);
  assert.deepEqual(r5.schritte, ["Probequader geändert"]);
  istNahe(await volumen(objekt(o.id).handle), 36 * 200, "36 × 20 × 10");
  await ruhe();
});

// (1) Nachjustieren setzt auf dem Stand VOR dem ersetzten Schritt auf – ein Deckel, den das erste
// Nachjustieren entfernt hat, kommt mit Id, Name und Platzierung zurück; (2) Undo + Redo beendet das Nachjustieren.
await test(`[${kernArt}] Regler-Redo auf dem Stand davor: Deckel aus → gleich wieder an = alter Deckel (Id, Name, Platzierung); Undo+Redo bricht es`, async () => {
  grundeinstellung();
  neueSzene();
  letztenErzeugerLaufVergessen();
  const { r: r0 } = await bedienen("test.probequader", tippen(30, 20, 10), { art: "wahl", gruppe: "deckel", wert: "true" }, fertig);
  assert.deepEqual(r0.schritte, ["Probequader"]);
  const boden = koerperListe().find((x) => x.erzeuger?.satz?.rolle === "teil-1")!;
  const deckel0 = koerperListe().find((x) => x.erzeuger?.satz?.rolle === "deckel")!;
  // vom Nutzer umbenannt und verschoben (eigener Schritt: das Nachjustieren des Erzeugens ist damit vorbei)
  setzenZu({ ...deckel0, name: "Mein Deckel", platzierung: verschiebung([70, 0, 0]) });
  const vorAus = zustand.value;
  waehlen([boden.id]);
  const { r: r1 } = await bedienen("test.probequader", { art: "wahl", gruppe: "deckel", wert: "false" }, fertig);
  assert.deepEqual(r1.schritte, ["Probequader geändert"]);
  assert.equal(zustand.value.szene.objekte.has(deckel0.id), false, "Deckel aus");
  // gleich danach wieder an: ersetzt „Probequader geändert“ und baut auf dem Stand davor – der Deckel von vorher
  const { r: r2 } = await bedienen("test.probequader", { art: "wahl", gruppe: "deckel", wert: "true" }, fertig);
  assert.deepEqual(r2.schritte, []);
  const deckel = objekt(deckel0.id);
  assert.ok(deckel, "derselbe Deckel (Id)");
  assert.equal(deckel.name, "Mein Deckel");
  assert.deepEqual(deckel.platzierung, verschiebung([70, 0, 0]));
  const rand = STARTWERTE.spiel.gehaeuse;
  istNahe(await volumen(deckel.handle), (30 + 2 * rand) * (20 + 2 * rand) * 2, "Deckel (B + 2·Rand) × (T + 2·Rand) × 2");
  assert.equal(koerperListe().length, 2);
  assert.equal(schrittName.value.zurueck, "Probequader geändert");
  assert.ok(rueckgaengig());
  assert.equal(zustand.value.szene, vorAus.szene, "ein Undo = vor dem ersten Nachjustieren");
  // (2) Erzeugen → Undo → Redo → Parameter ändern: neuer Schritt, das Undo danach nimmt nur die Änderung zurück
  neueSzene();
  await bedienen("test.probequader", tippen(32, 20, 10), { art: "wahl", gruppe: "deckel", wert: "false" }, fertig); // ≠ „zuletzt benutzt“
  assert.equal(koerperListe().length, 1);
  const [q] = koerperListe();
  assert.ok(rueckgaengig() && wiederholen());
  const { r: r3 } = await bedienen("test.probequader", tippen(31, 20, 10), fertig);
  assert.deepEqual(r3.schritte, ["Probequader geändert"]);
  assert.ok(rueckgaengig());
  assert.equal(objekt(q.id)?.erzeuger?.parameter.breite, 32, "nur die Änderung zurück, das Objekt bleibt");
  await ruhe();
});

await test(`[${kernArt}] Regler-Redo: Auswahl als Tags in den Parametern (ErzeugerStart.auswahl) – bearbeitet und gemerkt wie gegeben`, async () => {
  const [o] = koerperListe();
  const info = await kern.anfrage("info", { handle: o.handle });
  const oben = info.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!.tag;
  const auswahl = { objekte: [o.id], teile: [{ objekt: o.id, art: "flaeche" as const, tag: oben }] };
  waehlen([]); // die aktuelle Auswahl ist leer – die Parameter tragen sie
  const vorher = zustand.value;
  // unverändert: kein Schritt, aber es wurde DIESES Objekt bearbeitet (Einstieg a aus den Parametern)
  const { gesehen: [f] } = await bedienenMit("test.probequader", { auswahl }, fertig);
  assert.match(f.hinweis ?? "", /bearbeiten/, "bearbeitet das Objekt aus den Parametern");
  assert.equal(zustand.value, vorher);
  await bedienenMit("test.probequader", { auswahl }, tippen(36, 20, 20), fertig);
  istNahe(await volumen(objekt(o.id).handle), 36 * 20 * 20, "36 × 20 × 20");
  // Ergebnis-Auswahl aus den Parametern: das Objekt bleibt gewählt, die Fläche nur, wenn ihr Tag den Neubau überlebt
  const tags = new Set((await kern.anfrage("info", { handle: objekt(o.id).handle })).flaechen.map((x) => x.tag));
  assert.deepEqual(zustand.value.auswahl.objekte, [o.id]);
  assert.deepEqual(zustand.value.auswahl.teile, tags.has(oben) ? auswahl.teile : []);
  assert.deepEqual(letzterErzeugerLauf()?.auswahl, auswahl, "die Auswahl des Laufs steht als Daten im letzten Lauf");
  await ruhe();
});

await test(`[${kernArt}] Umschalt+E mit dem ganzen gewählten Satz (Paar direkt nach dem Erzeugen) bearbeitet ihn; fremde Mehrfachauswahl nicht`, async () => {
  neueSzene();
  einstellen("befehlsVorgaben", {});
  waehlen([]);
  await bedienen("test.probequader", { art: "wahl", gruppe: "deckel", wert: "true" }, fertig);
  const boden = koerperListe().find((t) => t.erzeuger?.satz?.rolle === "teil-1")!;
  const deckel = koerperListe().find((t) => t.erzeuger?.satz?.rolle === "deckel")!;
  const rand = STARTWERTE.spiel.gehaeuse;
  waehlen([boden.id, deckel.id]);
  await bedienen("erzeuger.bearbeiten", tippen(30, 10, 10), fertig);
  istNahe(await volumen(objekt(boden.id).handle), 30 * 10 * 10, "Boden 30 × 10 × 10 über den gewählten Satz");
  istNahe(await volumen(objekt(deckel.id).handle), (30 + 2 * rand) * (10 + 2 * rand) * 2, "Deckel rechnet mit");
  assert.equal(schrittName.value.zurueck, "Probequader geändert");
  // Satz plus ein Körper ohne Erzeuger: weiter „genau ein Objekt“, kein Schritt
  setzenZu(koerper("ohne-erzeuger", objekt(boden.id).handle));
  waehlen([boden.id, deckel.id, "ohne-erzeuger"]);
  const stand0 = zustand.value;
  await bedienen("erzeuger.bearbeiten");
  assert.match(meldung.value?.text ?? "", /genau ein Objekt mit Erzeuger/);
  assert.equal(zustand.value, stand0, "kein Schritt");
  await ruhe();
});

console.log(`\nAlle ${n} Erzeuger-Tests bestanden (Kern: ${kernArt}).`);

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
