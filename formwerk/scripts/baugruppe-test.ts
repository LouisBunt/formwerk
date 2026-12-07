// Große Baugruppen (1.1): Info-Speicher nach Größe und Hüllen-Vorfilter, Ortssuche mit 300 Körpern
// ohne O(n)-Kern-Anfragen, Speichern ohne Slicer-Netz für unbearbeitete Importe, STEP-Struktur (Namen, Baugruppen,
// gemeinsame Geometrie) aus selbst gebauten Baugruppen-Dateien. Sollwerte analytisch (Quader, Lagen der Instanzen).
//   node scripts/baugruppe-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { infoBelegt, INFO_BUDGET, infoFertig, infoMerken, infosVergessen, infoVon, huelleMelden, lokaleHuelleFertig, ausserhalbWelt } from "../src/app/infos.ts";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { k, kernSetzen, laden, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { meldung } from "../src/befehle/rahmen.ts";
import { befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { StapelErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren, fehlerBild, type FernKontext } from "../src/fern/verteiler.ts";
import { dateiImportieren } from "../src/import/ablauf.ts";
import { baugruppeZuordnen } from "../src/import/baugruppe.ts";
import { dreimfLesen } from "../src/import/dreimf.ts";
import { explosionAnwenden } from "../src/baugruppe/explosion.ts";
import { instanzBlaetter } from "../src/szene/komponenten.ts";
import { zeichnungErstellen } from "../src/export/zeichnung.ts";
import { drehung } from "../src/werkzeuge/mathe.ts";
import { entschluesseln, stepStrukturLesen } from "../src/import/step-struktur.ts";
import type { Art, Handle, Info, KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import { leereSzene, mitObjekt, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden, EINS, matMal, verschiebung } from "../src/werkzeuge/mathe.ts";
import { baugruppeSchreiben, type Knoten } from "./step-baugruppe.ts";
import { zeitGrenze } from "./zeitbudget.ts";
import { konvexNetz, quaderNetz } from "../src/werkzeuge/huellkoerper.ts";
import { GROB_ZELLEN, grobIndizes } from "../src/app/ansicht/detailstufe.ts";
import { rueckgaengig } from "../src/app/zustand.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden();
// Zählt Kern-Anfragen je Art (Kern-Anfragen pro Aktion sind die Messgröße – Zeiten schwanken unter Last)
const zaehler = new Map<string, number>();
const zaehlen = <T>(f: () => Promise<T>) => async (): Promise<{ wert: T; anfragen: Map<string, number> }> => {
  zaehler.clear();
  const wert = await f();
  return { wert, anfragen: new Map(zaehler) };
};
// Info, deren Kantenenden um (d, d, d) neben den Ecken der Datei liegen – so liefert der Kern echte Exporte (Fusion:
// Ecken bis zur Unsicherheit 0,01 mm neben ihren Kurven, der Kern rechnet die Kantenenden auf der Kurve)
const versetzt = (i: Info, d: number): Info => ({ ...i, kanten: i.kanten.map((k) => ({ ...k, a: k.a.map((x) => x + d) as Vec3, b: k.b.map((x) => x + d) as Vec3 })) });
// infoVersatz ≠ 0: die App sieht alle Kantenenden so weit neben den Ecken der Datei (Zuordnung scheitern lassen)
let infoVersatz = 0;
kernSetzen({
  anfrage: (art: Art, d: never, o: never) => {
    zaehler.set(art, (zaehler.get(art) ?? 0) + 1);
    const r = roh.anfrage(art, d, o);
    return art === "info" && infoVersatz ? (r as Promise<Info>).then((i) => versetzt(i, infoVersatz)) : r;
  },
} as KernV2);
katalogAnmelden();
if (!befehl("datei.importieren")) befehlAnmelden({ id: "datei.importieren", name: "Importieren", suchbegriffe: ["import"], gruppe: "datei", typ: "werkzeug", kategorie: "bearbeiten", symbol: "⇩", beschreibung: "Dateien einfügen" });
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
regionenStarten();
(await import("../src/app/ebenen.ts")).ebenenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
methodenStapelAnmelden();
(await import("../src/werkzeuge/huellkoerper.ts")).huellkoerperAnmelden();
(await import("../src/erzeuger/inlay/befehl.ts")).inlayAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
// Ein schon geplantes Kern-Aufräumen der App abwarten: es gibt alles frei, was nicht in Szene oder Verlauf steht – frisch
// gebaute Handles also erst danach bauen und sofort laden (die Testhandles laufen am Zähler offener Anfragen vorbei)
const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Importe laufen über k() (gezählt): das Aufräumen wartet dann auf die Antwort – am Zähler vorbei räumte es unter Last
// die frisch importierten Handles weg, bevor laden() sie kannte („Shape-Handle unbekannt“)
async function ruhe() {
  for (let i = 0; i < 3; i++) await schlaf(120);
}
const nah = (ist: number, soll: number, tol = 1e-6, was = "") => assert.ok(Math.abs(ist - soll) <= tol, `${was}: ${ist} ≠ ${soll}`);
const nahVec = (ist: readonly number[], soll: readonly number[], tol = 1e-6, was = "") => ist.forEach((v, i) => nah(v, soll[i], tol, `${was}[${i}]`));
const kontext = (): FernKontext => ({ methode: "test", signal: new AbortController().signal, client: { id: 1, name: "test", cwd: null }, zeitlimitMs: 0 });
const stapel = async (p: Record<string, unknown>) => (await ausfuehren("stapel.ausfuehren", p, kontext())) as StapelErgebnis;
const quader = async (a: Vec3, ecke: Vec3 = [0, 0, 0]) => (await roh.anfrage("primitiv", { def: { art: "quader", ecke, groesse: a } })).koerper;
const koerper = (id: string, handle: Handle, mehr: Partial<SzObjekt> = {}): SzObjekt => ({ id, name: id, art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...mehr }) as SzObjekt;
// Welt-Hülle (Ecken der lokalen Kern-Hülle durch die Platzierung) – für Quader in achsparalleler Lage genau
async function weltBox(o: SzObjekt): Promise<{ min: Vec3; max: Vec3 }> {
  const i = await roh.anfrage("info", { handle: (o as { handle: Handle }).handle });
  const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map((b) => anwenden(o.platzierung, [b & 1 ? i.max[0] : i.min[0], b & 2 ? i.max[1] : i.min[1], b & 4 ? i.max[2] : i.min[2]]));
  return { min: [0, 1, 2].map((a) => Math.min(...ecken.map((e) => e[a]))) as Vec3, max: [0, 1, 2].map((a) => Math.max(...ecken.map((e) => e[a]))) as Vec3 };
}

// ══ Info-Speicher ═══════════════════════════════════════════════════════════════════════════════════════════

await test("Info-Speicher nach Größe: 600 Körper bleiben alle gemerkt (früher 256), Hülle aus der Info ist genau", async () => {
  infosVergessen();
  const hs: Handle[] = [];
  for (let i = 0; i < 600; i++) hs.push(await quader([1, 1, 1], [i * 2, 0, 0]));
  for (const h of hs) await infoVon(h);
  assert.ok(hs.every((h) => infoFertig(h)), "jede Info ist noch da");
  const b = infoBelegt();
  assert.equal(b.eintraege, 600);
  // Quader: 6 Flächen + 12 Kanten + 1 je Info
  assert.equal(b.gewicht, 600 * 19);
  assert.ok(b.gewicht <= INFO_BUDGET);
  const x = lokaleHuelleFertig(hs[7])!;
  nahVec(x.min, [14, 0, 0], 1e-6, "min");
  nahVec(x.max, [15, 1, 1], 1e-6, "max");
  assert.equal(x.toleranz, 0);
  // Ein Netz (ungenauer) ersetzt die genaue Hülle nicht; umgekehrt schon
  huelleMelden(hs[7], { min: [0, 0, 0], max: [1, 1, 1], toleranz: 0.01 });
  nahVec(lokaleHuelleFertig(hs[7])!.min, [14, 0, 0], 1e-9, "bleibt genau");
  huelleMelden(999_999, { min: [0, 0, 0], max: [1, 1, 1], toleranz: 0.01 });
  huelleMelden(999_999, { min: [0, 0, 0], max: [2, 2, 2] });
  nahVec(lokaleHuelleFertig(999_999)!.max, [2, 2, 2], 1e-9, "genau ersetzt Netz");
});

await test("Info-Speicher: infoMerken („In Körper umwandeln“) zählt ins Budget und füllt den Hüllen-Speicher", async () => {
  infosVergessen();
  const h = await quader([3, 4, 5], [10, 0, 0]);
  const i = await roh.anfrage("info", { handle: h });
  infoMerken(h, i);
  assert.equal(infoFertig(h), i);
  // Quader: 6 Flächen + 12 Kanten + 1
  assert.deepEqual([infoBelegt().eintraege, infoBelegt().gewicht], [1, 19]);
  const x = lokaleHuelleFertig(h)!;
  nahVec(x.min, [10, 0, 0], 1e-6, "min");
  nahVec(x.max, [13, 4, 5], 1e-6, "max");
  assert.equal(x.toleranz, 0);
  // infoVon gibt die gemerkte Info zurück (dasselbe Objekt, kein zweiter Kern-Lauf); doppelt merken zählt einmal
  assert.equal(await infoVon(h), i);
  infoMerken(h, i);
  assert.equal(infoBelegt().gewicht, 19);
});

await test("Hüllen-Vorfilter in Weltlage: gedreht und verschoben, mit Rand und Netz-Toleranz", () => {
  // Quader 0…10 × 0…2 × 0…2, 90° um Z gedreht und um (100, 0, 0) verschoben → Welt x 98…100, y 0…10
  const m: Matrix4 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1];
  const b = { min: [0, 0, 0] as Vec3, max: [10, 2, 2] as Vec3 };
  assert.equal(ausserhalbWelt(b, m, [[99, 5, 1]], 0), false);
  assert.equal(ausserhalbWelt(b, m, [[97.9, 5, 1]], 0), true);
  assert.equal(ausserhalbWelt(b, m, [[97.9, 5, 1]], 0.2), false, "Rand");
  assert.equal(ausserhalbWelt({ ...b, toleranz: 0.2 }, m, [[97.9, 5, 1]], 0), false, "Netz-Toleranz");
  assert.equal(ausserhalbWelt(b, m, [[99, 5, 1], [99, 11, 1]], 0), true, "ein Punkt draußen reicht");
});

// ══ Ortssuche mit vielen Körpern ════════════════════════════════════════════════════════════════════════════

// 300 Würfel 10 mm im Raster 20 mm (15 × 20), wie eine Baugruppe aus vielen Teilen
async function vieleWuerfel(anzahl = 300): Promise<{ szene: Szene; ids: string[] }> {
  await ruhe();
  let szene = leereSzene();
  const ids: string[] = [];
  const h = await quader([10, 10, 10]);
  for (let i = 0; i < anzahl; i++) {
    // eigene Handles (Baugruppen ohne gemeinsame Geometrie) – sonst prüfte der Test nur ein Handle
    const hi = i === 0 ? h : await quader([10, 10, 10]);
    const id = `w${i}`;
    szene = mitObjekt(szene, koerper(id, hi, { platzierung: verschiebung([(i % 15) * 20, Math.floor(i / 15) * 20, 0]) }));
    ids.push(id);
  }
  return { szene, ids };
}

await test("Zylinder per „@x,y,z“ auf einem von 300 Körpern: Kern-Info nur für den Kandidaten (vorher 300 je Schritt)", async () => {
  const { szene } = await vieleWuerfel();
  laden(alsZustand(szene));
  // wie nach dem Import bzw. dem Zeichnen: Hüllen bekannt
  infosVergessen();
  for (const o of szene.objekte.values()) await infoVon((o as { handle: Handle }).handle);
  // Würfel 37: Spalte 7, Zeile 2 → Oberseite z = 10 bei (145, 45)
  const lauf = zaehlen(() => stapel({ schritte: [{ befehl: "koerper.zylinder", antworten: ["@145,45,10", "2", "5"] }] }));
  const t0 = performance.now();
  const { wert, anfragen } = await lauf();
  const ms = performance.now() - t0;
  assert.equal(wert.ok, true, JSON.stringify(wert).slice(0, 300));
  assert.ok((anfragen.get("info") ?? 0) <= 5, `info: ${anfragen.get("info")} (erwartet ≤ 5: Kandidat + neuer Zylinder, nicht 300)`);
  assert.ok((anfragen.get("messen") ?? 0) <= 6, `messen: ${anfragen.get("messen")} (Flächen eines Würfels)`);
  const neu = [...zustand.peek().szene.objekte.values()].find((o) => !szene.objekte.has(o.id))!;
  const b = await weltBox(neu);
  nahVec(b.min, [143, 43, 10], 1e-6, "Zylinder min");
  nahVec(b.max, [147, 47, 15], 1e-6, "Zylinder max");
  assert.ok(ms < zeitGrenze(3000), `${ms.toFixed(0)} ms`);
});

await test("Hüllen nur aus den gezeichneten Netzen (Ansicht, ohne Info): Kern-Info nur für den Kandidaten", async () => {
  const { szene } = await vieleWuerfel(120);
  laden(alsZustand(szene));
  infosVergessen();
  // Die Ansicht meldet Netz-Hüllen (mit Toleranz) – dann braucht die Ortssuche keine Info außer dem Kandidaten
  for (const o of szene.objekte.values()) {
    const h = (o as { handle: Handle }).handle;
    huelleMelden(h, { min: [0, 0, 0], max: [10, 10, 10], toleranz: 0.001 });
  }
  const { wert, anfragen } = await zaehlen(() => stapel({ schritte: [{ befehl: "koerper.zylinder", antworten: ["@25,25,10", "2", "5"] }] }))();
  assert.equal(wert.ok, true);
  assert.ok((anfragen.get("info") ?? 0) <= 5, `info: ${anfragen.get("info")}`);
});

// ══ Speichern ═══════════════════════════════════════════════════════════════════════════════════════════════

// Platzierte Teile (<item>) im Slicer-Netz der Projektdatei (3D/3dmodel.model – gleiche Handles teilen sich ein <object>)
const slicerObjekte = async () => (strFromU8(unzipSync(await projektSchreiben(zustand.peek()))["3D/3dmodel.model"]).match(/<item /g) ?? []).length;

await test("Speichern mit 300 Bezugsteilen („Im Export“ aus, wie aus einer Baugruppe): keine Vernetzung, ein Shape für alle", async () => {
  infosVergessen();
  await ruhe();
  const geteilt = await quader([5, 5, 5]); // eine Definition für alle Importe (Baugruppe mit Instanzen)
  let szene = leereSzene();
  for (let i = 0; i < 300; i++) szene = mitObjekt(szene, koerper(`i${i}`, geteilt, { name: `Kauf ${i}`, platzierung: verschiebung([i * 6, 0, 0]), druckbar: false, herkunft: { datei: "kopf.step", pfad: ["Kopf"] } } as Partial<SzObjekt>));
  const eigen = await quader([20, 10, 4]);
  szene = mitObjekt(szene, koerper("eigen", eigen, { name: "Halter" }));
  laden(alsZustand(szene)); // hält die Handles am Leben (das Kern-Aufräumen der App gibt alles andere frei)
  const { wert: datei, anfragen } = await zaehlen(() => projektSchreiben(alsZustand(szene)))();
  assert.equal(anfragen.get("tessellieren") ?? 0, 1, "nur das eigene Teil wird vernetzt");
  const teile = unzipSync(datei);
  const modell = strFromU8(teile["3D/3dmodel.model"]);
  assert.equal((modell.match(/<object /g) ?? []).length, 1, "ein Objekt im Slicer-Netz");
  assert.equal(Object.keys(teile).filter((x) => x.startsWith("Formwerk/shapes/")).length, 2, "gemeinsame Geometrie: ein Shape für 300 Instanzen");
  // Lesen: Herkunft und „Im Export“ bleiben, die Instanzen teilen wieder ein Handle
  const s = await projektLesen(datei);
  const importe = [...s.objekte.values()].filter((o) => o.art === "koerper" && o.herkunft);
  assert.equal(importe.length, 300);
  assert.equal(new Set(importe.map((o) => (o as { handle: Handle }).handle)).size, 1);
  assert.deepEqual((importe[0] as { herkunft?: unknown }).herkunft, { datei: "kopf.step", pfad: ["Kopf"] });
  assert.ok(importe.every((o) => (o as { druckbar?: boolean }).druckbar === false));
});

await test("Speichern mit 20 druckbaren Komponenten-Instanzen: nur 1× tessellieren, 1 <object> + 20 <item transform> im 3MF-Slicer-Netz", async () => {
  infosVergessen();
  await ruhe();
  const q = await quader([6, 4, 2]);
  let szene = mitObjekt(leereSzene(), koerper("quelle", q, { name: "Spindel-Segment" }));
  szene = { ...szene, komponenten: [{ id: "k_seg", name: "Segment", objekte: ["quelle"] }] };
  for (let i = 1; i < 20; i++) {
    szene = mitObjekt(szene, {
      id: `inst_${i}`,
      name: `Spindel ${i}`,
      art: "instanz",
      komponente: "k_seg",
      platzierung: verschiebung([i * 10, 0, 0]),
      sichtbar: true,
      gesperrt: false,
    });
  }
  laden(alsZustand(szene));
  const { wert: datei, anfragen } = await zaehlen(() => projektSchreiben(alsZustand(szene)))();
  assert.equal(anfragen.get("tessellieren") ?? 0, 1, "gemeinsames Handle wird nur 1× vernetzt");
  const modell = strFromU8(unzipSync(datei)["3D/3dmodel.model"]);
  assert.equal((modell.match(/<object /g) ?? []).length, 1, "nur 1 <object> im Slicer-Netz für 20 Exemplare");
  assert.equal((modell.match(/<item /g) ?? []).length, 20, "genau 20 <item> im <build>");
  // 3MF-Leser löst alle 20 Instanzen wieder an ihren exakten Weltpositionen auf
  const gelesen = dreimfLesen(datei, "instanzen.3mf");
  assert.equal(gelesen.teile.length, 20, "3MF-Leser liest 20 Teile");
  const maxX = Math.max(...gelesen.teile.map((t) => {
    let m = -Infinity;
    for (let i = 0; i < t.positionen.length; i += 3) if (t.positionen[i] > m) m = t.positionen[i];
    return m;
  }));
  assert.ok(Math.abs(maxX - (19 * 10 + 6)) < 1e-3, `letzte Instanz bei X = 196 (gemessen ${maxX})`);
});

await test("Explosionsansicht: mehrteilige Komponente + gedrehte Instanz ohne Doppelversatz, .3mf-Rundlauf, 2D-Explosionslinien & verlustfreier Rückbau", async () => {
  await ruhe();
  const q1 = await quader([10, 10, 10]);
  const q2 = await quader([10, 10, 10], [0, 0, 10]);
  let szene = mitObjekt(leereSzene(), koerper("teil1", q1, { name: "Sockel" }));
  szene = mitObjekt(szene, koerper("teil2", q2, { name: "Kappe" }));
  szene = { ...szene, komponenten: [{ id: "k_fuss", name: "Fuss", objekte: ["teil1", "teil2"] }] };
  // Gedrehte + verschobene Instanz (90° um Z + Verschiebung [50, 0, 0])
  const mInst = matMal(verschiebung([50, 0, 0]), drehung([0, 0, 1], 90));
  szene = mitObjekt(szene, {
    id: "inst_rot",
    name: "Fuss 2",
    art: "instanz",
    komponente: "k_fuss",
    platzierung: mInst,
    sichtbar: true,
    gesperrt: false,
  });
  const basisBlaetter = instanzBlaetter(szene, szene.objekte.get("inst_rot") as Extract<SzObjekt, { art: "instanz" }>);
  const basisPunkt = anwenden(basisBlaetter[0].platzierung, [5, 5, 5]);
  const huellen = new Map([
    ["teil1", { min: [0, 0, 0] as Vec3, max: [10, 10, 10] as Vec3 }],
    ["teil2", { min: [0, 0, 10] as Vec3, max: [10, 10, 20] as Vec3 }],
    ["inst_rot", { min: [40, 0, 0] as Vec3, max: [50, 10, 20] as Vec3 }],
  ]);

  const exp = explosionAnwenden(szene, huellen, { art: "radial", faktor: 1 });
  assert.ok(exp.explosion && exp.explosion.faktor === 1, "Explosion aktiv");
  const eTeil1 = exp.explosion.eintraege.find((e) => e.id === "teil1")!;
  const eTeil2 = exp.explosion.eintraege.find((e) => e.id === "teil2")!;
  const eInst = exp.explosion.eintraege.find((e) => e.id === "inst_rot")!;
  assert.deepEqual(eTeil1.versatz, eTeil2.versatz, "mehrteilige Komponente bleibt zusammen");
  // Instanz-Blatt liegt exakt auf basisPunkt + eInst.versatz (kein Doppelversatz trotz 90°-Drehung!)
  const expBlaetter = instanzBlaetter(exp, exp.objekte.get("inst_rot") as Extract<SzObjekt, { art: "instanz" }>);
  const expPunkt = anwenden(expBlaetter[0].platzierung, [5, 5, 5]);
  for (let a = 0; a < 3; a++) {
    assert.ok(Math.abs(expPunkt[a] - (basisPunkt[a] + eInst.versatz[a])) < 1e-6, `Achse ${a}: ${expPunkt[a]} vs ${basisPunkt[a] + eInst.versatz[a]}`);
  }

  // .3mf-Rundlauf erhält explosion
  laden(alsZustand(exp));
  const datei = await projektSchreiben(alsZustand(exp));
  const geladen = await projektLesen(datei);
  assert.ok(geladen.explosion && geladen.explosion.art === "radial" && geladen.explosion.faktor === 1, "Explosion überlebt .3mf");

  // 2D-Zeichnung (SVG) enthält die gestrichelten Explosionslinien
  const zeich = await zeichnungErstellen(k(), exp, { ansicht: "vorne", verdeckt: false, masse: false });
  assert.ok(zeich.svg.includes("stroke-dasharray"), "2D-Zeichnung zeichnet gestrichelte Explosionslinien");

  // Rückbau (faktor = 0) stellt alle Matrizen exakt wieder her
  const zurueck = explosionAnwenden(geladen, new Map(), { faktor: 0 });
  assert.equal(zurueck.explosion, undefined, "Explosion beendet");
  const zInst = zurueck.objekte.get("inst_rot") as Extract<SzObjekt, { art: "instanz" }>;
  for (let i = 0; i < 16; i++) {
    assert.ok(Math.abs(zInst.platzierung[i] - mInst[i]) < 1e-9, `Matrix[${i}] exakt wiederhergestellt`);
  }
});

await test("Bearbeiteter Import: Boolean setzt herkunft.bearbeitet, „Im Export“ bleibt, wie es ist", async () => {
  await ruhe();
  const a = await quader([10, 10, 10]);
  const b = await quader([4, 4, 20], [3, 3, -5]);
  // gleich in die Szene (das Kern-Aufräumen der App gibt freie Handles frei)
  laden(alsZustand(mitObjekt(mitObjekt(leereSzene(), koerper("imp", a, { name: "Import", druckbar: false, herkunft: { datei: "x.step" } } as Partial<SzObjekt>)), koerper("wz", b, { name: "Werkzeug" }))));
  uebernehmen("Auswahl", { ...zustand.peek(), auswahl: { objekte: ["imp", "wz"], teile: [] } });
  const r = await stapel({ schritte: [{ befehl: "koerper.abziehen", antworten: [] }] });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  const o = zustand.peek().szene.objekte.get("imp")!;
  assert.deepEqual((o as { herkunft?: unknown }).herkunft, { datei: "x.step", bearbeitet: true });
  assert.equal((o as { druckbar?: boolean }).druckbar, false);
});

await test("Inlay-Tasche in einem Import: herkunft.bearbeitet wie bei jeder Geometrieänderung, auch beim Versetzen per Fern", async () => {
  await ruhe();
  // Quader 20 × 20 × 9,95 als Import, Rechteck 8 × 6 auf der Oberseite, Inlay „kleb“ mit Tiefe 1, Spalt 0
  const q = await quader([20, 20, 9.95]);
  laden(alsZustand(mitObjekt(leereSzene(), koerper("imp", q, { name: "Import", herkunft: { datei: "kauf.step" } } as Partial<SzObjekt>))));
  const r1 = await stapel({ schritte: [{ befehl: "kurven.rechteck", antworten: ["@5,6,0", "8 6"] }] });
  assert.equal(r1.ok, true, JSON.stringify(r1).slice(0, 300));
  const kurve = [...zustand.peek().szene.objekte.values()].find((x) => x.id !== "imp")!;
  uebernehmen("Auswahl", { ...zustand.peek(), auswahl: { objekte: [kurve.id], teile: [] } });
  assert.equal((await stapel({ schritte: [{ befehl: "transform.verschieben", antworten: ["_ _ 9.95"] }] })).ok, true);
  uebernehmen("Auswahl", { ...zustand.peek(), auswahl: { objekte: [kurve.id], teile: [] } });
  const r3 = await stapel({ schritte: [{ befehl: "koerper.inlay", antworten: ["sitz=kleb", "1 0 0", "fertig"] }] });
  assert.equal(r3.ok, true, JSON.stringify(r3).slice(0, 600));
  const g = zustand.peek().szene.objekte.get("imp") as Extract<SzObjekt, { art: "koerper" }>;
  nah((await roh.anfrage("info", { handle: g.handle })).volumen, 20 * 20 * 9.95 - 8 * 6 * 1, 1e-3, "Volumen mit Tasche");
  assert.equal(g.merkmale?.length, 1);
  assert.deepEqual(g.herkunft, { datei: "kauf.step", bearbeitet: true });
  // Merkmal per Fern versetzen (auf einem Stand, der noch unbearbeitet hieße): ändert die Geometrie, also bearbeitet
  laden(alsZustand(mitObjekt(zustand.peek().szene, { ...g, herkunft: { datei: "kauf.step" } })));
  const v = (await ausfuehren("objekt.aendern", { ids: ["imp"], merkmal: { id: g.merkmale![0].id, ort: { art: "flaeche", filter: { extrem: "oben" }, punkt: [12, 12, 9.95] } } }, kontext())) as { geaendert: string[] };
  assert.deepEqual(v.geaendert, ["imp"]);
  const g2 = zustand.peek().szene.objekte.get("imp") as Extract<SzObjekt, { art: "koerper" }>;
  assert.notEqual(g2.handle, g.handle);
  nah((await roh.anfrage("info", { handle: g2.handle })).volumen, 20 * 20 * 9.95 - 8 * 6 * 1, 1e-3, "Volumen nach dem Versetzen");
  assert.deepEqual(g2.herkunft, { datei: "kauf.step", bearbeitet: true });
});

// ══ STEP-Struktur ═══════════════════════════════════════════════════════════════════════════════════════════

const stepVon = async (h: Handle) => new TextDecoder().decode((await roh.anfrage("exportieren", { format: "step", handles: [h] })).daten);
// Die Teile unten entstehen roh am Kern vorbei; ein Aufräumen, das der Test davor geplant hat, kennt sie nicht und gäbe
// sie unter Last frei, bevor der Export sie liest – erst abwarten
await ruhe();
const teilA = await stepVon(await quader([10, 20, 30])); // A: 10 × 20 × 30
const teilB = await stepVon(await quader([4, 4, 4])); // B: 4 × 4 × 4
// Kopf: B bei (50,0,0), A im Ursprung, zweimal das Modul (A um 90° um Z, B bei (0,30,0)) – einmal verschoben, einmal
// gekippt (z → +X)
const modul: Knoten = { name: "Modul", kinder: [{ teil: "A", ort: { p: [0, 0, 0], x: [0, 1, 0] } }, { teil: "B", ort: { p: [0, 30, 0] } }] };
const kopf: Knoten = { name: "Kopf", kinder: [{ teil: "B", ort: { p: [50, 0, 0] } }, { teil: "A", ort: { p: [0, 0, 0] } }, { teil: modul, ort: { p: [100, 0, 0] } }, { teil: modul, ort: { p: [100, 100, 5], z: [1, 0, 0], x: [0, 1, 0] } }] };
// Erwartete Welt-Hüllen (Datei-Lage), von Hand gerechnet:
//   A gedreht 90° um Z: x ∈ [−20, 0], y ∈ [0, 10]; im Modul bei (100,0,0): [80,0,0]…[100,10,30]
//   zweites Modul: Modul-Achsen x' = +Y, z' = +X, y' = z' × x' = (1,0,0) × (0,1,0) = (0,0,1)
//   Modul-Punkt (u,v,w) ↦ (100,100,5) + u·(0,1,0) + v·(0,0,1) + w·(1,0,0)
//   A im Modul: u ∈ [−20,0], v ∈ [0,10], w ∈ [0,30] → x 100…130, y 80…100, z 5…15
//   B im Modul bei (0,30,0): u 0…4, v 30…34, w 0…4 → x 100…104, y 100…104, z 35…39
const ERWARTET: [string, Vec3, Vec3][] = [
  ["B", [50, 0, 0], [54, 4, 4]],
  ["A", [0, 0, 0], [10, 20, 30]],
  ["A", [80, 0, 0], [100, 10, 30]],
  ["B", [100, 30, 0], [104, 34, 4]],
  ["A", [100, 80, 5], [130, 100, 15]],
  ["B", [100, 100, 35], [104, 104, 39]],
];

await test("STEP-Struktur lesen: 6 Instanzen aus 2 Definitionen, Pfade, Lagen; Zoll und vertauschte Richtung", () => {
  for (const o of [{}, { umgekehrt: true }, { zoll: true }]) {
    const s = stepStrukturLesen(new TextEncoder().encode(baugruppeSchreiben({ A: teilA, B: teilB }, kopf, o)))!;
    assert.ok(s, JSON.stringify(o));
    assert.equal(s.instanzen.length, 6);
    assert.equal(s.definitionen.size, 2);
    assert.equal(s.baugruppe, true);
    assert.deepEqual(s.instanzen.map((x) => x.name), ERWARTET.map((e) => e[0]));
    assert.deepEqual(s.instanzen.map((x) => x.pfad.join("/")), ["Kopf", "Kopf", "Kopf/Modul", "Kopf/Modul", "Kopf/Modul", "Kopf/Modul"]);
    assert.notEqual(s.instanzen[2].knoten.at(-1), s.instanzen[4].knoten.at(-1), "zwei Modul-Instanzen sind zwei Knoten");
    for (const [i, x] of s.instanzen.entries()) {
      const p = s.definitionen.get(x.definition)!.punkte;
      assert.equal(p.length, 8 * 3, "acht Ecken je Quader");
      const w: Vec3[] = [];
      for (let j = 0; j < p.length; j += 3) w.push(anwenden(x.matrix, [p[j], p[j + 1], p[j + 2]]));
      nahVec([0, 1, 2].map((a) => Math.min(...w.map((q) => q[a]))), ERWARTET[i][1], 1e-6, `${JSON.stringify(o)} #${i} min`);
      nahVec([0, 1, 2].map((a) => Math.max(...w.map((q) => q[a]))), ERWARTET[i][2], 1e-6, `${JSON.stringify(o)} #${i} max`);
    }
  }
  assert.equal(entschluesseln("Halter \\X2\\00E4\\X0\\u\\X\\DF"), "Halter äuß");
  assert.equal(entschluesseln("GrÃ¼Ã\u009fe"), "Grüße", "rohes UTF-8");
  assert.equal(stepStrukturLesen(new TextEncoder().encode("kein STEP")), null);
  // Unsicherheit der Datei (UNCERTAINTY_MEASURE_WITH_UNIT) in mm: der Kern-Export schreibt 1e-7, die Baugruppe hier
  // 0,04 mm – in Zoll geschrieben (0,04 / 25,4) kommt dasselbe heraus
  nah(stepStrukturLesen(new TextEncoder().encode(baugruppeSchreiben({ A: teilA, B: teilB }, kopf)))!.unsicherheit, 1e-7, 1e-12, "Unsicherheit");
  for (const zoll of [false, true]) nah(stepStrukturLesen(new TextEncoder().encode(baugruppeSchreiben({ A: teilA, B: teilB }, kopf, { zoll, unsicherheit: 0.04 })))!.unsicherheit, 0.04, 1e-9, `Unsicherheit (zoll ${zoll})`);
});

await test("STEP-Struktur aus fremden Dateien: riesige Nummern, Raute-Ketten, Zyklen, offene Aufzählung, tiefe Klammern – keine Struktur statt Hänger", () => {
  const lies = (t: string) => stepStrukturLesen(new TextEncoder().encode(t));
  const gut = baugruppeSchreiben({ A: teilA, B: teilB }, kopf);
  const mit = (zusatz: string) => gut.replace("ENDSEC;\nEND-ISO", `${zusatz}\nENDSEC;\nEND-ISO`);
  assert.ok(gut.includes("ENDSEC;\nEND-ISO"), "Testdatei endet wie erwartet");
  const zeit = (name: string, f: () => unknown, ms = 2000) => {
    const t0 = performance.now();
    const r = f();
    assert.ok(performance.now() - t0 < ms, `${name}: ${Math.round(performance.now() - t0)} ms`);
    return r;
  };
  // Entitätsnummer mit 400 Ziffern (wurde Infinity → Endlosschleife) und 2 Mrd. (zweimal 8 GB)
  assert.equal(zeit("400 Ziffern", () => lies(mit(`#${"9".repeat(400)}=CARTESIAN_POINT('',(0.,0.,0.));`))), null);
  assert.equal(zeit("2 Mrd.", () => lies(mit("#2000000000=CARTESIAN_POINT('',(0.,0.,0.));"))), null);
  // große, aber übliche Nummern bleiben lesbar
  assert.equal(lies(mit("#3000000=CARTESIAN_POINT('',(0.,0.,0.));"))!.instanzen.length, 6);
  // Aufzählung ohne schließenden Punkt am Dateiende (der Leser sprang auf Position 0 zurück)
  assert.doesNotThrow(() => zeit("offene Aufzählung", () => lies(gut.replace(/ENDSEC;\nEND-ISO[\s\S]*$/, "#900000=SI_UNIT(.MILLI,(.METRE"))));
  // 200 000 öffnende Klammern
  assert.equal(zeit("Klammern", () => lies(mit(`#900001=PRODUCT_DEFINITION(${"(".repeat(200_000)}`))), null);
  // Raute-Kette ohne Solids: 40 Produkte, jedes zweimal im nächsten verbaut (2^40 Besuche) – und ein Zyklus A ↔ B
  const kette = (n: number, zyklus: boolean) => {
    const z: string[] = ["ISO-10303-21;", "HEADER;", "ENDSEC;", "DATA;", "#1=APPLICATION_CONTEXT('x');", "#2=PRODUCT_CONTEXT('',#1,'mechanical');", "#3=PRODUCT_DEFINITION_CONTEXT('part definition',#1,'design');"];
    let id = 10;
    const pd: number[] = [];
    for (let i = 0; i < n; i++) {
      z.push(`#${id}=PRODUCT('P${i}','P${i}','',(#2));`, `#${id + 1}=PRODUCT_DEFINITION_FORMATION('','',#${id});`, `#${id + 2}=PRODUCT_DEFINITION('design','',#${id + 1},#3);`);
      pd.push(id + 2);
      id += 3;
    }
    const nauo = (eltern: number, kind: number) => z.push(`#${id++}=NEXT_ASSEMBLY_USAGE_OCCURRENCE('n','n','',#${eltern},#${kind},$);`);
    for (let i = 0; i + 1 < n; i++) (nauo(pd[i], pd[i + 1]), nauo(pd[i], pd[i + 1]));
    if (zyklus) (nauo(pd[n - 1], pd[0]), nauo(pd[n - 1], pd[0]));
    z.push("ENDSEC;", "END-ISO-10303-21;");
    return z.join("\n");
  };
  assert.doesNotThrow(() => zeit("Raute-Kette", () => lies(kette(40, false)), 5000));
  assert.doesNotThrow(() => zeit("Zyklus", () => lies(kette(40, true)), 5000));
  // Namen: ungültiger Codepunkt, sehr lange Hex-Folge, „ß“ aus windows-1252 gelesen (Electron: 0x9F kommt als „Ÿ“)
  assert.equal(entschluesseln("a\\X4\\FFFFFFFF\\X0\\b"), "a?b");
  assert.ok(entschluesseln(`\\X2\\${"00E4".repeat(300_000)}\\X0\\`).length <= 4096);
  assert.equal(entschluesseln("GrÃ¼Ã\u0178e"), "Grüße", "UTF-8 über windows-1252");
  assert.equal(entschluesseln("Maß 5 € – fertig"), "Maß 5 € – fertig", "echte Sonderzeichen bleiben");
});

await test("Zuordnung mit Ecken neben den Kantenenden: bis 0,01 mm immer, darüber nach der Unsicherheit der Datei (höchstens 0,05)", async () => {
  await ruhe();
  const zuordnen = async (d: number, unsicherheit?: number) => {
    const daten = new TextEncoder().encode(baugruppeSchreiben({ A: teilA, B: teilB }, kopf, unsicherheit === undefined ? {} : { unsicherheit }));
    const handles = (await k().anfrage("importieren", { format: "step", daten })).koerper;
    let halten = leereSzene();
    for (const h of handles) halten = mitObjekt(halten, koerper(`h${h}`, h));
    laden(alsZustand(halten));
    return baugruppeZuordnen(stepStrukturLesen(daten)!, handles, async (h) => versetzt(await roh.anfrage("info", { handle: h }), d));
  };
  // 0,004 mm (wie USB-Buchsen aus Fusion, gemessen 1,04e-3): schneller Weg, alles zugeordnet
  const z = (await zuordnen(0.004))!;
  assert.ok(z, "zugeordnet");
  assert.equal(z.weg, "reihenfolge");
  assert.equal(z.ohneStruktur, 0);
  assert.deepEqual(z.teile.map((t) => t.name), ERWARTET.map((e) => e[0]));
  // 0,03 mm: nur mit einer Datei, die so ungenau sein darf (0,04 mm)
  assert.equal(await zuordnen(0.03), null, "Unsicherheit 1e-7: flach");
  assert.equal((await zuordnen(0.03, 0.04))?.weg, "reihenfolge");
  // 0,2 mm: auch eine Datei mit 1 mm Unsicherheit ordnet nicht beliebig weit zu (höchstens eine Rasterzelle)
  assert.equal(await zuordnen(0.2, 1), null);
});

await test("Zuordnung über die Eckpunkte: Würfel bündig in gleich großer Tasche – je Instanz das passendste Handle, nicht das erste", async () => {
  await ruhe();
  // Platte 30 × 30 × 10 mit Tasche 10 × 10 × 5 oben bei (10, 10); ein Würfel 10 × 10 × 5 genau darin, einer daneben.
  // Jede Ecke des Würfels in der Tasche ist auch eine Ecke der Platte.
  const roh0 = await quader([30, 30, 10]);
  const tasche = await quader([10, 10, 5], [10, 10, 5]);
  const platte = (await roh.anfrage("boolean", { art: "abziehen", ziel: roh0, werkzeuge: [tasche] })).koerper;
  const wuerfel = await quader([10, 10, 5]);
  const teile = { Platte: await stepVon(platte), Wuerfel: await stepVon(wuerfel) };
  const halter: Knoten = { name: "Halter", kinder: [{ teil: "Wuerfel", ort: { p: [10, 10, 5] } }, { teil: "Wuerfel", ort: { p: [50, 0, 0] } }, { teil: "Platte", ort: { p: [0, 0, 0] } }] };
  const daten = new TextEncoder().encode(baugruppeSchreiben(teile, halter));
  const handles = (await k().anfrage("importieren", { format: "step", daten })).koerper;
  assert.equal(handles.length, 3);
  let halten = leereSzene();
  for (const h of handles) halten = mitObjekt(halten, koerper(`h${h}`, h));
  laden(alsZustand(halten));
  const s = stepStrukturLesen(daten)!;
  const info = (h: Handle) => roh.anfrage("info", { handle: h });
  const soll: [string, number, Vec3, Vec3][] = [
    ["Wuerfel", 500, [10, 10, 5], [20, 20, 10]],
    ["Wuerfel", 500, [50, 0, 0], [60, 10, 5]],
    ["Platte", 30 * 30 * 10 - 500, [0, 0, 0], [30, 30, 10]],
  ];
  // Die Platte vorn (wie der Kern sie liefern kann): der schnelle Weg scheitert an der Platte, die Eckpunkte entscheiden
  for (const reihe of [handles, [handles[2], handles[0], handles[1]], [handles[1], handles[2], handles[0]]]) {
    const z = (await baugruppeZuordnen(s, reihe, info))!;
    assert.ok(z);
    assert.equal(z.ohneStruktur, 0, `Reihe ${reihe.join(",")}: ${z.weg}`);
    assert.deepEqual(z.teile.map((t) => t.name), soll.map((x) => x[0]));
    for (const [i, t] of z.teile.entries()) {
      nah((await info(t.handle)).volumen, soll[i][1], 1e-6, `${z.weg} #${i} Volumen`);
      const b = await weltBox(koerper("x", t.handle, { platzierung: t.lage }));
      nahVec(b.min, soll[i][2], 1e-6, `${z.weg} #${i} min`);
      nahVec(b.max, soll[i][3], 1e-6, `${z.weg} #${i} max`);
    }
  }
});

await test("Zuordnung: Reihenfolge des Kerns stimmt (Info nur je Definition), vertauscht → über die Eckpunkte", async () => {
  const daten = new TextEncoder().encode(baugruppeSchreiben({ A: teilA, B: teilB }, kopf));
  await ruhe();
  const handles = (await k().anfrage("importieren", { format: "step", daten })).koerper;
  assert.equal(handles.length, 6);
  const fremd = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => quader([1, 1, 1], [500 + i * 3, 0, 0])));
  let halten = leereSzene(); // Handles am Leben halten (Kern-Aufräumen der App)
  for (const h of [...handles, ...fremd]) halten = mitObjekt(halten, koerper(`h${h}`, h));
  laden(alsZustand(halten));
  const s = stepStrukturLesen(daten)!;
  let infos = 0;
  const info = (h: Handle): Promise<Info> => (infos++, roh.anfrage("info", { handle: h }));
  const z = (await baugruppeZuordnen(s, handles, info))!;
  assert.equal(z.weg, "reihenfolge");
  assert.equal(infos, 2, "eine Info je Definition");
  assert.equal(z.definitionen, 2);
  assert.equal(new Set(z.teile.map((t) => t.handle)).size, 2);
  // Gemischt: das Raster über die Eckpunkte findet jede Instanz
  const gemischt = [handles[3], handles[0], handles[5], handles[1], handles[4], handles[2]];
  const y = (await baugruppeZuordnen(s, gemischt, (h) => roh.anfrage("info", { handle: h })))!;
  assert.equal(y.weg, "eckpunkte");
  assert.equal(y.ohneStruktur, 0);
  assert.deepEqual(y.teile.map((t) => t.name), ERWARTET.map((e) => e[0]));
  // Lage je Instanz: Handle (in seiner Datei-Lage) mal lage ergibt die erwartete Hülle
  for (const [i, t] of y.teile.entries()) {
    const b = await weltBox(koerper("x", t.handle, { platzierung: t.lage }));
    nahVec(b.min, ERWARTET[i][1], 1e-6, `#${i} min`);
    nahVec(b.max, ERWARTET[i][2], 1e-6, `#${i} max`);
  }
  // Fremde Handles (andere Lage): weniger als die Hälfte passt → flacher Weg
  assert.equal(await baugruppeZuordnen(s, fremd, (h) => roh.anfrage("info", { handle: h })), null);
});

