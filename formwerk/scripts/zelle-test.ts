// Zelle für Plugins (docs/plugins.md#bausteine): der Vermittler zwischen Plugin und Kern, die Leitung zur Zelle
// und die Laufzeit der Zelle (electron/zelle/laufzeit.js) – hier ohne Electron: die Laufzeit läuft im selben
// Prozess über einen MessageChannel, der Kern ist eine Attrappe, die Buch führt. Die echte Zelle (iframe, Worker,
// echter Kern) prüft e2e/zelle.spec.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { type Art, type Handle, KernFehler, type KernV2 } from "../src/kern2/protokoll.ts";
import { beschreibungenPruefen, datenLaenge, Leitung, type LeitungOptionen, MITGELIEFERT_RAHMEN, NORMAL_MAX, type Stoerung, type ZellenPort } from "../src/plugins/leitung.ts";
import { GRENZEN, Vermittler } from "../src/plugins/vermittler.ts";
import { type TeilCache, Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};

type Feld = Record<string, unknown>;
type Fehlschlag = Error & { code?: string; feld?: string; details?: Feld };
const warte = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function bis(f: () => boolean, text: string, ms = 10_000): Promise<void> {
  const ende = Date.now() + ms;
  while (!f()) {
    if (Date.now() > ende) assert.fail(`Zeit um: ${text}`);
    await warte(2);
  }
}
async function scheitert(p: Promise<unknown>): Promise<Fehlschlag> {
  try {
    await p;
  } catch (e) {
    return e as Fehlschlag;
  }
  return assert.fail("hätte scheitern müssen");
}

// ── Kern-Attrappe: vergibt Handles ab 100, kennt einen fremden Körper der Szene (7) und merkt sich jede Anfrage ──
const FREMD = 7;
class Falschkern {
  readonly lebend = new Set<Handle>([FREMD]);
  readonly rufe: { art: string; daten: Feld }[] = [];
  readonly signale: AbortSignal[] = [];
  bremse: Promise<void> | null = null;
  verzug = 0;
  kanten: Feld[] | null = null; // info liefert sie mit, wenn gesetzt
  private naechste = 100;
  readonly kern = { anfrage: (art: Art, daten: unknown, o?: { signal?: AbortSignal }) => this.anfrage(art, daten as Feld, o) } as unknown as KernV2;

  arten(): string[] {
    return this.rufe.map((r) => r.art);
  }
  private neu(): Handle {
    const h = this.naechste++;
    this.lebend.add(h);
    return h;
  }
  private async anfrage(art: string, daten: Feld, o?: { signal?: AbortSignal }): Promise<unknown> {
    this.rufe.push({ art, daten });
    if (o?.signal) this.signale.push(o.signal);
    if (this.bremse && art !== "freigeben") await this.bremse; // Aufräumen läuft immer durch
    if (this.verzug) await warte(this.verzug);
    switch (art) {
      case "primitiv": {
        const def = daten.def as Feld | undefined;
        if (def?.art === "kaputt") throw new KernFehler({ code: "geometrie_fehlgeschlagen", text: "Das geht nicht.", details: { grund: "probe" } });
        if (def?.art === "wirft") throw new Error("peng");
        return { koerper: this.neu(), historie: [] };
      }
      case "kurve":
        return { kurve: this.neu() };
      case "regionen":
        return { regionen: [this.neu(), this.neu()] };
      case "hochziehen": case "boolean": case "drehen": case "rundung": case "fase": case "schale": case "flaechenVersetzen":
        return { koerper: this.neu(), historie: [] };
      case "einbacken":
        return { handle: this.neu() };
      case "info":
        return { volumen: 1000, ...(this.kanten && { kanten: this.kanten }) };
      case "messen":
        return { abstand: 1 };
      case "freigeben": {
        let frei = 0;
        for (const h of daten.handles as Handle[]) if (this.lebend.delete(h)) frei++;
        return { freigegeben: frei, verbleibend: this.lebend.size };
      }
      case "status":
        return { kern: "attrappe", version: "0", protokoll: 2, handles: this.lebend.size, heap: 123, zaehler: { a: 1 } };
      default:
        throw new Error(`Attrappe: „${art}“ darf hier nie ankommen`);
    }
  }
}

// ── Vermittler ──

await test("Vermittler: erlaubte Anfragen laufen durch; was entsteht, gehört dem Bau und wird belegt", async () => {
  const k = new Falschkern();
  const belegt: Handle[] = [];
  const v = new Vermittler(k.kern, { belegen: (h) => belegt.push(h) });
  const a = (await v.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [1, 2, 3] } })) as { koerper: Handle };
  const b = (await v.anfrage("primitiv", { def: { art: "zylinder" } })) as { koerper: Handle };
  const c = (await v.anfrage("boolean", { art: "abziehen", ziel: a.koerper, werkzeuge: [b.koerper] })) as { koerper: Handle };
  assert.deepEqual([a.koerper, b.koerper, c.koerper], [100, 101, 102]);
  assert.deepEqual(belegt, [100, 101, 102]);
  assert.equal(v.handles, 3);
  assert.deepEqual(await v.anfrage("info", { handle: c.koerper }), { volumen: 1000 });
  const r = (await v.anfrage("regionen", { ebene: {}, kurven: [((await v.anfrage("kurve", { def: {} })) as { kurve: Handle }).kurve] })) as { regionen: Handle[] };
  assert.equal(r.regionen.length, 2);
  assert.equal(v.handles, 6);
  assert.ok(k.signale.every((s) => !s.aborted) && k.signale.length === k.rufe.length, "jede Anfrage trägt das Signal des Baus");
  await v.schliessen();
});

await test("Vermittler: gesperrte Arten erreichen den Kern nie", async () => {
  const k = new Falschkern();
  const v = new Vermittler(k.kern);
  for (const art of ["aufraeumen", "sichern", "zaehler", "importieren", "exportieren", "lesen", "schreiben", "__proto__", "toString", "", 5, null, undefined, { art: "info" }]) {
    const f = await scheitert(v.anfrage(art, { lebend: [], handles: [] }));
    assert.ok(f instanceof KernFehler, String(art));
    assert.equal(f.code, "nicht_unterstuetzt", String(art));
  }
  // Eine Art, die kein Text ist, steht nicht ausgeschrieben in der Meldung (eine verschachtelte Liste wäre riesig)
  for (const art of [["a", "b"], 5n, { art: "info" }]) assert.equal((await scheitert(v.anfrage(art, {}))).message, "Die Anfrage „(kein Text)“ steht Plugins nicht offen.");
  assert.equal((await scheitert(v.anfrage("x".repeat(100), {}))).message, `Die Anfrage „${"x".repeat(40)}“ steht Plugins nicht offen.`);
  assert.deepEqual(k.rufe, []);
});

await test("Vermittler: fremde Körper sind unsichtbar – in jedem Handle-Feld, auch verschachtelt und in Listen", async () => {
  const k = new Falschkern();
  const v = new Vermittler(k.kern);
  const { koerper: eigen } = (await v.anfrage("primitiv", { def: { art: "quader" } })) as { koerper: Handle };
  const vorher = k.rufe.length;
  const fremd: [string, Feld][] = [
    ["info", { handle: FREMD }],
    ["boolean", { art: "vereinen", ziel: eigen, werkzeuge: [eigen, FREMD] }],
    ["boolean", { art: "vereinen", ziel: FREMD, werkzeuge: [eigen] }],
    ["hochziehen", { profil: eigen, hoehe: 5, boolean: { art: "abziehen", ziel: FREMD } }],
    ["messen", { a: { handle: eigen }, b: { handle: FREMD } }],
    ["schale", { koerper: 4711, offen: [], dicke: 1, richtung: "innen" }],
    ["einbacken", { handle: FREMD, matrix: [] }],
  ];
  for (const [art, daten] of fremd) {
    const f = await scheitert(v.anfrage(art, daten));
    assert.equal(f.code, "nicht_gefunden", art);
    assert.equal(typeof f.details?.handle, "number", art);
  }
  const falsch: [string, Feld][] = [
    ["info", { handle: "100" }],
    ["info", { handle: 100.5 }],
    ["info", { handle: null }],
    ["boolean", { art: "vereinen", ziel: eigen, werkzeuge: eigen }],
    ["boolean", { art: "vereinen", ziel: eigen, werkzeuge: [eigen, "x"] }],
    ["regionen", { ebene: {}, kurven: { 0: eigen } }],
  ];
  for (const [art, daten] of falsch) assert.equal((await scheitert(v.anfrage(art, daten))).code, "ungueltige_eingabe", `${art} ${JSON.stringify(daten)}`);
  assert.equal(k.rufe.length, vorher, "nichts davon erreicht den Kern");
  assert.ok(k.lebend.has(FREMD));
  await v.schliessen();
});

