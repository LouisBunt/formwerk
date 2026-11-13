// F03 Drehknopf-Fabrik (Plan „Ideen 1–10“ §4.4 W3-6, entwurf/funktionen/F03 Endfassung §9): Erzeuger, Kern-Bau,
// Serie, Bearbeiten, Überhang in Drucklage, Skript-Hilfe. Seit F13 (druckerfrei) ohne Wellenprobe und Einmessen, mit
// den Startwerten (Lochzugabe 0,2, Kerbe 0,8, Höhe ohne Raster). Sollwerte analytisch (Zylinder, Kegelstumpf,
// Kreissegment, Torus-Viertel, Kreislinse), nie aus dem Code selbst.
//   node scripts/drehknopf-test.ts               → rein + Kern WASM
//   node scripts/drehknopf-test.ts --kern=nativ  → rein + Kern fwkern
import assert from "node:assert/strict";
import { effect } from "@preact/signals";
import { netzPruefen } from "./netzpruefung.ts";
import { dauerGrenze, rechenLastJetzt, wirksameStoppuhr } from "./zeitbudget.ts";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { kernSetzen, laden, rueckgaengig, schrittName, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, type Anforderung, anforderung, anforderungsTasten, meldung, starten } from "../src/befehle/rahmen.ts";
import { befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { DREHKNOPF, DREHKNOPF_BEFEHL, DREHKNOPF_KATALOG, DREHKNOPF_SKRIPT, drehknopfAnmelden } from "../src/erzeuger/drehknopf/befehl.ts";
import { DrehknopfSchema, drehknopfFragen, drehknopfPlanen, drehknopfVorgaben } from "../src/erzeuger/drehknopf/parameter.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import type { Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { handlesVon, leereSzene, type SzObjekt } from "../src/szene/szene.ts";
import { knopfBauen } from "../src/werkzeuge/drehknopf.ts";
import { knopfPlan, type KnopfParameter, PASSUNG_STUFE } from "../src/werkzeuge/knopfplan.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";
import { eigentumEinrichten, Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { einstellungen } from "../src/zustand/einstellungen.ts";

const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let anzahl = 0;
async function test(name: string, f: () => unknown | Promise<unknown>) {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  anzahl++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
}
const nah = (ist: number, soll: number, tol = 1e-7, was = "") => assert.ok(Math.abs(ist - soll) <= tol, `${was} ${ist} ≠ ${soll} (± ${tol})`);

// ── Analytische Bausteine ────────────────────────────────────────────────────────────────────────────────────
const kreis = (r: number) => Math.PI * r * r;
const segment = (r: number, h: number) => (h >= r ? 0 : r * r * Math.acos(h / r) - h * Math.sqrt(r * r - h * h)); // jenseits x = h
const dFlaeche = (r: number, h: number) => kreis(r) - segment(r, h);
const stumpf = (r1: number, r2: number, hoehe: number) => (Math.PI * hoehe / 3) * (r1 * r1 + r1 * r2 + r2 * r2);
// Fasenrest der Einführfase 0,5 über einem Zylinder r (Kegelstumpf r + 0,5 → r minus Zylinder)
const fasenRest = (r: number) => stumpf(r + 0.5, r, 0.5) - kreis(r) * 0.5;
// Material im D-Schlüssel (x ≥ h, Unterkante z = z_k + r − x, oben bis T): A_seg·(T − z_k − r) + ⅔(r² − h²)^{3/2}
const schluesselVolumen = (r: number, h: number, T: number, zk: number) => segment(r, h) * (T - zk - r) + (2 / 3) * (r * r - h * h) ** 1.5;
// Linse: Fläche von Kreis (0, R) ∩ Kreis (c, ρ)
function linse(R: number, rho: number, c: number): number {
  const a = Math.acos((c * c + R * R - rho * rho) / (2 * c * R)), b = Math.acos((c * c + rho * rho - R * R) / (2 * c * rho));
  return R * R * a + rho * rho * b - 0.5 * Math.sqrt((-c + R + rho) * (c + R - rho) * (c - R + rho) * (c + R + rho));
}
// Hülle der Vorlage M (unabhängig von drehprofil.ts): Schürze, 45°-Fase, Körper, Rundung m (Torus-Viertel)
function huelleM(R: number, Rs: number, hs: number, H: number, m: number): number {
  const za = hs + Rs - R;
  return kreis(Rs) * hs + stumpf(Rs, R, za - hs) + kreis(R) * (H - m - za) + kreis(R - m) * m + (Math.PI ** 2 * m * m * (R - m)) / 2 + (2 * Math.PI * m ** 3) / 3;
}

// ══ Rein ═════════════════════════════════════════════════════════════════════════════════════════════════════

await test("Schema: Vorlage/Welle setzen ihre Werte nur beim Wechsel; S mit rundem Dach gesperrt mit Grund", () => {
  const v = drehknopfVorgaben();
  const l = DrehknopfSchema.parse({ ...v, vorlage: "l" });
  assert.deepEqual([l.durchmesser, l.hoehe, l.schuerzeDurchmesser, l.rippen, l.vorlageAngewandt], [20, 16, 24, 24, "l"]);
  const getippt = DrehknopfSchema.parse({ ...l, durchmesser: 22 });
  assert.deepEqual([getippt.durchmesser, getippt.schuerzeDurchmesser], [22, 24], "getippter Wert bleibt, Schürze 24 ≥ 23 bleibt");
  const breiter = DrehknopfSchema.parse({ ...v, durchmesser: 14 });
  assert.deepEqual([breiter.durchmesser, breiter.schuerzeDurchmesser], [14, 16.5], "Schürze folgt dem Ø mit Überstand 2,5");
  assert.equal(DrehknopfSchema.parse({ ...v, durchmesser: 14, schuerzeDurchmesser: 20 }).schuerzeDurchmesser, 20, "ausdrücklich gesetzt bleibt");
  const s = DrehknopfSchema.parse({ ...v, vorlage: "s" });
  assert.deepEqual([s.welle, s.schuerze, s.zeiger], ["t18", "keine", "oben"]);
  const t24 = DrehknopfSchema.parse({ ...v, welle: "t24" });
  nah(t24.wellenDurchmesser, 6.35); assert.equal(t24.welleAngewandt, "t24");
  // S: T 9 + Wellenende 2,5 = Spitze 11,5 > Höhe 11 → Deckel −0,5 < 1,5 (F03-Widerspruch, rund); flach geht
  const og = drehknopfFragen(v).gruppen!.find((g) => g.id === "vorlage")!.optionen.find((o) => o.wert === "s")!;
  assert.equal(og.gesperrt, true); assert.match(og.hinweis ?? "", /Deckel −?-?0,5 kleiner als 1,5/);
  assert.equal(drehknopfPlanen(s).ok, false);
  const flach = drehknopfFragen({ ...v, oben: "flach" }).gruppen!.find((g) => g.id === "vorlage")!.optionen.find((o) => o.wert === "s")!;
  assert.equal(flach.gesperrt, undefined, flach.hinweis);
});

await test("Fragen: Tastensatz V W G M O S N P L ohne Konflikt; Felder zeigen Parameter; Passung ±0,1 und Zugabe mit Startwert", () => {
  const v = drehknopfVorgaben();
  for (const f of [drehknopfFragen(v), drehknopfFragen({ ...v, welle: "gemessen", tasche: "frei", oben: "flach" })]) {
    const t = anforderungsTasten({ felder: f.felder, gruppen: f.gruppen });
    for (const g of f.gruppen ?? []) assert.ok(Object.hasOwn(v, g.id), g.id);
    for (const x of f.felder) assert.ok(x.id && Object.hasOwn(v, x.id), x.id);
    assert.ok(t.size >= 4);
  }
  const f = drehknopfFragen(v);
  const keys = [...anforderungsTasten({ felder: [], gruppen: f.gruppen }).keys()].filter((k) => !k.startsWith("Umschalt"));
  assert.deepEqual(keys.sort(), ["g", "l", "m", "n", "o", "p", "s", "v", "w"]);
  assert.deepEqual(f.gruppen!.find((g) => g.id === "passung")!.optionen.map((o) => Number(o.wert)), [-PASSUNG_STUFE, 0, PASSUNG_STUFE]);
  const zug = f.felder.find((x) => x.id === "zugabe")!; assert.equal(zug.startwert, 0.2); assert.equal(zug.abschnitt, "Zugaben");
  for (const [id, start] of [["kerbenTiefe", .8], ["rillenTiefe", .5], ["zeigerBreite", .9]] as const) assert.equal(f.felder.find((x) => x.id === id)!.startwert, start, id);
});

await test("Plan-Anbindung: Loch = Welle + Zugabe + Sitz in der Info, Zugabe 0 = Normmaß, Fehler mit Feld", () => {
  const v = drehknopfVorgaben();
  const q = drehknopfPlanen(v); assert.ok(q.ok); nah(q.plan.lochDurchmesser, 6.2);
  assert.ok(q.info?.some((i) => i.name === "Passung" && i.wert === "Loch Ø6,2 = Welle 6 + Zugabe 0,2 + Sitz 0"), JSON.stringify(q.info));
  assert.ok(!q.info?.some((i) => /eingemessen|druckfreigegeben|Drucker|Profil/.test(i.wert)), "keine Drucker-Infos mehr");
  const l = drehknopfPlanen({ ...v, passung: PASSUNG_STUFE }); assert.ok(l.ok); nah(l.plan.lochDurchmesser, 6.3, 1e-9);
  assert.ok(l.info?.some((i) => i.name === "Passung" && / \+ 0,1$/.test(i.wert)));
  // Tasche ohne Platz für die Abflachung → Fehler am Feld Tasche, kein Kernaufruf
  // T = 4 − 1 + 2 = 5, Ansatz 5 − (3,1 − 2,5) = 4,4; Decke endet bei 2 + 4,5 − 3,1 = 3,4 → Schlüssel ab 3,7 + 1,5 = 5,2 > 4,4 − 0,3
  const eng = drehknopfPlanen({ ...v, tasche: "frei", taschenDurchmesser: 9, taschenTiefe: 2, welleFrei: 4 });
  assert.ok(!eng.ok); assert.equal(eng.feld, "tasche");
  const aus = drehknopfPlanen({ ...v, zugabe: 0 }); assert.ok(aus.ok); nah(aus.plan.lochDurchmesser, 6);
  const f = drehknopfPlanen({ ...v, durchmesser: 7 }); assert.ok(!f.ok); assert.equal(f.feld, "durchmesser");
});

await test("Planer: Schlüssel nie auf Fase/Taschendecke, Kerbe 0,3 vor den Rillen, Kopf-Lage-Raster", () => {
  // Tasche Rogan, D-Länge 9 → z_k = 11,3 − 9 + 0,2 = 2,5 < Decke 2,3 + 5,2 − 3,1 = 4,4 + 0,3 → 4,7
  const t = knopfPlan({ tasche: "rogan", welle: "gemessen", dLaenge: 9 }); assert.ok(t.gueltig, JSON.stringify(t.fehler));
  const b = t.werkzeuge[0]; assert.ok(b.art === "bohrung" && b.schluessel);
  if (b.art === "bohrung" && b.schluessel) nah(b.schluessel.profil.segmente[0].nach[1], 4.7 + t.lochDurchmesser / 2 - (t.lochDurchmesser / 2 + 0.5), 1e-9);
  // ohne Tasche, Ansatz 0,7 < 0,8 → ganz D
  const g = knopfPlan({ welle: "gemessen", dLaenge: 8.5 });
  const gb = g.werkzeuge[0]; if (gb.art === "bohrung") nah(gb.schluessel!.profil.start[1], -0.5);
  const m = knopfPlan({}), k = m.werkzeuge.find((w) => w.art === "zeiger")!;
  // Steg 1,05 bei Breite 0,9: Abstand der Seiten zu den Rillen 6,0236·sin 10° − 0,5236 − 0,45 = 0,072 < 0,3 → Kerbe endet bei R − t − 0,3 = 5,2
  if (k.art === "zeiger") nah(k.max[0], 6 - 0.5 - 0.3, 1e-9);
  const glatt = knopfPlan({ griff: "glatt" }).werkzeuge.find((w) => w.art === "zeiger")!;
  if (glatt.art === "zeiger") nah(glatt.max[0], 6.5, 1e-9);
});

// ══ Kern ═════════════════════════════════════════════════════════════════════════════════════════════════════

let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);
kernSetzen(kern);
const gesehen = new Set<Handle>();
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
const wb = new Werkzeugbau(kern, { lebend: () => gesehen });
const info = (h: Handle) => kern.anfrage("info", { handle: h });

async function knopf(a: Partial<KnopfParameter>, zeiten?: { boolean?: number }) {
  const q = knopfPlan(a); assert.ok(q.gueltig, JSON.stringify(q.fehler));
  // eigener Cache je Knopf: das Aufräumen der Oberfläche (nach laden) kennt Cache-Handles außerhalb eines Befehls nicht
  const s = new Werkzeugbau(kern, { lebend: () => gesehen }).sitzung();
  try {
    const h = await knopfBauen(kern, q, { cache: s, belegen: () => {}, ...(zeiten && { zeiten, stoppuhr: wirksameStoppuhr }) });
    gesehen.add(h);
    return { q, h, i: await info(h) };
  } finally {
    s.abgeben();
  }
}

await test(`[${kernArt}] Drehkörper analytisch: Hülle Vorlage M = Zylinder + Kegelstumpf + Torus-Viertel (Höhe 16, Rundung 1,1 und 0,6)`, async () => {
  for (const a of [{}, { obenMass: 0.6 }] as Partial<KnopfParameter>[]) {
    const q = knopfPlan(a), s = wb.sitzung();
    try {
      const h = await s.werkzeug({ art: "drehprofil", profil: q.kontur });
      nah(q.hoehe, 16);
      const soll = huelleM(6, 7.25, 2.5, 16, q.parameter.obenMass);
      nah((await info(h)).volumen, soll, 1e-6 * soll, JSON.stringify(a)); nah(q.huellvolumen, soll, 1e-9 * soll, "Pappus-Info");
    } finally {
      s.abgeben();
    }
  }
});

await test(`[${kernArt}] T1 rund 6,25, T 10, Kopf unten, Zugabe 0: π·7,5²·16 − π r² T − Fasenrest`, async () => {
  const { i } = await knopf({ durchmesser: 15, hoehe: 16, oben: "flach", schuerze: "none" as never, griff: "glatt", zeiger: "keiner", welle: "gemessen", wellenDurchmesser: 6.25, dFlaeche: 6.25, zugabe: 0, welleFrei: 11, abstand: 1, lage: "kopf" });
  const r = 3.125, soll = kreis(7.5) * 16 - kreis(r) * 10 - fasenRest(r);
  nah(soll + fasenRest(r), 2520.637, 0.001, "F03 T1 ohne Fase");
  assert.ok(i.gueltig); assert.equal(i.koerper, 1); nah(i.volumen, soll, 1e-4);
  nah(i.min[2], 0, 1e-6); nah(i.max[2], 16, 1e-6);
});

await test(`[${kernArt}] T2 D 6,25/4,75, T 9, D-Länge 7, Schlüssel ab 2,2 mit 45° (Kopf unten) = 2584,803 − Fasenrest`, async () => {
  const { i } = await knopf({ durchmesser: 15, hoehe: 16, oben: "flach", schuerze: "keine", griff: "glatt", zeiger: "keiner", welle: "gemessen", wellenDurchmesser: 6.25, dFlaeche: 4.75, dLaenge: 7, zugabe: 0, welleFrei: 10, abstand: 1, lage: "kopf" });
  const r = 3.125, h = 4.75 - r;
  const ohneFase = kreis(7.5) * 16 - (kreis(r) * 9 - schluesselVolumen(r, h, 9, 2.2));
  nah(ohneFase, 2584.803, 0.001, "F03 T2");
  nah(i.volumen, ohneFase - fasenRest(r), 1e-4);
});

await test(`[${kernArt}] T4 Vorlage M (Startwerte) komplett: 1 Körper, z_min 0, Volumen in den Rillenschranken, Boolean ≤ ${kernArt === "nativ" ? "0,5" : "1"} s`, async () => {
  // Leistung: bestes von drei Läufen (der erste wärmt JIT und Kern auf), je die wirksame Dauer – unter Last die CPU-Zeit
  // statt der Wandzeit (zeitbudget.ts), die Grenze mit Lastfaktor
  const zeiten: { boolean?: number } = {};
  let best = Infinity;
  for (let lauf = 0; lauf < 3; lauf++) {
    await knopf({}, zeiten);
    best = Math.min(best, zeiten.boolean!);
  }
  zeiten.boolean = best;
  const { q, i } = await knopf({});
  assert.ok(i.gueltig); assert.equal(i.koerper, 1);
  nah(i.min[2], 0, 1e-6); nah(i.max[2], 16, 1e-6); nah(i.max[0], 7.25, 1e-6); nah(i.min[1], -7.25, 1e-6);
  const r = q.lochDurchmesser / 2, h = q.lochFlaeche - r, R = 6, m = q.parameter.obenMass;
  const huelle = huelleM(R, 7.25, 2.5, q.hoehe, m);
  const rillen = q.rillen!, n = q.parameter.rippen, l = linse(R, rillen.radius, rillen.mitte);
  const za = 2.5 + 1.25, bohrMin = dFlaeche(r, h) * q.dachansatz, bohrMax = kreis(r + 0.5) * q.spitze;
  const ober = huelle - bohrMin - n * l * (q.hoehe - m - za), unter = huelle - bohrMax - n * l * q.hoehe - q.parameter.zeigerBreite * R * q.kerbenTiefe;
  assert.ok(i.volumen < ober && i.volumen > unter, `${unter} < ${i.volumen} < ${ober}`);
  assert.ok(zeiten.boolean! <= dauerGrenze(kernArt === "nativ" ? 500 : 1000), `Boolean ${zeiten.boolean!.toFixed(0)} ms (wirksam, Rechen-Lastfaktor ${rechenLastJetzt().toFixed(2)})`);
  console.log(`   Boolean ${zeiten.boolean!.toFixed(0)} ms, V ${i.volumen.toFixed(3)} mm³`);
});

await test(`[${kernArt}] Matrix: Lage × Tasche × Welle × Zeiger × Schürze × Zugabe – je 1 gültiger Körper auf dem Boden`, async () => {
  const faelle: Partial<KnopfParameter>[] = [
    { tasche: "rogan" }, { oben: "flach", tasche: "rogan" }, { welle: "t18" }, { welle: "t24", oben: "fase", obenMass: 0.8 },
    { zeiger: "schuerze" }, { vorlage: "l", tasche: "m7" }, { vorlage: "pedal", zeigerwinkel: 90 }, { vorlage: "s", oben: "flach" },
    { griff: "glatt", lage: "kopf" }, { zugabe: 0.45, rillenTiefe: 0.675 }, { vorlage: "l", welle: "t18", passung: 0.1 }, { welle: "gemessen", dLaenge: 12 },
  ];
  for (const a of faelle) {
    const zeiten: { boolean?: number } = {};
    const { q, i } = await knopf(a, zeiten);
    assert.ok(i.gueltig && i.koerper === 1, JSON.stringify(a));
    nah(i.min[2], 0, 1e-6, JSON.stringify(a)); nah(i.max[2], q.hoehe, 1e-6, JSON.stringify(a));
    assert.ok(i.volumen < q.huellvolumen && i.volumen > 0.5 * q.huellvolumen, JSON.stringify(a));
    assert.ok(zeiten.boolean! < dauerGrenze(kernArt === "nativ" ? 1500 : 3000), `${JSON.stringify(a)}: ${zeiten.boolean!.toFixed(0)} ms (wirksam)`);
  }
});

// Überhang in Drucklage (Gesamtplan §5.6 Nr. 6): Fuß unten ohne Überhang; Kopf unten nur die Kerbendecke
type K = Extract<SzObjekt, { art: "koerper" }>;
// F13: ohne Druck-Check – dieselbe Überhang-Prüfung direkt auf dem Netz in Drucklage (analyse/netz.ts, 44,5°)
await test(`[${kernArt}] Überhang in Drucklage: M (Fuß unten, Tasche Rogan) und L ohne Überhang über der Wellentasche; Kopf unten nur Kerbendecke`, async () => {
  for (const a of [{ tasche: "rogan" }, { vorlage: "l" }] as Partial<KnopfParameter>[]) {
    const { h } = await knopf(a);
    const c = await netzPruefen(kern, h);
    assert.deepEqual([c.offeneKanten, c.falschOrientiert], [0, 0], `${JSON.stringify(a)}: dicht`);
    assert.equal(c.ueberhangFlaechen, 0, `${JSON.stringify(a)}: Überhang ${c.ueberhangMm2} mm²`);
    assert.equal(c.ueberhangZ.length, 0);
  }
  const { q, h } = await knopf({ oben: "flach", tasche: "rogan" });
  assert.equal(q.lage, "kopf");
  const c = await netzPruefen(kern, h);
  // Flacher Bohrungsboden nach oben offen, Taschendecke 45°: höchstens die Decke der Kerbe (kurze Brücke) zählt
  for (const zz of c.ueberhangZ) nah(zz, q.kerbenTiefe, 1e-5, "Überhang nur an der Kerbendecke");
  assert.equal(c.ueberhangFlaechen, 0);
});

// ══ G1-Lauf über die Fernsteuerung (Skript-Hilfe als Test), Serie, Bearbeiten ═══════════════════════════════════

katalogAnmelden();
if (!befehl(DREHKNOPF_KATALOG.id)) befehlAnmelden({ ...DREHKNOPF_KATALOG });
drehknopfAnmelden();
methodenBefehlAnmelden();
erzeugerMethodenAnmelden();
const kx = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "drehknopf-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async (p: Record<string, unknown>) => (await ausfuehren("befehl.ausfuehren", p, kx)) as BefehlErgebnis;
const objekt = (id: string) => zustand.value.szene.objekte.get(id) as K;
async function weltBox(ids: readonly string[]) {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let volumen = 0;
  for (const id of ids) {
    const o = objekt(id), x = await info(o.handle);
    volumen += x.volumen;
    for (const ecke of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const p = anwenden(o.platzierung, [ecke & 1 ? x.max[0] : x.min[0], ecke & 2 ? x.max[1] : x.min[1], ecke & 4 ? x.max[2] : x.min[2]]);
      for (let j = 0; j < 3; j++) { min[j] = Math.min(min[j], p[j]); max[j] = Math.max(max[j], p[j]); }
    }
  }
  return { min, max, volumen };
}
const neuesProjekt = () => laden(alsZustand(leereSzene()));
const waehlen = (objekte: string[]) => uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte, teile: [] } }, true);

