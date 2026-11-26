// Ausschnitt (früher Passprobe) und Box-Schnitt (werkzeuge/boxschnitt.ts): rein und gegen den Kern
// wie vom Nutzer bzw. per Fern bedient, dazu die Skript-Beispiele über den Fern-Verteiler. Sollwerte analytisch.
//   1. Platte 40×40×10 mit Bohrung Ø 6 mittig, Stelle Lochrand, Box 14 × 14 × 12 um die Lochachse → 14·14·10 − 9π·10
//   2. zwei sich berührende Körper → zwei Stücke
//   3. leere Box → Ablehnung „Box trifft keinen Körper“
//   4. die Stücke liegen bei x ≥ x_max + 15
//   node scripts/ausschnitt-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { hilfslinien, vorschauKoerper, vorschauMatrix } from "../src/app/hilfen.ts";
import { projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { k, kernSetzen, laden, neu, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, type Anforderung, type Antwort, anforderung, anforderungsTasten, antworten, belegteHandles, infoZeilen, type LaufErgebnis, meldung, naechsteAnforderung, type Quelle, starten } from "../src/befehle/rahmen.ts";
import { befehl, skriptSetzen } from "../src/befehle/register.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis, SkriptHilfe } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import type { Handle, Info, KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import { netzDienstSetzen } from "../src/netz/dienst.ts";
import { ausfuehren as netzAusfuehren } from "../src/netz/logik.ts";
import { manifoldLaden } from "../src/netz/manifold.ts";
import { netzObjekt } from "../src/netz/objekte.ts";
import { LEERE_AUSWAHL, mitObjekt, neueId, type SzObjekt } from "../src/szene/szene.ts";
import {
  ABSTAND,
  ablage,
  AUSSCHNITT_SKRIPT,
  AUSSCHNITTE_ENTFERNEN_SKRIPT,
  BEFEHL,
  BEFEHL_ENTFERNEN,
  type Box,
  boxAusKlick,
  boxMitteXY,
  boxNetz,
  FANG_FILTER,
  flaecheAmPunkt,
  gleicheMasse,
  GRUPPE_NAME,
  kandidaten,
  type Koerper,
  KLEINSTE_KANTE,
  LUECKE,
  quellPlan,
  quelleGeo,
  RAND_VORGABE,
  randOptionen,
} from "../src/werkzeuge/ausschnitt-plan.ts";
import { ausschnittAnmelden, ausschnittHaken } from "../src/werkzeuge/ausschnitt.ts";
import { achsFlaechen, boxSchneiden, ebenenFang, EPS_BAND, inWelt, mitEbene, ueberlappt, versetzt, WIEDERHOL_VERSATZ } from "../src/werkzeuge/boxschnitt.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden, EINS, matMal, verschiebung } from "../src/werkzeuge/mathe.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
// Netz-Kern ohne Worker (Node): dieselbe Logik direkt
netzDienstSetzen({ anfrage: async (art, daten) => (await netzAusfuehren(art, daten as never, () => manifoldLaden())).ergebnis as never } as Parameters<typeof netzDienstSetzen>[0] & object);
katalogAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/export.ts")).exportAnmelden();
(await import("../src/werkzeuge/bohrung.ts")).bohrungAnmelden();
ausschnittAnmelden();
skriptSetzen(BEFEHL, AUSSCHNITT_SKRIPT);
skriptSetzen(BEFEHL_ENTFERNEN, AUSSCHNITTE_ENTFERNEN_SKRIPT);
methodenSzeneAnmelden();
methodenBefehlAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (a: number, b: number, rel = 1e-6) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * rel);
const naheVec = (a: readonly number[], b: readonly number[], tol = 1e-6) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= tol);
const boxGleich = (a: Box, b: Box, tol = 1e-6) => naheVec(a.min, b.min, tol) && naheVec(a.max, b.max, tol);
const B = (min: Vec3, max: Vec3): Box => ({ min, max });

// ══ Rein ═════════════════════════════════════════════════════════════════════════════════════════════════

await test("Katalog: bearbeiten.ausschnitt (Taste P) und ausschnitteEntfernen (nur Suche); die Passprobe gibt es nicht mehr", () => {
  assert.equal(befehl(BEFEHL)?.name, "Ausschnitt");
  assert.equal(befehl(BEFEHL_ENTFERNEN)?.nichtInLeiste, true);
  assert.equal(befehl("druck.passprobe"), undefined);
  assert.equal(befehl("druck.passprobenEntfernen"), undefined);
  assert.deepEqual(randOptionen(), [3, 4, 5.5, 8, 10]);
  assert.deepEqual([RAND_VORGABE, KLEINSTE_KANTE, ABSTAND, LUECKE], [4, 1.8, 6, 15]);
});

// Info-Attrappe: Ebenen als Flächen (Normale nach außen)
const eben = (tag: number, z: number, nz: 1 | -1, flaeche: number) => ({ tag, typ: "eben" as const, flaeche, mitte: [0, 0, z] as Vec3, ebene: { ursprung: [0, 0, z] as Vec3, normale: [0, 0, nz] as Vec3, xRichtung: [1, 0, 0] as Vec3 } });

