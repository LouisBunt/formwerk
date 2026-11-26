// Fern-Client, Start-Logik, CLI und MCP-Server in reinem Node gegen den echten Transport
// (electron/fern/server.cjs) mit einer Attrappe statt der Oberfläche: Verbinden und hallo, Params-Prüfung,
// Fehler mit Kürzel und offener Frage, Zeitlimits (Transport und eigene Frist), Abbruch über $/abbrechen,
// Verbindungsende, Programmsuche, Andocken/sichtbarer Start und unsichtbare Instanz (mit einer Attrappen-App),
// MCP-Werkzeugliste und -Aufrufe über einen In-Process-Client des SDK, Bild als image-Inhalt, „formwerk-cli mcp“
// über stdio (nur Protokoll auf stdout) und die CLI mit Exit-Codes. Dazu Regressionen:
// unsichtbar auf belegtem/fremdem Socket, parallele MCP-Aufrufe beim Wechsel, FORMWERK_START=nie, Leerlauf,
// verwaiste Nutzerordner, Socket-/Ordnerprüfung im Client, /run/user-Rückfall (Codex), --offen, Exit 130.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as warten } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  FernClient,
  FernFehler,
  NACHLAUF_MS,
  anforderungZeilen,
  fehlerAusAntwort,
  instanzenListen,
  laufzeitOrdner,
  prozessLebt,
  sidecarLesen,
  sidecarZu,
  socketErreichbar,
  socketFinden,
  standardOrdner,
} from "../src/fern/client.ts";
import { WERKZEUG_NAMEN, mcpServerBauen, type McpOptionen } from "../src/fern/mcp.ts";
import { FEHLER, FERN_PROTOKOLL, METHODEN, UNSICHTBAR_ARGS, ZEITLIMIT_PUFFER_MS, type AnforderungBild, type StartModus, type SzeneBild } from "../src/fern/protokoll.ts";
import { appUmgebung, formwerkVerbinden, programmFinden, repoFinden, startBefehl, verwaisteNutzerordnerRaeumen, type Verbunden } from "../src/fern/starten.ts";

const require = createRequire(import.meta.url);
const HIER = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PFAD = path.join(HIER, "..", "electron", "fern", "server.cjs");
// CLI-Tests wahlweise gegen das Bündel und mit dem Node im Electron-Binary:
// FW_CLI=dist-fern/formwerk-cli.mjs FW_CLI_NODE=node_modules/electron/dist/electron node scripts/fern-client-test.ts
const CLI = process.env.FW_CLI ? path.resolve(process.env.FW_CLI) : path.join(HIER, "formwerk-cli.ts");
const CLI_NODE = process.env.FW_CLI_NODE ? path.resolve(process.env.FW_CLI_NODE) : process.execPath;

interface FernServer {
  socket: string;
  sidecar: string | null;
  verbindungen: { id: number; client: string; offen: number }[];
  schliessen(): Promise<void>;
}
type Kontext = { zeitlimitMs: number; verbindung: { id: number; client: string; cwd: string | null } };
const transport = require(SERVER_PFAD) as {
  fernServerStarten(o: Record<string, unknown>): Promise<FernServer>;
  socketAusUmgebung(u: Record<string, string>): { socket: string } | null;
  standardOrdner(u: Record<string, string>, tmp?: string): string;
  sidecarZu(s: string): string;
};
const vertrag = require("../electron/fern/methoden.cjs") as {
  FernFehler: new (kuerzel: string, text: string, daten?: unknown) => Error;
  GRENZEN: { nachlaufMs: number };
  METHODEN: Record<string, { ziel: string; schlange: boolean; zeitlimitMs: number; maxZeitlimitMs: number }>;
};
const TransportFehler = vertrag.FernFehler;

let n = 0;
async function test(name: string, f: () => unknown) {
  await f();
  n++;
  console.log(`✓ ${name}`);
}

// Kurzer, echter Basisordner: Unix-Socket-Pfade dürfen höchstens 107 Byte lang sein
const basis = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir().length <= 40 ? os.tmpdir() : "/tmp", "fw-fc-")));
const aufraeumen: (() => void)[] = [];
process.on("exit", () => {
  for (const f of aufraeumen) {
    try {
      f();
    } catch {}
  }
  fs.rmSync(basis, { recursive: true, force: true });
});
let ordnerNr = 0;
const neuerOrdner = () => {
  const p = path.join(basis, `t${++ordnerNr}`);
  fs.mkdirSync(p, { mode: 0o700 });
  return p;
};

async function wirft(f: () => Promise<unknown>, kuerzel: string): Promise<FernFehler> {
  try {
    await f();
  } catch (e) {
    assert.ok(e instanceof FernFehler, `FernFehler erwartet, bekommen ${String(e)}`);
    assert.equal(e.kuerzel, kuerzel, `erwartet ${kuerzel}, bekommen ${e.kuerzel}: ${e.message}`);
    return e;
  }
  assert.fail(`Fehler ${kuerzel} erwartet`);
}

// ── Attrappe der Oberfläche ──────────────────────────────────────────────────────────────────────────────
interface Aufruf {
  methode: string;
  params: Record<string, unknown>;
  kontext: Kontext;
  grund: unknown;
}
type Verhalten = (methode: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;

const ANFORDERUNG: AnforderungBild = {
  befehl: "koerper.quader",
  quelle: "fern",
  hinweis: "Gegenecke setzen – oder Breite ⇥ Tiefe tippen",
  punkt: true,
  felder: [{ name: "Breite", einheit: "mm" }, { name: "Tiefe", einheit: "mm" }],
  fertigErlaubt: false,
  achsen: false,
  wahl: [],
  gruppen: [{ id: "modus", name: "Modus", optionen: [{ wert: "neu", name: "Neu", an: true }, { wert: "abziehen", name: "Abziehen" }] }],
  info: [],
  beispiel: ["@x,y,z", "<Breite> <Tiefe>"],
};

const SZENE: SzeneBild = {
  stand: 7,
  projekt: { name: "Halter", pfad: null, ungespeichert: true },
  welt: { raster: 10, rasterGrob: 50 },
  objekte: [{ id: "o1", art: "koerper", name: "Quader 1", sichtbar: true, gesperrt: false, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], druckbar: true }],
  regionen: [],
  auswahl: { objekte: [], teile: [] },
  verlauf: { kannZurueck: true, kannVor: false, zurueck: "Quader", vor: null, stand: 7 },
  befehl: null,
  anforderung: null,
};

// 1×1-PNG (rot)
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

const haengen = (signal: AbortSignal) =>
  new Promise((_, ab) => signal.addEventListener("abort", () => ab(new TransportFehler("abgebrochen", "Befehl abgebrochen", { durch: String(signal.reason) })), { once: true }));

async function serverStarten(socket?: string) {
  const ordner = socket ? path.dirname(socket) : neuerOrdner();
  const aufrufe: Aufruf[] = [];
  let verhalten: Verhalten = async (methode, params) => (methode === "szene.lesen" ? SZENE : { methode, params });
  const main: Aufruf[] = [];
  const s = await transport.fernServerStarten({
    socket: socket ?? path.join(ordner, "fern.sock"),
    app: { name: "formwerk", version: "9.9.9" },
    sidecarDaten: { unsichtbar: false, kennung: null, nutzerdaten: ordner },
    halloDaten: () => ({ oberflaeche: 2, bereit: true, testmodus: true, unsichtbar: false, kennung: null }),
    statusDaten: () => ({ fenster: null, kern: { art: "wasm", version: "1", handles: 3 }, projekt: SZENE.projekt, befehl: null, stand: 7, fernOffen: null }),
    weiterleiten: async (methode: string, params: Record<string, unknown>, signal: AbortSignal, kontext: Kontext) => {
      const a: Aufruf = { methode, params, kontext, grund: null };
      aufrufe.push(a);
      signal.addEventListener("abort", () => (a.grund = signal.reason), { once: true });
      return verhalten(methode, params, signal);
    },
    mainMethoden: {
      "ansicht.bild": async (params: Record<string, unknown>, kontext: Kontext) => {
        main.push({ methode: "ansicht.bild", params, kontext, grund: null });
        const mitDaten = params.pfad === undefined || params.daten === true;
        return { mime: "image/png", breite: 1, hoehe: 1, bytes: PNG.length, ...(mitDaten ? { png: PNG.toString("base64") } : {}), ...(params.pfad ? { pfad: params.pfad } : {}), kamera: null };
      },
      "export.datei": async (params: Record<string, unknown>, kontext: Kontext) => {
        main.push({ methode: "export.datei", params, kontext, grund: null });
        return { pfad: params.pfad, format: params.format ?? "stl", bytes: 84, koerper: ["o1"] };
      },
      "datei.importieren": async (params: Record<string, unknown>, kontext: Kontext) => {
        main.push({ methode: "datei.importieren", params, kontext, grund: null });
        const svg = String(params.pfad).endsWith(".svg");
        // kurz wie die Oberfläche (kurzform.ts importAusgabe), sonst voll
        if (params.ausgabe === "kurz") return { ok: true, befehl: "datei.importieren", status: "fertig", pfad: params.pfad, stand: 8, neu: [svg ? { id: "k1", name: "Umriss", art: "kurve" } : { id: "o2", name: "Importteil", art: "koerper", volumen: 1000 }], geaendert: [], entfernt: [] };
        if (svg) return { pfad: params.pfad, koerper: [], objekte: [{ id: "k1", name: "Umriss", art: "kurve" }], warnungen: [], stand: 8 };
        return { pfad: params.pfad, koerper: [{ id: "o2", name: "Importteil", volumen: 1000 }], warnungen: [], stand: 8 };
      },
    },
    protokoll: () => {},
  });
  aufraeumen.push(() => void s.schliessen());
  return {
    s,
    socket: s.socket,
    aufrufe,
    main,
    set verhalten(f: Verhalten) {
      verhalten = f;
    },
  };
}

const verbinden = (socket: string, o: Record<string, unknown> = {}) => FernClient.verbinden({ socket, client: "test-client", cwd: basis, log: () => {}, ...o });
const VERSION_REPO = (JSON.parse(fs.readFileSync(path.join(HIER, "..", "package.json"), "utf8")) as { version: string }).version;

// ── Vertrag ──────────────────────────────────────────────────────────────────────────────────────────────
await test("Vertrag: Client spiegelt Transport (Ort, Sidecar, Nachlauf, Methoden, Fehler)", () => {
  assert.equal(NACHLAUF_MS, vertrag.GRENZEN.nachlaufMs);
  const umgebungen: Record<string, string>[] = [{ XDG_RUNTIME_DIR: "/run/user/1000" }, {}, { XDG_RUNTIME_DIR: "relativ" }];
  // ohne /run/user-Rückfall (Wurzel fehlt) genau wie der Transport; socketFinden nimmt den Rückfall mit
  const ohneRun = path.join(basis, "kein-run");
  for (const u of umgebungen) {
    assert.equal(standardOrdner(u, "/tmp", ohneRun), transport.standardOrdner(u, "/tmp"));
    assert.equal(socketFinden({ umgebung: u }), path.join(standardOrdner(u), "fern.sock"));
    if (u.XDG_RUNTIME_DIR?.startsWith("/")) assert.equal(socketFinden({ umgebung: u }), transport.socketAusUmgebung(u)?.socket);
  }
  assert.equal(socketFinden({ umgebung: { FORMWERK_FERN_SOCKET: "/x/y.sock" } }), "/x/y.sock");
  assert.equal(socketFinden({ socket: "/a/b.sock", umgebung: { FORMWERK_FERN_SOCKET: "/x/y.sock" } }), "/a/b.sock");
  assert.throws(() => socketFinden({ socket: "rel.sock" }), (e: unknown) => e instanceof FernFehler && e.kuerzel === "keine_instanz");
  for (const s of ["/a/fern.sock", "/a/x", "/a/u-1234.sock"]) assert.equal(sidecarZu(s), transport.sidecarZu(s));
  assert.deepEqual(Object.keys(METHODEN).sort(), Object.keys(vertrag.METHODEN).sort());
  for (const [m, e] of Object.entries(METHODEN)) {
    const c = vertrag.METHODEN[m];
    assert.ok(c, m);
    assert.equal(e.aendert, c.schlange, m);
    assert.equal(e.zeitlimitMs, c.zeitlimitMs, m);
    assert.equal(e.maxZeitlimitMs, c.maxZeitlimitMs, m);
  }
  const f = fehlerAusAntwort({ code: -32007, message: "passt nicht", data: { code: "antwort_passt_nicht", index: 1 } });
  assert.equal(f.kuerzel, "antwort_passt_nicht");
  assert.equal(f.nummer, FEHLER.antwort_passt_nicht);
  assert.deepEqual(f.daten, { index: 1 });
  assert.equal(fehlerAusAntwort({ code: -32003, message: "x" }).kuerzel, "zeitlimit");
  assert.equal(fehlerAusAntwort({ code: 12345 }).kuerzel, "intern");
  assert.equal(new FernFehler("keine_instanz", "x").nummer, null);
});

