// End-to-End-Tests für Voll-CAD Meilensteine B & C (WASM + nativ):
//   node scripts/vollcad-marathon-test.ts [--kern=nativ]

import assert from "node:assert/strict";
import { projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { kernSetzen, laden, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { anforderung, antworten, type Antwort, starten } from "../src/befehle/rahmen.ts";
import { masseInGramm, netzVolumenUndSchwerpunkt } from "../src/daten/werkstoffe.ts";
import { zeichnungErstellen } from "../src/export/zeichnung.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { instanzBlaetter } from "../src/szene/komponenten.ts";
import { leereSzene, LEERE_AUSWAHL, type SzObjekt } from "../src/szene/szene.ts";
import { exportAnmelden, exportErstellen } from "../src/werkzeuge/export.ts";
import { formenAnmelden } from "../src/werkzeuge/formen.ts";
import { weltHuelle } from "../src/werkzeuge/masse.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { stuecklisteBerechnen, stuecklisteCsv, stuecklisteMarkdown } from "../src/werkzeuge/stueckliste.ts";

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
exportAnmelden();

let n = 0;
async function test(name: string, f: () => void | Promise<void>) {
  const t0 = Date.now();
  laden({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });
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
  return erg;
}

const klick = (p: Vec3): Antwort => ({ art: "punkt", punkt: { p } });
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const koerper = () => [...zustand.value.szene.objekte.values()].filter((o): o is Extract<SzObjekt, { art: "koerper" }> => o.art === "koerper");
const instanzen = () => [...zustand.value.szene.objekte.values()].filter((o): o is Extract<SzObjekt, { art: "instanz" }> => o.art === "instanz");
const nahe = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// 1. Werkstoff, Masse & 3D-Schwerpunkt
await test("Werkstoff, Masse & 3D-Schwerpunkt: Quader [10..30, 0..10, 0..15] in Alu → 8,1 g, Schwerpunkt [20, 5, 7.5]", async () => {
  await bedienen("koerper.quader", {}, klick([10, 0, 0]), tippen(20, 10), tippen(15));
  const q = koerper()[0];
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [q.id], teile: [] } }, true);
  await bedienen("objekt.werkstoff", { parameter: { werkstoff: "alu" }, quelle: "fern" });
  const q2 = koerper()[0];
  assert.equal(q2.werkstoff?.id, "alu");
  assert.equal(q2.werkstoff?.dichte, 2.7);

  const netz = await kern.anfrage("tessellieren", { handle: q2.handle, qualitaet: "anzeige" });
  const phys = netzVolumenUndSchwerpunkt(netz.positionen, netz.indizes, q2.platzierung)!;
  assert.ok(phys);
  assert.ok(nahe(phys.volumenMm3, 3000, 1e-3), `Volumen ${phys.volumenMm3}`);
  assert.ok(nahe(masseInGramm(phys.volumenMm3, 2.7), 8.1, 1e-3), `Masse ${masseInGramm(phys.volumenMm3, 2.7)}`);
  assert.ok(
    nahe(phys.schwerpunkt[0], 20, 1e-2) && nahe(phys.schwerpunkt[1], 5, 1e-2) && nahe(phys.schwerpunkt[2], 7.5, 1e-2),
    `Schwerpunkt ${phys.schwerpunkt}`,
  );
});

