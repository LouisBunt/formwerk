// Kern-Host (electron/kernhost.mjs): Der Start stellt wieder her, was geht, und stirbt nie an
// Beschädigtem – früher warf jeder Fehler beim Lesen des Sitzungs-Journals, der Host endete, der Hauptprozess startete
// ihn neu, derselbe Fehler kam wieder (endlose Neustart-Schleife). Geprüft mit dem echten nativen Kern, der Host läuft
// wie im Worker-Vertragstest in einem Worker (scripts/vertrag-worker-test.ts): Sitzung anlegen, Host „abstürzen“ lassen,
// Dateien beschädigen, neu starten. Die Fälle danach starten den Host als eigenen Prozess und beenden ihn mit kill -9 –
// auch genau mitten im Schreiben des Journals (ein Haken nur in diesem Test).
// Eine volle Platte legt den Host nie lahm: ein Schreibfehler entsteht, indem unter dem Temp-Namen ein Ordner liegt, und
// ein wirklich voller Datenträger ist ein kleines tmpfs in eigenen Namensräumen (Linux, unshare ohne besondere Rechte, wie
// scripts/atomar-test.mjs), auf dem der Kernel ENOSPC meldet. Wo eigene Namensräume gesperrt sind, laufen diese Fälle nicht
// (mit Hinweis).
// Jede Sitzung liegt eine Ebene tief in einem eigenen temporären Ordner: Absturz-Berichte, die der Host neben den
// Sitzungsordner legt (kern-repros), bleiben darin und gehen am Ende mit weg.
//   node scripts/kernhost-test.ts --kern=nativ     (ohne nativen Kern: übersprungen)
//   --nur=<Teil des Testnamens>                     nur diese Fälle
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Abschottung, Anfragen, Art, Ergebnisse, Handle, Primitiv } from "../src/kern2/protokoll.ts";
import { portKernStarten } from "./vertrag-worker-test.ts";

const HIER = fileURLToPath(import.meta.url);
const KERNHOST = process.env.FW_KERNHOST ?? fileURLToPath(new URL("../electron/kernhost.mjs", import.meta.url));

// ── Kindprozess: der Kern-Host als eigener Prozess (node scripts/kernhost-test.ts --kind host <addon> <sitzung>) ──
// Wie im utilityProcess reicht process.parentPort einen Port durch, und der Port liefert Nachrichten als {data}. Beides
// läuft hier über den IPC-Kanal des Kindprozesses (Serialisierung „advanced“: TypedArrays bleiben TypedArrays). Der
// Host selbst ist die unveränderte Datei – nur der Weg der Nachrichten ist nachgebaut.
if (process.argv[2] === "--kind" && process.argv[3] === "host") {
  const [addon, sitzung] = process.argv.slice(4);
  const eltern = new EventEmitter();
  const port = Object.assign(new EventEmitter(), {
    postMessage: (m: unknown) => void process.send!({ port: m }),
    start: () => {},
    close: () => {},
  });
  // Haken nur für die Abschuss-Tests (Umgebung FW_TEST_ABSCHUSS). „journal“: hat der Test ihn scharf geschaltet
  // ({ haken: true }), schreibt das nächste Schreiben des Journals nur die erste Hälfte der Daten, dann endet der Prozess mit
  // SIGKILL – genau dort. „lesen:<Prüfsumme>“: liest der Host die Daten dieses Shapes, endet der Prozess mit SIGKILL, als
  // stürzte der Kern an genau diesen Daten ab – bei jedem Start, an dem der Host sie liest. Ersetzt werden fs.writeFileSync
  // bzw. fs.readFileSync, bevor der Host geladen ist (syncBuiltinESMExports: auch für seinen ESM-Import).
  let scharf = false;
  const abschuss = process.env.FW_TEST_ABSCHUSS ?? "";
  const sterben = () => {
    process.kill(process.pid, "SIGKILL");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); // bis das Signal greift, läuft hier nichts mehr
  };
  if (abschuss === "journal") {
    const fsModul = createRequire(import.meta.url)("node:fs") as { writeFileSync: (ziel: unknown, daten: unknown, optionen?: unknown) => void };
    const echt = fsModul.writeFileSync;
    fsModul.writeFileSync = (ziel, daten, optionen) => {
      if (scharf && typeof ziel === "string" && /[\\/]journal\.json(\.tmp)?$/.test(ziel)) {
        const b = typeof daten === "string" ? Buffer.from(daten) : Buffer.from(daten as Uint8Array);
        echt(ziel, b.subarray(0, b.length >> 1));
        sterben();
      }
      echt(ziel, daten, optionen);
    };
    syncBuiltinESMExports();
  } else if (abschuss.startsWith("lesen:")) {
    const fsModul = createRequire(import.meta.url)("node:fs") as { readFileSync: (...a: unknown[]) => unknown };
    const echt = fsModul.readFileSync;
    const daten = `${abschuss.slice("lesen:".length)}.brep`;
    fsModul.readFileSync = (...a) => {
      if (typeof a[0] === "string" && (a[0].endsWith(`/${daten}`) || a[0].endsWith(`\\${daten}`))) sterben();
      return echt(...a);
    };
    syncBuiltinESMExports();
  }
  process.on("message", (nachricht) => {
    const m = nachricht as { verbinden?: true; port?: unknown; haken?: true };
    if (m.verbinden) eltern.emit("message", { data: {}, ports: [port] });
    else if (m.port !== undefined) port.emit("message", { data: m.port });
    else if (m.haken) scharf = true;
  });
  Object.assign(process, {
    parentPort: {
      on: (ereignis: string, f: (e: unknown) => void) => void eltern.on(ereignis, f),
      postMessage: (m: unknown) => void process.send!({ eltern: m }),
    },
  });
  process.argv = [process.execPath, KERNHOST, addon, sitzung];
  await import(pathToFileURL(KERNHOST).href);
  await new Promise(() => {}); // läuft, bis der Test den Prozess beendet
}

if (!process.argv.includes("--kern=nativ") || process.env.FORMWERK_OHNE_NATIV === "1") {
  console.log("kernhost-test: übersprungen (nur mit --kern=nativ und nativem Kern)");
  process.exit(0);
}

let n = 0;
// --nur=<Teil des Testnamens>: nur diese Fälle (einen einzelnen Fall nachprüfen)
const nur = process.argv.find((a) => a.startsWith("--nur="))?.slice(6);
const test = async (name: string, f: () => Promise<void>) => {
  if (nur && !name.includes(nur)) return;
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name}`);
};
const ordner: string[] = [];
const prozesse = new Set<ChildProcess>(); // laufende Host-Prozesse: am Ende bleibt keiner übrig, auch nach einem Fehlschlag
process.on("exit", () => {
  for (const k of prozesse) k.kill("SIGKILL");
  for (const o of ordner) rmSync(o, { recursive: true, force: true });
});
// Eine Sitzung eine Ebene tief in einem eigenen temporären Ordner: der Host legt Absturz-Berichte neben den Sitzungsordner
// (kern-repros) – so bleiben sie hier und gehen am Ende mit weg, statt sich im gemeinsamen Temp-Ordner zu sammeln
function neueSitzung() {
  const basis = mkdtempSync(join(tmpdir(), "fw-kernhost-"));
  ordner.push(basis);
  const s = join(basis, "sitzung");
  mkdirSync(s);
  return { basis, s };
}
type Journal = { next: number; tagNext: number; shapes: Record<string, string> };
const journal = (s: string): Journal => JSON.parse(readFileSync(join(s, "journal.json"), "utf8"));
const quarantaene = (s: string) => (existsSync(join(s, "quarantaene")) ? readdirSync(join(s, "quarantaene")).map((x) => x.replace(/^\d+-/, "")).sort() : []);
const quader = (kante: number): { def: Primitiv } => ({ def: { art: "quader", ecke: [0, 0, 0], groesse: [kante, kante, kante] } });
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string }) => e.code ?? "fehler");
const fehlerVon = async (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => ({ code: e.code ?? null, text: e.message ?? "" }));
// Ausgang einer Anfrage, die gelingen oder scheitern darf (für den Bericht aus den Namensräumen)
const ergebnis = async <T>(p: Promise<T>) => p.then((wert) => ({ ok: true as const, wert }), (e: { code?: string; message?: string }) => ({ ok: false as const, code: e.code ?? null, text: e.message ?? "" }));
const tmpReste = (s: string) => readdirSync(s).filter((x) => x.endsWith(".tmp")).sort();
const marken = (s: string) => readdirSync(s).filter((x) => x.startsWith("wiederherstellung")).sort();
const shapeDateien = (s: string) => readdirSync(s).filter((x) => /^[a-f0-9]{64}\.(brep|tags\.json)$/.test(x)).sort();
const handlesIm = (s: string) => Object.keys(journal(s).shapes).map(Number).sort((a, b) => a - b);

// Eine Sitzung mit drei gesicherten Würfeln (Kante 10, 20, 30), dann „Absturz“ des Hosts
async function sitzung() {
  const { basis, s } = neueSitzung();
  const lauf = await portKernStarten("nativ", { ordner: s });
  const hs: number[] = [];
  for (const kante of [10, 20, 30]) hs.push((await lauf.kern.anfrage("primitiv", quader(kante))).koerper);
  await lauf.kern.anfrage("sichern", { handles: hs });
  await lauf.beenden();
  return { basis, s, hs, j: journal(s) };
}
// Volumen auf 1e-6 mm³ gerundet (der Kern rechnet Würfel auf wenige Bit genau)
type Anfrager = { anfrage<A extends Art>(art: A, daten: Anfragen[A]): Promise<Ergebnisse[A]> };
const volumenVon = async (k: Anfrager, h: number) => Math.round((await k.anfrage("info", { handle: h })).volumen * 1e6) / 1e6;
const volumen = (lauf: Awaited<ReturnType<typeof portKernStarten>>, h: number) => volumenVon(lauf.kern, h);
// Volumen oder, wenn die Anfrage scheitert, ihr Fehlercode (für Berichte, die bis zum Ende laufen sollen)
const volumenOder = async (k: Anfrager, h: number) => volumenVon(k, h).catch((e: { code?: string }) => e.code ?? "fehler");

// ── Der Host als eigener Prozess ──────────────────────────────────────────────────────────────────────────────────
// Ein Worker endet mit terminate nur an einer Stelle, an der JavaScript läuft; ein Prozess stirbt mit SIGKILL an jeder
// Stelle. Gesprochen wird das Port-Protokoll des Hosts (id, art, daten → ok/fehler), ohne PortKern davor. `meldungen`: was
// der Host über den Weg der Kern-Meldungen an den Hauptprozess schickt, wenn er nicht schreiben kann.
type HostMeldung = { art: string; code: string | null; grund: string };
interface HostProzess {
  kind: ChildProcess;
  bereit: { wiederhergestellt?: number; verloren?: number[]; journalVerloren?: boolean };
  // Aus der Bereit-Meldung herausgenommen (die Vergleiche gelten der Wiederherstellung)
  abschottung?: Abschottung;
  absturzInAnfrage?: boolean; // starb der Vorgänger mitten in einer Anfrage (kernprozess.cjs zählt das nicht als Fehlstart)
  meldungen: HostMeldung[];
  anfrage<A extends Art>(art: A, daten: Anfragen[A]): Promise<Ergebnisse[A]>;
  roh(art: string, daten: object): Promise<unknown>;
  beantwortet(): number;
  toeten(): Promise<NodeJS.Signals | null>;
}
async function hostProzess(sitzung: string, env: Record<string, string> = {}): Promise<HostProzess> {
  const addon = process.env.FW_ADDON_PATH ?? fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
  // Ohne io_uring wie im utilityProcess (kernprozess.cjs): sonst meldet der Host seine Abschottung als lückenhaft
  const kind = spawn(process.execPath, [HIER, "--kind", "host", addon, sitzung], { stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "advanced", env: { ...process.env, UV_USE_IO_URING: "0", ...env } });
  prozesse.add(kind);
  let stderr = "";
  kind.stderr!.on("data", (d) => void (stderr += d));
  const offen = new Map<number, { ok: (v: unknown) => void; nein: (e: unknown) => void }>();
  const meldungen: HostMeldung[] = [];
  let id = 0;
  let antworten = 0;
  let abschottung: Abschottung | undefined;
  let absturzInAnfrage: boolean | undefined;
  const ende = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((ok) => kind.once("exit", (code, signal) => ok({ code, signal })));
  void ende.then(() => {
    prozesse.delete(kind);
    for (const o of offen.values()) o.nein(Object.assign(new Error("Host-Prozess beendet"), { code: "host_beendet" }));
    offen.clear();
  });
  type Nachricht = { eltern?: { bereit?: boolean; meldung?: HostMeldung }; port?: { id: number; ok?: boolean; ergebnis?: unknown; fehler?: { code: string; text: string } } };
  const bereit = await new Promise<HostProzess["bereit"]>((ok, nein) => {
    kind.on("message", (nachricht) => {
      const m = nachricht as Nachricht;
      if (m.eltern?.meldung) meldungen.push(m.eltern.meldung);
      if (m.eltern?.bereit) {
        const { abschottung: a, absturzInAnfrage: s, ...rest } = m.eltern as HostProzess["bereit"] & { abschottung?: Abschottung; absturzInAnfrage?: boolean };
        abschottung = a;
        absturzInAnfrage = s;
        ok(rest);
      }
      const a = m.port;
      if (!a || !("ok" in a)) return; // Fortschritt
      const o = offen.get(a.id);
      if (!o) return;
      offen.delete(a.id);
      antworten++;
      if (a.ok) o.ok(a.ergebnis);
      else o.nein(Object.assign(new Error(a.fehler?.text ?? "Fehler"), { code: a.fehler?.code }));
    });
    void ende.then(({ code, signal }) => nein(new Error(`Host-Prozess endete vor „bereit“ (${code ?? signal}): ${stderr}`)));
  });
  kind.send({ verbinden: true });
  const roh = (art: string, daten: object) =>
    new Promise<unknown>((ok, nein) => {
      const i = ++id;
      offen.set(i, { ok, nein });
      kind.send({ port: { id: i, art, daten } });
    });
  return {
    kind,
    bereit,
    abschottung,
    absturzInAnfrage,
    meldungen,
    anfrage: <A extends Art>(art: A, daten: Anfragen[A]) => roh(art, daten as object) as Promise<Ergebnisse[A]>,
    roh,
    beantwortet: () => antworten,
    async toeten() {
      if (kind.exitCode === null && kind.signalCode === null) kind.kill("SIGKILL");
      return (await ende).signal;
    },
  };
}
const bis = async (bedingung: () => boolean, was: string, ms = 30_000) => {
  const ende = performance.now() + ms;
  while (!bedingung()) {
    if (performance.now() > ende) throw new Error(`Zeitüberschreitung: ${was}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};
