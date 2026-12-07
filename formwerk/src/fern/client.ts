// Fern-Client: spricht über den Unix-Socket mit einer laufenden Formwerk-Instanz (JSON-RPC 2.0, eine Nachricht je
// Zeile; docs/fernsteuerung.md#protokoll). Gemeinsame Grundlage von formwerk-cli und dem MCP-Server (mcp.ts); das Starten
// der App steht in starten.ts. Reines Node, keine Oberfläche: Typen und Schemas kommen aus protokoll.ts.
//
// - Instanz finden wie der Transport (electron/fern/server.cjs): FORMWERK_FERN_SOCKET, sonst
//   $XDG_RUNTIME_DIR/formwerk/fern.sock (ohne XDG_RUNTIME_DIR: <tmp>/formwerk-<uid>/), daneben fern.json.
// - Zeitlimits: `_meta.zeitlimitMs` an den Transport; der Client selbst wartet länger (Nachlauf), weil ein
//   abgebrochener ändernder Aufruf seine Antwort erst schickt, wenn die Oberfläche den echten Ausgang kennt.
// - Abbruch über AbortSignal → Benachrichtigung „$/abbrechen“; die Antwort des Servers zählt (Ausgang).
// - Fehler: immer FernFehler mit Kürzel. Dazu drei, die nur der Client kennt (keine_instanz, verbindung_weg,
//   start_fehlgeschlagen) – CLI und MCP machen daraus Meldungen mit dem nächsten sinnvollen Schritt.
// Nichts hier schreibt nach stdout: der MCP-Server über stdio verträgt dort nur Protokollnachrichten.

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { CLI_WEGE, fehlerText, groesse as groesseText, kopfzeile, masseText, objektText, type Wege, zahlText } from "./ausgabe.ts";
import type { BefehlKurz, ObjektKurz } from "./ergebnisse.ts";
import { befehleSchemaText, erzeugerSchemaText, type ErzeugerSchemaEintrag } from "./schema-kurz.ts";
import {
  ABBRECHEN_METHODE,
  FEHLER,
  FERN_PROTOKOLL,
  FERN_UMGEBUNG,
  METHODEN,
  ZEITLIMIT_PUFFER_MS,
  paramsPruefen,
  type AnforderungBild,
  type BefehlErgebnis,
  type Ergebnis,
  type FernFehlerCode,
  type FernSidecar,
  type Hallo,
  type Methode,
  type ObjektBild,
  type Params,
  type ProblemBild,
} from "./protokoll.ts";

// = GRENZEN.nachlaufMs in electron/fern/methoden.cjs (Abgleich in scripts/fern-client-test.ts): so lange hält der
// Transport nach Zeitlimit/Abbruch die Antwort eines ändernden Aufrufs zurück, bis die Oberfläche fertig ist
export const NACHLAUF_MS = 5000;
const SICHERHEIT_MS = 2000; // dazu: Weg durch Socket und Oberfläche
const VERBINDEN_MS = 3000;
const SOCKET_NAME = "fern.sock";
// Antworten bis 64 MiB (GRENZEN.antwortBytes) plus JSON-Hülle; mehr ist kaputt
const ZEILE_MAX = 80 * 1024 * 1024;
const SIDECAR_MAX = 64 * 1024;
// Methoden mit Params-Frist `zeitlimitMs` (Gesamtfrist in der Oberfläche, protokoll.ts)
const BEFEHLS_FRIST: ReadonlySet<string> = new Set<Methode>(["befehl.ausfuehren", "befehl.antworten"]);

// ── Fehler ───────────────────────────────────────────────────────────────────────────────────────────────

// version: die App spricht ein älteres Fern-Protokoll (läuft noch 0.8.x) – nur status geht noch
export type ClientFehlerCode = FernFehlerCode | "keine_instanz" | "verbindung_weg" | "start_fehlgeschlagen" | "version";

export class FernFehler extends Error {
  readonly kuerzel: ClientFehlerCode;
  readonly daten: Record<string, unknown>;
  constructor(kuerzel: ClientFehlerCode, text: string, daten: Record<string, unknown> = {}) {
    super(text);
    this.name = "FernFehler";
    this.kuerzel = kuerzel;
    this.daten = daten;
  }
  // JSON-RPC-Nummer; null bei Fehlern, die nur der Client kennt
  get nummer(): number | null {
    return Object.hasOwn(FEHLER, this.kuerzel) ? FEHLER[this.kuerzel as FernFehlerCode] : null;
  }
  // Drei Teile: Kopf, genau ein nächster Schritt („→ …“), kompaktes JSON – Wege der CLI bzw. des MCP
  text(w: Wege = CLI_WEGE): string {
    return fehlerText({ kuerzel: this.kuerzel, message: this.message, daten: this.daten }, w);
  }
  // Für das Terminal: dazu die offene Frage ausgeschrieben (Felder, Optionen) – darunter, ohne weiteren „→“
  fuerMenschen(): string {
    const a = this.daten.anforderung as AnforderungBild | undefined;
    const frage = a && typeof a === "object" && Array.isArray(a.felder) ? anforderungZeilen(a).map((z) => `  ${z}`) : [];
    return [this.text(CLI_WEGE), ...frage].join("\n");
  }
}

export const istFernFehler = (e: unknown): e is FernFehler => e instanceof FernFehler;

// error-Objekt einer JSON-RPC-Antwort → FernFehler (Kürzel aus data.code, sonst aus der Nummer)
const KUERZEL_ZU = new Map<number, FernFehlerCode>(Object.entries(FEHLER).map(([k, n]) => [n, k as FernFehlerCode]));
export function fehlerAusAntwort(error: unknown): FernFehler {
  const e = (error && typeof error === "object" ? error : {}) as { code?: unknown; message?: unknown; data?: unknown };
  const daten = e.data && typeof e.data === "object" && !Array.isArray(e.data) ? { ...(e.data as Record<string, unknown>) } : {};
  const ausDaten = typeof daten.code === "string" && Object.hasOwn(FEHLER, daten.code) ? (daten.code as FernFehlerCode) : null;
  delete daten.code;
  const kuerzel = ausDaten ?? (typeof e.code === "number" ? KUERZEL_ZU.get(e.code) : undefined) ?? "intern";
  return new FernFehler(kuerzel, typeof e.message === "string" && e.message ? e.message : kuerzel, daten);
}

// ── Instanz finden ───────────────────────────────────────────────────────────────────────────────────────

type Umgebung = Record<string, string | undefined>;

// $XDG_RUNTIME_DIR – fehlt er (Codex reicht MCP-Servern nur eine Handvoll Variablen durch), dann
// /run/user/<uid>, sofern das ein echter Ordner nur für uns ist. Die App hat ihn in der Sitzung des Nutzers immer.
export function laufzeitOrdner(umgebung: Umgebung = process.env, wurzel = "/run/user"): string | null {
  const xdg = umgebung.XDG_RUNTIME_DIR;
  if (xdg && path.isAbsolute(xdg)) return xdg;
  const uid = process.getuid?.();
  if (uid === undefined) return null;
  const kandidat = path.join(wurzel, String(uid));
  try {
    const st = fs.lstatSync(kandidat);
    if (st.isDirectory() && st.uid === uid && (st.mode & 0o077) === 0) return kandidat;
  } catch {}
  return null;
}