await test("Import einer STEP-Baugruppe: Namen, zugeklappte Gruppen, 2 Handles für 6 Körper, Lagen, Herkunft mit Pfad", async () => {
  laden(alsZustand(leereSzene()));
  const daten = new TextEncoder().encode(baugruppeSchreiben({ A: teilA, B: teilB }, kopf));
  const { wert: e, anfragen } = await zaehlen(() => dateiImportieren({ name: "kopf.step", daten }, { quelle: "fern", optionen: { ablage: "datei", aufsBett: false } }))();
  assert.equal(e.koerper.length, 6);
  assert.equal(anfragen.get("info") ?? 0, 2, `info: ${anfragen.get("info")} – eine je Definition`);
  const s = zustand.peek().szene;
  const ks = e.koerper.map((x) => s.objekte.get(x.id)!) as Extract<SzObjekt, { art: "koerper" }>[];
  assert.deepEqual(ks.map((o) => o.name), ["B 1", "A 1", "A 2", "B 2", "A 3", "B 3"]);
  assert.equal(new Set(ks.map((o) => o.handle)).size, 2, "gemeinsame Geometrie");
  for (const [i, o] of ks.entries()) {
    const b = await weltBox(o);
    nahVec(b.min, ERWARTET[i][1], 1e-6, `${o.name} min`);
    nahVec(b.max, ERWARTET[i][2], 1e-6, `${o.name} max`);
  }
  // Gruppen: Kopf → Modul (zweimal), zugeklappt; die Körper hängen an der tiefsten
  const g = new Map(s.gruppen.map((x) => [x.id, x]));
  assert.equal(s.gruppen.length, 3);
  assert.ok(s.gruppen.every((x) => x.offen === false));
  const kopfG = s.gruppen.find((x) => x.name === "Kopf")!;
  assert.equal(s.gruppen.filter((x) => x.name === "Modul" && x.eltern === kopfG.id).length, 2);
  assert.equal(g.get(ks[0].gruppe!)?.name, "Kopf");
  assert.equal(g.get(ks[2].gruppe!)?.name, "Modul");
  assert.notEqual(ks[2].gruppe, ks[4].gruppe);
  assert.deepEqual(ks[3].herkunft, { datei: "kopf.step", pfad: ["Kopf", "Modul"] });
  // Teile einer Baugruppe sind Bezug: „Im Export“ aus (einschalten, was gedruckt werden soll) – die Meldung sagt es
  assert.ok(ks.every((o) => o.druckbar === false), "Im Export aus");
  assert.match(meldung.peek()?.text ?? "", /importiert – 6 Körper \(2 verschiedene Teile, 3 Baugruppen; Bezug: „Im Export“ aus\)/);
  // Maßstab 2 + Y oben: die gemeinsame Geometrie wird einmal eingebacken, Lagen folgen (m · L · m⁻¹)
  laden(alsZustand(leereSzene()));
  const e2 = await dateiImportieren({ name: "kopf.step", daten }, { quelle: "fern", optionen: { ablage: "datei", aufsBett: false, massstab: 2, achse: "y" } });
  const s2 = zustand.peek().szene;
  const k2 = e2.koerper.map((x) => s2.objekte.get(x.id)!) as Extract<SzObjekt, { art: "koerper" }>[];
  assert.equal(new Set(k2.map((o) => o.handle)).size, 2);
  // Y oben → Z oben: (x, y, z) ↦ (x, −z, y), dann ×2
  for (const [i, o] of k2.entries()) {
    const [mn, mx] = [ERWARTET[i][1], ERWARTET[i][2]];
    const b = await weltBox(o);
    nahVec(b.min, [2 * mn[0], -2 * mx[2], 2 * mn[1]], 1e-6, `${o.name} min`);
    nahVec(b.max, [2 * mx[0], -2 * mn[2], 2 * mx[1]], 1e-6, `${o.name} max`);
  }
});

