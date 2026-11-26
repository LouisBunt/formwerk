// Der eingebaute WASM-Kern erholt sich von einem Worker-Ausfall – Abnahme-Szenario
// „Worker tot“. Echte Worker wie im Renderer (src/kern2/wasm/wasm.worker.ts in Node-Workern, Lade-Haken für die WASM-Datei
// wie vertrag-worker-test.ts), dazu Störungen auf Wunsch: ein echter WASM-Trap in OpenCascade (Zeiger außerhalb des
// Speichers → „memory access out of bounds“) in der nächsten Anfrage einer Art, ein Hänger, ein scheiternder Selbsttest,
// ein Trap beim Wiederherstellen eines bestimmten Shapes, das Beenden des Workers (terminate).
//   node scripts/wasm-ausfall-test.ts [--dauer=200] [--kills=20] [--startwert=4711]
// Nur WASM: der native Host hat sein Journal (scripts/kernhost-test.mjs). Die Kosten des Vorrats misst der letzte Test.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { MessageChannel, type MessagePort, Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import * as client from "../src/kern2/client.ts";
import {
  type AusfallEreignis, type AusfallOptionen, type KernEndpunkt, type KernZustand, type NeustartBericht, type NeustartOptionen, PortKern,
  type WiederherstellungsBericht,
} from "../src/kern2/client.ts";
import { type Anfrage, type Anfragen, type Handle, KernFehler, type KernV2, type Tag, type Vec3 } from "../src/kern2/protokoll.ts";
import type { Vorrat, VorratEintrag } from "../src/kern2/vorrat.ts";
import { zeitGrenze } from "./zeitbudget.ts";

const HIER = fileURLToPath(import.meta.url);
// Über den Namensraum statt als benannter Import: so lädt der Test auch gegen einen Stand ohne Wiederherstellung
// (Gegenprobe) und scheitert dort am Verhalten, nicht schon beim Import
const { AUSGEFALLEN_TEXT, VORRAT_MELDUNG } = client;

// ── Im Worker: die echte wasm.worker.ts, davor Störungen auf Wunsch ─────────────────────────────────────────────────
interface Stoerung {
  selbsttest?: "kaputt"; // info meldet ein falsches Volumen: der Selbsttest muss scheitern
  falleBeimLesen?: number; // das n-te lesen unter Wunschnummer (Wiederherstellung) löst einen echten Trap aus
  stumm?: true; // lädt den Kern nie und antwortet nie (wie ein Worker, der beim Laden hängt) – lebt, bis er beendet wird
  stummNachProbe?: true; // beantwortet die erste Anfrage (die Startprobe), danach keine mehr und meldet nichts (stiller Tod)
}
if (!isMainThread && workerData?.formwerkAusfall) await imWorker(workerData.port as MessagePort, workerData.formwerkAusfall as Stoerung);

