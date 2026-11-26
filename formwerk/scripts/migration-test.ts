// Migration 0.8 → 0.8.6 (druckerfrei) mit echten 0.8-Dateien (scripts/daten/0.8/, gespeichert mit der installierten
// 0.8.0 und ihrem Standardprofil zaribo-cht0.5 · PLA · Standard, dazu Dateien aus einem Praxistest über den
// MCP-Server). 0.8 hatte eingebaute Druckerprofile (Ids zaribo-cht0.5, bear-0.4, bear-cht1.0, generisch-0.4); die
// Migration rechnet mit den Schnappschüssen dieser Profile, die die Dateien tragen.
//   1. rein: jede Fixture hebt sich auf Format 3, die Meldung zählt richtig (Soll aus der Objektliste der Datei:
//      Erzeuger mit neuerer Version, Brim-Ohren, Probestücke); kein profil/drucker/material/raster/druckhilfe mehr
//   2. Kern: jede Fixture lädt; jedes Erzeuger-Objekt, mit den migrierten Parametern neu gebaut (über erzeuger.setzen
//      wie Fern und Umschalt+E: erst ein Wert daneben, dann zurück auf die migrierten Parameter), ergibt das
//      gespeicherte BREP – Volumen rel. ≤ 1e-6, Hülle ≤ 1e-4 mm (Regel „Geometrie bleibt“). Ausnahme: Drehknopf mit
//      Raster (≤ 1 Schicht, Info „aus 0.8 übernommen“)
//   3. Speichern → Manifest 3 → Laden → Speichern: gleiches Projekt-JSON, gleiche BREPs
//   4. synthetisch: Schnappschuss bear-0.4 · PETG · Qualität (Werte gesetzt) → Gehäuse-Spiel 0,3, Bohrungs-Zugabe 0,25
//   node scripts/migration-test.ts               → WASM, danach nativ (eigener Prozess)
//   node scripts/migration-test.ts --kern=nativ
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { effect } from "@preact/signals";
import { strFromU8, unzipSync } from "fflate";
import { alsZustand, projektLesen, projektMeldung, projektSchreiben } from "../src/app/projekt.ts";
import { kernSetzen, laden, offeneAnfragen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { aktiv } from "../src/befehle/rahmen.ts";
import { ALT_MIGRATIONEN, BAJONETT_PROBE_ROLLEN, DREHKNOPF_TASCHEN_TIEFE, DREHKNOPF_WELLEN_SITZ, migrationsText, PROBE_ERZEUGER, type ProfilAlt, projektMigrieren } from "../src/daten/migration.ts";
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden, setzenPlanen } from "../src/erzeuger/ablauf.ts";
import { bajonettAnmelden } from "../src/erzeuger/bajonett/befehl.ts";
import { gehaeuseAnmelden, GEHAEUSE } from "../src/erzeuger/gehaeuse/befehl.ts";
import { inlayAnmelden } from "../src/erzeuger/inlay/befehl.ts";
import { magnetAnmelden } from "../src/erzeuger/magnet/befehl.ts";
import { erzeugerDef } from "../src/erzeuger/registry.ts";
import { scharnierAnmelden } from "../src/erzeuger/scharnier/befehl.ts";
import type { Parameter } from "../src/erzeuger/typen.ts";
import { ausfuehren, type FernKontext } from "../src/fern/verteiler.ts";
import type { Anfragen, Art, Handle, Info, KernV2 } from "../src/kern2/protokoll.ts";
import { handlesVon, type SzObjekt } from "../src/szene/szene.ts";
import type { SchriftListe } from "../src/plattform.ts";
import { schriftQuelleSetzen } from "../src/text/schriften.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";
import { textAnmelden } from "../src/text/text.ts";
import { merkmalArt } from "../src/werkzeuge/merkmale.ts";
import { eurorackAnmelden } from "../src/werkzeuge/eurorack.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { eigentumEinrichten } from "../src/werkzeuge/werkzeugbau.ts";
import { eigenerMagnet, MAGNETE } from "../src/daten/magnete.ts";
import { type MagnetArt, magnetPlan } from "../src/werkzeuge/magnetplan.ts";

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

// Die installierten Schriften wie in der App (der Text der Fixture nutzt „DejaVu Sans Bold“)
const sc = createRequire(import.meta.url)("../electron/schriften.cjs") as { schriftenEinlesen(): Promise<SchriftListe> };
schriftQuelleSetzen({ liste: () => sc.schriftenEinlesen(), lesen: async (p: string) => new Uint8Array(await readFile(p)) });

// Alle Erzeuger wie in app/start.tsx (die Migration kennt sie über erzeugerDef und merkmalArt)
katalogAnmelden();
grundwerkzeugeAnmelden();
inlayAnmelden();
magnetAnmelden();
bajonettAnmelden();
scharnierAnmelden();
await zellenPluginLaden("vase"); // die Vase ist ein Zell-Plugin (plugins/vase)
erzeugerBearbeitenAnmelden();
erzeugerMethodenAnmelden();
gehaeuseAnmelden();
await zellenPluginLaden("gridfinity"); // Zell-Plugin (plugins/gridfinity)
eurorackAnmelden();
await zellenPluginLaden("drehknopf"); // Zell-Plugin (plugins/drehknopf)
textAnmelden();

const ORDNER = new URL("./daten/0.8/", import.meta.url);
const FIXTURES = readdirSync(ORDNER).filter((f) => f.endsWith(".3mf")).sort();
const datei = (f: string) => new Uint8Array(readFileSync(new URL(f, ORDNER)));
const rohJson = (d: Uint8Array): Record<string, unknown> => JSON.parse(strFromU8(unzipSync(d)["Metadata/formwerk.json"]));
type Roh = Record<string, unknown> & { erzeuger?: Record<string, unknown> & { satz?: { rolle?: string } } };

// ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────────

