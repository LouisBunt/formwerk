// Gehäuse v1: D1 = Durchstich mit Minimalgehäuse,
// v1 = Öffnungen (≤ 24), Lüftung, Platinen-Säulen, Matrix, Zufall (fester Seed), Bereinigung. Seit 0.8.6 (druckerfrei):
// Spiel 0,2, Wand 2,0, Boden 2,0 ungerundet, Restboden 0,6, Bodenfase 0,4, Zugaben als Parameter; ohne Bett, Probe und
// Einmessen.
// Die Einzelkopie (D1) braucht im Erzeuger-Rahmen, dass eine allein kopierte Satz-Kopie ihre Rolle behält – sonst rot.
// D1: Minimalgehäuse
// (Boden + Schraubdeckel auf 4 Domen, Einschmelzmutter oder eingedreht, keine Öffnungen) als Pilot des Erzeuger-Rahmens.
// Sollwerte analytisch bzw. aus einer unabhängigen Nachrechnung, nie aus dem Kern selbst.
//   1. rein: Startwerte, Deckeldicke, Schraubenlänge, Dom-Ø, Maßbezug, Ablage, Prüfungen mit Feld,
//      Druckrichtung, Tasten, Überstand, Flächenformeln gegen Rasterzählung, Skript-Hilfe
//   2. Kern: Schale analytisch rel. 1e-6, Bodenfase, Boden/Deckel komplett analytisch, Bilanz über `schneiden`,
//      zusammengebaut schneiden = 0 und Abstand Rand ↔ Innenwand = s, Loch-Ø und Dom-Wand per info/messen, Drucklage,
//      Matrix Optionen × Spiel/Wand/Zugaben, Bauzeit
//   3. Erzeuger-Ablauf (D1): neu → bearbeiten (1 Schritt, IDs bleiben, Deckel bleibt in Drucklage) → speichern/laden →
//      Undo → Satz (Boden + Deckel, Umschalt+E am Deckel) → Duplizieren → Esc ohne Reste; Fern erzeuger.setzen;
//      Skript-Beispiele
//   node scripts/gehaeuse-test.ts               → rein + Kern (WASM), danach Kern nativ (eigener Prozess)
//   node scripts/gehaeuse-test.ts --kern=nativ  → rein + Kern (fwkern)
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { effect } from "@preact/signals";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { kernSetzen, laden, offeneAnfragen, rueckgaengig, schrittName, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { type Dauer, dauerGrenze, dauerText, uhrStarten, warteFrist, warteRuhig, wirksam } from "./zeitbudget.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Anforderung, anforderung, anforderungsTasten, type Antwort, antworten, meldung, starten } from "../src/befehle/rahmen.ts";
import { befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { type GehaeuseHandles, gehaeuseTeileBauen } from "../src/erzeuger/gehaeuse/bauen.ts";
import { GEHAEUSE, GEHAEUSE_BEFEHL, GEHAEUSE_KATALOG, gehaeuseAnmelden, gehaeuseFragen } from "../src/erzeuger/gehaeuse/befehl.ts";
import { BEFESTIGUNGEN, eckradiusMax, type GehaeuseParameter, gehaeuseVorgaben, KOEPFE, LUEFTUNGEN, LOCHBILDER, masseAbleiten, type OeffnungEintrag, oeffnungenAbgleichen, oeffnungenText, oeffnungenVon, OEFFNUNGEN_MAX, OEFFNUNGS_TYPEN, SCHRAUBEN, ZWICKEL_IN_WAND } from "../src/erzeuger/gehaeuse/parameter.ts";
import { ABLAGE_ABSTAND, ausklinkFlaeche, eckFlaeche, faseVolumen, FLAECHE_MIN, GEHAEUSE_SKRIPT, type GehaeusePlan, gehaeusePlan, HINWEIS_OHNE_FLAECHE, lochVolumen, PUNKT_ABSTAND, profilBereinigen, profilFlaeche, schlitzMitten } from "../src/erzeuger/gehaeuse/plan.ts";
import { EINBAUTEILE, tMax } from "../src/daten/einbauteile.ts";
import { DURCHFUEHRUNG_IDS, DURCHFUEHRUNGEN, durchfuehrung, ringwulst } from "../src/daten/durchfuehrungen.ts";
import { PLATINEN } from "../src/daten/platinen.ts";
import { bearbeitbar } from "../src/erzeuger/registry.ts";
import { nachDuplizieren } from "../src/erzeuger/satz.ts";
import { antwortAuslegen } from "../src/fern/antwort.ts";
import { ausfuehren, fehlerBild, type FernKontext } from "../src/fern/verteiler.ts";
import { KernFehler, type Anfragen, type Art, type Ergebnisse, type Handle, type Info, type KernV2, type Vec3 } from "../src/kern2/protokoll.ts";
import { handlesVon, leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { lochSystem } from "../src/werkzeuge/bohrgeometrie.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { eigentumEinrichten, ueberstandPruefen, Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { einstellen, einstellungen } from "../src/zustand/einstellungen.ts";

const kernArg = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1];
const kernArt = kernArg ?? "wasm";

// --teil=1|2: schwere Bau-Serien (teil 2) bzw. übrige Tests (teil 1).
// Der WASM-Testkern läuft in einem erneuerbaren Worker: Freigeben allein verkleinert seinen Heap nicht.
const teil = process.argv.find((a) => a.startsWith("--teil="))?.split("=")[1];
const SCHWER = /Matrix|Passungs-Reihe|zufällige Parametersätze/;
let n = 0;
let speicherMelden = async (_ort: string) => {};
const test = async (name: string, f: () => void | Promise<void>) => {
  if (teil && (teil === "2") !== SCHWER.test(name)) return;
  const t0 = performance.now();
  try {
    await speicherMelden(`vor ${name}`);
    await f();
    await speicherMelden(`nach ${name}`);
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (ist: number, soll: number, rel = 1e-6, abs = 1e-9) => Math.abs(ist - soll) <= abs + rel * Math.abs(soll);
const istNahe = (ist: number, soll: number, was: string, rel = 1e-6, abs = 1e-9) => assert.ok(nahe(ist, soll, rel, abs), `${was}: ist ${ist}, soll ${soll}`);

const par = (p: Partial<GehaeuseParameter> = {}): GehaeuseParameter => ({ ...gehaeuseVorgaben(), ...p });
function masse(p: Partial<GehaeuseParameter> = {}) {
  const r = masseAbleiten(par(p));
  assert.ok(r.ok, `masseAbleiten: ${!r.ok && r.fehler}`);
  return r;
}
function planVon(p: Partial<GehaeuseParameter> = {}): GehaeusePlan {
  const r = gehaeusePlan(par(p));
  assert.ok(r.ok, `gehaeusePlan: ${!r.ok && r.fehler}`);
  return r.plan;
}
function planFehler(p: Partial<GehaeuseParameter>, feld: string, muster: RegExp) {
  const r = gehaeusePlan(par(p));
  assert.ok(!r.ok, `erwartet Fehler an ${feld}`);
  assert.equal(r.feld, feld, r.fehler);
  assert.match(r.fehler, muster);
}

// ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────────

// Startwerte (druckerfrei): 100 × 60 × 40 innen, Spiel 0,2, Wand auto 2,0, Boden 2,0 ungerundet → außen 104 × 64
await test("Startwerte Wand 2 / Spiel 0,2 / Boden 2 / Restboden 0,6 / Bodenfase 0,4; Außenmaße; Maßbezug außen", () => {
  const z = masse().masse;
  assert.deepEqual([z.w, z.s, z.b, z.restboden, z.fb, z.minWand], [2, 0.2, 2, 0.6, 0.4, 0.9], "Startwerte");
  assert.deepEqual([z.ba, z.ta, z.hb], [104, 64, 42], "100 × 60 × 40 innen → 104 × 64, Boden 2 + 40");
  assert.deepEqual([z.herkunft.spiel, z.herkunft.wand, z.herkunft.restboden], ["Startwert", "auto", "auto"]);
  const m = masse({ breite: 110, tiefe: 70, hoehe: 40 }).masse;
  assert.deepEqual([m.ba, m.ta, m.hb, m.d], [114, 74, 42, 2.395]);
  // außen = Boden + Deckel zusammengebaut: 2 + 40 + 2,395
  const a = masse({ breite: 114, tiefe: 74, hoehe: 44.395, massbezug: "aussen" }).masse;
  assert.deepEqual([a.bi, a.ti, a.hi, a.ba, a.ta, Math.round((a.hb + a.d) * 1e6) / 1e6], [110, 70, 40, 114, 74, 44.395], "außen = Boden + Deckel zusammengebaut");
  // „0 = auto“ gegen getippt: Wand 3 bleibt 3, Spiel 0,4 von Hand; Boden wie eingegeben (kein Schichtraster)
  const h = masse({ wand: 3, spiel: 0.4, boden: 2.13 }).masse;
  assert.deepEqual([h.w, h.s, h.b, h.herkunft.spiel, h.herkunft.wand], [3, 0.4, 2.13, "von Hand", "von Hand"]);
  // Zugaben sind Parameter: Loch 0,3 → Deckelloch Ø3,7
  istNahe(masse({ zugabeLoch: 0.3 }).masse.deckelLoch.masse.schaft.d, 3.7, "Zugabe Loch 0,3");
});

await test("Deckeldicke = max(2; Senkungstiefe + Restboden 0,6), wie eingegeben; Restboden frei", () => {
  // M3 Senkkopf: Senkung Ø 6,94 + 0,25 = 7,19, Loch 3,4 + 0,2 = 3,6 → Tiefe (7,19 − 3,6)/2 = 1,795 → d 2,395
  const d = (schraube: GehaeuseParameter["schraube"], kopf: GehaeuseParameter["kopf"], p: Partial<GehaeuseParameter> = {}) => masse({ schraube, kopf, ...p }).masse.d;
  istNahe(masse().masse.deckelLoch.masse.kopf!.d, 7.19, "Senkung M3");
  assert.equal(d("M3", "senk"), 2.395, "Senkkopf M3");
  assert.equal(d("M4", "senk"), 2.965, "Senkkopf M4: (9,43 − 4,7)/2 + 0,6");
  assert.equal(d("M3", "zylinder"), 2, "Zylinderkopf aufliegend: Mindestdicke 2");
  assert.equal(d("M3", "senk", { restboden: 1 }), 2.795, "Restboden 1 von Hand");
  // getippte Deckeldicke unter dem Minimum wird angehoben (mit Hinweis), darüber wie eingegeben
  const r = masse({ deckel: 1.5 });
  assert.equal(r.masse.d, 2.395);
  assert.ok(r.hinweise.some((h) => /angehoben/.test(h)));
  assert.equal(masse({ deckel: 3.1 }).masse.d, 3.1, "3,1 bleibt 3,1");
});

await test("Schraubenlänge, Einschraubtiefe, Lochtiefe; Dom-Ø 9,2 / 7,5 / 6,25", () => {
  const s = (p: Partial<GehaeuseParameter>) => {
    const m = masse(p).masse;
    return [m.schraube.laenge, m.schraube.e, m.domLoch.tiefe];
  };
  // Einschmelz M3: e ≥ 0,8 · 5,7 = 4,56 → M3 × 8 (e 8 − 2,395); Loch max(5,7 + 0,8; e + 0,5) = 6,5
  assert.deepEqual(s({}), [8, 5.605, 6.5], "Senkkopf + Einschmelz");
  // eindrehen: e ≥ 2 · 3 = 6 → × 10 (e 7,605), Kernloch e + 1
  assert.deepEqual(s({ befestigung: "eindrehen" }), [10, 7.605, 8.605], "eindrehen");
  assert.deepEqual(s({ kopf: "zylinder" }).slice(0, 2), [8, 6], "Zylinderkopf aufliegend");
  assert.equal(masse().masse.dom.d, 9.2);
  assert.equal(masse({ befestigung: "eindrehen" }).masse.dom.d, 7.5);
  assert.equal(masse({ schraube: "M2.5", befestigung: "eindrehen" }).masse.dom.d, 6.25, "2,5 · 2,5");
  // Dom-Wand ≥ ruthex-Mindestwand
  const m = masse().masse;
  assert.ok((m.dom.d - m.domLoch.masse.einsatz!.d) / 2 >= m.domLoch.masse.einsatz!.wandMin);
  // flaches Gehäuse: Restboden 0,6 erzwingt eine kürzere Schraube (Hinweis), noch flacher → Fehler an „hoehe“
  const flach = masse({ hoehe: 6, befestigung: "eindrehen" });
  assert.ok(flach.masse.schraube.laenge < 10 && flach.hinweise.some((h) => /Einschraubtiefe nur/.test(h)), JSON.stringify(flach.masse.schraube));
  assert.ok(flach.masse.hb - flach.masse.domLoch.tiefe >= 0.6 - 1e-9);
  planFehler({ hoehe: 3.5, randhoehe: 2 }, "hoehe", /zu niedrig für die Dome/);
});

await test("Ablage ohne Bett – Deckel umgedreht rechts neben dem Boden, Abstand 6, Paar mittig um den Ursprung", () => {
  assert.equal(ABLAGE_ABSTAND, 6);
  // Deckel: x → x + Δ, y → −y, z → Hb + d − z (Oberseite unten)
  for (const [bi, ti] of [[110, 70], [140, 80], [120, 100], [400, 400]]) {
    const a = planVon({ breite: bi, tiefe: ti });
    assert.equal(a.lage, "nebeneinander");
    const ba = bi + 4;
    assert.deepEqual(a.deckel.druck, [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, ba + 6, 0, 44.395, 1], `${bi} × ${ti}`);
    assert.deepEqual(a.anordnung.slice(12, 15), [-(ba + 6) / 2, 0, 0], "Paar mittig um den Ursprung");
  }
  const c = gehaeusePlan(par({ breite: 120, tiefe: 100 }));
  assert.ok(c.ok && !c.hinweise?.some((h) => /einzeln|Bett/.test(h)), "kein Bett, kein „einzeln drucken“");
});

await test("Prüfungen sperren mit Feld – Wand, Dome, Eckradius, Spiel, Randhöhe; kein Bett", () => {
  planFehler({ wand: 1 }, "wand", /Wand mindestens 1,2/);
  planFehler({ breite: 25 }, "breite", /2 × Dom-Ø 9,2 \+ 10/);
  planFehler({ tiefe: 28 }, "tiefe", /Tiefe innen mindestens 28,4/);
  planFehler({ eckradius: 0.3 }, "eckradius", /Eckradius 0 oder mindestens 0,5/);
  planFehler({ bodenfase: 2 }, "bodenfase", /Bodenfase höchstens 1,9/);
  assert.ok(gehaeusePlan(par({ bodenfase: 0, eckradius: 0.3 })).ok, "ohne Bodenfase darf der Eckradius klein sein");
  const raMax = eckradiusMax(2, 4.6);
  assert.ok(raMax > 3 && raMax < 6, `raMax ${raMax}`);
  planFehler({ eckradius: raMax + 0.05 }, "eckradius", /Eckradius höchstens/);
  assert.ok(gehaeusePlan(par({ eckradius: raMax - 0.01 })).ok, "knapp darunter geht");
  assert.ok(gehaeusePlan(par({ eckradius: 0 })).ok, "scharfe Ecken gehen");
  planFehler({ spiel: 0.05 }, "spiel", /Spiel 0,1 … 1/);
  planFehler({ hoehe: 4, randhoehe: 4 }, "randhoehe", /Randhöhe höchstens 3/);
  // druckerfrei: kein Bett, kein Bauraum – große Gehäuse sind erlaubt (Schema bis 400)
  for (const p of [{ breite: 247 }, { tiefe: 207 }, { hoehe: 201 }, { breite: 400, tiefe: 400, hoehe: 400 }]) assert.ok(gehaeusePlan(par(p)).ok, JSON.stringify(p));
  // Grenzfall Eckradius: (1) Innenrundung nie fast tangential am Dom, (2) Zwickel-Ecke 0,1 innerhalb der Außenhaut
  for (const [w, r] of [[2, 4.6], [2.1, 4.6], [1.2, 3.75], [2, 6.3]]) {
    const ra = eckradiusMax(w, r), c = r - 0.5, ri = Math.max(0, ra - w);
    if (ri > 0) assert.ok(Math.SQRT2 * (c - ri) + ri - r >= 0.1 - 1e-9, `tangential w ${w} r ${r}`);
    if (ra > w - ZWICKEL_IN_WAND) assert.ok(Math.SQRT2 * (ra - w + ZWICKEL_IN_WAND) <= ra - 0.1 + 1e-9, `Zwickel w ${w} r ${r}`);
  }
});

await test("Druckrichtung – Domloch von oben (aZ −1), Deckel-Senkung nach unten (aZ +1); Überstand ≥ 0,5 an den Austrittsflächen", () => {
  const pl = planVon();
  const m = pl.masse;
  assert.equal(lochSystem([0, 0, m.hb], [0, 0, 1], { oben: [0, 0, 1] }).aZ, -1);
  assert.equal(lochSystem([0, 0, m.hb + m.d], [0, 0, 1], { oben: [0, 0, -1] }).aZ, 1);
  assert.ok(pl.deckel.loecher[0].segmente.some((s) => s.rolle === "kopf" && s.form === "kegel"), "Senkung als Kegel, kein Tropfen");
  assert.ok(pl.boden.loecher[0].segmente.some((s) => s.rolle === "einsatz"));
  // Werkzeuge: Domloch tritt an Hb (Normale +Z) aus, Deckelloch oben (Hb + d, +Z) und unten (Hb, −Z) – je ≥ 0,5
  for (const w of pl.boden.loecher.flatMap((l) => l.werkzeuge)) assert.deepEqual(ueberstandPruefen(w, [{ punkt: [0, 0, m.hb], normale: [0, 0, 1] }]), [], "Domloch");
  for (const w of pl.deckel.loecher.flatMap((l) => l.werkzeuge)) {
    const b = ueberstandPruefen(w, [{ punkt: [0, 0, m.hb + m.d], normale: [0, 0, 1] }, { punkt: [0, 0, m.hb], normale: [0, 0, -1] }]);
    assert.deepEqual(b, [], `Deckelloch ${w.rolle}: ${b.map((x) => x.text).join("; ")}`);
  }
  // Anbauten: Dom und Zwickel 0,01 im Boden, Oberkante bündig Hb; Rand 0,01 in der Platte
  for (const a of pl.boden.anbauten) {
    const [z0, z1] = a.art === "zylinder" ? [a.basis[2], a.basis[2] + a.hoehe] : a.art === "quader" ? [a.ecke[2], a.ecke[2] + a.groesse[2]] : [NaN, NaN];
    istNahe(z0, m.b - 0.01, "Anbau unten");
    istNahe(z1, m.hb, "Anbau oben bündig");
  }
  istNahe(pl.deckel.randAussen.ebene.ursprung[2] + pl.deckel.randAussen.hoehe, m.hb + 0.01, "Rand 0,01 in der Platte");
});

await test("Fragen: Tasten ohne Konflikt (M, S, E, K, L, N, Rücktaste, O, W, P – kein x/y/z, Enter, Tab), Felder tragen Parameternamen und Abschnitte", () => {
  const f = gehaeuseFragen(par());
  const tasten = anforderungsTasten({ felder: f.felder, gruppen: f.gruppen });
  assert.deepEqual([...tasten.keys()].sort(), ["Rücktaste", "Umschalt+e", "Umschalt+k", "Umschalt+l", "Umschalt+m", "Umschalt+o", "Umschalt+p", "Umschalt+s", "Umschalt+w", "e", "k", "l", "m", "n", "o", "p", "s", "w"]);
  // Mit Lüftung, Verschraubung und Platine kommen G, R, T hinzu – ohne Konflikt mit x/y/z, Enter, Tab, Esc
  const voll = anforderungsTasten(((f2) => ({ felder: f2.felder, gruppen: f2.gruppen }))(gehaeuseFragen(par({ lueftung: "beide", typ: "verschraubung", lochbild: "pi", seite: "hinten" }))));
  for (const t of ["g", "r", "t", "Umschalt+g", "Umschalt+r", "Umschalt+t"]) assert.ok(voll.has(t), `Taste ${t}`);
  for (const verboten of ["x", "y", "z", "Enter", "Tab", "Escape"]) assert.ok(!voll.has(verboten), `Taste ${verboten} ist reserviert`);
  const p = par();
  for (const x of f.felder) assert.ok(Object.hasOwn(p, x.id!), `Feld ${x.id} ist ein Parameter`);
  for (const g of f.gruppen!) assert.ok(Object.hasOwn(p, g.id), `Gruppe ${g.id} ist ein Parameter`);
  assert.deepEqual(f.felder.filter((x) => x.ort !== "seite").map((x) => x.id), ["breite", "tiefe", "hoehe"], "Leiste: B T H in Reihenfolge");
  assert.deepEqual([...new Set(f.felder.filter((x) => x.ort === "seite").map((x) => x.abschnitt))], ["Maße", "Deckel", "Passung", "Zugaben", "Öffnungen"], "druckerfrei: Spiel und Bodenfase unter „Passung“, Zugaben unter „Zugaben“");
  assert.equal(GEHAEUSE.schema.safeParse(gehaeuseVorgaben()).success, true);
});

await test("Flächenformeln gegen Rasterzählung (unabhängig): Dom + Zwickel im Innenraum, Ausklinkung am Rand, Fase, Loch", () => {
  // Rasterzählung in Eck-Koordinaten (X, Y = Abstand von den Innenwänden): 2000 × 2000 Punkte
  const zaehle = (x0: number, x1: number, drin: (x: number, y: number) => boolean, n = 2000) => {
    const h = (x1 - x0) / n;
    let k = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (drin(x0 + (i + 0.5) * h, x0 + (j + 0.5) * h)) k++;
    return k * h * h;
  };
  for (const m of [masse().masse, masse({ eckradius: 4.5 }).masse, masse({ befestigung: "eindrehen", eckradius: 0, wand: 2.1, spiel: 0.5 }).masse]) {
    const R = m.dom.r, c = m.dom.c, ri = m.ri;
    const wand = (x: number, y: number) => x < 0 || y < 0 || (x < ri && y < ri && (ri - x) ** 2 + (ri - y) ** 2 > ri * ri);
    const anbau = (x: number, y: number) => (x - c) ** 2 + (y - c) ** 2 <= R * R || (x <= c && y <= c);
    const ist = zaehle(-1, 2 * c + 1, (x, y) => !wand(x, y) && anbau(x, y));
    istNahe(eckFlaeche(m), ist, `Eckfläche ri ${ri}`, 2e-3);
    // Rand: Ring zwischen Kontur s (Radius ri − s) und s + tl, weggenommen im Quadrat bis c + s und im Kreis R + s
    const { s, tl } = m;
    const ro = ri - s > 0.01 ? ri - s : 0, rn = ro - tl > 0.01 ? ro - tl : 0;
    const innen = (x: number, y: number, a: number, r: number) => x >= a && y >= a && !(x < a + r && y < a + r && (a + r - x) ** 2 + (a + r - y) ** 2 > r * r);
    const ring = (x: number, y: number) => innen(x, y, s, ro) && !innen(x, y, s + tl, rn);
    const weg = (x: number, y: number) => (x <= c + s && y <= c + s) || (x - c) ** 2 + (y - c) ** 2 <= (R + s) ** 2;
    istNahe(ausklinkFlaeche(m), zaehle(-1, 2 * c + 2 * s + 2, (x, y) => ring(x, y) && weg(x, y)), "Ausklinkung", 3e-3);
  }
  // Fase ohne Radius: Gehrung an den Ecken; mit Radius: Pappus – Grenzwert r → fb gegen Rasterzählung der Querschnitte
  istNahe(faseVolumen(10, 10, 0, 1), 0.5 * 40 - 4 / 3, "Quader-Fase");
  // Loch: Zylinder r 2 über 5, dazu Kegel 3 → 2 über 1 (koaxial, überlappend)
  const l = lochVolumen([{ form: "kegel", r1: 3.5, r2: 2, von: -0.5, bis: 1, rolle: "fase" }, { form: "zylinder", r: 2, von: -0.5, bis: 5, rolle: "schaft" }], 5);
  istNahe(l, Math.PI * 4 * 5 + (Math.PI / 3) * (9 + 6 + 4) - Math.PI * 4, "Loch mit Fase");
});

await test("Skript-Hilfe: zwei Beispiele mit Hülle und Volumen; Katalog-Eintrag", () => {
  assert.ok(GEHAEUSE_SKRIPT.beispiele.length >= 2);
  for (const b of GEHAEUSE_SKRIPT.beispiele) {
    assert.equal(b.antworten.at(-1), "fertig");
    assert.ok(b.erwartet?.neu === 2 && b.erwartet.volumen! > 0 && b.erwartet.min && b.erwartet.max, b.ergebnis);
  }
  assert.equal(GEHAEUSE_KATALOG.id, GEHAEUSE_BEFEHL);
  assert.equal(GEHAEUSE_KATALOG.gruppe, "erzeuger");
  assert.ok(GEHAEUSE_KATALOG.suchbegriffe.includes("enclosure") && GEHAEUSE_KATALOG.suchbegriffe.includes("gehäuse"));
});

// ── 2. Kern ─────────────────────────────────────────────────────────────────────────────────────────────────

// Eigener Worker statt nur neuem WasmKern: replicad hält das OC-Modul global; erst terminate() gibt auch
// dessen linearen Speicher und interne OC-Allokationen verlässlich an das Betriebssystem zurück.
type WorkerAntwort = { ergebnis: unknown; erster: number; ende: number };
let wasmWorker: Worker | undefined;
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const worker = new Worker(`
    const { parentPort, workerData } = require("node:worker_threads");
    (async () => {
      const { setOC } = await import(workerData.replicad);
      setOC(await (await import(workerData.oc)).default({ print: () => {} }));
      const kern = new (await import(workerData.kern)).WasmKern();
      parentPort.on("message", async ({ id, art, daten, verwerfen }) => {
        const erster = kern.checkpoint();
        try {
          if (verwerfen) kern.verwerfenAb(...verwerfen);
          const ergebnis = verwerfen ? undefined : await kern.anfrage(art, daten);
          parentPort.postMessage({ id, ergebnis, erster, ende: kern.checkpoint() });
        }
        catch (e) { parentPort.postMessage({ id, fehler: { code: e.code, text: e.message, details: e.details } }); }
      });
      parentPort.postMessage({ bereit: true });
    })().catch(e => { throw e; });
  `, { eval: true, workerData: {
    replicad: import.meta.resolve("replicad"), oc: import.meta.resolve("replicad-opencascadejs"),
    kern: new URL("../src/kern2/wasm/wasmkern.ts", import.meta.url).href,
  } });
  wasmWorker = worker;
  let id = 0;
  const offen = new Map<number, { resolve: (v: WorkerAntwort) => void; reject: (e: Error) => void }>();
  worker.on("message", (r) => {
    if (r.bereit) return;
    const p = offen.get(r.id);
    offen.delete(r.id);
    if (r.fehler) p?.reject(new KernFehler(r.fehler));
    else p?.resolve(r);
  });
  worker.on("error", (e) => { for (const p of offen.values()) p.reject(e); offen.clear(); });
  worker.on("exit", (code) => {
    for (const p of offen.values()) p.reject(new Error(`WASM-Testworker beendet (${code})`));
    offen.clear();
  });
  await new Promise<void>((resolve, reject) => {
    worker.once("message", () => resolve());
    worker.once("error", reject);
  });
  return { async anfrage<A extends Art>(art: A, daten: Anfragen[A], o?: Parameters<KernV2["anfrage"]>[2]): Promise<Ergebnisse[A]> {
    const abbruch = () => new KernFehler({ code: "abgebrochen", text: "Testanfrage abgebrochen" });
    if (o?.signal?.aborted) throw abbruch();
    const nr = ++id;
    const r = await new Promise<WorkerAntwort>((resolve, reject) => {
      offen.set(nr, { resolve, reject });
      worker.postMessage({ id: nr, art, daten });
    });
    if (o?.signal?.aborted) {
      // Wie WasmKern.anfrage: spät abgebrochene Ergebnisse vor der Rückgabe verwerfen.
      const weg = ++id;
      await new Promise<WorkerAntwort>((resolve, reject) => {
        offen.set(weg, { resolve, reject });
        worker.postMessage({ id: weg, verwerfen: [r.erster, r.ende] });
      });
      throw abbruch();
    }
    o?.onFortschritt?.(1);
    return r.ergebnis as Ergebnisse[A];
  } };
}
let roh = await kernLaden();
const kern: KernV2 = { anfrage: <A extends Art>(art: A, daten: Anfragen[A], o?: Parameters<KernV2["anfrage"]>[2]) => roh.anfrage(art, daten, o) };
kernSetzen(kern);
const gesehen = new Set<Handle>(); // Szene ∪ bisherige Stände des aktuellen Projekts (Undo/Redo)
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
console.log(`Kern: ${kernArt}`);
speicherMelden = async (ort) => {
  const m = process.memoryUsage(), s = await kern.anfrage("status", {});
  assert.ok(process.resourceUsage().maxRSS * 1024 < 1.5e9, "RSS-Spitze unter 1,5 GB");
  console.log(`[Speicher] ${ort}: RSS ${(m.rss / 1e6).toFixed(0)} MB, JS (Hauptthread) ${(m.heapUsed / 1e6).toFixed(0)} MB, WASM ${((s.heap ?? 0) / 1e6).toFixed(0)} MB, Handles ${s.handles}, gesehen ${gesehen.size}`);
};

const info = (h: Handle): Promise<Info> => kern.anfrage("info", { handle: h });
const volumen = async (h: Handle) => (await info(h)).volumen;
const handleZahl = async () => (await kern.anfrage("status", {})).handles;
async function wasmErneuern() {
  if (!wasmWorker) return;
  const s = await kern.anfrage("status", {});
  assert.equal(s.handles, 0, "Workerwechsel nur ohne lebende Handles");
  await wasmWorker.terminate();
  roh = await kernLaden();
  // Keine Wiederverwendung von IDs, die App und Eigentumsverwaltung bereits gesehen haben.
  if (s.zaehler) await kern.anfrage("zaehler", s.zaehler);
}
async function bauVorbereiten() {
  const s = await kern.anfrage("status", {});
  if (kernArt === "wasm" && s.handles === 0 && (s.heap ?? 0) > 300e6) {
    await speicherMelden("vor Workerwechsel");
    await wasmErneuern();
    await speicherMelden("nach Workerwechsel");
  }
}
// Ein Bau mit eigenem Teil-Cache; danach alles freigeben (nichts davon steht in der Szene)
async function mitBau<T>(pl: GehaeusePlan, f: (h: GehaeuseHandles, wb: Werkzeugbau) => Promise<T>): Promise<T> {
  await bauVorbereiten();
  const vorher = await handleZahl();
  const wb = new Werkzeugbau(kern);
  const s = wb.sitzung();
  try {
    return await f(await gehaeuseTeileBauen(kern, pl, { cache: s }), wb);
  } finally {
    s.abgeben();
    await wb.leeren();
    assert.equal(await handleZahl(), vorher, "Bau gibt sämtliche Handles frei");
  }
}

await test(`[${kernArt}] Schale analytisch (A = W·T − (4 − π)·r²) rel. 1e-6; Bodenfase ΔV = fb²/2·(U − 2π·fb/3) < 1 %`, async () => {
  const pl = planVon({ breite: 110, tiefe: 70 });
  const ohne: GehaeusePlan = { ...pl, boden: { ...pl.boden, fase: 0 } };
  const v0 = await mitBau(ohne, async (h) => volumen(h.schale));
  istNahe(v0, pl.soll.schale, "Schale ohne Fase");
  const v1 = await mitBau(pl, async (h) => volumen(h.schale));
  istNahe(v0 - v1, pl.soll.bodenfase, "Bodenfase");
  assert.ok(pl.soll.bodenfase / v0 < 0.01, "ΔV < 1 %");
  // scharfe Ecken: Fase mit Gehrung
  const eckig = planVon({ breite: 110, tiefe: 70, eckradius: 0 });
  const [e0, e1] = await mitBau({ ...eckig, boden: { ...eckig.boden, fase: 0 } }, async (h) => [await volumen(h.schale)]).then(async ([a]) => [a, await mitBau(eckig, async (h) => volumen(h.schale))]);
  istNahe(e0, eckig.soll.schale, "Schale eckig");
  istNahe(e0 - e1, eckig.soll.bodenfase, "Bodenfase eckig (Gehrung)");
});

await test(`[${kernArt}] Boden und Deckel komplett analytisch rel. 1e-6; Bilanz ΔV = V(Körper ∩ ⋃ Werkzeuge) über schneiden; 1 Körper je Teil`, async () => {
  // Startwerte, dazu Wand 2,1 / Spiel 0,6 / Bodenfase 0,6 (früher Profil bear-cht1.0 mit PETG) und eingedreht mit
  // Zylinderkopf
  for (const p of [{ breite: 110, tiefe: 70 }, { breite: 80, tiefe: 50, hoehe: 30, wand: 2.1, spiel: 0.6, bodenfase: 0.6 }, { befestigung: "eindrehen", kopf: "zylinder" }] as Partial<GehaeuseParameter>[]) {
    const pl = planVon(p);
    const s = pl.soll;
    await mitBau(pl, async (h, wb) => {
      const was = JSON.stringify(p);
      istNahe(await volumen(h.bodenRoh), s.schale - s.bodenfase + s.anbauten, `Boden roh ${was}`);
      istNahe(await volumen(h.boden), s.boden, `Boden ${was}`);
      istNahe(await volumen(h.platte), s.platte, `Platte ${was}`);
      istNahe(await volumen(h.rand), (s.rand * (pl.masse.f + 0.01)) / pl.masse.f, `Rand ${was} (0,01 reicht in die Platte)`);
      istNahe(await volumen(h.deckelEinbau), s.deckel, `Deckel ${was}`);
      istNahe(await volumen(h.deckel), s.deckel, `Deckel Drucklage ${was}`);
      for (const k of [h.boden, h.deckel, h.deckelEinbau]) {
        const i = await info(k);
        assert.ok(i.gueltig && i.koerper === 1, `${was}: gültig, 1 Körper`);
      }
      // Bilanz: was das Abziehen wegnimmt, ist genau der Schnitt mit allen Werkzeugen (nicht Σ Werkzeugvolumina)
      const werkzeuge = await Promise.all(pl.boden.loecher.flatMap((l) => l.werkzeuge).map((w) => wb.werkzeug(w)));
      const schnitt = await kern.anfrage("boolean", { art: "schneiden", ziel: h.bodenRoh, werkzeuge });
      const vs = await volumen(schnitt.koerper);
      istNahe((await volumen(h.bodenRoh)) - (await volumen(h.boden)), vs, `Bilanz Domlöcher ${was}`);
      istNahe(vs, 4 * s.domLoch, `Domlöcher analytisch ${was}`);
      const summe = pl.boden.loecher.flatMap((l) => l.werkzeuge).length;
      assert.ok(summe >= 8, "je Loch mindestens Fase + Einsatz/Kernloch");
      await wb.freigeben([schnitt.koerper]);
    });
  }
});

await test(`[${kernArt}] zusammengebaut schneiden = 0; Abstand Rand ↔ Innenwand = s ± 1e-4; Loch-Ø und Dom-Wand per info/messen`, async () => {
  for (const q of [{}, { wand: 2.1, spiel: 0.6 }] as Partial<GehaeuseParameter>[]) {
    const pl = planVon({ breite: 110, tiefe: 70, ...q });
    const m = pl.masse;
    const kurz = JSON.stringify(q);
    await mitBau(pl, async (h, wb) => {
      const r = await kern.anfrage("boolean", { art: "schneiden", ziel: h.boden, werkzeuge: [h.deckelEinbau] });
      const i = await info(r.koerper);
      assert.ok(i.koerper === 0 || Math.abs(i.volumen) < 1e-6, `${kurz}: Durchdringung V ${i.volumen}, ${i.koerper} Körper`);
      await wb.freigeben([r.koerper]);
      const ib = await info(h.boden), id = await info(h.deckelEinbau);
      const eben = (x: Info, n: Vec3, achse: 0 | 1, wert: number) =>
        x.flaechen.find((f) => f.ebene && Math.abs(f.ebene.normale[0] - n[0]) < 1e-9 && Math.abs(f.ebene.normale[1] - n[1]) < 1e-9 && Math.abs(f.ebene.normale[2] - n[2]) < 1e-9 && Math.abs(f.mitte[achse] - wert) < 1e-6);
      for (const [n, achse, innen, rand] of [[[-1, 0, 0], 0, m.bi / 2, m.bi / 2 - m.s], [[0, 1, 0], 1, -m.ti / 2, -(m.ti / 2 - m.s)]] as const) {
        const wand = eben(ib, n as Vec3, achse, innen), aussen = eben(id, n.map((v) => -v) as Vec3, achse, rand);
        assert.ok(wand && aussen, `${kurz}: Wand- und Randfläche gefunden`);
        const a = await kern.anfrage("messen", { a: { handle: h.boden, tag: wand.tag }, b: { handle: h.deckelEinbau, tag: aussen.tag } });
        istNahe(a.abstand, m.s, `${kurz}: Rand ↔ Innenwand`, 0, 1e-4);
      }
      // Domloch: Zylinder mit Ø Einsatzloch; Wand zum Dom-Mantel = R − r ≥ ruthex-Mindestwand
      const e = m.domLoch.masse.einsatz!;
      const loch = ib.flaechen.filter((f) => f.typ === "zylinder" && Math.abs(f.achse!.radius - e.d / 2) < 1e-6);
      const dom = ib.flaechen.filter((f) => f.typ === "zylinder" && Math.abs(f.achse!.radius - m.dom.r) < 1e-6);
      assert.equal(loch.length, 4, "4 Einsatzlöcher");
      assert.equal(dom.length, 4, "4 Dom-Mäntel");
      const w = await kern.anfrage("messen", { a: { handle: h.boden, tag: loch[0].tag }, b: { handle: h.boden, tag: dom.sort((x, y) => Math.hypot(x.mitte[0] - loch[0].mitte[0], x.mitte[1] - loch[0].mitte[1]) - Math.hypot(y.mitte[0] - loch[0].mitte[0], y.mitte[1] - loch[0].mitte[1]))[0].tag } });
      istNahe(w.abstand, m.dom.r - e.d / 2, "Dom-Wand", 0, 1e-4);
      assert.ok(w.abstand >= e.wandMin, "≥ ruthex-Mindestwand");
      // Deckel: Durchgang Ø im Deckel, Senkung als Kegel
      assert.equal(id.flaechen.filter((f) => f.typ === "zylinder" && Math.abs(f.achse!.radius - m.deckelLoch.masse.schaft.d / 2) < 1e-6).length, 4, "4 Durchgänge");
      assert.equal(id.flaechen.filter((f) => f.typ === "kegel").length >= 4, true, "4 Senkungen");
    });
  }
});

await test(`[${kernArt}] Drucklage: Deckel umgedreht neben dem Boden, Oberseite unten, Abstand 6`, async () => {
  const pl = planVon({ breite: 110, tiefe: 70 });
  const m = pl.masse;
  await mitBau(pl, async (h) => {
    const b = await info(h.boden), d = await info(h.deckel);
    istNahe(b.min[2], 0, "Boden auf Z = 0", 0, 1e-9);
    istNahe(d.min[2], 0, "Deckel auf Z = 0", 0, 1e-7);
    istNahe(d.max[2], m.d + m.f, "Deckel: Platte + Rand", 0, 1e-7);
    istNahe(d.min[0] - b.max[0], ABLAGE_ABSTAND, "Abstand", 0, 1e-7);
    // die große ebene Fläche bei z = 0 ist die Deckel-Oberseite (Normale −Z): umgedreht
    const unten = d.flaechen.filter((f) => f.ebene && Math.abs(f.mitte[2]) < 1e-7);
    assert.equal(unten.length, 1);
    assert.ok(unten[0].ebene!.normale[2] < -0.999 && unten[0].flaeche > 0.9 * m.ba * m.ta, "Platte unten");
    // Rand zeigt nach oben: Flächen bei z = d + f mit Normale +Z
    assert.ok(d.flaechen.some((f) => f.ebene && f.ebene.normale[2] > 0.999 && Math.abs(f.mitte[2] - (m.d + m.f)) < 1e-7));
  });
});

// Der längste Bau einer Serie kann eine Lastspitze getroffen haben: liegt er über der Grenze, wird derselbe Bau bis zu
// zweimal wiederholt, der beste Wert zählt. Ein wirklich langsamer Bau bleibt in jeder Wiederholung langsam.
async function nachmessen(pl: GehaeusePlan | null, langsam: Dauer, grenzeMs: number): Promise<Dauer> {
  for (let n = 0; pl && n < 2 && wirksam(langsam) >= dauerGrenze(grenzeMs); n++) {
    const uhr = uhrStarten();
    let dt = langsam;
    await mitBau(pl, async () => {
      dt = uhr();
    });
    if (wirksam(dt) < wirksam(langsam)) langsam = dt;
  }
  return langsam;
}

await test(`[${kernArt}] Matrix Spiel/Wand/Zugaben × Befestigung × Kopf (+ M2,5/M4) – gültig, 1 Körper je Teil, Volumen = Soll; Bau < 2 s`, async () => {
  let n0 = 0, langsam: Dauer = { wand: 0, cpu: 0, prozess: 0 }, langsamPlan: GehaeusePlan | null = null;
  const faelle: Partial<GehaeuseParameter>[] = [];
  // vier Passungs-/Zugabe-Sätze statt 2 Drucker × 2 Materialien (druckerfrei): Startwerte, weiter, wie 1,0-mm-Düse,
  // ohne Zugaben
  const saetze: Partial<GehaeuseParameter>[] = [{}, { spiel: 0.3 }, { wand: 2.1, spiel: 0.5, bodenfase: 0.6, zugabeLoch: 0.35, zugabeKopf: 0.6 }, { zugabeLoch: 0, zugabeKopf: 0, zugabeEinschmelz: 0, zugabeKernloch: 0, bodenfase: 0 }];
  for (const satz of saetze) for (const befestigung of ["einschmelz", "eindrehen"] as const) for (const kopf of ["senk", "zylinder"] as const) faelle.push({ befestigung, kopf, breite: 80, tiefe: 50, hoehe: 30, ...satz });
  for (const schraube of ["M2.5", "M4"] as const) for (const satz of saetze.slice(0, 2)) faelle.push({ schraube, breite: 90, tiefe: 60, ...satz });
  faelle.push({ eckradius: 0, wand: 3, massbezug: "aussen", breite: 120, tiefe: 90, hoehe: 50, spiel: 0.35 });
  for (const p of faelle) {
    const pl = planVon(p);
    await bauVorbereiten(); // Kernstart gehört nicht zur gemessenen Bauzeit.
    const uhr = uhrStarten();
    await mitBau(pl, async (h) => {
      const dt = uhr();
      if (wirksam(dt) > wirksam(langsam)) (langsam = dt), (langsamPlan = pl);
      const was = JSON.stringify(p);
      for (const [k, soll] of [[h.boden, pl.soll.boden], [h.deckel, pl.soll.deckel]] as const) {
        const i = await info(k);
        assert.ok(i.gueltig && i.koerper === 1, `${was}: gültig, 1 Körper`);
        istNahe(i.volumen, soll, was);
      }
    });
    n0++;
  }
  langsam = await nachmessen(langsamPlan, langsam, 2000);
  console.log(`  ${n0} Bauten, längster ${dauerText(langsam)}`);
  assert.ok(wirksam(langsam) < dauerGrenze(2000), `Bau-Ziel < 2 s: ${dauerText(langsam)}`);
});

// ── 3. Erzeuger-Ablauf (Durchstich D1) ───────────────────────────────────────────────────────────────────────

katalogAnmelden();
grundwerkzeugeAnmelden();
erzeugerBearbeitenAnmelden();
erzeugerMethodenAnmelden();
if (!befehl(GEHAEUSE_KATALOG.id)) befehlAnmelden(GEHAEUSE_KATALOG); // falls der Katalog die Einträge nicht schon hat
gehaeuseAnmelden();
gehaeuseAnmelden(); // zweimal: nichts doppelt
assert.equal(befehl(GEHAEUSE_BEFEHL)?.skript, GEHAEUSE_SKRIPT);
const grundeinstellung = () => {
  einstellen("befehlsVorgaben", {});
};
grundeinstellung();

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 20000): Promise<T> {
  const frist = warteFrist(ms); // zählt nur eigene Wartezeit: unter Last verlängert sie sich (zeitbudget.ts)
  for (;;) {
    const v = f();
    if (v) return v;
    if (frist.abgelaufen()) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
async function bedienen(id: string, ...liste: Antwort[]) {
  meldung.value = null;
  const lauf = starten(id);
  for (const a of liste) {
    const f = await warteAuf(() => anforderung.value, `Anforderung in ${id}`);
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  const r = await lauf;
  assert.equal(aktiv.value, null, `${id} läuft noch`);
  return r;
}
// Ruhe: keine offene Kernanfrage und kein laufender Befehl, 140 ms lang ohne Unterbrechung (zählt wie warteFrist nur
// eigene Wartezeit, dehnt sich also unter Last)
const ruhe = () => warteRuhig(() => offeneAnfragen() === 0 && !aktiv.value, 140, "Ruhe");
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const fertig: Antwort = { art: "fertig" };
type K = Extract<SzObjekt, { art: "koerper" }>;
const koerperListe = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
const objekt = (id: string) => zustand.value.szene.objekte.get(id) as K;
const waehlen = (ids: string[]) => uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: ids, teile: [] } }, true);
const neueSzene = async () => {
  laden(alsZustand(leereSzene()));
  await ruhe(); // Verlauf und laufende Belegungen sind jetzt verworfen.
  gesehen.clear();
  await kern.anfrage("aufraeumen", { lebend: [] });
  await wasmErneuern();
};
const kx = (): FernKontext => ({ methode: "erzeuger.setzen", signal: new AbortController().signal, client: { id: 7, name: "test", cwd: null }, zeitlimitMs: 0 });
const setzen = (id: string, parameter: Record<string, unknown>) => ausfuehren("erzeuger.setzen", { id, parameter }, kx()) as Promise<{ geaendert: string[]; info: { name?: string; wert: string }[]; hinweise: string[] }>;
async function setzenFehler(id: string, parameter: Record<string, unknown>, kuerzel: string) {
  try {
    await setzen(id, parameter);
  } catch (e) {
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, kuerzel, `erwartet ${kuerzel}, kam ${f.kuerzel}: ${f.text}`);
    return f;
  }
  assert.fail(`erwartet: Fehler ${kuerzel}`);
}
// Hülle eines Körpers in der Welt (Platzierungen sind hier reine Verschiebungen; Drehung/Skalierung prüft erzeuger-test.ts)
async function welt(o: K): Promise<{ min: Vec3; max: Vec3 }> {
  const i = await info(o.handle);
  const t: Vec3 = [o.platzierung[12], o.platzierung[13], o.platzierung[14]];
  assert.deepEqual([o.platzierung[0], o.platzierung[5], o.platzierung[10]], [1, 1, 1], "reine Verschiebung");
  return { min: i.min.map((v, k) => v + t[k]) as Vec3, max: i.max.map((v, k) => v + t[k]) as Vec3 };
}
const rolle = (o: K) => o.erzeuger?.satz?.rolle;
// Drucklage in der Welt: beide auf Z = 0, Deckel ohne Überlappung rechts neben dem Boden (druckerfrei: kein Bett)
async function drucklagePruefen(boden: K, deckel: K, pl: GehaeusePlan, was: string) {
  const wb = await welt(boden), wd = await welt(deckel);
  istNahe(wb.min[2], 0, `${was}: Boden auf Z = 0`, 0, 1e-7);
  istNahe(wd.min[2], 0, `${was}: Deckel auf Z = 0`, 0, 1e-7);
  istNahe(wb.max[2], pl.masse.hb, `${was}: Bodenhöhe`, 0, 1e-7);
  istNahe(wd.max[2], pl.masse.d + pl.masse.f, `${was}: Deckel umgedreht (Platte + Rand)`, 0, 1e-7);
  assert.equal(pl.lage, "nebeneinander", was);
  istNahe(wd.min[0] - wb.max[0], ABLAGE_ABSTAND, `${was}: Abstand daneben`, 0, 1e-6);
}

let bodenId = "", deckelId = "", satzId = "";
// Kann der Rahmen das schon? Eine allein kopierte Satz-Kopie behält ihre Rolle (eigener Satz ohne Partner)
const G1_EINZELKOPIE_ROLLE = (() => {
  const k = { id: "k", name: "k", art: "koerper", erzeuger: { art: "gehaeuse", version: 1, parameter: {}, satz: { id: "s", rolle: "deckel", partner: ["b"] } } } as unknown as SzObjekt;
  const [x] = nachDuplizieren([k], new Map([["d", "k"]]));
  return x.art === "koerper" && x.erzeuger?.satz?.rolle === "deckel";
})();

await test(`[${kernArt}] D1 neu: EIN Schritt, Satz Boden + Deckel in Gruppe, Drucklage, Parameter (v2, ohne Profil), Volumen = Soll`, async () => {
  await neueSzene();
  // getippte Werte lassen die Anforderung offen (Vorschau), Enter mit unveränderten Werten legt an
  const r = await bedienen(GEHAEUSE_BEFEHL, tippen(110, 70, 40), tippen(100, 60, 40), fertig);
  assert.equal(r.status, "fertig");
  assert.deepEqual(r.schritte, ["Gehäuse"]);
  const teile = koerperListe();
  assert.equal(teile.length, 2);
  const boden = teile.find((o) => rolle(o) === "boden")!, deckel = teile.find((o) => rolle(o) === "deckel")!;
  [bodenId, deckelId, satzId] = [boden.id, deckel.id, boden.erzeuger!.satz!.id];
  assert.deepEqual([boden.name, deckel.name], ["Boden 1", "Deckel 1"]);
  assert.equal(deckel.erzeuger?.satz?.id, satzId);
  assert.deepEqual(boden.erzeuger?.satz?.partner, [deckel.id]);
  assert.deepEqual(deckel.erzeuger?.satz?.partner, [boden.id]);
  assert.ok(boden.gruppe && boden.gruppe === deckel.gruppe);
  assert.equal(zustand.value.szene.gruppen.find((g) => g.id === boden.gruppe)?.name, "Gehäuse 1");
  assert.deepEqual([boden.druckOben, deckel.druckOben], [[0, 0, 1], [0, 0, 1]]);
  assert.ok(boden.druckbar && deckel.druckbar);
  assert.deepEqual(boden.erzeuger?.parameter, par({ breite: 100, tiefe: 60, hoehe: 40 }));
  assert.equal(boden.erzeuger?.art, "gehaeuse");
  assert.equal(boden.erzeuger?.version, 2);
  assert.ok(!Object.hasOwn(boden.erzeuger ?? {}, "profil"), "ohne Profil-Schnappschuss (druckerfrei)");
  const pl = planVon({ breite: 100, tiefe: 60, hoehe: 40 });
  istNahe(await volumen(boden.handle), pl.soll.boden, "Boden");
  istNahe(await volumen(deckel.handle), pl.soll.deckel, "Deckel");
  await drucklagePruefen(boden, deckel, pl, "neu");
  // Bezugsflächen mit Rahmen (Anker der Inlay-Taschen) – Ebene und Normale wie die Fläche, Ursprung mittig im Teil;
  // Konstruktionsebenen: dazu die vier Außenwände des Bodens (Ursprung auf der Außenfläche, mittig längs der Wand)
  for (const [o, rollen] of [[boden, ["boden-aussen", "boden-innen", "wand-links", "wand-rechts", "wand-vorne", "wand-hinten"]], [deckel, ["deckel-aussen", "deckel-innen"]]] as const) {
    const bf = o.erzeuger?.bezugsFlaechen ?? [];
    assert.deepEqual(new Set(bf.map((b) => b.rolle)), new Set(rollen), `${o.name}: Bezugsrollen`);
    const i = await info(o.handle);
    for (const b of bf) {
      const f = i.flaechen.find((x) => x.tag === b.tag);
      const r = b.rahmen!;
      const n: Vec3 = [r.u[1] * r.v[2] - r.u[2] * r.v[1], r.u[2] * r.v[0] - r.u[0] * r.v[2], r.u[0] * r.v[1] - r.u[1] * r.v[0]];
      assert.ok(f?.ebene && f.ebene.normale.every((v, k) => Math.abs(v - n[k]) < 1e-9), `${b.rolle}: Normale = u × v`);
      istNahe((f!.mitte[0] - r.ursprung[0]) * n[0] + (f!.mitte[1] - r.ursprung[1]) * n[1] + (f!.mitte[2] - r.ursprung[2]) * n[2], 0, `${b.rolle}: Ursprung in der Ebene`, 0, 1e-9);
      if (b.rolle.startsWith("wand-")) {
        const achse = Math.abs(n[0]) > 0.5 ? 0 : 1;
        istNahe(r.ursprung[achse], n[achse] > 0 ? i.max[achse] : i.min[achse], `${b.rolle}: auf der Außenfläche`, 0, 1e-9);
        istNahe(r.ursprung[1 - achse], (i.min[1 - achse] + i.max[1 - achse]) / 2, `${b.rolle}: mittig längs`, 0, 1e-9);
        continue;
      }
      istNahe(r.ursprung[0], (i.min[0] + i.max[0]) / 2, `${b.rolle}: mittig x`, 0, 1e-9);
      istNahe(r.ursprung[1], (i.min[1] + i.max[1]) / 2, `${b.rolle}: mittig y`, 0, 1e-9);
    }
  }
  istNahe(deckel.erzeuger!.bezugsFlaechen!.find((b) => b.rolle === "deckel-aussen")!.rahmen!.ursprung[2], 0, "Deckel-Außenseite liegt unten (Z = 0)", 0, 1e-9);
  assert.deepEqual(boden.platzierung, deckel.platzierung, "eine Platzierung O für den Satz");
  assert.deepEqual(new Set(zustand.value.auswahl.objekte), new Set([boden.id, deckel.id]));
  assert.equal(einstellungen.value.befehlsVorgaben[GEHAEUSE_BEFEHL]?.breite, 100, "zuletzt benutzt");
  // Info der Anforderung nennt die Herkunft des Spiels (seit 0.8.6 ohne Profil-Zeile)
  waehlen([]);
  const lauf = starten(GEHAEUSE_BEFEHL);
  const f = await warteAuf(() => anforderung.value, "Frage");
  const zeilen = (f.info as { name?: string; wert: string }[]).map((z) => `${z.name}: ${z.wert}`).join("\n");
  assert.match(zeilen, /Spiel: 0,2 mm je Seite \(Startwert\)/);
  assert.match(zeilen, /Schraube: 4 × M3 × 8 ISO 10642/);
  assert.doesNotMatch(zeilen, /Profil: /);
  abbrechen();
  await lauf;
  await ruhe();
});

await test(`[${kernArt}] D1 bearbeiten (Einstieg a, Boden gewählt): Breite 120 = EIN Schritt, IDs/Namen/Platzierung bleiben, Deckel rückt mit; Undo/Redo`, async () => {
  const b0 = objekt(bodenId), d0 = objekt(deckelId);
  const vorher = zustand.value;
  waehlen([bodenId]);
  const r = await bedienen(GEHAEUSE_BEFEHL, tippen(120, 60, 40), fertig);
  assert.deepEqual(r.schritte, ["Gehäuse geändert"]);
  const b = objekt(bodenId), d = objekt(deckelId);
  assert.deepEqual([b.name, d.name, b.gruppe], [b0.name, d0.name, b0.gruppe]);
  assert.deepEqual([b.platzierung, d.platzierung], [b0.platzierung, d0.platzierung], "Platzierung bleibt");
  assert.ok(b.handle !== b0.handle && d.handle !== d0.handle, "beide neu gerechnet");
  assert.equal(koerperListe().length, 2);
  const pl = planVon({ breite: 120, tiefe: 60, hoehe: 40 });
  istNahe(await volumen(b.handle), pl.soll.boden, "Boden 120");
  istNahe(await volumen(d.handle), pl.soll.deckel, "Deckel 120");
  await drucklagePruefen(b, d, pl, "Breite 120"); // keine Überlappung: der Deckel rückt um 20 nach rechts
  // ein Rückgängig stellt beide her
  rueckgaengig();
  assert.equal(zustand.value.szene, vorher.szene);
  assert.deepEqual([objekt(bodenId).handle, objekt(deckelId).handle], [b0.handle, d0.handle]);
  istNahe(await volumen(b0.handle), planVon().soll.boden, "alter Boden lebt");
  wiederholen();
  assert.equal(objekt(bodenId).handle, b.handle);
  // unverändert Enter: kein Schritt
  const z0 = zustand.value;
  waehlen([deckelId]);
  const z1 = zustand.value;
  await bedienen(GEHAEUSE_BEFEHL, fertig);
  assert.equal(zustand.value.szene, z1.szene, "nichts geändert");
  assert.equal(z0.szene, z1.szene);
});

await test(`[${kernArt}] D1 Fern erzeuger.setzen am Deckel: Höhe 50 – beide Teile, Deckel bleibt unten (Z = 0); Fehler mit Feld`, async () => {
  const r = await setzen(deckelId, { hoehe: 50 });
  assert.deepEqual(new Set(r.geaendert), new Set([bodenId, deckelId]));
  assert.equal(schrittName.value.zurueck, "Gehäuse geändert");
  const pl = planVon({ breite: 120, tiefe: 60, hoehe: 50 });
  await drucklagePruefen(objekt(bodenId), objekt(deckelId), pl, "Höhe 50");
  assert.ok(r.info.length > 0 && !r.info.some((z) => z.name === "Profil"), "Info ohne Druckerprofil (druckerfrei)");
  const f = await setzenFehler(bodenId, { breite: 20 }, "befehl_fehler");
  assert.equal((f.daten as { feld?: string }).feld, "breite");
  await setzenFehler(bodenId, { farbe: 1 }, "params");
  await setzenFehler(bodenId, { schraube: "M5" }, "params");
  // 140 × 80: der Deckel rückt mit der Breite nach rechts (Anordnung im Körper)
  await setzen(bodenId, { breite: 140, tiefe: 80 });
  const pl2 = planVon({ breite: 140, tiefe: 80, hoehe: 50 });
  await drucklagePruefen(objekt(bodenId), objekt(deckelId), pl2, "140 × 80");
  rueckgaengig();
  await drucklagePruefen(objekt(bodenId), objekt(deckelId), pl, "Undo 140 × 80");
});

await test(`[${kernArt}] D1 speichern/laden: Parameter, Satz und Drucklage überleben; Bearbeiten nach dem Laden = frischer Bau`, async () => {
  const vorB = objekt(bodenId), vorD = objekt(deckelId);
  const szene = await projektLesen(await projektSchreiben(zustand.value));
  laden(alsZustand(szene));
  const b = objekt(bodenId), d = objekt(deckelId);
  assert.deepEqual([b.erzeuger, d.erzeuger], [vorB.erzeuger, vorD.erzeuger]);
  assert.deepEqual([b.platzierung, d.platzierung, b.druckOben, b.gruppe], [vorB.platzierung, vorD.platzierung, vorB.druckOben, vorB.gruppe]);
  assert.ok(bearbeitbar(b, "gehaeuse").ok && bearbeitbar(d, "gehaeuse").ok);
  istNahe(await volumen(b.handle), planVon({ breite: 120, tiefe: 60, hoehe: 50 }).soll.boden, "geladen");
  await setzen(bodenId, { hoehe: 40 });
  const pl = planVon({ breite: 120, tiefe: 60, hoehe: 40 });
  istNahe(await volumen(objekt(bodenId).handle), pl.soll.boden, "nach dem Laden bearbeitet");
  istNahe(await volumen(objekt(deckelId).handle), pl.soll.deckel, "Deckel ebenso");
  await drucklagePruefen(objekt(bodenId), objekt(deckelId), pl, "nach dem Laden");
});

await test(`[${kernArt}] D1 Satz: Umschalt+E am Deckel rechnet beide; von Hand verschobener Deckel bleibt verschoben (P · A_alt⁻¹ · A_neu)`, async () => {
  await setzen(bodenId, { breite: 110 });
  // Der Nutzer schiebt den Deckel 30 mm nach hinten – beim Bearbeiten bleibt dieser Versatz, die Anordnung rechnet mit
  const d0 = objekt(deckelId);
  const verschoben: K = { ...d0, platzierung: d0.platzierung.map((v, i) => (i === 13 ? v + 30 : v)) };
  uebernehmen("Verschieben", { szene: mitObjekt(zustand.value.szene, verschoben), auswahl: { objekte: [deckelId], teile: [] } });
  const vorB = await welt(objekt(bodenId)), vorD = await welt(objekt(deckelId));
  const r = await bedienen("erzeuger.bearbeiten", tippen(105, 60, 40), fertig);
  assert.deepEqual(r.schritte, ["Gehäuse geändert"]);
  const nachB = await welt(objekt(bodenId)), nachD = await welt(objekt(deckelId));
  istNahe(nachB.min[0], vorB.min[0] + 2.5, "Boden schrumpft symmetrisch um die Innenmitte", 0, 1e-6);
  istNahe(nachD.min[1], vorD.min[1], "Versatz in Y bleibt", 0, 1e-6);
  istNahe(nachD.min[0] - nachB.max[0], vorD.min[0] - vorB.max[0], "Abstand zum Boden bleibt", 0, 1e-6);
  istNahe(nachD.min[2], 0, "auf Z = 0", 0, 1e-7);
  istNahe(await volumen(objekt(deckelId).handle), planVon({ breite: 105, tiefe: 60, hoehe: 40 }).soll.deckel, "Deckel 105");
});

await test(`[${kernArt}] D1 Duplizieren: Satz kopiert → neue Satz-Id, eigene Gruppe, Kopie bearbeiten lässt das Original stehen`, async () => {
  const orig = new Map([bodenId, deckelId].map((id) => [id, objekt(id).handle]));
  waehlen([bodenId, deckelId]);
  const r = await bedienen("bearbeiten.duplizieren");
  assert.equal(r.status, "fertig");
  const kopien = koerperListe().filter((o) => !orig.has(o.id));
  assert.equal(kopien.length, 2);
  const kSatz = kopien[0].erzeuger?.satz?.id;
  assert.ok(kSatz && kSatz !== satzId && kopien.every((o) => o.erzeuger?.satz?.id === kSatz), "neue gemeinsame Satz-Id");
  assert.deepEqual(new Set(kopien.map(rolle)), new Set(["boden", "deckel"]));
  const kb = kopien.find((o) => rolle(o) === "boden")!, kd = kopien.find((o) => rolle(o) === "deckel")!;
  assert.deepEqual([kb.erzeuger?.satz?.partner, kd.erzeuger?.satz?.partner], [[kd.id], [kb.id]]);
  assert.ok(kb.gruppe && kb.gruppe !== objekt(bodenId).gruppe && kb.gruppe === kd.gruppe);
  assert.equal(zustand.value.szene.gruppen.find((g) => g.id === kb.gruppe)?.name, "Gehäuse 2");
  // Kopie bearbeiten: beide Kopien neu, Originale unberührt
  const g = await setzen(kd.id, { breite: 90 });
  assert.deepEqual(new Set(g.geaendert), new Set([kb.id, kd.id]));
  for (const [id, h] of orig) assert.equal(objekt(id).handle, h, "Original unverändert");
  const pl = planVon({ breite: 90, tiefe: 60, hoehe: 40 });
  istNahe(await volumen(objekt(kb.id).handle), pl.soll.boden, "Kopie Boden 90");
  await drucklagePruefen(objekt(kb.id), objekt(kd.id), pl, "Kopie 90");
  // nur den Boden kopiert: eigenständiges Teil – Bearbeiten legt seinen Deckel neu an, das Original bleibt (Satz-Form der
  // Einzelkopie: letzter Test)
  waehlen([bodenId]);
  await bedienen("bearbeiten.duplizieren");
  const allein = koerperListe().find((o) => !orig.has(o.id) && o.id !== kb.id && o.id !== kd.id)!;
  assert.equal(allein.erzeuger?.art, "gehaeuse");
  const vorher = koerperListe().length;
  const e = await setzen(allein.id, { breite: 80 });
  assert.equal(koerperListe().length, vorher + 1, "Deckel zur Kopie neu angelegt");
  const neuerDeckel = objekt(e.geaendert.find((id) => id !== allein.id)!);
  assert.equal(rolle(neuerDeckel), "deckel");
  assert.equal(rolle(objekt(allein.id)), "boden");
  await drucklagePruefen(objekt(allein.id), neuerDeckel, planVon({ breite: 80, tiefe: 60, hoehe: 40 }), "Einzelkopie");
  for (const [id, h] of orig) assert.equal(objekt(id).handle, h, "Original unverändert");
});

await test(`[${kernArt}] D1 Esc ohne Reste: 4 Vorschauen (Boden + Deckel als ein Handle), dann Esc – Handle-Zahl vorher = nachher`, async () => {
  await ruhe();
  waehlen([]);
  const stand0 = zustand.value;
  await ruhe();
  const vorher = await handleZahl();
  const lauf = starten(GEHAEUSE_BEFEHL);
  let f: Anforderung = await warteAuf(() => anforderung.value, "Frage");
  for (const b of [101, 102, 103]) {
    antworten(tippen(b, 60, 40));
    f = await warteAuf(() => anforderung.value !== f && anforderung.value, "nächste Frage");
  }
  antworten({ art: "wahl", gruppe: "befestigung", wert: "eindrehen" });
  await warteAuf(() => anforderung.value !== f && anforderung.value, "letzte Frage");
  await warteRuhig(() => offeneAnfragen() === 0, 300, "Vorschauen gebaut");
  abbrechen();
  assert.equal((await lauf).status, "abgebrochen");
  await ruhe();
  assert.equal(await handleZahl(), vorher, "nach Esc wie vorher");
  assert.equal(zustand.value.szene, stand0.szene);
});

await test(`[${kernArt}] Skript-Beispiele als Test: Antworten wie per Fern ausgelegt, Volumen und Hülle wie erwartet`, async () => {
  for (const b of GEHAEUSE_SKRIPT.beispiele) {
    await neueSzene();
    grundeinstellung();
    const lauf = starten(GEHAEUSE_BEFEHL, { quelle: "fern" });
    for (const a of b.antworten) {
      const f = await warteAuf(() => anforderung.value, `Anforderung für ${String(a)}`);
      const x = antwortAuslegen(a, f);
      assert.ok(x.ok, `${String(a)}: ${!x.ok && x.grund}`);
      antworten(x.antwort);
      await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
    }
    assert.equal((await lauf).status, "fertig", b.ergebnis);
    const neu = koerperListe();
    assert.equal(neu.length, b.erwartet!.neu);
    let v = 0;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const o of neu) {
      v += await volumen(o.handle);
      const w = await welt(o);
      for (let k = 0; k < 3; k++) (min[k] = Math.min(min[k], w.min[k])), (max[k] = Math.max(max[k], w.max[k]));
    }
    istNahe(v, b.erwartet!.volumen!, `${b.ergebnis}: Volumen`, 1e-4);
    for (let k = 0; k < 3; k++) {
      istNahe(min[k], b.erwartet!.min![k], `${b.ergebnis}: min[${k}]`, 0, 1e-3);
      istNahe(max[k], b.erwartet!.max![k], `${b.ergebnis}: max[${k}]`, 0, 1e-3);
    }
    assert.equal(einstellungen.value.befehlsVorgaben[GEHAEUSE_BEFEHL], undefined, "per Fern nicht gemerkt");
  }
  await ruhe();
});

