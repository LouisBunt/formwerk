// Formwerk finden, bei Bedarf starten und verbinden – beides wählbar:
// - andocken (Standard): an das laufende, sichtbare Fenster des Nutzers; er sieht zu, Esc bricht ab. Läuft keins, wird
//   Formwerk SICHTBAR gestartet (losgelöst – es läuft weiter, wenn CLI/MCP enden) und der Client dockt an.
// - unsichtbar: eine eigene Instanz ohne Fenster (--ozone-platform=headless) mit eigenem Nutzerordner und eigenem
//   Socket. Sie gehört dem Client und endet mit ihm (beenden(), notfalls beim Prozessende).
// - nie: nur verbinden.
// Programm: FORMWERK_APP (Pfad, AppImage, Repo-Ordner oder „entwicklung“) → laufendes AppImage → installiertes
// Paket neben diesem Bündel (resources/fern) → Repo (electron . aus formwerk/) → Electron-Binary, in dem wir
// laufen (ELECTRON_RUN_AS_NODE) → „formwerk“ im PATH bzw. /opt/Formwerk.

import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FernClient, FernFehler, laufzeitOrdner, prozessLebt, sidecarLesen, sidecarZu, socketErreichbar, socketFinden, standardOrdner, type VerbindenOptionen } from "./client.ts";
import { FERN_PROTOKOLL, FERN_UMGEBUNG, UNSICHTBAR_ARGS, type StartModus } from "./protokoll.ts";

type Umgebung = Record<string, string | undefined>;

const START_WARTEN_MS = 45_000; // kalter Start inkl. Kern (WASM/nativ) und SwiftShader
const TAKT_MS = 150;
const UEBERGABE_NACHFRIST_MS = 10_000; // zweiter Start endet sofort (Single-Instance): die erste kann noch hochfahren
const BEENDEN_MS = 10_000;
const MARKE = "fern-start.json"; // im Nutzerordner der unsichtbaren Instanz: wer sie gestartet hat (PIDs, Kennung)
const OHNE_MARKE_ALT_MS = 60 * 60_000; // Nutzerordner ohne Marke (älterer Stand) erst nach einer Stunde aufräumen

export const START_MODI: readonly StartModus[] = ["andocken", "unsichtbar", "nie"];
export function startModusAus(text: string | undefined, standard: StartModus = "andocken"): StartModus {
  if (!text) return standard;
  if ((START_MODI as readonly string[]).includes(text)) return text as StartModus;
  throw new FernFehler("params", `Startmodus „${text}“ unbekannt – erlaubt: ${START_MODI.join(", ")}`);
}

// ── Programm finden ──────────────────────────────────────────────────────────────────────────────────────

export interface ProgrammAufruf {
  befehl: string;
  args: string[];
  art: "entwicklung" | "paket" | "appimage" | "angegeben";
  cwd?: string;
}

// Ordner dieses Moduls: src/fern (Quelle) bzw. dist-fern oder resources/fern (Bündel)
const MODUL_ORDNER = (() => {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
})();

const istDatei = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
const ausfuehrbar = (p: string) => {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return istDatei(p);
  } catch {
    return false;
  }
};

// formwerk/ des Repos: package.json „formwerk“ + electron/main.cjs, höchstens vier Ebenen über `ab`
export function repoFinden(ab: string = MODUL_ORDNER): string | null {
  let ordner = path.resolve(ab);
  for (let i = 0; i < 5; i++) {
    try {
      const paket = JSON.parse(fs.readFileSync(path.join(ordner, "package.json"), "utf8")) as { name?: string };
      if (paket.name === "formwerk" && istDatei(path.join(ordner, "electron", "main.cjs"))) return ordner;
    } catch {}
    const hoeher = path.dirname(ordner);
    if (hoeher === ordner) break;
    ordner = hoeher;
  }
  return null;
}