const markeLesen = (s: string): { anfrage?: { art?: string } } | null => {
  try {
    return JSON.parse(readFileSync(join(s, "operation.json"), "utf8"));
  } catch {
    return null;
  }
};
const alleTags = (i: Ergebnisse["info"]) => [...i.flaechen.map((f) => f.tag), ...i.kanten.map((e) => e.tag)];

// ── Ein wirklich voller Datenträger ──────────────────────────────────────────────────────────────────────────────
// Füllt den Datenträger unter `basis` bis zum letzten Byte – erst in großen Stücken, dann immer kleiner, zuletzt Byte für
// Byte: danach scheitert jede neue Datei mit Inhalt (ENOSPC vom Kernel), eine leere entsteht noch. `inodes`: dazu leere
// Dateien, bis auch keine mehr entsteht. Rückgabe: gibt den Platz wieder frei.
let fuellerNr = 0;
function fuellen(basis: string, inodes = false): () => void {
  const voll = (e: unknown) => (e as { code?: string }).code === "ENOSPC";
  const nr = fuellerNr++;
  const fueller = join(basis, `fueller-${nr}`);
  const fd = openSync(fueller, "w");
  try {
    for (const stueck of [1 << 20, 1 << 16, 1 << 12, 1]) {
      const b = Buffer.alloc(stueck, 0x55);
      for (;;) {
        try {
          writeSync(fd, b);
        } catch (e) {
          if (voll(e)) break;
          throw e;
        }
      }
    }
  } finally {
    closeSync(fd);
  }
  const leere: string[] = [];
  for (let i = 0; inodes; i++) {
    const d = join(basis, `leer-${nr}-${i}`);
    try {
      closeSync(openSync(d, "w"));
    } catch (e) {
      if (voll(e)) break;
      throw e;
    }
    leere.push(d);
  }
  return () => {
    for (const d of [fueller, ...leere]) rmSync(d, { force: true });
  };
}

// Die Fälle auf dem vollen Datenträger (läuft im Kindprozess „voll“, Sitzung auf dem tmpfs). Ausgangslage jedes Falls:
// drei gesicherte Würfel (Kante 10, 20, 30).
async function vollerDatentraeger(basis: string, fall: string): Promise<Record<string, unknown>> {
  const s = join(basis, "sitzung");
  mkdirSync(s);
  const aus: Record<string, unknown> = {};
  const erst = await hostProzess(s);
  const hs: number[] = [];
  for (const kante of [10, 20, 30]) hs.push((await erst.anfrage("primitiv", quader(kante))).koerper);
  await erst.anfrage("sichern", { handles: hs });
  const journalVorher = readFileSync(join(s, "journal.json"), "utf8");
  const dateienVorher = shapeDateien(s);
  const journalGleich = () => readFileSync(join(s, "journal.json"), "utf8") === journalVorher;
  aus.hs = hs;

  if (fall === "rechnen") {
    const platz = fuellen(basis);
    // Was nur rechnet, rechnet weiter – auch neue Körper (das Journal auf der Platte deckt ihre Nummern noch)
    aus.status = await code(erst.anfrage("status", {}));
    aus.messen = await volumenOder(erst, hs[1]);
    const neu = await ergebnis(erst.anfrage("primitiv", quader(5)));
    aus.neu = neu.ok ? await volumenOder(erst, neu.wert.koerper) : neu;
    const diff = await ergebnis(erst.anfrage("boolean", { art: "abziehen", ziel: hs[2], werkzeuge: [hs[0]] }));
    aus.boolean = diff.ok ? await volumenOder(erst, diff.wert.koerper) : diff;
    const stl = await ergebnis(erst.anfrage("exportieren", { format: "stl", handles: [hs[0]] }));
    aus.export = stl.ok ? stl.wert.daten.length > 0 : stl;
    const vorschau = await ergebnis(erst.anfrage("primitiv", quader(3)));
    // Aufräumen, das keinen gesicherten Körper aufgibt, muss nichts schreiben
    const lebend = [...hs, ...(neu.ok ? [neu.wert.koerper] : []), ...(diff.ok ? [diff.wert.koerper] : [])];
    aus.aufraeumen = await code(erst.anfrage("aufraeumen", { lebend }));
    aus.vorschauWeg = vorschau.ok ? await code(erst.anfrage("info", { handle: vorschau.wert.koerper })) : vorschau;
    // Was die Wiederherstellung braucht, scheitert ehrlich – und nichts Bisheriges leidet
    const ziel = neu.ok ? neu.wert.koerper : hs[0];
    aus.sichern = [await fehlerVon(erst.anfrage("sichern", { handles: [ziel] })), await fehlerVon(erst.anfrage("sichern", { handles: [ziel] }))];
    aus.freigeben = await fehlerVon(erst.anfrage("freigeben", { handles: [hs[0]] }));
    aus.nachFreigeben = await volumenOder(erst, hs[0]);
    aus.aufgeben = await fehlerVon(erst.anfrage("aufraeumen", { lebend: hs.slice(1) }));
    aus.nachAufgeben = await volumenOder(erst, hs[0]);
    aus.statusDanach = [...new Set(await Promise.all(Array.from({ length: 20 }, () => code(erst.anfrage("status", {})))))];
    aus.meldungen = [...erst.meldungen];
    aus.journalGleich = journalGleich();
    aus.dateienGleich = JSON.stringify(shapeDateien(s)) === JSON.stringify(dateienVorher);
    aus.reste = tmpReste(s);
    // Wieder Platz: Sichern gelingt und beendet die Störung; die nächste Störung wird wieder gemeldet
    platz();
    aus.sichernFrei = await code(erst.anfrage("sichern", { handles: [ziel] }));
    aus.journalNachFrei = Object.keys(journal(s).shapes).length;
    fuellen(basis);
    const neu2 = await ergebnis(erst.anfrage("primitiv", quader(4)));
    aus.wieder = { neu2: neu2.ok ? "ok" : neu2, sichern: neu2.ok ? await fehlerVon(erst.anfrage("sichern", { handles: [neu2.wert.koerper] })) : null };
    aus.meldungenZuletzt = erst.meldungen.map((m) => m.art);
    await erst.toeten();
  } else if (fall === "neustart" || fall === "neustart-inodes") {
    // Absturz auf voller Platte: vorher scheitert noch ein Sichern, dann kill -9
    const vorher = await Promise.all(hs.map((h) => erst.anfrage("info", { handle: h })));
    const neu = (await erst.anfrage("primitiv", quader(5))).koerper;
    const journalBeimAbsturz = readFileSync(join(s, "journal.json"), "utf8"); // der neue Körper hat die Grenze verschoben
    fuellen(basis, fall === "neustart-inodes");
    aus.leereDatei = (() => {
      try {
        writeFileSync(join(basis, "probe-leer"), "");
        rmSync(join(basis, "probe-leer"));
        return true;
      } catch {
        return false;
      }
    })();
    aus.sichernVorher = (await fehlerVon(erst.anfrage("sichern", { handles: [neu] })))?.code ?? "ok";
    await erst.toeten();
    const zweit = await hostProzess(s);
    aus.bereit = zweit.bereit;
    const nachher = await Promise.all(hs.map((h) => ergebnis(zweit.anfrage("info", { handle: h }))));
    aus.volumen = nachher.map((i) => (i.ok ? Math.round(i.wert.volumen * 1e6) / 1e6 : i.code));
    aus.tagsGleich = nachher.every((i, k) => i.ok && JSON.stringify(alleTags(i.wert)) === JSON.stringify(alleTags(vorher[k])));
    aus.quarantaene = quarantaene(s);
    aus.journalGleich = readFileSync(join(s, "journal.json"), "utf8") === journalBeimAbsturz;
    aus.dateienGleich = JSON.stringify(shapeDateien(s)) === JSON.stringify(dateienVorher);
    aus.marken = marken(s);
    aus.reste = tmpReste(s);
    aus.status = await code(zweit.anfrage("status", {}));
    // Neue Körper brauchen nach einem Neustart erst wieder einen Eintrag im Journal – ehrlich abgewiesen
    aus.neuerKoerper = await ergebnis(zweit.anfrage("primitiv", quader(6)));
    await zweit.toeten();
  } else if (fall === "marke") {
    // Der letzte Start starb beim Lesen von Körper 3 (die Marke liegt da). Die Quarantäne lässt sich nicht anlegen (dort
    // liegt eine Datei), und die Platte ist voll: das Journal lässt sich nicht neu schreiben und nennt Körper 3 weiter –
    // die Marke muss bleiben, sonst läse der nächste Start genau ihn wieder
    const hash = journal(s).shapes[hs[2]];
    aus.hash = hash;
    await erst.toeten();
    writeFileSync(join(s, `wiederherstellung-${hash}`), "");
    writeFileSync(join(s, "quarantaene"), "kein Ordner");
    const platz = fuellen(basis);
    const zweit = await hostProzess(s);
    aus.ersterStart = { bereit: zweit.bereit, marken: marken(s), journal: handlesIm(s) };
    await zweit.toeten();
    platz();
    const dritt = await hostProzess(s);
    aus.zweiterStart = { bereit: dritt.bereit, marken: marken(s), journal: handlesIm(s) };
    await dritt.toeten();
  } else if (fall === "vorrat") {
    // Neue Körper erst auf voller Platte (gedeckt nur durch den Vorrat), dann kill -9; der Neustart noch auf voller Platte,
    // danach wieder Platz: das nächste Teil muss hinter allem liegen, was der erste Host je vergab
    const alteTags = (await Promise.all(hs.map((h) => erst.anfrage("info", { handle: h })))).flatMap(alleTags);
    const platz = fuellen(basis);
    const neu: number[] = [];
    for (const kante of [5, 6]) neu.push((await erst.anfrage("primitiv", quader(kante))).koerper);
    const neueTags = (await Promise.all(neu.map((h) => erst.anfrage("info", { handle: h })))).flatMap(alleTags);
    aus.journalGleich = journalGleich();
    await erst.toeten();
    const zweit = await hostProzess(s);
    aus.bereit = zweit.bereit;
    aus.weg = await Promise.all(neu.map((h) => code(zweit.anfrage("info", { handle: h }))));
    platz();
    const danach = (await zweit.anfrage("primitiv", quader(7))).koerper;
    const danachTags = alleTags(await zweit.anfrage("info", { handle: danach }));
    aus.nummer = { hinter: danach > Math.max(...hs, ...neu), danach, bisher: [...hs, ...neu] };
    aus.tags = { hinter: Math.min(...danachTags) > Math.max(...alteTags, ...neueTags), doppelt: danachTags.filter((t) => alteTags.includes(t) || neueTags.includes(t)) };
    await zweit.toeten();
  } else throw new Error(`unbekannter Fall ${fall}`);
  return aus;
}

