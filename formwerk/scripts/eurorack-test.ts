// Eurorack-Panel v1. Sollwerte analytisch bzw. aus einer unabhängigen Nachrechnung der Referenzfälle (Volumen in mm³:
// Blindplatte 18 971,2 · Referenz 8 TE 11 349,7246 · Klinkenplatte 17 972,4188 · Schmalplatte 2 501,8501 · Probeleiste 9 347,3845), nie aus dem Kern selbst.
//   1. rein: Breite, Befestigung, Dicke und Migration v1 → v2 (druckerfrei), Rippen samt Aussparung, Prüfregeln
//      hart/weich als Tabelle, Raster, Matrizen, Bauteilliste (JSON), Plan-Ablehnungen mit Feld, Überstand der
//      Werkzeuge, Skript-Hilfe, Katalog
//   2. Kern: die fünf Referenzfälle rel. 1e-9, gültig, 1 Körper, Hülle, Frontfläche −Z bei z = 0, Lochzylinder, Netzprüfung (dicht,
//      0 mm² Überhang), 20 Neubauten (gleich, Handles zurück, WASM-Heap), Bauzeit
//   3. Befehl über den Befehls- und den Erzeuger-Rahmen: neu (1 Schritt, Name, Erzeuger v2, Drucklage), Blindplatte sofort,
//      Ablehnungen (Schienenzone, neben dem Panel), Klick mit Raster, Tasten, Aufnehmen/Verwerfen (Volumen + Loch),
//      Bearbeiten unverändert = kein Schritt, 8 → 12 TE (minX bleibt), Esc ohne Reste, Ersetzen räumt Farben/Maße,
//      skaliert gesperrt, Speichern/Laden, Fern erzeuger.setzen, Umschalt+E (Fragen des Erzeugers), Netzprüfung der Szene,
//      Skript-Beispiele wie per Fern
//   node scripts/eurorack-test.ts               → rein + Kern (WASM), danach Kern nativ (eigener Prozess)
//   node scripts/eurorack-test.ts --kern=nativ  → rein + Kern (fwkern)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { effect } from "@preact/signals";
import { BETT, hilfslinien, konstruktionsEbene, vorschauErsetzt, vorschauKoerper, vorschauMatrix } from "../src/app/hilfen.ts";
import { netzPruefen } from "./netzpruefung.ts";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { kernSetzen, laden, offeneAnfragen, rueckgaengig, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Anforderung, anforderung, anforderungsTasten, type Antwort, antworten, belegteHandles, meldung, starten } from "../src/befehle/rahmen.ts";
import { befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { einbauteil, gewindeBereich } from "../src/daten/einbauteile.ts";
import type { MigrationsKontext } from "../src/daten/migration.ts";
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { bearbeitbar, erzeugerDef } from "../src/erzeuger/registry.ts";
import { antwortAuslegen } from "../src/fern/antwort.ts";
import { ausfuehren, fehlerBild, type FernKontext } from "../src/fern/verteiler.ts";
import type { Anfragen, Art, Handle, Info, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { handlesVon, leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { EURORACK, EURORACK_KATALOG, eurorackAnmelden, eurorackTeileBauen, frontEbene, panelPunkt } from "../src/werkzeuge/eurorack.ts";
import {
  arbeitslage,
  BAUTEIL_LISTE,
  type Bauteil,
  bauteileLesen,
  bauteileText,
  bauteilMasse,
  befestigungen,
  EURORACK_ART,
  EURORACK_BEFEHL,
  EURORACK_SKRIPT,
  type EurorackParameter,
  type EurorackPlan,
  EurorackSchema,
  eurorackMigrieren,
  eurorackPlan,
  eurorackVorgaben,
  FRONT,
  kantenFaseVolumen,
  layoutPruefen,
  lochFaseVolumen,
  panelBreite,
  panelMasse,
  type PanelMasse,
  pruefen,
  rasterFang,
  vorlageAnwenden,
  weichPruefen,
} from "../src/werkzeuge/eurorack-layout.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden, matMal, skalierung, verschiebung } from "../src/werkzeuge/mathe.ts";
import { eigentumEinrichten, quaderEbenen, ueberstandPruefen, Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { einstellen, einstellungen } from "../src/zustand/einstellungen.ts";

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
const nahe = (ist: number, soll: number, rel = 1e-6, abs = 1e-9) => Math.abs(ist - soll) <= abs + rel * Math.abs(soll);
const istNahe = (ist: number, soll: number, was: string, rel = 1e-6, abs = 1e-9) => assert.ok(nahe(ist, soll, rel, abs), `${was}: ist ${ist}, soll ${soll}`);

// Die Referenzfälle rechneten mit dem damaligen 0.8-Profil zaribo-cht0.5: Platte 2,0 schichtgerecht → 1,95, Lochzugabe
// 0,25. Seit 0.8.6 (druckerfrei) sind beide Parameter (Dicke wie eingegeben, Zugabe mit Startwert 0,2) – die
// Referenzfälle setzen sie ausdrücklich, damit ihre Sollwerte unverändert bleiben.
const REFERENZ: Partial<EurorackParameter> = { dicke: 1.95, zugabe: 0.25 };
const AUS: Partial<EurorackParameter> = { zugabe: 0 }; // Zugaben aus (technische Abnahme)
const par = (p: Partial<EurorackParameter> = {}): EurorackParameter => ({ ...eurorackVorgaben(), ...p });
function planVon(p: Partial<EurorackParameter> = {}): EurorackPlan {
  const r = eurorackPlan(par(p));
  assert.ok(r.ok, `eurorackPlan: ${!r.ok && r.fehler}`);
  return r.plan;
}
function planFehler(p: Partial<EurorackParameter>, feld: string, muster: RegExp) {
  const r = eurorackPlan(par(p));
  assert.ok(!r.ok, `erwartet Fehler an ${feld}`);
  assert.equal(r.feld, feld, r.fehler);
  assert.match(r.fehler, muster);
}
function masse(p: Partial<EurorackParameter> = {}): PanelMasse {
  const r = panelMasse(par(p));
  assert.ok(r.ok, `panelMasse: ${!r.ok && r.fehler}`);
  return r.masse;
}
const B = (typ: Bauteil["typ"], x: number, y: number, drehung: Bauteil["drehung"] = 0, d?: number): Bauteil => (typ === "loch" ? { typ, x, y, drehung, d: d ?? 3.2 } : { typ, x, y, drehung });
const liste = (...b: Bauteil[]) => bauteileText(b);

// Referenzfälle (unabhängig nachgerechnet)
const blind12 = () => planVon({ te: 12, kantenFase: 0, lochFase: 0, ...AUS });
const REFERENZ8_BAUTEILE = [B("klinke", 10.01, 21.07), B("klinke", 30.33, 21.07), B("klinke", 10.01, 36.31), B("klinke", 30.33, 36.31), B("poti9", 10.01, 89.65), B("poti9", 30.33, 89.65)];
const referenz8 = () => planVon({ te: 8, rippen: "seiten", bauteile: liste(...REFERENZ8_BAUTEILE), ...REFERENZ });
const klinke12 = () => planVon({ te: 12, kantenFase: 0, lochFase: 0, bauteile: liste(B("klinke", 30.33, 15)), ...AUS });
const schmal2 = () => planVon({ te: 2, kantenFase: 0, lochFase: 0, rippen: "aus", ...AUS });
const probeleiste = () => planVon(vorlageAnwenden("probeleiste", par(REFERENZ)));
// Probeleiste mit den LED-Löchern der ersten Fassung (3,0 / 5,0 ohne Spiel = freies Loch) – reproduziert die Nachrechnung genau
const probeleisteErst = () => planVon({ te: 6, ...REFERENZ, bauteile: liste(B("loch", 15.09, 21.07, 0, 3), B("loch", 15.09, 33.77, 0, 5), B("klinke", 15.09, 49.01), B("poti9", 15.09, 66.79), B("kipp", 15.09, 87.11)) });

// ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────────

await test("rein Breite: TE·5,08 − 0,3 → 2/6/8/12/48/84/104 TE = 9,86/30,18/40,34/60,66/243,54/426,42/528,02; ohne Bettgrenze (druckerfrei), 105 TE lehnt das Schema ab; streng steigend", () => {
  assert.deepEqual([2, 6, 8, 12, 48, 84, 104].map((te) => panelBreite(te)), [9.86, 30.18, 40.34, 60.66, 243.54, 426.42, 528.02]);
  for (const te of [48, 49, 84, 104]) {
    const r = panelMasse(par({ te }));
    assert.ok(r.ok && r.hinweise.length === 0, `${te} TE ohne Bett-/Skirt-Hinweis`);
    assert.equal(r.masse.B, panelBreite(te));
  }
  assert.ok(!EurorackSchema.safeParse(par({ te: 105 })).success, "105 TE");
  assert.ok(!EurorackSchema.safeParse(par({ te: 1 })).success, "1 TE");
  for (let te = 3; te <= 104; te++) assert.ok(panelBreite(te) > panelBreite(te - 1));
});

await test("rein Befestigung: 8 TE (7,45|3) und (7,45|125,5); 10 TE rechts 43,01; 12 TE 53,17; Abstand n·5,08; 2 TE mittig 4,93 rund", () => {
  const xy = (te: number, p: Partial<EurorackParameter> = {}) => befestigungen(masse({ te, ...p })).map((b) => [b.x, b.y]);
  assert.deepEqual(xy(8), [[7.45, 3], [7.45, 125.5]]);
  assert.deepEqual(xy(10), [[7.45, 3], [7.45, 125.5], [43.01, 3], [43.01, 125.5]]);
  assert.deepEqual(xy(12).map((p) => p[0]), [7.45, 7.45, 53.17, 53.17]);
  for (const te of [10, 12, 20, 48]) {
    const b = befestigungen(masse({ te }));
    istNahe((b[2].x - b[0].x) / 5.08, te - 3, `${te} TE Lochabstand`);
  }
  const zwei = befestigungen(masse({ te: 2 }));
  assert.deepEqual(zwei.map((b) => [b.x, b.y, b.laenge]), [[4.93, 3, 0], [4.93, 125.5, 0]], "2 TE: mittig, rund");
  // Lochmaße: 3,2 + Lochzugabe – Startwert 0,2 → 3,4 · Zugabe 0,45 → 3,65 · Zugaben aus 3,2; Langloch 2,4 waagrecht
  assert.equal(masse().befestigungD, 3.4);
  assert.equal(masse({ zugabe: 0.45 }).befestigungD, 3.65);
  assert.equal(masse(AUS).befestigungD, 3.2);
  assert.deepEqual(befestigungen(masse())[0], { x: 7.45, y: 3, r: 1.7, laenge: 2.4 });
  assert.deepEqual(befestigungen(masse(REFERENZ))[0], { x: 7.45, y: 3, r: 1.725, laenge: 2.4 });
  assert.equal(befestigungen(masse({ loecher: "rund" }))[0].laenge, 0, "rund wählbar");
});

// Migration v1 → v2 (druckerfrei): die Schnappschüsse wie in 0.8 (Schicht, erste Schicht, Lochzugabe des Profils)
const alt = (drucker: string, schicht: number, ersteSchicht: number, bohrung: number, zugabenAus = false): MigrationsKontext => ({
  profil: { drucker, material: "PLA", preset: "standard", zugabenAus, werte: { schicht, ersteSchicht, "zugabe.bohrung": bohrung }, herkunft: {} },
});
const ZARIBO_08 = alt("zaribo-cht0.5", 0.25, 0.2, 0.25), BEAR_10_08 = alt("bear-cht1.0", 0.5, 0.3, 0.45);
await test("rein Dicke (druckerfrei): wie eingegeben, nie unter 1,6; Migration v1 – schichtgerecht zaribo-cht0.5 2,0 → 1,95, 2,5 → 2,45, 1,6 → 1,7; bear-cht1.0 2,0 → 1,8, 1,6 → 1,8; aus = Nennmaß; Zugabe wie gebaut", () => {
  assert.equal(masse({ dicke: 2.0 }).t, 2.0);
  assert.equal(masse({ dicke: 2.45 }).t, 2.45);
  assert.ok(!EurorackSchema.safeParse(par({ dicke: 1.5 })).success, "unter 1,6");
  const mig = (dicke: number, k: MigrationsKontext, schichtgerecht = true) => eurorackMigrieren({ ...eurorackVorgaben(), dicke, schichtgerecht, zugabe: undefined } as never, 1, k);
  assert.equal(mig(2.0, ZARIBO_08).dicke, 1.95);
  assert.equal(mig(2.5, ZARIBO_08).dicke, 2.45);
  assert.equal(mig(1.6, ZARIBO_08).dicke, 1.7, "1,45 läge unter 1,6 → nächste darüber");
  assert.equal(mig(2.0, BEAR_10_08).dicke, 1.8);
  assert.equal(mig(1.6, BEAR_10_08).dicke, 1.8, "1,3 läge unter 1,6");
  assert.equal(mig(2.0, ZARIBO_08, false).dicke, 2.0, "schichtgerecht aus = Nennmaß");
  const z = mig(2.0, ZARIBO_08);
  assert.deepEqual([z.zugabe, Object.hasOwn(z, "schichtgerecht")], [0.25, false], "Zugabe wie gebaut, schichtgerecht entfällt");
  assert.equal(mig(2.0, BEAR_10_08).zugabe, 0.45);
  assert.equal(mig(2.0, alt("zaribo-cht0.5", 0.25, 0.2, 0.25, true)).zugabe, 0, "Druckzugaben aus → 0");
  // ohne Schnappschuss: Startwerte, Dicke unverändert
  assert.deepEqual([mig(2.0, {}).dicke, mig(2.0, {}).zugabe], [2.0, 0.2]);
  assert.ok(EurorackSchema.safeParse(mig(2.0, ZARIBO_08)).success, "migriert = gültige v2-Parameter");
});

await test("rein Rippen: Blindplatte 12 TE 701,472 mm² (Mittelrippe); Rahmen 6 TE 432,256; Seiten 8 TE 353,6; Klinkenplatte 513,792 (Querbalken-Schnitt 10,0)", () => {
  const blind = blind12();
  istNahe(blind.soll.rippenFlaeche, 701.472, "Blindplatte 12 TE");
  assert.ok(blind.mittelrippe);
  const r6 = planVon({ te: 6 });
  istNahe(r6.soll.rippenFlaeche, 432.256, "Rahmen 6 TE");
  assert.ok(!r6.mittelrippe, "B 30,18 < 38: keine Mittelrippe");
  istNahe(planVon({ te: 8, rippen: "seiten" }).soll.rippenFlaeche, 353.6, "Seiten 8 TE");
  const k3 = klinke12();
  istNahe(k3.soll.rippenFlaeche, 513.792, "Klinkenplatte");
  assert.ok(!k3.mittelrippe, "mit Bauteil keine Mittelrippe");
  const quer = k3.rippen.filter((r) => r.y0 === 9 && r.y1 === 10.6);
  assert.equal(quer.length, 2, "unterer Querbalken in zwei Stücke geteilt");
  istNahe(quer[1].x0 - quer[0].x1, 10.0, "Lücke = Körper 9 + 2 · 0,5");
  assert.equal(planVon({ rippen: "aus" }).rippen.length, 0);
  assert.equal(planVon({ rippenHoehe: 0 }).masse.h, 0, "Rippe 0 = keine Rippen");
});

await test("rein Aussparung: freies Loch Ø 3 bei (3,5|60), 8 TE Seiten → linke Rippe geteilt, Lücke 6,25, kein Rest < 3,2", () => {
  const pl = planVon({ te: 8, rippen: "seiten", bauteile: liste(B("loch", 3.5, 60, 0, 3)) });
  const links = pl.rippen.filter((r) => r.x0 === 1.2);
  assert.equal(links.length, 2);
  // druckerfrei: Lochzugabe 0,2 (Startwert), Mindeststeg 0,9 (zwei Linien, fest) – früher (zaribo-cht0.5)
  // 0,25 / 1,0 → 6,25
  istNahe(links[1].y0 - links[0].y1, 6, "Lücke = (3 + 0,2) + 2·0,9 + 2·0,5");
  assert.ok(pl.rippen.every((r) => r.y1 - r.y0 >= 3.2 - 1e-9 && r.x1 - r.x0 >= 1.6 - 1e-9), "kein Splitter");
  // Reste unter 2·Rippenbreite entfallen: Loch bei y = 14 schneidet 11 … 17 – unten blieben nur 2,0
  const kurz = planVon({ te: 8, rippen: "seiten", bauteile: liste(B("loch", 3.5, 14, 0, 3)) });
  assert.deepEqual(kurz.rippen.filter((r) => r.x0 === 1.2).map((r) => [r.y0, r.y1]), [[17, 119.5]], "Reststück 9,0 … 11 entfällt");
});

// Prüfregeln als Tabelle (Bauteilkatalog). Abweichungen zur ersten Regeltabelle kommen vom Katalog und sind vermerkt.
await test("rein Prüfregeln hart/weich als Tabelle (Referenz: 8 TE, t 1,95, Zugabe 0,25)", () => {
  const m = masse(REFERENZ);
  const mitAnderen = (andere: Bauteil[], k: Bauteil) => pruefen(m, andere.map((b) => bauteilMasse(b, m)), k);
  const faelle: [string, Bauteil[], Bauteil, string | RegExp][] = [
    ["Klinke y = 5", [], B("klinke", 20, 5), "schiene"],
    ["Klinke y = 123,5 (oben)", [], B("klinke", 20, 123.5), "schiene"],
    ["Klinke x = 3 (Rand)", [], B("klinke", 3, 60), "aussen"],
    ["Loch an der Befestigung (7,45|7)", [], B("loch", 7.45, 7), "befestigung"],
    ["2 Klinken 7 mm", [B("klinke", 15, 60)], B("klinke", 22, 60), "steg"],
    ["2 Klinken 8 mm", [B("klinke", 15, 60)], B("klinke", 23, 60), "koerper"],
    ["2 Klinken 9 mm (Körper 9 breit, Muttern 2 · 4,92)", [B("klinke", 15, 60)], B("klinke", 24, 60), "mutter"],
    ["2 Klinken 10 mm", [B("klinke", 15, 60)], B("klinke", 25, 60), /^Abstand 10 mm zu Klinke 1 < 12 empfohlen$/],
    ["Poti 9 bei x = 5,375", [], B("poti9", 5.375, 60), /^Nachbarmodul/],
    ["Klinke y = 15 (Körper bis 8,52)", [], B("klinke", 20, 15), /^Platinenzone/],
    ["Poti 9 bei 1,95 (Katalog: tMax 1,85 mit Scheibe)", [], B("poti9", 20, 60), /^Gewinde-Reserve – Platte 1,95 > Poti 9 mm 1,85.*ohne Scheibe 2,25/],
  ];
  for (const [name, andere, k, soll] of faelle) {
    const r = mitAnderen(andere, k);
    if (typeof soll === "string") {
      assert.ok(!r.ok, `${name}: erwartet hart „${soll}“, kam ok`);
      assert.equal(r.regel, soll, `${name}: ${r.grund}`);
    } else {
      assert.ok(r.ok, `${name}: erwartet angenommen, kam ${!r.ok && r.grund}`);
      assert.ok(r.warnungen.some((w) => soll.test(w)), `${name}: Warnungen ${JSON.stringify(r.warnungen)}`);
    }
  }
  // Gründe nennen das Stichwort (k.ablehnen-Text)
  const g = (a: Bauteil[], k: Bauteil) => {
    const r = mitAnderen(a, k);
    return r.ok ? "" : r.grund;
  };
  assert.match(g([], B("klinke", 20, 5)), /^Schienenzone – Klinke reicht bis y = -1,48 \(frei ist 8 … 120,5\)/);
  assert.match(g([B("klinke", 15, 60)], B("klinke", 22, 60)), /^Steg – zwischen Klinke und Klinke 1 bleiben 0,55 < 0,9 mm/); // Mindeststeg 0,9 fest (druckerfrei)
  assert.match(g([B("klinke", 15, 60)], B("klinke", 23, 60)), /^Körper überlappen – Klinke und Klinke 1 hinter der Platte \(1 × 12,48 mm\)/);
  assert.match(g([], B("loch", 7.45, 7)), /^Befestigung/);
  // ohne Warnung: Klinke frei in der Mitte
  assert.deepEqual(mitAnderen([], B("klinke", 20, 60)), { ok: true, warnungen: [] });
  // Gewinde-Reserve der Klinke erst über tMax 3,0 (Katalog; die erste Regeltabelle schätzte 2,0): Dicke 3,2 → t 3,2
  const dick = masse({ ...REFERENZ, dicke: 3.2 });
  assert.equal(dick.t, 3.2);
  const rk = pruefen(dick, [], B("klinke", 20, 60));
  assert.ok(rk.ok && rk.warnungen.some((w) => /^Gewinde-Reserve – Platte 3,2 > Klinke ≈3/.test(w)), JSON.stringify(rk));
  assert.equal(gewindeBereich(einbauteil("klinke"))?.tMax, 3);
  // Maßhaltigkeit (Linienbreite eines Druckers) gibt es seit 0.8.6 (druckerfrei) nicht mehr: LED 3 ohne Warnung
  const rz = pruefen(m, [], B("led3", 20, 60));
  assert.ok(rz.ok && !rz.warnungen.some((w) => /Maßhaltigkeit/.test(w)), JSON.stringify(rz));
  // Knopf ↔ Knopf und Schraubkopf: mit den Katalogmaßen verhindern Körper-, Mutter- und Schienenregel beides immer
  // (Körper und Mutter-Hülle sind größer als die Knöpfe; die Schienenzone hält Bauteile 8 mm vom Rand) – die Regeln
  // gelten trotzdem, geprüft an einem Panel ohne die harten Regeln (weichPruefen direkt)
  const p16 = bauteilMasse(B("poti16", 20, 60), m);
  const nachbar = bauteilMasse(B("poti16", 34, 60), m);
  assert.ok(weichPruefen(m, [nachbar], p16).some((w) => /^Knopf – die Knöpfe von Poti 16 mm und Poti 16 mm 1 berühren sich$/.test(w)));
  assert.ok(weichPruefen(m, [], bauteilMasse(B("poti16", 9, 12), m)).some((w) => /^Schraubkopf – Knopf von Poti 16 mm/.test(w)));
  assert.equal(FRONT.poti9.knopf, 11);
});

await test("rein Liste: jedes Bauteil gegen die vorigen; Plan nennt Feld und Bauteil; TE kleiner → Bauteil außerhalb", () => {
  const ok = layoutPruefen(masse(REFERENZ), REFERENZ8_BAUTEILE);
  assert.ok(ok.ok && ok.masse.length === 6);
  planFehler({ te: 8, bauteile: liste(B("klinke", 20, 60), B("klinke", 27, 60)) }, "bauteile", /^Bauteil 2 \(Klinke bei 27 \| 60\): Steg/);
  // Bearbeiten 12 → 8 TE: die Klinke bei x = 50 liegt dann außerhalb
  planFehler({ te: 8, bauteile: liste(B("klinke", 50, 60)) }, "bauteile", /außerhalb/);
  planFehler({ bauteile: "kaputt" }, "bauteile", /JSON/);
});

await test("rein Raster: 8 TE, Ursprung Mitte → x = 20,17 ± k·2,54, y = 64,25 ± k·2,54; Raster 1 → ±k; aus → frei", () => {
  const m = masse();
  assert.deepEqual(rasterFang(10.3, 21.2, "2.54", m), [10.01, 21.07]);
  assert.deepEqual(rasterFang(30.0, 36.0, "2.54", m), [30.33, 36.31]);
  assert.deepEqual(rasterFang(10.3, 21.2, "1", m), [10.17, 21.25]);
  assert.deepEqual(rasterFang(10.3, 21.2, "aus", m), [10.3, 21.2]);
  for (const [x, y] of REFERENZ8_BAUTEILE.map((b) => [b.x, b.y])) assert.deepEqual(rasterFang(x + 0.4, y - 0.4, "2.54", m), [x, y], "Referenz 8 TE liegt auf dem Raster");
});

await test("rein Matrizen: Drucklage det +1, Arbeitslage A·(Front −Z) = +Z, A·(B − x, y, 0) = (x, y, t + h)", () => {
  const pl = referenz8();
  const m = pl.masse;
  const A = arbeitslage(m);
  const det = A[0] * (A[5] * A[10] - A[6] * A[9]) - A[4] * (A[1] * A[10] - A[2] * A[9]) + A[8] * (A[1] * A[6] - A[2] * A[5]);
  assert.equal(det, 1);
  assert.deepEqual(anwenden(A, [m.B - 10.01, 21.07, 0]).map((v) => Math.round(v * 1e9) / 1e9), [10.01, 21.07, m.t + m.h]);
  const n = [A[8] * -1, A[9] * -1, A[10] * -1];
  assert.deepEqual(n, [-0, -0, 1]);
  // Klick auf die Front (Welt) → Panel; daneben → null
  const P = verschiebung([100, -30, 0]);
  const M = matMal(P, A);
  assert.deepEqual(panelPunkt(m, P, anwenden(M, [m.B - 12.5, 40, 0]))!.map((v) => Math.round(v * 1e9) / 1e9), [12.5, 40]);
  assert.equal(panelPunkt(m, P, anwenden(M, [m.B - 12.5, 40, 0.01])), null);
  const e = frontEbene(m, P);
  assert.deepEqual(e.normale, [0, 0, 1]);
  assert.deepEqual(e.xRichtung, [1, 0, 0]);
  assert.deepEqual(e.ursprung, [100, -30, m.t + m.h]);
});

await test("rein Bauteilliste (JSON): Rundreise stabil; unbekannter Typ, > 200 Einträge, Ø am falschen Typ, Version > 1 → Fehler", () => {
  const t = liste(...REFERENZ8_BAUTEILE);
  assert.equal(bauteileText(bauteileLesen(t)), t);
  assert.ok(t.startsWith('{"bauteile":[') && t.endsWith('],"v":1}'), t);
  const schema = (bauteile: string) => EurorackSchema.safeParse(par({ bauteile }));
  assert.ok(schema(t).success);
  assert.ok(!schema('{"bauteile":[{"typ":"midi","x":1,"y":1,"drehung":0}],"v":1}').success, "unbekannter Typ");
  assert.ok(!schema(JSON.stringify({ bauteile: Array.from({ length: 201 }, () => B("led3", 20, 60)), v: 1 })).success, "> 200");
  assert.ok(!schema('{"bauteile":[{"typ":"klinke","x":1,"y":1,"drehung":0,"d":3}],"v":1}').success, "Ø nur am freien Loch");
  assert.ok(!schema('{"bauteile":[{"typ":"loch","x":1,"y":1,"drehung":0}],"v":1}').success, "freies Loch braucht Ø");
  assert.ok(!schema('{"bauteile":[{"typ":"klinke","x":1,"y":1,"drehung":45}],"v":1}').success, "Drehung nur in 90°");
  const neuer = schema('{"bauteile":[],"v":2}');
  assert.ok(!neuer.success && neuer.error.issues.some((i) => (i as { params?: { nurLesen?: boolean } }).params?.nurLesen), "v2 = nur lesbar");
  assert.equal(BAUTEIL_LISTE.version, 1);
  // nicht kanonisch hinein → kanonisch heraus
  const p = EurorackSchema.parse(par({ bauteile: '{"v":1,"bauteile":[{"y":20,"x":10.2,"drehung":0,"typ":"klinke"}]}' }));
  assert.equal(p.bauteile, '{"bauteile":[{"drehung":0,"typ":"klinke","x":10.2,"y":20}],"v":1}');
});

await test("rein Volumen analytisch = Nachrechnung: Blindplatte 18 971,2 · Referenz 8 TE 11 349,7246 · Klinkenplatte 17 972,4188 · Schmalplatte 2 501,8501 · Probeleiste (erste LED-Löcher) 9 347,3845", () => {
  istNahe(blind12().soll.volumen, 18971.2002, "Blindplatte", 0, 1e-4);
  istNahe(referenz8().soll.volumen, 11349.7246, "Referenz 8 TE", 0, 1e-4);
  istNahe(klinke12().soll.volumen, 17972.4188, "Klinkenplatte", 0, 1e-4);
  istNahe(schmal2().soll.volumen, 2501.8501, "Schmalplatte", 0, 1e-4);
  istNahe(probeleisteErst().soll.volumen, 9347.3845, "Probeleiste mit den LED-Ø der ersten Fassung", 0, 1e-4);
  // Teilformeln: Kantenfase und Lochfase gegen eine unabhängige Rechnung
  istNahe(kantenFaseVolumen(0.4, 40.34, 128.5), 0.08 * 2 * (40.34 + 128.5) - (4 * 0.064) / 3, "Kantenfase");
  const r = 3.225, q = 0.3, R = r + q;
  istNahe(lochFaseVolumen(r, q), (Math.PI * q * (R * R + R * r + r * r)) / 3 - Math.PI * r * r * q, "Lochfase");
  istNahe(referenz8().bauteile[0].r, 3.225, "Klinke 6 + 0,2 + 0,25");
  istNahe(referenz8().bauteile[4].r, 3.725, "Poti 7 + 0,2 + 0,25");
});

await test("rein Überstand der Werkzeuge: Löcher treten 0,5 aus, Lochfase 0,01, Rippen 0,05 versenkt, nichts deckungsgleich", () => {
  for (const pl of [blind12(), referenz8(), probeleiste()]) {
    const m = pl.masse;
    const platte = quaderEbenen([0, 0, 0], [m.B, m.H, m.t]);
    for (const w of pl.werkzeuge) {
      if (w.art === "rundquader") continue; // nur über den Kern prüfbar
      const fase = "rolle" in w && w.rolle === "fase";
      assert.deepEqual(ueberstandPruefen(w, [platte[4]], { austritt: fase ? 0.01 : 0.5 }), [], `${w.art} vorn`);
      if (!fase) assert.deepEqual(ueberstandPruefen(w, [platte[5]], { austritt: 0.5 }), [], `${w.art} hinten`);
    }
    for (const w of pl.balken) assert.deepEqual(ueberstandPruefen(w, [platte[5]], { art: "anbau", versenkt: 0.05 }), [], "Rippe");
  }
});

await test("rein Skript-Hilfe: ≥ 2 Beispiele mit Sollwerten = Plan; Beispiel mit zwei Klinken und Poti; Katalog-Eintrag", () => {
  assert.ok(EURORACK_SKRIPT.beispiele.length >= 2);
  assert.deepEqual(EURORACK_SKRIPT.beispiele[0].antworten, ["8", "bauteil=klinke", "10,2 20", "30,2 20", "bauteil=poti9", "20,2 70", "fertig", "fertig"]);
  const plaene = [
    planVon({ te: 8, bauteile: liste(B("klinke", 10.2, 20), B("klinke", 30.2, 20), B("poti9", 20.2, 70)) }), // Startwerte (druckerfrei)
    planVon({ te: 12 }),
    planVon(vorlageAnwenden("probeleiste", par())),
  ];
  for (const [i, pl] of plaene.entries()) {
    const e = EURORACK_SKRIPT.beispiele[i].erwartet!;
    istNahe(e.volumen!, pl.soll.volumen, `Beispiel ${i + 1}`, 0, 1e-4);
    assert.deepEqual(e.max, [pl.masse.B / 2, 64.25, pl.masse.t + pl.masse.h].map((v) => Math.round(v * 1e6) / 1e6));
  }
  assert.equal(EURORACK_KATALOG.id, EURORACK_BEFEHL);
  assert.equal(EURORACK_KATALOG.gruppe, "erzeuger");
  for (const s of ["euro", "eurorack", "panel", "frontplatte", "faceplate"]) assert.ok(EURORACK_KATALOG.suchbegriffe.includes(s) || EURORACK_KATALOG.name.toLowerCase().includes(s), s);
  assert.equal(EURORACK.art, EURORACK_ART);
  assert.match(EURORACK.kurz(par({ bauteile: liste(...REFERENZ8_BAUTEILE) })), /^8 TE · 6 Bauteile · Rippen Rahmen$/);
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
const gesehen = new Set<Handle>(); // Obermenge von Szene ∪ Verlauf – sicher für sicherFreigeben
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
console.log(`Kern: ${kernArt}`);

const info = (h: Handle): Promise<Info> => kern.anfrage("info", { handle: h });
const volumen = async (h: Handle) => (await info(h)).volumen;
const status = () => kern.anfrage("status", {});
async function mitBau<T>(pl: EurorackPlan, f: (h: Handle) => Promise<T>): Promise<T> {
  const wb = new Werkzeugbau(kern);
  const s = wb.sitzung();
  try {
    return await f((await eurorackTeileBauen(kern, pl, { cache: s })).panel);
  } finally {
    s.abgeben();
    await wb.leeren();
  }
}

await test(`[${kernArt}] die Referenzfälle analytisch rel. 1e-9, gültig, 1 Körper, Hülle B × H × (t + h), minZ 0, eine Frontfläche −Z bei z = 0`, async () => {
  for (const [name, pl] of [["Blindplatte", blind12()], ["Referenz 8 TE", referenz8()], ["Klinkenplatte", klinke12()], ["Schmalplatte", schmal2()], ["Probeleiste", probeleiste()], ["Probeleiste (erste Fassung)", probeleisteErst()]] as const) {
    await mitBau(pl, async (h) => {
      const i = await info(h);
      assert.ok(i.gueltig && i.koerper === 1, `${name}: gültig, 1 Körper`);
      istNahe(i.volumen, pl.soll.volumen, `${name} Volumen`, 1e-9);
      const m = pl.masse;
      assert.ok(nahe(i.min[2], 0, 0, 1e-7) && nahe(i.max[2], m.t + m.h, 0, 1e-7), `${name} z`);
      assert.ok(nahe(i.max[0] - i.min[0], m.B, 0, 1e-7) && nahe(i.max[1] - i.min[1], m.H, 0, 1e-7), `${name} Hülle`);
      const front = i.flaechen.filter((f) => f.ebene && f.ebene.normale[2] < -1 + 1e-9 && Math.abs(f.ebene.ursprung[2]) < 1e-9);
      assert.equal(front.length, 1, `${name}: genau eine Frontfläche`);
      if (name === "Referenz 8 TE") {
        const zyl = i.flaechen.filter((f) => f.typ === "zylinder" && f.achse && Math.abs(Math.abs(f.achse.richtung[2]) - 1) < 1e-9);
        const radien = zyl.map((f) => Math.round(f.achse!.radius * 1e6) / 1e6).sort();
        assert.deepEqual(radien.filter((r) => r > 3), [3.225, 3.225, 3.225, 3.225, 3.725, 3.725], "6 Lochzylinder ∥ Z");
      }
    });
  }
});

// druckerfrei: ohne Druck-Check – dieselben Netzprüfungen direkt (geschlossen, keine Überhänge über 44,5°,
// Unterkante z = 0); die Wandstärke prüft die Planung (weichPruefen, Abschnitt oben)
await test(`[${kernArt}] Netzprüfung der Referenzfälle: dicht, keine Überhänge (44,5°), auf dem Boden`, async () => {
  for (const [name, pl] of [["Blindplatte", blind12()], ["Referenz 8 TE", referenz8()], ["Klinkenplatte", klinke12()], ["Schmalplatte", schmal2()], ["Probeleiste", probeleiste()]] as const) {
    await mitBau(pl, async (h) => {
      const n = await netzPruefen(kern, h);
      assert.deepEqual([n.offeneKanten, n.falschOrientiert], [0, 0], `${name}: dicht`);
      assert.equal(n.ueberhangFlaechen, 0, `${name}: Überhang ${n.ueberhangMm2} mm²`);
      istNahe(n.min[2], 0, `${name}: Unterkante`, 0, 1e-6);
    });
  }
});

// Anforderung „< +10 MB für 20 Neubauten“. Bis Restpunkt 0.8 wuchs der WASM-Heap mit jedem Bau (≈ 180 KB je Boolean,
// ≈ 275 KB je BRepCheck: OpenCascade gab die Daten der Algorithmen bei delete() nicht frei, ≈ +27 MB für 20 Bauten) und
// war hier nur je Bau begrenzt. Seit Clear() vor dem Löschen und dem Leeren der BRepCheck-Karte (wasmkern.ts) gilt die
// Anforderung selbst; dazu bleibt KEIN Handle übrig.
await test(`[${kernArt}] 20 Neubauten: gleiches Volumen und gleiche Flächenzahl, Handles zurück${kernArt === "wasm" ? ", WASM-Heap < +10 MB" : ""}; Bau-Ziel < 0,3 s (Median)`, async () => {
  const pl = referenz8();
  const h0 = (await status()).handles;
  const heap0 = (await status()).heap ?? 0;
  const zeiten: number[] = [];
  let erst: { v: number; f: number } | null = null;
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    await mitBau(pl, async (h) => {
      zeiten.push(performance.now() - t0);
      const x = await info(h);
      erst ??= { v: x.volumen, f: x.flaechen.length };
      assert.equal(x.volumen, erst.v);
      assert.equal(x.flaechen.length, erst.f);
    });
  }
  assert.equal((await status()).handles, h0, "alles freigegeben");
  const heap = (await status()).heap;
  if (kernArt === "wasm" && heap !== undefined) {
    console.log(`  WASM-Heap +${((heap - heap0) / 1048576).toFixed(1)} MB für 20 Bauten`);
    assert.ok(heap - heap0 < 10 * 1048576, `Heap +${((heap - heap0) / 1048576).toFixed(1)} MB für 20 Neubauten (Anforderung: < +10 MB)`);
  }
  zeiten.sort((a, b) => a - b);
  const median = zeiten[10];
  console.log(`  Bau Referenz 8 TE: Median ${median.toFixed(0)} ms, max ${zeiten[19].toFixed(0)} ms`);
  assert.ok(median < 300, `Bau-Ziel < 0,3 s: ${median.toFixed(0)} ms`);
});

// Anforderung an den Kern: „Handle-Zählung nach 20 schnellen Setzungen mit Abbruch“. Jeder Bau wird beim n-ten
// Kern-Aufruf abgebrochen (n = 1 … 6, also mitten im Lauf); die Aufräum-Aufrufe laufen ohne Signal. Danach muss jedes
// Handle frei sein.
await test(`[${kernArt}] 20 schnelle Setzungen mit Abbruch: jeder Bau mitten im Lauf abgebrochen, kein Handle übrig`, async () => {
  const h0 = (await status()).handles;
  let abgebrochen = 0;
  for (let i = 0; i < 20; i++) {
    const ac = new AbortController();
    const stopp = 1 + (i % 6);
    let n = 0;
    const k: KernV2 = {
      anfrage: <A extends Art>(art: A, daten: Anfragen[A], o?: Parameters<KernV2["anfrage"]>[2]) => {
        if (++n === stopp) ac.abort();
        return kern.anfrage(art, daten, o);
      },
    };
    const wb = new Werkzeugbau(k);
    const s = wb.sitzung();
    try {
      await eurorackTeileBauen(k, referenz8(), { cache: s, signal: ac.signal });
    } catch {
      abgebrochen++;
    } finally {
      s.abgeben();
      await wb.leeren();
    }
  }
  assert.equal(abgebrochen, 20, "jeder der 20 Bauten wurde abgebrochen");
  assert.equal((await status()).handles, h0, "keine Handles übrig");
  // danach ein ungestörter Bau: gleiches Volumen wie der Soll
  await mitBau(referenz8(), async (h) => istNahe(await volumen(h), referenz8().soll.volumen, "nach Abbrüchen", 1e-9));
});

// ── 3. Befehl (Befehls- und Erzeuger-Rahmen) ────────────────────────────────────────────────────────────────

katalogAnmelden();
grundwerkzeugeAnmelden();
erzeugerBearbeitenAnmelden();
erzeugerMethodenAnmelden();
if (!befehl(EURORACK_BEFEHL)) befehlAnmelden(EURORACK_KATALOG); // falls der Katalog den Eintrag nicht schon hat
eurorackAnmelden();
eurorackAnmelden(); // zweimal: nichts doppelt
assert.equal(befehl(EURORACK_BEFEHL)?.skript, EURORACK_SKRIPT);
assert.equal(erzeugerDef(EURORACK_ART), EURORACK);
const grundeinstellung = () => einstellen("befehlsVorgaben", {});
grundeinstellung();

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 20000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
// Antwort geben und auf die nächste Frage (oder das Ende) warten; die Frage danach. Eine Funktion wird erst ausgewertet,
// wenn die Frage steht (Klicks brauchen die Konstruktionsebene des laufenden Schritts).
type Gabe = Antwort | (() => Antwort);
async function antwort(a: Gabe): Promise<Anforderung | null> {
  const f = await warteAuf(() => anforderung.value, "Anforderung");
  antworten(typeof a === "function" ? a() : a);
  await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  return anforderung.value;
}
async function bedienen(id: string, ...l: Gabe[]) {
  meldung.value = null;
  const lauf = starten(id);
  for (const a of l) await antwort(a);
  const r = await Promise.race([lauf, schlaf(30000).then(() => Promise.reject(new Error(`${id}: läuft nach den Antworten noch (Frage: ${anforderung.value?.hinweis ?? "–"}; abgelehnt: ${anforderung.value?.abgelehnt?.grund ?? "–"})`)))]);
  assert.equal(aktiv.value, null, `${id} läuft noch`);
  return r;
}
async function ruhe() {
  await schlaf(120);
  await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value, "Ruhe");
  await schlaf(20);
}
function aufgeraeumt(was: string) {
  assert.equal(aktiv.peek(), null, `${was}: Befehl läuft noch`);
  assert.deepEqual(belegteHandles(), [], `${was}: Handles belegt`);
  assert.deepEqual(hilfslinien.peek(), [], `${was}: Hilfslinien`);
  assert.equal(vorschauKoerper.peek(), null, `${was}: Vorschau`);
  assert.equal(vorschauMatrix.peek(), null, `${was}: Vorschau-Matrix`);
  assert.equal(vorschauErsetzt.peek(), null, `${was}: ausgeblendet`);
  assert.deepEqual(konstruktionsEbene.peek(), BETT, `${was}: Konstruktionsebene`);
}
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const wahl = (gruppe: string, wert: string): Antwort => ({ art: "wahl", gruppe, wert });
const zurueck: Antwort = { art: "wahl", wert: "zurueck" };
const fertig: Antwort = { art: "fertig" };
type K = Extract<SzObjekt, { art: "koerper" }>;
const koerperListe = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
const objekt = (id: string) => zustand.value.szene.objekte.get(id) as K;
const waehlen = (ids: string[]) => uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: ids, teile: [] } }, true);
const neueSzene = () => laden(alsZustand(leereSzene()));
const panelPlan = (o: K) => {
  const r = eurorackPlan(EurorackSchema.parse(o.erzeuger!.parameter));
  assert.ok(r.ok);
  return r.plan;
};
// Klick auf die Front an Panel-Koordinate (x, y): Welt-Punkt aus der Konstruktionsebene (= Frontebene der Arbeitslage)
const klick = (x: number, y: number) => (): Antwort => {
  const e = konstruktionsEbene.value;
  const v: Vec3 = [e.normale[1] * e.xRichtung[2] - e.normale[2] * e.xRichtung[1], e.normale[2] * e.xRichtung[0] - e.normale[0] * e.xRichtung[2], e.normale[0] * e.xRichtung[1] - e.normale[1] * e.xRichtung[0]];
  return { art: "punkt", punkt: { p: [0, 1, 2].map((i) => e.ursprung[i] + e.xRichtung[i] * x + v[i] * y) as Vec3 } };
};
const ablehnung = () => anforderung.value?.abgelehnt?.grund ?? "";
const infoWert = (name: string) => {
  const i = anforderung.value?.info;
  return Array.isArray(i) ? i.find((z) => z.name === name)?.wert : undefined;
};

await test(`[${kernArt}] neu: Panel → Bauteile → Zusammenfassung = EIN Schritt „Eurorack-Panel 8 TE“; Erzeuger v2, Drucklage mittig, Volumen = Soll`, async () => {
  neueSzene();
  const lauf = starten(EURORACK_BEFEHL);
  let f = await warteAuf(() => anforderung.value, "Schritt 1");
  assert.match(f.hinweis, /TE ⇥ Dicke ⇥ Rippe ⇥ Abzug/);
  assert.equal(infoWert("Dicke"), "2 mm · Lochzugabe 0,2 (Befestigung Ø 3,4)");
  assert.equal(infoWert("Befestigung"), "2 × Langloch 3,4 × 5,8");
  assert.equal(infoWert("Profil"), undefined, "seit 0.8.6 (druckerfrei) ohne Profil-Zeile");
  f = (await antwort(tippen(8)))!;
  assert.match(f.hinweis, /^Klinke setzen – Klick oder X ⇥ Y/);
  assert.ok(f.punkt && f.fertigErlaubt && Array.isArray(f.fang) && f.fang.length === 0);
  // Tasten der Schleife: kein Konflikt, nichts reserviert
  const t = anforderungsTasten({ ...f, wahl: [{ wert: "zurueck", name: "x", taste: "Rücktaste" }] });
  for (const k of ["k", "p", "Umschalt+p", "d", "l", "Umschalt+l", "s", "o", "r", "Umschalt+r", "n", "Umschalt+n", "Rücktaste"]) assert.ok(t.has(k), `Taste ${k}`);
  await antwort(tippen(10.2, 20));
  await antwort(tippen(30.2, 20));
  await antwort(wahl("bauteil", "poti9"));
  f = (await antwort(tippen(20.2, 70)))!;
  assert.equal(infoWert("Bauteile"), "3");
  assert.ok((Array.isArray(f.info) ? f.info : []).some((z) => z.name === "Warnung" && /Gewinde-Reserve/.test(z.wert)), "Warnung zum gesetzten Poti");
  f = (await antwort(fertig))!;
  assert.match(f.hinweis, /Enter übernimmt/);
  await antwort(fertig);
  const r = await lauf;
  assert.equal(r.status, "fertig");
  assert.deepEqual(r.schritte, ["Eurorack-Panel 8 TE"]);
  const [o] = koerperListe();
  assert.equal(o.name, "Eurorack-Panel 8 TE");
  assert.deepEqual([o.erzeuger?.art, o.erzeuger?.version], [EURORACK_ART, 2]);
  assert.ok(!Object.hasOwn(o.erzeuger ?? {}, "profil"), "ohne Profil-Schnappschuss (druckerfrei)");
  assert.deepEqual(o.druckOben, [0, 0, 1]);
  assert.equal(o.druckbar, true);
  assert.deepEqual(bauteileLesen(o.erzeuger!.parameter.bauteile as string).map((b) => [b.typ, b.x, b.y]), [["klinke", 10.2, 20], ["klinke", 30.2, 20], ["poti9", 20.2, 70]]);
  assert.deepEqual(o.platzierung, verschiebung([-20.17, -64.25, 0]), "ohne Szene mittig um den Ursprung");
  const pl = panelPlan(o);
  istNahe(await volumen(o.handle), pl.soll.volumen, "Volumen", 1e-9);
  istNahe(pl.soll.volumen, EURORACK_SKRIPT.beispiele[0].erwartet!.volumen!, "wie das Skript-Beispiel", 0, 1e-4);
  assert.match(meldung.value?.text ?? "", /Gewinde-Reserve/, "Warnungen bleiben als Meldung");
  assert.deepEqual(Object.keys(einstellungen.value.befehlsVorgaben[EURORACK_BEFEHL] ?? {}).includes("bauteile"), false, "Bauteile nicht gemerkt");
  assert.equal(einstellungen.value.befehlsVorgaben[EURORACK_BEFEHL]?.te, 8, "Panel-Werte gemerkt (zuletzt benutzt)");
  aufgeraeumt("neu");
  // Rückgängig/Wiederholen
  assert.ok(rueckgaengig());
  assert.equal(koerperListe().length, 0);
  assert.ok(wiederholen());
  assert.equal(koerperListe().length, 1);
  einstellen("befehlsVorgaben", {});
  await ruhe();
});

await test(`[${kernArt}] Vorlage Blindplatte: Enter übernimmt sofort; 12 TE Zugabe 0, Dicke 2, ohne Fasen = 18 971,2 mm³ (technische Abnahme)`, async () => {
  neueSzene();
  const r = await bedienen(EURORACK_BEFEHL, wahl("vorlage", "blindplatte"), { art: "feld", feld: "zugabe", wert: 0 }, { art: "feld", feld: "kantenFase", wert: 0 }, { art: "feld", feld: "lochFase", wert: 0 }, tippen(12, 2));
  assert.deepEqual(r.schritte, ["Eurorack-Panel 12 TE"]);
  const [o] = koerperListe();
  istNahe(await volumen(o.handle), 18971.2002, "Blindplatte 12 TE", 0, 1e-4);
  grundeinstellung();
  aufgeraeumt("Blindplatte");
  await ruhe();
});

await test(`[${kernArt}] Ablehnungen: Schienenzone und Befestigung mit Grund, Bauteilzahl gleich; Klick neben die Front → „neben dem Panel“; Klick rastet ein`, async () => {
  neueSzene();
  const lauf = starten(EURORACK_BEFEHL);
  await antwort(fertig); // Schritt 1 unverändert → Bauteile
  await antwort(tippen(20, 5));
  assert.match(ablehnung(), /^Schienenzone/);
  await antwort(wahl("bauteil", "led3")); // klein genug, dass es am Befestigungsloch noch ins Panel passt
  await antwort(klick(7.45, 3)); // → (7,47 | 3,29)
  assert.match(ablehnung(), /^Befestigung – LED 3 mm zu nah am Befestigungsloch/);
  await antwort(wahl("bauteil", "klinke"));
  // Klick über der Front (z daneben) → neben dem Panel
  const e = konstruktionsEbene.value;
  await antwort({ art: "punkt", punkt: { p: [e.ursprung[0] + 20, e.ursprung[1] + 60, e.ursprung[2] + 3] } });
  assert.match(ablehnung(), /^neben dem Panel/);
  // Klick mit Raster 2,54 (Ursprung Panelmitte)
  await antwort(klick(10.3, 21.2));
  assert.equal(infoWert("Bauteile"), "1");
  await antwort(wahl("raster", "aus"));
  await antwort(wahl("bauteil", "led5"));
  await antwort(klick(30.2, 50.5));
  abbrechen();
  await lauf;
  // abgebrochen: nichts übernommen, alles frei
  assert.equal(koerperListe().length, 0);
  aufgeraeumt("Ablehnungen");
  await ruhe();
});

await test(`[${kernArt}] Klick-Raster und Aufnehmen: Klick in ein Loch nimmt auf, Klick setzt neu, Rücktaste verwirft, Enter legt zurück`, async () => {
  neueSzene();
  const lauf = starten(EURORACK_BEFEHL);
  await antwort(fertig);
  await antwort(klick(10.3, 21.2)); // → (10,01 | 21,07)
  await antwort(wahl("bauteil", "poti9"));
  await antwort(klick(20.5, 70.3)); // → (20,17 | 70,6)
  let f = (await antwort(klick(10.5, 21.5)))!; // Klick in die Klinke: aufnehmen
  assert.match(f.hinweis, /^Klinke aufgenommen/);
  assert.equal(infoWert("Bauteile"), "1 (eins aufgenommen)");
  f = (await antwort(klick(30.0, 21.2)))!; // absetzen an (30,33 | 21,07)
  assert.match(f.hinweis, /^Klinke setzen/);
  await antwort(klick(30.5, 21.5)); // wieder aufnehmen …
  await antwort(fertig); // … Enter legt zurück und geht zur Zusammenfassung
  await antwort(zurueck); // zurück zu den Bauteilen
  await antwort(klick(20.3, 70.4)); // Poti aufnehmen
  await antwort(zurueck); // Rücktaste verwirft es
  await antwort(fertig);
  await antwort(fertig);
  assert.equal((await lauf).status, "fertig");
  const [o] = koerperListe();
  assert.deepEqual(bauteileLesen(o.erzeuger!.parameter.bauteile as string), [B("klinke", 30.33, 21.07)]);
  aufgeraeumt("Aufnehmen");
  await ruhe();
});

let panelId = "";
await test(`[${kernArt}] Bearbeiten (Panel gewählt + Befehl): Poti aufnehmen und verwerfen → Volumen steigt genau um Loch + Lochfase; gleiche Id, EIN Schritt; Esc stellt her`, async () => {
  neueSzene();
  await bedienen(EURORACK_BEFEHL, fertig, tippen(10.01, 21.07), wahl("bauteil", "poti9"), tippen(20.17, 70.6), wahl("bauteil", "klinke"), tippen(30.33, 21.07), fertig, fertig);
  const [o] = koerperListe();
  panelId = o.id;
  const v0 = await volumen(o.handle);
  waehlen([o.id]);
  // Esc beim Bearbeiten: Original bleibt, Handles wie vorher
  await ruhe();
  const h0 = (await status()).handles;
  const z0 = zustand.value;
  const lauf0 = starten(EURORACK_BEFEHL);
  const f0 = await warteAuf(() => anforderung.value, "Bearbeiten");
  assert.match(f0.hinweis, /^Eurorack-Panel bearbeiten/);
  assert.equal(vorschauErsetzt.value, o.id, "Original ausgeblendet");
  await antwort(fertig);
  await antwort(klick(20.3, 70.4));
  abbrechen();
  assert.equal((await lauf0).status, "abgebrochen");
  await ruhe();
  assert.equal(zustand.value, z0, "Esc: nichts geändert");
  assert.equal((await status()).handles, h0, "Esc: keine Reste");
  aufgeraeumt("Esc");
  // Unverändert durch: kein Schritt
  const r0 = await bedienen(EURORACK_BEFEHL, fertig, fertig, fertig);
  assert.deepEqual(r0.schritte ?? [], [], "Bearbeiten ohne Änderung = kein Schritt");
  // Poti aufnehmen und verwerfen
  const r = await bedienen(EURORACK_BEFEHL, fertig, klick(20.3, 70.4), zurueck, fertig, fertig);
  assert.deepEqual(r.schritte, ["Eurorack-Panel 8 TE bearbeiten"]);
  const o2 = objekt(panelId);
  assert.equal(o2.id, o.id);
  assert.deepEqual(o2.platzierung, o.platzierung);
  assert.notEqual(o2.handle, o.handle);
  const m = panelPlan(o2).masse;
  const r9 = bauteilMasse(B("poti9", 0, 0), m).r;
  istNahe((await volumen(o2.handle)) - v0, Math.PI * r9 * r9 * m.t + lochFaseVolumen(r9, m.lochFase), "ΔV = Poti-Loch + Lochfase", 1e-7);
  assert.ok(rueckgaengig());
  assert.equal(objekt(panelId).handle, o.handle, "Undo stellt her");
  assert.ok(wiederholen());
  aufgeraeumt("Bearbeiten");
  await ruhe();
});

// Regression: Live-Eingabe 12 TE, Vorschau abwarten, zurück auf 8 TE und Enter innerhalb der Ruhezeit.
// Die Vorschau muss den übernommenen Stand zeigen (B = 40,34), nicht den verworfenen Zwischenstand (60,66).
await test(`[${kernArt}] Live-Eingabe zurückgenommen, Enter in der Ruhezeit: Vorschau = übernommene 8 TE (40,34 mm)`, async () => {
  waehlen([]); // kein gewähltes Panel, sonst bearbeitet der Befehl es (Einstieg a); die Szene bleibt für die Folgetests
  const lauf = starten(EURORACK_BEFEHL);
  const f = await warteAuf(() => anforderung.value, "Panel");
  const breite = async () => {
    const h = vorschauKoerper.peek();
    if (h === null) return NaN;
    const i = await info(h);
    return i.max[0] - i.min[0];
  };
  const warte = async (soll: number, was: string) => {
    for (let t = 0; t < 100; t++) {
      if (Math.abs((await breite()) - soll) < 0.01) return;
      await schlaf(20);
    }
    assert.fail(`${was}: Vorschau ${await breite()} statt ${soll}`);
  };
  f.beiEingabe!([12, null, null, null]); // nur TE; die übrigen Felder bleiben
  await warte(60.66, "Zwischenstand 12 TE");
  f.beiEingabe!([8, null, null, null]);
  await antwort(fertig); // Enter innerhalb der Ruhezeit (300 ms): die 8-TE-Änderung wird nicht mehr eingespielt
  await warte(40.34, "übernommener Stand 8 TE");
  abbrechen();
  await lauf;
  await ruhe();
});

await test(`[${kernArt}] Bearbeiten 8 → 12 TE: Welt-minX bleibt, Volumen = Soll; Fern erzeuger.setzen; Umschalt+E (Fragen des Erzeugers) ändert die Rippen`, async () => {
  const o = objekt(panelId);
  const minX = (await info(o.handle)).min[0] + o.platzierung[12];
  waehlen([o.id]);
  await bedienen(EURORACK_BEFEHL, tippen(12), fertig, fertig);
  const o12 = objekt(panelId);
  assert.equal((await info(o12.handle)).min[0] + o12.platzierung[12], minX, "Panel wächst nach +X");
  istNahe(await volumen(o12.handle), panelPlan(o12).soll.volumen, "12 TE", 1e-9);
  // Fern erzeuger.setzen (ohne Dialog)
  const kx = (): FernKontext => ({ methode: "erzeuger.setzen", signal: new AbortController().signal, client: { id: 7, name: "test", cwd: null }, zeitlimitMs: 0 });
  const s = (await ausfuehren("erzeuger.setzen", { id: panelId, parameter: { te: 10, rippen: "seiten" } }, kx())) as { geaendert: string[] };
  assert.deepEqual(s.geaendert, [panelId]);
  const o10 = objekt(panelId);
  assert.deepEqual([o10.erzeuger?.parameter.te, o10.erzeuger?.parameter.rippen], [10, "seiten"]);
  istNahe(await volumen(o10.handle), panelPlan(o10).soll.volumen, "10 TE Seiten", 1e-9);
  // ungültig per Fern: Bauteil fällt heraus → befehl_fehler mit Feld
  try {
    await ausfuehren("erzeuger.setzen", { id: panelId, parameter: { te: 4 } }, kx());
    assert.fail("te 4 müsste scheitern");
  } catch (e) {
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, "befehl_fehler", f.text);
    assert.match(f.text, /Bauteil \d \(.*\): außerhalb/);
  }
  // Umschalt+E: der gemeinsame Ablauf mit EURORACK.fragen (Panel-Maße, keine Punkte)
  waehlen([panelId]);
  const r = await bedienen("erzeuger.bearbeiten", wahl("rippen", "aus"), fertig);
  assert.deepEqual(r.schritte, ["Eurorack-Panel geändert"]);
  const oe = objekt(panelId);
  assert.equal(oe.erzeuger?.parameter.rippen, "aus");
  istNahe(await volumen(oe.handle), panelPlan(oe).soll.volumen, "ohne Rippen", 1e-9);
  aufgeraeumt("8 → 12");
  await ruhe();
});