await test(`Fixtures da: ${FIXTURES.join(", ")} – zusammen < 4 MB, alle Format 2 aus 0.8.0`, () => {
  for (const f of ["zoo.3mf", "gehaeuse.3mf", "scharnier-platten.3mf", "handyhalter.3mf", "fuss-loch.3mf"]) assert.ok(FIXTURES.includes(f), f);
  const summe = FIXTURES.reduce((s, f) => s + datei(f).length, 0);
  assert.ok(summe < 4e6, `${summe} Byte`);
  for (const f of FIXTURES) {
    const m = rohJson(datei(f)).manifest as { version: number; app: string };
    assert.deepEqual([m.version, m.app.startsWith("Formwerk 0.8")], [2, true], f);
  }
});

// Soll der Meldung aus der Objektliste der Datei (nicht aus migration.ts): umgestellt wird jeder Erzeuger bekannter Art
// mit älterer Version, der weder Probestück noch Brim-Ohr ist; Vase und Text behalten ihre Version (nur profil weg)
function sollBericht(roh: Record<string, unknown>) {
  let erzeuger = 0, ohren = 0, proben = 0;
  for (const o of roh.objekte as Roh[]) {
    const e = o.erzeuger;
    if (o.druckhilfe !== undefined) ohren++;
    else if (e && (PROBE_ERZEUGER.includes(String(e.art)) || (e.art === "bajonett" && BAJONETT_PROBE_ROLLEN.includes(String(e.satz?.rolle))))) proben++;
    else if (e && (erzeugerDef(String(e.art))?.version ?? 0) > Number(e.version)) erzeuger++;
  }
  return { erzeuger, ohren, proben };
}

await test("1: jede Fixture hebt sich auf Format 3; Meldung zählt richtig – zoo: 14 Erzeuger · 1 Brim-Ohren · 21 Probestücke", () => {
  for (const f of FIXTURES) {
    const roh = rohJson(datei(f));
    const { roh: neu, bericht } = projektMigrieren(roh, erzeugerDef, merkmalArt);
    const soll = sollBericht(roh);
    assert.deepEqual([bericht.erzeuger, bericht.ohren, bericht.proben, bericht.fehler], [soll.erzeuger, soll.ohren, soll.proben, []], f);
    assert.equal((neu as { manifest: { version: number } }).manifest.version, 3, f);
    assert.equal(rohJson(datei(f)).manifest && (roh.manifest as { version: number }).version, 2, `${f}: Eingabe unverändert`);
  }
  // zoo, von Hand gezählt (Objektliste der Datei): Gehäuse 2 + Gridfinity 1 + Grundplatte 2 + Drehknopf 1 +
  // Magnet 2 + Bajonett 2 + Scharnier 2 + Inlay 1 + Eurorack 1 = 14 (Vase, Text v1 bleiben); Ohren 1; Proben:
  // Wellenprobe 4 + Bajonett-Probe 2 + Scharnier-Probe 6 + Inlay-Probe 6 + Passprobe 1 + Gehäuse-Probe 2 = 21
  const { bericht } = projektMigrieren(rohJson(datei("zoo.3mf")), erzeugerDef, merkmalArt);
  assert.equal(migrationsText(bericht), "Aus 0.8 übernommen: 14 Erzeuger umgestellt · 1 Brim-Ohren entfernt · 21 Probestücke flach");
  assert.equal(migrationsText(projektMigrieren(rohJson(datei("fuss-loch.3mf")), erzeugerDef, merkmalArt).bericht), null, "nur ein Netz: nichts umgestellt");
});

await test("1b: Gridfinity ohne angemeldetes Plugin (Zell-Plugin fehlt) – die Alt-Migration des Kerns hebt trotzdem auf v2, genau wie mit Plugin", () => {
  const ohne = (art: string) => (art.startsWith("gridfinity-") ? undefined : erzeugerDef(art));
  type E = { art?: unknown; version?: unknown; parameter?: unknown };
  const gf = (r: unknown) =>
    (r as { objekte: Roh[] }).objekte
      .map((o) => o.erzeuger as E | undefined)
      .filter((e): e is E => typeof e?.art === "string" && e.art.startsWith("gridfinity-"))
      .map((e) => [e.art, e.version, e.parameter]);
  const mit = projektMigrieren(rohJson(datei("zoo.3mf")), erzeugerDef, merkmalArt);
  const ohneP = projektMigrieren(rohJson(datei("zoo.3mf")), ohne, merkmalArt);
  assert.equal(gf(mit.roh).length, 3, "Gridfinity 1 + Grundplatte 2");
  assert.ok(gf(mit.roh).every(([, v]) => v === 2));
  assert.deepEqual(gf(ohneP.roh), gf(mit.roh));
  assert.equal(ohneP.bericht.erzeuger, mit.bericht.erzeuger, "mitgezählt");
});

await test("1c: Drehknopf ohne angemeldetes Plugin (Zell-Plugin fehlt) – die Alt-Migration des Kerns hebt trotzdem auf v2, genau wie mit Plugin; das Plugin nimmt die Parameter", () => {
  const ohne = (art: string) => (art === "drehknopf" ? undefined : erzeugerDef(art));
  type E = { art?: unknown; version?: unknown; parameter?: unknown };
  const knoepfe = (r: unknown) =>
    (r as { objekte: Roh[] }).objekte
      .map((o) => o.erzeuger as E | undefined)
      .filter((e): e is E => e?.art === "drehknopf")
      .map((e) => [e.version, e.parameter]);
  const mit = projektMigrieren(rohJson(datei("zoo.3mf")), erzeugerDef, merkmalArt);
  const ohneP = projektMigrieren(rohJson(datei("zoo.3mf")), ohne, merkmalArt);
  assert.equal(knoepfe(mit.roh).length, 1, "Drehknopf 1");
  assert.deepEqual(knoepfe(ohneP.roh), knoepfe(mit.roh));
  assert.equal(ohneP.bericht.erzeuger, mit.bericht.erzeuger, "mitgezählt");
  const [[version, parameter]] = knoepfe(mit.roh) as [number, Parameter][];
  assert.equal(version, 2);
  assert.ok(!("raster" in parameter) && !("messungen" in parameter), "raster und messungen entfallen");
  const r = erzeugerDef("drehknopf")!.schema.safeParse(parameter);
  assert.ok(r.success, r.success ? "" : r.error.message);
  assert.deepEqual(Object.keys(r.data).sort(), Object.keys(parameter).sort(), "alle Schlüssel des Plugins, keiner zu viel");
});