// Stabilitäts-Durchgang 1.1: Bezugsteile und Baugruppen-Gruppen waren per Fern kaum lesbar („Im Export“, Darstellung,
// Herkunft, Hierarchie fehlten), gleichnamige Gruppen nahm objekt.aendern still die erste, und der Export-Fehler
// doppelte seinen Text ohne Hinweis auf „Im Export“.
await test("Baugruppe per Fern lesbar: imExport: false, Gruppen mit eltern, Herkunft und Darstellung; gleichnamige Gruppe → mehrdeutig; Export-Fehler nennt „Im Export“", async () => {
  laden(alsZustand(leereSzene()));
  await ruhe();
  const daten = new TextEncoder().encode(baugruppeSchreiben({ A: teilA, B: teilB }, kopf));
  const e = await dateiImportieren({ name: "kopf.step", daten }, { quelle: "fern", optionen: { ablage: "datei", aufsBett: false } });
  type Kurz = { id: string; name: string; imExport?: boolean; darstellung?: string; gruppe?: string; herkunft?: unknown };
  const lesen = async () => (await ausfuehren("szene.lesen", { detail: "kurz", max: 20 }, kontext())) as unknown as { objekte: Kurz[]; gruppen: { id: string; name: string; anzahl: number; eltern?: string }[] };
  const sz = await lesen();
  assert.equal(sz.objekte.length, 6);
  assert.ok(sz.objekte.every((o) => o.imExport === false), "Bezugsteile: imExport false");
  const kopfG = sz.gruppen.find((g) => g.name === "Kopf")!;
  const module = sz.gruppen.filter((g) => g.name === "Modul");
  assert.deepEqual([kopfG.eltern, kopfG.anzahl, module.map((g) => [g.eltern, g.anzahl])], [undefined, 2, [[kopfG.id, 2], [kopfG.id, 2]]]);
  // gleichnamige Gruppen: nach Name mehrdeutig (vorher still die erste), über die Id eindeutig
  const b1 = e.koerper[0].id; // „B 1“ hängt direkt an „Kopf“
  const vorher = zustand.peek().szene;
  const f = await ausfuehren("objekt.aendern", { ids: [b1], gruppe: "Modul" }, kontext()).then(() => null, fehlerBild);
  assert.equal(f?.kuerzel, "mehrdeutig", JSON.stringify(f));
  for (const g of module) assert.ok(f!.text.includes(g.id), f!.text);
  assert.equal(zustand.peek().szene, vorher, "nichts geändert");
  await ausfuehren("objekt.aendern", { ids: [b1], gruppe: module[1].id }, kontext());
  assert.equal(zustand.peek().szene.objekte.get(b1)!.gruppe, module[1].id);
  // Darstellung und Herkunft lesbar (kurz und voll)
  await ausfuehren("objekt.aendern", { ids: [b1], darstellung: "quader" }, kontext());
  assert.equal((await lesen()).objekte.find((o) => o.id === b1)!.darstellung, "quader");
  const kurz = (await ausfuehren("objekt.info", { id: b1, detail: "kurz" }, kontext())) as unknown as Kurz;
  assert.deepEqual([kurz.imExport, kurz.darstellung, kurz.herkunft], [false, "quader", { datei: "kopf.step", pfad: ["Kopf"] }]);
  const voll = (await ausfuehren("objekt.info", { id: b1 }, kontext())) as unknown as { objekt: { druckbar?: boolean; darstellung?: string; herkunft?: unknown } };
  assert.deepEqual([voll.objekt.druckbar, voll.objekt.darstellung, voll.objekt.herkunft], [false, "quader", { datei: "kopf.step", pfad: ["Kopf"] }]);
  // Export ohne ids und ohne Auswahl: nichts dabei – der Fehler nennt den Grund einmal
  uebernehmen("Auswahl weg", { ...zustand.peek(), auswahl: { objekte: [], teile: [] } });
  const x = await ausfuehren("_intern.exportDaten" as never, { params: { pfad: "/tmp/x.stl" } } as never, kontext()).then(() => null, fehlerBild);
  assert.equal(x?.kuerzel, "nicht_gefunden", JSON.stringify(x));
  assert.match(x!.text, /^Nichts zu exportieren – 6 sichtbare Teile haben „Im Export“ aus – formwerk_objekt \{ids, imExport: true\} oder ids angeben$/);
});