await test(`[${kernArt}] Ersetzen räumt Flächenfarben und Maße; skaliert → Bearbeiten gesperrt; Speichern/Laden behält die Bauteile`, async () => {
  const o = objekt(panelId);
  const i = await info(o.handle);
  const tag = i.flaechen[0].tag;
  let s = mitObjekt(zustand.value.szene, { ...o, flaechenFarben: [[tag, "#ff0000"]] });
  s = mitObjekt(s, { id: "mass1", name: "Breite", art: "mass", platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, massArt: "abstand", ziele: [{ objekt: o.id, tag }, { objekt: o.id, tag: i.flaechen[1].tag }], wert: 10, position: [0, 0, 0] } as SzObjekt);
  uebernehmen("Farbe + Maß", { szene: s, auswahl: { objekte: [o.id], teile: [] } });
  await bedienen(EURORACK_BEFEHL, tippen(8), wahl("bauteil", "led3"), tippen(20.17, 100), fertig, fertig);
  const o2 = objekt(panelId);
  assert.deepEqual(o2.flaechenFarben, [], "Farbe auf alter Fläche entfernt");
  assert.equal(zustand.value.szene.objekte.has("mass1"), false, "Maß entfernt");
  const daten = await projektSchreiben(zustand.value);
  const geladen = await projektLesen(daten);
  laden(alsZustand(geladen));
  const o3 = objekt(panelId);
  assert.equal(o3.erzeuger?.parameter.bauteile, o2.erzeuger?.parameter.bauteile);
  assert.deepEqual(o3.erzeuger, o2.erzeuger);
  // Bearbeiten nach dem Laden = frischer Bau mit gleichem Volumen
  waehlen([panelId]);
  await bedienen(EURORACK_BEFEHL, tippen(8), wahl("bauteil", "led5"), tippen(10.01, 100), fertig, fertig);
  istNahe(await volumen(objekt(panelId).handle), panelPlan(objekt(panelId)).soll.volumen, "nach Laden", 1e-9);
  // skaliert: gesperrt (wie bei jedem Erzeuger)
  const x = objekt(panelId);
  uebernehmen("skalieren", { szene: mitObjekt(zustand.value.szene, { ...x, platzierung: matMal(skalierung(1.1), x.platzierung) }), auswahl: { objekte: [x.id], teile: [] } });
  assert.equal(bearbeitbar(objekt(panelId), EURORACK_ART).ok, false);
  const r = await bedienen(EURORACK_BEFEHL);
  assert.equal(r.status, "fertig");
  assert.match(meldung.value?.text ?? "", /skaliert/);
  assert.equal(koerperListe().length, 1, "nichts Neues angelegt");
  aufgeraeumt("Ersetzen");
  await ruhe();
});