await test("1d: Daten der Drehknopf-Migration im Kern = Daten des Zell-Plugins (Sitz der Wellen, Tiefe der Taschen)", async () => {
  const dk = (await import("../plugins/drehknopf/plugin.js" as string)) as { WELLEN: Record<string, { sitz: number }>; KNOPF_TASCHEN: Record<string, { tiefe: number }> };
  assert.deepEqual(DREHKNOPF_WELLEN_SITZ, Object.fromEntries(Object.entries(dk.WELLEN).map(([id, w]) => [id, w.sitz])));
  assert.deepEqual(DREHKNOPF_TASCHEN_TIEFE, Object.fromEntries(Object.entries(dk.KNOPF_TASCHEN).filter(([id]) => id !== "keine").map(([id, t]) => [id, t.tiefe])));
  assert.equal(ALT_MIGRATIONEN.drehknopf.version, erzeugerDef("drehknopf")!.version);
});

await test("1: danach kein profil, drucker, material, raster, druckhilfe; Probestücke flach mit Name und Gruppe; Satz-Partner ohne Proben", () => {
  for (const f of FIXTURES) {
    const roh = rohJson(datei(f));
    const neu = projektMigrieren(roh, erzeugerDef, merkmalArt).roh as Record<string, unknown> & { objekte: Roh[] };
    const text = JSON.stringify(neu);
    for (const wort of ['"profil"', '"drucker"', '"material"', '"raster"', '"druckhilfe"', '"druckerTasche"', '"schichtgerecht"']) assert.ok(!text.includes(wort), `${f}: ${wort}`);
    const ids = new Set(neu.objekte.map((o) => o.id));
    for (const o of neu.objekte) for (const p of (o.erzeuger as { satz?: { partner?: string[] } } | undefined)?.satz?.partner ?? []) assert.ok(ids.has(p), `${f}: Partner ${p} fehlt`);
    const alt = new Map((roh.objekte as Roh[]).map((o) => [o.id, o]));
    for (const o of neu.objekte) {
      const a = alt.get(o.id)!;
      if (a.erzeuger && !o.erzeuger) assert.deepEqual([o.name, o.gruppe], [a.name, a.gruppe], `${f}: ${String(o.name)} flach mit Name und Gruppe`);
    }
  }
  const zoo = projektMigrieren(rohJson(datei("zoo.3mf")), erzeugerDef, merkmalArt).roh as { objekte: Roh[] };
  assert.ok(!zoo.objekte.some((o) => String(o.name).startsWith("Brim-Ohren")), "Brim-Ohren gelöscht");
  assert.ok(zoo.objekte.some((o) => o.name === "Quader 6"), "ihr Teil bleibt");
  for (const name of ["Wellenprobe 1", "Bajonett Probe-Ring 1", "Scharnier-Probe 1 Klappe 1", "Inlay-Probe Kleb Tasche 1", "Probe 1 · Quader 7", "Eck-Probe Boden 1"])
    assert.equal(zoo.objekte.find((o) => o.name === name)?.erzeuger, undefined, `${name} flach`);
});

// Synthetischer Schnappschuss bear-0.4 · PETG · Qualität: 0.8 rechnete dort Spiel 0,3 je Seite (0,2 + PETG 0,1) und
// Lochzugabe 0,25 (0,2 + PETG 0,05)
const BEAR_PETG: ProfilAlt = {
  drucker: "bear-0.4", material: "PETG", preset: "qualitaet", zugabenAus: false,
  werte: { "passung.spielGehaeuse": 0.3, "zugabe.bohrung": 0.25, "zugabe.kopf": 0.3, "zugabe.einschmelz": 0.15, "zugabe.kernloch": -0.05, "bettfase.gehaeuse": 0.4, schicht: 0.12, ersteSchicht: 0.2, minWand: 0.9 },
  herkunft: {},
};
await test("4: synthetisch bear-0.4 · PETG · Qualität → Gehäuse Spiel 0,3, Zugaben 0,25 / 0,3 / 0,15 / −0,05; Eurorack, Drehknopf, Scharnier Zugabe 0,25", () => {
  const k = { profil: BEAR_PETG };
  const g = GEHAEUSE.migrieren!({ ...GEHAEUSE.vorgaben(), spiel: 0 } as unknown as Parameter, 1, k);
  assert.deepEqual([g.spiel, g.zugabeLoch, g.zugabeKopf, g.zugabeEinschmelz, g.zugabeKernloch, g.bodenfase], [0.3, 0.25, 0.3, 0.15, -0.05, 0.4]);
  assert.ok(GEHAEUSE.schema.safeParse(g).success, "gültige v2-Parameter");
  for (const art of ["eurorack-panel", "drehknopf", "scharnier"]) {
    const d = erzeugerDef(art)!;
    // Drehknopf (Zell-Plugin): die Migration v1 → v2 bleibt im Kern (ALT_MIGRATIONEN)
    const migrieren = Object.hasOwn(ALT_MIGRATIONEN, art) ? ALT_MIGRATIONEN[art].migrieren : d.migrieren!;
    const p = migrieren({ ...d.vorgaben(), zugabe: undefined } as unknown as Parameter, 1, k);
    assert.equal(p.zugabe, 0.25, art);
  }
  // „Druckzugaben aus“ in 0.8 → Zugaben 0, das Spiel bleibt
  const aus = GEHAEUSE.migrieren!({ ...GEHAEUSE.vorgaben(), spiel: 0 } as unknown as Parameter, 1, { profil: { ...BEAR_PETG, zugabenAus: true } });
  assert.deepEqual([aus.spiel, aus.zugabeLoch, aus.zugabeKopf], [0.3, 0, 0]);
});