await test(`[${kernArt}] Skript-Hilfe Drehknopf: alle Beispiele per befehl.ausfuehren mit erwartet (Anzahl, Hülle, Volumen)`, async () => {
  assert.ok(DREHKNOPF_SKRIPT.beispiele.length >= 2);
  assert.equal(befehl(DREHKNOPF_BEFEHL)?.skript, DREHKNOPF_SKRIPT);
  for (const [id, skript] of [[DREHKNOPF_BEFEHL, DREHKNOPF_SKRIPT]] as const) {
    for (const [nr, b] of skript.beispiele.entries()) {
      neuesProjekt();
      const r = await rufen({ id, antworten: b.antworten });
      assert.equal(r.status, "fertig", `${id} #${nr + 1}`);
      assert.deepEqual(r.warnungen, [], `${id} #${nr + 1}`);
      const e = b.erwartet!;
      assert.equal(r.neu.length, e.neu, `${id} #${nr + 1}`);
      const w = await weltBox(r.neu);
      e.min!.forEach((v, j) => nah(w.min[j], v, 0.001, `${id} #${nr + 1} min[${j}]`));
      e.max!.forEach((v, j) => nah(w.max[j], v, 0.001, `${id} #${nr + 1} max[${j}]`));
      if (e.volumen !== undefined) nah(w.volumen, e.volumen, 1e-4 * e.volumen, `${id} #${nr + 1} Volumen`);
    }
  }
  assert.equal(einstellungen.value.befehlsVorgaben[DREHKNOPF_BEFEHL]?.anzahl, undefined, "per Fern nicht gemerkt");
});

