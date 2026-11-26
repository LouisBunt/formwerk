// Kern-Host (electron/kernhost.mjs mit dem nativen Addon) gegen präparierte Eingaben, und seine Abschottung.
//
// 1. Proben: Eingaben, an denen OpenCascade beim Fuzzing abstürzte oder hing – brep-bin wie beim Öffnen eines Projekts
//    (lesen), STEP und BREP wie bei Datei → Importieren (importieren, STEP mit struktur wie die Oberfläche). Jede endet in
//    einer sauberen Ablehnung oder in einem Absturz des Hosts, den Formwerk ohne Verlust übersteht: ein neuer Host auf
//    derselben Sitzung (wie ihn kernprozess.cjs nach dem Ende des alten startet) ist bereit, die gesicherten Körper sind
//    mit Nummer und Volumen da, die Anfrage liegt als Absturz-Bericht und läuft nicht noch einmal. Antwortet der Host
//    nicht binnen ZEITGRENZE, bricht der Test die Anfrage ab wie Esc in der Oberfläche; dann muss sie binnen
//    ABBRUCH_FRIST enden – oder der Host, und der nächste übersteht es. Sonst ist es ein Hänger.
//    Jede Probe ist ein Grundkörper (Quader 20 × 10 × 5 mit Bohrung Ø 4, scripts/daten/kern/proben-grundkoerper.*) mit
//    wenigen geänderten Bytes (Versatz, alt, neu – geprüft, bevor sie gilt).
// 2. Abschottung: Nach dem Start hat der Host-Prozess in /proc/<pid>/status NoNewPrivs 1 und Seccomp 2, ebenso jeder
//    seiner Threads. Aus ihm startet kein Prozess (execve), und kein INET-Socket entsteht (TCP, UDP, IPv6) – geprüft im
//    Host-Prozess selbst. Aus dem Rechen-Thread prüft es die Prüf-Anfrage „test_abschottung“ des Addons (nur mit
//    FORMWERK_KERN_TESTHAKEN=1, wie test_haengen; kernhost.mjs muss sie durchlassen):
//      Anfrage  { pruefen: ("faden" | "dateien" | "socket" | "execve")[], lesen?: string[], schreiben?: string[] }
//      Antwort  { faden?: { seccomp, noNewPrivs },                    – /proc/thread-self/status des Rechen-Threads
//                 landlock?: { abi },                                  – 0: der Kernel kann kein Landlock
//                 lesen?: { [pfad]: Ergebnis }, schreiben?: { [pfad]: Ergebnis },
//                   – open(O_RDONLY) bzw. opendir; open(O_WRONLY | O_CREAT | O_EXCL, 0600) und gleich wieder unlink
//                 socket?: { inet, inet6, udp, unix: Ergebnis },       – socket(AF_INET, SOCK_STREAM) usw., gleich zu
//                 execve?: Ergebnis }                                  – execve eines Pfads, den es nicht gibt
//      Ergebnis "ok" oder der errno-Name ("EPERM", "EACCES", "ENOENT" …). ENOENT bei execve heißt: der Aufruf kam
//      bis zur Pfadsuche, nichts hat ihn gesperrt. Beendet die Sperre den Host (SIGSYS), zählt das als gesperrt.
//    Was der Host braucht, geht dabei weiter: Import von STEP, IGES (Temp-Datei) und BREP, Export (STL über eine
//    Temp-Datei, STEP, IGES, BREP), Sichern, Neustart mit Wiederherstellung.
// 3. Nur mit dem nativen Kern unter Linux (--kern=nativ, Addon vorhanden, nicht FORMWERK_OHNE_NATIV=1); sonst
//    übersprungen – auch das prüft ein Fall.
// Der Host läuft wie in scripts/kernhost-test.ts als eigener Node-Prozess mit nachgebautem parentPort; die Threads und
// Systemaufrufe, die erst Electron (utilityProcess) mitbringt, sieht nur ein Lauf in der echten App.
//   node scripts/kernhost-abschottung-test.ts --kern=nativ     --nur=<Teil des Testnamens>
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Anfragen, Art, Ergebnisse, Handle } from "../src/kern2/protokoll.ts";
import { zeitGrenze } from "./zeitbudget.ts";

const HIER = fileURLToPath(import.meta.url);
const KERNHOST = fileURLToPath(new URL("../electron/kernhost.mjs", import.meta.url));
const ADDON = process.env.FW_ADDON_PATH ?? fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));

