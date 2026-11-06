// Merkmale G12 + flach() + Gr5 Verbinden + G1-Duplizier-Haken (Plan „Ideen 1–10“ Paket W2-1; §1.3 Nr. 14, §2.2 „Regel
// Erzeuger + Merkmale“; bohrung.md §7; greifen-synthese L8). Abnahme W2-1: Flächenfarben überleben Boolean; Bohrung
// (und jede Direktbearbeitung) auf Körper mit Merkmal → flach; Invariante handle ≡ basis − Werkzeuge nach Verschieben/
// Speichern/Laden; Pilot mit Merkmal: Breite +20 → Merkmal folgt seiner Wand (gleiches u/v); Bezugsrolle fehlt →
// verwaist, Daten erhalten, Undo stellt her; Duplizieren eines Satzes → neue Satz-Id. Sollwerte analytisch und als
// lokale Maße (messen), nie aus dem Code selbst.
//   node scripts/merkmale-test.ts                  → rein + WASM, danach nativ (eigener Prozess)
//   node scripts/merkmale-test.ts --kern=nativ     → rein + nativ
//   … --integriert                                 → Pilot zusätzlich über erzeuger.setzen (Fern) – verlangt die
//                                                    Patch-Zeilen in erzeuger/{ablauf,registry}.ts (Integrator)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { effect } from "@preact/signals";
import { z } from "zod";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { kernSetzen, laden, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { aktiv, type Anforderung, type Antwort, anforderung, antworten, type Kontext, meldung, starten } from "../src/befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { startZugabe } from "../src/daten/startwerte.ts";
import { lochMasse } from "../src/daten/normteile.ts";
import { BohrungVorgabenSchema, EINHEIT, type Erzeuger, type Merkmal } from "../src/daten/schema.ts";
import { erzeugerAusfuehrung, erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden, satzPruefen, teileZuordnen, uebernahmeBauen } from "../src/erzeuger/ablauf.ts";
import { bearbeitbar, erzeugerAnmelden, erzeugerDef } from "../src/erzeuger/registry.ts";
import { satzAufloesen } from "../src/erzeuger/satz.ts";
import type { BeliebigerErzeuger, Bezug, ErzeugerDef, TeilErgebnis } from "../src/erzeuger/typen.ts";
import { ausfuehren, fehlerBild, type FernKontext } from "../src/fern/verteiler.ts";
import type { Anfragen, Art, Handle, KernV2, Matrix4, Tag, TagHistorie, Vec3 } from "../src/kern2/protokoll.ts";
import { handlesVon, leereSzene, leererZustand, mitObjekt, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { bohrungAnmelden } from "../src/werkzeuge/bohrung.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden, drehung, EINS, laenge, mal, matMal, minus, plus, skalierung, verschiebung } from "../src/werkzeuge/mathe.ts";
import {
  ankerAus,
  ankerOrt,
  farbenNachfuehren,
  flach,
  geometrieErsetzen,
  invariantePruefen,
  merkmalArtAnmelden,
  merkmaleNachrechnen,
  merkmaleSperre,
  merkmalEntfernen,
  merkmaleUebernehmen,
  rahmenGueltig,
  tagsNachfuehren,
} from "../src/werkzeuge/merkmale.ts";
import { transformAnmelden } from "../src/werkzeuge/transform.ts";
import { eigentumEinrichten, werkzeugbauFuer } from "../src/werkzeuge/werkzeugbau.ts";
import { einstellen, vorgabenMerken } from "../src/zustand/einstellungen.ts";

const kernArg = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1];
const kernArt = kernArg ?? "wasm";
const integriert = process.argv.includes("--integriert");

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (ist: number, soll: number, rel = 1e-6) => Math.abs(ist - soll) <= 1e-9 + rel * Math.abs(soll);
const istNahe = (ist: number, soll: number, was: string, rel = 1e-6) => assert.ok(nahe(ist, soll, rel), `${was}: ist ${ist}, soll ${soll}`);
const vecNahe = (ist: readonly number[], soll: readonly number[], was: string, tol = 1e-9) => assert.ok(ist.every((v, i) => Math.abs(v - soll[i]) <= tol), `${was}: ist ${ist.join(", ")}, soll ${soll.join(", ")}`);

type K = Extract<SzObjekt, { art: "koerper" }>;
const koerper = (id: string, handle: Handle, extra: Partial<K> = {}): K => ({ id, name: id, art: "koerper", handle, platzierung: [...EINHEIT], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...extra });
const ERZ: Erzeuger = { art: "quader", version: 1, parameter: { breite: 20 } };
const MERKMAL_ROH: Merkmal = { id: "m0", art: "testloch", version: 1, parameter: { r: 2 }, orte: [{ p: [5, 5, 10], achse: [0, 0, 1], x: [1, 0, 0], tiefe: 4 }], flaechen: [] };

// Merkmal-Art „testloch“ (nur Test): Sackloch Radius r, Tiefe `tiefe` längs −achse; das Werkzeug ragt 0,5 mm aus der
// Fläche (Überstand nur an der Austrittsfläche, §1.3 Nr. 10). Abgezogen wird π r² · tiefe.
merkmalArtAnmelden({
  art: "testloch",
  werkzeuge: (m, orte) => orte.map((o) => ({ art: "zylinder", basis: plus(o.p, mal(o.achse, 0.5)), achse: mal(o.achse, -1), radius: m.parameter.r as number, hoehe: (o.tiefe ?? 1) + 0.5, rolle: "schaft" })),
});
const loch = (r: number, t: number) => Math.PI * r * r * t;

// ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────────

await test("tagsNachfuehren/farbenNachfuehren: Kette einbacken → boolean, geteilt, gelöscht, nicht genannt", () => {
  const backen: TagHistorie = { abbildung: [[1, [11]], [2, [12]], [3, [13]]], erzeugtAus: [] };
  const bool: TagHistorie = { abbildung: [[11, [21, 22]], [12, []], [13, [13]]], erzeugtAus: [] };
  const k = tagsNachfuehren([1, 2, 3, 4], backen, null, bool);
  assert.deepEqual([...k], [[1, [21, 22]], [2, []], [3, [13]], [4, [4]]]);
  assert.deepEqual(farbenNachfuehren([[1, "#ff0000"], [2, "#00ff00"], [4, "#0000ff"]], backen, bool), [[21, "#ff0000"], [22, "#ff0000"], [4, "#0000ff"]]);
  assert.deepEqual(farbenNachfuehren([]), []);
});

await test("flach: Erzeuger, Merkmale, basis weg – Rest bleibt; neue Lage rechnet druckOben und Einlagen um", () => {
  const o = koerper("a", 5, {
    name: "Teil",
    farbe: "#123456",
    gruppe: "g1",
    erzeuger: ERZ,
    merkmale: [MERKMAL_ROH],
    basisHandle: 4,
    einheit: "e1",
    flaechenFarben: [[1, "#ff0000"]],
    druckOben: [1, 0, 0],
    einlagen: [{ id: "e", art: "magnet", mitte: [1, 0, 0], achse: [1, 0, 0], unten: -1, oben: 2, radius: 3, eingeschlossen: true, parameter: {} }],
    platzierung: matMal(verschiebung([10, 0, 0]), matMal(drehung([0, 0, 1], 90), skalierung(2))),
  });
  const f = flach(o, { handle: 9, historien: [{ abbildung: [[1, [7]]], erzeugtAus: [] }] });
  assert.equal(f.handle, 9);
  for (const weg of ["erzeuger", "merkmale", "basisHandle"]) assert.equal(weg in f, false, weg);
  assert.deepEqual([f.id, f.name, f.farbe, f.gruppe, f.einheit], ["a", "Teil", "#123456", "g1", "e1"]);
  assert.deepEqual(f.flaechenFarben, [[7, "#ff0000"]]);
  assert.deepEqual(f.platzierung, o.platzierung, "ohne neue Lage bleibt die Platzierung");
  assert.deepEqual(f.druckOben, [1, 0, 0]);
  // Boolean in Weltlage: Platzierung EINS – lokale Daten = Welt: P = T(10,0,0)·Rz(90°)·S(2)
  const w = flach(o, { handle: 9, platzierung: EINS });
  vecNahe(w.druckOben!, [0, 1, 0], "druckOben gedreht");
  const e = w.einlagen![0];
  vecNahe(e.mitte, [10, 2, 0], "Mitte = P·(1, 0, 0)");
  vecNahe(e.achse, [0, 1, 0], "Achse");
  assert.deepEqual([e.unten, e.oben, e.radius], [-2, 4, 6], "Längen × Maßstab 2");
  assert.deepEqual(w.platzierung, EINS);
});

await test("geometrieErsetzen: Maße folgen eindeutigen Tags, auf gelöschten/geteilten Flächen fallen sie weg (Hinweis)", () => {
  const mass = (id: string, tag: Tag) => ({ id, name: id, art: "mass" as const, platzierung: [...EINHEIT], sichtbar: true, gesperrt: false, massArt: "abstand" as const, ziele: [{ objekt: "a", tag }, { objekt: "b" , punkt: [0, 0, 0] as Vec3 }], wert: 5, position: [0, 0, 0] as Vec3 });
  let s = [koerper("a", 1, { erzeuger: ERZ }), koerper("b", 2), mass("m1", 5), mass("m2", 6), mass("m3", 7), mass("m4", 8)].reduce((x, o) => mitObjekt(x, o as SzObjekt), leereSzene());
  const h: TagHistorie = { abbildung: [[5, [15]], [6, []], [7, [17, 18]]], erzeugtAus: [] };
  const r = geometrieErsetzen(s, "a", { handle: 3, historien: [h] });
  s = r.szene;
  assert.deepEqual((s.objekte.get("m1") as { ziele: { tag?: Tag }[] }).ziele[0].tag, 15);
  assert.equal(s.objekte.has("m2") || s.objekte.has("m3"), false);
  assert.equal((s.objekte.get("m4") as { ziele: { tag?: Tag }[] }).ziele[0].tag, 8, "nicht genannt = unverändert");
  assert.deepEqual(r.hinweise, ["2 Maße auf geänderten Flächen entfernt"]);
  assert.equal((s.objekte.get("a") as K).erzeuger, undefined);
});

await test("Anker: ankerOrt ↔ ankerAus, Rahmen-Prüfung, Querrichtung; merkmaleSperre", () => {
  const r = { ursprung: [30, 0, 0] as Vec3, u: [0, 1, 0] as Vec3, v: [0, 0, 1] as Vec3 }; // rechte Wand, n = +X
  const a = ankerAus("rechts", r, [30, 8, 5], [1, 0, 0], [0, 1, 0]);
  assert.deepEqual(a, { bezug: "rechts", u: 8, v: 5, richtung: [0, 0, 1], x: [1, 0, 0] });
  const o = ankerOrt(a, { ...r, ursprung: [50, 0, 0] });
  assert.deepEqual(o, { p: [50, 8, 5], achse: [1, 0, 0], x: [0, 1, 0] });
  assert.deepEqual(ankerOrt({ bezug: "rechts", u: 1, v: 2, richtung: [0, 0, 1] }, r).x, [0, 1, 0], "ohne x: u des Rahmens");
  assert.ok(rahmenGueltig(r) && !rahmenGueltig({ ...r, v: [0, 1, 1] }) && !rahmenGueltig({ ...r, u: [0, 2, 0] }));
  const mit = (art: string, version = 1) => koerper("x", 1, { name: "X", merkmale: [{ ...MERKMAL_ROH, art, version }] });
  assert.equal(merkmaleSperre(mit("testloch")), null);
  assert.match(merkmaleSperre(mit("zukunft"))?.grund ?? "", /„zukunft“, das diese Formwerk-Version nicht nachrechnen kann/);
  assert.match(merkmaleSperre(mit("testloch", 2))?.grund ?? "", /v2 mit neuerer Formwerk-Version/);
  assert.equal(merkmaleSperre(koerper("y", 1)), null);
});

// ── 2. Kern ─────────────────────────────────────────────────────────────────────────────────────────────────
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden();
const anfragen = new Map<string, number>();
const kern: KernV2 = {
  anfrage<A extends Art>(art: A, daten: Anfragen[A], o?: Parameters<KernV2["anfrage"]>[2]) {
    anfragen.set(art, (anfragen.get(art) ?? 0) + 1);
    return roh.anfrage(art, daten, o);
  },
};
kernSetzen(kern);
const gesehen = new Set<Handle>(); // Obermenge von Szene ∪ Verlauf: die Eigentumsregel gibt nie etwas davon frei
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
katalogAnmelden();
if (!befehl("koerper.schneiden")) befehlAnmelden({ id: "koerper.schneiden", name: "Schneiden", suchbegriffe: [], gruppe: "koerper", typ: "werkzeug", kategorie: "bearbeiten", symbol: "⊗", beschreibung: "Test", braucht: ["koerper"] });
grundwerkzeugeAnmelden();
transformAnmelden();
bohrungAnmelden();
regionenStarten();
erzeugerBearbeitenAnmelden();
erzeugerMethodenAnmelden();
einstellen("bohrung", BohrungVorgabenSchema.parse({}));

// Pilot „wandquader“ (nur Test): Quader breite × tiefe × hoehe mit Bezugsflächen rechts/links/vorne/oben; Deckel als
// Satz-Partner; ohneRechts nimmt die Rolle „rechts“ weg, rahmenFalsch dreht ihre Normale um (u ↔ v)
const WSchema = z.object({ breite: z.number().min(5).max(300), tiefe: z.number().min(5).max(300), hoehe: z.number().min(2).max(100), deckel: z.boolean(), ohneRechts: z.boolean(), rahmenFalsch: z.boolean() });
type WP = z.infer<typeof WSchema>;
const rahmenVon = (p: WP): Record<string, Bezug["rahmen"]> => ({
  rechts: { ursprung: [p.breite, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
  links: { ursprung: [0, p.tiefe, 0], u: [0, -1, 0], v: [0, 0, 1] },
  vorne: { ursprung: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1] },
  oben: { ursprung: [0, 0, p.hoehe], u: [1, 0, 0], v: [0, 1, 0] },
});
const NORMALE: Record<string, Vec3> = { rechts: [1, 0, 0], links: [-1, 0, 0], vorne: [0, -1, 0], oben: [0, 0, 1] };
const WAND: ErzeugerDef<WP, WP> = {
  art: "wandquader",
  version: 1,
  befehl: "test.wandquader",
  name: "Wandquader",
  schema: WSchema,
  vorgaben: () => ({ breite: 30, tiefe: 20, hoehe: 10, deckel: false, ohneRechts: false, rahmenFalsch: false }),
  plan: (p) => ({ ok: true, plan: p }),
  bauen: async (kern, p, o) => {
    const h = await o.cache.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [p.breite, p.tiefe, p.hoehe] });
    const i = await kern.anfrage("info", { handle: h }, { signal: o.signal });
    const r = rahmenVon(p);
    const bezuege: Bezug[] = [];
    for (const rolle of ["rechts", "links", "vorne", "oben"]) {
      if (rolle === "rechts" && p.ohneRechts) continue;
      const tag = i.flaechen.find((f) => f.ebene && laenge(minus(f.ebene.normale, NORMALE[rolle])) < 1e-9)!.tag;
      const rahmen = rolle === "rechts" && p.rahmenFalsch ? { ...r.rechts, u: r.rechts.v, v: r.rechts.u } : r[rolle];
      bezuege.push({ rolle, tag, rahmen });
    }
    const teile: TeilErgebnis[] = [{ rolle: "kasten", name: "Wandquader", handle: h, anordnung: EINS, druckbar: true, bezuege }];
    if (p.deckel) teile.push({ rolle: "deckel", name: "Deckel", handle: await o.cache.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [p.breite, p.tiefe, 2] }), anordnung: verschiebung([0, p.tiefe + 5, 0]), druckbar: true });
    return { teile, info: [], hinweise: [] };
  },
  fragen: () => ({ felder: [{ id: "breite", name: "Breite", einheit: "mm" }, { id: "tiefe", name: "Tiefe", einheit: "mm" }, { id: "hoehe", name: "Höhe", einheit: "mm" }] }),
};
erzeugerAnmelden(WAND);
befehlAnmelden({ id: "test.wandquader", name: "Wandquader", suchbegriffe: [], gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "□", beschreibung: "Pilot (nur Test)" });
ausfuehrungSetzen("test.wandquader", erzeugerAusfuehrung(WAND as unknown as BeliebigerErzeuger));