// wie standardOrdner in server.cjs, dazu der Rückfall auf /run/user/<uid> (laufzeitOrdner)
export function standardOrdner(umgebung: Umgebung = process.env, tmp = os.tmpdir(), wurzel?: string): string {
  const laufzeit = laufzeitOrdner(umgebung, wurzel);
  if (laufzeit) return path.join(laufzeit, "formwerk");
  return path.join(tmp, `formwerk-${process.getuid?.() ?? os.userInfo().username}`);
}

// Ausdrücklich (Option/FORMWERK_FERN_SOCKET) vor Standard. Relativ ist nicht erlaubt (wie im Transport).
export function socketFinden(o: { socket?: string; umgebung?: Umgebung } = {}): string {
  const umgebung = o.umgebung ?? process.env;
  const fest = o.socket ?? umgebung[FERN_UMGEBUNG.socket];
  if (fest) {
    if (!path.isAbsolute(fest)) throw new FernFehler("keine_instanz", `Socket-Pfad muss absolut sein: ${fest}`, { socket: fest });
    return path.resolve(fest);
  }
  return path.join(standardOrdner(umgebung), SOCKET_NAME);
}

// fern.sock → fern.json daneben (wie sidecarZu in server.cjs)
export function sidecarZu(socket: string): string {
  const ext = path.extname(socket);
  return ext === ".sock" ? `${socket.slice(0, -ext.length)}.json` : `${socket}.json`;
}

// Sidecar lesen – ohne Symlinks zu folgen, klein, und nur wenn es nach Formwerk aussieht; sonst null
export function sidecarLesen(socket: string): FernSidecar | null {
  return sidecarDateiLesen(sidecarZu(socket));
}

function sidecarDateiLesen(datei: string): FernSidecar | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(datei, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > SIDECAR_MAX) return null;
    const d = JSON.parse(fs.readFileSync(fd, "utf8")) as Partial<FernSidecar>;
    if (d?.app !== "formwerk" || typeof d.pid !== "number" || typeof d.socket !== "string") return null;
    return d as FernSidecar;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

// Lebt der Prozess? null: unbekannt (keine Rechte, keine Angabe)
export function prozessLebt(pid: number | undefined): boolean | null {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH" ? false : null;
  }
}

export interface InstanzBild {
  socket: string;
  pid: number;
  version: string;
  unsichtbar: boolean;
  kennung: string | null;
  nutzerdaten: string | null;
  gestartet: string | null;
  standard: boolean; // der Socket, an den CLI/MCP ohne Angabe andocken
  lebt: boolean | null; // Prozess da? null: unbekannt
  erreichbar: boolean; // Socket nimmt Verbindungen an
}

// Laufende Instanzen über die Sidecars im Socket-Ordner (fern.json, u-*.json) und FORMWERK_FERN_SOCKET –
// verbindet nur kurz (ohne hallo), damit eine unsichtbare Instanz niemanden als Client zählt
export async function instanzenListen(o: { umgebung?: Umgebung; probeMs?: number } = {}): Promise<InstanzBild[]> {
  const umgebung = o.umgebung ?? process.env;
  const standard = socketFinden({ umgebung: { ...umgebung, [FERN_UMGEBUNG.socket]: undefined } });
  const dateien = new Set<string>();
  const ordner = standardOrdner(umgebung);
  try {
    for (const name of fs.readdirSync(ordner)) if (name.endsWith(".json")) dateien.add(path.join(ordner, name));
  } catch {}
  const fest = umgebung[FERN_UMGEBUNG.socket];
  if (fest && path.isAbsolute(fest)) dateien.add(sidecarZu(path.resolve(fest)));
  const liste: InstanzBild[] = [];
  for (const datei of [...dateien].sort()) {
    const sc = sidecarDateiLesen(datei);
    // nur Sidecars, die zu ihrem Socket gehören (ein fremdes JSON im Ordner ist keins)
    if (!sc || sidecarZu(sc.socket) !== datei) continue;
    liste.push({
      socket: sc.socket,
      pid: sc.pid,
      version: String(sc.version ?? "?"),
      unsichtbar: sc.unsichtbar === true,
      kennung: typeof sc.kennung === "string" ? sc.kennung : null,
      nutzerdaten: typeof sc.nutzerdaten === "string" ? sc.nutzerdaten : null,
      gestartet: typeof sc.gestartet === "string" ? sc.gestartet : null,
      standard: sc.socket === standard,
      lebt: prozessLebt(sc.pid),
      erreichbar: await socketErreichbar(sc.socket, o.probeMs ?? 500),
    });
  }
  return liste;
}

// Nimmt der Socket Verbindungen an? Nur kurz verbinden, ohne hallo (zählt bei der App nicht als Client)
export function socketErreichbar(socket: string, ms = 500): Promise<boolean> {
  return new Promise((erfuellen) => {
    const s = net.connect(socket);
    const ende = (ja: boolean) => {
      clearTimeout(t);
      s.destroy();
      erfuellen(ja);
    };
    const t = setTimeout(() => ende(false), ms);
    s.once("connect", () => ende(true));
    s.once("error", () => ende(false));
  });
}

// ── Client ───────────────────────────────────────────────────────────────────────────────────────────────

export interface VerbindenOptionen {
  socket?: string; // sonst FORMWERK_FERN_SOCKET bzw. Standard
  umgebung?: Umgebung;
  client?: string; // Name in hallo, z. B. „formwerk-cli“, „claude-code“
  version?: string;
  cwd?: string | null; // Arbeitsordner für relative Pfade (Standard process.cwd(); null = keiner)
  verbindenMs?: number;
  reserveMs?: number; // so lange über die Frist hinaus auf eine Antwort warten (Standard Nachlauf + 2 s)
  log?: (text: string) => void; // Hinweise (nie stdout)
}

export interface AufrufOptionen {
  zeitlimitMs?: number; // → _meta.zeitlimitMs (gekappt bei maxZeitlimitMs)
  signal?: AbortSignal; // Abbruch → $/abbrechen
  pruefen?: boolean; // Params vorher mit zod prüfen (Standard true)
  // $/fortschritt dieses Aufrufs (anteil 0…1 monoton, fehlt: nur Text)
  onFortschritt?: (anteil: number | undefined, text: string) => void;
}

interface Offen {
  methode: string;
  erfuellen: (r: unknown) => void;
  ablehnen: (e: FernFehler) => void;
  aufraeumen: () => void;
  fortschritt?: (anteil: number | undefined, text: string) => void;
}

export class FernClient {
  readonly socket: string;
  hallo: Hallo;
  private s: net.Socket;
  private offen = new Map<number, Offen>();
  private naechsteId = 1;
  private puffer: Buffer[] = [];
  private pufferLaenge = 0;
  private zuGrund: FernFehler | null = null;
  private log: (text: string) => void;
  private reserve: number;
  private beimSchliessen: (() => void)[] = [];