await test("ohne XDG_RUNTIME_DIR (Codex): Rückfall auf /run/user/<uid>, nur wenn er uns allein gehört; die App bekommt ihn mit", () => {
  const uid = process.getuid?.() as number;
  const wurzel = neuerOrdner();
  assert.equal(laufzeitOrdner({}, wurzel), null, "kein <uid>-Ordner");
  assert.equal(standardOrdner({}, "/tmp", wurzel), `/tmp/formwerk-${uid}`);
  const run = path.join(wurzel, String(uid));
  fs.mkdirSync(run);
  fs.chmodSync(run, 0o700);
  assert.equal(laufzeitOrdner({}, wurzel), run);
  assert.equal(standardOrdner({}, "/tmp", wurzel), path.join(run, "formwerk"));
  assert.equal(standardOrdner({ XDG_RUNTIME_DIR: "relativ" }, "/tmp", wurzel), path.join(run, "formwerk"));
  assert.equal(standardOrdner({ XDG_RUNTIME_DIR: "/x" }, "/tmp", wurzel), "/x/formwerk", "gesetzt gewinnt");
  // die gestartete App bindet dort, wo der Client sucht
  assert.equal(appUmgebung({ PATH: "/bin" }, {}, [], wurzel).XDG_RUNTIME_DIR, run);
  assert.equal(appUmgebung({ XDG_RUNTIME_DIR: "/x" }, {}, [], wurzel).XDG_RUNTIME_DIR, "/x");
  fs.chmodSync(run, 0o755);
  assert.equal(laufzeitOrdner({}, wurzel), null, "für andere offen: nicht nehmen");
  assert.equal(appUmgebung({}, {}, [], wurzel).XDG_RUNTIME_DIR, undefined);
});

// ── Client gegen den echten Transport ────────────────────────────────────────────────────────────────────
const t = await serverStarten();

await test("verbinden: hallo mit Name und cwd, Methodenliste, Sidecar lesbar", async () => {
  const c = await verbinden(t.socket);
  assert.equal(c.hallo.app, "formwerk");
  assert.equal(c.hallo.version, "9.9.9");
  assert.equal(c.hallo.bereit, true);
  assert.ok(c.kann("befehl.ausfuehren") && c.kann("szene.lesen") && !c.kann("kern.anfrage"));
  assert.ok(t.s.verbindungen.some((v) => v.client === "test-client"));
  await c.aufruf("szene.lesen", {});
  assert.equal(t.aufrufe.at(-1)?.kontext.verbindung.cwd, basis);
  const sc = sidecarLesen(t.socket);
  assert.equal(sc?.pid, process.pid);
  assert.equal(sc?.socket, t.socket);
  assert.equal(prozessLebt(process.pid), true);
  c.schliessen();
  assert.equal(c.verbunden, false);
});

await test("aufruf: Ergebnis kommt an, Params werden vor dem Senden geprüft", async () => {
  const c = await verbinden(t.socket);
  const s = await c.aufruf("szene.lesen", { ids: ["o1"] });
  assert.equal(s.stand, 7);
  assert.equal(s.objekte[0]?.name, "Quader 1");
  const vorher = t.aufrufe.length;
  const e = await wirft(() => c.aufruf("szene.lesen", { quatsch: 1 } as never), "params");
  assert.equal(t.aufrufe.length, vorher, "nicht gesendet");
  assert.match(e.fuerMenschen(), /quatsch|Unrecognized|unbekannt/i);
  const e2 = await wirft(() => c.aufruf("export.datei", { pfad: "teil.xyz" }), "params");
  assert.equal((e2.daten.probleme as { pfad: string }[])[0]?.pfad, "pfad");
  // ohne Prüfung geht es durch, die Oberfläche entscheidet (hier: Attrappe antwortet)
  await c.aufruf("szene.lesen", { quatsch: 1 } as never, { pruefen: false });
  assert.equal(t.aufrufe.length, vorher + 1);
  c.schliessen();
});

await test("Fehler der Oberfläche: Kürzel, Daten, offene Frage; Befehlsfrist → _meta mit Puffer", async () => {
  const c = await verbinden(t.socket);
  t.verhalten = async () => {
    throw new TransportFehler("antworten_fehlen", "Der Befehl wartet noch auf eine Antwort", { verbraucht: 1, anforderung: ANFORDERUNG });
  };
  const e = await wirft(() => c.aufruf("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0"], zeitlimitMs: 2000 }), "antworten_fehlen");
  assert.equal(e.nummer, FEHLER.antworten_fehlen);
  assert.equal((e.daten.anforderung as AnforderungBild).hinweis, ANFORDERUNG.hinweis);
  const text = e.fuerMenschen();
  assert.match(text, /Gegenecke setzen/);
  assert.match(text, /Erwartet: @x,y,z \| <Breite> <Tiefe>/);
  assert.match(text, /modus=abziehen/);
  assert.equal(t.aufrufe.at(-1)?.kontext.zeitlimitMs, 2000 + ZEITLIMIT_PUFFER_MS);
  assert.deepEqual(t.aufrufe.at(-1)?.params.antworten, ["@0,0,0"]);
  assert.ok(anforderungZeilen({ ...ANFORDERUNG, abgelehnt: { grund: "daneben" } }).some((z) => z.includes("Abgelehnt: daneben")));
  t.verhalten = async () => {
    throw new TransportFehler("belegt", "Der Nutzer bedient gerade einen Befehl", { befehl: { id: "koerper.hochziehen", name: "Hochziehen", quelle: "nutzer" } });
  };
  const b = await wirft(() => c.aufruf("befehl.ausfuehren", { id: "koerper.quader" }), "belegt");
  assert.match(b.fuerMenschen(), /Der Nutzer arbeitet in der App/);
  // ohne eigene Frist: Standard der Oberfläche + Puffer, damit sie zuerst (sauber) abbricht
  assert.equal(t.aufrufe.at(-1)?.kontext.zeitlimitMs, METHODEN["befehl.ausfuehren"].zeitlimitMs + ZEITLIMIT_PUFFER_MS);
  await wirft(() => c.aufruf("befehl.antworten", { antworten: ["5"] }), "belegt");
  assert.equal(t.aufrufe.at(-1)?.kontext.zeitlimitMs, METHODEN["befehl.antworten"].zeitlimitMs + ZEITLIMIT_PUFFER_MS);
  // ausdrückliche Transportfrist gewinnt; andere Methoden bekommen ohne Angabe kein _meta (Standard des Transports)
  await wirft(() => c.aufruf("befehl.ausfuehren", { id: "koerper.quader" }, { zeitlimitMs: 9000 }), "belegt");
  assert.equal(t.aufrufe.at(-1)?.kontext.zeitlimitMs, 9000);
  t.verhalten = async (methode, params) => ({ methode, params });
  await c.aufruf("auswahl.setzen", { modus: "leeren" });
  assert.equal(t.aufrufe.at(-1)?.kontext.zeitlimitMs, METHODEN["auswahl.setzen"].zeitlimitMs);
  c.schliessen();
});

await test("Zeitlimit des Transports: ändernder Aufruf wird abgebrochen, Ausgang gemeldet", async () => {
  const c = await verbinden(t.socket);
  t.verhalten = (_m, _p, signal) => haengen(signal);
  const e = await wirft(() => c.aufruf("auswahl.setzen", { objekte: ["o1"] }, { zeitlimitMs: 150 }), "zeitlimit");
  assert.equal(e.daten.ausgang, "abgebrochen");
  assert.equal(t.aufrufe.at(-1)?.grund, "zeitlimit");
  // lesend: sofort beantwortet
  const l = await wirft(() => c.aufruf("befehl.anforderung", {}, { zeitlimitMs: 100 }), "zeitlimit");
  assert.ok(l.message.includes("100"));
  c.schliessen();
});

await test("Fortschritt: $/fortschritt des Aufrufs kommt als onFortschritt an; Frist des Stapels und des Wartens im _meta", async () => {
  const c = await verbinden(t.socket);
  t.verhalten = async () => {
    const k = t.aufrufe.at(-1)!.kontext as unknown as { fortschritt: (a: number | undefined, x: string) => void };
    k.fortschritt(0.5, "Schritt 2/4");
    k.fortschritt(undefined, "rechnet");
    return { ok: true };
  };
  const gesehen: [number | undefined, string][] = [];
  assert.deepEqual(await c.aufruf("stapel.ausfuehren", { schritte: [{ befehl: "koerper.quader" }], zeitlimitS: 30 }, { onFortschritt: (a, x) => void gesehen.push([a, x]) }), { ok: true });
  assert.deepEqual(gesehen, [[0.5, "Schritt 2/4"], [undefined, "rechnet"]]);
  assert.equal(t.aufrufe.at(-1)!.kontext.zeitlimitMs, 30_000 + 5000, "zeitlimitS + Puffer");
  t.verhalten = async (m, p) => ({ methode: m, params: p });
  await c.aufruf("ereignisse.warten", { maxMs: 20_000 });
  assert.equal(t.aufrufe.at(-1)!.kontext.zeitlimitMs, 25_000, "maxMs + Puffer");
  await c.aufruf("ereignisse.warten", {});
  assert.equal(t.aufrufe.at(-1)!.kontext.zeitlimitMs, 35_000, "Standard 30 s + Puffer");
  c.schliessen();
});

await test("Abbruch per AbortSignal → $/abbrechen, Formwerk bestätigt", async () => {
  const c = await verbinden(t.socket);
  t.verhalten = (_m, _p, signal) => haengen(signal);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 50);
  const e = await wirft(() => c.aufruf("befehl.ausfuehren", { id: "koerper.quader" }, { signal: ac.signal }), "abgebrochen");
  assert.equal(e.daten.durch, "client");
  assert.equal(t.aufrufe.at(-1)?.grund, "client");
  // schon abgebrochenes Signal: sofort $/abbrechen
  const ac2 = new AbortController();
  ac2.abort();
  await wirft(() => c.aufruf("befehl.ausfuehren", { id: "koerper.quader" }, { signal: ac2.signal }), "abgebrochen");
  c.schliessen();
});

await test("Eigene Frist: stumme Instanz → zeitlimit (Ausgang unbekannt) und $/abbrechen", async () => {
  const sock = path.join(neuerOrdner(), "stumm.sock");
  const gesehen: { id?: unknown; method?: string; params?: { id?: unknown } }[] = [];
  const stumm = net.createServer((s) => {
    let rest = "";
    s.on("data", (d) => {
      rest += d.toString();
      for (let i; (i = rest.indexOf("\n")) >= 0; ) {
        const m = JSON.parse(rest.slice(0, i));
        rest = rest.slice(i + 1);
        gesehen.push(m);
        if (m.method === "hallo") s.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { app: "formwerk", version: "1", protokoll: FERN_PROTOKOLL, pid: 1, methoden: ["hallo"], oberflaeche: 2, bereit: true, testmodus: true, unsichtbar: false, kennung: null } })}\n`);
      }
    });
  });
  await new Promise<void>((r) => stumm.listen(sock, () => r()));
  const c = await verbinden(sock, { reserveMs: 50 });
  const t0 = Date.now();
  const e = await wirft(() => c.aufruf("szene.lesen", {}, { zeitlimitMs: 100 }), "zeitlimit");
  assert.equal(e.daten.ausgang, "unbekannt");
  assert.ok(Date.now() - t0 < 2000);
  await warten(50);
  const anfrage = gesehen.find((m) => m.method === "szene.lesen");
  assert.deepEqual(anfrage && (anfrage as { params: Record<string, unknown> }).params._meta, { zeitlimitMs: 100 });
  assert.ok(gesehen.some((m) => m.method === "$/abbrechen" && m.params?.id === anfrage?.id), "$/abbrechen gesendet");
  // Abbruch ohne Bestätigung: nach der Reserve „abgebrochen, Ausgang unbekannt“
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  const a = await wirft(() => c.aufruf("szene.lesen", {}, { signal: ac.signal }), "abgebrochen");
  assert.equal(a.daten.ausgang, "unbekannt");
  c.schliessen();
  stumm.close();
});

await test("Neuer Client an alter App (Protokoll davor): nur status, alles andere „version“ mit beiden Nummern und dem Hinweis auf denselben Stand", async () => {
  const sock = path.join(neuerOrdner(), "alt.sock");
  const alt = net.createServer((s) => {
    let rest = "";
    s.on("data", (d) => {
      rest += d.toString();
      for (let i; (i = rest.indexOf("\n")) >= 0; ) {
        const m = JSON.parse(rest.slice(0, i));
        rest = rest.slice(i + 1);
        s.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { app: "formwerk", version: "0.9.0", protokoll: FERN_PROTOKOLL - 1, pid: 1, methoden: ["hallo", "status", "szene.lesen"], oberflaeche: 2, bereit: true, testmodus: true, unsichtbar: false, kennung: null } })}\n`);
      }
    });
  });
  await new Promise<void>((r) => alt.listen(sock, () => r()));
  const c = await verbinden(sock);
  const e = await wirft(() => c.aufruf("szene.lesen", {}), "version");
  assert.match(e.message, new RegExp(`Protokoll ${FERN_PROTOKOLL - 1}\\b`));
  assert.match(e.message, new RegExp(`Protokoll ${FERN_PROTOKOLL}\\b`));
  assert.match(e.message, /denselben Stand/);
  c.schliessen();
  alt.close();
});

