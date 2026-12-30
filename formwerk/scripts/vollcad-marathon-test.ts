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
import { blechAbwicklungDateien } from "../src/werkzeuge/blech.ts";
import { massenEigenschaftenBerechnen, stuecklisteBerechnen, stuecklisteCsv, stuecklisteJson, stuecklisteMarkdown } from "../src/werkzeuge/stueckliste.ts";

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
  const ohneWerkstoff = JSON.parse(stuecklisteJson(await stuecklisteBerechnen(kern, zustand.value.szene)));
  assert.equal(ohneWerkstoff.positionen[0].einzelMasseG, null);
  assert.equal(ohneWerkstoff.positionen[0].gesamtMasseG, null);
  assert.equal(ohneWerkstoff.masseGesamtG, null);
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

  const text = stuecklisteJson(bom);
  const json = JSON.parse(text);
  assert.equal(text, JSON.stringify(json, null, 2) + "\n");
  assert.equal(stuecklisteJson(bom), text);
  assert.deepEqual(json, bom, "Zahlen und Objekt-IDs bleiben unverändert");
  assert.deepEqual(Object.keys(json), ["positionen", "teileGesamt", "volumenGesamtCm3", "masseGesamtG"]);
  const teil = json.positionen[0];
  assert.deepEqual(Object.keys(teil), ["pos", "name", "anzahl", "masseMm", "volumenCm3", "werkstoffName", "einzelMasseG", "gesamtMasseG", "objektIds"]);
  const volumen = (20 * 10 * 15) / 1000; // mm³ → cm³
  const masse = volumen * 2.7; // Aluminium, g/cm³
  assert.equal(json.teileGesamt, 3);
  assert.deepEqual(teil.objektIds, [q.id]);
  for (const [i, mass] of [20, 10, 15].entries()) assert.ok(nahe(teil.masseMm[i], mass, 1e-3));
  assert.ok(nahe(teil.volumenCm3, volumen, 1e-3) && nahe(json.volumenGesamtCm3, 3 * volumen, 1e-3));
  assert.ok(teil.einzelMasseG !== null && teil.gesamtMasseG !== null && json.masseGesamtG !== null);
  assert.ok(nahe(teil.einzelMasseG, masse, 1e-3) && nahe(teil.gesamtMasseG, 3 * masse, 1e-3));
  assert.ok(nahe(json.masseGesamtG, 3 * masse, 1e-3));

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