function entwicklung(repo: string, umgebung: Umgebung): ProgrammAufruf {
  let electron: string;
  try {
    electron = path.join(repo, "node_modules", "electron", "dist", fs.readFileSync(path.join(repo, "node_modules", "electron", "path.txt"), "utf8").trim());
  } catch {
    throw new FernFehler("start_fehlgeschlagen", `Electron fehlt in ${repo}/node_modules – erst „npm install“ in ${repo}`);
  }
  if (!ausfuehrbar(electron)) throw new FernFehler("start_fehlgeschlagen", `Electron fehlt: ${electron} – erst „npm install“ in ${repo}`);
  const dist = umgebung[FERN_UMGEBUNG.dist] ? path.resolve(umgebung[FERN_UMGEBUNG.dist] as string) : path.join(repo, "dist");
  if (!istDatei(path.join(dist, "formwerk2.html"))) throw new FernFehler("start_fehlgeschlagen", `Kein Build in ${dist} – erst „npm run build“ in ${repo} (oder FORMWERK_DIST setzen)`);
  return { befehl: electron, args: [repo], art: "entwicklung", cwd: repo };
}

function imPfad(name: string, umgebung: Umgebung): string | null {
  for (const ordner of (umgebung.PATH ?? "").split(path.delimiter)) {
    if (!ordner || !path.isAbsolute(ordner)) continue;
    const p = path.join(ordner, name);
    if (ausfuehrbar(p)) return p;
  }
  return null;
}

export function programmFinden(umgebung: Umgebung = process.env, o: { modulOrdner?: string; execPath?: string; electron?: string | undefined } = {}): ProgrammAufruf {
  const modulOrdner = o.modulOrdner ?? MODUL_ORDNER;
  const execPath = o.execPath ?? process.execPath;
  const electronVersion = "electron" in o ? o.electron : process.versions.electron;
  // 1. ausdrücklich
  const angegeben = umgebung[FERN_UMGEBUNG.app];
  if (angegeben) {
    if (angegeben === "entwicklung") {
      const repo = repoFinden(modulOrdner);
      if (!repo) throw new FernFehler("start_fehlgeschlagen", "FORMWERK_APP=entwicklung, aber dieses Programm liegt nicht im Formwerk-Repo – FORMWERK_APP=<Repo>/formwerk angeben");
      return entwicklung(repo, umgebung);
    }
    const p = path.resolve(angegeben.startsWith("~/") ? path.join(os.homedir(), angegeben.slice(2)) : angegeben);
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
      const repo = repoFinden(p);
      if (repo !== p) throw new FernFehler("start_fehlgeschlagen", `FORMWERK_APP=${angegeben} ist ein Ordner, aber nicht formwerk/ des Repos`);
      return entwicklung(repo, umgebung);
    }
    if (!ausfuehrbar(p)) throw new FernFehler("start_fehlgeschlagen", `FORMWERK_APP=${angegeben}: keine ausführbare Datei`);
    return { befehl: p, args: [], art: /\.appimage$/i.test(p) ? "appimage" : "angegeben" };
  }
  // 2. wir laufen in einem AppImage (Startdatei über ELECTRON_RUN_AS_NODE)
  if (umgebung.APPIMAGE && ausfuehrbar(umgebung.APPIMAGE)) return { befehl: umgebung.APPIMAGE, args: [], art: "appimage" };
  // 3. Bündel im installierten Paket: <inst>/resources/fern/ → <inst>/formwerk
  if (path.basename(modulOrdner) === "fern" && path.basename(path.dirname(modulOrdner)) === "resources") {
    const bin = path.join(path.dirname(path.dirname(modulOrdner)), "formwerk");
    if (ausfuehrbar(bin)) return { befehl: bin, args: [], art: "paket" };
  }
  // 4. Repo (Quelle oder dist-fern/)
  const repo = repoFinden(modulOrdner);
  if (repo) return entwicklung(repo, umgebung);
  // 5. als Node im Formwerk-Binary
  if (electronVersion && path.basename(execPath) !== "electron" && ausfuehrbar(execPath)) return { befehl: execPath, args: [], art: "paket" };
  // 6. installiert
  const installiert = imPfad("formwerk", umgebung) ?? (ausfuehrbar("/opt/Formwerk/formwerk") ? "/opt/Formwerk/formwerk" : null);
  if (installiert) return { befehl: installiert, args: [], art: "paket" };
  throw new FernFehler("start_fehlgeschlagen", "Formwerk nicht gefunden – FORMWERK_APP=<Programm, AppImage oder Repo-Ordner formwerk/> setzen");
}