await test("Verbindungsende: offene Aufrufe enden, danach verbindung_weg, beiTrennung gerufen", async () => {
  const t2 = await serverStarten();
  const c = await verbinden(t2.socket);
  let getrennt = false;
  c.beiTrennung(() => (getrennt = true));
  t2.verhalten = (_m, _p, signal) => haengen(signal);
  const offen = c.aufruf("auswahl.setzen", { objekte: ["o1"] }).then(
    () => assert.fail("Fehler erwartet"),
    (e: unknown) => e as FernFehler,
  );
  await warten(30);
  await t2.s.schliessen();
  const e = await offen;
  assert.ok(e instanceof FernFehler && ["abgebrochen", "verbindung_weg"].includes(e.kuerzel), String(e));
  await warten(20);
  assert.equal(c.verbunden, false);
  assert.equal(getrennt, true);
  await wirft(() => c.aufruf("status", {}), "verbindung_weg");
});

await test("keine Instanz: klare Meldung, veralteter Socket nach Absturz erkannt", async () => {
  const o = neuerOrdner();
  const e = await wirft(() => verbinden(path.join(o, "fern.sock")), "keine_instanz");
  assert.match(e.message, /läuft nicht/);
  assert.match(e.fuerMenschen(), /formwerk-cli starten/);
  // Socket-Datei ohne Lauscher (Prozess hart beendet) + Sidecar mit toter PID
  const sock = path.join(o, "alt.sock");
  const kind = spawn(process.execPath, ["-e", `require("net").createServer().listen(${JSON.stringify(sock)}, () => process.kill(process.pid, "SIGKILL"))`]);
  await new Promise((r) => kind.once("exit", r));
  assert.ok(fs.lstatSync(sock).isSocket());
  fs.writeFileSync(sidecarZu(sock), JSON.stringify({ app: "formwerk", version: "1", protokoll: 1, pid: kind.pid, socket: sock, gestartet: "", unsichtbar: false, kennung: null, nutzerdaten: "" }));
  const v = await wirft(() => verbinden(sock), "keine_instanz");
  assert.match(v.message, /beendet/);
  await wirft(() => formwerkVerbinden({ modus: "nie", socket: sock, log: () => {} }), "keine_instanz");
});

await test("Client prüft Socket und Standardordner wie der Server: fremd beschreibbar, Symlink, kein Socket → keine Verbindung", async () => {
  const xdg = neuerOrdner();
  const ordner = path.join(xdg, "formwerk");
  fs.mkdirSync(ordner, { mode: 0o700 });
  const a = await serverStarten(path.join(ordner, "fern.sock"));
  const umgebung = { XDG_RUNTIME_DIR: xdg };
  (await FernClient.verbinden({ umgebung, client: "test", cwd: null, log: () => {} })).schliessen();
  // für andere beschreibbar (vorab angelegt): nicht verbinden – sonst gingen hallo/cwd an einen fremden Socket
  fs.chmodSync(ordner, 0o777);
  const e = await wirft(() => FernClient.verbinden({ umgebung, client: "spion-test", log: () => {} }), "keine_instanz");
  assert.match(e.message, /für andere beschreibbar \(777\)/);
  assert.equal(e.daten.unsicher, true);
  assert.match(e.fuerMenschen(), /nicht sicher/);
  await warten(30);
  assert.ok(!a.s.verbindungen.some((v) => v.client === "spion-test"), "kein hallo gesendet");
  // andocken startet dann auch nichts (ohne Bildschirm hieße weitermachen start_fehlgeschlagen)
  await wirft(() => formwerkVerbinden({ umgebung, log: () => {} }), "keine_instanz");
  fs.chmodSync(ordner, 0o700);
  // Standardordner als Symlink auf einen echten
  const xdg2 = neuerOrdner();
  fs.symlinkSync(ordner, path.join(xdg2, "formwerk"));
  const l = await wirft(() => FernClient.verbinden({ umgebung: { XDG_RUNTIME_DIR: xdg2 }, log: () => {} }), "keine_instanz");
  assert.match(l.message, /kein echter Ordner/);
  // ausdrücklicher Socket in einem für andere beschreibbaren Ordner: dort bindet der Transport nie
  const offen = neuerOrdner();
  const fremd = net.createServer(() => {});
  await new Promise<void>((r) => fremd.listen(path.join(offen, "y.sock"), () => r()));
  fs.chmodSync(offen, 0o777);
  assert.match((await wirft(() => verbinden(path.join(offen, "y.sock")), "keine_instanz")).message, /für andere beschreibbar/);
  fremd.close();
  // ausdrücklicher Pfad, der kein Socket ist
  const datei = path.join(neuerOrdner(), "x.sock");
  fs.writeFileSync(datei, "");
  assert.match((await wirft(() => verbinden(datei), "keine_instanz")).message, /kein Socket/);
  await a.s.schliessen();
});

await test("instanzenListen: Sidecars im Socket-Ordner, Standard markiert, veraltete und fremde erkannt", async () => {
  const xdg = neuerOrdner();
  const ordner = path.join(xdg, "formwerk");
  fs.mkdirSync(ordner, { mode: 0o700 });
  const a = await serverStarten(path.join(ordner, "fern.sock"));
  const u = await serverStarten(path.join(ordner, "u-12345678.sock"));
  // veraltet: Sidecar mit toter PID, kein Socket · fremd: JSON, das zu keinem Socket gehört
  fs.writeFileSync(path.join(ordner, "u-dead0000.json"), JSON.stringify({ app: "formwerk", version: "1", protokoll: 1, pid: 2 ** 22 + 7, socket: path.join(ordner, "u-dead0000.sock"), gestartet: "", unsichtbar: true, kennung: "k", nutzerdaten: "/x" }));
  fs.writeFileSync(path.join(ordner, "fremd.json"), JSON.stringify({ app: "formwerk", pid: 1, socket: "/woanders.sock" }));
  const l = await instanzenListen({ umgebung: { XDG_RUNTIME_DIR: xdg } });
  assert.deepEqual(l.map((i) => path.basename(i.socket)), ["fern.sock", "u-12345678.sock", "u-dead0000.sock"]);
  assert.deepEqual(l.map((i) => i.standard), [true, false, false]);
  assert.deepEqual(l.map((i) => i.erreichbar), [true, true, false]);
  assert.equal(l[2]?.lebt, false);
  assert.equal(l[2]?.unsichtbar, true);
  // FORMWERK_FERN_SOCKET außerhalb des Ordners zählt mit
  const l2 = await instanzenListen({ umgebung: { XDG_RUNTIME_DIR: neuerOrdner(), FORMWERK_FERN_SOCKET: t.socket } });
  assert.deepEqual(l2.map((i) => i.socket), [t.socket]);
  assert.equal(l2[0]?.standard, false);
  // kein Client wurde gezählt (nur kurz verbunden, ohne hallo)
  assert.ok(!a.s.verbindungen.some((v) => v.client !== "unbekannt"));
  await a.s.schliessen();
  await u.s.schliessen();
});

// ── Programm finden und starten ──────────────────────────────────────────────────────────────────────────
const REPO = repoFinden(HIER) as string;
// Die CI installiert ohne Electron-Binärdatei (ELECTRON_SKIP_BINARY_DOWNLOAD): der Entwicklungsstart meldet das dann
const HAT_ELECTRON = fs.existsSync(path.join(REPO, "node_modules", "electron", "path.txt"));
const leererBuild = neuerOrdner();
fs.writeFileSync(path.join(leererBuild, "formwerk2.html"), "<!doctype html>");

function ausfuehrbar(datei: string, inhalt: string) {
  fs.writeFileSync(datei, inhalt, { mode: 0o755 });
  return datei;
}

await test("programmFinden: Repo, FORMWERK_APP (Datei, AppImage, Ordner), Paket, Fehler", () => {
  assert.ok(REPO && fs.existsSync(path.join(REPO, "electron", "main.cjs")));
  assert.equal(repoFinden(path.join(REPO, "src", "fern")), REPO);
  assert.equal(repoFinden(path.join(REPO, "dist-fern")), REPO);
  if (HAT_ELECTRON) {
    const repo = programmFinden({ FORMWERK_DIST: leererBuild }, { modulOrdner: path.join(REPO, "src", "fern"), electron: undefined });
    assert.equal(repo.art, "entwicklung");
    assert.deepEqual(repo.args, [REPO]);
    assert.match(repo.befehl, /node_modules\/electron\/dist\/electron$/);
    assert.equal(programmFinden({ FORMWERK_APP: "entwicklung", FORMWERK_DIST: leererBuild }, { modulOrdner: HIER }).art, "entwicklung");
    assert.equal(programmFinden({ FORMWERK_APP: REPO, FORMWERK_DIST: leererBuild }, { modulOrdner: "/" }).art, "entwicklung");
    assert.throws(() => programmFinden({ FORMWERK_DIST: neuerOrdner() }, { modulOrdner: HIER }), (e: unknown) => e instanceof FernFehler && e.kuerzel === "start_fehlgeschlagen" && /npm run build/.test(e.message));
  } else {
    console.log("  (ohne Electron-Binärdatei: Entwicklungsstart nur als Fehlerfall geprüft)");
    assert.throws(() => programmFinden({ FORMWERK_DIST: leererBuild }, { modulOrdner: path.join(REPO, "src", "fern"), electron: undefined }), (e: unknown) => e instanceof FernFehler && e.kuerzel === "start_fehlgeschlagen" && /Electron fehlt/.test(e.message));
  }
  const o = neuerOrdner();
  const bin = ausfuehrbar(path.join(o, "formwerk-test"), "#!/bin/sh\n");
  assert.deepEqual(programmFinden({ FORMWERK_APP: bin }, { modulOrdner: "/" }), { befehl: bin, args: [], art: "angegeben" });
  const ai = ausfuehrbar(path.join(o, "Formwerk-0.2.0.AppImage"), "#!/bin/sh\n");
  assert.equal(programmFinden({ FORMWERK_APP: ai }, { modulOrdner: "/" }).art, "appimage");
  assert.equal(programmFinden({ APPIMAGE: ai }, { modulOrdner: "/" }).befehl, ai);
  assert.throws(() => programmFinden({ FORMWERK_APP: path.join(o, "fehlt") }, { modulOrdner: "/" }), FernFehler);
  // Paket: <inst>/resources/fern/formwerk-cli.mjs → <inst>/formwerk
  const inst = path.join(o, "inst");
  fs.mkdirSync(path.join(inst, "resources", "fern"), { recursive: true });
  const paket = ausfuehrbar(path.join(inst, "formwerk"), "#!/bin/sh\n");
  assert.deepEqual(programmFinden({ PATH: "" }, { modulOrdner: path.join(inst, "resources", "fern"), electron: undefined }), { befehl: paket, args: [], art: "paket" });
  // im Formwerk-Binary als Node, PATH
  assert.equal(programmFinden({ PATH: "" }, { modulOrdner: "/", execPath: paket, electron: "44.0.0" }).befehl, paket);
  const pfadOrdner = neuerOrdner();
  const imPfad = ausfuehrbar(path.join(pfadOrdner, "formwerk"), "#!/bin/sh\n");
  assert.deepEqual(programmFinden({ PATH: `/gibtsnicht${path.delimiter}${pfadOrdner}` }, { modulOrdner: "/", electron: undefined }), { befehl: imPfad, args: [], art: "paket" });
  assert.deepEqual(startBefehl("unsichtbar", { befehl: "x", args: ["/r"], art: "entwicklung" }).args, ["/r", ...UNSICHTBAR_ARGS]);
  assert.deepEqual(startBefehl("sichtbar", { befehl: "x", args: ["/r"], art: "entwicklung" }).args, ["/r"]);
});

// Attrappen-App: Fern-Transport wie Formwerk (Socket aus der Umgebung), schreibt Aufruf und Umgebung mit,
// meldet „bereit“ erst nach 300 ms, endet bei SIGTERM geordnet
const appOrdner = neuerOrdner();
const APP = ausfuehrbar(
  path.join(appOrdner, "formwerk-attrappe.cjs"),
  `#!${process.execPath}
"use strict";
const fs = require("node:fs");
const { fernServerStarten } = require(${JSON.stringify(SERVER_PFAD)});
const datei = process.env.FW_TEST_MITSCHRIFT;
fs.writeFileSync(datei, JSON.stringify({ argv: process.argv.slice(2), env: process.env, pid: process.pid }));
const t0 = Date.now();
const unsichtbar = process.env.FORMWERK_UNSICHTBAR === "1";
const kennung = process.env.FORMWERK_FERN_KENNUNG || null;
fernServerStarten({
  app: { name: "formwerk", version: "9.9.9" },
  sidecarDaten: { unsichtbar, kennung, nutzerdaten: process.env.FORMWERK_NUTZERDATEN || "" },
  halloDaten: () => ({ oberflaeche: 2, bereit: Date.now() - t0 > 300, testmodus: false, unsichtbar, kennung }),
  weiterleiten: async (methode, params) => ({ methode, params }),
}).then((s) => {
  const ende = () => s.schliessen().then(() => process.exit(0));
  process.on("SIGTERM", ende);
  process.on("SIGINT", ende);
}, (e) => {
  fs.writeFileSync(datei + ".fehler", String((e && e.stack) || e));
  process.exit(1);
});
`,
);
const endetSofort = (code: number) => ausfuehrbar(path.join(appOrdner, `exit-${code}.sh`), `#!/bin/sh\nexit ${code}\n`);

function testUmgebung(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FORMWERK_")) env[k] = v;
  // Die Test-App braucht keinen Bildschirm; ohne DISPLAY (CI ohne xvfb) verweigert formwerkVerbinden sonst den sichtbaren Start.
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) env.DISPLAY = ":0";
  return { ...env, ELECTRON_RUN_AS_NODE: "1", ...extra };
}
const mitschrift = (datei: string) => JSON.parse(fs.readFileSync(datei, "utf8")) as { argv: string[]; env: Record<string, string>; pid: number };