await test("8) 2D-Zeichnung v3 (Werkstatt-Profi): Mittellinien, Bohrungs-Ø, eigene Maße, Detail Z, Stückliste & Ballons", async () => {
  await schlaf(50);
  // Platte 60×40×10 mit 2 Durchgangsbohrungen Ø6 + zweiter Block daneben (für Stückliste & Ballons)
  const q1 = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [60, 40, 10] } })).koerper;
  const bohr1 = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [15, 20, -2], achse: [0, 0, 1], radius: 3, hoehe: 14 } })).koerper;
  const bohr2 = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [45, 20, -2], achse: [0, 0, 1], radius: 3, hoehe: 14 } })).koerper;
  const gelocht = (await kern.anfrage("boolean", { art: "abziehen", ziel: q1, werkzeuge: [bohr1, bohr2] })).koerper;
  const q2 = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [70, 10, 0], groesse: [15, 15, 20] } })).koerper;
  await kern.anfrage("freigeben", { handles: [q1, bohr1, bohr2] });
  const eins = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const sz = {
    ...leereSzene(),
    objekte: new Map<string, SzObjekt>([
      ["p1", { id: "p1", name: "Grundplatte", art: "koerper", handle: gelocht, platzierung: [...eins], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }],
      ["p2", { id: "p2", name: "Anschlagblock", art: "koerper", handle: q2, platzierung: [...eins], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }],
    ]),
  };

  // a) 4-Tafel-Zeichnung mit automatischen Mittellinien, Bohrungs-Ø (2× Ø6), eigenen Maßen, Stückliste & Ballons
  const z1 = await zeichnungErstellen(kern, sz, {
    blatt: "a4",
    ansicht: "alle4",
    stueckliste: true,
    ballons: true,
    eigeneMasse: [
      { art: "abstand", ansicht: "oben", von: [-15, 0], bis: [15, 0], versatz: 8 },
      { art: "hinweis", ansicht: "oben", punkt: [15, 0], text: "Passung H7" },
    ],
  });
  assert.ok(z1.hatStueckliste, "Stücklisten-Tabelle auf Blatt");
  assert.ok(z1.ballonsAnzahl >= 2, `Mindestens 2 Positions-Ballons (ist ${z1.ballonsAnzahl})`);
  assert.ok(z1.bohrungenAnzahl >= 2, `Mindestens 2 erkannte Bohrungen (ist ${z1.bohrungenAnzahl})`);
  assert.ok(z1.svg.includes('class="mittellinien"'), "SVG enthält Mittellinien");
  assert.ok(z1.svg.includes("2× Ø6"), "SVG gruppiert die beiden Ø6-Bohrungen als 2× Ø6");
  assert.ok(z1.svg.includes("Passung H7"), "SVG enthält eigenen Werkstatt-Hinweis");
  assert.ok(z1.svg.includes('id="stueckliste"'), "SVG enthält Stücklisten-Tabelle");
  assert.ok(z1.svg.includes('class="ballons"'), "SVG enthält Positions-Ballons");
  assert.ok(z1.dxf.includes("MITTELLINIE") && z1.dxf.includes("STUECKLISTE") && z1.dxf.includes("CIRCLE"), "DXF enthält Layer MITTELLINIE, STUECKLISTE und CIRCLE");
  const pdfTxt = new TextDecoder("latin1").decode(z1.pdf);
  assert.ok(pdfTxt.startsWith("%PDF-1.4\n") && pdfTxt.includes("Passung H7"), "Vektor-PDF enthält Hinweis und ist gültig");

  // b) Detail-Ausschnitt Detail Z (2:1)
  const zDet = await zeichnungErstellen(kern, sz, {
    blatt: "a4",
    ansicht: "alle4",
    detail: { ansicht: "oben", mitte: [-15, 0], radius: 10, faktor: 2, titel: "Z" },
  });
  assert.ok(zDet.hatDetail, "Detail-Ausschnitt aktiv");
  assert.ok(zDet.svg.includes('class="detail-marke"') && zDet.svg.includes('class="detail-rahmen"'), "SVG enthält Detail-Markierung und Detail-Kreisrahmen");
  assert.ok(zDet.svg.includes("Detail Z ("), "SVG enthält Detail-Titel mit echtem Maßstab");
  assert.ok(zDet.dxf.includes("DETAIL"), "DXF enthält Layer DETAIL");
  await kern.anfrage("freigeben", { handles: [gelocht, q2] });
});