// Nachrechnen wie erzeuger/ablauf.ts uebernehmen MIT der Patch-Zeile (merkmaleUebernehmen um uebernahmeBauen) – ohne
// Fragen, ein Schritt. Mit --integriert stattdessen über die echte Fern-Methode erzeuger.setzen.
befehlAnmelden({ id: "test.nachrechnen", name: "Nachrechnen", suchbegriffe: [], gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "↻", beschreibung: "Test" });
ausfuehrungSetzen("test.nachrechnen", async (k: Kontext) => {
  const { id, parameter } = k.parameter as { id: string; parameter: Partial<WP> };
  const o = k.zustand().szene.objekte.get(id) as K;
  const def = erzeugerDef(o.erzeuger!.art)!;
  const p = def.schema.parse({ ...o.erzeuger!.parameter, ...parameter });
  const plan = def.plan(p);
  if (!plan.ok) throw new Error(plan.fehler);
  const wb = werkzeugbauFuer(k);
  const bau = await def.bauen(k.kern, plan.plan, { signal: k.signal, cache: wb, belegen: (h) => k.belegen(h) });
  const ziel = satzPruefen(satzAufloesen(k.zustand().szene, id), def);
  const tagsVon = async (h: Handle) => {
    const i = await k.kern.anfrage("info", { handle: h }, { signal: k.signal });
    return new Set<Tag>([...i.flaechen.map((f) => f.tag), ...i.kanten.map((x) => x.tag)]);
  };
  const u = await merkmaleUebernehmen(k, teileZuordnen(ziel, bau.teile).liste, bau, (erg) => uebernahmeBauen(k.zustand(), def, p, erg, ziel, tagsVon));
  k.uebernehmen(`${def.name} geändert`, u.zustand);
  if (u.hinweise.length) meldung.value = { text: u.hinweise.join(" · "), art: "info" };
});
const kx = (): FernKontext => ({ methode: "erzeuger.setzen", signal: new AbortController().signal, client: { id: 7, name: "test", cwd: null }, zeitlimitMs: 0 });
async function nachrechnen(id: string, parameter: Partial<WP>): Promise<string> {
  meldung.value = null;
  if (integriert) {
    try {
      const r = (await ausfuehren("erzeuger.setzen", { id, parameter }, kx())) as { hinweise: string[] };
      return r.hinweise.join(" · ");
    } catch (e) {
      const f = fehlerBild(e);
      throw new Error(`erzeuger.setzen: ${f.kuerzel} ${f.text}`);
    }
  }
  const r = await starten("test.nachrechnen", { parameter: { id, parameter } });
  assert.equal(r.status, "fertig", `Nachrechnen: ${r.meldung ?? ""}`);
  return (meldung.peek() as { text: string } | null)?.text ?? "";
}

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 10000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
async function bedienen(id: string, ...liste: Antwort[]) {
  meldung.value = null;
  const lauf = starten(id);
  const gesehenF: Anforderung[] = [];
  for (const a of liste) {
    const f = await warteAuf(() => anforderung.value, `Anforderung in ${id}`);
    gesehenF.push(f);
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  const r = await lauf;
  assert.equal(aktiv.value, null, `${id} läuft noch`);
  return { r, gesehen: gesehenF };
}
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const fertig: Antwort = { art: "fertig" };
const klick = (p: Vec3, extra: Partial<{ objekt: string; tag: number }> = {}): Antwort => ({ art: "punkt", punkt: { p, ...extra } });
const objekt = (id: string) => zustand.value.szene.objekte.get(id) as K;
const koerperListe = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
const info = (h: Handle) => kern.anfrage("info", { handle: h });
const volumen = async (h: Handle) => (await info(h)).volumen;
const waehlen = (ids: string[], teile: { objekt: string; art: "flaeche" | "kante"; tag: Tag }[] = []) => uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: ids, teile } }, true);
// Aufbau im Befehlsrahmen: was dabei entsteht, ist belegt – das Kern-Aufräumen (zustand.ts) räumt es nicht weg,
// bevor es in der Szene steht
befehlAnmelden({ id: "test.aufbau", name: "Aufbau", suchbegriffe: [], gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "·", beschreibung: "Test" });
ausfuehrungSetzen("test.aufbau", (k: Kontext) => (k.parameter as (k: Kontext) => Promise<void>)(k));
async function imBefehl(f: (k: Kontext) => Promise<void>) {
  const r = await starten("test.aufbau", { parameter: f });
  assert.equal(r.status, "fertig", `Aufbau: ${r.meldung ?? ""}`);
}
const primitiv = async (k: Kontext, def: Anfragen["primitiv"]["def"]) => {
  const h = (await k.kern.anfrage("primitiv", { def })).koerper;
  k.belegen(h);
  return h;
};
const quaderH = (k: Kontext, ecke: Vec3, groesse: Vec3) => primitiv(k, { art: "quader", ecke, groesse });
// Invariante und Merkmal-Löschen im Befehl (belegt): sonst räumt das Kern-Aufräumen Zwischenstände weg
async function invariante(o: K) {
  let r: Awaited<ReturnType<typeof invariantePruefen>> | null = null;
  await imBefehl(async (k) => void (r = await invariantePruefen(k.kern, o, { belegen: (h) => k.belegen(h) })));
  return r!;
}
async function entfernen(o: K, id: string) {
  let r: K | null = null;
  await imBefehl(async (k) => void (r = await merkmalEntfernen(k.kern, o, id, { belegen: (h) => k.belegen(h) })));
  return r!;
}
// Fläche mit Normale n (lokal) und größtem Abstand längs n
async function flaecheMit(h: Handle, n: Vec3) {
  const fl = (await info(h)).flaechen.filter((f) => f.ebene && laenge(minus(f.ebene.normale, n)) < 1e-9);
  fl.sort((a, b) => b.mitte[0] * n[0] + b.mitte[1] * n[1] + b.mitte[2] * n[2] - (a.mitte[0] * n[0] + a.mitte[1] * n[1] + a.mitte[2] * n[2]));
  return fl[0];
}
// Lokales Sollmaß: Abstand eines Weltpunkts zum Körper (0 = im Material oder auf der Oberfläche)
async function abstand(o: K, welt: Vec3) {
  const lokal = anwenden(invers4(o.platzierung), welt);
  return (await kern.anfrage("messen", { a: { handle: o.handle }, b: { punkt: lokal } })).abstand;
}
const invers4 = (m: Matrix4): Matrix4 => {
  // nur starre Platzierungen in diesem Test: Rᵀ, −Rᵀ·t
  const r: Matrix4 = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
  const t = anwenden(r, [m[12], m[13], m[14]]);
  return [...r.slice(0, 12), -t[0], -t[1], -t[2], 1];
};