await test(`[${kernArt}] Serie 8: EIN Handle, EIN Satz, EIN Schritt, Gruppe; Bearbeiten Ø 12 → 14 für alle mit gleichen Ids; Rückgängig`, async () => {
  neuesProjekt();
  const r = await rufen({ id: DREHKNOPF_BEFEHL, antworten: ["anzahl=8", "fertig"] });
  assert.equal(r.neu.length, 8);
  assert.equal(schrittName.value.zurueck, "Drehknopf");
  const os = r.neu.map(objekt);
  assert.equal(new Set(os.map((o) => o.handle)).size, 1, "gemeinsames Handle");
  assert.equal(new Set(os.map((o) => o.erzeuger!.satz!.id)).size, 1, "eine Satz-Id");
  assert.deepEqual(os.map((o) => o.erzeuger!.satz!.rolle), Array.from({ length: 8 }, (_, i) => `knopf-${i + 1}`));
  assert.ok(os.every((o) => o.gruppe && o.gruppe === os[0].gruppe));
  const vorher = os.map((o) => o.platzierung.join(","));
  // Einstieg (a): genau ein Knopf der Serie gewählt → der Befehl bearbeitet ihn, die Serie rechnet mit
  waehlen([r.neu[3]]);
  const b = await rufen({ id: DREHKNOPF_BEFEHL, antworten: ["durchmesser=14", "fertig"] });
  assert.equal(b.geaendert.length, 8); assert.equal(b.neu.length, 0);
  assert.equal(schrittName.value.zurueck, "Drehknopf geändert");
  const nachher = r.neu.map(objekt);
  assert.equal(new Set(nachher.map((o) => o.handle)).size, 1);
  assert.notEqual(nachher[0].handle, os[0].handle);
  assert.deepEqual(nachher.map((o) => o.platzierung.join(",")), vorher, "Platzierung bleibt");
  assert.ok(nachher.every((o) => o.erzeuger!.parameter.durchmesser === 14));
  const x = await info(nachher[0].handle); nah(x.min[2], 0, 1e-6); nah(x.max[0], 8.25, 1e-6, "Schürze folgt: Ø16,5");
  rueckgaengig();
  assert.ok(r.neu.map(objekt).every((o) => o.erzeuger!.parameter.durchmesser === 12));
  rueckgaengig(); // der Auswahl-Schritt (Einstieg a)
  assert.equal(r.neu.filter((id) => objekt(id)).length, 8);
  rueckgaengig();
  assert.equal([...zustand.value.szene.objekte.values()].filter((o) => o.art === "koerper").length, 0, "Rückgängig entfernt alle 8");
});