await test("Vermittler: freigeben ist nachsichtig, gibt aber nur Eigenes frei; status zeigt nur Kern, Version, Protokoll", async () => {
  const k = new Falschkern();
  const v = new Vermittler(k.kern);
  const { koerper: a } = (await v.anfrage("primitiv", { def: {} })) as { koerper: Handle };
  const { koerper: b } = (await v.anfrage("primitiv", { def: {} })) as { koerper: Handle };
  await v.anfrage("freigeben", { handles: [a, FREMD, 9999, "x", a] });
  assert.deepEqual(k.rufe.at(-1), { art: "freigeben", daten: { handles: [a] } });
  assert.ok(k.lebend.has(FREMD) && k.lebend.has(b) && !k.lebend.has(a));
  assert.equal(v.handles, 1);
  assert.equal((await scheitert(v.anfrage("info", { handle: a }))).code, "nicht_gefunden", "freigegeben heißt weg");
  assert.equal((await scheitert(v.anfrage("freigeben", { handles: a }))).code, "ungueltige_eingabe");
  assert.deepEqual(await v.anfrage("status", { geheim: 1 }), { kern: "attrappe", version: "0", protokoll: 2 });
  assert.deepEqual(k.rufe.at(-1), { art: "status", daten: {} });
  assert.deepEqual(await v.anfrage("status", undefined), { kern: "attrappe", version: "0", protokoll: 2 });
  await v.schliessen();
});

await test("Vermittler: nur Daten, in Grenzen für Größe, Tiefe und Menge", async () => {
  const k = new Falschkern();
  const v = new Vermittler(k.kern, { grenzen: { knoten: 50, tiefe: 4, bytes: 1000 } });
  class Ding {
    x = 1;
  }
  for (const boese of [new Map(), new Date(), /x/, new Ding(), () => 1, Symbol("x"), 5n, new DataView(new ArrayBuffer(8))]) {
    const f = await scheitert(v.anfrage("primitiv", { def: { art: "quader", boese } }));
    assert.equal(f.code, "ungueltige_eingabe", String(boese));
    assert.equal(f.details, undefined);
  }
  for (const daten of ["text", 5, [1, 2], new Float32Array(3)]) assert.equal((await scheitert(v.anfrage("primitiv", daten))).code, "ungueltige_eingabe");
  const grenze = async (daten: unknown) => (await scheitert(v.anfrage("primitiv", daten))).details?.grenze;
  assert.equal(await grenze({ def: Array.from({ length: 60 }, () => 1) }), "knoten");
  assert.equal(await grenze({ def: new Array(1e6) }), "knoten", "auch Lücken zählen");
  assert.equal(await grenze({ a: { b: { c: { d: { e: { f: 1 } } } } } }), "tiefe");
  assert.equal(await grenze({ def: { text: "x".repeat(600) } }), "bytes");
  assert.equal(await grenze({ def: { feld: new Float64Array(200) } }), "bytes");
  assert.deepEqual(k.rufe, []);
  await v.anfrage("primitiv", { def: { art: "quader", feld: new Float32Array(8), nichts: null, offen: undefined, tief: { a: { b: [1] } } } });
  assert.equal(k.rufe.length, 1, "schlichte Daten und Zahlenfelder gehen durch");
  await v.schliessen();
  assert.equal(GRENZEN.handles, 4096);
});

await test("Vermittler: Grenzen für Anfragen, Gleichzeitigkeit und lebende Körper", async () => {
  const k = new Falschkern();
  const viele = new Vermittler(k.kern, { grenzen: { anfragen: 3 } });
  for (let i = 0; i < 3; i++) await viele.anfrage("status", {});
  assert.equal((await scheitert(viele.anfrage("status", {}))).details?.grenze, "anfragen");
  await viele.schliessen();

  const zugleich = new Vermittler(k.kern, { grenzen: { gleichzeitig: 2 } });
  let los!: () => void;
  k.bremse = new Promise((r) => (los = r));
  const offen = [zugleich.anfrage("primitiv", { def: {} }), zugleich.anfrage("primitiv", { def: {} })];
  assert.equal((await scheitert(zugleich.anfrage("primitiv", { def: {} }))).details?.grenze, "gleichzeitig");
  k.bremse = null;
  los();
  await Promise.all(offen);
  await zugleich.anfrage("primitiv", { def: {} }); // danach ist wieder Platz
  await zugleich.schliessen();
  assert.deepEqual([...k.lebend], [FREMD]);

  const voll = new Vermittler(k.kern, { grenzen: { handles: 3 } });
  await voll.anfrage("primitiv", { def: {} });
  const { kurve } = (await voll.anfrage("kurve", { def: {} })) as { kurve: Handle };
  const f = await scheitert(voll.anfrage("regionen", { ebene: {}, kurven: [kurve] })); // zwei auf einmal, Platz für einen
  assert.equal(f.details?.grenze, "handles");
  assert.equal(voll.handles, 2);
  assert.equal(k.lebend.size, 3, "was die Grenze sprengt, bleibt nicht im Kern liegen");
  await voll.anfrage("primitiv", { def: {} });
  await voll.schliessen();
  assert.deepEqual([...k.lebend], [FREMD]);
});

await test("Vermittler: schliessen gibt alles frei, bricht Laufendes ab und räumt Nachzügler weg; uebernehmen behält das Ergebnis", async () => {
  const k = new Falschkern();
  const v = new Vermittler(k.kern);
  const { koerper: a } = (await v.anfrage("primitiv", { def: {} })) as { koerper: Handle };
  const { koerper: b } = (await v.anfrage("primitiv", { def: {} })) as { koerper: Handle };
  assert.equal((await scheitert(Promise.resolve().then(() => v.uebernehmen([a, FREMD])))).code, "nicht_gefunden");
  assert.equal(v.handles, 2, "ein gescheitertes Übernehmen nimmt nichts");
  assert.deepEqual(v.uebernehmen([a]), [a]);
  let los!: () => void;
  k.bremse = new Promise((r) => (los = r));
  const spaet = v.anfrage("primitiv", { def: {} });
  await v.schliessen();
  await v.schliessen(); // mehrfach erlaubt
  assert.ok(v.geschlossen && k.signale.at(-1)!.aborted);
  assert.ok(k.lebend.has(a) && !k.lebend.has(b));
  k.bremse = null;
  los();
  assert.equal((await scheitert(spaet)).code, "abgebrochen");
  assert.deepEqual([...k.lebend].sort(), [a, FREMD].sort(), "der Nachzügler ist wieder weg");
  assert.equal((await scheitert(v.anfrage("status", {}))).code, "abgebrochen");
});

await test("Vermittler: Fehler des Kerns bleiben, was sie sind; alles andere wird ein Kern-Fehler", async () => {
  const k = new Falschkern();
  const v = new Vermittler(k.kern);
  const f = await scheitert(v.anfrage("primitiv", { def: { art: "kaputt" } }));
  assert.ok(f instanceof KernFehler);
  assert.deepEqual([f.code, f.message, f.details], ["geometrie_fehlgeschlagen", "Das geht nicht.", { grund: "probe" }]);
  const g = await scheitert(v.anfrage("primitiv", { def: { art: "wirft" } }));
  assert.ok(g instanceof KernFehler);
  assert.deepEqual([g.code, g.message], ["geometrie_fehlgeschlagen", "peng"]);
  await v.anfrage("status", {}); // der Zähler für offene Anfragen stimmt danach noch
  await v.schliessen();
});

// ── Anmeldung ──

await test("Anmeldung: nur Daten, geprüft und eingefroren", () => {
  const gut = { art: "klotz", version: 1, name: "Klotz", parameter: { a: { typ: "mm", start: 5 } }, hat: { plan: true, kurz: false, migrieren: false } };
  const b = beschreibungenPruefen([gut, { ...gut, art: "zwei-b2" }]);
  assert.equal(b.length, 2);
  assert.ok(Object.isFrozen(b) && Object.isFrozen(b[0]) && Object.isFrozen(b[0].parameter) && Object.isFrozen(b[0].parameter.a) && Object.isFrozen(b[0].hat));
  assert.notEqual(b[0], gut, "eine Kopie, nicht das Objekt des Plugins");
  const kreis: Feld = { ...gut };
  kreis.selbst = kreis;
  const schlecht: unknown[] = [
    "text", { 0: gut }, [gut, gut], [5], [{ ...gut, art: "Groß" }], [{ ...gut, art: "-a" }], [{ ...gut, art: "a".repeat(65) }], [{ ...gut, art: "a--b" }], [{ ...gut, art: "box-2" }], [{ ...gut, version: 0 }],
    [{ ...gut, version: 1.5 }], [{ ...gut, name: "" }], [{ ...gut, name: "x".repeat(81) }], [{ ...gut, parameter: [] }], [{ ...gut, hat: { plan: true } }],
    [{ ...gut, hat: undefined }], [kreis], Array.from({ length: 65 }, (_, i) => ({ ...gut, art: `a${i}` })), [{ ...gut, parameter: { x: "y".repeat(300_000) } }], undefined,
  ];
  schlecht.forEach((roh, i) => assert.throws(() => beschreibungenPruefen(roh), { name: "PluginFehler" }, `Fall ${i}`));
  assert.deepEqual(beschreibungenPruefen([]), []);
});

// ── Leitung und Laufzeit ──

const quelle = readFileSync(new URL("../electron/zelle/laufzeit.js", import.meta.url), "utf8");
const zellenLaufzeit = new Function(`${quelle}\nreturn zellenLaufzeit;`)() as (probe: { port: MessagePort; laden: () => Promise<unknown>; quelle?: string }) => Promise<void>;