// Drehknopf v1 → v2 (Alt-Migration im Kern), Sollwerte von Hand im Raster des Profils zaribo-cht0.5 (Schicht 0,25,
// erste 0,2: Grenzen 0,2 + n · 0,25). Kerbe: ⌈0,7 / 0,25⌉ = 3 Schichten. Raster an: Höhe 16 → nächste Grenze 15,95
// (0,2 + 63 · 0,25; 16,2 liegt weiter weg). Fuß unten: Kerbe = 15,95 − Grenze unter 15,95 − 0,75 = 15,2 → 0,75. Kopf unten:
// Kerbe = Grenze über 0,2 + 2 · 0,25 = 0,7; mit Tasche Rogan (2,3) T = 10 − 1 + 2,3 = 11,3, Oberseite H − T = 4,65 → Grenze
// 4,7 → T' = 15,95 − 4,7 = 11,25 → Abstand 10 + 2,3 − 11,25 = 1,05. Eingemessene Basis: Zugabe = Basis − Sitz der Welle.
await test("4c: Drehknopf v1 → v2 im Kern: Raster aus/an, Fuß und Kopf unten mit Tasche, eingemessene Basis, unbekannte Welle, ohne Schnappschuss; Info „aus 0.8 übernommen“ im Plugin", async () => {
  const m = ALT_MIGRATIONEN.drehknopf.migrieren;
  const v1 = (x: Record<string, unknown> = {}): Parameter => ({
    vorlage: "m", vorlageAngewandt: "m", durchmesser: 12, durchmesserAngewandt: 12, hoehe: 16, oben: "rund", obenMass: 1, schuerze: "fase", schuerzeDurchmesser: 14.5, schuerzeHoehe: 2.5,
    welle: "d6", welleAngewandt: "d6", wellenDurchmesser: 6, dFlaeche: 4.5, dLaenge: 7, wellenFase: 0.5, welleFrei: 10, abstand: 1, tasche: "keine", taschenDurchmesser: 0, taschenTiefe: 0,
    passung: 0, griff: "rippen", rillenTiefe: 0.5, rippen: 18, zeiger: "oben", zeigerwinkel: 0, zeigerBreite: 1, lage: "auto", raster: true, anzahl: 1, serienAbstand: 5, messungen: '{"v":1,"werte":{}}', ...x,
  }) as Parameter;
  const zaribo: ProfilAlt = { drucker: "zaribo-cht0.5", material: "PLA", preset: "standard", zugabenAus: false, werte: { schicht: 0.25, ersteSchicht: 0.2, "zugabe.bohrung": 0.25 }, herkunft: {} };
  const k = { profil: zaribo };
  const uebernommen = (p: Record<string, unknown>) => JSON.parse(String(p.uebernommen)) as Record<string, number>;
  // Raster aus: Höhe bleibt, Kerbe 3 · 0,25; Zugabe 0,25 aus dem Profil – beides „aus 0.8 übernommen“
  const a = m(v1({ raster: false }), 1, k);
  assert.deepEqual([a.hoehe, a.kerbenTiefe, a.zugabe, a.abstand, uebernommen(a)], [16, 0.75, 0.25, 1, { kerbenTiefe: 0.75, zugabe: 0.25 }]);
  assert.ok(!("raster" in a) && !("messungen" in a), "raster und messungen entfallen");
  // Raster an, rund → Fuß unten
  const b = m(v1(), 1, k);
  assert.deepEqual([b.hoehe, b.kerbenTiefe, b.abstand, uebernommen(b)], [15.95, 0.75, 1, { hoehe: 15.95, kerbenTiefe: 0.75, zugabe: 0.25 }]);
  // Raster an, flach → Kopf unten mit Tasche Rogan: der Abstand hält die alte Bohrtiefe
  const c = m(v1({ oben: "flach", tasche: "rogan" }), 1, k);
  assert.deepEqual([c.hoehe, c.kerbenTiefe, c.abstand, uebernommen(c)], [15.95, 0.7, 1.05, { hoehe: 15.95, kerbenTiefe: 0.7, abstand: 1.05, zugabe: 0.25 }]);
  // eingemessene Basis „wie gebaut“ (D 6: 0,3 − 0; Rändel 18: 0,1 − (−0,3)); eine unbekannte Welle sucht als D 6
  const mess = (welle: string, wert: unknown) => JSON.stringify({ v: 1, werte: { [`zaribo-cht0.5|PLA|welle:${welle}`]: { wert } } });
  assert.equal(m(v1({ messungen: mess("d6", 0.3) }), 1, k).zugabe, 0.3);
  assert.equal(m(v1({ welle: "t18", messungen: mess("t18", 0.1) }), 1, k).zugabe, 0.4);
  assert.equal(m(v1({ welle: "zz", messungen: mess("d6", 0.3) }), 1, k).zugabe, 0.3);
  assert.equal(m(v1({ messungen: mess("d6", "x") }), 1, k).zugabe, 0.25, "keine Zahl: Profilzugabe");
  assert.equal(m(v1({ messungen: "{kaputt" }), 1, k).zugabe, 0.25, "ungültige Messliste: Profilzugabe");
  // ohne Schnappschuss: Startwert 0,2 und das Raster des 0.8-Standarddruckers (zaribo-cht0.5); Druckzugaben aus → 0
  const d = m(v1(), 1, undefined);
  assert.deepEqual([d.zugabe, d.hoehe, d.kerbenTiefe, uebernommen(d)], [0.2, 15.95, 0.75, { hoehe: 15.95, kerbenTiefe: 0.75 }]);
  assert.equal(m(v1(), 1, { profil: { ...zaribo, zugabenAus: true } }).zugabe, 0);
  // Das Plugin nimmt die migrierten Parameter (alle 34 Schlüssel)
  for (const p of [a, b, c, d]) {
    const r = erzeugerDef("drehknopf")!.schema.safeParse(p);
    assert.ok(r.success && Object.keys(r.data).length === 34 && Object.keys(p).length === 34);
  }
  // Die Info „aus 0.8 übernommen“ zeigt das Plugin (knopfInfo) aus dem JSON der Kern-Migration (uebernommen) – beide
  // Seiten zusammen (Prüfung); genannt wird nur, was noch den übernommenen Wert hat
  const zeile = async (p: Record<string, unknown>) => {
    const def = erzeugerDef("drehknopf")!;
    const q = await def.plan(def.schema.parse(p));
    assert.ok(q.ok, q.ok ? "" : q.fehler);
    return q.info?.filter((i) => i.name === "aus 0.8 übernommen");
  };
  assert.deepEqual(await zeile(c), [{ name: "aus 0.8 übernommen", wert: "Höhe 15,95 · Kerbentiefe 0,7 · Abstand zur Buchse 1,05 · Zugabe 0,25" }]);
  assert.deepEqual(await zeile({ ...c, hoehe: 16 }), [{ name: "aus 0.8 übernommen", wert: "Kerbentiefe 0,7 · Abstand zur Buchse 1,05 · Zugabe 0,25" }], "Höhe getippt: nicht mehr übernommen");
});