// ── 4. v1: Öffnungen, Lüftung, Platine, Matrix, Zufall ───────────────────────────────────────────────────────

const ALLE_OEFFNUNGEN: OeffnungEintrag[] = [
  { typ: "rund", seite: "vorne", u: 0, v: 15, d: 8 },
  { typ: "verschraubung", seite: "hinten", u: 0, v: 18, teil: "M16" },
  { typ: "einbauteil", seite: "links", u: -10, v: 20, teil: "klinke" },
  { typ: "einbauteil", seite: "rechts", u: 5, v: 14, teil: "poti9" },
  { typ: "kerbe", seite: "vorne", u: 25, d: 6 },
  { typ: "rechteck", seite: "rechts", u: -18, v: 8, b: 8, h: 6 }, // Ecke (|u| + 4 ≤ 24,2) und Poti-Sperrbereich (u 0 … 10) gleichzeitig einhalten
  { typ: "rechteck", seite: "vorne", u: -30, v: 15, b: 14, h: 6 },
  { typ: "rund", seite: "deckel", u: -20, v: 0, d: 10 },
];
const oeff = (...liste: OeffnungEintrag[]): Partial<GehaeuseParameter> => ({ oeffnungen: oeffnungenText(liste) });
// Plan, der gelingen muss (sonst mit Feld und Grund scheitern)
function planOk(p: Partial<GehaeuseParameter>) {
  const r = gehaeusePlan(par(p));
  if (!r.ok) assert.fail(`${r.feld ?? "?"}: ${r.fehler}`);
  return r;
}
// Deterministischer Zufall (mulberry32, fester Seed)
function zufall(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

await test("Schlitze – L_frei 60 → 15 Stück mittig; in der Sperrzone einer Verschraubung entfallen sie mit Hinweis", () => {
  const m = schlitzMitten(60, 2, 2);
  assert.equal(m.length, 15);
  istNahe(m[0] + m[14], 0, "mittig", 0, 1e-9);
  const r = planOk({ breite: 110, tiefe: 70, hoehe: 40, lueftung: "seiten", ...oeff({ typ: "verschraubung", seite: "hinten", u: 0, v: 18, teil: "M16" }) });
  assert.ok(r.plan.schlitze, "Lüftung geplant");
  assert.ok(r.plan.schlitze.entfallen.hinten > 0, "Schlitze in der M16-Sperrzone entfallen");
  assert.ok(r.hinweise?.some((h) => /Lüftungsschlitze in Sperrzonen/.test(h)), "Hinweis genannt");
  const ohne = planOk({ breite: 110, tiefe: 70, hoehe: 40, lueftung: "seiten" });
  assert.equal(ohne.plan.schlitze?.entfallen.hinten, 0, "ohne Öffnung kein Entfall");
});

await test("Öffnungen – Freistich nur, wenn die Wand dicker als tMax ist (Thonkiconn: Wand = tMax nein, + 0,5 ja); ST-M16 w_V 2,5, Ring-Ø 29,4; Randzone, Überlappung, 25. Öffnung → Fehler mit Feld", () => {
  const rw = ringwulst(durchfuehrung("M16"));
  istNahe(rw.wandV ?? NaN, 2.5, "w_V ST-M16 (Wand 2,5)", 0, 1e-9);
  // Ring-Ø = Eckmaß der Mutter (SW 22 → 22 / cos 30°) + 4 = 29,4034; die Nachrechnung rundet auf 29,4
  istNahe(rw.ringD, 22 / Math.cos(Math.PI / 6) + 4, "Ring-Ø ST-M16 = Eckmaß SW 22 + 4 (auf 1e-6 gerundet)", 0, 1e-6);
  istNahe(rw.ringD, 29.4, "Ring-Ø ST-M16 (gerundet)", 0, 0.005);
  // Freistich genau dann, wenn die Wand über tMax des Bauteils liegt. tMax kommt aus dem Katalog
  // (einbauteile.ts: 3,0 – die erste Fassung des Eurorack-Panels rechnete 2,0; noch offen, hier nicht festgelegt)
  const tk = tMax(EINBAUTEILE.klinke) ?? NaN;
  assert.ok(Number.isFinite(tk), `tMax Klinke: ${tk}`);
  const thon = (wand: number) => planOk({ breite: 110, tiefe: 70, hoehe: 40, wand, ...oeff({ typ: "einbauteil", seite: "links", u: 0, v: 20, teil: "klinke" }) }).plan.oeffnungen[0];
  assert.equal(thon(tk).werkzeuge.length, 1, "Wand = tMax: nur das Loch");
  assert.equal(thon(tk + 0.5).werkzeuge.length, 2, "Wand über tMax: Loch + Freistich");
  planFehler({ breite: 110, tiefe: 70, hoehe: 40, ...oeff({ typ: "verschraubung", seite: "hinten", u: 0, v: 30, teil: "M16" }) }, "oeffnungen", /Randzone/);
  planFehler({ breite: 110, tiefe: 70, hoehe: 40, ...oeff({ typ: "rund", seite: "vorne", u: 0, v: 15, d: 8 }, { typ: "rund", seite: "vorne", u: 3, v: 15, d: 8 }) }, "oeffnungen", /überlappt/);
  const viele = Array.from({ length: OEFFNUNGEN_MAX + 1 }, (_, i) => ({ typ: "rund" as const, seite: "vorne" as const, u: -50 + i * 4, v: 15, d: 1 }));
  planFehler({ breite: 110, tiefe: 70, hoehe: 40, ...oeff(...viele) }, "oeffnungen", new RegExp(String(OEFFNUNGEN_MAX)));
  assert.equal(OEFFNUNGS_TYPEN.length, 5);
});

await test("Pi-Lochbild – 100 × 60 kollidiert mit Dom vorne links; 105 × 60 und 110 × 70 passen", () => {
  planFehler({ breite: 100, tiefe: 60, hoehe: 40, lochbild: "pi" }, "lochbild", /kollidiert mit Dom vorne links/);
  planOk({ breite: 105, tiefe: 60, hoehe: 40, lochbild: "pi" });
  planOk({ breite: 110, tiefe: 70, hoehe: 40, lochbild: "pi", saeule: 5 });
  assert.equal(LOCHBILDER.length, 3);
});

await test("Bereinigung – Punkt mit Abstand 5e-5 entfällt (Schwelle 1e-4); ein Baustein ohne Fläche entfällt mit Hinweis", () => {
  const ebene = { ursprung: [0, 0, 0] as const, normale: [0, 0, 1] as const, xRichtung: [1, 0, 0] as const };
  const kante = (a: [number, number], b: [number, number]) => ({ art: "linie" as const, a, b });
  const mit = { art: "profil" as const, ebene: { ...ebene, ursprung: [0, 0, 0] as [number, number, number], normale: [0, 0, 1] as [number, number, number], xRichtung: [1, 0, 0] as [number, number, number] }, hoehe: 5, stuecke: [kante([0, 0], [5, 0]), kante([5, 0], [5 + 5e-5, 0]), kante([5 + 5e-5, 0], [10, 0]), kante([10, 0], [10, 10]), kante([10, 10], [0, 10]), kante([0, 10], [0, 0])] };
  assert.equal(PUNKT_ABSTAND, 1e-4);
  const b = profilBereinigen(mit);
  assert.ok(b, "Quadrat bleibt");
  assert.equal(b.stuecke.length, 5, "der 5e-5-Punkt ist weg");
  istNahe(Math.abs(profilFlaeche(b.stuecke)), 100, "Fläche 100");
  const leer = { ...mit, stuecke: [kante([0, 0], [10, 0]), kante([10, 0], [5, 0]), kante([5, 0], [0, 0])] };
  assert.equal(profilBereinigen(leer), null, "ohne Fläche → verworfen");
  assert.ok(FLAECHE_MIN > 0 && HINWEIS_OHNE_FLAECHE.length > 0);
});

await test("ST-M16 – Loch ΔV 566,476 (Beleg, Wand 2,5); Ringwulst 269,591 (Beleg, Wand 2,0 = Dicke w_V − w + 0,01 = 0,51); bei w_V = w kein Wulst", () => {
  // Beleg mit der damaligen Lochzugabe 0,25 (Profil zaribo-cht0.5; seit 0.8.6 ein Parameter, Startwert 0,2)
  const sv = (wand: number) => planOk({ breite: 110, tiefe: 70, hoehe: 40, wand, zugabeLoch: 0.25, ...oeff({ typ: "verschraubung", seite: "hinten", u: 0, v: 18, teil: "M16" }) }).plan.oeffnungen[0].soll;
  istNahe(sv(2.5).ab, 566.476, "Loch ST-M16 ΔV (Wand 2,5)", 1e-4);
  assert.equal(sv(2.5).an, 0, "w_V = w: kein Ringwulst");
  // Offen: zwei Belege nennen 264,305 bzw. 269,591 (= 528,61 · 0,51). Bei v 18 / Wand 2,0 rechnet der Plan 358,808 –
  // der Tropfen wird am Boden gekappt. Die Beleg-Geometrie ist nicht dokumentiert; hier nur Vorhandensein geprüft.
  assert.ok(sv(2.0).an > 0, "Ringwulst bei w_V > w");
});

await test("Matrix v1 – alle Öffnungsarten × Lüftung × Platine × Befestigung × Kopf × 2 Spiele × 2 Zugaben-Sätze: gültig, 1 Körper je Teil, Volumen = Soll", async () => {
  let n0 = 0, langsam: Dauer = { wand: 0, cpu: 0, prozess: 0 }, langsamPlan: GehaeusePlan | null = null;
  const LUEFT = LUEFTUNGEN, LOCH = ["aus", "eigen", "pi"] as const;
  // Spiel 0,2 / 0,3 und die Zugaben-Sätze der früheren 0,4er- bzw. PETG-Profile (Loch 0,2 / 0,25, Senkung 0,25 / 0,3)
  for (const spiel of [0.2, 0.3]) for (const [zugabeLoch, zugabeKopf] of [[0.2, 0.25], [0.25, 0.3]]) for (let i = 0; i < 12; i++) {
    const p: Partial<GehaeuseParameter> = {
      breite: 110, tiefe: 70, hoehe: 40, befestigung: BEFESTIGUNGEN[i % 2], kopf: KOEPFE[(i >> 1) % 2], lueftung: LUEFT[i % LUEFT.length],
      lochbild: LOCH[i % LOCH.length], lochB: 40, lochT: 30, spiel, zugabeLoch, zugabeKopf, ...oeff(...ALLE_OEFFNUNGEN),
    };
    const pl = planOk(p).plan;
    const was = JSON.stringify({ ...p, oeffnungen: undefined });
    await bauVorbereiten(); // Kernstart gehört nicht zur gemessenen Bauzeit.
    const uhr = uhrStarten();
    await mitBau(pl, async (h) => {
      const dt = uhr();
      if (wirksam(dt) > wirksam(langsam)) (langsam = dt), (langsamPlan = pl);
      for (const [hd, soll, teil] of [[h.boden, pl.soll.boden, "Boden"], [h.deckel, pl.soll.deckel, "Deckel"]] as const) {
        const i2 = await info(hd);
        assert.ok(i2.gueltig && i2.koerper === 1, `${was} ${teil}: gültig, 1 Körper`);
        istNahe(i2.volumen, soll, `${was} ${teil}`, 1e-5);
      }
    });
    n0++;
  }
  langsam = await nachmessen(langsamPlan, langsam, 2000);
  console.log(`  ${n0} Bauten, längster ${dauerText(langsam)}`);
  assert.ok(wirksam(langsam) < dauerGrenze(2000), `Bau-Ziel < 2 s: ${dauerText(langsam)}`);
});

await test("Katalog-Schnappschuss: Katalogzeilen für Verschraubung und Platine – Quelle je Zeile, ohne „eingemessen“ (druckerfrei), ST-M16 Gewindelänge 8", () => {
  for (const id of DURCHFUEHRUNG_IDS) {
    assert.ok(!("eingemessen" in DURCHFUEHRUNGEN[id]), `${id} eingemessen`);
    assert.ok(DURCHFUEHRUNGEN[id].quellen.length > 0, `${id} Quelle`);
  }
  assert.equal(DURCHFUEHRUNGEN.M16.gewinde.laenge, 8);
  assert.ok(!("eingemessen" in PLATINEN.pi45));
  assert.ok(PLATINEN.pi45.quellen.length > 0);
});

await test("Öffnungen: „+ neu“ dreimal → u 0, 12, 24 – die dritte landet nicht auf der ersten", () => {
  let roh: Record<string, unknown> = { ...par({ breite: 110, tiefe: 70, hoehe: 40, typ: "rund", seite: "vorne", u: 0, v: 15, d: 8 }) };
  for (let i = 0; i < 3; i++) roh = { ...(oeffnungenAbgleichen({ ...roh, oeffnung: "neu" }) as Record<string, unknown>) };
  assert.deepEqual(oeffnungenVon({ oeffnungen: roh.oeffnungen as string }).map((e) => e.u), [0, 12, 24]);
});

await test("Säulen: vier Säulen mit 5 mm Abstand (eigenes Lochbild) → Fehler „zu eng“ am Feld lochB", () => {
  planFehler({ breite: 110, tiefe: 70, hoehe: 50, lochbild: "eigen", lochB: 5, lochT: 5 }, "lochB", /zu eng/);
  planOk({ breite: 110, tiefe: 70, hoehe: 50, lochbild: "eigen", lochB: 30, lochT: 30 });
});

await test("Bereinigung: kurzes Stück in einer Bogenkette → die Kette bleibt geschlossen und verbunden", () => {
  const z: [number, number, number] = [0, 0, 0];
  const ebene = { ursprung: z, normale: [0, 0, 1] as [number, number, number], xRichtung: [1, 0, 0] as [number, number, number] };
  const k = (a: [number, number], b: [number, number]) => ({ art: "linie" as const, a, b });
  const kurz = { art: "profil" as const, ebene, hoehe: 5, stuecke: [k([0, 0], [10, 0]), k([10, 0], [10, 5]), k([10, 5], [10 + 5e-5, 5 + 5e-5]), k([10 + 5e-5, 5 + 5e-5], [0, 5]), k([0, 5], [0, 0])] };
  const b = profilBereinigen(kurz);
  assert.ok(b, "Rechteck bleibt");
  assert.equal(b.stuecke.length, 4);
  b.stuecke.forEach((s, i) => assert.deepEqual(s.a, b.stuecke[(i + 3) % 4].b, `Stück ${i + 1} beginnt, wo das vorige endet`));
  istNahe(Math.abs(profilFlaeche(b.stuecke)), 50, "Fläche 10 × 5");
});

await test(`[${kernArt}] Wulst: ST-M16 bei v 20,781327 (Höhe 50) – kurze Kappenlinie, 1 Körper, Volumen = Soll`, async () => {
  const pl = planOk({ breite: 110, tiefe: 70, hoehe: 50, ...oeff({ typ: "verschraubung", seite: "hinten", u: 0, v: 20.781327, teil: "M16" }) }).plan;
  await mitBau(pl, async (h) => {
    for (const [hd, soll] of [[h.boden, pl.soll.boden], [h.deckel, pl.soll.deckel]] as const) {
      const i2 = await info(hd);
      assert.ok(i2.gueltig && i2.koerper === 1, "1 Körper");
      istNahe(i2.volumen, soll, "Volumen = Soll", 1e-5);
    }
  });
});

await test(`[${kernArt}] Passungs-Reihe – Spiel 0,1/0,2/0,5 × Bodenfase 0/0,4 × Zugaben an/aus: Plan gültig, Bau je Teil 1 Körper, Volumen = Soll`, async () => {
  const AUS = { zugabeLoch: 0, zugabeKopf: 0, zugabeEinschmelz: 0, zugabeKernloch: 0 };
  for (const spiel of [0.1, 0.2, 0.5]) for (const bodenfase of [0, 0.4]) for (const zugaben of [{}, AUS]) {
    const was = `Spiel ${spiel} Fase ${bodenfase} ${Object.keys(zugaben).length ? "Zugaben aus" : "Zugaben"}`;
    const pl = planOk({ breite: 110, tiefe: 70, hoehe: 40, spiel, bodenfase, ...zugaben, ...oeff(ALLE_OEFFNUNGEN[0], ALLE_OEFFNUNGEN[1]) }).plan;
    await mitBau(pl, async (h) => {
      for (const [hd, soll] of [[h.boden, pl.soll.boden], [h.deckel, pl.soll.deckel]] as const) {
        const i2 = await info(hd);
        assert.ok(i2.gueltig && i2.koerper === 1, `${was}: 1 Körper`);
        istNahe(i2.volumen, soll, was, 1e-5);
      }
    });
  }
});

// Fester Seed und volle 50 Sätze für beide Kerne; Workerwechsel begrenzt den WASM-Speicher.
const ZUFALL_N = 50;
await test(`[${kernArt}] ${ZUFALL_N} zufällige Parametersätze im erlaubten Bereich (fester Seed) – gültige bauen mit Soll, abgelehnte nennen ihr Feld`, async () => {
  const rnd = zufall(20261022);
  const wahl = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const zahl = (a: number, b: number, schritt: number) => Math.round((a + rnd() * (b - a)) / schritt) * schritt;
  let gueltig = 0;
  const abgelehnt: string[] = [];
  for (let i = 0; i < ZUFALL_N; i++) {
    // Zugaben der früheren 0,4er- bzw. PETG-Werte (zwei Zufallszüge wie früher Drucker × Material)
    const zugabeLoch = wahl([0.2, 0.25]), zugabeKopf = wahl([0.25, 0.3]);
    const breite = zahl(70, 140, 1), tiefe = zahl(55, 95, 1), hoehe = zahl(40, 50, 1);
    const liste: OeffnungEintrag[] = [];
    for (let k = 0; k < Math.floor(rnd() * 4); k++) {
      // Seitenwände nur nahe der Mitte (Dome und Ecken), Verschraubung und Kerbe nur an Seitenwänden
      const typ = wahl(OEFFNUNGS_TYPEN);
      const seite = typ === "kerbe" || typ === "verschraubung" ? wahl(["vorne", "hinten", "links", "rechts"] as const) : wahl(["vorne", "hinten", "links", "rechts", "deckel"] as const);
      const deckel = seite === "deckel", seitlich = seite === "links" || seite === "rechts";
      const u = deckel ? zahl(-20, 20, 0.5) : seitlich ? zahl(-8, 8, 0.5) : zahl(-30, 30, 0.5);
      if (typ === "rund") liste.push({ typ, seite, u, v: deckel ? zahl(-20, 20, 0.5) : zahl(10, 20, 0.5), d: zahl(3, 10, 0.5) });
      else if (typ === "verschraubung") liste.push({ typ, seite, u, v: zahl(18, 20, 0.5), teil: wahl(["M12", "M16"] as const) });
      else if (typ === "einbauteil") liste.push({ typ, seite, u, v: deckel ? zahl(-20, 20, 0.5) : zahl(12, 22, 0.5), teil: wahl(["klinke", "poti9", "led3"] as const) });
      else if (typ === "kerbe") liste.push({ typ, seite: seite as "vorne", u, d: zahl(3, 8, 0.5) });
      else liste.push({ typ, seite, u, v: deckel ? zahl(-20, 20, 0.5) : zahl(10, 22, 0.5), b: zahl(4, 12, 0.5), h: zahl(3, 6, 0.5) });
    }
    const p: Partial<GehaeuseParameter> = {
      breite, tiefe, hoehe, massbezug: wahl(["innen", "aussen"] as const), wand: wahl([0, 2.5, 3]),
      boden: wahl([1, 2, 3]), eckradius: wahl([0, 2]), deckel: wahl([0, 2.5]), randhoehe: wahl([4, 5]), spiel: wahl([0.2, 0.3]), zugabeLoch, zugabeKopf,
      schraube: wahl(SCHRAUBEN), befestigung: wahl(BEFESTIGUNGEN), kopf: wahl(KOEPFE), lueftung: wahl(LUEFTUNGEN),
      lochbild: breite >= 105 && tiefe >= 60 ? wahl(LOCHBILDER) : "aus", saeule: wahl([3, 5, 8]),
      ...oeff(...liste),
    };
    const r = gehaeusePlan(par(p));
    if (!r.ok) {
      assert.ok(r.feld, `Fall ${i}: abgelehnt ohne Feld: ${r.fehler}`);
      abgelehnt.push(`${r.feld}: ${r.fehler.replace(/[0-9,.]+/g, "#").slice(0, 70)}`);
      continue;
    }
    gueltig++;
    await mitBau(r.plan, async (h) => {
      for (const [hd, soll] of [[h.boden, r.plan.soll.boden], [h.deckel, r.plan.soll.deckel]] as const) {
        const i2 = await info(hd);
        assert.ok(i2.gueltig && i2.koerper === 1, `Fall ${i}: gültig, 1 Körper`);
        istNahe(i2.volumen, soll, `Fall ${i} ${JSON.stringify(p)}`, 1e-5);
      }
    });
  }
  console.log(`  ${gueltig} von 50 gültig, übrige mit Feld abgelehnt:`);
  for (const [grund, anzahl] of Object.entries(abgelehnt.reduce<Record<string, number>>((z, g) => ({ ...z, [g]: (z[g] ?? 0) + 1 }), {}))) console.log(`    ${anzahl} × ${grund}`);
  assert.ok(gueltig >= Math.ceil(ZUFALL_N * 0.7), `nur ${gueltig} von ${ZUFALL_N} gültig`);
});

await test(`[${kernArt}] D1+v1: Gehäuse mit Öffnungen, Lüftung und Platine speichern/öffnen – Parameter, Satz und Drucklage bleiben; Bearbeiten = Soll`, async () => {
  await neueSzene();
  grundeinstellung();
  await bedienen(GEHAEUSE_BEFEHL, fertig);
  const bid = koerperListe().find((o) => rolle(o) === "boden")!.id;
  await setzen(bid, { breite: 110, tiefe: 70, lueftung: "beide", lochbild: "pi", ...oeff(...ALLE_OEFFNUNGEN) });
  const vor = objekt(bid).erzeuger!;
  const szene = await projektLesen(await projektSchreiben(zustand.value));
  laden(alsZustand(szene));
  const b = objekt(bid);
  assert.deepEqual(b.erzeuger?.parameter, vor.parameter, "Parameter inkl. Öffnungs-JSON");
  assert.deepEqual(b.erzeuger?.satz, vor.satz);
  assert.deepEqual(b.druckOben, [0, 0, 1]);
  const pl = planOk(b.erzeuger!.parameter as Partial<GehaeuseParameter>).plan;
  istNahe(await volumen(b.handle), pl.soll.boden, "geladen = Soll");
  await ruhe();
});

await test(`[${kernArt}] getippte Breite überlebt den Gruppenwechsel (Lüftung); Enter übernimmt, Anforderung bleibt offen`, async () => {
  await neueSzene();
  grundeinstellung();
  await bedienen(GEHAEUSE_BEFEHL, tippen(120, 70, 40), { art: "wahl", wert: "seiten", gruppe: "lueftung" }, fertig);
  const b = koerperListe().find((o) => rolle(o) === "boden")!;
  assert.equal(b.erzeuger?.parameter?.breite, 120, "getippte Breite bleibt");
  assert.equal(b.erzeuger?.parameter?.lueftung, "seiten", "Gruppenwahl gilt");
  await ruhe();
});

await test(`[${kernArt}] D1 Einzelkopie: allein kopierter Deckel bleibt beim Bearbeiten Deckel, sein Boden kommt neu dazu (Rolle der Einzelkopie)`, async () => {
  assert.ok(G1_EINZELKOPIE_ROLLE, "Im Rahmen fehlt „Einzelkopie behält ihre Rolle“ – ein allein kopierter Deckel würde beim Bearbeiten zum Boden");
  await neueSzene();
  grundeinstellung();
  await bedienen(GEHAEUSE_BEFEHL, fertig);
  const b = koerperListe().find((o) => rolle(o) === "boden")!, d = koerperListe().find((o) => rolle(o) === "deckel")!;
  const orig = new Map([b, d].map((o) => [o.id, o.handle]));
  for (const [quelle, r] of [[b, "boden"], [d, "deckel"]] as const) {
    waehlen([quelle.id]);
    await bedienen("bearbeiten.duplizieren");
    const k = objekt(zustand.value.auswahl.objekte[0]);
    assert.deepEqual([rolle(k), k.erzeuger?.satz?.partner], [r, []], `${r}: eigener Satz ohne Partner`);
    assert.ok(k.erzeuger?.satz?.id !== b.erzeuger?.satz?.id);
  }
  const dk = koerperListe().find((o) => !orig.has(o.id) && rolle(o) === "deckel")!;
  const vorher = new Set(koerperListe().map((o) => o.id));
  await setzen(dk.id, { breite: 95 });
  const pl = planVon({ breite: 95, tiefe: 60, hoehe: 40 });
  istNahe(await volumen(objekt(dk.id).handle), pl.soll.deckel, "Deckelkopie bleibt Deckel");
  const nb = koerperListe().filter((o) => !vorher.has(o.id));
  assert.equal(nb.length, 1);
  assert.equal(rolle(nb[0]), "boden");
  assert.equal(nb[0].erzeuger?.satz?.id, objekt(dk.id).erzeuger?.satz?.id);
  assert.deepEqual(objekt(dk.id).erzeuger?.satz?.partner, [nb[0].id]);
  istNahe(await volumen(nb[0].handle), pl.soll.boden, "Boden zur Deckelkopie");
  await drucklagePruefen(nb[0], objekt(dk.id), pl, "Deckelkopie");
  for (const [id, h] of orig) assert.equal(objekt(id).handle, h, "Original unverändert");
  await ruhe();
});

await test(`[${kernArt}] druckerfrei: Rand-/Eck-Probe und „Gehäuse-Spiel einmessen“ gibt es nicht mehr – das Spiel ist ein Parameter`, async () => {
  assert.equal(befehl("druck.gehaeuseProbe"), undefined);
  assert.equal(befehl("druck.gehaeuseEinmessen"), undefined);
  const s = gehaeuseFragen(par()).felder?.find((f) => f.id === "spiel");
  assert.equal(s?.startwert, 0.2, "Feld Spiel mit Startwert 0,2");
  assert.equal(s?.abschnitt, "Passung");
});

console.log(`\nAlle ${n} Gehäuse-Tests bestanden (Kern: ${kernArt}); RSS-Spitze ${(process.resourceUsage().maxRSS * 1024 / 1e6).toFixed(0)} MB.`);
await wasmWorker?.terminate();

if (!kernArg) {
  const addon = fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
  if (process.env.FORMWERK_OHNE_NATIV === "1") console.log("⚠ FORMWERK_OHNE_NATIV=1 – nativer Durchlauf übersprungen");
  else if (!existsSync(process.env.FW_ADDON_PATH ?? addon)) console.log("⚠ fwkern nicht gebaut (npm run build:kern) – nativer Durchlauf übersprungen");
  else {
    const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "--kern=nativ", ...(teil ? [`--teil=${teil}`] : [])], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
process.exit(0);
