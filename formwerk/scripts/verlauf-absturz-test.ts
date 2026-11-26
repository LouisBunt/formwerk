// Rückgängig und Wiederholen nach einem echten Absturz des Kerns – mit dem Verlauf der App (app/zustand.ts samt
// Befehls-Rahmen, Sichern und Aufräumen) und einem echten Kern im Worker bzw. Host, ohne Fenster.
//   node scripts/verlauf-absturz-test.ts [--kern=wasm|nativ] [--gegenprobe]
// Ohne nativen Kern (FORMWERK_OHNE_NATIV=1 oder Addon fehlt) endet --kern=nativ mit einer Zeile und Exit 0.
//
// Aufbau wie in der App:
//   WASM   kern2/start.ts wasmKernStarten: PortKern mit Vorrat und Ersatz-Worker; die Worker sind die echte wasm.worker.ts
//          mit den Störungen aus scripts/wasm-ausfall-test.ts (Beenden, Hänger in einer bestimmten Operation).
//   nativ  electron/kernhost.mjs mit dem Addon in einem Worker (wie scripts/vertrag-worker-test.ts, terminate wirkt wie
//          kill -9). Nach dem Absturz wie Hauptprozess und kern2/start.ts: ausgefallen(), ein neuer Host liest dasselbe
//          Sitzungs-Journal, derselbe PortKern hängt sich mit verbinden(port, true) an ihn.
// Die Schritte laufen als Befehle über den echten Rahmen (befehle/rahmen.ts starten → Kontext.uebernehmen →
// zustand.uebernehmen); Sichern (zustand.ts sichern) und Aufräumen (aufraeumenPlanen mit verlauf.lebendeHandles) laufen
// dabei von selbst, wie in der App. Zwischen dem Kern und der App liegt eine durchreichende Attrappe – sie zählt offene
// Anfragen und greift nur mit --gegenprobe ein.
//
// Fall 1: Verlauf Quader → Zylinder → Abziehen → Kante runden → Verschieben. Nach dem Abziehen leben der Quader und der
// Zylinder nur noch im Verlauf (nicht mehr in der Szene), ebenso der ungerundete Körper nach dem Runden. Von jedem Stand
// wird ein Abdruck gemerkt (je Objekt: Handle, Platzierung, Volumen, Hülle in Weltlage, Zahl der Flächen und Kanten –
// alles aus info und huelle des Kerns). Dann stirbt der Kern zwischen zwei Befehlen; danach zweimal Rückgängig, einmal
// Wiederholen, bis zum Anfang zurück und wieder ganz nach vorn – nach jedem Schritt muss der Abdruck der Szene dem
// gemerkten gleichen. Weil der Abdruck aus dem Kern kommt, antwortet jedes Handle wirklich.
// Fall 2: Ein Befehl (Fase) läuft, die Anfrage trifft der Absturz (WASM: Hänger in der Operation, dann wird der Worker
// beendet; nativ: der Host hat gerechnet, die Antwort ist noch unterwegs, dann stirbt er). Der Befehl endet mit
// kern_abgestuerzt, der Verlauf ist unverändert, Rückgängig und Wiederholen stimmen weiter; derselbe Befehl gelingt danach.
//
// --gegenprobe: die Attrappe umgeht die Sicherung der Verlaufs-Stände, ohne Produktcode zu ändern – der Test MUSS am
// Vergleich rot enden (eine Szene weicht ab oder ein Objekt antwortet nicht): dann Exit 1. Endet die Gegenprobe voll
// grün, schlägt sie nicht an: Exit 2. Scheitert sie an etwas anderem (Aufbau, Zeitüberschreitung), sagt sie nichts: Exit 3.
//   WASM   Nach jedem Aufräumen nimmt sie aus dem Vorrat von PortKern alles heraus, was nicht in der jetzigen Szene steht
//          (die Stände, die nur der Verlauf kennt). Im Worker leben sie weiter, nach dem Absturz fehlen sie.
//   nativ  Sie bestätigt jedes sichern, ohne es an den Host weiterzugeben, und reicht kurz vor dem Absturz nur die
//          Handles der jetzigen Szene nach. Die Szene überlebt, die Stände nur im Verlauf nicht.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MessageChannel, type MessagePort, Worker } from "node:worker_threads";
import { EINHEIT } from "../src/daten/schema.ts";
import type { KernEndpunkt, PortKern, WiederherstellungsBericht } from "../src/kern2/client.ts";
import type { Anfragen, Art, Ergebnisse, Handle, KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import type { Vorrat } from "../src/kern2/vorrat.ts";
import { aendern, handlesVon, mitObjekt, ohneObjekte, platzieren, type SzObjekt, type Zustand } from "../src/szene/szene.ts";

const KERN = (process.argv.find((a) => a.startsWith("--kern="))?.slice(7) ?? "wasm") as "wasm" | "nativ";
if (KERN !== "wasm" && KERN !== "nativ") throw new Error(`--kern=${KERN}: erwartet wasm oder nativ`);
const GEGENPROBE = process.argv.includes("--gegenprobe");
// Gegenprobe: ein Fehler außerhalb der Fälle (Aufbau) ist kein Anschlagen – nicht Exit 1
if (GEGENPROBE)
  process.on("uncaughtException", (e) => {
    console.error(`Gegenprobe abgebrochen, ohne anzuschlagen – sie sagt nichts: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    process.exit(3);
  });
const AUSFALL_TEST = fileURLToPath(new URL("./wasm-ausfall-test.ts", import.meta.url)); // Worker-Teil: wasm.worker.ts mit Störungen
const VERTRAG_TEST = fileURLToPath(new URL("./vertrag-worker-test.ts", import.meta.url)); // Worker-Teil: kernhost.mjs wie im utilityProcess
const ADDON = process.env.FW_ADDON_PATH ?? fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
const KERNHOST = process.env.FW_KERNHOST ?? fileURLToPath(new URL("../electron/kernhost.mjs", import.meta.url));

if (KERN === "nativ") {
  if (process.env.FORMWERK_OHNE_NATIV === "1") {
    console.log("verlauf-absturz-test: nativer Kern übersprungen (FORMWERK_OHNE_NATIV=1)");
    process.exit(0);
  }
  if (!existsSync(ADDON)) {
    console.log(`verlauf-absturz-test: nativer Kern übersprungen (kein Addon unter ${ADDON})`);
    process.exit(0);
  }
  // Nur ein Addon, das aus den Quellen dieses Baums gebaut ist (wie vertrag-worker-test.ts)
  const passt = (await import(new URL("../../native/kern2/kennung.mjs", import.meta.url).href)).pruefen(ADDON) as { ok: boolean; text?: string };
  if (!passt.ok) {
    console.error(`verlauf-absturz-test: ${passt.text}`);
    process.exit(1);
  }
}

const Z = await import("../src/app/zustand.ts");
const R = await import("../src/befehle/rahmen.ts");
const { befehlAnmelden, ausfuehrungSetzen } = await import("../src/befehle/register.ts");
const { KernFehler } = await import("../src/kern2/protokoll.ts");

const schlafen = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bis = async (bedingung: () => boolean, was: string, ms = 60_000) => {
  const ende = performance.now() + ms;
  while (!bedingung()) {
    if (performance.now() > ende) throw new Error(`Zeitüberschreitung: ${was}`);
    await schlafen(2);
  }
};
const r6 = (x: number) => Math.round(x * 1e6) / 1e6 + 0;

// ── Kern: WASM-Worker mit Störungen bzw. nativer Host ───────────────────────────────────────────────────────────
interface WasmWorker {
  endpunkt: KernEndpunkt;
  bis(art: string): Promise<void>; // bis der Kern ab jetzt eine Operation dieser Art beginnt
  haenger(art: string): Promise<void>; // nächste Operation dieser Art hängt, bis der Worker beendet wird
  toeten(): Promise<void>;
  tot: boolean;
}
const wasmWorkers: WasmWorker[] = [];
function wasmWorker(): WasmWorker {
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(AUSFALL_TEST, { workerData: { formwerkAusfall: {}, port: port2 }, transferList: [port2] });
  worker.unref();
  const wartend: { art: string; ok(): void }[] = [];
  const quittungen: (() => void)[] = [];
  const w: WasmWorker = {
    tot: false,
    endpunkt: Object.assign(port1, { terminate: () => void w.toeten() }) as unknown as KernEndpunkt,
    bis: (art) => new Promise<void>((ok) => wartend.push({ art, ok })),
    haenger: (art) => new Promise<void>((ok) => (quittungen.push(ok), worker.postMessage({ haenger: art }))),
    toeten: async () => {
      w.tot = true;
      await worker.terminate();
    },
  };
  worker.on("message", (m: { laeuft?: string; quittung?: true }) => {
    if (m.quittung) quittungen.shift()?.();
    if (m.laeuft) for (const x of wartend.splice(0)) if (x.art === m.laeuft) x.ok(); else wartend.push(x);
  });
  worker.on("error", () => { /* ein beendeter Worker meldet nichts weiter */ });
  wasmWorkers.push(w);
  return w;
}
const aktiverWorker = (k: PortKern) => {
  const e = (k as unknown as { endpunkt: KernEndpunkt | null }).endpunkt;
  const w = wasmWorkers.find((x) => x.endpunkt === e);
  assert.ok(w, "kein aktiver WASM-Worker");
  return w;
};

// Hält auf Wunsch Antworten des Hosts zurück: so ist eine Anfrage gerechnet, die Antwort aber noch nicht bei der
// Oberfläche, wenn der Host stirbt
class Halteport implements KernEndpunkt {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  halten = false;
  puffer: unknown[] = [];
  private port: MessagePort;
  constructor(port: MessagePort) {
    this.port = port;
    port.on("message", (a: unknown) => (this.halten ? this.puffer.push(a) : this.onmessage?.({ data: a } as MessageEvent)));
  }
  postMessage(n: unknown) { this.port.postMessage(n); }
  close() { this.port.close(); }
}
interface Host { worker: Worker; port: Halteport; bereit: { wiederhergestellt?: number; verloren?: number[]; journalVerloren?: boolean } }
async function hostStarten(ordner: string): Promise<Host> {
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(VERTRAG_TEST, { workerData: { formwerkVertrag: { art: "nativ", addon: ADDON, ordner, host: KERNHOST } } });
  const bereit = await new Promise<Host["bereit"]>((ok, nein) => {
    worker.once("error", nein);
    worker.on("message", (m: { bereit?: boolean }) => { if (m?.bereit) ok(m as Host["bereit"]); });
  });
  worker.on("error", () => { /* beendet */ });
  worker.postMessage({ port: port2 }, [port2]);
  worker.unref();
  return { worker, port: new Halteport(port1), bereit };
}

let basis: string | undefined; // eigener Basisordner: darin die Sitzung, daneben kern-repros – nicht im Temp-Ordner
let sitzung: string | undefined;
process.on("exit", () => { if (basis) rmSync(basis, { recursive: true, force: true }); });
let host: Host | null = null;
const berichte: WiederherstellungsBericht[] = [];
const wartende: ((b: WiederherstellungsBericht) => void)[] = [];
const naechsteWiederherstellung = () => new Promise<WiederherstellungsBericht>((ok) => wartende.push(ok));

let roh: PortKern;
if (KERN === "wasm") {
  const { wasmKernStarten } = await import("../src/kern2/start.ts");
  // stabilMs 0: zwei Abstürze im Abstand von Sekunden zählen nicht als Fehlstarts in Folge (wie dauerlauf.ts)
  roh = await wasmKernStarten({ erzeugen: () => wasmWorker().endpunkt, ausfall: { stabilMs: 0, pauseMs: 1 } });
  roh.onWiederhergestellt = (b) => {
    berichte.push(b);
    for (const f of wartende.splice(0)) f(b);
  };
} else {
  basis = mkdtempSync(join(tmpdir(), "fw-verlauf-absturz-"));
  sitzung = join(basis, "sitzung");
  host = await hostStarten(sitzung);
  const { PortKern } = await import("../src/kern2/client.ts");
  roh = new PortKern(host.port); // wie kern2/start.ts für den Desktop: ohne Vorrat, das Journal hält der Host
  await roh.anfrage("status", {});
}

// ── Attrappe zwischen Kern und App ──────────────────────────────────────────────────────────────────────────────
let unterwegs = 0;
let beiAnfrage: ((art: Art) => void) | null = null; // Fall 2: sieht die Anfrage, bevor sie zum Kern geht
const zurueckgehalten = new Set<Handle>(); // nativ, Gegenprobe: bestätigte, aber nicht weitergegebene Sicherungen
const vorratVon = (k: PortKern) => (k as unknown as { vorrat: Vorrat }).vorrat;
const attrappe: KernV2 = {
  anfrage<A extends Art>(art: A, daten: Anfragen[A], optionen?: Parameters<KernV2["anfrage"]>[2]): Promise<Ergebnisse[A]> {
    beiAnfrage?.(art);
    if (GEGENPROBE && KERN === "nativ" && art === "sichern") {
      const hs = (daten as Anfragen["sichern"]).handles;
      for (const h of hs) zurueckgehalten.add(h);
      return Promise.resolve({ gesichert: hs.length } as Ergebnisse[A]);
    }
    unterwegs++;
    const p = roh.anfrage(art, daten, optionen);
    const fertig = p.finally(() => void unterwegs--);
    if (GEGENPROBE && KERN === "wasm" && art === "aufraeumen")
      return fertig.then((r) => {
        vorratVon(roh).behalten(handlesVon(Z.zustand.peek().szene));
        return r;
      });
    return fertig;
  },
};
Z.kernSetzen(attrappe);

// Bis nichts mehr unterwegs ist und auch Sichern und Aufräumen (laufen nach jedem Schritt von selbst an) durch sind
async function ruhe() {
  let still = 0;
  const ende = performance.now() + 60_000;
  while (still < 4) {
    if (performance.now() > ende) throw new Error("Zeitüberschreitung: Ruhe nach einem Schritt");
    await schlafen(40);
    still = unterwegs === 0 && Z.offeneAnfragen() === 0 && !R.aktiv.peek() ? still + 1 : 0;
  }
  if (KERN === "wasm") await bis(() => roh.vorratStand!.unterwegs === 0, "Abzüge in den Vorrat");
}

// ── Befehle über den echten Rahmen ──────────────────────────────────────────────────────────────────────────────
const koerper = (id: string, handle: Handle): SzObjekt =>
  ({ id, name: id, art: "koerper", handle, platzierung: EINHEIT, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }) as unknown as SzObjekt;
const handleVon = (z: Zustand, id: string) => (z.szene.objekte.get(id) as { handle: Handle }).handle;
const mitHandle = (z: Zustand, id: string, h: Handle): Zustand => ({ ...z, szene: aendern<SzObjekt>(z.szene, id, (o) => ({ ...o, handle: h }) as SzObjekt) });
// Kante über ihre Lage statt über Tag-Nummern: „lang“ die längste gerade (bei Gleichstand die mit der kleinsten Mitte),
// „ecke“ die gerade Kante mit der größten Summe der Mittenkoordinaten – weit weg von der gerundeten Kante (eine Fase an
// einer Kante, die tangential in die Rundung übergeht, rechnet OpenCascade nicht)
async function kanteWaehlen(k: KernV2, h: Handle, wahl: "lang" | "ecke") {
  const kanten = (await k.anfrage("info", { handle: h })).kanten.filter((e) => e.typ === "linie");
  const summe = (m: Vec3) => m[0] + m[1] + m[2];
  if (wahl === "ecke") kanten.sort((a, b) => summe(b.mitte) - summe(a.mitte));
  else kanten.sort((a, b) => b.laenge - a.laenge || a.mitte[0] - b.mitte[0] || a.mitte[1] - b.mitte[1] || a.mitte[2] - b.mitte[2]);
  return kanten[0].tag;
}
type P = Record<string, unknown>;
const BEFEHLE: Record<string, (k: import("../src/befehle/rahmen.ts").Kontext, p: P) => Promise<void>> = {
  "test.quader": async (k, p) => {
    const h = (await k.kern.anfrage("primitiv", { def: { art: "quader", ecke: p.ecke as Vec3, groesse: p.groesse as Vec3 } })).koerper;
    k.uebernehmen("Quader", { ...k.zustand(), szene: mitObjekt(k.zustand().szene, koerper(p.id as string, h)) });
  },
  "test.zylinder": async (k, p) => {
    const h = (await k.kern.anfrage("primitiv", { def: { art: "zylinder", basis: p.basis as Vec3, achse: [0, 0, 1], radius: p.radius as number, hoehe: p.hoehe as number } })).koerper;
    k.uebernehmen("Zylinder", { ...k.zustand(), szene: mitObjekt(k.zustand().szene, koerper(p.id as string, h)) });
  },
  "test.abziehen": async (k, p) => {
    const z = k.zustand();
    const h = (await k.kern.anfrage("boolean", { art: "abziehen", ziel: handleVon(z, p.ziel as string), werkzeuge: [handleVon(z, p.werkzeug as string)] })).koerper;
    const neu = mitHandle(z, p.ziel as string, h);
    k.uebernehmen("Abziehen", { ...neu, szene: ohneObjekte(neu.szene, [p.werkzeug as string]) });
  },
  "test.runden": async (k, p) => {
    const z = k.zustand();
    const alt = handleVon(z, p.id as string);
    const h = (await k.kern.anfrage("rundung", { koerper: alt, kanten: [await kanteWaehlen(k.kern, alt, "lang")], radius: p.radius as number })).koerper;
    k.uebernehmen("Kante runden", mitHandle(z, p.id as string, h));
  },
  "test.fase": async (k, p) => {
    const z = k.zustand();
    const alt = handleVon(z, p.id as string);
    const h = (await k.kern.anfrage("fase", { koerper: alt, kanten: [await kanteWaehlen(k.kern, alt, "ecke")], breite: p.breite as number })).koerper;
    k.uebernehmen("Fase", mitHandle(z, p.id as string, h));
  },
  "test.verschieben": async (k, p) => {
    const d = p.um as Vec3;
    const m: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
    k.uebernehmen("Verschieben", { ...k.zustand(), szene: platzieren(k.zustand().szene, p.id as string, m) });
  },
};
for (const [id, f] of Object.entries(BEFEHLE)) {
  befehlAnmelden({ id, name: id.slice(5), suchbegriffe: [], gruppe: "koerper", typ: "werkzeug", kategorie: "formen", symbol: "□", beschreibung: "Nur Test" });
  ausfuehrungSetzen(id, (k) => f(k, k.parameter as P));
}
async function schritt(id: string, parameter: P) {
  const r = await R.starten(id, { parameter });
  assert.equal(r.status, "fertig", `${id}: ${r.status} ${r.code ?? ""} ${r.meldung ?? ""}`);
  assert.equal(r.schritte?.length, 1, `${id}: kein Verlaufsschritt`);
  await ruhe();
}

// ── Abdruck der Szene, aus dem Kern ─────────────────────────────────────────────────────────────────────────────
// Je Körper: Handle, Platzierung, Volumen, Hülle in Weltlage, Zahl der Flächen und Kanten. Eine Anfrage auf ein
// totes Handle ist nie ein Abdruck: beim Merken (Soll) scheitert der Test sofort – ein Lesefehler darf nie als gültiger
// Sollzustand gelten –, beim Vergleichen (Ist) ist er eine Abweichung.
// Abweichung: was die Gegenprobe erwartet (die Szene stimmt nicht mit dem gemerkten Stand überein)
class Abweichung extends Error {}
async function abdruck(rolle: "soll" | "ist", was: string): Promise<string> {
  const z = Z.zustand.peek();
  const zeilen: string[] = [];
  for (const o of [...z.szene.objekte.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const h = (o as { handle: Handle }).handle;
    let i: Ergebnisse["info"];
    let hu: Ergebnisse["huelle"];
    try {
      i = await roh.anfrage("info", { handle: h });
      hu = await roh.anfrage("huelle", { handle: h, matrix: o.platzierung as Matrix4 });
    } catch (e) {
      const grund = `${o.id} #${h} antwortet nicht: ${e instanceof KernFehler ? e.code : String(e)}`;
      if (rolle === "soll") throw new Error(`${was}: Sollabdruck nicht lesbar – ${grund}`);
      throw new Abweichung(`${was}: Szene in Stand ${jetzt()} („${namen()[jetzt()]}“) – ${grund}`);
    }
    zeilen.push(`${o.id} #${h} P[${(o.platzierung as number[]).map(r6).join(" ")}] V ${r6(i.volumen)} H [${[...hu.min, ...hu.max].map(r6).join(" ")}] ${i.flaechen.length} Flächen ${i.kanten.length} Kanten`);
  }
  return zeilen.join("\n") || "(leer)";
}
const gemerkt = new Map<number, string>(); // Index in verlaufStand.liste → Abdruck
const jetzt = () => Z.verlaufStand.peek().jetzt;
const namen = () => Z.verlaufStand.peek().liste.map((e) => e.name);
async function merken() {
  gemerkt.set(jetzt(), await abdruck("soll", `Stand ${jetzt()} merken`));
}
async function vergleichen(was: string) {
  await ruhe();
  const soll = gemerkt.get(jetzt());
  assert.ok(soll !== undefined, `${was}: kein gemerkter Abdruck für Stand ${jetzt()}`);
  const ist = await abdruck("ist", was);
  if (ist !== soll) throw new Abweichung(`${was}: Szene in Stand ${jetzt()} („${namen()[jetzt()]}“) weicht ab\n  soll: ${soll.split("\n").join(" | ")}\n  ist:  ${ist.split("\n").join(" | ")}`);
}

// Worker bzw. Host beenden
async function aufraeumen() {
  if (KERN === "wasm") {
    for (const w of wasmWorkers) if (!w.tot) await w.toeten();
  } else await host?.worker.terminate();
}

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    if (!GEGENPROBE) throw e;
    // Gegenprobe: nur die erwartete Abweichung zählt als Anschlagen
    await aufraeumen();
    if (e instanceof Abweichung) {
      console.error(`Gegenprobe schlägt an (erwartet): ${e.message}`);
      process.exit(1);
    }
    console.error(`Gegenprobe abgebrochen, ohne anzuschlagen – sie sagt nichts: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    process.exit(3);
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};

// ── Absturz und Wiederherstellung wie in der App ────────────────────────────────────────────────────────────────
// Gegenprobe nativ: kurz vor dem Absturz nur die Szene sichern (die Stände nur im Verlauf fehlen dann im Journal)
async function gegenprobeNachreichen() {
  if (!GEGENPROBE || KERN !== "nativ") return;
  const szene = new Set(handlesVon(Z.zustand.peek().szene));
  const hs = [...zurueckgehalten].filter((h) => szene.has(h));
  if (hs.length) await roh.anfrage("sichern", { handles: hs });
}
// Nativ: Host weg → ausgefallen() (wie start.ts auf „abgestuerzt“) → neuer Host auf demselben Journal → verbinden
async function hostNeu() {
  host = await hostStarten(sitzung!);
  const b = host.bereit;
  console.log(`    neuer Host: ${b.wiederhergestellt} wiederhergestellt, verloren ${JSON.stringify(b.verloren ?? [])}${b.journalVerloren ? ", Journal unlesbar" : ""}`);
  roh.verbinden(host.port, true);
  await roh.anfrage("status", {});
  assert.equal(b.journalVerloren ?? false, false, "Journal unlesbar");
  assert.deepEqual(b.verloren ?? [], [], "der neue Host meldet verlorene Körper");
}
function wasmBerichtPruefen(b: WiederherstellungsBericht) {
  console.log(`    Ersatz-Worker: ${b.handles} Handles in ${b.ms.toFixed(0)} ms, verloren ${JSON.stringify(b.verloren)}`);
  assert.ok(b.ok, `Wiederherstellung gescheitert: ${b.fehler}`);
  assert.deepEqual(b.verloren, [], "die Wiederherstellung meldet verlorene Körper");
  assert.equal(roh.zustand, "bereit");
}
async function absturzZwischen() {
  await gegenprobeNachreichen();
  if (KERN === "wasm") {
    const kommt = naechsteWiederherstellung();
    await aktiverWorker(roh).toeten();
    wasmBerichtPruefen(await kommt);
  } else {
    await host!.worker.terminate();
    roh.ausgefallen();
    await hostNeu();
  }
}

// ── Fall 1 ──────────────────────────────────────────────────────────────────────────────────────────────────────
await test(`${KERN}: Verlauf mit fünf Schritten, Absturz zwischen zwei Befehlen – Rückgängig/Wiederholen bis zum Anfang und zurück gleichen jedem gemerkten Stand`, async () => {
  Z.neu();
  await ruhe();
  await merken(); // Start: leer
  await schritt("test.quader", { id: "a", ecke: [0, 0, 0], groesse: [40, 30, 20] });
  await merken();
  const quader = handleVon(Z.zustand.peek(), "a");
  await schritt("test.zylinder", { id: "z", basis: [20, 15, -5], radius: 6, hoehe: 30 });
  await merken();
  const zylinder = handleVon(Z.zustand.peek(), "z");
  await schritt("test.abziehen", { ziel: "a", werkzeug: "z" });
  await merken();
  const gebohrt = handleVon(Z.zustand.peek(), "a");
  await schritt("test.runden", { id: "a", radius: 3 });
  await merken();
  await schritt("test.verschieben", { id: "a", um: [50, -10, 5] });
  await merken();
  assert.deepEqual(namen(), ["Start", "Quader", "Zylinder", "Abziehen", "Kante runden", "Verschieben"]);
  // Was nur noch im Verlauf lebt: nicht in der Szene, aber im Kern (das Aufräumen behält es)
  const szene = new Set(handlesVon(Z.zustand.peek().szene));
  for (const h of [quader, zylinder, gebohrt]) assert.ok(!szene.has(h), `Handle ${h} steht noch in der Szene`);
  assert.ok(Z.lebendeHandles().includes(quader) && Z.lebendeHandles().includes(zylinder), "der Verlauf hält die alten Stände nicht");
  const vol = (await roh.anfrage("info", { handle: quader })).volumen;
  assert.ok(Math.abs(vol - 24000) < 1e-6, `Quader ${vol} statt 24000 mm³`);
  if (KERN === "wasm" && !GEGENPROBE) assert.equal(vorratVon(roh).zustand(quader), "daten", "der alte Quader steht nicht im Vorrat");
  for (const [i, a] of gemerkt) console.log(`    Stand ${i} „${namen()[i]}“: ${a.split("\n").join(" | ")}`);
  const verlaufVorher = namen();

  await absturzZwischen();

  assert.deepEqual(namen(), verlaufVorher, "der Verlauf hat sich durch den Absturz verändert");
  assert.equal(jetzt(), 5);
  await vergleichen("nach der Wiederherstellung");
  const folge: [string, () => boolean][] = [
    ["Rückgängig 1", Z.rueckgaengig],
    ["Rückgängig 2", Z.rueckgaengig],
    ["Wiederholen", Z.wiederholen],
  ];
  for (const [was, f] of folge) {
    assert.ok(f(), `${was}: nichts zu tun`);
    await vergleichen(was);
  }
  while (Z.kannZurueck.peek()) {
    assert.ok(Z.rueckgaengig());
    await vergleichen(`Rückgängig bis zum Anfang`);
  }
  assert.equal(jetzt(), 0);
  while (Z.kannVor.peek()) {
    assert.ok(Z.wiederholen());
    await vergleichen(`Wiederholen bis ganz vorn`);
  }
  assert.equal(jetzt(), 5);
});

// ── Fall 2 ──────────────────────────────────────────────────────────────────────────────────────────────────────
await test(`${KERN}: Absturz mitten im laufenden Befehl (die Anfrage trifft ihn) – Befehl endet mit kern_abgestuerzt, Verlauf unverändert, Rückgängig/Wiederholen stimmen, derselbe Befehl gelingt danach`, async () => {
  assert.equal(jetzt(), 5);
  const vorher = Z.zustand.peek();
  const verlaufVorher = namen();
  await gegenprobeNachreichen();
  let lauf: ReturnType<typeof R.starten>;
  let wiederhergestellt: Promise<unknown>;
  if (KERN === "wasm") {
    const w = aktiverWorker(roh);
    await w.haenger("fase");
    const laeuft = w.bis("fase");
    const kommt = naechsteWiederherstellung();
    lauf = R.starten("test.fase", { parameter: { id: "a", breite: 1 } });
    await laeuft; // die Fase rechnet im Worker – jetzt stirbt er
    await w.toeten();
    wiederhergestellt = kommt.then(wasmBerichtPruefen);
  } else {
    const h = host!;
    let gesendet = false;
    beiAnfrage = (art) => {
      if (art !== "fase") return;
      h.port.halten = true; // die Antwort auf die Fase (und alles danach) bleibt beim Host
      gesendet = true;
    };
    lauf = R.starten("test.fase", { parameter: { id: "a", breite: 1 } });
    await bis(() => gesendet, "Fase gesendet");
    beiAnfrage = null;
    await bis(() => h.port.puffer.some((a) => typeof a === "object" && a !== null && "ok" in a), "der Host hat die Fase gerechnet");
    await h.worker.terminate();
    roh.ausgefallen(); // wie start.ts auf „abgestuerzt“ vom Hauptprozess
    wiederhergestellt = hostNeu();
  }
  const r = await lauf;
  assert.equal(r.status, "fehler", `der Befehl endete mit ${r.status}`);
  assert.equal(r.code, "kern_abgestuerzt");
  assert.equal(r.schritte?.length ?? 0, 0, "der getroffene Befehl hat einen Schritt übernommen");
  await wiederhergestellt;
  assert.equal(Z.zustand.peek(), vorher, "der Zustand hat sich durch den getroffenen Befehl verändert");
  assert.deepEqual(namen(), verlaufVorher, "der Verlauf hat sich durch den getroffenen Befehl verändert");
  await vergleichen("nach dem getroffenen Befehl");
  for (const [was, f] of [["Rückgängig", Z.rueckgaengig], ["Rückgängig", Z.rueckgaengig], ["Wiederholen", Z.wiederholen], ["Wiederholen", Z.wiederholen]] as const) {
    assert.ok(f(), `${was}: nichts zu tun`);
    await vergleichen(`${was} nach dem getroffenen Befehl`);
  }
  // Derselbe Befehl noch einmal: jetzt gelingt er, und Rückgängig führt genau zum Stand davor
  await schritt("test.fase", { id: "a", breite: 1 });
  await merken();
  assert.deepEqual(namen(), [...verlaufVorher, "Fase"]);
  const fase = gemerkt.get(jetzt())!;
  assert.notEqual(fase, gemerkt.get(5), "die Fase hat nichts verändert");
  assert.ok(Z.rueckgaengig());
  await vergleichen("Rückgängig der wiederholten Fase");
  assert.ok(Z.wiederholen());
  await vergleichen("Wiederholen der wiederholten Fase");
  while (Z.kannZurueck.peek()) {
    assert.ok(Z.rueckgaengig());
    await vergleichen("Rückgängig bis zum Anfang");
  }
});

await aufraeumen();
console.log(`verlauf-absturz-test (${KERN}${GEGENPROBE ? ", Gegenprobe" : ""}): ${n}/${n} grün`);
if (GEGENPROBE) {
  console.error("Gegenprobe schlägt NICHT an: alles grün, obwohl die Sicherung der Verlaufs-Stände umgangen war (Exit 2)");
  process.exit(2);
}
process.exit(0);