// Synthetische Schnappschüsse bear-cht1.0 · Standard (Schicht 0,5, Linie 1,05 → Mindestwand 2,1; Bajonett-Formmaße der
// 1,0er) und zaribo-cht0.5 (Mindestwand 1,0) – Formmaße des Profils gehen nicht verloren.
//   Gehäuse: Zentrierrand tl = max(1,5; 2,1) = 2,1 wie damals (Startwert wäre 1,5) → minWand 2,1 eingefroren; 0,5er:
//            tl = max(1,5; 1,0) = 1,5 und Dom 2 · 4,6 = 9,2 wie mit 0,9 → nichts eingefroren.
//   Bajonett: Spiel 0,5 · 1 = 0,5, axial max(0,25; 0,5) = 0,5; Randsteg zn − sz/cos 45° + sr − 2 sz = 3,5 − 0,5·√2 + 0,5
//            − 1 = 2,293 ≥ 2 (mit der Startwert-Nasenlage 3: 1,793 → „Randsteg zu dünn“); Deckelwand auto = Nasentiefe 2
//            + max(2,1; 1,5) = 4,1 → Außenradius 25 + 0,5 + 4,1 = 29,6. 0,5er: alles wie die Startwerte → form leer.
const BEAR_CHT: ProfilAlt = {
  drucker: "bear-cht1.0", material: "PLA", preset: "standard", zugabenAus: false,
  werte: {
    schicht: 0.5, ersteSchicht: 0.3, minWand: 2.1, "passung.spielGleiten": 0.5,
    "bajonett.nasenTiefe": 2, "bajonett.nasenHoehe": 4, "bajonett.nasenLage": 3.5, "bajonett.halsWand": 3.2, "bajonett.rastSanft": 0.3, "bajonett.rastFest": 0.5,
    "bajonett.rastRadius": 1.5, "bajonett.verankerung": 0.3, "bajonett.stegMin": 3, "bajonett.restWand": 1.5, "bajonett.randMin": 2, "bajonett.randSchichten": 4,
  },
  herkunft: {},
};
const ZARIBO: ProfilAlt = { drucker: "zaribo-cht0.5", material: "PLA", preset: "standard", zugabenAus: false, werte: { schicht: 0.25, ersteSchicht: 0.2, minWand: 1, "passung.spielGleiten": 0.2 }, herkunft: {} };
await test("4b: synthetisch bear-cht1.0 → Gehäuse Mindestwand 2,1 (Zentrierrand 2,1), Bajonett-Formmaße (Randsteg 2,293, Außenradius 29,6); zaribo-cht0.5 → nichts eingefroren", async () => {
  const { masseAbleiten, uebernommenText, GehaeuseSchema } = await import("../src/erzeuger/gehaeuse/parameter.ts");
  const { bajonettMigrieren, bajonettPlan, bajonettVorgaben } = await import("../src/werkzeuge/bajonettgeometrie.ts");
  const gehaeuse = (profil: ProfilAlt) => GehaeuseSchema.parse(GEHAEUSE.migrieren!({ ...GEHAEUSE.vorgaben(), spiel: 0 } as unknown as Parameter, 1, { profil }));
  const g = gehaeuse(BEAR_CHT), mg = masseAbleiten(g);
  assert.equal(g.minWand, 2.1);
  assert.ok(mg.ok);
  if (mg.ok) assert.equal(mg.masse.tl, 2.1, "Zentrierrand wie damals");
  assert.match(uebernommenText(g), /Mindestwand 2,1/);
  const gz = gehaeuse(ZARIBO), mz = masseAbleiten(gz);
  assert.equal(gz.minWand, 0, "zaribo-cht0.5: Mindestwand 1,0 ändert kein Maß");
  if (mz.ok) assert.deepEqual([mz.masse.tl, mz.masse.dom.d], [1.5, 9.2]);
  const v1 = (deckplatte: number, einfuehrung: number) => {
    const { spiel: _s, spielAxial: _a, form: _f, ...rest } = bajonettVorgaben();
    return { ...rest, zRaster: true, probering: false, deckplatte, einfuehrung } as unknown as Parameter;
  };
  const b = bajonettMigrieren(v1(3, 1), 1, { profil: BEAR_CHT });
  assert.deepEqual(JSON.parse(String(b.form)), { nasenTiefe: 2, nasenHoehe: 4, nasenLage: 3.5, halsWand: 3.2, rastSanft: 0.3, rastFest: 0.5, rastRadius: 1.5, minWand: 2.1 });
  const pb = bajonettPlan(b as Parameters<typeof bajonettPlan>[0]);
  assert.ok(pb.ok, pb.ok ? "" : pb.fehler);
  if (pb.ok) {
    assert.ok(Math.abs(pb.plan.form.nasenLage - 3.5) < 1e-12 && Math.abs(pb.plan.aussenRadius - 29.6) < 1e-9, `Außenradius ${pb.plan.aussenRadius}`);
    const zf = pb.plan.form.nasenLage - 0.5 / Math.SQRT1_2 + 0.5 - 2 * 0.5;
    assert.ok(Math.abs(zf - (3 - 0.5 * Math.SQRT2)) < 1e-12 && zf >= 2, `Randsteg ${zf}`);
    assert.ok((pb.info ?? []).some((z) => z.name === "aus 0.8 übernommen" && /Nasenlage 3,50/.test(z.wert)));
  }
  const ohne = bajonettPlan({ ...b, form: "" } as Parameters<typeof bajonettPlan>[0]);
  assert.ok(!ohne.ok && /Randsteg unter der Nut ist zu dünn/.test(ohne.fehler), "mit den Startwerten wäre es ungültig – darum eingefroren");
  const bz = bajonettMigrieren(v1(2, 0.5), 1, { profil: ZARIBO });
  assert.equal(bz.form, "", "zaribo-cht0.5: Formmaße wie die Startwerte");
});

