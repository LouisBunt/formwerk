// F8: unabhängige analytische Orakel für Passung, 2D-Plan und echte Körper in beiden Kernen. Seit F13 (druckerfrei):
// die Fuge je Seite ist ein Parameter (Sitz klemm/kleb/lose setzt 0,1/0,15/0,25), Tiefe und Überstand gelten wie
// eingegeben (kein Schichtraster), feste Grenzen Steg 0,4 · Wand 0,9, Restboden 0,6.
// node scripts/inlay-plan-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { alleRinge, flaeche, kreis, rechteck, teil, vereinigen, type Kontur2D } from "../src/geometrie/kontur2d.ts";
import { svgLesen } from "../src/geometrie/svg.ts";
import type { Ebene, Handle, KernV2 } from "../src/kern2/protokoll.ts";
import { altInlaySpalt, inlayParameterMigrieren, inlayPlan, RANDABSTAND, RESTBODEN_MIN, SITZ_SPALT, TIEFE_MIN, TIEFE_VORGABE, type InlayParameter } from "../src/werkzeuge/inlay-plan.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { regionKontur } from "../src/werkzeuge/inlay-kontur.ts";
import { inlayBauen } from "../src/werkzeuge/inlay-geometrie.ts";

let anzahl = 0;
async function test(name: string, f: () => unknown | Promise<unknown>) {
  try { await f(); } catch (e) { console.error(`✗ ${name}`); throw e; }
  anzahl++; console.log(`✓ ${name}`);
}
const nah = (ist: number, soll: number, tol = 1e-8) => assert.ok(Math.abs(ist - soll) <= tol, `${ist} ≠ ${soll} (±${tol})`);
const rect = teil(rechteck(-10, -5, 10, 5));
const face = teil(rechteck(-20, -20, 20, 20));
const eingabe = { kontur: rect, flaeche: face, zFlaeche: 9.95, zMinimum: 0, tiefe: 1, sitz: "kleb" as const };
// Rechteck 20 × 10 mit Fuge s (kleb 0,15): Tasche um s/2 nach außen (Ecken rund, Radius s/2), Einleger s/2 nach innen
const S = .15, aT = (20 + S) * (10 + S) - (4 - Math.PI) * (S / 2) ** 2, aI = (20 - S) * (10 - S);