// 2. Komponenten & Instanzen: Live-Verknüpfung, Stückliste (BOM), 3MF-Export & Eigenständig machen
await test("Baugruppe: Komponente + 2 Instanzen → Quellenänderung wirkt live, Stückliste zählt 3×, Export & Auflösen + 1-Undo", async () => {
  await bedienen("koerper.quader", {}, klick([0, 0, 0]), tippen(20, 10), tippen(15));
  const q = koerper()[0];
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [q.id], teile: [] } }, true);
  await bedienen("objekt.werkstoff", { parameter: { werkstoff: "alu" }, quelle: "fern" });
  await bedienen("baugruppe.komponente", { parameter: { name: "Halter" }, quelle: "fern" });
  assert.equal(zustand.value.szene.komponenten.length, 1);

  await bedienen("baugruppe.instanz", { parameter: { komponente: "Halter", versatz: [40, 0, 0] }, quelle: "fern" });
  await bedienen("baugruppe.instanz", { parameter: { komponente: "Halter", versatz: [80, 0, 0] }, quelle: "fern" });
  assert.equal(instanzen().length, 2);

  // Stückliste zählt Original + 2 Instanzen = 3× Halter (3 × 8,1 g = 24,3 g)
  const bom = await stuecklisteBerechnen(kern, zustand.value.szene);
  assert.equal(bom.positionen.length, 1);
  assert.equal(bom.positionen[0].anzahl, 3);
  assert.ok(nahe(bom.masseGesamtG ?? 0, 24.3, 1e-3), `Gesamtmasse ${bom.masseGesamtG}`);
  const md = stuecklisteMarkdown(bom);
  const csv = stuecklisteCsv(bom);
  assert.ok(md.includes("Quader 1") && md.includes("3") && csv.includes(";3;"), "BOM-Formate plausibel");

  // Quellkörper per Entformungsschräge ändern → Instanzen spiegeln das neue Handle live wider!
  const qVor = koerper()[0];
  const infoVor = await kern.anfrage("info", { handle: qVor.handle });
  const rechts = infoVor.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[0] > 0.9)!;
  await bedienen("bearbeiten.schraege", { parameter: { flaechen: [{ objekt: qVor.id, tag: rechts.tag }], winkel: 5 }, quelle: "fern" });
  const qNach = koerper()[0];
  assert.notEqual(qNach.handle, qVor.handle, "Quellkörper hat neues Handle");
  const blaetter = instanzBlaetter(zustand.value.szene, instanzen()[0]);
  assert.equal(blaetter[0].objekt.art, "koerper");
  if (blaetter[0].objekt.art === "koerper") assert.equal(blaetter[0].objekt.handle, qNach.handle, "Instanz folgt neuem Handle live!");

  // 3MF-Export mit Instanzen enthält alle 3 Exemplare; Auswahl-Export einer einzelnen Instanz genau 1 Teil
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: LEERE_AUSWAHL }, true);
  const exp = await exportErstellen("3mf", null, { umfang: "sichtbar" });
  assert.equal(exp.koerper.length, 3, `Exportierte Teile (Original + 2 Instanzen): ${exp.koerper.length}`);
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [instanzen()[0].id], teile: [] } }, true);
  const expSel = await exportErstellen("3mf", null, { umfang: "auswahl" });
  assert.equal(expSel.koerper.length, 1, `Auswahl-Export einer Instanz: ${expSel.koerper.length}`);

  // Eine Instanz eigenständig machen + 1-Undo
  const inst0 = instanzen()[0];
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [inst0.id], teile: [] } }, true);
  await bedienen("baugruppe.aufloesen", { parameter: {}, quelle: "fern" });
  assert.equal(instanzen().length, 1, "eine Instanz aufgelöst");
  assert.equal(koerper().length, 2, "zweiter eigenständiger Körper entstanden");
  rueckgaengig();
  assert.equal(instanzen().length, 2, "1-Undo stellt Instanz wieder her");
  assert.equal(koerper().length, 1);
});