// ── Kindprozess „voll“: node scripts/kernhost-test.ts --kind voll <tmpfs> <fall> --kern=nativ ────────────────────────
// Läuft in eigenen Namensräumen; <tmpfs> ist dort ein kleines tmpfs, das nur dieser Prozess und seine Kinder sehen. Er
// treibt Host-Prozesse mit dem Sitzungsordner darauf und meldet als eine Zeile JSON, was geschah – nach dem Ende ist das
// tmpfs samt Inhalt weg.
if (process.argv[2] === "--kind" && process.argv[3] === "voll") {
  try {
    writeSync(1, `${JSON.stringify(await vollerDatentraeger(process.argv[4], process.argv[5]))}\n`);
  } finally {
    for (const k of prozesse) k.kill("SIGKILL");
  }
  process.exit(0);
}
const NAMENSRAEUME = process.platform === "linux" && spawnSync("unshare", ["--user", "--map-root-user", "--mount", "true"], { stdio: "ignore" }).status === 0;
const OHNE_NAMENSRAEUME = "  übersprungen: eigene Namensräume (unshare --user --mount) sind hier nicht erlaubt";
// Einen Fall auf einem eigenen tmpfs laufen lassen (Optionen von mount -t tmpfs) und seinen Bericht zurückgeben
function imVollen(fall: string, optionen = "size=1m") {
  const o = mkdtempSync(join(tmpdir(), "fw-kernhost-voll-"));
  ordner.push(o);
  const r = spawnSync("unshare", ["--user", "--map-root-user", "--mount", "sh", "-c", 'mount -t tmpfs -o "$1" tmpfs "$2" && exec "$3" "$4" --kind voll "$2" "$5" --kern=nativ', "sh", optionen, o, process.execPath, HIER, fall], { encoding: "utf8", timeout: 240_000 });
  assert.equal(r.status, 0, `Kindprozess „${fall}“ (${r.status ?? r.signal}): ${r.stderr}`);
  assert.deepEqual(readdirSync(o), [], "draußen ist vom tmpfs etwas zu sehen");
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!) as Record<string, unknown>;
}
const VOLL = "kein Platz mehr auf dem Datenträger (ENOSPC)";
const SICHERUNG_VOLL = `Die Absturz-Sicherung ließ sich nicht schreiben: ${VOLL}.`;
const ORDNER = "unter diesem Namen liegt ein Ordner (EISDIR)";
const KEIN_TEIL = (grund: string) => `Kein neues Teil möglich – die Absturz-Sicherung lässt sich nicht schreiben: ${grund}.`;
// Wie in electron/kernhost.mjs: der Vorrat über dem Zählerstand, den das Journal auf der Platte nennt, und das Ende des
// Zahlenbereichs – Nummern bis 2^32 − 2, Tags bis 2^32 − 3 (dort sagt schon der native Kern selbst ab: 2^32 − 3 ist der
// letzte Tag, den er vergibt, und der höchste, den sein lesen wieder annimmt). Die Absage am Ende des Tag-Bereichs lautet in
// Host und Kern gleich.
const VORRAT_HANDLES = 1 << 16;
const VORRAT_TAGS = 1 << 20;
const HANDLE_GRENZE = 0xffffffff;
const TAG_GRENZE = 0xfffffffe;
const TAGS_AUFGEBRAUCHT = "Die Nummern für Flächen und Kanten sind aufgebraucht – dieses Teil lässt sich nicht weiter bearbeiten.";
const NUMMERN_AUFGEBRAUCHT = "Die Nummern für neue Teile sind aufgebraucht – bitte das Projekt speichern und Formwerk neu starten.";
const linie = (x = 0): Anfragen["kurve"] => ({ def: { art: "linie", a: [x, 0, 0], b: [x, 1, 0] } });
type Ausgang<T> = { ok: true; wert: T } | { ok: false; code: string | null; text: string };

await test("Abgeschottet (eigener Prozess): kein Prozessstart, kein Netz, kein Verbinden mit lokalen Diensten, keine Datagramme, keine Signale nach außen, keine Dateirechte, Schreiben nur in Sitzung, Berichte und den eigenen Temp-Ordner, Lesen nur dort und bei System und Programm – der Kern rechnet und exportiert weiter, STL über die Zwischendatei, die danach weg ist", async () => {
  const { s } = neueSitzung();
  const h = await hostProzess(s);
  try {
    const a = h.abschottung!;
    // Ältere Kernel ohne TSYNC: Landlock gilt dann nur für die Threads, die nach dem Abschotten entstehen (die Rechen-Threads)
    assert.deepEqual([a.noNewPrivs, a.seccomp, (a.fehler ?? []).filter((f) => !f.startsWith("Landlock ohne TSYNC"))], [true, true, []]);
    assert.deepEqual(a.probe, { prozess: "gesperrt", netz: "gesperrt", verbinden: "gesperrt", datagramm: "gesperrt", signal: "gesperrt", prozessinfo: "gesperrt", rechte: "gesperrt", schreiben: "gesperrt", lesen: "gesperrt" });
    assert.equal(a.lesen, true, "Lesen nicht beschränkt");
    assert.ok((a.landlock ?? 0) >= 1, "ohne Landlock");
    const status = readFileSync(`/proc/${h.kind.pid}/status`, "utf8");
    assert.match(status, /NoNewPrivs:\s+1/);
    assert.match(status, /Seccomp:\s+2/);
    const q = (await h.anfrage("primitiv", quader(10))).koerper;
    assert.equal((await h.anfrage("exportieren", { format: "stl", handles: [q] })).daten.byteLength, 84 + 12 * 50);
    assert.ok((await h.anfrage("exportieren", { format: "step", handles: [q] })).daten.byteLength > 1000);
    const temp = readdirSync(tmpdir()).filter((n) => n.startsWith(`formwerk-kern-${h.kind.pid}-`));
    assert.equal(temp.length, 1, "eigener Temp-Ordner");
    assert.deepEqual(readdirSync(join(tmpdir(), temp[0]!)), [], "Zwischendatei blieb liegen");
  } finally {
    await h.toeten();
  }
});

await test("Unbeschädigt: der Neustart stellt alle gesicherten Körper wieder her, nichts verloren, keine Quarantäne, keine Marke bleibt liegen", async () => {
  const { s, hs } = await sitzung();
  const lauf = await portKernStarten("nativ", { ordner: s });
  assert.deepEqual([lauf.bereit?.wiederhergestellt, lauf.bereit?.verloren, lauf.bereit?.journalVerloren], [3, [], false]);
  assert.deepEqual(await Promise.all(hs.map((h) => volumen(lauf, h))), [1000, 8000, 27000]);
  assert.deepEqual(quarantaene(s), []);
  assert.deepEqual(marken(s), []);
  await lauf.beenden();
});

for (const [was, schaden] of [
  ["Shape-Datei beschädigt (Prüfsumme stimmt nicht)", (s: string, hash: string) => writeFileSync(join(s, `${hash}.brep`), Buffer.concat([readFileSync(join(s, `${hash}.brep`)), Buffer.from("x")]))],
  ["Shape-Datei fehlt", (s: string, hash: string) => rmSync(join(s, `${hash}.brep`))],
  ["Tag-Datei fehlt", (s: string, hash: string) => rmSync(join(s, `${hash}.tags.json`))],
  ["Tag-Datei ist kein JSON", (s: string, hash: string) => writeFileSync(join(s, `${hash}.tags.json`), "{")],
] as [string, (s: string, hash: string) => void][]) {
  await test(`${was}: der Host startet, dieser eine Körper fehlt, die anderen leben; Beschädigtes liegt in der Quarantäne`, async () => {
    const { s, hs, j } = await sitzung();
    const hash = j.shapes[hs[1]];
    schaden(s, hash);
    const lauf = await portKernStarten("nativ", { ordner: s }); // früher: Fehler beim Start, jedes Mal wieder
    assert.deepEqual([lauf.bereit?.wiederhergestellt, lauf.bereit?.verloren, lauf.bereit?.journalVerloren], [2, [hs[1]], false]);
    assert.deepEqual([await volumen(lauf, hs[0]), await volumen(lauf, hs[2])], [1000, 27000]);
    assert.equal(await code(lauf.kern.anfrage("info", { handle: hs[1] })), "nicht_gefunden");
    assert.ok(quarantaene(s).every((x) => x.startsWith(hash)) && quarantaene(s).length >= 1, JSON.stringify(quarantaene(s)));
    assert.deepEqual(Object.keys(journal(s).shapes).map(Number).sort(), [hs[0], hs[2]], "das Journal nennt den verlorenen Körper nicht mehr");
    // Die Nummer des verlorenen Körpers wird nie neu vergeben
    const neu = (await lauf.kern.anfrage("primitiv", quader(5))).koerper;
    assert.ok(neu > Math.max(...hs), `neues Handle ${neu} über ${Math.max(...hs)}`);
    await lauf.beenden();
    // und der nächste Start ist wieder ganz ruhig
    const noch = await portKernStarten("nativ", { ordner: s });
    assert.deepEqual([noch.bereit?.wiederhergestellt, noch.bereit?.verloren], [2, []]);
    await noch.beenden();
  });
}

