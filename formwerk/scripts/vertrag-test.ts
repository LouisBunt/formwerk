// Vertrags-Suite für Protokoll v2 (src/kern2/protokoll.ts). Läuft gegen jeden Kern:
//   node scripts/vertrag-test.ts            → WASM-Kern (replicad)
//   node scripts/vertrag-test.ts --kern=nativ → fwkern aus ../native/kern2/index.mjs
//   … --ueber=port                          → derselbe Kern hinter PortKern wie im Renderer (WASM-Worker bzw.
//                                              electron/kernhost.mjs im Worker), siehe vertrag-worker-test.ts
//   … --unveraendert                        → dazu nach jeder Anfrage prüfen, dass ihre Eingabekörper dieselben geblieben
//                                              sind (Shapes sind unveränderlich) – auch wenn die Anfrage scheitert
//   … --unveraendert=genau                  → dasselbe, dazu Zeichen für Zeichen an der frisch geschriebenen Form
//                                              (siehe unveraendertWaechter)
// Bedingung, bevor der Standardkern wechselt: beide Kerne grün, gleiche Zahlen.
// Eigenes Addon (z. B. aus einem privaten Build-Ordner): FW_ADDON_PATH=/pfad/formwerk_native.node

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { geschlossenheit, ueberhaenge } from "../src/analyse/netz.ts";
import type { Anfragen, Ebene, Ergebnisse, FlaechenInfo, Handle, Info, KernV2, KurvenDef, Matrix4, Primitiv, Tag, TagHistorie, Vec3 } from "../src/kern2/protokoll.ts";
import { KEGEL_MIN_STEIGUNG, KEGEL_NULL, KernFehler } from "../src/kern2/protokoll.ts";
import { ANFRAGE_HANDLES, ERGEBNIS_HANDLES, handlesIn } from "../src/kern2/umschreiben.ts";
import { brepAbdruck, brepNetz, brepUnterschied } from "./brepabdruck.ts";
import { rohrPrismaSchnitt } from "./rohrschnitt.ts";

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

// Über den Port gestartete Kerne enden mit dem Lauf, auch wenn ein Test scheitert: erst beenden() löscht den Ordner, den der
// native Kern-Host je Lauf im Temp-Verzeichnis anlegt (Sitzung, kern-repros)
const laeufe: { beenden(): Promise<void> }[] = [];
async function alleBeenden() {
  for (const lauf of laeufe.splice(0)) await lauf.beenden();
}

async function kernLaden(): Promise<KernV2> {
  if (ueberPort) {
    const { portKernStarten } = await import("./vertrag-worker-test.ts");
    const lauf = await portKernStarten(kernArt === "nativ" ? "nativ" : "wasm");
    laeufe.push(lauf);
    return lauf.kern;
  }
  if (kernArt === "nativ") {
    const pfad = new URL("../../native/kern2/index.mjs", import.meta.url).href;
    const m = (await import(pfad)) as { erzeugeNativKern(): Promise<KernV2> };
    return m.erzeugeNativKern();
  }
  return wasmKernLaden();
}

// --unveraendert: eine Hülle um den Kern. Vor und nach jeder Anfrage der Abdruck jedes Eingabekörpers aus `info`
// (Volumen, Oberfläche, Hülle, je Fläche Typ und Inhalt, je Kante Typ und Länge, auf 1e-6): er muss gleich bleiben, ob
// die Anfrage gelingt oder scheitert. Gesammelt wird bis zum Ende, dann ist der Lauf rot.
// Dieser Abdruck sieht, was sich an Maßen ändert. Er sieht nicht, was eine Operation an eine Teilform anhängt, ohne ihre
// Maße zu ändern: eine weitere Kurve auf einer Fläche an einer Kante, eine größere Toleranz, ein anderer Ort. Genau das
// tut OpenCascade aber mit Teilformen, die Eingabe und Ergebnis gemeinsam haben – die Eingabe wächst dann mit jedem
// Aufruf, und mit ihr jede Datei, in die sie geschrieben wird.
// --unveraendert=genau vergleicht darum zusätzlich die frisch geschriebene Form Zeichen für Zeichen (schreiben
// „brep-text“ – das merkt sich kein Kern –, ohne Netz und Buchführungs-Kennzeichen, siehe brepabdruck.ts) und die Tags
// in Kern-Reihenfolge. Geprüft werden die Eingaben der Anfrage und alle Formen, aus denen sie entstanden sind: eine
// Region teilt sich Kanten mit ihren Kurven, ein Ergebnis Flächen mit seinem Ausgangskörper – wer eine gemeinsame
// Teilform verändert, verändert alle, die sie tragen.
// Am Ende nennt der Lauf auch, was er bewusst nicht wertet: Anfragen, nach denen nur Netz oder Kennzeichen anders sind.
// Im nativen Kern offen und dort mit =genau rot: hochziehen aus einem Profil mit runder Kante, und jeder Boolean, bei dem
// SimplifyResult zwei Flächen vereint (flaechenVersetzen an einer Fläche mit Bohrung) – die Kanten am Rand der vereinten
// Fläche, die das Ergebnis mit einem Operanden teilt, bekommen eine Kurve auf der neuen Fläche. Der WASM-Kern legt in
// beiden Fällen neu an, woran OpenCascade baut, und rechnet darauf.
const unveraendertWahl = process.argv.find((a) => a === "--unveraendert" || a.startsWith("--unveraendert="));
if (unveraendertWahl && !["--unveraendert", "--unveraendert=genau"].includes(unveraendertWahl)) {
  console.error(`Unbekannte Angabe ${unveraendertWahl} – möglich sind --unveraendert und --unveraendert=genau`);
  process.exit(2);
}
const UNVERAENDERT = unveraendertWahl !== undefined;
const GENAU = unveraendertWahl === "--unveraendert=genau";
const veraendert: string[] = [];
const nurBeiwerk = new Map<string, number>(); // „tessellieren: Netz“ → Anzahl
function unveraendertWaechter(kern: KernV2): KernV2 {
  const roh = kern.anfrage.bind(kern) as (art: string, daten: unknown, o?: unknown) => Promise<unknown>;
  const r6 = (x: number) => Math.round(x * 1e6) / 1e6 || 0;
  // Die frisch geschriebene Form samt Tags; null: schon freigegeben
  const form = async (h: Handle): Promise<{ text: string; tags: string } | null> => {
    try {
      const s = (await roh("schreiben", { handle: h, format: "brep-text" })) as Ergebnisse["schreiben"];
      return { text: new TextDecoder().decode(s.daten), tags: JSON.stringify([s.flaechenTags, s.kantenTags]) };
    } catch {
      return null;
    }
  };
  // Ergebnis → Eingaben der Anfrage, die es geliefert hat
  const herkunft = new Map<Handle, Handle[]>();
  const mitVorfahren = (hs: Handle[]): Handle[] => {
    const alle = new Set(hs);
    for (const h of alle) for (const v of herkunft.get(h) ?? []) alle.add(v);
    return [...alle];
  };
  // Der WASM-Kern merkt sich info je Shape – der Wächter fragt mit frisch, sonst sähe er nie, dass sich ein Eingabe-Shape
  // geändert hat
  const abdruck = async (h: Handle): Promise<string | null> => {
    try {
      const i = (await roh("info", { handle: h, frisch: true })) as Info;
      return `V ${r6(i.volumen)} A ${r6(i.flaeche)} H [${[...i.min, ...i.max].map(r6).join(" ")}] ${i.koerper} Körper · {${i.flaechen.map((f) => `${f.typ}:${r6(f.flaeche)}`).sort().join(" ")}} · {${i.kanten.map((e) => `${e.typ}:${r6(e.laenge)}`).sort().join(" ")}}`;
    } catch {
      return null; // kein Körper (Kurve, Profil) oder schon freigegeben
    }
  };
  // Lesen, Freigeben und Aufräumen ändern keine Form; Sichern schreibt nur
  const OHNE = new Set(["status", "info", "huelle", "primitiv", "kurve", "lesen", "importieren", "zaehler", "freigeben", "aufraeumen", "sichern"]);
  (kern as { anfrage: unknown }).anfrage = async (art: string, daten: unknown, o?: unknown) => {
    const pfade = (ANFRAGE_HANDLES as Record<string, readonly string[] | undefined>)[art];
    if (OHNE.has(art) || !pfade) return roh(art, daten, o); // ohne Pfade: Anfragen nur für Tests
    const hs = [...new Set(handlesIn(daten, pfade))];
    const vorher = await Promise.all(hs.map(abdruck));
    const genau = GENAU ? mitVorfahren(hs) : [];
    const formVorher: ({ text: string; tags: string } | null)[] = [];
    for (const h of genau) formVorher.push(await form(h));
    try {
      const ergebnis = await roh(art, daten, o);
      if (GENAU) for (const neu of handlesIn(ergebnis, (ERGEBNIS_HANDLES as Record<string, readonly string[]>)[art] ?? [])) if (!hs.includes(neu)) herkunft.set(neu, hs);
      return ergebnis;
    } finally {
      for (const [x, h] of hs.entries()) {
        if (vorher[x] === null) continue;
        const nachher = await abdruck(h);
        if (nachher === null) veraendert.push(`${art} hat seinen Eingabekörper (Handle ${h}) unlesbar gemacht – vorher antwortete er\n    vorher  ${vorher[x]}`);
        else if (nachher !== vorher[x]) veraendert.push(`${art} hat seinen Eingabekörper (Handle ${h}) verändert\n    vorher  ${vorher[x]}\n    nachher ${nachher}`);
      }
      for (const [x, h] of genau.entries()) {
        const v = formVorher[x], n = v && (await form(h));
        if (!v || !n) continue; // freigegeben – das meldet schon der Abdruck oben
        const wer = hs.includes(h) ? `seine Eingabe (Handle ${h})` : `Handle ${h}, aus dem seine Eingabe entstanden ist,`;
        if (n.tags !== v.tags) veraendert.push(`${art} hat die Tags an ${wer} verändert\n    vorher  ${v.tags}\n    nachher ${n.tags}`);
        if (brepAbdruck(n.text) !== brepAbdruck(v.text)) veraendert.push(`${art} hat ${wer} in der geschriebenen Form verändert\n    ${brepUnterschied(brepAbdruck(v.text), brepAbdruck(n.text))}`);
        else if (n.text !== v.text) {
          const was = [brepNetz(n.text) !== brepNetz(v.text) && "Netz", brepAbdruck(n.text, true) !== brepAbdruck(v.text, true) && "Kennzeichen"].filter(Boolean).join(" und ");
          nurBeiwerk.set(`${art}: ${was}`, (nurBeiwerk.get(`${art}: ${was}`) ?? 0) + 1);
        }
      }
    }
  };
  return kern;
}

const k = UNVERAENDERT ? unveraendertWaechter(await kernLaden()) : await kernLaden();
// Fall 322 der Volumenbilanz (Test „Prisma 0,002° durch die Rohrwand“); hier oben, weil auch die Speicher-Sonde ihn braucht
const ROHR_322 = { ra: 68.74786030966789, ri: 66.41800571908243, h: 25.08147400803864 };
const PRISMA_322 = {
  punkte: [[-57.83238318387418, 33.183998331757934, 3.788701630408359], [-66.67638029705269, 0.15033459804889304, 3.788701630408359], [-66.67638675261303, 0.15031048555691484, 4.503801695334201], [-62.25438174046343, 16.667166464903413, 21.602333975983857], [-57.83238318387418, 33.183998331757934, 4.503801695334201]] as Vec3[],
  richtung: [-0.965979511910888, 0.2586186044514249, 0] as Vec3,
  hoehe: 5.7793650780804455,
};
// Kindprozess der Tests „Speicher je …“ (siehe dort): nur messen, keine Suite. Form: pfad:n[:modus]
const sonde = process.argv.find((a) => a.startsWith("--speicher-sonde="))?.split("=")[1];
if (sonde) {
  const [pfad, n, modus] = sonde.split(":");
  console.log(JSON.stringify(await speicherSonde(pfad, Number(n), (modus ?? "gc") as SondenModus)));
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
  // Die Speichermessungen zählen jede Anfrage – die zusätzlichen des Wächters verfälschten sie
  if (UNVERAENDERT && name.startsWith("Speicher")) return void console.log(`– ${name} (mit --unveraendert ausgelassen)`);
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    await alleBeenden(); // der Lauf endet hier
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

await test("Loft: elliptischer Zylinder exakt, Kegelstumpf (ruled), Rumpf ohne und mit Glättung, Spline, Fehler", async () => {
  type V = [number, number, number];
  const e = (z: number, a: number, b: number, normale: V = [0, 0, 1], xAchse: V = [1, 0, 0]) => ({ art: "ellipse" as const, mitte: [0, 0, z] as V, normale, xAchse, a, b });
  const zyl = await k.anfrage("loft", { querschnitte: [e(0, 20, 10), e(50, 20, 10)] });
  assert.ok(nahe(await volumen(zyl.koerper), Math.PI * 20 * 10 * 50, 1e-6), "Ellipsenzylinder π·a·b·h");
  const stumpf = await k.anfrage("loft", { querschnitte: [e(0, 30, 20), e(40, 15, 10)], ruled: true });
  const A1 = Math.PI * 600, A2 = Math.PI * 150;
  assert.ok(nahe(await volumen(stumpf.koerper), (40 / 3) * (A1 + A2 + Math.sqrt(A1 * A2)), 1e-6), "Ellipsen-Kegelstumpf");
  const rumpf = await k.anfrage("loft", { querschnitte: [e(0, 160, 110), e(200, 140, 90), e(400, 170, 100), e(520, 60, 55)] });
  const ir = await k.anfrage("info", { handle: rumpf.koerper });
  assert.ok(ir.gueltig && ir.volumen > 0, "glatter Rumpf gültig");
  // Beide Kerne rechnen gleich (Cloud-Vergleich 57 Fälle ≤ 3,2e-7): Sollwert aus dem WASM-Kern
  // Ohne Glättung interpoliert ThruSections in beiden Kernen gleich (Sollwert aus dem WASM-Kern, 1e-6)
  assert.ok(nahe(ir.volumen, 22158504.7388, 1e-6), `Rumpfvolumen ${ir.volumen}`);
  // Mit Glättung (Näherung) hängt das Ergebnis von der OpenCascade-Fassung ab: gemessen 7,3e-5 zwischen fwkern 7.9 und WASM
  const geglaettet = await k.anfrage("loft", { querschnitte: [e(0, 160, 110), e(200, 140, 90), e(400, 170, 100), e(520, 60, 55)], glaetten: true });
  assert.ok(nahe(await volumen(geglaettet.koerper), 22406446.49, 2e-4), "geglätteter Rumpf");
  const spline = await k.anfrage("loft", {
    querschnitte: [0, 30].map((z) => ({ art: "spline" as const, punkte: [0, 1, 2, 3, 4, 5].map((i) => [10 * Math.cos((i * Math.PI) / 3), 10 * Math.sin((i * Math.PI) / 3), z] as V) })),
  });
  assert.ok((await k.anfrage("info", { handle: spline.koerper })).gueltig, "Spline-Loft gültig");
  await wirft(k.anfrage("loft", { querschnitte: [e(0, 20, 10)] }), "ungueltige_eingabe");
  await wirft(k.anfrage("loft", { querschnitte: [e(0, 20, 10), e(10, -1, 10)] }), "ungueltige_eingabe");
  await wirft(k.anfrage("loft", { querschnitte: [e(0, 20, 10), e(10, 20, 10)], solid: "ja" as unknown as boolean }), "ungueltige_eingabe");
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

// Die frisch geschriebene Form ohne Netz und Buchführungs-Kennzeichen (brepabdruck.ts). Schärfer als `abdruck` oben: der
// kommt aus info – das merkt der WASM-Kern je Shape, und auch frisch gerechnet zeigt es nur Maße. Was eine Anfrage an
// eine Teilform ihrer Eingabe anhängt, ohne deren Maße zu ändern, steht erst hier.
const formText = async (h: Handle) => new TextDecoder().decode((await k.anfrage("schreiben", { handle: h, format: "brep-text" })).daten);
const formAbdruck = async (h: Handle) => brepAbdruck(await formText(h));
async function formGleich(h: Handle, vorher: string, wer: string) {
  const nachher = await formAbdruck(h);
  assert.ok(nachher === vorher, `${wer} ist nicht mehr dieselbe Form: ${brepUnterschied(vorher, nachher)}`);
}

await test("Abdruck der geschriebenen Form: Netz, unbenutzte Orte und Buchführungs-Kennzeichen zählen nicht – Toleranz, Kurve auf einer Fläche, Ort und Aufbau zählen", async () => {
  const z = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 5, hoehe: 10 } })).koerper;
  const roh = await formText(z), a = brepAbdruck(roh);
  assert.notEqual(a, roh, "der Aufbau des BREP-Texts wurde nicht erkannt");
  assert.equal(brepAbdruck("kein BREP"), "kein BREP", "Unbekanntes gilt unverändert als Abdruck");
  const mit = (t: string, alt: RegExp, neu: string) => {
    const aus = t.replace(alt, neu);
    assert.notEqual(aus, t, `die Probe ${alt} greift an diesem Text nicht`);
    return aus;
  };
  // Netz von Hand eingetragen: ein Polygon, ein Dreiecksnetz, an der ersten Kante und der ersten Fläche vermerkt – und
  // das Netz, das der Kern nach dem Vernetzen an der Form lässt (WASM; der native vernetzt eine Kopie)
  let netz = mit(roh, /^PolygonOnTriangulations 0$/m, "PolygonOnTriangulations 1\n2 1 2 \np 0.1 1 0 10 ");
  netz = mit(netz, /^Triangulations 0$/m, "Triangulations 1\n3 1 1 0 0.1\n0 0 0 1 0 0 0 1 0 \n0 0 1 0 0 1 \n1 2 3 ");
  netz = mit(netz, /^(Ed\n.*\n(?:[1-4] .*\n)+)0$/m, "$16  1 1 0\n0");
  netz = mit(netz, /^(Fa\n.*\n)\n/m, "$12  1\n");
  assert.equal(brepAbdruck(netz), a, "ein eingetragenes Netz ändert den Abdruck");
  await k.anfrage("tessellieren", { handle: z, qualitaet: "vorschau" });
  assert.equal(await formAbdruck(z), a, "das Netz aus tessellieren ändert den Abdruck");
  // Orte: ein Eintrag der Tabelle, den nichts benutzt, zählt nicht – sitzt die Form an ihm, zählt er
  const ort = mit(roh, /^Locations 0$/m, "Locations 1\n1\n 1 0 0 0 \n 0 1 0 0 \n 0 0 1 7 ");
  assert.equal(brepAbdruck(ort), a, "ein unbenutzter Ort ändert den Abdruck");
  assert.notEqual(brepAbdruck(mit(ort, /^\+1 0\s*$/m, "+1 1")), a, "ein anderer Ort der Form ändert den Abdruck nicht");
  // Kennzeichen: frei, geändert und geprüft sind Buchführung, die übrigen vier beschreiben die Form
  const [zeile] = /^[01]{7}$/m.exec(roh)!;
  const kippen = (i: number) => roh.replace(/^[01]{7}$/m, zeile.slice(0, i) + (zeile[i] === "0" ? "1" : "0") + zeile.slice(i + 1));
  for (const i of [0, 1, 2]) {
    assert.equal(brepAbdruck(kippen(i)), a, `Kennzeichen ${i + 1} ändert den Abdruck`);
    assert.notEqual(brepAbdruck(kippen(i), true), brepAbdruck(roh, true), `Kennzeichen ${i + 1} fehlt im Abdruck mit Kennzeichen`);
  }
  for (const i of [3, 4, 5, 6]) assert.notEqual(brepAbdruck(kippen(i)), a, `Kennzeichen ${i + 1} ändert den Abdruck nicht`);
  // Was eine Operation an Teilformen anhängt oder verstellt
  assert.notEqual(brepAbdruck(mit(roh, /^(Ed\n.*\n1 .*\n)/m, "$12  1 1 0 0 1\n")), a, "eine weitere Kurve auf einer Fläche ändert den Abdruck nicht");
  assert.notEqual(brepAbdruck(mit(roh, /^(Ed\n) \S+/m, "$1 2e-07")), a, "eine andere Kantentoleranz ändert den Abdruck nicht");
  assert.notEqual(brepAbdruck(mit(roh, /^(Ve\n)\S+$/m, "$12e-07")), a, "eine andere Eckentoleranz ändert den Abdruck nicht");
});

await test("Regionen lassen ihre Kurven unverändert, Zeichen für Zeichen und nach 20 Aufrufen (Rechteck, Kreis, Linie von Kante zu Kante)", async () => {
  // Rechteck 40 × 20, durch die Linie x = 20 geteilt, links ein Kreis r 4: Kreisscheibe 16π, linke Hälfte ohne sie, rechte Hälfte
  const kurven = [
    await rechteck(0, 0, 40, 20),
    (await k.anfrage("kurve", { def: { art: "kreis", mitte: [10, 10, 0], normale: [0, 0, 1], radius: 4 } })).kurve,
    (await k.anfrage("kurve", { def: { art: "linie", a: [20, 0, 0], b: [20, 20, 0] } })).kurve,
  ];
  const vorher = await Promise.all(kurven.map(formAbdruck));
  for (let i = 0; i < 20; i++) {
    const { regionen } = await k.anfrage("regionen", { ebene: BETT, kurven });
    const inhalte = (await Promise.all(regionen.map((h) => k.anfrage("info", { handle: h })))).map((x) => x.flaeche).sort((a, b) => a - b);
    assert.equal(inhalte.length, 3, `Aufruf ${i + 1}: ${inhalte.length} Regionen statt 3`);
    for (const [j, soll] of [16 * Math.PI, 400 - 16 * Math.PI, 400].entries()) assert.ok(nahe(inhalte[j], soll), `Aufruf ${i + 1}: Region ${j + 1} misst ${inhalte[j]} statt ${soll}`);
    await k.anfrage("freigeben", { handles: regionen });
  }
  for (const [i, h] of kurven.entries()) await formGleich(h, vorher[i], `Kurve ${i + 1} nach 20-mal regionen`);
});

await test("Hochziehen lässt Region und Kurve unverändert, Zeichen für Zeichen und nach 20 Aufrufen; Boden, Bodenkante und Mantel behalten ihre Herkunft (Kreis r 10)", async () => {
  const kurve = (await k.anfrage("kurve", { def: { art: "kreis", mitte: [0, 0, 0], normale: [0, 0, 1], radius: 10 } })).kurve;
  const [region] = (await k.anfrage("regionen", { ebene: BETT, kurven: [kurve] })).regionen;
  const ri = await k.anfrage("info", { handle: region });
  const regionTag = ri.flaechen[0].tag, kantenTag = ri.kanten[0].tag;
  const platte = await quader([-30, -30, -5], [60, 60, 5]);
  const vorher = { region: await formAbdruck(region), kurve: await formAbdruck(kurve), platte: await formAbdruck(platte) };
  for (let i = 0; i < 20; i++) {
    const hoehe = 5 + i;
    const r = await k.anfrage("hochziehen", { profil: region, hoehe });
    const info = await k.anfrage("info", { handle: r.koerper });
    assert.ok(nahe(info.volumen, 100 * Math.PI * hoehe), `Aufruf ${i + 1}: Volumen ${info.volumen} statt ${100 * Math.PI * hoehe}`);
    const boden = info.flaechen.find((f) => f.ebene && f.ebene.normale[2] < -0.99), mantel = info.flaechen.find((f) => f.typ === "zylinder");
    assert.equal(boden?.tag, regionTag, `Aufruf ${i + 1}: der Boden trägt nicht den Tag der Region`);
    assert.deepEqual(new Map(r.historie.abbildung).get(regionTag), [regionTag], `Aufruf ${i + 1}: Abbildung der Region`);
    assert.deepEqual(new Map(r.historie.abbildung).get(kantenTag), [kantenTag], `Aufruf ${i + 1}: Abbildung der Profilkante`);
    const bodenkante = info.kanten.find((e) => e.tag === kantenTag);
    assert.ok(bodenkante?.kreis && Math.abs(bodenkante.kreis.mitte[2]) < 1e-9, `Aufruf ${i + 1}: die Bodenkante trägt nicht den Tag der Profilkante`);
    assert.deepEqual(new Map(r.historie.erzeugtAus).get(mantel!.tag), [kantenTag], `Aufruf ${i + 1}: der Mantel stammt nicht aus der Profilkante`);
    await k.anfrage("freigeben", { handles: [r.koerper] });
  }
  // Auch mit Boolean: Zapfen auf die Platte, Loch hinein
  for (const [hoehe, art, soll] of [[8, "vereinen", 18000 + 800 * Math.PI], [-5, "abziehen", 18000 - 500 * Math.PI]] as const) {
    const r = await k.anfrage("hochziehen", { profil: region, hoehe, boolean: { art, ziel: platte } });
    assert.ok(nahe(await volumen(r.koerper), soll), `${art}: Volumen`);
    await k.anfrage("freigeben", { handles: [r.koerper] });
  }
  await formGleich(kurve, vorher.kurve, "Die Kurve unter der Region nach 22-mal hochziehen");
  await formGleich(platte, vorher.platte, "Das Ziel des Booleans nach hochziehen");
  await formGleich(region, vorher.region, "Die Region nach 22-mal hochziehen");
});

await test("Schale lässt den Körper unverändert, Zeichen für Zeichen – auch wenn sie scheitert (Quader mit Rundung r 1: Wand 3 abgelehnt, Wand 0,5 gelingt); die Wände behalten ihre Tags", async () => {
  const q = await quader([0, 0, 0], [40, 40, 20]);
  const kante = (await k.anfrage("info", { handle: q })).kanten.find((e) => Math.abs(e.a[2] - e.b[2]) > 1)!.tag;
  const rund = (await k.anfrage("rundung", { koerper: q, kanten: [kante], radius: 1 })).koerper;
  const vorInfo = await k.anfrage("info", { handle: rund });
  const oben = vorInfo.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!.tag;
  const vorher = await formAbdruck(rund);
  // Die Wand ist dicker als die Rundung: OpenCascade bricht ab – und hat bis dahin an vier Kanten des Körpers gebaut
  for (let i = 0; i < 3; i++) await wirft(k.anfrage("schale", { koerper: rund, offen: [oben], dicke: 3, richtung: "innen" }), "geometrie_fehlgeschlagen");
  await formGleich(rund, vorher, "Der Körper nach dreimal abgelehnter Schale");
  const r = await k.anfrage("schale", { koerper: rund, offen: [oben], dicke: 0.5, richtung: "innen" });
  const info = await k.anfrage("info", { handle: r.koerper });
  assert.ok(info.gueltig && info.volumen > 0 && info.volumen < vorInfo.volumen, `Schale: Volumen ${info.volumen} von ${vorInfo.volumen}`);
  const abb = new Map(r.historie.abbildung);
  for (const f of vorInfo.flaechen)
    if (f.tag !== oben) {
      assert.ok(abb.get(f.tag)?.includes(f.tag), `Wand ${f.tag} (${f.typ}) hat ihren Tag verloren: ${JSON.stringify(abb.get(f.tag))}`);
      assert.equal(info.flaechen.find((x) => x.tag === f.tag)?.typ, f.typ, `Tag ${f.tag} sitzt auf einer anderen Fläche`);
    }
  await formGleich(rund, vorher, "Der Körper nach gelungener Schale");
});

