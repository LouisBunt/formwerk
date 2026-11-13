// Vertrags-Suite für Protokoll v2 (src/kern2/protokoll.ts). Läuft gegen jeden Kern:
//   node scripts/vertrag-test.ts            → WASM-Kern (replicad)
//   node scripts/vertrag-test.ts --kern=nativ → fwkern aus ../native/kern2/index.mjs
//   … --ueber=port                          → derselbe Kern hinter PortKern wie im Renderer (WASM-Worker bzw.
//                                              electron/kernhost.mjs im Worker), siehe vertrag-worker-test.ts
// Das „Tor zum Umschalten“ (fahrplan.md, Track K) verlangt: beide Kerne grün, gleiche Zahlen.
// Eigenes Addon (z. B. aus einem privaten Build-Ordner): FW_ADDON_PATH=/pfad/formwerk_native.node

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { geschlossenheit, ueberhaenge } from "../src/analyse/netz.ts";
import type { Anfragen, Ebene, FlaechenInfo, Handle, Info, KernV2, KurvenDef, Tag, Vec3 } from "../src/kern2/protokoll.ts";
import { KEGEL_MIN_STEIGUNG, KEGEL_NULL, KernFehler } from "../src/kern2/protokoll.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
const ueberPort = process.argv.includes("--ueber=port");

// OpenCascade (WASM) einmal je Prozess laden: für den WASM-Kern und für Testprofile, die direkt mit OpenCascade gebaut
// werden – auch im nativen Lauf und über den Port, beide Kerne lesen dann dieselben BREP-Bytes (siehe brepText)
// biome-ignore lint: OpenCascade-Objekte sind untypisiert genug, dass `any` hier ehrlicher ist
type OC = any;
let ocGeladen: Promise<OC> | undefined;
function occ(): Promise<OC> {
  ocGeladen ??= (async () => {
    const { setOC } = await import("replicad");
    const oc = await (await import("replicad-opencascadejs")).default({ print: () => {} });
    setOC(oc);
    return oc;
  })();
  return ocGeladen;
}

async function wasmKernLaden(): Promise<KernV2> {
  await occ();
  const { WasmKern } = await import("../src/kern2/wasm/wasmkern.ts");
  return new WasmKern();
}

async function kernLaden(): Promise<KernV2> {
  if (ueberPort) {
    const { portKernStarten } = await import("./vertrag-worker-test.ts");
    return (await portKernStarten(kernArt === "nativ" ? "nativ" : "wasm")).kern;
  }
  if (kernArt === "nativ") {
    const pfad = new URL("../../native/kern2/index.mjs", import.meta.url).href;
    const m = (await import(pfad)) as { erzeugeNativKern(): Promise<KernV2> };
    return m.erzeugeNativKern();
  }
  return wasmKernLaden();
}

const k = await kernLaden();
// Kindprozess des Tests „Speicher je Kegel“ (siehe dort): nur messen, keine Suite
const sonde = process.argv.find((a) => a.startsWith("--speicher-sonde="))?.split("=")[1];
if (sonde) {
  const [pfad, n] = sonde.split(":");
  console.log(JSON.stringify({ belegt: await speicherSonde(pfad, Number(n)) }));
  process.exit(0);
}
// Kindprozess des Tests „Beenden mitten in einer Anfrage“: eine lange Anfrage läuft, der Prozess endet nach `ms` hart
const beendenNach = process.argv.find((a) => a.startsWith("--beenden-sonde="))?.split("=")[1];
if (beendenNach !== undefined) {
  const kugeln: Handle[] = [];
  for (let i = 0; i < 30; i++) kugeln.push((await k.anfrage("primitiv", { def: { art: "kugel", mitte: [i * 0.7, 0, 0], radius: 3 } })).koerper);
  void k.anfrage("boolean", { art: "vereinen", ziel: kugeln[0], werkzeuge: kugeln.slice(1) }).catch(() => {});
  setTimeout(() => process.exit(0), Number(beendenNach));
  await new Promise(() => {}); // Rest der Suite nicht laufen lassen
}
// Analytische Fälle eng (OpenCascade rechnet Volumen ebener/zylindrischer Körper fast exakt), Abnahme A verlangt 0,01 %
const nahe = (a: number, b: number, rel = 1e-6) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * rel);
let bestanden = 0;
const zeiten: [string, number][] = [];
async function test(name: string, f: () => Promise<void>) {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  bestanden++;
  const ms = performance.now() - t0;
  zeiten.push([name, ms]);
  console.log(`✓ ${name} (${ms.toFixed(0)} ms)`);
}
async function wirft(p: Promise<unknown>, code: KernFehler["code"]) {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof Error, "Fehler ist kein Error");
    assert.equal((e as KernFehler).code, code, `falscher Fehlercode: ${(e as KernFehler).code} – ${(e as Error).message}`);
    return;
  }
  assert.fail(`erwartet: Fehler ${code}`);
}

// Fingerabdruck eines Shapes: Volumen, Fläche, Tags und Lage aller Teilformen – muss nach jeder Operation gleich bleiben
async function abdruck(h: Handle) {
  const i = await k.anfrage("info", { handle: h });
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return JSON.stringify([r(i.volumen), r(i.flaeche), i.flaechen.map((f) => [f.tag, r(f.flaeche), f.mitte.map(r)]), i.kanten.map((e) => [e.tag, r(e.laenge), e.mitte.map(r)])]);
}

const BETT: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
const quader = async (ecke: Vec3, groesse: Vec3) => (await k.anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
const volumen = async (h: Handle) => (await k.anfrage("info", { handle: h })).volumen;
const rechteck = async (x0: number, y0: number, x1: number, y1: number, z = 0) =>
  (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]] } })).kurve;

console.log(`Kern: ${kernArt}${ueberPort ? " über PortKern" : ""}`);

await test("status meldet Protokoll 2", async () => {
  const s = await k.anfrage("status", {});
  assert.equal(s.protokoll, 2);
  assert.equal(s.kern, kernArt === "nativ" ? "nativ" : "wasm");
});

await test("Grundkörper: Quader, Zylinder, Kugel", async () => {
  const q = await quader([0, 0, 0], [10, 20, 30]);
  const i = await k.anfrage("info", { handle: q });
  assert.ok(nahe(i.volumen, 6000));
  assert.equal(i.flaechen.length, 6);
  assert.equal(i.kanten.length, 12);
  assert.ok(i.gueltig && i.art === "koerper" && i.koerper === 1);
  assert.deepEqual(i.min.map((v) => Math.round(v)), [0, 0, 0]);
  assert.equal(new Set([...i.flaechen.map((f) => f.tag), ...i.kanten.map((x) => x.tag)]).size, 18, "Tags nicht eindeutig");
  const z = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 5, hoehe: 10 } })).koerper;
  assert.ok(nahe(await volumen(z), Math.PI * 250));
  const s = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 3 } })).koerper;
  assert.ok(nahe(await volumen(s), (4 / 3) * Math.PI * 27));
});

await test("Eingabefehler und unbekannte Handles", async () => {
  await wirft(k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [0, 1, 1] } }), "ungueltige_eingabe");
  await wirft(k.anfrage("info", { handle: 987654 }), "nicht_gefunden");
  // Handles sind ganze Zahlen: h + 0,5 oder h + 2³² treffen kein fremdes Shape (fwkern schnitt früher auf h ab)
  const q = await quader([0, 0, 0], [1, 1, 1]);
  for (const falsch of [q + 0.5, q + 2 ** 32]) {
    await wirft(k.anfrage("info", { handle: falsch }), "nicht_gefunden");
    await wirft(k.anfrage("boolean", { art: "vereinen", ziel: q, werkzeuge: [falsch] }), "nicht_gefunden");
    await wirft(k.anfrage("drehen", { profil: falsch, achse: { punkt: [0, 0, 0], richtung: [0, 0, 1] } }), "nicht_gefunden");
  }
});

await test("Regionen: Rechteck → 1, zwei überlappende Kreise → 3, Linie quer durchs Rechteck → 2", async () => {
  const r1 = await k.anfrage("regionen", { ebene: BETT, kurven: [await rechteck(0, 0, 40, 20)] });
  assert.equal(r1.regionen.length, 1);
  assert.ok(nahe((await k.anfrage("info", { handle: r1.regionen[0] })).flaeche, 800));
  const kreis = async (x: number) => (await k.anfrage("kurve", { def: { art: "kreis", mitte: [x, 0, 0], normale: [0, 0, 1], radius: 10 } })).kurve;
  const r3 = await k.anfrage("regionen", { ebene: BETT, kurven: [await kreis(0), await kreis(12)] });
  assert.equal(r3.regionen.length, 3);
  const linie = (await k.anfrage("kurve", { def: { art: "linie", a: [20, -5, 0], b: [20, 25, 0] } })).kurve;
  const r2 = await k.anfrage("regionen", { ebene: BETT, kurven: [await rechteck(0, 0, 40, 20), linie] });
  assert.equal(r2.regionen.length, 2);
});

await test("Hochziehen einer Region: Volumen, Boden behält den Tag der Region", async () => {
  const [region] = (await k.anfrage("regionen", { ebene: BETT, kurven: [await rechteck(0, 0, 40, 20)] })).regionen;
  const regionTag = (await k.anfrage("info", { handle: region })).flaechen[0].tag;
  const r = await k.anfrage("hochziehen", { profil: region, hoehe: 10 });
  const i = await k.anfrage("info", { handle: r.koerper });
  assert.ok(nahe(i.volumen, 8000));
  assert.equal(i.flaechen.length, 6);
  const boden = i.flaechen.find((f) => f.ebene && f.ebene.normale[2] < -0.99);
  assert.equal(boden?.tag, regionTag, "Bodenfläche hat den Tag der Region verloren");
  assert.ok(r.historie.erzeugtAus.length >= 4, "Mantelflächen sollten aus den Profilkanten erzeugt sein");
  // Geschlossene Kurve direkt hochgezogen: die Mantelflächen stammen aus den Kanten der Kurve
  const kurve = await rechteck(0, 0, 10, 10);
  const kurvenKanten = new Set((await k.anfrage("info", { handle: kurve })).kanten.map((e) => e.tag));
  const w = await k.anfrage("hochziehen", { profil: kurve, hoehe: 5 });
  const wi = await k.anfrage("info", { handle: w.koerper });
  assert.ok(nahe(wi.volumen, 500) && wi.koerper === 1, `Kurve muss zu einem Volumenkörper werden (Volumen ${wi.volumen})`);
  // `richtung` gibt nur die Richtung vor, `hoehe` die Länge (auch bei nicht normierter Richtung)
  const schraeg = await k.anfrage("hochziehen", { profil: kurve, hoehe: 5, richtung: [0, 0, 2] });
  assert.ok(nahe(await volumen(schraeg.koerper), 500));
  const runter = await k.anfrage("hochziehen", { profil: kurve, hoehe: 5, richtung: [0, 0, -1] });
  const ri = await k.anfrage("info", { handle: runter.koerper });
  assert.ok(nahe(ri.volumen, 500) && nahe(ri.min[2], -5));
  const herkunft = w.historie.erzeugtAus.flatMap(([, q]) => q);
  assert.equal(herkunft.filter((t) => kurvenKanten.has(t)).length, 4, "Mantelflächen kennen die Kurvenkanten nicht");
});

await test("Boolean: abziehen, unbeteiligte Fläche behält ihren Tag", async () => {
  const q = await quader([0, 0, 0], [40, 40, 10]);
  const vorher = await k.anfrage("info", { handle: q });
  const bodenTag = vorher.flaechen.find((f) => f.ebene && f.ebene.normale[2] < -0.99)!.tag;
  const z = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [20, 20, 5], achse: [0, 0, 1], radius: 5, hoehe: 10 } })).koerper;
  const [aq, az] = [await abdruck(q), await abdruck(z)];
  const r = await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [z] });
  assert.equal(await abdruck(q), aq, "Ziel wurde verändert");
  assert.equal(await abdruck(z), az, "Werkzeug wurde verändert");
  const nachher = await k.anfrage("info", { handle: r.koerper });
  assert.ok(nahe(nachher.volumen, 16000 - Math.PI * 25 * 5));
  assert.ok(nachher.flaechen.some((f) => f.tag === bodenTag), "Boden-Tag fehlt nach dem Abziehen");
  assert.deepEqual(new Map(r.historie.abbildung).get(bodenTag), [bodenTag]);
  const v = await k.anfrage("boolean", { art: "vereinen", ziel: q, werkzeuge: [await quader([40, 0, 0], [10, 40, 10])] });
  assert.ok(nahe(await volumen(v.koerper), 20000));
  assert.equal((await k.anfrage("info", { handle: v.koerper })).flaechen.length, 6, "koplanare Flächen nicht vereint");
  const s = await k.anfrage("boolean", { art: "schneiden", ziel: q, werkzeuge: [await quader([30, 30, 0], [20, 20, 20])] });
  assert.ok(nahe(await volumen(s.koerper), 1000));
  // Schnitt ohne Überlappung: leeres Ergebnis, info muss trotzdem antworten (Auto-Boolean prüft so die Materialseite)
  const leer = await k.anfrage("boolean", { art: "schneiden", ziel: q, werkzeuge: [await quader([100, 100, 100], [5, 5, 5])] }).catch(() => null);
  if (leer) {
    const li = await k.anfrage("info", { handle: leer.koerper });
    assert.equal(li.volumen, 0);
    assert.equal(li.flaechen.length, 0);
  }
});

await test("Hochziehen mit Auto-Boolean auf einen Körper", async () => {
  const platte = await quader([-30, -20, 0], [60, 40, 5]);
  const [region] = (await k.anfrage("regionen", { ebene: { ...BETT, ursprung: [0, 0, 5] }, kurven: [await rechteck(-5, -5, 5, 5, 5)] })).regionen;
  const regionKanten = new Set((await k.anfrage("info", { handle: region })).kanten.map((e) => e.tag));
  const r = await k.anfrage("hochziehen", { profil: region, hoehe: 10, boolean: { art: "vereinen", ziel: platte } });
  assert.ok(nahe(await volumen(r.koerper), 12000 + 1000));
  const ergebnisFlaechen = new Set((await k.anfrage("info", { handle: r.koerper })).flaechen.map((f) => f.tag));
  const mantel = r.historie.erzeugtAus.filter(([g, q]) => ergebnisFlaechen.has(g) && q.some((t) => regionKanten.has(t)));
  assert.equal(mantel.length, 4, "Auto-Boolean hat die Herkunft der Mantelflächen verloren");
  const loch = await k.anfrage("hochziehen", { profil: region, hoehe: -5, boolean: { art: "abziehen", ziel: platte } });
  assert.ok(nahe(await volumen(loch.koerper), 12000 - 500));
});

async function senkrechteKante(h: Handle, x: number, y: number): Promise<Tag> {
  const i = await k.anfrage("info", { handle: h });
  const kante = i.kanten.find((e) => Math.abs(e.mitte[0] - x) < 1e-6 && Math.abs(e.mitte[1] - y) < 1e-6 && Math.abs(e.a[2] - e.b[2]) > 1);
  assert.ok(kante, `keine senkrechte Kante bei ${x}/${y}`);
  return kante.tag;
}

await test("Rundung und Fase an getaggter Kante, Rundungsfläche stammt aus der Kante", async () => {
  const q = await quader([0, 0, 0], [40, 30, 20]);
  const t = await senkrechteKante(q, 40, 30);
  const vorher = await abdruck(q);
  const r = await k.anfrage("rundung", { koerper: q, kanten: [t], radius: 5 });
  assert.ok(nahe(await volumen(r.koerper), 24000 - (25 - (Math.PI * 25) / 4) * 20));
  assert.ok(r.historie.erzeugtAus.some(([, quelle]) => quelle.includes(t)), "Rundungsfläche ohne Herkunft");
  const f = await k.anfrage("fase", { koerper: q, kanten: [t], breite: 4 });
  assert.ok(nahe(await volumen(f.koerper), 24000 - 0.5 * 16 * 20));
  await wirft(k.anfrage("rundung", { koerper: q, kanten: [t], radius: 40 }), "geometrie_fehlgeschlagen");
  await wirft(k.anfrage("rundung", { koerper: q, kanten: [123456789], radius: 2 }), "nicht_gefunden");
  assert.equal(await abdruck(q), vorher, "Eingabe nach Rundung/Fase/Fehlschlag verändert");
});

await test("1.1 Rundung und Fase: nicht berührte Kanten und Flächen behalten ihre Tags (t → [t], im Ergebnis), die gerundete fällt weg", async () => {
  // Quader 20 × 20 × 10, gerundet bzw. gefast wird die senkrechte Kante bei (20, 20): die Kanten der Ecke (0, 0, 0) und
  // alle Flächen bleiben (der WASM-Build meldete sie per IsDeleted als gelöscht – Punktmaße verloren dort ihren Bezug)
  const q = await quader([0, 0, 0], [20, 20, 10]);
  const i0 = await k.anfrage("info", { handle: q });
  const t = await senkrechteKante(q, 20, 20);
  const amUrsprung = i0.kanten.filter((e) => [e.a, e.b].some((p) => p.every((x) => Math.abs(x) < 1e-9))).map((e) => e.tag);
  assert.equal(amUrsprung.length, 3, "drei Kanten an der Ecke (0, 0, 0)");
  for (const r of [await k.anfrage("rundung", { koerper: q, kanten: [t], radius: 2 }), await k.anfrage("fase", { koerper: q, kanten: [t], breite: 2 })]) {
    const abb = new Map(r.historie.abbildung);
    const neu = new Set([...(await k.anfrage("info", { handle: r.koerper })).kanten.map((e) => e.tag), ...(await k.anfrage("info", { handle: r.koerper })).flaechen.map((f) => f.tag)]);
    for (const x of [...amUrsprung, ...i0.flaechen.map((f) => f.tag)]) {
      assert.deepEqual(abb.get(x), [x], `Tag ${x}: ${JSON.stringify(abb.get(x))}`);
      assert.ok(neu.has(x), `Tag ${x} fehlt im Ergebnis`);
    }
    assert.deepEqual(abb.get(t), [], "die gerundete bzw. gefaste Kante gibt es nicht mehr");
  }
});