await test("Einzelteil-STEP bleibt beim Dateinamen (keine Baugruppe)", async () => {
  laden(alsZustand(leereSzene()));
  const e = await dateiImportieren({ name: "halter.step", daten: new TextEncoder().encode(teilA) }, { quelle: "fern" });
  assert.equal(e.koerper.length, 1);
  assert.equal(e.koerper[0].name, "halter");
  const o = zustand.peek().szene.objekte.get(e.koerper[0].id)!;
  assert.deepEqual((o as { herkunft?: unknown }).herkunft, { datei: "halter.step" });
  assert.equal(zustand.peek().szene.gruppen.length, 0);
  // Ein Einzelteil (Druckteil wie von Printables) kommt mit „Im Export“ und steht im Slicer-Netz der Projektdatei (wie 1.0)
  assert.equal((o as { druckbar?: boolean }).druckbar, true);
  assert.equal(await slicerObjekte(), 1);
});

await test("Baugruppe im Projekt: Teile ohne „Im Export“ fehlen im Slicer-Netz, eingeschaltet sind sie drin", async () => {
  laden(alsZustand(leereSzene()));
  const e = await dateiImportieren({ name: "kopf.step", daten: new TextEncoder().encode(baugruppeSchreiben({ A: teilA, B: teilB }, kopf)) }, { quelle: "fern", optionen: { ablage: "datei", aufsBett: false } });
  assert.equal(e.koerper.length, 6);
  assert.equal(await slicerObjekte(), 0);
  await ausfuehren("objekt.aendern", { ids: [e.koerper[1].id, e.koerper[4].id], imExport: true }, kontext());
  assert.equal(await slicerObjekte(), 2);
});