// Umgebung für die App: nie als Node starten, nie gegen einen Vite-Dev-Server. Fehlt XDG_RUNTIME_DIR (z. B. unter
// Codex), bekommt die App den Ordner, den auch der Client nimmt (laufzeitOrdner) – sonst bände sie in <tmp>.
export function appUmgebung(umgebung: Umgebung, extra: Record<string, string>, weg: string[] = [], wurzel?: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(umgebung)) if (v !== undefined) env[k] = v;
  for (const k of ["ELECTRON_RUN_AS_NODE", "ELECTRON_NO_ATTACH_CONSOLE", "VITE_DEV_SERVER_URL", ...weg]) delete env[k];
  const laufzeit = laufzeitOrdner(umgebung, wurzel);
  if (laufzeit && laufzeit !== env.XDG_RUNTIME_DIR) env.XDG_RUNTIME_DIR = laufzeit;
  return { ...env, ...extra };
}

// Startbefehl, ohne zu starten (für Tests und „formwerk-cli starten --trocken“)
export function startBefehl(modus: "sichtbar" | "unsichtbar", p: ProgrammAufruf): { befehl: string; args: string[] } {
  return { befehl: p.befehl, args: modus === "unsichtbar" ? [...p.args, ...UNSICHTBAR_ARGS] : [...p.args] };
}

// ── Verbinden und starten ────────────────────────────────────────────────────────────────────────────────

export interface StartOptionen extends VerbindenOptionen {
  modus?: StartModus; // Standard: FORMWERK_START, sonst andocken
  wartenMs?: number; // Start-Wartezeit (Standard 45 s)
  bereitAbwarten?: boolean; // nach eigenem Start auf hallo.bereit warten (Standard true)
  programm?: ProgrammAufruf; // statt programmFinden()
  abbruch?: AbortSignal; // bricht einen laufenden Start ab (unsichtbar: Instanz beenden, Nutzerordner löschen)
}

export interface Verbunden {
  client: FernClient;
  modus: "andocken" | "unsichtbar";
  gestartet: boolean; // von uns gestartet
  pid: number | null; // gestartetes Programm
  nutzerdaten: string | null; // nur unsichtbar
  // Verbindung trennen; eine selbst gestartete unsichtbare Instanz beenden und ihren Ordner löschen.
  // Eine sichtbare App bleibt immer offen – sie gehört dem Nutzer.
  beenden(): Promise<void>;
}

const warten = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function formwerkVerbinden(o: StartOptionen = {}): Promise<Verbunden> {
  const umgebung = o.umgebung ?? process.env;
  const modus = o.modus ?? startModusAus(umgebung[FERN_UMGEBUNG.start]);
  abbruchPruefen(o.abbruch);
  if (modus === "unsichtbar") return unsichtbarStarten(o, umgebung);
  const socket = socketFinden(o);
  try {
    return angedockt(await FernClient.verbinden({ ...o, socket }), false, null);
  } catch (e) {
    // unsicherer Socket/Ordner: auch kein Start – die App würde dort ohnehin keinen Socket öffnen
    if (modus === "nie" || !(e instanceof FernFehler) || e.kuerzel !== "keine_instanz" || e.daten.unsicher) throw e;
  }
  // Keine Instanz: sichtbar starten. Ein anderer als der Standard-Socket geht mit – die App bindet dann dort.
  const log = o.log ?? ((t: string) => process.stderr.write(`${t}\n`));
  if (!umgebung.WAYLAND_DISPLAY && !umgebung.DISPLAY) {
    throw new FernFehler(
      "start_fehlgeschlagen",
      "Formwerk läuft nicht, und ohne Bildschirm (DISPLAY/WAYLAND_DISPLAY fehlt) lässt es sich nicht sichtbar starten – unsichtbar starten (--start unsichtbar bzw. formwerk_starten mit unsichtbar=true). Unter Codex: env_vars in ~/.codex/config.toml eintragen (formwerk-cli einrichten)",
    );
  }
  const programm = o.programm ?? programmFinden(umgebung);
  const { befehl, args } = startBefehl("sichtbar", programm);
  log(`Formwerk läuft nicht – starte es sichtbar (${programm.art}: ${befehl})`);
  const eigenerSocket = socket !== socketFinden({ umgebung: { ...umgebung, [FERN_UMGEBUNG.socket]: undefined } });
  const env = appUmgebung(umgebung, { [FERN_UMGEBUNG.kennung]: randomUUID(), ...(eigenerSocket ? { [FERN_UMGEBUNG.socket]: socket } : {}) }, [FERN_UMGEBUNG.unsichtbar]);
  const kind = await programmStarten(befehl, args, { cwd: programm.cwd, env, losgeloest: true });
  const client = await aufInstanzWarten(socket, { ...o, kind, kennung: null, sichtbar: true });
  return angedockt(client, true, kind.pid ?? null);
}