// Körper mit Erzeuger und Merkmal (körperlokales Sackloch r 2, Tiefe 4 von oben bei (5, 5)) und roter Oberseite,
// in einer verschobenen + gedrehten Lage (einbacken-Pfad der Booleans). V = 20·20·10 − π·4·4.
const V_MERKMAL = 4000 - loch(2, 4);
async function merkmalKoerper(platzierung: Matrix4 = matMal(verschiebung([40, 0, 0]), drehung([0, 0, 1], 90))): Promise<K> {
  laden(leererZustand());
  await imBefehl(async (k) => {
    const basis = await quaderH(k, [0, 0, 0], [20, 20, 10]);
    const r = await merkmaleNachrechnen(k.kern, { basis, merkmale: [MERKMAL_ROH], belegen: (h) => k.belegen(h) });
    const oben = await flaecheMit(r.handle, [0, 0, 1]);
    const o = koerper("k", r.handle, { name: "Teil", erzeuger: ERZ, basisHandle: basis, merkmale: r.merkmale, flaechenFarben: [[oben.tag, "#ff0000"]], platzierung });
    k.uebernehmen("Aufbau", { szene: mitObjekt(leereSzene(), o), auswahl: { objekte: [], teile: [] } });
  });
  istNahe(await volumen(objekt("k").handle), V_MERKMAL, "Merkmal-Körper");
  return objekt("k");
}
const istFlach = (o: K, was: string) => {
  for (const f of ["erzeuger", "merkmale", "basisHandle"] as const) assert.equal(o[f], undefined, `${was}: ${f} noch da`);
};
// Die rote Farbe sitzt genau auf der (lokalen) Oberseite des Ergebnisses
async function farbeOben(o: K, was: string, n: Vec3 = [0, 0, 1]) {
  const oben = await flaecheMit(o.handle, n);
  assert.deepEqual(o.flaechenFarben.map(([t]) => t), [oben.tag], `${was}: Farbe auf ${o.flaechenFarben.map(([t]) => t)}, Oberseite ist ${oben.tag}`);
}

