// Worker-Vertragssuite: der Kern hinter PortKern auf demselben Weg wie im Renderer.
//   node scripts/vertrag-worker-test.ts               → src/kern2/wasm/wasm.worker.ts in einem Worker (Web/Windows)
//   node scripts/vertrag-worker-test.ts --kern=nativ  → electron/kernhost.mjs mit fwkern in einem Worker (Desktop)
// Geprüft wird, was erst über den Port auftritt: Abbruch, späte Antworten (auch auf freigegebene Handles),
// nicht_gefunden, Handle-Lecks über viele verdrängte Vorschauen, Ausfall des Workers – nativ zusätzlich, dass ein
// freigegebenes Handle nach einem Absturz nicht aus dem Journal zurückkehrt. Danach läuft die ganze Vertrags-Suite
// (vertrag-test.ts --ueber=port) gegen denselben Weg. K6 (Speicher-Neustart mit Handle-Erhalt) prüft scripts/k6-test.ts
// mit denselben Bausteinen (portKernStarten mit `neustart`, wasmEndpunkt, Halter).
// Umgebung: FW_ADDON_PATH (Addon, Standard native/build/Release), FW_KERNHOST (Host, Standard electron/kernhost.mjs).
//
// Der Renderer-Weg wird nachgebaut, nicht nachgeahmt: im Worker laufen die echten Dateien. Für den WASM-Worker
// ersetzt ein Lade-Haken nur den Vite-Import „…/wasm?url“ durch den Dateipfad, `self` ist der MessagePort.
// kernhost.mjs bekommt `process.parentPort` und Electron-artige Ports (Ereignis {data}) wie im utilityProcess.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MessageChannel, type MessagePort, Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { type KernEndpunkt, type NeustartOptionen, PortKern } from "../src/kern2/client.ts";
import type { Abbruch, Anfrage, Antwort, Handle, Vec3 } from "../src/kern2/protokoll.ts";
import { KernFehler } from "../src/kern2/protokoll.ts";

type KernArt = "wasm" | "nativ";
type Rolle = { art: "wasm" } | { art: "nativ"; addon: string; ordner: string; host: string };

const HIER = fileURLToPath(import.meta.url);
const ADDON = process.env.FW_ADDON_PATH ?? fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
const KERNHOST = process.env.FW_KERNHOST ?? fileURLToPath(new URL("../electron/kernhost.mjs", import.meta.url));
// Der Kern-Host lädt das Addon direkt: nur eins, das aus den Quellen dieses Baums gebaut ist (native/kern2/kennung.mjs)
if (isMainThread && process.argv.includes("--kern=nativ")) {
  const passt = (await import(new URL("../../native/kern2/kennung.mjs", import.meta.url).href)).pruefen(ADDON) as { ok: boolean; text?: string };
  if (!passt.ok) throw new Error(passt.text);
}

// ── Im Worker ────────────────────────────────────────────────────────────────────────────────────────────────
if (!isMainThread && workerData?.formwerkVertrag) await imWorker(workerData.formwerkVertrag as Rolle, workerData.port as MessagePort | undefined);

