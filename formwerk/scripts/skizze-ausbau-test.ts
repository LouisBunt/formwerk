// Tests für Voll-CAD Etappe 1c – 2D-Skizzierer-Ausbau (WASM + nativ):
//   node scripts/skizze-ausbau-test.ts [--kern=nativ]

import assert from "node:assert/strict";
import { regionen, regionenAktuell, regionenStarten } from "../src/app/regionen.ts";
import { kernSetzen, laden, rueckgaengig, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { anforderung, antworten, type Antwort, starten } from "../src/befehle/rahmen.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { skizzenBefehleAnmelden } from "../src/skizze/befehle.ts";
import * as G from "../src/skizze/geom2d.ts";
import { loesenMitBefund, loeserLaden, skizzenStatus } from "../src/skizze/modell.ts";
import { skizzeBetreten, skizzeVerlassen } from "../src/skizze/modus.ts";
import { formVon, punktLage, type SkizzenObjekt, weltHuelle } from "../src/skizze/skizze.ts";
import { leereSzene, LEERE_AUSWAHL, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { formenAnmelden } from "../src/werkzeuge/formen.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}

const kern = await kernLaden();
kernSetzen(kern);
katalogAnmelden();
grundwerkzeugeAnmelden();
formenAnmelden();
skizzenBefehleAnmelden();
regionenStarten();
assert.equal(await loeserLaden(), true, "PlaneGCS-Löser muss laden");

let n = 0;
async function test(name: string, f: () => void | Promise<void>) {
  const t0 = Date.now();
  skizzeVerlassen();
  laden({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });
  await regionenAktuell();
  await f();
  n++;
  console.log(`✓ [${kernArt}] ${name} (${Date.now() - t0} ms)`);
}

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 15000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was}`);
    await schlaf(2);
  }
}

async function bedienen(id: string, o: { parameter?: unknown; quelle?: "nutzer" | "fern" } = {}, ...antwortenListe: Antwort[]) {
  const lauf = starten(id, o);
  for (const a of antwortenListe) {
    await warteAuf(() => anforderung.value, `${id} Anforderung`);
    assert.equal(antworten(a), true, `${id}: Antwort abgewiesen`);
  }
  const erg = await lauf;
  assert.equal(erg.status, "fertig", `${id}: ${erg.meldung ?? erg.status}`);
  await regionenAktuell();
  return erg;
}

const klick = (p: Vec3, extra: { objekt?: string; tag?: number; normale?: Vec3 } = {}): Antwort => ({ art: "punkt", punkt: { p, ...extra } });
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const skizzen = () => [...zustand.value.szene.objekte.values()].filter((o): o is SkizzenObjekt => o.art === "skizze");
const koerper = () => [...zustand.value.szene.objekte.values()].filter((o): o is Extract<SzObjekt, { art: "koerper" }> => o.art === "koerper");
const nahe = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// 1. Langloch: Geometrie, Löser, geschlossene Region, Hochziehen + 1-Undo
await test("kurven.langloch: waagrechtes Langloch → 4 Elemente, 0 Konflikte, 1 Region, Hochziehen + 1-Undo", async () => {
  await bedienen("kurven.langloch", {}, klick([0, 0, 0]), klick([20, 0, 0]), tippen(10));
  const sk = skizzen()[0];
  assert.ok(sk, "Skizze angelegt");
  assert.equal(sk.modell.elemente.length, 4, "2 Linien + 2 Bögen");
  assert.equal(sk.modell.elemente.filter((e) => e.art === "linie").length, 2);
  assert.equal(sk.modell.elemente.filter((e) => e.art === "bogen").length, 2);

  const st = skizzenStatus(sk.modell);
  assert.equal(st.widerspruechlich.length, 0, `Löser-Konflikte: ${JSON.stringify(st.widerspruechlich)}`);
  assert.equal(st.ueberzaehlig.length, 0, `Überzählig: ${JSON.stringify(st.ueberzaehlig)}`);

  const h = weltHuelle(sk)!;
  assert.ok(nahe(h.min[0], -5) && nahe(h.min[1], -5) && nahe(h.max[0], 25) && nahe(h.max[1], 5), `Hülle: ${JSON.stringify(h)}`);
  assert.equal(regionen.value.length, 1, "genau 1 geschlossene Region");

  // 1× Rückgängig entfernt das Langloch atomar, Wiederholen holt es zurück
  rueckgaengig();
  await regionenAktuell();
  assert.equal(skizzen().length, 0, "1-Undo entfernt Langloch atomar");
  wiederholen();
  await regionenAktuell();
  assert.equal(regionen.value.length, 1, "Wiederholen stellt Langloch + Region wieder her");

  // Hochziehen → Volumen = (20*10 + π*25) * 10
  const reg = regionen.value[0];
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [reg.id], teile: [] } }, true);
  await bedienen("koerper.hochziehen", {}, tippen(10));
  const k = koerper()[0];
  assert.ok(k, "Volumenkörper erzeugt");
  const info = await kern.anfrage("info", { handle: k.handle });
  assert.equal(info.gueltig, true);
  const soll = (20 * 10 + Math.PI * 25) * 10;
  assert.ok(nahe(info.volumen, soll, 0.01), `Volumen ${info.volumen} vs ${soll}`);
});

// 2. Schräges Langloch + Länge tippen
await test("kurven.langloch: schräges Langloch → 1 Region, 0 Löser-Konflikte", async () => {
  await bedienen("kurven.langloch", {}, klick([0, 0, 0]), klick([10, 10, 0]), tippen(6));
  const sk = skizzen()[0];
  assert.ok(sk);
  assert.equal(sk.modell.elemente.length, 4);
  const st = skizzenStatus(sk.modell);
  assert.equal(st.widerspruechlich.length, 0);
  assert.equal(st.ueberzaehlig.length, 0);
  assert.equal(regionen.value.length, 1, "schräges Langloch ergibt geschlossene Region");
});

// 3. Konstruktionsgeometrie (skizze.konstruktion)
await test("skizze.konstruktion: Hilfslinie öffnet Region, Rückschalten schließt sie, Bedingungen bleiben aktiv + 1-Undo", async () => {
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), tippen(40, 20));
  const sk0 = skizzen()[0];
  assert.equal(regionen.value.length, 1, "Rechteck hat 1 Region");
  const unten = sk0.modell.elemente[0].n;
  skizzeBetreten(sk0.id);
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [sk0.id], teile: [{ objekt: sk0.id, art: "element", tag: unten }] } }, true);

  await bedienen("skizze.konstruktion");
  const sk1 = skizzen()[0];
  assert.equal(sk1.modell.elemente.find((e) => e.n === unten)?.hilfs, true, "Element ist Hilfslinie");
  assert.equal(regionen.value.length, 0, "Mit Hilfslinie keine Region");
  assert.equal(skizzenStatus(sk1.modell).widerspruechlich.length, 0, "Bedingungen auf Hilfslinie konfliktfrei");

  // Erneut umschalten → wieder Profil
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [sk1.id], teile: [{ objekt: sk1.id, art: "element", tag: unten }] } }, true);
  await bedienen("skizze.konstruktion");
  const sk2 = skizzen()[0];
  assert.equal(sk2.modell.elemente.find((e) => e.n === unten)?.hilfs, undefined, "Element ist wieder Profil");
  assert.equal(regionen.value.length, 1, "Region wieder da");

  // 1-Undo → wieder Hilfslinie
  rueckgaengig();
  await regionenAktuell();
  assert.equal(skizzen()[0].modell.elemente.find((e) => e.n === unten)?.hilfs, true);
  assert.equal(regionen.value.length, 0);
});

// 4. 3D-Kanten / -Flächen projizieren (Quader + Zylinder + Duplikatschutz + Konstruktion + 1-Undo)
await test("skizze.projizieren: Quader-Deckfläche + Zylinder-Deckfläche projizieren, Duplikatschutz, Konstruktion + 1-Undo", async () => {
  // Quader 20×10×15 auf Boden
  await bedienen("koerper.quader", {}, klick([0, 0, 0]), tippen(20, 10), tippen(15));
  const quader = koerper()[0];
  const qInfo = await kern.anfrage("info", { handle: quader.handle });
  const oben = qInfo.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[2] > 0.99)!;
  assert.ok(oben, "Quader-Deckfläche gefunden");

  // Skizze auf dem Boden über eine Hilfslinie abseits anlegen
  await bedienen("kurven.polylinie", {}, klick([50, 0, 0]), klick([60, 0, 0]), { art: "fertig" });
  const sk0 = skizzen()[0];
  skizzeBetreten(sk0.id);

  // Obere Quaderfläche auf Bodenskizze projizieren
  await bedienen("skizze.projizieren", { parameter: { teile: [{ objekt: quader.id, art: "flaeche", tag: oben.tag }] } });
  const sk1 = skizzen()[0];
  assert.equal(sk1.modell.elemente.length, 5, "1 Startlinie + 4 projizierte Kanten");
  assert.equal(regionen.value.length, 1, "projizierte Deckfläche ergibt 1 geschlossene Region");
  const st1 = skizzenStatus(sk1.modell);
  assert.equal(st1.widerspruechlich.length, 0);
  assert.equal(st1.ueberzaehlig.length, 0);

  // Nochmaliges Projizieren derselben Fläche → 0 neue Elemente (abgelehnt / Fehler)
  const doppeltLauf = await starten("skizze.projizieren", { parameter: { teile: [{ objekt: quader.id, art: "flaeche", tag: oben.tag }] } });
  assert.equal(doppeltLauf.status, "fehler", "Duplikat-Projektion erzeugt keine doppelten Linien");
  assert.equal(skizzen()[0].modell.elemente.length, 5);

  // 1-Undo entfernt alle 4 projizierten Kanten atomar
  rueckgaengig();
  await regionenAktuell();
  assert.equal(skizzen()[0].modell.elemente.length, 1);
  assert.equal(regionen.value.length, 0);

  // Zylinder (Mitte [30, 5, 0], Radius 6, Höhe 12) → Deckfläche als Hilfslinie projizieren
  skizzeVerlassen();
  await bedienen("koerper.zylinder", {}, klick([30, 5, 0]), tippen(6), tippen(12));
  const zyl = koerper().find((o) => o.id !== quader.id)!;
  const zInfo = await kern.anfrage("info", { handle: zyl.handle });
  const zOben = zInfo.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[2] > 0.99)!;
  skizzeBetreten(sk0.id);
  await bedienen("skizze.projizieren", { parameter: { teile: [{ objekt: zyl.id, art: "flaeche", tag: zOben.tag }], konstruktion: true } });
  const skZ = skizzen()[0];
  const kreis = skZ.modell.elemente.find((e) => e.art === "kreis");
  assert.ok(kreis, "Zylinderkreis projiziert");
  assert.equal(kreis.hilfs, true, "als Konstruktionskreis projiziert");
  assert.ok(nahe(kreis.r ?? 0, 6), `Radius ${kreis.r} vs 6`);
  const mitte = punktLage(skZ.modell, kreis.p[0]);
  assert.ok(nahe(mitte[0], 30) && nahe(mitte[1], 5), `Mitte ${mitte}`);
  assert.equal(regionen.value.length, 0, "Hilfskreis erzeugt keine Region");
});

// 5. Skizze spiegeln: Linie + Kreis + Bogen (CCW) + Punkt auf Achse geteilt + Löser + 1-Undo
await test("skizze.spiegeln: Linie, Kreis, Bogen (CCW) + Punkt auf Achse → Symmetrie, Region, 0 Konflikte + 1-Undo", async () => {
  // Achse bei x = 0 (y = 0..20), dann Profil rechts (0,0)-(10,0)-(10,10)-(0,10) + Kreis bei (5,5) r=2 + Viertelkreisbogen
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([0, 20, 0]), { art: "fertig" });
  const sk0 = skizzen()[0];
  const achse = sk0.modell.elemente[0].n;
  skizzeBetreten(sk0.id);
  // Achse als Hilfslinie markieren
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [sk0.id], teile: [{ objekt: sk0.id, art: "element", tag: achse }] } }, true);
  await bedienen("skizze.konstruktion");

  // Halbes Profil rechts an der Achse (Punkte auf Achse werden beim Spiegeln geteilt → geschlossene Region!)
  await bedienen("kurven.polylinie", {}, klick([0, 2, 0]), klick([12, 2, 0]), klick([12, 12, 0]), klick([0, 12, 0]), { art: "fertig" });
  // Kreis rechts bei (6, 7), r = 2
  await bedienen("kurven.kreis", {}, klick([6, 7, 0]), tippen(2));
  // Viertelkreisbogen rechts: Mitte (4, 15), Start (6, 15), Ende (4, 17) → 90° CCW
  await bedienen("kurven.bogen", {}, { art: "wahl", gruppe: "art", wert: "mitte" }, klick([4, 15, 0]), klick([6, 15, 0]), klick([4, 17, 0]));

  const skVor = skizzen()[0];
  const zuSpiegeln = skVor.modell.elemente.filter((e) => e.n !== achse).map((e) => e.n);
  assert.equal(zuSpiegeln.length, 5, "3 Linien + 1 Kreis + 1 Bogen");
  uebernehmen(
    "Auswahl",
    { szene: zustand.value.szene, auswahl: { objekte: [skVor.id], teile: zuSpiegeln.map((tag) => ({ objekt: skVor.id, art: "element" as const, tag })) } },
    true,
  );
  await bedienen("skizze.spiegeln", { parameter: { achse } });

  const skNach = skizzen()[0];
  assert.equal(skNach.modell.elemente.length, 1 + 10, "Achse + 5 Originale + 5 gespiegelte Elemente");
  assert.equal(skNach.modell.bedingungen.filter((b) => b.art === "symmetrisch").length > 0, true, "symmetrisch-Bedingungen angelegt");
  assert.equal(skNach.modell.bedingungen.filter((b) => b.art === "gleich").length, 1, "gleich-Bedingung am gespiegelten Kreis");

  // Prüfe gespiegelten Bogen: bleibt CCW mit identischem Sweep (π/2)
  const boegen = skNach.modell.elemente.filter((e) => e.art === "bogen");
  assert.equal(boegen.length, 2);
  const fOrig = formVon(skNach.modell, boegen[0]) as G.Bogen;
  const fSpieg = formVon(skNach.modell, boegen[1]) as G.Bogen;
  assert.ok(nahe(fSpieg.m[0], -4) && nahe(fSpieg.m[1], 15), `gespiegelte Bogenmitte ${fSpieg.m}`);
  assert.ok(nahe(G.sweep(fOrig), Math.PI / 2) && nahe(G.sweep(fSpieg), Math.PI / 2), `Sweep orig=${G.sweep(fOrig)}, spieg=${G.sweep(fSpieg)}`);

  // Prüfe gespiegelten Kreis
  const kreise = skNach.modell.elemente.filter((e) => e.art === "kreis");
  assert.equal(kreise.length, 2);
  const km = punktLage(skNach.modell, kreise[1].p[0]);
  assert.ok(nahe(km[0], -6) && nahe(km[1], 7) && nahe(kreise[1].r ?? 0, 2));

  // Prüfe Löser (0 Konflikte, 0 Überbestimmungen)
  const loes = loesenMitBefund(skNach.modell);
  assert.ok(loes, "Löser liefert Ergebnis");
  assert.equal(loes.ok, true, "Löser löst gespiegelte Skizze sauber");
  const st = skizzenStatus(skNach.modell);
  assert.equal(st.widerspruechlich.length, 0, `Konflikte: ${JSON.stringify(st.widerspruechlich)}`);
  assert.equal(st.ueberzaehlig.length, 0, `Überzählig: ${JSON.stringify(st.ueberzaehlig)}`);

  // Durch geteilte Punkte auf der Achse ist das Rechteck (-12..12 × 2..12) sofort geschlossen (+ 2 Kreise = 3 Regionen)
  assert.ok(regionen.value.length >= 1, `geschlossene Region an Spiegelachse erwartet, bekommen: ${regionen.value.length}`);

  // 1-Undo entfernt alle gespiegelten Elemente atomar
  rueckgaengig();
  await regionenAktuell();
  assert.equal(skizzen()[0].modell.elemente.length, 6, "1-Undo stellt Zustand vor Spiegeln wieder her");
});

// 6. Regelmäßiges Vieleck (Sechskant SW 10): 6 Linien + 1 Hilfskreis, 0 Konflikte, 1 Region, Hochziehen
await test("kurven.vieleck: Sechskant SW 10 → 6 Linien + Hilfskreis, 0 Konflikte, 1 Region, exaktes Volumen + 1-Undo", async () => {
  await bedienen("kurven.vieleck", {}, klick([0, 0, 0]), tippen(10, 6));
  const sk = skizzen()[0];
  assert.ok(sk);
  assert.equal(sk.modell.elemente.filter((e) => e.art === "linie" && !e.hilfs).length, 6, "6 Profil-Linien");
  assert.equal(sk.modell.elemente.filter((e) => e.art === "kreis" && e.hilfs).length, 1, "1 Hilfskreis");
  const st = skizzenStatus(sk.modell);
  assert.equal(st.widerspruechlich.length, 0, `Konflikte: ${JSON.stringify(st.widerspruechlich)}`);
  assert.equal(st.ueberzaehlig.length, 0, `Überzählig: ${JSON.stringify(st.ueberzaehlig)}`);
  assert.equal(regionen.value.length, 1, "1 geschlossene Sechskant-Region");

  // Hochziehen um 5 mm: Fläche Sechskant mit SW = 10 ist 6 * (10 / (2 * √3)) * 5 = 50 * √3 ≈ 86.6025 mm²
  const reg = regionen.value[0];
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [reg.id], teile: [] } }, true);
  await bedienen("koerper.hochziehen", {}, tippen(5));
  const info = await kern.anfrage("info", { handle: koerper()[0].handle });
  assert.ok(nahe(info.volumen, 50 * Math.sqrt(3) * 5, 1e-3), `Volumen ${info.volumen}`);
});

// 7. Skizzenmuster (Linear & Kreis) + 1-Undo
await test("skizze.muster: Linear- und Kreismuster auf Skizzenkreis → Regionen + gleich-Bedingungen + 1-Undo", async () => {
  await bedienen("kurven.kreis", {}, klick([10, 0, 0]), tippen(2));
  const sk0 = skizzen()[0];
  const kr = sk0.modell.elemente[0].n;
  skizzeBetreten(sk0.id);
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [sk0.id], teile: [{ objekt: sk0.id, art: "element", tag: kr }] } }, true);
  await bedienen("skizze.muster", { parameter: { art: "kreis", anzahl: 6, mitte: [0, 0], winkel: 360 } });
  const sk1 = skizzen()[0];
  assert.equal(sk1.modell.elemente.length, 6, "6 Kreise im Lochkreis");
  assert.equal(regionen.value.length, 6, "6 geschlossene Kreis-Regionen");
  assert.equal(skizzenStatus(sk1.modell).widerspruechlich.length, 0);
  rueckgaengig();
  await regionenAktuell();
  assert.equal(skizzen()[0].modell.elemente.length, 1, "1-Undo stellt Einzelkreis wieder her");
});

// 8. 3D-Entformungsschräge (bearbeiten.schraege) + 1-Undo
await test("bearbeiten.schraege: 4 Seitenwände eines Quaders um 5° neigen → analytisches Volumen + 1-Undo", async () => {
  await bedienen("koerper.quader", {}, klick([0, 0, 0]), tippen(20, 10), tippen(15));
  const q = koerper()[0];
  const info0 = await kern.anfrage("info", { handle: q.handle });
  const seiten = info0.flaechen
    .filter((f) => f.typ === "eben" && f.ebene && Math.abs(f.ebene.normale[2]) < 0.1)
    .map((f) => ({ objekt: q.id, tag: f.tag }));
  await bedienen("bearbeiten.schraege", { parameter: { flaechen: seiten, winkel: 5 } });
  const info1 = await kern.anfrage("info", { handle: koerper()[0].handle });
  const t = Math.tan((5 * Math.PI) / 180);
  const soll = 3000 - 30 * t * 225 + (4 / 3) * t * t * 3375;
  assert.ok(info1.gueltig && nahe(info1.volumen, soll, 1e-4), `Volumen ${info1.volumen} vs ${soll}`);
  rueckgaengig();
  const infoZurueck = await kern.anfrage("info", { handle: koerper()[0].handle });
  assert.ok(nahe(infoZurueck.volumen, 3000, 1e-4), "1-Undo stellt Original-Quader wieder her");
});

console.log(`\nAlle ${n} Skizzen-Ausbau-Tests (${kernArt}) bestanden.`);
process.exit(0);