await test("Ebenen-Fang mit Seitenbedingung und ε-Band (rein); quellPlan fängt mit Mindestwand 0,9 / Z 1", () => {
  const boden = { tag: 1, achse: 2 as const, wert: 2, aussen: 1 as const, flaeche: 400 }; // Taschenboden, Material darunter
  const wahl = { fangXY: 1, fangZ: 1 };
  const box = (z0: number, z1 = 13) => B([5, 5, z0], [35, 35, z1]);
  assert.equal(ebenenFang(box(1.5), [boden], wahl).box.min[2], 2); // Boden z = 2, Ebene 1,5 → 2,0
  assert.equal(ebenenFang(box(0.5), [boden], wahl).box.min[2], 0.5); // d 1,5 ≥ Fang 1 → bleibt
  assert.equal(ebenenFang(box(1.5), [{ ...boden, aussen: -1 }], wahl).box.min[2], 1.5); // Außennormale aus der Box heraus
  const oben = (z1: number) => ebenenFang(B([5, 5, -1], [35, 35, z1]), [boden], wahl);
  assert.equal(oben(2.004).box.max[2], 2); // ε-Band
  assert.deepEqual(oben(2.004).gefangen.map((g) => g.art), ["eps"]);
  assert.equal(oben(2.02).box.max[2], 2.02); // außerhalb ε
  assert.equal(ebenenFang(box(1.5), [boden], { ...wahl, koerper: B([0, 0, 1.6], [40, 40, 10]) }).box.min[2], 1.5);
  assert.equal(ebenenFang(B([5, 5, 1.5], [35, 35, 2.5]), [boden], wahl).box.min[2], 1.5);
  assert.equal(ebenenFang(box(1.5), [{ ...boden, huelle: B([50, 50, 2], [60, 60, 2]) }], wahl).box.min[2], 1.5);
  assert.deepEqual(versetzt(B([0, 0, 0], [1, 1, 1]), [false, true, false, false, true, false]).min, [-WIEDERHOL_VERSATZ, -WIEDERHOL_VERSATZ, 0]);
  assert.equal(EPS_BAND, 0.01);
  assert.ok(ueberlappt(B([0, 0, 0], [1, 1, 1]), B([0.5, 0.5, 0.5], [2, 2, 2])) && !ueberlappt(B([0, 0, 0], [1, 1, 1]), B([1, 0, 0], [2, 1, 1])));
  assert.deepEqual(mitEbene(B([0, 0, 0], [1, 1, 1]), 5, 7).max, [1, 1, 7]);
  assert.deepEqual(achsFlaechen({ flaechen: [eben(4, 3, -1, 9)] }).map((f) => [f.achse, f.wert, f.aussen]), [[2, 3, -1]]);
  // quellPlan: Taschenboden z = 2 – eine Unterkante bei 1,6 (0,4 darunter < Fang Z 1) wird auf 2 gefangen
  const q = quelleGeo("t", "Tasche", { min: [0, 0, 0], max: [40, 40, 10], volumen: 10400, flaechen: [eben(1, 0, -1, 1600), eben(2, 10, 1, 1200), eben(3, 2, 1, 400)] });
  assert.equal(quellPlan(B([5, 5, 1.6], [35, 35, 13.6]), q).box.min[2], 2);
  assert.equal(quellPlan(B([5, 5, 0.6], [35, 35, 13.6]), q).box.min[2], 0.6);
});

await test("boxAusKlick (rein): Zylinder, Lochrand (Fang „Zentrum“, 1,2 mm daneben, Kreiskante), Fläche geklemmt, Platzierung, Klick ins Leere", () => {
  // Platte 40×40×10 mit Bohrung r 1,75 bei (20, 20): Deckfläche, Zylinder (achse.punkt am Werkzeugfuß z −1!), Kreise z 0/10
  const info = {
    flaechen: [
      eben(1, 10, 1, 1590),
      { tag: 2, typ: "zylinder" as const, flaeche: 110, mitte: [20, 20, 5] as Vec3, achse: { punkt: [20, 20, -1] as Vec3, richtung: [0, 0, 1] as Vec3, radius: 1.75 } },
    ],
    kanten: [
      { tag: 10, typ: "kreis" as const, laenge: 11, a: [21.75, 20, 10] as Vec3, b: [21.75, 20, 10] as Vec3, mitte: [18.25, 20, 10] as Vec3, kreis: { mitte: [20, 20, 10] as Vec3, normale: [0, 0, 1] as Vec3, radius: 1.75 } },
      { tag: 11, typ: "kreis" as const, laenge: 11, a: [21.75, 20, 0] as Vec3, b: [21.75, 20, 0] as Vec3, mitte: [18.25, 20, 0] as Vec3, kreis: { mitte: [20, 20, 0] as Vec3, normale: [0, 0, -1] as Vec3, radius: 1.75 } },
    ],
  };
  const netz = { positionen: new Float32Array([0, 0, 10, 40, 0, 10, 40, 40, 10, 0, 40, 10]), indizes: new Uint32Array([0, 1, 2, 0, 2, 3]), flaechen: [{ tag: 1, start: 0, anzahl: 6 }], kanten: [] };
  const q = { info, platzierung: [...EINS], netz };
  const soll = B([14.25, 14.25, -4], [25.75, 25.75, 14]);
  const zyl = boxAusKlick({ p: [21.75, 20, 5], tag: 2 }, q, 4);
  assert.ok(boxGleich(zyl.box, soll), JSON.stringify(zyl.box));
  assert.equal(zyl.art, "zylinder");
  assert.ok(boxGleich(boxAusKlick({ p: [20, 20, 10], fang: "Zentrum", tag: 1 }, q, 4).box, soll), "Fang Zentrum auf der Deckfläche");
  assert.ok(boxGleich(boxAusKlick({ p: [20 + 1.75 + 1.2, 20, 10], tag: 1 }, q, 4).box, soll), "1,2 mm neben dem Lochrand");
  assert.ok(boxGleich(boxAusKlick({ p: [20, 20, 10], tag: 10 }, q, 4).box, soll), "Kreiskante getroffen");
  const daneben = boxAusKlick({ p: [24.75, 20, 10], tag: 1 }, q, 4); // 3 mm neben dem Rand → Deckfläche, auf 40 geklemmt
  assert.equal(daneben.art, "flaeche");
  assert.ok(boxGleich(daneben.box, B([4.75, 0, 6], [44.75, 40, 14])), JSON.stringify(daneben.box));
  assert.equal(boxAusKlick({ p: [20 + 1.75 + 1.2, 20, 10], tag: 1, naehe: false }, q, 4).art, "flaeche");
  assert.deepEqual(FANG_FILTER, ["Zentrum", "Raster"]);
  const v = boxAusKlick({ p: [121.75, 20, 5], tag: 2 }, { ...q, platzierung: verschiebung([100, 0, 0]) }, 4);
  assert.ok(boxGleich(v.box, B([114.25, 14.25, -4], [125.75, 25.75, 14])), JSON.stringify(v.box));
  assert.ok(boxGleich(boxMitteXY(soll, [100, 10, 77]), B([94.25, 4.25, -4], [105.75, 15.75, 14])));
  // ohne Fläche und Kante: Punkt ± Rand
  assert.ok(boxGleich(boxAusKlick({ p: [5, 5, 5] }, { info: { flaechen: [], kanten: [] }, platzierung: [...EINS] }, 4).box, B([1, 1, 1], [9, 9, 9])));
});