async function imWorker(port: MessagePort, stoerung: Stoerung) {
  const wasm = fileURLToPath(import.meta.resolve("replicad-opencascadejs/wasm"));
  registerHooks({
    resolve: (spez, kontext, weiter) =>
      spez === "replicad-opencascadejs/wasm?url"
        ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(wasm))}`, shortCircuit: true }
        : weiter(spez, kontext),
  });
  (globalThis as { self?: unknown }).self = port;
  const { WasmKern } = await import("../src/kern2/wasm/wasmkern.ts");
  const { getOC } = await import("replicad");
  const eltern = parentPort!;
  let falle: string | null = null; // nächste Anfrage dieser Art: echter Trap
  let haenger: string | null = null; // nächste Anfrage dieser Art: hängt, bis der Worker beendet wird
  let bremse: { art: string; ms: number } | null = null; // nächste Anfrage dieser Art: rechnet so lange (blockiert)
  let fehlschlag: string | null = null; // nächste Anfrage dieser Art: gewöhnlicher Fehler (geometrie_fehlgeschlagen)
  let gelesen = 0;
  eltern.on("message", (m: { falle?: string; haenger?: string; bremse?: { art: string; ms: number }; fehlschlag?: string }) => {
    if (m.falle) falle = m.falle;
    if (m.haenger) haenger = m.haenger;
    if (m.bremse) bremse = m.bremse;
    if (m.fehlschlag) fehlschlag = m.fehlschlag;
    eltern.postMessage({ quittung: true });
  });
  if (stoerung.stumm) return; // der Port bekommt nie einen Empfänger: jede Anfrage bleibt unbeantwortet
  if (stoerung.stummNachProbe) {
    // wasm.worker.ts antwortet über self.postMessage (= dieser Port): nach der ersten Antwort geht nichts mehr hinaus,
    // ohne close oder error – wie ein Worker, der im Renderer still stirbt
    const senden = port.postMessage.bind(port);
    let geantwortet = false;
    port.postMessage = ((m: object) => {
      if (geantwortet) return;
      if ("ok" in m) geantwortet = true;
      senden(m);
    }) as typeof port.postMessage;
  }
  // Echter Trap in OpenCascade: free() auf einen Zeiger jenseits des WASM-Speichers
  const trap = () => (getOC() as unknown as { ___libc_free(p: number): void }).___libc_free(0xfffffff0);
  const proto = WasmKern.prototype as unknown as Record<string, (this: unknown, d: unknown) => unknown>;
  for (const name of Object.getOwnPropertyNames(WasmKern.prototype)) {
    if (!name.startsWith("op_")) continue;
    const echt = proto[name];
    const art = name.slice(3);
    proto[name] = function (this: unknown, d: unknown) {
      eltern.postMessage({ laeuft: art });
      if (art === "lesen" && (d as { handle?: number }).handle !== undefined && ++gelesen === stoerung.falleBeimLesen) falle = "lesen";
      if (falle === art) {
        falle = null;
        trap();
      }
      if (haenger === art) {
        haenger = null;
        while (Date.now() > 0) { /* hängt, bis der Worker beendet wird */ }
      }
      if (bremse?.art === art) {
        const ende = Date.now() + bremse.ms;
        bremse = null;
        while (Date.now() < ende) { /* rechnet */ }
      }
      if (fehlschlag === art) {
        fehlschlag = null;
        throw new Error(`Testfehler: ${art} scheitert`);
      }
      const r = echt.call(this, d);
      return stoerung.selbsttest === "kaputt" && art === "info" ? { ...(r as object), volumen: -1 } : r;
    };
  }
  await import("../src/kern2/wasm/wasm.worker.ts");
}

// ── Hauptfaden ──────────────────────────────────────────────────────────────────────────────────────────────────
interface TestWorker {
  worker: Worker;
  endpunkt: KernEndpunkt;
  laeuft: string[]; // jede Operation, die der Kern beginnt (auch die des Selbsttests)
  bis(art: string): Promise<void>; // bis der Kern ab jetzt eine Operation dieser Art beginnt
  falle(art: string): Promise<void>; // erst nach der Quittung des Workers zurück (eigener Kanal neben dem Port)
  haenger(art: string): Promise<void>;
  bremse(art: string, ms: number): Promise<void>;
  fehlschlag(art: string): Promise<void>;
  toeten(): Promise<number>;
  tot: boolean;
}
const workers: TestWorker[] = [];
let stoerungen: Stoerung[] = []; // für die nächsten erzeugten Worker, danach gesund

function testWorker(): TestWorker {
  const stoerung = stoerungen.shift() ?? {};
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(HIER, { workerData: { formwerkAusfall: stoerung, port: port2 }, transferList: [port2] });
  worker.unref();
  const wartend: { art: string; ok(): void }[] = [];
  const quittungen: (() => void)[] = [];
  const tw: TestWorker = {
    worker, laeuft: [], tot: false,
    endpunkt: Object.assign(port1, { terminate: () => void tw.toeten() }) as unknown as KernEndpunkt,
    bis: (art) => new Promise<void>((ok) => wartend.push({ art, ok })),
    falle: (art) => new Promise<void>((ok) => (quittungen.push(ok), worker.postMessage({ falle: art }))),
    haenger: (art) => new Promise<void>((ok) => (quittungen.push(ok), worker.postMessage({ haenger: art }))),
    bremse: (art, ms) => new Promise<void>((ok) => (quittungen.push(ok), worker.postMessage({ bremse: { art, ms } }))),
    fehlschlag: (art) => new Promise<void>((ok) => (quittungen.push(ok), worker.postMessage({ fehlschlag: art }))),
    toeten: () => ((tw.tot = true), worker.terminate()),
  };
  worker.on("message", (m: { laeuft?: string; quittung?: true }) => {
    if (m.quittung) quittungen.shift()?.();
    if (!m.laeuft) return;
    tw.laeuft.push(m.laeuft);
    for (const w of wartend.splice(0)) if (w.art === m.laeuft) w.ok(); else wartend.push(w);
  });
  worker.on("error", () => { /* ein beendeter Worker meldet nichts weiter */ });
  workers.push(tw);
  return tw;
}
// Der Worker hinter dem aktiven Endpunkt von PortKern (auch hinter einem umbauenden Endpunkt mit `quelle`)
const aktiv = (k: PortKern) => {
  const e = (k as unknown as { endpunkt: (KernEndpunkt & { quelle?: KernEndpunkt }) | null }).endpunkt;
  const w = workers.find((x) => x.endpunkt === e || x.endpunkt === e?.quelle);
  assert.ok(w, "kein aktiver Worker");
  return w;
};
// Bis PortKern den Tod bemerkt hat – vorher gestellte Anfragen gingen noch an den toten Worker (und scheitern zu Recht)
const bemerkt = (l: Lauf, berichte: number) => bis(() => l.kern.zustand !== "bereit" || l.berichte.length > berichte, "Ausfall bemerkt");

interface Lauf {
  kern: PortKern;
  ausfaelle: AusfallEreignis[];
  berichte: WiederherstellungsBericht[];
  zustaende: KernZustand[];
  voll: string[];
  knapp: string[];
  erholt(): Promise<WiederherstellungsBericht>; // nächste abgeschlossene Wiederherstellung
}
// warten: false – nicht auf die erste Antwort warten (ein stummer erster Worker)
async function kernStarten(o: { ausfall?: AusfallOptionen | null; neustart?: Partial<NeustartOptionen>; erzeugen?: () => KernEndpunkt; warten?: false } = {}): Promise<Lauf> {
  const erzeugen = o.erzeugen ?? (() => testWorker().endpunkt);
  const kern = new PortKern(erzeugen(), { neustart: { erzeugen, automatisch: false, ...o.neustart }, ...(o.ausfall !== null && { ausfall: o.ausfall ?? {} }) });
  const lauf: Lauf = {
    kern, ausfaelle: [], berichte: [], zustaende: [], voll: [], knapp: [],
    erholt: () => new Promise((ok) => warteAufBericht.push(ok)),
  };
  const warteAufBericht: ((b: WiederherstellungsBericht) => void)[] = [];
  kern.onAusfall = (e) => lauf.ausfaelle.push(e);
  kern.onZustand = (z) => lauf.zustaende.push(z);
  kern.onVorratVoll = (t) => lauf.voll.push(t);
  kern.onSpeicherKnapp = (t) => lauf.knapp.push(t);
  kern.onWiederhergestellt = (b) => {
    lauf.berichte.push(b);
    for (const f of warteAufBericht.splice(0)) f(b);
  };
  if (o.ausfall !== null && o.warten !== false) await kern.anfrage("status", {});
  return lauf;
}
const beenden = async (l: Lauf) => {
  l.kern.ausgefallen();
  await Promise.all(workers.filter((w) => !w.tot).map((w) => w.toeten()));
};

let bestanden = 0;
const nur = process.argv.find((a) => a.startsWith("--nur="))?.slice(6); // Teil des Testnamens (zum Nachmessen)
const frist = Number(process.argv.find((a) => a.startsWith("--frist="))?.slice(8) ?? 600_000); // je Test, ms
const test = async (name: string, f: () => Promise<void>) => {
  if (nur && !name.includes(nur)) return;
  const t0 = performance.now();
  try {
    await zeitlimit(f(), frist, name);
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  bestanden++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
// Hält den Prozess wach (kein unref): kommt eine Wiederherstellung nie, endet der Test mit „hängt seit“ statt still
const zeitlimit = <T>(p: Promise<T>, ms: number, was: string) => {
  let uhr: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, nein) => { uhr = setTimeout(() => nein(new Error(`${was}: hängt seit ${ms} ms`)), ms); })]).finally(() => clearTimeout(uhr));
};
const wirft = async (p: Promise<unknown>, code: KernFehler["code"], text?: RegExp) => {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof KernFehler, `kein KernFehler: ${String(e)}`);
    assert.equal(e.code, code, `falscher Fehlercode: ${e.code} – ${e.message}`);
    if (text) assert.match(e.message, text);
    return e;
  }
  assert.fail(`erwartet: Fehler ${code}`);
};
const bis = async (bedingung: () => boolean, was: string, ms = 30_000) => {
  const ende = performance.now() + ms;
  while (!bedingung()) {
    if (performance.now() > ende) throw new Error(`Zeitüberschreitung: ${was}`);
    await new Promise((r) => setTimeout(r, 2));
  }
};
const schlafen = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Ein Abzug, der nie unter die Grenze passt (der Vorrat rechnet mit der Pufferlänge), ohne Speicher zu belegen
const riesig: VorratEintrag = { daten: { buffer: { byteLength: 2 ** 40 } } as unknown as Uint8Array, format: "brep-bin", flaechenTags: [], kantenTags: [] };
// Der Vorrat hinter PortKern (Tests, die ihn unmittelbar füllen)
const vorratVon = (k: PortKern) => (k as unknown as { vorrat: Vorrat }).vorrat;

// Fingerabdruck eines Shapes: Volumen, exakte Hülle, jede Fläche und Kante mit Tag, Typ und Größe
const r9 = (x: number) => Math.round(x * 1e9) / 1e9 + 0;
interface Abdruck { volumen: number; huelle: number[]; teile: string }
const abdruck = async (k: KernV2, h: Handle): Promise<Abdruck> => {
  const i = await k.anfrage("info", { handle: h });
  const hu = await k.anfrage("huelle", { handle: h });
  return {
    volumen: r9(i.volumen), huelle: [...hu.min, ...hu.max].map(r9),
    teile: JSON.stringify([i.flaechen.map((f) => [f.tag, f.typ, r9(f.flaeche)]), i.kanten.map((e) => [e.tag, e.typ, r9(e.laenge)])]),
  };
};
const abdruecke = async (k: KernV2, hs: Iterable<Handle>) => {
  const m = new Map<Handle, Abdruck>();
  for (const h of hs) m.set(h, await abdruck(k, h));
  return m;
};
const gleicheAbdruecke = async (k: KernV2, vorher: Map<Handle, Abdruck>) => {
  for (const [h, a] of vorher) assert.deepEqual(await abdruck(k, h), a, `Handle ${h} hat sich verändert`);
};
const tagsVon = async (k: KernV2, h: Handle): Promise<Tag[]> => {
  const i = await k.anfrage("info", { handle: h });
  return [...i.flaechen.map((f) => f.tag), ...i.kanten.map((e) => e.tag)];
};
const quader = async (k: KernV2, ecke: Vec3, groesse: Vec3) => (await k.anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
const zylinder = async (k: KernV2, basis: Vec3, radius: number, hoehe: number) => (await k.anfrage("primitiv", { def: { art: "zylinder", basis, achse: [0, 0, 1], radius, hoehe } })).koerper;
// Die längste Kante (bei Gleichstand die mit der kleinsten Mitte) – in jedem Lauf dieselbe, unabhängig von den Tag-Nummern
const kanteWaehlen = async (k: KernV2, h: Handle): Promise<Tag> => {
  const kanten = (await k.anfrage("info", { handle: h })).kanten.filter((e) => e.typ === "linie");
  kanten.sort((a, b) => b.laenge - a.laenge || a.mitte[0] - b.mitte[0] || a.mitte[1] - b.mitte[1] || a.mitte[2] - b.mitte[2]);
  return kanten[0].tag;
};

// Viele Shape-Arten, einige tesselliert (das Netz darf nicht in den Vorrat), lebende Menge zurück
async function szeneBauen(k: KernV2): Promise<Handle[]> {
  const q = await quader(k, [0, 0, 0], [30, 20, 10]);
  await k.anfrage("tessellieren", { handle: q, qualitaet: "anzeige" });
  const loch = await zylinder(k, [10, 10, -1], 3, 12);
  const gebohrt = (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [loch] })).koerper;
  await k.anfrage("tessellieren", { handle: gebohrt, qualitaet: "anzeige" });
  const rund = (await k.anfrage("rundung", { koerper: gebohrt, kanten: [await kanteWaehlen(k, gebohrt)], radius: 2 })).koerper;
  const fase = (await k.anfrage("fase", { koerper: q, kanten: [await kanteWaehlen(k, q)], breite: 1 })).koerper;
  const gedreht = (await k.anfrage("einbacken", { handle: rund, matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 50, 0, 0, 1] })).handle;
  const kugel = (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 40, 0], radius: 6 } })).koerper;
  const kegel = (await k.anfrage("primitiv", { def: { art: "kegel", basis: [40, 40, 0], achse: [0, 0, 1], radius1: 4, radius2: 1, hoehe: 7 } })).koerper;
  const poly = (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[0, 0, 20], [20, 0, 20], [20, 10, 20], [0, 10, 20]] } })).kurve;
  const kreis = (await k.anfrage("kurve", { def: { art: "kreis", mitte: [5, 5, 20], normale: [0, 0, 1], radius: 2 } })).kurve;
  const [region, ...andere] = (await k.anfrage("regionen", { ebene: { ursprung: [0, 0, 20], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [poly, kreis] })).regionen;
  const prisma = (await k.anfrage("hochziehen", { profil: region, hoehe: 4 })).koerper;
  const weit = await quader(k, [500, 0, 0], [1, 1, 1]);
  const leer = (await k.anfrage("boolean", { art: "schneiden", ziel: q, werkzeuge: [weit] })).koerper;
  await k.anfrage("freigeben", { handles: [loch, weit, ...andere] });
  return [q, gebohrt, rund, fase, gedreht, kugel, kegel, poly, kreis, region, prisma, leer];
}

if (isMainThread && process.argv[1] === HIER) await suite();

async function suite() {
  const arg = (name: string, standard: number) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? standard);

  // Zuerst, solange kein Worker läuft: der Speicher des Hauptfadens lässt sich dann sauber messen
  await test("Vorrat (rein): über der Grenze kostet eine Reihe Handles so viel wie eines, jede Lücke zählt zum Vorrat; verloren bleibt genau; Tags verworfener Abzüge zählen", async () => {
    const { Vorrat } = await import("../src/kern2/vorrat.ts");
    setFlagsFromString("--expose-gc");
    const gc = runInNewContext("gc") as () => void;
    const eintrag = { daten: new Uint8Array(1000), format: "brep-bin", flaechenTags: [] as Tag[], kantenTags: [] as Tag[] };
    // Lücke nach jedem Handle (Vorschauen, gleich wieder freigegeben), solange unter der Grenze Platz für die Verwaltung
    // ist (Shapes, die nie passen, lassen ihn ihr): je Handle ein Bereich – den rechnet der Vorrat zu seinem Speicher, und
    // mehr, als er rechnet, kostet er nicht (zuerst: noch liegt nichts anderes im Speicher)
    const lu = new Vorrat(4 * 2 ** 20), einzeln = [0];
    let g = 0;
    gc();
    const vorherLu = process.memoryUsage().heapUsed, gerechnetVorher = lu.bytes;
    for (let i = 0; i < 20_000; i++) {
      g += 2;
      einzeln[0] = g;
      lu.neu(einzeln);
      lu.ablegen(g, riesig);
    }
    gc();
    const kostet = process.memoryUsage().heapUsed - vorherLu, gerechnet = lu.bytes - gerechnetVorher;
    console.log(`    20 000 einzelne Handles über der Grenze: ${(kostet / 2 ** 10).toFixed(0)} KB Verwaltung, gerechnet ${(gerechnet / 2 ** 10).toFixed(0)} KB`);
    assert.ok(gerechnet >= 20_000 * 16, `die Verwaltung zählt nicht zum Vorrat (${gerechnet} Bytes für 20 000 Bereiche)`);
    assert.ok(kostet <= gerechnet, `die Verwaltung kostet ${kostet} Bytes, gerechnet sind ${gerechnet}`);
    assert.ok(lu.bytes <= lu.grenze, `Vorrat ${lu.bytes} Bytes über der Grenze ${lu.grenze}`);
    const v = new Vorrat(16 * 1024);
    let h = 0;
    while (!v.voll) {
      h++;
      v.neu([h]);
      v.ablegen(h, eintrag);
    }
    const ersterOhne = h;
    const eins = [0];
    gc();
    const vorher = process.memoryUsage().heapUsed;
    for (let i = 0; i < 300_000; i++) {
      eins[0] = ++h;
      v.neu(eins);
      v.ablegen(h, eintrag);
    }
    gc();
    const zuwachs = process.memoryUsage().heapUsed - vorher;
    console.log(`    300 000 Handles über der Grenze: ${(zuwachs / 2 ** 20).toFixed(2)} MB Verwaltung, Vorrat ${v.bytes} von ${v.grenze} Bytes`);
    assert.ok(zuwachs < 2 * 2 ** 20, `${(zuwachs / 2 ** 20).toFixed(1)} MB Verwaltung für 300 000 Handles über der Grenze`);
    assert.ok(v.bytes <= v.grenze, `Vorrat ${v.bytes} Bytes über der Grenze ${v.grenze}`);
    // Lücken (freigegeben mitten in den Überzähligen): genau die übrigen fehlen nach einem Ausfall – nie still
    v.freigeben([ersterOhne + 5, ersterOhne + 7]);
    const ohne = v.ohneDaten();
    assert.equal(ohne.length, h - ersterOhne - 1);
    assert.ok(ohne[0] === ersterOhne && ohne.at(-1) === h && !ohne.includes(ersterOhne + 5) && ohne.includes(ersterOhne + 6) && !ohne.includes(ersterOhne + 7));
    assert.equal(v.zustand(ersterOhne + 6), "voll");
    // aufraeumen: nur die lebende Menge bleibt
    v.behalten([1, ersterOhne + 6, h]);
    assert.deepEqual([v.ohneDaten(), v.handles], [[ersterOhne + 6, h], 1]);
    // Ein verworfener Abzug (das Shape war inzwischen freigegeben): seine Tags kann die Oberfläche gesehen haben
    const w = new Vorrat();
    w.neu([1]);
    w.freigeben([1]);
    assert.equal(w.ablegen(1, { daten: new Uint8Array(4), format: "brep-bin", flaechenTags: [40], kantenTags: [41, 42] }), "tot");
    assert.equal(w.naechsterTag, 43, "der Tag-Höchststand eines verworfenen Abzugs ging verloren");
    // erst hier: so lebt der Vorrat mit den Lücken während der Messung oben weiter (sonst gäbe sie ihn frei)
    assert.equal(lu.ohneDaten("voll").length, 20_000);
  });

  await test("Selbsttest beim Start: Fehlschlag → klarer Fehler statt halb funktionierendem Kern; gesund → Zähler bei 1", async () => {
    stoerungen = [{ selbsttest: "kaputt" }];
    const l = await kernStarten({ ausfall: null });
    try {
      await wirft(l.kern.anfrage("status", {}), "kern_abgestuerzt", /Selbsttest nicht bestanden: Volumen -1 statt 6000/);
      await wirft(l.kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [1, 1, 1] } }), "kern_abgestuerzt", /Selbsttest/);
    } finally {
      await beenden(l);
    }
    const g = await kernStarten();
    try {
      // der Selbsttest lief auf einer eigenen Instanz: der rechnende Kern beginnt bei Handle 1 und Tag 1
      assert.deepEqual((await g.kern.anfrage("status", {})).zaehler, { handle: 1, tag: 1 });
      assert.ok(aktiv(g.kern).laeuft.includes("schreiben") && aktiv(g.kern).laeuft.includes("lesen"), "Selbsttest schrieb und las nicht");
      assert.equal(await quader(g.kern, [0, 0, 0], [1, 2, 3]), 1);
    } finally {
      await beenden(g);
    }
  });

  await test("Trap in OpenCascade mitten in einer Befehlsfolge: Anfrage endet mit kern_abgestuerzt, Ersatz hat dieselben Handles", async () => {
    const l = await kernStarten();
    const k = l.kern;
    try {
      const lebend = await szeneBauen(k);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, lebend);
      const zVorher = (await k.anfrage("status", {})).zaehler!;
      const alleTags = new Set((await Promise.all(lebend.map((h) => tagsVon(k, h)))).flat());
      const alt = aktiv(k);
      await alt.falle("boolean");
      const erholt = l.erholt();
      await wirft(k.anfrage("boolean", { art: "vereinen", ziel: lebend[0], werkzeuge: [lebend[5]] }), "kern_abgestuerzt", /abgestürzt \(memory access out of bounds\)/);
      const b = await erholt;
      assert.ok(b.ok, b.fehler);
      assert.deepEqual([b.handles, b.verloren, b.umschreibung, b.versuche], [lebend.length, [], false, 1]);
      assert.deepEqual(l.ausfaelle.map((e) => [e.fehlstarts, e.zustand]), [[1, "neustart"]]);
      assert.match(l.ausfaelle[0].grund, /memory access out of bounds/);
      assert.deepEqual(l.zustaende, ["neustart", "bereit"]);
      assert.equal(k.zustand, "bereit");
      assert.ok(alt.tot && aktiv(k) !== alt, "der beschädigte Worker wurde nicht beendet oder nicht ersetzt");
      await gleicheAbdruecke(k, vorher);
      assert.equal((await k.anfrage("status", {})).handles, lebend.length);
      // keine Nummer kommt zweimal vor: neue Handles und Tags liegen hinter allem, was es je gab
      const neu = await quader(k, [0, 0, 60], [2, 2, 2]);
      assert.ok(neu >= zVorher.handle, `neues Handle ${neu} < ${zVorher.handle}`);
      assert.ok((await tagsVon(k, neu)).every((t) => t >= zVorher.tag && !alleTags.has(t)), "neuer Tag trifft einen schon vergebenen");
      // dieselbe Anfrage noch einmal (von Hand): jetzt rechnet sie
      const v = (await k.anfrage("boolean", { art: "vereinen", ziel: lebend[0], werkzeuge: [lebend[5]] })).koerper;
      assert.ok(Math.abs((await abdruck(k, v)).volumen - (vorher.get(lebend[0])!.volumen + vorher.get(lebend[5])!.volumen)) < 1e-6);
      assert.equal(k.offen, 0);
    } finally {
      await beenden(l);
    }
    // Der Worker selbst nimmt nach einem Trap nichts mehr an – auch ohne Ersatz (PortKern ohne `ausfall`)
    const ohne = await kernStarten({ ausfall: null });
    try {
      await ohne.kern.anfrage("status", {});
      const q = await quader(ohne.kern, [0, 0, 0], [1, 1, 1]);
      await aktiv(ohne.kern).falle("info");
      await wirft(ohne.kern.anfrage("info", { handle: q }), "kern_abgestuerzt", /abgestürzt/);
      const f = await wirft(ohne.kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [1, 1, 1] } }), "kern_abgestuerzt", /abgestürzt/);
      assert.equal(f.details?.beschaedigt, true);
      await wirft(ohne.kern.anfrage("status", {}), "kern_abgestuerzt");
    } finally {
      await beenden(ohne);
    }
  });

  await test("Worker per terminate: zwischen zwei Befehlen und während eines Befehls (Hänger) – nichts wird wiederholt", async () => {
    const l = await kernStarten();
    const k = l.kern;
    try {
      const lebend = await szeneBauen(k);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, lebend);
      // 1. zwischen zwei Befehlen: was danach kommt, wartet auf den Ersatz und rechnet dann
      let erholt = l.erholt();
      await aktiv(k).toeten();
      await bemerkt(l, 0);
      const danach = quader(k, [0, 0, 80], [1, 2, 3]);
      const b1 = await erholt;
      assert.ok(b1.ok && b1.verloren.length === 0, JSON.stringify(b1));
      const q = await danach;
      assert.equal((await abdruck(k, q)).volumen, 6);
      await gleicheAbdruecke(k, vorher);
      // 2. während eines Befehls: die laufende Anfrage und die schon dahinter wartende enden mit kern_abgestuerzt
      const w = aktiv(k);
      await w.haenger("boolean");
      const zaehler = (await k.anfrage("status", {})).handles;
      const laeuft = k.anfrage("boolean", { art: "abziehen", ziel: lebend[0], werkzeuge: [lebend[6]] });
      const wartet = k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 90], groesse: [1, 1, 1] } });
      await w.bis("boolean");
      erholt = l.erholt();
      await w.toeten();
      await wirft(laeuft, "kern_abgestuerzt");
      await wirft(wartet, "kern_abgestuerzt");
      await bemerkt(l, 1);
      const waehrend = k.anfrage("info", { handle: lebend[2] }); // während des Ersatzes gestellt: wartet
      const b2 = await erholt;
      assert.ok(b2.ok && b2.verloren.length === 0, JSON.stringify(b2));
      assert.equal(r9((await waehrend).volumen), vorher.get(lebend[2])!.volumen);
      assert.equal((await k.anfrage("status", {})).handles, zaehler, "eine abgewiesene Anfrage wurde doch ausgeführt");
      await gleicheAbdruecke(k, vorher);
      assert.equal(l.ausfaelle.length, 2);
      // 3. Hänger, Ausweg von Hand: vonHandNeuStarten beendet den hängenden Worker (kein Ausfall, keine Startgrenze)
      const h = aktiv(k);
      await h.haenger("rundung");
      const haengt = k.anfrage("rundung", { koerper: lebend[0], kanten: [await kanteWaehlen(k, lebend[0])], radius: 1 });
      await h.bis("rundung");
      const b3 = await k.vonHandNeuStarten();
      await wirft(haengt, "kern_abgestuerzt");
      assert.ok(b3.ok && b3.verloren.length === 0 && b3.handles === zaehler, JSON.stringify(b3)); // samt q aus Teil 1
      assert.ok(h.tot && aktiv(k) !== h, "der hängende Worker lebt noch");
      assert.equal(l.ausfaelle.length, 2, "ein Neustart von Hand ist kein Ausfall");
      await gleicheAbdruecke(k, vorher);
      assert.equal(k.offen, 0);
    } finally {
      await beenden(l);
    }
  });

  await test("Kill während eines K6-Neustarts: alter Worker stirbt → Ersatz aus dem Vorrat; der neue stirbt → alter rechnet weiter", async () => {
    const l = await kernStarten();
    const k = l.kern;
    try {
      const lebend = await szeneBauen(k);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, lebend);
      // a) der alte Worker stirbt, während K6 schon den neuen befragt
      const alt = aktiv(k);
      const vorK6 = workers.length;
      const erholt = l.erholt();
      const wechsel = k.neustarten(lebend);
      await bis(() => workers.length > vorK6, "K6-Neuling");
      await workers[vorK6].bis("status");
      await alt.toeten();
      const w = await wechsel;
      assert.ok(!w.ok, "K6 meldet Erfolg trotz totem alten Worker");
      const b = await erholt;
      assert.ok(b.ok && b.verloren.length === 0 && b.handles === lebend.length, JSON.stringify(b));
      assert.deepEqual(l.knapp, [], "ein toter alter Worker ist kein knapper Speicher");
      await gleicheAbdruecke(k, vorher);
      // b) der neue Worker stirbt mitten im K6: der alte rechnet weiter, kein Ersatz, kein Ausfall
      const jetzt = aktiv(k);
      const vor = workers.length;
      const ausfaelle = l.ausfaelle.length;
      const wechsel2 = k.neustarten(lebend);
      await bis(() => workers.length > vor, "K6-Neuling");
      await workers[vor].bis("status");
      await workers[vor].bis("lesen"); // der Neuling liest schon die Handles (nach seinem Selbsttest)
      await workers[vor].toeten();
      const w2 = await wechsel2;
      assert.ok(!w2.ok);
      assert.equal(aktiv(k), jetzt);
      assert.equal(l.ausfaelle.length, ausfaelle);
      assert.equal(k.zustand, "bereit");
      await gleicheAbdruecke(k, vorher);
      // c) danach ein K6, der gelingt: der Vorrat folgt (ein Kill danach stellt alles wieder her)
      const w3 = await k.neustarten(lebend);
      assert.ok(w3.ok, w3.fehler);
      const erholt2 = l.erholt();
      await aktiv(k).toeten();
      const b2 = await erholt2;
      assert.ok(b2.ok && b2.verloren.length === 0 && b2.handles === lebend.length, JSON.stringify(b2));
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  await test("K6 nach aufraeumen auch mit Vorrat: Abzüge unterwegs zählen weder in offen noch als offene Anfrage", async () => {
    const berichte: unknown[] = [];
    const l = await kernStarten({ neustart: { automatisch: true, schwelle: 1 } }); // jeder Heap ist „fällig“
    const k = l.kern;
    k.nachNeustart = (b) => berichte.push(b);
    try {
      const q = await quader(k, [0, 0, 0], [3, 4, 5]);
      assert.equal(k.vorratStand!.unterwegs, 1, "der Abzug ist schon fertig – der Test prüft nichts");
      assert.equal(k.offen, 0, "ein Abzug des Vorrats zählt als offene Anfrage der Oberfläche");
      await k.anfrage("aufraeumen", { lebend: [q] }); // zwischen zwei Befehlen: K6 startet trotz laufendem Abzug
      const wechsel = k.laufenderNeustart;
      assert.ok(wechsel, "kein K6 nach aufraeumen, weil ein Abzug unterwegs war");
      const b = await wechsel;
      assert.ok(b.ok && b.handles === 1, JSON.stringify(b));
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, [q]);
      const erholt = l.erholt();
      await aktiv(k).toeten();
      const e = await erholt;
      assert.ok(e.ok && e.verloren.length === 0 && e.handles === 1, JSON.stringify(e));
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  await test("Startgrenze: drei Ausfälle kurz nacheinander → ausgefallen, keine Schleife; Neustart von Hand holt alles zurück", async () => {
    const STABIL = 1500;
    const l = await kernStarten({ ausfall: { pauseMs: 1, stabilMs: STABIL } });
    const k = l.kern;
    try {
      const lebend = await szeneBauen(k);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, lebend);
      await new Promise((r) => setTimeout(r, STABIL)); // der erste Worker lief lange: sein Tod ist Fehlstart 1
      stoerungen = [{ selbsttest: "kaputt" }, { selbsttest: "kaputt" }]; // die nächsten zwei Ersatz-Worker taugen nicht
      const vor = workers.length;
      await aktiv(k).toeten();
      await bemerkt(l, 0);
      const wartet = k.anfrage("info", { handle: lebend[0] }); // wartet auf einen Ersatz, der nie kommt
      await wirft(wartet, "kern_abgestuerzt", /Berechnung ist ausgefallen und startet nicht mehr von selbst/);
      assert.equal(k.zustand, "ausgefallen");
      assert.deepEqual(l.ausfaelle.map((e) => [e.fehlstarts, e.zustand]), [[1, "neustart"], [2, "neustart"], [3, "ausgefallen"]]);
      assert.match(l.ausfaelle[1].grund, /Selbsttest/);
      assert.deepEqual(l.zustaende, ["neustart", "ausgefallen"]);
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(workers.length, vor + 2, "nach der Startgrenze startete noch ein Worker von selbst");
      await wirft(k.anfrage("status", {}), "kern_abgestuerzt", new RegExp(AUSGEFALLEN_TEXT.slice(0, 30)));
      // Neustart von Hand: Startgrenze neu, Ersatz gesund
      const b = await k.vonHandNeuStarten();
      assert.ok(b.ok && b.verloren.length === 0 && b.handles === lebend.length, JSON.stringify(b));
      assert.equal(k.zustand, "bereit");
      assert.deepEqual(l.zustaende.slice(-2), ["neustart", "bereit"]);
      await gleicheAbdruecke(k, vorher);
      // Zwei Ausfälle gleich nach dem Start zählen weiter (1, 2); wer länger als stabilMs lief, zählt wieder ab 1
      for (const [warten, soll] of [[0, 1], [0, 2], [STABIL + 200, 1]] as const) {
        await new Promise((r) => setTimeout(r, warten));
        const erholt = l.erholt();
        await aktiv(k).toeten();
        assert.ok((await erholt).ok);
        assert.equal(l.ausfaelle.at(-1)!.fehlstarts, soll);
        assert.equal(l.ausfaelle.at(-1)!.zustand, "neustart");
      }
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  await test("Startgrenze bei gesunden Ersatz-Workern: der dritte Tod in Folge (je binnen stabilMs) macht den Kern ausgefallen – genau beim dritten, nicht erst beim vierten; danach startet nichts mehr von selbst", async () => {
    const l = await kernStarten({ ausfall: { pauseMs: 1, stabilMs: 60_000 } });
    const k = l.kern;
    try {
      for (const soll of [1, 2]) {
        const erholt = l.erholt();
        await aktiv(k).toeten();
        assert.ok((await erholt).ok, `Ersatz nach Tod ${soll}`);
        assert.deepEqual([l.ausfaelle.at(-1)!.fehlstarts, l.ausfaelle.at(-1)!.zustand], [soll, "neustart"]);
      }
      const vor = workers.length;
      await aktiv(k).toeten();
      await bis(() => k.zustand === "ausgefallen", "ausgefallen nach dem dritten Tod", 10_000);
      assert.deepEqual(l.ausfaelle.map((e) => [e.fehlstarts, e.zustand]), [[1, "neustart"], [2, "neustart"], [3, "ausgefallen"]]);
      await schlafen(300);
      assert.equal(workers.length, vor, "nach der Startgrenze startete noch ein Worker von selbst");
      await wirft(k.anfrage("status", {}), "kern_abgestuerzt", new RegExp(AUSGEFALLEN_TEXT.slice(0, 30)));
    } finally {
      await beenden(l);
    }
  });

  await test("Gescheiterte Wiederherstellung sperrt: unerwarteter Fehler vor dem ersten Ersatz-Worker, Fehler erst nach dem Umschalten – danach ersetzt nichts mehr von selbst; Neustart von Hand holt alles zurück", async () => {
    const STABIL = 400;
    const l = await kernStarten({ ausfall: { pauseMs: 1, stabilMs: STABIL } });
    const k = l.kern;
    try {
      const lebend = await szeneBauen(k);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, lebend);
      // a) der Fehler kommt vor dem ersten Worker des Ersatzes: kein Fehlstart, kein neuer Worker – trotzdem ausgefallen
      const v = vorratVon(k);
      v.ohneDatenEntnehmen = () => { throw new Error("Testfehler: Vorrat nicht lesbar"); };
      let vor = workers.length;
      // onWiederhergestellt kommt nur bei Erfolg: den Bericht des Scheiterns gibt nur erholungBeginnen zurück
      const intern = k as unknown as { erholungBeginnen(): Promise<WiederherstellungsBericht> };
      const echt = intern.erholungBeginnen.bind(k);
      let lauf: Promise<WiederherstellungsBericht> | null = null;
      intern.erholungBeginnen = () => (lauf ??= echt());
      await aktiv(k).toeten();
      await bis(() => lauf !== null, "Wiederherstellung begonnen");
      const a = await lauf!;
      delete (intern as { erholungBeginnen?: unknown }).erholungBeginnen;
      assert.equal(a.ok, false);
      assert.match(a.fehler ?? "", /Vorrat nicht lesbar/);
      assert.equal(k.zustand, "ausgefallen");
      await wirft(k.anfrage("status", {}), "kern_abgestuerzt", new RegExp(AUSGEFALLEN_TEXT.slice(0, 30)));
      await schlafen(200);
      assert.equal(workers.length, vor, "nach dem unerwarteten Fehler startete ein Worker von selbst");
      delete (v as { ohneDatenEntnehmen?: unknown }).ohneDatenEntnehmen;
      // b) der Fehler kommt, nachdem der Ersatz schon rechnet: die Wiederherstellung gilt als gescheitert (weitere
      //    Versuche finden den Kern schon umgeschaltet und scheitern bis zur Startgrenze); stirbt dieser Worker,
      //    ersetzt ihn nichts mehr von selbst
      const k6 = (k as unknown as { k6: { schwelle?: number } }).k6;
      Object.defineProperty(k6, "schwelle", { configurable: true, get: () => { throw new Error("Testfehler: Schwelle nicht lesbar"); } });
      let b: WiederherstellungsBericht;
      try {
        b = await k.vonHandNeuStarten();
      } finally {
        delete k6.schwelle;
      }
      assert.equal(b.ok, false);
      assert.ok(l.ausfaelle.some((e) => /Schwelle nicht lesbar/.test(e.grund)), "der Fehler nach dem Umschalten fehlt in den Ausfällen");
      assert.equal(l.ausfaelle.at(-1)!.zustand, "ausgefallen", "die Startgrenze greift auch hier");
      assert.equal(k.zustand, "bereit", "der Ersatz rechnet schon");
      vor = workers.length;
      await schlafen(STABIL + 100); // lang genug, dass der Tod nicht schon an der Startgrenze scheitert, sondern nur an der Sperre
      await aktiv(k).toeten();
      await bis(() => k.zustand === "ausgefallen", "ausgefallen nach dem Tod des Ersatzes", 10_000);
      await schlafen(300);
      assert.equal(workers.length, vor, "nach gescheiterter Wiederherstellung startete ein Worker von selbst");
      // Neustart von Hand: gesund, nichts verloren
      const c = await k.vonHandNeuStarten();
      assert.ok(c.ok && c.verloren.length === 0 && c.handles === lebend.length, JSON.stringify(c));
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  await test("Vorratsgrenze: klare Meldung einmal je Überlauf, nach einem Ausfall genau diese Handles in verloren, nie still", async () => {
    const l = await kernStarten({ ausfall: { grenze: 64 * 1024 } });
    const k = l.kern;
    try {
      const hs: Handle[] = [];
      while (!k.vorratStand!.voll && hs.length < 200) {
        hs.push(await quader(k, [hs.length * 10, 0, 0], [5, 5, 5]));
        await bis(() => k.vorratStand!.unterwegs === 0, "Abzüge");
      }
      assert.ok(hs.length > 3 && hs.length < 200, `${hs.length} Quader bis zur Grenze`);
      assert.deepEqual(l.voll, [VORRAT_MELDUNG], "keine oder mehrfache Meldung");
      for (let i = 0; i < 3; i++) hs.push(await quader(k, [i * 10, 50, 0], [5, 5, 5]));
      await bis(() => k.vorratStand!.unterwegs === 0, "Abzüge über der Grenze");
      assert.deepEqual(l.voll, [VORRAT_MELDUNG], "zweite Meldung im selben Überlauf");
      const ohne = k.vorratStand!.ohneDaten;
      assert.deepEqual(ohne, hs.slice(-ohne.length), "ohne Vorrat sind nicht genau die zuletzt gebauten");
      assert.ok(ohne.length >= 4 && k.vorratStand!.bytes <= 64 * 1024, JSON.stringify(k.vorratStand));
      const mit = hs.filter((h) => !ohne.includes(h));
      const vorher = await abdruecke(k, mit);
      const erholt = l.erholt();
      await aktiv(k).toeten();
      const b = await erholt;
      assert.ok(b.ok, b.fehler);
      assert.deepEqual(b.verloren, ohne, "verloren nennt nicht genau die Handles ohne Vorrat");
      assert.equal(b.handles, mit.length);
      for (const h of ohne) await wirft(k.anfrage("info", { handle: h }), "nicht_gefunden");
      await gleicheAbdruecke(k, vorher);
      assert.ok((await quader(k, [0, 90, 0], [1, 1, 1])) > Math.max(...hs), "eine verlorene Nummer wurde neu vergeben");
      // wieder Platz (aufraeumen): was nicht passte, wird jetzt abgezogen – danach geht nichts mehr verloren
      const behalten = mit.slice(0, 2);
      const spaeter: Handle[] = [];
      for (let i = 0; i < 6; i++) spaeter.push(await quader(k, [i * 10, 120, 0], [3, 3, 3]));
      await k.anfrage("aufraeumen", { lebend: [...behalten, ...spaeter] });
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Nachholen der Abzüge");
      const vorher2 = await abdruecke(k, [...behalten, ...spaeter]);
      const erholt2 = l.erholt();
      await aktiv(k).toeten();
      const b2 = await erholt2;
      assert.ok(b2.ok && b2.verloren.length === 0, JSON.stringify(b2));
      await gleicheAbdruecke(k, vorher2);
    } finally {
      await beenden(l);
    }
  });

  await test("Quarantäne: stürzt der Ersatz beim Lesen eines Shapes ab, fällt genau dieses heraus (verloren), der Rest kommt", async () => {
    const l = await kernStarten({ ausfall: { pauseMs: 1 } });
    const k = l.kern;
    try {
      const lebend = await szeneBauen(k);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, lebend);
      const schuld = [...lebend].sort((a, b) => a - b)[3]; // das vierte, das der Ersatz liest
      stoerungen = [{ falleBeimLesen: 4 }];
      const erholt = l.erholt();
      await aktiv(k).toeten();
      const b = await erholt;
      assert.ok(b.ok, b.fehler);
      assert.deepEqual([b.verloren, b.versuche, b.handles], [[schuld], 2, lebend.length - 1]);
      assert.deepEqual(l.ausfaelle.map((e) => e.fehlstarts), [1, 2]);
      await wirft(k.anfrage("info", { handle: schuld }), "nicht_gefunden");
      vorher.delete(schuld);
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
    // Endet die Reihe an der Startgrenze, nennt der Bericht nach dem Neustart von Hand das herausgefallene Shape trotzdem
    const l2 = await kernStarten({ ausfall: { pauseMs: 1, startgrenze: 2 } });
    try {
      const lebend = await szeneBauen(l2.kern);
      await bis(() => l2.kern.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const schuld = [...lebend].sort((a, b) => a - b)[2];
      stoerungen = [{ falleBeimLesen: 3 }];
      await aktiv(l2.kern).toeten();
      await bis(() => l2.kern.zustand === "ausgefallen", "ausgefallen");
      assert.equal(l2.berichte.length, 0);
      const b = await l2.kern.vonHandNeuStarten();
      assert.ok(b.ok, b.fehler);
      assert.deepEqual([b.verloren, b.handles], [[schuld], lebend.length - 1], "verloren aus der gescheiterten Reihe nicht gemeldet");
      assert.deepEqual(l2.berichte.map((x) => x.verloren), [[schuld]]);
    } finally {
      await beenden(l2);
    }
  });

  await test("Ersatz ohne Wunschnummern (wie ein Kern, der lesen.handle übergeht): Umschreibtabelle, die Szene behält ihre Nummern", async () => {
    // Endpunkt, der lesen.handle auf dem Weg zum Kern entfernt – nur bei den Ersatz-Workern
    const umgebaut = (e: KernEndpunkt): KernEndpunkt => ({
      quelle: e,
      postMessage: (n: Anfrage | { id: number; abbrechen: true }) => e.postMessage("art" in n && n.art === "lesen" ? ({ ...n, daten: { ...n.daten, handle: undefined } } as Anfrage) : n),
      get onmessage() { return e.onmessage; },
      set onmessage(h) { e.onmessage = h; },
      addEventListener: (t: string, f: () => void) => (e as unknown as EventTarget).addEventListener(t, f),
      start: () => e.start?.(), close: () => e.close?.(), terminate: () => e.terminate?.(),
    } as KernEndpunkt);
    let erster = true;
    const l = await kernStarten({ erzeugen: () => (erster ? ((erster = false), testWorker().endpunkt) : umgebaut(testWorker().endpunkt)) });
    const k = l.kern;
    try {
      const lebend = await szeneBauen(k);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, lebend);
      const z = (await k.anfrage("status", {})).zaehler!;
      const erholt = l.erholt();
      await aktiv(k).toeten();
      const b = await erholt;
      assert.ok(b.ok && b.umschreibung && b.verloren.length === 0, JSON.stringify(b));
      await gleicheAbdruecke(k, vorher);
      const q = await quader(k, [0, 0, 70], [2, 2, 2]);
      assert.ok(q >= z.handle && !lebend.includes(q), `neue externe Nummer ${q} kollidiert`);
      assert.ok((await tagsVon(k, q)).every((t) => t >= z.tag), "Tag-Zähler nicht fortgesetzt");
      // ein zweiter Ausfall im Tabellen-Betrieb: der Vorrat kennt nur externe Nummern
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      vorher.set(q, await abdruck(k, q));
      const erholt2 = l.erholt();
      await aktiv(k).toeten();
      const b2 = await erholt2;
      assert.ok(b2.ok && b2.verloren.length === 0, JSON.stringify(b2));
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  await test("Vorrat ohne Dreiecksnetz: ein Ergebnis, das an unveränderten Flächen ein feines Netz erbt, kostet so viel wie ohne", async () => {
    const l = await kernStarten();
    const k = l.kern;
    try {
      // Platte mit zehn Bohrungen, wahlweise sehr fein tesselliert, dann eine elfte: die zehn alten Bohrwände bleiben
      // unverändert im Ergebnis und tragen ihr Netz
      const bauen = async (netz: boolean) => {
        const p = await quader(k, [0, 0, 0], [40, 10, 4]);
        const ws: Handle[] = [];
        for (let i = 0; i < 10; i++) ws.push(await zylinder(k, [3 + i * 3.5, 5, -1], 1, 6));
        const b = (await k.anfrage("boolean", { art: "abziehen", ziel: p, werkzeuge: ws })).koerper;
        if (netz) await k.anfrage("tessellieren", { handle: b, qualitaet: "sehrFein" });
        const w = await zylinder(k, [38, 5, -1], 0.5, 6);
        const r = (await k.anfrage("boolean", { art: "abziehen", ziel: b, werkzeuge: [w] })).koerper;
        await k.anfrage("freigeben", { handles: [p, ...ws, b, w] });
        await bis(() => k.vorratStand!.unterwegs === 0, "Abzüge");
        return r;
      };
      const ohne = await bauen(false);
      const ohneBytes = k.vorratStand!.bytes;
      const mit = await bauen(true);
      const mitBytes = k.vorratStand!.bytes - ohneBytes;
      console.log(`    Vorrat je Ergebnis: ohne Netz ${(ohneBytes / 1024).toFixed(1)} KB, mit geerbtem Netz ${(mitBytes / 1024).toFixed(1)} KB`);
      assert.ok(mitBytes <= ohneBytes * 1.1 + 512, `das geerbte Netz steht im Vorrat (${mitBytes} statt ~${ohneBytes} Bytes)`);
      const vorher = await abdruecke(k, [ohne, mit]);
      const erholt = l.erholt();
      await aktiv(k).toeten();
      assert.ok((await erholt).ok);
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  // ── Startfrist, laufendSeit, Vorrat erst nach Ausführung, Kopie beim Absenden, Tags, K6 ──
  await test("Startfrist: ein Worker, der beim Start nie antwortet, ist ein Fehlstart – der erste wie ein Ersatz; danach rechnet ein frischer", async () => {
    const START = 1000;
    stoerungen = [{ stumm: true }];
    const t0 = performance.now();
    const l = await kernStarten({ ausfall: { startMs: START, pauseMs: 1, stabilMs: 0 }, warten: false });
    const k = l.kern;
    const erster = workers.at(-1)!;
    try {
      assert.equal(k.laufendSeit, null, "die Startprobe zählt als Anfrage der Oberfläche");
      const erholt = l.erholt();
      // wie kern2/start.ts: die erste Anfrage scheitert am stummen Worker, dann rechnet der Ersatz
      await zeitlimit(wirft(k.anfrage("status", {}), "kern_abgestuerzt"), 15_000, "erste Anfrage an einen stummen Worker");
      const b = await erholt;
      assert.ok(b.ok && b.versuche === 1 && b.handles === 0, JSON.stringify(b));
      assert.ok(performance.now() - t0 >= START, "Fehlstart vor Ablauf der Frist");
      assert.ok(erster.tot, "der stumme Worker wurde nicht beendet");
      assert.deepEqual(l.ausfaelle.map((e) => [e.fehlstarts, e.zustand]), [[1, "neustart"]]);
      assert.match(l.ausfaelle[0].grund, /startet nicht \(keine Antwort nach 1 s\)/);
      assert.equal(await quader(k, [0, 0, 0], [1, 2, 3]), 1);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      // ein Ersatz, der schweigt: ebenso ein Fehlstart, der nächste rechnet
      stoerungen = [{ stumm: true }];
      const vor = workers.length;
      const erholt2 = l.erholt();
      await aktiv(k).toeten();
      const b2 = await zeitlimit(erholt2, 15_000, "Ersatz nach einem stummen Ersatz");
      assert.ok(b2.ok && b2.versuche === 2 && b2.verloren.length === 0 && b2.handles === 1, JSON.stringify(b2));
      assert.ok(workers[vor].tot, "der stumme Ersatz wurde nicht beendet");
      assert.match(l.ausfaelle.at(-1)!.grund, /startet nicht/);
    } finally {
      await beenden(l);
    }
  });

  await test("laufendSeit: Beginn der ältesten offenen Anfrage der Oberfläche – Abzüge zählen nicht, wartende schon", async () => {
    const l = await kernStarten();
    const k = l.kern;
    try {
      assert.equal(k.laufendSeit, null);
      const q = await quader(k, [0, 0, 0], [1, 2, 3]);
      assert.equal(k.vorratStand!.unterwegs, 1, "der Abzug ist schon fertig – der Test prüft nichts");
      assert.equal(k.laufendSeit, null, "ein Abzug des Vorrats zählt als Anfrage der Oberfläche");
      // eine Anfrage hängt: laufendSeit bleibt bei ihrem Beginn, auch mit weiteren dahinter
      const w = aktiv(k);
      await w.haenger("info");
      const t0 = performance.now();
      const haengt = k.anfrage("info", { handle: q });
      haengt.catch(() => {}); // scheitert eine Prüfung vorher, beendet `beenden` sie – ohne unbehandelte Ablehnung
      const seit = k.laufendSeit;
      assert.ok(seit !== null && seit >= t0 && seit <= performance.now(), `laufendSeit ${seit}`);
      await w.bis("info");
      const dahinter = k.anfrage("huelle", { handle: q });
      dahinter.catch(() => {});
      await schlafen(30);
      assert.equal(k.laufendSeit, seit, "eine spätere Anfrage verschiebt den Beginn");
      // Ausweg von Hand: beide enden; was während der Wiederherstellung kommt, wartet – und zählt ab seiner Anfrage
      const neu = k.vonHandNeuStarten();
      await wirft(haengt, "kern_abgestuerzt");
      await wirft(dahinter, "kern_abgestuerzt");
      assert.equal(k.zustand, "neustart");
      const t1 = performance.now();
      const wartet = k.anfrage("info", { handle: q });
      wartet.catch(() => {});
      const seit2 = k.laufendSeit;
      assert.ok(seit2 !== null && seit2 >= t1, `eine wartende Anfrage zählt nicht (${seit2})`);
      assert.ok((await neu).ok);
      assert.equal(r9((await wartet).volumen), 6);
      assert.equal(k.laufendSeit, null);
      assert.equal(k.offen, 0);
    } finally {
      await beenden(l);
    }
  });

  await test("freigeben und aufraeumen leeren den Vorrat erst nach der Ausführung: abgebrochen oder abgelehnt → das Shape kommt nach einem Ausfall zurück", async () => {
    const l = await kernStarten();
    const k = l.kern;
    try {
      const a = await quader(k, [0, 0, 0], [1, 2, 3]);
      const b = await quader(k, [5, 0, 0], [2, 2, 2]);
      const c = await quader(k, [9, 0, 0], [3, 1, 1]);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, [a, b, c]);
      const w = aktiv(k);
      // abgebrochen, bevor der Kern sie ausführt: eine gebremste Anfrage davor hält ihn beschäftigt
      const abbrechen = async <A extends "freigeben" | "aufraeumen">(art: A, daten: Anfragen[A]) => {
        await w.bremse("huelle", 200);
        const beschaeftigt = k.anfrage("huelle", { handle: c });
        const ac = new AbortController();
        const p = k.anfrage(art, daten, { signal: ac.signal });
        ac.abort();
        await wirft(p, "abgebrochen");
        await beschaeftigt;
      };
      await abbrechen("freigeben", { handles: [a] });
      await abbrechen("aufraeumen", { lebend: [] });
      // vom Kern abgelehnt (er prüft erst alles, dann löscht er): nichts gelöscht
      await wirft(k.anfrage("freigeben", { handles: [b, 0] }), "ungueltige_eingabe");
      assert.equal((await k.anfrage("status", {})).handles, 3, "der Kern hat doch freigegeben – der Test prüft nichts");
      const erholt = l.erholt();
      await aktiv(k).toeten();
      const e = await erholt;
      assert.ok(e.ok && e.handles === 3 && e.verloren.length === 0, `Shapes still verloren: ${JSON.stringify(e)}`);
      await gleicheAbdruecke(k, vorher);
      // ausgeführt: der Vorrat folgt, die Shapes kommen nicht wieder
      await k.anfrage("freigeben", { handles: [a] });
      await k.anfrage("aufraeumen", { lebend: [c] });
      const erholt2 = l.erholt();
      await aktiv(k).toeten();
      const e2 = await erholt2;
      assert.ok(e2.ok && e2.handles === 1 && e2.verloren.length === 0, JSON.stringify(e2));
      for (const h of [a, b]) await wirft(k.anfrage("info", { handle: h }), "nicht_gefunden");
    } finally {
      await beenden(l);
    }
  });

  await test("lesen brep-bin mit Tags: der Vorrat kopiert Daten und Tags beim Absenden – ändert der Aufrufer sie danach, kommt das Original zurück", async () => {
    const l = await kernStarten();
    const k = l.kern;
    try {
      const q = await quader(k, [0, 0, 0], [4, 5, 6]);
      const s = await k.anfrage("schreiben", { handle: q, format: "brep-bin" });
      const daten = s.daten.slice(), ft = [...s.flaechenTags], kt = [...s.kantenTags];
      const p = k.anfrage("lesen", { daten, format: "brep-bin", flaechenTags: ft, kantenTags: kt });
      ft.reverse(); // gleich nach dem Absenden – der Kern hat schon das Original (postMessage kopiert)
      kt.reverse();
      const h = (await p).handle;
      daten.fill(0); // später: ein Verweis auf diesen Puffer im Vorrat änderte sich mit
      // ebenso ein Node-Buffer: eine Unterart von Uint8Array, deren slice() nicht kopiert, sondern eine Ansicht liefert
      const q2 = await quader(k, [10, 0, 0], [2, 3, 4]);
      const s2 = await k.anfrage("schreiben", { handle: q2, format: "brep-bin" });
      const puffer = Buffer.from(s2.daten);
      const h2 = (await k.anfrage("lesen", { daten: puffer, format: "brep-bin", flaechenTags: [...s2.flaechenTags], kantenTags: [...s2.kantenTags] })).handle;
      puffer.fill(0);
      await k.anfrage("freigeben", { handles: [q, q2] });
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, [h, h2]);
      const erholt = l.erholt();
      await aktiv(k).toeten();
      const b = await erholt;
      assert.ok(b.ok && b.verloren.length === 0 && b.handles === 2, JSON.stringify(b));
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  await test("Tag-Höchststand: freigegeben vor der Antwort des Abzugs, Tags aus info eines Shapes ohne Abzug – der Ersatz vergibt keinen gesehenen Tag neu", async () => {
    // a) info und freigeben gleich hinter dem Ergebnis – die Freigabe ist unterwegs, bevor der Abzug antwortet
    const l = await kernStarten();
    try {
      const k = l.kern;
      const q = await quader(k, [0, 0, 0], [1, 2, 3]);
      const info = k.anfrage("info", { handle: q });
      const frei = k.anfrage("freigeben", { handles: [q] });
      const i = await info;
      const gesehen = new Set([...i.flaechen.map((f) => f.tag), ...i.kanten.map((e) => e.tag)]);
      await frei;
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const erholt = l.erholt();
      await aktiv(k).toeten();
      assert.ok((await erholt).ok);
      const neu = await quader(k, [5, 0, 0], [1, 1, 1]);
      assert.deepEqual((await tagsVon(k, neu)).filter((t) => gesehen.has(t)), [], "der Ersatz vergab gesehene Tags neu");
    } finally {
      await beenden(l);
    }
    // b) der Abzug scheitert (das Shape bleibt ohne Daten) und die Nachfrage nach dem Zählerstand kommt nicht mehr an:
    //    die Tags kennt der Vorrat nur aus der Antwort auf info
    const l2 = await kernStarten();
    try {
      const k = l2.kern;
      const w = aktiv(k);
      await w.fehlschlag("schreiben");
      await w.haenger("status");
      const haengt = w.bis("status");
      const q = await quader(k, [0, 0, 0], [1, 2, 3]);
      const gesehen = new Set(await tagsVon(k, q));
      await haengt;
      const erholt = l2.erholt();
      await w.toeten();
      const b = await erholt;
      assert.ok(b.ok && b.verloren.length === 1 && b.verloren[0] === q, JSON.stringify(b));
      const neu = await quader(k, [5, 0, 0], [1, 1, 1]);
      assert.deepEqual((await tagsVon(k, neu)).filter((t) => gesehen.has(t)), [], "der Ersatz vergab Tags neu, die info gezeigt hatte");
    } finally {
      await beenden(l2);
    }
  });

  await test("K6 während einer Wiederherstellung: neustarten() liefert ok = false, versucht nichts und stört den Ersatz nicht", async () => {
    const l = await kernStarten({ ausfall: { pauseMs: 1 } });
    const k = l.kern;
    const versuche: NeustartBericht[] = [];
    k.nachNeustart = (b) => versuche.push(b);
    try {
      const lebend = [await quader(k, [0, 0, 0], [1, 2, 3]), await zylinder(k, [9, 0, 0], 2, 3)];
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, lebend);
      const vor = workers.length;
      const erholt = l.erholt();
      await aktiv(k).toeten();
      await bis(() => workers.length > vor, "Ersatz-Worker"); // der Ersatz lädt gerade
      const w = await k.neustarten(lebend);
      assert.equal(w.ok, false, "K6 ohne lebenden Worker meldet Erfolg");
      assert.equal(versuche.length, 0, "während der Wiederherstellung lief doch ein K6-Versuch");
      const b = await erholt;
      assert.ok(b.ok && b.versuche === 1 && b.verloren.length === 0 && b.handles === 2, `K6 hat den Ersatz gestört: ${JSON.stringify(b)}`);
      assert.deepEqual(l.ausfaelle.map((e) => e.fehlstarts), [1], "K6 machte aus dem gesunden Ersatz einen Fehlstart");
      await gleicheAbdruecke(k, vorher);
      const w2 = await k.neustarten(lebend); // danach geht K6 wieder
      assert.ok(w2.ok && w2.handles === 2, w2.fehler);
      assert.equal(versuche.length, 1);
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  // ── Start ohne Anfrage ohne Frist, Überlauf im Budget, Wiederherstellung linear, Tags ──
  await test("Start über kern2/start.ts: beantwortet der erste Worker die Startprobe und stirbt dann still, endet der Start trotzdem (Ausweg von Hand); stumm → Ersatz; nur stumme → klarer Fehler", async () => {
    const { wasmKernStarten } = await import("../src/kern2/start.ts");
    const erzeugen = () => testWorker().endpunkt;
    const aufraeumen = async (k?: PortKern) => {
      k?.ausgefallen();
      await Promise.all(workers.filter((w) => !w.tot).map((w) => w.toeten()));
    };
    // a) Probe beantwortet, danach keine Antwort und kein Ereignis mehr: eine zweite Startanfrage ohne Frist hinge ewig
    stoerungen = [{ stummNachProbe: true }];
    const vor = workers.length;
    let k: PortKern | undefined;
    try {
      k = await zeitlimit(wasmKernStarten({ erzeugen }), zeitGrenze(15_000), "Start mit einem Worker, der nach der Startprobe still stirbt");
      assert.equal(workers.length, vor + 1, "beim Start lief schon ein Ersatz an – der Test prüft nichts");
      assert.equal(k.zustand, "bereit");
      const haengt = k.anfrage("status", {});
      haengt.catch(() => {});
      assert.ok(k.laufendSeit !== null, "die unbeantwortete Anfrage fehlt in laufendSeit (der Ausweg bliebe unsichtbar)");
      const b = await zeitlimit(k.vonHandNeuStarten(), zeitGrenze(15_000), "Neustart von Hand");
      assert.ok(b.ok, b.fehler);
      await wirft(haengt, "kern_abgestuerzt");
      assert.equal(await quader(k, [0, 0, 0], [1, 2, 3]), 1);
    } finally {
      await aufraeumen(k);
    }
    // b) der erste schweigt ganz: Fehlstart nach der Startfrist, der Start endet mit dem Ersatz
    stoerungen = [{ stumm: true }];
    let k2: PortKern | undefined;
    try {
      k2 = await zeitlimit(wasmKernStarten({ erzeugen, ausfall: { startMs: 500, pauseMs: 1 } }), zeitGrenze(15_000), "Start mit einem stummen ersten Worker");
      assert.equal(k2.zustand, "bereit");
      assert.equal(await quader(k2, [0, 0, 0], [1, 2, 3]), 1);
    } finally {
      await aufraeumen(k2);
    }
    // c) nur stumme bis zur Startgrenze: klarer Fehler mit dem Grund des letzten Versuchs
    stoerungen = [{ stumm: true }, { stumm: true }];
    try {
      await wirft(zeitlimit(wasmKernStarten({ erzeugen, ausfall: { startMs: 300, pauseMs: 1, startgrenze: 2 } }), zeitGrenze(15_000), "Start nur mit stummen Workern"), "kern_abgestuerzt", /startet nicht \(keine Antwort nach 0,3 s\)/);
    } finally {
      await aufraeumen();
    }
  });

  await test("Überlauf zerstückelt: erzeugen und jedes zweite freigeben – die Verwaltung bleibt unter grenze + festem Spielraum, verloren nennt nie weniger, als fehlt", async () => {
    const modul = await import("../src/kern2/vorrat.ts");
    const spielraum = (modul as { VORRAT_SPIELRAUM?: number }).VORRAT_SPIELRAUM ?? 0;
    const eintrag = { daten: new Uint8Array(1000), format: "brep-bin", flaechenTags: [] as Tag[], kantenTags: [] as Tag[] };
    // rein: „gleich“ gibt jedes zweite sofort frei, „später“ erst alle danach (dann teilt jede Freigabe einen Bereich)
    for (const muster of ["gleich", "spaeter"] as const) {
      const v = new modul.Vorrat(16 * 1024);
      let h = 0;
      while (!v.voll) {
        h++;
        v.neu([h]);
        v.ablegen(h, eintrag);
      }
      const fehlt = new Set<Handle>([h]); // lebend ohne Daten – nach einem Ausfall verloren (samt dem, das die Grenze erreichte)
      let spitze = v.bytes;
      const neue: Handle[] = [];
      for (let i = 0; i < 40_000; i++) {
        neue.push(++h);
        v.neu([h]);
        v.ablegen(h, eintrag);
        if (muster === "gleich" && i % 2) v.freigeben([h]);
        spitze = Math.max(spitze, v.bytes);
      }
      for (let i = 1; muster === "spaeter" && i < neue.length; i += 2) {
        v.freigeben([neue[i]]);
        spitze = Math.max(spitze, v.bytes);
      }
      for (let i = 0; i < neue.length; i += 2) fehlt.add(neue[i]);
      const ohne = new Set(v.ohneDaten());
      console.log(`    ${muster}: Vorrat höchstens ${spitze} Bytes (Grenze ${v.grenze} + ${spielraum}), ohne Daten genannt ${ohne.size}, wirklich ${fehlt.size}`);
      assert.ok(spitze <= v.grenze + spielraum, `${muster}: Vorrat ${spitze} Bytes über Grenze ${v.grenze} + Spielraum ${spielraum}`);
      const fehltNicht = [...fehlt].filter((x) => !ohne.has(x));
      assert.deepEqual(fehltNicht.slice(0, 5), [], `${muster}: ${fehltNicht.length} lebende Handles ohne Daten fehlen in ohneDaten`);
      assert.deepEqual(v.aufsteigend().filter(([x]) => ohne.has(x)).length, 0, `${muster}: ein Handle mit Daten steht in ohneDaten`);
    }
    // durch PortKern mit echten Shapes: nach dem Ausfall steht jedes lebende ohne Daten in verloren, keines mit Daten
    const GRENZE = 64 * 1024;
    const l = await kernStarten({ ausfall: { grenze: GRENZE } });
    const k = l.kern;
    try {
      const alle: Handle[] = [];
      while (!k.vorratStand!.voll && alle.length < 200) {
        alle.push(await quader(k, [alle.length * 10, 0, 0], [5, 5, 5]));
        await bis(() => k.vorratStand!.unterwegs === 0, "Abzüge");
      }
      const fehlt = new Set(k.vorratStand!.ohneDaten);
      const mitDaten = alle.filter((h) => !fehlt.has(h));
      let spitze = 0;
      for (let i = 0; i < 300; i++) {
        const h = await quader(k, [i * 10, 50, 0], [5, 5, 5]);
        await bis(() => k.vorratStand!.unterwegs === 0, "Abzüge über der Grenze");
        if (i % 2) await k.anfrage("freigeben", { handles: [h] });
        else fehlt.add(h);
        spitze = Math.max(spitze, k.vorratStand!.bytes);
      }
      console.log(`    durch PortKern: ${mitDaten.length} mit Daten, ${fehlt.size} ohne, Vorrat höchstens ${spitze} Bytes (Grenze ${GRENZE} + ${spielraum})`);
      assert.ok(spitze <= GRENZE + spielraum, `Vorrat ${spitze} Bytes über Grenze ${GRENZE} + Spielraum ${spielraum}`);
      const vorher = await abdruecke(k, mitDaten);
      const erholt = l.erholt();
      await aktiv(k).toeten();
      const b = await erholt;
      assert.ok(b.ok, b.fehler);
      const verloren = new Set(b.verloren);
      assert.deepEqual([...fehlt].filter((h) => !verloren.has(h)), [], "verloren nennt weniger, als fehlt");
      assert.deepEqual(mitDaten.filter((h) => verloren.has(h)), [], "ein Shape mit Daten steht in verloren");
      assert.equal(b.handles, mitDaten.length);
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  await test("Wiederherstellung mit 300 000 einzelnen Bereichen ohne Daten: gesammelt entnommen statt je Handle – nicht quadratisch", async () => {
    const l = await kernStarten({ ausfall: { grenze: 64 * 2 ** 20 } }); // Platz für so viele getrennte Bereiche
    const k = l.kern;
    try {
      const q = await quader(k, [0, 0, 0], [1, 2, 3]);
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const vorher = await abdruecke(k, [q]);
      // 300 000 Handles über der Grenze (Shapes, die nie passen), zwischen je zweien eine Lücke: je Handle ein Bereich
      const v = vorratVon(k), N = 300_000, AB = 1_000_000, eins = [0];
      for (let i = 0; i < N; i++) {
        eins[0] = AB + 2 * i;
        v.neu(eins);
        v.ablegen(eins[0], riesig);
      }
      assert.ok(v.bytes >= N * 16, `nicht je Handle ein Bereich (${v.bytes} Bytes Verwaltung) – der Test prüft nichts`);
      const t0 = performance.now();
      const erholt = l.erholt();
      await aktiv(k).toeten();
      const b = await erholt;
      const ms = performance.now() - t0;
      console.log(`    Wiederherstellung mit ${N.toLocaleString("de-DE")} einzelnen Bereichen: ${ms.toFixed(0)} ms`);
      assert.ok(b.ok, b.fehler);
      assert.deepEqual([b.handles, b.verloren.length, b.verloren[0], b.verloren.at(-1)], [1, N, AB, AB + 2 * (N - 1)]);
      assert.ok(ms <= zeitGrenze(8000), `Wiederherstellung ${ms.toFixed(0)} ms – je Handle entnommen (quadratisch)?`);
      await gleicheAbdruecke(k, vorher);
      assert.ok((await quader(k, [5, 0, 0], [1, 1, 1])) > AB + 2 * (N - 1), "eine verlorene Nummer wurde neu vergeben");
    } finally {
      await beenden(l);
    }
  });

  await test("Tag-Höchststand nur aus gültigen Zahlen: ein abgelehntes lesen (Tag 2^53 oder ein fremder hoher) ändert den Zähler nicht – der Ersatz zählt weiter wie zuvor", async () => {
    // rein: nur sichere ganze Zahlen ab 1 mit Platz für den Nachfolger (zaehler nimmt höchstens 2^32 − 1 an)
    const { Vorrat } = await import("../src/kern2/vorrat.ts");
    const v = new Vorrat();
    v.tags([2 ** 53, 2 ** 53 + 2, 2 ** 32 - 1, 2 ** 40, 1.5, NaN, Infinity, -3, 0]);
    v.gesehen({ flaechen: [{ tag: 2 ** 53 }], kantenTags: [2 ** 32], historie: { abbildung: [[2 ** 60, [2 ** 53]]], erzeugtAus: [] } });
    assert.equal(v.naechsterTag, 1, "ein ungültiger Tag kam in den Höchststand");
    v.tags([2 ** 32 - 2]);
    assert.equal(v.naechsterTag, 2 ** 32 - 1);
    // durch PortKern: der Kern lehnt das lesen ab (ein Flächen-Tag für sechs Flächen)
    const l = await kernStarten();
    const k = l.kern;
    try {
      const q = await quader(k, [0, 0, 0], [1, 2, 3]);
      const s = await k.anfrage("schreiben", { handle: q, format: "brep-bin" });
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge");
      const z0 = (await k.anfrage("status", {})).zaehler!.tag;
      for (const fremd of [2 ** 53, z0 + 1000])
        await wirft(k.anfrage("lesen", { daten: s.daten, format: "brep-bin", flaechenTags: [fremd], kantenTags: [...s.kantenTags] }), "ungueltige_eingabe");
      const vorher = await abdruecke(k, [q]);
      await aktiv(k).toeten();
      await bemerkt(l, 0);
      const b = await k.laufendeWiederherstellung;
      assert.ok(b?.ok, `Wiederherstellung gescheitert: ${b?.fehler}`);
      assert.equal((await k.anfrage("status", {})).zaehler!.tag, z0, "der Ersatz zählt Tags nicht dort weiter, wo der alte Kern stand");
      await gleicheAbdruecke(k, vorher);
    } finally {
      await beenden(l);
    }
  });

  // ── Dauerprobe ────────────────────────────────────────────────────────────────────────────────────────────────
  const dauer = arg("dauer", 200), kills = arg("kills", 20), startwert = arg("startwert", 4711);
  await test(`Dauerprobe: ${dauer} Befehle, ${kills} Kills (Startwert ${startwert}) – ohne Abweichung gegenüber einem Lauf ohne Kills`, async () => {
    const ohne = await dauerlauf(dauer, 0, startwert);
    const mit = await dauerlauf(dauer, kills, startwert);
    console.log(`    ohne Kills ${ohne.ms.toFixed(0)} ms · mit ${mit.kills} Kills (${Object.entries(mit.arten).map(([a, n]) => `${n}× ${a}`).join(", ")}) ${mit.ms.toFixed(0)} ms, ${mit.erholungen} Wiederherstellungen, im Mittel ${(mit.erholungsMs / Math.max(1, mit.erholungen)).toFixed(0)} ms`);
    const geht = ohne.ergebnisse.filter((e) => !e.includes("geht nicht") && !e.endsWith("–"));
    const bool = geht.filter((e) => / (bohren|vereinen) /.test(e)).length;
    console.log(`    ${geht.length}/${dauer} Befehle mit Ergebnis (${bool} Booleans), der Rest scheitert in beiden Läufen gleich an der Geometrie`);
    assert.ok(geht.length >= dauer * 0.75 && bool >= dauer * 0.1, "die Dauerprobe prüft kaum etwas – scheitern fast alle Befehle?");
    assert.equal(mit.kills, kills);
    assert.equal(mit.erholungen, kills, "nicht jeder Kill wurde wiederhergestellt");
    assert.deepEqual(mit.ergebnisse, ohne.ergebnisse, "ein Befehl kam mit Kills anders heraus");
    assert.deepEqual(mit.szene, ohne.szene, "die Szene am Ende weicht ab");
  });

  await test("Kosten des Vorrats (Messung): 100 Körper – MB im UI-Faden, ms je Befehl zusätzlich", async () => {
    const { setOC } = await import("replicad");
    setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
    const { WasmKern } = await import("../src/kern2/wasm/wasmkern.ts");
    const { selbsttest } = await import("../src/kern2/wasm/selbsttest.ts");
    await selbsttest(new WasmKern());
    const st = (await selbsttest(new WasmKern())).ms;
    const bauen = async (k: PortKern) => {
      const fertig: Handle[] = [];
      let anfragen = 0;
      const t0 = performance.now();
      for (let i = 0; i < 100; i++) {
        const x = (i % 10) * 30, y = Math.floor(i / 10) * 30;
        const p = await quader(k, [x, y, 0], [24, 24, 6]);
        const ws: Handle[] = [];
        for (const [dx, dy] of [[6, 6], [18, 6], [6, 18], [18, 18]]) ws.push(await zylinder(k, [x + dx, y + dy, -1], 2, 8));
        const b = (await k.anfrage("boolean", { art: "abziehen", ziel: p, werkzeuge: ws })).koerper;
        const r = (await k.anfrage("rundung", { koerper: b, kanten: [await kanteWaehlen(k, b)], radius: 1.5 })).koerper;
        await k.anfrage("tessellieren", { handle: r, qualitaet: "anzeige" });
        await k.anfrage("freigeben", { handles: [p, ...ws, b] });
        fertig.push(r);
        await k.anfrage("aufraeumen", { lebend: fertig });
        anfragen += 12;
      }
      const ms = performance.now() - t0;
      await bis(() => !k.vorratStand || k.vorratStand.ohneDaten.length === 0, "Abzüge");
      return { ms, anfragen, vorrat: k.vorratStand };
    };
    const messung: Record<"ohne" | "mit", number[]> = { ohne: [], mit: [] };
    let vorrat: PortKern["vorratStand"] = null;
    for (let runde = 0; runde < 2; runde++) {
      for (const art of ["ohne", "mit"] as const) {
        const l = await kernStarten({ ausfall: art === "mit" ? {} : null });
        if (art === "ohne") await l.kern.anfrage("status", {});
        try {
          const m = await bauen(l.kern);
          messung[art].push(m.ms);
          if (art === "mit") vorrat = m.vorrat;
        } finally {
          await beenden(l);
        }
      }
    }
    const ohne = Math.min(...messung.ohne), mit = Math.min(...messung.mit);
    const mb = vorrat!.bytes / 2 ** 20;
    console.log(`    Vorrat: ${vorrat!.handles} Körper, ${mb.toFixed(2)} MB im UI-Faden (${(vorrat!.bytes / vorrat!.handles / 1024).toFixed(1)} KB je Körper)`);
    console.log(`    Bauzeit 100 Körper (je 12 Anfragen, 7 erzeugen Handles): ohne Vorrat ${ohne.toFixed(0)} ms, mit ${mit.toFixed(0)} ms → +${((mit - ohne) / 100).toFixed(2)} ms je Körper, +${((mit - ohne) / 1200).toFixed(3)} ms je Anfrage (${(((mit - ohne) / ohne) * 100).toFixed(1)} %)`);
    console.log(`    Selbsttest beim Start: ${st.toFixed(1)} ms`);
    assert.equal(vorrat!.handles, 100);
    assert.ok(mb < 10, `Vorrat ${mb.toFixed(1)} MB für 100 Körper – Netz mitgeschrieben?`);
  });

  console.log(`\nAlle ${bestanden} Ausfall-Tests bestanden (WASM über PortKern).`);
  process.exit(0);
}

// ── Dauerprobe: dieselbe Befehlsfolge mit und ohne Kills ────────────────────────────────────────────────────────
// Befehle aus einem Zufall mit festem Startwert, Kills aus einem zweiten (die Befehlsfolge hängt nicht von den Kills ab).
// Ein Befehl, der am Kill scheitert (kern_abgestuerzt), wird nach der Wiederherstellung von Hand neu gestellt – wie ein
// Nutzer, der es noch einmal versucht; seine Zwischenstände räumt das nächste aufraeumen weg. Verglichen werden Volumen
// und Hülle jedes Ergebnisses und am Ende der Szene (Handle- und Tag-Nummern dürfen sich nach einem Kill unterscheiden).
// Nach jeder Wiederherstellung: nichts verloren, jedes lebende Handle mit gleichem Fingerabdruck (samt Tags).
function zufall(start: number) {
  let a = start >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type KillArt = "zwischen" | "trap" | "haenger" | "k6";
async function dauerlauf(befehle: number, kills: number, startwert: number) {
  const z = zufall(startwert), zk = zufall(startwert ^ 0x5eed);
  const ganz = (n: number) => Math.floor(z() * n);
  const l = await kernStarten({ ausfall: { stabilMs: 0, pauseMs: 1 } }); // Startgrenze prüft ein eigener Test
  const k = l.kern;
  const szene: { h: Handle; a: Abdruck }[] = [];
  const verlauf: { h: Handle; a: Abdruck }[] = []; // ersetzte Stände leben weiter (wie Undo), die letzten acht
  const ergebnisse: string[] = [];
  const killBei = new Set<number>();
  while (killBei.size < kills) killBei.add(1 + Math.floor(zk() * (befehle - 1)));
  const arten: Record<string, number> = {};
  let erholungen = 0, erholungsMs = 0, killsGetan = 0;
  const lebend = () => [...szene, ...verlauf].map((x) => x.h);
  const pruefen = async () => {
    for (const x of [...szene, ...verlauf]) assert.deepEqual(await abdruck(k, x.h), x.a, `Handle ${x.h} nach der Wiederherstellung verändert`);
  };
  const ersetzen = async (i: number, h: Handle) => {
    const a = await abdruck(k, h); // erst messen, dann ändern: ein Kill dazwischen wiederholt den ganzen Befehl
    verlauf.push(szene[i]);
    if (verlauf.length > 8) verlauf.shift();
    szene[i] = { h, a };
  };
  const t0 = performance.now();
  for (let n = 0; n < befehle; n++) {
    // Befehl wählen – nur aus dem Befehlszufall und der Szene (in beiden Läufen gleich)
    const wahl = szene.length < 3 ? 0 : ganz(10);
    const ziel = szene.length ? ganz(szene.length) : 0;
    const partner = szene.length > 1 ? (ziel + 1 + ganz(szene.length - 1)) % szene.length : 0;
    const zahlen = [z(), z(), z(), z()];
    const art = ["primitiv", "primitiv", "boolean", "boolean", "rundung", "fase", "einbacken", "freigeben", "aufraeumen", "k6"][wahl];
    // Scheitert ein Befehl an der Geometrie (Rundung zu groß …), dann in beiden Läufen gleich: das ist sein Ergebnis
    const befehl = async (): Promise<string> => {
      try {
        return await befehlRoh();
      } catch (e) {
        if (e instanceof KernFehler && e.code !== "kern_abgestuerzt") return `${art} geht nicht: ${e.code}`;
        throw e;
      }
    };
    const befehlRoh = async (): Promise<string> => {
      switch (wahl) {
        case 0: case 1: {
          const [a, b, c, d] = zahlen;
          const h = wahl === 0
            ? await quader(k, [Math.round(a * 200), Math.round(b * 200), 0], [5 + Math.round(c * 20), 5 + Math.round(d * 20), 4 + Math.round(a * 10)])
            : await zylinder(k, [Math.round(a * 200), Math.round(b * 200), 0], 2 + Math.round(c * 6), 3 + Math.round(d * 12));
          szene.push({ h, a: await abdruck(k, h) });
          return `neu ${JSON.stringify(szene.at(-1)!.a.volumen)}`;
        }
        case 2: {
          const ex = szene[ziel].a.huelle;
          const w = await zylinder(k, [ex[0] + (ex[3] - ex[0]) * (0.2 + 0.6 * zahlen[0]), ex[1] + (ex[4] - ex[1]) * (0.2 + 0.6 * zahlen[1]), ex[2] - 1], 0.5 + zahlen[2] * 1.5, ex[5] - ex[2] + 2);
          const r = (await k.anfrage("boolean", { art: "abziehen", ziel: szene[ziel].h, werkzeuge: [w] })).koerper;
          await k.anfrage("freigeben", { handles: [w] });
          await ersetzen(ziel, r);
          return `bohren ${szene[ziel].a.volumen} ${szene[ziel].a.huelle}`;
        }
        case 3: {
          if (szene.length < 2) return "–";
          const r = (await k.anfrage("boolean", { art: "vereinen", ziel: szene[ziel].h, werkzeuge: [szene[partner].h] })).koerper;
          await ersetzen(ziel, r);
          return `vereinen ${szene[ziel].a.volumen} ${szene[ziel].a.huelle}`;
        }
        case 4: case 5: {
          const kante = await kanteWaehlen(k, szene[ziel].h);
          const r = wahl === 4
            ? (await k.anfrage("rundung", { koerper: szene[ziel].h, kanten: [kante], radius: 0.3 + zahlen[0] })).koerper
            : (await k.anfrage("fase", { koerper: szene[ziel].h, kanten: [kante], breite: 0.3 + zahlen[0] })).koerper;
          await ersetzen(ziel, r);
          return `${art} ${szene[ziel].a.volumen}`;
        }
        case 6: {
          const [a, b, c] = zahlen.map((x) => Math.round(x * 40) - 20);
          const r = (await k.anfrage("einbacken", { handle: szene[ziel].h, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, a, b, c, 1] })).handle;
          await ersetzen(ziel, r);
          return `schieben ${szene[ziel].a.huelle}`;
        }
        case 7: {
          const weg = szene[ziel]; // erst die Anfrage, dann die Szene ändern: ein Kill dazwischen wiederholt den Befehl
          if (!verlauf.some((x) => x.h === weg.h)) await k.anfrage("freigeben", { handles: [weg.h] });
          szene.splice(ziel, 1);
          return `löschen ${weg.a.volumen}`;
        }
        case 8: {
          const r = await k.anfrage("aufraeumen", { lebend: lebend() });
          return `aufräumen ${r.verbleibend}`;
        }
        default: {
          const b = await k.neustarten(lebend());
          // ein K6, dessen alter Worker starb, scheitert – wie eine abgestürzte Anfrage: nach dem Ersatz noch einmal
          if (!b.ok) throw new KernFehler({ code: "kern_abgestuerzt", text: b.fehler ?? "K6 gescheitert" });
          return `k6 ${b.handles}`;
        }
      }
    };
    // Kill vor bzw. in diesem Befehl (nur im Lauf mit Kills)
    let warten: Promise<WiederherstellungsBericht> | null = null;
    let laeuft: Promise<string> | null = null;
    if (killBei.has(n)) {
      killsGetan++;
      const moeglich: KillArt[] = art === "k6" ? ["k6", "zwischen"] : ["zwischen", "trap", "haenger", "k6"];
      const kill = moeglich[Math.floor(zk() * moeglich.length)];
      arten[kill] = (arten[kill] ?? 0) + 1;
      await bis(() => k.vorratStand!.ohneDaten.length === 0, "Abzüge vor dem Kill"); // ruhiger Punkt: kein Abzug unterwegs
      const w = aktiv(k);
      warten = l.erholt();
      if (kill === "zwischen") await w.toeten();
      else if (kill === "trap") await w.falle(art);
      else if (kill === "haenger") {
        const ziel2 = art === "rundung" || art === "fase" ? "info" : art; // runden/fasen fragen erst info (Kante wählen)
        await w.haenger(ziel2);
        const hing = w.bis(ziel2);
        laeuft = befehl();
        laeuft.catch(() => {});
        await hing;
        // Abzüge früherer Schritte des Befehls (bohren: das Werkzeug) schickte der Worker vor dem Hänger ab
        await bis(() => k.vorratStand!.unterwegs === 0, "Abzüge vor dem Hänger");
        await w.toeten();
      } else {
        // Kill während eines K6: der Befehl selbst (k6) oder ein eingeschobener – K6 ändert kein Ergebnis, der Lauf ohne
        // Kills bleibt also vergleichbar. Der alte Worker stirbt, während der neue schon antwortet.
        const vor = workers.length;
        let eingeschoben: Promise<NeustartBericht> | null = null;
        if (art === "k6") (laeuft = befehl()).catch(() => {});
        else eingeschoben = k.neustarten(lebend());
        await bis(() => workers.length > vor, "K6-Neuling");
        await workers[vor].bis("status");
        await w.toeten();
        if (eingeschoben) assert.ok(!(await eingeschoben).ok, "K6 meldet Erfolg trotz totem alten Worker");
      }
    }
    // Ausführen; scheitert er am Kill, nach der Wiederherstellung noch einmal
    let ergebnis: string;
    for (let versuch = 0; ; versuch++) {
      try {
        ergebnis = await (laeuft ?? befehl());
        break;
      } catch (e) {
        laeuft = null;
        if (!(e instanceof KernFehler && e.code === "kern_abgestuerzt") || versuch > 2) throw e;
        await k.laufendeWiederherstellung;
      }
    }
    if (warten) {
      // trap in einer Anfrage-Art, die der Befehl nicht stellte (aufräumen ohne Änderung …): den Worker beenden
      const w = aktiv(k);
      if (k.zustand === "bereit" && l.berichte.length === erholungen && !w.tot) await w.toeten();
      const b = await warten;
      erholungen++;
      erholungsMs += b.ms;
      assert.ok(b.ok, b.fehler);
      assert.deepEqual(b.verloren, [], `Kill bei Befehl ${n}: verloren ${b.verloren}`);
      await pruefen();
    }
    ergebnisse.push(`${n} ${ergebnis}`);
  }
  await k.anfrage("aufraeumen", { lebend: lebend() });
  const ms = performance.now() - t0;
  const ende = szene.map((x) => `${x.a.volumen} ${x.a.huelle}`);
  await beenden(l);
  return { ergebnisse, szene: ende, ms, kills: killsGetan, arten, erholungen, erholungsMs };
}