// ── 2. Kern ─────────────────────────────────────────────────────────────────────────────────────────────────

async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden();
const kern: KernV2 = { anfrage: <A extends Art>(art: A, daten: Anfragen[A], o?: Parameters<KernV2["anfrage"]>[2]) => roh.anfrage(art, daten, o) };
kernSetzen(kern);
const gesehen = new Set<Handle>();
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
console.log(`Kern: ${kernArt}`);

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function ruhe() {
  await schlaf(50);
  for (let i = 0; i < 2000 && (offeneAnfragen() > 0 || aktiv.value); i++) await schlaf(5);
}
const info = (h: Handle): Promise<Info> => kern.anfrage("info", { handle: h });
const kx = (): FernKontext => ({ methode: "erzeuger.setzen", signal: new AbortController().signal, client: { id: 1, name: "migration-test", cwd: null }, zeitlimitMs: 0 });
type K = Extract<SzObjekt, { art: "koerper" }>;
const objekt = (id: string) => zustand.value.szene.objekte.get(id) as K;

async function oeffnen(f: string) {
  const szene = await projektLesen(datei(f));
  laden(alsZustand(szene));
  return projektMeldung(szene);
}

// Die Fixtures hat die installierte App mit dem nativen Kern gespeichert (brep-bin). Inzwischen liest
// sie auch der WASM-Kern – Gleichheit und Rundlauf laufen in beiden Kernen (bis dahin blieb unter WASM nur die Ablehnung
// „liest nur brep-text“). Dass dabei jede Fläche ihren Tag behält, prüft scripts/kern-kreuz-test.ts.
const NUR_BREP_TEXT = false;
if (!NUR_BREP_TEXT) await test(`[${kernArt}] 2: jede Fixture lädt; die Meldung kommt einmal („Aus 0.8 übernommen: …“)`, async () => {
  for (const f of FIXTURES) {
    const m = await oeffnen(f);
    assert.equal(m, migrationsText(projektMigrieren(rohJson(datei(f)), erzeugerDef, merkmalArt).bericht), f);
    assert.equal(projektMeldung(zustand.value.szene), null, `${f}: nur einmal`);
    for (const o of zustand.value.szene.objekte.values()) if (o.art === "koerper") assert.ok((await info(o.handle)).gueltig, `${f}: ${o.name} gültig`);
    await ruhe();
  }
});

// Werte daneben, die Schema und Plan bestehen (rein geprüft wie erzeuger.setzen) – zuerst die Passungswerte, die jede
// Art sicher neu rechnen lässt (bei den Magneten zählt die Größe nur mit „Eigene Größe“)
const ZUERST: readonly string[] = ["spiel", "spalt", "zugabe", "zugabeLoch", "ueberstand", "wand", "hoehe"];
async function daneben(id: string, p: Readonly<Parameter>): Promise<Parameter[]> {
  const aus: Parameter[] = [];
  const namen = Object.keys(p).sort((a, b) => (ZUERST.includes(b) ? 1 : 0) - (ZUERST.includes(a) ? 1 : 0) || ZUERST.indexOf(a) - ZUERST.indexOf(b));
  for (const name of namen) {
    const wert = p[name];
    if (typeof wert !== "number" || name === "uebernommen") continue;
    for (const d of [0.05, -0.05, 0.5, -0.5, 1]) {
      const q = { [name]: Math.round((wert + d) * 1e9) / 1e9 };
      try {
        await setzenPlanen(zustand.value.szene, id, q);
        aus.push(q);
        break;
      } catch {
        /* nächster Wert */
      }
    }
  }
  return aus;
}