await test("flaecheAmPunkt: Tag passt nicht zum Punkt → die Fläche unter dem Punkt; Kante behält den Vorrang; daneben null", () => {
  const netz = {
    positionen: new Float32Array([0, 0, 10, 40, 0, 10, 40, 40, 10, 0, 40, 10, 0, 0, 0, 40, 0, 0]),
    indizes: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 1, 4, 1, 0]),
    flaechen: [{ tag: 1, start: 0, anzahl: 6 }, { tag: 2, start: 6, anzahl: 6 }],
    toleranz: 0.01,
  };
  assert.equal(flaecheAmPunkt([5, 5, 10], netz, [...EINS], 2), 1);
  assert.equal(flaecheAmPunkt([5, 5, 10], netz, [...EINS]), 1);
  assert.equal(flaecheAmPunkt([5, 0, 10], netz, [...EINS], 2), 2);
  assert.equal(flaecheAmPunkt([5, 0.03, 5], netz, [...EINS]), 2);
  assert.equal(flaecheAmPunkt([5, 5, 30], netz, [...EINS], 1), null);
  assert.equal(flaecheAmPunkt([105, 5, 10], netz, verschiebung([100, 0, 0]), 2), 1);
});

await test("Ablage: Reihe ab Szene x_max + 15, vorn bündig, Abstand 6, auf dem Boden, nicht gedreht (Einbaulage)", () => {
  const szene = B([0, 0, 0], [40, 40, 22]);
  const stuecke = [{ id: "a", box: B([10, 0, 15], [30, 2, 20]) }, { id: "b", box: B([10, 0, 17], [30, 8, 22]) }];
  const m = ablage(szene, stuecke);
  const h = stuecke.map((s, i) => B(anwenden(m[i], s.box.min), anwenden(m[i], s.box.max)));
  assert.ok(nahe(h[0].min[0], 55) && nahe(h[0].min[1], 0) && nahe(h[0].min[2], 0) && nahe(h[1].min[2], 0));
  assert.ok(nahe(h[1].min[0] - h[0].max[0], 6), "Abstand zwischen den Stücken");
  for (const x of m) assert.deepEqual(x.slice(0, 12), [...EINS].slice(0, 12), "reine Verschiebung");
});

await test("Werte gleich der aktuellen Box (±0,005) gelten als fertig; Box-Netz geschlossen (12 Dreiecke)", () => {
  const b = B([0, 0, 0], [19.5, 19.5, 14]);
  assert.ok(gleicheMasse([19.5, 19.5, 14], b) && gleicheMasse([19.504, 19.5, 13.996], b) && gleicheMasse([19.5], b));
  assert.ok(!gleicheMasse([19.51, 19.5, 14], b) && !gleicheMasse([], b) && !gleicheMasse([20], b));
  const bn = boxNetz(B([0, 0, 0], [2, 3, 4]));
  assert.equal(bn.indizes.length, 36);
  // Volumen über den Divergenzsatz = 24 (Normalen außen)
  let v = 0;
  for (let t = 0; t < 36; t += 3) {
    const [a, b2, c] = [0, 1, 2].map((j) => [0, 1, 2].map((i) => bn.positionen[bn.indizes[t + j] * 3 + i]));
    v += (a[0] * (b2[1] * c[2] - b2[2] * c[1]) - a[1] * (b2[0] * c[2] - b2[2] * c[0]) + a[2] * (b2[0] * c[1] - b2[1] * c[0])) / 6;
  }
  assert.ok(nahe(v, 24), String(v));
});

// ══ Kern ═════════════════════════════════════════════════════════════════════════════════════════════════