await test("Der Kern lehnt die Daten eines Shapes ab (Prüfsumme stimmt): nur dieser Körper fehlt", async () => {
  const { s, hs, j } = await sitzung();
  // Unsinn mit passender Prüfsumme – das Journal zeigt darauf, der Kern kann es nicht lesen
  const daten = Buffer.from("das ist kein BRep");
  const tags = readFileSync(join(s, `${j.shapes[hs[0]]}.tags.json`), "utf8");
  const hash = createHash("sha256").update(daten).update(tags).digest("hex");
  writeFileSync(join(s, `${hash}.brep`), daten);
  writeFileSync(join(s, `${hash}.tags.json`), tags);
  writeFileSync(join(s, "journal.json"), JSON.stringify({ ...j, shapes: { ...j.shapes, [hs[0]]: hash } }));
  const lauf = await portKernStarten("nativ", { ordner: s });
  assert.deepEqual([lauf.bereit?.wiederhergestellt, lauf.bereit?.verloren], [2, [hs[0]]]);
  assert.deepEqual([await volumen(lauf, hs[1]), await volumen(lauf, hs[2])], [8000, 27000]);
  await lauf.beenden();
});

await test("Marke vom letzten Start (der Host starb beim Lesen genau dieses Shapes): er wird nicht noch einmal gelesen", async () => {
  const { s, hs, j } = await sitzung();
  writeFileSync(join(s, "wiederherstellung.json"), JSON.stringify({ hash: j.shapes[hs[2]] }));
  const lauf = await portKernStarten("nativ", { ordner: s });
  assert.deepEqual([lauf.bereit?.wiederhergestellt, lauf.bereit?.verloren], [2, [hs[2]]]);
  assert.equal(existsSync(join(s, "wiederherstellung.json")), false, "die Marke ist nach dem Start weg");
  assert.deepEqual([await volumen(lauf, hs[0]), await volumen(lauf, hs[1])], [1000, 8000]);
  await lauf.beenden();
});

await test("Marke als leere Datei mit der Prüfsumme im Namen (so entsteht sie auch auf einer vollen Platte): der Shape wird nicht noch einmal gelesen, die Marke ist nach dem Start weg", async () => {
  const { s, hs, j } = await sitzung();
  writeFileSync(join(s, `wiederherstellung-${j.shapes[hs[2]]}`), "");
  const lauf = await portKernStarten("nativ", { ordner: s });
  assert.deepEqual([lauf.bereit?.wiederhergestellt, lauf.bereit?.verloren], [2, [hs[2]]]);
  assert.deepEqual(marken(s), [], "eine Marke liegt nach dem Start noch da");
  assert.deepEqual([await volumen(lauf, hs[0]), await volumen(lauf, hs[1])], [1000, 8000]);
  assert.deepEqual(handlesIm(s), [hs[0], hs[1]]);
  await lauf.beenden();
});

await test("Absturz beim Lesen eines gesicherten Körpers (echtes SIGKILL, während der Host seine Daten liest – ein Haken nur in diesem Test, bei jedem Start): vorher liegt die Marke mit genau seiner Prüfsumme, der nächste Start lässt genau ihn aus und kommt bis „bereit“, danach ist die Marke weg; die anderen Körper kommen zurück", async () => {
  const { s, hs, j } = await sitzung();
  const hash = j.shapes[hs[1]];
  const abschuss = { FW_TEST_ABSCHUSS: `lesen:${hash}` };
  await assert.rejects(hostProzess(s, abschuss), /endete vor „bereit“ \(SIGKILL\)/, "der Haken traf nicht das Lesen");
  assert.deepEqual(marken(s), [`wiederherstellung-${hash}`], "die Marke fehlt oder trägt einen anderen Namen");
  assert.deepEqual(journal(s), j, "das Journal hat sich geändert");
  const zweit = await hostProzess(s, abschuss);
  try {
    assert.deepEqual([zweit.bereit.wiederhergestellt, zweit.bereit.verloren, zweit.bereit.journalVerloren], [2, [hs[1]], false]);
    assert.deepEqual(marken(s), [], "die Marke liegt nach dem Start noch da");
    assert.deepEqual(handlesIm(s), [hs[0], hs[2]], "das Journal nennt den Körper noch");
    assert.deepEqual([await volumenVon(zweit, hs[0]), await volumenVon(zweit, hs[2])], [1000, 27000]);
  } finally {
    await zweit.toeten();
  }
  // und der nächste Start ist ruhig, auch mit dem Haken (die Daten liest niemand mehr)
  const dritt = await hostProzess(s, abschuss);
  assert.deepEqual([dritt.bereit.wiederhergestellt, dritt.bereit.verloren], [2, []]);
  await dritt.toeten();
});

for (const [was, inhalt] of [
  ["kein JSON", "{\"next\":7,"],
  ["falsche Form", "{\"next\":\"sieben\",\"shapes\":[]}"],
  ["leer", ""],
  // Zähler, die kein Host schreibt: ein Tag-Stand jenseits dessen, was der native Kern zurückliest, oder einer, der keine
  // Zahl ist (an ihm endete der Host früher beim Start – bei jedem Start wieder)
  ["Tag-Stand hinter dem Ende des Tag-Bereichs", "{\"next\":7,\"tagNext\":4294967295,\"shapes\":{}}"],
  ["Tag-Stand keine Zahl", "{\"next\":7,\"tagNext\":\"neun\",\"shapes\":{}}"],
  // ein gesicherter Körper mit der Nummer 2^32 − 1: der nächste Zähler läge hinter dem Zahlenbereich
  ["Nummer am Ende des Zahlenbereichs", `{"next":7,"tagNext":9,"shapes":{"4294967295":"${"a".repeat(64)}"}}`],
] as const) {
  await test(`Journal unlesbar (${was}): der Host startet leer, alte Handles gibt es nicht mehr, neue kommen aus einem eigenen Zahlenblock`, async () => {
    const { s, hs } = await sitzung();
    writeFileSync(join(s, "journal.json"), inhalt);
    const lauf = await portKernStarten("nativ", { ordner: s });
    assert.deepEqual([lauf.bereit?.wiederhergestellt, lauf.bereit?.verloren, lauf.bereit?.journalVerloren], [0, [], true]);
    for (const h of hs) assert.equal(await code(lauf.kern.anfrage("info", { handle: h })), "nicht_gefunden");
    const q = quarantaene(s);
    assert.ok(q.includes("journal.json") && q.filter((x) => x.endsWith(".brep")).length === 3 && q.filter((x) => x.endsWith(".tags.json")).length === 3, JSON.stringify(q));
    const neu = (await lauf.kern.anfrage("primitiv", quader(5))).koerper;
    assert.ok(neu >= 0x40000000 && neu <= 0xffffffff, `neues Handle ${neu} im oberen Block`);
    assert.equal(await volumen(lauf, neu), 125);
    // Tags ebenfalls aus dem oberen Block: alte Tag-Nummern in der Oberfläche treffen nichts Neues
    const i = await lauf.kern.anfrage("info", { handle: neu });
    assert.ok(i.flaechen.every((f: { tag: number }) => f.tag >= 0x40000000));
    await lauf.kern.anfrage("sichern", { handles: [neu] });
    await lauf.beenden();
    const noch = await portKernStarten("nativ", { ordner: s });
    assert.deepEqual([noch.bereit?.wiederhergestellt, noch.bereit?.verloren, noch.bereit?.journalVerloren], [1, [], false], "ab jetzt wieder ein gültiges Journal");
    assert.equal(await volumen(noch, neu), 125);
    await noch.beenden();
  });
}

await test("Journal mit einer „Prüfsumme“, die keine ist (Pfad nach außen, kein Hex, Zahl, Großbuchstaben, zu lang): das Journal gilt als unlesbar – keine Datei außerhalb des Sitzungsordners wird berührt", async () => {
  const faelle: [string, (opfer: string) => unknown][] = [
    ["Pfad nach außen", (opfer) => `../${opfer}`],
    ["kein Hex", () => "abc"],
    ["eine Zahl", () => 12345],
    ["Großbuchstaben", () => "A".repeat(64)],
    ["65 Zeichen", () => "a".repeat(65)],
  ];
  for (const [was, hashVon] of faelle) {
    const { s, hs, j } = await sitzung();
    // eine Datei außerhalb der Sitzung, auf die der „Hash“ im Journal zeigen würde
    const opfer = `fw-opfer-${process.pid}-${Date.now()}`;
    const aussen = [join(s, "..", `${opfer}.brep`), join(s, "..", `${opfer}.tags.json`)];
    writeFileSync(aussen[0], "fremde Datei");
    writeFileSync(aussen[1], "{}");
    try {
      writeFileSync(join(s, "journal.json"), JSON.stringify({ ...j, shapes: { ...j.shapes, [hs[0]]: hashVon(opfer) } }));
      const lauf = await portKernStarten("nativ", { ordner: s });
      assert.deepEqual([lauf.bereit?.journalVerloren, lauf.bereit?.wiederhergestellt, lauf.bereit?.verloren], [true, 0, []], was);
      await lauf.beenden();
      assert.deepEqual(aussen.map((d) => existsSync(d)), [true, true], `${was}: die Datei außerhalb des Sitzungsordners wurde angefasst`);
      assert.equal(readFileSync(aussen[0], "utf8"), "fremde Datei", was);
    } finally {
      for (const d of aussen) rmSync(d, { force: true });
    }
  }
});

await test("Journal, dessen „next“ hinter den vorhandenen Nummern liegt (auch hinter der eines verlorenen Körpers): neue Handles kollidieren mit keinem – weder mit einem wiederhergestellten noch mit einem verlorenen", async () => {
  const { s, hs, j } = await sitzung();
  // next zurückgesetzt; Körper 3 ist zudem beschädigt (verloren), seine Nummer darf nie wiederkommen
  writeFileSync(join(s, "journal.json"), JSON.stringify({ ...j, next: 1 }));
  rmSync(join(s, `${j.shapes[hs[2]]}.brep`));
  const lauf = await portKernStarten("nativ", { ordner: s });
  assert.deepEqual([lauf.bereit?.wiederhergestellt, lauf.bereit?.verloren, lauf.bereit?.journalVerloren], [2, [hs[2]], false]);
  const neu = (await lauf.kern.anfrage("primitiv", quader(5))).koerper;
  assert.ok(neu > Math.max(...hs), `neues Handle ${neu} nicht hinter ${Math.max(...hs)}`);
  assert.deepEqual([await volumen(lauf, hs[0]), await volumen(lauf, hs[1]), await volumen(lauf, neu)], [1000, 8000, 125], "die wiederhergestellten Körper sind nicht überschrieben");
  await lauf.beenden();
});