await test("Boolean und flaechenVersetzen lassen ihre Operanden unverändert, Zeichen für Zeichen: Ring auf gelochter Platte vereint (die Bohrung wird eine Fläche und behält ihren Tag), Deckfläche einer gelochten Platte zehnmal versetzt", async () => {
  // Platte 40 × 40 × 10 mit Bohrung r 5; darauf ein Ring r 12, h 2 mit derselben Bohrung. Vereint werden die beiden
  // Bohrungsflächen zu einer – an der Kreiskante dazwischen hing OpenCascade dabei eine Kurve an den Operanden.
  const zyl = async (basis: Vec3, radius: number, hoehe: number) => (await k.anfrage("primitiv", { def: { art: "zylinder", basis, achse: [0, 0, 1], radius, hoehe } })).koerper;
  const platte = (await k.anfrage("boolean", { art: "abziehen", ziel: await quader([0, 0, 0], [40, 40, 10]), werkzeuge: [await zyl([20, 20, -5], 5, 20)] })).koerper;
  const ring = (await k.anfrage("boolean", { art: "abziehen", ziel: await zyl([20, 20, 10], 12, 2), werkzeuge: [await zyl([20, 20, 5], 5, 20)] })).koerper;
  const pi = await k.anfrage("info", { handle: platte });
  const bohrung = pi.flaechen.find((f) => f.typ === "zylinder")!.tag;
  const vorher = { platte: await formAbdruck(platte), ring: await formAbdruck(ring) };
  const nachher = async (wann: string) => {
    await formGleich(platte, vorher.platte, `Die Platte ${wann}`);
    await formGleich(ring, vorher.ring, `Der Ring ${wann}`);
  };
  for (let i = 0; i < 3; i++) {
    const r = await k.anfrage("boolean", { art: "vereinen", ziel: platte, werkzeuge: [ring] });
    const info = await k.anfrage("info", { handle: r.koerper });
    assert.ok(info.gueltig && nahe(info.volumen, 16000 - 12 * Math.PI), `Aufruf ${i + 1}: Volumen ${info.volumen} statt ${16000 - 12 * Math.PI}`);
    const zs = info.flaechen.filter((f) => f.typ === "zylinder");
    assert.equal(zs.length, 2, `Aufruf ${i + 1}: ${zs.length} Zylinderflächen statt Bohrung und Ringmantel`);
    const durch = zs.find((f) => nahe(f.flaeche, 2 * Math.PI * 5 * 12));
    assert.equal(durch?.tag, bohrung, `Aufruf ${i + 1}: die vereinte Bohrung trägt nicht den Tag der Bohrung der Platte`);
    assert.ok(new Map(r.historie.abbildung).get(bohrung)?.includes(bohrung), `Aufruf ${i + 1}: Abbildung der Bohrung`);
    // Flächen der Platte, die der Ring nicht berührt, stehen mit ihrem Tag im Ergebnis
    for (const f of pi.flaechen.filter((x) => x.ebene && Math.abs(x.ebene.normale[2]) < 0.5)) assert.equal(info.flaechen.find((x) => x.tag === f.tag)?.typ, "eben", `Aufruf ${i + 1}: Seitenfläche ${f.tag} fehlt`);
    await k.anfrage("freigeben", { handles: [r.koerper] });
  }
  await nachher("nach dreimal vereinen");
  // Eine Zieh-Vorschau: dieselbe Deckfläche in zehn Schritten, jedes Ergebnis wieder frei
  const oben = pi.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!.tag;
  for (let i = 1; i <= 10; i++) {
    const r = await k.anfrage("flaechenVersetzen", { koerper: platte, flaechen: [oben], abstand: i * 0.5 });
    const info = await k.anfrage("info", { handle: r.koerper });
    assert.ok(nahe(info.volumen, (1600 - 25 * Math.PI) * (10 + i * 0.5)), `Versatz ${i * 0.5}: Volumen ${info.volumen}`);
    assert.deepEqual(info.flaechen.filter((f) => f.typ === "zylinder").map((f) => f.tag), [bohrung], `Versatz ${i * 0.5}: die Bohrung ist eine Fläche mit ihrem Tag`);
    await k.anfrage("freigeben", { handles: [r.koerper] });
  }
  await nachher("nach zehnmal flaechenVersetzen");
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

await test("Abgelehnte Rundung meldet den Grund aus OpenCascade, nicht „[object …]“", async () => {
  // An der Nahtkante einer Kugel wirft OpenCascade schon beim Hinzufügen der Kante eine Ausnahme. Im WASM-Build kommt
  // sie als WebAssembly.Exception an; deren Text lautete früher „[object WebAssembly.Exception]“.
  const kugel = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 10 } })).koerper;
  const naht = (await k.anfrage("info", { handle: kugel })).kanten[0].tag;
  await wirftText(k.anfrage("rundung", { koerper: kugel, kanten: [naht], radius: 2 }), "geometrie_fehlgeschlagen", /^(?!.*\[object ).*suitable edges/);
});

await test("Abgelehnte Fase und Rundung lassen ihren Körper unverändert (Kante neben der Naht einer Zylinderfläche)", async () => {
  // Der Körper stammt aus einem Dauerlauf (scripts/dauerlauf.ts): zwei Volumenkörper mit Kugel-, Kegel- und
  // Zylinderflächen. Fase und Rundung an seiner längsten geraden Kante ergeben keinen gültigen Körper – und ließen den
  // Ausgangskörper verändert zurück: Volumen 465,758 → 331,717, eine Zylinderfläche mit negativem Inhalt. OpenCascade
  // schreibt dabei in Teilformen der Eingabe; beide Kerne rechnen darum auf einer Kopie.
  const daten = new Uint8Array(readFileSync(new URL("./daten/kern/naht-koerper.brep", import.meta.url)));
  const tags = JSON.parse(readFileSync(new URL("./daten/kern/naht-koerper.tags.json", import.meta.url), "utf8")) as { flaechenTags: Tag[]; kantenTags: Tag[] };
  const h = (await k.anfrage("lesen", { daten, format: "brep-bin", ...tags })).handle;
  // mit frisch am gemerkten info des WASM-Kerns vorbei, sonst sähe der Vergleich eine Änderung nie
  const abdruck = async () => {
    const i = await k.anfrage("info", { handle: h, frisch: true });
    return { volumen: i.volumen, flaechen: i.flaechen.map((f) => `${f.tag} ${f.typ} ${f.flaeche.toFixed(6)}`), kanten: i.kanten.map((e) => `${e.tag} ${e.typ} ${e.laenge.toFixed(6)}`) };
  };
  const vorher = await abdruck();
  assert.ok(nahe(vorher.volumen, 465.7584, 1e-6), `Volumen ${vorher.volumen}`);
  const kante = (await k.anfrage("info", { handle: h })).kanten.filter((e) => e.typ === "linie").sort((a, b) => b.laenge - a.laenge)[0];
  assert.ok(nahe(kante.laenge, 4.499387, 1e-5), `längste gerade Kante ${kante.laenge}`);
  await wirft(k.anfrage("fase", { koerper: h, kanten: [kante.tag], breite: 0.35 }), "geometrie_fehlgeschlagen");
  assert.deepEqual(await abdruck(), vorher, "nach der abgelehnten Fase");
  await wirft(k.anfrage("rundung", { koerper: h, kanten: [kante.tag], radius: 0.35 }), "geometrie_fehlgeschlagen");
  assert.deepEqual(await abdruck(), vorher, "nach der abgelehnten Rundung");
});

// Derselbe Körper, verglichen am BREP statt an info: Eine Transformation ohne Geometriekopie wäre keine Kopie, nur eine
// Lage (Einheitsmatrix) auf denselben Teilformen. Was OpenCascade beim Fasen hineinschreibt (Kurven auf Flächen, Flächen
// der Fase), legt es unter dieser Lage ab – info des Körpers sieht davon nichts, sein BREP schon (gemessen: 346 → 362
// Zeilen nach der abgelehnten Fase, 378 nach der Rundung, Volumen unverändert).
await test("Abgelehnte Fase und Rundung schreiben nichts in die Teilformen ihres Körpers (BREP bleibt bytegleich)", async () => {
  const daten = new Uint8Array(readFileSync(new URL("./daten/kern/naht-koerper.brep", import.meta.url)));
  const tags = JSON.parse(readFileSync(new URL("./daten/kern/naht-koerper.tags.json", import.meta.url), "utf8")) as { flaechenTags: Tag[]; kantenTags: Tag[] };
  const h = (await k.anfrage("lesen", { daten, format: "brep-bin", ...tags })).handle;
  const brep = async () => new TextDecoder().decode((await k.anfrage("schreiben", { handle: h, format: "brep-text" })).daten);
  const vorher = await brep();
  const zeilen = (t: string) => t.split("\n").length;
  const kante = (await k.anfrage("info", { handle: h })).kanten.filter((e) => e.typ === "linie").sort((a, b) => b.laenge - a.laenge)[0];
  await wirft(k.anfrage("fase", { koerper: h, kanten: [kante.tag], breite: 0.35 }), "geometrie_fehlgeschlagen");
  const nachFase = await brep();
  assert.ok(nachFase === vorher, `nach der abgelehnten Fase hat das BREP des Körpers ${zeilen(nachFase)} statt ${zeilen(vorher)} Zeilen`);
  await wirft(k.anfrage("rundung", { koerper: h, kanten: [kante.tag], radius: 0.35 }), "geometrie_fehlgeschlagen");
  const nachRundung = await brep();
  assert.ok(nachRundung === vorher, `nach der abgelehnten Rundung hat das BREP des Körpers ${zeilen(nachRundung)} statt ${zeilen(vorher)} Zeilen`);
  await k.anfrage("freigeben", { handles: [h] });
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

await test("Info frisch gerechnet ist dasselbe wie das (womöglich gemerkte) info – zweimal gefragt, mit und ohne frisch", async () => {
  const q = await quader([0, 0, 0], [20, 20, 10]);
  const kugel = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [10, 10, 10], radius: 6 } })).koerper;
  const h = (await k.anfrage("boolean", { art: "vereinen", ziel: q, werkzeuge: [kugel] })).koerper;
  const erstes = await k.anfrage("info", { handle: h });
  assert.deepEqual(await k.anfrage("info", { handle: h }), erstes, "zweite Frage");
  assert.deepEqual(await k.anfrage("info", { handle: h, frisch: true }), erstes, "frisch");
  // ein gemerktes Ergebnis gehört dem Aufrufer nicht: es zu verändern, ändert die nächste Antwort nicht
  erstes.flaechen.length = 0;
  assert.ok((await k.anfrage("info", { handle: h })).flaechen.length > 0, "Antworten sind Kopien");
});

// Nur WASM: frisch rechnet auch die Gültigkeit neu (BRepCheck), ohne sie aus dem Merker je Shape zu lesen oder dort
// abzulegen – gezählt werden die BRepCheck_Analyzer, die der Kern anlegt
if (kernArt === "wasm" && !ueberPort)
  await test("Info frisch prüft die Gültigkeit jedes Mal neu und merkt sie sich nicht (WASM: BRepCheck je Anfrage gezählt)", async () => {
    const oc = await occ();
    const q = await quader([0, 0, 0], [20, 20, 10]);
    const kugel = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [10, 10, 10], radius: 6 } })).koerper;
    const b = (await k.anfrage("boolean", { art: "vereinen", ziel: q, werkzeuge: [kugel] })).koerper;
    // gelesen: noch nie geprüft (boolean prüft sein Ergebnis selbst)
    const h = (await k.anfrage("lesen", await k.anfrage("schreiben", { handle: b, format: "brep-bin" }))).handle;
    const echt = oc.BRepCheck_Analyzer;
    let zahl = 0;
    oc.BRepCheck_Analyzer = new Proxy(echt, { construct: (ziel, args) => (zahl++, Reflect.construct(ziel, args)) });
    try {
      assert.ok((await k.anfrage("info", { handle: h, frisch: true })).gueltig);
      assert.ok((await k.anfrage("info", { handle: h, frisch: true })).gueltig);
      assert.equal(zahl, 2, "frisch hat die gemerkte Gültigkeit übernommen");
      assert.ok((await k.anfrage("info", { handle: h })).gueltig);
      assert.equal(zahl, 3, "frisch hat die Gültigkeit gemerkt – info ohne frisch prüft nicht selbst");
      await k.anfrage("info", { handle: h });
      assert.equal(zahl, 3, "info ohne frisch prüft ein zweites Mal");
      await k.anfrage("info", { handle: h, frisch: true });
      assert.equal(zahl, 4, "frisch nach gemerkter Gültigkeit prüft nicht neu");
    } finally {
      oc.BRepCheck_Analyzer = echt;
    }
  });

// Nur WASM: info an je Zyklus neu gelesenen Körpern (lesen → info → freigeben) – dort ist nichts gemerkt, jede Anfrage
// rechnet alle Flächen und Kanten. Früher lief info über replicads Hüllen (geomType, length, startPoint, endPoint,
// pointAt, measureVolume, measureArea, boundingBox): je Kante rund 450 Byte, je ebener Fläche rund 300 Byte Objekte ohne
// Destruktor. Jetzt ein Adapter je Teilform, Punkte und Eigenschaften in Puffern, mit bitgleichen Werten; lesen nimmt
// seine Explorer aus dem Vorrat (lesen allein 2 128 → 817). Byte je Zyklus (20 Zyklen), vorher → nachher: Körper B
// 17 437 → 5 583, Lochplatte (150 Flächen, 444 Kanten) 499 803 → 181 876. Davon bleiben an der Lochplatte rund 53 KB in
// BRepCheck, der Rest von info sind je Teilform die TopoDS-Kopie (16 Byte), je Fläche der Schwerpunkt (32) und je Kreis
// und Zylinder dessen gp-Objekte (rund 230) – Rückgaben, für die es im WASM-Build keine Puffer-Variante gibt.
if (kernArt === "wasm" && !ueberPort)
  await test("Speicher je info an frisch gelesenen Körpern: Körper B und Lochplatte (144 Löcher) – je Fläche und Kante bleibt nur, was OpenCascade ohne Puffer zurückgibt (WASM-Heap)", async () => {
    await speicherJeAufruf({ lesenInfo: 9000, lesenInfoPlatte: 270000 }, 20);
  });

await test("Exportieren lässt die Körper leben: nach BREP und nach STL mit zwei Körpern antworten ihre Handles weiter", async () => {
  // Der WASM-Kern baute den Verbund mit einer Funktion, die die übergebenen Formen löscht – danach scheiterte jede
  // Anfrage auf die exportierten Handles
  const a = await quader([0, 0, 0], [10, 10, 10]);
  const b = await quader([20, 0, 0], [5, 5, 5]);
  for (const format of ["brep", "stl", "step"] as const) {
    const e = await k.anfrage("exportieren", { format, handles: [a, b] });
    assert.ok(e.daten.length > 100, `${format}: Daten`);
    assert.ok(nahe((await k.anfrage("info", { handle: a, frisch: true })).volumen, 1000), `${format}: erster Körper antwortet`);
    assert.ok(nahe((await k.anfrage("info", { handle: b, frisch: true })).volumen, 125), `${format}: zweiter Körper antwortet`);
    const vereint = (await k.anfrage("boolean", { art: "vereinen", ziel: a, werkzeuge: [b] })).koerper;
    assert.ok(nahe((await k.anfrage("info", { handle: vereint })).volumen, 1125), `${format}: mit beiden lässt sich weiterrechnen`);
  }
  // auch ein einzelner Körper als BREP (immer ein Verbund)
  await k.anfrage("exportieren", { format: "brep", handles: [a] });
  assert.ok(nahe((await k.anfrage("info", { handle: a, frisch: true })).volumen, 1000), "ein Körper als BREP");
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

// Regression: fwkern lehnte einen Körper ab, sobald BRepMesh eine Fläche nicht vernetzte. Fixture
// (synthetisch, scripts/daten/flaeche-ohne-netz.ts): Ebene + 0,3 mm breiter Zylinderstreifen, dessen eine Kante im
// UV-Raum über die Nachbarkante läuft – nur die Eckpunkt-Toleranz schließt den Rand. WASM lässt den Streifen aus,
// fwkern repariert ihn (ShapeFix) und vernetzt ihn.
await test("Tessellierung eines gelochten Mantels (96 Löcher, in Sektoren vernetzt): dicht, ein Bereich je Fläche, Flächeninhalt wie info", async () => {
  // Rohr Ø 100 × 60, Wand 2, vier Reihen radialer Löcher Ø 3. Ab 80 Innenrändern teilen beide Kerne die Mantelflächen
  // nur zum Vernetzen in Sektoren – das Netz muss trotzdem zu den Flächen des Körpers passen und dicht sein.
  const aussen = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 50, hoehe: 60 } })).koerper;
  const innen = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, -1], achse: [0, 0, 1], radius: 48, hoehe: 62 } })).koerper;
  const rohr = (await k.anfrage("boolean", { art: "abziehen", ziel: aussen, werkzeuge: [innen] })).koerper;
  const werkzeuge: Handle[] = [];
  for (let r = 0; r < 4; r++)
    for (let i = 0; i < 24; i++) {
      const phi = (2 * Math.PI * (i + 0.5 * (r % 2))) / 24;
      werkzeuge.push((await k.anfrage("primitiv", { def: { art: "zylinder", basis: [40 * Math.cos(phi), 40 * Math.sin(phi), 10 + r * 13], achse: [Math.cos(phi), Math.sin(phi), 0], radius: 1.5, hoehe: 20 } })).koerper);
    }
  const gelocht = (await k.anfrage("boolean", { art: "abziehen", ziel: rohr, werkzeuge })).koerper;
  const info = await k.anfrage("info", { handle: gelocht });
  assert.equal(info.flaechen.length, 100, "außen, innen, zwei Ringe, 96 Lochwände");
  for (const qualitaet of ["anzeige", "export"] as const) {
    const n = await k.anfrage("tessellieren", { handle: gelocht, qualitaet });
    assert.deepEqual(n.flaechen.map((f) => f.tag).sort((a, b) => a - b), info.flaechen.map((f) => f.tag).sort((a, b) => a - b), `${qualitaet}: ein Bereich je Fläche`);
    assert.deepEqual(n.kanten.map((e) => e.tag).sort((a, b) => a - b), info.kanten.map((e) => e.tag).sort((a, b) => a - b), `${qualitaet}: Kantenbild ohne Teilungskanten`);
    assert.equal(n.flaechen.reduce((s, f) => s + f.anzahl, 0), n.indizes.length, `${qualitaet}: jedes Dreieck gehört zu einer Fläche`);
    // Die Bereiche liegen lückenlos hintereinander und überlappen nicht
    let ende = 0;
    for (const f of [...n.flaechen].sort((a, b) => a.start - b.start)) {
      assert.equal(f.start, ende, `${qualitaet}: Bereich der Fläche ${f.tag} beginnt bei ${f.start} statt ${ende}`);
      assert.ok(f.anzahl > 0 && f.anzahl % 3 === 0, `${qualitaet}: Bereich der Fläche ${f.tag} hat ${f.anzahl} Indizes`);
      ende += f.anzahl;
    }
    // Jeder Bereich gehört wirklich zu seiner Fläche: sein Flächeninhalt passt zu dem aus info (vertauschte Tags fielen
    // auf – der Außenmantel ist rund hundertmal so groß wie eine Lochwand)
    const inhalt = new Map(info.flaechen.map((f) => [f.tag, f.flaeche]));
    for (const f of n.flaechen) {
      let a = 0;
      for (let t = f.start; t < f.start + f.anzahl; t += 3) {
        const [p0, p1, p2] = [0, 1, 2].map((e) => [n.positionen[3 * n.indizes[t + e]], n.positionen[3 * n.indizes[t + e] + 1], n.positionen[3 * n.indizes[t + e] + 2]]);
        const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], w = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
        a += 0.5 * Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
      }
      const soll = inhalt.get(f.tag)!;
      assert.ok(Math.abs(a / soll - 1) < 0.05, `${qualitaet}: Bereich der Fläche ${f.tag} hat ${a.toFixed(2)} mm² statt ${soll.toFixed(2)}`);
    }
    const g = geschlossenheit(n.positionen, n.indizes);
    assert.deepEqual({ offen: g.offeneKanten, falsch: g.falschOrientiert, euler: g.euler }, { offen: 0, falsch: 0, euler: 2 - 2 * 97 }, `${qualitaet}: dicht, Geschlecht 97`);
    let flaeche = 0;
    const p = n.positionen, ix = n.indizes;
    for (let t = 0; t < ix.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((e) => [p[3 * ix[t + e]], p[3 * ix[t + e] + 1], p[3 * ix[t + e] + 2]]);
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      flaeche += 0.5 * Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
    }
    assert.ok(Math.abs(flaeche / info.flaeche - 1) < 1e-3, `${qualitaet}: Netzfläche ${flaeche.toFixed(2)} gegen ${info.flaeche.toFixed(2)}`);
  }
});

await test("Tessellierung einer Lochplatte (144 Löcher, in Kacheln vernetzt), auch schräg im Raum: dicht, ein Bereich je Fläche, Flächeninhalt und Normalen wie info, Kantenbild ganz", async () => {
  // Platte 96 × 96 × 4 mit 12 × 12 Löchern Ø 4. Ab 120 Innenrändern teilt der WASM-Kern ebene Flächen nur zum Vernetzen
  // in Kacheln (Ebenen senkrecht zur Fläche) – das Netz muss trotzdem zu den Flächen des Körpers passen und dicht sein,
  // die Kanten im Kantenbild ganz bleiben (die Plattenränder laufen über die Schnittlinien).
  const werkzeuge: Handle[] = [];
  for (let j = 0; j < 12; j++)
    for (let i = 0; i < 12; i++) werkzeuge.push((await k.anfrage("primitiv", { def: { art: "zylinder", basis: [4 + 8 * i, 4 + 8 * j, -1], achse: [0, 0, 1], radius: 2, hoehe: 6 } })).koerper);
  const platte = (await k.anfrage("boolean", { art: "abziehen", ziel: await quader([0, 0, 0], [96, 96, 4]), werkzeuge })).koerper;
  // um eine schiefe Achse gedreht und verschoben: die Kacheln folgen der Fläche, nicht den Weltachsen
  const w = (31 * Math.PI) / 180, [ax, ay, az] = [1, 2, 3].map((v) => v / Math.hypot(1, 2, 3)), c = Math.cos(w), s = Math.sin(w), C = 1 - c;
  const schraeg: Matrix4 = [c + ax * ax * C, ay * ax * C + az * s, az * ax * C - ay * s, 0, ax * ay * C - az * s, c + ay * ay * C, az * ay * C + ax * s, 0, ax * az * C + ay * s, ay * az * C - ax * s, c + az * az * C, 0, 7, -11, 13, 1];
  const gedreht = (await k.anfrage("einbacken", { handle: platte, matrix: schraeg })).handle;
  for (const [was, h] of [["achsparallel", platte], ["schräg", gedreht]] as const) {
    const info = await k.anfrage("info", { handle: h });
    assert.equal(info.flaechen.length, 150, `${was}: sechs Seiten, 144 Lochwände`);
    for (const qualitaet of ["anzeige", "export"] as const) {
      const n = await k.anfrage("tessellieren", { handle: h, qualitaet });
      const wo = `${was}, ${qualitaet}`;
      assert.deepEqual(n.flaechen.map((f) => f.tag).sort((a, b) => a - b), info.flaechen.map((f) => f.tag).sort((a, b) => a - b), `${wo}: ein Bereich je Fläche`);
      assert.deepEqual(n.kanten.map((e) => e.tag).sort((a, b) => a - b), info.kanten.map((e) => e.tag).sort((a, b) => a - b), `${wo}: Kantenbild ohne Teilungskanten`);
      let ende = 0;
      for (const f of [...n.flaechen].sort((a, b) => a.start - b.start)) {
        assert.equal(f.start, ende, `${wo}: Bereich der Fläche ${f.tag} beginnt bei ${f.start} statt ${ende}`);
        assert.ok(f.anzahl > 0 && f.anzahl % 3 === 0, `${wo}: Bereich der Fläche ${f.tag} hat ${f.anzahl} Indizes`);
        ende += f.anzahl;
      }
      assert.equal(ende, n.indizes.length, `${wo}: jedes Dreieck gehört zu einer Fläche`);
      // Flächeninhalt je Bereich wie in info (ebene Flächen 0,5 %, Lochwände als Vielecke 2 %); jedes Dreieck einer ebenen
      // Fläche liegt in ihr und zeigt nach außen wie sie
      const fi = new Map(info.flaechen.map((f) => [f.tag, f]));
      const p = n.positionen, ix = n.indizes;
      for (const f of n.flaechen) {
        const soll = fi.get(f.tag)!;
        let a = 0;
        for (let t = f.start; t < f.start + f.anzahl; t += 3) {
          const [p0, p1, p2] = [0, 1, 2].map((e) => [p[3 * ix[t + e]], p[3 * ix[t + e] + 1], p[3 * ix[t + e] + 2]]);
          const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], v = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
          const nv: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
          const l = Math.hypot(...nv);
          a += l / 2;
          if (soll.ebene && l > 1e-6) assert.ok(nv.reduce((x, y, i) => x + y * soll.ebene!.normale[i], 0) / l > 0.999, `${wo}: Dreieck der Fläche ${f.tag} liegt schief oder verkehrt herum`);
        }
        assert.ok(Math.abs(a / soll.flaeche - 1) < (soll.typ === "eben" ? 0.005 : 0.02), `${wo}: Bereich der Fläche ${f.tag} (${soll.typ}) hat ${a.toFixed(2)} mm² statt ${soll.flaeche.toFixed(2)}`);
      }
      const g = geschlossenheit(p, ix);
      assert.deepEqual({ offen: g.offeneKanten, falsch: g.falschOrientiert, euler: g.euler }, { offen: 0, falsch: 0, euler: 2 - 2 * 144 }, `${wo}: dicht, Geschlecht 144`);
      // Jede Kante ein Zug von Ende zu Ende mit ihrer Länge (eine geteilte, nicht wieder verkettete fiele auf); kürzer nur
      // um die Sehnen: ein Kreisstück mit Radius r und Sehnenfehler d hat den Anteil sin(t)/t am Bogen, t = acos(1 − d/r)
      const sehne = (r: number | undefined) => (r ? Math.sin(Math.acos(Math.max(-1, 1 - n.toleranz / r))) / Math.acos(Math.max(-1, 1 - n.toleranz / r)) || 1 : 0.995);
      const ki = new Map(info.kanten.map((e) => [e.tag, e]));
      for (const e of n.kanten) {
        const soll = ki.get(e.tag)!, q = e.punkte, m = q.length - 3;
        let l = 0;
        for (let i = 3; i < q.length; i += 3) l += Math.hypot(q[i] - q[i - 3], q[i + 1] - q[i - 2], q[i + 2] - q[i - 1]);
        const bei = (i: number, v: Vec3) => Math.hypot(q[i] - v[0], q[i + 1] - v[1], q[i + 2] - v[2]) < 1e-3;
        assert.ok((bei(0, soll.a) && bei(m, soll.b)) || (bei(0, soll.b) && bei(m, soll.a)), `${wo}: Kante ${e.tag} (${soll.typ}) endet im Kantenbild nicht an ihren Ecken`);
        assert.ok(l > soll.laenge * (sehne(soll.kreis?.radius) - 0.005) && l < soll.laenge * 1.005, `${wo}: Kante ${e.tag} (${soll.typ}) im Kantenbild ${l.toFixed(3)} mm statt ${soll.laenge.toFixed(3)}`);
      }
    }
  }
});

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