const K = () => k();
const quader = async (ecke: Vec3, groesse: Vec3) => (await K().anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
const zylinder = async (basis: Vec3, achse: Vec3, radius: number, hoehe: number) => (await K().anfrage("primitiv", { def: { art: "zylinder", basis, achse, radius, hoehe } })).koerper;
const bool = async (art: "vereinen" | "abziehen" | "schneiden", ziel: Handle, ...werkzeuge: Handle[]) => (await K().anfrage("boolean", { art, ziel, werkzeuge })).koerper;
const info = (h: Handle): Promise<Info> => K().anfrage("info", { handle: h });

function einfuegen(name: string, handle: Handle, extra: Partial<Koerper> = {}): string {
  const id = neueId();
  const o: Koerper = { id, name, art: "koerper", handle, platzierung: [...EINS], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...extra };
  uebernehmen(`Test: ${name}`, { szene: mitObjekt(zustand.peek().szene, o), auswahl: LEERE_AUSWAHL });
  return id;
}
const waehlen = (objekte: string[]) => uebernehmen("Auswahl", { szene: zustand.peek().szene, auswahl: { objekte, teile: [] } }, true);
const gruppeId = () => zustand.peek().szene.gruppen.find((g) => g.name === GRUPPE_NAME)?.id;
const stuecke = () => [...zustand.peek().szene.objekte.values()].filter((o): o is Extract<SzObjekt, { art: "koerper" | "netz" }> => (o.art === "koerper" || o.art === "netz") && o.gruppe !== undefined && o.gruppe === gruppeId());
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as Koerper;

interface Lauf {
  ende: Promise<LaufErgebnis>;
  f: Anforderung | null;
  quelle: Quelle;
}
async function starte(quelle: Quelle = "fern", id = BEFEHL): Promise<Lauf> {
  meldung.value = null;
  const ende = starten(id, { quelle });
  return { ende, f: await naechsteAnforderung(null, 60_000), quelle };
}
async function sag(l: Lauf, ...as: Antwort[]): Promise<Anforderung | null> {
  for (const a of as) {
    const f = l.f;
    assert.ok(f, `keine offene Frage für ${JSON.stringify(a)}`);
    if (l.quelle === "fern") f.beantworten(a);
    else assert.ok(antworten(a));
    l.f = await naechsteAnforderung(f, 60_000);
  }
  return l.f;
}
const punktA = (p: Vec3, extra: { objekt?: string; tag?: number; fang?: string } = {}): Antwort => ({ art: "punkt", punkt: { p, ...extra } });
const werteA = (...werte: number[]): Antwort => ({ art: "werte", werte });
const wahlA = (gruppe: string | undefined, wert: string): Antwort => ({ art: "wahl", wert, ...(gruppe !== undefined && { gruppe }) });
const FERTIG: Antwort = { art: "fertig" };
// Box per Fern-Punkt + Maße: Mitte und Größe
const boxA = (min: Vec3, max: Vec3): Antwort[] => [punktA([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]), werteA(max[0] - min[0], max[1] - min[1], max[2] - min[2])];
const infoText = (f: Anforderung | null) => infoZeilen(f?.info).map((z) => (z.name ? `${z.name}: ${z.wert}` : z.wert)).join("\n");
const abgelehnt = (f: Anforderung | null) => f?.abgelehnt?.grund ?? "";
async function fertigUndStuecke(l: Lauf): Promise<{ r: LaufErgebnis; stuecke: Koerper[] }> {
  assert.equal(await sag(l, FERTIG), null, "nach fertig keine Frage mehr");
  const r = await l.ende;
  assert.equal(r.status, "fertig", JSON.stringify(r));
  return { r, stuecke: zustand.peek().auswahl.objekte.map(objekt) };
}
// Volumen und Welt-Hülle eines Szenenobjekts (Hülle aus der Info des eingebackenen Shapes – exakt auch gedreht)
async function welt(o: Koerper): Promise<{ v: number; box: Box; i: Info }> {
  const h = (await K().anfrage("einbacken", { handle: o.handle, matrix: o.platzierung })).handle;
  const i = await info(h);
  return { v: i.volumen, box: B(i.min, i.max), i };
}
const vorschauVolumen = async () => {
  const h = vorschauKoerper.peek();
  assert.ok(h !== null, "keine Vorschau");
  return (await info(h)).volumen;
};

async function platteMitLoch(r = 1.75, hoehe = 10): Promise<{ id: string; zyl: number; oben: number; rand: number }> {
  const h = await bool("abziehen", await quader([0, 0, 0], [40, 40, hoehe]), await zylinder([20, 20, -1], [0, 0, 1], r, hoehe + 2));
  const i = await info(h);
  const rand = i.kanten.find((e) => e.kreis && Math.abs(e.kreis.mitte[2] - hoehe) < 1e-9)!.tag;
  return { id: einfuegen("Platte", h), zyl: i.flaechen.find((f) => f.typ === "zylinder")!.tag, oben: i.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99 && Math.abs(f.ebene.ursprung[2] - hoehe) < 1e-9)!.tag, rand };
}

// ── Box-Schnitt im Kern ──
await test("boxSchneiden: Volumen exakt, leer = null, Wiederholversuch +0,05 (Haken), zweimal gescheitert wirft; inWelt", async () => {
  neu();
  const w = await quader([0, 0, 0], [40, 40, 40]);
  const r = await boxSchneiden(K(), w, B([10, 10, 10], [30, 30, 30]));
  assert.ok(r.handle && nahe(r.info.volumen, 8000) && !r.wiederholt);
  const leer = await boxSchneiden(K(), w, B([50, 50, 50], [60, 60, 60]));
  assert.deepEqual([leer.handle, leer.info.koerper, leer.info.volumen], [null, 0, 0]);
  const fehler = () => Object.assign(new Error("Test"), { code: "geometrie_fehlgeschlagen" });
  const z = await boxSchneiden(K(), w, B([10, 10, -5], [30, 30, 30]), { fest: [false, false, false, false, true, false], vorVersuch: (n) => { if (n === 0) throw fehler(); } });
  assert.ok(z.wiederholt && nahe(z.info.volumen, 20.1 * 20.1 * 30.05), String(z.info.volumen));
  await assert.rejects(boxSchneiden(K(), w, B([10, 10, 10], [30, 30, 30]), { vorVersuch: () => { throw fehler(); } }), (e: { code?: string }) => e.code === "geometrie_fehlgeschlagen");
  assert.equal(await inWelt(K(), w, [...EINS]), w);
  const v = await inWelt(K(), w, verschiebung([100, 0, 0]));
  assert.notEqual(v, w);
  assert.deepEqual((await info(v)).min.map((x) => Math.round(x * 1e6) / 1e6), [100, 0, 0]);
});