await test("Einbacken: verschoben, neue Tags mit Abbildung; Kopie + Original vereinen ohne doppelte Tags", async () => {
  const q = await quader([0, 0, 0], [10, 10, 10]);
  const alt = await k.anfrage("info", { handle: q });
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 15, -5, 2, 1]; // spaltenweise: Translation (15, -5, 2)
  const r = await k.anfrage("einbacken", { handle: q, matrix: m });
  const i = await k.anfrage("info", { handle: r.handle });
  assert.deepEqual(i.min.map((v) => Math.round(v * 1000) / 1000), [15, -5, 2]);
  const altTags = new Set([...alt.flaechen, ...alt.kanten].map((x) => x.tag));
  assert.ok([...i.flaechen, ...i.kanten].every((x) => !altTags.has(x.tag)), "Einbacken muss neue Abstammungslinien beginnen");
  const abb = new Map(r.historie.abbildung);
  for (const f of alt.flaechen) {
    const neu = abb.get(f.tag);
    assert.equal(neu?.length, 1, `Fläche ${f.tag} ohne eindeutige Abbildung`);
    const g = i.flaechen.find((x) => x.tag === neu![0])!;
    assert.ok(nahe(g.mitte[0], f.mitte[0] + 15) && nahe(g.mitte[1], f.mitte[1] - 5), "Abbildung zeigt auf die falsche Fläche");
  }
  // Duplikat (gleiches Handle, andere Platzierung) eingebacken und mit dem Original vereint
  const kopie = (await k.anfrage("einbacken", { handle: q, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 0, 0, 1] })).handle;
  const v = await k.anfrage("boolean", { art: "vereinen", ziel: q, werkzeuge: [kopie] });
  const vi = await k.anfrage("info", { handle: v.koerper });
  const alle = [...vi.flaechen, ...vi.kanten].map((x) => x.tag);
  assert.equal(new Set(alle).size, alle.length, "doppelte Tags im Ergebnis");
  assert.ok(nahe(vi.volumen, 2000));
  // Nur starre/gleichmäßig skalierte Matrizen
  await wirft(k.anfrage("einbacken", { handle: q, matrix: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }), "ungueltige_eingabe");
  await wirft(k.anfrage("einbacken", { handle: q, matrix: [1, 0, 0, 0, 0.5, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }), "ungueltige_eingabe");
  await wirft(k.anfrage("einbacken", { handle: q, matrix: [1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }), "ungueltige_eingabe");
  const gross = await k.anfrage("einbacken", { handle: q, matrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] });
  assert.ok(nahe(await volumen(gross.handle), 8000));
  const spiegel = await k.anfrage("einbacken", { handle: q, matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
  const si = await k.anfrage("info", { handle: spiegel.handle });
  assert.ok(nahe(si.volumen, 1000) && si.gueltig && nahe(si.min[0], -10));
});

await test("Info: Achse und Radius für Zylinder, Mittelpunkt für Kugel", async () => {
  const z = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [3, 4, 0], achse: [0, 0, 1], radius: 2.5, hoehe: 10 } })).koerper;
  const mantel = (await k.anfrage("info", { handle: z })).flaechen.find((f) => f.typ === "zylinder");
  assert.ok(mantel?.achse, "Zylinderfläche ohne Achse");
  assert.ok(nahe(mantel.achse.radius, 2.5));
  assert.ok(nahe(Math.abs(mantel.achse.richtung[2]), 1));
  assert.ok(nahe(mantel.achse.punkt[0], 3) && nahe(mantel.achse.punkt[1], 4));
  const s = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [1, 2, 3], radius: 4 } })).koerper;
  const kugel = (await k.anfrage("info", { handle: s })).flaechen.find((f) => f.typ === "kugel");
  assert.ok(kugel?.kugel && nahe(kugel.kugel.radius, 4) && kugel.kugel.mitte.every((v, i) => nahe(v, [1, 2, 3][i])));
});

// ── Primitiv „kegel“ (Senkungen, Bohrspitzen) ──────────────────────────────
// Verglichen werden Volumen, Flächentypen, Lage und die Kegelfläche – nicht Kanten- oder Tag-Anzahl: Naht und
// Spitzenkante entstehen je Kern auf anderem Weg (WASM: MakeRevol, fwkern: MakeCone).
const kegel = async (basis: Vec3, achse: Vec3, radius1: number, radius2: number, hoehe: number) =>
  (await k.anfrage("primitiv", { def: { art: "kegel", basis, achse, radius1, radius2, hoehe } })).koerper;
const stumpfVolumen = (r1: number, r2: number, h: number) => ((Math.PI * h) / 3) * (r1 * r1 + r1 * r2 + r2 * r2);
const einheit = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const punktDazu = (p: Vec3, a: Vec3, s: number): Vec3 => [p[0] + a[0] * s, p[1] + a[1] * s, p[2] + a[2] * s];
const skalar3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const naheVec = (a: Vec3, b: Vec3, tol = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

// Kegelfläche aus info gegen den erwarteten Kegel prüfen – unabhängig davon, welchen Achsenpunkt der Kern meldet
function kegelflaechePruefen(f: FlaechenInfo, basis: Vec3, achse: Vec3, r1: number, r2: number, h: number) {
  assert.ok(f.achse, `Kegelfläche ohne Achse (Kern ${kernArt})`);
  assert.ok(typeof f.achse.halbwinkel === "number", "Kegelfläche ohne Halbwinkel");
  const a = einheit(achse), d = f.achse.richtung;
  assert.ok(nahe(Math.abs(skalar3(d, a)), 1), "Kegelachse nicht parallel zur Achse");
  const zuBasis: Vec3 = [basis[0] - f.achse.punkt[0], basis[1] - f.achse.punkt[1], basis[2] - f.achse.punkt[2]];
  const t = skalar3(zuBasis, d);
  assert.ok(naheVec(punktDazu(f.achse.punkt, d, t), basis), "Achsenpunkt liegt nicht auf der Kegelachse");
  const steigung = Math.tan((f.achse.halbwinkel * Math.PI) / 180);
  assert.ok(nahe(Math.abs(f.achse.halbwinkel), (Math.atan(Math.abs(r1 - r2) / h) * 180) / Math.PI), `Halbwinkel ${f.achse.halbwinkel}°`);
  assert.ok(nahe(f.achse.radius + t * steigung, r1), "Radius in basis stimmt nicht");
  assert.ok(nahe(f.achse.radius + (t + h * skalar3(d, a)) * steigung, r2), "Radius am Ende stimmt nicht");
}

await test("Kegel: Stumpf, Spitze oben/unten, schräge Achse – Volumen, Flächen, Lage, Kegelfläche", async () => {
  const faelle: { basis: Vec3; achse: Vec3; r1: number; r2: number; h: number; typen: string[] }[] = [
    { basis: [0, 0, 0], achse: [0, 0, 1], r1: 3, r2: 1.5, h: 2, typen: ["eben", "eben", "kegel"] },
    { basis: [0, 0, 0], achse: [0, 0, 1], r1: 3, r2: 0, h: 2, typen: ["eben", "kegel"] },
    { basis: [5, -4, 1], achse: [0, 0, 1], r1: 0, r2: 3, h: 2, typen: ["eben", "kegel"] },
    { basis: [1, 2, 3], achse: [1, 1, 1], r1: 3, r2: 1.5, h: 2, typen: ["eben", "eben", "kegel"] }, // nicht normiert
    { basis: [0, 0, 0], achse: [0, -1, 0], r1: 1.5, r2: 4, h: 7.5, typen: ["eben", "eben", "kegel"] }, // aufweitend
  ];
  for (const { basis, achse, r1, r2, h, typen } of faelle) {
    const i = await k.anfrage("info", { handle: await kegel(basis, achse, r1, r2, h) });
    const fall = `r1=${r1} r2=${r2} h=${h} Achse ${achse}`;
    assert.ok(nahe(i.volumen, stumpfVolumen(r1, r2, h)), `${fall}: Volumen ${i.volumen}`);
    assert.ok(i.gueltig && i.art === "koerper" && i.koerper === 1, `${fall}: kein gültiger Volumenkörper`);
    assert.deepEqual(i.flaechen.map((f) => f.typ).sort(), typen, `${fall}: Flächentypen`);
    const alle = [...i.flaechen, ...i.kanten].map((x) => x.tag);
    assert.equal(new Set(alle).size, alle.length, `${fall}: Tags nicht eindeutig`);
    // Die ebenen Kreisflächen sitzen in basis bzw. basis + achse·h, Normale nach außen, Fläche π·r²
    const a = einheit(achse), oben = punktDazu(basis, a, h);
    for (const [r, mitte, normale] of [[r1, basis, a.map((v) => -v)], [r2, oben, a]] as [number, Vec3, Vec3][]) {
      const deckel = i.flaechen.find((f) => f.typ === "eben" && naheVec(f.mitte, mitte));
      if (r === 0) {
        assert.equal(deckel, undefined, `${fall}: in der Spitze darf keine Fläche liegen`);
        continue;
      }
      assert.ok(deckel?.ebene, `${fall}: Deckfläche bei ${mitte} fehlt`);
      assert.ok(nahe(deckel.flaeche, Math.PI * r * r), `${fall}: Deckfläche ${deckel.flaeche}`);
      assert.ok(nahe(skalar3(deckel.ebene.normale, normale), 1), `${fall}: Deckflächen-Normale zeigt nicht nach außen`);
    }
    // Hüllquader in Achsrichtung: genau von basis bis basis + achse·h (bei schrägen Achsen nur grob)
    if (achse[0] === 0 && achse[1] === 0) {
      assert.ok(nahe(i.min[2], basis[2], 1e-4) && nahe(i.max[2], basis[2] + h, 1e-4), `${fall}: Hüllquader in z`);
      const rMax = Math.max(r1, r2);
      assert.ok(Math.abs(i.max[0] - basis[0] - rMax) < 1e-3 && Math.abs(i.min[0] - basis[0] + rMax) < 1e-3, `${fall}: Hüllquader in x`);
    }
    kegelflaechePruefen(i.flaechen.find((f) => f.typ === "kegel")!, basis, achse, r1, r2, h);
  }
});

await test("Kegel: winziger Radius zählt als Spitze, Netz bleibt geschlossen", async () => {
  const spitz = await k.anfrage("info", { handle: await kegel([0, 0, 0], [0, 0, 1], 3, KEGEL_NULL / 2, 2) });
  assert.ok(nahe(spitz.volumen, stumpfVolumen(3, 0, 2)), `Volumen ${spitz.volumen}`);
  assert.deepEqual(spitz.flaechen.map((f) => f.typ).sort(), ["eben", "kegel"]);
  for (const h of [await kegel([0, 0, 0], [0, 0, 1], 3, 1.5, 2), await kegel([0, 0, 0], [1, 0, 0], 0, 2, 5)]) {
    const n = await k.anfrage("tessellieren", { handle: h, qualitaet: "anzeige" });
    const g = geschlossenheit(n.positionen, n.indizes);
    assert.equal(g.offeneKanten, 0, "Kegelnetz hat offene Kanten");
    assert.equal(g.falschOrientiert, 0, "Kegelnetz falsch orientiert");
    assert.equal(n.flaechen.reduce((s, f) => s + f.anzahl, 0), n.indizes.length);
    const i = await k.anfrage("info", { handle: h });
    const kreis = i.kanten.find((e) => e.kreis && e.kreis.radius > 1);
    assert.ok(kreis && n.fangpunkte.some((p) => p.art === "zentrum" && naheVec(p.p, kreis.kreis!.mitte)), "Zentrum der Kreiskante fehlt als Fangpunkt");
    // Die Spitze ist eine Ecke, kein Kreis: keine Kreiskante mit Radius 0, kein „zentrum“ dort (wie fwkern)
    assert.ok(i.kanten.every((e) => !e.kreis || e.kreis.radius > KEGEL_NULL), "entartete Kante als Kreis gemeldet");
    assert.equal(n.fangpunkte.filter((p) => p.art === "zentrum").length, i.kanten.filter((e) => e.kreis).length, "Fangpunkt „zentrum“ ohne Kreiskante (Spitze?)");
  }
});

await test("Kegel: eingebacken (gespiegelt, doppelt so groß) – Kegelfläche wandert mit", async () => {
  const h = await kegel([1, 2, 3], [1, 1, 1], 3, 1, 4);
  // spaltenweise: x gespiegelt, alles ×2, verschoben um (10, 0, -5)
  const m = [-2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 10, 0, -5, 1];
  const welt = (p: Vec3): Vec3 => [-2 * p[0] + 10, 2 * p[1], 2 * p[2] - 5];
  const e = await k.anfrage("einbacken", { handle: h, matrix: m });
  const i = await k.anfrage("info", { handle: e.handle });
  assert.ok(nahe(i.volumen, 8 * stumpfVolumen(3, 1, 4)) && i.gueltig, `Volumen ${i.volumen}`);
  kegelflaechePruefen(i.flaechen.find((f) => f.typ === "kegel")!, welt([1, 2, 3]), [-1, 1, 1], 6, 2, 8);
});

await test("Kegel: Eingabefehler → ungueltige_eingabe, kein Handle bleibt übrig", async () => {
  const def = { art: "kegel" as const, basis: [0, 0, 0] as Vec3, achse: [0, 0, 1] as Vec3, radius1: 3, radius2: 1, hoehe: 2 };
  const vorher = (await k.anfrage("status", {})).handles;
  const falsch: [string, Record<string, unknown>][] = [
    ["Höhe 0", { hoehe: 0 }],
    ["Höhe negativ", { hoehe: -2 }],
    ["Höhe winzig", { hoehe: KEGEL_MIN_STEIGUNG / 2 }],
    ["zu flach (Scheibe)", { radius1: 1000, radius2: 0, hoehe: 0.5 }],
    ["fast eben", { radius1: 1000, radius2: 0, hoehe: 1e-4 }],
    ["Radius negativ", { radius1: -1 }],
    ["Radius 2 negativ", { radius2: -0.5 }],
    ["beide Radien 0", { radius1: 0, radius2: 0 }],
    ["beide Radien winzig", { radius1: KEGEL_NULL / 2, radius2: 0 }],
    ["gleiche Radien", { radius1: 2, radius2: 2 }],
    ["fast gleiche Radien", { radius1: 3, radius2: 3 + KEGEL_MIN_STEIGUNG / 2 }],
    ["fast gleich auf großer Höhe", { radius1: 3, radius2: 3.05, hoehe: 100 }],
    ["Achse 0", { achse: [0, 0, 0] }],
    ["Radius NaN", { radius2: Number.NaN }],
    ["Höhe unendlich", { hoehe: Number.POSITIVE_INFINITY }],
    ["Basis unvollständig", { basis: [0, 0] }],
    ["Radius fehlt", { radius2: undefined }],
  ];
  for (const [name, aenderung] of falsch) {
    try {
      await wirft(k.anfrage("primitiv", { def: { ...def, ...aenderung } as never }), "ungueltige_eingabe");
    } catch (e) {
      throw new Error(`${name}: ${(e as Error).message}`);
    }
  }
  assert.equal((await k.anfrage("status", {})).handles, vorher, "abgelehnter Kegel hat ein Handle hinterlassen");
  // Knapp innerhalb der Grenzen ist es noch ein Kegel – in beiden Kernen mit Kegelfläche, nicht Zylinder/Drehfläche
  const knapp = 3 + 1.5 * KEGEL_MIN_STEIGUNG * 2;
  for (const [r1, r2, h, typen] of [[3, knapp, 2, ["eben", "eben", "kegel"]], [1000, 0, 1.5 * KEGEL_MIN_STEIGUNG * 1000, ["eben", "kegel"]]] as const) {
    const ki = await k.anfrage("info", { handle: await kegel([0, 0, 0], [0, 0, 1], r1, r2, h) });
    assert.ok(nahe(ki.volumen, stumpfVolumen(r1, r2, h)) && ki.gueltig, `Grenzfall r1=${r1} r2=${r2} h=${h}: Volumen ${ki.volumen}`);
    assert.deepEqual(ki.flaechen.map((f) => f.typ).sort(), typen, `Grenzfall r1=${r1} r2=${r2} h=${h}`);
  }
  // Endliche, aber riesige Achse: normiert wird überlaufsicher
  assert.ok(nahe(await volumen(await kegel([0, 0, 0], [1e200, 1e200, 1e200], 3, 1, 2)), stumpfVolumen(3, 1, 2)), "riesige Achse");
});

// Nur WASM: gp_Cone fehlt dort, die Kegelachse wird aus Flächenpunkten nachgerechnet (kegelAchse). Geprüft an
// synthetischen OpenCascade-Kegeln – auch an Flächen hinter der Spitze und mit Bezug in der Spitze (R = 0),
// wie sie aus fremden STEP-/BREP-Dateien kommen können.
if (kernArt === "wasm")
  await test("WASM: Kegelachse aus Flächenpunkten – Vorzeichen auch hinter der Spitze und bei R = 0", async () => {
    const { kegelAchse } = await import("../src/kern2/wasm/wasmkern.ts");
    const o: Vec3 = [1, 2, 3], z = einheit([1, 1, 0]), x = einheit([1, -1, 0.5]);
    const xs = einheit(punktDazu(x, z, -skalar3(x, z))); // X ⟂ Z
    const ys: Vec3 = [z[1] * xs[2] - z[2] * xs[1], z[2] * xs[0] - z[0] * xs[2], z[0] * xs[1] - z[1] * xs[0]];
    for (const [R, grad, v0, v1] of [[0, -45, -4, -1], [0, 30, 1, 3], [2, -20, -1, 1], [2, 20, -10, -8], [5, 60, 0, 2]]) {
      const al = (grad * Math.PI) / 180;
      const p = (u: number, v: number): Vec3 => {
        const rho = R + v * Math.sin(al);
        return [0, 1, 2].map((i) => o[i] + rho * (Math.cos(u) * xs[i] + Math.sin(u) * ys[i]) + v * Math.cos(al) * z[i]) as Vec3;
      };
      const ax = kegelAchse(p, v0, v1);
      assert.ok(ax?.halbwinkel !== undefined, `R=${R} α=${grad}: keine Achse`);
      for (const v of [v0, (v0 + v1) / 2, v1]) {
        const aufAchse = punktDazu(o, z, v * Math.cos(al));
        const t = skalar3([aufAchse[0] - ax.punkt[0], aufAchse[1] - ax.punkt[1], aufAchse[2] - ax.punkt[2]], ax.richtung);
        assert.ok(naheVec(punktDazu(ax.punkt, ax.richtung, t), aufAchse), `R=${R} α=${grad}: Achse falsch`);
        const r = ax.radius + t * Math.tan((ax.halbwinkel! * Math.PI) / 180);
        assert.ok(nahe(r, Math.abs(R + v * Math.sin(al))), `R=${R} α=${grad} v=${v}: Radius ${r} statt ${Math.abs(R + v * Math.sin(al))}`);
      }
    }
  });

await test("Senkung: Platte − Durchgang − 90°-Kegel in einem Boolean, Bohrspitze im Sackloch", async () => {
  // M3-Senkkopf: Schaft r 1,7 durch, Senkung r 3,46 an der Oberseite (z = 10), 0,5 mm Überstand nach oben
  const rs = 1.7, rk = 3.46, t = rk - rs, ue = 0.5;
  const platte = await quader([-10, -10, 0], [20, 20, 10]);
  const pi = await k.anfrage("info", { handle: platte });
  const bodenTag = pi.flaechen.find((f) => f.ebene && f.ebene.normale[2] < -0.99)!.tag;
  const deckelTag = pi.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!.tag;
  const schaft = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, -1], achse: [0, 0, 1], radius: rs, hoehe: 12 } })).koerper;
  const senkung = await kegel([0, 0, 10 - t], [0, 0, 1], rs, rk + ue, t + ue);
  const kegelTag = (await k.anfrage("info", { handle: senkung })).flaechen.find((f) => f.typ === "kegel")!.tag;
  const [ap, as, ak] = [await abdruck(platte), await abdruck(schaft), await abdruck(senkung)];
  const r = await k.anfrage("boolean", { art: "abziehen", ziel: platte, werkzeuge: [schaft, senkung] });
  assert.equal(await abdruck(platte), ap, "Platte wurde verändert");
  assert.equal(await abdruck(schaft), as, "Schaft wurde verändert");
  assert.equal(await abdruck(senkung), ak, "Kegel wurde verändert");
  const i = await k.anfrage("info", { handle: r.koerper });
  const erwartet = 4000 - Math.PI * rs * rs * 10 - (stumpfVolumen(rs, rk, t) - Math.PI * rs * rs * t);
  assert.ok(nahe(i.volumen, erwartet), `Senkungsvolumen ${i.volumen} statt ${erwartet}`);
  assert.ok(i.gueltig && i.koerper === 1, "Senkung ist kein gültiger Körper");
  const kegelFlaechen = i.flaechen.filter((f) => f.typ === "kegel");
  assert.equal(kegelFlaechen.length, 1, "genau eine Kegelfläche erwartet");
  const abb = new Map(r.historie.abbildung);
  assert.ok(abb.get(kegelTag)?.includes(kegelFlaechen[0].tag), "Kegelfläche hat den Tag des Werkzeugs verloren");
  assert.deepEqual(abb.get(bodenTag), [bodenTag], "Boden hat seinen Tag verloren");
  assert.ok(i.flaechen.some((f) => f.tag === deckelTag), "Oberseite hat ihren Tag verloren");
  // Die Senkung ist in der Oberseite genau r_k weit: Radius der Kegelfläche bei z = 10
  kegelflaechePruefen(kegelFlaechen[0], [0, 0, 10 - t], [0, 0, 1], rs, rk + ue, t + ue);
  const oberseite = i.flaechen.find((f) => f.tag === deckelTag)!;
  assert.ok(nahe(oberseite.flaeche, 400 - Math.PI * rk * rk), `Oberseite ${oberseite.flaeche} – Senkung zu groß/klein`);
  const n = await k.anfrage("tessellieren", { handle: r.koerper, qualitaet: "anzeige" });
  assert.equal(geschlossenheit(n.positionen, n.indizes).offeneKanten, 0, "Netz der Senkung ist offen");

  // Sackloch 6 mm tief mit 118°-Bohrspitze darunter (Kegel mit Spitze nach unten, ganz im Material)
  const rb = 1.25, tief = 6, spitze = rb / Math.tan((59 * Math.PI) / 180);
  const loch = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 10 - tief], achse: [0, 0, 1], radius: rb, hoehe: tief + 1 } })).koerper;
  const bohrspitze = await kegel([0, 0, 10 - tief], [0, 0, -1], rb, 0, spitze);
  const s = await k.anfrage("boolean", { art: "abziehen", ziel: platte, werkzeuge: [loch, bohrspitze] });
  const si = await k.anfrage("info", { handle: s.koerper });
  assert.ok(nahe(si.volumen, 4000 - Math.PI * rb * rb * tief - stumpfVolumen(rb, 0, spitze)), `Sackloch-Volumen ${si.volumen}`);
  assert.ok(si.gueltig && si.koerper === 1, "Sackloch ist kein gültiger Körper");
  assert.deepEqual(si.flaechen.map((f) => f.typ).filter((t) => t !== "eben").sort(), ["kegel", "zylinder"]);
});