await test("9) Etappe 9 Baugruppen-Profi (Loch-auf-Loch, Bewegungskopplung) & Normteile 2.0", async () => {
  await schlaf(50);
  // a) Loch-auf-Loch-Ausrichtung über flaecheA / flaecheB
  const eins = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const pARoh = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [30, 30, 10] } })).koerper;
  const lA = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [10, 10, -2], achse: [0, 0, 1], radius: 3, hoehe: 14 } })).koerper;
  const pA = (await kern.anfrage("boolean", { art: "abziehen", ziel: pARoh, werkzeuge: [lA] })).koerper;
  const pBRoh = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [30, 30, 10] } })).koerper;
  const lB = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [15, 15, -2], achse: [0, 0, 1], radius: 3, hoehe: 14 } })).koerper;
  const pB = (await kern.anfrage("boolean", { art: "abziehen", ziel: pBRoh, werkzeuge: [lB] })).koerper;
  await kern.anfrage("freigeben", { handles: [pARoh, lA, pBRoh, lB] });

  const iA = await kern.anfrage("info", { handle: pA });
  const iB = await kern.anfrage("info", { handle: pB });
  const zylA = iA.flaechen.find((f) => f.typ === "zylinder")!;
  const zylB = iB.flaechen.find((f) => f.typ === "zylinder")!;
  const mBStart = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 60, 30, 25, 1];
  laden({
    szene: {
      ...leereSzene(),
      objekte: new Map<string, SzObjekt>([
        ["plA", { id: "plA", name: "Platte A", art: "koerper", handle: pA, platzierung: [...eins], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }],
        ["plB", { id: "plB", name: "Platte B", art: "koerper", handle: pB, platzierung: mBStart, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }],
      ]),
    },
    auswahl: LEERE_AUSWAHL,
  });

  await bedienen("baugruppe.gelenk", {
    parameter: { art: "dreh", a: "plA", b: "plB", flaecheA: zylA.tag, flaecheB: zylB.tag },
    quelle: "fern",
  });
  const plBNach = zustand.value.szene.objekte.get("plB")!;
  // Bohrung in B war lokal bei [15, 15, 5]; nach Loch-auf-Loch muss sie in Welt bei [10, 10, 5] liegen
  const m = plBNach.platzierung;
  const bxW = m[0] * 15 + m[4] * 15 + m[8] * 5 + m[12];
  const byW = m[1] * 15 + m[5] * 15 + m[9] * 5 + m[13];
  const bzW = m[2] * 15 + m[6] * 15 + m[10] * 5 + m[14];
  assert.ok(Math.hypot(bxW - 10, byW - 10, bzW - 5) < 1e-4, `Loch-auf-Loch ausgerichtet: [${bxW}, ${byW}, ${bzW}] vs [10, 10, 5]`);

  // b) Bewegungskopplung (Zahnrad 1:2 gegenläufig & Spindel 8 mm/360°) + 1-Undo
  const qC = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 10, 10] } })).koerper;
  const qD = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 10, 10] } })).koerper;
  const mapCD = new Map(zustand.value.szene.objekte);
  mapCD.set("zC", { id: "zC", name: "Zahnrad 2", art: "koerper", handle: qC, platzierung: [...eins], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] });
  mapCD.set("sD", { id: "sD", name: "Schlitten", art: "koerper", handle: qD, platzierung: [...eins], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] });
  laden({ szene: { ...zustand.value.szene, objekte: mapCD }, auswahl: LEERE_AUSWAHL });

  const g1 = zustand.value.szene.gelenke![0];
  await bedienen("baugruppe.gelenk", {
    parameter: { art: "dreh", a: "plA", b: "zC", ursprungA: [30, 0, 0], achseA: [0, 0, 1], ursprungB: [0, 0, 0], achseB: [0, 0, 1], name: "G2" },
    quelle: "fern",
  });
  await bedienen("baugruppe.gelenk", {
    parameter: { art: "schiebe", a: "plA", b: "sD", ursprungA: [0, 0, 0], achseA: [1, 0, 0], ursprungB: [0, 0, 0], achseB: [1, 0, 0], kopplung: { quelle: g1.id, faktor: 8 / 360 }, name: "G3" },
    quelle: "fern",
  });
  await bedienen("baugruppe.koppeln", {
    parameter: { gelenk: "G2", quelle: g1.id, faktor: -0.5 },
    quelle: "fern",
  });
  await bedienen("baugruppe.bewegen", { parameter: { gelenk: g1.id, wert: 90 }, quelle: "fern" });
  const gListe = zustand.value.szene.gelenke!;
  assert.equal(gListe.find((x) => x.name === "G2")!.wert, -45, "Zahnrad-Kopplung -0.5 × 90° = -45°");
  assert.ok(Math.abs(gListe.find((x) => x.name === "G3")!.wert - 2) < 1e-6, "Spindel-Kopplung 90° × 8/360 = 2 mm");
  assert.ok(Math.abs(zustand.value.szene.objekte.get("sD")!.platzierung[12] - 2) < 1e-6, "Schlitten um 2 mm verschoben");
  rueckgaengig();
  assert.equal(zustand.value.szene.gelenke!.find((x) => x.name === "G2")!.wert, 0, "1-Undo setzt gekoppeltes Gelenk zurück");

  // c) Normteile 2.0: alle 5 neuen Arten + Komponenten-Instanzierung + 0 Handle-Leaks
  laden({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });
  await schlaf(50);
  const hStart = (await kern.anfrage("status", {})).handles;
  await bedienen("normteil.einfuegen", { parameter: { art: "einschmelzmutter", groesse: "M3", position: [0, 0, 0] }, quelle: "fern" });
  await bedienen("normteil.einfuegen", { parameter: { art: "einschmelzmutter", groesse: "M3", position: [20, 0, 0] }, quelle: "fern" });
  await bedienen("normteil.einfuegen", { parameter: { art: "nema", groesse: "NEMA17", laenge: 40, position: [60, 0, 0] }, quelle: "fern" });
  await bedienen("normteil.einfuegen", { parameter: { art: "linearfuehrung", groesse: "MGN12H", laenge: 150, position: [120, 0, 0] }, quelle: "fern" });
  await bedienen("normteil.einfuegen", { parameter: { art: "gt2_riemenscheibe", groesse: "20T", position: [160, 0, 0] }, quelle: "fern" });
  await bedienen("normteil.einfuegen", { parameter: { art: "hammermutter", groesse: "2020-M4", position: [200, 0, 0] }, quelle: "fern" });

  const alleObj = [...zustand.value.szene.objekte.values()];
  const kListe = alleObj.filter((o): o is Extract<SzObjekt, { art: "koerper" }> => o.art === "koerper");
  const iListe = alleObj.filter((o) => o.art === "instanz");
  assert.equal(kListe.length, 5, "5 verschiedene Normteil-Körper erzeugt");
  assert.equal(iListe.length, 1, "Zweite Einschmelzmutter als verknüpfte Instanz erzeugt");
  const nemaObj = kListe.find((o) => o.name === "NEMA17×40")!;
  const mgnObj = kListe.find((o) => o.name === "MGN12H×150")!;
  const gt2Obj = kListe.find((o) => o.name === "GT2 20T")!;
  const emObj = kListe.find((o) => o.name.startsWith("Heat-Set M3"))!;
  assert.equal(emObj.werkstoff?.id, "messing", "Einschmelzmutter hat Werkstoff Messing");
  const iNema = await kern.anfrage("info", { handle: nemaObj.handle });
  assert.ok(Math.abs(iNema.max[0] - iNema.min[0] - 42.3) < 0.05, "NEMA17 Breite 42,3 mm");
  const iMgn = await kern.anfrage("info", { handle: mgnObj.handle });
  assert.ok(Math.abs(iMgn.max[2] - iMgn.min[2] - 13) < 0.05, "MGN12H Gesamthöhe 13 mm");
  const iGt2 = await kern.anfrage("info", { handle: gt2Obj.handle });
  assert.ok(iGt2.gueltig && iGt2.volumen > 500, "GT2 20T gültiger Körper");

  const hEnde = (await kern.anfrage("status", {})).handles;
  assert.equal(hEnde - hStart, 5, `Exakt 5 neue Handles (0 Zwischen-Leaks): ${hEnde - hStart}`);
});