// ── Ausschnitt ──
await test("Spec 1: Platte 40×40×10 mit Bohrung Ø 6, Klick auf den Lochrand, Box 14 × 14 × 12 um die Lochachse → 14·14·10 − 9π·10 = 1677,26", async () => {
  neu();
  const p = await platteMitLoch(3);
  const l = await starte("nutzer");
  assert.deepEqual(l.f!.fang, ["Zentrum", "Raster"]);
  let f = await sag(l, punktA([23, 20, 10], { objekt: p.id, tag: p.rand }));
  assert.match(f!.hinweis, /^Ausschnitt 14 × 14 × 18 mm/); // Auto-Box: quer 2·(3 + 4), längs 10 + 2·4
  f = await sag(l, werteA(14, 14, 12));
  assert.match(f!.hinweis, /^Ausschnitt 14 × 14 × 12 mm/);
  assert.match(infoText(f), /Platte: 1,68 cm³/);
  assert.doesNotThrow(() => anforderungsTasten(f!));
  const { r, stuecke: [s] } = await fertigUndStuecke(l);
  assert.deepEqual(r.schritte, ["Ausschnitt (1 Teil)"]);
  const w = await welt(s);
  assert.ok(nahe(w.v, 14 * 14 * 10 - 9 * Math.PI * 10, 1e-6), String(w.v));
  istNahe1677(w.v);
  assert.deepEqual([s.name, s.druckbar, s.erzeuger, s.art], ["Ausschnitt 1 · Platte", true, undefined, "koerper"]);
  const g = zustand.peek().szene.gruppen.find((x) => x.id === s.gruppe);
  assert.deepEqual([g?.name, g?.offen], [GRUPPE_NAME, false]);
  assert.deepEqual(objekt(p.id).platzierung, EINS, "Original unverändert");
  assert.match(meldung.peek()?.text ?? "", /^Ausschnitt: 1 Teil · 1,68 cm³/);
});
function istNahe1677(v: number) {
  assert.ok(Math.abs(v - 1677.26) < 0.005, `${v} ≠ 1677,26`);
}

await test("Spec 2/4: zwei sich berührende Körper → zwei Stücke, in einer Reihe bei x ≥ x_max + 15, vorn bündig, auf dem Boden, ein Schritt", async () => {
  neu();
  einfuegen("Links", await quader([0, 0, 0], [20, 40, 10]));
  einfuegen("Rechts", await quader([20, 0, 0], [20, 40, 10]));
  const l = await starte();
  const f = await sag(l, ...boxA([10, 10, -1], [30, 30, 11]));
  assert.match(infoText(f), /Getroffen: Links, Rechts/);
  assert.doesNotMatch(infoText(f), /überschneiden/);
  assert.ok(nahe(await vorschauVolumen(), 4000));
  const { r, stuecke: ss } = await fertigUndStuecke(l);
  assert.deepEqual(r.schritte, ["Ausschnitt (2 Teile)"]);
  assert.deepEqual(ss.map((s) => s.name), ["Ausschnitt 1 · Links", "Ausschnitt 1 · Rechts"]);
  const [a, b] = await Promise.all(ss.map(welt));
  assert.ok(nahe(a.v, 2000) && nahe(b.v, 2000));
  assert.ok(a.box.min[0] >= 40 + 15 - 1e-6 && nahe(a.box.min[0], 55), `x ${a.box.min[0]}`);
  assert.ok(nahe(b.box.min[0] - a.box.max[0], 6), "Abstand 6");
  assert.ok(nahe(a.box.min[1], 0) && nahe(a.box.min[2], 0) && nahe(b.box.min[2], 0));
  for (const s of ss) assert.deepEqual(s.platzierung.slice(0, 12), [...EINS].slice(0, 12), "Einbaulage (nicht gedreht)");
});

await test("Spec 3: leere Box → „Box trifft keinen Körper“ (Info, Enter lehnt ab); Box zu klein; Klick ins Leere in Frage 1 = Box um den Punkt", async () => {
  neu();
  einfuegen("Quader", await quader([0, 0, 0], [40, 40, 10]));
  const vorher = zustand.peek();
  const l = await starte();
  let f = await sag(l, punktA([300, 300, 5]));
  assert.equal(abgelehnt(f), "");
  assert.match(infoText(f), /Warnung: Box trifft keinen Körper – Stelle anklicken oder Maße ändern/);
  assert.deepEqual([vorschauKoerper.peek(), hilfslinien.peek().length], [null, 6]);
  assert.equal(abgelehnt(await sag(l, FERTIG)), "Box trifft keinen Körper");
  f = await sag(l, punktA([20, 20, 5]));
  assert.match(abgelehnt(await sag(l, werteA(1, 1, 1))), /kleiner als 2 × Mindestwand \(1,8 mm\)/);
  abbrechen();
  await l.ende;
  const ln = await starte("nutzer");
  const g = await sag(ln, punktA([0, 0, 50]));
  assert.equal(abgelehnt(g), "");
  assert.match(g!.hinweis, /^Ausschnitt 25 × 25 × 15 mm/);
  abbrechen();
  await ln.ende;
  assert.equal(zustand.peek(), vorher, "kein Schritt");
  assert.notEqual(meldung.peek()?.art, "fehler");
});

await test("Zerfall: U-Form, Box [−1,41]×[−1,11]×[−1,10] → V 2000, „zerfällt in 2 Teile“; H → Box-Z [−1; 21]", async () => {
  neu();
  einfuegen("U", await bool("abziehen", await quader([0, 0, 0], [40, 10, 20]), await quader([10, -1, -1], [20, 12, 16])));
  const l = await starte();
  let f = await sag(l, ...boxA([-1, -1, -1], [41, 11, 10]));
  const vi = await info(vorschauKoerper.peek()!);
  assert.ok(nahe(vi.volumen, 2000) && vi.koerper === 2);
  assert.match(infoText(f), /„U“ zerfällt in 2 Teile/);
  assert.doesNotMatch(infoText(f), /schwebt|Brim|Elefantenfuß|\d g\b/);
  f = await sag(l, wahlA(undefined, "hoehe"));
  assert.deepEqual(f!.felder.map((x) => x.wert), [42, 12, 22]);
  abbrechen();
  await l.ende;
});