await test("Abbruch: ausgelöstes Signal → „abgebrochen“, kein Handle bleibt übrig", async () => {
  await k.anfrage("aufraeumen", { lebend: [] });
  const vorab = new AbortController();
  vorab.abort();
  await wirft(k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [1, 1, 1] } }, { signal: vorab.signal }), "abgebrochen");
  const q = await quader([0, 0, 0], [40, 30, 20]);
  const t = await senkrechteKante(q, 40, 30);
  const mitten = new AbortController();
  const p = k.anfrage("rundung", { koerper: q, kanten: [t], radius: 5 }, { signal: mitten.signal });
  mitten.abort();
  await wirft(p, "abgebrochen");
  assert.equal((await k.anfrage("status", {})).handles, 1, "abgebrochenes Ergebnis wurde nicht verworfen");
});

await test("Tessellierung: Bereiche decken alles ab, Netz geschlossen, Tags bekannt, Fangpunkte", async () => {
  const q = await quader([0, 0, 0], [10, 20, 30]);
  const z = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [5, 10, -1], achse: [0, 0, 1], radius: 3, hoehe: 40 } })).koerper;
  const h = (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [z] })).koerper;
  const vorher = await abdruck(h);
  const n = await k.anfrage("tessellieren", { handle: h, qualitaet: "anzeige" });
  assert.equal(await abdruck(h), vorher, "Tessellieren hat das Shape verändert");
  const i = await k.anfrage("info", { handle: h });
  assert.equal(n.flaechen.reduce((s, f) => s + f.anzahl, 0), n.indizes.length);
  const flaechenTags = new Set(i.flaechen.map((f) => f.tag));
  assert.ok(n.flaechen.every((f) => flaechenTags.has(f.tag)), "Netz enthält unbekannte Flächen-Tags");
  const kantenTags = new Set(i.kanten.map((e) => e.tag));
  assert.ok(n.kanten.every((e) => kantenTags.has(e.tag) && e.punkte.length >= 6), "Kanten-Polylinien unvollständig");
  const g = geschlossenheit(n.positionen, n.indizes);
  assert.equal(g.offeneKanten, 0);
  assert.equal(g.falschOrientiert, 0);
  assert.ok(n.fangpunkte.filter((p) => p.art === "ecke").length >= 8);
  assert.ok(n.fangpunkte.some((p) => p.art === "zentrum" && Math.abs(p.p[0] - 5) < 1e-6 && Math.abs(p.p[1] - 10) < 1e-6));
  const grob = await k.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" });
  assert.ok(grob.toleranz > n.toleranz && grob.indizes.length <= n.indizes.length);
});

// Gutachten W0-6: fwkern lehnte einen Körper ab, sobald BRepMesh eine Fläche nicht vernetzte. Fixture: Ebene + 0,3-mm-
// Verrundungsstreifen aus Louis' Pi-5-STEP (USB-Buchse; eine Kante läuft im UV-Raum über die Nachbarkante, nur die
// Eckpunkt-Toleranz schließt den Rand). WASM lässt den Streifen aus, fwkern repariert ihn (ShapeFix) und vernetzt ihn.
await test("Tessellierung: Fläche ohne Dreiecksnetz wird ausgelassen oder repariert, der Rest gezeichnet", async () => {
  const daten = new Uint8Array(readFileSync(new URL("./daten/flaeche-ohne-netz.brep", import.meta.url)));
  const h = (await k.anfrage("lesen", { daten, format: "brep-text" })).handle;
  const i = await k.anfrage("info", { handle: h });
  const ebene = i.flaechen.find((f) => f.typ === "eben"), streifen = i.flaechen.find((f) => f.typ === "zylinder");
  assert.ok(i.flaechen.length === 2 && ebene && streifen?.achse, "Fixture: Ebene + Zylinderstreifen");
  for (const qualitaet of ["vorschau", "anzeige", "export"] as const) {
    const n = await k.anfrage("tessellieren", { handle: h, qualitaet });
    // Bereiche lückenlos hintereinander; eine Fläche ohne Netz fehlt ganz (kein Eintrag mit anzahl 0)
    let ende = 0;
    for (const f of n.flaechen) {
      assert.ok(f.start === ende && f.anzahl > 0 && f.anzahl % 3 === 0, `${qualitaet}: Bereich ${JSON.stringify(f)}`);
      ende += f.anzahl;
    }
    assert.equal(ende, n.indizes.length);
    const tags = n.flaechen.map((f) => f.tag);
    assert.ok(new Set(tags).size === tags.length && tags.every((t) => t === ebene.tag || t === streifen.tag), `${qualitaet}: Tags ${tags}`);
    assert.ok(tags.includes(ebene.tag), `${qualitaet}: Ebene fehlt`);
    const s = n.flaechen.find((f) => f.tag === streifen.tag);
    if (kernArt === "nativ") assert.ok(s, `${qualitaet}: fwkern repariert den Streifen`);
    if (!s) continue;
    // Repariertes Netz liegt auf dem Zylinder (Platzierung der Fläche angewandt)
    const { punkt, richtung, radius } = streifen.achse;
    for (let j = s.start; j < s.start + s.anzahl; j++) {
      const v = n.indizes[j];
      const d = [0, 1, 2].map((a) => n.positionen[v * 3 + a] - punkt[a]);
      const l = d[0] * richtung[0] + d[1] * richtung[1] + d[2] * richtung[2];
      const r = Math.hypot(...d.map((x, a) => x - l * richtung[a]));
      assert.ok(Math.abs(r - radius) < 1e-3, `${qualitaet}: Punkt ${r.toFixed(4)} mm statt ${radius} von der Achse`);
    }
  }
});

await test("Messen zwischen Körpern, Flächen und Punkten", async () => {
  const a = await quader([0, 0, 0], [10, 10, 10]);
  const b = await quader([15, 0, 0], [10, 10, 10]);
  const m = await k.anfrage("messen", { a: { handle: a }, b: { handle: b } });
  assert.ok(nahe(m.abstand, 5));
  const p = await k.anfrage("messen", { a: { punkt: [0, 0, 20] }, b: { handle: a } });
  assert.ok(nahe(p.abstand, 10));
});

await test("Schreiben → Lesen, STEP und STL", async () => {
  const q = await quader([0, 0, 0], [10, 20, 30]);
  const s = await k.anfrage("schreiben", { handle: q });
  const l = await k.anfrage("lesen", s);
  assert.ok(nahe(await volumen(l.handle), 6000));
  const step = await k.anfrage("exportieren", { format: "step", handles: [q] });
  assert.ok(new TextDecoder().decode(step.daten.slice(0, 12)).startsWith("ISO-10303-21"));
  const imp = await k.anfrage("importieren", { format: "step", daten: step.daten });
  assert.equal(imp.koerper.length, 1);
  assert.ok(nahe(await volumen(imp.koerper[0]), 6000));
  const stl = await k.anfrage("exportieren", { format: "stl", handles: [q] });
  const dv = new DataView(stl.daten.buffer, stl.daten.byteOffset, stl.daten.byteLength);
  assert.equal(stl.daten.length, 84 + 50 * dv.getUint32(80, true));
});

// F0-K: IGES und BREP. Sollwerte analytisch: Quader 10×20×30 = 6000, Würfel 5 = 125, verschoben um (7, 8, 9).
const VERSCHIEBEN = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1] as never;
const anzahlHandles = async () => (await k.anfrage("status", {})).handles;
const gleicheBytes = (a: Uint8Array, b: Uint8Array) => a.byteLength === b.byteLength && a.every((v, i) => v === b[i]);
async function volumenListe(hs: Handle[]) {
  const v = [];
  for (const h of hs) {
    const i = await k.anfrage("info", { handle: h });
    assert.ok(i.gueltig && i.koerper === 1, `Handle ${h} ist kein gültiges Solid`);
    v.push(i.volumen);
  }
  return v.sort((a, b) => a - b);
}

await test("IGES: Quader → IGES → zurück (Volumen, Anzahl Solids, Lage, frische Tags); WASM: klar nicht unterstützt", async () => {
  const q = await quader([0, 0, 0], [10, 20, 30]);
  const w = await quader([50, 0, 0], [5, 5, 5]);
  if (kernArt !== "nativ") {
    await wirft(k.anfrage("exportieren", { format: "iges", handles: [q] }), "nicht_unterstuetzt");
    await wirft(k.anfrage("importieren", { format: "iges", daten: new TextEncoder().encode("x".repeat(80)) }), "nicht_unterstuetzt");
    return;
  }
  const eins = await k.anfrage("exportieren", { format: "iges", handles: [q], matrizen: [VERSCHIEBEN(7, 8, 9)] });
  assert.match(new TextDecoder().decode(eins.daten.slice(0, 81)), /S0000001/);
  const [h] = (await k.anfrage("importieren", { format: "iges", daten: eins.daten })).koerper;
  const i = await k.anfrage("info", { handle: h });
  assert.ok(i.gueltig && i.koerper === 1 && nahe(i.volumen, 6000, 1e-9), `IGES-Quader: ${i.volumen}`);
  for (const [j, soll] of [7, 8, 9].entries()) assert.ok(Math.abs(i.min[j] - soll) < 1e-6 && Math.abs(i.max[j] - soll - [10, 20, 30][j]) < 1e-6, "IGES-Lage");
  const alt = new Set([...(await k.anfrage("info", { handle: q })).flaechen, ...(await k.anfrage("info", { handle: q })).kanten].map((t) => t.tag));
  const neu = [...i.flaechen, ...i.kanten].map((t) => t.tag);
  assert.equal(new Set(neu).size, neu.length, "IGES-Tags nicht eindeutig");
  assert.ok(neu.every((t) => !alt.has(t)), "IGES-Tag kollidiert mit vorhandenem");
  const zwei = await k.anfrage("exportieren", { format: "iges", handles: [q, w] });
  const beide = (await k.anfrage("importieren", { format: "iges", daten: zwei.daten })).koerper;
  assert.equal(beide.length, 2, "zwei Solids erwartet");
  const v = await volumenListe(beide);
  assert.ok(nahe(v[0], 125, 1e-9) && nahe(v[1], 6000, 1e-9), `Volumen ${v}`);
});

await test("BREP: Roundtrip bitgenau, zwei Solids, Text aus OpenCascade und binär (BinTools) lesbar", async () => {
  const q = await quader([0, 0, 0], [10, 20, 30]);
  const w = await quader([50, 0, 0], [5, 5, 5]);
  // Drehung um 0,5 rad und x = 1/3: Werte ohne kurze Dezimaldarstellung, Ebenen mit beim Lesen neu berechneten Richtungen
  const [cos, sin] = [Math.cos(0.5), Math.sin(0.5)];
  const gedreht = [cos, sin, 0, 0, -sin, cos, 0, 0, 0, 0, 1, 0, 1 / 3, 2, 3, 1] as never;
  const a = await k.anfrage("exportieren", { format: "brep", handles: [q, w], matrizen: [VERSCHIEBEN(0, 0, 0), gedreht] });
  const aText = new TextDecoder().decode(a.daten);
  assert.match(aText.slice(0, 200), /CASCADE Topology/);
  assert.ok(!/(^|\s)-0(\s|$)/.test(aText), "BREP enthält −0");
  const zurueck = (await k.anfrage("importieren", { format: "brep", daten: a.daten })).koerper;
  assert.equal(zurueck.length, 2);
  const v = await volumenListe(zurueck);
  assert.ok(nahe(v[0], 125) && nahe(v[1], 6000), `Volumen ${v}`);
  const b = await k.anfrage("exportieren", { format: "brep", handles: zurueck });
  assert.ok(gleicheBytes(a.daten, b.daten), "BREP exportieren → importieren → exportieren ist nicht bitgenau");
  // Wurzelzeile mit Tabulator und Orientierung i/e (OCCT: INTERNAL/EXTERNAL) ist vollständig, nicht „unvollständig“
  const kopfText = aText.trimEnd();
  const [, idx, ort] = /[+-](\d+)\s+(\d+)$/.exec(kopfText) ?? assert.fail("Wurzelzeile fehlt");
  const rumpf = kopfText.slice(0, kopfText.lastIndexOf("\n") + 1);
  const tab = (await k.anfrage("importieren", { format: "brep", daten: new TextEncoder().encode(`${rumpf}+${idx}\t${ort}\n`) })).koerper;
  assert.equal(tab.length, 2, "Wurzel mit Tabulator");
  for (const o of ["i", "e"])
    try {
      await k.anfrage("importieren", { format: "brep", daten: new TextEncoder().encode(`${rumpf}${o}${idx} ${ort}\n`) });
    } catch (e) {
      assert.ok(!/unvollständig/.test((e as Error).message), `Wurzel ${o} als unvollständig abgelehnt`);
    }
  // Auch ein einzelnes Handle (immer als Compound geschrieben)
  const c = await k.anfrage("exportieren", { format: "brep", handles: [q] });
  const [einzeln] = (await k.anfrage("importieren", { format: "brep", daten: c.daten })).koerper;
  assert.ok(gleicheBytes(c.daten, (await k.anfrage("exportieren", { format: "brep", handles: [einzeln] })).daten), "Einzel-BREP nicht bitgenau");
  // Fremde Dateien: BRepTools-Text und BinTools-Binär aus OpenCascade (WASM) – beide Kerne lesen dieselben Bytes
  const oc = await occ();
  const text = await brepText((oc: OC) => new oc.BRepPrimAPI_MakeBox(4, 5, 6).Shape());
  const [ausText] = (await k.anfrage("importieren", { format: "brep", daten: text })).koerper;
  assert.ok(nahe(await volumen(ausText), 120), "BREP-Text aus OpenCascade");
  const pfad = "/vertrag-test.bbrep";
  const bereich = new oc.Message_ProgressRange();
  assert.ok(oc.BinTools.Write(new oc.BRepPrimAPI_MakeBox(2, 3, 4).Shape(), pfad, bereich), "BinTools.Write");
  const binaer = oc.FS.readFile(pfad) as Uint8Array;
  oc.FS.unlink(pfad);
  const [ausBin] = (await k.anfrage("importieren", { format: "brep", daten: binaer })).koerper;
  assert.ok(nahe(await volumen(ausBin), 24), "BREP-Binär (BinTools)");
});