// F13: Wellenprobe und Einmessen gibt es nicht mehr – ein neuer Knopf rechnet mit Zugabe + Sitz
await test(`[${kernArt}] Wellenprobe und Einmessen entfallen: Befehle weg, Knopf 6,2; Projekt-Rundlauf`, async () => {
  neuesProjekt();
  for (const id of ["druck.wellenprobe", "druck.wellenprobeEinmessen"]) assert.equal(befehl(id), undefined, `${id} gibt es seit F13 nicht mehr`);
  const alt = await rufen({ id: DREHKNOPF_BEFEHL, antworten: ["fertig"] });
  const pAlt = drehknopfPlanen(DrehknopfSchema.parse(objekt(alt.neu[0]).erzeuger!.parameter));
  assert.ok(pAlt.ok); nah(pAlt.plan.lochDurchmesser, 6.2, 1e-9);
  // Projekt-Rundlauf: Parameter bitgleich
  const zurueck = alsZustand(await projektLesen(await projektSchreiben(zustand.value)));
  for (const id of alt.neu) assert.deepEqual(zurueck.szene.objekte.get(id)?.art === "koerper" && (zurueck.szene.objekte.get(id) as K).erzeuger?.parameter, objekt(id).erzeuger!.parameter);
});

await test("Anforderung: K-Lauf zeigt Leiste Ø/Höhe und Info mit Quelle; Esc hinterlässt nichts", async () => {
  neuesProjekt();
  const lauf = starten(DREHKNOPF_BEFEHL);
  let f: Anforderung | null = null;
  for (let i = 0; i < 500 && !f; i++) { f = anforderung.value; if (!f) await new Promise((r) => setTimeout(r, 5)); }
  assert.ok(f, "Anforderung");
  assert.deepEqual(f!.felder.filter((x) => x.ort !== "seite").map((x) => x.id), ["durchmesser", "hoehe"]);
  const info = (Array.isArray(f!.info) ? f!.info : []).map((x) => x.wert).join("\n");
  assert.match(info, /Loch Ø6,2, Fläche 4,7 \(Zugabe 0,2 \+ Sitz 0/);
  assert.doesNotMatch(info, /→ 15,95|Schicht|Raster/, "Höhe ohne Schichtraster");
  abbrechen();
  await lauf.catch(() => {});
  assert.equal(zustand.value.szene.objekte.size, 0);
  assert.equal(meldung.value?.art === "fehler", false);
});

void DREHKNOPF;
await wb.leeren();
console.log(`\n${anzahl} Drehknopf-Tests bestanden (${kernArt}).`);
process.exit(0);