await test("Überschneidung zweier Körper wird gemeldet (Würfel ineinander 10 × 10 × 10 überlappen 2 × 10 × 10)", async () => {
  neu();
  einfuegen("A", await quader([0, 0, 0], [10, 10, 10]));
  einfuegen("B", await quader([8, 0, 0], [10, 10, 10]));
  const l = await starte();
  const f = await sag(l, ...boxA([-1, -1, -1], [19, 11, 11]));
  assert.match(infoText(f), /„A“ und „B“ überschneiden sich \(200 mm³\)/);
  abbrechen();
  await l.ende;
});

await test("Maximale Kante 40: Quader 200 × 20 × 10, Klick auf die Deckfläche bei x = 50 → 40 · 20 · 4 = 3200", async () => {
  neu();
  const h = await quader([0, 0, 0], [200, 20, 10]);
  const id = einfuegen("Leiste", h);
  const oben = (await info(h)).flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!.tag;
  const l = await starte("nutzer");
  const f = await sag(l, punktA([50, 10, 10], { objekt: id, tag: oben }));
  assert.match(f!.hinweis, /^Ausschnitt 40 × 28 × 8 mm/);
  assert.ok(nahe(await vorschauVolumen(), 3200));
  abbrechen();
  await l.ende;
});

await test("Gedrehte Quelle Rz(90°)+T(100,0,0) und gleichmäßig skalierte S(2): Schnitt in Welt", async () => {
  neu();
  einfuegen("Gedreht", await quader([0, 0, 0], [40, 20, 10]), { platzierung: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1] });
  const l = await starte();
  await sag(l, ...boxA([85, 10, -1], [95, 30, 11]));
  const { stuecke: [s] } = await fertigUndStuecke(l);
  assert.ok(nahe((await info(s.handle)).volumen, 2000));
  neu();
  einfuegen("Gross", await quader([0, 0, 0], [40, 40, 10]), { platzierung: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] });
  const l2 = await starte();
  await sag(l2, ...boxA([10, 10, -1], [30, 30, 22]));
  assert.ok(nahe(await vorschauVolumen(), 8000));
  abbrechen();
  await l2.ende;
});

async function tasche(): Promise<string> {
  return einfuegen("Tasche", await bool("abziehen", await quader([0, 0, 0], [40, 40, 10]), await quader([10, 10, 2], [20, 20, 9])));
}
await test("Ebenen-Fang im Kern: Tasche (Boden z = 2), Box XY [5,35]², ab 1,6 → 4000 (gefangen), ab 0,6 → 5260 (ohne Schichtraster); ε-Band Z [−1; 2,004] → 1800, 6 Flächen", async () => {
  neu();
  await tasche();
  const l = await starte();
  let f = await sag(l, ...boxA([5, 5, 1.6], [35, 35, 13.6]));
  assert.ok(nahe(await vorschauVolumen(), 4000), String(await vorschauVolumen()));
  // Fang Z 1: 0,6 liegt 1,4 unter dem Taschenboden → bleibt (früher Schichtraster 0,25 → 0,5 und 5350):
  // 30 · 30 · 9,4 − 20 · 20 · 8 (Tasche [10,30]² ab z = 2, oben offen) = 5260
  f = await sag(l, ...boxA([5, 5, 0.6], [35, 35, 12.6]));
  assert.ok(nahe(await vorschauVolumen(), 30 * 30 * 9.4 - 20 * 20 * 8), String(await vorschauVolumen()));
  void f;
  abbrechen();
  await l.ende;
  const l2 = await starte();
  await sag(l2, ...boxA([5, 5, -1], [35, 35, 2.004]));
  const { stuecke: [p] } = await fertigUndStuecke(l2);
  const i = await info(p.handle);
  assert.ok(nahe(i.volumen, 1800) && i.flaechen.length === 6, `${i.volumen} / ${i.flaechen.length}`);
});

await test("Wiederholversuch: erster Schnitt scheitert (Haken) → zweiter mit +0,05, Info-Zeile, ein Stück", async () => {
  neu();
  einfuegen("Quader", await quader([0, 0, 0], [40, 40, 10]));
  ausschnittHaken.vorVersuch = (v) => {
    if (v === 0) throw Object.assign(new Error("Test"), { code: "geometrie_fehlgeschlagen" });
  };
  try {
    const l = await starte();
    const f = await sag(l, ...boxA([5, 5, -2], [25, 25, 6]));
    assert.match(infoText(f), /Schnitt mit 0,05 mm Versatz wiederholt/);
    assert.ok(nahe(await vorschauVolumen(), 20.1 * 20.1 * 6.05));
    const { stuecke: ss } = await fertigUndStuecke(l);
    assert.equal(ss.length, 1);
  } finally {
    delete ausschnittHaken.vorVersuch;
  }
});