await test("Grenze im Journal: genau Zählerstand plus Vorrat (2^16 Nummern, 2^20 Tags), auch nach einem Start mit hohem Tag-Stand; kurz vor dem Ende des Zahlenbereichs steht sie genau an seinem Ende – nie dahinter, nie unter dem Zählerstand –, und der nächste Start liest das Journal und stellt alles wieder her", async () => {
  // Ein Journal mit einem Tag-Stand deutlich über 1: zählte der Vorrat vom Stand beim Start statt vom Zähler, fiele es auf
  const { s } = neueSitzung();
  writeFileSync(join(s, "journal.json"), JSON.stringify({ next: 40, tagNext: 0x5000000, shapes: {} }));
  const lauf = await portKernStarten("nativ", { ordner: s });
  const h = (await lauf.kern.anfrage("primitiv", quader(2))).koerper;
  const tags = alleTags(await lauf.kern.anfrage("info", { handle: h }));
  assert.deepEqual([h, Math.min(...tags)], [40, 0x5000000], "der Start beginnt bei der Grenze");
  assert.deepEqual([journal(s).next, journal(s).tagNext], [h + 1 + VORRAT_HANDLES, Math.max(...tags) + 1 + VORRAT_TAGS], "Grenze = Zählerstand + Vorrat");
  await lauf.beenden();
  // Kurz vor dem Ende: Zählerstand + Vorrat läge dahinter
  const ende = neueSitzung();
  writeFileSync(join(ende.s, "journal.json"), JSON.stringify({ next: HANDLE_GRENZE - 100, tagNext: TAG_GRENZE - 1000, shapes: {} }));
  const vorn = await portKernStarten("nativ", { ordner: ende.s });
  const g = (await vorn.kern.anfrage("primitiv", quader(3))).koerper;
  const gTags = alleTags(await vorn.kern.anfrage("info", { handle: g }));
  assert.deepEqual([g, Math.min(...gTags), Math.max(...gTags)], [HANDLE_GRENZE - 100, TAG_GRENZE - 1000, TAG_GRENZE - 1000 + 17]);
  assert.deepEqual([journal(ende.s).next, journal(ende.s).tagNext], [HANDLE_GRENZE, TAG_GRENZE], "die Grenze steht nicht genau am Ende des Zahlenbereichs");
  await vorn.kern.anfrage("sichern", { handles: [g] });
  await vorn.beenden();
  const danach = await portKernStarten("nativ", { ordner: ende.s });
  assert.deepEqual([danach.bereit?.wiederhergestellt, danach.bereit?.verloren, danach.bereit?.journalVerloren], [1, [], false], "das Journal ist beim nächsten Start nicht lesbar");
  assert.deepEqual(alleTags(await danach.kern.anfrage("info", { handle: g })), gTags);
  await danach.beenden();
});

await test("Ende des Zahlenbereichs bei gesunder Platte (Journal kurz davor): Teile entstehen bis zur letzten Nummer bzw. bis zum letzten Tag, den der native Kern zurückliest – danach sagt der Host ab, statt überzulaufen: klare Meldung, keine Nummer verbraucht, nichts bleibt im Rechner liegen; Sichern geht weiter, und der nächste Start bringt das Gesicherte mit seinen Tags zurück und sagt ebenso ab", async () => {
  // Nummern: die letzten beiden
  const a = neueSitzung();
  writeFileSync(join(a.s, "journal.json"), JSON.stringify({ next: HANDLE_GRENZE - 2, tagNext: 100, shapes: {} }));
  const h = await hostProzess(a.s);
  try {
    const letzte = [(await h.anfrage("primitiv", quader(1))).koerper, (await h.anfrage("primitiv", quader(2))).koerper];
    assert.deepEqual(letzte, [HANDLE_GRENZE - 2, HANDLE_GRENZE - 1]);
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(await fehlerVon(h.anfrage("primitiv", quader(3))), { code: "geometrie_fehlgeschlagen", text: NUMMERN_AUFGEBRAUCHT }, `Absage ${i + 1}`);
      assert.equal((await h.anfrage("status", {})).handles, 2, "die Absage hinterlässt eine Nummer");
      assert.deepEqual(await h.anfrage("aufraeumen", { lebend: letzte }), { freigegeben: 0, verbleibend: 2 }, "die Absage hinterlässt etwas im Rechner");
    }
    assert.equal(journal(a.s).next, HANDLE_GRENZE);
    assert.equal(await code(h.anfrage("sichern", { handles: letzte })), "ok");
  } finally {
    await h.toeten();
  }
  const a2 = await hostProzess(a.s);
  try {
    assert.deepEqual([a2.bereit.wiederhergestellt, a2.bereit.verloren, a2.bereit.journalVerloren], [2, [], false]);
    assert.deepEqual(await fehlerVon(a2.anfrage("primitiv", quader(3))), { code: "geometrie_fehlgeschlagen", text: NUMMERN_AUFGEBRAUCHT });
  } finally {
    await a2.toeten();
  }
  // Tags: ein Würfel (18 Tags) und eine Linie (1 Tag) passen noch, die Linie bekommt den letzten Tag. Danach sagt der native
  // Kern selbst ab, für Linie und Würfel; die Sicherung im Host dahinter prüft der nächste Fall mit einem Ersatz-Kern
  const b = neueSitzung();
  writeFileSync(join(b.s, "journal.json"), JSON.stringify({ next: 1, tagNext: TAG_GRENZE - 19, shapes: {} }));
  const t = await hostProzess(b.s);
  let vorher: number[][] = [];
  let teile: number[] = [];
  try {
    teile = [(await t.anfrage("primitiv", quader(1))).koerper, (await t.anfrage("kurve", linie())).kurve];
    vorher = [alleTags(await t.anfrage("info", { handle: teile[0] })), (await t.anfrage("schreiben", { handle: teile[1], format: "brep-bin" })).kantenTags];
    assert.deepEqual([Math.min(...vorher[0]), Math.max(...vorher[0]), vorher[1]], [TAG_GRENZE - 19, TAG_GRENZE - 2, [TAG_GRENZE - 1]]);
    for (const neu of [() => t.anfrage("kurve", linie(1)), () => t.anfrage("primitiv", quader(2)), () => t.anfrage("kurve", linie(2))]) {
      assert.deepEqual(await fehlerVon(neu()), { code: "geometrie_fehlgeschlagen", text: TAGS_AUFGEBRAUCHT });
      assert.equal((await t.anfrage("status", {})).handles, 2, "die Absage hinterlässt eine Nummer");
      assert.deepEqual(await t.anfrage("aufraeumen", { lebend: teile }), { freigegeben: 0, verbleibend: 2 }, "die Absage hinterlässt etwas im Rechner");
    }
    assert.equal(await code(t.anfrage("sichern", { handles: teile })), "ok", "Sichern am Ende des Tag-Bereichs");
    assert.equal(journal(b.s).tagNext, TAG_GRENZE, "die Grenze im Journal");
  } finally {
    await t.toeten();
  }
  const t2 = await hostProzess(b.s);
  try {
    assert.deepEqual([t2.bereit.wiederhergestellt, t2.bereit.verloren, t2.bereit.journalVerloren], [2, [], false], "das Gesicherte kommt nicht zurück – auch nicht das Teil mit dem letzten Tag");
    assert.deepEqual([alleTags(await t2.anfrage("info", { handle: teile[0] })), (await t2.anfrage("schreiben", { handle: teile[1], format: "brep-bin" })).kantenTags], vorher);
    assert.deepEqual(await fehlerVon(t2.anfrage("kurve", linie(3))), { code: "geometrie_fehlgeschlagen", text: TAGS_AUFGEBRAUCHT });
  } finally {
    await t2.toeten();
  }
});

// Die Tag-Prüfung des Hosts sichert gegen einen Kern, der nicht zu den Quellen passt (etwa einen älteren, der den Tag
// 2^32 − 2 noch vergibt): mit dem passenden ist sie unerreichbar, denn der sagt schon selbst ab. Der Ersatz-Kern ist der
// echte native Kern, der dem Host einen um eins höheren Tag-Zählerstand meldet – für den Host zählt er einen Tag weiter.
await test("Tag-Sicherung im Host (Ersatz-Kern, der einen Tag weiter zählt als der passende): wo der Kern nicht mehr selbst absagt, tut es der Host – mit den Worten des Kerns, ohne eine Nummer zu verbrauchen, nichts bleibt im Rechner, das Journal bleibt, wie es war; Sichern geht weiter", async () => {
  const { basis, s } = neueSitzung();
  const echt = process.env.FW_ADDON_PATH ?? fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
  const ersatz = join(basis, "ersatz-kern.cjs");
  writeFileSync(ersatz, [
    `const { Kernel: Echt } = require(${JSON.stringify(echt)});`,
    "exports.Kernel = class {",
    "  constructor() { this.k = new Echt(); }",
    "  anfrage(art, daten) { return this.k.anfrage(art, daten); }",
    "  anfrageAsync(art, daten, abbruch) { return this.k.anfrageAsync(art, daten, abbruch); }",
    "  verwerfen(...bereich) { return this.k.verwerfen(...bereich); }",
    "  tagZaehler(...n) { return (n.length ? this.k.tagZaehler(Math.max(1, n[0] - 1)) : this.k.tagZaehler()) + 1; }",
    "};",
  ].join("\n"));
  writeFileSync(join(s, "journal.json"), JSON.stringify({ next: 1, tagNext: TAG_GRENZE - 19, shapes: {} }));
  // hostProzess nimmt das Addon aus FW_ADDON_PATH – für diesen einen Start der Ersatz-Kern
  const addonVorher = process.env.FW_ADDON_PATH;
  process.env.FW_ADDON_PATH = ersatz;
  let h: HostProzess;
  try {
    h = await hostProzess(s);
  } finally {
    if (addonVorher === undefined) delete process.env.FW_ADDON_PATH;
    else process.env.FW_ADDON_PATH = addonVorher;
  }
  try {
    // Würfel (18 Tags) und Linie: danach steht der Zähler für den Host genau am Ende des Bereichs
    const teile = [(await h.anfrage("primitiv", quader(1))).koerper, (await h.anfrage("kurve", linie())).kurve];
    const journalVorher = readFileSync(join(s, "journal.json"), "utf8");
    // Die nächste Linie nimmt der Kern noch an – sein Zählerstand stünde danach hinter dem Bereich
    assert.deepEqual(await fehlerVon(h.anfrage("kurve", linie(1))), { code: "geometrie_fehlgeschlagen", text: TAGS_AUFGEBRAUCHT });
    assert.equal((await h.anfrage("status", {})).handles, 2, "die Absage hinterlässt eine Nummer");
    assert.deepEqual(await h.anfrage("aufraeumen", { lebend: teile }), { freigegeben: 0, verbleibend: 2 }, "die Absage hinterlässt etwas im Rechner");
    assert.equal(readFileSync(join(s, "journal.json"), "utf8"), journalVorher, "die Absage hat das Journal geändert");
    assert.equal(await code(h.anfrage("sichern", { handles: teile })), "ok", "Sichern nach der Absage");
    assert.deepEqual([journal(s).next, journal(s).tagNext], [Math.max(...teile) + 1 + VORRAT_HANDLES, TAG_GRENZE], "die Absage hat eine Nummer verbraucht");
  } finally {
    await h.toeten();
  }
});