interface Probe {
  leitung: Leitung;
  stoerungen: [Stoerung, string][];
  /** Das Ende der Zelle – für Nachrichten, die eine ehrliche Laufzeit nie senden würde. */
  zelle: MessagePort;
}
const offen: Leitung[] = [];
let lfd = 0;
// Die Laufzeit im selben Prozess: das Plugin kommt als data:-URL (Node lädt keine blob:-URLs)
function starte(code: string, o: LeitungOptionen = {}): Probe {
  const { port1, port2 } = new MessageChannel();
  const stoerungen: [Stoerung, string][] = [];
  const leitung = new Leitung(port1 as unknown as ZellenPort, { ...o, beiStoerung: (art, text) => stoerungen.push([art, text]) });
  offen.push(leitung);
  const url = `data:text/javascript;base64,${Buffer.from(`${code}\n// ${++lfd}`).toString("base64")}`; // je Start ein eigenes Modul
  void zellenLaufzeit({ port: port2, laden: () => import(url), quelle: url });
  return { leitung, stoerungen, zelle: port2 };
}
// Ohne Laufzeit: der Test spielt die Zelle selbst
function roh(o: LeitungOptionen = {}): Probe & { post: Feld[] } {
  const { port1, port2 } = new MessageChannel();
  const stoerungen: [Stoerung, string][] = [];
  const post: Feld[] = [];
  port2.on("message", (daten: unknown) => post.push(daten as Feld));
  const leitung = new Leitung(port1 as unknown as ZellenPort, { ...o, beiStoerung: (art, text) => stoerungen.push([art, text]) });
  offen.push(leitung);
  return { leitung, stoerungen, zelle: port2, post };
}

const KLOTZ = `
export default function (fw) {
  const ab = fw.erzeuger({ art: "weg", version: 1, name: "Weg", parameter: {}, bauen() {} });
  ab();
  fw.erzeuger({
    art: "klotz", version: 2, name: "Klotz",
    parameter: { breite: fw.mm(20, { min: 1, name: "Breite" }), loch: fw.schalter(true), form: fw.wahl("rund", ["rund", "eckig"]), f: () => 1 },
    katalog: { gruppe: "Probe" },
    plan(p) {
      if (p.breite < 1) throw fw.fehler("Zu schmal", "breite");
      return { plan: { b: p.breite, loch: p.loch }, info: [{ name: "Breite", wert: p.breite + " mm" }] };
    },
    kurz: (p) => "Klotz " + p.breite,
    migrieren: (alt, von) => ({ breite: alt.b, loch: true, von }),
    async bauen(plan, kern, o) {
      o.fortschritt(0.25, "Quader");
      o.fortschritt(0.5, "gedrosselt");
      const q = await kern.quader({ ecke: [0, 0, 0], groesse: [plan.b, plan.b, 10] });
      if (!plan.loch) return { teile: [{ rolle: "klotz", name: "Klotz", handle: q }] };
      const z = await kern.zylinder({ basis: [5, 5, 0], achse: [0, 0, 1], radius: 2, hoehe: 10 });
      const k = await kern.abziehen(q, z);
      const i = await kern.info(k);
      const s = await kern.anfrage("status", {});
      return {
        teile: [{ rolle: "klotz", name: "Klotz", handle: k, anordnung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], druckOben: [0, 0, 1], druckbar: true }],
        info: [{ name: "Volumen", wert: String(i.volumen) }, { wert: Object.keys(s).join() }],
        hinweise: ["Stufe " + o.stufe],
      };
    },
  });
  fw.erzeuger({ art: "schlicht", version: 1, name: "Schlicht", parameter: {}, bauen: async (plan, kern) => ({ teile: [{ rolle: "a", name: "A", handle: await kern.quader({}) }] }) });
}`;

await test("Zelle: das Plugin meldet seine Erzeuger an – beim Kern kommen nur Daten an", async () => {
  const { leitung } = starte(KLOTZ);
  const b = await leitung.bereit;
  assert.deepEqual(b.map((d) => [d.art, d.version, d.name]), [["klotz", 2, "Klotz"], ["schlicht", 1, "Schlicht"]]);
  assert.deepEqual(b[0].parameter, {
    breite: { min: 1, name: "Breite", typ: "mm", start: 20 },
    loch: { typ: "schalter", start: true },
    form: { typ: "wahl", start: "rund", werte: ["rund", "eckig"] },
  });
  assert.deepEqual(b[0].katalog, { gruppe: "Probe" });
  assert.deepEqual([b[0].hat, b[1].hat], [{ plan: true, kurz: true, migrieren: true, fragen: false, normalisieren: false }, { plan: false, kurz: false, migrieren: false, fragen: false, normalisieren: false }]);
  assert.deepEqual([b[0].stufen, b[1].stufen], [false, false]);
  assert.ok(Object.isFrozen(b[0].parameter));
});

await test("Zelle: plan, kurz und migrieren laufen im Plugin – mit Vorgaben, wenn es sie nicht hat", async () => {
  const { leitung } = starte(KLOTZ);
  await leitung.bereit;
  assert.deepEqual(await leitung.plan("klotz", { breite: 30, loch: false }), { plan: { b: 30, loch: false }, info: [{ name: "Breite", wert: "30 mm" }], hinweise: [], vorschau: "voll" });
  assert.equal(await leitung.kurz("klotz", { breite: 30 }), "Klotz 30");
  assert.deepEqual(await leitung.migrieren("klotz", { b: 12 }, 1), { breite: 12, loch: true, von: 1 });
  assert.deepEqual(await leitung.plan("schlicht", { x: 1 }), { plan: { x: 1 }, info: [], hinweise: [], vorschau: "voll" });
  assert.equal(await leitung.kurz("schlicht", {}), null);
  assert.deepEqual(await leitung.migrieren("schlicht", { x: 1 }, 1), { x: 1 });
  const f = await scheitert(leitung.plan("klotz", { breite: 0 }));
  assert.deepEqual([f.name, f.message, f.feld, f.code], ["PluginFehler", "Zu schmal", "breite", undefined]);
  assert.match((await scheitert(leitung.plan("gibts-nicht", {}))).message, /gibt es in diesem Plugin nicht/);
  assert.equal(leitung.offen, 0);
});

await test("Zelle: bauen rechnet über den Vermittler – das Ergebnis bleibt, Zwischenkörper gehen zurück", async () => {
  const k = new Falschkern();
  const { leitung, stoerungen } = starte(KLOTZ);
  await leitung.bereit;
  const belegt: Handle[] = [];
  const fortschritt: [number, string | undefined][] = [];
  const bau = await leitung.bauen("klotz", { b: 20, loch: true }, { kern: k.kern, belegen: (h) => belegt.push(h), fortschritt: (a, t) => fortschritt.push([a, t]) });
  assert.deepEqual(bau, {
    teile: [{ rolle: "klotz", name: "Klotz", handle: 102, anordnung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], druckOben: [0, 0, 1], druckbar: true }],
    info: [{ name: "Volumen", wert: "1000" }, { wert: "kern,version,protokoll" }],
    hinweise: ["Stufe voll"],
  });
  assert.deepEqual(k.arten(), ["primitiv", "primitiv", "boolean", "info", "status", "freigeben"]);
  assert.deepEqual(k.rufe[0].daten, { def: { ecke: [0, 0, 0], groesse: [20, 20, 10], art: "quader" } });
  assert.deepEqual([...k.lebend].sort(), [102, FREMD].sort());
  assert.deepEqual(belegt, [100, 101, 102]);
  assert.deepEqual(fortschritt, [[0.25, "Quader"]], "Meldungen sind gedrosselt");
  const umriss = await leitung.bauen("klotz", { b: 5, loch: false }, { kern: k.kern, stufe: "umriss" });
  assert.deepEqual(umriss, { teile: [{ rolle: "klotz", name: "Klotz", handle: 103 }], info: [], hinweise: [] });
  assert.deepEqual([leitung.offen, stoerungen.length], [0, 0]);
});

const LAUNEN = `
export default function (fw) {
  let alt = null;
  const teil = (handle) => ({ teile: [{ rolle: "a", name: "A", handle }] });
  fw.erzeuger({
    art: "launen", version: 1, name: "Launen", parameter: {},
    async plan(p) {
      if (p.wie === "haengt") await new Promise(() => {});
      if (p.wie === "alter-kern") await alt.quader({});
      if (p.wie === "spaet-anmelden") fw.erzeuger({ art: "x", version: 1, name: "X", parameter: {}, bauen() {} });
      if (p.wie === "kein-plan") return 5;
      if (p.wie === "wirft-text") throw "nur Text";
      return { plan: p, info: p.info };
    },
    async bauen(plan, kern, o) {
      alt = kern;
      const q = await kern.quader({});
      switch (plan.wie) {
        case "haengt": await new Promise(() => {}); break;
        case "schleife": for (;;) await kern.quader({});
        case "kernfehler": await kern.anfrage("primitiv", { def: { art: "kaputt" } }); break;
        case "gesperrt": {
          const aus = [];
          for (const art of ["aufraeumen", "sichern", "zaehler", "importieren"]) aus.push(await kern.anfrage(art, {}).then(() => "ok", (e) => e.code));
          aus.push(await kern.info(${FREMD}).then(() => "ok", (e) => e.code));
          aus.push(await kern.freigeben([${FREMD}]).then(() => "ok", (e) => e.code));
          return { ...teil(q), hinweise: aus };
        }
        case "fremd": return teil(${FREMD});
        case "doppelt": return { teile: [{ rolle: "a", name: "A", handle: q }, { rolle: "b", name: "B", handle: q }] };
        case "rolle-doppelt": return { teile: [{ rolle: "a", name: "A", handle: q }, { rolle: "a", name: "B", handle: await kern.quader({}) }] };
        case "leer": return { teile: [] };
        case "anordnung": return { teile: [{ rolle: "a", name: "A", handle: q, anordnung: [1, 2, 3] }] };
        case "funktion": return { ...teil(q), extra: () => 1 };
        case "freigegeben": await kern.freigeben(q); return teil(q);
        case "nichts": return undefined;
      }
      return teil(q);
    },
  });
}`;