// 10. Etappe 10: Blech-Profi (Basisblech, Kanten-Flansch 90° + Bohrung, 1:1-Abwicklung mit K-Faktor, 3D-Flachkörper, DXF/SVG, 1-Undo)
await test("10) Etappe 10 Blech-Profi: Basisblech, Kanten-Flansch, Loch im Schenkel & 1:1-Abwicklung (DXF/SVG + 3D + 1-Undo)", async () => {
  laden({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });
  await schlaf(50);

  await bedienen("blech.basis", { parameter: { breite: 80, tiefe: 50, dicke: 2, werkstoff: "alu" }, quelle: "fern" });
  const blech1 = [...zustand.value.szene.objekte.values()][0] as Extract<SzObjekt, { art: "koerper" }>;
  assert.ok(blech1 && blech1.werkstoff?.id === "alu", "Basisblech in Alu erstellt");

  const info0 = await kern.anfrage("info", { handle: blech1.handle });
  const kRechts = info0.kanten.find((e) => e.typ === "linie" && Math.abs(e.mitte[0] - 80) < 1e-3 && Math.abs(e.mitte[2] - 2) < 1e-3 && Math.abs(e.laenge - 50) < 1e-3)!;
  const kLinks = info0.kanten.find((e) => e.typ === "linie" && Math.abs(e.mitte[0]) < 1e-3 && Math.abs(e.mitte[2] - 2) < 1e-3 && Math.abs(e.laenge - 50) < 1e-3)!;
  assert.ok(kRechts && kLinks, "Beide gegenüberliegende Blechkanten gefunden");

  // Zwei Kanten-Flansche in 1 Befehl (U-Bügel: 2 × 90°, R=2, Schenkel=20)
  await bedienen("blech.flansch", {
    parameter: { koerper: blech1.id, kanten: [kRechts.tag, kLinks.tag], laenge: 20, winkel: 90, radius: 2, position: "biegungAussen" },
    quelle: "fern",
  });
  const uBuegel = zustand.value.szene.objekte.get(blech1.id) as Extract<SzObjekt, { art: "koerper" }>;
  const infoU = await kern.anfrage("info", { handle: uBuegel.handle });
  assert.ok(infoU.gueltig && Math.abs(infoU.max[2] - 24) < 0.05, `U-Bügel Höhe=${infoU.max[2]} erwartet 24`);

  // Bohrung Ø 8 mm quer durch den rechten 90°-Schenkel (bei Y=25, Z=14)
  const bohrer = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [75, 25, 14], achse: [1, 0, 0], radius: 4, hoehe: 15 } })).koerper;
  const gelocht = (await kern.anfrage("boolean", { art: "abziehen", ziel: uBuegel.handle, werkzeuge: [bohrer] })).koerper;
  await kern.anfrage("freigeben", { handles: [bohrer] });
  const mapG = new Map(zustand.value.szene.objekte);
  mapG.set(uBuegel.id, { ...uBuegel, handle: gelocht });
  laden({ szene: { ...zustand.value.szene, objekte: mapG }, auswahl: { objekte: [uBuegel.id], teile: [] } });

  // 1:1-Abwicklung (K = 0.44) als 3D-Körper + DXF/SVG
  await bedienen("blech.abwickeln", { parameter: { koerper: uBuegel.id, kFaktor: 0.44, alsKoerper: true, format: "dxf" }, quelle: "fern" });
  const alle = [...zustand.value.szene.objekte.values()];
  assert.equal(alle.length, 2, "Original-U-Bügel + abgewickelter 3D-Flachkörper in Szene");
  const abwErg = await kern.anfrage("blechAbwickeln", { koerper: gelocht, kFaktor: 0.44, alsKoerper: false });
  const sollBA = (Math.PI / 2) * (2 + 0.44 * 2);
  const sollLang = 80 + 2 * sollBA + 2 * 20;
  assert.equal(abwErg.biegelinien.length, 2, "2 Biegelinien am U-Bügel");
  assert.equal(abwErg.loecher.length, 1, "Bohrung im abgekanteten Schenkel in Abwicklung erhalten");
  assert.ok(Math.abs(Math.max(abwErg.breite, abwErg.hoehe) - sollLang) < 0.1, `Gestreckte Länge=${Math.max(abwErg.breite, abwErg.hoehe)} vs ${sollLang}`);

  const { dxf, svg } = blechAbwicklungDateien(abwErg, "U-Bügel");
  assert.ok(dxf.includes("AUSSENKONTUR") && dxf.includes("INNENKONTUR") && dxf.includes("BIEGELINIE_OBEN") && dxf.includes("CIRCLE"), "1:1-DXF enthält Layer & CIRCLE");
  assert.ok(svg.includes('id="aussenkontur"') && svg.includes('id="innenkontur"') && svg.includes('id="biegelinien"') && svg.includes("mm"), "1:1-SVG enthält Gruppen & Millimeter-Maßstab");

  rueckgaengig();
  assert.equal(zustand.value.szene.objekte.size, 1, "1-Undo entfernt 3D-Abwicklungskörper wieder");
});