  private constructor(s: net.Socket, socket: string, log: (text: string) => void, reserve: number) {
    this.s = s;
    this.socket = socket;
    this.log = log;
    this.reserve = reserve;
    this.hallo = null as unknown as Hallo; // gesetzt in verbinden(), bevor jemand den Client sieht
    s.on("data", (stueck: Buffer) => this.daten(stueck));
    s.on("error", (e: NodeJS.ErrnoException) => this.zu(new FernFehler("verbindung_weg", `Verbindung zu Formwerk gestört (${e.code ?? e.message})`)));
    s.on("close", () => this.zu(new FernFehler("verbindung_weg", "Verbindung zu Formwerk getrennt (App beendet oder neu gestartet?)")));
    s.on("end", () => s.end());
  }

  // Verbinden und anmelden (hallo mit Name, Version, Protokoll, cwd)
  static async verbinden(o: VerbindenOptionen = {}): Promise<FernClient> {
    const socket = socketFinden(o);
    const log = o.log ?? ((t: string) => process.stderr.write(`${t}\n`));
    socketPruefen(socket);
    const s = await socketOeffnen(socket, o.verbindenMs ?? VERBINDEN_MS);
    const c = new FernClient(s, socket, log, o.reserveMs ?? NACHLAUF_MS + SICHERHEIT_MS);
    try {
      const cwd = o.cwd === undefined ? process.cwd() : o.cwd;
      c.hallo = await c.aufruf("hallo", {
        client: o.client ?? "formwerk-client",
        ...(o.version ? { version: o.version } : {}),
        protokoll: FERN_PROTOKOLL,
        ...(cwd && path.isAbsolute(cwd) ? { cwd } : {}),
      });
    } catch (e) {
      c.schliessen();
      throw e;
    }
    if (c.hallo?.app !== "formwerk") {
      c.schliessen();
      throw new FernFehler("keine_instanz", `Unter ${socket} antwortet kein Formwerk`, { socket });
    }
    if (c.hallo.protokoll !== FERN_PROTOKOLL) log(`Hinweis: Formwerk ${c.hallo.version} spricht Fern-Protokoll ${c.hallo.protokoll}, dieser Client ${FERN_PROTOKOLL}`);
    return c;
  }

  get verbunden(): boolean {
    return this.zuGrund === null && !this.s.destroyed;
  }

  // Kann die Instanz diese Methode? (hallo.methoden – der Transport kennt sie; ob die Oberfläche sie schon
  // umsetzt, zeigt erst der Aufruf: methode_unbekannt)
  kann(methode: string): boolean {
    return this.hallo.methoden.includes(methode);
  }

  // Wird beim Trennen aufgerufen (einmal)
  beiTrennung(f: () => void): void {
    if (!this.verbunden) f();
    else this.beimSchliessen.push(f);
  }

  // Spricht die App ein älteres Protokoll (v1: 0.8.x läuft noch), geht nur status – alles andere hätte andere
  // Params und Ergebnisse. Kein Altmodus.
  get veraltet(): boolean {
    return typeof this.hallo?.protokoll === "number" && this.hallo.protokoll < FERN_PROTOKOLL;
  }
  versionsFehler(installiert?: string): FernFehler {
    const h = this.hallo;
    return new FernFehler("version", `Formwerk ${h.version} spricht Protokoll ${h.protokoll}, dieser Client Protokoll ${FERN_PROTOKOLL} – bitte App und Brücke auf denselben Stand bringen${installiert ? ` (installiert ist ${installiert})` : ""}`, {
      app: h.version,
      protokoll: h.protokoll,
      erwartet: FERN_PROTOKOLL,
      hinweis: `Formwerk neu starten${installiert ? ` – dann läuft ${installiert}` : ""}`,
    });
  }

  // Typisierter Aufruf einer Methode aus dem Vertrag
  aufruf<M extends Methode>(methode: M, params?: Params<M>, o: AufrufOptionen = {}): Promise<Ergebnis<M>> {
    if (this.veraltet && methode !== "status" && methode !== "hallo") return Promise.reject(this.versionsFehler());
    let p: Record<string, unknown> = (params ?? {}) as Record<string, unknown>;
    if (o.pruefen !== false) {
      const r = paramsPruefen(methode, p);
      if (!r.ok) return Promise.reject(paramsFehler(methode, r.probleme));
      p = r.params as Record<string, unknown>;
    }
    // Befehle haben eine eigene Frist in der Oberfläche (Params zeitlimitMs, sonst deren Standard): sie bricht
    // selbst sauber ab (nichts geändert, offene Frage im Fehler), der Transport erst ZEITLIMIT_PUFFER_MS später.
    // Ebenso der Stapel (zeitlimitS) und das Warten auf Ereignisse (maxMs: die Oberfläche hält so lange).
    let meta = o.zeitlimitMs;
    if (meta === undefined && BEFEHLS_FRIST.has(methode)) meta = (typeof p.zeitlimitMs === "number" ? p.zeitlimitMs : METHODEN[methode].zeitlimitMs) + ZEITLIMIT_PUFFER_MS;
    if (meta === undefined && methode === "stapel.ausfuehren" && typeof p.zeitlimitS === "number") meta = p.zeitlimitS * 1000 + ZEITLIMIT_PUFFER_MS;
    if (meta === undefined && methode === "ereignisse.warten") meta = (typeof p.maxMs === "number" ? p.maxMs : 30_000) + ZEITLIMIT_PUFFER_MS;
    return this.roh(methode, p, { ...o, zeitlimitMs: meta }) as Promise<Ergebnis<M>>;
  }