await test("Baugruppe, deren Zuordnung scheitert (flacher Weg): Namen nach der Datei, trotzdem Bezug ohne „Im Export“; fwkern liest den Baum selbst", async () => {
  laden(alsZustand(leereSzene()));
  infosVergessen();
  // Kantenenden 0,2 mm neben den Ecken der Datei (weit über jeder Toleranz): die Struktur ist da, zuordnen lässt sie sich nicht
  infoVersatz = 0.2;
  try {
    const e = await dateiImportieren({ name: "kopf.step", daten: new TextEncoder().encode(baugruppeSchreiben({ A: teilA, B: teilB }, kopf)) }, { quelle: "fern", optionen: { ablage: "datei", aufsBett: false } });
    const ks = e.koerper.map((x) => zustand.peek().szene.objekte.get(x.id)!) as Extract<SzObjekt, { art: "koerper" }>[];
    // 1.2: der native Kern liefert die Struktur mit (XCAF) – da gibt es nichts zuzuordnen, also auch nichts, das scheitert
    const kern = kernArt === "nativ";
    assert.deepEqual(ks.map((o) => o.name), kern ? ["B 1", "A 1", "A 2", "B 2", "A 3", "B 3"] : ["kopf 1", "kopf 2", "kopf 3", "kopf 4", "kopf 5", "kopf 6"]);
    assert.ok(ks.every((o) => o.druckbar === false), "Im Export aus");
    assert.equal(zustand.peek().szene.gruppen.length, kern ? 3 : 0);
  } finally {
    infoVersatz = 0;
    infosVergessen();
  }
});