await test("Zelle: was das Plugin falsch liefert, wird ein Fehler – und nichts bleibt im Kern liegen", async () => {
  const k = new Falschkern();
  const { leitung, stoerungen } = starte(LAUNEN);
  await leitung.bereit;
  const bau = (wie: string) => leitung.bauen("launen", { wie }, { kern: k.kern });
  const erwartet: [string, RegExp, string | undefined][] = [
    ["fremd", /nicht aus diesem Bau/, "nicht_gefunden"],
    ["freigegeben", /nicht aus diesem Bau/, "nicht_gefunden"],
    ["rolle-doppelt", /Rolle „a“ steht doppelt/, undefined],
    ["leer", /kein Teil/, undefined],
    ["anordnung", /16 Zahlen/, undefined],
    ["funktion", /lässt sich nicht übertragen/, undefined],
    ["nichts", /bauen muss/, undefined],
    ["kernfehler", /Das geht nicht\./, "geometrie_fehlgeschlagen"],
  ];
  for (const [wie, text, code] of erwartet) {
    const f = await scheitert(bau(wie));
    assert.equal(f.name, "PluginFehler", wie);
    assert.match(f.message, text, wie);
    assert.equal(f.code, code, wie);
    assert.deepEqual([...k.lebend], [FREMD], wie);
  }
  const vorher = k.rufe.length;
  const r = await bau("gesperrt");
  assert.deepEqual(r.hinweise, ["nicht_unterstuetzt", "nicht_unterstuetzt", "nicht_unterstuetzt", "nicht_unterstuetzt", "nicht_gefunden", "ok"]);
  assert.deepEqual(k.rufe.slice(vorher).map((x) => [x.art, x.daten.handles]), [["primitiv", undefined], ["freigeben", []]], "Gesperrtes und Fremdes erreicht den Kern nie");
  assert.ok(k.lebend.has(FREMD));
  // Zwei Teile dürfen sich einen Körper teilen (eine Serie): er geht einmal an den Kern
  const geteilt = await bau("doppelt");
  assert.equal(geteilt.teile.length, 2);
  assert.equal(geteilt.teile[0].handle, geteilt.teile[1].handle);
  assert.ok(k.lebend.has(geteilt.teile[0].handle));

  assert.match((await scheitert(leitung.plan("launen", { wie: "kein-plan" }))).message, /muss \{ plan \} liefern/);
  assert.equal((await scheitert(leitung.plan("launen", { wie: "wirft-text" }))).message, "nur Text");
  assert.match((await scheitert(leitung.plan("launen", { wie: "spaet-anmelden" }))).message, /nur beim Start/);
  assert.match((await scheitert(leitung.plan("launen", { info: "falsch" }))).message, /info muss/);
  // ein Kern aus einem früheren Bau ist wertlos: außerhalb eines Baus gibt es keinen
  const f = await scheitert(leitung.plan("launen", { wie: "alter-kern" }));
  assert.match(f.message, /nur während eines Baus/);
  assert.equal(f.code, undefined, "„abgebrochen“ vergibt nur der Kern");
  assert.deepEqual([leitung.offen, stoerungen.length, leitung.geschlossen], [0, 0, false]);
});

await test("Zelle: Abbruch – der Aufrufer weiß es sofort, das Plugin bestätigt, der Kern ist wieder sauber", async () => {
  const k = new Falschkern();
  k.verzug = 3;
  const { leitung, stoerungen } = starte(LAUNEN);
  await leitung.bereit;
  const ac = new AbortController();
  const lauf = leitung.bauen("launen", { wie: "schleife" }, { kern: k.kern, signal: ac.signal });
  await bis(() => k.rufe.length >= 4, "das Plugin rechnet");
  ac.abort();
  const f = await scheitert(lauf);
  assert.deepEqual([f.name, f.code], ["PluginFehler", "abgebrochen"]);
  await bis(() => leitung.offen === 0, "die Zelle bestätigt den Abbruch");
  await bis(() => k.lebend.size === 1, "die Körper des Baus sind frei");
  assert.ok(k.signale.at(-1)!.aborted || k.arten().at(-1) === "freigeben");
  assert.equal(stoerungen.length, 0);
  // die Leitung lebt weiter
  k.verzug = 0;
  assert.equal((await leitung.bauen("launen", {}, { kern: k.kern })).teile.length, 1);
  const vorab = new AbortController();
  vorab.abort();
  assert.equal((await scheitert(leitung.bauen("launen", {}, { kern: k.kern, signal: vorab.signal }))).code, "abgebrochen");
  assert.equal(leitung.offen, 0);
});

await test("Zelle: die Frist misst die Rechenzeit des Plugins – Zeit im Kern zählt nicht", async () => {
  const k = new Falschkern();
  k.verzug = 120;
  const { leitung, stoerungen } = starte(KLOTZ, { fristen: { bauen: 250 } });
  await leitung.bereit;
  const bau = await leitung.bauen("klotz", { b: 20, loch: true }, { kern: k.kern }); // fünf Anfragen: 600 ms im Kern
  assert.equal(bau.teile.length, 1);
  assert.equal(stoerungen.length, 0);
});

await test("Zelle: hängt das Plugin, ist nach der Frist Schluss – Störung, Körper frei, Leitung zu", async () => {
  const k = new Falschkern();
  const { leitung, stoerungen } = starte(LAUNEN, { fristen: { plan: 60, bauen: 60 } });
  await leitung.bereit;
  const zweiter = leitung.bauen("launen", { wie: "haengt" }, { kern: k.kern, frist: 60_000 });
  const f = await scheitert(leitung.plan("launen", { wie: "haengt" }));
  assert.deepEqual([f.name, f.code, f.message], ["PluginFehler", "gestoert", "Das Plugin antwortet nicht."]);
  assert.equal((await scheitert(zweiter)).code, "gestoert", "die Störung trifft jeden laufenden Ruf");
  assert.deepEqual(stoerungen, [["frist", "Das Plugin antwortet nicht."]]);
  assert.deepEqual([...k.lebend], [FREMD]);
  assert.ok(leitung.geschlossen);
  assert.equal((await scheitert(leitung.plan("launen", {}))).message, "Das Plugin läuft nicht.");

  const b = starte(LAUNEN, { fristen: { kappe: 80 } });
  await b.leitung.bereit;
  assert.equal((await scheitert(b.leitung.bauen("launen", { wie: "haengt" }, { kern: k.kern }))).message, "Das Plugin braucht zu lange.");
  assert.deepEqual(b.stoerungen, [["frist", "Das Plugin braucht zu lange."]]);
  assert.deepEqual([...k.lebend], [FREMD]);
});

await test("Zelle: bestätigt das Plugin einen Abbruch nicht, gilt es als gestört", async () => {
  const k = new Falschkern();
  const { leitung, stoerungen } = starte(LAUNEN, { fristen: { abbruch: 60 } });
  await leitung.bereit;
  const ac = new AbortController();
  const lauf = leitung.bauen("launen", { wie: "haengt" }, { kern: k.kern, signal: ac.signal });
  await bis(() => k.lebend.size === 2, "das Plugin hat einen Körper");
  ac.abort();
  assert.equal((await scheitert(lauf)).code, "abgebrochen");
  assert.equal(stoerungen.length, 0, "erst nach der Frist");
  await bis(() => stoerungen.length === 1, "Störung");
  assert.deepEqual(stoerungen, [["abbruch", "Das Plugin reagiert nicht auf den Abbruch."]]);
  assert.deepEqual([...k.lebend], [FREMD]);
  assert.ok(leitung.geschlossen);
});

await test("Zelle: ein Plugin, das nicht startet, sagt warum", async () => {
  const faelle: [string, RegExp][] = [
    ["export const x = 1;", /Standard-Export/],
    ["export default function () { throw new Error('kaputt'); }", /startet nicht: kaputt/],
    ["export default function (fw) { fw.erzeuger({ art: 'Groß', version: 1, name: 'A', parameter: {}, bauen() {} }); }", /Kleinbuchstaben/],
    ["export default function (fw) { const d = { art: 'a', version: 1, name: 'A', parameter: {}, bauen() {} }; fw.erzeuger(d); fw.erzeuger(d); }", /schon angemeldet/],
    ["export default function (fw) { fw.erzeuger({ art: 'a', version: 1, name: 'A', parameter: {} }); }", /bauen\(plan, kern, o\) fehlt/],
    ["export default function (fw) { fw.erzeuger({ art: 'a', version: 1, name: 'A', parameter: {}, bauen() {}, plan: 5 }); }", /plan muss eine Funktion sein/],
    ["das ist kein JavaScript", /startet nicht/],
  ];
  for (const [code, text] of faelle) {
    const { leitung } = starte(code);
    const f = await scheitert(leitung.bereit);
    assert.equal(f.code, "gestoert", code);
    assert.match(f.message, text, code);
    assert.ok(leitung.geschlossen, code);
  }
  // ein Plugin ohne Erzeuger ist erlaubt; das SDK ist eingefroren
  const leer = starte("export default async function (fw) { await null; if (!Object.isFrozen(fw) || fw.api !== 1) throw new Error('offen'); }");
  assert.deepEqual(await leer.leitung.bereit, []);
});

