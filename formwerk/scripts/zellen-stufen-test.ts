// Vorschau-Stufen, Dialog nach den Werten und Teil-Cache für Zell-Plugins (docs/plugins.md#vorschau-und-stufen) – über
// den echten Rahmen (Befehl, Vorschau, Übernehmen, Fern) und einen echten Kern. Die Probe ist ein kleines Zell-Plugin
// („Stufenkiste“):
//   - stufen: der volle Bau (n Zellen mit Loch, eine Zelle aus dem Teil-Cache, die übrigen als Kopien) und ein Umriss
//     (ein Quader aus dem Werkzeug-Cache); der Plan sagt „umriss“ ab 4 Zellen;
//   - fragen(p): ohne Deckel kein Feld „Höhe“, mit Deckel höchstens 5 Zellen.
// node scripts/zellen-stufen-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { effect } from "@preact/signals";
import { vorschauKoerper } from "../src/app/hilfen.ts";
import { kernSetzen, laden, offeneAnfragen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Anforderung, anforderung, type Antwort, antworten, infoZeilen, meldung, starten } from "../src/befehle/rahmen.ts";
import { befehl } from "../src/befehle/register.ts";
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden, pluginNeuGeladen } from "../src/erzeuger/ablauf.ts";
import { vorschauKernSetzen } from "../src/erzeuger/stufen.ts";
import { ausfuehren, type FernKontext } from "../src/fern/verteiler.ts";
import type { Art, Handle, KernV2 } from "../src/kern2/protokoll.ts";
import { handlesVon, leererZustand, type SzObjekt } from "../src/szene/szene.ts";
import { eigentumEinrichten } from "../src/werkzeuge/werkzeugbau.ts";
import { einstellen } from "../src/zustand/einstellungen.ts";
import { zellenPluginAusCode } from "./zellen-plugin.ts";

let n = 0;
const test = async (name: string, f: () => unknown | Promise<unknown>) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
  n++;
};
const nahe = (ist: number, soll: number, tol = 1e-3) => assert.ok(Math.abs(ist - soll) <= tol, `${ist} statt ${soll}`);

const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let roh: KernV2;
if (kernArt === "nativ") roh = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  roh = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);
// Zählt die Zylinder (das Loch jeder neu gebauten Zelle) – so zeigt sich, ob die Zelle aus dem Cache kam
let zylinder = 0;
const kern: KernV2 = {
  anfrage: ((art: Art, daten: unknown, o?: { signal?: AbortSignal }) => {
    if (art === "primitiv" && (daten as { def?: { art?: string } }).def?.art === "zylinder") zylinder++;
    return roh.anfrage(art, daten as never, o);
  }) as KernV2["anfrage"],
};
const info = (h: Handle) => kern.anfrage("info", { handle: h });