await test("lageHinweis im Import-Ergebnis je Instanz in Weltlage: stehende Platte (z → +X) heißt achse = x", async () => {
  laden(alsZustand(leereSzene()));
  await ruhe(); // das Aufräumen nach laden darf den eigenen Quader (roh, außerhalb der Szene) nicht mitnehmen
  const platte = await stepVon(await quader([40, 30, 2]));
  const rahmen: Knoten = { name: "Rahmen", kinder: [{ teil: "Platte", ort: { p: [0, 0, 0] } }, { teil: "Platte", ort: { p: [100, 0, 0], z: [1, 0, 0], x: [0, 1, 0] } }] };
  const e = await dateiImportieren({ name: "rahmen.step", daten: new TextEncoder().encode(baugruppeSchreiben({ Platte: platte }, rahmen)) }, { quelle: "fern", optionen: { ablage: "datei", aufsBett: false } });
  assert.equal(e.koerper.length, 2);
  // Platte 2: (u, v, w) ↦ (100, 0, 0) + u·(0,1,0) + v·(0,0,1) + w·(1,0,0) → x 100…102, y 0…40, z 0…30
  nahVec(e.koerper[1].min!, [100, 0, 0], 1e-6, "min");
  nahVec(e.koerper[1].max!, [102, 40, 30], 1e-6, "max");
  assert.equal(e.koerper[0].lageHinweis, "flachste stabile Lage: achse = z");
  assert.equal(e.koerper[1].lageHinweis, "flachste stabile Lage: achse = x");
});