await test("Nach einem Journalverlust (neue Handles im oberen Zahlenblock, äußere und innere Nummer verschieden): Rundung, Fase, Flächen-Versatz und Schale treffen den richtigen Körper", async () => {
  const { s } = await sitzung();
  writeFileSync(join(s, "journal.json"), "{");
  const lauf = await portKernStarten("nativ", { ordner: s });
  const w = (await lauf.kern.anfrage("primitiv", quader(10))).koerper;
  assert.ok(w >= 0x40000000, `Handle ${w} liegt nicht im oberen Block – die Nummern wären gleich`);
  const i = await lauf.kern.anfrage("info", { handle: w });
  const kante = [i.kanten[0].tag], flaeche = [i.flaechen[0].tag];
  const rund = await lauf.kern.anfrage("rundung", { koerper: w, kanten: kante, radius: 1 });
  assert.equal(Math.round((await volumen(lauf, rund.koerper)) * 1e3) / 1e3, Math.round((1000 - (1 - Math.PI / 4) * 10) * 1e3) / 1e3, "Rundung: Kante r 1 nimmt (1 − π/4)·10 mm³");
  const fase = await lauf.kern.anfrage("fase", { koerper: w, kanten: kante, breite: 1 });
  assert.equal(await volumen(lauf, fase.koerper), 995, "Fase 1 mm an einer Kante nimmt 5 mm³");
  const versetzt = await lauf.kern.anfrage("flaechenVersetzen", { koerper: w, flaechen: flaeche, abstand: 1 });
  assert.equal(await volumen(lauf, versetzt.koerper), 1100, "eine Fläche um 1 mm nach außen: 10 × 10 × 11");
  const schale = await lauf.kern.anfrage("schale", { koerper: w, offen: flaeche, dicke: 1, richtung: "innen" });
  assert.equal(await volumen(lauf, schale.koerper), 424, "oben offener Würfel, Wand 1 mm: 1000 − 8 × 8 × 9");
  assert.equal(await volumen(lauf, w), 1000, "der Ausgangskörper bleibt unverändert");
  await lauf.beenden();
});

// Die Testanfrage „test_haengen“ des nativen Kerns (hängt die angegebene Zeit, e2e/kern-ausfall.spec.ts) lässt der Host
// nur mit dem Testschalter durch – sonst bleibt sie eine unbekannte Anfrage wie jede andere
await test("Testanfrage: ohne Testschalter weist der Host sie als unbekannt ab, mit Schalter kommt sie beim Kern an", async () => {
  const { s } = neueSitzung();
  type Lauf = Awaited<ReturnType<typeof portKernStarten>>;
  const fragen = (lauf: Lauf) => (lauf.kern.anfrage as unknown as (art: string, daten: object) => Promise<unknown>)("test_haengen", { sekunden: 0.05 });
  delete process.env.FORMWERK_KERN_TESTHAKEN;
  const ohne = await portKernStarten("nativ", { ordner: s });
  const e = (await fragen(ohne).then(() => null, (x: unknown) => x)) as { code?: string; text?: string; message?: string } | null;
  assert.equal(e?.code, "nicht_unterstuetzt");
  assert.match(e?.text ?? e?.message ?? "", /Kern-Host kennt die Anfrage/, "die Absage kommt vom Host, nicht vom Kern");
  assert.equal(await volumen(ohne, (await ohne.kern.anfrage("primitiv", quader(2))).koerper), 8, "der Host arbeitet danach weiter");
  await ohne.beenden();
  process.env.FORMWERK_KERN_TESTHAKEN = "1";
  try {
    const mit = await portKernStarten("nativ", { ordner: s });
    // der Kern selbst antwortet (nach kurzem Hängen mit seinem Fehler): die Anfrage kam an
    assert.equal(await code(fragen(mit)), "geometrie_fehlgeschlagen");
    await mit.beenden();
  } finally {
    delete process.env.FORMWERK_KERN_TESTHAKEN;
  }
});

await test("Absturz-Berichte der Tests bleiben in ihrem eigenen temporären Ordner (neben der Sitzung) und gehen am Ende mit weg – nicht in den gemeinsamen Temp-Ordner", async () => {
  const { basis, s } = neueSitzung();
  const lauf = await portKernStarten("nativ", { ordner: s });
  assert.equal(await code(lauf.kern.anfrage("info", { handle: 4242 })), "nicht_gefunden"); // abgewiesen: der Host legt einen Bericht ab
  await lauf.beenden();
  const berichte = existsSync(join(basis, "kern-repros")) ? readdirSync(join(basis, "kern-repros")) : [];
  assert.equal(berichte.filter((b) => b.startsWith("fehler-")).length, 1, `Berichte neben der Sitzung: ${JSON.stringify(berichte)}`);
  assert.equal(existsSync(join(tmpdir(), "kern-repros", berichte[0])), false, "der Bericht liegt im gemeinsamen Temp-Ordner");
  assert.ok(ordner.includes(basis), "der Ordner wird am Ende nicht aufgeräumt");
});

await test("Reste abgebrochener Schreibvorgänge (journal.json.tmp, operation.json.tmp, halbe Shape-Dateien): der Start räumt sie weg, fremde Dateien bleiben", async () => {
  const { s, hs } = await sitzung();
  const hash = "a".repeat(64);
  for (const rest of ["journal.json.tmp", "operation.json.tmp", `${hash}.brep.tmp`, `${hash}.tags.json.tmp`]) writeFileSync(join(s, rest), "halb");
  writeFileSync(join(s, "notiz.tmp"), "fremd");
  writeFileSync(join(s, "besitzer.json"), "{}");
  const lauf = await portKernStarten("nativ", { ordner: s });
  assert.deepEqual([lauf.bereit?.wiederhergestellt, lauf.bereit?.verloren], [3, []]);
  assert.deepEqual(tmpReste(s), ["notiz.tmp"]);
  assert.equal(readFileSync(join(s, "besitzer.json"), "utf8"), "{}");
  assert.deepEqual(await Promise.all(hs.map((h) => volumen(lauf, h))), [1000, 8000, 27000]);
  await lauf.beenden();
});

await test("Absturz-Bericht nicht schreibbar (unter seinem Temp-Namen liegt ein Ordner) oder nicht ablegbar (wo die Berichte hingehören, liegt eine Datei): jede Anfrage läuft trotzdem, der Host lebt weiter, kein Bericht bleibt im Sitzungsordner liegen – einmal ein Hinweis, nicht bei jeder Anfrage; auch der Start übersteht einen Bericht, der sich nicht ablegen lässt", async () => {
  // Der Bericht vor jeder Anfrage lässt sich nicht schreiben
  const a = await sitzung();
  mkdirSync(join(a.s, "operation.json.tmp"));
  const h = await hostProzess(a.s);
  try {
    for (let i = 0; i < 5; i++) assert.equal(await code(h.anfrage("status", {})), "ok", "Zustand");
    assert.equal(await volumenVon(h, a.hs[0]), 1000);
    const neu = (await h.anfrage("primitiv", quader(6))).koerper;
    assert.equal(await code(h.anfrage("sichern", { handles: [neu] })), "ok", "Sichern braucht den Bericht nicht");
    assert.deepEqual(handlesIm(a.s), [...a.hs, neu]);
    assert.equal(await code(h.anfrage("info", { handle: 4242 })), "nicht_gefunden");
    assert.deepEqual(h.meldungen.map((m) => [m.art, m.code]), [["diagnose", "EISDIR"]]);
  } finally {
    await h.toeten();
  }
  // Der Bericht einer abgewiesenen Anfrage lässt sich nicht ablegen
  const b = await sitzung();
  // Der Host legt den Ordner beim Start an (die Abschottung braucht ihn vorher) – hier liegt an seiner Stelle eine Datei
  rmSync(join(b.basis, "kern-repros"), { recursive: true, force: true });
  writeFileSync(join(b.basis, "kern-repros"), "kein Ordner");
  const k = await hostProzess(b.s);
  try {
    assert.equal(await code(k.anfrage("info", { handle: 4242 })), "nicht_gefunden"); // früher: der Host endete hier
    assert.equal(await code(k.anfrage("info", { handle: 4243 })), "nicht_gefunden");
    // Gleich nach der Absage: der Host räumt den Bericht einer gescheiterten Anfrage weg, bevor er antwortet. (Den Bericht
    // einer gelungenen Anfrage räumt er erst nach der Antwort weg – er deckt auch das Senden ab –, nach „status“ wäre das
    // ein Wettlauf.)
    assert.equal(existsSync(join(b.s, "operation.json")), false, "der Bericht liegt im Sitzungsordner – er gälte beim nächsten Start als Absturz");
    assert.equal(await code(k.anfrage("status", {})), "ok", "der Host läuft weiter");
    assert.deepEqual(k.meldungen.map((m) => [m.art, m.code]), [["diagnose", "EEXIST"]]);
  } finally {
    await k.toeten();
  }
  // Start mit dem Bericht eines Absturzes, der sich nicht ablegen lässt: früher endete der Host beim Start – jedes Mal
  writeFileSync(join(b.s, "operation.json"), JSON.stringify({ anfrage: { id: 1, art: "boolean", daten: {} }, eingaben: [] }));
  const neu = await hostProzess(b.s);
  try {
    assert.deepEqual([neu.bereit.wiederhergestellt, neu.bereit.verloren], [3, []]);
    assert.equal(existsSync(join(b.s, "operation.json")), false, "der Bericht liegt noch im Sitzungsordner");
    assert.equal(await code(neu.anfrage("status", {})), "ok");
  } finally {
    await neu.toeten();
  }
});

await test("Sichern scheitert (eine Shape-Datei oder das Journal lässt sich nicht schreiben): ehrliche Antwort, der Host läuft weiter, nichts halb – keine verwaiste Shape-Datei, kein Temp-Rest, das Journal auf der Platte und im Speicher beim alten Stand; ein Hinweis je Störung", async () => {
  const { s, hs } = await sitzung();
  const h = await hostProzess(s);
  try {
    const neu = (await h.anfrage("primitiv", quader(7))).koerper;
    const w = await h.anfrage("schreiben", { handle: neu, format: "brep-bin" });
    const hash = createHash("sha256").update(w.daten).update(JSON.stringify({ flaechenTags: w.flaechenTags, kantenTags: w.kantenTags })).digest("hex");
    const journalVorher = readFileSync(join(s, "journal.json"), "utf8");
    const nichtGesichert = (wann: string) => {
      assert.deepEqual([existsSync(join(s, `${hash}.brep`)), existsSync(join(s, `${hash}.tags.json`))], [false, false], `${wann}: verwaiste Shape-Datei`);
      assert.equal(readFileSync(join(s, "journal.json"), "utf8"), journalVorher, `${wann}: das Journal hat sich geändert`);
    };
    // Die Tag-Datei lässt sich nicht schreiben: die schon geschriebene Shape-Datei geht wieder weg
    mkdirSync(join(s, `${hash}.tags.json.tmp`));
    const f1 = await fehlerVon(h.anfrage("sichern", { handles: [neu] }));
    assert.equal(f1?.code, "EISDIR");
    assert.match(f1?.text ?? "", /^Die Absturz-Sicherung ließ sich nicht schreiben: /);
    nichtGesichert("Tag-Datei");
    rmdirSync(join(s, `${hash}.tags.json.tmp`));
    // Das Journal lässt sich nicht schreiben: beide Shape-Dateien gehen wieder weg
    mkdirSync(join(s, "journal.json.tmp"));
    assert.equal((await fehlerVon(h.anfrage("sichern", { handles: [neu] })))?.code, "EISDIR");
    nichtGesichert("Journal");
    assert.deepEqual(tmpReste(s), ["journal.json.tmp"], "Temp-Reste außer dem Ordner, der das Schreiben verhindert");
    // Gerechnet wird weiter, auch neue Körper (das Journal auf der Platte deckt ihre Nummern noch)
    const weiter = (await h.anfrage("primitiv", quader(3))).koerper;
    assert.equal(await volumenVon(h, weiter), 27);
    rmdirSync(join(s, "journal.json.tmp"));
    // Das nächste Journal nennt den nicht gesicherten Körper nicht – auch im Speicher blieb der alte Stand
    await h.anfrage("primitiv", quader(4));
    assert.deepEqual(handlesIm(s), hs);
    assert.deepEqual(h.meldungen.map((m) => [m.art, m.code]), [["sicherung", "EISDIR"]], "zwei Fehlschläge, ein Hinweis");
    // Jetzt gelingt das Sichern und beendet die Störung: die nächste wird wieder gemeldet
    assert.equal(await code(h.anfrage("sichern", { handles: [neu] })), "ok");
    assert.deepEqual(handlesIm(s), [...hs, neu]);
    mkdirSync(join(s, "journal.json.tmp"));
    assert.equal((await fehlerVon(h.anfrage("sichern", { handles: [weiter] })))?.code, "EISDIR");
    assert.deepEqual(h.meldungen.map((m) => m.art), ["sicherung", "sicherung"]);
    assert.deepEqual(handlesIm(s), [...hs, neu]);
  } finally {
    await h.toeten();
  }
});