await test("Konsole: Fehler tragen die Stellen in plugin.js – beim Start, im Bau und bei abgelehnten Kern-Anfragen (Aufrufstelle)", async () => {
  const code = [
    "export default function (fw) {", // 1
    "  fw.erzeuger({ art: 'bruch', version: 1, name: 'Bruch', parameter: {},", // 2
    "    async bauen(plan, kern) {", // 3
    "      if (plan.kern) await kern.anfrage('primitiv', { def: { art: 'kaputt' } });", // 4
    "      throw new Error('innen kaputt');", // 5
    "    },", // 6
    "  });", // 7
    "}", // 8
  ].join("\n");
  const k = new Falschkern();
  const { leitung } = starte(code);
  await leitung.bereit;
  const innen = await scheitert(leitung.bauen("bruch", {}, { kern: k.kern }));
  assert.match(innen.message, /^innen kaputt \(plugin\.js:5\)$/, "die oberste Stelle hängt an der Meldung");
  assert.match((innen as { stapel?: string[] }).stapel?.[0] ?? "", /^plugin\.js:5:\d+( in [\w$.<>-]+)?$/);
  const kern = await scheitert(leitung.bauen("bruch", { kern: true }, { kern: k.kern }));
  assert.equal(kern.code, "geometrie_fehlgeschlagen");
  assert.match((kern as { stapel?: string[] }).stapel?.[0] ?? "", /^plugin\.js:4:\d+/, "Kern-Fehler: die Stelle der Anfrage im Plugin");
  assert.equal(kern.message, "Das geht nicht. (plugin.js:4)", "fremdes Plugin: die Stelle der Anfrage an der Meldung (Autoren)");
  // Mitgeliefert: die durchgereichte Absage des Kerns steht wie bei einem eingebauten Befehl da –
  // ohne Stelle an der Meldung (Info-Zeile, „… ging nicht“, Fern-Fehler); die Stellen bleiben am Fehler, eigene Fehler
  // des Plugins tragen ihre Stelle weiter
  const mit = starte(code, { kernFehlerOhneOrt: true });
  await mit.leitung.bereit;
  const kernMit = await scheitert(mit.leitung.bauen("bruch", { kern: true }, { kern: k.kern }));
  assert.deepEqual([kernMit.message, kernMit.code], ["Das geht nicht.", "geometrie_fehlgeschlagen"]);
  assert.match((kernMit as { stapel?: string[] }).stapel?.[0] ?? "", /^plugin\.js:4:\d+/, "die Stelle bleibt für die Konsole");
  assert.match((await scheitert(mit.leitung.bauen("bruch", {}, { kern: k.kern }))).message, /^innen kaputt \(plugin\.js:5\)$/);
  // Beim Start: ein Wurf in der Anmeldung
  const start = starte("export default function (fw) {\n  const x = null;\n  x.y = 1;\n}");
  assert.match((await scheitert(start.leitung.bereit)).message, /startet nicht: .*\(plugin\.js:3\)$/);
  // Eine unehrliche Zelle: nur Zeilen der strengen Form kommen durch
  const r = roh();
  r.zelle.postMessage({ art: "bereit", erzeuger: [] });
  await r.leitung.bereit;
  const plan = r.leitung.plan("x", {});
  await bis(() => r.post.length === 1, "der Ruf ist da");
  r.zelle.postMessage({ art: "fehler", id: 1, text: "falsch", stapel: "plugin.js:1:2\n<img src=x onerror=alert(1)>\nplugin.js:3:4 in a<b>\nplugin.js:5:6 in gut.fn\nevil.js:1:1" });
  const f = (await scheitert(plan)) as { stapel?: string[]; message: string };
  // „<“ und „>“ dürfen im Namen stehen (V8: „<anonymous>“) – die Oberfläche setzt Stapel nur als Text ein
  assert.deepEqual(f.stapel, ["plugin.js:1:2", "plugin.js:3:4 in a<b>", "plugin.js:5:6 in gut.fn"]);
  assert.equal(f.message, "falsch (plugin.js:1)");
});


// ── Dialog und Vorschau-Budget aus dem Plan, Werkzeuge, Teil-Cache, Kanten über eine Ebene ──

const STUFEN = `
export default function (fw) {
  fw.erzeuger({
    art: "kiste", version: 1, name: "Kiste", stufen: true,
    parameter: { n: fw.anzahl(2, { min: 1, max: 50 }), deckel: fw.schalter(true, { taste: "d" }) },
    fragen: (p) => ({ felder: { n: { max: 10, platzhalter: "max 10" } }, verstecken: p.deckel ? [] : ["n"] }),
    plan: (p) => ({ plan: { n: p.n }, vorschau: p.n > 4 ? "umriss" : "voll", hinweise: p.n > 8 ? ["viele"] : undefined }),
    async bauen(plan, kern, o) { return { teile: [{ rolle: "k", name: o.stufe, handle: await kern.quader({}) }] }; },
  });
  fw.erzeuger({ art: "nur-fragen", version: 1, name: "Nur Fragen", parameter: {}, fragen: async (p) => ({ hinweis: "h" + JSON.stringify(p) }), bauen: async (plan, kern) => ({ teile: [{ rolle: "a", name: "A", handle: await kern.quader({}) }] }) });
  fw.erzeuger({ art: "falsch", version: 1, name: "Falsch", parameter: {}, plan: (p) => ({ plan: p, vorschau: p.v }), fragen: (p) => (p.gross ? { x: "y".repeat(70000) } : p.fn ? { f: () => 1 } : {}), bauen() {} });
}`;

await test("Zelle: fragen(p), Vorschau-Budget und Hinweise kommen mit dem Plan; stufen steht in der Anmeldung", async () => {
  const k = new Falschkern();
  const { leitung, stoerungen } = starte(STUFEN);
  const b = await leitung.bereit;
  assert.deepEqual(b.map((d) => [d.art, d.stufen, d.hat.fragen]), [["kiste", true, true], ["nur-fragen", false, true], ["falsch", false, true]]);
  assert.deepEqual(b[0].parameter.deckel, { taste: "d", typ: "schalter", start: true });
  assert.deepEqual(await leitung.plan("kiste", { n: 6, deckel: false }), { plan: { n: 6 }, info: [], hinweise: [], vorschau: "umriss", fragen: { felder: { n: { max: 10, platzhalter: "max 10" } }, verstecken: ["n"] } });
  const r = await leitung.plan("kiste", { n: 9, deckel: true });
  assert.deepEqual([r.hinweise, r.vorschau, (r.fragen as Feld).verstecken], [["viele"], "umriss", []]);
  assert.deepEqual(await leitung.plan("nur-fragen", { a: 1 }), { plan: { a: 1 }, info: [], hinweise: [], vorschau: "voll", fragen: { hinweis: 'h{"a":1}' } });
  assert.match((await scheitert(leitung.plan("falsch", { v: "halb" }))).message, /vorschau ist "voll" oder "umriss"/);
  assert.match((await scheitert(leitung.plan("falsch", { gross: true }))).message, /zu viel/);
  assert.match((await scheitert(leitung.plan("falsch", { fn: true }))).message, /nicht übertragen/);
  const u = await leitung.bauen("kiste", { n: 6 }, { kern: k.kern, stufe: "umriss" });
  assert.equal(u.teile[0].name, "umriss");
  assert.deepEqual([leitung.offen, stoerungen.length], [0, 0]);
});

const LAGER = `
export default function (fw) {
  fw.erzeuger({
    art: "lager", version: 1, name: "Lager", parameter: {},
    async bauen(plan, kern, o) {
      const z = await kern.cache.werkzeug({ art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 2, hoehe: 5 });
      const fussBauen = async () => kern.vereinen(await kern.quader({}), z);
      const [f1, f2] = await Promise.all([kern.cache.teil("fuss:" + plan.g, fussBauen), kern.cache.teil("fuss:" + plan.g, fussBauen)]);
      const p = await kern.werkzeug({ art: "prisma", ebene: fw.bett, punkte: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], richtung: [0, 0, 1], hoehe: 2 });
      const kopie = await kern.einbacken(f1, fw.verschiebung([42, 0, 0]));
      await kern.freigeben([z, f1]); // geliehen: bleibt beim Cache
      if (plan.wie === "zweiter-schluessel") await kern.cache.teil("noch-einmal", async () => z);
      if (plan.wie === "bau-scheitert") await kern.cache.teil("kaputt", async () => { throw new Error("Fuß geht nicht"); });
      if (plan.wie === "falsches-werkzeug") await kern.werkzeug({ art: "zylinder", basis: [0, 0], achse: [0, 0, 1], radius: 1, hoehe: 1 });
      if (plan.wie === "unbekanntes-werkzeug") await kern.werkzeug({ art: "torus" });
      if (plan.wie === "haengt") await kern.cache.teil("haengt", () => new Promise((_, nein) => o.signal.addEventListener("abort", () => nein(new Error("weg")))));
      return {
        teile: [{ rolle: "a", name: "A", handle: f1 }, { rolle: "b", name: "B", handle: f1 }, { rolle: "c", name: "C", handle: kopie }, { rolle: "d", name: "D", handle: p }],
        hinweise: [f1 === f2 ? "gleich" : "anders"],
      };
    },
  });
}`;