// Stabilitäts-Durchgang 1.1: Zweit-Instanzen teilen das Handle der ersten; ihre Hülle kam aus den gedrehten Ecken der
// lokalen Hülle – für ein rundes Teil in schräger Lage zu groß. Die Baugruppe schwebte dann über dem Bett, und die
// gemeldeten min/max stimmten nicht. Rad r 10 × 40: Instanz 2 liegt längs +X bei (100, 0, 10), 45° um die eigene
// Achse gerollt → Hülle x 100…140, y −10…10, z 0…20 (die Rolle ändert einen Zylinder nicht).
await test("Hülle einer gedrehten Zweit-Instanz (runder Körper, schräg gerollt): gemeldete min/max genau, aufsBett legt die Baugruppe auf Z = 0", async () => {
  laden(alsZustand(leereSzene()));
  await ruhe();
  const zyl = (await k().anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 10, hoehe: 40 } })).koerper;
  laden(alsZustand(mitObjekt(leereSzene(), koerper("zyl", zyl))));
  const rad = await stepVon(zyl);
  const w = Math.SQRT1_2;
  // unten liegt nur das gerollte Rad (z 0…20); das stehende Rad ist angehoben (z 5…45)
  const wagen: Knoten = { name: "Wagen", kinder: [{ teil: "Rad", ort: { p: [0, 0, 5] } }, { teil: "Rad", ort: { p: [100, 0, 10], z: [1, 0, 0], x: [0, w, w] } }] };
  const daten = new TextEncoder().encode(baugruppeSchreiben({ Rad: rad }, wagen));
  for (const aufsBett of [false, true]) {
    laden(alsZustand(leereSzene()));
    await ruhe();
    const e = await dateiImportieren({ name: "wagen.step", daten }, { quelle: "fern", optionen: { ablage: "datei", aufsBett } });
    const ks = e.koerper.map((x) => zustand.peek().szene.objekte.get(x.id)!) as Extract<SzObjekt, { art: "koerper" }>[];
    assert.equal(new Set(ks.map((o) => o.handle)).size, 1, "ein Handle für beide Räder");
    // mit aufsBett: die Unterseite der Baugruppe (z = 0 des gerollten Rads) liegt schon auf 0 – kein Versatz
    nahVec(e.koerper[0].min!, [-10, -10, 5], 1e-6, `aufsBett ${aufsBett}: Rad 1 min`);
    nahVec(e.koerper[0].max!, [10, 10, 45], 1e-6, `aufsBett ${aufsBett}: Rad 1 max`);
    nahVec(e.koerper[1].min!, [100, -10, 0], 1e-6, `aufsBett ${aufsBett}: Rad 2 min`);
    nahVec(e.koerper[1].max!, [140, 10, 20], 1e-6, `aufsBett ${aufsBett}: Rad 2 max`);
    // unabhängig nachgemessen: eingebacken liegt Rad 2 wirklich dort
    const b = (await k().anfrage("einbacken", { handle: ks[1].handle, matrix: ks[1].platzierung })).handle;
    const i = await k().anfrage("info", { handle: b });
    nahVec(i.min, [100, -10, 0], 1e-6, "echt min");
    nahVec(i.max, [140, 10, 20], 1e-6, "echt max");
  }
});



// die genaue Hülle wurde je Instanz neu gerechnet (60 gleich liegende Räder: 60 × einbacken + info).
// Sie hängt nur an Handle und Drehung – eine Rechnung, der Rest wird verschoben.
await test("Hüllen gedrehter Instanzen: 60 gleich liegende Räder eines Handles kosten eine Kern-Rechnung, alle min/max genau", async () => {
  laden(alsZustand(leereSzene()));
  await ruhe();
  const zyl = (await k().anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 10, hoehe: 40 } })).koerper;
  laden(alsZustand(mitObjekt(leereSzene(), koerper("zyl", zyl))));
  const rad = await stepVon(zyl);
  const w = Math.SQRT1_2, N = 60;
  const kette: Knoten = { name: "Kette", kinder: [{ teil: "Rad", ort: { p: [0, 0, 5] } }, ...Array.from({ length: N }, (_, i) => ({ teil: "Rad", ort: { p: [100 + 50 * i, 0, 10], z: [1, 0, 0], x: [0, w, w] } }))] as Knoten["kinder"] };
  const daten = new TextEncoder().encode(baugruppeSchreiben({ Rad: rad }, kette));
  laden(alsZustand(leereSzene()));
  await ruhe();
  const { wert: e, anfragen } = await zaehlen(() => dateiImportieren({ name: "kette.step", daten }, { quelle: "fern", optionen: { ablage: "datei", aufsBett: true } }))();
  assert.equal(e.koerper.length, N + 1);
  assert.equal(anfragen.get("einbacken") ?? 0, 1, `einbacken: ${anfragen.get("einbacken")}`);
  assert.ok((anfragen.get("info") ?? 0) <= 2, `info: ${anfragen.get("info")} (Definition + eine gedrehte Lage)`);
  for (let i = 0; i < N; i++) {
    nahVec(e.koerper[i + 1].min!, [100 + 50 * i, -10, 0], 1e-6, `Rad ${i + 2} min`);
    nahVec(e.koerper[i + 1].max!, [140 + 50 * i, 10, 20], 1e-6, `Rad ${i + 2} max`);
  }
});

// ══ Hüllkörper ══════════════════════════════════════════════════════════════════════════════════════════════

// Volumen eines geschlossenen Dreiecksnetzes (Divergenzsatz) – positiv, wenn alle Dreiecke nach außen zeigen
function netzVolumen(p: Float32Array, ix: Uint32Array): number {
  let v = 0;
  for (let i = 0; i < ix.length; i += 3) {
    const [a, b, c] = [ix[i], ix[i + 1], ix[i + 2]].map((j) => [p[3 * j], p[3 * j + 1], p[3 * j + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

await test("Hüllkörper-Netze: Quader 12 Dreiecke außen herum, 12 Kanten; konvexe Hülle eines Zylinders ≤ Zylinder, ≥ 95 %", async () => {
  const q = quaderNetz({ min: [1, 2, 3], max: [11, 7, 5] });
  assert.equal(q.netz.indizes.length / 3, 12);
  assert.equal(q.kanten.length / 6, 12);
  nah(netzVolumen(q.netz.positionen, q.netz.indizes), 10 * 5 * 2, 1e-4, "Quader-Volumen");
  // Normale jeder Ecke zeigt von der Mitte weg
  for (let i = 0; i < q.netz.positionen.length; i += 3) {
    const d = [q.netz.positionen[i] - 6, q.netz.positionen[i + 1] - 4.5, q.netz.positionen[i + 2] - 4];
    assert.ok(d[0] * q.netz.normalen[i] + d[1] * q.netz.normalen[i + 1] + d[2] * q.netz.normalen[i + 2] > 0, "Normale nach außen");
  }
  // Zylinder r 5, h 10 (fein vernetzt): die Hülle der Netzpunkte ist das einbeschriebene Prisma
  await ruhe();
  const z = (await roh.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 5, hoehe: 10 } })).koerper;
  const n = await roh.anfrage("tessellieren", { handle: z, qualitaet: "anzeige" });
  const k = konvexNetz(n.positionen);
  const v = netzVolumen(k.netz.positionen, k.netz.indizes);
  const soll = Math.PI * 25 * 10;
  assert.ok(v <= soll * (1 + 1e-6) && v >= soll * 0.95, `Hülle ${v} zu Zylinder ${soll}`);
  assert.ok(k.kanten.length / 6 >= 16, "Kanten an Deckel und Boden");
  // Flache Punkte (keine Hülle möglich) → Hüllquader
  assert.equal(konvexNetz(Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0])).netz.indizes.length / 3, 12);
});