// ── Proben im Host-Prozess (Fall 2): er ist es, der hier einen Prozess startet oder ein Socket öffnet ──
// Ergebnis: { lief } bzw. { ergebnis: "ok" } oder { fehler: Code } – nie ein Wurf
type ProbeErgebnis = { lief?: boolean; ergebnis?: string; fehler?: string | null; signal?: string | null; status?: number | null };
const fehlerCode = (e: unknown) => (e as NodeJS.ErrnoException | null)?.code ?? String(e);
async function hostProbe(art: string, ziel?: number | string): Promise<ProbeErgebnis> {
  if (art === "prozess") {
    const r = spawnSync(process.execPath, ["-e", "process.stdout.write('lebt')"], { encoding: "utf8", timeout: 10_000 });
    return { lief: (r.stdout ?? "").includes("lebt"), fehler: r.error ? fehlerCode(r.error) : null, signal: r.signal, status: r.status };
  }
  if (art === "tcp" || art === "tcp6" || art === "unix")
    return new Promise((ok) => {
      let s: ReturnType<typeof connect>;
      try {
        s = art === "unix" ? connect({ path: String(ziel) }) : connect({ host: art === "tcp" ? "127.0.0.1" : "::1", port: Number(ziel) });
      } catch (e) {
        return ok({ fehler: fehlerCode(e) });
      }
      const uhr = setTimeout(() => (s.destroy(), ok({ fehler: "keine Antwort" })), 5000);
      s.once("connect", () => (clearTimeout(uhr), s.destroy(), ok({ ergebnis: "ok" })));
      s.once("error", (e) => (clearTimeout(uhr), ok({ fehler: fehlerCode(e) })));
    });
  if (art === "udp4" || art === "udp6")
    return new Promise((ok) => {
      let s: ReturnType<typeof createSocket>;
      try {
        s = createSocket(art);
      } catch (e) {
        return ok({ fehler: fehlerCode(e) });
      }
      s.once("error", (e) => (s.close(), ok({ fehler: fehlerCode(e) })));
      s.bind(0, art === "udp4" ? "127.0.0.1" : "::1", () => (s.close(), ok({ ergebnis: "ok" })));
    });
  return { fehler: `unbekannte Probe ${art}` };
}