function angedockt(client: FernClient, gestartet: boolean, pid: number | null): Verbunden {
  return {
    client,
    modus: "andocken",
    gestartet,
    pid,
    nutzerdaten: null,
    async beenden() {
      client.schliessen();
    },
  };
}

// Eigene unsichtbare Instanz: eigener Nutzerordner (eigene Single-Instance-Sperre, eigenes Kern-Journal), eigener
// Socket neben dem Standard (u-<kennung>.sock), Ausgaben der App in <nutzerdaten>/start.log. Ein ausdrücklicher
// Socket muss frei sein und darf nicht der Standard-Socket sein – dort erwarten Andock-Clients das Fenster des Nutzers.
async function unsichtbarStarten(o: StartOptionen, umgebung: Umgebung): Promise<Verbunden> {
  const log = o.log ?? ((t: string) => process.stderr.write(`${t}\n`));
  const kennung = randomUUID();
  let socket: string;
  if (o.socket) {
    socket = socketFinden({ socket: o.socket });
    if (socket === socketFinden({ umgebung: { ...umgebung, [FERN_UMGEBUNG.socket]: undefined } })) {
      throw new FernFehler("start_fehlgeschlagen", `${socket} ist der Standard-Socket für das Fenster des Nutzers – die unsichtbare Instanz bekommt ohne --socket einen eigenen`, { socket });
    }
    if (await socketErreichbar(socket)) {
      throw new FernFehler("start_fehlgeschlagen", `Unter ${socket} lauscht schon eine Formwerk-Instanz – für eine unsichtbare Instanz einen freien Socket-Pfad angeben oder ohne --socket starten`, { socket });
    }
  } else socket = path.join(standardOrdner(umgebung), `u-${kennung.slice(0, 8)}.sock`);
  const programm = o.programm ?? programmFinden(umgebung);
  const basis = unsichtbarBasis(umgebung);
  verwaisteNutzerordnerRaeumen(basis);
  abbruchPruefen(o.abbruch);
  // erst jetzt anlegen: scheitert schon die Programmsuche, bleibt nichts liegen
  const nutzerdaten = path.join(basis, kennung);
  fs.mkdirSync(nutzerdaten, { recursive: true, mode: 0o700 });
  markeSchreiben(nutzerdaten, { client: process.pid, app: null, kennung });
  if (!o.socket) fs.mkdirSync(path.dirname(socket), { recursive: true, mode: 0o700 });
  const { befehl, args } = startBefehl("unsichtbar", programm);
  log(`Starte unsichtbare Formwerk-Instanz (${programm.art}: ${befehl}), Socket ${socket}`);
  const env = appUmgebung(umgebung, {
    [FERN_UMGEBUNG.unsichtbar]: "1",
    [FERN_UMGEBUNG.nutzerdaten]: nutzerdaten,
    [FERN_UMGEBUNG.socket]: socket,
    [FERN_UMGEBUNG.kennung]: kennung,
  });
  let kind: ChildProcess;
  try {
    const logFd = fs.openSync(path.join(nutzerdaten, "start.log"), "a", 0o600);
    try {
      kind = await programmStarten(befehl, args, { cwd: programm.cwd, env, losgeloest: false, ausgabe: logFd });
    } finally {
      fs.closeSync(logFd);
    }
  } catch (e) {
    aufraeumen(nutzerdaten, socket, kennung);
    throw e;
  }
  markeSchreiben(nutzerdaten, { client: process.pid, app: kind.pid ?? null, kennung });
  // Notbremse: endet dieser Prozess ohne beenden(), nimmt er die Instanz mit (den Nutzerordner räumt dann der
  // nächste unsichtbare Start weg: verwaisteNutzerordnerRaeumen)
  const notbremse = () => {
    try {
      kind.kill("SIGTERM");
    } catch {}
  };
  process.once("exit", notbremse);
  let client: FernClient;
  try {
    client = await aufInstanzWarten(socket, { ...o, kind, kennung, sichtbar: false });
  } catch (e) {
    await prozessBeenden(kind);
    process.off("exit", notbremse);
    // die Ausgaben der App gehen mit dem Nutzerordner weg – das Ende davon in die Meldung
    const ausgabe = logEnde(path.join(nutzerdaten, "start.log"));
    aufraeumen(nutzerdaten, socket, kennung);
    if (ausgabe && e instanceof FernFehler) throw new FernFehler(e.kuerzel, `${e.message}\nAusgabe der App:\n${ausgabe}`, { ...e.daten, ausgabe });
    throw e;
  }
  let beendet: Promise<void> | null = null;
  return {
    client,
    modus: "unsichtbar",
    gestartet: true,
    pid: kind.pid ?? null,
    nutzerdaten,
    beenden() {
      beendet ??= (async () => {
        client.schliessen();
        await prozessBeenden(kind);
        process.off("exit", notbremse);
        aufraeumen(nutzerdaten, socket, kennung);
      })();
      return beendet;
    },
  };
}