await test("Messen: innen = 0 auch im Compound (Ergebnis von boolean, rundung, Push/Pull), Hohlraum bleibt außen", async () => {
  // boolean liefert in beiden Kernen einen Compound mit einem Solid darin – BRepExtrema erkennt „innen“ nur am Solid
  const platte = (await k.anfrage("boolean", { art: "vereinen", ziel: await quader([0, 0, 0], [20, 20, 6]), werkzeuge: [await quader([20, 0, 0], [20, 20, 6])] })).koerper;
  const innen = (m: { abstand: number; pa: Vec3; pb: Vec3; innen?: true }, was: string) => {
    assert.equal(m.abstand, 0, `${was}: Abstand ${m.abstand}`);
    assert.equal(m.innen, true, `${was}: innen fehlt`);
    assert.deepEqual(m.pa, m.pb, `${was}: pa ≠ pb`);
  };
  innen(await k.anfrage("messen", { a: { punkt: [10, 10, 3] }, b: { handle: platte } }), "Punkt");
  innen(await k.anfrage("messen", { a: { handle: platte }, b: { punkt: [30, 4, 0.5] } }), "Punkt, andere Reihenfolge");
  const klein = await quader([8, 8, 2], [2, 2, 2]);
  innen(await k.anfrage("messen", { a: { handle: klein }, b: { handle: platte } }), "Körper");
  innen(await k.anfrage("messen", { a: { handle: platte }, b: { handle: klein } }), "Körper, andere Reihenfolge");
  const deck = (await k.anfrage("info", { handle: klein })).flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.9)!;
  innen(await k.anfrage("messen", { a: { handle: klein, tag: deck.tag }, b: { handle: platte } }), "Fläche");
  // Solid oben (Quader): der Kern meldet innen von selbst – gleiche Antwort
  innen(await k.anfrage("messen", { a: { punkt: [1, 1, 1] }, b: { handle: await quader([0, 0, 0], [5, 5, 5]) } }), "Punkt im Solid");
  // außen unverändert, ohne „innen“
  const aussen = await k.anfrage("messen", { a: { punkt: [10, 10, 10] }, b: { handle: platte } });
  assert.ok(nahe(aussen.abstand, 4), `außen ${aussen.abstand}`);
  assert.equal(aussen.innen, undefined);
  // eine Fläche des Compounds ist kein Körper: der Punkt innen misst zu ihr den echten Abstand
  const boden = (await k.anfrage("info", { handle: platte })).flaechen.find((f) => f.ebene && f.ebene.normale[2] < -0.9)!;
  const zurFlaeche = await k.anfrage("messen", { a: { punkt: [10, 10, 3] }, b: { handle: platte, tag: boden.tag } });
  assert.ok(nahe(zurFlaeche.abstand, 3), `zur Bodenfläche ${zurFlaeche.abstand}`);
  // Hohlkörper: ein Punkt im Hohlraum liegt außen (5 mm bis zur Innenwand), einer in der Wand innen
  const hohl = (await k.anfrage("boolean", { art: "abziehen", ziel: await quader([0, 0, 0], [20, 20, 20]), werkzeuge: [await quader([5, 5, 5], [10, 10, 10])] })).koerper;
  const imHohlraum = await k.anfrage("messen", { a: { punkt: [10, 10, 10] }, b: { handle: hohl } });
  assert.ok(nahe(imHohlraum.abstand, 5), `Hohlraum ${imHohlraum.abstand}`);
  assert.equal(imHohlraum.innen, undefined);
  innen(await k.anfrage("messen", { a: { punkt: [2, 10, 10] }, b: { handle: hohl } }), "Punkt in der Wand");
});

await test("huelle: Achsen-Hülle eines Handles, auch unter einer Platzierung", async () => {
  const q = await quader([1, 2, 3], [10, 20, 30]);
  const gleich = (h: { min: Vec3; max: Vec3 }, min: Vec3, max: Vec3, was: string, tol = 1e-6) => {
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(h.min[i] - min[i]) <= tol, `${was}: min[${i}] = ${h.min[i]} statt ${min[i]}`);
      assert.ok(Math.abs(h.max[i] - max[i]) <= tol, `${was}: max[${i}] = ${h.max[i]} statt ${max[i]}`);
    }
  };
  const h = await k.anfrage("huelle", { handle: q });
  gleich(h, [1, 2, 3], [11, 22, 33], "Quader");
  const info = await k.anfrage("info", { handle: q });
  gleich(h, info.min, info.max, "wie info");
  // 90° um Z, dann +5 in X: x' = −y + 5, y' = x
  gleich(await k.anfrage("huelle", { handle: q, matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] }), [-17, 1, 3], [3, 11, 33], "gedreht");
  // 45° um Z: die Hülle des gedrehten Körpers, nicht die gedrehte Hülle
  const c = Math.SQRT1_2;
  gleich(await k.anfrage("huelle", { handle: await quader([0, 0, 0], [10, 10, 10]), matrix: [c, c, 0, 0, -c, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }), [-10 * c, 0, 0], [10 * c, 20 * c, 10], "45°");
  // gekrümmt: genau am Körper, nicht an Kontrollpunkten oder am Netz
  const z = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [20, 20, 5], achse: [0, 0, 1], radius: 5, hoehe: 10 } })).koerper;
  gleich(await k.anfrage("huelle", { handle: z }), [15, 15, 5], [25, 25, 15], "Zylinder", 1e-4);
  gleich(await k.anfrage("huelle", { handle: z, matrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1] }), [15, -15, 15], [25, -5, 25], "Zylinder gekippt", 1e-4);
  // das Handle selbst bleibt, wo es war
  gleich(await k.anfrage("huelle", { handle: q }), [1, 2, 3], [11, 22, 33], "unverändert");
  await wirft(k.anfrage("huelle", { handle: 123456789 as Handle }), "nicht_gefunden");
  await wirft(k.anfrage("huelle", { handle: q, matrix: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }), "ungueltige_eingabe");
  // Eine ungültige Matrix bleibt ungültig, auch wenn die Hülle ohne Matrix schon bekannt ist (gemerkte Hüllen im
  // WASM-Kern: „ohne Matrix“ hat einen eigenen Schlüssel, geprüft wird vor dem Nachschlagen)
  for (const falsch of [[], [1, 0, 0, 0]]) await wirft(k.anfrage("huelle", { handle: q, matrix: falsch as never }), "ungueltige_eingabe");
  await wirft(k.anfrage("huelle", { handle: q, matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 5, 0, 0] as never }), "ungueltige_eingabe");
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

// 1.2: STEP-Struktur aus dem Kern (fwkern/XCAF). Dieselbe Baugruppe wie in baugruppe-test.ts, Hüllen von Hand gerechnet:
// Kopf = B bei (50,0,0), A im Ursprung, zweimal Modul (A um 90° um Z, B bei (0,30,0)) – verschoben und gekippt (z → +X).
await test("importieren mit struktur: Baugruppe als Baum – ein Handle je Teil, Lage je Vorkommen; WASM und flache Dateien wie bisher", async () => {
  const { baugruppeSchreiben } = await import("./step-baugruppe.ts");
  const text = async (h: Handle) => new TextDecoder().decode((await k.anfrage("exportieren", { format: "step", handles: [h] })).daten);
  const teile = { A: await text(await quader([0, 0, 0], [10, 20, 30])), B: await text(await quader([0, 0, 0], [4, 4, 4])) };
  const modul = { name: "Modul", kinder: [{ teil: "A", ort: { p: [0, 0, 0], x: [0, 1, 0] } }, { teil: "B", ort: { p: [0, 30, 0] } }] };
  const kopf = { name: "Kopf", kinder: [{ teil: "B", ort: { p: [50, 0, 0] } }, { teil: "A", ort: { p: [0, 0, 0] } }, { teil: modul, ort: { p: [100, 0, 0] } }, { teil: modul, ort: { p: [100, 100, 5], z: [1, 0, 0], x: [0, 1, 0] } }] };
  const daten = new TextEncoder().encode(baugruppeSchreiben(teile, kopf as never));
  const flach = await k.anfrage("importieren", { format: "step", daten });
  assert.equal(flach.koerper.length, 6, "ohne struktur: sechs Körper");
  assert.equal(flach.struktur, undefined);
  const handles = async () => (await k.anfrage("status", {})).handles;
  const vorher = await handles();
  const r = await k.anfrage("importieren", { format: "step", daten, struktur: true });
  if (kernArt !== "nativ") {
    assert.equal(r.koerper.length, 6, "WASM übergeht struktur");
    assert.equal(r.struktur, undefined);
    return;
  }
  assert.equal(r.koerper.length, 2, "ein Handle je Teil");
  assert.equal((await handles()) - vorher, 2);
  const s = r.struktur!;
  assert.equal(s.beschaedigt, undefined);
  assert.deepEqual(s.instanzen.map((x) => x.name), ["B", "A", "A", "B", "A", "B"]);
  assert.deepEqual(s.instanzen.map((x) => x.koerper), [0, 1, 1, 0, 1, 0]);
  assert.deepEqual(s.instanzen.map((x) => x.pfad.map((p) => p.name)), [["Kopf"], ["Kopf"], ["Kopf", "Modul"], ["Kopf", "Modul"], ["Kopf", "Modul"], ["Kopf", "Modul"]]);
  for (const x of s.instanzen) assert.equal(x.knoten.length, x.pfad.length);
  assert.equal(new Set(s.instanzen.map((x) => x.knoten[0])).size, 1, "eine Wurzel");
  assert.deepEqual(s.instanzen.map((x) => x.knoten[1] === s.instanzen[2].knoten[1]), [false, false, true, true, false, false], "zwei Modul-Instanzen, je eigener Knoten");
  assert.equal(s.instanzen[4].knoten[1], s.instanzen[5].knoten[1]);
  assert.deepEqual(s.instanzen.map((x) => x.lage === undefined), [true, true, false, false, false, false], "erstes Vorkommen ohne lage");
  const soll: [Vec3, Vec3][] = [
    [[50, 0, 0], [54, 4, 4]],
    [[0, 0, 0], [10, 20, 30]],
    [[80, 0, 0], [100, 10, 30]],
    [[100, 30, 0], [104, 34, 4]],
    [[100, 80, 5], [130, 100, 15]],
    [[100, 100, 35], [104, 104, 39]],
  ];
  for (const [i, x] of s.instanzen.entries()) {
    const h = await k.anfrage("huelle", { handle: r.koerper[x.koerper], ...(x.lage && { matrix: x.lage }) });
    for (const j of [0, 1, 2]) assert.ok(Math.abs(h.min[j] - soll[i][0][j]) < 1e-6 && Math.abs(h.max[j] - soll[i][1][j]) < 1e-6, `Instanz ${i}: ${h.min} … ${h.max}`);
  }
  for (const h of r.koerper) {
    const i = await k.anfrage("info", { handle: h });
    assert.ok(i.gueltig && i.koerper === 1);
  }
  // Einzelteil: keine Baugruppe → Antwort wie ohne das Feld
  const eins = await k.anfrage("importieren", { format: "step", daten: new TextEncoder().encode(teile.A), struktur: true });
  assert.equal(eins.koerper.length, 1);
  assert.equal(eins.struktur, undefined);
  // Zwei Körper aus dem eigenen Export: OpenCascade schreibt sie als Baugruppe ohne brauchbare Namen – zwei Teile, jedes
  // einmal, in seiner Lage (der Aufrufer filtert die Namen und behandelt die Datei dann wie eine flache)
  const zwei = await k.anfrage("exportieren", { format: "step", handles: [await quader([0, 0, 0], [10, 20, 30]), await quader([50, 0, 0], [5, 5, 5])] });
  const lose = await k.anfrage("importieren", { format: "step", daten: zwei.daten, struktur: true });
  assert.equal(lose.koerper.length, 2);
  assert.deepEqual(lose.struktur!.instanzen.map((x) => [x.koerper, x.lage]), [[0, undefined], [1, undefined]]);
  assert.ok(lose.struktur!.instanzen.every((x) => /^open cascade step translator/i.test(x.name)), "Namen des Schreibers, keine eigenen");
  const vol = await volumenListe(lose.koerper);
  assert.ok(nahe(vol[0], 125) && nahe(vol[1], 6000), `Volumen ${vol}`);
  // BREP kennt keine Struktur; kaputte Daten bleiben ein klarer Fehler
  await wirft(k.anfrage("importieren", { format: "step", daten: new TextEncoder().encode("kein STEP"), struktur: true }), "geometrie_fehlgeschlagen");
});

// IGES und BREP. Sollwerte analytisch: Quader 10×20×30 = 6000, Würfel 5 = 125, verschoben um (7, 8, 9).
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

await test("Lesen lehnt Tags ab, die keine positiven ganzen Zahlen sind (0, negativ, gebrochen) oder jenseits des Zahlenbereichs liegen (ab 2^32 − 1, in beiden Kernen mit derselben Meldung), und hinterlässt nichts", async () => {
  const q = await quader([0, 0, 0], [3, 2, 1]);
  const s = await k.anfrage("schreiben", { handle: q });
  const vorher = await k.anfrage("status", {});
  // Anzahl und Eindeutigkeit stimmen, nur der eine Wert ist falsch – je einmal unter den Flächen und unter den Kanten
  for (const falsch of [0, -3, 1.5]) {
    await wirft(k.anfrage("lesen", { ...s, flaechenTags: [falsch, ...s.flaechenTags.slice(1)] }), "ungueltige_eingabe");
    await wirft(k.anfrage("lesen", { ...s, kantenTags: [...s.kantenTags.slice(0, -1), falsch] }), "ungueltige_eingabe");
  }
  // Ab 2^32 − 1 vergibt kein Kern einen Tag: eine kaputte Datei, kein ausgeschöpfter Zahlenbereich
  const ausserhalb = /^Tag außerhalb des unterstützten Zahlenbereichs\.$/;
  for (const falsch of [2 ** 32 - 1, 2 ** 40]) {
    await wirftText(k.anfrage("lesen", { ...s, flaechenTags: [falsch, ...s.flaechenTags.slice(1)] }), "ungueltige_eingabe", ausserhalb);
    await wirftText(k.anfrage("lesen", { ...s, kantenTags: [...s.kantenTags.slice(0, -1), falsch] }), "ungueltige_eingabe", ausserhalb);
  }
  const nachher = await k.anfrage("status", {});
  assert.equal(nachher.handles, vorher.handles, "abgelehntes lesen hat ein Handle hinterlassen");
  assert.deepEqual(nachher.zaehler, vorher.zaehler, "abgelehntes lesen hat die Zähler verschoben"); // fwkern: ohne Zähler
  const l = (await k.anfrage("lesen", s)).handle;
  assert.ok(nahe(await volumen(l), 6), "mit gültigen Tags liest derselbe Körper");
  await k.anfrage("freigeben", { handles: [q, l] });
});

// Am Ende des Tag-Zahlenbereichs sagen beide Kerne ab, statt überzulaufen – ein übergelaufener Zähler vergäbe Tags doppelt.
// Nahe ans Ende kommt der Kern über ein Projekt, dessen Tags dort liegen (lesen setzt den Zähler hinter den höchsten); dafür
// ein eigener Kern, denn danach entsteht in ihm kein neuer Körper mehr. Gezählt wird wie im nativen Kern vor dem Vergeben:
// ein Tag je Fläche und Kante des neuen Körpers, auch wenn er die meisten erbt (Rundung). Der letzte Tag ist 2^32 − 3, der
// letzte, den der native Kern beim Lesen annimmt – beide Kerne und der Weg über den Host sagen danach ab.
const TAG_ENDE = 0xfffffffe; // höchster Stand des Tag-Zählers: der letzte vergebene Tag ist 2^32 − 3
const AUFGEBRAUCHT = /^Die Nummern für Flächen und Kanten sind aufgebraucht – dieses Teil lässt sich nicht weiter bearbeiten\.$/;
// Eigener Kern eines Tests, der den Bereich ausschöpft. Über den Port ein eigener Lauf: beenden() am Ende des Tests räumt ihn
// ab, samt dem Ordner, den der native Kern-Host im Temp-Verzeichnis anlegt.
async function eigenerKern(): Promise<{ kern: KernV2; beenden(): Promise<void> }> {
  if (ueberPort) return (await import("./vertrag-worker-test.ts")).portKernStarten(kernArt === "nativ" ? "nativ" : "wasm");
  return { kern: await kernLaden(), beenden: async () => {} };
}
// Setzt den Tag-Zähler so, dass danach genau `frei` Tags frei sind (der erste ist TAG_ENDE − frei): über einen gelesenen Würfel,
// dessen Tags direkt davor liegen. Ergebnis: sein Handle.
async function aufsEnde(kk: KernV2, frei: number): Promise<Handle> {
  const q = (await kk.anfrage("primitiv", { def: { art: "quader", ecke: [10, 0, 0], groesse: [1, 1, 1] } })).koerper;
  const s = await kk.anfrage("schreiben", { handle: q, format: "brep-bin" });
  await kk.anfrage("freigeben", { handles: [q] });
  const nf = s.flaechenTags.length;
  const n = nf + s.kantenTags.length;
  const oben = Array.from({ length: n }, (_, i) => TAG_ENDE - frei - n + i);
  return (await kk.anfrage("lesen", { daten: s.daten, format: "brep-bin", flaechenTags: oben.slice(0, nf), kantenTags: oben.slice(nf) })).handle;
}
// Der Tag, den eine neue Linie bekommt (sie wird gleich wieder frei): so zeigt sich in beiden Kernen, wo der Tag-Zähler steht
async function linienTag(kk: KernV2): Promise<Tag> {
  const l = (await kk.anfrage("kurve", { def: { art: "linie", a: [0, 0, 0], b: [1, 0, 0] } })).kurve;
  const [t] = (await kk.anfrage("schreiben", { handle: l, format: "brep-bin" })).kantenTags;
  await kk.anfrage("freigeben", { handles: [l] });
  return t;
}
await test("Ende des Tag-Zahlenbereichs (Projekt mit Tags knapp unter 2^32 gelesen): ein Würfel und eine Rundung, für deren Flächen und Kanten der Bereich nicht reicht, werden abgewiesen – in beiden Kernen mit derselben Meldung, kein Handle bleibt, kein Tag verbraucht; Linien bekommen die nächsten freien Tags bis zum letzten, danach die Absage; die gelesenen Tags bleiben", async () => {
  const eigen = await eigenerKern();
  try {
    const kk = eigen.kern;
    const q = (await kk.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [1, 1, 1] } })).koerper;
    const s = await kk.anfrage("schreiben", { handle: q, format: "brep-bin" });
    const nf = s.flaechenTags.length;
    const n = nf + s.kantenTags.length;
    const hoechster = 0xfffffff4; // danach passen noch 9 Tags (bis 2^32 − 3), ein Würfel braucht 18
    const oben = Array.from({ length: n }, (_, i) => hoechster - n + 1 + i);
    const g = (await kk.anfrage("lesen", { daten: s.daten, format: "brep-bin", flaechenTags: oben.slice(0, nf), kantenTags: oben.slice(nf) })).handle;
    const i = await kk.anfrage("info", { handle: g });
    const handles = (await kk.anfrage("status", {})).handles;
    await wirftText(kk.anfrage("primitiv", { def: { art: "quader", ecke: [2, 0, 0], groesse: [1, 1, 1] } }), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
    await wirftText(kk.anfrage("rundung", { koerper: g, kanten: [i.kanten[0].tag], radius: 0.1 }), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
    assert.equal((await kk.anfrage("status", {})).handles, handles, "eine Absage hat ein Handle hinterlassen");
    const linie = async () => (await kk.anfrage("schreiben", { handle: (await kk.anfrage("kurve", { def: { art: "linie", a: [0, 0, 0], b: [1, 0, 0] } })).kurve, format: "brep-bin" })).kantenTags;
    for (let t = hoechster + 1; t <= 0xfffffffd; t++) assert.deepEqual(await linie(), [t], "eine Linie bekommt nicht den nächsten freien Tag");
    const vorher = (await kk.anfrage("status", {})).handles;
    await wirftText(kk.anfrage("kurve", { def: { art: "linie", a: [0, 0, 0], b: [1, 0, 0] } }), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
    assert.equal((await kk.anfrage("status", {})).handles, vorher, "die letzte Absage hat ein Handle hinterlassen");
    const nachher = await kk.anfrage("info", { handle: g });
    assert.deepEqual([nachher.flaechen.map((f) => f.tag), nachher.kanten.map((e) => e.tag)], [oben.slice(0, nf), oben.slice(nf)], "die gelesenen Tags haben sich geändert");
  } finally {
    await eigen.beenden();
  }
});

// Anfragen mit mehreren neuen Teilen am Ende des Tag-Zahlenbereichs: passt nur das erste noch, sagt die ganze Anfrage ab, und
// kein Teil bleibt liegen – auch nicht das erste, das allein noch gepasst hätte. Der eingebaute Kern prüft den Bedarf aller
// Teile, bevor er einen Tag vergibt. fwkern legt die Teile eines Imports nacheinander an und zählt bei regionen erst alle
// Stücke des Teilers; bei einer Absage verwirft er alles, was in der Anfrage entstand, und setzt den Tag-Zähler auf den Stand
// davor zurück. In beiden Kernen verbraucht eine abgesagte Anfrage also keinen Tag, beim Import wie bei Regionen. Reicht der
// Bereich genau, nehmen beide an.
await test("Ende des Tag-Zahlenbereichs bei Anfragen mit mehreren neuen Teilen (Regionen, BREP-Import zweier Zylinder): passt nur das erste noch, wird die ganze Anfrage abgewiesen – kein Handle bleibt, auch nicht das erste Teil, nichts im Rechner, kein Tag verbraucht (die nächste Linie bekommt den ersten freien); sind genau so viele Tags frei, wie beide Zylinder brauchen, nimmt der Import sie an", async () => {
  const rechteckIn = async (kk: KernV2, x: number) => (await kk.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[x, 0, 0], [x + 1, 0, 0], [x + 1, 1, 0], [x, 1, 0]] } })).kurve;
  // BREP zweier Zylinder; die Zylinder selbst sind danach wieder frei
  const zweiZylinder = async (kk: KernV2) => {
    const zylinder = async (x: number) => (await kk.anfrage("primitiv", { def: { art: "zylinder", basis: [x, 0, 0], achse: [0, 0, 1], radius: 1, hoehe: 2 } })).koerper;
    const zs = [await zylinder(0), await zylinder(5)];
    const brep = (await kk.anfrage("exportieren", { format: "brep", handles: zs })).daten;
    const z0 = await kk.anfrage("schreiben", { handle: zs[0], format: "brep-bin" });
    await kk.anfrage("freigeben", { handles: zs });
    return { brep, jeZylinder: z0.flaechenTags.length + z0.kantenTags.length };
  };
  const nichtsGeblieben = async (kk: KernV2, was: string, vorher: { handles: number; zaehler?: { handle: Handle; tag: Tag } }, lebend: Handle[]) => {
    const nachher = await kk.anfrage("status", {});
    assert.equal(nachher.handles, vorher.handles, `${was}: ein Teil ist als Handle geblieben`);
    assert.deepEqual(nachher.zaehler, vorher.zaehler, `${was}: die Absage hat die Zähler verschoben`); // fwkern: ohne Zähler
    assert.deepEqual(await kk.anfrage("aufraeumen", { lebend }), { freigegeben: 0, verbleibend: lebend.length }, `${was}: im Rechner ist etwas liegen geblieben`);
  };
  // 7 Tags frei: ein Bereich braucht im eingebauten Kern 5 (Fläche und vier Kanten), beide zusammen 10; fwkern zählt alle Stücke
  // des Teilers, mehr als 7. Nach einer Linie sind 6 frei: ein Zylinder (3 Flächen, 3 Kanten) passt noch, zwei nicht.
  {
    const eigen = await eigenerKern();
    try {
      const kk = eigen.kern;
      const kurven = [await rechteckIn(kk, 0), await rechteckIn(kk, 5)];
      const { brep, jeZylinder } = await zweiZylinder(kk);
      const lebend = [...kurven, await aufsEnde(kk, 7)];
      const erster = TAG_ENDE - 7;
      const vorRegionen = await kk.anfrage("status", {});
      await wirftText(kk.anfrage("regionen", { ebene: BETT, kurven }), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
      await nichtsGeblieben(kk, "regionen", vorRegionen, lebend);
      assert.equal(await linienTag(kk), erster, "regionen: die Absage hat Tags verbraucht");
      assert.ok(jeZylinder <= 6 && 2 * jeZylinder > 6, `ein Zylinder braucht ${jeZylinder} Tags`);
      const vorImport = await kk.anfrage("status", {});
      await wirftText(kk.anfrage("importieren", { format: "brep", daten: brep }), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
      await nichtsGeblieben(kk, "importieren", vorImport, lebend);
      assert.equal(await linienTag(kk), erster + 1, "importieren: die Absage hat Tags verbraucht");
    } finally {
      await eigen.beenden();
    }
  }
  // Genau an der Grenze: mit 11 freien Tags, einem zu wenig für beide Zylinder, abgewiesen, ohne einen zu verbrauchen; mit 12
  // angenommen – die Zylinder tragen die 12 letzten Tags (bis 2^32 − 3), danach weist eine Linie ab
  for (const frei of [11, 12]) {
    const eigen = await eigenerKern();
    try {
      const kk = eigen.kern;
      const { brep, jeZylinder } = await zweiZylinder(kk);
      assert.equal(jeZylinder, 6);
      const lebend = [await aufsEnde(kk, frei)];
      const vorher = await kk.anfrage("status", {});
      if (frei < 12) {
        await wirftText(kk.anfrage("importieren", { format: "brep", daten: brep }), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
        await nichtsGeblieben(kk, "importieren mit einem Tag zu wenig", vorher, lebend);
        assert.equal(await linienTag(kk), TAG_ENDE - frei, "importieren mit einem Tag zu wenig: die Absage hat Tags verbraucht");
        continue;
      }
      const { koerper } = await kk.anfrage("importieren", { format: "brep", daten: brep });
      assert.equal(koerper.length, 2, "der Import hat nicht beide Zylinder angelegt");
      assert.equal((await kk.anfrage("status", {})).handles, vorher.handles + 2);
      const tags: Tag[] = [];
      for (const h of koerper) {
        const i = await kk.anfrage("info", { handle: h });
        tags.push(...i.flaechen.map((f) => f.tag), ...i.kanten.map((e) => e.tag));
      }
      assert.deepEqual(tags.sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => TAG_ENDE - 12 + i), "die Zylinder tragen nicht die letzten freien Tags");
      await wirftText(kk.anfrage("kurve", { def: { art: "linie", a: [0, 0, 0], b: [1, 0, 0] } }), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
    } finally {
      await eigen.beenden();
    }
  }
  // Eine Region bei genau 10 frei zählen die Kerne verschieden: der eingebaute braucht 5 Tags und nimmt an; fwkern zählt erst
  // die Stücke des Teilers (2 Flächen, 8 Kanten – passt genau), vergibt ihnen Tags und sagt dann beim Bereich ab – die schon
  // vergebenen Tags gehen dabei zurück
  {
    const eigen = await eigenerKern();
    try {
      const kk = eigen.kern;
      const kurve = await rechteckIn(kk, 0);
      const lebend = [kurve, await aufsEnde(kk, 10)];
      const erster = TAG_ENDE - 10;
      const vorher = await kk.anfrage("status", {});
      const regionen = kk.anfrage("regionen", { ebene: BETT, kurven: [kurve] });
      if (kernArt === "nativ") {
        await wirftText(regionen, "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
        await nichtsGeblieben(kk, "eine Region", vorher, lebend);
        assert.equal(await linienTag(kk), erster, "eine Region: die Absage hat Tags verbraucht");
      } else {
        const [region] = (await regionen).regionen;
        const i = await kk.anfrage("info", { handle: region });
        assert.deepEqual([...i.flaechen.map((f) => f.tag), ...i.kanten.map((e) => e.tag)].sort((a, b) => a - b), Array.from({ length: 5 }, (_, j) => erster + j));
        assert.equal(await linienTag(kk), erster + 5);
      }
    } finally {
      await eigen.beenden();
    }
  }
});

// Anfragen mit Zwischenständen am Ende des Tag-Zahlenbereichs: gezählt wird wie in fwkern das Ergebnis (ein Tag je Fläche und
// Kante). Beim Hochziehen aus einer Kurve ist die Fläche nur Zwischenstand und bekommt keinen eigenen Tag – der fehlte sonst
// am Ende dem Körper.
await test("Ende des Tag-Zahlenbereichs beim Hochziehen aus einer Kurve: sind genau so viele Tags frei, wie der Körper braucht (6 Flächen und 12 Kanten), wird angenommen – die Kanten der Kurve bleiben, die übrigen 14 Tags sind die nächsten freien; ein größerer Körper wird vorher abgewiesen, ohne einen Tag zu verbrauchen", async () => {
  const eigen = await eigenerKern();
  try {
    const kk = eigen.kern;
    const kurve = async (punkte: Vec3[]) => (await kk.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte } })).kurve;
    const viereck = await kurve([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]);
    const fuenfeck = await kurve([[3, 0, 0], [5, 0, 0], [5, 1, 0], [4, 2, 0], [3, 1, 0]]);
    const kurvenKanten = (await kk.anfrage("info", { handle: viereck })).kanten.map((e) => e.tag);
    await aufsEnde(kk, 18);
    const vorher = (await kk.anfrage("status", {})).handles;
    // Fünfeck: 7 Flächen und 15 Kanten, mehr als frei
    await wirftText(kk.anfrage("hochziehen", { profil: fuenfeck, hoehe: 1 }), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
    assert.equal((await kk.anfrage("status", {})).handles, vorher, "die Absage hat ein Handle hinterlassen");
    const r = await kk.anfrage("hochziehen", { profil: viereck, hoehe: 1 });
    const i = await kk.anfrage("info", { handle: r.koerper });
    assert.ok(nahe(i.volumen, 1) && i.flaechen.length === 6 && i.kanten.length === 12, "kein Quader 1 × 1 × 1");
    const kanten = i.kanten.map((e) => e.tag);
    assert.ok(kurvenKanten.every((t) => kanten.includes(t)), "die Kanten der Kurve haben ihre Tags verloren");
    const neu = [...i.flaechen.map((f) => f.tag), ...kanten.filter((t) => !kurvenKanten.includes(t))].sort((a, b) => a - b);
    assert.deepEqual(neu, Array.from({ length: 14 }, (_, j) => TAG_ENDE - 18 + j), "die übrigen Tags sind nicht die nächsten freien");
    assert.equal(await linienTag(kk), TAG_ENDE - 4);
  } finally {
    await eigen.beenden();
  }
});