await test("Neuer Fall 5: Sitz setzt die Fuge – kleb 0,15, klemm 0,1, lose 0,25; danach frei änderbar", () => {
  assert.deepEqual(SITZ_SPALT, { klemm: .1, kleb: .15, lose: .25 });
  for (const sitz of ["klemm", "kleb", "lose"] as const) nah(inlayPlan({ ...eingabe, sitz }).spalt, SITZ_SPALT[sitz]);
  nah(inlayPlan({ ...eingabe, sitz: "klemm", spalt: .3 }).spalt, .3);
  nah(inlayPlan({ ...eingabe, spalt: 0 }).spalt, 0);
  assert.equal(TIEFE_VORGABE, 1); assert.equal(TIEFE_MIN, .4); assert.equal(RESTBODEN_MIN, .6); assert.equal(RANDABSTAND, .9);
  nah(inlayPlan({ ...eingabe, tiefe: undefined }).tiefe, 1);
});
await test("Migration v1 → v2: Fuge aus den alten Profilen (k_T + k_I + g), Tiefe/Überstand wie gebaut", () => {
  // k Zaribo 0,0625 · Bear 1,0 0,1125 · 0,4er 0,05; PETG + 0,0125; g klemm 0 · kleb 0,05 · lose 0,15
  nah(altInlaySpalt({ druckerTasche: "zaribo-cht0.5", druckerInlay: "auto", sitz: "kleb" }), .175);
  nah(altInlaySpalt({ druckerTasche: "bear-cht1.0", druckerInlay: "zaribo-cht0.5", sitz: "klemm" }), .175);
  nah(altInlaySpalt({ druckerTasche: "bear-0.4", druckerInlay: "auto", sitz: "kleb", materialTasche: "PETG", materialInlay: "PETG" }), .175);
  nah(altInlaySpalt({ druckerTasche: "bear-0.4", druckerInlay: "auto", sitz: "kleb" }), .15, 1e-12);
  const neu = inlayParameterMigrieren({ druckerTasche: "zaribo-cht0.5", druckerInlay: "auto", profilTasche: "{}", materialTasche: "PLA", sitz: "kleb", tiefe: 1, ueberstand: 0 }, { tiefeModell: .95, hoehe: .95 });
  assert.deepEqual(neu, { sitz: "kleb", tiefe: .95, ueberstand: 0, spalt: .175 });
  const mitSpalt = inlayParameterMigrieren({ sitz: "lose", spalt: .3, tiefe: 1.5, ueberstand: .5 }, { tiefeModell: 1.45, hoehe: 1.95 });
  assert.deepEqual(mitSpalt, { sitz: "lose", spalt: .3, tiefe: 1.45, ueberstand: .5 });
});
await test("R3 Mittiger Versatz: Rechteck-Flächen analytisch, Tiefe und Höhe wie eingegeben", () => {
  const q = inlayPlan(eingabe); assert.equal(q.machbar, true, q.fehler.join("; "));
  nah(flaeche(q.tasche), aT, .001);
  nah(flaeche(q.inlay), aI, .00001);
  for (const k of [q.tasche, q.inlay]) for (const ring of alleRinge(k)) ring.forEach((p, i) => {
    const a = ring[(i + 1) % ring.length]; assert.ok(Math.hypot(p[0] - a[0], p[1] - a[1]) >= .001 - 1e-9);
  });
  nah(q.tiefeModell, 1); nah(q.hoehe, 1); nah(q.delta, 0); nah(q.bodenZ, 8.95);
  const u = inlayPlan({ ...eingabe, tiefe: 1.3, ueberstand: .5 }); nah(u.tiefeModell, 1.3); nah(u.hoehe, 1.8); nah(u.delta, .5);
});
await test("R3 Ring: Loch wird erweitert, Außenrand erodiert; Flächen π·77,25 und π·72,75", () => {
  // Tasche: 10,075² − 4,925² = 77,25 · Einleger: 9,925² − 5,075² = 72,75
  const q = inlayPlan({ ...eingabe, kontur: teil(kreis([0, 0], 10, { toleranz: .0001 }), [kreis([0, 0], 5, { toleranz: .0001 })]) });
  assert.ok(q.machbar, q.fehler.join("; "));
  // Sehnenzug-Toleranz 0,002: beide Kreise werden polygonisiert, Fehler ≤ Umfang × Toleranz.
  nah(flaeche(q.tasche), Math.PI * 77.25, .13); nah(flaeche(q.inlay), Math.PI * 72.75, .13);
  assert.equal(q.inlay.length, 1); assert.equal(q.inlay[0].loecher.length, 1);
});
await test("R4 eckentolerant: großes Quadrat bleibt machbar; dünner Strich hart mit Mindestgröße (Steg 0,4)", () => {
  assert.ok(inlayPlan({ ...eingabe, kontur: teil(rechteck(-10, -10, 10, 10)) }).machbar);
  // Strich 0,5 breit: Einleger 0,5 − 0,15 = 0,35 < 0,4 → nicht machbar; ab Faktor f mit 0,5·f − 0,15 ≥ 0,4 → f = 1,1
  const q = inlayPlan({ ...eingabe, kontur: teil(rechteck(-10, -.25, 10, .25)) });
  assert.equal(q.machbar, false); assert.ok(q.fehler.length > 0);
  assert.ok(q.mindestFaktor !== undefined && q.mindestFaktor !== null && q.mindestFaktor >= 1.1 - 1e-9 && q.mindestFaktor <= 1.1 + 7 / 256, `Mindestfaktor ${q.mindestFaktor}`);
  assert.ok(inlayPlan({ ...eingabe, kontur: teil(rechteck(-10, -.4, 10, .4)) }).machbar, "0,8 breit: Einleger 0,65 ≥ 0,4");
});
await test("Randabstand und Restboden: harte Fehler statt stiller Verkleinerung", () => {
  const rand = inlayPlan({ ...eingabe, kontur: teil(rechteck(-19.5, -5, .5, 5)) });
  assert.equal(rand.machbar, false); assert.ok(rand.fehler.some(x => /rand|Fläche/i.test(x)));
  const boden = inlayPlan({ ...eingabe, restboden: .5 });
  assert.equal(boden.machbar, false); assert.ok(boden.fehler.some(x => /boden/i.test(x)));
});
await test("W6 Restboden berücksichtigt die Taschentiefe: 1,0 und 1,35 erlaubt (Rest 0,6), 1,4 bei 1,95 Gesamtdicke abgelehnt", () => {
  for (const tiefe of [1, 1.35]) { const a = inlayPlan({ ...eingabe, zFlaeche: 1.95, restboden: 1.95, tiefe }); assert.ok(a.machbar, a.fehler.join("; ")); }
  const c = inlayPlan({ ...eingabe, zFlaeche: 1.95, restboden: 1.95, tiefe: 1.4 });
  assert.equal(c.machbar, false); assert.ok(c.fehler.some(x => /boden/i.test(x)));
});
await test("W5 Unterseite: Taschentiefe wie eingegeben und Warnung vor Brücke/Fuge", () => {
  const q = inlayPlan({ ...eingabe, kontur: teil(rechteck(-10, -10, 10, 10)), zFlaeche: 0, unten: true, restboden: 9.95 });
  assert.ok(q.machbar, q.fehler.join("; ")); nah(q.tiefeModell, 1); nah(q.bodenZ, 1);
  assert.ok(q.warnungen.some(x => /Brücke/.test(x))); assert.ok(q.warnungen.some(x => /Fuge/.test(x)));
});
await test("R7 gespeicherte Kontur enthält den Originalrand; Hin-/Rückweg erhält Fläche und Löcher", () => {
  for (const kontur of [rect, teil(kreis([0, 0], 10, { toleranz: .0001 }), [kreis([0, 0], 5, { toleranz: .0001 })])]) {
    const q = inlayPlan({ ...eingabe, kontur }); nah(flaeche(svgLesen(q.konturSvg)), flaeche(kontur), .002);
    assert.equal(svgLesen(q.konturSvg).length, kontur.length);
  }
});
await test("Ungültige Maße: NaN, zu flache Tiefe, negativer und zu großer Spalt werden abgelehnt", () => {
  for (const a of [{ tiefe: NaN }, { tiefe: -1 }, { tiefe: .3 }, { spalt: -.1 }, { spalt: .7 }, { ueberstand: Infinity }, { ueberstand: -.7 }]) {
    let abgelehnt = false;
    try { abgelehnt = !inlayPlan({ ...eingabe, ...a }).machbar; } catch { abgelehnt = true; }
    assert.ok(abgelehnt, JSON.stringify(a));
  }
  assert.ok(inlayPlan({ ...eingabe, ueberstand: -.6 }).machbar, "Überstand bis −(Tiefe − 0,4)");
});