await test("Zelle: kern.werkzeug baut über den Vermittler; kern.cache teilt Körper über Baue hinweg, sie gehören dem Cache", async () => {
  const k = new Falschkern();
  const wb = new Werkzeugbau(k.kern);
  const { leitung, stoerungen } = starte(LAGER);
  await leitung.bereit;
  const s1 = wb.sitzung();
  const bau1 = await leitung.bauen("lager", { g: 1 }, { kern: k.kern, cache: s1 });
  assert.deepEqual(bau1.hinweise, ["gleich"], "zwei gleichzeitige Rufe mit demselben Schlüssel: ein Bau");
  const [a, b, c, d] = bau1.teile;
  assert.equal(a.handle, b.handle);
  assert.deepEqual([a.geliehen, b.geliehen, c.geliehen, d.geliehen], [true, true, undefined, undefined]);
  assert.ok(wb.hat(a.handle) && !wb.hat(c.handle) && !wb.hat(d.handle));
  assert.equal(wb.groesse, 2, "Zylinder-Werkzeug und Fuß");
  const zylinder = () => k.rufe.filter((r) => r.art === "primitiv" && (r.daten.def as Feld).art === "zylinder").length;
  const booleans = () => k.rufe.filter((r) => r.art === "boolean").length;
  assert.deepEqual([zylinder(), booleans()], [1, 1]);
  // das Prisma: Kurve → hochziehen, die Kurve geht gleich zurück
  const kurve = k.rufe.findIndex((r) => r.art === "kurve");
  assert.equal(k.rufe[kurve + 1].art, "hochziehen");
  assert.ok(k.rufe.some((r) => r.art === "freigeben" && (r.daten.handles as Handle[]).length === 1 && !k.lebend.has((r.daten.handles as Handle[])[0])));
  assert.ok(k.lebend.has(a.handle), "geliehene Körper gibt das Plugin nicht frei");
  s1.uebernehmen([a.handle]);
  // zweiter Bau (neue Vorschau): der Fuß kommt aus dem Cache – kein neuer Kernaufruf für ihn
  const bau2 = await leitung.bauen("lager", { g: 1 }, { kern: k.kern, cache: wb.sitzung() });
  assert.equal(bau2.teile[0].handle, a.handle);
  assert.deepEqual([zylinder(), booleans()], [1, 1]);
  // Fehler: zweiter Schlüssel für einen Cache-Körper, ein Teil-Bau scheitert, falsche Werkzeuge, ohne Cache
  const groesse = wb.groesse;
  const fehlschlag = async (wie: string, muster: RegExp, cache: TeilCache | null = wb.sitzung()) => {
    const f = await scheitert(leitung.bauen("lager", { g: 1, wie }, { kern: k.kern, ...(cache && { cache }) }));
    assert.match(f.message, muster, wie);
    await bis(() => wb.groesse === groesse, `${wie}: der Cache vergisst den halben Eintrag`);
  };
  await fehlschlag("zweiter-schluessel", /zweiten Schlüssel/);
  await fehlschlag("bau-scheitert", /Fuß geht nicht/);
  await fehlschlag("falsches-werkzeug", /Werkzeug „zylinder“: basis/);
  await fehlschlag("unbekanntes-werkzeug", /art ist eins von zylinder, kegel, prisma, quader, rundquader, achteck/);
  await fehlschlag("", /keinen Teil-Cache/, null);
  // Abbruch, während das Plugin ein Teil für den Cache baut: der Eintrag fällt weg, das Plugin bestätigt
  const ab = new AbortController();
  const lauf = leitung.bauen("lager", { g: 1, wie: "haengt" }, { kern: k.kern, cache: wb.sitzung(), signal: ab.signal });
  await bis(() => wb.groesse === groesse + 1, "der Cache wartet auf das Teil");
  ab.abort();
  assert.equal((await scheitert(lauf)).code, "abgebrochen");
  await bis(() => wb.groesse === groesse && leitung.offen === 0, "Eintrag weg, Abbruch bestätigt");
  assert.deepEqual(stoerungen, []);
});

await test("Zelle: kern.fase und kern.rundung wählen Kanten auch über eine Ebene ({ ebene, hoehe })", async () => {
  const k = new Falschkern();
  k.kanten = [
    { tag: 1, a: [0, 0, 0], b: [1, 0, 0], mitte: [0.5, 0, 0] },
    { tag: 2, a: [0, 0, 5], b: [1, 0, 5], mitte: [0.5, 0, 5] },
    { tag: 3, a: [0, 0, 0], b: [0, 0, 5], mitte: [0, 0, 2.5] },
  ];
  const { leitung } = starte(`
export default function (fw) {
  fw.erzeuger({ art: "fasen", version: 1, name: "Fasen", parameter: {}, async bauen(plan, kern) {
    const q = await kern.quader({});
    if (plan.keine) await kern.fase(q, { ebene: fw.bett, hoehe: 3 }, 1);
    const f = await kern.fase(q, { ebene: fw.bett, hoehe: 5 }, 1);
    const r = await kern.rundung(f, { ebene: fw.bett }, 0.5);
    return { teile: [{ rolle: "a", name: "A", handle: await kern.fase(r, [9], 0.2) }] };
  } });
}`);
  await leitung.bereit;
  await leitung.bauen("fasen", {}, { kern: k.kern });
  const kanten = k.rufe.filter((r) => r.art === "fase" || r.art === "rundung").map((r) => [r.art, r.daten.kanten]);
  assert.deepEqual(kanten, [["fase", [2]], ["rundung", [1]], ["fase", [9]]]);
  const f = await scheitert(leitung.bauen("fasen", { keine: true }, { kern: k.kern }));
  assert.match(f.message, /Keine Kanten in dieser Ebene/);
});

await test("Prüfung: kein Hänger am eigenen Cache-Bau; Cache-Anfragen zählen gegen gleichzeitig und Körper; große Werkzeuge ohne Cache", async () => {
  const k = new Falschkern();
  const wb = new Werkzeugbau(k.kern);
  const { leitung, stoerungen } = starte(`
export default function (fw) {
  fw.erzeuger({ art: "nochmal", version: 1, name: "Nochmal", parameter: {}, async bauen(plan, kern) {
    const z = await kern.cache.werkzeug({ art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 1, hoehe: 1 });
    if (plan.wie === "wiederholen") {
      let f;
      try { f = await kern.cache.teil("fuss", async () => z); } // geliehen: abgelehnt
      catch { f = await kern.cache.teil("fuss", async () => kern.einbacken(z, fw.verschiebung([1, 0, 0]))); }
      return { teile: [{ rolle: "a", name: "A", handle: f }] };
    }
    if (plan.wie === "roh") {
      await kern.anfrage("cacheTeil", { schluessel: "x" });
      await kern.anfrage("cacheTeil", { schluessel: "x" }); // derselbe Schlüssel, eigener offener Bau
    }
    if (plan.wie === "flut") {
      const alle = [];
      for (let i = 0; i < 20; i++) alle.push(kern.cache.werkzeug({ art: "zylinder", basis: [i, 0, 0], achse: [0, 0, 1], radius: 1, hoehe: 1 }));
      await Promise.all(alle);
    }
    if (plan.wie === "viele") for (let i = 0; i < 6; i++) await kern.cache.werkzeug({ art: "zylinder", basis: [i, 1, 0], achse: [0, 0, 1], radius: 1, hoehe: 1 });
    if (plan.wie === "gross") {
      const punkte = Array.from({ length: 2000 }, (_, i) => [Math.cos(i / 318.3), Math.sin(i / 318.3), 0]);
      const g = await kern.cache.werkzeug({ art: "prisma", ebene: fw.bett, punkte, richtung: [0, 0, 1], hoehe: 1 });
      return { teile: [{ rolle: "a", name: "A", handle: g }] };
    }
    if (plan.wie === "absage") throw fw.fehler("Zu schmal für diese Platte", plan.feld ? "breite" : undefined);
    if (plan.wie === "fehler") throw new Error("Programmfehler");
    return { teile: [{ rolle: "a", name: "A", handle: z }] };
  }, fragen: (p) => ({ hinweis: "Werte " + Object.keys(p).length }) });
  fw.erzeuger({ art: "ohne-fragen", version: 1, name: "Ohne", parameter: {}, bauen: async (plan, kern) => ({ teile: [{ rolle: "a", name: "A", handle: await kern.quader({}) }] }) });
}`, { grenzen: { gleichzeitig: 8, handles: 5 } });
  await leitung.bereit;
  const bau = (wie: string, mehr: Feld = {}) => leitung.bauen("nochmal", { wie, ...mehr }, { kern: k.kern, cache: wb.sitzung() });
  // geliehener Körper abgelehnt → der zweite Versuch mit demselben Schlüssel klappt sofort (vorher: Hänger bis zur Kappe)
  const t0 = Date.now();
  const r = await bau("wiederholen");
  assert.ok(Date.now() - t0 < 2000, "kein Hänger");
  assert.equal(r.teile[0].geliehen, true);
  // roh zweimal cacheTeil mit demselben Schlüssel: der zweite scheitert gleich
  assert.match((await scheitert(bau("roh"))).message, /baut das Plugin gerade selbst/);
  // Cache-Anfragen zählen gegen die Körper-Grenze (5, geliehene mit) …
  assert.match((await scheitert(bau("viele"))).message, /zu viele Körper gleichzeitig/);
  // … und gegen „gleichzeitig“ (8): mit einem langsamen Kern stehen 20 Cache-Werkzeuge zugleich an (eigene Leitung mit
  // hoher Körper-Grenze, damit nur „gleichzeitig“ greifen kann)
  const lahm = new Falschkern();
  lahm.verzug = 30;
  const breit = starte(`export default function (fw) { fw.erzeuger({ art: "flut", version: 1, name: "Flut", parameter: {}, async bauen(plan, kern) {
    const alle = [];
    for (let i = 0; i < 20; i++) alle.push(kern.cache.werkzeug({ art: "zylinder", basis: [i, 0, 0], achse: [0, 0, 1], radius: 1, hoehe: 1 }));
    await Promise.all(alle);
    return { teile: [{ rolle: "a", name: "A", handle: await kern.quader({}) }] };
  } }); }`, { grenzen: { gleichzeitig: 8, handles: 1000 } });
  await breit.leitung.bereit;
  assert.match((await scheitert(breit.leitung.bauen("flut", {}, { kern: lahm.kern, cache: new Werkzeugbau(lahm.kern).sitzung() }))).message, /zu viele Anfragen gleichzeitig/);
  // großes Werkzeug: ohne Cache gebaut, gehört dem Bau
  const g = await bau("gross");
  assert.equal(g.teile[0].geliehen, undefined);
  assert.ok(!wb.hat(g.teile[0].handle));
  // fw.fehler ist eine Absage: ohne Stelle in plugin.js; ein geworfener Fehler behält sie
  const absage = await scheitert(bau("absage"));
  assert.deepEqual([absage.message, (absage as { nutzer?: boolean }).nutzer, (absage as { stapel?: unknown }).stapel], ["Zu schmal für diese Platte", true, undefined]);
  const fehler = await scheitert(bau("fehler"));
  assert.match(fehler.message, /^Programmfehler \(plugin\.js:\d+\)$/);
  // der fragen-Ruf: nur der Dialog, ohne Plan
  assert.deepEqual(await leitung.fragen("nochmal", { a: 1, b: 2 }), { hinweis: "Werte 2" });
  assert.equal(await leitung.fragen("ohne-fragen", {}), null);
  assert.deepEqual(stoerungen, []);
});