// lesen prüft, bevor es den Tag-Zähler setzt (wie fwkern, bei dem der Zählerstand bis zum Erfolg lokal bleibt): eine Absage am
// Ende des Tag-Zahlenbereichs lässt ihn stehen – sonst entstünde danach kein neuer Körper mehr. Gesetzt wird er hinter den
// höchsten gelesenen Tag, aber nie zurück (sonst kämen Tags doppelt vor); frische Tags einer fehlenden Art liegen dahinter.
// Reicht der Bereich genau bis zum letzten Tag 2^32 − 3, wird angenommen. Die App schickt immer beide Tag-Arten, mit nur einer
// kommt ein lesen nur über das Protokoll. Die Absage lautet in den Kernen verschieden (fwkern weist sie als Eingabe ab); beim
// Öffnen eines Projekts gelten beide als beschädigte Daten. Ein eigener Kern, denn danach ist der Bereich erschöpft.
await test("lesen am Ende des Tag-Zahlenbereichs: ohne Kanten-Tags, wenn frische nicht mehr in den Bereich passen, und mit allen Tags, wenn der höchste schon 2^32 − 2 ist, wird abgewiesen – kein Handle bleibt, der Tag-Zähler steht, wo er stand; Tags unter dem Zählerstand senken ihn nicht (frische liegen dahinter); reichen die Tags genau bis 2^32 − 3, wird angenommen, mit und ohne Kanten-Tags", async () => {
  const eigen = await eigenerKern();
  try {
    const kk = eigen.kern;
    const q = (await kk.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [1, 1, 1] } })).koerper;
    const s = await kk.anfrage("schreiben", { handle: q, format: "brep-bin" });
    const nf = s.flaechenTags.length;
    const nk = s.kantenTags.length;
    const n = nf + nk;
    const reihe = (ab: number, anzahl: number) => Array.from({ length: anzahl }, (_, i) => ab + i);
    const tagsVon = async (h: Handle) => {
      const i = await kk.anfrage("info", { handle: h });
      return [i.flaechen.map((f) => f.tag), i.kanten.map((e) => e.tag)];
    };
    const linie = () => kk.anfrage("kurve", { def: { art: "linie", a: [0, 0, 0], b: [1, 0, 0] } });
    const absage: [KernFehler["code"], RegExp] = kernArt === "nativ" ? ["ungueltige_eingabe", /^Der Tag-Zahlenbereich ist ausgeschöpft\.$/] : ["geometrie_fehlgeschlagen", AUFGEBRAUCHT];
    const t0 = await linienTag(kk);
    const vorher = await kk.anfrage("status", {});
    const faelle: [string, Anfragen["lesen"]][] = [
      // Flächen-Tags bis 2^32 − 7, keine Kanten-Tags: für frische Kanten-Tags reicht der Bereich nicht mehr
      ["ohne Kanten-Tags", { daten: s.daten, format: "brep-bin", flaechenTags: reihe(TAG_ENDE - 4 - nf, nf) }],
      // alle Tags, der höchste 2^32 − 2: der Zähler stünde danach hinter dem Bereich
      ["höchster Tag 2^32 − 2", { daten: s.daten, format: "brep-bin", flaechenTags: reihe(TAG_ENDE - n + 1, nf), kantenTags: reihe(TAG_ENDE - n + 1 + nf, nk) }],
    ];
    for (const [was, anfrage] of faelle) {
      await wirftText(kk.anfrage("lesen", anfrage), ...absage);
      const nachher = await kk.anfrage("status", {});
      assert.equal(nachher.handles, vorher.handles, `${was}: ein Handle ist geblieben`);
      assert.deepEqual(nachher.zaehler, vorher.zaehler, `${was}: die Absage hat die Zähler verschoben`); // fwkern: ohne Zähler
    }
    assert.equal(await linienTag(kk), t0 + 1, "eine Linie bekommt nicht den nächsten Tag");
    // Tags unter dem Zählerstand (die eigenen des Würfels von eben): mit allen Tags gelesen bleibt der Zähler, wo er steht …
    const alt = (await kk.anfrage("lesen", s)).handle;
    assert.deepEqual(await tagsVon(alt), [s.flaechenTags, s.kantenTags]);
    assert.equal(await linienTag(kk), t0 + 2, "lesen mit niedrigeren Tags hat den Zähler zurückgesetzt");
    // … und ohne Kanten-Tags liegen die frischen hinter ihm, nicht hinter dem höchsten gelesenen Tag
    const ohne = (await kk.anfrage("lesen", { daten: s.daten, format: "brep-bin", flaechenTags: s.flaechenTags })).handle;
    const [fo, ko] = await tagsVon(ohne);
    assert.deepEqual(fo, s.flaechenTags);
    assert.deepEqual([...ko].sort((a, b) => a - b), reihe(t0 + 3, nk), "frische Kanten-Tags liegen nicht hinter dem Zählerstand");
    const w = (await kk.anfrage("primitiv", { def: { art: "quader", ecke: [2, 0, 0], groesse: [1, 1, 1] } })).koerper;
    assert.equal(Math.min(...(await tagsVon(w)).flat()), t0 + 3 + nk, "der Würfel bekommt nicht die nächsten Tags");
    await kk.anfrage("freigeben", { handles: [q, alt, ohne, w] });
    // Genau bis zum letzten Tag 2^32 − 3: erst ohne Kanten-Tags (der höchste Flächen-Tag 2^32 − 15, die frischen Kanten-Tags
    // füllen den Bereich bis zum Ende), dann mit allen Tags, der höchste 2^32 − 3 – beides angenommen, danach weist eine Linie ab
    const bisEnde = reihe(TAG_ENDE - nk - nf, nf);
    const [f1, k1] = await tagsVon((await kk.anfrage("lesen", { daten: s.daten, format: "brep-bin", flaechenTags: bisEnde })).handle);
    assert.deepEqual(f1, bisEnde);
    assert.deepEqual([...k1].sort((a, b) => a - b), reihe(TAG_ENDE - nk, nk), "die frischen Kanten-Tags reichen nicht genau bis 2^32 − 3");
    await wirftText(linie(), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
    const alle = reihe(TAG_ENDE - n, n);
    const g = (await kk.anfrage("lesen", { daten: s.daten, format: "brep-bin", flaechenTags: alle.slice(0, nf), kantenTags: alle.slice(nf) })).handle;
    assert.deepEqual(await tagsVon(g), [alle.slice(0, nf), alle.slice(nf)]);
    await wirftText(linie(), "geometrie_fehlgeschlagen", AUFGEBRAUCHT);
  } finally {
    await eigen.beenden();
  }
});

// K6 (Wiederherstellungsvertrag): ein neuer WASM-Worker liest jedes Handle unter derselben Nummer und setzt die
// Zähler des alten fort. Den Neustart selbst prüft scripts/k6-test.ts über PortKern; hier nur die beiden Bausteine im
// Kern. fwkern kennt beide nicht (sein Host stellt aus dem Journal wieder her): lesen.handle wird ignoriert, zaehler
// abgelehnt.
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
// je BRepCheck_Analyzer ~275 KB (gemessen mit scripts/sonden/leck-*.ts) – ein Grund für fwkern.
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
    // Budget 100 KB/Zyklus: früher waren es ~780 KB (Builder, Listen, BRepCheck ohne delete). Ein Rest von
    // ~25–60 KB/Zyklus bleibt auch mit häufigem GC – Grundrauschen von replicad/OCCT-WASM (Sonden in scripts/sonden/).
    assert.ok(zuwachs < 100, `WASM-Heap wächst um ${zuwachs.toFixed(0)} MB – Leck im Adapter`);
  });