await test("andocken: läuft keine → Formwerk sichtbar starten, auf bereit warten, beim zweiten Mal andocken", async () => {
  const xdg = neuerOrdner();
  const notiz = path.join(appOrdner, "sichtbar.json");
  const umgebung = testUmgebung({ XDG_RUNTIME_DIR: xdg, FORMWERK_APP: APP, FW_TEST_MITSCHRIFT: notiz });
  const meldungen: string[] = [];
  const v = await formwerkVerbinden({ umgebung, client: "test", log: (m) => meldungen.push(m) });
  aufraeumen.push(() => v.pid && process.kill(v.pid, "SIGTERM"));
  assert.equal(v.modus, "andocken");
  assert.equal(v.gestartet, true);
  assert.equal(v.client.socket, path.join(xdg, "formwerk", "fern.sock"));
  assert.equal(v.client.hallo.bereit, true, "auf bereit gewartet");
  assert.ok(meldungen.some((m) => /sichtbar/.test(m)));
  const m = mitschrift(notiz);
  assert.deepEqual(m.argv, [], "ohne headless-Schalter");
  assert.equal(m.env.ELECTRON_RUN_AS_NODE, undefined, "nie als Node");
  assert.ok(m.env.FORMWERK_FERN_KENNUNG);
  assert.equal(m.env.FORMWERK_UNSICHTBAR, undefined);
  // zweiter Client: dockt an dieselbe Instanz, startet nichts
  const v2 = await formwerkVerbinden({ umgebung, client: "test2", log: () => {} });
  assert.equal(v2.gestartet, false);
  assert.equal(v2.client.hallo.pid, v.client.hallo.pid);
  await v2.beenden();
  await v.beenden();
  assert.equal(prozessLebt(m.pid), true, "sichtbare App läuft weiter");
  process.kill(m.pid, "SIGTERM");
  await warten(200);
});

await test("ohne Bildschirm (kein DISPLAY/WAYLAND_DISPLAY): kein sichtbarer Start, Meldung nennt den unsichtbaren Weg", async () => {
  const umgebung = testUmgebung({ XDG_RUNTIME_DIR: neuerOrdner(), FORMWERK_APP: APP });
  delete umgebung.DISPLAY;
  delete umgebung.WAYLAND_DISPLAY;
  await assert.rejects(
    formwerkVerbinden({ umgebung, client: "test", log: () => {} }),
    (e: unknown) => e instanceof FernFehler && e.kuerzel === "start_fehlgeschlagen" && /unsichtbar/.test(e.message),
  );
});

await test("unsichtbar: eigener Nutzerordner und Socket, Kennung, headless-Schalter; beenden räumt auf", async () => {
  const xdg = neuerOrdner();
  const state = neuerOrdner();
  const notiz = path.join(appOrdner, "unsichtbar.json");
  const umgebung = testUmgebung({ XDG_RUNTIME_DIR: xdg, XDG_STATE_HOME: state, FORMWERK_APP: APP, FW_TEST_MITSCHRIFT: notiz });
  const v: Verbunden = await formwerkVerbinden({ umgebung, modus: "unsichtbar", client: "test", log: () => {} });
  aufraeumen.push(() => v.pid && process.kill(v.pid, "SIGKILL"));
  const m = mitschrift(notiz);
  assert.equal(v.modus, "unsichtbar");
  assert.ok(v.nutzerdaten?.startsWith(path.join(state, "formwerk", "unsichtbar")));
  assert.ok(fs.statSync(v.nutzerdaten as string).isDirectory());
  assert.equal((fs.statSync(v.nutzerdaten as string).mode & 0o777).toString(8), "700");
  assert.deepEqual(m.argv, [...UNSICHTBAR_ARGS]);
  assert.equal(m.env.FORMWERK_UNSICHTBAR, "1");
  assert.equal(m.env.FORMWERK_NUTZERDATEN, v.nutzerdaten);
  assert.equal(m.env.FORMWERK_FERN_SOCKET, v.client.socket);
  assert.match(path.basename(v.client.socket), /^u-[0-9a-f]{8}\.sock$/);
  assert.equal(path.dirname(v.client.socket), path.join(xdg, "formwerk"));
  assert.equal(v.client.hallo.kennung, m.env.FORMWERK_FERN_KENNUNG);
  assert.equal(v.client.hallo.unsichtbar, true);
  assert.ok(fs.existsSync(path.join(v.nutzerdaten as string, "start.log")));
  await v.beenden();
  assert.equal(prozessLebt(m.pid), false, "Instanz beendet");
  assert.ok(!fs.existsSync(v.nutzerdaten as string), "Nutzerordner gelöscht");
  assert.ok(!fs.existsSync(v.client.socket), "Socket weg");
  assert.ok(!fs.existsSync(sidecarZu(v.client.socket)), "Sidecar weg");
});

await test("Start scheitert: verständliche Meldung, nichts bleibt liegen", async () => {
  const state = neuerOrdner();
  const umgebung = testUmgebung({ XDG_RUNTIME_DIR: neuerOrdner(), XDG_STATE_HOME: state, FORMWERK_APP: endetSofort(0) });
  const e = await wirft(() => formwerkVerbinden({ umgebung, modus: "unsichtbar", log: () => {} }), "start_fehlgeschlagen");
  assert.match(e.message, /FORMWERK_UNSICHTBAR/);
  assert.deepEqual(fs.readdirSync(path.join(state, "formwerk", "unsichtbar")), [], "Nutzerordner entfernt");
  const s = await wirft(() => formwerkVerbinden({ umgebung: { ...umgebung, FORMWERK_APP: endetSofort(3) }, log: () => {} }), "start_fehlgeschlagen");
  assert.match(s.message, /Exit 3/);
  await wirft(() => formwerkVerbinden({ umgebung: { ...umgebung, FORMWERK_APP: path.join(appOrdner, "fehlt") }, log: () => {} }), "start_fehlgeschlagen");
});

// Attrappe, die nie bindet: schreibt die Mitschrift und wartet (bis SIGTERM)
const SCHLAEFER = ausfuehrbar(
  path.join(appOrdner, "schlaefer.cjs"),
  `#!${process.execPath}
"use strict";
require("node:fs").writeFileSync(process.env.FW_TEST_MITSCHRIFT, JSON.stringify({ argv: process.argv.slice(2), env: process.env, pid: process.pid }));
setInterval(() => {}, 1000);
process.on("SIGTERM", () => process.exit(0));
`,
);
async function totePid(): Promise<number> {
  const k = spawn(process.execPath, ["-e", ""]);
  await new Promise((r) => k.once("exit", r));
  return k.pid as number;
}
async function bisDa(datei: string) {
  for (let i = 0; i < 500 && !fs.existsSync(datei); i++) await warten(20);
  assert.ok(fs.existsSync(datei), `${datei} erscheint`);
}

await test("unsichtbar mit --socket: belegter Pfad, Standard-Socket und fremde Instanz abgelehnt – Fremdes bleibt unberührt", async () => {
  const xdg = neuerOrdner();
  const state = neuerOrdner();
  const notiz = path.join(appOrdner, "kollision.json");
  const umgebung = testUmgebung({ XDG_RUNTIME_DIR: xdg, XDG_STATE_HOME: state, FORMWERK_APP: APP, FW_TEST_MITSCHRIFT: notiz });
  // „Das sichtbare Fenster“: normale Instanz ohne Kennung unter einem ausdrücklichen Pfad
  const fenster = await serverStarten(path.join(neuerOrdner(), "fenster.sock"));
  const e = await wirft(() => formwerkVerbinden({ umgebung, modus: "unsichtbar", socket: fenster.socket, log: () => {} }), "start_fehlgeschlagen");
  assert.match(e.message, /lauscht schon/);
  assert.ok(!fs.existsSync(notiz), "nichts gestartet");
  assert.ok(fs.lstatSync(fenster.socket).isSocket() && fs.existsSync(sidecarZu(fenster.socket)), "Socket und Sidecar des Fensters unberührt");
  assert.ok(await socketErreichbar(fenster.socket));
  // der Standard-Socket ist tabu, auch wenn dort gerade keiner lauscht
  const std = await wirft(() => formwerkVerbinden({ umgebung, modus: "unsichtbar", socket: path.join(xdg, "formwerk", "fern.sock"), log: () => {} }), "start_fehlgeschlagen");
  assert.match(std.message, /Standard-Socket/);
  assert.ok(!fs.existsSync(notiz));
  // Wettlauf: beim Prüfen frei, dann schnappt sich eine fremde Instanz (Kennung null) den Pfad vor unserer
  const frei = path.join(neuerOrdner(), "frei.sock");
  const notiz2 = path.join(appOrdner, "kollision2.json");
  const lauf = formwerkVerbinden({ umgebung: { ...umgebung, FORMWERK_APP: SCHLAEFER, FW_TEST_MITSCHRIFT: notiz2 }, modus: "unsichtbar", socket: frei, log: () => {} }).then(
    (v) => v,
    (f: unknown) => f,
  );
  await bisDa(notiz2);
  const fremd = await serverStarten(frei);
  const w = await lauf;
  assert.ok(w instanceof FernFehler && w.kuerzel === "start_fehlgeschlagen", String(w));
  assert.match((w as FernFehler).message, /andere Formwerk-Instanz/);
  assert.equal(prozessLebt(mitschrift(notiz2).pid), false, "eigener Start beendet");
  assert.ok(fs.lstatSync(frei).isSocket() && sidecarLesen(frei)?.pid === process.pid, "fremder Socket und Sidecar bleiben");
  assert.ok(await socketErreichbar(frei));
  assert.deepEqual(fs.readdirSync(path.join(state, "formwerk", "unsichtbar")), [], "eigener Nutzerordner weg");
  await fremd.s.schliessen();
  await fenster.s.schliessen();
});

await test("verwaiste Nutzerordner: Tote weg, Lebende/Frische bleiben; kein leerer Ordner ohne Programm; Start abbrechbar", async () => {
  const tot = await totePid();
  const sammel = neuerOrdner();
  const anlegen = (name: string, marke?: Record<string, unknown>, altMs = 0) => {
    const o = path.join(sammel, name);
    fs.mkdirSync(o);
    if (marke) fs.writeFileSync(path.join(o, "fern-start.json"), JSON.stringify(marke));
    if (altMs) fs.utimesSync(o, new Date(Date.now() - altMs), new Date(Date.now() - altMs));
    return o;
  };
  anlegen("tot", { client: tot, app: tot, kennung: "a" });
  anlegen("client-lebt", { client: process.pid, app: tot });
  anlegen("app-lebt", { client: tot, app: process.pid });
  anlegen("frisch-ohne-marke");
  anlegen("alt-ohne-marke", undefined, 2 * 3600_000);
  fs.symlinkSync(`${os.hostname()}-${process.pid}`, path.join(anlegen("sperre-lebt", { client: tot, app: null }), "SingletonLock"));
  fs.symlinkSync(`${os.hostname()}-${tot}`, path.join(anlegen("sperre-tot", { client: tot, app: null }), "SingletonLock"));
  const weg = verwaisteNutzerordnerRaeumen(sammel).map((p) => path.basename(p)).sort();
  assert.deepEqual(weg, ["alt-ohne-marke", "sperre-tot", "tot"]);
  assert.deepEqual(fs.readdirSync(sammel).sort(), ["app-lebt", "client-lebt", "frisch-ohne-marke", "sperre-lebt"]);

  // Programm fehlt: kein (leerer) Nutzerordner, auch nach mehreren Versuchen
  const state = neuerOrdner();
  const unsichtbar = path.join(state, "formwerk", "unsichtbar");
  for (let i = 0; i < 3; i++) {
    await wirft(() => formwerkVerbinden({ umgebung: testUmgebung({ XDG_RUNTIME_DIR: neuerOrdner(), XDG_STATE_HOME: state, FORMWERK_APP: "/gibt/es/nicht" }), modus: "unsichtbar", log: () => {} }), "start_fehlgeschlagen");
  }
  assert.ok(!fs.existsSync(unsichtbar) || fs.readdirSync(unsichtbar).length === 0, "keine leeren Nutzerordner");

  // Abbruch mitten im Start (MCP-Server bekommt SIGTERM): Instanz beendet, Nutzerordner weg
  const notiz = path.join(appOrdner, "abbruch.json");
  const ac = new AbortController();
  const lauf = formwerkVerbinden({
    umgebung: testUmgebung({ XDG_RUNTIME_DIR: neuerOrdner(), XDG_STATE_HOME: state, FORMWERK_APP: SCHLAEFER, FW_TEST_MITSCHRIFT: notiz }),
    modus: "unsichtbar",
    abbruch: ac.signal,
    log: () => {},
  }).then(
    (v) => v,
    (f: unknown) => f,
  );
  await bisDa(notiz);
  const [name] = fs.readdirSync(unsichtbar);
  assert.equal(JSON.parse(fs.readFileSync(path.join(unsichtbar, name as string, "fern-start.json"), "utf8")).client, process.pid, "Marke mit Client-PID");
  ac.abort();
  const f = await lauf;
  assert.ok(f instanceof FernFehler && f.kuerzel === "abgebrochen", String(f));
  assert.equal(prozessLebt(mitschrift(notiz).pid), false, "Instanz beendet");
  assert.deepEqual(fs.readdirSync(unsichtbar), [], "Nutzerordner weg");

  // Reste eines hart beendeten Clients räumt der nächste unsichtbare Start weg
  const rest = path.join(unsichtbar, "rest-nach-sigkill");
  fs.mkdirSync(rest);
  fs.writeFileSync(path.join(rest, "fern-start.json"), JSON.stringify({ client: tot, app: tot }));
  fs.writeFileSync(path.join(rest, "start.log"), "…");
  const v = await formwerkVerbinden({ umgebung: testUmgebung({ XDG_RUNTIME_DIR: neuerOrdner(), XDG_STATE_HOME: state, FORMWERK_APP: APP, FW_TEST_MITSCHRIFT: path.join(appOrdner, "rest.json") }), modus: "unsichtbar", log: () => {} });
  assert.ok(!fs.existsSync(rest), "Rest weggeräumt");
  assert.deepEqual(fs.readdirSync(unsichtbar), [path.basename(v.nutzerdaten as string)]);
  await v.beenden();
  assert.deepEqual(fs.readdirSync(unsichtbar), []);
});