await test("Gesperrte und ausgeblendete Körper werden übergangen – ausgewählt nur die gewählten; Ausschnitte selbst nie", async () => {
  neu();
  const a = einfuegen("Platte", await quader([0, 0, 0], [40, 40, 10]));
  einfuegen("Gesperrt", await quader([10, 10, 10], [10, 10, 2]), { gesperrt: true });
  einfuegen("Versteckt", await quader([10, 10, 12], [10, 10, 2]), { sichtbar: false });
  const d = einfuegen("Platine", await quader([10, 10, 14], [10, 10, 2]));
  const l = await starte();
  let f = await sag(l, ...boxA([5, 5, -1], [25, 25, 17]));
  assert.match(infoText(f), /Getroffen: Platte, Platine$/m);
  abbrechen();
  await l.ende;
  waehlen([a]);
  const z = kandidaten(zustand.peek().szene, zustand.peek().auswahl.objekte);
  assert.deepEqual([z.gewaehlt, z.quellen.map((x) => x.name)], [true, ["Platte"]]);
  const l2 = await starte();
  f = await sag(l2, ...boxA([5, 5, -1], [25, 25, 17]));
  assert.match(infoText(f), /Getroffen: Platte$/m);
  await sag(l2, FERTIG);
  await l2.ende;
  // ein Ausschnitt anklicken: abgelehnt
  const s = stuecke()[0];
  const l3 = await starte("nutzer");
  assert.match(abgelehnt(await sag(l3, punktA([60, 5, 5], { objekt: s.id, tag: 1 }))), /„Ausschnitt 1 · Platte“ ist schon ein Ausschnitt/);
  abbrechen();
  await l3.ende;
  void d;
});

await test("Netzkörper: Box-Schnitt über den Netz-Kern – das Stück bleibt ein Netz (V 2400)", async () => {
  neu();
  const bn = boxNetz(B([0, 0, 0], [40, 40, 10]));
  const netz = (await (await import("../src/netz/dienst.ts")).netzDienst().anfrage("anlegen", { positionen: bn.positionen, indizes: bn.indizes })).netz;
  const o = netzObjekt("Netzplatte", netz);
  uebernehmen("Netz", { szene: mitObjekt(zustand.peek().szene, o), auswahl: LEERE_AUSWAHL });
  const l = await starte();
  const f = await sag(l, ...boxA([5, 5, -2], [25, 25, 6]));
  assert.match(infoText(f), /Netzplatte: 2,4 cm³ · Netz/); // Werkstatt-Wort („Geführt“: „· STL-Teil“)
  await sag(l, FERTIG);
  const r = await l.ende;
  assert.deepEqual(r.schritte, ["Ausschnitt (1 Teil)"]);
  const [s] = stuecke();
  assert.equal(s.art, "netz");
  // Netze haben kein Kern-Handle (objektGeometrie = null): Volumen aus dem Netz-Kern, Hülle aus den Punkten in Welt
  assert.ok(s.art === "netz");
  const v = Math.abs((await (await import("../src/netz/dienst.ts")).netzDienst().anfrage("masse", { netz: s.netz })).volumen);
  const pos = s.netz.positionen;
  const min = [0, 1, 2].map((a) => Math.min(...Array.from({ length: pos.length / 3 }, (_, i) => anwenden(s.platzierung, [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]])[a])));
  assert.ok(nahe(v, 2400, 1e-4) && nahe(min[0], 55) && nahe(min[2], 0), JSON.stringify({ v, min }));
});

await test("Speichern/Laden erhält Name, Gruppe und „Im Export“; Esc lässt nichts zurück", async () => {
  neu();
  einfuegen("Quader", await quader([0, 0, 0], [40, 40, 10]));
  const l = await starte();
  await sag(l, ...boxA([5, 5, -2], [25, 25, 6]), FERTIG);
  await l.ende;
  const [p] = stuecke();
  const szene = await projektLesen(await projektSchreiben(zustand.peek()));
  const q = [...szene.objekte.values()].find((o) => o.id === p.id) as Koerper;
  assert.deepEqual([q.druckbar, q.name, q.gruppe, q.erzeuger], [true, p.name, p.gruppe, undefined]);
  assert.deepEqual(szene.gruppen.find((g) => g.id === p.gruppe), { id: p.gruppe, name: GRUPPE_NAME, offen: false });
  laden({ szene, auswahl: LEERE_AUSWAHL });
  const vorher = zustand.peek(), belegt = belegteHandles();
  const l2 = await starte();
  await sag(l2, ...boxA([5, 5, -2], [25, 25, 6]));
  assert.ok(vorschauKoerper.peek() !== null && hilfslinien.peek().length > 0);
  abbrechen();
  assert.equal((await l2.ende).status, "abgebrochen");
  assert.deepEqual([belegteHandles(), hilfslinien.peek(), vorschauKoerper.peek(), vorschauMatrix.peek()], [belegt, [], null, null]);
  assert.equal(zustand.peek(), vorher);
  assert.equal(anforderung.peek(), null);
});

await test("Enter-Schleife (Nutzer): Klick + fertig = ein Schritt; Breite 20 + fertig; Werte gleich der Box = fertig; Rand-Wechsel rechnet die Auto-Box neu", async () => {
  neu();
  const h = await quader([0, 0, 0], [40, 40, 10]);
  const id = einfuegen("Quader", h);
  const oben = (await info(h)).flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!.tag;
  const klick = punktA([20, 20, 10], { objekt: id, tag: oben });
  let l = await starte("nutzer");
  await sag(l, klick);
  let r = await fertigUndStuecke(l);
  assert.deepEqual(r.r.schritte, ["Ausschnitt (1 Teil)"]);
  l = await starte("nutzer");
  const f = await sag(l, klick, werteA(20));
  assert.deepEqual(f!.felder.map((x) => x.wert), [20, 40, 8]);
  r = await fertigUndStuecke(l);
  assert.equal(r.r.schritte?.length, 1);
  l = await starte("nutzer");
  const g = await sag(l, klick);
  assert.equal(await sag(l, werteA(...g!.felder.map((x) => x.wert!))), null);
  assert.equal((await l.ende).schritte?.length, 1);
  assert.deepEqual(stuecke().map((p) => p.name), ["Ausschnitt 1 · Quader", "Ausschnitt 2 · Quader", "Ausschnitt 3 · Quader"]);
  // Rand 8 auf eine Lochrand-Box: quer 2·(1,75 + 8) = 19,5, längs 10 + 16 = 26
  neu();
  const p = await platteMitLoch();
  uebernehmen("Fläche", { szene: zustand.peek().szene, auswahl: { objekte: [], teile: [{ objekt: p.id, art: "flaeche", tag: p.zyl }] } }, true);
  const lr = await starte("nutzer");
  assert.match(lr.f!.hinweis, /^Ausschnitt 11,5 × 11,5 × 18 mm/);
  const fr = await sag(lr, wahlA("rand", "8"));
  assert.match(fr!.hinweis, /^Ausschnitt 19,5 × 19,5 × 26 mm/);
  abbrechen();
  await lr.ende;
});