// Nur WASM: Kosten je Kegel genau messen. buffer.byteLength taugt dafür nicht – Emscripten wächst in Stufen von
// +20 % (höchstens +96 MB), Werte „je Aufruf“ daraus sind grob gerastert (3,3 / 9,8 / 12,8 KB …) und haben im
// zu falschen Schlüssen geführt. Gemessen wird die Belegung des Allokators, und zwar je Pfad in zwei frischen
// Kindprozessen (0 und N Aufrufe): in einem Prozess zweimal gemessen driftet der Wert schon ohne Aufrufe um MB,
// weil das Abzählen selbst den Heap wachsen lässt und zerstückelt. Frische Prozesse laufen dagegen identisch.
// Gemessen (10 000 Aufrufe je Pfad): Primitiv + aufräumen kostet beim Zylinder ~4,8 KB, beim Kegel
// ~10,3 KB, beim Quader ~10,8 KB; info auf einen festen Kegel ~5 KB wie beim Zylinder. Die ~5,5 KB Mehrkosten des
// Kegels bleiben in OCCT (roh: Profil ~4,2 KB + MakeRevol ~4,7 KB gegen MakeCylinder ~3,5 KB) – mit und ohne
// delete() gleich, also kein Leck im Adapter. Die Kindprozesse liefern bitgleiche Werte, die Grenzen liegen ~60 %
// darüber: ein BRepCheck je Kegel (+~20 KB), ein Boolean (~180 KB) oder festgehaltene Hüllen fallen sofort auf.
// Modus der Sonde: „gc“ räumt alle 100 Aufrufe auch den JS-Speicher auf (echter Zuwachs: was danach belegt bleibt);
// „ohneGc“ ruft gc() nie selbst – belegt zählt dann auch, was nur auf den Speicherbereiniger wartet (Hüllen von replicad
// und Embind-Objekte ohne delete(), die ihr C++-Gegenstück erst beim Finalisieren freigeben). So wächst der Heap in der
// App, wo der Bereiniger selten läuft, weil der JS-Speicher klein bleibt. „heap“: wie ohneGc, ohne vorab aufzublasen –
// liefert die Heap-Größe (status.heap), also auch das Wachstum durch Zerstückelung.
type SondenModus = "gc" | "ohneGc" | "heap";
async function speicherSonde(pfad: string, n: number, modus: SondenModus = "gc"): Promise<{ belegt: number; vorher: number; heap: number }> {
  const { getOC } = await import("replicad");
  const oc = getOC() as { wasmMemory: WebAssembly.Memory; ___libc_malloc?: (n: number) => number; ___libc_free?: (p: number) => void };
  const malloc = oc.___libc_malloc, free = oc.___libc_free, gc = (globalThis as { gc?: () => void }).gc;
  if (!malloc || !free || !gc) throw new Error("Sonde braucht --expose-gc und ___libc_malloc/___libc_free aus replicad-opencascadejs");
  if (!["gc", "ohneGc", "heap"].includes(modus)) throw new Error(`Unbekannter Sonden-Modus ${modus}`);
  const kegelDef = { art: "kegel" as const, basis: [0, 0, 0] as Vec3, achse: [0, 0, 1] as Vec3, radius1: 3, radius2: 1.5, hoehe: 2 };
  const fest = (await k.anfrage("primitiv", { def: kegelDef })).koerper;
  await k.anfrage("info", { handle: fest }); // BRepCheck einmal vorab (je Handle gemerkt)
  const profil = (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[5, 0, 0], [10, 0, 0], [10, 0, 10], [5, 0, 10]] } })).kurve;
  const achse = { punkt: [0, 0, 0] as Vec3, richtung: [0, 0, 1] as Vec3 };
  const lebend: Handle[] = [fest, profil];
  const anlegen = <T extends Handle>(h: T) => (lebend.push(h), h);
  // Körper B für die Anfragen an einen gewöhnlichen Körper: Quader 20³ vereint mit einer Kugel r 8 an seiner Ecke, minus
  // ein Zylinder r 3 durch die Mitte (ebene, zylindrische und Kugelflächen, Kreise und Schnittkurven als Kanten)
  const prim = async (def: Primitiv) => anlegen((await k.anfrage("primitiv", { def })).koerper);
  const koerperB = async () => {
    const v = anlegen((await k.anfrage("boolean", { art: "vereinen", ziel: await prim({ art: "quader", ecke: [0, 0, 0], groesse: [20, 20, 20] }), werkzeuge: [await prim({ art: "kugel", mitte: [20, 20, 20], radius: 8 })] })).koerper);
    const z = await prim({ art: "zylinder", basis: [10, 10, -5], achse: [0, 0, 1], radius: 3, hoehe: 40 });
    const b = anlegen((await k.anfrage("boolean", { art: "abziehen", ziel: v, werkzeuge: [z] })).koerper);
    // senkrechte Kante bei x = 0, y = 0 – weit weg von Kugel und Bohrung
    const kante = (await k.anfrage("info", { handle: b })).kanten.find((e) => Math.hypot(e.mitte[0], e.mitte[1], e.mitte[2] - 10) < 1e-6)?.tag;
    if (!kante) throw new Error("Sonde: Kante bei (0, 0, 10) fehlt");
    return { v, z, b, kante };
  };
  // Ein Zyklus rechnet, prüft, dass er angenommen bzw. abgelehnt wurde, und gibt das Ergebnis frei
  const angenommen = async (p: Promise<{ koerper: Handle } | { handle: Handle }>) => {
    const e = await p;
    await k.anfrage("freigeben", { handles: ["koerper" in e ? e.koerper : e.handle] });
  };
  const abgelehnt = async (p: Promise<unknown>) => {
    const e = await p.then(() => null, (x: unknown) => x);
    if (!(e instanceof KernFehler) || e.code !== "geometrie_fehlgeschlagen") throw new Error(`Sonde: abgelehnt erwartet, kam ${e instanceof Error ? e.message : "ein Ergebnis"}`);
  };
  const gelesenFragen = async (s: Anfragen["lesen"], frage: (h: Handle) => Promise<unknown>) => {
    const { handle } = await k.anfrage("lesen", s);
    await frage(handle);
    await k.anfrage("freigeben", { handles: [handle] });
  };
  const gelochtesRohr = async () => {
    const zyl = (r: number, z0: number, h: number) => prim({ art: "zylinder", basis: [0, 0, z0], achse: [0, 0, 1], radius: r, hoehe: h });
    const rohr = anlegen((await k.anfrage("boolean", { art: "abziehen", ziel: await zyl(20, 0, 24), werkzeuge: [await zyl(18, -1, 26)] })).koerper);
    const werkzeuge: Handle[] = [];
    for (let reihe = 0; reihe < 2; reihe++)
      for (let i = 0; i < 44; i++) {
        const phi = (2 * Math.PI * (i + 0.5 * reihe)) / 44;
        werkzeuge.push(await prim({ art: "zylinder", basis: [15 * Math.cos(phi), 15 * Math.sin(phi), 8 + reihe * 8], achse: [Math.cos(phi), Math.sin(phi), 0], radius: 0.8, hoehe: 10 }));
      }
    return anlegen((await k.anfrage("boolean", { art: "abziehen", ziel: rohr, werkzeuge })).koerper);
  };
  // Platte 48 × 48 × 2 mit 12 × 12 Löchern Ø 1,6: Ober- und Unterseite haben je 144 Ränder und werden zum Vernetzen in
  // Kacheln geteilt
  const gelochtePlatte = async () => {
    const werkzeuge: Handle[] = [];
    for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) werkzeuge.push(await prim({ art: "zylinder", basis: [2 + 4 * i, 2 + 4 * j, -1], achse: [0, 0, 1], radius: 0.8, hoehe: 4 }));
    return anlegen((await k.anfrage("boolean", { art: "abziehen", ziel: await prim({ art: "quader", ecke: [0, 0, 0], groesse: [48, 48, 2] }), werkzeuge })).koerper);
  };
  const DREH: Matrix4 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1];
  const pfade: Record<string, () => Promise<() => Promise<unknown>>> = {
    kegel: async () => () => k.anfrage("primitiv", { def: kegelDef }),
    spitze: async () => () => k.anfrage("primitiv", { def: { ...kegelDef, radius2: 0 } }),
    zylinder: async () => () => k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 2, hoehe: 5 } }),
    info: async () => () => k.anfrage("info", { handle: fest }),
    drehen: async () => () => k.anfrage("drehen", { profil, achse }), // voller Umlauf: Nachtrag der ebenen Ringe
    drehenTeil: async () => () => k.anfrage("drehen", { profil, achse, winkel: 90, start: 45 }), // Startwinkel: Eintrag umbauen
    // hochziehen: eine geschlossene Kurve (die Fläche entsteht je Aufruf) und eine Region mit runder Kante
    hochziehen: async () => () => angenommen(k.anfrage("hochziehen", { profil, hoehe: 5 })),
    hochziehenRegion: async () => {
      const kreis = anlegen((await k.anfrage("kurve", { def: { art: "kreis", mitte: [0, 0, 0], normale: [0, 0, 1], radius: 10 } })).kurve);
      const [region] = (await k.anfrage("regionen", { ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [kreis] })).regionen.map(anlegen);
      return () => angenommen(k.anfrage("hochziehen", { profil: region, hoehe: 5 }));
    },
    // Große Körper (Test „Speicher an großen Körpern“). An kleinen fällt nicht auf, was mit der Zahl der Teilformen
    // wächst: eine Kopie der Eingabe, die je Aufruf liegen bleibt, oder ein Ergebnis, das seine Teilformen nicht mehr mit
    // dem Operanden teilt. Stern: 60 gerade Kanten, als Kurve und als Region mit rundem Loch (eine gekrümmte Kante).
    ...Object.fromEntries((["hochziehenStern", "hochziehenSternLoch"] as const).map((name) => [name, async () => {
      const punkte: Vec3[] = Array.from({ length: 60 }, (_, i) => { const r = i % 2 ? 10 : 6, phi = (2 * Math.PI * i) / 60; return [r * Math.cos(phi), r * Math.sin(phi), 0]; });
      const stern = anlegen((await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte } })).kurve);
      if (name === "hochziehenStern") return () => angenommen(k.anfrage("hochziehen", { profil: stern, hoehe: 5 }));
      const kreis = anlegen((await k.anfrage("kurve", { def: { art: "kreis", mitte: [0, 0, 0], normale: [0, 0, 1], radius: 3 } })).kurve);
      const regionen = (await k.anfrage("regionen", { ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [stern, kreis] })).regionen.map(anlegen);
      const infos = await Promise.all(regionen.map((h) => k.anfrage("info", { handle: h })));
      const mitLoch = regionen[infos.findIndex((x) => x.kanten.length === 61)];
      return () => angenommen(k.anfrage("hochziehen", { profil: mitLoch, hoehe: 5 }));
    }])),
    // Platte 50 × 50 × 5 mit 5 × 5 Löchern Ø 3, oben offen, Wand 0,5
    schalePlatte: async () => {
      const werkzeuge: Handle[] = [];
      for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) werkzeuge.push(await prim({ art: "zylinder", basis: [5 + 10 * i, 5 + 10 * j, -1], achse: [0, 0, 1], radius: 1.5, hoehe: 7 }));
      const p = anlegen((await k.anfrage("boolean", { art: "abziehen", ziel: await prim({ art: "quader", ecke: [0, 0, 0], groesse: [50, 50, 5] }), werkzeuge })).koerper);
      const oben = (await k.anfrage("info", { handle: p })).flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!.tag;
      return () => angenommen(k.anfrage("schale", { koerper: p, offen: [oben], dicke: 0.5, richtung: "innen" }));
    },
    // Lochplatte (144 Löcher), jeweils freigegeben und lebend (jedes Ergebnis bleibt, wie ein Stand im Verlauf):
    // – „Durchbruch“: ein Klotz zwischen vier Löchern hindurch; nichts zu vereinen
    // – „Ecke“: ein Klotz an der Ecke schneidet das erste Loch an; dessen Mantel fällt am Saum in zwei Stücke, die wieder
    //   eine Fläche werden
    // – „Buendig“: ein Klotz bündig an der Seite; Deck-, Boden- und Vorderfläche werden mit seinen vereint – die Deckfläche
    //   trägt alle 144 Lochränder
    ...Object.fromEntries((["booleanPlatteDurchbruch", "booleanPlatteEcke", "booleanPlatteBuendig"] as const).flatMap((fall) => ["", "Lebend"].map((halten) => [fall + halten, async () => {
      const p = await gelochtePlatte();
      const q = await prim({ art: "quader", ...(fall === "booleanPlatteDurchbruch" ? { ecke: [3.2, 3.2, -1], groesse: [1.6, 1.6, 4] } : fall === "booleanPlatteEcke" ? { ecke: [-1, -1, -1], groesse: [3, 3, 4] } : { ecke: [-3, 0, 0], groesse: [3, 10, 2] }) });
      const rechnen = () => k.anfrage("boolean", { art: fall === "booleanPlatteBuendig" ? "vereinen" : "abziehen", ziel: p, werkzeuge: [q] });
      return halten ? async () => void anlegen((await rechnen()).koerper) : () => angenommen(rechnen());
    }]))),
    // schale: Quader 40 × 40 × 20 mit einer gerundeten Kante (r 1), oben offen – Wand 0,5 gelingt, Wand 3 scheitert
    ...Object.fromEntries((["schaleJa", "schaleNein"] as const).map((name) => [name, async () => {
      const q = await prim({ art: "quader", ecke: [0, 0, 0], groesse: [40, 40, 20] });
      const kante = (await k.anfrage("info", { handle: q })).kanten.find((e) => Math.abs(e.a[2] - e.b[2]) > 1)!.tag;
      const rund = anlegen((await k.anfrage("rundung", { koerper: q, kanten: [kante], radius: 1 })).koerper);
      const oben = (await k.anfrage("info", { handle: rund })).flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!.tag;
      const schale = (dicke: number) => k.anfrage("schale", { koerper: rund, offen: [oben], dicke, richtung: "innen" });
      return name === "schaleJa" ? () => angenommen(schale(0.5)) : () => abgelehnt(schale(3));
    }])),
    // lesende Anfragen an Körper B
    infoB: async () => { const { b } = await koerperB(); return () => k.anfrage("info", { handle: b }); },
    messenPunkt: async () => { const { b } = await koerperB(); return () => k.anfrage("messen", { a: { handle: b }, b: { punkt: [40, 40, 40] } }); },
    // ein ganzer Körper gegen einen zweiten neben ihm: dazu die Prüfung „liegt einer im anderen“ (Eckpunkte gegen Körper)
    messenKoerper: async () => { const { b } = await koerperB(); const q = await prim({ art: "quader", ecke: [35, -5, 0], groesse: [5, 5, 5] }); return () => k.anfrage("messen", { a: { handle: b }, b: { handle: q } }); },
    // wechselnde Ziele: so viel kostet eine Messung, die noch nicht gemerkt ist
    messenPunktNeu: async () => { const { b } = await koerperB(); let i = 0; return () => k.anfrage("messen", { a: { handle: b }, b: { punkt: [40 + (i++ % 997) * 1e-3, 40, 40] } }); },
    messenKoerperNeu: async () => { const { b } = await koerperB(); const q = await prim({ art: "quader", ecke: [35, -5, 0], groesse: [5, 5, 5] }); let i = 0; return () => k.anfrage("messen", { a: { handle: b }, b: { handle: q, tag: undefined, nr: i++ } as never }); },
    huelleMatrixNeu: async () => { const { b } = await koerperB(); let i = 0; return () => k.anfrage("huelle", { handle: b, matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 3 + (i++ % 997) * 1e-3, 4, 5, 1] }); },
    messenKante: async () => { const { b, kante } = await koerperB(); return () => k.anfrage("messen", { a: { handle: b, tag: kante }, b: { punkt: [-5, -5, 3] } }); },
    huelle: async () => { const { b } = await koerperB(); return () => k.anfrage("huelle", { handle: b }); },
    huelleMatrix: async () => { const { b } = await koerperB(); return () => k.anfrage("huelle", { handle: b, matrix: DREH }); },
    tessVorschau: async () => { const { b } = await koerperB(); return () => k.anfrage("tessellieren", { handle: b, qualitaet: "vorschau" }); },
    tessAnzeige: async () => { const { b } = await koerperB(); return () => k.anfrage("tessellieren", { handle: b, qualitaet: "anzeige" }); },
    schreibenBin: async () => { const { b } = await koerperB(); return () => k.anfrage("schreiben", { handle: b, format: "brep-bin" }); },
    schreibenText: async () => { const { b } = await koerperB(); return () => k.anfrage("schreiben", { handle: b, format: "brep-text" }); },
    // ändernde Anfragen: rechnen und das Ergebnis freigeben
    booleanJa: async () => { const { v, z } = await koerperB(); return () => angenommen(k.anfrage("boolean", { art: "abziehen", ziel: v, werkzeuge: [z] })); },
    booleanNein: async () => {
      // Fall 322: die Ergebnisprüfung lehnt ab (Schnittkante an der um 0,002° geneigten Seite nicht gefunden)
      const zyl = (r: number, z0: number, h: number) => prim({ art: "zylinder", basis: [0, 0, z0], achse: [0, 0, 1], radius: r, hoehe: h });
      const rohr = anlegen((await k.anfrage("boolean", { art: "abziehen", ziel: await zyl(ROHR_322.ra, 0, ROHR_322.h), werkzeuge: [await zyl(ROHR_322.ri, -1, ROHR_322.h + 2)] })).koerper);
      const kurve = anlegen((await k.anfrage("kurve", { def: { art: "polylinie", punkte: PRISMA_322.punkte, geschlossen: true } })).kurve);
      const w = anlegen((await k.anfrage("hochziehen", { profil: kurve, hoehe: PRISMA_322.hoehe, richtung: PRISMA_322.richtung })).koerper);
      return () => abgelehnt(k.anfrage("boolean", { art: "abziehen", ziel: rohr, werkzeuge: [w] }));
    },
    rundungJa: async () => { const { b, kante } = await koerperB(); return () => angenommen(k.anfrage("rundung", { koerper: b, kanten: [kante], radius: 1 })); },
    rundungNein: async () => { const { b, kante } = await koerperB(); return () => abgelehnt(k.anfrage("rundung", { koerper: b, kanten: [kante], radius: 30 })); },
    faseJa: async () => { const { b, kante } = await koerperB(); return () => angenommen(k.anfrage("fase", { koerper: b, kanten: [kante], breite: 1 })); },
    faseNein: async () => { const { b, kante } = await koerperB(); return () => abgelehnt(k.anfrage("fase", { koerper: b, kanten: [kante], breite: 30 })); },
    einbacken: async () => { const { b } = await koerperB(); return () => angenommen(k.anfrage("einbacken", { handle: b, matrix: DREH })); },
    lesenBin: async () => { const { b } = await koerperB(); const s = await k.anfrage("schreiben", { handle: b, format: "brep-bin" }); return () => angenommen(k.anfrage("lesen", s)); },
    lesenText: async () => { const { b } = await koerperB(); const s = await k.anfrage("schreiben", { handle: b, format: "brep-text" }); return () => angenommen(k.anfrage("lesen", s)); },
    // ungemerkte Wege: je Zyklus ein neu gelesener Körper B, eine lesende Anfrage darauf, freigeben – nichts davon darf
    // nach dem Freigeben am Shape hängen bleiben (lesenBin allein ist die Vergleichsgröße)
    lesenInfo: async () => { const { b } = await koerperB(); const s = await k.anfrage("schreiben", { handle: b, format: "brep-bin" }); return () => gelesenFragen(s, (h) => k.anfrage("info", { handle: h })); },
    lesenTess: async () => { const { b } = await koerperB(); const s = await k.anfrage("schreiben", { handle: b, format: "brep-bin" }); return () => gelesenFragen(s, (h) => k.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" })); },
    // am Gemerkten vorbei, wie der Wächter von --unveraendert
    infoFrisch: async () => { const { b } = await koerperB(); return () => k.anfrage("info", { handle: b, frisch: true }); },
    // Rohr mit 88 radialen Löchern: die Mantelflächen werden bei jedem tessellieren in Sektoren geteilt (geteiltVernetzen);
    // lesenSektoren rechnet Schnittebenen und Fangpunkte je Zyklus an einem neu gelesenen Körper und gibt ihn frei
    tessSektoren: async () => { const h = await gelochtesRohr(); return () => k.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" }); },
    lesenSektoren: async () => { const s = await k.anfrage("schreiben", { handle: await gelochtesRohr(), format: "brep-bin" }); return () => gelesenFragen(s, (h) => k.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" })); },
    // Platte mit 144 Löchern: Ober- und Unterseite werden bei jedem tessellieren in Kacheln geteilt (die Schnittebenen
    // sind gemerkt); lesenKacheln rechnet sie je Zyklus an einem neu gelesenen Körper und gibt ihn frei
    tessKacheln: async () => { const h = await gelochtePlatte(); return () => k.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" }); },
    lesenKacheln: async () => { const s = await k.anfrage("schreiben", { handle: await gelochtePlatte(), format: "brep-bin" }); return () => gelesenFragen(s, (h) => k.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" })); },
    // Quader 10³, je Zyklus neu gelesen, mit einem bündigen Klotz vereint (ein Quader 15 × 10 × 10: das Vereinen läuft
    // auf einer flachen Kopie, lokalVereinen), alles freigegeben. „Ort“: der Quader steht als verschobener Körper in der
    // Datei (TopLoc_Location an der Wurzel, im Ergebnis an jeder Fläche, die er unverändert mitbringt) – „ohneOrt“ an
    // derselben Stelle gebaut. Eine Location, die ohne Identity() gelöscht wird, hält ihre Ortskette für immer.
    ...Object.fromEntries((["vereinenOrt", "vereinenOhneOrt"] as const).map((name) => [name, async () => {
      const daten = await brepText((oc) => {
        if (name === "vereinenOhneOrt") return new oc.BRepPrimAPI_MakeBox(new oc.gp_Pnt(1, 2, 3), 10, 10, 10).Shape();
        const t = new oc.gp_Trsf();
        t.SetTranslation(new oc.gp_Vec(1, 2, 3));
        return new oc.BRepPrimAPI_MakeBox(10, 10, 10).Shape().Located(new oc.TopLoc_Location(t), false);
      });
      const klotz = await prim({ art: "quader", ecke: [11, 2, 3], groesse: [5, 10, 10] });
      return async () => {
        const { handle } = await k.anfrage("lesen", { daten, format: "brep-text" });
        const r = await k.anfrage("boolean", { art: "vereinen", ziel: handle, werkzeuge: [klotz] });
        await k.anfrage("freigeben", { handles: [r.koerper, handle] });
      };
    }])),
    // info an einer je Zyklus neu gelesenen Lochplatte (150 Flächen, 444 Kanten)
    lesenInfoPlatte: async () => { const s = await k.anfrage("schreiben", { handle: await gelochtePlatte(), format: "brep-bin" }); return () => gelesenFragen(s, (h) => k.anfrage("info", { handle: h })); },
  };
  const bauen = pfade[pfad];
  if (!bauen || !(n >= 0)) throw new Error(`Unbekannte Sonde ${pfad}:${n}`);
  const f = await bauen();
  const ruhe = async () => {
    await k.anfrage("aufraeumen", { lebend });
    if (modus !== "gc") return;
    for (let i = 0; i < 3; i++) {
      gc();
      await new Promise((r) => setTimeout(r, 5)); // FinalizationRegistry von replicad läuft danach
    }
  };
  // einlaufen: Caches und kleine Löcher füllen (die teuren Anfragen an Körper B brauchen dafür weniger Aufrufe)
  const einlauf = ["kegel", "spitze", "zylinder", "info", "drehen", "drehenTeil"].includes(pfad) ? 300 : ["tessSektoren", "lesenSektoren", "tessKacheln", "lesenKacheln", "lesenInfoPlatte", "schalePlatte"].includes(pfad) || pfad.startsWith("booleanPlatte") ? 5 : 50;
  for (let i = 0; i < einlauf; i++) await f();
  await ruhe();
  // Belegt = Heap minus freier Rest. Der Rest wird abgezählt, während der Heap nicht wachsen kann (grow wirft, malloc
  // liefert dann 0): Blöcke von 1 MB absteigend bis 16 Byte, so zählen auch die Lücken zwischen belegten Stücken; danach
  // ist alles wieder frei. Mit Blöcken einer Größe blieben bis zu einige MB Lücken ungezählt, der Wert schwankte zwischen
  // gleichen Läufen, und weil der Heap beim Abzählen wuchs, ließ sich in einem Prozess nur einmal zählen.
  const groesse = (oc as { _malloc_usable_size?: (p: number) => number })._malloc_usable_size;
  const zaehlen = (): number => {
    const h = oc.wasmMemory.buffer.byteLength;
    const speicher = oc.wasmMemory as WebAssembly.Memory & { grow: unknown };
    speicher.grow = () => {
      throw new RangeError("Sonde: der Heap wächst beim Abzählen nicht");
    };
    const bloecke: number[] = [];
    let frei = 0;
    try {
      for (let s = 2 ** 20; s >= 16; s /= 2)
        for (let p = malloc(s); p; p = malloc(s)) {
          bloecke.push(p);
          frei += groesse ? groesse(p) : s;
        }
    } finally {
      delete (speicher as { grow?: unknown }).grow; // wieder die Methode von WebAssembly.Memory
      for (const p of bloecke) free(p);
    }
    if (oc.wasmMemory.buffer.byteLength !== h) throw new Error("Sonde: der Heap ist beim Abzählen gewachsen");
    return h - frei;
  };
  if (modus !== "heap") free(malloc(512 * 2 ** 20)); // Heap vorab aufblasen – während der Aufrufe wächst er dann nicht
  const vorher = modus === "heap" ? 0 : zaehlen();
  for (let i = 0; i < n; i++) {
    await f();
    if (i % 100 === 99) await ruhe();
  }
  await ruhe();
  const h = oc.wasmMemory.buffer.byteLength;
  if (modus === "heap") return { belegt: 0, vorher: 0, heap: h };
  return { belegt: zaehlen(), vorher, heap: h };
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

// Nur WASM, wie „Speicher je Kegel“: gemessen (1000 Aufrufe je Pfad) kostet ein Teilumlauf (90° ab 45°) ~15 KB,
// ein voller Umlauf ~16,6 KB. Früher waren es beim vollen Umlauf ~27,9 KB – ~15 KB davon BRepExtrema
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

// Nur WASM, wie „Speicher je Kegel“, aber in einem Kindprozess je Pfad: die Sonde zählt vor und nach den Aufrufen
// (Zählen ohne Wachsen des Heaps, siehe speicherSonde – gleiche Werte wie zwei getrennte Prozesse). Ergebnis: Byte je Aufruf.
// Höchstens vier Kinder gleichzeitig (je ~600 MB Adressraum, kaum belegt).
async function speicherJeAufruf(pfade: Record<string, number>, n: number): Promise<Record<string, number>> {
  const { execFile } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const eins = (pfad: string) =>
    new Promise<number>((ok, nein) =>
      execFile(process.execPath, ["--expose-gc", fileURLToPath(import.meta.url), `--speicher-sonde=${pfad}:${n}`], { maxBuffer: 1 << 20 }, (err, aus) => {
        if (err) return nein(err);
        const r = JSON.parse(aus.trim().split("\n").pop()!) as { belegt: number; vorher: number };
        ok((r.belegt - r.vorher) / n);
      }),
    );
  const aus: Record<string, number> = {};
  const offen = Object.keys(pfade);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let p = offen.shift(); p; p = offen.shift()) aus[p] = await eins(p);
  }));
  const zuViel = Object.entries(pfade).filter(([p, grenze]) => !(aus[p] < grenze)).map(([p, grenze]) => `${p} ${aus[p].toFixed(0)} B (Grenze ${grenze} B)`);
  console.log(`    je Aufruf (Byte): ${Object.keys(pfade).map((p) => `${p} ${aus[p].toFixed(0)}`).join(", ")}`);
  assert.equal(zuViel.length, 0, `WASM-Heap wächst je Aufruf: ${zuViel.join("; ")}`);
  return aus;
}

// Lesende Anfragen an einen Körper B (Quader ∪ Kugel − Zylinder) wachsen den Heap nicht: info, huelle, Fangpunkte und
// brep-bin sind je Shape gemerkt, Messungen je Anfrage (wasmkern.ts, Eintrag.gemerkt, op_messen). Vorher (gemessen,
// 200 Aufrufe, Byte je Aufruf): info 20 825, messen zum Punkt 10 670, zu einem Körper 18 039, zu einer Kante
// 4 132, huelle 129, mit Matrix 1 057, tessellieren 14 126 (vorschau wie anzeige), schreiben brep-bin 16 368, brep-text 0 –
// jede Rechnung legt Objekte an, deren Speicher dieser WASM-Build nie zurückgibt (siehe loesen in wasmkern.ts). Danach 0,
// auch ohne gc() (Sonden-Modus ohneGc). Eine noch nicht gemerkte Messung (messen…Neu: das Ziel wechselt) kostet 1 728 Byte
// zum Punkt und 4 790 zum Körper statt 10 670 bzw. 18 039: der Abstandsrechner wird wiederverwendet; der Rest sind Ecke,
// Explorer und Punkte, deren Speicher der Build behält.
if (kernArt === "wasm" && !ueberPort)
  await test("Speicher je lesender Anfrage: info, messen, huelle, tessellieren, schreiben wachsen den WASM-Heap nicht", async () => {
    const NULL = 64; // „kein Zuwachs“: weniger als 64 Byte je Aufruf (gemessen 0)
    await speicherJeAufruf({
      infoB: NULL, messenPunkt: NULL, messenKoerper: NULL, messenKante: NULL, huelle: NULL, huelleMatrix: NULL,
      tessVorschau: NULL, tessAnzeige: NULL, schreibenBin: NULL, schreibenText: NULL,
      messenPunktNeu: 3000, messenKoerperNeu: 7000,
    }, 200);
  });

// Die ungemerkten Wege lesender Anfragen (die Messungen oben treffen nach dem Einlaufen nur noch Gemerktes). Je Zyklus
// ein neu gelesener Körper B, eine Anfrage darauf, freigeben: was danach bleibt, hängt an keinem lebenden Körper mehr.
// Gemessen (Byte je Zyklus, lesen allein 2 128): lesen → info 35 513 → 21 697, lesen → tessellieren 129 728 →
// 18 562. Vorher hielten eigene Teilform-Hüllen (alsForm in info und den Fangpunkten; replicads Finalizer ruft nur
// delete()) und der Adapter in BRepGProp_Face (Normale ebener Flächen, auch replicads normalAt) Flächen und Kanten des
// freigegebenen Körpers fest, nach tessellieren über die Kanten auch das Netz. Ohne das Lösen der Hüllen allein: info
// 29 719, tessellieren 129 728; mit BRepGProp_Face allein: info 34 298. Der Rest sind Objekte ohne Destruktor
// (gp_*, GProp_GProps, Explorer) und ~2,5 KB, die BRepCheck behält.
// info { frisch } auf einen lebenden Körper (Wächter von --unveraendert): 20 825 → 17 267 (die BRepCheck-Prüfung je
// Anfrage ist jetzt dabei, BRepGProp_Face nicht mehr; mit ihm 23 063). Eine Hülle, die nur einen noch lebenden Körper
// festhält, kostet hier nichts und ist so nicht zu sehen – das zeigen nur die Zyklen mit freigeben.
// huelle mit wechselnder Matrix (nicht gemerkt): 729, unverändert; die Transformation ohne Kopie teilt alle Geometrie
// mit dem lebenden Körper, eine liegengebliebene Form fiele hier nicht auf – wohl aber eine Kopie (copy = true: 15 839).
// Zweiter Schritt: lesen → tessellieren 18 690 → 3 712. Die Fangpunkte liefen über replicads Kantenhülle (startPoint,
// endPoint, pointAt, dazu Kreis und Achse): je Kante rund zehn Objekte ohne Destruktor. Jetzt ein Adapter je Kante und
// die Punkte über D0 in einen Puffer, mit denselben Werten.
if (kernArt === "wasm" && !ueberPort)
  await test("Speicher je ungemerkter lesender Anfrage: lesen → info bzw. tessellieren → freigeben, info frisch, huelle mit neuer Matrix", async () => {
    await speicherJeAufruf({ lesenInfo: 25000, lesenTess: 8000, infoFrisch: 20000, huelleMatrixNeu: 1500 }, 100);
  });

// Vernetzen in Sektoren (Zylindermantel mit 88 Löchern, jedes tessellieren teilt neu): gemessen (10 Aufrufe,
// Byte je Aufruf) 1 184 496 → 103 146. Die Kopie des Splitters teilt sich ungeteilte Flächen und Kanten mit dem Körper;
// vernetzt hielt jede Kante ein Polygon auf das Netz der neuen Teilstücke fest, solange der Körper lebt (ohne Clean der
// Kopie: 1 184 491). Ohne builderAblegen für den Splitter (nur Clear): 174 474.
// Danach: am lebenden Körper 40 598 → 5 696, an einem je Zyklus neu gelesenen Körper (lesenSektoren)
// 1 009 082 → 24 453. Das Vernetzen selbst lässt nichts liegen, auch an einem neu gelesenen Körper (BRepMesh und
// replicads Netzauszug, gemessen 0). Es lagen: der ganze Körper, festgehalten von der Argumentliste des Splitters (Append
// gibt im WASM-Build eine Kopie des Elements zurück, siehe arrayZuListe), ein neuer Explorer je Fläche beim Zählen der
// Ränder (639 Byte), die Fangpunkte und der Anfangspunkt jeder geteilten Kante über replicads Kantenhülle (Punkte,
// Vektoren und Kopien der Kante ohne Destruktor; ihre Kurvenadapter gibt erst der Finalizer frei). Je Behebung allein
// zurückgenommen: Argumentliste 814 808, Explorer 86 712, Fangpunkte 180 677, Kantenanfang 151 226 (am lebenden Körper
// 40 598).
if (kernArt === "wasm" && !ueberPort)
  await test("Speicher je Vernetzen in Sektoren: tessellieren eines gelochten Zylindermantels wächst den WASM-Heap kaum", async () => {
    await speicherJeAufruf({ tessSektoren: 15000, lesenSektoren: 50000 }, 10);
  });
// Vernetzen in Kacheln (Platte mit 144 Löchern, 10 Aufrufe, Byte je Aufruf), vorher → nachher: am lebenden Körper
// 61 266 → 4 432, an einem je Zyklus neu gelesenen Körper (lesenKacheln) 659 837 → 80 253, aus denselben Gründen wie
// beim Mantel. Je Behebung allein zurückgenommen: Argumentliste 364 298, Explorer 181 834, Fangpunkte 312 510,
// Kantenanfang am lebenden Körper 61 275. Vom Rest sind 16 650 das Lesen selbst und rund 43 000 die Mittelpunkte der
// 288 Kreiskanten (Kreis und Punkt aus dem Adapter wie in info, je rund 150 Byte ohne Destruktor).
if (kernArt === "wasm" && !ueberPort)
  await test("Speicher je Vernetzen in Kacheln: tessellieren einer Lochplatte wächst den WASM-Heap kaum", async () => {
    await speicherJeAufruf({ tessKacheln: 15000, lesenKacheln: 120000 }, 10);
  });

// Ändernde Anfragen, je Zyklus rechnen und das Ergebnis freigeben. Ein TopoDS_Shape, eine Liste oder ein Explorer hält
// ohne Nullify bzw. Clear/Init seine Shapes für immer (loesen in wasmkern.ts) – vorher blieb so jedes gelesene Shape
// ganz liegen (gemessen, 100 Zyklen, Byte je Zyklus): lesen 12 379 (brep-bin) bzw. 16 633 (brep-text), danach
// 2 128 (Speicher der Teilform-Hüllen und Explorer). boolean angenommen 8 544 → 5 856, abgelehnt 28 784 → 24 873
// (zusätzlich ein zweiter Lauf des Builders auf zwei Punkten, builderAblegen). Von außen nicht freizugeben ist, was Builder
// ohne Destruktor halten: rundung und fase angenommen 60 189 → 59 076 bzw. 59 668 → 58 820, abgelehnt 41 423 → 39 409
// bzw. 41 590 → 39 281 (BRepFilletAPI_MakeFillet allein ~36 KB, dazu die Kopie des Körpers, die er hält), einbacken
// 18 304 unverändert (BRepBuilderAPI_Transform hält die Kopie in seiner Karte). Die Grenzen dort sind Wächter gegen
// weiteres Wachstum, keine Gegenprobe.
// boolean, hochziehen und schale verändern ihre Eingaben nicht mehr (wasmkern.ts: boolesch, op_hochziehen, op_schale).
// Byte je Aufruf, Stand 4e3eea9 → jetzt, mit dieser Sonde gemessen:
// - boolean angenommen 4 546 → 2 658: nichts zu vereinen, also auf den Operanden selbst und ohne SimplifyResult; je
//   Teilform der Eingaben eine Abfrage der Historie weniger. Abgelehnt (Fall 322) 23 562 → 26 453: dort wird der am
//   Saum geteilte Rohrmantel wieder eine Fläche – das Vereinen läuft auf einer vollen Kopie des Ergebnisses, deren
//   Hüllen bleiben liegen (16 Byte je Teilform und Vorkommen), und die Karten des Ergebnisses entstehen zweimal.
// - hochziehen einer Rechteck-Kurve 5 462 → 5 382 (gerade Kanten: nichts kopiert), einer Kreis-Region 4 088 → 4 362
//   (die gekrümmte Kante, ihr Draht und die Fläche sind neu; MakePrism hält sie mit dem Körper fest).
// - schale angenommen 61 073 → 45 283, abgelehnt 51 984 → 17 592: gerechnet wird auf einer Kopie, dafür wird der
//   Rechner danach geleert (schaleAblegen) und hält weder Kopie noch Zwischenstände.
if (kernArt === "wasm" && !ueberPort)
  await test("Speicher je ändernder Anfrage: rechnen und freigeben – lesen und boolean ohne liegengebliebene Shapes", async () => {
    await speicherJeAufruf({
      lesenBin: 3000, lesenText: 3000, booleanJa: 2900, booleanNein: 28000,
      rundungJa: 75000, rundungNein: 50000, faseJa: 75000, faseNein: 50000, einbacken: 22000,
      hochziehen: 5800, hochziehenRegion: 4700, schaleJa: 48500, schaleNein: 19000,
    }, 100);
  });

// Locations im Vereinen (FlachKopie, inhaltGleich): TopLoc_Location erbt nicht von Standard_Transient, delete() ruft
// also keinen Destruktor (siehe loesen in wasmkern.ts) – eine gelöschte Location hielte ihre Ortskette samt Datum
// (gp_Trsf) für immer, auch nachdem der Körper freigegeben ist. Gemessen mit dieser Sonde (100 Zyklen, Byte je Zyklus):
// ein verschobener Quader kostete 2 303 mehr als derselbe am Ort gebaut.
if (kernArt === "wasm" && !ueberPort)
  await test("Speicher je Vereinen eines verschobenen Körpers: Locations halten nach dem Freigeben nichts fest", async () => {
    const aus = await speicherJeAufruf({ vereinenOrt: 20000, vereinenOhneOrt: 20000 }, 100);
    const mehr = aus.vereinenOrt - aus.vereinenOhneOrt;
    assert.ok(mehr < 600, `verschoben ${mehr.toFixed(0)} Byte je Zyklus mehr als am Ort gebaut (Grenze 600)`);
  });

// Dieselben Wege an großen Körpern, je Aufruf und je lebendem Ergebnis (jedes Ergebnis bleibt, wie ein Stand im
// Verlauf – der hält bis zu 200). An den kleinen Körpern oben fällt nicht auf, was mit der Zahl der Teilformen wächst.
// Byte je Aufruf, Stand 4e3eea9 → jetzt (20 Aufrufe):
// - Lochplatte (150 Flächen, 444 Kanten) minus Klotz zwischen den Löchern, nichts zu vereinen: freigegeben
//   71 518 → 70 528, lebend 95 677 → 94 660. Das Ergebnis teilt jede unberührte Teilform mit der Platte. (Auf einer
//   Kopie aller Operanden gerechnet waren es 138 154 und 360 084 an der Ecke – jedes Ergebnis mit eigener Topologie.)
// - Klotz an der Ecke, ein angeschnittener Lochmantel wird am Saum wieder eine Fläche: 71 345 → 173 022, lebend
//   97 342 → 199 006. Vereint wird auf einer vollen Kopie des Ergebnisses (das Vereinen baut auch an Teilformen, die
//   keine vereinte Fläche berühren – an Ecken, an der Polkante einer Kugel; auf dem Ergebnis selbst veränderte es so
//   die Eingaben, Test „Vereinen an einer Kugel mit Polkante …“); danach wird, was es nicht angefasst hat, wieder die
//   Teilform der Platte. Liegen bleiben die Hüllen der Kopie und des Rückbaus und die zweite Karte des Ergebnisses.
//   (Alles auf einer Kopie der Operanden gerechnet: 153 246 und 375 176.)
// - Klotz bündig an der Seite, Deck- und Bodenfläche mit allen 288 Lochrändern werden vereint: 72 170 → 185 463,
//   lebend 95 507 → 208 791. Die vereinte Deckfläche behält die Ebene der Platte, die Lochränder ihre Kurven darauf –
//   sie und die Lochmäntel werden wieder die der Platte (auf einer Kopie der Operanden: 153 056 und 375 699).
// - hochziehen eines Sterns mit 60 geraden Kanten 62 654 → 61 675, mit rundem Loch 68 026 → 67 702; schale einer Platte
//   mit 25 Löchern 262 564 → rund 192 300 bis 193 900.
// Wo „rund“ steht, schwankt der Wert zwischen Läufen um bis zu 1,7 KB. Die Grenzen liegen 2,5 bis 5 % über den
// Messwerten: eine Kopie, die liegen bleibt, oder ein Ergebnis, das nicht mehr teilt, kostet an diesen Körpern ein
// Vielfaches davon.
if (kernArt === "wasm" && !ueberPort)
  await test("Speicher an großen Körpern: Boolean an der Lochplatte (144 Löcher) freigegeben und lebend, ohne und mit Vereinen; hochziehen eines Sterns mit 60 Kanten; schale einer Platte mit 25 Löchern", async () => {
    await speicherJeAufruf({
      booleanPlatteDurchbruch: 73500, booleanPlatteDurchbruchLebend: 98500, booleanPlatteEcke: 180000, booleanPlatteEckeLebend: 207000,
      booleanPlatteBuendig: 193000, booleanPlatteBuendigLebend: 217000,
      hochziehenStern: 64000, hochziehenSternLoch: 70500, schalePlatte: 200000,
    }, 20);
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
  // Regression: die Schleife lieferte in WASM einen ungültigen Körper, nativ geometrie_fehlgeschlagen, bei 360°
  // beide einen „gültigen“ Körper mit Volumen 0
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
  // An diesem Dreieck endet eine Kante bei x = 8,399999999999999, die nächste beginnt bei 8,4 – der
  // Vorzeichentest sah dort einen Schnitt. 90° nach Pappus: Fläche 36,85, x̄ = 9,9 → V = 2π·36,85·9,9 / 4.
  const dreieck = await polylinie([[7.9, 0, 7.6], [13.4, 0, 5.4], [8.4, 0, 20.8]]);
  assert.ok(nahe(await volumen((await drehen(dreieck, { winkel: 90 })).koerper), (Math.PI * 36.85 * 9.9) / 2));
});

await test("Drehen: B-Spline mit 20 001 Knoten (~180 000 Stützstellen) – kein Stapelüberlauf, Volumen nach Pappus", async () => {
  // Math.min(...stützstellen) warf ab ~1,3·10⁵ Werten RangeError → geometrie_fehlgeschlagen.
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
  // Regression: mit der alten Grenze 1e-6 scheiterten −1e-6…−1e-7 in beiden Kernen mit geometrie_fehlgeschlagen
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
  // Regression: Ellipsen und Splines wurden nur an 64 Stützstellen abgetastet; ein Schnitt dazwischen gab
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
  // Regression: der Nachtrag der ebenen Ringe eines vollen Umlaufs ordnet über Ebene + radialen Bereich zu
  // (statt BRepExtrema, ~15 KB WASM-Heap). Die Kerbe hat zwei Ringe bei z = 0 – nur der Radius unterscheidet sie.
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

// ── Fast achsparallele Werkzeuge ─────────────────────────────────
// Volumenbilanz Fall 322 (scripts/volumenbilanz-test.ts): Rohr (außen R 68,75, Wand 2,33, Höhe 25,08) und ein Prisma
// radial durch die Wand; die 0,72 mm kurze Seite seines Profils ist um 0,002° aus der Senkrechten geneigt (Versatz
// 2,5e-5 mm) – wie die Voronoi-Löcher des Deko-Lampenschirms (plugins/deko, senkrechtStellen). Beide Kerne fanden die
// Schnittkurve dieser fast achsparallelen Seitenfläche mit den Zylindern nicht: abziehen ließ das Rohr unverändert,
// schneiden war leer, vereinen verlor sogar das Rohr. Vertrag: das Volumen stimmt, sonst ein Fehler – nie still falsch.
// Sollwerte unabhängig vom Kern über den Rand des Profils (scripts/rohrschnitt.ts); dieselbe Rechnung mit genau
// senkrechter Seite ist die Gegenprobe der Formel.
// ROHR_322 und PRISMA_322 stehen oben bei der Speicher-Sonde (sie braucht sie, bevor die Suite läuft)
await test("Prisma 0,002° durch die Rohrwand (Volumenbilanz Fall 322): abziehen, schneiden, vereinen – Volumen stimmt, sonst Fehler, nie still falsch", async () => {
  const zylinder = async (r: number, z0: number, h: number) => (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, z0], achse: [0, 0, 1], radius: r, hoehe: h } })).koerper;
  const rohr = (await k.anfrage("boolean", { art: "abziehen", ziel: await zylinder(ROHR_322.ra, 0, ROHR_322.h), werkzeuge: [await zylinder(ROHR_322.ri, -1, ROHR_322.h + 2)] })).koerper;
  const vRohr = Math.PI * (ROHR_322.ra ** 2 - ROHR_322.ri ** 2) * ROHR_322.h, vr = await volumen(rohr);
  assert.ok(Number.isFinite(vr) && nahe(vr, vRohr), `Rohr ${vr}`);
  const prisma = async (punkte: Vec3[]) => {
    const kurve = (await k.anfrage("kurve", { def: { art: "polylinie", punkte, geschlossen: true } })).kurve;
    return (await k.anfrage("hochziehen", { profil: kurve, hoehe: PRISMA_322.hoehe, richtung: PRISMA_322.richtung })).koerper;
  };
  // Nicht endliche Soll- oder Messwerte bestünden jeden Vergleich, den eine Ablehnung überspringt – sie sind ein Fehler.
  // `stoeren` (nur die Selbstprobe unten) verfälscht die Sollwerte
  const endlich = (was: string, wert: number) => assert.ok(Number.isFinite(wert), `${was} ${wert} ist nicht endlich`);
  type Soll = ReturnType<typeof rohrPrismaSchnitt>;
  const faelle = async (punkte: Vec3[], geneigt: boolean, stoeren?: (r: Soll) => Soll) => {
    let r = rohrPrismaSchnitt(punkte, PRISMA_322.richtung, PRISMA_322.hoehe, ROHR_322.ra, ROHR_322.ri);
    if (stoeren) r = stoeren(r);
    const vPrisma = r.prisma;
    endlich("Sollwert Prisma", vPrisma);
    endlich("Sollwert Schnitt", r.schnitt);
    const w = await prisma(punkte);
    const vw = await volumen(w);
    endlich("Volumen Prisma", vw);
    assert.ok(nahe(vw, vPrisma), "Prisma");
    const aus: string[] = [], falsch: string[] = [];
    for (const [art, soll] of [["abziehen", vRohr - r.schnitt], ["schneiden", r.schnitt], ["vereinen", vRohr + vPrisma - r.schnitt]] as const) {
      const e = await k.anfrage("boolean", { art, ziel: rohr, werkzeuge: [w] }).catch((x: unknown) => x as KernFehler);
      if (e instanceof Error) {
        assert.ok(geneigt, `${art}: ${e.message}`);
        assert.equal(e.code, "geometrie_fehlgeschlagen", `${art}: ${e.code} – ${e.message}`);
        assert.match(e.message, /Werkzeug 1 von 1|Körper/, `${art}: der Fehler nennt nicht, was fehlt – ${e.message}`);
        aus.push(`${art} abgelehnt („${e.message}“)`);
        continue;
      }
      const v = await volumen(e.koerper);
      endlich(`${art}: Volumen`, v);
      aus.push(`${art} ${v.toFixed(3)}`);
      if (nahe(v, soll)) continue;
      falsch.push(`${art}: Volumen ${v.toFixed(6)} statt ${soll.toFixed(6)}`);
    }
    assert.equal(falsch.length, 0, `still falsch – ${falsch.join("; ")} (Rohr ${vRohr.toFixed(6)}, Prisma ${vPrisma.toFixed(6)})`);
    return aus.join(", ");
  };
  // Gegenprobe der Formel: die kurze Seite genau senkrecht – beide Kerne rechnen das richtig, ohne Ausnahme
  const senkrecht = PRISMA_322.punkte.map((p) => [...p] as Vec3);
  senkrecht[2] = [senkrecht[1][0], senkrecht[1][1], senkrecht[2][2]];
  const s = await faelle(senkrecht, false);
  const g = await faelle(PRISMA_322.punkte, true);
  console.log(`    senkrecht: ${s}\n    0,002° geneigt: ${g}`);
  // Selbstprobe: ein nicht endlicher Sollwert fällt auf, auch wenn alle drei Booleans des geneigten Falls ablehnen
  await assert.rejects(faelle(PRISMA_322.punkte, true, (r) => ({ ...r, schnitt: Number.NaN })), /Sollwert Schnitt NaN ist nicht endlich/);
});

// ── Ergebnisprüfung an künstlich falschen Ergebnissen (nur WASM im selben Prozess) ─────────────────────
// Über den Test-Einstieg ergebnisPruefen (wasmkern.ts) bekommt die Prüfung ein Ergebnis samt Historie, wie es OpenCascade
// bei einer verlorenen Schnittkante liefern könnte, und muss es ablehnen; richtige Ergebnisse nimmt sie an. Messfehler und
// Ausnahmen in der Prüfung werden eingeschleust (abstandZu ersetzt, nur WASM). Nativ prüft derselbe Test über den
// Test-Einstieg pruefen_boolean (native/src/fwkern/geometry.cpp, nicht im Protokoll) die C++-Prüfung (spur.cpp).
if (!ueberPort) {
  type Art3 = "vereinen" | "abziehen" | "schneiden";
  type Pruefbar = { ergebnisPruefen(art: Art3, ziel: Handle, werkzeuge: Handle[], ergebnis: Handle, historie: TagHistorie): KernFehler | null | Promise<KernFehler | null>; abstandZu?: unknown };
  const pk: Pruefbar =
    kernArt === "wasm"
      ? (k as unknown as Pruefbar)
      : {
          async ergebnisPruefen(art, ziel, werkzeuge, ergebnis, historie) {
            const r = (await k.anfrage("pruefen_boolean" as never, { art, ziel, werkzeuge, ergebnis, historie } as never)) as unknown as { befund: { code: KernFehler["code"]; text: string; details?: Record<string, unknown> } | null };
            return r.befund ? new KernFehler(r.befund) : null;
          },
        };
  const flaechenTags = async (h: Handle) => (await k.anfrage("info", { handle: h })).flaechen.map((f) => f.tag);
  // Historie, in der `bleibt` unverändert im Ergebnis steht und `weg` spurlos verschwindet
  const nurDas = async (bleibt: Handle[], weg: Handle[]): Promise<TagHistorie> => ({
    abbildung: [...(await Promise.all(bleibt.map(flaechenTags))).flat().map((t): [Tag, Tag[]] => [t, [t]]), ...(await Promise.all(weg.map(flaechenTags))).flat().map((t): [Tag, Tag[]] => [t, []])],
    erzeugtAus: [],
  });
  const prismaZ = async (x0: number, y0: number, x1: number, y1: number, z0: number, h: number) => (await k.anfrage("hochziehen", { profil: await rechteck(x0, y0, x1, y1, z0), hoehe: h, richtung: [0, 0, 1] })).koerper;
  const abgelehnt = (f: KernFehler | null, wie: RegExp, was: string) => {
    assert.ok(f, `${was}: still angenommen`);
    assert.equal(f.code, "geometrie_fehlgeschlagen", `${was}: ${f.code}`);
    assert.match(f.message, wie, `${was}: ${f.message}`);
  };

  await test("Ergebnisprüfung je Körper: Werkzeug aus zwei Durchbrüchen, im Ergebnis nur einer → abgelehnt (abziehen, schneiden); richtig gerechnet → angenommen", async () => {
    const ziel = await quader([0, 0, 0], [30, 20, 10]);
    const p1 = await prismaZ(5, 5, 8, 8, -1, 12), p2 = await prismaZ(20, 5, 23, 8, -1, 12);
    const w = (await k.anfrage("boolean", { art: "vereinen", ziel: p1, werkzeuge: [p2] })).koerper;
    assert.equal((await k.anfrage("info", { handle: w })).koerper, 2, "Werkzeug aus zwei Körpern");
    // Voraussetzung: das Werkzeug trägt die Flächen-Tags beider Prismen (vereinen getrennter Körper ändert keine Fläche)
    const tw = new Set(await flaechenTags(w));
    for (const t of [...(await flaechenTags(p1)), ...(await flaechenTags(p2))]) assert.ok(tw.has(t), `Tag ${t} eines Prismas fehlt im Werkzeug`);
    const richtig = await k.anfrage("boolean", { art: "abziehen", ziel, werkzeuge: [w] });
    assert.ok(nahe(await volumen(richtig.koerper), 6000 - 2 * 3 * 3 * 10), "richtig: beide Durchbrüche");
    assert.equal(await pk.ergebnisPruefen("abziehen", ziel, [w], richtig.koerper, richtig.historie), null, "richtiges Ergebnis abgelehnt");
    // künstlich falsch: Ergebnis und Historie von ziel − p1 bzw. ziel ∩ p1, geprüft als Boolean mit dem ganzen Werkzeug
    const halb = await k.anfrage("boolean", { art: "abziehen", ziel, werkzeuge: [p1] });
    abgelehnt(await pk.ergebnisPruefen("abziehen", ziel, [w], halb.koerper, halb.historie), /Werkzeug 1 von 1 \(Teil [12] von 2\) hat nichts abgezogen/, "abziehen: nur ein Durchbruch");
    const schnitt = await k.anfrage("boolean", { art: "schneiden", ziel, werkzeuge: [w] });
    assert.ok(nahe(await volumen(schnitt.koerper), 2 * 3 * 3 * 10), "richtig: beide Stücke");
    assert.equal(await pk.ergebnisPruefen("schneiden", ziel, [w], schnitt.koerper, schnitt.historie), null, "richtiger Schnitt abgelehnt");
    const halbSchnitt = await k.anfrage("boolean", { art: "schneiden", ziel, werkzeuge: [p1] });
    abgelehnt(await pk.ergebnisPruefen("schneiden", ziel, [w], halbSchnitt.koerper, halbSchnitt.historie), /Werkzeug 1 von 1 \(Teil [12] von 2\) fehlt im Schnitt/, "schneiden: nur ein Stück");
  });

  await test("Ergebnisprüfung je Körper: Ziel aus zwei Quadern, ein Steg durch beide – ein Teil unverändert (abziehen) bzw. verloren (vereinen) → abgelehnt; richtig gerechnet → angenommen", async () => {
    const a1 = await quader([0, 0, 0], [10, 10, 10]), a2 = await quader([20, 0, 0], [10, 10, 10]);
    const ziel = (await k.anfrage("boolean", { art: "vereinen", ziel: a1, werkzeuge: [a2] })).koerper;
    assert.equal((await k.anfrage("info", { handle: ziel })).koerper, 2, "Ziel aus zwei Körpern");
    const tz = new Set(await flaechenTags(ziel));
    for (const t of [...(await flaechenTags(a1)), ...(await flaechenTags(a2))]) assert.ok(tz.has(t), `Tag ${t} eines Quaders fehlt im Ziel`);
    const steg = await prismaZ(4, 4, 26, 6, -1, 12); // x 4 … 26: je 6 mm in beide Quader, dazwischen frei
    const richtig = await k.anfrage("boolean", { art: "abziehen", ziel, werkzeuge: [steg] });
    assert.ok(nahe(await volumen(richtig.koerper), 2000 - 2 * 6 * 2 * 10), "richtig: beide Quader genutet");
    assert.equal(await pk.ergebnisPruefen("abziehen", ziel, [steg], richtig.koerper, richtig.historie), null, "richtiges Ergebnis abgelehnt");
    // künstlich falsch: nur a1 genutet, a2 steht unverändert daneben (Historie: a1 und Steg wie in a1 − Steg, a2 bleibt)
    const r1 = await k.anfrage("boolean", { art: "abziehen", ziel: a1, werkzeuge: [steg] });
    const halb = (await k.anfrage("boolean", { art: "vereinen", ziel: r1.koerper, werkzeuge: [a2] })).koerper;
    const halbHistorie: TagHistorie = { abbildung: [...r1.historie.abbildung, ...(await nurDas([a2], [])).abbildung], erzeugtAus: [] };
    abgelehnt(await pk.ergebnisPruefen("abziehen", ziel, [steg], halb, halbHistorie), /Der Körper \(Teil [12] von 2\) ist nicht richtig abgezogen/, "abziehen: ein Quader unverändert");
    const ganz = await k.anfrage("boolean", { art: "vereinen", ziel, werkzeuge: [steg] });
    assert.ok(nahe(await volumen(ganz.koerper), 2000 + 22 * 2 * 12 - 2 * 6 * 2 * 10), "richtig: Quader und Steg vereinigt");
    assert.equal(await pk.ergebnisPruefen("vereinen", ziel, [steg], ganz.koerper, ganz.historie), null, "richtig Vereinigtes abgelehnt");
    // künstlich falsch: a2 fehlt im vereinigten Körper (Historie von a1 ∪ Steg, a2 ohne Bild)
    const ohne = await k.anfrage("boolean", { art: "vereinen", ziel: a1, werkzeuge: [steg] });
    const ohneHistorie: TagHistorie = { abbildung: [...ohne.historie.abbildung, ...(await nurDas([], [a2])).abbildung], erzeugtAus: [] };
    abgelehnt(await pk.ergebnisPruefen("vereinen", ziel, [steg], ohne.koerper, ohneHistorie), /Der Körper \(Teil [12] von 2\) ist beim Vereinen verloren gegangen/, "vereinen: ein Quader verloren");
  });

  await test("Ergebnisprüfung tastet das Flächeninnere ab: zwei Kugeln r 1,5, Mitten (0,0,0) und (0,2,0) – Ziel unverändert als Ergebnis → abgelehnt; richtig gerechnet stimmt das Volumen", async () => {
    const kugel = async (mitte: Vec3) => (await k.anfrage("primitiv", { def: { art: "kugel", mitte, radius: 1.5 } })).koerper;
    const a = await kugel([0, 0, 0]), b = await kugel([0, 2, 0]);
    // Linse zweier Kugeln (r, Abstand d): π (4r + d)(2r − d)² / 12; die Nähte beider Kugeln liegen ganz außerhalb der
    // anderen, ihre Flächenschwerpunkte sind die Mitten – nur Punkte im Flächeninnern treffen die Überlappung
    const linse = (Math.PI * (4 * 1.5 + 2) * (2 * 1.5 - 2) ** 2) / 12, vk = (4 / 3) * Math.PI * 1.5 ** 3;
    for (const [art, soll] of [["abziehen", vk - linse], ["schneiden", linse], ["vereinen", 2 * vk - linse]] as const) {
      const v = await volumen((await k.anfrage("boolean", { art, ziel: a, werkzeuge: [b] })).koerper);
      assert.ok(nahe(v, soll, 1e-4), `${art}: ${v} statt ${soll}`);
      abgelehnt(await pk.ergebnisPruefen(art, a, [b], a, await nurDas([a], [b])), /Formwerk hat die Schnittkante nicht/, `${art}: Ziel unverändert`);
    }
  });

  await test("Ergebnisprüfung bei getrennten Körpern: vereinen ohne einen der beiden → abgelehnt; abziehen ohne Wirkung und leerer Schnitt → angenommen; abziehen ohne Ziel → abgelehnt", async () => {
    const a = await quader([0, 0, 0], [10, 10, 10]), b = await quader([30, 0, 0], [5, 5, 5]);
    const ver = await k.anfrage("boolean", { art: "vereinen", ziel: a, werkzeuge: [b] });
    assert.equal((await k.anfrage("info", { handle: ver.koerper })).koerper, 2, "vereinen getrennter Körper: zwei Körper");
    abgelehnt(await pk.ergebnisPruefen("vereinen", a, [b], a, await nurDas([a], [b])), /Werkzeug 1 von 1 fehlt im vereinigten Körper/, "vereinen ohne das Werkzeug");
    abgelehnt(await pk.ergebnisPruefen("vereinen", a, [b], b, await nurDas([b], [a])), /Der Körper ist beim Vereinen verloren gegangen/, "vereinen ohne das Ziel");
    const ab = await k.anfrage("boolean", { art: "abziehen", ziel: a, werkzeuge: [b] });
    assert.ok(nahe(await volumen(ab.koerper), 1000), "abziehen eines getrennten Werkzeugs");
    assert.equal(await pk.ergebnisPruefen("abziehen", a, [b], a, await nurDas([a], [b])), null, "abziehen eines getrennten Werkzeugs abgelehnt");
    const leer = await k.anfrage("boolean", { art: "schneiden", ziel: a, werkzeuge: [b] });
    assert.equal(await volumen(leer.koerper), 0, "Schnitt getrennter Körper ist leer");
    assert.equal(await pk.ergebnisPruefen("schneiden", a, [b], leer.koerper, await nurDas([], [a, b])), null, "leerer Schnitt abgelehnt");
    abgelehnt(await pk.ergebnisPruefen("abziehen", a, [b], leer.koerper, await nurDas([], [a, b])), /Der Körper ist beim Abziehen verloren gegangen/, "abziehen ohne Ziel");
  });


  await test("Ergebnisprüfung bei deckungsgleichen Operanden (Mengenprobe): Z = W gleiche Quader – vereinen und schneiden mit leerem Ergebnis, abziehen mit Ergebnis = Z → abgelehnt; richtig gerechnet → angenommen", async () => {
    // jeder Randpunkt des einen ist Rand des anderen – nur Proben knapp innerhalb entscheiden
    const a = await quader([0, 0, 0], [10, 10, 10]), b = await quader([0, 0, 0], [10, 10, 10]);
    for (const [art, soll] of [["vereinen", 1000], ["schneiden", 1000], ["abziehen", 0]] as const) {
      const r = await k.anfrage("boolean", { art, ziel: a, werkzeuge: [b] });
      assert.ok(nahe(await volumen(r.koerper), soll), `${art}: Volumen`);
      assert.equal(await pk.ergebnisPruefen(art, a, [b], r.koerper, r.historie), null, `${art}: richtiges Ergebnis abgelehnt`);
    }
    // künstlich falsch: ein leerer Körper (Schnitt zweier getrennter Quader) bzw. das Ziel selbst als Ergebnis
    const leer = (await k.anfrage("boolean", { art: "schneiden", ziel: await quader([30, 0, 0], [1, 1, 1]), werkzeuge: [await quader([40, 0, 0], [1, 1, 1])] })).koerper;
    abgelehnt(await pk.ergebnisPruefen("vereinen", a, [b], leer, await nurDas([], [a, b])), /Der Körper ist beim Vereinen verloren gegangen/, "vereinen: leer");
    abgelehnt(await pk.ergebnisPruefen("schneiden", a, [b], leer, await nurDas([], [a, b])), /Der Körper fehlt im Schnitt, obwohl sich beide überlappen/, "schneiden: leer");
    abgelehnt(await pk.ergebnisPruefen("abziehen", a, [b], a, await nurDas([a], [b])), /Der Körper ist nicht richtig abgezogen/, "abziehen: Ergebnis = Ziel");
  });

  await test("Ergebnisprüfung je Randhülle: hohler Quader (außen ±3, Innenraum ±2) als Ziel, voller Quader ±2,5 als Werkzeug – vereinen mit unverändertem Ziel → abgelehnt; richtig gerechnet → angenommen", async () => {
    const hohl = (await k.anfrage("boolean", { art: "abziehen", ziel: await quader([-3, -3, -3], [6, 6, 6]), werkzeuge: [await quader([-2, -2, -2], [4, 4, 4])] })).koerper;
    const ih = await k.anfrage("info", { handle: hohl });
    assert.ok(nahe(ih.volumen, 216 - 64) && ih.koerper === 1, "hohler Quader: ein Körper mit Innenraum");
    // Voraussetzung: die erste Kante liegt auf der Außenhülle – ein einziger Punkt für den ganzen Rand verfehlte die innere
    assert.ok(Math.max(...ih.kanten[0].mitte.map(Math.abs)) > 2.9, "erste Kante nicht auf der Außenhülle");
    const voll = await quader([-2.5, -2.5, -2.5], [5, 5, 5]); // Rand 0,5 vom Rand des Ziels: getrennt
    for (const [art, soll] of [["vereinen", 216], ["schneiden", 125 - 64], ["abziehen", 216 - 125]] as const) {
      const r = await k.anfrage("boolean", { art, ziel: hohl, werkzeuge: [voll] });
      assert.ok(nahe(await volumen(r.koerper), soll), `${art}: Volumen`);
      assert.equal(await pk.ergebnisPruefen(art, hohl, [voll], r.koerper, r.historie), null, `${art}: richtiges Ergebnis abgelehnt`);
    }
    // künstlich falsch: das Ziel unverändert, das Werkzeug ohne Spur – die Innenhülle liegt im Werkzeug, darf also nicht
    // Rand bleiben; das Werkzeug liegt ganz im Material des Ziels
    abgelehnt(await pk.ergebnisPruefen("vereinen", hohl, [voll], hohl, await nurDas([hohl], [voll])), /Der Körper ist nicht richtig vereinigt/, "vereinen: Ziel unverändert");
  });

  // Werkzeug ganz im Ziel: Ziel und Werkzeug stehen unverändert im Ergebnis – das prüft der genaue Weg mit Messungen
  const hohlraum = async () => ({ a: await quader([0, 0, 0], [10, 10, 10]), b: await quader([3, 3, 3], [2, 2, 2]) });
  if (kernArt === "wasm") await test("Ergebnisprüfung: eine fehlgeschlagene Messung lehnt ab („ließ sich nicht prüfen“), statt still anzunehmen; das Ergebnis wird freigegeben", async () => {
    const { a, b } = await hohlraum();
    assert.ok(nahe(await volumen((await k.anfrage("boolean", { art: "abziehen", ziel: a, werkzeuge: [b] })).koerper), 992), "ohne Messfehler");
    const vorher = await anzahlHandles();
    pk.abstandZu = () => null;
    try {
      await wirftText(k.anfrage("boolean", { art: "abziehen", ziel: a, werkzeuge: [b] }), "geometrie_fehlgeschlagen", /ließ sich nicht prüfen/);
    } finally {
      delete pk.abstandZu;
    }
    assert.equal(await anzahlHandles(), vorher, "Ergebnis nicht freigegeben");
  });

  if (kernArt === "wasm") await test("Ergebnisprüfung: wirft die Prüfung selbst, wird das Ergebnis freigegeben", async () => {
    const { a, b } = await hohlraum();
    const vorher = await anzahlHandles();
    pk.abstandZu = () => {
      throw new Error("Prüfung gestört (Test)");
    };
    try {
      await wirftText(k.anfrage("boolean", { art: "abziehen", ziel: a, werkzeuge: [b] }), "geometrie_fehlgeschlagen", /Prüfung gestört/);
    } finally {
      delete pk.abstandZu;
    }
    assert.equal(await anzahlHandles(), vorher, "Ergebnis-Handle liegt nach der Ausnahme noch im Kern");
  });
}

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
      // Gleichheit noch nicht – WASM approximiert dort, fwkern interpoliert (siehe drehen in protokoll.ts).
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

// ── flaechenVersetzen (eben) ─────────────────────────────────────────────────────────────────────────────────────
// Quader 20 × 20 × 10 mit Ecke im Ursprung. Sollwerte analytisch.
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

// ── flaechenVersetzen rund ──────────────────────────────────────────────────────────────────────────────────────
// Platte 20 × 20 × 10 mit Durchgangsbohrung Ø 6 mittig: V = 4 000 − 90π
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

await test("flaechenVersetzen nach Eck-Rundung (1.2): Boden +2 und Seite +2 – koplanare Wände vereint, 8 Flächen / 18 Kanten, alle Flächen-Tags bleiben", async () => {
  // Quader 20 × 20 × 15, eine Kante mit r 3 gerundet; die versetzte Fläche hat dadurch einen Bogen im Umriss.
  // Sollvolumen: gerundeter Körper + Umriss-Fläche × 2 (Umriss = Rechteck − Eckzwickel 9 − 9π/4).
  const zwickel = 9 - (9 * Math.PI) / 4;
  for (const [name, kanteWahl, n, d, vRund, umriss] of [
    ["senkrechte Kante, Boden", (e: Info["kanten"][0]) => nahe(e.mitte[0], 20) && nahe(e.mitte[1], 0) && Math.abs(e.a[2] - e.b[2]) > 1, [0, 0, -1], 0, 6000 - 15 * zwickel, 400 - zwickel],
    ["obere Kante, Seite −X", (e: Info["kanten"][0]) => nahe(e.mitte[1], 0) && nahe(e.mitte[2], 15) && Math.abs(e.a[0] - e.b[0]) > 1, [-1, 0, 0], 0, 6000 - 20 * zwickel, 300 - zwickel],
  ] as const) {
    const q = await quader([0, 0, 0], [20, 20, 15]);
    const kante = (await k.anfrage("info", { handle: q })).kanten.find(kanteWahl)!;
    const rund = (await k.anfrage("rundung", { koerper: q, kanten: [kante.tag], radius: 3 })).koerper;
    const i0 = await k.anfrage("info", { handle: rund });
    assert.ok(nahe(i0.volumen, vRund), `${name}: V gerundet ${i0.volumen}`);
    assert.equal(i0.flaechen.length, 7, name);
    const r = await k.anfrage("flaechenVersetzen", { koerper: rund, flaechen: [flaecheBei(i0, [...n] as Vec3, d).tag], abstand: 2 });
    const i1 = await k.anfrage("info", { handle: r.koerper });
    assert.ok(i1.gueltig, name);
    assert.ok(nahe(i1.volumen, vRund + umriss * 2), `${name}: V ${i1.volumen}`);
    assert.equal(i1.flaechen.length, 8, `${name}: Flächen ${i1.flaechen.map((f) => f.typ).join(",")}`);
    assert.equal(i1.kanten.length, 18, `${name}: Kanten`);
    assert.equal(i1.flaechen.filter((f) => f.typ === "zylinder").length, 2, `${name}: Rundung und ihr Stück im Zuwachs`);
    const tags = new Set(i1.flaechen.map((f) => f.tag));
    for (const f of i0.flaechen) {
      assert.ok(tags.has(f.tag), `${name}: Fläche ${f.tag} (${f.typ}) behält ihren Tag`);
      assert.deepEqual(r.historie.abbildung.find((a) => a[0] === f.tag)?.[1], [f.tag], `${name}: Abbildung ${f.tag}`);
    }
  }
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

// ── schale ───────────────────────────────────────────────────────────────────────────────────────────────────────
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

await test("Hochziehen aus einem gelesenen Draht mit Bogen: 20 Aufrufe lassen den Draht unverändert, Zeichen für Zeichen; Bodenkanten und Mantel behalten ihre Herkunft", async () => {
  // Halbkreis r 5 über der Sehne von (−5, 0) nach (5, 0), in der Bett-Ebene; Inhalt 12,5π
  const draht = await brepLesen(await brepText((oc) => {
    const Q = (x: number, y: number) => new oc.gp_Pnt(x, y, 0);
    return drahtAus(oc, [new oc.BRepBuilderAPI_MakeEdge(new oc.GC_MakeArcOfCircle(Q(-5, 0), Q(0, 5), Q(5, 0)).Value()).Edge(), new oc.BRepBuilderAPI_MakeEdge(Q(5, 0), Q(-5, 0)).Edge()]);
  }));
  const di = await k.anfrage("info", { handle: draht });
  assert.equal(di.kanten.length, 2, "der Draht hat Bogen und Sehne");
  const bogen = di.kanten.find((e) => e.typ === "kreis")!.tag, sehne = di.kanten.find((e) => e.typ === "linie")!.tag;
  const vorher = await formAbdruck(draht);
  for (let i = 0; i < 20; i++) {
    const hoehe = 2 + i * 0.5;
    const r = await k.anfrage("hochziehen", { profil: draht, hoehe });
    const info = await k.anfrage("info", { handle: r.koerper });
    assert.ok(info.gueltig && nahe(info.volumen, 12.5 * Math.PI * hoehe), `Aufruf ${i + 1}: Volumen ${info.volumen} statt ${12.5 * Math.PI * hoehe}`);
    const abb = new Map(r.historie.abbildung), aus = new Map(r.historie.erzeugtAus);
    // Die Kanten des Drahts sind die Bodenkanten und behalten ihre Tags
    for (const [name, tag, typ] of [["Bogen", bogen, "kreis"], ["Sehne", sehne, "linie"]] as const) {
      assert.deepEqual(abb.get(tag), [tag], `Aufruf ${i + 1}: Abbildung ${name}`);
      const unten = info.kanten.find((e) => e.tag === tag);
      assert.ok(unten && unten.typ === typ && Math.abs(unten.a[2]) < 1e-9 && Math.abs(unten.b[2]) < 1e-9, `Aufruf ${i + 1}: ${name} ist nicht die Bodenkante`);
    }
    // Der runde Mantel stammt aus dem Bogen, die ebene Wand aus der Sehne
    const rund = info.flaechen.find((f) => f.typ === "zylinder"), wand = info.flaechen.find((f) => f.ebene && Math.abs(f.ebene.normale[2]) < 0.5);
    assert.deepEqual(aus.get(rund!.tag), [bogen], `Aufruf ${i + 1}: der runde Mantel stammt nicht aus dem Bogen`);
    assert.deepEqual(aus.get(wand!.tag), [sehne], `Aufruf ${i + 1}: die Wand stammt nicht aus der Sehne`);
    await k.anfrage("freigeben", { handles: [r.koerper] });
    // fwkern zieht am Draht selbst hoch: dort wächst der Bogen mit jedem Aufruf (siehe Test „Hochziehen lässt Region …“)
    if (kernArt !== "nativ") await formGleich(draht, vorher, `Der Draht nach ${i + 1}-mal hochziehen`);
  }
});

await test("Boolean vereint, was zu vereinen ist, und nur das: bündige Quader, gestapelte Zylinder, geteilte Kante; eine Bohrung lässt alle übrigen Flächen stehen", async () => {
  const zyl = async (basis: Vec3, radius: number, hoehe: number) => (await k.anfrage("primitiv", { def: { art: "zylinder", basis, achse: [0, 0, 1], radius, hoehe } })).koerper;
  const zahl = async (h: Handle) => { const i = await k.anfrage("info", { handle: h }); assert.ok(i.gueltig, "Ergebnis ungültig"); return { flaechen: i.flaechen.length, kanten: i.kanten.length, volumen: i.volumen, info: i }; };
  // Zwei Quader nebeneinander, oben, unten, vorn und hinten bündig: ein Quader
  const a = await quader([0, 0, 0], [10, 10, 10]), b = await quader([10, 0, 0], [5, 10, 10]);
  const vor = { a: await formAbdruck(a), b: await formAbdruck(b) };
  for (let i = 0; i < 2; i++) {
    const ab = await zahl((await k.anfrage("boolean", { art: "vereinen", ziel: a, werkzeuge: [b] })).koerper);
    assert.deepEqual([ab.flaechen, ab.kanten], [6, 12], `bündige Quader (Aufruf ${i + 1}): ${ab.flaechen} Flächen, ${ab.kanten} Kanten statt 6 und 12`);
    assert.ok(nahe(ab.volumen, 1500), "bündige Quader: Volumen");
  }
  if (kernArt !== "nativ") {
    await formGleich(a, vor.a, "Der erste Quader nach dem Vereinen");
    await formGleich(b, vor.b, "Der zweite Quader nach dem Vereinen");
  }
  // Ein Quader, der nur oben und unten bündig ist: die Seiten bleiben getrennt, oben und unten wird je eine Fläche
  const c = await zahl((await k.anfrage("boolean", { art: "vereinen", ziel: a, werkzeuge: [await quader([10, 2, 0], [5, 6, 10])] })).koerper);
  assert.deepEqual([c.flaechen, c.kanten], [10, 24], `Quader mit schmalerem Anbau: ${c.flaechen} Flächen, ${c.kanten} Kanten statt 10 und 24`);
  // Zylinder auf Zylinder, gleicher Radius: ein Mantel, zwei Deckel
  const z1 = await zyl([0, 0, 0], 4, 5), z2 = await zyl([0, 0, 5], 4, 3);
  const zz = await zahl((await k.anfrage("boolean", { art: "vereinen", ziel: z1, werkzeuge: [z2] })).koerper);
  assert.equal(zz.flaechen, 3, `gestapelte Zylinder: ${zz.flaechen} Flächen statt 3`);
  assert.equal(zz.info.flaechen.filter((f) => f.typ === "zylinder").length, 1, "gestapelte Zylinder: der Mantel ist eine Fläche");
  assert.ok(nahe(zz.volumen, 128 * Math.PI), "gestapelte Zylinder: Volumen");
  // Zylinder mit anderem Radius darauf: nichts zu vereinen
  const zr = await zahl((await k.anfrage("boolean", { art: "vereinen", ziel: z1, werkzeuge: [await zyl([0, 0, 5], 2, 3)] })).koerper);
  assert.equal(zr.flaechen, 5, `Zylinder mit Zapfen: ${zr.flaechen} Flächen statt 5`);
  // Eine Stufe wieder auffüllen: die Deckfläche und die Seiten werden wieder je eine Fläche, ihre Kanten je eine Kante
  const stufe = (await k.anfrage("boolean", { art: "abziehen", ziel: a, werkzeuge: [await quader([5, -1, 5], [6, 12, 6])] })).koerper;
  assert.deepEqual([(await zahl(stufe)).flaechen, (await zahl(stufe)).kanten], [8, 18], "Stufe: 8 Flächen, 18 Kanten");
  const voll = await zahl((await k.anfrage("boolean", { art: "vereinen", ziel: stufe, werkzeuge: [await quader([5, 0, 5], [5, 10, 5])] })).koerper);
  assert.deepEqual([voll.flaechen, voll.kanten], [6, 12], `aufgefüllte Stufe: ${voll.flaechen} Flächen, ${voll.kanten} Kanten statt 6 und 12`);
  assert.ok(nahe(voll.volumen, 1000), "aufgefüllte Stufe: Volumen");
  // Bohrung durch den Quader: nichts zu vereinen – die vier Seiten stehen mit ihren Tags im Ergebnis, Deckel und Boden
  // behalten ihre Tags, der Quader bleibt, wie er war
  const ai = await k.anfrage("info", { handle: a });
  const r = await k.anfrage("boolean", { art: "abziehen", ziel: a, werkzeuge: [await zyl([5, 5, -1], 2, 12)] });
  const loch = await zahl(r.koerper);
  assert.deepEqual([loch.flaechen, loch.kanten], [7, 15], `Bohrung: ${loch.flaechen} Flächen, ${loch.kanten} Kanten statt 7 und 15`);
  for (const f of ai.flaechen) {
    assert.deepEqual(new Map(r.historie.abbildung).get(f.tag), [f.tag], `Bohrung: Abbildung der Fläche ${f.tag}`);
    assert.equal(loch.info.flaechen.find((x) => x.tag === f.tag)?.typ, "eben", `Bohrung: Fläche ${f.tag} fehlt im Ergebnis`);
  }
  for (const e of ai.kanten) assert.ok(loch.info.kanten.some((x) => x.tag === e.tag), `Bohrung: Kante ${e.tag} fehlt im Ergebnis`);
  if (kernArt !== "nativ") await formGleich(a, vor.a, "Der Quader nach allen Booleans");
  // Ein Klotz, der von außen nur ein Stück einer Kante berührt: abziehen ändert nichts, die geteilte Kante wird wieder eine
  const kante = await zahl((await k.anfrage("boolean", { art: "abziehen", ziel: a, werkzeuge: [await quader([10, 10, 3], [2, 2, 3])] })).koerper);
  assert.deepEqual([kante.flaechen, kante.kanten], [6, 12], `Klotz an einer Kante: ${kante.flaechen} Flächen, ${kante.kanten} Kanten statt 6 und 12`);
  assert.ok(nahe(kante.volumen, 1000), "Klotz an einer Kante: Volumen");
});

// Vereinen in einem Ergebnis, das Teilformen mit seinen Eingaben teilt: OpenCascade baut dabei an mehr als den vereinten
// Flächen (an der entarteten Polkante der Kugel, an Ecken der Nachbarn). Nichts davon darf eine Eingabe erreichen – sonst
// werden die Kugel und jeder Stand, der ihre Polkante trägt, ungültig. Ablauf aus einer Rasterkette, ohne Zufall.
await test("Vereinen an einer Kugel mit Polkante in geteilten Ständen: der Boolean gelingt, Kugel und Vorstände bleiben Zeichen für Zeichen gleich und gültig", async () => {
  const zyl = async (basis: Vec3, achse: Vec3, radius: number, hoehe: number) => (await k.anfrage("primitiv", { def: { art: "zylinder", basis, achse, radius, hoehe } })).koerper;
  const kugel = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [5, 0, 2.5], radius: 3 } })).koerper;
  const b1 = (await k.anfrage("boolean", { art: "vereinen", ziel: await quader([-5, -5, 2.5], [10, 7.5, 2.5]), werkzeuge: [await zyl([0, 5, 5], [1, 0, 0], 2, 5), kugel] })).koerper;
  const profil = await rechteck(-5, -5, 1.5, 7, 7);
  const b2 = (await k.anfrage("hochziehen", { profil, hoehe: 2.5, boolean: { art: "abziehen", ziel: b1 } })).koerper;
  const werkzeuge = [await quader([-2.5, -5, 5], [7.5, 7.5, 2.5]), await zyl([5, 5, 2.5], [0, 0, 1], 3, 5), await quader([-5, 0, 5], [10, 7.5, 5])];
  const staende = { kugel, b1, b2 };
  const vor = new Map<Handle, string>();
  for (const h of Object.values(staende)) vor.set(h, await formAbdruck(h));
  const r = await k.anfrage("boolean", { art: "vereinen", ziel: b2, werkzeuge });
  const i = await k.anfrage("info", { handle: r.koerper, frisch: true });
  assert.ok(i.gueltig, "Ergebnis ungültig");
  assert.ok(nahe(i.volumen, 859.2451, 1e-6), `Volumen ${i.volumen} statt 859,2451`);
  assert.equal(i.flaechen.length, 18, `${i.flaechen.length} Flächen statt 18`);
  for (const [name, h] of Object.entries(staende)) {
    await formGleich(h, vor.get(h)!, `${name} nach dem Vereinen`);
    assert.ok((await k.anfrage("info", { handle: h, frisch: true })).gueltig, `${name} nach dem Vereinen ungültig`);
  }
  // Die Kugel lässt sich weiter vernetzen und abziehen
  const netz = await k.anfrage("tessellieren", { handle: kugel, qualitaet: "vorschau" });
  assert.ok(netz.indizes.length > 0, "Kugel ohne Netz");
  const rest = (await k.anfrage("boolean", { art: "abziehen", ziel: kugel, werkzeuge: [await quader([4, -1, -1], [2, 2, 2])] })).koerper;
  assert.ok(nahe(await volumen(rest), 107.5541, 1e-5), `Kugel − Klotz: Volumen ${await volumen(rest)} statt 107,5541`);
});