  // Ungeprüfter Aufruf (CLI „rpc“, künftige Methoden). Wartet höchstens Frist + Nachlauf + Sicherheit.
  roh(methode: string, params: Record<string, unknown> = {}, o: AufrufOptionen = {}): Promise<unknown> {
    if (this.zuGrund) return Promise.reject(this.zuGrund);
    const eintrag = Object.hasOwn(METHODEN, methode) ? METHODEN[methode as Methode] : null;
    const standard = eintrag?.zeitlimitMs ?? 30_000;
    const meta = o.zeitlimitMs === undefined ? undefined : Math.max(1, Math.min(Math.ceil(o.zeitlimitMs), eintrag?.maxZeitlimitMs ?? o.zeitlimitMs));
    const frist = meta ?? standard;
    const id = this.naechsteId++;
    return new Promise((erfuellen, ablehnen) => {
      let abgebrochen = false;
      const abbrechenSenden = () => {
        if (abgebrochen) return;
        abgebrochen = true;
        this.schreiben({ jsonrpc: "2.0", method: ABBRECHEN_METHODE, params: { id } });
      };
      // Eigene Frist: der Transport antwortet spätestens frist + Nachlauf; bleibt auch das aus, hängt etwas
      const uhr = setTimeout(() => {
        abbrechenSenden();
        fertig();
        ablehnen(new FernFehler("zeitlimit", `Keine Antwort von Formwerk nach ${Math.round((frist + this.reserve) / 1000)} s – Ausgang unbekannt`, { ms: frist, ausgang: "unbekannt" }));
      }, frist + this.reserve);
      let nachAbbruch: ReturnType<typeof setTimeout> | null = null;
      const beiAbbruch = () => {
        abbrechenSenden();
        // Der Server bestätigt den Abbruch (oder meldet doch ein Ergebnis); bleibt das aus, nicht ewig warten
        nachAbbruch ??= setTimeout(() => {
          fertig();
          ablehnen(new FernFehler("abgebrochen", "Abgebrochen – Formwerk hat den Abbruch nicht bestätigt, Ausgang unbekannt", { durch: "client", ausgang: "unbekannt" }));
        }, this.reserve);
      };
      const fertig = () => {
        clearTimeout(uhr);
        if (nachAbbruch) clearTimeout(nachAbbruch);
        o.signal?.removeEventListener("abort", beiAbbruch);
        this.offen.delete(id);
      };
      this.offen.set(id, {
        methode,
        erfuellen: (r) => {
          fertig();
          erfuellen(r);
        },
        ablehnen: (e) => {
          fertig();
          ablehnen(e);
        },
        aufraeumen: fertig,
        ...(o.onFortschritt && { fortschritt: o.onFortschritt }),
      });
      const p = meta === undefined ? params : { ...params, _meta: { zeitlimitMs: meta } };
      this.schreiben({ jsonrpc: "2.0", id, method: methode, params: p });
      if (o.signal?.aborted) beiAbbruch();
      else o.signal?.addEventListener("abort", beiAbbruch, { once: true });
    });
  }

  schliessen(): void {
    this.zu(new FernFehler("verbindung_weg", "Verbindung geschlossen"));
  }

  // ── intern ────────────────────────────────────────────────────────────────────────────────────────────
  private schreiben(n: unknown): void {
    if (this.s.destroyed || !this.s.writable) return;
    this.s.write(`${JSON.stringify(n)}\n`);
  }

  private daten(stueck: Buffer): void {
    let start = 0;
    for (;;) {
      const nl = stueck.indexOf(0x0a, start);
      if (nl < 0) {
        if (start < stueck.length) {
          this.puffer.push(stueck.subarray(start));
          this.pufferLaenge += stueck.length - start;
          if (this.pufferLaenge > ZEILE_MAX) this.zu(new FernFehler("zu_gross", `Antwort größer als ${ZEILE_MAX} Byte`, { grenze: ZEILE_MAX }));
        }
        return;
      }
      // erst ganze Zeilen dekodieren: UTF-8-Zeichen dürfen über Stückgrenzen geteilt sein
      const zeile = this.puffer.length ? Buffer.concat([...this.puffer, stueck.subarray(start, nl)]) : stueck.subarray(start, nl);
      this.puffer = [];
      this.pufferLaenge = 0;
      start = nl + 1;
      this.nachricht(zeile.toString("utf8"));
    }
  }

  private nachricht(text: string): void {
    if (!text.trim()) return;
    let n: { id?: unknown; result?: unknown; error?: unknown; method?: unknown };
    try {
      n = JSON.parse(text);
    } catch {
      this.log("Formwerk schickte eine Zeile, die kein JSON ist – übergangen");
      return;
    }
    if (!n || typeof n !== "object") return;
    if (typeof n.method === "string" && !("id" in n)) {
      // Benachrichtigung: $/fortschritt {id, anteil?, text} gehört zu einem offenen Aufruf; andere übergehen
      const p = (n as { params?: { id?: unknown; anteil?: unknown; text?: unknown } }).params;
      if (n.method === "$/fortschritt" && p && typeof p.id === "number") {
        try {
          this.offen.get(p.id)?.fortschritt?.(typeof p.anteil === "number" ? p.anteil : undefined, typeof p.text === "string" ? p.text : "");
        } catch {}
      }
      return;
    }
    if (n.id === null || n.id === undefined) {
      // Fehler der Verbindung (überlastet, Zeile zu lang …): betrifft alle offenen Aufrufe
      if (n.error) for (const a of [...this.offen.values()]) a.ablehnen(fehlerAusAntwort(n.error));
      return;
    }
    const a = typeof n.id === "number" ? this.offen.get(n.id) : undefined;
    if (!a) return; // spät (nach eigener Frist) oder fremd
    if ("error" in n && n.error) a.ablehnen(fehlerAusAntwort(n.error));
    else a.erfuellen(n.result);
  }

  private zu(grund: FernFehler): void {
    if (this.zuGrund) return;
    this.zuGrund = grund;
    for (const a of [...this.offen.values()]) a.ablehnen(grund);
    this.offen.clear();
    this.s.destroy();
    for (const f of this.beimSchliessen.splice(0)) {
      try {
        f();
      } catch {}
    }
  }
}

// So streng wie der Transport (ordnerSichern, altenSocketRaeumen), bevor hallo (mit cwd) hinausgeht und Antworten
// als Daten ans LLM gehen: Der Socket muss ein Socket sein und uns gehören, sein Ordner ein echter Ordner, unser und
// für andere nicht beschreibbar. Wo der Transport nie bindet, lauscht kein Formwerk – etwa in einem vorab von einem
// anderen Nutzer angelegten <tmp>/formwerk-<uid> (Rückfall ohne XDG_RUNTIME_DIR). Fehlt der Socket, meldet das
// socketOeffnen.
export function socketPruefen(socket: string): void {
  const uid = process.getuid?.();
  if (uid === undefined) return;
  const weg = (warum: string) => new FernFehler("keine_instanz", `${warum} – keine Verbindung`, { socket, unsicher: true });
  let st: fs.Stats;
  try {
    st = fs.lstatSync(socket);
  } catch {
    return;
  }
  if (!st.isSocket()) throw weg(`${socket} ist kein Socket`);
  if (st.uid !== uid) throw weg(`${socket} gehört einem anderen Nutzer (uid ${st.uid})`);
  const ordner = path.dirname(socket);
  const o = fs.lstatSync(ordner);
  if (o.isSymbolicLink() || !o.isDirectory()) throw weg(`${ordner} ist kein echter Ordner`);
  if (o.uid !== uid) throw weg(`${ordner} gehört einem anderen Nutzer (uid ${o.uid})`);
  if (o.mode & 0o022) throw weg(`${ordner} ist für andere beschreibbar (${(o.mode & 0o777).toString(8)})`);
}

function socketOeffnen(socket: string, ms: number): Promise<net.Socket> {
  return new Promise((erfuellen, ablehnen) => {
    const s = net.connect(socket);
    const t = setTimeout(() => {
      s.destroy();
      ablehnen(new FernFehler("keine_instanz", `${socket} antwortet nicht (${ms} ms)`, { socket }));
    }, ms);
    s.once("connect", () => {
      clearTimeout(t);
      s.removeAllListeners("error");
      erfuellen(s);
    });
    s.once("error", (e: NodeJS.ErrnoException) => {
      clearTimeout(t);
      ablehnen(verbindungsFehler(socket, e));
    });
  });
}