// 3. Technische 2D-Zeichnung (HLR SVG + Multi-Layer-DXF)
await test("datei.zeichnung: gelochter Quader → A4 4-Ansichten SVG (verdeckte Kanten, Schriftfeld, Außenmaße) + DXF", async () => {
  await schlaf(50);
  const qh = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [40, 20, 15] } })).koerper;
  const zh = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [20, 10, -1], achse: [0, 0, 1], radius: 5, hoehe: 17 } })).koerper;
  const platte = (await kern.anfrage("boolean", { art: "abziehen", ziel: qh, werkzeuge: [zh] })).koerper;
  const sz = {
    ...leereSzene(),
    objekte: new Map<string, SzObjekt>([
      [
        "p1",
        {
          id: "p1",
          name: "Lochplatte",
          art: "koerper",
          handle: platte,
          platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          sichtbar: true,
          gesperrt: false,
          druckbar: true,
          flaechenFarben: [],
          werkstoff: { id: "alu", name: "Aluminium (6061)", dichte: 2.7 },
        },
      ],
    ]),
  };
  laden({ szene: sz, auswahl: LEERE_AUSWAHL });
  const z = await zeichnungErstellen(kern, sz, { blatt: "a4", ansicht: "alle4", verdeckt: true, masse: true });
  assert.equal(z.ansichten, 4);
  assert.deepEqual(z.blattMm, [297, 210]);
  assert.ok(z.svg.includes("<svg") && z.svg.includes("Lochplatte") && z.svg.includes("Formwerk CAD"), "SVG-Rahmen & Schriftfeld");
  assert.ok(z.svg.includes('stroke-dasharray="2.5,1.5"'), "Verdeckte Bohrungskanten gestrichelt im SVG");
  assert.ok(z.svg.includes('class="bemassung"'), "Außenbemaßung im SVG");
  assert.ok(z.dxf.includes("SICHTBAR") && z.dxf.includes("VERDECKT") && z.dxf.includes("BEMASSUNG") && z.dxf.includes("RAHMEN") && z.dxf.includes("EOF"), "Multi-Layer DXF");

  // Befehl datei.zeichnung per Fern läuft fehlerfrei
  await bedienen("datei.zeichnung", { parameter: { format: "svg", blatt: "a4", ansicht: "alle4" }, quelle: "fern" });
});

// 4. Etappe 1e: Echte 3D-ISO-Gewinde (außen + innen in Quader) & Rippe/Steg mit Auto-Vereinen + 1-Undo
await test("Etappe 1e: 3D-Gewinde M8 (außen + innen) & Rippe 20×4×10 auf Grundplatte + 1-Undo", async () => {
  await bedienen("koerper.gewinde", { parameter: { art: "aussen", groesse: "M8", laenge: 10 }, quelle: "fern" });
  const bolzen = koerper()[0];
  const ib = await kern.anfrage("info", { handle: bolzen.handle });
  assert.ok(ib.gueltig && ib.volumen > 360 && ib.volumen < 490, `Bolzen-Volumen ${ib.volumen}`);

  await bedienen("koerper.quader", {}, klick([-10, -10, 0]), tippen(20, 20), tippen(10));
  const block = koerper()[1];
  await bedienen("koerper.gewinde", { parameter: { art: "innen", groesse: "M8", laenge: 10, spiel: 0.15, ziel: block.id }, quelle: "fern" });
  const blockNeu = zustand.value.szene.objekte.get(block.id);
  assert.ok(blockNeu?.art === "koerper");
  const im = await kern.anfrage("info", { handle: blockNeu.handle });
  assert.ok(im.gueltig && im.volumen > 3450 && im.volumen < 3650, `Mutter-Block-Volumen ${im.volumen}`);

  // Rippe auf Grundplatte mit Auto-Vereinen + 1-Undo
  await bedienen("koerper.quader", {}, klick([40, 0, 0]), tippen(30, 20), tippen(5));
  const platte = koerper()[2];
  await bedienen("koerper.rippe", { parameter: { start: [45, 10, 5], ende: [65, 10, 5], dicke: 4, hoehe: 10, ziel: platte.id }, quelle: "fern" });
  const platteMitRippe = zustand.value.szene.objekte.get(platte.id);
  assert.ok(platteMitRippe?.art === "koerper");
  const ir = await kern.anfrage("info", { handle: platteMitRippe.handle });
  assert.ok(nahe(ir.volumen, 3000 + 800, 1e-3), `Platte + Rippe = 3800 mm³, kam ${ir.volumen}`);
  rueckgaengig();
  const platteOhne = zustand.value.szene.objekte.get(platte.id);
  assert.ok(platteOhne?.art === "koerper" && platteOhne.handle === platte.handle, "1-Undo stellt Platte ohne Rippe her");
});