await test("IGES/BREP kaputt, leer, abgeschnitten → klarer Fehler, keine Handles übrig", async () => {
  const q = await quader([0, 0, 0], [10, 20, 30]);
  const w = await quader([50, 0, 0], [5, 5, 5]);
  const brep = (await k.anfrage("exportieren", { format: "brep", handles: [q, w] })).daten;
  const vorher = await anzahlHandles();
  const t = (s: string) => new TextEncoder().encode(s);
  await wirft(k.anfrage("importieren", { format: "brep", daten: t("kaputt") }), "ungueltige_eingabe");
  await wirft(k.anfrage("importieren", { format: "brep", daten: new Uint8Array() }), "ungueltige_eingabe");
  await wirft(k.anfrage("importieren", { format: "obj" as never, daten: t("v 0 0 0") }), "nicht_unterstuetzt");
  await wirft(k.anfrage("exportieren", { format: "obj" as never, handles: [q] }), "nicht_unterstuetzt");
  const faelle: [Anfragen["importieren"]["format"], Uint8Array][] = [["brep", brep]];
  if (kernArt === "nativ") {
    await wirft(k.anfrage("importieren", { format: "iges", daten: t("kaputt") }), "ungueltige_eingabe");
    await wirft(k.anfrage("importieren", { format: "iges", daten: new Uint8Array() }), "ungueltige_eingabe");
    faelle.push(["iges", (await k.anfrage("exportieren", { format: "iges", handles: [q, w] })).daten]);
  }
  const vorAbschnitt = await anzahlHandles();
  for (const [format, ganz] of faelle)
    for (let prozent = 3; prozent < 100; prozent += 4) {
      // Abgeschnitten an 25 Stellen (Download abgebrochen): nie hängen, nie abstürzen
      const teil = prozent / 100;
      const daten = ganz.slice(0, Math.floor(ganz.byteLength * teil));
      try {
        const r = await k.anfrage("importieren", { format, daten });
        // Abgeschnittener Text kann noch etwas Lesbares enthalten – dann aber nur Gültiges
        for (const h of r.koerper) assert.ok((await k.anfrage("info", { handle: h })).gueltig, `${format} ${teil}: ungültig übernommen`);
        await k.anfrage("freigeben", { handles: r.koerper });
      } catch (e) {
        const code = (e as KernFehler).code;
        assert.ok(code === "ungueltige_eingabe" || code === "geometrie_fehlgeschlagen", `${format} ${teil}: Fehlercode ${code} – ${(e as Error).message}`);
        assert.ok((e as Error).message.length > 10, "Fehlertext fehlt");
      }
    }
  // Abgeschnittenes IGES muss schon an der Strukturprüfung scheitern (OCCT 7.9.3 stürzt sonst in TransferFace ab)
  if (kernArt === "nativ") {
    const iges = faelle[1][1];
    await wirft(k.anfrage("importieren", { format: "iges", daten: iges.slice(0, Math.floor(iges.byteLength / 2)) }), "ungueltige_eingabe");
  }
  assert.equal(await anzahlHandles(), vorAbschnitt, "abgelehnte Importe haben Handles hinterlassen");
  assert.equal(vorAbschnitt, vorher);
});

await test("Tags überleben Schreiben → Lesen (Projekt öffnen)", async () => {
  const q = await quader([0, 0, 0], [30, 20, 10]);
  const oben = (await k.anfrage("info", { handle: q })).kanten.filter((e) => nahe(e.mitte[2], 10)).map((e) => e.tag);
  const r = (await k.anfrage("rundung", { koerper: q, kanten: oben, radius: 2 })).koerper;
  const vorher = await k.anfrage("info", { handle: r });
  const s = await k.anfrage("schreiben", { handle: r });
  assert.equal(s.flaechenTags.length, vorher.flaechen.length);
  assert.equal(s.kantenTags.length, vorher.kanten.length);
  const l = (await k.anfrage("lesen", s)).handle;
  const nachher = await k.anfrage("info", { handle: l });
  for (const f of vorher.flaechen) {
    const g = nachher.flaechen.find((x) => x.tag === f.tag);
    assert.ok(g, `Flächen-Tag ${f.tag} fehlt nach dem Lesen`);
    assert.ok(nahe(g.flaeche, f.flaeche) && f.mitte.every((v, i) => Math.abs(v - g.mitte[i]) < 1e-6), `Tag ${f.tag} sitzt auf einer anderen Fläche`);
  }
  for (const e of vorher.kanten) {
    const g = nachher.kanten.find((x) => x.tag === e.tag);
    assert.ok(g && e.mitte.every((v, i) => Math.abs(v - g.mitte[i]) < 1e-6), `Kanten-Tag ${e.tag} verrutscht`);
  }
  // Ohne Tags: frisch; falsche Anzahl: Fehler; neue Tags kollidieren nie mit gelesenen
  const frisch = await k.anfrage("info", { handle: (await k.anfrage("lesen", { daten: s.daten, format: s.format })).handle });
  assert.ok(frisch.flaechen.every((f) => !s.flaechenTags.includes(f.tag)));
  await wirft(k.anfrage("lesen", { ...s, flaechenTags: s.flaechenTags.slice(1) }), "ungueltige_eingabe");
  await wirft(k.anfrage("lesen", { ...s, flaechenTags: s.flaechenTags.map(() => 7), kantenTags: s.kantenTags.map(() => 7) }), "ungueltige_eingabe");
  await wirft(k.anfrage("lesen", { ...s, kantenTags: [s.flaechenTags[0], ...s.kantenTags.slice(1)] }), "ungueltige_eingabe");
  const hoch = Math.max(...s.flaechenTags, ...s.kantenTags) + 1000;
  await k.anfrage("lesen", { ...s, flaechenTags: s.flaechenTags.map((t) => t + hoch), kantenTags: s.kantenTags.map((t) => t + hoch) });
  const neu = await k.anfrage("info", { handle: await quader([0, 0, 0], [1, 1, 1]) });
  assert.ok(neu.flaechen.every((f) => f.tag > Math.max(...s.flaechenTags) + hoch), "neuer Tag kollidiert mit gelesenem");
});

// K6 (Plan §2.3): ein neuer WASM-Worker liest jedes Handle unter derselben Nummer und setzt die Zähler des alten fort.
// Den Neustart selbst prüft scripts/k6-test.ts über PortKern; hier nur die beiden Bausteine im Kern. fwkern kennt
// beide nicht (sein Host stellt aus dem Journal wieder her): lesen.handle wird ignoriert, zaehler abgelehnt.
await test("K6-Bausteine: lesen unter Wunschnummer, zaehler hebt und senkt nie, status meldet Heap und Zähler", async () => {
  const q = await quader([0, 0, 0], [3, 4, 5]);
  const s = await k.anfrage("schreiben", { handle: q });
  const st = await k.anfrage("status", {});
  if (kernArt === "nativ") {
    assert.equal(st.heap, undefined);
    assert.equal(st.zaehler, undefined);
    const l = (await k.anfrage("lesen", { ...s, handle: 4_000_000_000 })).handle;
    assert.notEqual(l, 4_000_000_000, "fwkern legt unter einer Wunschnummer ab – PortKern bräuchte dann keine Tabelle");
    assert.ok(nahe(await volumen(l), 60));
    await wirft(k.anfrage("zaehler", { handle: 1 }), "nicht_unterstuetzt");
    await k.anfrage("freigeben", { handles: [q, l] });
    return;
  }
  assert.ok(typeof st.heap === "number" && st.heap > 0, "WASM meldet keinen Heap");
  const z0 = st.zaehler!;
  assert.ok(z0.handle > q && z0.tag > Math.max(...s.flaechenTags, ...s.kantenTags), "Zähler stehen nicht hinter dem Vergebenen");
  // Wunschnummer ab dem Zähler: genau dort, Tags wie geschrieben, danach zählt es dahinter weiter
  const ziel = z0.handle + 50;
  assert.equal((await k.anfrage("lesen", { ...s, handle: ziel })).handle, ziel);
  const i = await k.anfrage("info", { handle: ziel });
  assert.deepEqual([i.flaechen.map((f) => f.tag), i.kanten.map((e) => e.tag)], [s.flaechenTags, s.kantenTags]);
  assert.ok(nahe(i.volumen, 60));
  const danach = await quader([0, 0, 0], [1, 1, 1]);
  assert.equal(danach, ziel + 1, "Handle-Zähler läuft nicht hinter der Wunschnummer weiter");
  // Nummern unter dem Zähler waren schon vergeben (hier: q und die übersprungenen) → ungueltige_eingabe, nichts bleibt
  const vorher = (await k.anfrage("status", {})).handles;
  for (const falsch of [q, ziel, ziel - 10, 0, -3, 1.5, 2 ** 32])
    await wirft(k.anfrage("lesen", { ...s, handle: falsch }), "ungueltige_eingabe");
  const st2 = await k.anfrage("status", {});
  assert.equal(st2.handles, vorher, "abgelehntes lesen hat ein Handle hinterlassen");
  assert.equal(st2.zaehler!.handle, danach + 1, "abgelehntes lesen hat den Zähler verschoben");
  // zaehler: ohne Felder nur lesen; heben wirkt, senken nie; neue Handles und Tags liegen dahinter
  const z1 = await k.anfrage("zaehler", {});
  assert.deepEqual(z1, st2.zaehler);
  assert.deepEqual(await k.anfrage("zaehler", { handle: z1.handle + 100, tag: z1.tag + 200 }), { handle: z1.handle + 100, tag: z1.tag + 200 });
  assert.deepEqual(await k.anfrage("zaehler", { handle: 1, tag: 1 }), { handle: z1.handle + 100, tag: z1.tag + 200 });
  const neu = await quader([0, 0, 0], [2, 2, 2]);
  assert.equal(neu, z1.handle + 100);
  const tags = await k.anfrage("info", { handle: neu });
  assert.ok([...tags.flaechen, ...tags.kanten].every((t) => t.tag >= z1.tag + 200), "neuer Tag liegt unter dem gehobenen Zähler");
  for (const falsch of [{ handle: 0 }, { tag: 1.5 }, { handle: -1, tag: 5 }, { tag: 2 ** 32 }])
    await wirft(k.anfrage("zaehler", falsch), "ungueltige_eingabe");
  await k.anfrage("freigeben", { handles: [q, ziel, danach, neu] });
});

// Nur WASM: OpenCascade-Objekte ohne delete() bleiben für immer im WASM-Speicher. Griff-Vorschauen laufen mit
// 60 Anfragen/s – ein Leck füllt den Speicher in Minuten. Geprüft wird der Adapter-Code (alle Wege ohne
// BOPAlgo/BRepCheck). Bekannt und nicht behebbar: replicad-opencascadejs selbst verliert je Boolean ~180 KB und
// je BRepCheck_Analyzer ~275 KB (gemessen 18.10.2026, scripts/sonden/leck-*.ts) – ein Grund für fwkern.
if (kernArt === "wasm" && !ueberPort) // misst den Heap im eigenen Prozess – hinter dem Port lebt er im Worker
  await test("Speicher-Budget des Adapters über 1000 Zyklen (WASM-Heap)", async () => {
    const { getOC } = await import("replicad");
    const heap = () => (getOC().wasmMemory as WebAssembly.Memory).buffer.byteLength;
    const gc = (globalThis as { gc?: () => void }).gc;
    const fest = await quader([0, 0, 0], [40, 30, 20]);
    const festKante = await senkrechteKante(fest, 40, 30);
    const gerundet = (await k.anfrage("rundung", { koerper: fest, kanten: [festKante], radius: 3 })).koerper;
    const festerKegel = await kegel([0, 0, 0], [0, 0, 1], 3, 1.5, 2); // info rechnet die Kegelachse jedes Mal nach
    await k.anfrage("info", { handle: festerKegel }); // BRepCheck einmal vorab (Ergebnis wird je Handle gemerkt)
    const zyklus = async () => {
      const q = await quader([0, 0, 0], [40, 30, 20]);
      const e = await k.anfrage("einbacken", { handle: q, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] });
      await k.anfrage("tessellieren", { handle: gerundet, qualitaet: "vorschau" });
      await k.anfrage("info", { handle: gerundet });
      await k.anfrage("info", { handle: festerKegel });
      await kegel([0, 0, 0], [0, 0, 1], 3, 0, 2);
      await k.anfrage("messen", { a: { handle: e.handle }, b: { punkt: [0, 0, 50] } });
      const w = await k.anfrage("hochziehen", { profil: await rechteck(5, 5, 15, 15), hoehe: 5 });
      const s = await k.anfrage("schreiben", { handle: w.koerper });
      await k.anfrage("lesen", s);
      await wirft(k.anfrage("rundung", { koerper: fest, kanten: [987654321], radius: 2 }), "nicht_gefunden");
      await k.anfrage("aufraeumen", { lebend: [fest, gerundet, festerKegel] });
    };
    const jsAufraeumen = async () => {
      gc?.();
      await new Promise((r) => setTimeout(r, 0)); // FinalizationRegistry von replicad läuft danach
    };
    for (let i = 0; i < 100; i++) await zyklus();
    await jsAufraeumen();
    const vorher = heap();
    for (let i = 0; i < 1000; i++) {
      await zyklus();
      if (i % 100 === 99) await jsAufraeumen();
    }
    await jsAufraeumen();
    const zuwachs = (heap() - vorher) / 2 ** 20;
    console.log(`    Heap ${(vorher / 2 ** 20).toFixed(0)} MB → +${zuwachs.toFixed(0)} MB nach 1000 Zyklen${gc ? "" : " (ohne --expose-gc)"}`);
    // Budget 100 KB/Zyklus: vor dem Review waren es ~780 KB (Builder, Listen, BRepCheck ohne delete). Ein Rest von
    // ~25–60 KB/Zyklus bleibt auch mit häufigem GC – Grundrauschen von replicad/OCCT-WASM (Sonden in scripts/sonden/).
    assert.ok(zuwachs < 100, `WASM-Heap wächst um ${zuwachs.toFixed(0)} MB – Leck im Adapter`);
  });

// Nur WASM: Kosten je Kegel genau messen. buffer.byteLength taugt dafür nicht – Emscripten wächst in Stufen von
// +20 % (höchstens +96 MB), Werte „je Aufruf“ daraus sind grob gerastert (3,3 / 9,8 / 12,8 KB …) und haben im
// Review zu falschen Schlüssen geführt. Gemessen wird die Belegung des Allokators, und zwar je Pfad in zwei frischen
// Kindprozessen (0 und N Aufrufe): in einem Prozess zweimal gemessen driftet der Wert schon ohne Aufrufe um MB,
// weil das Abzählen selbst den Heap wachsen lässt und zerstückelt. Frische Prozesse laufen dagegen identisch.
// Stand 18.10.2026 (10 000 Aufrufe je Pfad): Primitiv + aufräumen kostet beim Zylinder ~4,8 KB, beim Kegel
// ~10,3 KB, beim Quader ~10,8 KB; info auf einen festen Kegel ~5 KB wie beim Zylinder. Die ~5,5 KB Mehrkosten des
// Kegels bleiben in OCCT (roh: Profil ~4,2 KB + MakeRevol ~4,7 KB gegen MakeCylinder ~3,5 KB) – mit und ohne
// delete() gleich, also kein Leck im Adapter. Die Kindprozesse liefern bitgleiche Werte, die Grenzen liegen ~60 %
// darüber: ein BRepCheck je Kegel (+~20 KB), ein Boolean (~180 KB) oder festgehaltene Hüllen fallen sofort auf.
async function speicherSonde(pfad: string, n: number): Promise<number> {
  const { getOC } = await import("replicad");
  const oc = getOC() as { wasmMemory: WebAssembly.Memory; ___libc_malloc?: (n: number) => number; ___libc_free?: (p: number) => void };
  const malloc = oc.___libc_malloc, free = oc.___libc_free, gc = (globalThis as { gc?: () => void }).gc;
  if (!malloc || !free || !gc) throw new Error("Sonde braucht --expose-gc und ___libc_malloc/___libc_free aus replicad-opencascadejs");
  const kegelDef = { art: "kegel" as const, basis: [0, 0, 0] as Vec3, achse: [0, 0, 1] as Vec3, radius1: 3, radius2: 1.5, hoehe: 2 };
  const fest = (await k.anfrage("primitiv", { def: kegelDef })).koerper;
  await k.anfrage("info", { handle: fest }); // BRepCheck einmal vorab (je Handle gemerkt)
  const profil = (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[5, 0, 0], [10, 0, 0], [10, 0, 10], [5, 0, 10]] } })).kurve;
  const achse = { punkt: [0, 0, 0] as Vec3, richtung: [0, 0, 1] as Vec3 };
  const pfade: Record<string, () => Promise<unknown>> = {
    kegel: () => k.anfrage("primitiv", { def: kegelDef }),
    spitze: () => k.anfrage("primitiv", { def: { ...kegelDef, radius2: 0 } }),
    zylinder: () => k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 2, hoehe: 5 } }),
    info: () => k.anfrage("info", { handle: fest }),
    drehen: () => k.anfrage("drehen", { profil, achse }), // voller Umlauf: Nachtrag der ebenen Ringe
    drehenTeil: () => k.anfrage("drehen", { profil, achse, winkel: 90, start: 45 }), // Startwinkel: Eintrag umbauen
  };
  const f = pfade[pfad];
  if (!f || !(n >= 0)) throw new Error(`Unbekannte Sonde ${pfad}:${n}`);
  const ruhe = async () => {
    await k.anfrage("aufraeumen", { lebend: [fest, profil] });
    gc();
    await new Promise((r) => setTimeout(r, 0)); // FinalizationRegistry von replicad läuft danach
  };
  for (let i = 0; i < 300; i++) await f(); // einlaufen: Caches und kleine Löcher füllen
  await ruhe();
  free(malloc(512 * 2 ** 20)); // Heap vorab aufblasen – während der Aufrufe wächst er dann nicht
  for (let i = 0; i < n; i++) {
    await f();
    if (i % 100 === 99) await ruhe();
  }
  await ruhe();
  // Belegt = Heap minus freier Rest; der Rest wird in 256-KB-Blöcken abgezählt, bis der Heap wachsen müsste
  const BLOCK = 256 * 1024, h = oc.wasmMemory.buffer.byteLength;
  let frei = 0;
  while (malloc(BLOCK) && oc.wasmMemory.buffer.byteLength === h) frei += BLOCK;
  return h - frei;
}