function verbindungsFehler(socket: string, e: NodeJS.ErrnoException): FernFehler {
  const sc = sidecarLesen(socket);
  const daten = { socket, ...(sc ? { pid: sc.pid } : {}) };
  if (e.code === "ENOENT") return new FernFehler("keine_instanz", `Formwerk läuft nicht – kein Fern-Socket unter ${socket}`, daten);
  if (e.code === "ECONNREFUSED") {
    const lebt = prozessLebt(sc?.pid);
    const warum = lebt === false ? ` (Formwerk-Prozess ${sc?.pid} ist beendet – veralteter Socket nach einem Absturz)` : "";
    return new FernFehler("keine_instanz", `Formwerk nimmt keine Verbindung an${warum}: ${socket}`, daten);
  }
  if (e.code === "EACCES" || e.code === "EPERM") return new FernFehler("keine_instanz", `Kein Zugriff auf ${socket} (gehört er einem anderen Nutzer?)`, daten);
  return new FernFehler("keine_instanz", `Verbindung zu ${socket} gescheitert (${e.code ?? e.message})`, daten);
}

function paramsFehler(methode: string, probleme: ProblemBild[]): FernFehler {
  const wo = [...new Set(probleme.map((p) => p.pfad).filter(Boolean))];
  return new FernFehler("params", `Parameter für ${methode} passen nicht${wo.length ? ` (${wo.slice(0, 3).join(", ")})` : ""}`, { probleme });
}

// ── Darstellung (CLI und MCP) ────────────────────────────────────────────────────────────────────────────
// Zahlen in Textzeilen mit Dezimalkomma und ohne Tausendertrenner (ausgabe.ts); Kopfzeilen teilt sich der MCP.

const zahl = (n: number, stellen = 2) => zahlText(n, stellen);
const zitat = (t: string) => `„${t}“`;

// Was eine offene Frage erwartet, in Zeilen (Hinweis, Kurzschrift, Felder, Optionen, Info)
export function anforderungZeilen(a: AnforderungBild): string[] {
  const z: string[] = [`Offene Frage (${a.befehl}): ${a.hinweis}`];
  if (a.abgelehnt) z.push(`Abgelehnt: ${a.abgelehnt.grund}`);
  if (a.beispiel?.length) z.push(`Erwartet: ${a.beispiel.join(" | ")}`);
  if (a.felder?.length) {
    z.push(
      `Felder: ${a.felder
        .map((f) => `${f.name}${f.einheit ? ` [${f.einheit}]` : ""}${f.wert !== undefined ? ` = ${zahl(f.wert)}` : ""}${f.leer !== undefined ? ` (leer: ${zahl(f.leer)})` : ""}`)
        .join(", ")}`,
    );
  }
  if (a.wahl?.length) z.push(`Optionen: ${a.wahl.map((o) => `${o.wert}${o.an ? " (an)" : ""}${o.gesperrt ? " (gesperrt)" : ""}`).join(", ")}`);
  for (const g of a.gruppen ?? []) z.push(`Gruppe ${g.id} (${g.name}): ${g.optionen.map((o) => `${g.id}=${o.wert}${o.an ? " (an)" : ""}${o.gesperrt ? " (gesperrt)" : ""}`).join(", ")}`);
  if (a.fang?.length) z.push(`Fang: ${a.fang.join(", ")}`);
  if (a.achsen) z.push("Achse sperren: x | y | z");
  for (const i of a.info ?? []) z.push(`Info: ${i.name ? `${i.name}: ` : ""}${i.wert}`);
  return z;
}

// Ein Objekt in einer Zeile: Id, Art, Name, Erzeuger (volle Form) bzw. Maße (kurze Form)
export function objektZeile(o: ObjektBild | ObjektKurz): string {
  const teile = [o.id, o.art, zitat(o.name)];
  const e = o.erzeuger;
  if (typeof e === "string") teile.push(`[${e}]`);
  else if (e && typeof e === "object") {
    const p = Object.entries((e as ObjektBild["erzeuger"])!.parameter)
      .filter(([, v]) => typeof v !== "string" || v.length <= 40)
      .slice(0, 6)
      .map(([k, v]) => `${k}=${Array.isArray(v) ? v.map((x) => zahl(x)).join(";") : typeof v === "number" ? zahl(v) : String(v)}`)
      .join(" ");
    teile.push(`[${(e as { art: string }).art}${p ? ` ${p}` : ""}]`);
  }
  if ("min" in o && Array.isArray(o.min) && Array.isArray(o.max)) teile.push(`${masseText(o.min, o.max)} mm`);
  if ("volumen" in o && typeof o.volumen === "number") teile.push(`${zahl(o.volumen, 1)} mm³`);
  if (o.sichtbar === false) teile.push("(ausgeblendet)");
  if (o.gesperrt === true) teile.push("(gesperrt)");
  if ("druckbar" in o && o.druckbar === false) teile.push("(nicht im Export)");
  return teile.join("  ");
}

function befehlZeilen(r: BefehlErgebnis): string[] {
  const z: string[] = [];
  if (r.status === "wartet") {
    z.push(`wartet  ${r.befehl}  (${r.verbraucht} Antwort(en) angenommen, Stand ${r.stand})`);
    if (r.anforderung) z.push(...anforderungZeilen(r.anforderung).map((t) => `  ${t}`));
  } else {
    const schritte = r.lauf?.schritte?.length ? r.lauf.schritte.join(", ") : "nichts geändert";
    z.push(`${r.lauf?.status === "fertig" || !r.lauf ? "ok" : r.lauf.status}  ${r.befehl}: ${schritte}  (Stand ${r.stand})`);
  }
  const art = new Map(r.objekte.map((o) => [o.id, o]));
  for (const [wort, ids] of [["neu", r.neu], ["geändert", r.geaendert], ["entfernt", r.entfernt]] as const) {
    for (const id of ids) {
      const o = art.get(id);
      z.push(`  ${wort}  ${o ? objektZeile(o) : id}`);
    }
  }
  if (r.meldung) z.push(`  Meldung: ${r.meldung.text}`);
  for (const w of r.warnungen ?? []) z.push(`  Warnung: ${w}`);
  return z;
}

// Kurzform eines Befehls (ok: true): Kopf + je Objekt eine Zeile + offene Frage
function befehlKurzZeilen(r: BefehlKurz): string[] {
  const z = [kopfzeile("befehl.ausfuehren", r)];
  for (const [wort, liste] of [["neu", r.neu], ["geändert", r.geaendert]] as const) for (const o of liste) z.push(`  ${wort}  ${typeof o === "string" ? o : objektZeile(o)}`);
  for (const id of r.entfernt) z.push(`  entfernt  ${id}`);
  if (r.anforderung) {
    z.push(`  Offene Frage: ${r.anforderung.hinweis}`, `  Erwartet: ${r.anforderung.beispiel.join(" | ")}`);
    if (r.anforderung.felder?.length) z.push(`  Felder: ${r.anforderung.felder.join(", ")}`);
    if (r.anforderung.optionen?.length) z.push(`  Optionen: ${r.anforderung.optionen.join(", ")}`);
  }
  for (const i of r.info ?? []) z.push(`  Info: ${i}`);
  if (r.meldung) z.push(`  Meldung: ${r.meldung}`);
  for (const w of r.warnungen ?? []) z.push(`  Warnung: ${w}`);
  return z;
}