await test("Ausschnitte entfernen: alle Stücke der Gruppe und die Gruppe, ein Schritt; Strg+Z stellt sie wieder her", async () => {
  neu();
  const q = einfuegen("Quader", await quader([0, 0, 0], [40, 40, 10]));
  for (const x of [5, 25]) {
    const l = await starte();
    await sag(l, ...boxA([x, 5, -2], [x + 10, 15, 6]), FERTIG);
    await l.ende;
  }
  const [, p2] = stuecke();
  uebernehmen("verschoben", { szene: mitObjekt(zustand.peek().szene, { ...(p2 as Koerper), platzierung: matMal(verschiebung([0, 50, 0]), p2.platzierung) as Matrix4 }), auswahl: LEERE_AUSWAHL });
  const vorher = zustand.peek();
  const l = await starte("nutzer", BEFEHL_ENTFERNEN);
  const r = await l.ende;
  assert.deepEqual(r.schritte, ["Ausschnitte entfernen (2)"]);
  const z = zustand.peek().szene;
  assert.deepEqual([...z.objekte.keys()], [q]);
  assert.equal(z.gruppen.length, 0);
  rueckgaengig();
  assert.equal(zustand.peek(), vorher);
  const l2 = await starte("nutzer", BEFEHL_ENTFERNEN);
  await l2.ende;
  const l3 = await starte("nutzer", BEFEHL_ENTFERNEN);
  assert.deepEqual((await l3.ende).schritte, []);
  assert.match(meldung.peek()?.text ?? "", /Keine Ausschnitte/);
});

// ══ Skript-Hilfe: jedes Beispiel ist ein Test (wie scripts/fern-befehl-test.ts, über den Fern-Verteiler) ══

const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "ausschnitt-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async (m: string, p: Record<string, unknown>) => ausfuehren(m, p, kontext);
async function beispielLaufen(id: string, hilfe: SkriptHilfe) {
  assert.ok(hilfe.beispiele.length >= 2, `${id}: mindestens zwei Beispiele`);
  for (const [nr, b] of hilfe.beispiele.entries()) {
    await rufen("projekt.neu", { verwerfen: true });
    const gewaehlt: string[] = [];
    for (const s of b.aufbau ?? []) {
      const r = (await rufen("befehl.ausfuehren", { id: s.id, antworten: s.antworten })) as BefehlErgebnis;
      assert.equal(r.status, "fertig", `${id} #${nr + 1} Aufbau ${s.id}: ${JSON.stringify(r).slice(0, 300)}`);
      assert.deepEqual(r.warnungen, [], r.warnungen.join("; "));
      if (s.auswaehlen) gewaehlt.push(...r.neu);
    }
    const r = (await rufen("befehl.ausfuehren", { id, antworten: b.antworten, ...(gewaehlt.length && { auswahl: { objekte: gewaehlt } }) })) as BefehlErgebnis;
    const e = b.erwartet!;
    assert.equal(r.status, "fertig", `${id} #${nr + 1}: ${JSON.stringify(r).slice(0, 400)}`);
    assert.deepEqual(r.warnungen, [], r.warnungen.join("; "));
    assert.equal(r.verbraucht, b.antworten.length);
    if (e.neu !== undefined) assert.equal(r.neu.length, e.neu);
    if (e.geaendert !== undefined) assert.equal(r.geaendert.length, e.geaendert);
    if (e.entfernt !== undefined) assert.equal(r.entfernt.length, e.entfernt);
    if (e.meldung !== undefined) assert.ok(r.meldung?.text.includes(e.meldung), r.meldung?.text);
    const geo = await Promise.all([...r.neu, ...r.geaendert].map((x) => objektGeometrie(zustand.peek().szene.objekte.get(x)!)));
    if (e.volumen !== undefined) assert.ok(nahe(geo.reduce((a, g) => a + g!.volumen, 0), e.volumen, 1e-4), `${id} #${nr + 1}: V ${geo.map((g) => g!.volumen)}`);
    if (e.min) assert.ok(naheVec([0, 1, 2].map((a) => Math.min(...geo.map((g) => g!.min[a]))), e.min, 1e-3), `${id} #${nr + 1}: min ${JSON.stringify(geo.map((g) => g!.min))}`);
    if (e.max) assert.ok(naheVec([0, 1, 2].map((a) => Math.max(...geo.map((g) => g!.max[a]))), e.max, 1e-3), `${id} #${nr + 1}: max ${JSON.stringify(geo.map((g) => g!.max))}`);
  }
}
await test("Skript-Hilfe bearbeiten.ausschnitt: alle Beispiele laufen per Fern (Volumen, Hülle, ein neues Objekt)", () => beispielLaufen(BEFEHL, AUSSCHNITT_SKRIPT));
await test("Skript-Hilfe bearbeiten.ausschnitteEntfernen: Beispiele per Fern", () => beispielLaufen(BEFEHL_ENTFERNEN, AUSSCHNITTE_ENTFERNEN_SKRIPT));

console.log(`\n${n} Tests grün (${kernArt})`);
process.exit(0);