await test(`[${kernArt}] zweites Panel rechts neben der Szene; Netzprüfung der Szene: dicht, keine Überhänge, auf dem Boden`, async () => {
  neueSzene();
  await bedienen(EURORACK_BEFEHL, fertig, fertig, fertig);
  const a = koerperListe()[0];
  assert.deepEqual(zustand.value.auswahl.objekte, [a.id], "neues Panel gewählt");
  waehlen([]); // sonst bearbeitet der Befehl das gewählte Panel (Einstieg a)
  await bedienen(EURORACK_BEFEHL, tippen(4), fertig, fertig);
  const b = koerperListe().find((o) => o.id !== a.id)!;
  assert.equal(b.name, "Eurorack-Panel 4 TE");
  const ia = await info(a.handle);
  assert.equal(b.platzierung[12], Math.round((ia.max[0] + a.platzierung[12] + 5) * 1e9) / 1e9, "5 mm rechts neben der Hülle");
  assert.equal(b.platzierung[13], a.platzierung[13], "vorn bündig");
  waehlen([]);
  await bedienen(EURORACK_BEFEHL, fertig, fertig, fertig);
  // zuletzt benutzt: der dritte Start übernimmt die 4 TE von b; der Name „Eurorack-Panel 4 TE“ ist schon vergeben → „… 2“
  const c = koerperListe().find((o) => o.id !== a.id && o.id !== b.id)!;
  assert.equal(c.name, "Eurorack-Panel 4 TE 2", "zuletzt benutzt 4 TE, Name schon vergeben → … 2");
  // Start mit {bearbeite} (so ruft auch der Bearbeiten-Haken des Erzeuger-Rahmens ErzeugerDef.lauf): Enter, Enter,
  // Enter ohne Änderung = kein Schritt
  const lauf = starten(EURORACK_BEFEHL, { parameter: { bearbeite: a.id } });
  assert.match((await warteAuf(() => anforderung.value, "Bearbeiten über {bearbeite}")).hinweis, /^Eurorack-Panel bearbeiten/);
  for (let i = 0; i < 3; i++) await antwort(fertig);
  assert.deepEqual((await lauf).schritte ?? [], [], "unverändert: kein Schritt");
  for (const o of koerperListe()) {
    const n = await netzPruefen(kern, o.handle, o.platzierung);
    assert.deepEqual([n.offeneKanten, n.falschOrientiert], [0, 0], `${o.name}: dicht`);
    assert.equal(n.ueberhangFlaechen, 0, `${o.name}: Überhang ${n.ueberhangMm2} mm²`);
    istNahe(n.min[2], 0, `${o.name}: in Drucklage auf dem Boden`, 0, 1e-6);
  }
  await ruhe();
});