// Kurzfassung eines Ergebnisses in wenigen Zeilen (erste Zeile = Überschrift); unbekanntes oder unerwartet
// geformtes Ergebnis (andere App-Version) → leer, dann zeigen CLI/MCP das JSON
export function kurzfassung(methode: string, e: unknown): string[] {
  try {
    return kurzfassungRoh(methode, e);
  } catch {
    return [];
  }
}

function kurzfassungRoh(methode: string, e: unknown): string[] {
  const r = e as Record<string, unknown>;
  if (r && r.ok === true && Array.isArray(r.neu)) return befehlKurzZeilen(r as unknown as BefehlKurz);
  switch (methode) {
    case "hallo":
    case "status": {
      const s = e as Ergebnis<"status">;
      const z = [`Formwerk ${s.version} · PID ${s.pid} · ${s.oberflaeche === 2 ? "Oberfläche 2.0" : "keine Oberfläche 2.0"} · ${s.bereit ? "bereit" : "nicht bereit"}${s.unsichtbar ? " · unsichtbar" : ""}${s.testmodus ? " · Testmodus" : ""}`];
      if (s.protokoll !== FERN_PROTOKOLL) z.push(`Fern-Protokoll ${s.protokoll} (dieser Client: ${FERN_PROTOKOLL}) – Formwerk neu starten`);
      if (s.kern) z.push(`Kern ${s.kern.art} ${s.kern.version} (${s.kern.handles} Handles)`);
      if (s.projekt) z.push(`Projekt ${zitat(s.projekt.name)}${s.projekt.pfad ? ` (${s.projekt.pfad})` : ""}${s.projekt.ungespeichert ? " – ungespeichert" : ""}`);
      if (s.stand !== undefined && s.stand !== null) z.push(`Stand ${s.stand}`);
      if (s.befehl) z.push(`Befehl läuft: ${s.befehl.name} (${s.befehl.quelle})`);
      if (s.fernOffen) z.push(`Offener Fernbefehl: ${s.fernOffen.befehl} von ${s.fernOffen.client}, noch ${Math.round(s.fernOffen.restMs / 1000)} s`);
      if (Array.isArray(s.clients)) z.push(`Verbunden: ${s.clients.map((c) => c.name).join(", ") || "–"}`);
      return z;
    }
    case "szene.lesen": {
      const z = [kopfzeile(methode, e)];
      if (typeof r.seit === "number" && Array.isArray(r.neu)) {
        // mit seit: die Änderungen und die Schritte dazwischen
        for (const [wort, liste] of [["neu", r.neu], ["geändert", r.geaendert]] as const) for (const o of liste as (ObjektBild | ObjektKurz)[]) z.push(`  ${wort}  ${objektZeile(o)}`);
        for (const id of (r.entfernt as string[]) ?? []) z.push(`  entfernt  ${id}`);
        for (const x of (r.schritte as { stand: number; name: string; quelle: string; client?: string }[]) ?? []) z.push(`  Stand ${x.stand}: ${x.name} (${x.quelle === "nutzer" ? "Nutzer" : (x.client ?? "Fern")})`);
        return z;
      }
      const objekte = (r.objekte as (ObjektBild | ObjektKurz)[]) ?? [];
      for (const o of objekte) z.push(`  ${objektZeile(o)}`);
      const s = r as unknown as { befehl?: { name: string; quelle: string } | null; anforderung?: AnforderungBild | null; regionen?: { id: string }[] };
      if (s.regionen?.length) z.push(`  Regionen: ${s.regionen.map((x) => x.id).join(" ")}`);
      if (s.befehl) z.push(`Befehl läuft: ${s.befehl.name} (${s.befehl.quelle})`);
      if (s.anforderung) z.push(...anforderungZeilen(s.anforderung).map((t) => `  ${t}`));
      return z;
    }
    case "objekt.info": {
      if (Array.isArray(r.objekte)) return [kopfzeile(methode, e), ...(r.objekte as (ObjektKurz & { objekt?: ObjektBild })[]).map((o) => `  ${objektZeile(o.objekt ?? o)}`)];
      if ("objekt" in r) {
        const i = e as Ergebnis<"objekt.info">;
        const z = [objektZeile(i.objekt)];
        const g = i.geometrie;
        if (g) {
          z.push(`${g.art}: ${masseText(g.min, g.max)} mm (${i.koordinaten}), Volumen ${zahl(g.volumen, 1)} mm³, Fläche ${zahl(g.flaeche, 1)} mm², ${g.koerper} Körper, ${g.flaechenAnzahl} Flächen, ${g.kantenAnzahl} Kanten${g.gueltig ? "" : " – UNGÜLTIG"}`);
          z.push(`min ${g.min.map((x) => zahl(x)).join("; ")} · max ${g.max.map((x) => zahl(x)).join("; ")}`);
          for (const f of g.flaechen ?? []) z.push(`  Fläche ${f.tag} ${f.typ} ${zahl(f.flaeche, 1)} mm² Mitte ${f.mitte.map((x) => zahl(x)).join("; ")}${f.ebene ? ` Normale ${f.ebene.normale.map((x) => zahl(x)).join("; ")}` : ""}${f.achse ? ` r=${zahl(f.achse.radius)}` : ""}`);
          for (const k of g.kanten ?? []) z.push(`  Kante ${k.tag} ${k.typ} ${zahl(k.laenge)} mm ${k.a.map((x) => zahl(x)).join("; ")} → ${k.b.map((x) => zahl(x)).join("; ")}${k.kreis ? ` r=${zahl(k.kreis.radius)}` : ""}${k.flaechen ? ` an ${k.flaechen.join("/")}` : ""}${k.knick !== undefined ? ` Knick ${zahl(k.knick, 1)}°` : ""}`);
        }
        if (i.netz) z.push(`Netz: ${i.netz.dreiecke} Dreiecke, ${i.netz.punkte} Punkte, ${i.netz.dicht ? "dicht" : `offen (${i.netz.offeneKanten} offene Kanten)`}, ${i.netz.komponenten} Teil(e)${i.netz.volumen !== undefined ? `, ${zahl(i.netz.volumen, 1)} mm³` : ""}${i.netz.selbstueberschneidungen ? `, ${i.netz.selbstueberschneidungen} Selbstüberschneidung(en)` : ""}`);
        if (i.rollen?.length) z.push(`Rollen: ${i.rollen.map((x) => x.name).join(", ")}`);
        if (i.merkmale?.length) z.push(`Merkmale: ${i.merkmale.map((m) => `${m.art} ${m.id}${m.verwaist ? " (verwaist)" : ""}`).join(", ")}`);
        return z;
      }
      const i = r as unknown as { flaechen?: { tag: number; typ: string; flaeche: number; mitte: number[]; radius?: number; loch?: true; rollen?: string[] }[]; kanten?: { tag: number; typ: string; laenge: number; radius?: number; flaechen?: number[]; knick?: number }[]; rollen?: string[] };
      const z = [kopfzeile(methode, e)];
      if (i.rollen?.length) z.push(`  Rollen: ${i.rollen.join(", ")}`);
      for (const f of i.flaechen ?? []) z.push(`  Fläche ${f.tag} ${f.typ} ${zahl(f.flaeche, 1)} mm² Mitte ${f.mitte.map((x) => zahl(x)).join("; ")}${f.radius !== undefined ? ` r=${zahl(f.radius)}` : ""}${f.loch ? " (Loch)" : ""}${f.rollen ? ` [${f.rollen.join(", ")}]` : ""}`);
      for (const k of i.kanten ?? []) z.push(`  Kante ${k.tag} ${k.typ} ${zahl(k.laenge)} mm${k.radius !== undefined ? ` r=${zahl(k.radius)}` : ""}${k.flaechen ? ` an ${k.flaechen.join("/")}` : ""}${k.knick !== undefined ? ` Knick ${zahl(k.knick, 1)}°` : ""}`);
      return z;
    }
    case "teile.suchen": {
      const t = r as unknown as { treffer?: { objekt?: string; tag: number; typ: string; mitte: number[]; radius?: number; laenge?: number }[] };
      const z = [kopfzeile(methode, e)];
      for (const x of t.treffer ?? []) z.push(`  ${x.objekt ? `${x.objekt} ` : ""}${x.tag} ${x.typ} Mitte ${x.mitte.map((v) => zahl(v)).join("; ")}${x.radius !== undefined ? ` r=${zahl(x.radius)}` : ""}${x.laenge !== undefined ? ` ${zahl(x.laenge)} mm` : ""}`);
      return z;
    }
    case "auswahl.setzen": {
      const a = e as Ergebnis<"auswahl.setzen">;
      return [`Auswahl: ${a.auswahl.objekte.join(" ") || "–"}${a.auswahl.teile.length ? ` · ${a.auswahl.teile.map((t) => `${t.objekt}:${t.art}:${t.tag}`).join(" ")}` : ""} · Stand ${a.stand}`];
    }
    case "befehle.liste": {
      const z = [kopfzeile(methode, e)];
      // detail „schema“ (CLI --schema): Felder mit Typ, Pflicht/Vorgabe und Grenzen statt des JSON-Schemas
      const sch = r.befehle as ({ id: string; parameter?: unknown } & Record<string, unknown>)[] | undefined;
      if (Array.isArray(sch) && (sch.some((b) => "parameter" in b) || Array.isArray(r.ohneSchema))) {
        z.push(...befehleSchemaText(sch.filter((b) => "parameter" in b), Array.isArray(r.ohneSchema) ? (r.ohneSchema as string[]) : []));
        return z;
      }
      if (r.gruppen) for (const [g, ids] of Object.entries(r.gruppen as Record<string, string[]>)) z.push(`  ${g}: ${ids.join(" ")}`);
      for (const b of (r.befehle as (Record<string, unknown> & { id: string; name: string })[]) ?? []) {
        if ("zweck" in b) {
          z.push(`  ${b.id}  ${b.name} – ${String(b.zweck)}${b.fehlt ? " (noch nicht gebaut)" : ""}${b.fern === false ? ` (nicht per Fern${b.stattdessen ? ` → ${String(b.stattdessen)}` : ""})` : ""}`);
          if (b.vorher) z.push(`      vorher: ${String(b.vorher)}`);
          for (const s of (b.ablauf as string[]) ?? []) z.push(`      · ${s}`);
          const bsp = (b.beispiele as { antworten: unknown[]; ergebnis: string }[] | undefined)?.[0];
          if (bsp) z.push(`      Beispiel: ${JSON.stringify(bsp.antworten)} → ${bsp.ergebnis}`);
          if (Array.isArray(b.felder) && b.felder.length) z.push("      parameter (befehl … --parameter JSON):", ...(b.felder as string[]).map((f) => `      ${f}`));
          continue;
        }
        const v = b as unknown as Ergebnis<"befehle.liste">["befehle"][number];
        z.push(`  ${v.id}  ${v.name}${v.taste ? ` [${v.taste}]` : ""}${v.art === "fehlt" ? " (noch nicht gebaut)" : ""}${v.fern ? "" : ` (nicht per Fern${v.stattdessen ? ` → ${v.stattdessen}` : ""})`}`);
        if (v.skript) {
          if (v.skript.vorher) z.push(`      vorher: ${v.skript.vorher}`);
          for (const s of v.skript.ablauf) z.push(`      · ${s}`);
          const bsp = v.skript.beispiele[0];
          if (bsp) z.push(`      Beispiel: ${JSON.stringify(bsp.antworten)} → ${bsp.ergebnis}`);
        }
        const fv = (b as { felder?: string[] }).felder;
        if (Array.isArray(fv) && fv.length) z.push("      parameter (befehl … --parameter JSON):", ...fv.map((f) => `      ${f}`));
      }
      return z;
    }
    case "erzeuger.schema": {
      // Felder mit Typ, Vorgabe und Grenzen statt des JSON-Schemas (CLI „erzeuger [art|id]“)
      const l = (r.erzeuger as ErzeugerSchemaEintrag[] | undefined) ?? [];
      return [`${l.length} Erzeuger: ${l.map((x) => x.art).join(", ")}`, ...l.flatMap((x) => erzeugerSchemaText(x))];
    }
    case "befehl.ausfuehren":
    case "befehl.antworten":
      return befehlZeilen(e as BefehlErgebnis);
    case "befehl.anforderung": {
      const a = e as Ergebnis<"befehl.anforderung">;
      if (!a.befehl && !a.anforderung) return ["Kein Befehl läuft"];
      const z = a.befehl ? [`Befehl läuft: ${a.befehl.name} (${a.befehl.id}, ${a.befehl.quelle})`] : [];
      if (a.anforderung) z.push(...anforderungZeilen(a.anforderung));
      if (a.fernOffen) z.push(`Offen für ${a.fernOffen.client}, Abbruch in ${Math.round(a.fernOffen.restMs / 1000)} s`);
      return z;
    }
    case "export.datei": {
      const x = e as Ergebnis<"export.datei">;
      return [`${kopfzeile(methode, e)}${x.koerper.length ? `: ${x.koerper.join(" ")}` : ""}`, ...((x.dateien?.length ?? 0) > 1 ? x.dateien!.map((d) => `  ${d}`) : []), ...(x.hinweise ?? []).map((h) => `  ${h}`)];
    }
    case "datei.importieren": {
      const x = e as Ergebnis<"datei.importieren">;
      const zeilen = x.objekte
        ? [`${x.pfad} importiert: ${x.objekte.length} ${x.objekte.length === 1 ? "Objekt" : "Objekte"} · Stand ${x.stand}`, ...x.objekte.map(o => {
            const volumen = x.koerper.find(k => k.id === o.id)?.volumen;
            return `  ${o.id}  ${zitat(o.name)}  ${o.art}${volumen !== undefined ? `  ${zahl(volumen, 1)} mm³` : ""}`;
          })]
        : [`${x.pfad} importiert: ${x.koerper.length} Körper · Stand ${x.stand}`, ...x.koerper.map(o => `  ${o.id}  ${zitat(o.name)}  ${zahl(o.volumen, 1)} mm³`)];
      return [...zeilen, ...x.warnungen.map(w => `  Warnung: ${w}`)];
    }
    case "meldungen.lesen": {
      const m = e as Ergebnis<"meldungen.lesen">;
      return [kopfzeile(methode, e), ...m.meldungen.map((x) => `  ${x.nr} ${x.zeit} ${x.art === "fehler" ? "FEHLER" : "info"} [${x.quelle}] ${x.text}`)];
    }
    // ── Verlauf, Stapel, Ereignisse ──
    case "verlauf.liste": {
      const l = e as Ergebnis<"verlauf.liste">;
      return [kopfzeile(methode, e), ...l.schritte.map((x) => `  ${x.index === l.aktuell ? "→" : " "} ${x.index} ${x.name}${x.quelle ? ` (${x.quelle === "nutzer" ? "Nutzer" : (x.client ?? "Fern")})` : ""}${x.stand !== undefined ? ` · Stand ${x.stand}` : ""}${x.teile ? ` · ${x.teile} Teilschritte` : ""}`), ...(l.mehr ? [`  … weiter mit --ab ${l.weiter?.ab}`] : [])];
    }
    case "ereignisse.warten": {
      const w = e as Ergebnis<"ereignisse.warten">;
      return [kopfzeile(methode, e), ...w.ereignisse.map((x) => `  ${x.nr} ${x.art} [${x.wer}${x.client ? ` ${x.client}` : ""}] ${x.text ?? ""}${x.stand !== undefined ? ` · Stand ${x.stand}` : ""}`)];
    }
    // ── Messen und Meldungen ──
    case "messen": {
      const m = e as Ergebnis<"messen">;
      const ziel = (x: Ergebnis<"messen">["a"]) => `${x.was}${x.objekt ? ` ${x.objekt}` : ""}${x.tag !== undefined ? `:${x.tag}` : ""}${x.durchmesser !== undefined ? ` Ø ${zahl(x.durchmesser)}` : ""}${x.laenge !== undefined ? ` ${zahl(x.laenge)} mm` : ""}${x.volumen !== undefined ? ` ${zahl(x.volumen, 1)} mm³` : ""}${x.schwerpunkt ? ` Schwerpunkt ${x.schwerpunkt.map((v) => zahl(v)).join("; ")}` : ""}`;
      const z = [kopfzeile(methode, e), `  a: ${ziel(m.a)}`];
      if (m.b) z.push(`  b: ${ziel(m.b)}`);
      if (m.abstand) z.push(`  Abstand ${zahl(m.abstand.min)} mm von ${m.abstand.von.map((v) => zahl(v)).join("; ")} nach ${m.abstand.nach.map((v) => zahl(v)).join("; ")}`);
      if (m.wand) z.push(`  Wand ${zahl(m.wand.wand)} mm von ${m.wand.von.map((v) => zahl(v)).join("; ")} nach ${m.wand.nach.map((v) => zahl(v)).join("; ")}${m.wand.gegen !== undefined ? ` (Fläche ${m.wand.gegen})` : ""}`);
      return z;
    }
    case "kollisionen.pruefen": {
      const k = e as Ergebnis<"kollisionen.pruefen">;
      if (k.text) return k.text.trimEnd().split("\n");
      const z = [kopfzeile(methode, e)];
      const p = (v: readonly number[]) => v.map((x) => zahl(x)).join("; ");
      for (const b of k.befunde)
        z.push(b.art === "kollision" ? `  Kollision ${zitat(b.aName)} – ${zitat(b.bName)}: ${b.volumen !== undefined ? `${zahl(b.volumen, 1)} mm³, ` : ""}Tiefe ${zahl(b.tiefe ?? 0)} mm${b.exakt ? "" : " (Netz)"} · ${p(b.von)} → ${p(b.nach)}` : `  Zu nah ${zitat(b.aName)} – ${zitat(b.bName)}: ${zahl(b.abstand)} mm${b.exakt ? "" : " (Netz)"} · ${p(b.von)} → ${p(b.nach)}`);
      if (k.weitere) z.push(`  … ${k.weitere} weitere (--max)`);
      return z;
    }
    case "protokoll.lesen": {
      const l = e as Ergebnis<"protokoll.lesen">;
      return [kopfzeile(methode, e), ...l.zeilen.map((x) => `  ${x}`)];
    }
    case "ansicht.anzeige": {
      const x = e as Ergebnis<"ansicht.anzeige">;
      return [kopfzeile(methode, e), ...(x.warnungen ?? []).map((w) => `  Hinweis: ${w}`)];
    }
    case "projekt.zuletzt": {
      const l = e as Ergebnis<"projekt.zuletzt">;
      return [kopfzeile(methode, e), ...l.projekte.map((x) => `  ${zitat(x.name)}  ${x.pfad}${x.zeit ? `  (${x.zeit.slice(0, 16).replace("T", " ")})` : ""}`)];
    }
    case "parameter.lesen": {
      const p = e as Ergebnis<"parameter.lesen">;
      return [kopfzeile(methode, e), ...p.variablen.map((v) => `  ${v.name} = ${v.ausdruck}${v.wert !== undefined ? ` (${zahl(v.wert)})` : ""}${v.fehler ? ` [Fehler: ${v.fehler}]` : ""}${v.bezuege ? ` · ${v.bezuege} Bezug/Bezüge` : ""}`)];
    }
    case "baugruppe.lesen": {
      const b = e as Ergebnis<"baugruppe.lesen">;
      const z = [kopfzeile(methode, e)];
      for (const k of b.komponenten) z.push(`  Komponente ${zitat(k.name)} (${k.id}): ${k.objekte.length} Objekt(e), ${k.instanzen} Instanz(en)`);
      for (const g of b.gelenke) z.push(`  Gelenk ${zitat(g.name)} (${g.art}): ${g.a} ↔ ${g.b} = ${zahl(g.wert)}`);
      if (b.stueckliste) {
        for (const p of b.stueckliste.positionen) z.push(`  Pos ${p.pos}: ${p.anzahl}× ${p.name} (${p.werkstoffName}${p.gesamtMasseG != null ? `, ${zahl(p.gesamtMasseG, 1)} g` : ""})`);
      }
      return z;
    }
  }
  const k = kopfzeile(methode, e);
  return k ? [k] : [];
}

export const groesse = groesseText;
// Für Tests und Aufrufer, die eine Zeile für ein Objekt brauchen
export { objektText };