console.log(`Kern: ${kernArt}${integriert ? " · integriert (erzeuger.setzen)" : ""}`);

await test(`[${kernArt}] Merkmal anlegen: basis − Werkzeug, flaechen ⊂ Ergebnis, Invariante; Gegenprobe ohne Abzug fällt durch`, async () => {
  const o = await merkmalKoerper();
  const m = o.merkmale![0];
  const tags = new Set((await info(o.handle)).flaechen.map((f) => f.tag));
  assert.ok(m.flaechen.length >= 2 && m.flaechen.every((t) => tags.has(t)), `Lochflächen ${m.flaechen}`);
  const zyl = (await info(o.handle)).flaechen.filter((f) => m.flaechen.includes(f.tag) && f.typ === "zylinder");
  assert.equal(zyl.length, 1);
  istNahe(zyl[0].achse!.radius, 2, "Lochradius");
  const inv = await invariante(o);
  assert.ok(inv.ok, inv.grund);
  istNahe(inv.soll, V_MERKMAL, "soll");
  const falsch = await invariante({ ...o, handle: o.basisHandle! });
  assert.equal(falsch.ok, false, "handle = basis widerspricht dem Merkmal");
});

await test(`[${kernArt}] Flächenfarben überleben Boolean (Dialog, Ein-Klick, Weltlage) und Rundung/Bohrung (lokal); jede Direktbearbeitung macht flach`, async () => {
  // Dialog-Boolean: Abziehen eines Zylinders (Ø 4 durch die Mitte) – Weltlage, Oberseite rot
  let o = await merkmalKoerper();
  const stiftDazu = (id: string) =>
    imBefehl(async (k) => {
      const s = koerper(id, await primitiv(k, { art: "zylinder", basis: [30, 10, -1], achse: [0, 0, 1], radius: 2, hoehe: 12 }));
      k.uebernehmen("Stift", { szene: mitObjekt(k.zustand().szene, s), auswahl: { objekte: ["k", id], teile: [] } });
    });
  await stiftDazu("s");
  await bedienen("koerper.boolean", { art: "wahl", wert: "abziehen" }, fertig);
  o = objekt("k");
  istFlach(o, "Boolean");
  assert.deepEqual(o.platzierung, EINS, "Weltlage");
  istNahe(await volumen(o.handle), V_MERKMAL - loch(2, 10), "Boolean-Volumen");
  await farbeOben(o, "Dialog-Boolean");
  // Ein-Klick-Abziehen
  o = await merkmalKoerper();
  await stiftDazu("s2");
  await bedienen("koerper.abziehen");
  istFlach(objekt("k"), "Abziehen");
  await farbeOben(objekt("k"), "Ein-Klick-Abziehen");
  assert.equal(zustand.value.szene.objekte.has("s2"), false, "Werkzeug verbraucht");
  // Rundung (lokal, Platzierung bleibt) an einer senkrechten Kante
  o = await merkmalKoerper();
  const kante = (await info(o.handle)).kanten.find((e) => e.typ === "linie" && Math.abs(e.a[2] - e.b[2]) > 9 && nahe(e.a[0], 20) && nahe(e.a[1], 20))!;
  waehlen([], [{ objekt: o.id, art: "kante", tag: kante.tag }]);
  await bedienen("bearbeiten.rundung", tippen(1));
  istFlach(objekt("k"), "Rundung");
  assert.deepEqual(objekt("k").platzierung, o.platzierung, "Rundung lokal");
  await farbeOben(objekt("k"), "Rundung");
  // Fase
  o = await merkmalKoerper();
  const kante2 = (await info(o.handle)).kanten.find((e) => e.typ === "linie" && Math.abs(e.a[2] - e.b[2]) > 9 && nahe(e.a[0], 0) && nahe(e.a[1], 0))!;
  waehlen([], [{ objekt: o.id, art: "kante", tag: kante2.tag }]);
  await bedienen("bearbeiten.fase", tippen(1));
  istFlach(objekt("k"), "Fase");
  await farbeOben(objekt("k"), "Fase");
  // Bohrung auf dem Körper mit Merkmal → flach (Abnahme W2-1), Loch M3 durch, Oberseite bleibt rot
  o = await merkmalKoerper(EINS);
  const oben = await flaecheMit(o.handle, [0, 0, 1]);
  await bedienen("koerper.bohrung", klick([15, 15, 10], { objekt: o.id, tag: oben.tag }), fertig);
  const b = objekt("k");
  istFlach(b, "Bohrung");
  const rs = lochMasse("M3", "durchgang", { passung: "normal" }, startZugabe()).schaft.d / 2;
  istNahe(await volumen(b.handle), V_MERKMAL - loch(rs, 10), "Bohrung-Volumen", 1e-4);
  await farbeOben(b, "Bohrung");
  // Verschieben flacht NICHT (§1.3 Nr. 14)
  o = await merkmalKoerper();
  waehlen([o.id]);
  await bedienen("transform.verschieben", tippen(5, 0, 0));
  const v = objekt("k");
  assert.equal(v.handle, o.handle);
  assert.deepEqual(v.merkmale, o.merkmale);
  assert.equal(v.basisHandle, o.basisHandle);
  assert.equal(v.erzeuger, o.erzeuger);
});