await test(`[${kernArt}] Skript-Beispiele wie per Fern ausgelegt: Volumen und Hülle wie erwartet, nichts gemerkt`, async () => {
  for (const b of EURORACK_SKRIPT.beispiele) {
    neueSzene();
    grundeinstellung();
    const lauf = starten(EURORACK_BEFEHL, { quelle: "fern" });
    for (const a of b.antworten) {
      const f = await warteAuf(() => anforderung.value, `Anforderung für ${String(a)}`);
      const x = antwortAuslegen(a, f);
      assert.ok(x.ok, `${String(a)}: ${!x.ok && x.grund}`);
      antworten(x.antwort);
      await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
      assert.equal(anforderung.value?.abgelehnt, undefined, `${String(a)} abgelehnt: ${ablehnung()}`);
    }
    assert.equal((await lauf).status, "fertig", b.ergebnis);
    const neu = koerperListe();
    assert.equal(neu.length, b.erwartet!.neu);
    const o = neu[0];
    istNahe(await volumen(o.handle), b.erwartet!.volumen!, `${b.ergebnis}: Volumen`, 1e-4);
    const i = await info(o.handle);
    for (let k = 0; k < 3; k++) {
      istNahe(i.min[k] + o.platzierung[12 + k], b.erwartet!.min![k], `min[${k}]`, 0, 1e-3);
      istNahe(i.max[k] + o.platzierung[12 + k], b.erwartet!.max![k], `max[${k}]`, 0, 1e-3);
    }
    assert.equal(einstellungen.value.befehlsVorgaben[EURORACK_BEFEHL], undefined, "per Fern nicht gemerkt");
    aufgeraeumt(b.ergebnis);
  }
  // Fern: ein Punkt in ein gesetztes Loch nimmt nicht auf, sondern wird abgelehnt (kein stilles Umschalten)
  neueSzene();
  const lauf = starten(EURORACK_BEFEHL, { quelle: "fern" });
  await antwort(fertig);
  await antwort(tippen(20.17, 60));
  await antwort(klick(20.5, 60.2));
  assert.match(ablehnung(), /^Dort sitzt schon Bauteil 1/);
  abbrechen();
  await lauf;
  aufgeraeumt("Fern-Punkt");
  await ruhe();
});

console.log(`\nAlle ${n} Eurorack-Tests bestanden (Kern: ${kernArt}).`);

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