// Rückbau nach dem Vereinen (FlachKopie.zurueckbauen): ShapeFix_Edge::FixSameParameter – Teil von
// ShapeUpgrade_UnifySameDomain – hebt die Toleranz der Ecken über ShapeFix_ShapeTolerance::SetTolerance, ohne ihr
// Kennzeichen „geändert“ zu setzen. Der Rückbau darf solche Ecken nicht als unangefasst wieder durch die Vorlage
// ersetzen. Nachgestellt mit ShapeFix_Wire::FixEdgeCurves (derselbe Weg): eine Strecke 1e-4 neben einem Zylindermantel,
// die Kurve auf dem Mantel wird ergänzt, Kante und Ecken bekommen eine größere Toleranz – an der Kopie.
if (kernArt === "wasm" && !ueberPort)
  await test("Rückbau nach dem Vereinen: Ecken, deren Toleranz ein Rechner ohne Kennzeichen hebt, bleiben die der Kopie – die Vorlage bleibt, wie sie war", async () => {
    const oc = await occ();
    const { FlachKopie } = await import("../src/kern2/wasm/wasmkern.ts");
    const T = oc.TopAbs_ShapeEnum;
    const alle = (s: unknown, art: unknown): OC[] => {
      const aus: OC[] = [];
      for (const ex = new oc.TopExp_Explorer(s, art, T.TopAbs_SHAPE); ex.More(); ex.Next()) aus.push(ex.Current());
      return aus;
    };
    const tol = (v: OC) => oc.BRep_Tool.Tolerance(oc.TopoDS.Vertex(v)) as number;
    const zyl = new oc.BRepPrimAPI_MakeCylinder(5, 10, 2 * Math.PI).Shape();
    const mantel = oc.TopoDS.Face(alle(zyl, T.TopAbs_FACE).find((f) => new oc.BRepAdaptor_Surface(oc.TopoDS.Face(f), true).GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder));
    const vorlage = new oc.BRepBuilderAPI_MakeWire(new oc.BRepBuilderAPI_MakeEdge(new oc.gp_Pnt(5 + 1e-4, 0, 2), new oc.gp_Pnt(5 + 1e-4, 0.5, 6)).Edge()).Wire();
    const vorher = alle(vorlage, T.TopAbs_VERTEX).map(tol);
    assert.deepEqual(vorher, [1e-7, 1e-7], "Ecken der Vorlage");
    const kopie = new FlachKopie(oc);
    kopie.aufnehmen(vorlage);
    kopie.kennzeichenLoeschen();
    const rechner = new oc.ShapeFix_Wire(oc.TopoDS.Wire(kopie.form(vorlage)), mantel, 1e-7);
    assert.ok(rechner.FixEdgeCurves(), "FixEdgeCurves hat nichts getan");
    const zurueck = kopie.zurueckbauen(rechner.Wire());
    const kante = oc.BRep_Tool.Tolerance(oc.TopoDS.Edge(alle(zurueck, T.TopAbs_EDGE)[0])) as number;
    assert.ok(kante > 1e-3, `Kantentoleranz ${kante}: der Rechner hat sie nicht gehoben`);
    for (const v of alle(zurueck, T.TopAbs_VERTEX)) assert.ok(tol(v) >= kante, `Ecke mit Toleranz ${tol(v)} unter der ihrer Kante (${kante}) – die Vorlage statt der Kopie`);
    assert.deepEqual(alle(vorlage, T.TopAbs_VERTEX).map(tol), vorher, "Die Vorlage hat sich verändert");
    kopie.ende();
  });