const PROBE = `
export default function (fw) {
  let versuche7 = 0; // n = 7: der zweite Plan scheitert einmal (Enter auf einem Umriss, Prüfung)
  fw.erzeuger({
    art: "kiste", version: 1, name: "Stufenkiste", stufen: true,
    parameter: {
      n: fw.anzahl(2, { name: "Zellen", min: 1, max: 20 }),
      deckel: fw.schalter(false, { name: "Deckel", taste: "d" }),
      hoehe: fw.mm(10, { name: "Höhe", min: 1, max: 100, ort: "seite", abschnitt: "Maße" }),
    },
    katalog: { symbol: "▦", beschreibung: "Probe für Stufen" },
    fragen: (p) => ({ hinweis: "Kiste " + p.n, felder: { n: { max: p.deckel ? 5 : 20 } }, verstecken: p.deckel ? [] : ["hoehe"] }),
    plan(p) {
      if (p.deckel && p.n > 5) throw fw.fehler("Mit Deckel höchstens 5 Zellen", "n");
      if (p.n === 7 && ++versuche7 === 2) throw fw.fehler("einmal nicht", "n");
      return { plan: { n: p.n, h: p.deckel ? p.hoehe : 10 }, vorschau: p.n > 3 ? "umriss" : "voll", info: [{ name: "Zellen", wert: String(p.n) }], hinweise: p.n > 10 ? ["viele Zellen"] : [] };
    },
    async bauen(plan, kern, o) {
      if (o.stufe === "umriss") {
        const u = await kern.cache.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [10 * plan.n, 10, plan.h] });
        return { teile: [{ rolle: "kiste", name: "Kiste", handle: u }] };
      }
      const zelle = await kern.cache.teil("zelle:" + plan.h, async () => {
        const w = await kern.quader({ ecke: [0, 0, 0], groesse: [10, 10, plan.h] });
        const loch = await kern.werkzeug({ art: "zylinder", basis: [5, 5, -1], achse: [0, 0, 1], radius: 2, hoehe: plan.h + 2 });
        return kern.abziehen(w, loch);
      });
      const kopien = [];
      for (let i = 1; i < plan.n; i++) kopien.push(await kern.einbacken(zelle, fw.verschiebung([10 * i, 0, 0])));
      const k = kopien.length ? await kern.vereinen(zelle, kopien) : zelle;
      return { teile: [{ rolle: "kiste", name: "Kiste", handle: k }], info: [{ name: "Bau", wert: "voll" }] };
    },
  });
  // Ohne Zahl-Parameter (Prüfung): V und Enter auf einem Umriss rechnen über eine Wahl neu
  fw.erzeuger({
    art: "kachel", version: 1, name: "Stufenkachel", stufen: true,
    parameter: { groesse: fw.wahl("klein", ["klein", "gross"], { taste: "g", ort: "leiste" }), rand: fw.schalter(false, { taste: "r" }) },
    plan: (p) => ({ plan: { s: p.groesse === "gross" ? 20 : 10 }, vorschau: "umriss" }),
    async bauen(plan, kern, o) {
      const s = plan.s;
      if (o.stufe === "umriss") return { teile: [{ rolle: "k", name: "Kachel", handle: await kern.cache.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [s, s, s] }) }] };
      return { teile: [{ rolle: "k", name: "Kachel", handle: await kern.quader({ ecke: [0, 0, 0], groesse: [s, s, s / 2] }) }] };
    },
  });
}`;
// Dieselbe Kiste mit Schaltern für das Neuplanen (Prüfung) – die Zelle läuft im Test im selben Prozess, also reichen
// globalThis-Werte: __fwSchwelle (ab wie vielen Zellen „umriss“), __fwTore (Plan/Bau warten auf ein Versprechen),
// __fwBauFehler (der volle Bau scheitert), __fwPlanFehler (der Plan lehnt ab), __fwLog (was lief)
const PROBE2 = `
export default function (fw) {
  const G = globalThis;
  const log = (x) => (G.__fwLog ??= []).push(x);
  fw.erzeuger({
    art: "kiste", version: 1, name: "Stufenkiste 2", stufen: true,
    parameter: { n: fw.anzahl(2, { name: "Zellen", min: 1, max: 20 }) },
    async plan(p) {
      log("plan" + p.n + ":start");
      const t = G.__fwTore?.["plan" + p.n];
      if (t) await t;
      log("plan" + p.n + ":ende");
      if (G.__fwPlanFehler) throw fw.fehler("So viele Zellen gehen nicht mehr", "n");
      return { plan: { n: p.n }, vorschau: p.n > (G.__fwSchwelle ?? 3) ? "umriss" : "voll" };
    },
    async bauen(plan, kern, o) {
      log("bau" + plan.n + ":" + o.stufe);
      const t = G.__fwTore?.["bau" + plan.n];
      if (t) await t;
      if (G.__fwBauFehler && o.stufe !== "umriss") throw fw.fehler("Bau scheitert");
      if (o.stufe === "umriss") return { teile: [{ rolle: "kiste", name: "Kiste", handle: await kern.cache.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [10 * plan.n, 10, 10] }) }] };
      const w = await kern.quader({ ecke: [0, 0, 0], groesse: [10 * plan.n, 10, 10] });
      return { teile: [{ rolle: "kiste", name: "Kiste", handle: await kern.abziehen(w, await kern.werkzeug({ art: "zylinder", basis: [5, 5, -1], achse: [0, 0, 1], radius: 2, hoehe: 12 })) }] };
    },
  });
}`;
// Normalisieren: eine Vorlage setzt beim Wechsel ihre Zellenzahl (normalisieren mit verstecktem Spiegel-Parameter), die
// Passung ist eine Zahl mit Auswahl; ab 4 Zellen nur der Umriss (Quader doppelt so hoch)
const PROBE3 = `
export default function (fw) {
  const ZELLEN = { s: 2, m: 4 };
  fw.erzeuger({
    art: "vorlage", version: 1, name: "Vorlagenkiste", stufen: true,
    parameter: {
      vorlage: fw.wahl("s", ["s", "m", "frei"], { taste: "t" }),
      vorlageAngewandt: fw.text("s", { versteckt: true }),
      n: fw.anzahl(2, { name: "Zellen", min: 1, max: 20 }),
      passung: fw.mm(0, { min: -0.5, max: 0.5, schritt: 0.05, taste: "p", auswahl: [{ wert: -0.1, name: "fester" }, { wert: 0, name: "Sitz" }, { wert: 0.1, name: "lockerer" }] }),
    },
    normalisieren(p) {
      if (p.vorlage === p.vorlageAngewandt) return;
      return { vorlageAngewandt: p.vorlage, ...(ZELLEN[p.vorlage] ? { n: ZELLEN[p.vorlage] } : {}) };
    },
    plan: (p) => ({ plan: { n: p.n }, vorschau: p.n > 3 ? "umriss" : "voll" }),
    async bauen(plan, kern, o) {
      return { teile: [{ rolle: "k", name: "Kiste", handle: await kern.quader({ ecke: [0, 0, 0], groesse: [10 * plan.n, 10, o.stufe === "umriss" ? 20 : 10] }) }] };
    },
  });
}`;
// Aus einer Prüfung: normalisieren mit Tor und „neuem Code“ – __fwSpiegel ist, was der (neue) Code in den versteckten
// Spiegel-Parameter schreibt (anderer Wert → der Satz wird beim Angleichen ein neues Objekt), __fwBreit macht die Kiste
// doppelt so breit; ab 4 Zellen nur der Umriss (Quader doppelt so hoch)
const PROBE4 = `
export default function (fw) {
  const G = globalThis;
  const log = (x) => (G.__fwLog ??= []).push(x);
  fw.erzeuger({
    art: "spiegel", version: 1, name: "Spiegelkiste", stufen: true,
    parameter: { n: fw.anzahl(2, { name: "Zellen", min: 1, max: 20 }), spiegel: fw.anzahl(0, { min: 0, max: 99, versteckt: true }) },
    async normalisieren(p) {
      log("norm" + p.n + ":start");
      const t = G.__fwTore?.["norm" + p.n];
      if (t) await t;
      log("norm" + p.n + ":ende");
      const soll = G.__fwSpiegel ?? 0;
      return p.spiegel === soll ? undefined : { spiegel: soll };
    },
    plan(p) {
      log("plan" + p.n);
      return { plan: { n: p.n, breit: G.__fwBreit ? 2 : 1 }, vorschau: p.n > 3 ? "umriss" : "voll" };
    },
    async bauen(plan, kern, o) {
      log("bau" + plan.n + ":" + o.stufe);
      return { teile: [{ rolle: "k", name: "Kiste", handle: await kern.quader({ ecke: [0, 0, 0], groesse: [10 * plan.n, 10 * plan.breit, o.stufe === "umriss" ? 20 : 10] }) }] };
    },
  });
}`;
const voll = (anzahl: number, h = 10) => anzahl * h * (100 - 4 * Math.PI);
const umriss = (anzahl: number, h = 10) => 100 * anzahl * h;
const voll2 = (anzahl: number) => 100 * anzahl * 10 - 4 * Math.PI * 10; // PROBE2: ein Loch im ganzen Quader