if (kernArt === "wasm" && !ueberPort)
  await test("Speicher je Kegel: Allokator-genau, kein Leck im Kegelpfad (WASM-Heap)", async () => {
    const { execFile } = await import("node:child_process");
    const { fileURLToPath } = await import("node:url");
    const N = 2000;
    const messen = (pfad: string, n: number) =>
      new Promise<number>((ok, nein) =>
        execFile(process.execPath, ["--expose-gc", fileURLToPath(import.meta.url), `--speicher-sonde=${pfad}:${n}`], { maxBuffer: 1 << 20 }, (err, aus) =>
          err ? nein(err) : ok(JSON.parse(aus.trim().split("\n").pop()!).belegt as number),
        ),
      );
    const kb: Record<string, number> = {};
    const paar = async (pfad: string) => {
      const [ohne, mit] = await Promise.all([messen(pfad, 0), messen(pfad, N)]);
      kb[pfad] = (mit - ohne) / N / 1024;
    };
    // Je Kind ~230 MB: höchstens vier gleichzeitig, damit parallel laufende Arbeit nicht leidet
    await Promise.all([paar("kegel"), paar("spitze")]);
    await Promise.all([paar("zylinder"), paar("info")]);
    console.log(`    je Aufruf: Kegel ${kb.kegel.toFixed(1)} KB, Spitze ${kb.spitze.toFixed(1)} KB, Zylinder ${kb.zylinder.toFixed(1)} KB, info(Kegel) ${kb.info.toFixed(1)} KB`);
    assert.ok(kb.kegel < 16, `Kegel kostet ${kb.kegel.toFixed(1)} KB je Aufruf (OCCT allein ~10 KB) – Leck im Kegelpfad`);
    assert.ok(kb.spitze < 16, `Kegel mit Spitze kostet ${kb.spitze.toFixed(1)} KB je Aufruf – Leck im Kegelpfad`);
    assert.ok(kb.info < 8, `info auf einen Kegel kostet ${kb.info.toFixed(1)} KB je Aufruf (wie Zylinder ~5 KB) – Leck in kegelAchse/info`);
  });

await test("Aufräumen gibt nicht mehr gebrauchte Handles frei", async () => {
  const behalten = await quader([0, 0, 0], [1, 1, 1]);
  const vorher = (await k.anfrage("status", {})).handles;
  const r = await k.anfrage("aufraeumen", { lebend: [behalten] });
  assert.equal(r.verbleibend, 1);
  assert.equal(r.freigegeben, vorher - 1);
  await wirft(k.anfrage("info", { handle: behalten - 1 }), "nicht_gefunden");
  assert.ok(nahe(await volumen(behalten), 1));
});

// Nur WASM, wie „Speicher je Kegel“: Stand 19.10.2026 (1000 Aufrufe je Pfad) kostet ein Teilumlauf (90° ab 45°) ~15 KB,
// ein voller Umlauf ~16,6 KB. Bis zum Gutachten W0-2 waren es beim vollen Umlauf ~27,9 KB – ~15 KB davon BRepExtrema
// im Nachtrag der ebenen Ringe; der ordnet jetzt geometrisch zu. Die Grenzen liegen ~60 % darüber: BRepExtrema im
// Nachtrag (+~15 KB), ein BRepCheck auf dem Polylinien-Profil (+~14 KB) oder dem Körper (+~275 KB), ein Boolean oder
// ein Profil, das mit jedem Aufruf wächst, fallen sofort auf.
if (kernArt === "wasm" && !ueberPort)
  await test("Speicher je Drehung: Allokator-genau, kein Leck im Drehpfad (WASM-Heap)", async () => {
    const { execFile } = await import("node:child_process");
    const { fileURLToPath } = await import("node:url");
    const N = 1000;
    const messen = (pfad: string, n: number) =>
      new Promise<number>((ok, nein) =>
        execFile(process.execPath, ["--expose-gc", fileURLToPath(import.meta.url), `--speicher-sonde=${pfad}:${n}`], { maxBuffer: 1 << 20 }, (err, aus) =>
          err ? nein(err) : ok(JSON.parse(aus.trim().split("\n").pop()!).belegt as number),
        ),
      );
    const kb: Record<string, number> = {};
    await Promise.all(["drehen", "drehenTeil"].map(async (pfad) => {
      const [ohne, mit] = await Promise.all([messen(pfad, 0), messen(pfad, N)]);
      kb[pfad] = (mit - ohne) / N / 1024;
    }));
    console.log(`    je Aufruf: voller Umlauf ${kb.drehen.toFixed(1)} KB, 90° ab 45° ${kb.drehenTeil.toFixed(1)} KB`);
    assert.ok(kb.drehen < 27, `voller Umlauf kostet ${kb.drehen.toFixed(1)} KB je Aufruf (gemessen ~17 KB) – Leck im Drehpfad`);
    assert.ok(kb.drehenTeil < 24, `Teilumlauf kostet ${kb.drehenTeil.toFixed(1)} KB je Aufruf (gemessen ~15 KB) – Leck im Drehpfad`);
  });

// ── K0 freigeben ───────────────────────────────────────────────────────────
const handleZahl = async () => (await k.anfrage("status", {})).handles;

await test("Freigeben (K0): Handle-Zahl sinkt, danach nicht_gefunden, doppelt/unbekannt = ok, Eingabe atomar geprüft", async () => {
  const vorher = await handleZahl();
  const a = await quader([0, 0, 0], [1, 1, 1]), b = await quader([0, 0, 0], [2, 1, 1]), c = await quader([0, 0, 0], [3, 1, 1]);
  assert.equal(await handleZahl(), vorher + 3);
  // Erst prüfen, dann löschen: ein falscher Eintrag darf nichts freigeben
  for (const falsch of [[a, 1.5], [a, 0], [a, -1], [a, "1"], [a, 2 ** 32], "x", {}, null]) {
    await wirft(k.anfrage("freigeben", { handles: falsch as never }), "ungueltige_eingabe");
    assert.equal(await handleZahl(), vorher + 3, `ungültige Freigabe ${JSON.stringify(falsch)} hat trotzdem gelöscht`);
  }
  assert.deepEqual(await k.anfrage("freigeben", { handles: [a, b, a, 987654321] }), { freigegeben: 2, verbleibend: vorher + 1 });
  assert.equal(await handleZahl(), vorher + 1, "Handle-Zahl sinkt nicht");
  await wirft(k.anfrage("info", { handle: a }), "nicht_gefunden");
  await wirft(k.anfrage("boolean", { art: "vereinen", ziel: c, werkzeuge: [b] }), "nicht_gefunden");
  assert.ok(nahe(await volumen(c), 3), "unbeteiligtes Handle wurde mit freigegeben");
  // Idempotent: doppelt, unbekannt, leer
  for (const nochmal of [[a, b], [987654321], []])
    assert.deepEqual(await k.anfrage("freigeben", { handles: nochmal }), { freigegeben: 0, verbleibend: vorher + 1 });
  assert.deepEqual(await k.anfrage("freigeben", { handles: [c] }), { freigegeben: 1, verbleibend: vorher });
});

// ── K1 drehen ──────────────────────────────────────────────────────────────
const Z_ACHSE = { punkt: [0, 0, 0] as Vec3, richtung: [0, 0, 1] as Vec3 };
const XZ: Ebene = { ursprung: [0, 0, 0], normale: [0, 1, 0], xRichtung: [1, 0, 0] };
// Rechteck x0…x1 × z0…z1 in der xz-Ebene (y = 0) als geschlossene Kurve
const profilXZ = async (x0: number, x1: number, z0 = 0, z1 = 10) =>
  (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]] } })).kurve;
type DrehExtra = { winkel?: number; start?: number; achse?: { punkt: Vec3; richtung: Vec3 } };
const drehen = (profil: Handle, extra: DrehExtra = {}) => k.anfrage("drehen", { profil, achse: Z_ACHSE, ...extra });
const typen = (i: Info) => i.flaechen.map((f) => f.typ).sort();
const grad = (g: number) => (g * Math.PI) / 180;

await test("Drehen (K1): Rechteck r 5…10, h 10 → 750π; jede Fläche stammt aus ihrer Profilkante, kein Zwischen-Handle", async () => {
  const kurve = await profilXZ(5, 10);
  const [region] = (await k.anfrage("regionen", { ebene: XZ, kurven: [kurve] })).regionen;
  for (const [art, profil] of [["Kurve", kurve], ["Region", region]] as const) {
    const quelle = await k.anfrage("info", { handle: profil });
    const vorher = await abdruck(profil);
    const n = await handleZahl();
    const r = await drehen(profil);
    assert.equal(await handleZahl(), n + 1, `${art}: Drehen hinterlässt Zwischen-Handles`);
    assert.equal(await abdruck(profil), vorher, `${art}: Profil wurde verändert`);
    const i = await k.anfrage("info", { handle: r.koerper });
    assert.ok(nahe(i.volumen, 750 * Math.PI), `${art}: Volumen ${i.volumen} statt 750π`);
    assert.ok(i.gueltig && i.art === "koerper" && i.koerper === 1, `${art}: kein gültiger Volumenkörper`);
    assert.deepEqual(typen(i), ["eben", "eben", "zylinder", "zylinder"]);
    const alle = [...i.flaechen, ...i.kanten].map((x) => x.tag);
    assert.equal(new Set(alle).size, alle.length, `${art}: Tags nicht eindeutig`);
    // Die Historie nennt genau die Tags des Profils; die Profilfläche geht im vollen Umlauf auf
    const sortiert = (ts: Tag[]) => [...ts].sort((x, y) => x - y);
    assert.deepEqual(sortiert(r.historie.abbildung.map(([t]) => t)), sortiert([...quelle.flaechen, ...quelle.kanten].map((x) => x.tag)), `${art}: Historie-Schlüssel`);
    for (const f of quelle.flaechen) assert.deepEqual(new Map(r.historie.abbildung).get(f.tag), [], `${art}: Profilfläche lebt im vollen Umlauf weiter`);
    // erzeugtAus: jede Profilkante überstreicht genau eine Fläche, und zwar die geometrisch richtige – auch die ebenen
    // Ringe, für die OpenCascade beim vollen Umlauf nichts meldet
    assert.equal(r.historie.erzeugtAus.length, 4, `${art}: erzeugtAus ${JSON.stringify(r.historie.erzeugtAus)}`);
    for (const kante of quelle.kanten) {
      const aus = r.historie.erzeugtAus.filter(([, q]) => q.includes(kante.tag)).map(([g]) => i.flaechen.find((f) => f.tag === g));
      assert.equal(aus.length, 1, `${art}: Profilkante bei ${kante.mitte} erzeugt ${aus.length} Flächen`);
      const f = aus[0];
      assert.ok(f, `${art}: erzeugte Fläche fehlt im Körper`);
      if (Math.abs(kante.a[0] - kante.b[0]) < 1e-9) {
        // achsparallele Kante bei x → Zylinder mit Radius x
        assert.ok(f.typ === "zylinder" && f.achse && nahe(f.achse.radius, kante.a[0]) && nahe(Math.abs(f.achse.richtung[2]), 1), `${art}: Kante x = ${kante.a[0]} → ${f.typ}`);
      } else {
        // radiale Kante bei z → Kreisring π(10² − 5²) in derselben Höhe
        assert.ok(f.typ === "eben" && f.ebene && nahe(f.mitte[2], kante.mitte[2]) && nahe(f.flaeche, 75 * Math.PI), `${art}: Kante z = ${kante.mitte[2]} → ${f.typ} ${f.flaeche}`);
      }
    }
  }
});

await test("Drehen: 90° = ¼, Startwinkel dreht mit – Start- und Endfläche in der richtigen Lage", async () => {
  const [region] = (await k.anfrage("regionen", { ebene: XZ, kurven: [await profilXZ(5, 10)] })).regionen;
  const quelle = await k.anfrage("info", { handle: region });
  const profilTag = quelle.flaechen[0].tag;
  // [winkel, start, Lage der Startfläche in Grad]; 405 ≡ 45
  for (const [winkel, start, lage] of [[90, 0, 0], [90, 45, 45], [90, 405, 45], [90, -30, -30], [270, 180, 180]]) {
    const fall = `winkel ${winkel} start ${start}`;
    const r = await drehen(region, { winkel, start });
    const i = await k.anfrage("info", { handle: r.koerper });
    assert.ok(nahe(i.volumen, (750 * Math.PI * winkel) / 360), `${fall}: Volumen ${i.volumen}`);
    assert.ok(i.gueltig && i.koerper === 1 && i.flaechen.length === 6, `${fall}: ${i.flaechen.length} Flächen`);
    const [t0, t1] = [grad(lage), grad(lage + winkel)];
    // Startfläche: trägt den Tag des Profils, liegt bei t0, Normale gegen die Drehrichtung
    const anfang = i.flaechen.find((f) => f.tag === profilTag);
    assert.ok(anfang?.ebene, `${fall}: Startfläche hat den Tag des Profils verloren`);
    assert.ok(naheVec(anfang.mitte, [7.5 * Math.cos(t0), 7.5 * Math.sin(t0), 5]), `${fall}: Startfläche liegt bei ${anfang.mitte}`);
    assert.ok(naheVec(anfang.ebene.normale, [Math.sin(t0), -Math.cos(t0), 0]), `${fall}: Startnormale ${anfang.ebene.normale}`);
    assert.ok(nahe(anfang.flaeche, 50));
    const ende = i.flaechen.find((f) => f.tag !== profilTag && f.typ === "eben" && Math.abs(f.mitte[2] - 5) < 1e-6);
    assert.ok(ende?.ebene && naheVec(ende.mitte, [7.5 * Math.cos(t1), 7.5 * Math.sin(t1), 5]), `${fall}: Endfläche liegt bei ${ende?.mitte}`);
    assert.ok(naheVec(ende.ebene.normale, [-Math.sin(t1), Math.cos(t1), 0]), `${fall}: Endnormale ${ende.ebene.normale}`);
    // Die Profilkanten bleiben Kanten der Startfläche – mit ihren Tags, mitgedreht
    for (const kante of quelle.kanten) {
      const neu = i.kanten.find((e) => e.tag === kante.tag);
      const [x, , z] = kante.mitte;
      assert.ok(neu && naheVec(neu.mitte, [x * Math.cos(t0), x * Math.sin(t0), z]), `${fall}: Profilkante ${kante.tag} nicht mitgedreht`);
    }
  }
  assert.ok(nahe(await volumen((await drehen(region, { start: -90 })).koerper), 750 * Math.PI), "voller Umlauf mit Startwinkel");
  // Das Profil bleibt bytegleich: MakeRevol direkt auf dem Profil hängte an jede gemeinsame Kante neue PCurves –
  // das veröffentlichte Shape wüchse mit jeder Vorschau, und jede würde langsamer (WASM: 6 → 370 ms nach 150)
  // (Die erste Fläche auf einer Kurve setzt einmalig das Free-Flag ihres Drahts – wie bei hochziehen; verglichen
  // wird darum ab dem zweiten Aufruf. Gewachsen wäre die Datei mit jedem.)
  const kurve = await profilXZ(5, 10);
  await drehen(kurve, { winkel: 90 });
  const brep = async (h: Handle) => (await k.anfrage("schreiben", { handle: h })).daten;
  const [vorherR, vorherK] = [await brep(region), await brep(kurve)];
  for (let i = 0; i < 20; i++) await drehen(i % 2 ? kurve : region, { winkel: i % 4 < 2 ? 90 : 360, start: 10 * i });
  assert.ok(Buffer.from(await brep(region)).equals(Buffer.from(vorherR)), "Drehen hat die Region verändert");
  assert.ok(Buffer.from(await brep(kurve)).equals(Buffer.from(vorherK)), "Drehen hat die Kurve verändert");
});

await test("Drehen: Profil an der Achse, Kreis → Torus, Halbkreis → Kugel, links der Achse, schräg im Raum", async () => {
  const voll = await k.anfrage("info", { handle: (await drehen(await profilXZ(0, 10))).koerper });
  assert.ok(nahe(voll.volumen, 1000 * Math.PI) && voll.gueltig && voll.koerper === 1, `Vollzylinder ${voll.volumen}`);
  assert.deepEqual(typen(voll), ["eben", "eben", "zylinder"]);
  const links = await volumen((await drehen(await profilXZ(-10, -5))).koerper);
  assert.ok(nahe(links, 750 * Math.PI), `links der Achse: ${links}`);
  // Geschlossene Kurve aus einer Kante (Kreis) → Torus 2π²·R·r²
  const kreis = (await k.anfrage("kurve", { def: { art: "kreis", mitte: [20, 0, 0], normale: [0, 1, 0], radius: 3 } })).kurve;
  const kreisTag = (await k.anfrage("info", { handle: kreis })).kanten[0].tag;
  const torus = await drehen(kreis);
  const ti = await k.anfrage("info", { handle: torus.koerper });
  assert.ok(nahe(ti.volumen, 2 * Math.PI ** 2 * 20 * 9) && ti.gueltig, `Torus ${ti.volumen}`);
  assert.deepEqual(typen(ti), ["torus"]);
  assert.deepEqual(torus.historie.erzeugtAus, [[ti.flaechen[0].tag, [kreisTag]]]);
  // Halbkreis + Strecke auf der Achse → Kugel r 5
  const bogen = (await k.anfrage("kurve", { def: { art: "bogen3", a: [0, 0, 0], m: [5, 0, 5], b: [0, 0, 10] } })).kurve;
  const sehne = (await k.anfrage("kurve", { def: { art: "linie", a: [0, 0, 10], b: [0, 0, 0] } })).kurve;
  const [halb] = (await k.anfrage("regionen", { ebene: XZ, kurven: [bogen, sehne] })).regionen;
  const kugel = await k.anfrage("info", { handle: (await drehen(halb)).koerper });
  assert.ok(nahe(kugel.volumen, (4 / 3) * Math.PI * 125) && kugel.gueltig, `Kugel ${kugel.volumen}`);
  assert.deepEqual(typen(kugel), ["kugel"]);
  // Schräg im Raum: Profil und Achse gemeinsam starr bewegt (30° um x, dann um (1, 2, 3) verschoben)
  const c = Math.cos(grad(30)), s = Math.sin(grad(30));
  const m = [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 1, 2, 3, 1];
  const schraeg = (await k.anfrage("einbacken", { handle: await profilXZ(5, 10), matrix: m })).handle;
  const achse = { punkt: [1, 2, 3] as Vec3, richtung: [0, -s, c] as Vec3 }; // Bild der z-Achse
  const si = await k.anfrage("info", { handle: (await drehen(schraeg, { achse, winkel: 90, start: 30 })).koerper });
  assert.ok(nahe(si.volumen, 187.5 * Math.PI) && si.gueltig && si.koerper === 1, `schräg: ${si.volumen}`);
});