const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);
const ebene: Ebene = { ursprung: [0, 0, 9.95], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
async function bau(kontur: Kontur2D, extra: Partial<InlayParameter> = {}, e = ebene) {
  const basis = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-20, -20, 0], groesse: [40, 40, 9.95] } })).koerper;
  const p = inlayPlan({ ...eingabe, kontur, ...extra }); assert.ok(p.machbar, p.fehler.join("; "));
  const belegt: Handle[] = [];
  const r = await inlayBauen(kern, { basis, ebene: e, plan: p, belegen: h => belegt.push(h) });
  assert.ok(belegt.includes(r.grund), "Ergebnis gehört der Befehlsepoche");
  for (const h of r.inlays) assert.ok(belegt.includes(h), "jeder Einleger gehört der Befehlsepoche");
  const grund = await kern.anfrage("info", { handle: r.grund });
  const inlays = await Promise.all(r.inlays.map(handle => kern.anfrage("info", { handle })));
  assert.ok(grund.gueltig); assert.ok(inlays.every(i => i.gueltig));
  return { p, r, grund, inlays };
}
await test("R6 echte Region mit Kreisloch: Konturfläche 800 − 25π, Loch erhalten", async () => {
  const e: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
  const a = (await kern.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[-20, -10, 0], [20, -10, 0], [20, 10, 0], [-20, 10, 0]] } })).kurve;
  const c = (await kern.anfrage("kurve", { def: { art: "kreis", mitte: [0, 0, 0], normale: [0, 0, 1], radius: 5 } })).kurve;
  const rs = (await kern.anfrage("regionen", { ebene: e, kurven: [a, c] })).regionen;
  const infos = await Promise.all(rs.map(handle => kern.anfrage("info", { handle })));
  const ri = infos.reduce((i, v, j) => v.flaeche > infos[i].flaeche ? j : i, 0);
  const k = await regionKontur(kern, rs[ri], e);
  nah(flaeche(k), 800 - 25 * Math.PI, .00072); assert.equal(k.length, 1); assert.equal(k[0].loecher.length, 1);
});
await test("W1 Rechteck: Grund 15920 − A_T; Einleger A_I · 1; volle analytische Volumenbilanz", async () => {
  const { grund, inlays } = await bau(rect);
  assert.equal(grund.koerper, 1); assert.equal(inlays.length, 1);
  nah(grund.volumen, 15920 - aT, .002); nah(inlays[0].volumen, aI, .002);
  nah(grund.volumen + inlays[0].volumen + (aT - aI), 15920, .002);
  nah(inlays[0].max[2], 9.95, 1e-6); nah(inlays[0].min[2], 8.95, 1e-6);
});
await test("W2 Ring: ein geschlossener Grund mit verbundener Insel, ein hohler Einleger", async () => {
  const { grund, inlays } = await bau(teil(kreis([0, 0], 10, { toleranz: .0001 }), [kreis([0, 0], 5, { toleranz: .0001 })]));
  assert.equal(grund.koerper, 1); assert.equal(inlays.length, 1); assert.equal(inlays[0].koerper, 1);
  nah(15920 - grund.volumen, Math.PI * 77.25, .13); nah(inlays[0].volumen, Math.PI * 72.75, .13);
});
await test("W3 getrennte Kontur: zwei echte Solids und eine gemeinsame Tasche", async () => {
  const kontur = vereinigen(teil(rechteck(-3, -8, 3, 2)), teil(rechteck(-3, 5, 3, 11)));
  const { grund, inlays } = await bau(kontur);
  assert.equal(grund.koerper, 1); assert.equal(inlays.reduce((sum, i) => sum + i.koerper, 0), 2);
  nah(inlays.reduce((sum, i) => sum + i.volumen, 0), 5.85 * 9.85 + 5.85 ** 2, .002);
});
await test("W4 Überstand +0,5: Höhe 1,5, Volumen 293,2838, Oberkante 10,45", async () => {
  const { inlays } = await bau(rect, { ueberstand: .5 });
  nah(inlays[0].volumen, aI * 1.5, .002); nah(inlays[0].volumen, 293.28375, .002); nah(inlays[0].max[2], 10.45, 1e-6);
});
await test("G5 Cache: neue Tiefe verwendet das breite Prisma erneut, beide Abzüge analytisch korrekt", async () => {
  const basis = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-20, -20, 0], groesse: [40, 40, 9.95] } })).koerper;
  const wb = new Werkzeugbau(kern, { lebend: () => [basis] });
  for (const tiefe of [1, 1.25]) {
    const sitzung = wb.sitzung();
    try {
      const plan = inlayPlan({ ...eingabe, tiefe });
      const r = await inlayBauen(kern, { basis, ebene, plan, cache: sitzung });
      const info = await kern.anfrage("info", { handle: r.grund });
      nah(info.volumen, 15920 - aT * tiefe, .003);
    } finally { sitzung.abgeben(); }
  }
  assert.equal(wb.bauten, 1); assert.equal(wb.treffer, 1); await wb.leeren();
});
await test("Restboden prüft bestehende Merkmale: Bohrung unter der Tasche wird abgelehnt", async () => {
  const basis = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-20, -20, 0], groesse: [40, 40, 9.95] } })).koerper;
  const bohrung = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, -1], achse: [0, 0, 1], radius: 1, hoehe: 12 } })).koerper;
  await assert.rejects(() => inlayBauen(kern, { basis, ebene, plan: inlayPlan(eingabe), weitereWerkzeuge: [bohrung] }), /Restboden/);
});
await test("Abbruch vor dem Bau allokiert keinen fertigen Körper", async () => {
  const basis = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-20, -20, 0], groesse: [40, 40, 9.95] } })).koerper;
  const c = new AbortController(); c.abort();
  await assert.rejects(() => inlayBauen(kern, { basis, ebene, plan: inlayPlan(eingabe), signal: c.signal }));
});