await test(`[${kernArt}] Hochziehen mit Auto-Boolean auf dem Merkmal-Körper → flach, Farbe folgt (einbacken + hochziehen)`, async () => {
  const o = await merkmalKoerper(verschiebung([40, 0, 0])); // verschoben: Auto-Boolean in Weltlage (einbacken)
  // Rechteck 4 × 4 auf der Oberseite (Welt z = 10) bei (52, 12) → 3 mm vereint
  const oben = await flaecheMit(o.handle, [0, 0, 1]);
  await bedienen("kurven.rechteck", klick([52, 12, 10], { objekt: o.id, tag: oben.tag }), tippen(4, 4));
  const kurve = [...zustand.value.szene.objekte.values()].find((x) => x.art === "skizze")!; // F11 B1: Rechteck = Skizze
  waehlen([kurve.id]);
  await bedienen("koerper.hochziehen", tippen(3));
  const k = objekt("k");
  istFlach(k, "Hochziehen");
  istNahe(await volumen(k.handle), V_MERKMAL + 4 * 4 * 3, "vereint");
  assert.deepEqual(k.platzierung, EINS, "Weltlage");
  assert.equal(k.flaechenFarben.length, 1, "Oberseite bleibt eine rote Fläche (mit Loch für den Vorsprung)");
  const rot = (await info(k.handle)).flaechen.find((f) => f.tag === k.flaechenFarben[0][0])!;
  istNahe(rot.mitte[2], 10, "rote Fläche liegt auf z 10");
});

await test(`[${kernArt}] Invariante handle ≡ basis − Werkzeuge nach Verschieben, Speichern und Laden`, async () => {
  const o = await merkmalKoerper();
  waehlen([o.id]);
  await bedienen("transform.verschieben", tippen(0, 7, 0));
  let p = objekt("k");
  assert.ok((await invariante(p)).ok, "nach Verschieben");
  const szene = await projektLesen(await projektSchreiben(zustand.value));
  laden(alsZustand(szene));
  p = objekt("k");
  assert.deepEqual(p.merkmale, o.merkmale, "Merkmale überleben Speichern/Laden");
  assert.notEqual(p.basisHandle, undefined);
  istNahe(await volumen(p.basisHandle!), 4000, "basis geladen");
  const inv = await invariante(p);
  assert.ok(inv.ok, inv.grund);
  istNahe(inv.ist, V_MERKMAL, "geladen");
  assert.deepEqual(p.flaechenFarben.length, 1);
});