await test("Drehen: Achsschnitt, Achse außerhalb der Ebene, falsche Winkel und Profile → Fehler, kein Handle bleibt", async () => {
  const profil = await profilXZ(5, 10);
  const kurve = async (def: KurvenDef) => (await k.anfrage("kurve", { def })).kurve;
  const schneidet = await profilXZ(-2, 8);
  // Kreis, der die Achse nur zwischen zwei Stützstellen um 1e-5 überragt: braucht die exakten Kreis-Extrema
  const knapp = await kurve({ art: "kreis", mitte: [3 - 1e-5, 0, 0], normale: [0, 1, 0], radius: 3 });
  const offen = await kurve({ art: "polylinie", geschlossen: false, punkte: [[5, 0, 0], [10, 0, 0], [10, 0, 10]] });
  const linie = await kurve({ art: "linie", a: [5, 0, 0], b: [10, 0, 0] });
  const nichtEben = await kurve({ art: "polylinie", geschlossen: true, punkte: [[5, 0, 0], [10, 0, 0], [10, 1, 10], [5, 0, 10]] });
  const koerper = await quader([5, -1, 0], [5, 2, 10]);
  const achse = (punkt: Vec3, richtung: Vec3) => ({ punkt, richtung });
  const vorher = await handleZahl();
  const falsch: [string, Record<string, unknown>][] = [
    ["Profil schneidet die Achse", { profil: schneidet }],
    ["Kreis ragt 1e-5 über die Achse", { profil: knapp }],
    ["Achse senkrecht zur Ebene", { achse: achse([0, 0, 0], [0, 1, 0]) }],
    ["Achse 1 mm neben der Ebene", { achse: achse([0, 1, 0], [0, 0, 1]) }],
    ["Achse leicht aus der Ebene gekippt", { achse: achse([0, 0, 0], [0, 1e-3, 1]) }],
    ["Achse Nullvektor", { achse: achse([0, 0, 0], [0, 0, 0]) }],
    ["Achse fehlt", { achse: undefined }],
    ["Winkel 0", { winkel: 0 }],
    ["Winkel negativ", { winkel: -90 }],
    ["Winkel über 360", { winkel: 400 }],
    ["Winkel winzig", { winkel: 1e-4 }],
    ["Winkel als Text", { winkel: "90" }],
    ["Winkel NaN", { winkel: Number.NaN }],
    ["Start unendlich", { start: Number.POSITIVE_INFINITY }],
    ["offene Kurve", { profil: offen }],
    ["einzelne Strecke", { profil: linie }],
    ["Kurve nicht eben", { profil: nichtEben }],
    ["Körper als Profil", { profil: koerper }],
  ];
  for (const [name, aenderung] of falsch) {
    try {
      await wirft(k.anfrage("drehen", { profil, achse: Z_ACHSE, ...aenderung } as never), "ungueltige_eingabe");
    } catch (e) {
      throw new Error(`${name}: ${(e as Error).message}`);
    }
  }
  await wirft(drehen(987654321), "nicht_gefunden");
  assert.equal(await handleZahl(), vorher, "abgelehntes Drehen hat ein Handle hinterlassen");
});

// Profile, die es als KurvenDef nicht gibt (Ellipse, B-Spline mit festen Polen, Bogen gegen Strecke): direkt mit
// OpenCascade gebaut und als BREP-Text gelesen – im nativen Lauf und über den Port ebenso, also dasselbe Profil.
const P = (oc: OC, x: number, z: number) => new oc.gp_Pnt(x, 0, z); // xz-Ebene
async function brepText(bauen: (oc: OC) => unknown): Promise<Uint8Array> {
  const oc = await occ();
  const { cast } = await import("replicad");
  return new TextEncoder().encode(cast(bauen(oc) as never).serialize());
}
const brepLesen = async (daten: Uint8Array) => (await k.anfrage("lesen", { daten, format: "brep-text" })).handle;
const drahtAus = (oc: OC, kanten: unknown[]) => {
  const bau = new oc.BRepBuilderAPI_MakeWire();
  for (const e of kanten) bau.Add(e);
  return bau.Wire();
};
const strecke = (oc: OC, a: [number, number], b: [number, number]) => new oc.BRepBuilderAPI_MakeEdge(P(oc, ...a), P(oc, ...b)).Edge();
// Ellipse in der xz-Ebene: Mitte (x, 0, 0), große Halbachse 5 längs z, kleine 3 längs x → kleinstes x = x − 3
const ellipse = (x: number) => (oc: OC) =>
  new oc.BRepBuilderAPI_MakeEdge(new oc.gp_Elips(new oc.gp_Ax2(new oc.gp_Pnt(x, 0, 0), new oc.gp_Dir(0, 1, 0), new oc.gp_Dir(0, 0, 1)), 5, 3)).Edge();
// Kubischer B-Spline von (3, 10) nach (3, 0), Pole gleichmäßig in z auf x = 3, nur einer auf x = zug.
// „Häufung“: Knoten 0…10 mit 5,001…5,003 dazwischen, 16 Pole, Pol 7 – die Delle liegt bei t ≈ 5,0001 und ist so
// schmal, dass 64 gleichmäßige Stützstellen dort x ≈ 0,64 sehen (gemessen), auch wenn die Kurve die Achse überragt.
// „Gleichmäßig“: Knoten 0…10, 13 Pole, Pol 6. Profil jeweils: Spline + Rechteck bis x = 8.
const SPLINES = {
  haeufung: { knoten: [0, 1, 2, 3, 4, 5, 5.001, 5.002, 5.003, 6, 7, 8, 9, 10], pol: 7 },
  gleichmaessig: { knoten: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], pol: 6 },
};
type SplineArt = keyof typeof SPLINES;
function bspline(oc: OC, art: SplineArt, zug: number) {
  const { knoten, pol } = SPLINES[art];
  const K = new oc.NCollection_Array1_double(1, knoten.length), M = new oc.NCollection_Array1_int(1, knoten.length);
  knoten.forEach((t, i) => {
    K.SetValue(i + 1, t);
    M.SetValue(i + 1, i === 0 || i === knoten.length - 1 ? 4 : 1);
  });
  const n = knoten.length + 2, pole = new oc.NCollection_Array1_gp_Pnt(1, n);
  for (let i = 0; i < n; i++) pole.SetValue(i + 1, P(oc, i === pol ? zug : 3, 10 - (10 * i) / (n - 1)));
  return new oc.Geom_BSplineCurve(pole, K, M, 3, false);
}
const splineProfil = (art: SplineArt, zug: number) => (oc: OC) =>
  new oc.BRepBuilderAPI_MakeFace(drahtAus(oc, [new oc.BRepBuilderAPI_MakeEdge(bspline(oc, art, zug)).Edge(), strecke(oc, [3, 0], [8, 0]), strecke(oc, [8, 0], [8, 10]), strecke(oc, [8, 10], [3, 10])]), true).Face();
// Sollwerte aus der Kurve selbst, ohne Drehkörper: Pappus V = 2π·∬x dA = 2π·∮ x²/2 dz (Green, gegen den Uhrzeigersinn
// in (x, z); der Spline je Knotenintervall mit 4000 Trapezen, die Strecken exakt – nur x = 8 trägt bei) und die
// engste Stelle (kleinstes x und seine Höhe; 4000 Stützstellen je Intervall, dann Goldener Schnitt).
async function splineSoll(art: SplineArt, zug: number): Promise<{ pappus: number; xMin: number; zMin: number }> {
  const oc = await occ();
  const bs = bspline(oc, art, zug), { knoten } = SPLINES[art];
  const wert = (t: number): [number, number] => {
    const p = bs.Value(t);
    const xz: [number, number] = [p.X(), p.Z()];
    p.delete();
    return xz;
  };
  let summe = 0, [x0, z0] = [3, 10], tMin = 0, xMin = Infinity;
  for (let j = 0; j + 1 < knoten.length; j++)
    for (let i = 1; i <= 4000; i++) {
      const t = knoten[j] + ((knoten[j + 1] - knoten[j]) * i) / 4000, [x1, z1] = wert(t);
      summe += ((x0 * x0 + x1 * x1) / 4) * (z1 - z0);
      [x0, z0] = [x1, z1];
      if (x1 < xMin) [xMin, tMin] = [x1, t];
    }
  let [lo, hi] = [tMin - 0.01, tMin + 0.01];
  for (let i = 0; i < 100; i++) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    if (wert(m1)[0] < wert(m2)[0]) hi = m2;
    else lo = m1;
  }
  const [xm, zm] = wert((lo + hi) / 2);
  return { pappus: 2 * Math.PI * (summe + (8 * 8 * 10) / 2), xMin: xm, zMin: zm };
}

await test("Drehen: Schleifen (Polylinie, Doppelecke, Rücklauf, Bogen) → ungueltige_eingabe bei 90° und 360°, kein Handle", async () => {
  // Gutachten W0-2: die Schleife lieferte in WASM einen ungültigen Körper, nativ geometrie_fehlgeschlagen, bei 360° beide
  // einen „gültigen“ Körper mit Volumen 0
  const polylinie = async (punkte: Vec3[]) => (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte } })).kurve;
  const profile: [string, Handle][] = [
    ["Schleife", await polylinie([[5, 0, 0], [10, 0, 10], [5, 0, 10], [10, 0, 0]])],
    ["Ecke doppelt besucht", await polylinie([[5, 0, 0], [10, 0, 0], [7.5, 0, 5], [10, 0, 10], [5, 0, 10], [7.5, 0, 5]])],
    ["Rücklauf auf derselben Geraden", await polylinie([[5, 0, 0], [10, 0, 0], [10, 0, 10], [7, 0, 10], [9, 0, 10], [5, 0, 10]])],
    // Bogen kreuzt eine Strecke: nicht nur Strecken → BRepCheck auf der Profilfläche (als Draht gelesen – fwkern nimmt
    // keine ungültige Fläche an)
    ["Bogen kreuzt Strecke", await brepLesen(await brepText((oc) => drahtAus(oc, [
      strecke(oc, [5, 0], [10, 10]), strecke(oc, [10, 10], [5, 10]),
      new oc.BRepBuilderAPI_MakeEdge(new oc.GC_MakeArcOfCircle(P(oc, 5, 10), P(oc, 8, 6), P(oc, 10, 0)).Value()).Edge(), strecke(oc, [10, 0], [5, 0]),
    ])))],
  ];
  const vorher = await handleZahl();
  for (const [name, profil] of profile)
    for (const winkel of [90, 360]) {
      try {
        await wirft(drehen(profil, { winkel }), "ungueltige_eingabe");
      } catch (e) {
        throw new Error(`${name}, ${winkel}°: ${(e as Error).message}`);
      }
    }
  assert.equal(await handleZahl(), vorher, "abgelehntes Drehen hat ein Handle hinterlassen");
  // Gegenproben: eine Kerbe (zwei Ringe in derselben Höhe) ist keine Schleife – V = π·(15² − 5²)·10 − π·(12² − 10²)·5.
  const kerbe = await polylinie([[5, 0, 0], [10, 0, 0], [10, 0, 5], [12, 0, 5], [12, 0, 0], [15, 0, 0], [15, 0, 10], [5, 0, 10]]);
  assert.ok(nahe(await volumen((await drehen(kerbe)).koerper), 1780 * Math.PI));
  // Zweitmeinung: an diesem Dreieck endet eine Kante bei x = 8,399999999999999, die nächste beginnt bei 8,4 – der
  // Vorzeichentest sah dort einen Schnitt. 90° nach Pappus: Fläche 36,85, x̄ = 9,9 → V = 2π·36,85·9,9 / 4.
  const dreieck = await polylinie([[7.9, 0, 7.6], [13.4, 0, 5.4], [8.4, 0, 20.8]]);
  assert.ok(nahe(await volumen((await drehen(dreieck, { winkel: 90 })).koerper), (Math.PI * 36.85 * 9.9) / 2));
});

await test("Drehen: B-Spline mit 20 001 Knoten (~180 000 Stützstellen) – kein Stapelüberlauf, Volumen nach Pappus", async () => {
  // Zweitmeinung: Math.min(...stützstellen) warf ab ~1,3·10⁵ Werten RangeError → geometrie_fehlgeschlagen.
  // Alle Pole auf x = 3 → der Spline ist die Strecke x = 3; Profil 3…8 × 0…10, 90° → V = 2π·275 / 4.
  const profil = await brepLesen(await brepText((oc) => {
    const n = 20001;
    const K = new oc.NCollection_Array1_double(1, n), M = new oc.NCollection_Array1_int(1, n), pole = new oc.NCollection_Array1_gp_Pnt(1, n + 2);
    for (let i = 0; i < n; i++) {
      K.SetValue(i + 1, i);
      M.SetValue(i + 1, i === 0 || i === n - 1 ? 4 : 1);
    }
    for (let i = 0; i < n + 2; i++) pole.SetValue(i + 1, P(oc, 3, 10 - (10 * i) / (n + 1)));
    const bs = new oc.Geom_BSplineCurve(pole, K, M, 3, false);
    return new oc.BRepBuilderAPI_MakeFace(drahtAus(oc, [new oc.BRepBuilderAPI_MakeEdge(bs).Edge(), strecke(oc, [3, 0], [8, 0]), strecke(oc, [8, 0], [8, 10]), strecke(oc, [8, 10], [3, 10])]), true).Face();
  }));
  const i = await k.anfrage("info", { handle: (await drehen(profil, { winkel: 90 })).koerper });
  // rel. 1e-5: GProp misst Drehkörper mit B-Spline-Erzeugender ungenau (hier 1,8e-6), siehe Ellipse/B-Spline-Test
  assert.ok(i.gueltig && i.koerper === 1 && nahe(i.volumen, (2 * Math.PI * 275) / 4, 1e-5), `V ${i.volumen}`);
});

await test("Drehen: Achsnähe – bis 1e-7 auf der Achse, −5e-7 schneidet, +5e-7 ist eine Haarbohrung (beide Kerne gleich)", async () => {
  // Gutachten W0-2: mit der alten Grenze 1e-6 scheiterten −1e-6…−1e-7 in beiden Kernen mit geometrie_fehlgeschlagen
  for (const winkel of [90, 360]) {
    for (const x0 of [-5e-7, -2e-7]) await wirft(drehen(await profilXZ(x0, 10), { winkel }), "ungueltige_eingabe");
    // [x0, Flächen bei 360°]: auf der Achse 3 (Deckel, Boden, Mantel), mit Haarbohrung 4; Teilumlauf je + 2 Seiten
    for (const [x0, flaechen] of [[5e-8, 3], [-5e-8, 3], [5e-7, 4]]) {
      const i = await k.anfrage("info", { handle: (await drehen(await profilXZ(x0, 10), { winkel })).koerper });
      const soll = (Math.PI * (100 - x0 * x0) * 10 * winkel) / 360;
      assert.ok(i.gueltig && i.koerper === 1 && nahe(i.volumen, soll), `x0 ${x0}, ${winkel}°: V ${i.volumen} statt ${soll}`);
      assert.equal(i.flaechen.length, flaechen + (winkel < 360 ? 2 : 0), `x0 ${x0}, ${winkel}°: Flächenzahl`);
    }
  }
});

await test("Drehen: Ellipse und B-Spline – Achsschnitt zwischen Stützstellen erkannt, knapp diesseits gültig", async () => {
  // Gutachten W0-2: Ellipsen und Splines wurden nur an 64 Stützstellen abgetastet; ein Schnitt dazwischen gab
  // geometrie_fehlgeschlagen oder (WASM) einen ungültigen Körper. Jetzt: Ellipse exakt, B-Spline über Pole + Nachschärfen
  const schneiden: [string, Handle][] = [
    ["Ellipse 1e-5 über der Achse", await brepLesen(await brepText(ellipse(3 - 1e-5)))],
    ["B-Spline 1e-3 über der Achse", await brepLesen(await brepText(splineProfil("haeufung", -0.0096)))],
  ];
  const vorher = await handleZahl();
  for (const [name, profil] of schneiden)
    for (const winkel of [90, 360])
      try {
        await wirft(drehen(profil, { winkel }), "ungueltige_eingabe");
      } catch (e) {
        throw new Error(`${name}, ${winkel}°: ${(e as Error).message}`);
      }
  assert.equal(await handleZahl(), vorher, "abgelehntes Drehen hat ein Handle hinterlassen");
  // Ellipse 1e-3 neben der Achse: exakt, V = 2π·(π·5·3)·x̄ mit x̄ = 3,001
  const ell = await brepLesen(await brepText(ellipse(3 + 1e-3)));
  for (const winkel of [90, 360]) {
    const i = await k.anfrage("info", { handle: (await drehen(ell, { winkel })).koerper });
    assert.ok(i.gueltig && i.koerper === 1 && nahe(i.volumen, (30 * Math.PI ** 2 * 3.001 * winkel) / 360), `Ellipse ${winkel}°: ${i.volumen}`);
  }
  // B-Splines, deren Pole über die Achse reichen, die Kurve aber nicht: die Achsprüfung bleibt unsicher, der Körper wird
  // geprüft und angenommen. Häufung: 1e-3 neben der Achse – die engste Stelle des Körpers liegt genau dort (messen).
  const eng = await splineSoll("haeufung", -0.0076);
  assert.ok(eng.xMin > 9e-4 && eng.xMin < 1.1e-3, `Testkurve: engste Stelle ${eng.xMin}`);
  const engProfil = await brepLesen(await brepText(splineProfil("haeufung", -0.0076)));
  for (const winkel of [90, 360]) {
    const koerper = (await drehen(engProfil, { winkel })).koerper;
    const i = await k.anfrage("info", { handle: koerper });
    assert.ok(i.gueltig && i.koerper === 1, `Spline nahe der Achse, ${winkel}°: ungültig`);
    const { abstand } = await k.anfrage("messen", { a: { handle: koerper }, b: { punkt: [0, 0, eng.zMin] } });
    assert.ok(Math.abs(abstand - eng.xMin) < 1e-6, `Spline nahe der Achse, ${winkel}°: Abstand zur Achse ${abstand} statt ${eng.xMin}`);
  }
  // Gleichmäßig, Pol bei x = −0,5, Kurve ≥ 0,6: Volumen gegen Pappus. Nur rel. 1e-3 – OpenCascade (GProp ohne
  // Genauigkeitsvorgabe, in beiden Kernen) misst Drehkörper mit B-Spline-Erzeugender um ~3e-4 daneben, bei geballten
  // Knoten um Prozente (Netzvolumen und Pappus stimmen dort auf 2e-4 überein).
  const weit = await splineSoll("gleichmaessig", -0.5);
  const weitProfil = await brepLesen(await brepText(splineProfil("gleichmaessig", -0.5)));
  for (const winkel of [90, 360]) {
    const i = await k.anfrage("info", { handle: (await drehen(weitProfil, { winkel })).koerper });
    const soll = (weit.pappus * winkel) / 360;
    assert.ok(i.gueltig && i.koerper === 1 && nahe(i.volumen, soll, 1e-3), `Spline gleichmäßig, ${winkel}°: V ${i.volumen} statt ${soll}`);
  }
});