// Zuordnung einer Kante, die nach dem Vereinen nicht mehr dasteht (lokalVereinen): „weggefallen“ nur mit
// topologischem Nachweis – alle ihre Flächen sind in einer aufgegangen (dann war sie innere Kante) oder es gibt keine
// neue Kante zwischen ihnen. Liegen die Bilder ihrer Flächen auf zwei Flächen, läuft sie in einer Kante zwischen diesen
// weiter; findet die Suche ihre Mitte dort nicht (zusammengefügte Splinekanten, Abstand über 1e-5), ist das kein
// Nachweis, sondern unsicher – sonst verlöre sie still ihren Tag.
if (kernArt === "wasm" && !ueberPort)
  await test("Kantenzuordnung nach dem Vereinen: ohne Treffer zwischen zwei Flächen unsicher, nicht weggefallen", async () => {
    const { kanteZuordnen } = await import("../src/kern2/wasm/wasmkern.ts");
    assert.equal(kanteZuordnen(2, 1, [7]), 7, "ein Treffer");
    assert.equal(kanteZuordnen(2, 3, [5, 6]), "unsicher", "zwei Treffer");
    assert.equal(kanteZuordnen(2, 1, null), "unsicher", "Mitte nicht zu rechnen");
    assert.equal(kanteZuordnen(1, 0, []), 0, "innere Kante zweier vereinter Flächen, keine neue Kante dort");
    assert.equal(kanteZuordnen(1, 1, []), 0, "innere Kante zweier vereinter Flächen, die Naht der neuen liegt woanders");
    assert.equal(kanteZuordnen(2, 1, []), "unsicher", "zwischen zwei Flächen ohne Treffer");
    assert.equal(kanteZuordnen(2, 0, []), "unsicher", "zwischen zwei Flächen ohne neue Kante");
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

// ── Etappe 1b: Teilen (Körper an Ebene) & Sweep (Profil entlang Pfad) ───────────────────────────────────────────

await test("Teilen: Quader 20×20×20 an Z = 8, Diagonalschnitt, U-Körper (3 Teile), disjunkte Tags & Fehlerfälle", async () => {
  const box = await quader([0, 0, 0], [20, 20, 20]);
  const infoVor = await k.anfrage("info", { handle: box });
  const bodenTag = infoVor.flaechen.find((f) => f.typ === "eben" && Math.abs(f.mitte[2]) < 1e-6)!.tag;
  const deckelTag = infoVor.flaechen.find((f) => f.typ === "eben" && Math.abs(f.mitte[2] - 20) < 1e-6)!.tag;

  // 1. Horizontaler Schnitt an Z = 8
  const r1 = await k.anfrage("teilen", { koerper: box, ebene: { punkt: [0, 0, 8], normale: [0, 0, 1] } });
  assert.deepEqual(r1.seiten, ["unten", "oben"]);
  assert.equal(r1.koerper.length, 2);
  assert.equal(r1.historien.length, 2);
  const i0 = await k.anfrage("info", { handle: r1.koerper[0] });
  const i1 = await k.anfrage("info", { handle: r1.koerper[1] });
  assert.ok(i0.gueltig && i1.gueltig, "beide Teile gültig");
  assert.ok(nahe(i0.volumen, 3200, 1e-6), `unten V = ${i0.volumen}`);
  assert.ok(nahe(i1.volumen, 4800, 1e-6), `oben V = ${i1.volumen}`);
  assert.ok(nahe(i0.min[2], 0, 1e-6) && nahe(i0.max[2], 8, 1e-6), `unten Z ${i0.min[2]}..${i0.max[2]}`);
  assert.ok(nahe(i1.min[2], 8, 1e-6) && nahe(i1.max[2], 20, 1e-6), `oben Z ${i1.min[2]}..${i1.max[2]}`);
  // Ungeteilte Boden-/Deckel-Tags erhalten, gesamte Tag-Mengen disjunkt
  assert.ok(i0.flaechen.some((f) => f.tag === bodenTag), "Boden-Tag in unten erhalten");
  assert.ok(i1.flaechen.some((f) => f.tag === deckelTag), "Deckel-Tag in oben erhalten");
  const tags0 = new Set([...i0.flaechen.map((f) => f.tag), ...i0.kanten.map((e) => e.tag)]);
  const tags1 = new Set([...i1.flaechen.map((f) => f.tag), ...i1.kanten.map((e) => e.tag)]);
  for (const t of tags0) assert.ok(!tags1.has(t), `Tag ${t} kommt in beiden Teilen vor`);
  // Wieder vereinen stellt Originalvolumen exakt her
  const wieder = await k.anfrage("boolean", { art: "vereinen", ziel: r1.koerper[0], werkzeuge: [r1.koerper[1]] });
  assert.ok(nahe(await volumen(wieder.koerper), 8000, 1e-6), "Wiedervereinen ergibt 8000");

  // 2. Diagonalschnitt durch (10,10,10) mit Normale [1, 0, 1]
  const diag = await k.anfrage("teilen", { koerper: box, ebene: { punkt: [10, 10, 10], normale: [1, 0, 1] } });
  assert.deepEqual(diag.seiten, ["unten", "oben"]);
  assert.ok(nahe(await volumen(diag.koerper[0]), 4000, 1e-6) && nahe(await volumen(diag.koerper[1]), 4000, 1e-6), "Diagonalschnitt 4000/4000");

  // 3. U-Körper → 3 getrennte Körper (1× unten, 2× oben) in deterministischer Reihenfolge
  const nut = await quader([6, -1, 10], [8, 22, 12]);
  const uKoerper = (await k.anfrage("boolean", { art: "abziehen", ziel: box, werkzeuge: [nut] })).koerper;
  const uSplit = await k.anfrage("teilen", { koerper: uKoerper, ebene: { punkt: [0, 0, 14], normale: [0, 0, 1] } });
  assert.deepEqual(uSplit.seiten, ["unten", "oben", "oben"]);
  assert.equal(uSplit.koerper.length, 3);
  const iu0 = await k.anfrage("info", { handle: uSplit.koerper[0] });
  const iu1 = await k.anfrage("info", { handle: uSplit.koerper[1] });
  const iu2 = await k.anfrage("info", { handle: uSplit.koerper[2] });
  assert.ok(iu1.min[0] < iu2.min[0], "Schenkel nach X aufsteigend sortiert");
  assert.ok(nahe(iu0.volumen + iu1.volumen + iu2.volumen, await volumen(uKoerper), 1e-6), "Volumensumme U-Körper");

  // 4. Fehlerfälle
  await assert.rejects(() => k.anfrage("teilen", { koerper: box, ebene: { punkt: [0, 0, 50], normale: [0, 0, 1] } }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("teilen", { koerper: box, ebene: { punkt: [0, 0, 20], normale: [0, 0, 1] } }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("teilen", { koerper: box, ebene: { punkt: [0, 0, 8], normale: [0, 0, 0] } }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("teilen", { koerper: 999999, ebene: { punkt: [0, 0, 8], normale: [0, 0, 1] } }), (e: { code?: string }) => e.code === "nicht_gefunden");
});

await test("Sweep: Strecke, 90°-Bogen, Volltorus, L-Polylinie (eckig/rund), Mehrkurven-Pfad, Hohlprofil & Fehlerfälle", async () => {
  const kr = async (mitte: Vec3, normale: Vec3, radius: number) => (await k.anfrage("kurve", { def: { art: "kreis", mitte, normale, radius } })).kurve;
  const lin = async (a: Vec3, b: Vec3) => (await k.anfrage("kurve", { def: { art: "linie", a, b } })).kurve;
  const bog = async (a: Vec3, m: Vec3, b: Vec3) => (await k.anfrage("kurve", { def: { art: "bogen3", a, m, b } })).kurve;

  // 1. Kreis r=2 entlang Strecke 30 mm → Zylinder V = 120π
  const prof0 = await kr([0, 0, 0], [0, 0, 1], 2);
  const pfad30 = await lin([0, 0, 0], [0, 0, 30]);
  const s1 = await k.anfrage("sweep", { profil: prof0, pfad: pfad30 });
  const i1 = await k.anfrage("info", { handle: s1.koerper });
  assert.ok(i1.gueltig && nahe(i1.volumen, Math.PI * 4 * 30, 1e-6), `Zylinder-Sweep V = ${i1.volumen}`);
  assert.ok(s1.historie.erzeugtAus.length >= 1, "Mantelfläche in erzeugtAus");

  // 2. Kreis r=2 entlang 90°-Bogen R=20 → Vierteltorus V = 40π²
  const profT = await kr([20, 0, 0], [0, 1, 0], 2);
  const bogen90 = await bog([20, 0, 0], [20 * Math.SQRT1_2, 20 * Math.SQRT1_2, 0], [0, 20, 0]);
  const s2 = await k.anfrage("sweep", { profil: profT, pfad: bogen90 });
  const i2 = await k.anfrage("info", { handle: s2.koerper });
  assert.ok(i2.gueltig && nahe(i2.volumen, 40 * Math.PI * Math.PI, 1e-6), `Vierteltorus V = ${i2.volumen}`);

  // 3. Kreis r=2 entlang Vollkreis R=20 → Volltorus V = 160π²
  const vollkreis = await kr([0, 0, 0], [0, 0, 1], 20);
  const s3 = await k.anfrage("sweep", { profil: profT, pfad: vollkreis });
  const i3 = await k.anfrage("info", { handle: s3.koerper });
  assert.ok(i3.gueltig && nahe(i3.volumen, 160 * Math.PI * Math.PI, 1e-6), `Volltorus V = ${i3.volumen}`);

  // 4. Kreis r=2 entlang L-Polylinie [0,0,0]→[0,0,20]→[20,0,20]: eckig (Gehrung) vs. rund
  const polyL = (await k.anfrage("kurve", { def: { art: "polylinie", punkte: [[0, 0, 0], [0, 0, 20], [20, 0, 20]], geschlossen: false } })).kurve;
  const sEckig = await k.anfrage("sweep", { profil: prof0, pfad: polyL, ecken: "eckig" });
  const sRund = await k.anfrage("sweep", { profil: prof0, pfad: polyL, ecken: "rund" });
  const iEck = await k.anfrage("info", { handle: sEckig.koerper });
  const iRnd = await k.anfrage("info", { handle: sRund.koerper });
  assert.ok(iEck.gueltig && nahe(iEck.volumen, 160 * Math.PI, 1e-6), `L-Sweep eckig V = ${iEck.volumen}`);
  assert.ok(iRnd.gueltig && iRnd.volumen < iEck.volumen && iRnd.volumen > 150 * Math.PI, `L-Sweep rund V = ${iRnd.volumen}`);

  // 5. Mehrkurven-Pfad: Strecke [0,0,0]→[0,0,20] + 90°-Bogen nach [10,0,30] (R=10) → V = 80π + 20π²
  const l20 = await lin([0, 0, 0], [0, 0, 20]);
  const b10 = await bog([0, 0, 20], [10 - 10 * Math.SQRT1_2, 0, 20 + 10 * Math.SQRT1_2], [10, 0, 30]);
  const sMulti = await k.anfrage("sweep", { profil: prof0, pfad: l20, pfadKurven: [b10] });
  const iMulti = await k.anfrage("info", { handle: sMulti.koerper });
  assert.ok(iMulti.gueltig && nahe(iMulti.volumen, 80 * Math.PI + 20 * Math.PI * Math.PI, 1e-6), `Mehrkurven-Sweep V = ${iMulti.volumen}`);

  // 6. Hohlring-Region (R=4, r=2) entlang 25 mm → Rohr V = 300π
  const kAussen = await kr([0, 0, 0], [0, 0, 1], 4);
  const kInnen = await kr([0, 0, 0], [0, 0, 1], 2);
  const regs = (await k.anfrage("regionen", { ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [kAussen, kInnen] })).regionen;
  let ringReg: Handle | undefined;
  for (const rh of regs) {
    const ri = await k.anfrage("info", { handle: rh });
    if (nahe(ri.flaeche, Math.PI * (16 - 4), 1e-4)) ringReg = rh;
  }
  assert.ok(ringReg, "Hohlring-Region gefunden");
  const pfad25 = await lin([0, 0, 0], [0, 0, 25]);
  const sHohl = await k.anfrage("sweep", { profil: ringReg!, pfad: pfad25 });
  const iHohl = await k.anfrage("info", { handle: sHohl.koerper });
  assert.ok(iHohl.gueltig && nahe(iHohl.volumen, Math.PI * 12 * 25, 1e-5), `Hohlrohr V = ${iHohl.volumen}`);

  // 7. Fehlerfälle: koplanar (V=0), zu eng gekrümmt (r=6 auf R=3), offenes Profil, Solid als Pfad
  const pfadXY = await lin([0, 0, 0], [20, 0, 0]);
  await assert.rejects(() => k.anfrage("sweep", { profil: prof0, pfad: pfadXY }), (e: { code?: string }) => e.code === "geometrie_fehlgeschlagen");
  const profEng = await kr([3, 0, 0], [0, 1, 0], 6);
  const bogenEng = await bog([3, 0, 0], [3 * Math.SQRT1_2, 3 * Math.SQRT1_2, 0], [0, 3, 0]);
  await assert.rejects(() => k.anfrage("sweep", { profil: profEng, pfad: bogenEng }), (e: { code?: string }) => e.code === "geometrie_fehlgeschlagen");
  await assert.rejects(() => k.anfrage("sweep", { profil: pfad30, pfad: pfad25 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  const box = await quader([0, 0, 0], [10, 10, 10]);
  await assert.rejects(() => k.anfrage("sweep", { profil: prof0, pfad: box }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
});

await test("entformen: Quader 20×10×15 mit 4 Seitenwänden um 5° geneigt → analytisches Volumen + Historie + Fehlerfälle", async () => {
  const q = await quader([0, 0, 0], [20, 10, 15]);
  const info0 = await k.anfrage("info", { handle: q });
  const seiten = info0.flaechen.filter((f) => f.typ === "eben" && f.ebene && Math.abs(f.ebene.normale[2]) < 0.1).map((f) => f.tag);
  assert.equal(seiten.length, 4, "4 Seitenwände gefunden");
  const erg = await k.anfrage("entformen", {
    koerper: q,
    flaechen: seiten,
    richtung: [0, 0, 1],
    ebene: { punkt: [0, 0, 0], normale: [0, 0, 1] },
    winkel: 5,
  });
  const info1 = await k.anfrage("info", { handle: erg.koerper });
  const t = Math.tan((5 * Math.PI) / 180);
  // ∫_0^15 (20 - 2tz)(10 - 2tz) dz = 3000 - 30·t·225 + (4/3)·t²·3375
  const soll = 3000 - 30 * t * 225 + (4 / 3) * t * t * 3375;
  assert.ok(info1.gueltig && info1.koerper === 1, "gültiger Volumenkörper");
  assert.ok(nahe(info1.volumen, soll, 1e-6), `Volumen ${info1.volumen} vs ${soll}`);
  assert.ok(Object.keys(erg.historie.abbildung).length >= 6, "Tag-Historie gefüllt");

  // Fehlerfälle: Winkel 0, Winkel > 85, leere Flächenliste
  await assert.rejects(() => k.anfrage("entformen", { koerper: q, flaechen: seiten, richtung: [0, 0, 1], ebene: { punkt: [0, 0, 0], normale: [0, 0, 1] }, winkel: 0 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("entformen", { koerper: q, flaechen: [], richtung: [0, 0, 1], ebene: { punkt: [0, 0, 0], normale: [0, 0, 1] }, winkel: 5 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
});

await test("projektion2d: Quader 20×10×15 mit Durchgangsloch → sichtbare Kontur + verdeckte Lochkanten in Vorne-Ansicht", async () => {
  const q = await quader([0, 0, 0], [20, 10, 15]);
  const loch = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [10, 5, -1], achse: [0, 0, 1], radius: 3, hoehe: 17 } })).koerper;
  const platte = (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [loch] })).koerper;
  const p = await k.anfrage("projektion2d", {
    handles: [platte],
    richtung: [0, -1, 0],
    oben: [0, 0, 1],
    verdeckt: true,
  });
  assert.ok(p.sichtbar.length >= 4, `sichtbare Linien: ${p.sichtbar.length}`);
  assert.ok(p.verdeckt.length >= 2, `verdeckte Lochkanten erwartet: ${p.verdeckt.length}`);
  const alleX = p.sichtbar.flatMap((l) => l.map((pt) => pt[0]));
  const alleY = p.sichtbar.flatMap((l) => l.map((pt) => pt[1]));
  assert.ok(nahe(Math.min(...alleX), 0, 1e-4) && nahe(Math.max(...alleX), 20, 1e-4), "X-Spanne 0..20");
  assert.ok(nahe(Math.min(...alleY), 0, 1e-4) && nahe(Math.max(...alleY), 15, 1e-4), "Y-Spanne 0..15");
});

await test("gewinde: Außen-M8×1,25 (10 mm), Innen-M8 in Quader, Linksgewinde + Spiel → gültiges Volumen & Hülle", async () => {
  const aussen = await k.anfrage("gewinde", {
    art: "aussen",
    basis: [0, 0, 0],
    achse: [0, 0, 1],
    durchmesser: 8,
    steigung: 1.25,
    laenge: 10,
  });
  const ia = await k.anfrage("info", { handle: aussen.koerper });
  assert.ok(ia.gueltig && ia.koerper === 1, "Außen-M8 ist gültiger Volumenkörper");
  // Volumen zwischen Kernzylinder (r=3.323 → 347 mm³) und Vollzylinder (r=4 → 502.6 mm³)
  assert.ok(ia.volumen > 360 && ia.volumen < 490, `Außen-M8 Volumen plausibel: ${ia.volumen}`);
  assert.ok(nahe(ia.min[2], 0, 1e-3) && nahe(ia.max[2], 10, 1e-3), `Z-Hülle 0..10: ${ia.min[2]}..${ia.max[2]}`);
  assert.ok(nahe(ia.max[0] - ia.min[0], 8, 5e-2), `X-Durchmesser ~8: ${ia.max[0] - ia.min[0]}`);

  // Innengewinde M8 in Quader 20×20×10 geschnitten
  const q = await quader([-10, -10, 0], [20, 20, 10]);
  const mutter = await k.anfrage("gewinde", {
    art: "innen",
    basis: [0, 0, 0],
    achse: [0, 0, 1],
    durchmesser: 8,
    steigung: 1.25,
    laenge: 10,
    spiel: 0.15,
    links: true,
    koerper: q,
  });
  const im = await k.anfrage("info", { handle: mutter.koerper });
  assert.ok(im.gueltig && im.koerper === 1, "Innengewinde-Mutter ist gültiger Volumenkörper");
  assert.ok(im.volumen > 3450 && im.volumen < 3650, `Mutter-Volumen plausibel: ${im.volumen}`);

  // Fehlerfälle
  await assert.rejects(() => k.anfrage("gewinde", { art: "aussen", basis: [0, 0, 0], achse: [0, 0, 1], durchmesser: 8, steigung: 5, laenge: 10 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("gewinde", { art: "aussen", basis: [0, 0, 0], achse: [0, 0, 0], durchmesser: 8, steigung: 1.25, laenge: 10 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
});

await test("variable Rundung (radius2) & asymmetrische/Winkel-Fase (breite2, winkel, flaeche): analytisches Volumen & Fehlerfälle", async () => {
  const q = await quader([0, 0, 0], [20, 10, 10]);
  const iq = await k.anfrage("info", { handle: q });
  const deckel = iq.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[2] > 0.99 && Math.abs(f.mitte[2] - 10) < 1e-4);
  const boden = iq.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[2] < -0.99 && Math.abs(f.mitte[2]) < 1e-4);
  assert.ok(deckel && boden, "Deckel- und Bodenfläche gefunden");
  // Kante oben rechts (x = 20, z = 10, y ∈ [0, 10], Länge L = 10)
  const kante = iq.kanten.find((e) => Math.abs(e.mitte[0] - 20) < 1e-4 && Math.abs(e.mitte[2] - 10) < 1e-4 && Math.abs(e.laenge - 10) < 1e-4);
  assert.ok(kante, "Obere Kante L=10 gefunden");

  // 1. Variable Rundung R1 = 1 → R2 = 3 entlang L = 10:
  // Abgetragenes Volumen ∫_0^10 (1 - π/4) · R(t)^2 dt = (1 - π/4) · (10/3) · (1² + 1·3 + 3²)
  const vr = await k.anfrage("rundung", { koerper: q, kanten: [kante.tag], radius: 1, radius2: 3 });
  const ivr = await k.anfrage("info", { handle: vr.koerper });
  const sollVr = 2000 - (1 - Math.PI / 4) * (10 / 3) * (1 + 3 + 9);
  assert.ok(ivr.gueltig && ivr.koerper === 1, "variable Rundung gültig");
  assert.ok(nahe(ivr.volumen, sollVr, 1e-4), `variable Rundung Volumen ${ivr.volumen} vs ${sollVr}`);

  // 2. Asymmetrische 2-Abstands-Fase: breite = 1,5 auf Deckel, breite2 = 3 auf Seitenfläche
  // Abgetragenes Prisma: 0.5 · 1.5 · 3 · 10 = 22.5 → V = 1977.5
  const af = await k.anfrage("fase", { koerper: q, kanten: [kante.tag], breite: 1.5, breite2: 3, flaeche: deckel.tag });
  const iaf = await k.anfrage("info", { handle: af.koerper });
  assert.ok(iaf.gueltig && iaf.koerper === 1, "asymmetrische Fase gültig");
  assert.ok(nahe(iaf.volumen, 2000 - 0.5 * 1.5 * 3 * 10, 1e-6), `asymmetrische Fase Volumen ${iaf.volumen} vs 1977.5`);

  // Ohne flaeche deterministisch gleiches Volumen (Rechtwinkliges Dreieck 1.5 × 3 unabhängig von der Seite)
  const afAuto = await k.anfrage("fase", { koerper: q, kanten: [kante.tag], breite: 1.5, breite2: 3 });
  const iafAuto = await k.anfrage("info", { handle: afAuto.koerper });
  assert.ok(nahe(iafAuto.volumen, 1977.5, 1e-6), `asymmetrische Fase ohne flaeche Volumen ${iafAuto.volumen}`);

  // 3. Winkelfase: breite = 2 auf Deckel, winkel = 30° → d2 = 2 · tan(30°)
  const wf = await k.anfrage("fase", { koerper: q, kanten: [kante.tag], breite: 2, winkel: 30, flaeche: deckel.tag });
  const iwf = await k.anfrage("info", { handle: wf.koerper });
  const sollWf = 2000 - 0.5 * 2 * (2 * Math.tan(Math.PI / 6)) * 10;
  assert.ok(iwf.gueltig && iwf.koerper === 1, "Winkelfase gültig");
  assert.ok(nahe(iwf.volumen, sollWf, 1e-6), `Winkelfase Volumen ${iwf.volumen} vs ${sollWf}`);

  // 4. Fehlerfälle
  await assert.rejects(() => k.anfrage("rundung", { koerper: q, kanten: [kante.tag], radius: 1, radius2: -1 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("fase", { koerper: q, kanten: [kante.tag], breite: 1, winkel: 95, flaeche: deckel.tag }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("fase", { koerper: q, kanten: [kante.tag], breite: 1, breite2: 2, winkel: 30 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("fase", { koerper: q, kanten: [kante.tag], breite: 1, breite2: 2, flaeche: boden.tag }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
});

await test("flaecheEntfernen (Defeaturing): Bohrung, Kanten-Rundung und Kanten-Fase analytisch heilen", async () => {
  // 1. Durchgangsbohrung Ø10 in Quader 40×30×20 → V = 24000 - π·25·20 → nach Heilen wieder exakt 24000
  const q = await quader([0, 0, 0], [40, 30, 20]);
  const loch = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [20, 15, -5], achse: [0, 0, 1], radius: 5, hoehe: 30 } })).koerper;
  const mitLoch = (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [loch] })).koerper;
  const iLoch = await k.anfrage("info", { handle: mitLoch });
  const bohrFace = iLoch.flaechen.find((f) => f.typ === "zylinder");
  assert.ok(bohrFace, "Zylindrische Bohrungsfläche gefunden");
  const geheiltLoch = await k.anfrage("flaecheEntfernen", { koerper: mitLoch, flaechen: [bohrFace.tag] });
  const iGeheiltLoch = await k.anfrage("info", { handle: geheiltLoch.koerper });
  assert.ok(iGeheiltLoch.gueltig && iGeheiltLoch.koerper === 1, "Geheilter Quader ohne Bohrung gültig");
  assert.ok(nahe(iGeheiltLoch.volumen, 24000, 1e-4), `Volumen nach Loch-Heilen ${iGeheiltLoch.volumen} vs 24000`);
  assert.equal(iGeheiltLoch.flaechen.length, 6, "Nach Loch-Heilen wieder 6 Quaderflächen");

  // 2. Kanten-Rundung R=4 an Quader 40×30×20 → nach Heilen wieder exakt 24000
  const iq = await k.anfrage("info", { handle: q });
  const kante = iq.kanten.find((e) => Math.abs(e.mitte[0] - 40) < 1e-4 && Math.abs(e.mitte[2] - 20) < 1e-4);
  assert.ok(kante, "Obere Kante gefunden");
  const gerundet = (await k.anfrage("rundung", { koerper: q, kanten: [kante.tag], radius: 4 })).koerper;
  const iGer = await k.anfrage("info", { handle: gerundet });
  const rundFace = iGer.flaechen.find((f) => f.typ === "zylinder");
  assert.ok(rundFace, "Rundungsfläche gefunden");
  const geheiltRund = await k.anfrage("flaecheEntfernen", { koerper: gerundet, flaechen: [rundFace.tag] });
  const iGeheiltRund = await k.anfrage("info", { handle: geheiltRund.koerper });
  assert.ok(iGeheiltRund.gueltig && iGeheiltRund.koerper === 1, "Geheilter Quader ohne Rundung gültig");
  assert.ok(nahe(iGeheiltRund.volumen, 24000, 1e-4), `Volumen nach Rundung-Heilen ${iGeheiltRund.volumen} vs 24000`);
  assert.equal(iGeheiltRund.flaechen.length, 6, "Nach Rundung-Heilen wieder 6 Quaderflächen");

  // 3. Kanten-Fase C=3 an Quader 40×30×20 → nach Heilen wieder exakt 24000
  const gefast = (await k.anfrage("fase", { koerper: q, kanten: [kante.tag], breite: 3 })).koerper;
  const iFas = await k.anfrage("info", { handle: gefast });
  const fasFace = iFas.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[0] > 0.5 && f.ebene.normale[2] > 0.5);
  assert.ok(fasFace, "Fasenfläche gefunden");
  const geheiltFas = await k.anfrage("flaecheEntfernen", { koerper: gefast, flaechen: [fasFace.tag] });
  const iGeheiltFas = await k.anfrage("info", { handle: geheiltFas.koerper });
  assert.ok(iGeheiltFas.gueltig && iGeheiltFas.koerper === 1, "Geheilter Quader ohne Fase gültig");
  assert.ok(nahe(iGeheiltFas.volumen, 24000, 1e-4), `Volumen nach Fase-Heilen ${iGeheiltFas.volumen} vs 24000`);

  // Fehlerfälle
  await assert.rejects(() => k.anfrage("flaecheEntfernen", { koerper: q, flaechen: [] }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("flaecheEntfernen", { koerper: q, flaechen: [999999] }), (e: { code?: string }) => e.code === "nicht_gefunden");
});

await test("flaecheTeilen (Split Face) & verdicken (Thicken): analytisches Volumen & Parität", async () => {
  // 1. Fläche teilen: Oberseite eines 20×10×10 Quaders bei x = 8 teilen → 7 Flächen, gleiches Volumen 2000
  const q = await quader([0, 0, 0], [20, 10, 10]);
  const iq = await k.anfrage("info", { handle: q });
  const deckel = iq.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[2] > 0.99);
  assert.ok(deckel, "Deckelfläche gefunden");
  const geteilt = await k.anfrage("flaecheTeilen", { koerper: q, flaechen: [deckel.tag], ebene: { punkt: [8, 0, 0], normale: [1, 0, 0] } });
  const iGet = await k.anfrage("info", { handle: geteilt.koerper });
  assert.ok(iGet.gueltig && iGet.koerper === 1, "Körper nach Flächenteilung gültig und 1 Solid");
  assert.ok(nahe(iGet.volumen, 2000, 1e-5), `Volumen nach Flächenteilung unverändert: ${iGet.volumen}`);
  assert.equal(iGet.flaechen.length, 7, `Deckel geteilt → 7 Flächen (ist ${iGet.flaechen.length})`);

  // Fehler: Schnittebene verfehlt gewählte Fläche
  await assert.rejects(
    () => k.anfrage("flaecheTeilen", { koerper: q, flaechen: [deckel.tag], ebene: { punkt: [50, 0, 0], normale: [1, 0, 0] } }),
    (e: { code?: string }) => e.code === "ungueltige_eingabe",
  );

  // 2. Verdicken: Ebene Deckelfläche (20×10 = 200 mm²) um 3 mm nach außen → V = 600 mm³
  const vAussen = await k.anfrage("verdicken", { koerper: q, flaechen: [deckel.tag], dicke: 3, richtung: "aussen" });
  const ivA = await k.anfrage("info", { handle: vAussen.koerper });
  assert.ok(ivA.gueltig && ivA.koerper === 1, "Verdickte ebene Fläche gültig");
  assert.ok(nahe(ivA.volumen, 600, 1e-4), `Verdickte Fläche Volumen ${ivA.volumen} vs 600`);
  assert.ok(nahe(ivA.min[2], 10, 1e-4) && nahe(ivA.max[2], 13, 1e-4), "Richtung außen liegt in z ∈ [10, 13]");

  // 3. Verdicken mittig: z ∈ [8.5, 11.5], V = 600
  const vMitte = await k.anfrage("verdicken", { koerper: q, flaechen: [deckel.tag], dicke: 3, richtung: "mitte" });
  const ivM = await k.anfrage("info", { handle: vMitte.koerper });
  assert.ok(ivM.gueltig && nahe(ivM.volumen, 600, 1e-4), `Mittig verdickt V=${ivM.volumen}`);
  assert.ok(nahe(ivM.min[2], 8.5, 1e-4) && nahe(ivM.max[2], 11.5, 1e-4), "Mittig liegt in z ∈ [8.5, 11.5]");

  // 4. Gekrümmte Zylinder-Mantelfläche (R = 10, H = 20) um 2 mm nach außen verdicken → Hohlzylinder π·(12² - 10²)·20
  const zyl = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 10, hoehe: 20 } })).koerper;
  const iz = await k.anfrage("info", { handle: zyl });
  const mantel = iz.flaechen.find((f) => f.typ === "zylinder");
  assert.ok(mantel, "Zylindermantel gefunden");
  const vZyl = await k.anfrage("verdicken", { koerper: zyl, flaechen: [mantel.tag], dicke: 2, richtung: "aussen" });
  const ivZ = await k.anfrage("info", { handle: vZyl.koerper });
  const sollZyl = Math.PI * (12 * 12 - 10 * 10) * 20;
  assert.ok(ivZ.gueltig && ivZ.koerper === 1, "Verdickter Zylindermantel gültig");
  assert.ok(nahe(ivZ.volumen, sollZyl, 1e-3), `Verdickter Zylindermantel Volumen ${ivZ.volumen} vs ${sollZyl}`);

  // Fehler: Solid ohne gewählte Flächen
  await assert.rejects(() => k.anfrage("verdicken", { koerper: q, dicke: 2 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("verdicken", { koerper: q, flaechen: [deckel.tag], dicke: 0 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
});

await test("Freiform-Kurven (ellipse, spline geschlossen, helix) & Zylinder-Aufwickeln (aufwickeln): analytische Werte", async () => {
  const eb: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };

  // 1. Ellipse (Halbachsen 20 × 10) → Region → Hochziehen um 5 mm → V = π·20·10·5
  const el = (await k.anfrage("kurve", { def: { art: "ellipse", mitte: [0, 0, 0], normale: [0, 0, 1], xAchse: [1, 0, 0], a: 20, b: 10 } })).kurve;
  const regEl = (await k.anfrage("regionen", { ebene: eb, kurven: [el] })).regionen;
  assert.equal(regEl.length, 1, "Ellipse bildet genau 1 Region");
  const kEl = (await k.anfrage("hochziehen", { profil: regEl[0], hoehe: 5 })).koerper;
  const iEl = await k.anfrage("info", { handle: kEl });
  assert.ok(iEl.gueltig && nahe(iEl.volumen, Math.PI * 20 * 10 * 5, 1e-4), `Ellipsen-Zylinder V=${iEl.volumen}`);

  // 2. Geschlossener interpolierender Spline → Region → Hochziehen (identisch in WASM + nativ)
  const sp = (await k.anfrage("kurve", { def: { art: "spline", punkte: [[0, 0, 0], [10, 2, 0], [12, 10, 0], [2, 8, 0]], geschlossen: true } })).kurve;
  const regSp = (await k.anfrage("regionen", { ebene: eb, kurven: [sp] })).regionen;
  assert.equal(regSp.length, 1, "Geschlossener Spline bildet 1 Region");
  const kSp = (await k.anfrage("hochziehen", { profil: regSp[0], hoehe: 5 })).koerper;
  const iSp = await k.anfrage("info", { handle: kSp });
  assert.ok(iSp.gueltig && iSp.volumen > 500 && iSp.volumen < 700, `Spline-Körper gültig V=${iSp.volumen}`);

  // 3. 3D-Helix: R = 10, Steigung = 5, 2 Windungen → exakte Bogenlänge 2·√((2π·10)² + 5²)
  const hx = (await k.anfrage("kurve", { def: { art: "helix", basis: [0, 0, 0], achse: [0, 0, 1], radius: 10, steigung: 5, windungen: 2 } })).kurve;
  const iHx = await k.anfrage("info", { handle: hx });
  const sollLen = 2 * Math.hypot(2 * Math.PI * 10, 5);
  assert.equal(iHx.kanten.length, 1, "Helix besteht aus 1 Kante");
  assert.ok(nahe(iHx.kanten[0].laenge, sollLen, 1e-3), `Helix-Länge ${iHx.kanten[0].laenge} vs ${sollLen}`);

  // 4. Auf Zylinder wickeln (Prägen & Gravieren inkl. Innenloch)
  const zyl = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 15, hoehe: 20 } })).koerper;
  const konturen: [number, number][][] = [
    [[0, 4], [10, 4], [10, 10], [0, 10]],
    [[3, 6], [7, 6], [7, 8], [3, 8]],
  ];
  const wNeu = (await k.anfrage("aufwickeln", { zylinder: { basis: [0, 0, 0], achse: [0, 0, 1], radius: 15 }, konturen, tiefe: 2, modus: "neu" })).koerper;
  const iwNeu = await k.anfrage("info", { handle: wNeu });
  const sollNeu = 0.5 * (17 * 17 - 15 * 15) * ((10 / 15) * 6 - (4 / 15) * 2);
  assert.ok(iwNeu.gueltig && nahe(iwNeu.volumen, sollNeu, 1e-3), `aufwickeln neu V=${iwNeu.volumen} vs ${sollNeu}`);

  const wVer = (await k.anfrage("aufwickeln", { koerper: zyl, zylinder: { basis: [0, 0, 0], achse: [0, 0, 1], radius: 15 }, konturen, tiefe: 2, modus: "vereinen" })).koerper;
  const iwVer = await k.anfrage("info", { handle: wVer });
  assert.ok(iwVer.gueltig && nahe(iwVer.volumen, Math.PI * 225 * 20 + sollNeu, 1e-2), `aufwickeln vereinen V=${iwVer.volumen}`);

  const wAbz = (await k.anfrage("aufwickeln", { koerper: zyl, zylinder: { basis: [0, 0, 0], achse: [0, 0, 1], radius: 15 }, konturen, tiefe: -2, modus: "abziehen" })).koerper;
  const iwAbz = await k.anfrage("info", { handle: wAbz });
  const sollAbz = 0.5 * (15 * 15 - 13 * 13) * ((10 / 15) * 6 - (4 / 15) * 2);
  assert.ok(iwAbz.gueltig && nahe(iwAbz.volumen, Math.PI * 225 * 20 - sollAbz, 1e-2), `aufwickeln abziehen V=${iwAbz.volumen}`);

  // Fehlerfälle
  await assert.rejects(() => k.anfrage("kurve", { def: { art: "ellipse", mitte: [0, 0, 0], normale: [0, 0, 1], xAchse: [1, 0, 0], a: 0, b: 5 } }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
  await assert.rejects(() => k.anfrage("aufwickeln", { zylinder: { basis: [0, 0, 0], achse: [0, 0, 1], radius: 15 }, konturen: [], tiefe: 2 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
});

await test("Blech-Kernops (blechFlansch & blechAbwickeln): analytisches Volumen, gestreckte Länge mit K-Faktor & Loch-Erhalt", async () => {
  // Basisblech 60 × 40 × 2 mm auf Z = 0..2
  const blech = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [60, 40, 2] } })).koerper;
  const info0 = await k.anfrage("info", { handle: blech });
  // Obere Kante bei X = 60, Z = 2, Länge 40
  const kanteRechts = info0.kanten.find((e) => e.typ === "linie" && Math.abs(e.mitte[0] - 60) < 1e-4 && Math.abs(e.mitte[2] - 2) < 1e-4 && Math.abs(e.laenge - 40) < 1e-4);
  assert.ok(kanteRechts, "Kante rechts (X=60, Z=2) gefunden");

  // 1) 90°-Flansch außen (R_i = 2 mm, s = 2 mm, gerade Schenkellänge = 20 mm)
  const lWinkel = (await k.anfrage("blechFlansch", { koerper: blech, kante: kanteRechts.tag, laenge: 20, winkel: 90, radius: 2, position: "biegungAussen" })).koerper;
  const infoL = await k.anfrage("info", { handle: lWinkel });
  // Analytisches Volumen: Basis (60*40*2 = 4800) + 90°-Bogen (pi/4 * (4^2 - 2^2) * 40 = 120*pi) + Schenkel (20*2*40 = 1600)
  const sollVolL = 60 * 40 * 2 + (Math.PI / 4) * (16 - 4) * 40 + 20 * 2 * 40;
  assert.ok(infoL.gueltig && nahe(infoL.volumen, sollVolL, 0.5), `L-Winkel Volumen=${infoL.volumen} vs ${sollVolL}`);
  assert.ok(nahe(infoL.max[0], 64, 0.05), `L-Winkel maxX=${infoL.max[0]} erwartet 64`);
  assert.ok(nahe(infoL.max[2], 24, 0.05), `L-Winkel maxZ=${infoL.max[2]} erwartet 24`);

  // 2) Bohrung Ø 6 mm quer durch den abgekanteten 90°-Schenkel (bei Y=20, Z=14)
  const bohrer = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [55, 20, 14], achse: [1, 0, 0], radius: 3, hoehe: 15 } })).koerper;
  const lGelocht = (await k.anfrage("boolean", { art: "abziehen", ziel: lWinkel, werkzeuge: [bohrer] })).koerper;

  // 3) Abwicklung mit K = 0.44 und 3D-Flachkörper
  const kF = 0.44;
  const abw = await k.anfrage("blechAbwickeln", { koerper: lGelocht, kFaktor: kF, alsKoerper: true });
  const sollBA = (Math.PI / 2) * (2 + kF * 2); // ~4.52389 mm
  const sollGesamt = 60 + sollBA + 20; // ~84.52389 mm
  assert.ok(nahe(abw.dicke, 2, 1e-3), `Abwicklung Dicke=${abw.dicke}`);
  assert.equal(abw.biegelinien.length, 1, "genau 1 Biegelinie");
  assert.ok(nahe(abw.biegelinien[0].winkel, 90, 0.1), `Biegewinkel=${abw.biegelinien[0].winkel}`);
  assert.ok(nahe(abw.biegelinien[0].radius, 2, 1e-2), `Biegeradius=${abw.biegelinien[0].radius}`);
  assert.ok(nahe(abw.biegelinien[0].gestreckteLaenge, sollBA, 0.02), `BA=${abw.biegelinien[0].gestreckteLaenge} vs ${sollBA}`);
  assert.equal(abw.loecher.length, 1, "Bohrung im abgekanteten Schenkel bleibt als Loch in der Abwicklung erhalten");
  const lang = Math.max(abw.breite, abw.hoehe);
  const breit = Math.min(abw.breite, abw.hoehe);
  assert.ok(nahe(lang, sollGesamt, 0.05), `Abwicklung Länge=${lang} vs ${sollGesamt}`);
  assert.ok(nahe(breit, 40, 0.05), `Abwicklung Breite=${breit} vs 40`);
  assert.ok(abw.koerper !== undefined, "3D-Flachkörper erzeugt");
  const infoFlach = await k.anfrage("info", { handle: abw.koerper! });
  const sollVolFlach = (sollGesamt * 40 - Math.PI * 9) * 2;
  assert.ok(infoFlach.gueltig && nahe(infoFlach.volumen, sollVolFlach, 2.0), `Flachkörper V=${infoFlach.volumen} vs ${sollVolFlach}`);

  // 4) Flansch innen bündig + Biegung nach unten (−90°)
  const kanteLinks = info0.kanten.find((e) => e.typ === "linie" && Math.abs(e.mitte[0]) < 1e-4 && Math.abs(e.mitte[2] - 2) < 1e-4 && Math.abs(e.laenge - 40) < 1e-4);
  assert.ok(kanteLinks, "Kante links gefunden");
  const lInnen = (await k.anfrage("blechFlansch", { koerper: blech, kante: kanteLinks.tag, laenge: 15, winkel: -90, radius: 2, position: "innen" })).koerper;
  const infoIn = await k.anfrage("info", { handle: lInnen });
  assert.ok(infoIn.gueltig && nahe(infoIn.min[0], 0, 0.05), `Innen-Flansch bleibt bündig bei X=0 (minX=${infoIn.min[0]})`);
  const abwUnten = await k.anfrage("blechAbwickeln", { koerper: lInnen, kFaktor: 0.44 });
  assert.equal(abwUnten.biegelinien.length, 1);
  assert.ok(nahe(abwUnten.biegelinien[0].winkel, -90, 0.1), `Biegung nach unten Winkel=${abwUnten.biegelinien[0].winkel}`);

  // Fehlerfälle
  await assert.rejects(() => k.anfrage("blechFlansch", { koerper: blech, kante: 987654321, laenge: 10 }), (e: { code?: string }) => e.code === "nicht_gefunden");
  await assert.rejects(() => k.anfrage("blechAbwickeln", { koerper: blech, kFaktor: 1.5 }), (e: { code?: string }) => e.code === "ungueltige_eingabe");
});

await alleBeenden();
if (nurBeiwerk.size) console.log(`\nNicht gewertet – nur Netz oder Kennzeichen einer Eingabe sind anders: ${[...nurBeiwerk].map(([was, n]) => `${was} ×${n}`).join(", ")}`);
if (veraendert.length) {
  // Dieselbe Anfrage am selben Handle (eine Vorschau, die ihr Profil mit jedem Aufruf wachsen lässt) steht einmal da
  const gruppen = new Map<string, string[]>();
  for (const m of new Set(veraendert)) gruppen.set(m.split("\n")[0], [...(gruppen.get(m.split("\n")[0]) ?? []), m]);
  const zeilen = [...gruppen.values()].map((g) => (g.length === 1 ? g[0] : `${g[0]}\n    … und ${g.length - 1}-mal mehr, zuletzt\n${g[g.length - 1].split("\n").slice(1).join("\n")}`));
  console.error(`\n✗ ${veraendert.length} Anfrage(n) haben einen Eingabekörper verändert (Kern: ${kernArt}):\n  ${zeilen.join("\n  ")}`);
  process.exit(1);
}
console.log(`\nAlle ${bestanden} Vertrags-Tests bestanden (Kern: ${kernArt}${ueberPort ? " über PortKern" : ""}${UNVERAENDERT ? `, Eingaben unverändert${GENAU ? " – Zeichen für Zeichen" : ""}` : ""}).`);
console.log(`Gesamtzeit ${zeiten.reduce((s, [, ms]) => s + ms, 0).toFixed(0)} ms`);
process.exit(0);