// 11. Etappe 11: 2D-Zeichnungen v4 (Winkel, Radius + ISO-Passung H7, Allgemeintoleranz, Oberfläche) & Masseneigenschaften/Trägheitsmomente
await test("11) Etappe 11 2D-Zeichnungen v4 & Masseneigenschaften (Trägheitsmomente + Satz von Steiner)", async () => {
  laden({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });
  await schlaf(50);

  // Alu-Quader 10 × 20 × 30 mm (ρ = 2,7 g/cm³ → m = 16,2 g; Ixx = 1755, Iyy = 1350, Izz = 675 g·mm²)
  const q1 = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 20, 30] } })).koerper;
  const eins = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const map1 = new Map<string, SzObjekt>();
  map1.set("q1", {
    id: "q1",
    name: "Alu-Block",
    art: "koerper",
    handle: q1,
    platzierung: eins,
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    flaechenFarben: [],
    werkstoff: { id: "alu", dichte: 2.7, name: "Aluminium (6061)" },
  });
  laden({ szene: { ...leereSzene(), objekte: map1 }, auswahl: { objekte: ["q1"], teile: [] } });

  const eig1 = await massenEigenschaftenBerechnen(kern, zustand.value.szene, ["q1"]);
  assert.ok(Math.abs(eig1.volumenMm3 - 6000) < 1e-3, `Volumen=${eig1.volumenMm3}`);
  assert.ok(Math.abs(eig1.oberflaecheMm2 - 2200) < 1e-2, `Oberfläche=${eig1.oberflaecheMm2}`);
  assert.ok(eig1.masseG !== null && Math.abs(eig1.masseG - 16.2) < 1e-3, `Masse=${eig1.masseG}`);
  assert.ok(Math.abs(eig1.schwerpunkt[0] - 5) < 1e-3 && Math.abs(eig1.schwerpunkt[1] - 10) < 1e-3 && Math.abs(eig1.schwerpunkt[2] - 15) < 1e-3);
  assert.ok(Math.abs(eig1.traegheitGMm2[0] - 1755) < 0.5, `Ixx=${eig1.traegheitGMm2[0]} erwartet 1755`);
  assert.ok(Math.abs(eig1.traegheitGMm2[1] - 1350) < 0.5, `Iyy=${eig1.traegheitGMm2[1]} erwartet 1350`);
  assert.ok(Math.abs(eig1.traegheitGMm2[2] - 675) < 0.5, `Izz=${eig1.traegheitGMm2[2]} erwartet 675`);

  // Zweiten identischen Block bei +20 mm in X hinzufügen → Steiner-Anteil für Iyy & Izz: 2 × (16.2 × 10²) = +3240 g·mm²
  const q2 = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 20, 30] } })).koerper;
  const shiftX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 0, 0, 1];
  const map2 = new Map(zustand.value.szene.objekte);
  map2.set("q2", {
    id: "q2",
    name: "Alu-Block 2",
    art: "koerper",
    handle: q2,
    platzierung: shiftX,
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    flaechenFarben: [],
    werkstoff: { id: "alu", dichte: 2.7, name: "Aluminium (6061)" },
  });
  laden({ szene: { ...zustand.value.szene, objekte: map2 }, auswahl: LEERE_AUSWAHL });
  const eig2 = await massenEigenschaftenBerechnen(kern, zustand.value.szene);
  assert.ok(Math.abs(eig2.schwerpunkt[0] - 15) < 1e-3, `Gesamtschwerpunkt X=${eig2.schwerpunkt[0]} erwartet 15`);
  assert.ok(Math.abs(eig2.traegheitGMm2[0] - 2 * 1755) < 1.0, `Gesamt-Ixx=${eig2.traegheitGMm2[0]} erwartet 3510`);
  assert.ok(Math.abs(eig2.traegheitGMm2[1] - (2 * 1350 + 3240)) < 1.0, `Gesamt-Iyy=${eig2.traegheitGMm2[1]} erwartet 5940`);
  assert.ok(Math.abs(eig2.traegheitGMm2[2] - (2 * 675 + 3240)) < 1.0, `Gesamt-Izz=${eig2.traegheitGMm2[2]} erwartet 4590`);

  // Befehl messen.eigenschaften per Fern ausführen
  await bedienen("messen.eigenschaften", { parameter: { umfang: "sichtbar" }, quelle: "fern" });

  // 2D-Zeichnung v4: Toleranzen, Winkelmaß, Radius-/Ø-Maß mit H7, Allgemeintoleranz & Oberfläche
  const z4 = await zeichnungErstellen(kern, zustand.value.szene, {
    blatt: "a4",
    ansicht: "vorne",
    allgemeintoleranz: "ISO 2768-mK",
    oberflaeche: "Ra 3,2",
    eigeneMasse: [
      { art: "abstand", ansicht: "vorne", von: [-15, -15], bis: [15, -15], versatz: -6, toleranz: "±0,1" },
      { art: "winkel", ansicht: "vorne", scheitel: [0, 0], schenkelA: [10, 0], schenkelB: [7.071, 7.071], radius: 8 },
      { art: "radius", ansicht: "vorne", mitte: [0, 0], punkt: [5, 0], typ: "D", toleranz: "H7" },
    ],
  });
  assert.ok(z4.svg.includes("ISO 2768-mK") && z4.svg.includes("Ra 3,2"), "Schriftfeld zeigt Allgemeintoleranz & Oberfläche");
  assert.ok(z4.svg.includes("±0,1") && z4.svg.includes("45°") && z4.svg.includes("Ø10 H7"), "SVG zeigt Abstandstoleranz, Winkel 45° & Passung Ø10 H7");
  assert.ok(z4.dxf.includes("ISO 2768-mK") && z4.dxf.includes("Ø10 H7") && z4.dxf.includes("45°"), "DXF enthält Toleranzen & Winkel");
  assert.ok(z4.pdf.length > 1500, "Vektor-PDF v4 erzeugt");
});

console.log(`\nAlle ${n} Voll-CAD-Marathon-Tests (${kernArt}) bestanden.`);
process.exit(0);