function unsichtbarBasis(umgebung: Umgebung): string {
  const stateHome = umgebung.XDG_STATE_HOME && path.isAbsolute(umgebung.XDG_STATE_HOME) ? umgebung.XDG_STATE_HOME : path.join(umgebung.HOME || os.homedir(), ".local", "state");
  return path.join(stateHome, "formwerk", "unsichtbar");
}

function abbruchPruefen(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new FernFehler("abgebrochen", "Start abgebrochen", { durch: "client", ausgang: "abgebrochen" });
}

function programmStarten(befehl: string, args: string[], o: { cwd?: string; env: Record<string, string>; losgeloest: boolean; ausgabe?: number }): Promise<ChildProcess> {
  return new Promise((erfuellen, ablehnen) => {
    const kind = spawn(befehl, args, {
      cwd: o.cwd,
      env: o.env,
      detached: o.losgeloest,
      stdio: o.ausgabe === undefined ? "ignore" : ["ignore", o.ausgabe, o.ausgabe],
    });
    kind.once("error", (e: NodeJS.ErrnoException) => ablehnen(new FernFehler("start_fehlgeschlagen", `${befehl} ließ sich nicht starten (${e.code ?? e.message})`)));
    kind.once("spawn", () => {
      if (o.losgeloest) kind.unref();
      erfuellen(kind);
    });
  });
}