await test("Drehen: Ringe ohne Abstandsrechnung zugeordnet – zwei Ringe in einer Höhe, Scheibe an der Achse", async () => {
  // Gutachten W0-2: der Nachtrag der ebenen Ringe eines vollen Umlaufs ordnet über Ebene + radialen Bereich zu (statt
  // BRepExtrema, ~15 KB WASM-Heap). Die Kerbe hat zwei Ringe bei z = 0 – nur der Radius unterscheidet sie.
  const pruefen = async (punkte: [number, number][], ringe: Record<string, number>) => {
    const profil = (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: punkte.map(([x, z]) => [x, 0, z] as Vec3) } })).kurve;
    const quelle = await k.anfrage("info", { handle: profil });
    const r = await drehen(profil);
    const i = await k.anfrage("info", { handle: r.koerper });
    for (const kante of quelle.kanten) {
      const [x0, , z0] = kante.a, [x1, , z1] = kante.b;
      const aus = r.historie.erzeugtAus.filter(([, q]) => q.includes(kante.tag)).map(([g]) => i.flaechen.find((f) => f.tag === g));
      if (x0 === 0 && x1 === 0) {
        assert.equal(aus.length, 0, "Kante auf der Achse überstreicht nichts");
        continue;
      }
      assert.equal(aus.length, 1, `Kante ${kante.a} → ${kante.b}: ${aus.length} Flächen`);
      if (z0 !== z1) continue; // Mantel: Zylinder, meldet OpenCascade selbst
      const f = aus[0]!;
      const soll = ringe[`${Math.min(x0, x1)}-${Math.max(x0, x1)}@${z0}`];
      assert.ok(soll !== undefined && f.typ === "eben" && nahe(f.mitte[2], z0) && nahe(f.flaeche, soll), `Ring ${x0}…${x1} bei z ${z0}: ${f.typ} ${f.flaeche} statt ${soll}`);
    }
  };
  const ring = (a: number, b: number) => Math.PI * (b * b - a * a);
  await pruefen([[5, 0], [10, 0], [10, 5], [12, 5], [12, 0], [15, 0], [15, 10], [5, 10]], {
    "5-10@0": ring(5, 10), "12-15@0": ring(12, 15), "10-12@5": ring(10, 12), "5-15@10": ring(5, 15),
  });
  await pruefen([[0, 0], [10, 0], [10, 10], [0, 10]], { "0-10@0": ring(0, 10), "0-10@10": ring(0, 10) });
});

// ── K2 Fuzzy ───────────────────────────────────────────────────────────────
await test("Fuzzy (K2): Tasche bis 1e-6 vor der Rückwand geht durch (10 Flächen), 2e-5 davor bleibt die Wand (11)", async () => {
  // Beide Kerne rechnen Booleans mit SetFuzzyValue(1e-5): eine 1e-6-Wand ist Rauschen, eine 2e-5-Wand Absicht
  for (const [wand, flaechen, soll] of [[1e-6, 10, 168], [2e-5, 11, 200 - 16 * (2 - 2e-5)]] as const) {
    const platte = await quader([0, 0, 0], [2, 10, 10]);
    const tasche = await quader([-1, 3, 3], [3 - wand, 4, 4]);
    const i = await k.anfrage("info", { handle: (await k.anfrage("boolean", { art: "abziehen", ziel: platte, werkzeuge: [tasche] })).koerper });
    assert.equal(i.flaechen.length, flaechen, `Wand ${wand}: ${i.flaechen.length} Flächen statt ${flaechen}`);
    assert.ok(i.gueltig && i.koerper === 1, `Wand ${wand}: kein gültiger Körper`);
    assert.ok(nahe(i.volumen, soll), `Wand ${wand}: Volumen ${i.volumen} statt ${soll}`);
  }
});

await test("Hochziehen mit Auto-Boolean hinterlässt kein Zwischen-Handle", async () => {
  const platte = await quader([-30, -20, 0], [60, 40, 5]);
  const kurve = await rechteck(-5, -5, 5, 5, 5);
  const [region] = (await k.anfrage("regionen", { ebene: { ...BETT, ursprung: [0, 0, 5] }, kurven: [kurve] })).regionen;
  const n = await handleZahl();
  const v = await k.anfrage("hochziehen", { profil: region, hoehe: 10, boolean: { art: "vereinen", ziel: platte } });
  assert.equal(await handleZahl(), n + 1, "Region + vereinen");
  const a = await k.anfrage("hochziehen", { profil: kurve, hoehe: -2, boolean: { art: "abziehen", ziel: platte } });
  assert.equal(await handleZahl(), n + 2, "Kurve + abziehen");
  assert.ok(nahe(await volumen(v.koerper), 12000 + 1000) && nahe(await volumen(a.koerper), 12000 - 200));
});

// Nur im nativen Lauf: derselbe Bau zusätzlich im WASM-Kern (im Prozess), beide Ergebnisse müssen übereinstimmen.
// Die Vase prüft daneben Pappus (V = 2π·A·x̄) – kein Kern bestätigt sich selbst.
if (kernArt === "nativ")
  await test("WASM = nativ: Drehkörper gleich (Volumen, Oberfläche rel. 1e-6, Flächentypen, Historie)", async () => {
    const w = await wasmKernLaden();
    const vase: [number, number][] = [[0, 0], [30, 0], [32, 5], [20, 40], [25, 60], [27, 62], [0, 62]];
    let flaeche2 = 0, moment = 0; // Schwerpunkt-x des Polygons (x, z) über die Gaußsche Trapezformel
    vase.forEach(([x0, z0], i) => {
      const [x1, z1] = vase[(i + 1) % vase.length];
      const kr = x0 * z1 - x1 * z0;
      flaeche2 += kr;
      moment += (x0 + x1) * kr;
    });
    const pappus = 2 * Math.PI * Math.abs(flaeche2 / 2) * (moment / (3 * flaeche2));
    type Fall = { name: string; bauen(kern: KernV2): Promise<Handle>; extra: DrehExtra; soll?: number };
    const polylinie = (punkte: Vec3[]) => async (kern: KernV2) => (await kern.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte } })).kurve;
    const aus = (daten: Uint8Array) => async (kern: KernV2) => (await kern.anfrage("lesen", { daten, format: "brep-text" })).handle;
    const faelle: Fall[] = [
      { name: "Rechteck 360°", bauen: polylinie([[5, 0, 0], [10, 0, 0], [10, 0, 10], [5, 0, 10]]), extra: {}, soll: 750 * Math.PI },
      { name: "Rechteck 90° ab 45°", bauen: polylinie([[5, 0, 0], [10, 0, 0], [10, 0, 10], [5, 0, 10]]), extra: { winkel: 90, start: 45 }, soll: 187.5 * Math.PI },
      { name: "Vase 360°", bauen: polylinie(vase.map(([x, z]) => [x, 0, z])), extra: {}, soll: pappus },
      {
        name: "D-Profil 200° ab −20°",
        bauen: async (kern) => {
          const b = (await kern.anfrage("kurve", { def: { art: "bogen3", a: [4, 0, 0], m: [9, 0, 5], b: [4, 0, 10] } })).kurve;
          const l = (await kern.anfrage("kurve", { def: { art: "linie", a: [4, 0, 10], b: [4, 0, 0] } })).kurve;
          return (await kern.anfrage("regionen", { ebene: XZ, kurven: [b, l] })).regionen[0];
        },
        extra: { winkel: 200, start: -20 },
      },
      { name: "Torus 120°", bauen: async (kern) => (await kern.anfrage("kurve", { def: { art: "kreis", mitte: [20, 0, 0], normale: [0, 1, 0], radius: 3 } })).kurve, extra: { winkel: 120 }, soll: (2 * Math.PI ** 2 * 20 * 9) / 3 },
      // Ellipse und B-Spline aus denselben BREP-Bytes: so prüft der Fall drehen selbst. Über kurve „spline“ gilt die
      // Gleichheit noch nicht – WASM approximiert dort, fwkern interpoliert (Ticket vor VA/G5 drehprofil, protokoll.ts).
      { name: "Ellipse 90° ab 10°", bauen: aus(await brepText(ellipse(3 + 1e-3))), extra: { winkel: 90, start: 10 }, soll: (30 * Math.PI ** 2 * 3.001) / 4 },
      { name: "B-Spline nahe der Achse 360°", bauen: aus(await brepText(splineProfil("haeufung", -0.0076))), extra: {} },
      { name: "B-Spline 200° ab 30°", bauen: aus(await brepText(splineProfil("gleichmaessig", -0.5))), extra: { winkel: 200, start: 30 } },
    ];
    for (const fall of faelle) {
      const ergebnis = async (kern: KernV2) => {
        const r = await kern.anfrage("drehen", { profil: await fall.bauen(kern), achse: Z_ACHSE, ...fall.extra });
        return { r, i: await kern.anfrage("info", { handle: r.koerper }) };
      };
      const [n, x] = [await ergebnis(k), await ergebnis(w)];
      assert.ok(nahe(n.i.volumen, x.i.volumen), `${fall.name}: Volumen nativ ${n.i.volumen} ≠ WASM ${x.i.volumen}`);
      if (fall.soll !== undefined) assert.ok(nahe(n.i.volumen, fall.soll), `${fall.name}: Volumen ${n.i.volumen} statt ${fall.soll}`);
      assert.ok(nahe(n.i.flaeche, x.i.flaeche), `${fall.name}: Oberfläche nativ ${n.i.flaeche} ≠ WASM ${x.i.flaeche}`);
      assert.deepEqual(typen(n.i), typen(x.i), `${fall.name}: Flächentypen`);
      assert.ok(n.i.gueltig && x.i.gueltig && n.i.koerper === 1 && x.i.koerper === 1, `${fall.name}: ungültig`);
      for (const j of [0, 1, 2]) assert.ok(Math.abs(n.i.min[j] - x.i.min[j]) < 1e-3 && Math.abs(n.i.max[j] - x.i.max[j]) < 1e-3, `${fall.name}: Hüllquader`);
      assert.equal(n.r.historie.erzeugtAus.length, x.r.historie.erzeugtAus.length, `${fall.name}: erzeugtAus`);
      assert.equal(n.r.historie.abbildung.length, x.r.historie.abbildung.length, `${fall.name}: abbildung`);
    }
  });

await test("Szenario Wandhalter direkt modelliert: Volumen, ein Überhang, 45°-Stütze löst ihn", async () => {
  // Platte 60×40×5 aus Region, L-Profil auf der Seitenebene x = −30 hochgezogen (vereint), zwei M4-Löcher
  const [platteR] = (await k.anfrage("regionen", { ebene: BETT, kurven: [await rechteck(-30, -20, 30, 20)] })).regionen;
  let teil = (await k.anfrage("hochziehen", { profil: platteR, hoehe: 5 })).koerper;
  const seite: Ebene = { ursprung: [-30, 0, 0], normale: [1, 0, 0], xRichtung: [0, 1, 0] };
  const profil = (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[-30, -20, 0], [-30, -15, 0], [-30, -15, 46], [-30, 5, 46], [-30, 5, 50], [-30, -20, 50]] } })).kurve;
  const [profilR] = (await k.anfrage("regionen", { ebene: seite, kurven: [profil] })).regionen;
  teil = (await k.anfrage("hochziehen", { profil: profilR, hoehe: 60, richtung: [1, 0, 0], boolean: { art: "vereinen", ziel: teil } })).koerper;
  for (const x of [-18, 18]) {
    const loch = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [x, -6, -1], achse: [0, 0, 1], radius: 2.1, hoehe: 10 } })).koerper;
    teil = (await k.anfrage("boolean", { art: "abziehen", ziel: teil, werkzeuge: [loch] })).koerper;
  }
  const erwartet = 60 * 40 * 5 - 2 * Math.PI * 2.1 ** 2 * 5 + 330 * 60 - 1500;
  assert.ok(nahe(await volumen(teil), erwartet), "Wandhalter-Volumen falsch");

  const n = await k.anfrage("tessellieren", { handle: teil, qualitaet: "anzeige" });
  const gruppen = n.flaechen.map((f) => ({ start: f.start, count: f.anzahl, faceId: f.tag }));
  const u = ueberhaenge(n.positionen, n.indizes, gruppen, 45, 0);
  assert.equal(u.flaechen, 1, "genau der Steg sollte überhängen");

  // 45°-Stütze: Fase an der Innenkante unter dem Steg (y = −15, z = 46, entlang X)
  const i = await k.anfrage("info", { handle: teil });
  const innen = i.kanten.find((e) => Math.abs(e.mitte[1] + 15) < 1e-6 && Math.abs(e.mitte[2] - 46) < 1e-6);
  assert.ok(innen, "Innenkante unter dem Steg nicht gefunden");
  const stuetze = await k.anfrage("fase", { koerper: teil, kanten: [innen.tag], breite: 19.6 });
  assert.ok(nahe((await volumen(stuetze.koerper)) - erwartet, 0.5 * 19.6 ** 2 * 60, 2e-3), "Stütze hat falsches Volumen");
  const n2 = await k.anfrage("tessellieren", { handle: stuetze.koerper, qualitaet: "anzeige" });
  const u2 = ueberhaenge(n2.positionen, n2.indizes, n2.flaechen.map((f) => ({ start: f.start, count: f.anzahl, faceId: f.tag })), 45, 0);
  assert.equal(u2.flaechen, 0, "nach der Stütze darf nichts mehr überhängen");
});

// ── F13 A4: flaechenVersetzen (eben) ─────────────────────────────────────────────────────────────────────────────
// Quader 20 × 20 × 10 mit Ecke im Ursprung. Sollwerte analytisch (F13 A4 Tests 1–4, F11 B6 Nr. 3).
const flaecheBei = (i: Info, n: Vec3, d: number) =>
  i.flaechen.find((f) => f.ebene && f.ebene.normale.every((x, j) => Math.abs(x - n[j]) < 1e-9) && Math.abs(f.ebene.ursprung[0] * n[0] + f.ebene.ursprung[1] * n[1] + f.ebene.ursprung[2] * n[2] - d) < 1e-6)!;
async function wirftText(p: Promise<unknown>, code: KernFehler["code"], text: RegExp) {
  try {
    await p;
  } catch (e) {
    assert.equal((e as KernFehler).code, code, `falscher Fehlercode: ${(e as KernFehler).code} – ${(e as Error).message}`);
    assert.match((e as Error).message, text);
    return e as KernFehler;
  }
  assert.fail(`erwartet: Fehler ${code}`);
}

await test("flaechenVersetzen: Oberseite +5 → 6 000, −3 → 2 800, −10 abgelehnt (Grenze −10); Tags der Fläche, ihrer Kanten und der Wände bleiben", async () => {
  const q = await quader([0, 0, 0], [20, 20, 10]);
  const vorher = await abdruck(q);
  const i0 = await k.anfrage("info", { handle: q });
  const oben = flaecheBei(i0, [0, 0, 1], 10);
  const vorn = flaecheBei(i0, [0, -1, 0], 0);
  const obenKanten = i0.kanten.filter((x) => Math.abs(x.mitte[2] - 10) < 1e-9).map((x) => x.tag);
  assert.equal(obenKanten.length, 4);
  const r = await k.anfrage("flaechenVersetzen", { koerper: q, flaechen: [oben.tag], abstand: 5 });
  const i1 = await k.anfrage("info", { handle: r.koerper });
  assert.ok(nahe(i1.volumen, 6000), `V ${i1.volumen}`);
  assert.deepEqual([i1.min[2], i1.max[2]], [0, 15]);
  assert.equal(i1.flaechen.length, 6, "koplanare Stücke vereint");
  assert.ok(nahe(i1.flaechen.find((f) => f.tag === oben.tag)!.mitte[2], 15), "Oberseite behält ihren Tag (z = 15)");
  assert.ok(nahe(i1.flaechen.find((f) => f.tag === vorn.tag)!.flaeche, 20 * 15), "Vorderwand behält ihren Tag und wächst mit");
  for (const t of obenKanten) assert.ok(nahe(i1.kanten.find((x) => x.tag === t)!.mitte[2], 15), `Kante ${t} der Oberseite`);
  const abb = new Map(r.historie.abbildung);
  assert.deepEqual(abb.get(oben.tag), [oben.tag]);
  assert.deepEqual(abb.get(vorn.tag), [vorn.tag]);
  const tags0 = new Set([...i0.flaechen.map((f) => f.tag), ...i0.kanten.map((x) => x.tag)]);
  assert.ok(r.historie.abbildung.every(([t]) => tags0.has(t)), "Historie nennt nur Tags der Eingabe (kein Prisma-Zwischenstand)");
  const u = await k.anfrage("flaechenVersetzen", { koerper: q, flaechen: [oben.tag], abstand: -3 });
  assert.ok(nahe(await volumen(u.koerper), 2800));
  // Die Grenze steht im Text (fwkern meldet keine details – beide Kerne gleich)
  await wirftText(k.anfrage("flaechenVersetzen", { koerper: q, flaechen: [oben.tag], abstand: -10 }), "ungueltige_eingabe", /Die Fläche verschwindet – höchstens −10 mm/);
  await wirftText(k.anfrage("flaechenVersetzen", { koerper: q, flaechen: [oben.tag], abstand: 0 }), "ungueltige_eingabe", /nicht 0/);
  await wirftText(k.anfrage("flaechenVersetzen", { koerper: q, flaechen: [], abstand: 1 }), "ungueltige_eingabe", /keine Fläche/);
  await wirft(k.anfrage("flaechenVersetzen", { koerper: q, flaechen: [987654321], abstand: 1 }), "nicht_gefunden");
  await wirftText(k.anfrage("flaechenVersetzen", { koerper: q, flaechen: [obenKanten[0]], abstand: 1 }), "ungueltige_eingabe", /keine Fläche/);
  assert.equal(await abdruck(q), vorher, "Eingabe verändert");
});