await test("Prüfung: die Teile-Grenze ist eine Grenze des Vermittlers (mitgelieferte bekommen mehr)", async () => {
  const k = new Falschkern();
  const code = `export default function (fw) { fw.erzeuger({ art: "viel", version: 1, name: "Viel", parameter: {}, async bauen(plan, kern) {
    const q = await kern.quader({});
    return { teile: Array.from({ length: plan.n }, (_, i) => ({ rolle: "t" + i, name: "T", handle: q })) };
  } }); }`;
  const eng = starte(code, { grenzen: { teile: 3 } });
  await eng.leitung.bereit;
  assert.match((await scheitert(eng.leitung.bauen("viel", { n: 4 }, { kern: k.kern }))).message, /zu viele Teile/);
  assert.equal((await eng.leitung.bauen("viel", { n: 3 }, { kern: k.kern })).teile.length, 3);
  const weit = starte(code, { grenzen: { ...MITGELIEFERT_RAHMEN.grenzen } });
  await weit.leitung.bereit;
  assert.equal((await weit.leitung.bauen("viel", { n: 400 }, { kern: k.kern })).teile.length, 400);
});

await test("Leitung: beenden lässt laufende Rufe scheitern und gibt ihre Körper frei", async () => {
  const k = new Falschkern();
  const { leitung, stoerungen } = starte(LAUNEN);
  await leitung.bereit;
  const lauf = leitung.bauen("launen", { wie: "haengt" }, { kern: k.kern });
  await bis(() => k.lebend.size === 2, "das Plugin hat einen Körper");
  leitung.schliessen();
  leitung.schliessen();
  const f = await scheitert(lauf);
  assert.deepEqual([f.code, f.message], ["gestoert", "Das Plugin wurde beendet."]);
  assert.deepEqual([...k.lebend], [FREMD]);
  assert.equal(stoerungen.length, 0, "ein Ende ist keine Störung");
});

await test("Leitung: einer unehrlichen Zelle glaubt sie nichts", async () => {
  // Anmeldung: Unsinn, oder ein Fehler statt einer Anmeldung
  const a = roh();
  a.zelle.postMessage({ art: "bereit", erzeuger: "x" });
  assert.match((await scheitert(a.leitung.bereit)).message, /keine Liste von Erzeugern/);
  const b = roh();
  b.zelle.postMessage({ art: "fehler", text: "kaputt" });
  assert.equal((await scheitert(b.leitung.bereit)).message, "Das Plugin startet nicht: kaputt");

  const k = new Falschkern();
  const c = roh();
  c.zelle.postMessage({ art: "bereit", erzeuger: [] });
  c.zelle.postMessage({ art: "bereit", erzeuger: [{ art: "spaeter" }] }); // zählt nicht mehr
  assert.deepEqual(await c.leitung.bereit, []);
  // Kern-Anfragen ohne Bau, zu einem fremden Ruf, in falscher Form
  const plan = c.leitung.plan("x", {});
  await bis(() => c.post.length === 1, "der Ruf ist da");
  assert.deepEqual(c.post[0], { art: "ruf", id: 1, m: "plan", p: { art: "x", p: {} } });
  c.zelle.postMessage({ art: "ruf", id: 50, m: "kern", zu: 1, p: { art: "primitiv", daten: { def: {} } } }); // plan hat keinen Kern
  c.zelle.postMessage({ art: "ruf", id: 51, m: "kern", zu: 99, p: { art: "primitiv", daten: { def: {} } } });
  c.zelle.postMessage({ art: "ruf", id: "x", m: "kern", zu: 1, p: {} });
  await bis(() => c.post.length === 3, "zwei Absagen");
  for (const [i, id] of [[1, 50], [2, 51]]) assert.deepEqual(c.post[i], { art: "fehler", id, text: "Der Kern steht einem Plugin nur während eines Baus offen.", code: "abgebrochen" });
  // Antworten zu Rufen, die es nicht gibt, und Nachrichten ohne Sinn schaden nicht
  for (const unsinn of [{ art: "antwort", id: 77, r: 1 }, { art: "antwort" }, { art: "melde", zu: 77 }, { art: "quatsch" }, 5, null, "x", []]) c.zelle.postMessage(unsinn);
  c.zelle.postMessage({ art: "antwort", id: 1, r: { plan: 7, info: [{ wert: "x".repeat(900) }] } });
  const p = await plan;
  assert.deepEqual([p.plan, p.info[0].wert.length], [7, 500]);

  // Bau: Meldungen werden gestutzt, falsche Kern-Rufe abgewiesen, der Fehlercode „abgebrochen“ nicht geglaubt
  const meldungen: [number, string | undefined][] = [];
  const bau = c.leitung.bauen("x", {}, { kern: k.kern, fortschritt: (x, t) => meldungen.push([x, t]) });
  await bis(() => c.post.length === 4, "der Bau-Ruf ist da");
  assert.deepEqual(c.post[3], { art: "ruf", id: 2, m: "bauen", p: { art: "x", plan: {}, stufe: "voll" } });
  for (const m of [{ anteil: 7, text: "y".repeat(300) }, { anteil: -1 }, { anteil: Number.NaN }, { anteil: "0.5" }, { anteil: 0.5, was: "anderes" }]) c.zelle.postMessage({ art: "melde", zu: 2, was: "fortschritt", ...m });
  c.zelle.postMessage({ art: "ruf", id: 60, m: "geheim", zu: 2, p: {} });
  c.zelle.postMessage({ art: "ruf", id: 61, m: "kern", zu: 2, p: { art: "aufraeumen", daten: { lebend: [] } } });
  c.zelle.postMessage({ art: "ruf", id: 62, m: "kern", zu: 2, p: { art: "primitiv", daten: { def: {} } } });
  await bis(() => c.post.length === 7, "drei Antworten");
  assert.equal(c.post[4].code, "abgebrochen");
  assert.deepEqual([c.post[5].art, c.post[5].id, c.post[5].code], ["fehler", 61, "nicht_unterstuetzt"]);
  assert.deepEqual(c.post[6], { art: "antwort", id: 62, r: { koerper: 100, historie: [] } });
  assert.deepEqual(meldungen, [[1, "y".repeat(200)], [0, undefined]]);
  c.zelle.postMessage({ art: "fehler", id: 2, text: "z".repeat(900), code: "abgebrochen", feld: 5 });
  const f = await scheitert(bau);
  assert.deepEqual([f.message.length, f.code, f.feld], [500, undefined, undefined]);
  assert.deepEqual([...k.lebend], [FREMD]);
  assert.deepEqual([c.stoerungen.length, c.leitung.geschlossen], [0, false]);
});