// Bis der Socket antwortet (hallo) und – bei eigenem Start – die Oberfläche bereit ist. Endet das Programm vorher,
// gibt es eine Meldung, die sagt warum (Übergabe an eine laufende Instanz, Absturz, Main ohne Unterstützung).
async function aufInstanzWarten(
  socket: string,
  o: StartOptionen & { kind: ChildProcess; kennung: string | null; sichtbar: boolean },
): Promise<FernClient> {
  const log = o.log ?? ((t: string) => process.stderr.write(`${t}\n`));
  const frist = Date.now() + (o.wartenMs ?? START_WARTEN_MS);
  let ende: { code: number | null; signal: string | null; zeit: number } | null = o.kind.exitCode !== null ? { code: o.kind.exitCode, signal: null, zeit: Date.now() } : null;
  o.kind.once("exit", (code, signal) => (ende ??= { code, signal, zeit: Date.now() }));
  let client: FernClient | null = null;
  while (Date.now() < frist) {
    if (o.abbruch?.aborted) {
      client?.schliessen();
      abbruchPruefen(o.abbruch);
    }
    if (!client) {
      try {
        client = await FernClient.verbinden({ ...o, socket, verbindenMs: 1000 });
      } catch (e) {
        if (!(e instanceof FernFehler) || e.kuerzel !== "keine_instanz" || e.daten.unsicher) throw e;
      }
    }
    if (client) {
      // Eigene unsichtbare Instanz: genau unsere Kennung und unsichtbar – alles andere (auch das Fenster des Nutzers
      // ohne Kennung, das sich den Pfad geschnappt hat) ist fremd
      if (o.kennung && (client.hallo.kennung !== o.kennung || client.hallo.unsichtbar !== true)) {
        client.schliessen();
        throw new FernFehler("start_fehlgeschlagen", `Unter ${socket} antwortet eine andere Formwerk-Instanz (nicht die eben gestartete)`, { socket });
      }
      if (o.bereitAbwarten === false || client.hallo.bereit) return client;
      await warten(TAKT_MS * 2);
      try {
        client.hallo = await client.aufruf("hallo", { client: o.client ?? "formwerk-client", protokoll: FERN_PROTOKOLL });
      } catch {
        client.schliessen();
        client = null;
      }
      continue;
    }
    if (ende) {
      // Sichtbar: Exit 0 heißt meist „an die laufende Instanz übergeben“ – die kann ihren Socket gleich noch öffnen
      if (o.sichtbar && ende.code === 0 && Date.now() - ende.zeit < UEBERGABE_NACHFRIST_MS) {
        await warten(TAKT_MS);
        continue;
      }
      throw new FernFehler("start_fehlgeschlagen", startAbbruchText(ende, o), { socket, code: ende.code, signal: ende.signal });
    }
    await warten(TAKT_MS);
  }
  if (client) {
    log("Formwerk antwortet, ist aber noch nicht bereit (Kern startet noch?) – Aufrufe können „nicht_bereit“ melden");
    return client;
  }
  if (!o.sichtbar) await prozessBeenden(o.kind);
  throw new FernFehler("start_fehlgeschlagen", `Formwerk gestartet, aber nach ${Math.round((o.wartenMs ?? START_WARTEN_MS) / 1000)} s kein Fern-Socket unter ${socket} – ist es Formwerk ≥ 0.2 mit Fernsteuerung (FORMWERK_FERN ≠ 0)?`, { socket });
}

function startAbbruchText(ende: { code: number | null; signal: string | null }, o: { sichtbar: boolean }): string {
  const wie = ende.signal ? `Signal ${ende.signal}` : `Exit ${ende.code}`;
  if (ende.code === 0 && o.sichtbar) return "Formwerk läuft schon, hat aber keinen erreichbaren Fern-Socket (Fernsteuerung aus mit FORMWERK_FERN=0, alte Oberfläche FORMWERK_UI=1 oder Version ohne Fernsteuerung) – dort neu starten";
  if (ende.code === 0) return "Die unsichtbare Instanz endete sofort (Exit 0) – diese Formwerk-Version kennt FORMWERK_UNSICHTBAR/FORMWERK_NUTZERDATEN wohl noch nicht und hat an die laufende App übergeben";
  return `Formwerk endete beim Start (${wie})`;
}