await test(`[${kernArt}] Merkmal löschen (Baustein für R2): aktiv → aus basis neu, Farben bleiben gültig; letztes → basis weg`, async () => {
  const o = await merkmalKoerper(EINS);
  // zweites Merkmal (r 1, Tiefe 2 bei (15, 15)) dazu: beide in einem Abzug
  const zwei: Merkmal = { ...MERKMAL_ROH, id: "m2", parameter: { r: 1 }, orte: [{ p: [15, 15, 10], achse: [0, 0, 1], x: [1, 0, 0], tiefe: 2 }] };
  let mit2 = o;
  await imBefehl(async (k) => {
    const r = await merkmaleNachrechnen(k.kern, { basis: o.basisHandle!, merkmale: [...o.merkmale!, zwei], belegen: (h) => k.belegen(h) });
    mit2 = { ...o, handle: r.handle, merkmale: r.merkmale, flaechenFarben: [] };
    k.uebernehmen("zwei Merkmale", { szene: mitObjekt(k.zustand().szene, mit2), auswahl: { objekte: [], teile: [] } });
  });
  istNahe(await volumen(mit2.handle), 4000 - loch(2, 4) - loch(1, 2), "zwei Löcher in einem Abzug");
  assert.ok((await invariante(objekt("k"))).ok);
  let rest = objekt("k");
  await imBefehl(async (k) => {
    rest = await merkmalEntfernen(k.kern, objekt("k"), "m0", { belegen: (h) => k.belegen(h) });
    k.uebernehmen("Merkmal löschen", { szene: mitObjekt(k.zustand().szene, rest), auswahl: { objekte: [], teile: [] } });
  });
  assert.deepEqual(rest.merkmale?.map((m) => m.id), ["m2"]);
  istNahe(await volumen(rest.handle), 4000 - loch(1, 2), "nur noch das kleine Loch");
  assert.ok((await invariante(rest)).ok);
  const letztes = await entfernen(rest, "m2");
  assert.equal(letztes.handle, rest.basisHandle);
  assert.equal("merkmale" in letztes || "basisHandle" in letztes, false);
  // Farbe auf der Oberseite des Ausgangskörpers: bleibt gültig (Tag existiert) oder fällt weg – nie ein ungültiger Tag
  const m1 = await entfernen(o, "m0");
  const tags = new Set((await info(m1.handle)).flaechen.map((f) => f.tag));
  assert.ok(m1.flaechenFarben.every(([t]) => tags.has(t)));
  istNahe(await volumen(m1.handle), 4000, "ohne Merkmal = basis");
  await assert.rejects(merkmalEntfernen(kern, o, "gibtsnicht"), /kein Merkmal gibtsnicht/);
});

// GPT-Fund W2-1: Werkzeuge über einen Teil-Cache ohne Sitzung sind nach dem Bau verdrängbar – mit kleiner Grenze war
// das erste schon freigegeben, bevor der Boolean kam. Jetzt hält merkmaleNachrechnen eine Sitzung bis zum Ergebnis.
await test(`[${kernArt}] Regression: Werkzeuge über den Teil-Cache (Grenze 1) überleben bis zum Boolean`, async () => {
  laden(leererZustand());
  let vol = 0;
  let frei = -1;
  await imBefehl(async (k) => {
    const basis = await quaderH(k, [0, 0, 0], [20, 20, 10]);
    const m: Merkmal = { ...MERKMAL_ROH, orte: [2, 3, 4].map((t, i) => ({ p: [4 + 6 * i, 5, 10] as Vec3, achse: [0, 0, 1] as Vec3, x: [1, 0, 0] as Vec3, tiefe: t })) };
    const wb = werkzeugbauFuer(k, { grenze: 1 });
    const r = await merkmaleNachrechnen(k.kern, { basis, merkmale: [m], cache: wb, belegen: (h) => k.belegen(h) });
    vol = (await k.kern.anfrage("info", { handle: r.handle })).volumen;
    frei = wb.groesse;
    k.uebernehmen("Test", { szene: mitObjekt(leereSzene(), koerper("k", r.handle, { basisHandle: basis, merkmale: r.merkmale })), auswahl: { objekte: [], teile: [] } });
  });
  istNahe(vol, 4000 - loch(2, 2) - loch(2, 3) - loch(2, 4), "drei Sacklöcher in einem Abzug");
  assert.ok(frei <= 1, `Cache nach dem Bau wieder unter der Grenze: ${frei}`);
});

// ── G12: der Pilot mit Merkmal ──────────────────────────────────────────────────────────────────────────────
// Wandquader 30 × 20 × 10, Merkmal „testloch“ r 2, Tiefe 6, verankert an der Wand „rechts“ bei u = 8 (y), v = 5 (z),
// Achse = Wandnormale. Erwartet: Loch bei (breite, 8, 5) längs −X; V = b·t·h − π·4·6 (30 × 20 × 10: 6000 − 24π).
async function pilotMitMerkmal(): Promise<{ id: string; m: Merkmal }> {
  laden(leererZustand());
  const { r } = await bedienen("test.wandquader", fertig); // Vorgaben 30 × 20 × 10 (gleiche Werte tippen hieße schon „fertig“)
  assert.equal(r.status, "fertig");
  const o = koerperListe()[0];
  const p = WSchema.parse(o.erzeuger!.parameter);
  const rahmen = rahmenVon(p);
  const anker = ankerAus("rechts", rahmen.rechts, [30, 8, 5], [1, 0, 0], [0, 1, 0]);
  const roh: Merkmal = { id: "loch1", art: "testloch", version: 1, parameter: { r: 2 }, orte: [{ p: [30, 8, 5], achse: [1, 0, 0], x: [0, 1, 0], tiefe: 6, anker }], flaechen: [] };
  const bezuege = (await (async () => {
    const i = await info(o.handle);
    return Object.entries(rahmen).map(([rolle, rh]) => ({ rolle, tag: i.flaechen.find((f) => f.ebene && laenge(minus(f.ebene.normale, NORMALE[rolle])) < 1e-9)!.tag, rahmen: rh }));
  })()) as Bezug[];
  let verwaist: string[] = ["?"];
  await imBefehl(async (k) => {
    const rr = await merkmaleNachrechnen(k.kern, { basis: o.handle, merkmale: [roh], bezuege, belegen: (h) => k.belegen(h) });
    verwaist = rr.verwaist;
    k.uebernehmen("Merkmal", { szene: mitObjekt(k.zustand().szene, { ...o, handle: rr.handle, basisHandle: o.handle, merkmale: rr.merkmale }), auswahl: { objekte: [o.id], teile: [] } });
  });
  assert.deepEqual(verwaist, []);
  istNahe(await volumen(objekt(o.id).handle), 6000 - loch(2, 6), "Pilot mit Loch");
  return { id: o.id, m: objekt(o.id).merkmale![0] };
}