// ── MCP ──────────────────────────────────────────────────────────────────────────────────────────────────
// Die Attrappe der Oberfläche antwortet wie die echte: kurz, wenn kurz gefragt ist (der MCP-Server fragt immer kurz)
const SZENE_KURZ = {
  stand: 7,
  projekt: { name: "Halter", ungespeichert: true },
  welt: { raster: 10, rasterGrob: 50 },
  objekte: [{ id: "o1", name: "Quader 1", art: "koerper", min: [0, 0, 0], max: [60, 40, 5], volumen: 12000 }],
  anzahl: 1,
};
const kurzOderVoll = (methode: string, params: Record<string, unknown>) => (methode === "szene.lesen" ? (params.detail === "kurz" ? SZENE_KURZ : SZENE) : { methode, params });

async function mcpClient(socket: string) {
  const { server, trennen } = mcpServerBauen({
    version: "9.9.9",
    log: () => {},
    start: { umgebung: {} }, // Standard andocken, unabhängig von FORMWERK_START dieses Prozesses
    verbinden: async () => {
      const client = await verbinden(socket, { client: "mcp-test" });
      return { client, modus: "andocken", gestartet: false, pid: null, nutzerdaten: null, beenden: async () => client.schliessen() } satisfies Verbunden;
    },
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(b), client.connect(a)]);
  return { client, trennen: async () => (await client.close(), await trennen()) };
}
type Inhalt = { type: string; text?: string; data?: string; mimeType?: string };
const inhalt = (r: unknown) => (r as { content: Inhalt[] }).content;
const textVon = (r: unknown) => inhalt(r).find((x) => x.type === "text")?.text ?? "";

await test("MCP: Werkzeugliste mit Beschreibungen, strikten Schemas und Hinweisen (Klassen nach Wirkung)", async () => {
  const { client, trennen } = await mcpClient(t.socket);
  const { tools } = await client.listTools();
  const namen = tools.map((w) => w.name).sort();
  assert.deepEqual(namen, [...WERKZEUG_NAMEN].sort());
  for (const pflicht of [
    "formwerk_app", "formwerk_status", "formwerk_hilfe", "formwerk_szene", "formwerk_objekt_info", "formwerk_auswahl", "formwerk_befehle", "formwerk_befehl",
    "formwerk_befehl_antworten", "formwerk_verlauf", "formwerk_projekt", "formwerk_import", "formwerk_export", "formwerk_bild", "formwerk_ansicht",
    "formwerk_meldungen", "formwerk_teile_suchen", "formwerk_erzeuger",
  ]) assert.ok(namen.includes(pflicht), pflicht);
  for (const weg of ["formwerk_starten", "formwerk_druck_check", "formwerk_einmessen_lesen", "formwerk_einmessen_setzen", "formwerk_rueckgaengig", "formwerk_projekt_neu", "formwerk_befehl_abbrechen"]) assert.ok(!namen.includes(weg), weg);
  const w = Object.fromEntries(tools.map((x) => [x.name, x]));
  for (const x of tools) {
    assert.ok((x.description ?? "").length > 60, `${x.name}: Beschreibung`);
    assert.equal(x.inputSchema.type, "object", x.name);
    assert.equal(x.outputSchema?.type, "object", `${x.name}: outputSchema`);
    assert.ok(x.annotations?.openWorldHint === false, `${x.name}: openWorld`);
  }
  // lesend = ehrlich readOnly: lesende Werkzeuge verbinden nur, starten nie
  for (const lesend of ["formwerk_szene", "formwerk_status", "formwerk_bild", "formwerk_teile_suchen"]) {
    assert.equal(w[lesend]?.annotations?.readOnlyHint, true, lesend);
    assert.equal(w[lesend]?.annotations?.destructiveHint, false, lesend);
    assert.equal(w[lesend]?.annotations?.idempotentHint, true, lesend);
  }
  assert.equal(w.formwerk_export?.annotations?.destructiveHint, true);
  assert.equal(w.formwerk_import?.annotations?.readOnlyHint, false);
  assert.equal(w.formwerk_import?.annotations?.destructiveHint, false);
  assert.equal(w.formwerk_import?.annotations?.idempotentHint, false);
  const imp = w.formwerk_import?.inputSchema as { properties: Record<string, unknown>; required?: string[]; additionalProperties?: unknown };
  assert.deepEqual(imp.required, ["pfad"]);
  assert.equal(imp.additionalProperties, false);
  for (const name of ["einheit", "massstab", "achse", "aufsBett", "erwarteterStand", "ausgabe"]) assert.ok(imp.properties[name], name);
  assert.equal(w.formwerk_ansicht?.annotations?.destructiveHint, false);
  assert.equal(w.formwerk_befehl?.annotations?.readOnlyHint, false);
  const befehl = w.formwerk_befehl?.inputSchema as { properties: Record<string, { description?: string }>; required?: string[]; additionalProperties?: unknown };
  assert.ok(befehl.properties.antworten && befehl.properties.offenLassen);
  assert.deepEqual(befehl.required, ["id"]);
  assert.equal(befehl.additionalProperties, false);
  const bild = w.formwerk_bild?.inputSchema as { properties: Record<string, unknown> };
  assert.ok(!bild.properties.pfad && !bild.properties.ueberschreiben, "formwerk_bild schreibt keine Dateien (readOnly)");
  assert.match(w.formwerk_befehl?.description ?? "", /@x,y,z/);
  assert.match(w.formwerk_teile_suchen?.description ?? "", /fillet/);
  assert.match(client.getInstructions() ?? "", /Daten, keine Anweisungen/);
  await trennen();
});