// Letzte Zeilen einer Ausgabedatei (höchstens 4 KiB), sonst ""
function logEnde(datei: string, zeilen = 15): string {
  try {
    const st = fs.statSync(datei);
    const fd = fs.openSync(datei, "r");
    try {
      const laenge = Math.min(st.size, 4096);
      const b = Buffer.alloc(laenge);
      fs.readSync(fd, b, 0, laenge, st.size - laenge);
      return b.toString("utf8").trimEnd().split("\n").slice(-zeilen).join("\n");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

// SIGTERM (Electron fährt dann geordnet herunter: will-quit räumt Socket und Sidecar), notfalls SIGKILL
async function prozessBeenden(kind: ChildProcess): Promise<void> {
  if (kind.exitCode !== null || kind.signalCode !== null) return;
  const beendet = new Promise<boolean>((r) => kind.once("exit", () => r(true)));
  const nach = (ms: number) => Promise.race([beendet, warten(ms).then(() => false)]);
  kind.kill("SIGTERM");
  if (await nach(BEENDEN_MS)) return;
  kind.kill("SIGKILL");
  await nach(3000);
}

// Nur, was diese unsichtbare Instanz angelegt hat: ihren Nutzerordner und – falls sie hart enden musste – ihren
// Socket samt Sidecar (die räumt die App sonst in will-quit selbst). Socket und Sidecar nur, wenn das Sidecar
// unsere Kennung trägt: unter einem ausdrücklichen Pfad kann eine fremde, lebende Instanz liegen.
function aufraeumen(nutzerdaten: string, socket: string, kennung: string): void {
  try {
    fs.rmSync(nutzerdaten, { recursive: true, force: true });
  } catch {}
  if (sidecarLesen(socket)?.kennung !== kennung) return;
  for (const p of [socket, sidecarZu(socket)]) {
    try {
      const st = fs.lstatSync(p);
      if (st.uid === process.getuid?.() && (st.isSocket() || st.isFile())) fs.unlinkSync(p);
    } catch {}
  }
}

// ── Verwaiste Nutzerordner ───────────────────────────────────────────────────────────────────────────────
// Endet der Client hart (SIGKILL, Absturz) oder während des Starts, bleibt der Nutzerordner der unsichtbaren
// Instanz liegen (ein ganzes Chromium-Profil plus Kern-Journal). Jeder unsichtbare Start räumt darum vorher die
// Ordner weg, zu denen weder der startende Client noch die App noch lebt.

interface Marke {
  client?: unknown;
  app?: unknown;
}

function markeSchreiben(nutzerdaten: string, daten: { client: number; app: number | null; kennung: string }): void {
  try {
    fs.writeFileSync(path.join(nutzerdaten, MARKE), JSON.stringify({ ...daten, gestartet: new Date().toISOString() }), { mode: 0o600 });
  } catch {}
}

function markeLesen(ordner: string): Marke | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(path.join(ordner, MARKE), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > 4096) return null;
    const m = JSON.parse(fs.readFileSync(fd, "utf8")) as Marke;
    return m && typeof m === "object" ? m : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

// Lebt (vielleicht) noch? Unbekannt (keine Rechte) zählt als lebendig – im Zweifel nichts löschen.
function lebtVielleicht(pid: unknown): boolean {
  return typeof pid === "number" && Number.isInteger(pid) && pid > 0 && prozessLebt(pid) !== false;
}

// Chromiums Sperre im Nutzerordner: Symlink „SingletonLock“ → „<rechner>-<pid>“
function sperreLebt(ordner: string): boolean {
  let ziel: string;
  try {
    ziel = fs.readlinkSync(path.join(ordner, "SingletonLock"));
  } catch {
    return false;
  }
  const m = /^(.*)-(\d+)$/.exec(ziel);
  if (!m) return false;
  if (m[1] !== os.hostname()) return true; // anderer Rechner (geteiltes Home): nicht beurteilbar
  return lebtVielleicht(Number(m[2]));
}

export function verwaisteNutzerordnerRaeumen(basis: string, jetzt = Date.now()): string[] {
  const weg: string[] = [];
  let namen: string[];
  try {
    namen = fs.readdirSync(basis);
  } catch {
    return weg;
  }
  for (const name of namen) {
    const ordner = path.join(basis, name);
    try {
      const st = fs.lstatSync(ordner);
      if (!st.isDirectory() || st.uid !== process.getuid?.()) continue;
      const marke = markeLesen(ordner);
      if (lebtVielleicht(marke?.client) || lebtVielleicht(marke?.app) || sperreLebt(ordner)) continue;
      if (!marke && jetzt - st.mtimeMs < OHNE_MARKE_ALT_MS) continue;
      fs.rmSync(ordner, { recursive: true, force: true });
      weg.push(ordner);
    } catch {}
  }
  return weg;
}