// ── Rahmen ──
kernSetzen(kern);
const gesehen = new Set<Handle>(); // Szene ∪ bisherige Stände (Undo/Redo)
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
katalogAnmelden();
erzeugerBearbeitenAnmelden();
erzeugerMethodenAnmelden();
const zelle = await zellenPluginAusCode({ id: "stufenprobe", name: "Stufenprobe", code: PROBE });
const zelle2 = await zellenPluginAusCode({ id: "stufenprobe2", name: "Stufenprobe 2", code: PROBE2 });
const zelle3 = await zellenPluginAusCode({ id: "vorlageprobe", name: "Vorlagenprobe", code: PROBE3 });
const zelle4 = await zellenPluginAusCode({ id: "spiegelprobe", name: "Spiegelprobe", code: PROBE4 });
const BEFEHL4 = "erzeuger.spiegelprobe.spiegel";
const BEFEHL3 = "erzeuger.vorlageprobe.vorlage";
const BEFEHL = "erzeuger.stufenprobe.kiste";
const BEFEHL2 = "erzeuger.stufenprobe2.kiste";
assert.ok(befehl(BEFEHL) && befehl(BEFEHL2), "die Plugins melden ihre Befehle an");
const G = globalThis as { __fwSchwelle?: number; __fwTore?: Record<string, Promise<void>>; __fwBauFehler?: boolean; __fwLog?: string[]; __fwSpiegel?: number; __fwBreit?: boolean; __fwPlanFehler?: boolean };
const tor = () => {
  let auf = () => {};
  const p = new Promise<void>((r) => (auf = r));
  return { p, auf };
};
const zaehl = (x: string) => (G.__fwLog ?? []).filter((y) => y === x).length;

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 60_000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
async function ruhe() {
  await schlaf(50);
  await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value, "Ruhe");
  await schlaf(10);
}
type K = Extract<SzObjekt, { art: "koerper" }>;
const koerper = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
const neueSzene = async () => {
  laden(leererZustand());
  await ruhe();
  gesehen.clear();
  await kern.anfrage("aufraeumen", { lebend: [] });
  einstellen("befehlsVorgaben", {}); // „zuletzt benutzt“ des vorigen Tests vergessen
};
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const wahl = (gruppe: string, wert: string): Antwort => ({ art: "wahl", gruppe, wert });
const fertig: Antwort = { art: "fertig" };
const hatV = (f: Anforderung | null) => {
  const v = !!f?.gruppen?.some((x) => x.id === "vorschau");
  assert.equal(infoZeilen(f?.info).some((i) => /nur Umriss/.test(i.wert)), v, "Info „nur Umriss“ ⇔ V-Gruppe");
  return v;
};
async function geben(a: Antwort): Promise<Anforderung | null> {
  const f = await warteAuf(() => anforderung.value, "Anforderung");
  assert.ok(antworten(a), `Antwort ${JSON.stringify(a)} abgelehnt`);
  return warteAuf(() => (anforderung.value !== f && anforderung.value) || (!aktiv.value && "ende"), "nächster Schritt").then((x) => (x === "ende" ? null : (x as Anforderung)));
}
// Vorschau abwarten: kein Ruf in der Zelle und keine Kern-Anfrage offen, fünf Prüfungen lang (der Bau startet schon
// mit der Frage; zwischen den Nachrichten an die Zelle ist auch kurz nichts im Kern offen)
async function vorschauVolumen(z = zelle): Promise<number> {
  let ruhig = 0;
  await warteAuf(() => ((ruhig = z.leitung.offen === 0 && offeneAnfragen() === 0 ? ruhig + 1 : 0) >= 5), "Vorschau");
  const h = await warteAuf(() => vorschauKoerper.value, "Vorschau-Handle");
  return (await info(h)).volumen;
}
// Wie vorschauVolumen, aber während ein Ruf der Zelle absichtlich offen bleibt (an einem Tor): bis die Vorschau das Soll zeigt
async function vorschauWird(soll: number, was: string): Promise<void> {
  const ende = Date.now() + 20_000;
  for (;;) {
    const h = vorschauKoerper.value;
    if (h !== null && offeneAnfragen() === 0) {
      try {
        if (Math.abs((await info(h)).volumen - soll) <= 1e-3) return;
      } catch {} // inzwischen freigegeben: die nächste Vorschau kommt
    }
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was}`);
    await schlaf(5);
  }
}
const feld = (f: Anforderung, id: string) => f.felder?.find((x) => x.id === id);

await test(`[${kernArt}] WASM-Stufe: nur Umriss bis V, Enter auf einem Umriss baut voll; der Dialog folgt den Werten`, async () => {
  await neueSzene();
  vorschauKernSetzen("wasm");
  const lauf = starten(BEFEHL);
  let f = await warteAuf(() => anforderung.value, "Frage");
  assert.ok(hatV(f), "WASM: erst nur der Umriss");
  nahe(await vorschauVolumen(), umriss(2));
  assert.equal(f.hinweis, "Kiste 2");
  assert.deepEqual(f.felder?.map((x) => x.id), ["n"], "ohne Deckel kein Feld Höhe");
  assert.equal(feld(f, "n")?.max, 20);
  assert.deepEqual(f.gruppen?.find((g) => g.id === "deckel")?.taste, "d");
  f = (await geben(wahl("vorschau", "rechnen")))!;
  assert.ok(!hatV(f), "nach V: der Körper");
  nahe(await vorschauVolumen(), voll(2));
  f = (await geben(wahl("deckel", "true")))!;
  assert.ok(hatV(f), "neue Werte: wieder nur der Umriss");
  assert.deepEqual(f.felder?.map((x) => x.id), ["n", "hoehe"]);
  assert.equal(feld(f, "n")?.max, 5);
  f = (await geben({ art: "feld", feld: "hoehe", wert: 20 }))!;
  nahe(await vorschauVolumen(), umriss(2, 20));
  assert.equal(await geben(fertig), null, "Enter auf dem Umriss baut voll und übernimmt");
  const r = await lauf;
  assert.deepEqual(r.schritte, ["Stufenkiste"]);
  const [o] = koerper();
  assert.equal(koerper().length, 1);
  nahe((await info(o.handle)).volumen, voll(2, 20));
  assert.deepEqual(o.erzeuger?.parameter, { n: 2, deckel: true, hoehe: 20 });
  assert.equal(o.erzeuger?.art, "stufenprobe--kiste");
  await ruhe();
});

await test(`[${kernArt}] Budget (nativ): voll ohne V, ab 4 Zellen Umriss mit V; die Zelle kommt beim nächsten Bau aus dem Teil-Cache`, async () => {
  await neueSzene();
  vorschauKernSetzen("nativ");
  zylinder = 0;
  const lauf = starten(BEFEHL);
  let f = await warteAuf(() => anforderung.value, "Frage");
  assert.ok(!hatV(f), "im Budget: keine V-Gruppe");
  nahe(await vorschauVolumen(), voll(2));
  assert.equal(zylinder, 1);
  f = (await geben(tippen(3)))!;
  assert.ok(!hatV(f));
  nahe(await vorschauVolumen(), voll(3));
  assert.equal(zylinder, 1, "dieselbe Zelle aus dem Cache – kein neuer Zylinder");
  f = (await geben(tippen(5)))!;
  assert.ok(hatV(f), "über dem Budget des Plans: Umriss + V");
  nahe(await vorschauVolumen(), umriss(5));
  assert.ok(infoZeilen(f.info).some((i) => i.name === "Zellen" && i.wert === "5"), "Info aus dem Plan");
  abbrechen();
  assert.equal((await lauf).status, "abgebrochen");
  await ruhe();
});

let kisteId = "";
await test(`[${kernArt}] Ein Körper aus dem Cache als Ergebnis (1 Zelle): das Objekt behält ihn über das Laufende hinaus`, async () => {
  await neueSzene();
  vorschauKernSetzen("nativ");
  const lauf = starten(BEFEHL);
  await geben(tippen(1));
  nahe(await vorschauVolumen(), voll(1));
  assert.equal(await geben(fertig), null);
  assert.equal((await lauf).status, "fertig");
  await ruhe();
  const [o] = koerper();
  kisteId = o.id;
  nahe((await info(o.handle)).volumen, voll(1));
});

await test(`[${kernArt}] Fern erzeuger.setzen: ohne Dialog und immer voll – auch im WASM-Modus`, async () => {
  vorschauKernSetzen("wasm");
  const kx = (): FernKontext => ({ methode: "erzeuger.setzen", signal: new AbortController().signal, client: { id: 7, name: "test", cwd: null }, zeitlimitMs: 0 });
  const r = (await ausfuehren("erzeuger.setzen", { id: kisteId, parameter: { n: 4 } }, kx())) as { geaendert: string[]; info: { name?: string; wert: string }[] };
  assert.deepEqual(r.geaendert, [kisteId]);
  const o = zustand.value.szene.objekte.get(kisteId) as K;
  nahe((await info(o.handle)).volumen, voll(4));
  await ruhe();
});

await test(`[${kernArt}] Esc ohne Reste: Umriss, V und Körper aus dem Cache, dann Esc – Handle-Zahl vorher = nachher`, async () => {
  await neueSzene();
  const vorher = (await kern.anfrage("status", {})).handles;
  for (const modus of ["wasm", "nativ"] as const) {
    vorschauKernSetzen(modus);
    const lauf = starten(BEFEHL);
    await geben(tippen(3));
    if (modus === "wasm") await geben(wahl("vorschau", "rechnen"));
    await geben(tippen(1));
    await schlaf(100);
    abbrechen();
    assert.equal((await lauf).status, "abgebrochen");
    await ruhe();
  }
  assert.equal((await kern.anfrage("status", {})).handles, vorher, "nach Esc wie vorher");
  assert.equal(koerper().length, 0);
});

await test(`[${kernArt}] Prüfung: Neuplanen nach V (Plugin neu geladen) lässt den Körper stehen – Enter übernimmt nie den Umriss`, async () => {
  await neueSzene();
  vorschauKernSetzen("wasm");
  const lauf = starten(BEFEHL);
  let f = await warteAuf(() => anforderung.value, "Frage");
  assert.ok(hatV(f));
  f = (await geben(wahl("vorschau", "rechnen")))!;
  assert.ok(!hatV(f));
  nahe(await vorschauVolumen(), voll(2));
  pluginNeuGeladen("stufenprobe"); // wie nach einem Code-Tausch: derselbe Wertesatz wird neu geplant
  await schlaf(50);
  nahe(await vorschauVolumen(), voll(2), 1e-3);
  assert.equal(await geben(fertig), null);
  assert.equal((await lauf).status, "fertig");
  nahe((await info(koerper()[0].handle)).volumen, voll(2));
  await ruhe();
});

await test(`[${kernArt}] Prüfung: Stufen ohne Zahl-Parameter – V rechnet den Körper, Enter auf einem Umriss baut voll`, async () => {
  await neueSzene();
  vorschauKernSetzen("nativ"); // der Plan sagt immer „umriss“
  const lauf = starten("erzeuger.stufenprobe.kachel");
  let f = await warteAuf(() => anforderung.value, "Frage");
  assert.ok(hatV(f));
  nahe(await vorschauVolumen(), 1000);
  f = (await geben(wahl("vorschau", "rechnen")))!;
  assert.ok(!hatV(f), "V wirkt auch ohne Zahl-Parameter");
  nahe(await vorschauVolumen(), 500);
  f = (await geben(wahl("groesse", "gross")))!;
  assert.ok(hatV(f));
  nahe(await vorschauVolumen(), 8000);
  assert.equal(await geben(fertig), null, "Enter auf dem Umriss");
  assert.equal((await lauf).status, "fertig");
  nahe((await info(koerper()[0].handle)).volumen, 4000, 1e-3);
  await ruhe();
});

await test(`[${kernArt}] Prüfung: Enter auf einem Umriss, das Neuplanen scheitert einmal – der Umriss kommt nicht in die Szene`, async () => {
  await neueSzene();
  vorschauKernSetzen("wasm");
  const lauf = starten(BEFEHL);
  await geben(tippen(7));
  nahe(await vorschauVolumen(), umriss(7));
  const f = await geben(fertig); // die Hülle plant neu, das scheitert einmal
  assert.ok(f, "die Frage bleibt");
  assert.equal(koerper().length, 0, "nichts übernommen");
  assert.ok(hatV(f!), "weiter nur Umriss");
  assert.equal(await geben(fertig), null, "zweites Enter: Plan gelingt, voll gebaut");
  assert.equal((await lauf).status, "fertig");
  nahe((await info(koerper()[0].handle)).volumen, voll(7));
  await ruhe();
});

// Neuplanen nach einem Code-Tausch (Prüfung: bisher nur der Fall „V gegeben, warFrei hält den Körper“ geprüft)
async function mitSchaltern(f: () => Promise<void>) {
  G.__fwLog = [];
  try {
    await f();
  } finally {
    G.__fwSchwelle = undefined;
    G.__fwTore = undefined;
    G.__fwBauFehler = undefined;
    G.__fwSpiegel = undefined;
    G.__fwBreit = undefined;
    G.__fwPlanFehler = undefined;
    G.__fwLog = undefined;
    if (aktiv.value) abbrechen();
    await ruhe();
  }
}

await test(`[${kernArt}] Prüfung: Code-Tausch macht aus dem Körper einen Umriss – zählt der Stand nach der Antwort, baut Enter voll`, () =>
  mitSchaltern(async () => {
    await neueSzene();
    vorschauKernSetzen("nativ");
    const lauf = starten(BEFEHL2);
    const f = await warteAuf(() => anforderung.value, "Frage");
    assert.ok(!hatV(f), "im Budget: der Körper");
    nahe(await vorschauVolumen(zelle2), voll2(2));
    G.__fwSchwelle = 0; // „neuer Code“: schon eine Zelle ist ein Umriss
    pluginNeuGeladen("stufenprobe2");
    await warteAuf(() => zaehl("bau2:umriss") >= 1, "Umriss nach dem Neuplanen");
    nahe(await vorschauVolumen(zelle2), umriss(2));
    assert.equal(await geben(fertig), null, "Enter übernimmt");
    assert.equal((await lauf).status, "fertig");
    nahe((await info(koerper()[0].handle)).volumen, voll2(2));
  }));

await test(`[${kernArt}] Prüfung: kommt der Neuplan eines älteren Wertesatzes nach dem neueren an, bleibt der neuere`, () =>
  mitSchaltern(async () => {
    await neueSzene();
    vorschauKernSetzen("wasm");
    const lauf = starten(BEFEHL2);
    let f = await warteAuf(() => anforderung.value, "Frage");
    nahe(await vorschauVolumen(zelle2), umriss(2));
    const t3 = tor(), t2 = tor();
    G.__fwTore = { plan3: t3.p, plan2: t2.p };
    const plan2vorher = zaehl("plan2:start");
    assert.ok(antworten(tippen(3)));
    await warteAuf(() => zaehl("plan3:start") >= 1, "Plan n = 3 unterwegs");
    pluginNeuGeladen("stufenprobe2"); // während n = 3 plant: der Haken plant den alten Satz n = 2 neu
    await warteAuf(() => zaehl("plan2:start") > plan2vorher, "Neuplan n = 2 unterwegs");
    t3.auf(); // n = 3 kommt zuerst an …
    f = await warteAuf(() => anforderung.value !== f && anforderung.value, "Frage nach n = 3");
    t2.auf(); // … der ältere Satz danach
    await warteAuf(() => zaehl("plan2:ende") > plan2vorher, "Neuplan n = 2 fertig");
    nahe(await vorschauVolumen(zelle2), umriss(3));
    await geben(wahl("vorschau", "rechnen"));
    nahe(await vorschauVolumen(zelle2), voll2(3));
    assert.equal(await geben(fertig), null);
    assert.equal((await lauf).status, "fertig");
    const [o] = koerper();
    assert.equal(o.erzeuger?.parameter?.n, 3, "die eingetippte 3 bleibt");
    nahe((await info(o.handle)).volumen, voll2(3));
  }));

await test(`[${kernArt}] Prüfung: Code-Tausch, während Enter auf den Vorschau-Bau wartet – Enter übernimmt den Körper`, () =>
  mitSchaltern(async () => {
    await neueSzene();
    vorschauKernSetzen("nativ");
    const tb = tor();
    G.__fwTore = { bau2: tb.p };
    const lauf = starten(BEFEHL2);
    const f = await warteAuf(() => anforderung.value, "Frage");
    assert.ok(!hatV(f));
    await warteAuf(() => zaehl("bau2:voll") >= 1, "Vorschau-Bau wartet am Tor");
    assert.ok(antworten(fertig)); // Enter: der Rahmen wartet auf die Vorschau
    await schlaf(20);
    G.__fwSchwelle = 0;
    pluginNeuGeladen("stufenprobe2");
    await schlaf(80); // ein Neuplan wäre jetzt angekommen
    tb.auf();
    await warteAuf(() => !aktiv.value, "Lauf zu Ende");
    const r = await lauf;
    assert.equal(r.status, "fertig");
    assert.deepEqual(r.schritte, ["Stufenkiste 2"]);
    assert.equal(anforderung.value, null, "keine neue Frage");
    nahe((await info(koerper()[0].handle)).volumen, voll2(2));
  }));

await test(`[${kernArt}] Prüfung: Code-Tausch während Enter, und Enter scheitert – der Tausch wird danach nachgeholt`, () =>
  mitSchaltern(async () => {
    await neueSzene();
    vorschauKernSetzen("nativ");
    const tb = tor();
    G.__fwTore = { bau2: tb.p };
    const lauf = starten(BEFEHL2);
    const f0 = await warteAuf(() => anforderung.value, "Frage");
    await warteAuf(() => zaehl("bau2:voll") >= 1, "Vorschau-Bau wartet am Tor");
    assert.ok(antworten(fertig)); // Enter wartet auf die Vorschau
    await schlaf(20);
    G.__fwSchwelle = 0; // neuer Code: schon eine Zelle ist ein Umriss …
    G.__fwBauFehler = true; // … und der volle Bau scheitert
    const plaene = zaehl("plan2:ende");
    pluginNeuGeladen("stufenprobe2");
    await schlaf(80);
    assert.equal(zaehl("plan2:ende"), plaene, "während Enter kein Neuplanen");
    tb.auf();
    await warteAuf(() => anforderung.value !== f0 && anforderung.value, "Frage nach dem gescheiterten Enter");
    await warteAuf(() => zaehl("plan2:ende") > plaene, "der unterdrückte Code-Tausch wird nachgeholt");
    G.__fwBauFehler = false;
    nahe(await vorschauVolumen(zelle2), umriss(2)); // der Plan des neuen Codes
    assert.equal(await geben(fertig), null, "Enter auf dem Umriss baut voll");
    assert.equal((await lauf).status, "fertig");
    nahe((await info(koerper()[0].handle)).volumen, voll2(2));
  }));

// Aus einer Prüfung: Die Reihenfolge gilt dem Planungsvorgang (normalisieren, dann plan). Gleicht der neue Code den
// alten Satz erst an, nachdem ein neuerer geplant ist, bekam das angeglichene (neue) Objekt früher die höchste Nummer:
// die Hülle hielt den alten Satz (im Budget) für den Stand, der Rahmen den neuen (Umriss) – und Enter übernahm den
// Umriss.
await test(`[${kernArt}] Prüfung: gleicht ein Code-Tausch den älteren Satz verspätet an, bleibt der neuere der Stand – Enter übernimmt nie den Umriss`, () =>
  mitSchaltern(async () => {
    await neueSzene();
    vorschauKernSetzen("nativ");
    const lauf = starten(BEFEHL4);
    let f = await warteAuf(() => anforderung.value, "Frage");
    assert.ok(!hatV(f), "2 Zellen: im Budget");
    nahe(await vorschauVolumen(zelle4), 2000);
    const t2 = tor();
    G.__fwTore = { norm2: t2.p };
    G.__fwSpiegel = 1; // „neuer Code“ gleicht anders an: aus dem Satz n = 2 wird ein neues Objekt
    const norm2 = zaehl("norm2:start");
    pluginNeuGeladen("spiegelprobe"); // der Haken gleicht den alten Satz n = 2 an – und wartet am Tor
    await warteAuf(() => zaehl("norm2:start") > norm2, "Angleichen n = 2 unterwegs");
    f = (await geben(tippen(4)))!; // inzwischen getippt: n = 4, über dem Budget
    assert.ok(hatV(f), "4 Zellen: nur der Umriss");
    await vorschauWird(8000, "Umriss n = 4");
    const plan2 = zaehl("plan2");
    t2.auf(); // erst jetzt kommt der angeglichene alte Satz zum Planen
    await warteAuf(() => zaehl("plan2") > plan2, "Neuplan n = 2 fertig");
    await schlaf(30);
    nahe(await vorschauVolumen(zelle4), 8000);
    assert.equal(await geben(fertig), null, "Enter auf dem Umriss baut voll und übernimmt");
    assert.equal((await lauf).status, "fertig");
    const [o] = koerper();
    assert.deepEqual(o.erzeuger?.parameter, { n: 4, spiegel: 1 });
    nahe((await info(o.handle)).volumen, 4000); // der Körper – der Umriss hätte 8000
  }));

// Aus einer Prüfung: Enter vor der Antwort eines Neuplanens übernahm, was der alte Code geplant und gezeigt hatte.
// Jetzt wartet Enter; ersetzt das Neuplanen den Stand, steht die neue Vorschau zur Ansicht und das nächste Enter
// übernimmt.
await test(`[${kernArt}] Prüfung: Enter, während ein Code-Tausch noch neu plant – nichts vom alten Code, die neue Vorschau zuerst`, () =>
  mitSchaltern(async () => {
    await neueSzene();
    vorschauKernSetzen("nativ");
    const lauf = starten(BEFEHL4);
    const f0 = await warteAuf(() => anforderung.value, "Frage");
    nahe(await vorschauVolumen(zelle4), 2000);
    const t2 = tor();
    G.__fwTore = { norm2: t2.p };
    G.__fwBreit = true; // „neuer Code“: die Kiste wird doppelt so breit
    const norm2 = zaehl("norm2:start");
    pluginNeuGeladen("spiegelprobe");
    await warteAuf(() => zaehl("norm2:start") > norm2, "Neuplanen unterwegs");
    assert.ok(antworten(fertig)); // Enter vor der Antwort des neuen Codes
    await schlaf(60);
    assert.ok(aktiv.value, "Enter wartet auf das Neuplanen");
    assert.equal(koerper().length, 0, "nichts vom alten Code übernommen");
    t2.auf();
    const f1 = await warteAuf(() => anforderung.value !== f0 && anforderung.value, "Frage nach dem Neuplanen");
    assert.match(f1.abgelehnt?.grund ?? "", /neu geladen/);
    assert.equal(koerper().length, 0);
    nahe(await vorschauVolumen(zelle4), 4000); // der Plan des neuen Codes: 20 × 20 × 10
    assert.equal(await geben(fertig), null, "das nächste Enter übernimmt");
    const r = await lauf;
    assert.equal(r.status, "fertig");
    assert.deepEqual(r.schritte, ["Spiegelkiste"]);
    nahe((await info(koerper()[0].handle)).volumen, 4000);
  }));

await test(`[${kernArt}] Prüfung: Esc, während Enter auf das Neuplanen wartet – der Befehl endet sofort, nichts übernommen`, () =>
  mitSchaltern(async () => {
    await neueSzene();
    vorschauKernSetzen("nativ");
    const lauf = starten(BEFEHL4);
    await warteAuf(() => anforderung.value, "Frage");
    nahe(await vorschauVolumen(zelle4), 2000);
    const t2 = tor();
    G.__fwTore = { norm2: t2.p };
    const norm2 = zaehl("norm2:start");
    pluginNeuGeladen("spiegelprobe");
    await warteAuf(() => zaehl("norm2:start") > norm2, "Neuplanen unterwegs");
    assert.ok(antworten(fertig));
    await schlaf(30);
    assert.ok(aktiv.value, "Enter wartet");
    const t0 = performance.now();
    abbrechen();
    await warteAuf(() => !aktiv.value, "Befehl zu Ende", 2000);
    assert.ok(performance.now() - t0 < 1500, "Esc wartet nicht auf das Plugin");
    assert.equal((await lauf).status, "abgebrochen");
    assert.equal(koerper().length, 0);
    t2.auf(); // das Neuplanen läuft noch aus
    await warteAuf(() => zelle4.leitung.offen === 0, "Zelle ruhig");
  }));

// Zwei Code-Tausche kurz nacheinander: der Ruf des ersten Neuplanens scheitert verspätet (im echten Leben abgebrochen
// durch den zweiten Tausch) – er darf den gültigen Stand des zweiten nicht löschen
await test(`[${kernArt}] Prüfung: ein überholtes Neuplanen, das verspätet scheitert, löscht den neueren Stand nicht`, () =>
  mitSchaltern(async () => {
    await neueSzene();
    vorschauKernSetzen("nativ");
    const lauf = starten(BEFEHL2);
    const f0 = await warteAuf(() => anforderung.value, "Frage");
    nahe(await vorschauVolumen(zelle2), voll2(2));
    const tA = tor();
    G.__fwTore = { plan2: tA.p };
    const starts = zaehl("plan2:start");
    pluginNeuGeladen("stufenprobe2"); // erstes Neuplanen: wartet am Tor
    await warteAuf(() => zaehl("plan2:start") > starts, "erstes Neuplanen unterwegs");
    G.__fwTore = undefined;
    const enden = zaehl("plan2:ende");
    pluginNeuGeladen("stufenprobe2"); // zweites: gelingt sofort
    await warteAuf(() => zaehl("plan2:ende") > enden, "zweites Neuplanen fertig");
    await schlaf(30);
    G.__fwPlanFehler = true; // das erste scheitert jetzt verspätet
    tA.auf();
    await warteAuf(() => zaehl("plan2:ende") > enden + 1, "erstes Neuplanen zu Ende");
    await schlaf(30);
    G.__fwPlanFehler = false;
    assert.equal(anforderung.value?.abgelehnt, undefined, "keine Ablehnung durch das überholte Neuplanen");
    assert.equal(anforderung.value, f0, "die Frage steht unverändert");
    nahe(await vorschauVolumen(zelle2), voll2(2));
    assert.equal(await geben(fertig), null, "Enter übernimmt den Stand des jüngsten Neuplanens");
    assert.equal((await lauf).status, "fertig");
    nahe((await info(koerper()[0].handle)).volumen, voll2(2));
  }));

// Lehnt der neue Code die Werte ab, nennt die Frage den Grund – Enter übernimmt nichts, und es geht mit neuen Werten weiter
await test(`[${kernArt}] Prüfung: Enter, während ein Code-Tausch neu plant, und der neue Code lehnt die Werte ab – nichts übernommen`, () =>
  mitSchaltern(async () => {
    await neueSzene();
    vorschauKernSetzen("nativ");
    const t2 = tor();
    const lauf = starten(BEFEHL2);
    const f0 = await warteAuf(() => anforderung.value, "Frage");
    nahe(await vorschauVolumen(zelle2), voll2(2));
    G.__fwTore = { plan2: t2.p };
    G.__fwPlanFehler = true; // „neuer Code“: lehnt ab
    const plan2 = zaehl("plan2:start");
    pluginNeuGeladen("stufenprobe2");
    await warteAuf(() => zaehl("plan2:start") > plan2, "Neuplanen unterwegs");
    assert.ok(antworten(fertig));
    await schlaf(60);
    assert.ok(aktiv.value, "Enter wartet");
    assert.equal(koerper().length, 0);
    t2.auf();
    const f1 = await warteAuf(() => anforderung.value !== f0 && anforderung.value, "Frage nach dem Neuplanen");
    assert.match(f1.abgelehnt?.grund ?? "", /So viele Zellen gehen nicht mehr/);
    assert.equal(koerper().length, 0, "nichts übernommen");
    assert.equal(vorschauKoerper.value, null, "die Vorschau des alten Codes ist weg");
    const f2 = await geben(fertig); // weiter ohne Stand: Enter übernimmt nichts
    assert.ok(f2 && aktiv.value);
    assert.equal(koerper().length, 0);
    G.__fwPlanFehler = false;
    G.__fwTore = undefined;
    await geben(tippen(3));
    nahe(await vorschauVolumen(zelle2), voll2(3));
    assert.equal(await geben(fertig), null, "mit neuen Werten übernimmt Enter");
    assert.equal((await lauf).status, "fertig");
    nahe((await info(koerper()[0].handle)).volumen, voll2(3));
  }));

await test(`[${kernArt}] Normalisieren: Vorlage setzt beim Wechsel ihre Werte (normalisieren) – auch mit V und Enter; die Auswahl setzt die Zahl`, async () => {
  await neueSzene();
  vorschauKernSetzen("nativ");
  const lauf = starten(BEFEHL3);
  let f = await warteAuf(() => anforderung.value, "Frage");
  assert.ok(!hatV(f), "2 Zellen: im Budget");
  nahe(await vorschauVolumen(zelle3), 2000);
  f = (await geben(wahl("vorlage", "m")))!;
  assert.equal(f.felder?.find((x) => x.id === "n")?.wert, 4, "die Vorlage setzt 4 Zellen");
  assert.ok(hatV(f), "4 Zellen: nur der Umriss");
  nahe(await vorschauVolumen(zelle3), 8000);
  f = (await geben(wahl("vorschau", "rechnen")))!; // V darf die angeglichenen Werte nicht zurückdrehen
  assert.equal(f.felder?.find((x) => x.id === "n")?.wert, 4);
  nahe(await vorschauVolumen(zelle3), 4000);
  f = (await geben(tippen(3)))!; // getippt bleibt getippt: die Vorlage gilt schon
  assert.equal(f.felder?.find((x) => x.id === "n")?.wert, 3);
  f = (await geben(wahl("passung", "-0.1")))!;
  assert.equal(f.felder?.find((x) => x.id === "passung")?.wert, -0.1);
  assert.ok(f.gruppen?.find((x) => x.id === "passung")?.optionen.find((o) => o.wert === "-0.1")?.an);
  assert.equal(await geben(fertig), null);
  assert.equal((await lauf).status, "fertig");
  const [o] = koerper();
  assert.deepEqual(o.erzeuger?.parameter, { vorlage: "m", vorlageAngewandt: "m", n: 3, passung: -0.1 });
  nahe((await info(o.handle)).volumen, 3000);
  // Fern: setzen mit neuer Vorlage gleicht an; dieselbe Vorlage noch einmal ist „unverändert“
  const kx = (): FernKontext => ({ methode: "erzeuger.setzen", signal: new AbortController().signal, client: { id: 7, name: "test", cwd: null }, zeitlimitMs: 0 });
  const r = (await ausfuehren("erzeuger.setzen", { id: o.id, parameter: { vorlage: "s" } }, kx())) as { geaendert: string[]; unveraendert?: boolean };
  assert.deepEqual(r.geaendert, [o.id]);
  const o2 = zustand.value.szene.objekte.get(o.id) as K;
  assert.deepEqual(o2.erzeuger?.parameter, { vorlage: "s", vorlageAngewandt: "s", n: 2, passung: -0.1 });
  nahe((await info(o2.handle)).volumen, 2000);
  const nochmal = (await ausfuehren("erzeuger.setzen", { id: o.id, parameter: { vorlage: "s" } }, kx())) as { geaendert: string[] };
  assert.deepEqual(nochmal.geaendert, [], "angeglichen gleich: nichts neu gerechnet");
  // Ein Auftrag, den das Angleichen auf den gespeicherten Stand zurückführt, ist ebenfalls „unverändert“
  const zurueck = (await ausfuehren("erzeuger.setzen", { id: o.id, parameter: { vorlageAngewandt: "m" } }, kx())) as { geaendert: string[] };
  assert.deepEqual(zurueck.geaendert, [], "angeglichen wie gespeichert: kein Schritt");
  assert.deepEqual((zustand.value.szene.objekte.get(o.id) as K).erzeuger?.parameter, { vorlage: "s", vorlageAngewandt: "s", n: 2, passung: -0.1 });
  await ruhe();
});

vorschauKernSetzen(null);
console.log(`zellen-stufen-test: ${n}/${n} grün`);
process.exit(0);