await test(`[${kernArt}] Pilot mit Merkmal: Breite +20 → das Loch folgt der rechten Wand (gleiches u/v), ein Schritt, Invariante`, async () => {
  const { id, m } = await pilotMitMerkmal();
  const vor = objekt(id);
  istNahe(await abstand(vor, [27, 8, 5]), 2, "Loch bei x = 30: 3 mm tief auf der Achse liegt die Wand r = 2 entfernt");
  if (integriert) assert.ok(bearbeitbar(vor).ok, "registry: Merkmale sperren nicht mehr");
  const vorher = zustand.value;
  await nachrechnen(id, { breite: 50 });
  const o = objekt(id);
  assert.equal(o.erzeuger?.parameter.breite, 50);
  assert.notEqual(o.basisHandle, vor.basisHandle);
  istNahe(await volumen(o.basisHandle!), 10000, "neue basis 50 × 20 × 10");
  istNahe(await volumen(o.handle), 10000 - loch(2, 6), "Pilot 50 mit Loch");
  const neu = o.merkmale![0];
  assert.deepEqual(neu.orte[0].anker, m.orte[0].anker, "gleiches u/v");
  vecNahe(neu.orte[0].p, [50, 8, 5], "Ort folgt der Wand");
  assert.equal(neu.verwaist, undefined);
  // lokale Sollmaße (messen = Abstand zur Oberfläche): 3 mm tief auf der Lochachse liegt die Lochwand r = 2 entfernt;
  // am alten Ort (x = 27) gibt es keine Lochwand mehr – nächste Fläche ist Ober-/Unterseite, 5 mm
  istNahe(await abstand(o, [47, 8, 5]), 2, "Loch an der neuen Wand", 1e-6);
  istNahe(await abstand(o, [27, 8, 5]), 5, "alter Ort ohne Loch", 1e-6);
  const inv = await invariante(o);
  assert.ok(inv.ok, inv.grund);
  assert.equal((await info(o.handle)).koerper, 1);
  rueckgaengig();
  assert.equal(zustand.value, vorher, "ein Schritt");
});

await test(`[${kernArt}] Bezug verloren → verwaist (u/v außerhalb, Rolle fehlt, Normale gedreht): Daten erhalten, nicht abgezogen, Undo stellt her, zurück = wieder aktiv`, async () => {
  const { id, m } = await pilotMitMerkmal();
  const daten = (x: Merkmal) => ({ ...x, verwaist: undefined, flaechen: undefined });
  for (const [aenderung, grund, volumenSoll] of [
    [{ tiefe: 6 }, /u 8, v 5.*nicht mehr auf „rechts“/, 30 * 6 * 10],
    [{ ohneRechts: true }, /Bezug „rechts“ fehlt/, 6000],
    [{ rahmenFalsch: true }, /zeigt nicht mehr in Richtung/, 6000],
  ] as const) {
    const vorher = zustand.value;
    const hinweis = await nachrechnen(id, aenderung);
    assert.match(hinweis, /verwaist/, `${JSON.stringify(aenderung)}: Hinweis`);
    assert.match(hinweis, grund);
    const o = objekt(id);
    const mm = o.merkmale![0];
    assert.equal(mm.verwaist, true);
    assert.deepEqual(daten(mm), daten(m), "Daten unverändert (Parameter, Orte, Anker)");
    assert.equal(o.handle, o.basisHandle, "nicht abgezogen");
    const geloescht = await entfernen(o, mm.id); // „löschen“ eines verwaisten: Handle bleibt, basis weg
    assert.equal(geloescht.handle, o.handle);
    assert.equal("merkmale" in geloescht || "basisHandle" in geloescht, false);
    istNahe(await volumen(o.handle), volumenSoll, `${JSON.stringify(aenderung)}: voller Quader`);
    assert.ok((await invariante(o)).ok, "verwaiste Merkmale zählen nicht");
    // das Projekt bleibt speicherbar (Schema: Flächen verwaister Merkmale sind frei)
    await projektSchreiben(zustand.value);
    rueckgaengig();
    assert.equal(zustand.value, vorher, "Undo stellt her");
    assert.equal(objekt(id).merkmale![0].verwaist, undefined);
  }
  // verwaist → wieder passend: aktiv, Loch wieder da
  await nachrechnen(id, { tiefe: 6 });
  const hinweis = await nachrechnen(id, { tiefe: 20 });
  assert.match(hinweis, /wieder aktiv/);
  const o = objekt(id);
  assert.equal(o.merkmale![0].verwaist, undefined);
  istNahe(await volumen(o.handle), 6000 - loch(2, 6), "wieder abgezogen");
  assert.ok((await invariante(o)).ok);
});

await test(`[${kernArt}] Merkmal ohne Anker (körperlokal) trifft nach dem Nachrechnen nichts mehr → verwaist mit Meldung statt still weg; zurück → wieder aktiv`, async () => {
  laden(leererZustand());
  const { r } = await bedienen("test.wandquader", fertig);
  assert.equal(r.status, "fertig");
  const o = koerperListe()[0];
  // Sackloch r 2, Tiefe 4 von oben bei (25, 10), ohne Anker: bei Breite 20 läge es neben dem Quader
  const roh: Merkmal = { id: "frei", art: "testloch", version: 1, parameter: { r: 2 }, orte: [{ p: [25, 10, 10], achse: [0, 0, 1], x: [1, 0, 0], tiefe: 4 }], flaechen: [] };
  await imBefehl(async (k) => {
    const rr = await merkmaleNachrechnen(k.kern, { basis: o.handle, merkmale: [roh], belegen: (h) => k.belegen(h) });
    k.uebernehmen("Merkmal", { szene: mitObjekt(k.zustand().szene, { ...o, handle: rr.handle, basisHandle: o.handle, merkmale: rr.merkmale }), auswahl: { objekte: [o.id], teile: [] } });
  });
  istNahe(await volumen(objekt(o.id).handle), 6000 - loch(2, 4), "Loch abgezogen");
  const m = objekt(o.id).merkmale![0];
  const vorher = zustand.value;
  assert.match(await nachrechnen(o.id, { breite: 20 }), /„testloch“ verwaist \(trifft den Körper nicht mehr\)/);
  const x = objekt(o.id);
  assert.equal(x.merkmale![0].verwaist, true);
  assert.deepEqual({ ...x.merkmale![0], verwaist: undefined }, { ...m, verwaist: undefined }, "Daten erhalten");
  assert.equal(x.handle, x.basisHandle, "nicht abgezogen");
  istNahe(await volumen(x.handle), 4000, "voller Quader 20 × 20 × 10");
  assert.ok((await invariante(x)).ok);
  rueckgaengig();
  assert.equal(zustand.value, vorher, "Undo stellt her");
  await nachrechnen(o.id, { breite: 20 });
  assert.match(await nachrechnen(o.id, { breite: 30 }), /wieder aktiv/);
  istNahe(await volumen(objekt(o.id).handle), 6000 - loch(2, 4), "wieder abgezogen");
  assert.equal(objekt(o.id).merkmale![0].verwaist, undefined);
});