// Aus einer Prüfung: Über den Port bleiben geteilte Zweige geteilt – vierzigmal { a: x, b: x } ineinander ist eine
// kleine Nachricht, hätte als JSON aber 2^40 Knoten. Wer so etwas vor der Größenprüfung ausschreibt (JSON.stringify,
// String() einer Liste), hält den Kern an. Die Leitung misst deshalb erst begrenzt (datenLaenge) und schreibt dann aus.
await test("Prüfung: Daten aus der Zelle werden in Grenzen gemessen, bevor irgendetwas sie ausschreibt", async () => {
  const baum = (tiefe: number): unknown => {
    let x: unknown = "x";
    for (let i = 0; i < tiefe; i++) x = { a: x, b: x };
    return x;
  };
  const liste = (tiefe: number): unknown => {
    let x: unknown = "x";
    for (let i = 0; i < tiefe; i++) x = [x, x];
    return x;
  };
  // datenLaenge: untere Schranke der JSON-Länge …
  const probe = { a: "xy", b: [1, true, null], c: undefined };
  assert.equal(datenLaenge(probe, 100), 27);
  assert.ok(datenLaenge(probe, 100) <= JSON.stringify(probe).length);
  assert.equal(datenLaenge({ a: undefined }, 10), 2, "undefined in einem Objekt lässt JSON weg");
  assert.equal(datenLaenge([undefined], 10), 6, "in einer Liste steht null");
  assert.equal(datenLaenge("x".repeat(10), 12), 12);
  assert.equal(datenLaenge("x".repeat(10), 11), Infinity);
  for (const w of [baum(40), liste(40), baum(33), new Array(1e9), new Map(), new Date(0), new Uint8Array(4), 5n, { a: { b: new Set() } }]) assert.equal(datenLaenge(w, 1 << 20), Infinity);
  assert.ok(Number.isFinite(datenLaenge(baum(12), 1 << 20)), "flach genug und klein: zählbar");
  const kreis: Feld = {};
  kreis.selbst = kreis;
  assert.equal(datenLaenge(kreis, 1 << 20), Infinity);
  // … mit höchstens so vielen Schritten wie die Grenze: ein Stellvertreter zählt jeden Zugriff
  let zugriffe = 0;
  const zaehlend = (ziel: object) => new Proxy(ziel, { get: (t, k, r) => (zugriffe++, Reflect.get(t, k, r)), ownKeys: (t) => (zugriffe++, Reflect.ownKeys(t)) });
  let x: unknown = "x";
  for (let i = 0; i < 30; i++) x = zaehlend({ a: x, b: x });
  assert.equal(datenLaenge(x, 1000), Infinity);
  assert.ok(zugriffe > 0 && zugriffe < 5000, `${zugriffe} Zugriffe für die Grenze 1000 (2^30 Knoten im Baum)`);
  // Felder mit undefined zählen als JSON nichts, kosten aber Arbeit: 2000 solche Felder, als geteilter Zweig 2000-mal
  // eingehängt, wären 4 Millionen Schritte bei einer „Länge“ von gut 6000 Zeichen – das Arbeitsbudget bricht vorher ab
  zugriffe = 0;
  const leer = zaehlend(Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`k${i}`, undefined])));
  assert.equal(datenLaenge(Array.from({ length: 2000 }, () => leer), 64 * 1024), Infinity);
  assert.ok(zugriffe < 3 * 64 * 1024, `${zugriffe} Zugriffe für die Grenze 64 KiB`);
  assert.equal(datenLaenge({ a: undefined, b: 1 }, 100), 2 + 4 + 1, "wenige undefined-Felder stören nicht");

  // Über die Leitung: nichts davon erreicht JSON.stringify (der Zähler ersetzt es für die Dauer der Probe)
  const c = roh();
  c.zelle.postMessage({ art: "bereit", erzeuger: [] });
  await c.leitung.bereit;
  const echt = JSON.stringify;
  let ausgeschrieben = 0;
  JSON.stringify = (() => (ausgeschrieben++, "{}")) as typeof JSON.stringify;
  try {
    const a = roh();
    a.zelle.postMessage({ art: "bereit", erzeuger: [{ art: "klotz", version: 1, name: "Klotz", parameter: { x: baum(40) }, hat: { plan: true, kurz: false, migrieren: false } }] });
    assert.match((await scheitert(a.leitung.bereit)).message, /nicht lesbar oder zu groß/);
    const faelle: [() => Promise<unknown>, unknown, RegExp][] = [
      [() => c.leitung.fragen("x", {}), baum(40), /fragen\(p\) liefert zu viel/],
      [() => c.leitung.fragen("x", {}), new Array(1e7), /fragen\(p\) liefert zu viel/],
      [() => c.leitung.plan("x", {}), { plan: 1, fragen: baum(40) }, /fragen\(p\) liefert zu viel/],
      [() => c.leitung.normalisieren("x", {}), baum(40), /normalisieren\(p\) liefert zu viel/],
      [() => c.leitung.normalisieren("x", {}), { a: "y".repeat(NORMAL_MAX) }, /normalisieren\(p\) liefert zu viel/],
    ];
    for (const [ruf, antwort, grund] of faelle) {
      const vorher = c.post.length;
      const r = ruf();
      await bis(() => c.post.length === vorher + 1, "der Ruf ist da");
      c.zelle.postMessage({ art: "antwort", id: c.post[vorher].id, r: antwort });
      assert.match((await scheitert(r)).message, grund);
    }
    assert.equal(ausgeschrieben, 0, "kein JSON.stringify auf Daten, die ausgeschrieben riesig wären");
    assert.deepEqual([c.stoerungen.length, c.leitung.geschlossen], [0, false], "ein Fehler des Rufs, keine Störung");
  } finally {
    JSON.stringify = echt;
  }

  // Text einer Fehlermeldung: nur einfache Werte werden zu Text – eine Liste schriebe String() ganz aus
  const d = roh();
  d.zelle.postMessage({ art: "fehler", text: ["a", "b"] });
  assert.equal((await scheitert(d.leitung.bereit)).message, "Das Plugin startet nicht: (kein Text)");
  const e = roh();
  e.zelle.postMessage({ art: "bereit", erzeuger: [] });
  await e.leitung.bereit;
  for (const [text, soll] of [[["a", "b"], "(kein Text)"], [liste(40), "(kein Text)"], [new Array(1e9), "(kein Text)"], [5, "5"], [true, "true"], [null, "null"], [undefined, "undefined"], [5n, "(kein Text)"], [{ a: 1 }, "(kein Text)"], ["klar", "klar"]] as [unknown, string][]) {
    const vorher = e.post.length;
    const r = e.leitung.plan("x", {});
    await bis(() => e.post.length === vorher + 1, "der Ruf ist da");
    e.zelle.postMessage({ art: "fehler", id: e.post[vorher].id, text });
    assert.equal((await scheitert(r)).message, soll);
  }

  // normalisieren darf alle Werte zurückgeben – auch den größten gültigen Satz: 100 Texte mit je 1000 Zeichen unter
  // Schlüsseln voller Länge (64 Zeichen), mehr als fragen(p) je dürfte
  const g = starte(`export default function (fw) {
    const parameter = {};
    for (let i = 0; i < 100; i++) parameter["t" + String(i).padStart(3, "0") + "x".repeat(60)] = fw.text("", { max: 1000 });
    fw.erzeuger({ art: "gross", version: 1, name: "Groß", parameter, normalisieren: (p) => p, bauen() {} });
  }`);
  await g.leitung.bereit;
  const werte = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`t${String(i).padStart(3, "0")}${"x".repeat(60)}`, String(i % 10).repeat(1000)]));
  assert.ok(JSON.stringify(werte).length > 64 * 1024 && JSON.stringify(werte).length < NORMAL_MAX);
  assert.deepEqual(await g.leitung.normalisieren("gross", werte), werte);
});

await test("Leitung: wer den Port flutet, wird abgehängt", async () => {
  const a = roh();
  a.zelle.postMessage({ art: "bereit", erzeuger: [] });
  await a.leitung.bereit;
  for (let i = 0; i < 1001; i++) a.zelle.postMessage(i);
  await bis(() => a.stoerungen.length === 1, "Störung");
  assert.deepEqual(a.stoerungen, [["flut", "Das Plugin sendet zu viele ungültige Nachrichten."]]);

  const k = new Falschkern();
  const b = roh();
  b.zelle.postMessage({ art: "bereit", erzeuger: [] });
  await b.leitung.bereit;
  const bau = b.leitung.bauen("x", {}, { kern: k.kern });
  await bis(() => b.post.length === 1, "der Ruf ist da");
  b.zelle.postMessage({ art: "ruf", id: 1, m: "kern", zu: 1, p: { art: "primitiv", daten: { def: {} } } });
  for (let i = 0; i < 5001; i++) b.zelle.postMessage({ art: "melde", zu: 1, was: "fortschritt", anteil: 0.5 });
  const f = await scheitert(bau);
  assert.deepEqual([f.code, f.message], ["gestoert", "Das Plugin sendet zu viele Meldungen."]);
  assert.deepEqual(b.stoerungen, [["flut", "Das Plugin sendet zu viele Meldungen."]]);
  await bis(() => k.lebend.size === 1, "der Körper des Baus ist frei");
});

for (const l of offen) l.schliessen();
console.log(`zelle-test: ${n}/${n} grün`);