// Magnettaschen ohne Basis: Ø, Tiefe und Decke jeder Einlage aus dem Plan mit den migrierten Parametern
function magnetGleich(o: K, p: Readonly<Parameter>): number {
  const magnet = p.g === "eigen" ? eigenerMagnet(p.d as number, p.h as number) : MAGNETE[p.g as string];
  const b = (p.quellen as string).includes('"innen":true') && (o.erzeuger!.satz?.rolle === "b");
  const plan = magnetPlan({ magnet, art: (b ? p.tB : p.t) as MagnetArt, zFlaeche: 50, spiel: (b ? p.spielB : p.spiel) as number, luft: (b ? p.luftB : p.luft) as number, decke: p.decke as number });
  const einlagen = (o.einlagen ?? []).filter((e) => e.id.startsWith("magnet-"));
  assert.ok(einlagen.length > 0, `${o.name}: Einlagen`);
  for (const e of einlagen) {
    const q = e.parameter as { dTasche: number };
    assert.ok(Math.abs(q.dTasche - plan.d) < 1e-9, `${o.name}: Ø ${plan.d} statt ${q.dTasche}`);
    assert.ok(Math.abs(e.oben - e.unten - plan.tiefe) < 1e-9, `${o.name}: Tiefe ${plan.tiefe} statt ${e.oben - e.unten}`);
    assert.ok(Math.abs(Math.max(0, -e.oben) - plan.abdeckung) < 1e-9, `${o.name}: Decke ${plan.abdeckung} statt ${-e.oben}`);
  }
  return 1;
}

interface Stand { id: string; name: string; art: string; volumen: number; min: number[]; max: number[] }
const nahe = (a: number, b: number, rel: number, abs: number) => Math.abs(a - b) <= abs + rel * Math.abs(b);
// Drehknopf mit Raster (0.8 „raster an“): Abweichungen bis eine Schicht (zaribo-cht0.5: 0,25), die Info nennt sie
const mitRaster = (f: string, o: Roh) => o.erzeuger?.art === "drehknopf" && (rohJson(datei(f)).objekte as Roh[]).some((a) => a.id === o.id && (a.erzeuger?.parameter as { raster?: unknown } | undefined)?.raster !== false);

for (const f of NUR_BREP_TEXT ? [] : FIXTURES) {
  await test(`[${kernArt}] 2: Gleichheit ${f} – jedes Erzeuger-Objekt neu gebaut = gespeichertes BREP (Volumen rel. 1e-6, Hülle 1e-4)`, async () => {
    await oeffnen(f);
    const stand = new Map<string, Stand>();
    for (const o of zustand.value.szene.objekte.values()) {
      if (o.art !== "koerper") continue;
      const i = await info(o.handle);
      stand.set(o.id, { id: o.id, name: o.name, art: o.erzeuger?.art ?? "", volumen: i.volumen, min: [...i.min], max: [...i.max] });
    }
    const gemacht = new Set<string>();
    let geprueft = 0;
    for (const o of [...zustand.value.szene.objekte.values()]) {
      if (o.art !== "koerper" || !o.erzeuger || gemacht.has(o.id)) continue;
      const p = { ...objekt(o.id).erzeuger!.parameter };
      if (o.erzeuger.art === "magnet" && o.basisHandle === undefined) {
        // 0.8 schrieb die Basis der Magnettaschen nicht (behoben in app/projekt.ts): ohne sie kein Neubau.
        // Geprüft wird darum analytisch – die migrierten Parameter ergeben dieselben Taschen wie die Einlagen der Datei.
        geprueft += magnetGleich(o, p);
        gemacht.add(o.id);
        continue;
      }
      const setzen = async (q: Parameter) => {
        try {
          const r = (await ausfuehren("erzeuger.setzen", { id: o.id, parameter: q, trotzdem: true }, kx())) as { geaendert: string[] };
          await ruhe();
          return r;
        } catch (e) {
          throw new Error(`${o.name} (${o.erzeuger!.art}) ${JSON.stringify(q)}: ${e instanceof Error ? e.message : String(e)}`);
        }
      };
      // erst daneben (der erste Wert, den der Erzeuger wirklich übernimmt), dann zurück auf die migrierten Parameter
      let d: Parameter | null = null;
      const fehler: string[] = [];
      for (const q of await daneben(o.id, p)) {
        try {
          if ((await setzen(q)).geaendert.length) {
            d = q;
            break;
          }
        } catch (e) {
          fehler.push(e instanceof Error ? e.message : String(e));
        }
      }
      assert.ok(d, `${o.name}: kein änderbarer Wert (${fehler.join(" | ")})`);
      const r2 = await setzen(Object.fromEntries(Object.keys(d).map((k) => [k, p[k]])));
      assert.ok(r2.geaendert.length, `${o.name}: neu gebaut`);
      // Wie migriert – dazu die Startwerte von Parametern, die der Erzeuger seither bekommen hat (ein Plugin darf
      // Parameter ergänzen: formwerk.d.ts; ohne das bräche jeder neue Parameter an Vase, Gridfinity oder Drehknopf diesen Test)
      const erwartet = { ...(erzeugerDef(objekt(o.id).erzeuger!.art)?.vorgaben() ?? {}), ...p };
      assert.deepEqual(objekt(o.id).erzeuger!.parameter, erwartet, `${o.name}: Parameter wie migriert`);
      const rohO = (rohJson(datei(f)).objekte as Roh[]).find((x) => x.id === o.id)!;
      for (const id of r2.geaendert) {
        gemacht.add(id);
        const s = stand.get(id);
        if (!s) continue; // neu angelegt (z. B. ein Satz-Partner, den der Nutzer flach gemacht hatte)
        const i = await info(objekt(id).handle);
        const raster = mitRaster(f, rohO);
        assert.ok(i.gueltig, `${s.name}: gültig`);
        if (raster) {
          assert.ok(nahe(i.volumen, s.volumen, 0.05, 0), `${s.name} (Raster): Volumen ${i.volumen} statt ${s.volumen}`);
          for (let a = 0; a < 3; a++) assert.ok(nahe(i.min[a], s.min[a], 0, 0.25 + 1e-6) && nahe(i.max[a], s.max[a], 0, 0.25 + 1e-6), `${s.name} (Raster): Hülle ${a}`);
          assert.ok((objekt(id).erzeuger!.parameter.uebernommen as string).length > 0, `${s.name}: Info „aus 0.8 übernommen“`);
        } else {
          assert.ok(nahe(i.volumen, s.volumen, 1e-6, 1e-9), `${s.name} (${s.art}): Volumen ${i.volumen} statt ${s.volumen} (Δ ${(i.volumen - s.volumen).toExponential(2)})`);
          for (let a = 0; a < 3; a++)
            assert.ok(nahe(i.min[a], s.min[a], 0, 1e-4) && nahe(i.max[a], s.max[a], 0, 1e-4), `${s.name} (${s.art}): Hülle ${a} [${i.min[a]}, ${i.max[a]}] statt [${s.min[a]}, ${s.max[a]}]`);
        }
        geprueft++;
      }
    }
    const mitErzeuger = [...stand.values()].filter((s) => s.art).length;
    assert.ok(geprueft >= mitErzeuger, `${geprueft} von ${mitErzeuger} Erzeuger-Objekten geprüft`);
    console.log(`  ${geprueft} Objekte neu gebaut und verglichen`);
  });
}