// 5. Etappe 3b (Normteile): ISO 4762 M4×16 (2× → Komponente + Instanz), Kugellager 608, Aluprofil 2020 + BOM
await test("Etappe 3b Normteile: ISO 4762 M4×16 (2× verknüpft), Kugellager 608 & Aluprofil 2020 → Werkstoffe & Stückliste", async () => {
  await bedienen("normteil.einfuegen", { parameter: { art: "schraube_zylinder", groesse: "M4", laenge: 16, position: [0, 0, 0] }, quelle: "fern" });
  await bedienen("normteil.einfuegen", { parameter: { art: "schraube_zylinder", groesse: "M4", laenge: 16, position: [20, 0, 0] }, quelle: "fern" });
  await bedienen("normteil.einfuegen", { parameter: { art: "kugellager", groesse: "608", position: [50, 0, 0] }, quelle: "fern" });
  await bedienen("normteil.einfuegen", { parameter: { art: "aluprofil", groesse: "2020", laenge: 100, position: [100, 0, 0] }, quelle: "fern" });

  assert.equal(instanzen().length, 1, "zweite M4×16 wurde automatisch als verknüpfte Instanz eingefügt");
  const bom = await stuecklisteBerechnen(kern, zustand.value.szene);
  const posSchraube = bom.positionen.find((p) => p.name.includes("ISO 4762 M4"));
  assert.ok(posSchraube && posSchraube.anzahl === 2, `Schrauben-Anzahl erwartet 2, kam ${posSchraube?.anzahl}`);
  assert.equal(bom.teileGesamt, 4);
  assert.ok((bom.masseGesamtG ?? 0) > 10, `Gesamtmasse plausibel: ${bom.masseGesamtG}`);
});

// 6. Etappe 3b (Gelenke): 3-teilige Kinematikkette (Dreh 90° mit Limit-Clamp + Schiebe 25 mm) + 1-Undo + 3MF-Rundlauf
await test("Etappe 3b Gelenke: Kinematikkette A→B (Dreh, Limit)→C (Schiebe) + 1-Undo + .3mf-Rundlauf", async () => {
  await bedienen("koerper.quader", {}, klick([0, 0, 0]), tippen(10, 10), tippen(10));
  await bedienen("koerper.quader", {}, klick([0, 0, 0]), tippen(10, 10), tippen(10));
  await bedienen("koerper.quader", {}, klick([0, 0, 0]), tippen(10, 10), tippen(10));
  const [a, b, c] = koerper();

  await bedienen("baugruppe.gelenk", {
    parameter: { art: "dreh", a: a.id, b: b.id, ursprungA: [10, 0, 0], achseA: [0, 0, 1], ursprungB: [0, 0, 0], achseB: [0, 0, 1], min: -90, max: 90, name: "Scharnier" },
    quelle: "fern",
  });
  await bedienen("baugruppe.gelenk", {
    parameter: { art: "schiebe", a: b.id, b: c.id, ursprungA: [10, 0, 0], achseA: [1, 0, 0], ursprungB: [0, 0, 0], achseB: [1, 0, 0], wert: 25, name: "Schlitten" },
    quelle: "fern",
  });
  assert.equal(zustand.value.szene.gelenke?.length, 2);

  // Über Limit 120° fahren → wird auf 90° geklemmt, und Kind C wandert durch die Kette mit!
  const cVor = zustand.value.szene.objekte.get(c.id)!;
  await bedienen("baugruppe.bewegen", { parameter: { gelenk: "Scharnier", wert: 120 }, quelle: "fern" });
  const scharnier = zustand.value.szene.gelenke!.find((g) => g.name === "Scharnier")!;
  assert.equal(scharnier.wert, 90, "Limit-Clamp auf 90°");
  const cNach = zustand.value.szene.objekte.get(c.id)!;
  assert.notDeepEqual([...cNach.platzierung], [...cVor.platzierung], "Kind C folgte der Bewegung von Scharnier A→B");

  // .3mf-Rundlauf: Speichern & Laden erhält beide Gelenke samt Wert 90° & 25 mm
  const zip = await projektSchreiben();
  const geladen = await projektLesen(zip);
  assert.equal(geladen.gelenke?.length, 2, "Gelenke überleben .3mf-Speichern/Laden");
  assert.equal(geladen.gelenke!.find((g) => g.name === "Scharnier")?.wert, 90);
  assert.equal(geladen.gelenke!.find((g) => g.name === "Schlitten")?.wert, 25);

  // 1-Undo setzt Bewegung zurück
  rueckgaengig();
  assert.equal(zustand.value.szene.gelenke!.find((g) => g.name === "Scharnier")?.wert, 0);
});