// ── G12: Inlay auf dem Gehäusedeckel, dann das Gehäuse bearbeiten (Review P2 „Inlay-Taschen verschwinden“) ──────────
// Echter Ablauf: Gehäuse-Befehl, Region auf der Deckel-Außenseite (in Drucklage unten, z = 0), Inlay-Befehl, dann
// erzeuger.setzen (Fern) bzw. Umschalt+E. Erwartet: die Tasche folgt dem Anker auf „deckel-aussen“ (der Deckel liegt
// neben dem Boden und rückt bei 120 weiter nach außen – seit F13 gibt es kein Bett mehr, das ihn dahinter zwänge), der
// Einleger mit; passt sie nicht mehr auf die Fläche, ist sie verwaist + Meldung, nie still weg.
{
  const { effect } = await import("@preact/signals");
  const Z = await import("../src/app/zustand.ts");
  const R = await import("../src/befehle/rahmen.ts");
  const { ausfuehrungSetzen, befehlAnmelden } = await import("../src/befehle/register.ts");
  const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
  const { alsZustand, projektLesen, projektSchreiben } = await import("../src/app/projekt.ts");
  const { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden } = await import("../src/erzeuger/ablauf.ts");
  const { GEHAEUSE_BEFEHL, gehaeuseAnmelden } = await import("../src/erzeuger/gehaeuse/befehl.ts");
  const { INLAY_BEFEHL, inlayAnmelden } = await import("../src/erzeuger/inlay/befehl.ts");
  const { ausfuehren, fehlerBild } = await import("../src/fern/verteiler.ts");
  const { handlesVon, leererZustand, mitObjekt } = await import("../src/szene/szene.ts");
  const { grundwerkzeugeAnmelden } = await import("../src/werkzeuge/grundwerkzeuge.ts");
  const { EINS, anwenden, invers } = await import("../src/werkzeuge/mathe.ts");
  const { invariantePruefen } = await import("../src/werkzeuge/merkmale.ts");
  const { eigentumEinrichten } = await import("../src/werkzeuge/werkzeugbau.ts");
  const { einstellen } = await import("../src/zustand/einstellungen.ts");
  type K = Extract<SzObjekt, { art: "koerper" }>;
  type Kx = import("../src/befehle/rahmen.ts").Kontext;
  type Vec = [number, number, number];

  Z.kernSetzen(kern);
  const gesehen = new Set<Handle>();
  effect(() => { for (const h of handlesVon(Z.zustand.value.szene)) gesehen.add(h); });
  eigentumEinrichten(() => gesehen);
  katalogAnmelden(); grundwerkzeugeAnmelden(); erzeugerBearbeitenAnmelden(); erzeugerMethodenAnmelden(); gehaeuseAnmelden(); inlayAnmelden();
  einstellen("befehlsVorgaben", {});

  const schlaf = (ms = 0) => new Promise(r => setTimeout(r, ms));
  const warteAuf = async <T,>(f: () => T | null | undefined | false, was: string, ms = 20000): Promise<T> => {
    for (const ende = Date.now() + ms; ;) { const v = f(); if (v) return v; if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was}`); await schlaf(2); }
  };
  const bedienen = async (id: string, ...liste: import("../src/befehle/rahmen.ts").Antwort[]) => {
    R.meldung.value = null;
    const lauf = R.starten(id);
    for (const a of liste) { const f = await warteAuf(() => R.anforderung.value, `Anforderung in ${id}`); R.antworten(a); await warteAuf(() => R.anforderung.value !== f || !R.aktiv.value, "nächster Schritt"); }
    const r = await lauf; assert.equal(R.aktiv.value, null, `${id} läuft noch`); assert.equal(r.status, "fertig", `${id}: ${r.meldung ?? ""}`);
    return r;
  };
  const tippen = (...werte: number[]) => ({ art: "werte" as const, werte }), fertig = { art: "fertig" as const };
  const objekt = (id: string) => Z.zustand.value.szene.objekte.get(id) as K;
  const koerper = () => [...Z.zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
  const einleger = () => koerper().filter(o => o.erzeuger?.art === "inlay");
  const info = (h: Handle) => kern.anfrage("info", { handle: h });
  const volumen = async (h: Handle) => (await info(h)).volumen;
  befehlAnmelden({ id: "test.aufbau", name: "Aufbau", suchbegriffe: [], gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "·", beschreibung: "Test" });
  ausfuehrungSetzen("test.aufbau", (k: Kx) => (k.parameter as (k: Kx) => Promise<void>)(k));
  const imBefehl = async (f: (k: Kx) => Promise<void>) => { const r = await R.starten("test.aufbau", { parameter: f }); assert.equal(r.status, "fertig", r.meldung ?? ""); };
  const kx = () => ({ methode: "erzeuger.setzen", signal: new AbortController().signal, client: { id: 7, name: "test", cwd: null }, zeitlimitMs: 0 });
  const setzen = async (id: string, parameter: Record<string, unknown>) => {
    try { return (await ausfuehren("erzeuger.setzen", { id, parameter }, kx())) as { hinweise: string[] }; }
    catch (e) { const f = fehlerBild(e); throw new Error(`erzeuger.setzen: ${f.kuerzel} ${f.text}`); }
  };
  // Hülle in der Welt (Platzierungen des Gehäuses sind reine Verschiebungen)
  const welt = async (o: K) => { const i = await info(o.handle); return { min: anwenden(o.platzierung, i.min), max: anwenden(o.platzierung, i.max) }; };
  const mitte = async (o: K): Promise<Vec> => { const w = await welt(o); return [0, 1, 2].map(i => (w.min[i] + w.max[i]) / 2) as Vec; };
  // Abstand eines Weltpunkts zum Körper (0 = im Material); > 0 an der Taschenmitte heißt: die Tasche ist dort
  const abstand = async (o: K, p: Vec) => (await kern.anfrage("messen", { a: { handle: o.handle }, b: { punkt: anwenden(invers(o.platzierung), p) } })).abstand;
  const tasche = (o: K) => o.merkmale!.find(m => m.art === "inlay-tasche")!;
  const tiefe = (o: K) => Number(tasche(o).parameter.tiefeModell);

  // Gehäuse 100 × 60 × 40 (Startwerte), Inlay 20 × 10 auf der Deckel-Außenseite, um (dx, 0) neben der Deckelmitte
  async function aufbau(dx: number) {
    Z.laden(leererZustand());
    await bedienen(GEHAEUSE_BEFEHL, tippen(110, 70, 40), tippen(100, 60, 40), fertig);
    const boden = koerper().find(o => o.erzeuger?.satz?.rolle === "boden")!, deckel = koerper().find(o => o.erzeuger?.satz?.rolle === "deckel")!;
    assert.deepEqual(new Set(deckel.erzeuger?.bezugsFlaechen?.map(b => b.rolle)), new Set(["deckel-aussen", "deckel-innen"]));
    const c = await mitte(deckel), w = await welt(deckel);
    const p: Vec = [c[0] + dx, c[1], w.min[2]];
    await imBefehl(async k => {
      const kurve = (await k.kern.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[p[0] - 10, -5, p[2]], [p[0] + 10, -5, p[2]], [p[0] + 10, 5, p[2]], [p[0] - 10, 5, p[2]]] } })).kurve;
      k.belegen(kurve);
      const [region] = (await k.kern.anfrage("regionen", { ebene: { ursprung: p, normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [kurve] })).regionen;
      k.belegen(region);
      k.uebernehmen("Region", { szene: mitObjekt(k.zustand().szene, { id: "region", art: "flaeche", name: "Region", handle: region, platzierung: [...EINS], sichtbar: true, gesperrt: false }), auswahl: { objekte: ["region"], teile: [] } });
    });
    await bedienen(INLAY_BEFEHL, fertig);
    const d = objekt(deckel.id);
    assert.equal(einleger().length, 1);
    assert.equal(tasche(d).orte[0].anker?.bezug, "deckel-aussen", "Tasche am Bezug der Deckel-Außenseite verankert");
    const dv = (await volumen(d.basisHandle!)) - (await volumen(d.handle));
    assert.ok(dv > 150, `Tasche abgezogen (ΔV ${dv})`);
    return { boden: boden.id, deckel: deckel.id, dv };
  }
  // Lage von Tasche und Einleger relativ zur Deckelmitte (Welt): Tasche an der Stelle offen, Einleger in ihr
  async function lage(deckelId: string, dx: number, dv: number, was: string) {
    const d = objekt(deckelId), [e] = einleger();
    assert.equal(tasche(d).verwaist, undefined, `${was}: nicht verwaist`);
    nah((await volumen(d.basisHandle!)) - (await volumen(d.handle)), dv, 1e-6 * dv);
    const c = await mitte(d), w = await welt(d);
    assert.ok(await abstand(d, [c[0] + dx, c[1], w.min[2] + tiefe(d) / 2]) > .1, `${was}: Tasche an der Deckelstelle (${dx}, 0)`);
    const ce = await mitte(e);
    nah(ce[0] - c[0], dx, 1e-6); nah(ce[1] - c[1], 0, 1e-6);
    assert.deepEqual(e.platzierung, d.platzierung, `${was}: Einleger in der Lage des Grundkörpers`);
    nah((await kern.anfrage("boolean", { art: "schneiden", ziel: e.handle, werkzeuge: [d.handle] }).then(async r => (await info(r.koerper)).volumen)), 0, 1e-6);
    let inv: Awaited<ReturnType<typeof invariantePruefen>> | null = null;
    await imBefehl(async k => void (inv = await invariantePruefen(k.kern, d, { belegen: h => k.belegen(h) })));
    assert.ok(inv!.ok, inv!.grund);
  }

  await test(`[${kernArt}] G12 Gehäuse 100 → 120 (Deckel rückt weiter) → 80: Tasche und Einleger folgen dem Deckel; ein Schritt, Undo; Rahmen überlebt Speichern`, async () => {
    const { boden, deckel, dv } = await aufbau(0);
    await lage(deckel, 0, dv, "angelegt");
    const vorher = Z.zustand.value, e0 = einleger()[0], x0 = (await mitte(objekt(deckel)))[0];
    const r = await setzen(boden, { breite: 120 });
    assert.ok(!r.hinweise.some(h => /verwaist/.test(h)), r.hinweise.join(" · "));
    assert.ok((await welt(objekt(deckel))).min[0] > (await welt(objekt(boden))).max[0], "Deckel liegt neben dem Boden");
    assert.ok(Math.abs((await mitte(objekt(deckel)))[0] - x0) > 5, "Deckel ist mitgerückt");
    await lage(deckel, 0, dv, "120");
    assert.notEqual(einleger()[0].handle, e0.handle, "Einleger nachgeführt");
    assert.equal(einleger()[0].id, e0.id);
    Z.rueckgaengig();
    assert.equal(Z.zustand.value, vorher, "ein Schritt");
    Z.wiederholen();
    await setzen(boden, { breite: 80 });
    await lage(deckel, 0, dv, "80");
    // Rahmen der Bezugsflächen überlebt Speichern/Laden; ein danach angelegtes Inlay wäre wieder verankert
    const vor = objekt(deckel).erzeuger!.bezugsFlaechen!;
    Z.laden(alsZustand(await projektLesen(await projektSchreiben(Z.zustand.value))));
    assert.deepEqual(objekt(deckel).erzeuger!.bezugsFlaechen, vor);
    assert.ok(vor.every(b => b.rahmen));
  });
  await test(`[${kernArt}] G12 Tasche nahe am Rand, Gehäuse 100 → 80 (Umschalt+E): verwaist + Meldung, nicht abgezogen, Einleger bleibt; Undo; zurück → wieder aktiv`, async () => {
    const { boden, deckel, dv } = await aufbau(35);
    const d0 = objekt(deckel), m0 = tasche(d0), e0 = einleger()[0];
    const vorher = Z.zustand.value;
    Z.uebernehmen("Auswahl", { szene: Z.zustand.value.szene, auswahl: { objekte: [deckel], teile: [] } }, true);
    await bedienen("erzeuger.bearbeiten", tippen(80, 60, 40), fertig);
    assert.match(R.meldung.value?.text ?? "", /inlay-tasche“ verwaist \(Tasche läge nicht mehr ganz auf der Fläche – Randabstand/);
    assert.match(R.meldung.value?.text ?? "", /Einleger bleibt unverändert stehen/);
    const d = objekt(deckel), m = tasche(d);
    assert.equal(m.verwaist, true);
    assert.deepEqual({ ...m, verwaist: undefined }, { ...m0, verwaist: undefined }, "Daten erhalten (Orte, Anker, Parameter)");
    assert.equal(d.handle, d.basisHandle, "verwaist: nicht abgezogen");
    assert.equal(einleger()[0].handle, e0.handle, "Einleger unverändert");
    Z.rueckgaengig(); Z.rueckgaengig(); // Gehäuse geändert, Auswahl
    assert.equal(Z.zustand.value, vorher);
    assert.equal(tasche(objekt(deckel)).verwaist, undefined);
    Z.wiederholen(); Z.wiederholen();
    const r = await setzen(boden, { breite: 100 });
    assert.ok(r.hinweise.some(h => /wieder aktiv/.test(h)), r.hinweise.join(" · "));
    await lage(deckel, 35, dv, "zurück auf 100");
    assert.equal(einleger()[0].handle, e0.handle, "Einleger stand schon richtig");
  });
  // Ohne Bett springt der Deckel nicht mehr hinter den Boden (F13): verwaist wird die körperlokale Tasche, wenn der
  // Deckel schrumpft und sie über den Rand ragt (35 neben der Mitte, Gehäuse 100 → 80)
  await test(`[${kernArt}] G12 Tasche ohne Anker (älteres Projekt), Gehäuse 100 → 80: verwaist + Meldung statt still verschwunden`, async () => {
    const { boden, deckel } = await aufbau(35);
    // wie vor den Bezugsflächen gespeichert: Gehäuse ohne bezugsFlaechen, Tasche körperlokal ohne Anker
    let s = Z.zustand.value.szene;
    for (const o of koerper()) if (o.erzeuger?.art === "gehaeuse") { const { bezugsFlaechen: _b, ...e } = o.erzeuger; void _b; s = mitObjekt(s, { ...o, erzeuger: e }); }
    const d0 = s.objekte.get(deckel) as K;
    s = mitObjekt(s, { ...d0, merkmale: d0.merkmale!.map(m => ({ ...m, orte: m.orte.map(o => { const { anker: _a, ...rest } = o; void _a; return rest; }) })) });
    Z.uebernehmen("Altstand", { szene: s, auswahl: { objekte: [], teile: [] } });
    const e0 = einleger()[0];
    const r = await setzen(boden, { breite: 80 });
    assert.ok(r.hinweise.some(h => /inlay-tasche“ verwaist \(Tasche läge nicht mehr ganz auf der Fläche/.test(h)), r.hinweise.join(" · "));
    const d = objekt(deckel);
    assert.equal(tasche(d).verwaist, true);
    assert.equal(d.handle, d.basisHandle);
    assert.equal(einleger()[0].handle, e0.handle, "Einleger unverändert");
  });
  await test(`[${kernArt}] G12 Inlay ändern nach dem Verbreitern: neu gebaut an der nachgeführten Stelle, keine Lageänderung`, async () => {
    const { boden, deckel } = await aufbau(-20);
    await setzen(boden, { breite: 120 });
    const e = einleger()[0];
    const v = await volumen(e.handle);
    await setzen(e.id, { ueberstand: .5 }); // wie Umschalt+E am Einleger, ohne Dialog
    assert.doesNotMatch(R.meldung.value?.text ?? "", /zurückgesetzt/);
    const neu = einleger()[0];
    assert.ok(await volumen(neu.handle) > v * 1.3, "Einleger mit Überstand neu gebaut");
    const d = objekt(deckel), c = await mitte(d), ce = await mitte(neu);
    nah(ce[0] - c[0], -20, 1e-6); nah(ce[1] - c[1], 0, 1e-6);
    assert.equal(tasche(d).orte[0].anker?.bezug, "deckel-aussen");
  });
  // Restpunkte 0.8 (F8 + G12): verwaiste Tasche neu platzieren; Restboden beim Nachrechnen auf dünnerem Deckel
  async function regionAuf(deckelId: string, dx: number, id: string) {
    const d = objekt(deckelId), c = await mitte(d), w = await welt(d), p: Vec = [c[0] + dx, c[1], w.min[2]];
    await imBefehl(async k => {
      const kurve = (await k.kern.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[p[0] - 10, p[1] - 5, p[2]], [p[0] + 10, p[1] - 5, p[2]], [p[0] + 10, p[1] + 5, p[2]], [p[0] - 10, p[1] + 5, p[2]]] } })).kurve;
      k.belegen(kurve);
      const [region] = (await k.kern.anfrage("regionen", { ebene: { ursprung: p, normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [kurve] })).regionen;
      k.belegen(region);
      k.uebernehmen("Region", { szene: mitObjekt(k.zustand().szene, { id, art: "flaeche", name: "Region", handle: region, platzierung: [...EINS], sichtbar: true, gesperrt: false }), auswahl: { objekte: [id], teile: [] } });
    });
  }
  await test(`[${kernArt}] Verwaiste Tasche neu platzieren (Eigenschaften): Region auf dem Deckel, Werte wie zuletzt, Enter – gleiche Id, ein Schritt, Einleger folgt; Undo → wieder verwaist`, async () => {
    const { merkmalZeilen, merkmalNeuPlatzieren } = await import("../src/erzeuger/bearbeiten.ts");
    const { boden, deckel, dv } = await aufbau(35);
    await setzen(boden, { breite: 80 });
    const m0 = tasche(objekt(deckel)), e0 = einleger()[0];
    assert.equal(m0.verwaist, true);
    assert.equal(merkmalZeilen(objekt(deckel)).find(z => z.id === m0.id)?.neuPlatzieren, null, "Neu platzieren ist möglich");
    await regionAuf(deckel, -20, "region-neu");
    const vorher = Z.zustand.value;
    R.meldung.value = null;
    merkmalNeuPlatzieren(deckel, m0.id);
    const f = await warteAuf(() => R.anforderung.value, "Inlay-Frage");
    assert.match(f.hinweis ?? "", /Inlay neu platzieren/);
    R.antworten(fertig);
    await warteAuf(() => !R.aktiv.value, "Inlay-Befehl beendet");
    assert.match(R.meldung.peek()?.text ?? "", /Inlay neu platziert/); // peek: TS engte .value auf null ein
    const d = objekt(deckel), m = tasche(d);
    assert.equal(m.id, m0.id, "gleiche Merkmal-Id");
    assert.equal(d.merkmale!.length, 1);
    assert.equal(einleger().length, 1); assert.equal(einleger()[0].id, e0.id, "Einleger behält seine Id");
    assert.notEqual(einleger()[0].handle, e0.handle, "Einleger neu gebaut");
    for (const k of ["tiefe", "sitz", "farbe", "spalt"]) assert.equal(m.parameter[k], m0.parameter[k], `Wert ${k} wie zuletzt`);
    await lage(deckel, -20, dv, "neu platziert");
    assert.equal(Z.schrittName.value.zurueck, "Inlay neu platziert");
    Z.rueckgaengig();
    assert.equal(Z.zustand.value, vorher, "ein Schritt");
    assert.equal(tasche(objekt(deckel)).verwaist, true);
  });
  await test(`[${kernArt}] Restboden bei dünnerem Deckel: Tasche 2,2 tief; Deckel 3 und 2,8 (Boden genau 0,6 = RESTBODEN_MIN) bleiben, 2,7 verwaist mit Meldung statt durchzuschneiden; 3 → wieder aktiv`, async () => {
    // Seit F13 ohne Schichtraster: die Deckeldicke gilt wie eingegeben. Taschentiefe von der Außenseite 2,2; Restboden =
    // Deckel − 2,2 gegen RESTBODEN_MIN 0,6 (früher 3 Schichten).
    const { boden, deckel } = await aufbau(0);
    await setzen(boden, { deckel: 3.5 });
    await setzen(einleger()[0].id, { tiefe: 2.2 });
    nah(tiefe(objekt(deckel)), 2.2, 1e-9);
    for (const [dicke, aktiv] of [[3, true], [2.8, true], [2.7, false], [3, true]] as const) {
      const r = await setzen(boden, { deckel: dicke });
      const d = objekt(deckel), m = tasche(d), text = r.hinweise.join(" · ");
      const w = await welt(d);
      // Deckel ohne Tasche: Platte d dick (dazu Lippe und Dome) – an der Taschenmitte misst der Strahl die Platte
      nah((await kern.anfrage("messen", { a: { handle: d.basisHandle! }, b: { punkt: anwenden(invers(d.platzierung), [(w.min[0] + w.max[0]) / 2, (w.min[1] + w.max[1]) / 2, w.min[2] + dicke + .5]) } })).abstand, .5, 1e-6);
      if (aktiv) {
        assert.equal(m.verwaist, undefined, `Deckel ${dicke}: Restboden ${(dicke - 2.2).toFixed(2)} – ${text}`);
        assert.ok((await volumen(d.basisHandle!)) - (await volumen(d.handle)) > 150, `Deckel ${dicke}: Tasche abgezogen`);
      } else {
        assert.equal(m.verwaist, true, `Deckel ${dicke}: Restboden 0,5 < 0,6 – ${text}`);
        assert.ok(r.hinweise.some(h => /inlay-tasche“ verwaist \(Restboden unter der Tasche dünner als 0,6 mm/.test(h)), text);
        assert.equal(d.handle, d.basisHandle, "verwaist: nicht abgezogen, also nicht durchgeschnitten");
      }
    }
  });
  Z.laden(leererZustand());
}
await kern.anfrage("aufraeumen", { lebend: [] });
console.log(`\n${anzahl} Inlay-Tests bestanden (${kernArt}).`);