await test("Vorrat genau aufgebraucht (das Journal lässt sich nicht schreiben – unter seinem Temp-Namen liegt ein Ordner): Tags und Nummern bis genau zur Grenze auf der Platte, mit dem nächsten Teil die Absage; sie verbraucht keine Nummer und lässt nichts im Rechner liegen; nach kill -9 beginnt der Neustart genau bei der Grenze – keine Nummer und kein Tag kommt wieder", async () => {
  const { s } = neueSitzung();
  const gesperrt = join(s, "journal.json.tmp");
  const h = await hostProzess(s);
  let zweit: HostProzess | null = null;
  try {
    const a = (await h.anfrage("primitiv", quader(10))).koerper;
    const w = await h.anfrage("schreiben", { handle: a, format: "brep-bin" });
    const g = journal(s);
    assert.deepEqual([g.next, g.tagNext], [a + 1 + VORRAT_HANDLES, Math.max(...w.flaechenTags, ...w.kantenTags) + 1 + VORRAT_TAGS], "Grenze = Zählerstand + Vorrat");
    mkdirSync(gesperrt);
    // Tags: ein gelesener Körper, dessen höchster Tag genau unter der Grenze liegt (der Zähler steht danach auf ihr), ist
    // noch gedeckt – eine Linie mit einem Tag mehr nicht
    const n = w.flaechenTags.length + w.kantenTags.length;
    const oben = Array.from({ length: n }, (_, i) => g.tagNext - n + i);
    const b = (await h.anfrage("lesen", { daten: w.daten, format: "brep-bin", flaechenTags: oben.slice(0, w.flaechenTags.length), kantenTags: oben.slice(w.flaechenTags.length) })).handle;
    assert.equal(b, a + 1);
    assert.deepEqual(await fehlerVon(h.anfrage("kurve", linie())), { code: "EISDIR", text: KEIN_TEIL(ORDNER) }, "Tag-Vorrat");
    // Die Absage räumt auf: keine Nummer bleibt vergeben, nichts bleibt im Rechner liegen
    assert.equal((await h.anfrage("status", {})).handles, 2, "die Absage hinterlässt eine Nummer");
    assert.deepEqual(await h.anfrage("aufraeumen", { lebend: [a, b] }), { freigegeben: 0, verbleibend: 2 }, "die Absage hinterlässt etwas im Rechner");
    assert.deepEqual(journal(s), g, "das Journal auf der Platte hat sich geändert");
    // Nummern: wieder Platz – das nächste Teil bekommt die Nummer der abgewiesenen Linie und schreibt die Grenze neu; dann
    // genau so viele Linien, wie der Nummern-Vorrat deckt (ein Tag je Linie, den Tag-Vorrat brauchen sie nicht auf)
    rmdirSync(gesperrt);
    const c = (await h.anfrage("primitiv", quader(20))).koerper;
    assert.equal(c, b + 1, "die abgewiesene Linie hat eine Nummer verbraucht");
    const g2 = journal(s);
    assert.equal(g2.next, c + 1 + VORRAT_HANDLES);
    mkdirSync(gesperrt);
    const aus: Ausgang<Ergebnisse["kurve"]>[] = [];
    for (let i = 0; i <= VORRAT_HANDLES; i += 4096)
      aus.push(...(await Promise.all(Array.from({ length: Math.min(4096, VORRAT_HANDLES + 1 - i) }, (_, k) => ergebnis(h.anfrage("kurve", linie(i + k)))))));
    const vergeben = aus.flatMap((e) => (e.ok ? [e.wert.kurve] : []));
    assert.deepEqual([vergeben.length, vergeben[0], vergeben.at(-1)], [VORRAT_HANDLES, c + 1, g2.next - 1], "Nummern-Vorrat");
    assert.deepEqual(aus.at(-1), { ok: false, code: "EISDIR", text: KEIN_TEIL(ORDNER) }, "keine Absage genau hinter der Grenze");
    const letzterTag = (await h.anfrage("schreiben", { handle: vergeben.at(-1)!, format: "brep-bin" })).kantenTags[0];
    assert.ok(letzterTag < g2.tagNext, `Tag ${letzterTag} nicht unter der Grenze ${g2.tagNext}`);
    assert.deepEqual(journal(s), g2, "das Journal auf der Platte hat sich geändert");
    // Absturz, Neustart mit Platz: neue Nummern und Tags beginnen genau bei der Grenze, hinter allem Vergebenen
    assert.equal(await h.toeten(), "SIGKILL");
    rmdirSync(gesperrt);
    zweit = await hostProzess(s);
    assert.deepEqual([zweit.bereit.wiederhergestellt, zweit.bereit.verloren, zweit.bereit.journalVerloren], [0, [], false]);
    const d = (await zweit.anfrage("primitiv", quader(1))).koerper;
    const dTags = alleTags(await zweit.anfrage("info", { handle: d }));
    assert.deepEqual([d, Math.min(...dTags)], [g2.next, g2.tagNext], "der Neustart beginnt nicht bei der Grenze");
    assert.ok(d > vergeben.at(-1)! && Math.min(...dTags) > letzterTag);
  } finally {
    await h.toeten();
    await zweit?.toeten();
  }
});

await test("Platte voll (tmpfs, ENOSPC vom Kernel): der Host rechnet weiter – Zustand, Messen, neue Körper, Boolesche Operation, Export, Aufräumen; Sichern und Aufgeben gesicherter Körper scheitern ehrlich, ohne dass Bisheriges leidet; je Störung ein Hinweis, nicht bei jeder Anfrage; keine Temp-Reste", async () => {
  if (!NAMENSRAEUME) return void console.log(OHNE_NAMENSRAEUME);
  const aus = imVollen("rechnen");
  assert.deepEqual(
    [aus.status, aus.messen, aus.neu, aus.boolean, aus.export, aus.aufraeumen, aus.vorschauWeg, aus.statusDanach],
    ["ok", 8000, 125, 26000, true, "ok", "nicht_gefunden", ["ok"]],
    "was nur rechnet, rechnet weiter",
  );
  const ehrlich = { code: "ENOSPC", text: SICHERUNG_VOLL };
  assert.deepEqual(aus.sichern, [ehrlich, ehrlich]);
  assert.deepEqual([aus.freigeben, aus.nachFreigeben], [ehrlich, 1000], "Freigeben eines gesicherten Körpers");
  assert.deepEqual([aus.aufgeben, aus.nachAufgeben], [ehrlich, 1000], "Aufräumen, das einen gesicherten Körper aufgibt");
  assert.deepEqual(aus.meldungen, [{ art: "diagnose", code: "ENOSPC", grund: VOLL }, { art: "sicherung", code: "ENOSPC", grund: VOLL }]);
  assert.deepEqual([aus.journalGleich, aus.dateienGleich, aus.reste], [true, true, []], "Journal, Shape-Dateien, Temp-Reste");
  assert.deepEqual([aus.sichernFrei, aus.journalNachFrei], ["ok", 4], "wieder Platz: Sichern gelingt");
  assert.deepEqual(aus.wieder, { neu2: "ok", sichern: ehrlich });
  assert.deepEqual(aus.meldungenZuletzt, ["diagnose", "sicherung", "sicherung"], "eine neue Störung wird wieder gemeldet, der Absturz-Bericht nur einmal");
});

for (const [fall, optionen, leer] of [["neustart", "size=1m", true], ["neustart-inodes", "size=1m,nr_inodes=64", false]] as const) {
  await test(`Neustart nach kill -9 auf voller Platte (${leer ? "nur die Daten voll – eine leere Marke entsteht noch" : "auch keine Inodes mehr – nicht einmal eine leere Marke entsteht"}): alle gesicherten Körper kommen zurück, nichts in die Quarantäne, kein Temp-Rest; neue Körper werden ehrlich abgewiesen, bis wieder Platz ist`, async () => {
    if (!NAMENSRAEUME) return void console.log(OHNE_NAMENSRAEUME);
    const aus = imVollen(fall, optionen);
    assert.deepEqual([aus.leereDatei, aus.sichernVorher], [leer, "ENOSPC"], "Ausgangslage");
    assert.deepEqual(aus.bereit, { bereit: true, wiederhergestellt: 3, verloren: [], journalVerloren: false });
    assert.deepEqual([aus.volumen, aus.tagsGleich], [[1000, 8000, 27000], true]);
    assert.deepEqual([aus.quarantaene, aus.marken, aus.reste, aus.journalGleich, aus.dateienGleich], [[], [], [], true, true]);
    assert.equal(aus.status, "ok");
    assert.deepEqual(aus.neuerKoerper, { ok: false, code: "ENOSPC", text: `Kein neues Teil möglich – die Absturz-Sicherung lässt sich nicht schreiben: ${VOLL}.` });
  });
}

await test("Neustart nach neuen Körpern auf voller Platte (tmpfs; sie entstehen aus dem Vorrat, dann kill -9, der Neustart noch auf voller Platte): sie selbst sind weg, ihre Nummern und Tags kommen nie wieder – das nächste Teil liegt hinter allem, was der erste Host vergab", async () => {
  if (!NAMENSRAEUME) return void console.log(OHNE_NAMENSRAEUME);
  const aus = imVollen("vorrat");
  assert.equal(aus.journalGleich, true, "auf der vollen Platte wurde das Journal geschrieben");
  assert.deepEqual(aus.bereit, { bereit: true, wiederhergestellt: 3, verloren: [], journalVerloren: false });
  assert.deepEqual(aus.weg, ["nicht_gefunden", "nicht_gefunden"], "ungesicherte Körper kamen zurück");
  assert.equal((aus.nummer as { hinter: boolean }).hinter, true, `Nummer nicht hinter allem Vergebenen: ${JSON.stringify(aus.nummer)}`);
  assert.deepEqual(aus.tags, { hinter: true, doppelt: [] }, "ein Tag kam wieder");
});