await test(`[${kernArt}] Duplizieren eines Satzes → neue Satz-Id, neue Gruppe, Partner zeigen auf die Kopien; einzeln kopiert → ohne Satz; Einheiten neu`, async () => {
  laden(leererZustand());
  // Satz aus Kasten und Deckel: Startparameter über „zuletzt benutzt“ (deckel = true)
  einstellen("befehlsVorgaben", {});
  vorgabenMerken("test.wandquader", { deckel: true });
  await bedienen("test.wandquader", fertig);
  einstellen("befehlsVorgaben", {});
  const [kasten, deckel] = koerperListe();
  assert.ok(kasten.erzeuger?.satz && deckel.erzeuger?.satz, "Satz aus zwei Teilen");
  const satzAlt = kasten.erzeuger!.satz!.id;
  const gruppeAlt = kasten.gruppe!;
  assert.equal(deckel.gruppe, gruppeAlt);
  // starre Druckeinheit (G15) an beiden Teilen
  uebernehmen("Einheit", { szene: [kasten, deckel].reduce((s: Szene, o) => mitObjekt(s, { ...o, einheit: "u1" }), zustand.value.szene), auswahl: { objekte: [kasten.id, deckel.id], teile: [] } });
  await bedienen("bearbeiten.duplizieren");
  const kopien = koerperListe().filter((o) => o.id !== kasten.id && o.id !== deckel.id);
  assert.equal(kopien.length, 2);
  const [k1, k2] = kopien;
  const satzNeu = k1.erzeuger!.satz!.id;
  assert.notEqual(satzNeu, satzAlt);
  assert.equal(k2.erzeuger!.satz!.id, satzNeu);
  assert.deepEqual(k1.erzeuger!.satz!.partner, [k2.id]);
  assert.deepEqual(k2.erzeuger!.satz!.partner, [k1.id]);
  assert.equal(objekt(kasten.id).erzeuger!.satz!.id, satzAlt, "Original unverändert");
  assert.deepEqual(objekt(kasten.id).erzeuger!.satz!.partner, [deckel.id]);
  assert.notEqual(k1.gruppe, gruppeAlt, "eigene Gruppe");
  assert.equal(k1.gruppe, k2.gruppe);
  const g = zustand.value.szene.gruppen.find((x) => x.id === k1.gruppe)!;
  assert.equal(g.name, "Wandquader 2");
  assert.ok(k1.einheit && k1.einheit === k2.einheit && k1.einheit !== "u1", "neue gemeinsame Einheit");
  assert.equal(satzAufloesen(zustand.value.szene, kasten.id).mitglieder.length, 2, "Original-Satz eindeutig");
  assert.equal(satzAufloesen(zustand.value.szene, k1.id).mitglieder.length, 2, "Kopie-Satz eindeutig");
  // nur den Deckel kopieren: eigenständig, ohne Satz und Einheit, bleibt in der Gruppe
  waehlen([deckel.id]);
  await bedienen("bearbeiten.duplizieren");
  const allein = objekt(zustand.value.auswahl.objekte[0]);
  assert.deepEqual([allein.erzeuger?.satz?.rolle, allein.erzeuger?.satz?.partner], [objekt(deckel.id).erzeuger?.satz?.rolle, []], "Einzelkopie: Rolle bleibt, eigener Satz ohne Partner");
  assert.equal(allein.einheit, undefined);
  assert.equal(allein.gruppe, gruppeAlt);
  await projektSchreiben(zustand.value); // Schema gültig
});

// ── Gr5: Verbinden (greifen-synthese L8) ────────────────────────────────────────────────────────────────────
await test(`[${kernArt}] L8 Verbinden: 20³-Würfel mit 10 mm Überlappung → 12 000, Ziel bleibt; getrennt → 2 Teile + Hinweis; Schneiden ohne Überlappung → Fehler; Abziehen; klein im groß`, async () => {
  const aufbau = async (b: Vec3, groesseB = 20) => {
    laden(leererZustand());
    await imBefehl(async (k) => {
      const a = koerper("a", await quaderH(k, [0, 0, 0], [20, 20, 20]), { name: "Würfel A", gruppe: "g", farbe: "#00ff00" });
      const bb = koerper("b", await quaderH(k, [0, 0, 0], [groesseB, groesseB, groesseB]), { name: "Würfel B", platzierung: verschiebung(b) });
      k.uebernehmen("Aufbau", { szene: { ...[a, bb].reduce((s: Szene, o) => mitObjekt(s, o), leereSzene()), gruppen: [{ id: "g", name: "G", offen: true }] }, auswahl: { objekte: ["a", "b"], teile: [] } });
    });
  };
  await aufbau([10, 0, 0]);
  await bedienen("koerper.vereinen");
  const a = objekt("a");
  istNahe(await volumen(a.handle), 12000, "Vereinen");
  assert.deepEqual([a.id, a.name, a.gruppe, a.farbe, zustand.value.szene.objekte.has("b")], ["a", "Würfel A", "g", "#00ff00", false]);
  assert.equal((await info(a.handle)).koerper, 1);
  await aufbau([10, 0, 0]);
  await bedienen("koerper.abziehen");
  istNahe(await volumen(objekt("a").handle), 4000, "Abziehen");
  await aufbau([10, 0, 0]);
  await bedienen("koerper.schneiden");
  istNahe(await volumen(objekt("a").handle), 4000, "Schneiden");
  // getrennt
  await aufbau([30, 0, 0]);
  await bedienen("koerper.vereinen");
  assert.equal((await info(objekt("a").handle)).koerper, 2);
  assert.match(meldung.value?.text ?? "", /berühren sich nicht – ein Objekt aus 2 Teilen/);
  await aufbau([30, 0, 0]);
  const vorher = zustand.value.szene;
  const { r } = await bedienen("koerper.schneiden");
  assert.equal(r.status, "fehler");
  assert.match(r.meldung ?? "", /überlappen nicht/);
  assert.equal(zustand.value.szene, vorher, "nichts geändert");
  // klein ganz im großen
  await aufbau([5, 5, 5], 5);
  await bedienen("koerper.vereinen");
  istNahe(await volumen(objekt("a").handle), 8000, "klein im groß");
  // mit einem Körper: Fehler statt Schritt
  waehlen(["a"]);
  assert.equal((await bedienen("koerper.vereinen")).r.status, "fehler");
});

console.log(`\nAlle ${n} Merkmal-Tests bestanden (Kern: ${kernArt}${integriert ? ", integriert" : ""}).`);

if (!kernArg) {
  const addon = fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
  if (process.env.FORMWERK_OHNE_NATIV === "1") console.log("⚠ FORMWERK_OHNE_NATIV=1 – nativer Durchlauf übersprungen");
  else if (!existsSync(process.env.FW_ADDON_PATH ?? addon)) console.log("⚠ fwkern nicht gebaut (npm run build:kern) – nativer Durchlauf übersprungen");
  else {
    const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "--kern=nativ", ...(integriert ? ["--integriert"] : [])], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
process.exit(0);