// Projekt-JSON gleich bis auf die Inhalts-Hashes der BREPs: der native Kern schreibt ein gelesenes brep-bin nicht
// bytegleich zurück (jede Runde ein neuer Hash – bekannt, noch offen), die Geometrie bleibt dabei gleich
const ohneHashes = (x: Uint8Array) => {
  const j = rohJson(x) as { manifest: Record<string, unknown>; objekte: Record<string, unknown>[] };
  delete j.manifest.geaendert;
  for (const o of j.objekte) for (const k of ["shape", "basis"]) if (o[k]) o[k] = { ...(o[k] as object), hash: "…" };
  return j;
};
async function geometrie() {
  const aus: Record<string, [number, number, number, number[], number[]]> = {};
  for (const o of zustand.value.szene.objekte.values()) {
    if (o.art !== "koerper") continue;
    const i = await info(o.handle);
    aus[o.id] = [i.volumen, i.flaechen.length, i.kanten?.length ?? 0, [...i.min], [...i.max]];
  }
  return aus;
}
if (!NUR_BREP_TEXT) await test(`[${kernArt}] 3: Speichern → Manifest 3 → Laden → Speichern: gleiches Projekt-JSON (bis auf BREP-Hashes), gleiche Geometrie`, async () => {
  const T = "2026-10-27T00:00:00.000Z";
  for (const f of FIXTURES) {
    await oeffnen(f);
    const a = await projektSchreiben(zustand.value, T);
    assert.equal((rohJson(a) as { manifest: { version: number } }).manifest.version, 3, f);
    laden(alsZustand(await projektLesen(a)));
    const ga = await geometrie();
    const b = await projektSchreiben(zustand.value, T);
    assert.deepEqual(ohneHashes(b), ohneHashes(a), `${f}: Projekt-JSON`);
    laden(alsZustand(await projektLesen(b)));
    const gb = await geometrie();
    for (const [id, [v, fl, ka, min, max]] of Object.entries(ga)) {
      const [v2, fl2, ka2, min2, max2] = gb[id];
      assert.ok(Math.abs(v2 - v) <= 1e-9 * Math.abs(v) + 1e-9 && fl2 === fl && ka2 === ka, `${f} ${id}: ${v}/${fl}/${ka} → ${v2}/${fl2}/${ka2}`);
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(min2[k] - min[k]) < 1e-9 && Math.abs(max2[k] - max[k]) < 1e-9, `${f} ${id}: Hülle`);
    }
    await ruhe();
  }
});

// Rezepte: Projekt.rezepte ist additiv – 0.8-Dateien bleiben ohne, mit Rezepten bleibt das Format 3, und ein Rezept aus
// einer neueren Version (version 2, fremde Felder) wird bitgleich zurückgeschrieben
if (!NUR_BREP_TEXT) await test(`[${kernArt}] 5: Rezepte additiv – Fixtures ohne rezepte; mit Rezept Format 3 und bitgleich; neuere Rezept-Version bleibt erhalten und ist nur lesbar`, async () => {
  const T = "2026-11-03T00:00:00.000Z";
  const { rezeptLesbar } = await import("../src/daten/rezept.ts");
  const rezept = { id: "r1", name: "Probe", version: 1, parameter: [{ name: "b", wert: 20 }], schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$k" }], ergebnis: ["$k"], quelle: { client: "Test", datum: T } };
  const zukunft = { ...rezept, id: "r2", name: "Zukunft", version: 2, neuesFeld: { a: [1, 2, 3] }, parameter: [{ name: "b", wert: 20, kurve: "weich" }] };
  for (const f of FIXTURES) {
    await oeffnen(f);
    assert.equal(zustand.value.szene.rezepte, undefined, `${f}: keine Rezepte`);
    const a = await projektSchreiben(zustand.value, T);
    assert.equal("rezepte" in (rohJson(a) as object), false, `${f}: kein rezepte-Feld`);
    const mit = { ...zustand.value, szene: { ...zustand.value.szene, rezepte: [rezept, zukunft] } } as typeof zustand.value;
    const b = await projektSchreiben(mit as never, T);
    const json = rohJson(b) as { manifest: { version: number }; rezepte: unknown[] };
    assert.equal(json.manifest.version, 3, `${f}: Format bleibt 3`);
    assert.equal(JSON.stringify(json.rezepte), JSON.stringify([rezept, zukunft]), `${f}: Rezepte bitgleich geschrieben (auch die neuere Version mit fremden Feldern)`);
    laden(alsZustand(await projektLesen(b)));
    const z = zustand.value.szene.rezepte!;
    assert.equal(JSON.stringify(z), JSON.stringify([rezept, zukunft]), `${f}: nach dem Laden gleich`);
    assert.deepEqual(z.map(rezeptLesbar), [true, false]);
    await ruhe();
  }
});

console.log(`\nAlle ${n} Migrations-Tests bestanden (Kern: ${kernArt}).`);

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