// 7. Etappe 4c: 2D-Zeichnung mit Vektor-PDF + Schnittansicht A–A (45°-Schraffur) + 0 Handle-Leaks
await test("Etappe 4c: 2D-Zeichnung PDF + Schnittansicht A–A mit 45°-Schraffur & 0 Handle-Leaks", async () => {
  await schlaf(50);
  const qh = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [40, 20, 15] } })).koerper;
  const zh = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [20, 10, -1], achse: [0, 0, 1], radius: 5, hoehe: 17 } })).koerper;
  const platte = (await kern.anfrage("boolean", { art: "abziehen", ziel: qh, werkzeuge: [zh] })).koerper;
  await kern.anfrage("freigeben", { handles: [qh, zh] });
  const sz = {
    ...leereSzene(),
    objekte: new Map<string, SzObjekt>([
      [
        "p2",
        {
          id: "p2",
          name: "Schnittplatte",
          art: "koerper",
          handle: platte,
          platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          sichtbar: true,
          gesperrt: false,
          druckbar: true,
          flaechenFarben: [],
          werkstoff: { id: "alu", name: "Aluminium (6061)", dichte: 2.7 },
        },
      ],
    ]),
  };
  laden({ szene: sz, auswahl: LEERE_AUSWAHL });
  await schlaf(50);
  const handlesVor = (await kern.anfrage("status", {})).handles;
  const z = await zeichnungErstellen(kern, sz, { blatt: "a4", ansicht: "alle4", schnitt: "y", verdeckt: true, masse: true });
  const handlesNach = (await kern.anfrage("status", {})).handles;
  assert.equal(handlesNach, handlesVor, `Keine geleakten temporären Schnitt-Handles: vorher ${handlesVor}, nachher ${handlesNach}`);
  assert.equal(z.hatSchnitt, true);
  assert.ok(z.svg.includes("Schnitt A–A") && z.svg.includes('class="schraffur"') && z.svg.includes('class="schnittlinie"'), "SVG mit Schnitt A–A, 45°-Schraffur & Schnittlinie");
  assert.ok(z.dxf.includes("SCHRAFFUR"), "DXF enthält Layer SCHRAFFUR");
  const pdfStr = new TextDecoder("latin1").decode(z.pdf);
  assert.ok(pdfStr.startsWith("%PDF-1.4\n") && pdfStr.includes("xref\n") && pdfStr.endsWith("%%EOF\n"), "Valides Vektor-PDF 1.4");
  assert.ok(z.pdf.byteLength > 1500, `PDF-Größe plausibel: ${z.pdf.byteLength} Bytes`);

  await bedienen("datei.zeichnung", { parameter: { format: "pdf", blatt: "a4", ansicht: "alle4", schnitt: "y" }, quelle: "fern" });
});