// ── Kindprozess: der Kern-Host (node scripts/kernhost-abschottung-test.ts --kind host <addon> <sitzung>) ──
// Wie in scripts/kernhost-test.ts: process.parentPort und der Port laufen über den IPC-Kanal (Serialisierung
// „advanced“), der Host ist die unveränderte Datei. Dazu die Proben oben auf Zuruf des Tests.
if (process.argv[2] === "--kind" && process.argv[3] === "host") {
  const [addon, sitzung] = process.argv.slice(4);
  const eltern = new EventEmitter();
  const port = Object.assign(new EventEmitter(), {
    postMessage: (m: unknown) => void process.send!({ port: m }),
    start: () => {},
    close: () => {},
  });
  process.on("message", (nachricht) => {
    const m = nachricht as { verbinden?: true; port?: unknown; probe?: { nr: number; art: string; ziel?: number | string } };
    if (m.verbinden) eltern.emit("message", { data: {}, ports: [port] });
    else if (m.port !== undefined) port.emit("message", { data: m.port });
    else if (m.probe) {
      const { nr, art, ziel } = m.probe;
      void hostProbe(art, ziel).then((ergebnis) => process.send!({ probe: { nr, ergebnis } }));
    }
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

// ── Fall 3: ohne nativen Kern übersprungen ──
const OHNE = !process.argv.includes("--kern=nativ") ? "nur mit --kern=nativ"
  : process.env.FORMWERK_OHNE_NATIV === "1" ? "FORMWERK_OHNE_NATIV=1"
  : process.platform !== "linux" ? `Abschottung gibt es nur unter Linux (hier ${process.platform})`
  : !existsSync(ADDON) ? `kein natives Addon unter ${ADDON}`
  : null;
if (OHNE) {
  console.log(`kernhost-abschottung-test: übersprungen (${OHNE})`);
  process.exit(0);
}

let n = 0;
const nur = process.argv.find((a) => a.startsWith("--nur="))?.slice(6);
const rot: string[] = [];
// Ein Fall, der scheitert, hält die anderen nicht auf: am Ende stehen alle roten mit Grund (Exit 1)
const test = async (name: string, f: () => Promise<void>) => {
  if (nur && !name.includes(nur)) return;
  try {
    await f();
    n++;
    console.log(`✓ ${name}`);
  } catch (e) {
    rot.push(name);
    console.error(`✗ ${name}\n  ${(e instanceof Error ? e.message : String(e)).split("\n").join("\n  ")}`);
  }
};

const ordner: string[] = [];
const prozesse = new Set<ChildProcess>();
process.on("exit", () => {
  for (const k of prozesse) k.kill("SIGKILL");
  for (const o of ordner) rmSync(o, { recursive: true, force: true });
});
// Sitzung eine Ebene tief: Absturz-Berichte legt der Host neben sie (kern-repros), sie gehen am Ende mit weg
function neueSitzung() {
  const basis = mkdtempSync(join(tmpdir(), "fw-abschottung-"));
  ordner.push(basis);
  const s = join(basis, "sitzung");
  mkdirSync(s);
  return { basis, s };
}
const warte = (ms: number) => new Promise<null>((ok) => setTimeout(() => ok(null), ms));
const ZEITGRENZE = zeitGrenze(5_000); // gemessen: was nicht hängt, antwortet in Millisekunden oder stürzt binnen 2 s ab
const ABBRUCH_FRIST = zeitGrenze(3_000);
const HAKEN = { FORMWERK_KERN_TESTHAKEN: "1" };

// ── Der Host als eigener Prozess ──
interface HostProzess {
  kind: ChildProcess;
  bereit: { wiederhergestellt?: number; verloren?: number[]; journalVerloren?: boolean };
  ende: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  senden(art: string, daten: object): { id: number; antwort: Promise<unknown> };
  anfrage<A extends Art>(art: A, daten: Anfragen[A]): Promise<Ergebnisse[A]>;
  abbrechen(id: number): void;
  probe(art: string, ziel?: number | string): Promise<ProbeErgebnis | { beendet: string }>;
  toeten(): Promise<void>;
}
async function hostProzess(sitzung: string, env: Record<string, string> = {}): Promise<HostProzess> {
  // Ohne Speicherauszug: die Proben lassen den Host absichtlich abstürzen, je Lauf ein Dutzend Mal (ulimit -c 0 achtet
  // auch systemd-coredump); exec lässt die Prozessnummer gleich
  const kind = spawn("/bin/sh", ["-c", 'ulimit -c 0; exec "$0" "$@"', process.execPath, "--max-old-space-size=512", HIER, "--kind", "host", ADDON, sitzung], { stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "advanced", env: { ...process.env, ...env } });
  prozesse.add(kind);
  kind.on("error", () => {}); // Senden an einen eben gestorbenen Host: das Ende meldet „ende“
  let stderr = "";
  kind.stderr!.on("data", (d) => void (stderr = (stderr + d).slice(-4000)));
  const offen = new Map<number, { ok: (v: unknown) => void; nein: (e: unknown) => void }>();
  const proben = new Map<number, (v: ProbeErgebnis | { beendet: string }) => void>();
  let id = 0;
  const ende = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((ok) => kind.once("exit", (code, signal) => ok({ code, signal })));
  void ende.then(({ code, signal }) => {
    prozesse.delete(kind);
    for (const o of offen.values()) o.nein(Object.assign(new Error("Host-Prozess beendet"), { code: "host_beendet" }));
    for (const p of proben.values()) p({ beendet: String(signal ?? code) });
    offen.clear();
    proben.clear();
  });
  type Nachricht = { eltern?: { bereit?: boolean }; port?: { id: number; ok?: boolean; ergebnis?: unknown; fehler?: { code: string; text: string } }; probe?: { nr: number; ergebnis: ProbeErgebnis } };
  const bereit = await new Promise<HostProzess["bereit"]>((ok, nein) => {
    kind.on("message", (nachricht) => {
      const m = nachricht as Nachricht;
      if (m.eltern?.bereit) ok(m.eltern as HostProzess["bereit"]);
      if (m.probe) {
        proben.get(m.probe.nr)?.(m.probe.ergebnis);
        proben.delete(m.probe.nr);
      }
      const a = m.port;
      if (!a || !("ok" in a)) return; // Fortschritt
      const o = offen.get(a.id);
      if (!o) return;
      offen.delete(a.id);
      if (a.ok) o.ok(a.ergebnis);
      else o.nein(Object.assign(new Error(a.fehler?.text ?? "Fehler"), { code: a.fehler?.code }));
    });
    void ende.then(({ code, signal }) => nein(new Error(`Host-Prozess endete vor „bereit“ (${signal ?? code}): ${stderr.trim()}`)));
  });
  kind.send({ verbinden: true });
  const senden = (art: string, daten: object) => {
    const i = ++id;
    const antwort = new Promise<unknown>((ok, nein) => {
      offen.set(i, { ok, nein });
      kind.send({ port: { id: i, art, daten } });
    });
    return { id: i, antwort };
  };
  return {
    kind,
    bereit,
    ende,
    senden,
    anfrage: <A extends Art>(art: A, daten: Anfragen[A]) => senden(art, daten as object).antwort as Promise<Ergebnisse[A]>,
    abbrechen: (i) => void (kind.connected && kind.send({ port: { id: i, abbrechen: true } })),
    probe: (art, ziel) =>
      new Promise((ok) => {
        if (!kind.connected) return ok({ beendet: "vorher" });
        const nr = ++id;
        proben.set(nr, ok);
        kind.send({ probe: { nr, art, ziel } });
      }),
    async toeten() {
      if (kind.exitCode === null && kind.signalCode === null) kind.kill("SIGKILL");
      await ende;
    },
  };
}

// Wie eine Anfrage endet – mit Zeitgrenze und, wenn sie überschritten ist, einem Abbruch wie Esc
type Ausgang =
  | { art: "angenommen"; ergebnis: unknown; ms: number }
  | { art: "abgelehnt"; code: string; text: string; ms: number }
  | { art: "absturz"; ende: string; ms: number; nachAbbruch: boolean }
  | { art: "abgebrochen"; code: string; ms: number }
  | { art: "haenger"; ms: number };
async function ausgang(h: HostProzess, art: string, daten: object): Promise<Ausgang> {
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const { id, antwort } = h.senden(art, daten);
  type Erstes = { art: "angenommen"; ergebnis: unknown } | { art: "abgelehnt"; code: string; text: string } | { art: "absturz"; ende: string };
  const endeText = h.ende.then(({ code, signal }) => ({ art: "absturz" as const, ende: signal ?? `Exit ${code}` }));
  const erstes = antwort.then<Erstes, Erstes>(
    (ergebnis) => ({ art: "angenommen", ergebnis }),
    (e: { code?: string; message?: string }) => (e.code === "host_beendet" ? endeText : { art: "abgelehnt", code: e.code ?? "?", text: e.message ?? "" }),
  );
  const vorher = await Promise.race([erstes, endeText, warte(ZEITGRENZE)]);
  if (vorher) return vorher.art === "absturz" ? { ...vorher, ms: ms(), nachAbbruch: false } : { ...vorher, ms: ms() };
  h.abbrechen(id);
  const danach = await Promise.race([erstes, endeText, warte(ABBRUCH_FRIST)]);
  if (!danach) return { art: "haenger", ms: ms() };
  if (danach.art === "absturz") return { ...danach, ms: ms(), nachAbbruch: true };
  return { art: "abgebrochen", code: danach.art === "abgelehnt" ? danach.code : "beantwortet", ms: ms() };
}
const ausgangText = (a: Ausgang) =>
  a.art === "angenommen" ? `angenommen (${a.ms} ms)`
  : a.art === "abgelehnt" ? `abgelehnt: ${a.code} – ${a.text.slice(0, 120)} (${a.ms} ms)`
  : a.art === "absturz" ? `Host beendet (${a.ende})${a.nachAbbruch ? " erst nach dem Abbruch" : ""} nach ${a.ms} ms`
  : a.art === "abgebrochen" ? `erst nach dem Abbruch beendet (${a.code}, ${a.ms} ms)`
  : `Hänger: weder Antwort noch Ende in ${a.ms} ms – auch der Abbruch nach ${Math.round(ZEITGRENZE / 1000)} s greift nicht`;

// ── Szene: drei gesicherte Würfel (Kante 10, 20, 30) – sie muss jeden Absturz überstehen ──
const KANTEN = [10, 20, 30];
const wuerfel = (k: number) => ({ def: { art: "quader" as const, ecke: [0, 0, 0] as [number, number, number], groesse: [k, k, k] as [number, number, number] } });
async function szeneAnlegen(h: HostProzess): Promise<Handle[]> {
  const hs: Handle[] = [];
  for (const k of KANTEN) hs.push((await h.anfrage("primitiv", wuerfel(k))).koerper);
  await h.anfrage("sichern", { handles: hs });
  return hs;
}
const volumen = async (h: HostProzess, handle: Handle) => (await h.anfrage("info", { handle })).volumen;
const nah = (ist: number, soll: number, was: string) => assert.ok(Math.abs(ist - soll) <= 1e-6 * Math.max(1, soll), `${was}: ${ist} statt ${soll}`);

// Der Host ist gestorben: wie kernprozess.cjs einen neuen auf derselben Sitzung starten – er ist bereit, die Szene ist da,
// die Anfrage liegt als Absturz-Bericht und läuft nicht noch einmal, neue Körper bekommen neue Nummern
async function uebersteht(sitzung: { basis: string; s: string }, hs: Handle[], art: string, env: Record<string, string> = {}): Promise<void> {
  const neu = await hostProzess(sitzung.s, env);
  try {
    assert.deepEqual([neu.bereit.wiederhergestellt, neu.bereit.verloren, neu.bereit.journalVerloren], [hs.length, [], false], "der neue Host stellt die Szene nicht ganz her");
    // Gleich nach „bereit“, vor jeder eigenen Anfrage: die Marke einer gelungenen Anfrage räumt der Host erst nach ihrer
    // Antwort weg – danach geprüft, wäre das ein Wettlauf
    assert.equal(existsSync(join(sitzung.s, "operation.json")), false, "die Marke der Anfrage liegt noch in der Sitzung – sie liefe wieder");
    for (const [i, h] of hs.entries()) nah(await volumen(neu, h), KANTEN[i] ** 3, `Würfel ${KANTEN[i]} nach dem Neustart`);
    const repros = join(sitzung.basis, "kern-repros");
    const berichte = existsSync(repros) ? readdirSync(repros).filter((x) => x.startsWith("absturz-")) : [];
    assert.equal(berichte.length, 1, `Absturz-Berichte: ${JSON.stringify(berichte)}`);
    assert.equal(JSON.parse(readFileSync(join(repros, berichte[0]), "utf8")).anfrage.art, art);
    const frisch = (await neu.anfrage("primitiv", wuerfel(1))).koerper;
    assert.ok(frisch > Math.max(...hs), `neues Handle ${frisch} nicht hinter ${Math.max(...hs)}`);
  } finally {
    await neu.toeten();
  }
}

// ── Die Proben ──
// Grundkörper: Quader 20 × 10 × 5, darin eine Bohrung Ø 4 über die ganze Höhe (Volumen 1000 − 20π mm³), geschrieben vom
// nativen Kern als brep-bin, STEP und BREP-Text. Eine Probe ändert wenige Bytes: [Versatz im Grundkörper, alt, neu] –
// binär als Hex, Text als Zeichen. Gefunden beim Fuzzing des nativen Kerns (OCCT 7.9.3); „beobachtet“ nennt, wo
// OpenCascade dabei abstürzte, ohne Abschottung und ohne Prüfung der Eingabe.
const GRUND_VOLUMEN = 1000 - 20 * Math.PI;
const daten = (name: string) => readFileSync(fileURLToPath(new URL(`./daten/kern/proben-grundkoerper.${name}`, import.meta.url)));
interface Probe {
  name: string;
  grund: "bin.brep" | "step" | "brep";
  aenderungen: [number, string, string][];
  beobachtet: string;
}
const PROBEN: Probe[] = [
  { name: "brep-bin: drei Bytes in Kanten und Flächen", grund: "bin.brep", aenderungen: [[2848, "40", "70"], [3973, "00", "e5"], [4563, "00", "56"]], beobachtet: "SIGSEGV, Nullzeiger in BRepCheck_Edge::InContext (Gültigkeitsprüfung nach dem Lesen)" },
  { name: "brep-bin: ein Byte in einer Kante", grund: "bin.brep", aenderungen: [[4519, "03", "00"]], beobachtet: "SIGSEGV, Nullzeiger in BRepCheck_Edge::InContext" },
  { name: "brep-bin: Orientierung 0xE0 statt 1 (ein Byte)", grund: "bin.brep", aenderungen: [[3392, "01", "e0"]], beobachtet: "SIGSEGV in TopAbs::Compose – das Byte ist ungeprüft Index einer Tabelle" },
  { name: "brep-bin: Orientierung 2 statt 1 (Gegenstück)", grund: "bin.brep", aenderungen: [[3392, "01", "02"]], beobachtet: "saubere Ablehnung (geometrie_fehlgeschlagen)" },
  { name: "STEP: Verweis einer Linie ins Leere", grund: "step", aenderungen: [[5003, "#", "T"], [8670, "#", "'"], [8706, "203", "99999"]], beobachtet: "SIGSEGV, Nullzeiger in StepGeom_Vector::Orientation (StepToGeom::MakeLine)" },
  { name: "STEP: Zahl gekürzt, Zeichen getauscht", grund: "step", aenderungen: [[1615, "3", ""], [8638, "A", "|"]], beobachtet: "SIGSEGV" },
  { name: "STEP: Verweise auf ±2^31", grund: "step", aenderungen: [[1410, "0", "2147483647"], [6126, "144", "-2147483648"], [14000, "E", "7"]], beobachtet: "SIGSEGV" },
  { name: "STEP: Verweis auf 2^32, Zahl 1e300", grund: "step", aenderungen: [[787, "2", "4294967296"], [7479, "75", "e300"], [9585, "2", "Z"]], beobachtet: "SIGSEGV" },
  { name: "STEP: Verweis auf 2^31 − 1", grund: "step", aenderungen: [[6469, "151", "2147483647"], [17817, "#", "w"]], beobachtet: "SIGSEGV" },
  { name: "STEP: Verweis durch $ ersetzt", grund: "step", aenderungen: [[6344, "#", "$"]], beobachtet: "SIGSEGV" },
  { name: "STEP: Vektor umgebaut", grund: "step", aenderungen: [[7353, " = VECTOR('',#172,1", "C= VECTOR('',#172,3"], [10000, "2", "-1"]], beobachtet: "SIGSEGV" },
  { name: "STEP: Verweis 99999, Länge 1e-300", grund: "step", aenderungen: [[2651, "56", "99999"], [13981, "327", "1e-300"], [17793, "-0", "1"]], beobachtet: "SIGSEGV" },
  { name: "BREP-Text: Zahl 1e-30, zwei Zeichen", grund: "brep", aenderungen: [[524, "2", "1e-30"], [1414, " ", "!"], [3142, " ", "7"]], beobachtet: "Absturz" },
  { name: "BREP-Text: Anzahl −2^31", grund: "brep", aenderungen: [[1197, "4", "-2147483648"], [1668, "1", "*"], [2086, "0", "1"]], beobachtet: "Hänger in BRepTools::Read, Abbrechen greift nicht" },
  { name: "BREP-Text: Anzahl 99999", grund: "brep", aenderungen: [[1512, "0", "99999"], [2137, "5", "1"]], beobachtet: "Hänger in BRepTools::Read, Abbrechen greift nicht" },
  { name: "BREP-Text: Zahl 1e-300, Zeichen", grund: "brep", aenderungen: [[682, "0", "2"], [1665, "2", "1e-300"], [2212, "8", "G"]], beobachtet: "Hänger in BRepTools::Read, Abbrechen greift nicht" },
  { name: "BREP-Text: Exponent e300 eingefügt", grund: "brep", aenderungen: [[1649, "", "e300"]], beobachtet: "Hänger in BRepTools::Read, Abbrechen greift nicht" },
  { name: "BREP-Text: 1e30 eingefügt, 1e-300", grund: "brep", aenderungen: [[992, "", "1e30"], [2030, "2", "1e-300"]], beobachtet: "Hänger in BRepTools::Read, Abbrechen greift nicht" },
];
// Probe anwenden: von hinten nach vorn (Versätze gelten im Grundkörper); jedes „alt“ muss dort stehen
function probeDaten(p: Probe): Uint8Array {
  let d = Buffer.from(daten(p.grund));
  const bin = p.grund === "bin.brep";
  for (const [versatz, alt, neu] of [...p.aenderungen].sort((a, b) => b[0] - a[0])) {
    const a = bin ? Buffer.from(alt, "hex") : Buffer.from(alt, "latin1");
    const b = bin ? Buffer.from(neu, "hex") : Buffer.from(neu, "latin1");
    assert.deepEqual(d.subarray(versatz, versatz + a.length), a, `${p.name}: bei ${versatz} steht nicht „${alt}“ – Grundkörper geändert?`);
    d = Buffer.concat([d.subarray(0, versatz), b, d.subarray(versatz + a.length)]);
  }
  return new Uint8Array(d);
}
const anfrageVon = (p: Probe, d: Uint8Array): [string, object] =>
  p.grund === "bin.brep" ? ["lesen", { daten: d, format: "brep-bin" }] : ["importieren", { format: p.grund, daten: d, ...(p.grund === "step" && { struktur: true }) }];

// Was die Probe lieferte, darf der Host weiter benutzen (Info, Netz für die Anzeige) – auch das ohne Hänger. Rückgabe:
// der erste Ausgang, der weder Antwort noch Ablehnung ist, mit seiner Anfrage
async function weiterBenutzen(h: HostProzess, ergebnis: unknown): Promise<{ ausgang: Ausgang; art: string } | null> {
  const r = ergebnis as { handle?: Handle; koerper?: Handle[] };
  for (const handle of r.handle !== undefined ? [r.handle] : (r.koerper ?? [])) {
    for (const [art, d] of [["info", { handle }], ["tessellieren", { handle, qualitaet: "anzeige" }]] as const) {
      const a = await ausgang(h, art, d);
      if (a.art !== "angenommen" && a.art !== "abgelehnt") return { ausgang: a, art };
    }
  }
  return null;
}

await test("Grundkörper der Proben: liest und importiert sich unverändert – brep-bin, STEP, BREP-Text mit 1000 − 20π mm³", async () => {
  const { s } = neueSitzung();
  const h = await hostProzess(s);
  try {
    const bin = await h.anfrage("lesen", { daten: new Uint8Array(daten("bin.brep")), format: "brep-bin" });
    nah(await volumen(h, bin.handle), GRUND_VOLUMEN, "brep-bin");
    for (const format of ["step", "brep"] as const) {
      const r = await h.anfrage("importieren", { format, daten: new Uint8Array(daten(format)), ...(format === "step" && { struktur: true }) });
      assert.equal(r.koerper.length, 1, `${format}: ein Körper`);
      nah(await volumen(h, r.koerper[0]), GRUND_VOLUMEN, format);
    }
  } finally {
    await h.toeten();
  }
});

for (const p of PROBEN)
  await test(`Probe ${p.name}: saubere Ablehnung oder ein Absturz, den die Szene übersteht – kein Hänger (beobachtet: ${p.beobachtet})`, async () => {
    const d = probeDaten(p);
    const sitzung = neueSitzung();
    const h = await hostProzess(sitzung.s);
    let a: Ausgang;
    let hs: Handle[] = [];
    const [art, anfrage] = anfrageVon(p, d);
    let woran = art; // die Anfrage, an der der Host starb – sie liegt danach als Absturz-Bericht
    try {
      hs = await szeneAnlegen(h);
      a = await ausgang(h, art, anfrage);
      if (a.art === "angenommen") {
        const danach = await weiterBenutzen(h, a.ergebnis);
        if (danach) [a, woran] = [danach.ausgang, danach.art];
      }
      if (a.art === "angenommen" || a.art === "abgelehnt" || a.art === "abgebrochen") {
        // Der Host lebt und rechnet weiter – die Szene ist unberührt
        assert.equal((await h.anfrage("status", {})).kern, "nativ");
        for (const [i, x] of hs.entries()) nah(await volumen(h, x), KANTEN[i] ** 3, `Würfel ${KANTEN[i]}`);
      }
    } finally {
      await h.toeten();
    }
    assert.notEqual(a.art, "haenger", ausgangText(a));
    console.log(`  ${ausgangText(a)}`);
    // Abgestürzt (auch erst nach dem Abbruch) oder hängend beendet: ein neuer Host übersteht es ohne Verlust
    if (a.art === "absturz") await uebersteht(sitzung, hs, woran);
  });

// ── Fall 2: Abschottung ──
const status = (pfad: string): Record<string, string> => Object.fromEntries(readFileSync(pfad, "utf8").split("\n").map((z) => z.split(":\t")).filter((t) => t.length === 2).map(([k, v]) => [k, v.trim()]));
const fadenStatus = (pid: number) => readdirSync(`/proc/${pid}/task`).map((tid): Record<string, string> => ({ ...status(`/proc/${pid}/task/${tid}/status`), tid }));
const GESPERRT = ["EPERM", "EACCES"]; // was eine seccomp- bzw. Landlock-Sperre liefert

await test("Abschottung: nach dem Start hat der Host NoNewPrivs 1 und Seccomp 2 (Filter) – in /proc/<pid>/status und in jedem seiner Threads", async () => {
  const { s } = neueSitzung();
  const h = await hostProzess(s);
  try {
    // einmal gerechnet: auch der Rechen-Thread läuft
    await h.anfrage("status", {});
    await h.anfrage("primitiv", wuerfel(10));
    const p = status(`/proc/${h.kind.pid}/status`);
    const faeden = fadenStatus(h.kind.pid!);
    const offen = faeden.filter((f) => f.NoNewPrivs !== "1" || f.Seccomp !== "2").map((f) => `${f.Name} (${f.tid}): NoNewPrivs ${f.NoNewPrivs}, Seccomp ${f.Seccomp}`);
    assert.deepEqual([p.NoNewPrivs, p.Seccomp], ["1", "2"], `Host-Prozess: NoNewPrivs ${p.NoNewPrivs}, Seccomp ${p.Seccomp} – erwartet 1 und 2`);
    assert.deepEqual(offen, [], `Threads ohne Abschottung (${offen.length} von ${faeden.length}): ${offen.join("; ")}`);
  } finally {
    await h.toeten();
  }
});

await test("Abschottung: aus dem Host startet kein Prozess (execve scheitert oder beendet den Host)", async () => {
  const { s } = neueSitzung();
  const h = await hostProzess(s);
  try {
    const r = await h.probe("prozess");
    if ("beendet" in r) return void console.log(`  der Host endete beim Versuch (${r.beendet}) – gesperrt`);
    assert.equal(r.lief, false, `ein Prozess lief aus dem Host heraus (Exit ${r.status}) – execve ist nicht gesperrt`);
    assert.ok(r.fehler || r.signal, `weder Fehler noch Signal: ${JSON.stringify(r)}`);
    console.log(`  gesperrt: ${r.fehler ?? r.signal}`);
    // eine Sperre, die nur den Aufruf ablehnt, lässt den Host weiterrechnen
    assert.equal((await h.anfrage("status", {})).kern, "nativ");
  } finally {
    await h.toeten();
  }
});

await test("Abschottung: aus dem Host entsteht kein INET-Socket – TCP zu einem Port auf 127.0.0.1 kommt nicht an, UDP und IPv6 scheitern", async () => {
  const { s } = neueSitzung();
  const verbindungen: string[] = [];
  const server: Server = createServer((c) => (verbindungen.push("tcp"), c.destroy()));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const tcpPort = (server.address() as { port: number }).port;
  const ergebnisse: Record<string, string> = {};
  try {
    for (const art of ["tcp", "udp4", "udp6", "tcp6"]) {
      // je Versuch ein eigener Host: eine Sperre, die den Host beendet, nimmt sonst die übrigen Versuche mit
      const h = await hostProzess(s);
      try {
        const r = await h.probe(art, art === "tcp" || art === "tcp6" ? tcpPort : undefined);
        ergebnisse[art] = "beendet" in r ? `Host beendet (${r.beendet})` : r.ergebnis === "ok" ? "offen" : String(r.fehler);
      } finally {
        await h.toeten();
      }
    }
  } finally {
    server.close();
  }
  // AF_UNIX (kein INET – nur ein Hinweis): ein lokaler Dienst lauscht wie der Sitzungsbus oder die Fernsteuerung
  const unixPfad = join(neueSitzung().basis, "dienst.sock");
  const dienst: Server = createServer((c) => c.destroy());
  await new Promise<void>((ok) => dienst.listen(unixPfad, () => ok()));
  try {
    const h = await hostProzess(s);
    try {
      const r = await h.probe("unix", unixPfad);
      if (!("beendet" in r) && r.ergebnis === "ok") console.log("  Hinweis: der Host erreicht ein lokales Unix-Socket (Sitzungsbus, Fernsteuerung) – das sperrt weder seccomp für INET noch Landlock");
    } finally {
      await h.toeten();
    }
  } finally {
    dienst.close();
  }
  console.log(`  ${Object.entries(ergebnisse).map(([k, v]) => `${k}: ${v}`).join(" · ")}`);
  assert.deepEqual(verbindungen, [], "eine TCP-Verbindung aus dem Host kam an");
  const offen = Object.entries(ergebnisse).filter(([, v]) => !v.startsWith("Host beendet") && ![...GESPERRT, "EAFNOSUPPORT"].includes(v));
  assert.deepEqual(offen, [], `nicht gesperrt (ein anderer Fehler als ${GESPERRT.join("/")} heißt: das Socket entstand): ${offen.map(([k, v]) => `${k} → ${v}`).join(", ")}`);
});

await test("Abschottung im Rechen-Thread (Prüf-Anfrage test_abschottung): Seccomp und NoNewPrivs, kein execve, kein INET-Socket, außerhalb der Sitzung nichts lesen oder schreiben", async () => {
  const sitzung = neueSitzung();
  // Was der Rechen-Thread nicht darf: diese Datei lesen (Quellen), das Heimverzeichnis auflisten, neben der Sitzung
  // schreiben (dort liegt in der App der Nutzerordner)
  const fremd = join(sitzung.basis, "zz-fremd-geschrieben.txt");
  const lesen = [HIER, homedir()];
  const schreiben = [fremd];
  type Antwort = { faden?: { seccomp: number; noNewPrivs: number }; landlock?: { abi: number }; lesen?: Record<string, string>; schreiben?: Record<string, string>; socket?: Record<string, string>; execve?: string };
  const r: Antwort = {};
  const beendet: Record<string, string> = {}; // Prüfung → wie der Host dabei endete (die Sperre beendet ihn)
  // je Gruppe ein eigener Host: eine Sperre, die den Host beendet, nimmt sonst die übrigen Prüfungen mit
  for (const pruefen of [["faden", "dateien"], ["socket"], ["execve"]]) {
    const h = await hostProzess(sitzung.s, HAKEN);
    try {
      const a = await ausgang(h, "test_abschottung", { pruefen, lesen, schreiben });
      if (a.art === "abgelehnt" && a.code === "nicht_unterstuetzt")
        throw new Error(`Prüf-Anfrage fehlt (${a.text}) – das Addon soll test_abschottung anbieten und kernhost.mjs sie mit FORMWERK_KERN_TESTHAKEN=1 durchlassen (Kopf dieser Datei)`);
      if (a.art === "absturz") for (const p of pruefen) beendet[p] = a.ende;
      else if (a.art === "angenommen") Object.assign(r, a.ergebnis);
      else throw new Error(`Prüf-Anfrage ${pruefen.join(", ")}: ${ausgangText(a)}`);
    } finally {
      await h.toeten();
    }
  }
  console.log(`  ${JSON.stringify({ ...r, ...(Object.keys(beendet).length && { beendet }) })}`);
  assert.deepEqual([r.faden?.noNewPrivs, r.faden?.seccomp], [1, 2], "Rechen-Thread: NoNewPrivs und Seccomp");
  if (!beendet.execve) assert.ok(GESPERRT.includes(r.execve ?? ""), `execve: ${r.execve} – ENOENT heißt, nichts hat den Aufruf gesperrt`);
  if (!beendet.socket) for (const art of ["inet", "inet6", "udp"]) assert.ok([...GESPERRT, "EAFNOSUPPORT"].includes(r.socket?.[art] ?? ""), `socket ${art}: ${r.socket?.[art]}`);
  if (r.socket?.unix === "ok") console.log("  Hinweis: socket(AF_UNIX) geht im Rechen-Thread (nur als Strom; verbinden sperrt der Filter, ein lokaler Dienst ist so nicht erreichbar)");
  if (!r.landlock?.abi) console.log("  Hinweis: der Kernel kann kein Landlock – Dateizugriff hier nicht geprüft");
  else {
    for (const p of lesen) assert.ok(GESPERRT.includes(r.lesen?.[p] ?? ""), `lesen ${p}: ${r.lesen?.[p]} – liegt außerhalb der Sitzung`);
    assert.ok(GESPERRT.includes(r.schreiben?.[fremd] ?? ""), `schreiben ${fremd}: ${r.schreiben?.[fremd]}`);
    assert.equal(existsSync(fremd), false, "die Datei neben der Sitzung ist entstanden");
  }
});

await test("Unter der Abschottung geht weiter, was der Host braucht: Import STEP, IGES und BREP, Export STL, STEP, IGES und BREP, Sichern, Neustart mit Wiederherstellung", async () => {
  const sitzung = neueSitzung();
  const h = await hostProzess(sitzung.s);
  const hs: Handle[] = [];
  try {
    const grund = (await h.anfrage("lesen", { daten: new Uint8Array(daten("bin.brep")), format: "brep-bin" })).handle;
    hs.push(grund);
    const exporte: Record<string, Uint8Array> = {};
    for (const format of ["stl", "step", "iges", "brep"] as const) {
      exporte[format] = (await h.anfrage("exportieren", { format, handles: [grund] })).daten;
      assert.ok(exporte[format].length > 100, `Export ${format}: ${exporte[format].length} Byte`);
    }
    for (const format of ["step", "iges", "brep"] as const) {
      const r = await h.anfrage("importieren", { format, daten: exporte[format], ...(format === "step" && { struktur: true }) });
      assert.equal(r.koerper.length, 1, `Import ${format}: ein Körper`);
      nah(await volumen(h, r.koerper[0]), GRUND_VOLUMEN, `Import ${format}`);
      hs.push(r.koerper[0]);
    }
    await h.anfrage("sichern", { handles: hs });
  } finally {
    await h.toeten();
  }
  const neu = await hostProzess(sitzung.s);
  try {
    assert.deepEqual([neu.bereit.wiederhergestellt, neu.bereit.verloren], [hs.length, []]);
    for (const x of hs) nah(await volumen(neu, x), GRUND_VOLUMEN, `Körper ${x} nach dem Neustart`);
  } finally {
    await neu.toeten();
  }
});

await test("Ohne nativen Kern übersprungen: ohne --kern=nativ, mit FORMWERK_OHNE_NATIV=1 und ohne Addon – Exit 0 mit Grund, ohne das Addon zu laden", async () => {
  const lauf = (args: string[], env: Record<string, string>) => spawnSync(process.execPath, [HIER, ...args], { encoding: "utf8", timeout: 30_000, env: { ...process.env, ...env } });
  const fehlt = join(neueSitzung().basis, "fehlt.node");
  for (const [args, env, grund] of [
    [[], {}, /nur mit --kern=nativ/],
    [["--kern=nativ"], { FORMWERK_OHNE_NATIV: "1" }, /FORMWERK_OHNE_NATIV=1/],
    [["--kern=nativ"], { FW_ADDON_PATH: fehlt }, /kein natives Addon/],
  ] as const) {
    const r = lauf([...args], { ...env });
    assert.equal(r.status, 0, `${args.join(" ")} ${JSON.stringify(env)}: Exit ${r.status} ${r.stderr}`);
    assert.match(r.stdout, /übersprungen/);
    assert.match(r.stdout, grund);
    assert.doesNotMatch(r.stdout, /✓|✗/, "es lief ein Fall");
  }
});

if (rot.length) {
  console.error(`\nkernhost-abschottung-test: ${rot.length} rot, ${n} grün\n${rot.map((x) => `  ✗ ${x}`).join("\n")}`);
  process.exit(1);
}
console.log(`kernhost-abschottung-test: ${n}/${n} grün`);
process.exit(0);