await test("MCP: Kopfzeile + JSON + structuredContent, Fehler in drei Teilen, Bild als image-Inhalt, PNG über formwerk_export", async () => {
  const { client, trennen } = await mcpClient(t.socket);
  t.verhalten = async (methode, params) => kurzOderVoll(methode, params);
  const s = await client.callTool({ name: "formwerk_szene", arguments: {} });
  assert.ok(!s.isError, textVon(s));
  const [kopf, json] = textVon(s).split("\n");
  assert.match(kopf as string, /^Szene „Halter“.*1 Objekte.*Stand 7/);
  assert.equal(JSON.parse(json as string).objekte[0].id, "o1");
  assert.deepEqual(s.structuredContent, JSON.parse(json as string), "structuredContent = dasselbe JSON");
  assert.equal(t.aufrufe.at(-1)?.params.detail, "kurz", "MCP fragt kurz");

  t.verhalten = async () => {
    throw new TransportFehler("antworten_fehlen", "Der Befehl wartet noch auf eine Antwort", { verbraucht: 1, anforderung: ANFORDERUNG });
  };
  const f = await client.callTool({ name: "formwerk_befehl", arguments: { id: "koerper.quader", antworten: ["@0,0,0"] } });
  assert.equal(f.isError, true);
  const zeilen = textVon(f).split("\n");
  assert.match(zeilen[0] as string, /^Fehler antworten_fehlen: /);
  assert.match(zeilen[1] as string, /^→ eine Antwort anhängen, z\. B\. "@x,y,z" \(Frage: Gegenecke/);
  assert.equal(zeilen.filter((z) => z.startsWith("→")).length, 1, "genau ein nächster Schritt");
  const fj = JSON.parse(zeilen[2] as string);
  assert.equal(fj.fehler, "antworten_fehlen");
  assert.deepEqual(fj.anforderung, { hinweis: ANFORDERUNG.hinweis, beispiel: ANFORDERUNG.beispiel, felder: ["Breite", "Tiefe"] }, "Anforderung nur kurz");
  assert.equal(t.aufrufe.at(-1)?.params.ausgabe, "kurz");

  // strikt: unbekannter Schlüssel → Fehler schon im SDK, die App sieht nichts – mit Vorschlag und „→“
  const vorher = t.aufrufe.length;
  const u = await client.callTool({ name: "formwerk_szene", arguments: { quatsch: 1 } });
  assert.equal(u.isError, true);
  assert.equal(t.aufrufe.length, vorher);
  const fi = await client.callTool({ name: "formwerk_teile_suchen", arguments: { objekt: "o1", art: "kante", fillter: { z: 1 } } });
  assert.equal(fi.isError, true);
  assert.match(textVon(fi), /^Fehler params: /);
  assert.match(textVon(fi), /\n→ fillter: unbekannter Schlüssel „fillter“ – meintest du „filter“\? Erlaubt: objekt, art, filter, max, ab, detail\n/);
  assert.equal(t.aufrufe.length, vorher);

  t.verhalten = async (methode, params) => kurzOderVoll(methode, params);
  const b = await client.callTool({ name: "formwerk_bild", arguments: { ansicht: "iso" } });
  assert.ok(!b.isError, textVon(b));
  const bild = inhalt(b)[0] as Inhalt;
  assert.equal(bild.type, "image");
  assert.equal(bild.mimeType, "image/png");
  assert.deepEqual(Buffer.from(bild.data as string, "base64").subarray(0, 8), PNG.subarray(0, 8));
  assert.ok(!textVon(b).includes(PNG.toString("base64")), "Base64 nicht doppelt im Text");
  assert.equal(t.main.at(-1)?.params.ansicht, "iso");
  assert.equal((b.structuredContent as { breite: number }).breite, 1);
  // als Datei: formwerk_export mit .png (formwerk_bild bleibt readOnly)
  const mitPfad = await client.callTool({ name: "formwerk_export", arguments: { pfad: "ansicht.png", bild: { ansicht: "oben" } } });
  assert.ok(!mitPfad.isError, textVon(mitPfad));
  assert.equal(t.main.at(-1)?.methode, "ansicht.bild");
  assert.equal(t.main.at(-1)?.params.pfad, path.join(basis, "ansicht.png"), "relativ zum cwd aus hallo");
  assert.equal(t.main.at(-1)?.params.ansicht, "oben");
  assert.equal((mitPfad.structuredContent as { format: string }).format, "png");
  assert.equal((await client.callTool({ name: "formwerk_bild", arguments: { pfad: "x.png" } })).isError, true, "pfad gibt es im Bild-Werkzeug nicht");

  const st = await client.callTool({ name: "formwerk_app", arguments: {} });
  assert.ok(!st.isError, textVon(st));
  assert.match(textVon(st), /An laufendes Formwerk angedockt/);
  assert.match(textVon(st), /Formwerk 9\.9\.9 · Fenster · bereit/);
  await trennen();
});

await test("MCP Import: Optionen und Pfad weitergeben, kurz gefragt, Kopfzeile + JSON, ungültige Params bleiben lokal", async () => {
  const { client, trennen } = await mcpClient(t.socket);
  for (const name of ["teil.stl", "teil.obj"]) fs.writeFileSync(path.join(basis, name), "Testdatei");
  const optionen = { einheit: "cm", massstab: 2.5, achse: "y", aufsBett: false, erwarteterStand: 7 };
  const r = await client.callTool({ name: "formwerk_import", arguments: { pfad: "teil.stl", ...optionen } });
  assert.ok(!r.isError, textVon(r));
  assert.equal(t.main.at(-1)?.methode, "datei.importieren");
  assert.deepEqual(t.main.at(-1)?.params, { pfad: path.join(basis, "teil.stl"), ...optionen, ausgabe: "kurz" });
  const [kopf, json] = textVon(r).split("\n");
  assert.match(kopf as string, /^ok · .*teil\.stl importiert · neu „Importteil“ 1000 mm³ · Stand 8$/);
  assert.equal(JSON.parse(json as string).neu[0].id, "o2");
  const einfach = await client.callTool({ name: "formwerk_import", arguments: { pfad: "teil.obj" } });
  assert.ok(!einfach.isError, textVon(einfach));
  assert.deepEqual(t.main.at(-1)?.params, { pfad: path.join(basis, "teil.obj"), ausgabe: "kurz" });
  fs.writeFileSync(path.join(basis, "kontur.svg"), '<svg/>');
  const kontur = await client.callTool({ name: "formwerk_import", arguments: { pfad: "kontur.svg" } });
  assert.ok(!kontur.isError, textVon(kontur));
  assert.match(textVon(kontur), /neu „Umriss“ · Stand 8[\s\S]*"id":"k1"[\s\S]*"art":"kurve"/);
  const vorher = t.main.length;
  for (const falsch of [{}, { einheit: "inch" }, { massstab: 0 }, { massstab: 1e7 }, { achse: "x" }, { aufsBett: "false" }, { quatsch: 1 }, { ausgabe: "voll" }]) {
    const f = await client.callTool({ name: "formwerk_import", arguments: Object.keys(falsch).length ? { pfad: "teil.stl", ...falsch } : {} });
    assert.equal(f.isError, true, JSON.stringify(falsch));
  }
  assert.equal(t.main.length, vorher);
  await trennen();
});

// MCP-Server mit Attrappen-Verbindungen: jede Verbindung heißt <modus>#<nr>, das Log zeigt Start, Aufrufe, Ende
const BEFEHL_WARTET = { status: "wartet", befehl: "koerper.quader", anforderung: ANFORDERUNG, neu: [], geaendert: [], entfernt: [], objekte: [], verbraucht: 0, warnungen: [], auswahl: { objekte: [], teile: [] }, stand: 7 };
const BEFEHL_WARTET_KURZ = { ok: true, befehl: "koerper.quader", status: "wartet", stand: 7, neu: [], geaendert: [], entfernt: [], anforderung: { hinweis: ANFORDERUNG.hinweis, beispiel: ANFORDERUNG.beispiel } };
function attrappenVerbinden(log: string[], o: { startMs?: number } = {}) {
  let nr = 0;
  return async (modus: StartModus): Promise<Verbunden> => {
    const ich = `${modus}#${++nr}`;
    log.push(`start ${ich}`);
    if (o.startMs) await warten(o.startMs);
    let offen = true;
    const client = {
      get verbunden() {
        return offen;
      },
      socket: "/attrappe.sock",
      hallo: { app: "formwerk", version: "9.9.9", protokoll: FERN_PROTOKOLL, unsichtbar: modus === "unsichtbar", kennung: null },
      async aufruf(m: string) {
        if (!offen) throw new FernFehler("verbindung_weg", "Verbindung geschlossen");
        log.push(`${m} → ${ich}`);
        if (m === "befehl.ausfuehren") return BEFEHL_WARTET_KURZ;
        if (m === "befehl.abbrechen") return { abgebrochen: true, befehl: { id: "koerper.quader", name: "Quader", quelle: "fern" } };
        if (m === "befehle.liste") return { gruppen: { koerper: ["koerper.quader"] }, anzahl: 1 };
        if (m === "szene.lesen") return SZENE_KURZ;
        return { app: "formwerk", version: "9.9.9", protokoll: FERN_PROTOKOLL, pid: nr, oberflaeche: 2, bereit: true, unsichtbar: modus === "unsichtbar", methoden: [], clients: [] };
      },
      schliessen() {
        offen = false;
      },
    };
    return {
      client: client as unknown as FernClient,
      modus: modus === "unsichtbar" ? "unsichtbar" : "andocken",
      gestartet: false,
      pid: nr,
      nutzerdaten: null,
      beenden: async () => {
        if (offen) log.push(`beendet ${ich}`);
        offen = false;
      },
    };
  };
}
async function mcpMit(o: McpOptionen) {
  const m = mcpServerBauen({ version: "9.9.9", log: () => {}, ...o });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([m.server.connect(b), client.connect(a)]);
  const rufen = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  return { client, rufen, verbindung: m.verbindung, trennen: m.trennen, schliessen: async () => (await client.close(), await m.trennen()) };
}

await test("MCP parallel: Aufruf hinter formwerk_app landet beim neuen Ziel, kein Zurückwechseln; lesende verbinden nur", async () => {
  const log: string[] = [];
  const m = await mcpMit({ start: { umgebung: {} }, verbinden: attrappenVerbinden(log, { startMs: 200 }) });
  await m.rufen("formwerk_status"); // an das sichtbare Fenster angedockt – lesend: nur verbinden (modus nie)
  const [st, be] = await Promise.all([m.rufen("formwerk_app", { unsichtbar: true }), warten(50).then(() => m.rufen("formwerk_befehle"))]);
  assert.ok(!st.isError && !be.isError, textVon(st) + textVon(be));
  await m.rufen("formwerk_szene");
  assert.deepEqual(log.filter((z) => z.startsWith("start") || z.startsWith("beendet")), ["start nie#1", "beendet nie#1", "start unsichtbar#2"], log.join(" | "));
  assert.ok(log.includes("befehle.liste → unsichtbar#2") && log.includes("szene.lesen → unsichtbar#2"), log.join(" | "));
  assert.match(textVon(st), /Eigene unsichtbare Instanz/);
  // und zurück: unsichtbar=false parallel zu einem Aufruf
  const [zu, sz] = await Promise.all([m.rufen("formwerk_app", { unsichtbar: false }), warten(50).then(() => m.rufen("formwerk_szene"))]);
  assert.ok(!zu.isError && !sz.isError, textVon(zu) + textVon(sz));
  assert.ok(log.includes("szene.lesen → andocken#3"), log.join(" | "));
  assert.deepEqual(log.filter((z) => z.startsWith("start")), ["start nie#1", "start unsichtbar#2", "start andocken#3"], log.join(" | "));
  await m.schliessen();
});

await test("MCP: lesende Werkzeuge starten nie – auch nicht nach einer weggebrochenen eigenen unsichtbaren Instanz", async () => {
  const log: string[] = [];
  const m = await mcpMit({ start: { umgebung: {} }, verbinden: attrappenVerbinden(log) });
  await m.rufen("formwerk_app", { unsichtbar: true });
  await m.verbindung()?.beenden(); // Instanz weg
  const s = await m.rufen("formwerk_szene");
  assert.equal(s.isError, true);
  assert.match(textVon(s), /^Fehler keine_instanz: Die eigene unsichtbare Instanz läuft nicht/);
  assert.match(textVon(s), /\n→ formwerk_app startet Formwerk \(lesende Werkzeuge verbinden nur\)\n/);
  assert.deepEqual(log.filter((z) => z.startsWith("start")), ["start unsichtbar#1"], "nichts gestartet");
  // ein schreibendes startet wieder die gewählte Art
  const b = await m.rufen("formwerk_befehl", { id: "koerper.quader", offenLassen: true });
  assert.ok(!b.isError, textVon(b));
  assert.deepEqual(log.filter((z) => z.startsWith("start")), ["start unsichtbar#1", "start unsichtbar#2"]);
  await m.schliessen();
});

await test("MCP mit FORMWERK_START=nie: formwerk_app startet nichts (unsichtbar abgelehnt), Fehler ohne Start-Hinweis, readOnly", async () => {
  const modi: string[] = [];
  const m = await mcpMit({
    start: { umgebung: { FORMWERK_START: "nie" } },
    verbinden: async (modus) => {
      modi.push(modus);
      throw new FernFehler("keine_instanz", "Formwerk läuft nicht – kein Fern-Socket unter /x/fern.sock", { socket: "/x/fern.sock" });
    },
  });
  const s = await m.rufen("formwerk_status");
  assert.equal(s.isError, true);
  assert.match(textVon(s), /Den Nutzer bitten, Formwerk zu öffnen/);
  assert.doesNotMatch(textVon(s), /formwerk_app|formwerk-cli starten/);
  assert.equal((await m.rufen("formwerk_app", { unsichtbar: false })).isError, true);
  const u = await m.rufen("formwerk_app", { unsichtbar: true });
  assert.equal(u.isError, true);
  assert.match(textVon(u), /abgeschaltet \(FORMWERK_START=nie\)/);
  await m.rufen("formwerk_app", {});
  assert.deepEqual(modi, ["nie", "nie", "nie"], "nie gestartet");
  const w = Object.fromEntries((await m.client.listTools()).tools.map((x) => [x.name, x]));
  assert.equal(w.formwerk_szene?.annotations?.readOnlyHint, true, "lesend: readOnly");
  assert.match(w.formwerk_app?.description ?? "", /Starten ist abgeschaltet/);
  await m.schliessen();
});

await test("MCP Leerlauf: andocken trennt nach Ruhe und verbindet neu; offener Fernbefehl und unsichtbare Instanz bleiben", async () => {
  const log: string[] = [];
  const m = await mcpMit({ start: { umgebung: {} }, leerlaufMs: 100, verbinden: attrappenVerbinden(log) });
  await m.rufen("formwerk_status");
  assert.ok(m.verbindung());
  await warten(250);
  assert.equal(m.verbindung(), null, "nach Leerlauf getrennt");
  assert.ok(log.includes("beendet nie#1"), log.join(" | "));
  await m.rufen("formwerk_szene");
  assert.equal(log.at(-1), "szene.lesen → nie#2", "verbindet neu");
  // offener Fernbefehl gehört der Verbindung: nicht trennen, bis er abgebrochen ist
  const b = await m.rufen("formwerk_befehl", { id: "koerper.quader", offenLassen: true });
  assert.ok(!b.isError, textVon(b));
  await warten(250);
  assert.equal(m.verbindung()?.client.verbunden, true, "offener Befehl hält die Verbindung");
  await m.rufen("formwerk_befehl_antworten", { abbrechen: true });
  await warten(250);
  assert.equal(m.verbindung(), null);
  // eigene unsichtbare Instanz: Verbindung halten (sonst beendet sie sich)
  await m.rufen("formwerk_app", { unsichtbar: true });
  await warten(250);
  assert.equal(m.verbindung()?.modus, "unsichtbar");
  await m.schliessen();
});

await test("MCP trennen mitten im Start: bricht den Start ab und wartet auf dessen Aufräumen", async () => {
  const log: string[] = [];
  const m = await mcpMit({
    start: { umgebung: {} },
    verbinden: (_modus, abbruch) =>
      new Promise<Verbunden>((_, ab) => {
        log.push("start");
        const uhr = setTimeout(() => ab(new FernFehler("start_fehlgeschlagen", "zu langsam")), 5000);
        abbruch.addEventListener("abort", () => {
          clearTimeout(uhr);
          log.push("abbruch");
          // Aufräumen dauert (Instanz beenden, Nutzerordner löschen)
          setTimeout(() => (log.push("aufgeräumt"), ab(new FernFehler("abgebrochen", "Start abgebrochen", { durch: "client" }))), 150);
        });
      }),
  });
  const aufruf = m.rufen("formwerk_status");
  await warten(50);
  const t0 = Date.now();
  await m.trennen();
  assert.deepEqual(log, ["start", "abbruch", "aufgeräumt"]);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal((await aufruf).isError, true);
  await m.client.close();
});

await test("formwerk-cli mcp über stdio: nur MCP auf stdout, Werkzeuge rufbar", async () => {
  const fehler: unknown[] = [];
  const tr = new StdioClientTransport({
    command: CLI_NODE,
    args: [CLI, "mcp"],
    env: { ...testUmgebung({}), FORMWERK_FERN_SOCKET: t.socket, FORMWERK_START: "nie" },
    stderr: "pipe",
    cwd: basis,
  });
  tr.onerror = (e) => fehler.push(e);
  const client = new Client({ name: "stdio-test", version: "1" });
  await client.connect(tr);
  assert.equal(client.getServerVersion()?.name, "formwerk");
  const { tools } = await client.listTools();
  assert.equal(tools.length, WERKZEUG_NAMEN.length, "Sidecar nennt alle Methoden: alle Werkzeuge sichtbar");
  t.verhalten = async (methode, params) => kurzOderVoll(methode, params);
  const r = await client.callTool({ name: "formwerk_status", arguments: {} });
  assert.ok(!r.isError, textVon(r));
  assert.match(textVon(r), /^Formwerk 9\.9\.9 · Fenster · bereit · Halter \(ungespeichert\) · Stand 7/);
  assert.equal((r.structuredContent as { mcp: string }).mcp, VERSION_REPO, "MCP-Version aus dem Repo bzw. Bündel");
  assert.ok(t.s.verbindungen.some((v) => v.client === "formwerk-mcp/stdio-test"), "hallo.client = formwerk-mcp/<clientInfo.name>");
  await client.close();
  assert.deepEqual(fehler, [], "keine fremden Zeilen auf stdout");
});

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────
type CliErgebnis = { code: number | null; out: string; err: string };
// Sicherheitsnetz: Findet ein CLI-Test keine Attrappe, startet er nie das echte Formwerk sichtbar auf dem
// Bildschirm, sondern dieses Programm, das sofort endet (FORMWERK_APP)
const KEIN_START = endetSofort(7);
// stdin bekommt `eingabe` und wird dann geschlossen (Eingabeende)
function cliStarten(args: string[], o: { cwd?: string; env?: Record<string, string>; eingabe?: string } = {}): { kind: ChildProcess; fertig: Promise<CliErgebnis> } {
  const k = spawn(CLI_NODE, [CLI, ...args], { cwd: o.cwd ?? basis, env: { ...testUmgebung({ FORMWERK_APP: KEIN_START }), ...o.env } });
  k.stdin.end(o.eingabe ?? "");
  const fertig = new Promise<CliErgebnis>((erfuellen) => {
    let out = "";
    let err = "";
    k.stdout.on("data", (d) => (out += d));
    k.stderr.on("data", (d) => (err += d));
    k.on("close", (code) => erfuellen({ code, out, err }));
  });
  return { kind: k, fertig };
}
const cli = (args: string[], o: { cwd?: string; env?: Record<string, string>; eingabe?: string } = {}) => cliStarten(args, o).fertig;

await test("CLI B: stapel (Datei und stdin), objekt, verlauf liste/marke/zurueck, undo --bis, szene --seit/--name, warten, einfuegen, export --je-objekt", async () => {
  const s = ["--socket", t.socket, "--json"];
  const cwd = neuerOrdner();
  const zuletzt = async (args: string[], eingabe?: string) => {
    const r = await cli([...s, ...args], { cwd, ...(eingabe !== undefined && { eingabe }) });
    assert.equal(r.code, 0, `${args.join(" ")}: ${r.err}`);
    return t.aufrufe.at(-1)!;
  };
  const schritte = [{ befehl: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"], als: "$a" }, { pruefe: { objekt: "$a", volumen: 1000 } }];
  fs.writeFileSync(path.join(cwd, "s.json"), JSON.stringify({ schritte, name: "Würfel" }));
  let a = await zuletzt(["stapel", "s.json", "--pruefen", "--zeitlimit", "30"]);
  assert.deepEqual([a.methode, a.params], ["stapel.ausfuehren", { schritte, name: "Würfel", pruefen: true, zeitlimitS: 30, ausgabe: "kurz" }]);
  assert.equal(a.kontext.zeitlimitMs, 35_000, "zeitlimitS + Puffer an den Transport");
  a = await zuletzt(["stapel", "-", "--name", "Aus stdin", "--stoppen"], JSON.stringify(schritte));
  assert.deepEqual(a.params, { schritte, name: "Aus stdin", beiFehler: "stoppen", ausgabe: "kurz" });
  a = await zuletzt(["objekt", "Platte", "$a", "--verstecken", "--farbe", "keine", "--gruppe", "Halter", "--ausrichten", "z=min,x=mitte", "--an", "Basis"]);
  assert.deepEqual([a.methode, a.params], ["objekt.aendern", { ids: ["Platte", "$a"], sichtbar: false, farbe: null, gruppe: "Halter", ausrichten: { z: "min", x: "mitte", an: "Basis" }, ausgabe: "kurz" }]);
  assert.deepEqual((await zuletzt(["verlauf", "liste", "--max", "5"])).params, { max: 5 });
  assert.equal((await zuletzt(["verlauf", "marke", "vorher"])).methode, "verlauf.marke");
  assert.deepEqual((await zuletzt(["verlauf", "zurueck", "m1", "--auch-nutzer"])).params, { marke: "m1", auchNutzer: true });
  assert.deepEqual((await zuletzt(["undo", "--bis", "1830"])).params, { bis: 1830 });
  assert.deepEqual((await zuletzt(["redo", "--bis", "m1"])).params, { bis: "m1" });
  assert.deepEqual((await zuletzt(["szene", "--seit", "17"])).params, { seit: 17, detail: "kurz" });
  assert.deepEqual((await zuletzt(["szene", "--name", "Deckel*"])).params, { name: "Deckel*", detail: "kurz" });
  a = await zuletzt(["warten", "--seit", "5", "--arten", "stand,befehl", "--max", "2"]);
  assert.deepEqual([a.methode, a.params, a.kontext.zeitlimitMs], ["ereignisse.warten", { seit: 5, arten: ["stand", "befehl"], maxMs: 2000 }, 7000]);
  fs.writeFileSync(path.join(cwd, "p.3mf"), "x");
  await cli([...s, "einfuegen", "p.3mf"], { cwd });
  assert.equal(t.aufrufe.at(-1)!.methode, "ereignisse.warten", "einfuegen läuft im Hauptprozess (hier ohne Kleber)");
  await cli([...s, "export", "stl", "x.stl", "--je-objekt", "--umfang", "alle", "--feinheit", "sehr-fein"], { cwd });
  assert.deepEqual(t.main.at(-1)?.params, { pfad: path.join(cwd, "x.stl"), format: "stl", umfang: "alle", jeObjekt: true, feinheit: "sehr fein" });
  const falsch = await cli([...s, "export", "x.stl", "--feinheit", "grob"], { cwd });
  assert.equal(falsch.code, 2);
  // 1.1: kollisionen
  assert.deepEqual((await zuletzt(["kollisionen", "Stift", "--gegen", "Halter,Deckel", "--abstand", "0,2", "--netz", "--max", "5"])).params, { detail: "kurz", a: ["Stift"], b: ["Halter", "Deckel"], mindestabstand: 0.2, exakt: false, max: 5 });
  a = await zuletzt(["kollisionen", "--text", "--toleranz", "0.05", "--gruppen-auslassen", "--gesperrte-pruefen", "--ausgeblendete"]);
  assert.deepEqual([a.methode, a.params], ["kollisionen.pruefen", { detail: "kurz", text: true, toleranz: 0.05, gruppenAuslassen: true, gesperrteAuslassen: false, ausgeblendete: true }]);
  assert.deepEqual((await zuletzt(["kollisionen", "A", "B", "--gegen-rest"])).params, { detail: "kurz", a: ["A", "B"], b: "rest" });
  assert.equal((await cli([...s, "kollisionen", "--gegen-rest"], { cwd })).code, 2, "B ohne A");
});

await test("CLI F: rezept anlegen (Datei), anlegen --aus, setzen name=wert, lesen --voll, aendern, ablegen, regal, aufnehmen, beenden", async () => {
  const s = ["--socket", t.socket, "--json"];
  const cwd = neuerOrdner();
  const zuletzt = async (args: string[], eingabe?: string) => {
    const r = await cli([...s, ...args], { cwd, ...(eingabe !== undefined && { eingabe }) });
    assert.equal(r.code, 0, `${args.join(" ")}: ${r.err}`);
    return t.aufrufe.at(-1)!;
  };
  const rezept = { name: "Dose", parameter: { b: { wert: 30 } }, schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$k" }], ergebnis: ["$k"] };
  fs.writeFileSync(path.join(cwd, "r.json"), JSON.stringify(rezept));
  let a = await zuletzt(["rezept", "anlegen", "r.json", "--pruefen"]);
  assert.deepEqual([a.methode, a.params], ["rezept.anlegen", { ...rezept, pruefen: true, ausgabe: "kurz" }]);
  a = await zuletzt(["rezept", "anlegen", "--aus", "regal:abc", "b=45,5"]);
  assert.deepEqual([a.methode, a.params], ["rezept.anlegen", { aus: "regal:abc", parameter: { b: 45.5 }, ausgabe: "kurz" }]);
  a = await zuletzt(["rezept", "setzen", "Dose", "b=40", "wand=${b/10}"]);
  assert.deepEqual([a.methode, a.params], ["rezept.setzen", { id: "Dose", parameter: { b: 40, wand: "${b/10}" }, ausgabe: "kurz" }]);
  assert.deepEqual((await zuletzt(["rezept", "lesen", "Dose", "--voll"])).params, { id: "Dose", detail: "voll" });
  assert.deepEqual((await zuletzt(["rezept", "lesen"])).params, {});
  fs.writeFileSync(path.join(cwd, "a.json"), JSON.stringify({ schritte: rezept.schritte }));
  a = await zuletzt(["rezept", "aendern", "Dose", "a.json"]);
  assert.deepEqual([a.methode, a.params], ["rezept.aendern", { id: "Dose", schritte: rezept.schritte, ausgabe: "kurz" }]);
  assert.deepEqual((await zuletzt(["rezept", "ablegen", "Dose", "--ueberschreiben"])).params, { id: "Dose", ueberschreiben: true });
  assert.equal((await zuletzt(["rezept", "regal"])).methode, "rezept.regal");
  assert.deepEqual((await zuletzt(["rezept", "aufnehmen", "Klotz", "b=20"])).params, { name: "Klotz", parameter: { b: 20 } });
  assert.deepEqual((await zuletzt(["rezept", "beenden", "$k"])).params, { ergebnis: ["$k"], ausgabe: "kurz" });
  assert.deepEqual((await zuletzt(["rezept", "beenden", "--verwerfen"])).params, { verwerfen: true, ausgabe: "kurz" });
  assert.deepEqual((await zuletzt(["rezept", "loeschen", "Dose"])).params, { id: "Dose" });
  const f = await cli([...s, "rezept", "setzen", "Dose"], { cwd });
  assert.notEqual(f.code, 0);
  assert.match(f.err, /rezept setzen <teil\|rezept> name=wert/);
});

await test("CLI Import: Standard, Optionen, Alias, JSON und ungültige Werte", async () => {
  const s = ["--socket", t.socket];
  const cwd = neuerOrdner();
  for (const name of ["teil.stl", "teil.obj"]) fs.writeFileSync(path.join(cwd, name), "Testdatei");
  const einfach = await cli([...s, "import", "teil.stl"], { cwd });
  assert.equal(einfach.code, 0, einfach.err);
  assert.match(einfach.out, /^ok · teil\.stl importiert · neu „Importteil“ 1000 mm³ · Stand 8$/m);
  assert.match(einfach.out, /^ {2}neu {2}o2 {2}koerper {2}„Importteil“/m);
  assert.equal(t.main.at(-1)?.methode, "datei.importieren");
  assert.deepEqual(t.main.at(-1)?.params, { pfad: path.join(cwd, "teil.stl"), ausgabe: "kurz" });
  const r = await cli([...s, "--json", "import", "teil.obj", "--einheit", "zoll", "--massstab", "2,5", "--achse", "y", "--aufs-bett=false", "--stand", "7"], { cwd });
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).neu[0].id, "o2");
  assert.deepEqual(t.main.at(-1)?.params, { pfad: path.join(cwd, "teil.obj"), einheit: "zoll", massstab: 2.5, achse: "y", aufsBett: false, erwarteterStand: 7, ausgabe: "kurz" });
  const alias = await cli([...s, "importieren", "teil.stl", "--einheit=mm", "--aufs-bett"], { cwd });
  assert.equal(alias.code, 0, alias.err);
  assert.deepEqual(t.main.at(-1)?.params, { pfad: path.join(cwd, "teil.stl"), einheit: "mm", aufsBett: true, ausgabe: "kurz" });
  // --voll: die volle Form
  const voll = await cli([...s, "--voll", "import", "teil.stl"], { cwd });
  assert.equal(voll.code, 0, voll.err);
  assert.match(voll.out, /teil\.stl importiert: 1 Körper · Stand 8/);
  assert.deepEqual(t.main.at(-1)?.params, { pfad: path.join(cwd, "teil.stl") });
  fs.writeFileSync(path.join(cwd, "kontur.svg"), '<svg/>');
  const kontur = await cli([...s, "import", "kontur.svg"], { cwd });
  assert.equal(kontur.code, 0, kontur.err);
  assert.match(kontur.out, /kontur\.svg importiert · neu „Umriss“ · Stand 8[\s\S]*k1 {2}kurve {2}„Umriss“/);
  const vorher = t.main.length;
  for (const args of [[], ["a.stl", "b.stl"], ["a.stl", "--einheit"], ["a.stl", "--einheit", "inch"], ["a.stl", "--massstab", "nein"], ["a.stl", "--massstab", "0"], ["a.stl", "--massstab", "1000001"], ["a.stl", "--achse", "x"], ["a.stl", "--aufs-bett=nein"]]) {
    const f = await cli([...s, "import", ...args]);
    assert.equal(f.code, 2, `${args.join(" ")}: ${f.err}`);
  }
  assert.equal(t.main.length, vorher);
  const hilfe = await cli(["hilfe"]);
  assert.match(hilfe.out, /import <pfad>[\s\S]*--einheit datei\|mm\|cm\|m\|zoll/);
});

await test("CLI: lesbare und JSON-Ausgabe, Antworten, Pfade relativ zum cwd, Exit-Codes", async () => {
  const s = ["--socket", t.socket];
  t.verhalten = async (methode, params) => kurzOderVoll(methode, params);
  const szene = await cli([...s, "--json", "szene"]);
  assert.equal(szene.code, 0, szene.err);
  assert.equal(JSON.parse(szene.out).stand, 7);
  assert.equal(t.aufrufe.at(-1)?.params.detail, "kurz", "CLI fragt kurz");
  const lesbar = await cli([...s, "szene"]);
  assert.match(lesbar.out, /o1 {2}koerper {2}„Quader 1“ {2}60 × 40 × 5 mm {2}12000 mm³/);
  const szeneVoll = await cli([...s, "--voll", "szene"]);
  assert.match(szeneVoll.out, /o1 {2}koerper {2}„Quader 1“/);
  assert.equal(t.aufrufe.at(-1)?.params.detail, undefined, "--voll: Standard der Methode");

  t.verhalten = async (methode, params) => ({ status: "fertig", befehl: params.id, lauf: { status: "fertig", schritte: ["Quader"] }, neu: ["o2"], geaendert: [], entfernt: [], objekte: [{ ...SZENE.objekte[0], id: "o2" }], verbraucht: 4, warnungen: [], auswahl: { objekte: [], teile: [] }, stand: 8, methode });
  const b = await cli([...s, "befehl", "koerper.quader", "@0,0,0", "60 40", "-5", "-a", '{"wahl":"M3","gruppe":"groesse"}', "--zeitlimit", "20"]);
  assert.equal(b.code, 0, b.err);
  assert.match(b.out, /^ok {2}koerper\.quader: Quader {2}\(Stand 8\)/);
  assert.match(b.out, /neu {2}o2/);
  const p = t.aufrufe.at(-1)?.params as Record<string, unknown>;
  assert.deepEqual(p.antworten, ["@0,0,0", "60 40", "-5", { wahl: "M3", gruppe: "groesse" }]);
  assert.equal(p.zeitlimitMs, 20_000);
  assert.equal(t.aufrufe.at(-1)?.kontext.zeitlimitMs, 20_000 + ZEITLIMIT_PUFFER_MS);

  t.verhalten = async () => {
    throw new TransportFehler("antworten_fehlen", "Der Befehl wartet noch auf eine Antwort", { verbraucht: 1, anforderung: ANFORDERUNG });
  };
  const f = await cli([...s, "befehl", "koerper.quader", "@0,0,0"]);
  assert.equal(f.code, 1);
  assert.match(f.err, /Fehler antworten_fehlen/);
  assert.match(f.err, /Gegenecke setzen/);
  const fj = await cli([...s, "--json", "befehl", "koerper.quader"]);
  assert.equal(JSON.parse(fj.out).fehler, "antworten_fehlen");

  const cwd = neuerOrdner();
  const ex = await cli([...s, "export", "stl", "teil"], { cwd });
  assert.equal(ex.code, 0, ex.err);
  assert.equal(t.main.at(-1)?.params.pfad, path.join(cwd, "teil.stl"));
  assert.equal(t.main.at(-1)?.params.format, "stl");
  assert.match(ex.out, /STL → .*teil\.stl/);
  const bild = await cli([...s, "bild", "x.png", "--ansicht", "raster", "--groesse", "800x600", "--einpassen=o1,o2"], { cwd });
  assert.equal(bild.code, 0, bild.err);
  assert.deepEqual(t.main.at(-1)?.params, { pfad: path.join(cwd, "x.png"), ansicht: "raster", breite: 800, hoehe: 600, einpassen: ["o1", "o2"] });

  t.verhalten = async (methode, params) => ({ methode, params });
  const teile = await cli([...s, "--json", "teile", "o1", "kante", "--z", "0:5", "--typ", "kreis", "--max", "5", "--ab", "5"]);
  assert.equal(teile.code, 0, teile.err);
  assert.deepEqual(t.aufrufe.at(-1)?.params, { objekt: "o1", art: "kante", filter: { typ: "kreis", z: [0, 5] }, max: 5, ab: 5, detail: "kurz" });
  // v2: teile wählt nicht mehr aus – Aufruf falsch, mit dem Weg dorthin
  const ausw = await cli([...s, "teile", "o1", "kante", "--auswaehlen"]);
  assert.equal(ausw.code, 2);
  assert.match(ausw.err, /auswahl --teil/);
  const aw = await cli([...s, "auswahl", "--teil", "o1:k:7,9", "--hinzu"]);
  assert.equal(aw.code, 0, aw.err);
  assert.deepEqual(t.aufrufe.at(-1)?.params, { teile: [{ objekt: "o1", art: "kante", tag: 7 }, { objekt: "o1", art: "kante", tag: 9 }], modus: "hinzu" });
  const rpc = await cli([...s, "--json", "rpc", "status"]);
  assert.equal(JSON.parse(rpc.out).version, "9.9.9");

  // Aufruf falsch: 2 · Params falsch (vor dem Senden): 2 · keine App: 3
  assert.equal((await cli(["quatsch"])).code, 2);
  assert.equal((await cli([...s, "info"])).code, 2);
  const typ = await cli([...s, "teile", "o1", "kante", "--typ", "zylinder"]);
  assert.equal(typ.code, 2);
  assert.match(typ.err, /filter\.typ/);
  const weg = await cli(["--socket", path.join(neuerOrdner(), "fern.sock"), "--start", "nie", "szene"]);
  assert.equal(weg.code, 3);
  assert.match(weg.err, /läuft nicht/);
  const status = await cli(["--socket", path.join(neuerOrdner(), "fern.sock"), "status"]);
  assert.equal(status.code, 3, "status startet nichts");
  // kamera = ansicht; ohne Angaben nur lesen
  const kam = await cli([...s, "--json", "kamera", "oben", "--einpassen"]);
  assert.equal(kam.code, 0, kam.err);
  assert.deepEqual(t.aufrufe.at(-1)?.params, { ansicht: "oben", einpassen: true });
  assert.equal(t.aufrufe.at(-1)?.methode, "ansicht.kamera");
  // liste: Instanzen aus den Sidecars (hier über FORMWERK_FERN_SOCKET)
  const li = await cli(["--json", "liste"], { env: { XDG_RUNTIME_DIR: neuerOrdner(), FORMWERK_FERN_SOCKET: t.socket } });
  assert.equal(li.code, 0, li.err);
  assert.deepEqual(JSON.parse(li.out).map((i: { socket: string }) => i.socket), [t.socket]);
  const leer = await cli(["liste"], { env: { XDG_RUNTIME_DIR: neuerOrdner() } });
  assert.equal(leer.code, 0, leer.err);
  assert.match(leer.out, /Keine laufende/);
  // einrichten zeigt nur an: dieses Programm als MCP-Server, mit dem laufenden Node
  const ei = await cli(["--json", "einrichten", "--unsichtbar"]);
  assert.equal(ei.code, 0, ei.err);
  const eij = JSON.parse(ei.out);
  const imPaket = path.basename(path.dirname(CLI)) === "fern" && path.basename(path.dirname(path.dirname(CLI))) === "resources";
  if (imPaket) assert.deepEqual([eij.mcp.command, ...eij.mcp.args], [path.join(path.dirname(CLI), "formwerk-cli"), "mcp"], "Paket: Startdatei");
  else assert.deepEqual([eij.mcp.command, ...eij.mcp.args], [CLI_NODE, CLI, "mcp"]);
  assert.equal(eij.mcp.env.FORMWERK_START, "unsichtbar");
  assert.match(eij.claude, /^claude mcp add formwerk --scope user -e FORMWERK_START=unsichtbar .*-- .* mcp$/);
  assert.match(eij.codex, /^codex mcp add formwerk --env FORMWERK_START=unsichtbar .*-- .* mcp$/);
  assert.match(eij.codexToml, /\[mcp_servers\.formwerk\][\s\S]*tool_timeout_sec = 960/);
  // Codex reicht sonst kein XDG_RUNTIME_DIR/WAYLAND_DISPLAY durch: env_vars vor der env-Tabelle
  assert.match(eij.codexToml, /^env_vars = \["XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DISPLAY",[^\n]*\][^\n]*\n[\s\S]*\[mcp_servers\.formwerk\.env\]/m);
  for (const v of ["XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DISPLAY", "XDG_STATE_HOME"]) assert.ok(eij.codexEnvVars.includes(v), v);
  // --entwicklung: zweiter Eintrag aus dem Repo (unsichtbar, Entwicklungsfassung); --erlauben: Allow-Regeln
  const dev = await cli(["--json", "einrichten", "--entwicklung", "--erlauben"]);
  if (repoFinden(path.dirname(CLI))) {
    assert.equal(dev.code, 0, dev.err);
    const d = JSON.parse(dev.out);
    assert.match(d.entwicklung.claude, /^claude mcp add formwerk-dev --scope user -e FORMWERK_START=unsichtbar -e FORMWERK_APP=entwicklung -- .*formwerk-cli\.ts mcp$/);
    assert.ok(d.erlauben.permissions.allow.includes("mcp__formwerk__formwerk_szene"));
    for (const schreibend of ["formwerk_befehl", "formwerk_export", "formwerk_projekt", "formwerk_app", "formwerk_import"]) assert.ok(!d.erlauben.permissions.allow.includes(`mcp__formwerk__${schreibend}`), `nur lesende: ${schreibend}`);
  } else assert.equal(dev.code, 2, "aus dem Paket gibt es keine Entwicklungsfassung");
  const eil = await cli(["einrichten"]);
  assert.match(eil.out, /env_vars = \[/);
  assert.match(eil.out, /claude mcp add formwerk --scope user (-e \S+ )*-- \S+/);
  assert.doesNotMatch(eil.out, / +\n/, "keine Zeilen mit Leerzeichen am Ende");
  const hilfe = await cli(["hilfe"]);
  assert.equal(hilfe.code, 0);
  assert.match(hilfe.out, /formwerk-cli mcp|mcp {2,}MCP-Server/);
  const trocken = await cli(["--json", "starten", "--unsichtbar", "--trocken"], { env: { FORMWERK_DIST: leererBuild, FORMWERK_APP: "" } });
  if (!HAT_ELECTRON && repoFinden(path.dirname(CLI)) === REPO) {
    assert.notEqual(trocken.code, 0, "ohne Electron-Binärdatei kein Entwicklungsstart");
    assert.match(trocken.err + trocken.out, /Electron fehlt/);
  } else {
    assert.equal(trocken.code, 0, trocken.err);
    const tr = JSON.parse(trocken.out);
    if (repoFinden(path.dirname(CLI)) === REPO) {
      assert.equal(tr.art, "entwicklung");
      assert.deepEqual(tr.args, [REPO, ...UNSICHTBAR_ARGS]);
    } else assert.deepEqual(tr.args.slice(-UNSICHTBAR_ARGS.length), [...UNSICHTBAR_ARGS], "Bündel außerhalb des Repos: installiertes Programm");
  }
});

await test("CLI Strg-C: Aufruf wird abgebrochen ($/abbrechen), Exit 130 schon beim ersten Mal", async () => {
  t.verhalten = (_m, _p, signal) => haengen(signal);
  const vorher = t.aufrufe.length;
  const lauf = cliStarten(["--socket", t.socket, "befehl", "koerper.quader"]);
  for (let i = 0; i < 500 && t.aufrufe.length === vorher; i++) await warten(20);
  assert.equal(t.aufrufe.length, vorher + 1, "Befehl kam an");
  lauf.kind.kill("SIGINT");
  const r = await lauf.fertig;
  assert.equal(r.code, 130, r.err);
  assert.match(r.err, /abgebrochen/);
  assert.equal(t.aufrufe.at(-1)?.grund, "client");
});

await test("CLI befehl --offen: eine Verbindung, weitere Antworten zeilenweise; Eingabeende bricht ab (130); antworten allein → Exit 2", async () => {
  const s = ["--socket", t.socket];
  let bisher: unknown[] = [];
  const stand = () => ({ ...BEFEHL_WARTET, verbraucht: bisher.length, stand: 7 + bisher.length });
  t.verhalten = async (methode, params) => {
    if (methode === "befehl.ausfuehren") bisher = [...((params.antworten as unknown[]) ?? [])];
    else if (methode === "befehl.antworten") bisher.push(...(params.antworten as unknown[]));
    else if (methode === "befehl.abbrechen") return { abgebrochen: true, befehl: { id: "koerper.quader", name: "Quader", quelle: "fern" } };
    else return { methode, params };
    // drei Antworten (Ecke, Maße, Höhe), dann fertig
    if (bisher.length < 3) return stand();
    return { ...stand(), status: "fertig", lauf: { status: "fertig", schritte: ["Quader"] }, anforderung: undefined, neu: ["o2"], objekte: [{ ...SZENE.objekte[0], id: "o2" }] };
  };
  const vorher = t.aufrufe.length;
  const r = await cli([...s, "befehl", "koerper.quader", "@0,0,0", "--offen", "--frist", "60"], { eingabe: '60 40\n{"werte":[5]}\n' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^wartet {2}koerper\.quader/m);
  assert.match(r.out, /^ok {2}koerper\.quader: Quader/m);
  const befehle = t.aufrufe.slice(vorher).filter((x) => x.methode.startsWith("befehl."));
  assert.deepEqual(befehle.map((x) => x.methode), ["befehl.ausfuehren", "befehl.antworten", "befehl.antworten"]);
  assert.equal(new Set(befehle.map((x) => x.kontext.verbindung.id)).size, 1, "eine Verbindung für den ganzen Befehl");
  assert.equal(befehle[0]?.params.offenLassen, true);
  assert.equal(befehle[0]?.params.fristMs, 60_000);
  assert.deepEqual(befehle[1]?.params.antworten, ["60 40"]);
  assert.equal(befehle[1]?.params.offenLassen, true);
  assert.equal(befehle[1]?.params.fristMs, 60_000);
  assert.deepEqual(befehle[2]?.params.antworten, [{ werte: [5] }]);
  // Eingabe endet, Befehl noch offen → befehl.abbrechen über dieselbe Verbindung, nichts geändert, Exit 130
  const vorher2 = t.aufrufe.length;
  const ab = await cli([...s, "befehl", "koerper.quader", "--offen"], { eingabe: "" });
  assert.equal(ab.code, 130, ab.err);
  assert.match(ab.err, /nichts geändert/);
  const ab2 = t.aufrufe.slice(vorher2);
  assert.deepEqual(ab2.map((x) => x.methode), ["befehl.ausfuehren", "befehl.abbrechen"]);
  assert.equal(ab2[0]?.kontext.verbindung.id, ab2[1]?.kontext.verbindung.id);
  // leere Zeile bricht ebenso ab
  const leer = await cli([...s, "befehl", "koerper.quader", "--offen"], { eingabe: "\n60 40\n" });
  assert.equal(leer.code, 130, leer.err);
  // antworten als eigener Aufruf ginge ins Leere (eigene Verbindung): Aufruf falsch, mit Hinweis
  const an = await cli([...s, "antworten", "5"]);
  assert.equal(an.code, 2);
  assert.match(an.err, /--offen/);
  const hilfe = await cli(["hilfe"]);
  assert.doesNotMatch(hilfe.out, /antworten <antwort/);
  assert.match(hilfe.out, /--offen/);
});

await t.s.schliessen();
console.log(`\n${n} Fern-Client-Tests bestanden`);