await test("Neustart auf voller Platte nach einem Absturz beim Lesen: die Marke bleibt, solange das Journal den Körper noch nennt – erst wenn es neu geschrieben ist, geht sie weg; er wird nie wieder gelesen", async () => {
  if (!NAMENSRAEUME) return void console.log(OHNE_NAMENSRAEUME);
  const aus = imVollen("marke");
  const hs = aus.hs as number[];
  const verloren = { bereit: true, wiederhergestellt: 2, verloren: [hs[2]], journalVerloren: false };
  assert.deepEqual(aus.ersterStart, { bereit: verloren, marken: [`wiederherstellung-${aus.hash}`], journal: hs }, "Platte voll");
  assert.deepEqual(aus.zweiterStart, { bereit: verloren, marken: [], journal: hs.slice(0, 2) }, "wieder Platz");
});

await test("kill -9 des Kern-Host-Prozesses (eigener Prozess, echtes SIGKILL, während eine Anfrage rechnet und 100 weitere warten): gesicherte Körper kommen mit Geometrie und Tags zurück, ungesicherte nicht; keine Handle-Nummer und kein Tag wird neu vergeben; die laufende Anfrage wird nicht wiederholt, sondern als Absturz-Bericht abgelegt", async () => {
  // Sitzung eine Ebene tiefer: der Host legt Absturz-Berichte neben den Sitzungsordner (kern-repros)
  const { basis, s } = neueSitzung();
  const haken = { FORMWERK_KERN_TESTHAKEN: "1" }; // Testanfrage „test_haengen“: rechnet nicht, hängt die angegebene Zeit
  const erst = await hostProzess(s, haken);
  let zweit: HostProzess | null = null;
  try {
    assert.deepEqual([erst.bereit.wiederhergestellt, erst.bereit.verloren, erst.bereit.journalVerloren], [0, [], false]);
    // Gesichert: ein Quader 30 × 20 × 10 mit gerundeten oberen Kanten
    const q = (await erst.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [30, 20, 10] } })).koerper;
    const oben = (await erst.anfrage("info", { handle: q })).kanten.filter((e) => Math.abs(e.mitte[2] - 10) < 1e-6).map((e) => e.tag);
    const h = (await erst.anfrage("rundung", { koerper: q, kanten: oben, radius: 2 })).koerper;
    await erst.anfrage("sichern", { handles: [h] });
    const vorher = await erst.anfrage("info", { handle: h });
    // Danach entstehen ungesicherte Körper: ihre Nummern und Tags hält nur das Journal fest, nicht ihre Daten
    const ungesichert: Handle[] = [];
    for (let i = 0; i < 20; i++) ungesichert.push((await erst.anfrage("primitiv", { def: { art: "kugel", mitte: [40 + i * 10, 0, 0], radius: 3 } })).koerper);
    const letzterTag = Math.max(...alleTags(vorher), ...(await Promise.all(ungesichert.map((u) => erst.anfrage("info", { handle: u })))).flatMap(alleTags));
    // Eine Anfrage rechnet (hängt), 100 warten dahinter – dann kill -9
    const haengt = erst.roh("test_haengen", { sekunden: 60 }).then(() => "beantwortet", (e: { code?: string }) => e.code ?? "fehler");
    await bis(() => markeLesen(s)?.anfrage?.art === "test_haengen", "der Host rechnet an der hängenden Anfrage");
    const vorDemAbschuss = erst.beantwortet();
    const warten = Array.from({ length: 100 }, () => erst.anfrage("status", {}).then(() => "beantwortet", (e: { code?: string }) => e.code ?? "fehler"));
    assert.equal(await erst.toeten(), "SIGKILL");
    assert.deepEqual([await haengt, new Set(await Promise.all(warten))], ["host_beendet", new Set(["host_beendet"])]);
    assert.equal(erst.beantwortet(), vorDemAbschuss, "nach dem Abschuss kam keine Antwort mehr");

    // Was auf der Platte liegt: lesbares Journal mit genau dem gesicherten Körper, seine Dateien, die Marke der laufenden Anfrage
    const j = journal(s);
    assert.deepEqual(Object.keys(j.shapes), [String(h)], "das Journal nennt genau den gesicherten Körper");
    assert.ok(existsSync(join(s, `${j.shapes[h]}.brep`)) && existsSync(join(s, `${j.shapes[h]}.tags.json`)), "die Dateien des gesicherten Körpers fehlen");
    assert.equal(markeLesen(s)?.anfrage?.art, "test_haengen", "die Marke der laufenden Anfrage liegt da");

    // Neuer Prozess auf demselben Sitzungsordner (wie der Hauptprozess nach dem Absturz)
    zweit = await hostProzess(s, haken);
    const neu = zweit;
    assert.deepEqual([neu.bereit.wiederhergestellt, neu.bereit.verloren, neu.bereit.journalVerloren], [1, [], false]);
    assert.deepEqual([erst.absturzInAnfrage, neu.absturzInAnfrage], [false, true], "der neue Host meldet nicht, dass sein Vorgänger mitten in einer Anfrage starb");
    // Die laufende Anfrage wird nie wiederholt: die Marke ist ein Absturz-Bericht, der Host antwortet sofort
    assert.equal(existsSync(join(s, "operation.json")), false, "die Marke liegt noch im Sitzungsordner");
    const berichte = existsSync(join(basis, "kern-repros")) ? readdirSync(join(basis, "kern-repros")).filter((x) => x.startsWith("absturz-")) : [];
    assert.equal(berichte.length, 1, `Absturz-Berichte: ${JSON.stringify(berichte)}`);
    assert.equal(JSON.parse(readFileSync(join(basis, "kern-repros", berichte[0]), "utf8")).anfrage.art, "test_haengen");
    const status = await Promise.race([neu.anfrage("status", {}).then(() => "antwort"), new Promise((r) => setTimeout(() => r("keine Antwort"), 10_000))]);
    assert.equal(status, "antwort", "der neue Host hängt – rechnet er die Anfrage von vorher noch einmal?");
    // Der gesicherte Körper: dieselbe Geometrie unter denselben Tags
    const nachher = await neu.anfrage("info", { handle: h });
    assert.ok(Math.abs(nachher.volumen - vorher.volumen) <= 1e-8 * vorher.volumen, `Volumen ${nachher.volumen} statt ${vorher.volumen}`);
    assert.deepEqual([nachher.flaechen.map((f) => f.tag), nachher.kanten.map((e) => e.tag)], [vorher.flaechen.map((f) => f.tag), vorher.kanten.map((e) => e.tag)]);
    for (const [i, f] of vorher.flaechen.entries()) assert.ok(Math.abs(nachher.flaechen[i].flaeche - f.flaeche) <= 1e-8 * Math.max(1, f.flaeche), `Fläche ${f.tag}`);
    // Die ungesicherten gibt es nicht mehr
    for (const u of ungesichert) assert.equal(await code(neu.anfrage("info", { handle: u })), "nicht_gefunden", `ungesicherter Körper ${u}`);
    // Keine Nummer und kein Tag kommt zweimal vor – auch nicht die der ungesicherten Körper
    const frisch = (await neu.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [1, 1, 1] } })).koerper;
    assert.ok(frisch > Math.max(h, ...ungesichert), `neues Handle ${frisch} nicht hinter ${Math.max(h, ...ungesichert)}`);
    const ersterTag = Math.min(...alleTags(await neu.anfrage("info", { handle: frisch })));
    assert.ok(ersterTag > letzterTag, `neuer Tag ${ersterTag} nicht hinter ${letzterTag}`);
  } finally {
    await erst.toeten();
    await zweit?.toeten();
  }
});

await test("kill -9 genau mitten im Schreiben des Journals (beim Sichern, nach einem neuen Körper, beim Freigeben): kein Körper fehlt, der vorher gesichert war, nichts kommt doppelt – kein Körper zweimal, keine Nummer und kein Tag ein zweites Mal; der halbe Rest wird beim Start weggeräumt", async () => {
  for (const wann of ["sichern", "neuer Körper", "freigeben"] as const) {
    const { s } = neueSitzung();
    const erst = await hostProzess(s, { FW_TEST_ABSCHUSS: "journal" });
    let zweit: HostProzess | null = null;
    try {
      const hs: number[] = [];
      for (const kante of [10, 20, 30]) hs.push((await erst.anfrage("primitiv", quader(kante))).koerper);
      await erst.anfrage("sichern", { handles: hs });
      const vorher = await Promise.all(hs.map((h) => erst.anfrage("info", { handle: h })));
      const extra = (await erst.anfrage("primitiv", quader(40))).koerper; // nie gesichert
      const letzterTag = Math.max(...vorher.flatMap(alleTags), ...alleTags(await erst.anfrage("info", { handle: extra })));
      const journalVorher = readFileSync(join(s, "journal.json"), "utf8");
      erst.kind.send({ haken: true });
      const abschuss = wann === "sichern" ? erst.anfrage("sichern", { handles: [extra] }) : wann === "freigeben" ? erst.anfrage("freigeben", { handles: [hs[0]] }) : erst.anfrage("primitiv", quader(50));
      assert.equal(await code(abschuss), "host_beendet", `${wann}: der Host hat geantwortet`);
      assert.equal(await erst.toeten(), "SIGKILL", wann);
      // Genau dort: das Journal ist unverändert, daneben liegt der halbe Rest
      assert.equal(readFileSync(join(s, "journal.json"), "utf8"), journalVorher, `${wann}: das Journal ist nicht mehr das vorige`);
      assert.deepEqual(tmpReste(s), ["journal.json.tmp"], `${wann}: der Abschuss traf nicht das Schreiben des Journals`);
      zweit = await hostProzess(s);
      assert.deepEqual([zweit.bereit.wiederhergestellt, zweit.bereit.verloren, zweit.bereit.journalVerloren], [3, [], false], wann);
      const nachher = await Promise.all(hs.map((h) => zweit!.anfrage("info", { handle: h })));
      assert.deepEqual(nachher.map((i) => Math.round(i.volumen * 1e6) / 1e6), [1000, 8000, 27000], `${wann}: Volumen`);
      assert.deepEqual(nachher.map(alleTags), vorher.map(alleTags), `${wann}: Tags`);
      assert.equal(await code(zweit.anfrage("info", { handle: extra })), "nicht_gefunden", `${wann}: der nie gesicherte Körper`);
      assert.deepEqual([quarantaene(s), tmpReste(s), marken(s)], [[], [], []], `${wann}: Quarantäne, Temp-Reste, Marken`);
      // Nichts doppelt: jeder gesicherte Körper genau einmal im Journal, mit eigenen Dateien; neue Nummern und Tags hinter
      // allem, was der erste Host je vergab
      assert.deepEqual(handlesIm(s), hs, `${wann}: Journal`);
      assert.equal(new Set(Object.values(journal(s).shapes)).size, 3, `${wann}: zwei Körper teilen sich Dateien`);
      const frisch = (await zweit.anfrage("primitiv", quader(1))).koerper;
      assert.ok(frisch > Math.max(...hs, extra), `${wann}: neues Handle ${frisch} nicht hinter ${Math.max(...hs, extra)}`);
      const ersterTag = Math.min(...alleTags(await zweit.anfrage("info", { handle: frisch })));
      assert.ok(ersterTag > letzterTag, `${wann}: neuer Tag ${ersterTag} nicht hinter ${letzterTag}`);
    } finally {
      await erst.toeten();
      await zweit?.toeten();
    }
  }
});

console.log(`kernhost-test: ${n}/${n} grün`);
process.exit(0);