await test("Befehl „Hüllkörper zeigen“: Wahl je Auswahl, ein Schritt; Enter schaltet zurück; objekt.aendern darstellung", async () => {
  await ruhe();
  const a = await quader([10, 10, 10]);
  laden(alsZustand(mitObjekt(mitObjekt(mitObjekt(leereSzene(), koerper("a", a)), koerper("b", a, { platzierung: verschiebung([20, 0, 0]) })), koerper("c", a, { platzierung: verschiebung([40, 0, 0]) }))));
  uebernehmen("Auswahl", { ...zustand.peek(), auswahl: { objekte: ["a", "b"], teile: [] } });
  const d = (id: string) => (zustand.peek().szene.objekte.get(id) as { darstellung?: string }).darstellung;
  let r = await stapel({ schritte: [{ befehl: "ansicht.huellkoerper", antworten: ["konvex"] }] });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  assert.deepEqual([d("a"), d("b"), d("c")], ["konvex", "konvex", undefined]);
  // Vorgabe bei lauter Hüllkörpern: normal
  r = await stapel({ schritte: [{ befehl: "ansicht.huellkoerper", antworten: ["fertig"] }] });
  assert.equal(r.ok, true);
  assert.deepEqual([d("a"), d("b")], [undefined, undefined]);
  rueckgaengig();
  assert.deepEqual([d("a"), d("b")], ["konvex", "konvex"], "ein Schritt");
  // Fern ohne Befehl
  await ausfuehren("objekt.aendern", { ids: ["c"], darstellung: "quader" }, kontext());
  assert.equal(d("c"), "quader");
  await ausfuehren("objekt.aendern", { ids: ["c"], darstellung: null }, kontext());
  assert.equal(d("c"), undefined);
  // Speichern und Lesen behält die Darstellung
  const s = await projektLesen(await projektSchreiben(zustand.peek()));
  assert.equal((s.objekte.get("a") as { darstellung?: string }).darstellung, "konvex");
  // Ohne Auswahl: verständlicher Fehler
  uebernehmen("Auswahl weg", { ...zustand.peek(), auswahl: { objekte: [], teile: [] } });
  const f = await stapel({ schritte: [{ befehl: "ansicht.huellkoerper", antworten: ["quader"] }] }).catch((e: Error) => e);
  assert.match(JSON.stringify(f instanceof Error ? { text: f.message } : f), /erst Körper/);
});

// Entscheidung zur Alltagssprache: Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt es im Alltag
await test("Hüllkörper ohne Auswahl und die Wahl „normal“: die Werkstatt sagt Netzkörper, Szenenbaum und „Das echte Netz“ wie bisher, „Geführt“ STL-Teil, Teileliste und „Die echte Form“", async () => {
  await ruhe();
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const { fachwoerterIn } = await import("../src/befehle/woerter.ts");
  const { normalHinweis } = await import("../src/werkzeuge/huellkoerper.ts");
  uebernehmen("Auswahl weg", { ...zustand.peek(), auswahl: { objekte: [], teile: [] } });
  const text = async () => {
    const f = await stapel({ schritte: [{ befehl: "ansicht.huellkoerper", antworten: ["quader"] }] }).catch((e: Error) => e);
    return JSON.stringify(f instanceof Error ? { text: f.message } : f);
  };
  try {
    anordnungSetzen("werkstatt");
    assert.match(await text(), /Hüllkörper: erst Körper oder Netzkörper wählen \(eine Gruppe im Szenenbaum wählt ihre Teile\)/);
    assert.equal(normalHinweis(), "Das echte Netz");
    anordnungSetzen("gefuehrt");
    const t = await text();
    assert.match(t, /Hüllkörper: erst Körper oder STL-Teil wählen \(eine Gruppe in der Teileliste wählt ihre Teile\)/);
    assert.equal(normalHinweis(), "Die echte Form");
    assert.deepEqual(fachwoerterIn(t + normalHinweis()), []);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("Grobe Detailstufe einer Kugel (Ecken-Raster): ein Bruchteil der Dreiecke, nur vorhandene Ecken, Form bleibt", async () => {
  await ruhe();
  const h = (await roh.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 4 } })).koerper;
  const n = await roh.anfrage("tessellieren", { handle: h, qualitaet: "anzeige" });
  const g = grobIndizes(n.positionen, n.indizes);
  const fein = n.indizes.length / 3, grob = g.length / 3;
  assert.ok(grob >= 20 && grob * 10 < fein, `${grob} von ${fein} Dreiecken`);
  assert.ok(g.every((i) => i < n.positionen.length / 3), "nur Ecken des Netzes");
  assert.equal(new Set([...Array(grob).keys()].map((t) => [g[3 * t], g[3 * t + 1], g[3 * t + 2]].sort((a, b) => a - b).join())).size, grob, "keine doppelten");
  // Alle Ecken der groben Stufe liegen auf der Kugel (es sind ja Netz-Ecken); Volumen nahe dem der Kugel
  for (const i of g) nah(Math.hypot(n.positionen[3 * i], n.positionen[3 * i + 1], n.positionen[3 * i + 2]), 4, 1e-3, "auf der Kugel");
  const v = netzVolumen(n.positionen, g);
  const soll = (4 / 3) * Math.PI * 64;
  assert.ok(v > 0.7 * soll && v <= soll * 1.001, `Volumen ${v} zu ${soll} (Raster ${GROB_ZELLEN})`);
});

// ══ Netz-Speicher der Ansicht ═══════════════════════════════════════════════════════════════════════════════
// Stabilitäts-Durchgang 1.1: der Netz-Speicher der Bindung hielt höchstens 400 Einträge und warf den ältesten hinaus –
// auch wenn er noch gezeichnet war. Ab 401 verschiedenen Teilen bekam die zweite Instanz jedes Teils ein eigenes Netz
// (keine gemeinsamen Puffer), und jede Änderung (Verschieben, Umbenennen …) vernetzte alle Körper neu im Kern.
await test("Netz-Speicher der Ansicht mit 410 verschiedenen Teilen, je zweimal: eine Vernetzung und ein Netz je Teil, Verschieben vernetzt nichts", async () => {
  const { ansichtBinden2, zeichnet } = await import("../src/app/ansicht/bindung2.ts");
  const N = 410;
  laden(alsZustand(leereSzene()));
  await ruhe();
  const netzJeId = new Map<string, object>(); // je Körper das gezeichnete Netz (Identität = gemeinsame Puffer, ansicht2.ts)
  const teile: Record<string | symbol, unknown> = {
    koerperSetzen: (id: string, netz: object) => netzJeId.set(id, netz),
    entfernen: (id: string) => netzJeId.delete(id),
    ids: () => [...netzJeId.keys()],
    koerperAnzahl: () => netzJeId.size,
  };
  const ansicht = new Proxy(teile, { get: (t, p) => (p in t ? t[p] : () => {}), set: (t, p, v) => ((t[p] = v), true) });
  const los = ansichtBinden2(ansicht as unknown as Parameters<typeof ansichtBinden2>[0]);
  const ruhig = async () => {
    for (let still = 0; still < 3; ) {
      await schlaf(40);
      still = zeichnet.peek() === 0 ? still + 1 : 0;
    }
  };
  try {
    const hs: Handle[] = [];
    for (let i = 0; i < N; i++) hs.push((await k().anfrage("primitiv", { def: { art: "quader", ecke: [i * 3, 0, 0], groesse: [2, 2, 2] } })).koerper);
    let s = leereSzene();
    for (const [i, h] of hs.entries()) s = mitObjekt(s, koerper(`a${i}`, h, { herkunft: { datei: "gross.step" } } as Partial<SzObjekt>));
    const erste = await zaehlen(async () => (laden(alsZustand(s)), await ruhig()))();
    assert.equal(erste.anfragen.get("tessellieren"), N, "je Teil eine Vernetzung");
    // jedes Teil ein zweites Mal (gleiches Handle)
    for (const [i, h] of hs.entries()) s = mitObjekt(s, koerper(`b${i}`, h, { platzierung: verschiebung([0, 50, 0]), herkunft: { datei: "gross.step" } } as Partial<SzObjekt>));
    const zweite = await zaehlen(async () => (uebernehmen("zweite Instanzen", { szene: s, auswahl: { objekte: [], teile: [] } }), await ruhig()))();
    assert.equal(zweite.anfragen.get("tessellieren") ?? 0, 0, "zweite Instanzen: keine Vernetzung");
    assert.equal(netzJeId.size, 2 * N);
    assert.equal(new Set(netzJeId.values()).size, N, "gleiche Teile teilen ihr Netz");
    for (let i = 0; i < N; i += 37) assert.equal(netzJeId.get(`a${i}`), netzJeId.get(`b${i}`));
    // alles verschieben (nur Platzierung), zweimal
    for (let runde = 0; runde < 2; runde++) {
      let s2 = zustand.peek().szene;
      for (const o of [...s2.objekte.values()]) s2 = mitObjekt(s2, { ...o, platzierung: matMal(verschiebung([10, 0, 0]), o.platzierung) } as SzObjekt);
      const r = await zaehlen(async () => (uebernehmen("Verschieben", { szene: s2, auswahl: { objekte: [], teile: [] } }), await ruhig()))();
      assert.equal(r.anfragen.get("tessellieren") ?? 0, 0, `Verschieben ${runde + 1}: keine Vernetzung`);
    }
    // Teile, die nicht mehr in der Szene stehen, werden wieder verdrängt: der Speicher wächst nicht unbegrenzt
    laden(alsZustand(leereSzene()));
    await ruhig();
    const { netzSpeicherGroesse } = await import("../src/app/ansicht/bindung2.ts");
    const h2: Handle[] = [];
    for (let i = 0; i < 60; i++) h2.push((await k().anfrage("primitiv", { def: { art: "quader", ecke: [i * 3, 0, 0], groesse: [1, 1, 1] } })).koerper);
    let s3 = leereSzene();
    for (const [i, h] of h2.entries()) s3 = mitObjekt(s3, koerper(`c${i}`, h));
    laden(alsZustand(s3));
    await ruhig();
    assert.ok(netzSpeicherGroesse() <= 400, `Netz-Speicher ${netzSpeicherGroesse()} Einträge`);
  } finally {
    los();
  }
});

console.log(`\n${n} Tests grün (Kern: ${kernArt})`);
process.exit(0);