// 8. 10/10-Qualitätspaket: Edelstahl-Normteile, schräge 45°-Stützrippe, Gelenk ohne ursprungB/achseB, 2D-PDF mit 3D-Gewinde
await test("10/10-Paket: Edelstahl-Normteile mit Masse, 45°-Dreiecksrippe, Gelenk-Auto-B & 2D-PDF mit 3D-Gewinde (0 Leaks)", async () => {
  // a) Edelstahl-Werkstoff auf ISO-Schrauben/Muttern/Scheiben
  await bedienen("normteil.einfuegen", { parameter: { art: "schraube_zylinder", groesse: "M4", laenge: 12, position: [0, 0, 0] }, quelle: "fern" });
  const schraube = koerper()[0]!;
  assert.equal(schraube.werkstoff?.id, "edelstahl", "ISO-Schraube trägt Werkstoff edelstahl");
  const bom = await stuecklisteBerechnen(kern, zustand.value.szene);
  assert.ok((bom.masseGesamtG ?? 0) > 1.5, `M4×12 Edelstahl-Schraube hat Masse > 1,5 g, war ${bom.masseGesamtG}`);

  // b) Schräge 45°-Dreiecks-Stützrippe (koerper.rippe) mit 0 Handle-Leaks
  await bedienen("koerper.quader", {}, klick([0, 0, 0]), tippen(30, 10), tippen(5));
  const basis = koerper().find((o) => o.id !== schraube.id)!;
  const volVor = (await kern.anfrage("info", { handle: basis.handle })).volumen;
  await bedienen("koerper.rippe", {
    parameter: { start: [0, 5, 20], ende: [15, 5, 5], dicke: 4, hoehe: 15, richtung: [0, 0, -1], ziel: basis.id },
    quelle: "fern",
  });
  const basisNach = koerper().find((o) => o.id === basis.id)!;
  const volNach = (await kern.anfrage("info", { handle: basisNach.handle })).volumen;
  // Dreieck 15×15/2 = 112,5 mm² × 4 mm Dicke = 450 mm³
  assert.ok(Math.abs(volNach - volVor - 450) < 2, `45°-Dreiecksrippe Zuwachs ≈ 450 mm³, war ${volNach - volVor}`);

  // c) Gelenk ohne ursprungB/achseB: Teil B bleibt bei wert=0 exakt an seiner Position!
  await bedienen("koerper.quader", {}, klick([20, 0, 0]), tippen(10, 10), tippen(10));
  const arm = koerper().find((o) => o.id !== schraube.id && o.id !== basis.id)!;
  const hVor = weltHuelle(await kern.anfrage("info", { handle: arm.handle }), arm.platzierung);
  await bedienen("baugruppe.gelenk", {
    parameter: { art: "dreh", a: basis.id, b: arm.id, ursprungA: [20, 5, 5], achseA: [0, 1, 0], wert: 0, name: "AutoB" },
    quelle: "fern",
  });
  const armNach0 = koerper().find((o) => o.id === arm.id)!;
  const hNach0 = weltHuelle(await kern.anfrage("info", { handle: armNach0.handle }), armNach0.platzierung);
  assert.ok(Math.abs(hNach0.min[0] - hVor.min[0]) < 1e-4 && Math.abs(hNach0.min[2] - hVor.min[2]) < 1e-4, "Teil B bleibt bei wert=0 unverrückt");

  // d) 2D-PDF-Zeichnung mit echtem 3D-Gewinde (vereinfacht nach DIN ISO 6410 → schnell & 0 Handle-Leaks)
  zustand.value = { ...zustand.value, auswahl: LEERE_AUSWAHL };
  await bedienen("koerper.gewinde", {
    parameter: { art: "aussen", groesse: "M8", laenge: 10, basis: [50, 0, 0], achse: [0, 0, 1] },
    quelle: "fern",
  });
  await schlaf(50);
  const h0 = (await kern.anfrage("status", {})).handles;
  const t0 = performance.now();
  const zPdf = await zeichnungErstellen(kern, zustand.value.szene, { blatt: "a4", ansicht: "alle4", schnitt: "y", verdeckt: true, masse: true });
  const dauerMs = performance.now() - t0;
  const h1 = (await kern.anfrage("status", {})).handles;
  assert.equal(h1, h0, `0 Handle-Leaks nach 2D-Zeichnung mit 3D-Gewinde: vorher ${h0}, nachher ${h1}`);
  const zeitFaktor = Number(process.env.FORMWERK_ZEITFAKTOR) || 1;
  assert.ok(dauerMs < 15_000 * zeitFaktor, `2D-Zeichnung mit 3D-Gewinde schnell (${dauerMs.toFixed(0)} ms)`);
  assert.ok(new TextDecoder("latin1").decode(zPdf.pdf).startsWith("%PDF-1.4\n"), "Gültiges PDF mit 3D-Gewinde");
});

console.log(`\nAlle ${n} Voll-CAD-Marathon-Tests (${kernArt}) bestanden.`);
process.exit(0);