async function imWorker(rolle: Rolle, port: MessagePort | undefined) {
  if (rolle.art === "wasm") {
    const wasm = fileURLToPath(import.meta.resolve("replicad-opencascadejs/wasm"));
    registerHooks({
      resolve: (spez, kontext, weiter) =>
        spez === "replicad-opencascadejs/wasm?url"
          ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(wasm))}`, shortCircuit: true }
          : weiter(spez, kontext),
    });
    // Ein Node-MessagePort kann, was wasm.worker.ts von `self` braucht: postMessage und onmessage({data})
    (globalThis as { self?: unknown }).self = port;
    await import("../src/kern2/wasm/wasm.worker.ts");
    return;
  }
  // utilityProcess nachbauen: Ports liefern {data} (MessagePortMain), process.parentPort reicht Ports durch
  const electronPort = (p: MessagePort) => ({
    on(ereignis: string, f: (e: unknown) => void) {
      if (ereignis === "message") p.on("message", (data) => f({ data, ports: [] }));
      else p.on(ereignis, f);
    },
    postMessage: (m: unknown) => p.postMessage(m),
    start: () => p.start(),
    close: () => p.close(),
  });
  const eltern = parentPort!;
  Object.assign(process, {
    parentPort: {
      on(ereignis: string, f: (e: { data: unknown; ports: unknown[] }) => void) {
        if (ereignis === "message") eltern.on("message", (m: { port?: MessagePort }) => f({ data: m, ports: m?.port ? [electronPort(m.port)] : [] }));
      },
      postMessage: (m: unknown) => eltern.postMessage(m),
    },
  });
  process.argv = [process.execPath, rolle.host, rolle.addon, rolle.ordner];
  await import(pathToFileURL(rolle.host).href);
}

// ── Starten aus dem Hauptfaden ──────────────────────────────────────────────────────────────────────────────
export interface PortKernLauf {
  kern: PortKern;
  worker: Worker;
  port: MessagePort; // Renderer-Seite des Kanals (PortKern hängt daran oder an einem Halter davor)
  /** Nur nativ: was der Kern-Host beim Start meldet (kernhost.mjs – wiederhergestellte und verlorene Handles). */
  bereit?: { wiederhergestellt?: number; verloren?: number[]; journalVerloren?: boolean };
  beenden(): Promise<void>;
}

// Ein WASM-Worker wie im Renderer (wasm.worker.ts), Renderer-Seite des Kanals als Endpunkt. `terminate` beendet den
// Worker mit: so koppelt PortKern beim K6-Neustart den alten Worker ab (scripts/k6-test.ts, NeustartOptionen.erzeugen).
export function wasmEndpunkt(): KernEndpunkt & MessagePort {
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(HIER, { workerData: { formwerkVertrag: { art: "wasm" } satisfies Rolle, port: port2 }, transferList: [port2] });
  worker.unref();
  return Object.assign(port1, { terminate: () => void worker.terminate() }) as unknown as KernEndpunkt & MessagePort;
}

// Fertig wie im Renderer: PortKern direkt am Port. `ordner` (nur nativ) ist der Sitzungsordner des Hosts –
// ein zweiter Start mit demselben Ordner stellt das Journal wieder her wie nach einem Absturz. `neustart` (nur WASM):
// K6 wie in kern2/start.ts – dann beendet auch das Abkoppeln des Ports den Worker.
export async function portKernStarten(art: KernArt, o: { ordner?: string; endpunkt?: (p: MessagePort) => KernEndpunkt; neustart?: NeustartOptionen } = {}): Promise<PortKernLauf> {
  const { port1, port2 } = new MessageChannel();
  let worker: Worker;
  let eigenerBasis: string | undefined; // Basisordner des Laufs: darin die Sitzung, daneben kern-repros
  let bereit: PortKernLauf["bereit"];
  if (art === "wasm") {
    worker = new Worker(HIER, { workerData: { formwerkVertrag: { art } satisfies Rolle, port: port2 }, transferList: [port2] });
    if (o.neustart) Object.assign(port1, { terminate: () => void worker.terminate() });
  } else {
    const ordner = o.ordner ?? join(eigenerBasis = mkdtempSync(join(tmpdir(), "fw-vertrag-")), "sitzung");
    worker = new Worker(HIER, { workerData: { formwerkVertrag: { art, addon: ADDON, ordner, host: KERNHOST } satisfies Rolle } });
    bereit = await new Promise<PortKernLauf["bereit"]>((ok, nein) => {
      worker.once("error", nein);
      worker.on("message", (m: { bereit?: boolean }) => { if (m?.bereit) ok(m as PortKernLauf["bereit"]); });
    });
    worker.postMessage({ port: port2 }, [port2]);
  }
  worker.unref(); // ein offener Kern hält den Testprozess nicht am Leben
  const kern = new PortKern(o.endpunkt ? o.endpunkt(port1) : (port1 as unknown as KernEndpunkt), { neustart: o.neustart });
  await kern.anfrage("status", {}); // erst zurückkehren, wenn der Kern rechnet (WASM lädt ~1 s)
  return {
    kern, worker, port: port1, ...(bereit && { bereit }),
    async beenden() {
      kern.ausgefallen();
      await worker.terminate();
      if (eigenerBasis) rmSync(eigenerBasis, { recursive: true, force: true });
    },
  };
}

// Hält Antworten des Kerns zurück, bis der Test sie freigibt – so lassen sich „späte“ Antworten erzwingen:
// der Kern ist fertig, aber der Client hat die Antwort noch nicht gesehen. (Auch für scripts/k6-test.ts.)
export class Halter implements KernEndpunkt {
  onmessage: ((ev: MessageEvent<Antwort>) => void) | null = null;
  halten = false;
  puffer: Antwort[] = [];
  letzteId = 0;
  spaet = 0; // fertige Ergebnisse, deren Anfrage schon abgebrochen war, als sie ankamen
  private abgebrochen = new Set<number>();
  private port: MessagePort;
  constructor(port: MessagePort) {
    this.port = port;
    port.on("message", (a: Antwort) => {
      if (this.halten) this.puffer.push(a);
      else this.zustellen(a);
    });
  }
  private zustellen(a: Antwort) {
    if ("ok" in a && a.ok && this.abgebrochen.has(a.id)) this.spaet++;
    this.onmessage?.({ data: a } as MessageEvent<Antwort>);
  }
  postMessage(n: Anfrage | Abbruch) {
    if ("abbrechen" in n) this.abgebrochen.add(n.id);
    else this.letzteId = n.id;
    this.port.postMessage(n);
  }
  freilassen() {
    this.halten = false;
    for (const a of this.puffer.splice(0)) this.zustellen(a);
  }
  // Nur bis zur ersten fertigen Antwort zustellen (Zwischenstände davor mit), der Rest bleibt gehalten
  einen() {
    while (this.puffer.length) {
      const a = this.puffer.shift()!;
      this.zustellen(a);
      if ("ok" in a) return;
    }
  }
  // PortKern erkennt den Ausfall am close-Ereignis des Ports
  addEventListener(typ: string, f: () => void) { this.port.addEventListener(typ, f); }
  close() { this.port.close(); }
  // K6 koppelt den alten Worker ab: mit `neustart` hängt portKernStarten das Beenden an den Port
  terminate() { (this.port as unknown as { terminate?: () => void }).terminate?.(); }
}

// ── Suite ─────────────────────────────────────────────────────────────────────────────────────────────────────
if (isMainThread && process.argv[1] === HIER) await suite();

async function suite() {
  const kernArt: KernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
  let bestanden = 0;
  const test = async (name: string, f: () => Promise<void>) => {
    const t0 = performance.now();
    try {
      await f();
    } catch (e) {
      console.error(`✗ ${name}`);
      throw e;
    }
    bestanden++;
    console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
  };
  const wirft = async (p: Promise<unknown>, code: KernFehler["code"]) => {
    try {
      await p;
    } catch (e) {
      assert.ok(e instanceof KernFehler, `kein KernFehler: ${String(e)}`);
      assert.equal(e.code, code, `falscher Fehlercode: ${e.code} – ${e.message}`);
      return;
    }
    assert.fail(`erwartet: Fehler ${code}`);
  };
  const bis = async (bedingung: () => boolean, ms = 20000) => {
    const ende = performance.now() + ms;
    while (!bedingung()) {
      if (performance.now() > ende) throw new Error("Zeitüberschreitung beim Warten auf den Kern");
      await new Promise((r) => setTimeout(r, 2));
    }
  };
  const quaderDef = (n = 1) => ({ def: { art: "quader" as const, ecke: [0, 0, 0] as Vec3, groesse: [n, 1, 1] as Vec3 } });
  const achse = { punkt: [0, 0, 0] as Vec3, richtung: [0, 0, 1] as Vec3 };

  console.log(`Kern: ${kernArt} über PortKern${kernArt === "nativ" ? ` (Host ${KERNHOST}, Addon ${ADDON})` : ""}`);
  const halter: { h?: Halter } = {};
  const lauf = await portKernStarten(kernArt, { endpunkt: (p) => (halter.h = new Halter(p)) });
  const k = lauf.kern, h = halter.h!;
  const handles = async () => (await k.anfrage("status", {})).handles;
  const volumen = async (x: Handle) => (await k.anfrage("info", { handle: x })).volumen;

  await test("Abbruch vor dem Senden und während der Rechnung → abgebrochen, kein Handle bleibt", async () => {
    const vorher = await handles();
    const vorab = new AbortController();
    vorab.abort();
    await wirft(k.anfrage("primitiv", quaderDef(), { signal: vorab.signal }), "abgebrochen");
    // Schwere Rechnung (ein Boolean mit 60 Werkzeugen), abgebrochen, sobald sie läuft
    const ziel = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [80, 80, 10] } })).koerper;
    const werkzeuge: Handle[] = [];
    for (let i = 0; i < 60; i++)
      werkzeuge.push((await k.anfrage("primitiv", { def: { art: "zylinder", basis: [5 + (i % 8) * 9, 5 + Math.floor(i / 8) * 9, -1], achse: [0, 0, 1], radius: 2, hoehe: 12 } })).koerper);
    // Abbruch beim ersten Zwischenstand (nativ meldet laufend) oder nach 20 ms (WASM rechnet ohne Zwischenstände)
    const mitten = new AbortController();
    const p = k.anfrage("boolean", { art: "abziehen", ziel, werkzeuge }, { signal: mitten.signal, onFortschritt: (x) => { if (x > 0 && x < 1) mitten.abort(); } });
    setTimeout(() => mitten.abort(), 20);
    await wirft(p, "abgebrochen");
    assert.equal(await handles(), vorher + 61, "abgebrochenes Ergebnis wurde nicht verworfen");
    await k.anfrage("freigeben", { handles: [ziel, ...werkzeuge] });
    assert.equal(await handles(), vorher);
    assert.equal(k.offen, 0, "PortKern hält erledigte Anfragen fest");
  });

  await test("Späte Antwort: Abbruch erst nach getaner Rechnung → Ergebnis verworfen, Handle im Kern freigegeben", async () => {
    const vorher = await handles();
    for (const art of ["primitiv", "drehen"] as const) {
      const profil = art === "drehen" ? (await k.anfrage("kurve", { def: { art: "kreis", mitte: [20, 0, 0], normale: [0, 1, 0], radius: 3 } })).kurve : 0;
      const basis = await handles();
      const ac = new AbortController();
      h.halten = true;
      const p = art === "primitiv" ? k.anfrage("primitiv", quaderDef(), { signal: ac.signal }) : k.anfrage("drehen", { profil, achse }, { signal: ac.signal });
      const id = h.letzteId;
      await bis(() => h.puffer.some((a) => a.id === id && "ok" in a)); // der Kern ist fertig, die Antwort unterwegs
      const spaet = h.puffer.find((a): a is Extract<Antwort, { ok: true }> => a.id === id && "ok" in a && a.ok)!;
      const verlorenesHandle = (spaet.ergebnis as { koerper: Handle }).koerper;
      ac.abort(); // PortKern meldet den Abbruch an den Kern, der verwirft das fertige Ergebnis
      h.freilassen();
      await wirft(p, "abgebrochen");
      assert.equal(await handles(), basis, `${art}: spät abgebrochenes Ergebnis lebt weiter`);
      await wirft(k.anfrage("info", { handle: verlorenesHandle }), "nicht_gefunden");
      // Wer das Handle trotzdem freigeben will (Verdrängen und Esc überholen sich), bekommt ok statt Fehler
      assert.deepEqual(await k.anfrage("freigeben", { handles: [verlorenesHandle] }), { freigegeben: 0, verbleibend: basis });
      if (profil) await k.anfrage("freigeben", { handles: [profil] });
    }
    assert.equal(await handles(), vorher);
  });

  await test("freigeben überholt nichts: vorher gesendete Anfragen rechnen noch, spätere sehen nicht_gefunden", async () => {
    const vorher = await handles();
    const a = (await k.anfrage("primitiv", quaderDef(2))).koerper;
    const b = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [1, 0, 0], groesse: [2, 1, 1] } })).koerper;
    // Ohne zu warten: Boolean auf a, dann a freigeben, dann noch eine Anfrage auf a
    // (Fehler-Erwartungen sofort anhängen – sonst gilt die frühe Ablehnung als unbehandelt)
    const vereint = k.anfrage("boolean", { art: "vereinen", ziel: a, werkzeuge: [b] });
    const frei = k.anfrage("freigeben", { handles: [a] });
    const danach = wirft(k.anfrage("info", { handle: a }), "nicht_gefunden");
    const v = await vereint;
    assert.ok(Math.abs((await volumen(v.koerper)) - 3) < 1e-6, "vor dem Freigeben gesendete Anfrage hat falsch gerechnet");
    assert.deepEqual(await frei, { freigegeben: 1, verbleibend: vorher + 2 });
    await danach;
    // Umgekehrt: erst freigeben, dann rechnen → nicht_gefunden, kein neues Handle
    const frei2 = k.anfrage("freigeben", { handles: [b] });
    const zuSpaet = wirft(k.anfrage("boolean", { art: "vereinen", ziel: v.koerper, werkzeuge: [b] }), "nicht_gefunden");
    await frei2;
    await zuSpaet;
    assert.equal(await handles(), vorher + 1);
    await k.anfrage("freigeben", { handles: [v.koerper] });
  });

  await test("nicht_gefunden und Eingabefehler kommen als KernFehler mit Code über den Port", async () => {
    const vorher = await handles();
    await wirft(k.anfrage("info", { handle: 987654321 }), "nicht_gefunden");
    await wirft(k.anfrage("drehen", { profil: 987654321, achse }), "nicht_gefunden");
    const q = (await k.anfrage("primitiv", quaderDef())).koerper;
    await wirft(k.anfrage("rundung", { koerper: q, kanten: [987654321], radius: 0.1 }), "nicht_gefunden");
    await wirft(k.anfrage("drehen", { profil: q, achse }), "ungueltige_eingabe");
    await wirft(k.anfrage("freigeben", { handles: [q, -1] }), "ungueltige_eingabe");
    // Nicht übertragbare Daten scheitern schon im Client, sauber als ungueltige_eingabe
    await wirft(k.anfrage("status", { f: () => 1 } as never), "ungueltige_eingabe");
    assert.ok(Math.abs((await volumen(q)) - 1) < 1e-9, "q wurde von einer fehlerhaften Freigabe gelöscht");
    await k.anfrage("freigeben", { handles: [q] });
    assert.equal(await handles(), vorher);
    assert.equal(k.offen, 0);
  });

  await test("Handle-Lecks: 60 verdrängte Vorschauen („neueste gewinnt“, teils späte Antworten) → Zahl wie vorher", async () => {
    const vorher = await handles();
    const profil = (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[5, 0, 0], [10, 0, 0], [10, 0, 10], [5, 0, 10]] } })).kurve;
    let laufend: AbortController | undefined;
    let belegt: Handle | undefined;
    const spaetVorher = h.spaet;
    const ergebnisse: Promise<void>[] = [];
    // Drei Takte im Wechsel: (0) gleich die nächste Vorschau – Abbruch, bevor der Kern rechnet; (1) Kern rechnet fertig,
    // die Antwort hängt noch, dann verdrängt → späte Antwort; (2) Antwort kommt an und wird vom Befehl freigegeben
    for (let i = 0; i < 60; i++) {
      laufend?.abort(); // neueste gewinnt
      const ac = (laufend = new AbortController());
      const takt = i % 3;
      h.halten = takt === 1;
      const p = k.anfrage("drehen", { profil, achse, winkel: 10 + i * 5, start: i }, { signal: ac.signal });
      const id = h.letzteId;
      const fertig = p.then(
        async (r) => {
          // Übernommen wird nur die neueste Vorschau; ältere, die durchgekommen sind, gibt der Befehl frei
          if (i === 59) belegt = r.koerper;
          else await k.anfrage("freigeben", { handles: [r.koerper] });
        },
        (e) => assert.equal((e as KernFehler).code, "abgebrochen"),
      );
      ergebnisse.push(fertig);
      if (takt === 1) await bis(() => h.puffer.some((a) => a.id === id && "ok" in a));
      else h.freilassen();
      if (takt === 2) await fertig;
    }
    h.freilassen();
    await Promise.all(ergebnisse);
    console.log(`    ${h.spaet - spaetVorher} späte Antworten verworfen`);
    assert.ok(h.spaet > spaetVorher, "keine späte Antwort erzeugt – der Test prüft dann nichts");
    assert.ok(belegt !== undefined, "die neueste Vorschau kam nicht an");
    assert.ok(Math.abs((await volumen(belegt)) - (750 * Math.PI * (10 + 59 * 5)) / 360) < 1e-6, "neueste Vorschau hat falsches Volumen");
    await k.anfrage("freigeben", { handles: [belegt, profil] });
    assert.equal(await handles(), vorher, "verdrängte Vorschauen haben Handles hinterlassen");
    assert.equal(k.offen, 0);
  });

  await test("Fortschritt: der letzte gemeldete Wert ist 1, abgebrochene Anfragen melden nichts mehr", async () => {
    const werte: number[] = [];
    const q = (await k.anfrage("primitiv", quaderDef(), { onFortschritt: (x) => werte.push(x) })).koerper;
    assert.equal(werte.at(-1), 1);
    assert.ok(werte.every((x) => x >= 0 && x <= 1));
    const ac = new AbortController();
    const nachAbbruch: number[] = [];
    const p = k.anfrage("primitiv", quaderDef(), { signal: ac.signal, onFortschritt: (x) => nachAbbruch.push(x) });
    ac.abort();
    await wirft(p, "abgebrochen");
    assert.deepEqual(nachAbbruch, []);
    await k.anfrage("freigeben", { handles: [q] });
  });

  // Die Oberfläche zeigt damit, wie lange eine Rechnung schon läuft (ein Hänger ist von einer
  // langen Rechnung nicht zu unterscheiden) – derselbe PortKern vor jedem Kern
  await test("laufendSeit: Beginn der ältesten offenen Anfrage, null ohne offene – für jeden Kern hinter PortKern", async () => {
    assert.equal(k.laufendSeit, null);
    h.halten = true;
    const t0 = performance.now();
    const a = k.anfrage("primitiv", quaderDef());
    const seitA = k.laufendSeit;
    assert.ok(seitA !== null && seitA >= t0 && seitA <= performance.now(), `laufendSeit ${seitA}`);
    await new Promise((r) => setTimeout(r, 5));
    const tb = performance.now();
    const b = k.anfrage("status", {});
    const idB = h.letzteId;
    assert.equal(k.laufendSeit, seitA, "eine spätere Anfrage verschiebt den Beginn");
    await bis(() => h.puffer.some((x) => x.id === idB && "ok" in x)); // beide fertig, die Antworten hängen noch
    h.einen(); // erst die Antwort auf a
    const seitB = k.laufendSeit;
    assert.ok(seitB !== null && seitB >= tb && seitB > seitA, `nach der ersten Antwort: ${seitB}`);
    h.freilassen();
    assert.equal(k.laufendSeit, null);
    await k.anfrage("freigeben", { handles: [(await a).koerper] });
    await b;
    assert.equal(k.laufendSeit, null);
  });

  if (kernArt === "nativ")
    await test("Absturz-Journal: gesichert + freigegeben kehrt nach einem Neustart nicht zurück, nur gesichert schon", async () => {
      const basis = mkdtempSync(join(tmpdir(), "fw-journal-")); // Sitzung darin, kern-repros daneben – nicht im Temp-Ordner
      const ordner = join(basis, "sitzung");
      try {
        const erst = await portKernStarten("nativ", { ordner });
        const bleibt = (await erst.kern.anfrage("primitiv", quaderDef(2))).koerper;
        const weg = (await erst.kern.anfrage("primitiv", quaderDef(3))).koerper;
        assert.deepEqual(await erst.kern.anfrage("sichern", { handles: [bleibt, weg] }), { gesichert: 2 });
        assert.deepEqual(await erst.kern.anfrage("freigeben", { handles: [weg] }), { freigegeben: 1, verbleibend: 1 });
        await erst.worker.terminate(); // wie kill -9: kein Aufräumen, nur das Journal zählt
        erst.kern.ausgefallen();
        const zweit = await portKernStarten("nativ", { ordner });
        try {
          assert.equal((await zweit.kern.anfrage("status", {})).handles, 1, "freigegebenes Handle ist aus dem Journal zurückgekehrt");
          assert.ok(Math.abs((await zweit.kern.anfrage("info", { handle: bleibt })).volumen - 2) < 1e-9);
          await wirft(zweit.kern.anfrage("info", { handle: weg }), "nicht_gefunden");
          // Neue Handles kollidieren nicht mit den alten Nummern
          const neu = (await zweit.kern.anfrage("primitiv", quaderDef())).koerper;
          assert.ok(neu > weg, `neues Handle ${neu} kollidiert mit alten Nummern`);
        } finally {
          await zweit.beenden();
        }
      } finally {
        rmSync(basis, { recursive: true, force: true });
      }
    });

  // Regression: der Host durchsuchte den Sitzungsordner (readdirSync im Nachrichtenfaden) bei jeder Freigabe,
  // auch für verdrängte Vorschauen, die nie gesichert sind. Beweis über eine verwaiste Shape-Datei: erst eine Freigabe,
  // die das Journal ändert, darf sie abräumen. Dazu: unbekannte Anfragen reicht der Host nicht mehr durch.
  if (kernArt === "nativ")
    await test("Host: Freigabe ungesicherter Vorschauen lässt den Sitzungsordner in Ruhe, gesicherte räumt ihn auf", async () => {
      const basis = mkdtempSync(join(tmpdir(), "fw-freigeben-")); // Sitzung darin, kern-repros daneben – nicht im Temp-Ordner
      const ordner = join(basis, "sitzung");
      try {
        const lauf2 = await portKernStarten("nativ", { ordner });
        try {
          const kern = lauf2.kern;
          const shapeDateien = () => readdirSync(ordner).filter((n) => /^[a-f0-9]{64}\.(brep|tags\.json)$/.test(n));
          const gesichert = (await kern.anfrage("primitiv", quaderDef(2))).koerper;
          const vorschauen: Handle[] = [];
          for (let i = 0; i < 3; i++) vorschauen.push((await kern.anfrage("primitiv", quaderDef(3 + i))).koerper);
          await kern.anfrage("sichern", { handles: [gesichert] });
          assert.equal(shapeDateien().length, 2, "sichern schreibt BREP + Tags");
          const waise = join(ordner, `${"0".repeat(64)}.brep`);
          writeFileSync(waise, ""); // wie nach einem Absturz mitten im Sichern
          // je Vorschau eine Freigabe wie beim Verdrängen; übrig bleiben das gesicherte Handle und die späteren Vorschauen
          for (const [i, h] of vorschauen.entries())
            assert.deepEqual(await kern.anfrage("freigeben", { handles: [h] }), { freigegeben: 1, verbleibend: vorschauen.length - i });
          assert.ok(existsSync(waise), "Freigabe einer ungesicherten Vorschau hat den Sitzungsordner durchsucht");
          await kern.anfrage("freigeben", { handles: [gesichert] });
          assert.ok(!existsSync(waise), "Freigabe eines gesicherten Handles räumt verwaiste Dateien nicht ab");
          assert.equal(shapeDateien().length, 0, "Dateien des freigegebenen gesicherten Handles bleiben liegen");
          await wirft(kern.anfrage("gibtsnicht" as never, {} as never), "nicht_unterstuetzt");
        } finally {
          await lauf2.beenden();
        }
      } finally {
        rmSync(basis, { recursive: true, force: true });
      }
    });

  await test("Ausfall des Workers: offene Anfragen enden mit kern_abgestuerzt, neue ebenso", async () => {
    const hz: { h?: Halter } = {};
    const zweit = await portKernStarten(kernArt, { endpunkt: (p) => (hz.h = new Halter(p)) });
    hz.h!.halten = true; // die Antwort darf nicht vor dem Ausfall ankommen
    const offen = wirft(zweit.kern.anfrage("primitiv", quaderDef()), "kern_abgestuerzt");
    await zweit.worker.terminate();
    await offen;
    await wirft(zweit.kern.anfrage("status", {}), "kern_abgestuerzt");
    assert.equal(zweit.kern.offen, 0);
    await zweit.beenden();
  });

  await lauf.beenden();

  // Dieselben Vertragsfälle wie direkt, aber durch den Port (eigener Prozess: die Suite ist ein Skript)
  await test("Vertrags-Suite über PortKern (vertrag-test.ts --ueber=port)", async () => {
    const args = ["--expose-gc", fileURLToPath(new URL("./vertrag-test.ts", import.meta.url)), "--ueber=port", ...(kernArt === "nativ" ? ["--kern=nativ"] : [])];
    const aus = await new Promise<string>((ok, nein) =>
      execFile(process.execPath, args, { maxBuffer: 1 << 24, timeout: 600000 }, (fehler, stdout, stderr) =>
        fehler ? nein(new Error(`${fehler.message}\n${stdout.slice(-3000)}\n${stderr.slice(-3000)}`)) : ok(stdout),
      ),
    );
    const zeile = aus.split("\n").find((z) => z.startsWith("Alle "));
    assert.ok(zeile, "Suite meldet kein Ergebnis");
    console.log(`    ${zeile}`);
  });

  console.log(`\nAlle ${bestanden} Worker-Vertrags-Tests bestanden (Kern: ${kernArt} über PortKern).`);
  process.exit(0);
}