await test("flaechenVersetzen: Platte mit Bohrung Ø 6 – Oberseite +5 → 6 000 − 135π, die Bohrung wächst mit (ein Zylinder, Tag bleibt)", async () => {
  const q = await quader([0, 0, 0], [20, 20, 10]);
  const loch = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [10, 10, -1], achse: [0, 0, 1], radius: 3, hoehe: 12 } })).koerper;
  const platte = (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [loch] })).koerper;
  const i0 = await k.anfrage("info", { handle: platte });
  assert.ok(nahe(i0.volumen, 4000 - 90 * Math.PI));
  const zyl = i0.flaechen.find((f) => f.typ === "zylinder")!;
  const r = await k.anfrage("flaechenVersetzen", { koerper: platte, flaechen: [flaecheBei(i0, [0, 0, 1], 10).tag], abstand: 5 });
  const i1 = await k.anfrage("info", { handle: r.koerper });
  assert.ok(nahe(i1.volumen, 6000 - 135 * Math.PI), `V ${i1.volumen}`);
  const zs = i1.flaechen.filter((f) => f.typ === "zylinder");
  assert.equal(zs.length, 1, "Bohrung ist eine Fläche");
  assert.equal(zs[0].tag, zyl.tag, "Bohrung behält ihren Tag");
  assert.ok(nahe(zs[0].flaeche, 2 * Math.PI * 3 * 15));
  assert.equal(zyl.achse!.bohrung, true, "Info: Bohrung");
});

// ── F11 B6: flaechenVersetzen rund ──────────────────────────────────────────────────────────────────────────────
// Platte 20 × 20 × 10 mit Durchgangsbohrung Ø 6 mittig: V = 4 000 − 90π (F11 B6 Nr. 2)
async function lochPlatte(tiefe = 12, unten = -1) {
  const q = await quader([0, 0, 0], [20, 20, 10]);
  const loch = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [10, 10, unten], achse: [0, 0, 1], radius: 3, hoehe: tiefe } })).koerper;
  return (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [loch] })).koerper;
}
await test("flaechenVersetzen rund: Bohrung Ø 6 +1 → Ø 4 (4 000 − 40π), −1 → Ø 8 (4 000 − 160π), +3 abgelehnt; Tags von Wand und Kreiskanten bleiben", async () => {
  const platte = await lochPlatte();
  const vorher = await abdruck(platte);
  const i0 = await k.anfrage("info", { handle: platte });
  const zyl = i0.flaechen.find((f) => f.typ === "zylinder")!;
  const kreise = i0.kanten.filter((x) => x.kreis).map((x) => ({ tag: x.tag, z: x.mitte[2] }));
  assert.equal(kreise.length, 2);
  const r = await k.anfrage("flaechenVersetzen", { koerper: platte, flaechen: [zyl.tag], abstand: 1 });
  const i1 = await k.anfrage("info", { handle: r.koerper });
  assert.ok(nahe(i1.volumen, 4000 - 40 * Math.PI), `V ${i1.volumen}`);
  assert.ok(i1.gueltig);
  const z1 = i1.flaechen.filter((f) => f.typ === "zylinder");
  assert.equal(z1.length, 1);
  assert.equal(z1[0].tag, zyl.tag, "Wand behält ihren Tag");
  assert.ok(nahe(z1[0].achse!.radius, 2));
  assert.equal(z1[0].achse!.bohrung, true);
  for (const { tag, z } of kreise) {
    const x = i1.kanten.find((y) => y.tag === tag);
    assert.ok(x?.kreis && nahe(x.kreis.radius, 2) && nahe(x.mitte[2], z), `Kreiskante ${tag} behält ihren Tag (r 2)`);
  }
  assert.deepEqual(new Map(r.historie.abbildung).get(zyl.tag), [zyl.tag]);
  assert.ok(i1.flaechen.length === 7, `Flächen ${i1.flaechen.length} (koplanare Stücke vereint)`);
  const tags0 = new Set([...i0.flaechen.map((f) => f.tag), ...i0.kanten.map((x) => x.tag)]);
  assert.ok(r.historie.abbildung.every(([t]) => tags0.has(t)), "Historie nennt nur Tags der Eingabe (kein Rohr-Zwischenstand)");
  const u = await k.anfrage("flaechenVersetzen", { koerper: platte, flaechen: [zyl.tag], abstand: -1 });
  const iu = await k.anfrage("info", { handle: u.koerper });
  assert.ok(nahe(iu.volumen, 4000 - 160 * Math.PI), `V ${iu.volumen}`);
  assert.ok(nahe(iu.flaechen.find((f) => f.tag === zyl.tag)!.achse!.radius, 4));
  await wirftText(k.anfrage("flaechenVersetzen", { koerper: platte, flaechen: [zyl.tag], abstand: 3 }), "ungueltige_eingabe", /Die Fläche verschwindet – höchstens \+3 mm/);
  assert.equal(await abdruck(platte), vorher, "Eingabe verändert");
});

await test("flaechenVersetzen rund: Zylinder r 5 h 10 Mantel +1 → 360π, −5 abgelehnt; Bolzen r 3 auf Platte −1 → 2 000 + 40π; Sackloch Ø 6 × 4 +1 → 4 000 − 16π", async () => {
  const z = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 5, hoehe: 10 } })).koerper;
  const iz = await k.anfrage("info", { handle: z });
  const mantel = iz.flaechen.find((f) => f.typ === "zylinder")!;
  assert.equal(mantel.achse!.bohrung, false, "Info: Mantel ist keine Bohrung");
  const r = await k.anfrage("flaechenVersetzen", { koerper: z, flaechen: [mantel.tag], abstand: 1 });
  const i1 = await k.anfrage("info", { handle: r.koerper });
  assert.ok(nahe(i1.volumen, 360 * Math.PI), `V ${i1.volumen}`);
  assert.equal(i1.flaechen.length, 3);
  assert.ok(nahe(i1.flaechen.find((f) => f.tag === mantel.tag)!.achse!.radius, 6));
  await wirftText(k.anfrage("flaechenVersetzen", { koerper: z, flaechen: [mantel.tag], abstand: -5 }), "ungueltige_eingabe", /höchstens −5 mm/);
  // Bolzen auf einer Platte: der Nachbar unten ist die Plattenoberseite (wächst mit)
  const p = await quader([0, 0, 0], [20, 20, 5]);
  const b = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [10, 10, 5], achse: [0, 0, 1], radius: 3, hoehe: 10 } })).koerper;
  const bolzen = (await k.anfrage("boolean", { art: "vereinen", ziel: p, werkzeuge: [b] })).koerper;
  const ib = await k.anfrage("info", { handle: bolzen });
  const bm = ib.flaechen.find((f) => f.typ === "zylinder")!;
  const rb = await k.anfrage("flaechenVersetzen", { koerper: bolzen, flaechen: [bm.tag], abstand: -1 });
  const ib1 = await k.anfrage("info", { handle: rb.koerper });
  assert.ok(nahe(ib1.volumen, 2000 + 40 * Math.PI), `V ${ib1.volumen}`);
  assert.ok(ib1.gueltig);
  assert.ok(nahe(ib1.flaechen.find((f) => f.tag === bm.tag)!.achse!.radius, 2));
  // Sackloch 4 tief von oben: Boden ⟂ Achse
  const sack = await lochPlatte(5, 6);
  const is = await k.anfrage("info", { handle: sack });
  assert.ok(nahe(is.volumen, 4000 - 36 * Math.PI));
  const rs = await k.anfrage("flaechenVersetzen", { koerper: sack, flaechen: [is.flaechen.find((f) => f.typ === "zylinder")!.tag], abstand: 1 });
  assert.ok(nahe(await volumen(rs.koerper), 4000 - 16 * Math.PI));
});

await test("flaechenVersetzen rund: Bohrung mit Fase (Kegel-Nachbar) und Kugel → WASM nicht_unterstuetzt „nur im Desktop-Kern“, nativ über BRepOffset", async () => {
  const platte = await lochPlatte();
  const i0 = await k.anfrage("info", { handle: platte });
  const oben = i0.kanten.find((x) => x.kreis && nahe(x.mitte[2], 10))!;
  const f = (await k.anfrage("fase", { koerper: platte, kanten: [oben.tag], breite: 1 })).koerper;
  const i1 = await k.anfrage("info", { handle: f });
  const zyl = i1.flaechen.find((x) => x.typ === "zylinder")!;
  const kugel = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 5 } })).koerper;
  const ik = await k.anfrage("info", { handle: kugel });
  const a1 = k.anfrage("flaechenVersetzen", { koerper: f, flaechen: [zyl.tag], abstand: 0.5 });
  const a2 = k.anfrage("flaechenVersetzen", { koerper: kugel, flaechen: [ik.flaechen[0].tag], abstand: 1 });
  if (kernArt !== "nativ") {
    await wirftText(a1, "nicht_unterstuetzt", /nur im Desktop-Kern/);
    await wirftText(a2, "nicht_unterstuetzt", /nur im Desktop-Kern/);
    return;
  }
  const r1 = await k.anfrage("info", { handle: (await a1).koerper });
  assert.ok(r1.gueltig);
  const z1 = r1.flaechen.find((x) => x.tag === zyl.tag);
  assert.ok(z1 && z1.typ === "zylinder" && nahe(z1.achse!.radius, 2.5), "Wand behält ihren Tag, r 2,5");
  assert.ok(r1.volumen > i1.volumen + 1, `V ${i1.volumen} → ${r1.volumen}`);
  const r2 = await k.anfrage("info", { handle: (await a2).koerper });
  assert.ok(nahe(r2.volumen, (4 / 3) * Math.PI * 216, 1e-6), `V ${r2.volumen}`);
});

await test("flaechenVersetzen: Tasche 10 × 10 × 4 – Boden +2 / −5, Boden +4 abgelehnt (Grenze +4), −6 verschwindet; zwei Flächen links/rechts je +2,5", async () => {
  const q = await quader([0, 0, 0], [30, 30, 10]);
  const tasche = await quader([10, 10, 6], [10, 10, 5]);
  const platte = (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [tasche] })).koerper;
  const i0 = await k.anfrage("info", { handle: platte });
  const boden = i0.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99 && nahe(f.ebene.ursprung[2], 6))!;
  const v0 = 9000 - 400;
  assert.ok(nahe(i0.volumen, v0));
  assert.ok(nahe(await volumen((await k.anfrage("flaechenVersetzen", { koerper: platte, flaechen: [boden.tag], abstand: 2 })).koerper), v0 + 200));
  assert.ok(nahe(await volumen((await k.anfrage("flaechenVersetzen", { koerper: platte, flaechen: [boden.tag], abstand: -5 })).koerper), v0 - 500));
  await wirftText(k.anfrage("flaechenVersetzen", { koerper: platte, flaechen: [boden.tag], abstand: 4 }), "ungueltige_eingabe", /höchstens \+4 mm/);
  await wirftText(k.anfrage("flaechenVersetzen", { koerper: platte, flaechen: [boden.tag], abstand: -6 }), "ungueltige_eingabe", /Die Fläche verschwindet/);
  // Zwei Flächen mit verschiedenen Normalen: je derselbe Abstand entlang ihrer Normale
  const w = await quader([0, 0, 0], [20, 20, 10]);
  const iw = await k.anfrage("info", { handle: w });
  const r = await k.anfrage("flaechenVersetzen", { koerper: w, flaechen: [flaecheBei(iw, [-1, 0, 0], 0).tag, flaecheBei(iw, [1, 0, 0], 20).tag], abstand: 2.5 });
  const iw2 = await k.anfrage("info", { handle: r.koerper });
  assert.ok(nahe(iw2.volumen, 25 * 20 * 10));
  assert.deepEqual([iw2.min[0], iw2.max[0]], [-2.5, 22.5]);
});

await test("flaechenVersetzen: Fase an der Oberkante, Oberseite −1 → WASM nicht_unterstuetzt, nativ 3 590 (Fasenfläche wächst)", async () => {
  const q = await quader([0, 0, 0], [20, 20, 10]);
  const i0 = await k.anfrage("info", { handle: q });
  const kante = i0.kanten.find((x) => nahe(x.mitte[1], 0) && nahe(x.mitte[2], 10))!;
  const f = (await k.anfrage("fase", { koerper: q, kanten: [kante.tag], breite: 2 })).koerper;
  assert.ok(nahe(await volumen(f), 3960));
  const oben = flaecheBei(await k.anfrage("info", { handle: f }), [0, 0, 1], 10);
  const anfrage = k.anfrage("flaechenVersetzen", { koerper: f, flaechen: [oben.tag], abstand: -1 });
  if (kernArt !== "nativ") {
    await wirftText(anfrage, "nicht_unterstuetzt", /nur im Desktop-Kern/);
    return;
  }
  const r = await anfrage;
  const i1 = await k.anfrage("info", { handle: r.koerper });
  assert.ok(nahe(i1.volumen, 3590, 1e-6), `V ${i1.volumen}`);
  assert.ok(i1.gueltig);
  assert.ok(nahe(i1.flaechen.find((x) => x.tag === oben.tag)!.mitte[2], 9), "Oberseite behält ihren Tag (z = 9)");
});

// ── F13 A7: schale ───────────────────────────────────────────────────────────────────────────────────────────────
await test("schale: Quader 40 × 20 × 10 oben offen – 2 innen 3 392, außen 4 672; Zylinder r 10 h 20, 1 innen 461π; Fehler", async () => {
  const q = await quader([0, 0, 0], [40, 20, 10]);
  const vorher = await abdruck(q);
  const i0 = await k.anfrage("info", { handle: q });
  const oben = flaecheBei(i0, [0, 0, 1], 10);
  const unten = flaecheBei(i0, [0, 0, -1], 0);
  const innen = await k.anfrage("schale", { koerper: q, offen: [oben.tag], dicke: 2, richtung: "innen" });
  const ii = await k.anfrage("info", { handle: innen.koerper });
  assert.ok(nahe(ii.volumen, 8000 - 36 * 16 * 8), `V ${ii.volumen}`);
  assert.ok(ii.gueltig);
  assert.deepEqual([ii.min, ii.max], [[0, 0, 0], [40, 20, 10]]);
  assert.equal(ii.flaechen.length, 11, "5 außen + 5 innen + der Rand oben (ein Ring)");
  assert.ok(nahe(ii.flaechen.find((f) => f.tag === unten.tag)!.flaeche, 800), "Unterseite behält ihren Tag");
  // Die offene Fläche bleibt als Rand stehen (Ring 40 × 20 − 36 × 16) und behält ihren Tag
  assert.ok(nahe(ii.flaechen.find((f) => f.tag === oben.tag)?.flaeche ?? 0, 800 - 36 * 16), "Rand trägt den Tag der offenen Fläche");
  const gen = new Map(innen.historie.erzeugtAus);
  const innenBoden = ii.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99 && nahe(f.ebene.ursprung[2], 2))!;
  assert.ok(gen.get(innenBoden.tag)?.includes(unten.tag), "Innenboden stammt aus der Unterseite");
  const aussen = await k.anfrage("schale", { koerper: q, offen: [oben.tag], dicke: 2, richtung: "aussen" });
  const ia = await k.anfrage("info", { handle: aussen.koerper });
  assert.ok(nahe(ia.volumen, 44 * 24 * 12 - 8000), `V ${ia.volumen}`);
  assert.deepEqual([ia.min, ia.max], [[-2, -2, -2], [42, 22, 10]]);
  const z = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 10, hoehe: 20 } })).koerper;
  const deckel = flaecheBei(await k.anfrage("info", { handle: z }), [0, 0, 1], 20);
  const zs = await k.anfrage("schale", { koerper: z, offen: [deckel.tag], dicke: 1, richtung: "innen" });
  assert.ok(nahe(await volumen(zs.koerper), 461 * Math.PI), "Zylinder-Schale");
  await wirftText(k.anfrage("schale", { koerper: q, offen: [], dicke: 2, richtung: "innen" }), "ungueltige_eingabe", /mindestens eine Fläche öffnen/);
  await wirftText(k.anfrage("schale", { koerper: q, offen: [oben.tag], dicke: 6, richtung: "innen" }), "ungueltige_eingabe", /Wand zu dick – höchstens 5 mm/);
  await wirftText(k.anfrage("schale", { koerper: q, offen: [oben.tag], dicke: 0, richtung: "innen" }), "ungueltige_eingabe", /größer als 0/);
  await wirft(k.anfrage("schale", { koerper: q, offen: [987654321], dicke: 2, richtung: "innen" }), "nicht_gefunden");
  assert.equal(await abdruck(q), vorher, "Eingabe verändert");
});

// Restpunkt 0.8: Endet der Prozess (process.exit am Testende, App-Ende), während eine native Anfrage noch rechnet, kommt
// ihr Abschluss erst im Aufräumen der Worker-Umgebung, wo kein JS mehr laufen darf. Früher warf node-addon-api dort
// Napi::Error ohne Fänger → std::terminate (Exit 134, npm meldet 1) – je nach Zeitpunkt, also nur gelegentlich.
if (kernArt === "nativ" && !ueberPort)
  await test("Beenden mitten in einer nativen Anfrage: Prozess endet mit 0, kein Napi::Error im Aufräumen", async () => {
    const { execFile } = await import("node:child_process");
    const { fileURLToPath } = await import("node:url");
    const lauf = (ms: number) =>
      new Promise<{ code: number | null; signal: string | null; fehler: string }>((ok) => {
        const kind = execFile(process.execPath, [fileURLToPath(import.meta.url), "--kern=nativ", `--beenden-sonde=${ms}`], { maxBuffer: 1 << 20, timeout: 60_000 }, (_e, _aus, fehler) => ok({ code: kind.exitCode, signal: kind.signalCode, fehler: String(fehler) }));
      });
    for (const ms of [0, 2, 10, 30, 60]) {
      const r = await lauf(ms);
      assert.equal(r.signal, null, `nach ${ms} ms: Signal ${r.signal} – ${r.fehler.trim()}`);
      assert.equal(r.code, 0, `nach ${ms} ms: Exit ${r.code} – ${r.fehler.trim()}`);
      assert.doesNotMatch(r.fehler, /terminate called|Napi::Error/);
    }
  });

console.log(`\nAlle ${bestanden} Vertrags-Tests bestanden (Kern: ${kernArt}${ueberPort ? " über PortKern" : ""}).`);
console.log(`Gesamtzeit ${zeiten.reduce((s, [, ms]) => s + ms, 0).toFixed(0)} ms`);
process.exit(0);
