// Fernsteuerung gegen das echte Electron: Socket im Test-Nutzerordner (FORMWERK_FERN_SOCKET), Port
// zur Oberfläche 2.0, Hauptprozess-Methoden (hallo/status, Projekt, Export, Bild) und die Methoden der Oberfläche
// (Szene, Teile, Auswahl, Verlauf, Kamera, Druck-Check, Meldungen), dazu Neuladen, verhinderte Navigation, eine
// hängende Oberfläche und die unsichtbare Instanz (ohne Testmodus, wie der CLI sie startet). Die Fern-Befehle:
// befehl.ausfuehren ändert die Szene im sichtbaren Fenster, der Nutzer sieht „ferngesteuert von …“, Tasten und Klicks
// beantworten nichts, Esc bricht ab, sein eigener Befehl hat Vorrang. Dazu die Bohrung über den Socket mit Bild
// und 3MF und eine Verbindung, die zwischen zwei Takten kommt und geht.
// Spricht rohes NDJSON/JSON-RPC – unabhängig vom CLI-Client (src/fern/client.ts). Mit eigenem Build:
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/fern.spec.ts
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startZugabe } from "../src/daten/startwerte.ts";
import { lochMasse } from "../src/daten/normteile.ts";
import { beispielErwartet } from "../src/erzeuger/gehaeuse/plan.ts";
import { type Ergebnis, FAEHIGKEITEN, FEHLER, FERN_PROTOKOLL, type Methode, type Vec3 } from "../src/fern/protokoll.ts";
import { fw } from "./app.ts";

const cwd = new URL("..", import.meta.url).pathname;
const ARGS = [".", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ozone-platform=headless"];
const PNG_SIGNATUR = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ── Draht: eine Verbindung, NDJSON, JSON-RPC 2.0 ─────────────────────────────────────────────────────────
interface RpcFehler {
  code: number;
  message: string;
  data: { code: string; [k: string]: unknown };
}
interface Rpc {
  id: number | null;
  result?: unknown;
  error?: RpcFehler;
}

class Draht {
  private s: Socket;
  private rest = "";
  private nr = 0;
  private wartend = new Map<number, (r: Rpc) => void>();
  readonly benachrichtigungen: { method: string; params: Record<string, unknown> }[] = []; // $/fortschritt

  constructor(s: Socket) {
    this.s = s;
    s.setEncoding("utf8"); // dekodiert geteilte UTF-8-Zeichen richtig
    s.on("data", (t: string) => {
      this.rest += t;
      for (let i = this.rest.indexOf("\n"); i >= 0; i = this.rest.indexOf("\n")) {
        const zeile = this.rest.slice(0, i);
        this.rest = this.rest.slice(i + 1);
        if (!zeile.trim()) continue;
        const n = JSON.parse(zeile) as Rpc;
        const b = n as unknown as { method?: unknown; params?: Record<string, unknown>; id?: unknown };
        if (typeof b.method === "string" && b.id === undefined) this.benachrichtigungen.push({ method: b.method, params: b.params ?? {} });
        if (typeof n.id === "number") {
          this.wartend.get(n.id)?.(n);
          this.wartend.delete(n.id);
        }
      }
    });
  }

  static verbinden(pfad: string): Promise<Draht> {
    return new Promise((ok, nein) => {
      const s = createConnection(pfad);
      s.once("connect", () => ok(new Draht(s)));
      s.once("error", nein);
    });
  }

  anfrage(method: string, params: unknown = {}): { id: number; antwort: Promise<Rpc> } {
    const id = ++this.nr;
    const antwort = new Promise<Rpc>((ok) => {
      this.wartend.set(id, ok);
      this.s.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
    return { id, antwort };
  }

  roh(method: string, params: unknown = {}): Promise<Rpc> {
    return this.anfrage(method, params).antwort;
  }

  // Benachrichtigung ohne Antwort: bricht einen offenen Aufruf dieser Verbindung ab
  abbrechen(id: number) {
    this.s.write(`${JSON.stringify({ jsonrpc: "2.0", method: "$/abbrechen", params: { id } })}\n`);
  }

  async rufen<M extends Methode>(m: M, params: Record<string, unknown> = {}): Promise<Ergebnis<M>> {
    const r = await this.roh(m, params);
    if (r.error) throw new Error(`${m}: ${r.error.data?.code} – ${r.error.message}`);
    return r.result as Ergebnis<M>;
  }

  async fehler(m: string, params: Record<string, unknown> = {}): Promise<RpcFehler> {
    const r = await this.roh(m, params);
    if (!r.error) throw new Error(`${m}: Fehler erwartet, kam ${JSON.stringify(r.result).slice(0, 300)}`);
    return r.error;
  }

  schliessen() {
    this.s.end();
  }
}

// ── Instanz starten ──────────────────────────────────────────────────────────────────────────────────────
interface Instanz {
  app: ElectronApplication;
  seite: Page;
  ordner: string;
  socket: string;
  kennung: string;
}
const ordner: string[] = [];

// Ohne Testmodus (wie der CLI die unsichtbare Instanz startet): XDG_RUNTIME_DIR liegt im Testordner – ginge der
// eigene Socket verloren, träfe es nie den echten Socket-Ordner des Nutzers. Ohne Testmodus gibt es kein window.__fw.
async function starten(extra: Record<string, string> = {}, { testmodus = true } = {}): Promise<Instanz> {
  const o = mkdtempSync(join(tmpdir(), "formwerk-e2e-fern-"));
  ordner.push(o);
  const socket = join(o, "fern.sock");
  const kennung = `e2e-${process.pid}-${Date.now()}`;
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_NUTZERDATEN: o, FORMWERK_FERN_SOCKET: socket, FORMWERK_FERN_KENNUNG: kennung };
  for (const k of ["VITE_DEV_SERVER_URL", "FORMWERK_UI", "FORMWERK_FERN", "FORMWERK_UNSICHTBAR", "FORMWERK_TEST", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  if (testmodus) env.FORMWERK_TEST = "1";
  else env.XDG_RUNTIME_DIR = laufzeitOrdner(o);
  // Eigener Plugin-Ordner – auch für die unsichtbare Instanz ohne Testmodus: nie das echte ~/Formwerk/Plugins
  env.FORMWERK_PLUGINS = join(o, "Plugins");
  Object.assign(env, extra); // FORMWERK_DIST (eigener Build) kommt aus der Umgebung des Testlaufs
  const app = await electron.launch({ args: ARGS, cwd, env });
  const seite = await app.firstWindow();
  if (testmodus) await seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  return { app, seite, ordner: o, socket, kennung };
}

function laufzeitOrdner(o: string): string {
  const lauf = join(o, "run");
  mkdirSync(lauf, { mode: 0o700 });
  return lauf;
}

// Haken des Hauptprozesses (main.cjs, app.formwerkFern)
const fernHaken = (a: Instanz) =>
  a.app.evaluate(({ app }) => {
    const f = (app as unknown as { formwerkFern: { an: boolean; aufrufLaeuft: boolean; dialogGesperrt: boolean } }).formwerkFern;
    return { an: f.an, aufrufLaeuft: f.aufrufLaeuft, dialogGesperrt: f.dialogGesperrt };
  });

// Hält den Hauptthread der Oberfläche ms lang fest (z. B. ein großes Raster-Bild oder ein langer Rechenschritt)
async function blockieren(seite: Page, ms: number): Promise<{ fertig: Promise<void> }> {
  const begonnen = seite.waitForEvent("console", { predicate: (m) => m.text() === "Oberfläche blockiert" });
  const fertig = seite.evaluate((ms) => {
    const ende = Date.now() + ms;
    console.debug("Oberfläche blockiert");
    while (Date.now() < ende);
  }, ms);
  await begonnen;
  return { fertig };
}

const schlafen = (ms: number) => new Promise((r) => setTimeout(r, ms));

function nahe(ist: readonly number[], soll: readonly number[], text: string) {
  expect(ist.length, text).toBe(soll.length);
  ist.forEach((x, i) => expect(x, `${text}[${i}]`).toBeCloseTo(soll[i], 5));
}
const plusX = (v: Vec3, dx: number): Vec3 => [v[0] + dx, v[1], v[2]];

// Socket abwarten, verbinden, anmelden und warten, bis Oberfläche und Kern bereit sind
async function andocken(a: Instanz, client = "e2e"): Promise<Draht> {
  await expect.poll(() => existsSync(a.socket), { timeout: 20_000 }).toBe(true);
  const d = await Draht.verbinden(a.socket);
  await expect
    .poll(async () => (await d.rufen("hallo", { client, version: "e2e", protokoll: FERN_PROTOKOLL, cwd: a.ordner })).bereit, { timeout: 45_000 })
    .toBe(true);
  return d;
}

// PNG im Renderer dekodieren: Maße, Farbanzahl und Anteil heller Pixel (Körper – Hintergrund und Bett sind dunkel)
const pngAnsehen = (seite: Page, b64: string) =>
  seite.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bild = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const c = new OffscreenCanvas(bild.width, bild.height);
    const ctx = c.getContext("2d")!;
    ctx.drawImage(bild, 0, 0);
    const d = ctx.getImageData(0, 0, bild.width, bild.height).data;
    const farben = new Set<number>();
    let hell = 0;
    for (let i = 0; i < d.length; i += 4) {
      farben.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
      if (d[i] + d[i + 1] + d[i + 2] > 300) hell++;
    }
    return { breite: bild.width, hoehe: bild.height, farben: farben.size, hellAnteil: hell / (d.length / 4) };
  }, b64);

function pngPruefen(b64: string, breite: number, hoehe: number): Buffer {
  const png = Buffer.from(b64, "base64");
  expect(png.subarray(0, 8)).toEqual(PNG_SIGNATUR);
  expect(png.subarray(12, 16).toString("latin1")).toBe("IHDR");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([breite, hoehe]);
  return png;
}

// Körper wie von Hand per Tastatur: Rechteck „40 ⇥ 20 ⏎“, dann E „10 ⏎“ (wie e2e/oberflaeche2.spec.ts)
async function quaderBauen(seite: Page) {
  const ruhig = () => fw(seite, (f) => f.untaetig());
  const zustand = () => fw(seite, (f) => f.szene()) as Promise<{ befehl: string | null; hinweis: string | null }>;
  await ruhig();
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Space");
  await seite.keyboard.type("rechteck");
  await seite.keyboard.press("Enter");
  await expect.poll(async () => (await zustand()).befehl).toBe("kurven.rechteck");
  const q = await seite.evaluate(() => window.__fw!.welt2bild([0, 0, 0]));
  expect(q).toBeTruthy();
  await seite.mouse.move(q!.x + 3, q!.y + 3);
  await seite.mouse.move(q!.x, q!.y);
  await seite.mouse.down();
  await seite.mouse.up();
  await expect.poll(async () => (await zustand()).hinweis).toContain("Gegenecke");
  await seite.keyboard.type("40");
  await seite.keyboard.press("Tab");
  await seite.keyboard.type("20");
  await seite.keyboard.press("Enter");
  await ruhig();
  await seite.keyboard.press("e");
  await expect.poll(async () => (await zustand()).hinweis ?? "").toContain("Höhe");
  await seite.keyboard.type("10");
  await seite.keyboard.press("Enter");
  await ruhig();
  await expect.poll(async () => (await zustand()).befehl).toBeNull();
}

test.afterAll(() => {
  for (const o of ordner) rmSync(o, { recursive: true, force: true });
});

// ── Sichtbare Instanz (Testmodus) ────────────────────────────────────────────────────────────────────────
test.describe("Fernsteuerung über den Socket", () => {
  test.describe.configure({ mode: "serial" });
  let a: Instanz;
  let d: Draht;
  let koerper = "";

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    a = await starten();
    d = await andocken(a);
  });
  test.afterAll(async () => {
    d?.schliessen();
    await a?.app.close();
  });

  test("hallo/status: Oberfläche 2.0, Kern bereit, Kennung; Sidecar 0600 mit Nutzerordner", async () => {
    const h = await d.rufen("hallo", { client: "e2e", cwd: a.ordner });
    expect(h).toMatchObject({ app: "formwerk", protokoll: FERN_PROTOKOLL, oberflaeche: 2, bereit: true, testmodus: true, unsichtbar: false, kennung: a.kennung });
    expect(h.methoden).toEqual(expect.arrayContaining(["szene.lesen", "ansicht.bild", "projekt.speichern"]));
    const st = await d.rufen("status");
    expect(st.fenster).not.toBeNull();
    expect(st.kern?.art).toMatch(/^(nativ|wasm)$/);
    expect(st.projekt).toMatchObject({ name: "Neues Projekt", pfad: null, ungespeichert: false });
    expect(st.befehl).toBeNull();
    expect(typeof st.stand).toBe("number");
    expect(st.clients.map((c) => c.name)).toContain("e2e");
    expect(st.schlange).toEqual({ wartend: 0, laeuft: null });

    const sidecar = join(a.ordner, "fern.json");
    const pid = await a.app.evaluate(() => process.pid);
    expect(JSON.parse(readFileSync(sidecar, "utf8"))).toMatchObject({ app: "formwerk", protokoll: FERN_PROTOKOLL, pid, socket: a.socket, unsichtbar: false, kennung: a.kennung, nutzerdaten: a.ordner, methoden: h.methoden, faehigkeiten: [...FAEHIGKEITEN] });
    expect(statSync(sidecar).mode & 0o777).toBe(0o600);
    expect(statSync(a.socket).mode & 0o777).toBe(0o600);
    expect(await fernHaken(a)).toEqual({ an: true, aufrufLaeuft: false, dialogGesperrt: false });
  });

  test("fenster.setzen: Größe und vorne – nur das sichtbare Fenster; Params streng", async () => {
    const vorher = (await d.rufen("status")).fenster!;
    const f = await d.rufen("fenster.setzen", { breite: 1100, hoehe: 700 });
    expect([f.breite, f.hoehe]).toEqual([1100, 700]);
    expect((await d.rufen("status")).fenster).toMatchObject({ breite: 1100, hoehe: 700 });
    expect((await d.fehler("fenster.setzen", {})).data.code).toBe("params");
    expect((await d.fehler("fenster.setzen", { breite: 10 })).data.code).toBe("params");
    expect((await d.fehler("fenster.setzen", { quatsch: true })).data.code).toBe("params");
    expect((await d.rufen("fenster.setzen", { vorne: true, breite: vorher.breite, hoehe: vorher.hoehe })).breite).toBe(vorher.breite);
  });

  test("szene.lesen: leere Szene, Welt statt Bett (Protokoll 2, druckerfrei); Params streng, _meta gehört dem Transport", async () => {
    const sz = await d.rufen("szene.lesen", { _meta: { zeitlimitMs: 5000 } });
    expect(sz.objekte).toEqual([]);
    expect(sz.befehl).toBeNull();
    expect(sz.anforderung).toBeNull();
    expect(sz.welt).toEqual({ raster: 10, rasterGrob: 50 });
    expect("bett" in sz || "drucker" in sz.projekt).toBe(false);
    const kurz = (await d.rufen("szene.lesen", { detail: "kurz" })) as unknown as { objekte: unknown[]; anzahl: number; welt: object };
    expect([kurz.objekte, kurz.anzahl]).toEqual([[], 0]);

    const f = await d.fehler("szene.lesen", { quatsch: 1 });
    expect(f.code).toBe(FEHLER.params);
    expect(f.data.code).toBe("params");
    expect(JSON.stringify(f.data.probleme)).toContain("quatsch");
    const n = await d.fehler("objekt.info", { id: "o-gibt-es-nicht" });
    expect(n.data).toMatchObject({ code: "nicht_gefunden", was: "objekt", id: "o-gibt-es-nicht" });
    expect((await d.fehler("_intern.status")).data.code).toBe("methode_unbekannt");
  });

  test("Körper per Tastatur → szene.lesen, objekt.info, teile.suchen, Auswahl und Stand", async () => {
    test.setTimeout(90_000);
    const vorher = (await d.rufen("szene.lesen")).stand;
    await quaderBauen(a.seite);
    const sz = await d.rufen("szene.lesen", { arten: ["koerper"] });
    expect(sz.stand).toBeGreaterThan(vorher);
    expect(sz.objekte).toHaveLength(1);
    koerper = sz.objekte[0].id;
    expect(sz.objekte[0]).toMatchObject({ art: "koerper", sichtbar: true, druckbar: true });

    const info = await d.rufen("objekt.info", { id: koerper, flaechen: true, kanten: true });
    const g = info.geometrie!;
    expect(info.koordinaten).toBe("welt");
    expect(g.volumen).toBeCloseTo(8000, 1);
    expect(g.gueltig).toBe(true);
    expect([0, 1, 2].map((i) => g.max[i] - g.min[i]).sort((x, y) => x - y)).toEqual([10, 20, 40]);
    expect(g.min[2]).toBe(0);
    expect(g.flaechen).toHaveLength(6);
    expect(g.kanten).toHaveLength(12);

    const oben = await d.rufen("teile.suchen", { objekt: koerper, art: "flaeche", filter: { extrem: "oben" } });
    expect(oben.treffer).toHaveLength(1);
    expect(oben.treffer[0]).toMatchObject({ typ: "eben", normale: [0, 0, 1] });
    expect(oben.treffer[0].mitte[2]).toBeCloseTo(10, 6);
    expect("auswahl" in oben).toBe(false);

    // v2: teile.suchen wählt nicht aus – ausgewählt wird mit derselben Abfrage über auswahl.setzen
    const stand = (await d.rufen("szene.lesen")).stand;
    const kanten = await d.rufen("teile.suchen", { objekt: koerper, art: "kante", filter: { z: 10 } });
    expect(kanten.tags).toHaveLength(4);
    expect(kanten.stand).toBe(stand);
    expect((await d.fehler("teile.suchen", { objekt: koerper, art: "kante", auswaehlen: true })).data.code).toBe("params");
    const gewaehlt = await d.rufen("auswahl.setzen", { teile: [{ objekt: koerper, art: "kante", filter: { z: 10 }, anzahl: 4 }], erwarteterStand: stand });
    expect(gewaehlt.auswahl.teile).toHaveLength(4);
    expect(gewaehlt.stand).toBe(stand + 1);
    const fwAuswahl = (await fw(a.seite, (f) => f.szene())) as { auswahl: { teile: unknown[] } };
    expect(fwAuswahl.auswahl.teile).toHaveLength(4); // die Oberfläche zeigt dieselbe Auswahl

    const veraltet = await d.fehler("auswahl.setzen", { objekte: [koerper], erwarteterStand: stand });
    expect(veraltet.data).toMatchObject({ code: "stand_veraltet", stand: stand + 1 });
    const w = await d.rufen("auswahl.setzen", { objekte: [koerper] });
    expect(w.auswahl).toEqual({ objekte: [koerper], teile: [] });
    expect((await d.fehler("auswahl.setzen", { teile: [{ objekt: koerper, art: "kante", tag: 999_999 }] })).data).toMatchObject({ code: "nicht_gefunden", was: "tag" });
  });

  test("Verlauf rückgängig/wiederholen; ein laufender Nutzerbefehl hat Vorrang (belegt)", async () => {
    const v = await d.rufen("verlauf.lesen");
    expect(v.kannZurueck).toBe(true);
    const z = await d.rufen("verlauf.rueckgaengig");
    expect(z.ausgefuehrt).toBe(1);
    expect(z.kannVor).toBe(true);
    const vor = await d.rufen("verlauf.wiederholen", { schritte: 50 });
    expect(vor.ausgefuehrt).toBeGreaterThanOrEqual(1);
    expect(vor.kannVor).toBe(false);
    expect((await d.rufen("szene.lesen")).auswahl.objekte).toEqual([koerper]);

    // Der Nutzer beginnt ein Rechteck: Fern darf Verlauf und Auswahl nicht anfassen, sieht aber die offene Frage
    await a.seite.locator(".ansicht2-canvas").hover();
    await a.seite.keyboard.press("Space");
    await a.seite.keyboard.type("rechteck");
    await a.seite.keyboard.press("Enter");
    await expect.poll(async () => (await d.rufen("szene.lesen")).befehl?.id).toBe("kurven.rechteck");
    const sz = await d.rufen("szene.lesen");
    expect(sz.befehl).toMatchObject({ id: "kurven.rechteck", quelle: "nutzer" });
    expect(sz.anforderung).toMatchObject({ befehl: "kurven.rechteck", quelle: "nutzer", punkt: true });
    expect(sz.anforderung!.beispiel).toContain("@x,y,z");
    const belegt = await d.fehler("verlauf.rueckgaengig");
    expect(belegt.code).toBe(FEHLER.belegt);
    expect(belegt.data).toMatchObject({ code: "belegt", befehl: { id: "kurven.rechteck", quelle: "nutzer" } });
    expect((await d.fehler("auswahl.setzen", { modus: "leeren" })).data.code).toBe("belegt");
    expect((await d.rufen("status")).befehl).toMatchObject({ id: "kurven.rechteck" });
    await a.seite.keyboard.press("Escape");
    await expect.poll(async () => (await d.rufen("szene.lesen")).befehl).toBeNull();
  });

  test("Verschoben (G X „15 ⏎“): objekt.info welt/lokal und teile.suchen rechnen mit der Platzierung", async () => {
    test.setTimeout(90_000);
    const welt0 = (await d.rufen("objekt.info", { id: koerper, flaechen: true })).geometrie!;
    const lokal0 = (await d.rufen("objekt.info", { id: koerper, koordinaten: "lokal", flaechen: true })).geometrie!;
    const x0 = (await d.rufen("szene.lesen", { ids: [koerper] })).objekte[0].platzierung[12];
    await d.rufen("auswahl.setzen", { objekte: [koerper] });
    // Der Nutzer verschiebt per Tastatur, Fern liest danach
    await a.seite.locator(".ansicht2-canvas").hover();
    await a.seite.keyboard.press("g");
    await a.seite.keyboard.press("x");
    await expect.poll(async () => ((await fw(a.seite, (f) => f.szene())) as { hinweis: string | null }).hinweis ?? "").toContain("entlang X");
    await a.seite.keyboard.type("15");
    await a.seite.keyboard.press("Enter");
    await fw(a.seite, (f) => f.untaetig());
    await expect.poll(async () => (await d.rufen("szene.lesen", { ids: [koerper] })).objekte[0].platzierung[12]).toBeCloseTo(x0 + 15, 6);

    const welt = await d.rufen("objekt.info", { id: koerper, flaechen: true });
    const lokal = await d.rufen("objekt.info", { id: koerper, koordinaten: "lokal", flaechen: true });
    expect([welt.koordinaten, lokal.koordinaten]).toEqual(["welt", "lokal"]);
    const w = welt.geometrie!;
    const l = lokal.geometrie!;
    nahe(w.min, plusX(welt0.min, 15), "welt.min");
    nahe(w.max, plusX(welt0.max, 15), "welt.max");
    nahe(l.min, lokal0.min, "lokal.min unverändert");
    nahe(l.max, lokal0.max, "lokal.max unverändert");
    expect(w.volumen).toBeCloseTo(8000, 1);
    // Dieselbe Fläche (Tag) liegt in Welt um 15 weiter in X als lokal, die Normale bleibt
    for (const f of w.flaechen!) {
      const fl = l.flaechen!.find((x) => x.tag === f.tag)!;
      nahe(f.mitte, plusX(fl.mitte, 15), `Fläche ${f.tag} mitte`);
      nahe(f.ebene!.normale, fl.ebene!.normale, `Fläche ${f.tag} normale`);
    }

    // „rechts“ gilt in Weltkoordinaten: die Fläche bei max x, Normale +X
    const rechts = await d.rufen("teile.suchen", { objekt: koerper, art: "flaeche", filter: { extrem: "rechts" } });
    expect(rechts.treffer).toHaveLength(1);
    expect(rechts.treffer[0]).toMatchObject({ typ: "eben", normale: [1, 0, 0] });
    expect(rechts.treffer[0].mitte[0]).toBeCloseTo(w.max[0], 6);
    // Filter in Welt: Kanten der rechten Fläche über ihren Hüllquader, Kanten parallel zu X über die Richtung
    const randRechts = await d.rufen("teile.suchen", { objekt: koerper, art: "kante", filter: { in: { min: [w.max[0], w.min[1], w.min[2]], max: w.max } } });
    expect(randRechts.treffer).toHaveLength(4);
    expect(randRechts.treffer.every((k) => Math.abs(k.a![0] - w.max[0]) < 1e-6 && Math.abs(k.b![0] - w.max[0]) < 1e-6)).toBe(true);
    const inX = await d.rufen("teile.suchen", { objekt: koerper, art: "kante", filter: { richtung: [1, 0, 0] } });
    expect(inX.treffer).toHaveLength(4);
  });

  test("befehle.liste: Suche de/en, Dialog-Befehle verweisen auf die Fern-Methode", async () => {
    const l = await d.rufen("befehle.liste", { suche: "fillet" });
    expect(l.befehle.map((b) => b.id)).toContain("bearbeiten.rundung");
    const alle = await d.rufen("befehle.liste", { skript: false });
    expect(alle.befehle.length).toBeGreaterThan(10);
    expect(alle.befehle.find((b) => b.id === "datei.speichern")).toMatchObject({ fern: false, stattdessen: "projekt.speichern" });
    expect(alle.befehle.find((b) => b.id === "datei.exportieren")).toMatchObject({ fern: false, stattdessen: "export.datei" });
    const nurFern = await d.rufen("befehle.liste", { nurFern: true });
    expect(nurFern.befehle.every((b) => b.fern && b.art !== "fehlt")).toBe(true);
  });

  test("ansicht.kamera setzt/liest; ansicht.bild rendert selbst (Größe, Raster, Datei) und lässt die Kamera stehen", async () => {
    test.setTimeout(90_000);
    const k1 = await d.rufen("ansicht.kamera", { ansicht: "oben" });
    expect(k1.ansicht).toBe("oben");
    expect(await d.rufen("ansicht.kamera")).toMatchObject({ ansicht: "oben", position: k1.position, ziel: k1.ziel });
    const k2 = await d.rufen("ansicht.kamera", { position: [100, -100, 80], ziel: [0, 0, 5] });
    expect(k2.position).toEqual([100, -100, 80]);
    expect(k2.ziel).toEqual([0, 0, 5]);
    expect(k2.ansicht).toBeUndefined();

    const b = await d.rufen("ansicht.bild", { breite: 320, hoehe: 240, ansicht: "iso", einpassen: [koerper] });
    expect(b).toMatchObject({ mime: "image/png", breite: 320, hoehe: 240 });
    expect(b.kamera?.ansicht).toBe("iso");
    expect(b.bytes).toBe(pngPruefen(b.png!, 320, 240).length);
    const sicht = await pngAnsehen(a.seite, b.png!);
    expect(sicht).toMatchObject({ breite: 320, hoehe: 240 });
    // Auch eine ebene Deckfläche mit wenigen Schattierungen ist ein gültiges Bild.
    expect(sicht.farben).toBeGreaterThan(2);
    expect(sicht.hellAnteil).toBeGreaterThan(0.05); // der eingepasste Körper ist zu sehen
    expect((await d.rufen("ansicht.kamera")).position).toEqual([100, -100, 80]); // sichtbare Kamera unverändert

    const r = await d.rufen("ansicht.bild", { breite: 400, hoehe: 300, ansicht: "raster", einpassen: [koerper] });
    pngPruefen(r.png!, 400, 300);
    expect((await pngAnsehen(a.seite, r.png!)).hellAnteil).toBeGreaterThan(0.02);

    // Datei relativ zum cwd aus hallo; ohne daten kein Base64, zweites Mal nur mit ueberschreiben
    const ziel = join(a.ordner, "bild.png");
    const f = await d.rufen("ansicht.bild", { breite: 64, hoehe: 48, pfad: "bild.png" });
    expect(f.pfad).toBe(ziel);
    expect(f.png).toBeUndefined();
    expect(readFileSync(ziel).length).toBe(f.bytes);
    expect((await d.fehler("ansicht.bild", { breite: 64, hoehe: 48, pfad: "bild.png" })).data).toMatchObject({ code: "datei_existiert", pfad: ziel });
    const g = await d.rufen("ansicht.bild", { breite: 64, hoehe: 48, pfad: "bild.png", ueberschreiben: true, daten: true });
    pngPruefen(g.png!, 64, 48);
    expect((await d.fehler("ansicht.bild", { pfad: "bild.jpg" })).data.code).toBe("pfad_unzulaessig");
    expect((await d.fehler("ansicht.bild", { quelle: "fenster", ansicht: "iso" })).data.code).toBe("params");

    // Zeitlimit und $/abbrechen erreichen die Oberfläche: sie bricht ab, bevor sie zeichnet (wartet erst auf Ruhe)
    const zu = await d.fehler("ansicht.bild", { breite: 64, hoehe: 48, _meta: { zeitlimitMs: 1 } });
    expect(zu.code).toBe(FEHLER.zeitlimit);
    expect(zu.data).toMatchObject({ code: "zeitlimit", ms: 1, ausgang: "abgebrochen" });
    const lauf = d.anfrage("ansicht.bild", { breite: 64, hoehe: 48 });
    d.abbrechen(lauf.id);
    expect((await lauf.antwort).error?.data).toMatchObject({ code: "abgebrochen", durch: "client", ausgang: "abgebrochen" });
    pngPruefen((await d.rufen("ansicht.bild", { breite: 32, hoehe: 32 })).png!, 32, 32); // Sperre und Schlange wieder frei

    // Ganzes Fenster (capturePage): headless liefert ein Bild oder sagt klar, dass keins kommt
    const fenster = await d.roh("ansicht.bild", { quelle: "fenster", breite: 300 });
    if (fenster.error) expect(fenster.error.data.code).toBe("nicht_bereit");
    else {
      const e = fenster.result as Ergebnis<"ansicht.bild">;
      expect(e.kamera).toBeNull();
      pngPruefen(e.png!, e.breite, e.hoehe);
    }
  });

  test("Oberfläche hängt 6,5 s: status antwortet nach ~3 s mit Teildaten; ein Fernaufruf sperrt die Dialoge des Nutzers nicht", async () => {
    test.setTimeout(60_000);
    const { fertig: fest } = await blockieren(a.seite, 6500);
    // Ein Schlangen-Aufruf steckt in der Oberfläche fest – im sichtbaren Fenster bleiben Strg+O/„Speichern unter“ frei
    const kamera = d.roh("ansicht.kamera");
    await expect.poll(async () => (await fernHaken(a)).aufrufLaeuft, { timeout: 3000, intervals: [50] }).toBe(true);
    expect((await fernHaken(a)).dialogGesperrt).toBe(false);
    // status: lieber unvollständig als hängend (STATUS_MS 3 s, eigenes Zeitlimit 5 s)
    const t0 = Date.now();
    const st = await d.rufen("status");
    const ms = Date.now() - t0;
    expect(ms).toBeGreaterThanOrEqual(2900);
    expect(ms).toBeLessThan(4800); // vor dem eigenen Zeitlimit (früher: zeitlimit nach 5 s)
    expect(st).toMatchObject({ oberflaeche: 2, projekt: null, kern: null, befehl: null, stand: null });
    expect(st.fenster).not.toBeNull();
    expect(st.schlange.laeuft).toBe("ansicht.kamera");
    await fest;
    expect((await kamera).error).toBeUndefined(); // danach arbeitet die Oberfläche ihn ab
    expect(await d.rufen("status")).toMatchObject({ bereit: true, projekt: { name: "Neues Projekt" } });
    expect((await fernHaken(a)).aufrufLaeuft).toBe(false);
  });

  test("meldungen.lesen; druck.check und einmessen.* gibt es nicht mehr (Protokoll 2, druckerfrei)", async () => {
    test.setTimeout(90_000);
    for (const weg of ["druck.check", "einmessen.lesen", "einmessen.setzen"]) expect((await d.fehler(weg)).data.code).toBe("methode_unbekannt");
    const m = await d.rufen("meldungen.lesen");
    expect(m.letzte).toBeGreaterThan(0); // mindestens „Verbunden: e2e“
    expect(m.meldungen.some((x) => x.quelle === "fern" && x.text.includes("e2e"))).toBe(true);
    expect((await d.rufen("meldungen.lesen", { seit: m.letzte })).meldungen).toEqual([]);
  });

  test("export.datei: STL/STEP/3MF, relative Pfade, Endung und Format geprüft", async () => {
    test.setTimeout(90_000);
    const stl = await d.rufen("export.datei", { pfad: "teil.stl" });
    expect(stl).toMatchObject({ pfad: join(a.ordner, "teil.stl"), format: "stl", koerper: [koerper] });
    const s = readFileSync(stl.pfad);
    expect(s.length).toBe(stl.bytes);
    expect(s.length).toBe(84 + 50 * s.readUInt32LE(80)); // binäres STL
    const step = await d.rufen("export.datei", { pfad: join(a.ordner, "teil.step"), ids: [koerper] });
    expect(readFileSync(step.pfad, "latin1").startsWith("ISO-10303-21")).toBe(true);
    const drei = await d.rufen("export.datei", { pfad: "teil.3mf" });
    expect(readFileSync(drei.pfad).subarray(0, 2).toString("latin1")).toBe("PK");
    expect((await d.fehler("export.datei", { pfad: "teil.stl" })).data.code).toBe("datei_existiert");
    expect((await d.fehler("export.datei", { pfad: "teil.xyz" })).data.code).toBe("pfad_unzulaessig");
    expect((await d.fehler("export.datei", { pfad: "neu.3mf", format: "stl" })).data.code).toBe("params");
    expect((await d.fehler("export.datei", { pfad: "/gibt/es/nicht/teil.stl" })).data.code).toBe("pfad_unzulaessig");
    expect(existsSync(join(a.ordner, "neu.3mf"))).toBe(false);
  });

  test("projekt.speichern/neu/oeffnen: Pfad, eigener Pfad, Ungespeichertes nur mit verwerfen", async () => {
    test.setTimeout(90_000);
    const pfad = join(a.ordner, "projekt.3mf");
    const sp = await d.rufen("projekt.speichern", { pfad });
    expect(sp.pfad).toBe(pfad);
    expect(sp.bytes).toBe(readFileSync(pfad).length);
    const objekte = sp.objekte;
    expect(objekte).toBeGreaterThanOrEqual(1);
    expect((await d.rufen("szene.lesen")).projekt).toMatchObject({ name: "projekt", pfad, ungespeichert: false });
    // Eigener Projektpfad: ohne ueberschreiben erlaubt, ohne pfad ebenso – und wie beim Speichern aus der Oberfläche
    // wandert die bisherige Datei vorher nach „projekt (Sicherung 1).3mf“ (Fern umging die Sicherungen)
    const vorher = readFileSync(pfad);
    await d.rufen("projekt.speichern", { pfad });
    expect(readFileSync(join(a.ordner, "projekt (Sicherung 1).3mf")).equals(vorher)).toBe(true);
    expect((await d.rufen("projekt.speichern")).pfad).toBe(pfad);
    writeFileSync(join(a.ordner, "fremd.3mf"), "fremd");
    expect((await d.fehler("projekt.speichern", { pfad: join(a.ordner, "fremd.3mf") })).data.code).toBe("datei_existiert");
    expect(readFileSync(join(a.ordner, "fremd.3mf"), "utf8")).toBe("fremd");

    // Format 3 ohne Drucker (seit 0.8.6); dieselbe Datei als 0.8-Projekt (Format 2 mit Drucker) öffnet über die Migration
    const pfadB = join(a.ordner, "projekt-b.3mf");
    const teile = unzipSync(readFileSync(pfad));
    const meta = JSON.parse(strFromU8(teile["Metadata/formwerk.json"])) as { drucker?: string; manifest: { version: number } };
    expect([meta.manifest.version, meta.drucker]).toEqual([3, undefined]);
    writeFileSync(pfadB, zipSync({ ...teile, "Metadata/formwerk.json": strToU8(JSON.stringify({ ...meta, manifest: { ...meta.manifest, version: 2 }, drucker: "generisch-0.4" })) }));

    // Änderung (Hochziehen zurücknehmen) → ungespeichert → neu/öffnen nur mit verwerfen
    for (let i = 0; i < 10 && !(await d.rufen("szene.lesen")).projekt.ungespeichert; i++) await d.rufen("verlauf.rueckgaengig");
    expect((await d.rufen("szene.lesen")).projekt.ungespeichert).toBe(true);
    expect((await d.fehler("projekt.neu")).data.code).toBe("ungespeichert");
    expect((await d.fehler("projekt.oeffnen", { pfad })).data.code).toBe("ungespeichert");
    expect((await d.fehler("projekt.oeffnen", { pfad: pfadB })).data.code).toBe("ungespeichert");
    const stand = (await d.rufen("szene.lesen")).stand;
    const auf = await d.rufen("projekt.oeffnen", { pfad, verwerfen: true });
    expect(auf.objekte).toBe(objekte);
    expect(auf.projekt).toEqual({ name: "projekt", pfad, ungespeichert: false }); // ohne Drucker
    expect(auf.stand).toBeGreaterThan(stand); // Projektwechsel setzt den Stand nicht zurück
    const k = (await d.rufen("szene.lesen", { arten: ["koerper"] })).objekte;
    expect(k).toHaveLength(1);
    expect((await d.rufen("objekt.info", { id: k[0].id })).geometrie?.volumen).toBeCloseTo(8000, 1);

    // Das 0.8-Projekt öffnet, ohne einen Drucker zu übernehmen; es gibt keine Bettmaße mehr (Protokoll 2: welt)
    const b = await d.rufen("projekt.oeffnen", { pfad: pfadB });
    expect(b.projekt).toMatchObject({ pfad: pfadB, ungespeichert: false });
    expect(b.objekte).toBe(objekte);
    expect((await d.rufen("szene.lesen")).welt).toEqual({ raster: 10, rasterGrob: 50 });
    expect(((await d.rufen("status")).projekt as { drucker?: unknown } | undefined)?.drucker).toBeUndefined();
    expect((await d.rufen("projekt.oeffnen", { pfad })).objekte).toBe(objekte);
    expect((await d.fehler("projekt.oeffnen", { pfad: join(a.ordner, "fehlt.3mf") })).data.code).toBe("nicht_gefunden");
    expect((await d.fehler("projekt.oeffnen", { pfad: join(a.ordner, "fremd.3mf") })).data.code).toBe("befehl_fehler");

    const neu = await d.rufen("projekt.neu");
    expect(neu.projekt).toMatchObject({ name: "Neues Projekt", pfad: null, ungespeichert: false });
    expect((await d.rufen("szene.lesen")).objekte).toEqual([]);
  });

  test("Verhinderte Navigation (fremder Link) lässt Seite und Fernsteuerung stehen", async () => {
    const url = a.seite.url();
    const stand = (await d.rufen("szene.lesen")).stand;
    await a.app.evaluate(({ app, BrowserWindow }) => {
      const navigation = { ziel: "", verhindert: false };
      (app as unknown as { formwerkNavigation: typeof navigation }).formwerkNavigation = navigation;
      BrowserWindow.getAllWindows()[0].webContents.once("will-navigate", (e) => {
        navigation.ziel = e.url;
        navigation.verhindert = e.defaultPrevented;
      });
    });
    // will-navigate (main.cjs) verhindert das Ziel; die Navigation hat aber schon begonnen
    await a.seite.evaluate(() => {
      location.href = "https://example.invalid/";
    });
    await expect.poll(() => a.app.evaluate(({ app }) => (app as unknown as { formwerkNavigation: { ziel: string; verhindert: boolean } }).formwerkNavigation))
      .toEqual({ ziel: "https://example.invalid/", verhindert: true });
    expect(a.seite.url()).toBe(url);
    expect(await d.rufen("hallo")).toMatchObject({ oberflaeche: 2, bereit: true });
    expect((await d.rufen("szene.lesen")).stand).toBe(stand); // dieselbe Seite, nicht neu geladen
    expect((await d.rufen("ansicht.bild", { breite: 32, hoehe: 32 })).breite).toBe(32);
  });

  test("Neuladen der Seite: neuer Port, weiter steuerbar; Stand und Meldungsnummern zählen weiter", async () => {
    test.setTimeout(90_000);
    const vorher = (await d.rufen("meldungen.lesen")).letzte; // der Meldungspuffer gehört der Seite
    const standVorher = (await d.rufen("szene.lesen")).stand;
    // Ein Aufruf, der beim Neuladen läuft, endet sofort mit oberflaeche_neu_geladen (oder war schon fertig)
    const lauf = d.roh("ansicht.bild", { breite: 2048, hoehe: 2048, ansicht: "raster" });
    await a.seite.reload();
    const r = await lauf;
    if (r.error) expect(r.error.data.code).toBe("oberflaeche_neu_geladen");
    await a.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
    await expect.poll(async () => (await d.rufen("hallo")).bereit, { timeout: 45_000 }).toBe(true);
    const sz = await d.rufen("szene.lesen");
    expect(sz.objekte).toEqual([]);
    expect((await d.rufen("status")).projekt).toMatchObject({ name: "Neues Projekt" });
    // Die neue Seite zählt ab ihrer Ladezeit: ein alter erwarteterStand passt nie zufällig wieder, und seit von
    // vorher verschluckt keine neuen Meldungen
    expect(sz.stand).toBeGreaterThan(standVorher);
    expect((await d.fehler("auswahl.setzen", { modus: "leeren", erwarteterStand: standVorher })).data).toMatchObject({ code: "stand_veraltet", stand: sz.stand });
    const nachher = await d.rufen("meldungen.lesen", { seit: vorher });
    expect(nachher.letzte).toBeGreaterThan(vorher);
    expect(nachher.meldungen.every((m) => m.nr > vorher)).toBe(true);
    expect(nachher.meldungen.some((m) => m.text === "Verbunden: e2e")).toBe(true); // sie kennt die Clients gleich
  });
});

// ── Fern-Befehle (eigene Instanz: unabhängig von der Szene oben) ────────────────────────────────────────
test.describe("Fern-Befehle über den Socket", () => {
  test.describe.configure({ mode: "serial" });
  let a: Instanz;
  let d: Draht;
  let quader = "";
  const objekte = async () => (await d.rufen("szene.lesen")).objekte.map((o) => o.id);
  const laeuft = async () => (await d.rufen("szene.lesen")).befehl;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    a = await starten();
    d = await andocken(a, "claude-e2e");
  });
  test.afterAll(async () => {
    d?.schliessen();
    await a?.app.close();
  });

  test("befehl.ausfuehren baut einen Quader im sichtbaren Fenster; fehlende Antworten ändern nichts; Dialog-Befehle verboten", async () => {
    test.setTimeout(90_000);
    const stand = (await d.rufen("szene.lesen")).stand;
    const r = await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "60 40", "5"] });
    expect(r).toMatchObject({ status: "fertig", befehl: "koerper.quader", lauf: { status: "fertig", schritte: ["Quader"] }, verbraucht: 3, warnungen: [], geaendert: [], entfernt: [] });
    expect(r.neu).toHaveLength(1);
    quader = r.neu[0];
    expect(r.objekte[0]).toMatchObject({ id: quader, art: "koerper" });
    expect(r.stand).toBeGreaterThan(stand);
    expect((await d.rufen("objekt.info", { id: quader })).geometrie?.volumen).toBeCloseTo(12_000, 1);
    // Die Oberfläche hat ihn: Szene, Rückgängig nennt den Schritt, nichts läuft mehr
    expect(((await fw(a.seite, (f) => f.szene())) as { objekte: { id: string }[] }).objekte.map((o) => o.id)).toContain(quader);
    await expect(a.seite.getByTestId("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Quader");
    await expect(a.seite.getByTestId("ferngesteuert")).toHaveCount(0);
    // Skript-Hilfe kommt mit befehle.liste
    const l = await d.rufen("befehle.liste", { ids: ["koerper.quader"] });
    expect(l.befehle[0].skript?.beispiele[0].antworten).toEqual(["@0,0,0", "60 40", "5"]);

    const f = await d.fehler("befehl.ausfuehren", { id: "koerper.zylinder", antworten: ["@0,0,0"] });
    expect(f.code).toBe(FEHLER.antworten_fehlen);
    expect(f.data).toMatchObject({ code: "antworten_fehlen", verbraucht: 1, anforderung: { befehl: "koerper.zylinder", quelle: "fern", beispiel: expect.arrayContaining(["<Radius>"]) } });
    expect(await objekte()).toEqual([quader]);
    expect(await laeuft()).toBeNull();
    expect((await d.fehler("befehl.ausfuehren", { id: "datei.exportieren" })).data).toMatchObject({ code: "verboten", stattdessen: "export.datei" });
  });

  test("Offener Fernbefehl: „ferngesteuert von claude-e2e“, Tippen und Klicks beantworten nichts, die Kamera bleibt frei, Esc bricht ab", async () => {
    test.setTimeout(90_000);
    const w = await d.rufen("befehl.ausfuehren", { id: "koerper.zylinder", antworten: ["@40,0,0"], offenLassen: true });
    expect(w).toMatchObject({ status: "wartet", verbraucht: 1, anforderung: { befehl: "koerper.zylinder", quelle: "fern" } });
    expect(w.anforderung?.hinweis).toContain("Radius");
    await expect(a.seite.getByTestId("ferngesteuert")).toHaveText(/ferngesteuert von claude-e2e/);
    await expect(a.seite.getByTestId("fern-status")).toContainText("wartet");
    await expect(a.seite.locator(".befehlsleiste .ok")).toBeDisabled();

    // Der Nutzer tippt „7 ⏎“ und klickt in die Ansicht: die Frage des Clients bleibt offen
    const leinwand = a.seite.locator(".ansicht2-canvas");
    await leinwand.hover();
    await a.seite.keyboard.type("7");
    await a.seite.keyboard.press("Enter");
    const p = await a.seite.evaluate(() => window.__fw!.welt2bild([40, 0, 0]));
    expect(p).toBeTruthy();
    await a.seite.mouse.click(p!.x + 30, p!.y);
    const offen = await d.rufen("befehl.anforderung");
    expect(offen.befehl).toMatchObject({ id: "koerper.zylinder", quelle: "fern" });
    expect(offen.anforderung?.hinweis).toContain("Radius");
    expect(offen.fernOffen).toMatchObject({ befehl: "koerper.zylinder", client: "claude-e2e" });
    // Zuschauen geht: das Mausrad zoomt
    const k0 = await d.rufen("ansicht.kamera");
    await leinwand.hover();
    await a.seite.mouse.wheel(0, -600);
    await expect.poll(async () => (await d.rufen("ansicht.kamera")).position.join(), { timeout: 5000 }).not.toBe(k0.position.join());
    expect((await d.rufen("befehl.anforderung")).anforderung?.hinweis).toContain("Radius");

    await a.seite.keyboard.press("Escape");
    await expect.poll(laeuft).toBeNull();
    await expect(a.seite.getByTestId("ferngesteuert")).toHaveCount(0);
    const e = await d.fehler("befehl.antworten", { antworten: ["5", "10"] });
    expect(e.data).toMatchObject({ code: "abgebrochen", durch: "nutzer", verbraucht: 1 });
    expect((await d.fehler("befehl.antworten", { antworten: ["5"] })).data).toMatchObject({ code: "nicht_gefunden", was: "befehl" });
    expect(await objekte()).toEqual([quader]);
    const m = await d.rufen("meldungen.lesen");
    expect(m.meldungen.some((x) => x.quelle === "fern" && x.text.includes("Nutzer (Esc)"))).toBe(true);
  });

  test("Der Befehl des Nutzers hat Vorrang (belegt); ein offener Fernbefehl endet mit seiner Verbindung", async () => {
    test.setTimeout(90_000);
    await a.seite.locator(".ansicht2-canvas").hover();
    await a.seite.keyboard.press("Space");
    await a.seite.keyboard.type("rechteck");
    await a.seite.keyboard.press("Enter");
    await expect.poll(async () => (await laeuft())?.id).toBe("kurven.rechteck");
    const b = await d.fehler("befehl.ausfuehren", { id: "koerper.kugel", antworten: ["@0,0,0", "5"] });
    expect(b.code).toBe(FEHLER.belegt);
    expect(b.data).toMatchObject({ code: "belegt", befehl: { id: "kurven.rechteck", quelle: "nutzer" } });
    await a.seite.keyboard.press("Escape");
    await expect.poll(laeuft).toBeNull();

    // Eine zweite Verbindung lässt einen Befehl offen und geht weg: er endet, die erste ist wieder frei. Die
    // Oberfläche kennt Clients aus der Meldung des Kleber (Takt 1 s) – erst warten, bis sie e2e-zwei sah.
    const seit = (await d.rufen("meldungen.lesen")).letzte;
    const d2 = await andocken(a, "e2e-zwei");
    await expect.poll(async () => (await d.rufen("meldungen.lesen", { seit })).meldungen.some((x) => x.text === "Verbunden: e2e-zwei"), { timeout: 10_000 }).toBe(true);
    expect((await d2.rufen("befehl.ausfuehren", { id: "koerper.kugel", antworten: ["@0,0,0"], offenLassen: true })).status).toBe("wartet");
    await expect(a.seite.getByTestId("ferngesteuert")).toHaveText(/ferngesteuert von e2e-zwei/);
    expect((await d.fehler("befehl.ausfuehren", { id: "koerper.kugel", antworten: ["@0,0,0", "5"] })).data).toMatchObject({ code: "belegt", client: "e2e-zwei" });
    d2.schliessen();
    await expect.poll(laeuft, { timeout: 10_000 }).toBeNull();
    const k = await d.rufen("befehl.ausfuehren", { id: "koerper.kugel", antworten: ["@0,0,0", "5"] });
    expect(k.neu).toHaveLength(1);
    expect((await d.rufen("objekt.info", { id: k.neu[0] })).geometrie?.volumen).toBeCloseTo((4 / 3) * Math.PI * 125, 1);
  });

  test("Bohrung über den Socket: M3 durch die Platte (Volumen, Lochfläche), ansicht.bild, export.datei 3MF; offen gelassen bricht Esc ab", async () => {
    test.setTimeout(90_000);
    const platte = (await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@-80,-60,0", "20 20", "10"] })).neu[0];
    const oben = (await d.rufen("teile.suchen", { objekt: platte, art: "flaeche", filter: { extrem: "oben" } })).tags[0];
    const hilfe = (await d.rufen("befehle.liste", { ids: ["koerper.bohrung"] })).befehle[0];
    expect(hilfe).toMatchObject({ id: "koerper.bohrung", art: "ablauf", fern: true, taste: "l" });
    expect(hilfe.skript!.beispiele.length).toBeGreaterThanOrEqual(3);

    const r = await d.rufen("befehl.ausfuehren", { id: "koerper.bohrung", antworten: ["groesse=M3", "typ=durchgang", "passung=normal", `@-70,-50,10|${platte}|${oben}`, "fertig"] });
    expect(r).toMatchObject({ status: "fertig", befehl: "koerper.bohrung", lauf: { status: "fertig", schritte: ["Bohrung M3 Durchgang"] }, verbraucht: 5, warnungen: [], neu: [], geaendert: [platte], entfernt: [] });
    const ds = lochMasse("M3", "durchgang", { passung: "normal" }, startZugabe()).schaft.d; // 3,4 + 0,2 (Startwert)
    const g = (await d.rufen("objekt.info", { id: platte, flaechen: true })).geometrie!;
    expect(g.gueltig).toBe(true);
    expect(Math.abs(g.volumen - (4000 - (Math.PI * ds * ds * 10) / 4))).toBeLessThan(0.05);
    const loch = g.flaechen!.filter((f) => f.typ === "zylinder");
    expect(loch).toHaveLength(1);
    expect(loch[0].achse!.radius).toBeCloseTo(ds / 2, 6);
    nahe(loch[0].achse!.punkt.slice(0, 2), [-70, -50], "Lochachse");
    await expect(a.seite.getByTestId("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Bohrung M3 Durchgang");

    // Bild der Platte von oben: gültiges PNG, die Platte ist zu sehen
    const b = await d.rufen("ansicht.bild", { breite: 320, hoehe: 240, ansicht: "oben", einpassen: [platte] });
    expect(b).toMatchObject({ mime: "image/png", breite: 320, hoehe: 240 });
    expect(b.bytes).toBe(pngPruefen(b.png!, 320, 240).length);
    const sicht = await pngAnsehen(a.seite, b.png!);
    // Auch eine ebene Deckfläche mit wenigen Schattierungen ist ein gültiges Bild.
    expect(sicht.farben).toBeGreaterThan(2);
    expect(sicht.hellAnteil).toBeGreaterThan(0.05);

    // 3MF in Welt-mm: Punkte auf der Lochwand (Radius r_s um die Achse), keiner im Loch
    const x = await d.rufen("export.datei", { pfad: "bohrung.3mf", ids: [platte] });
    expect(x).toMatchObject({ pfad: join(a.ordner, "bohrung.3mf"), format: "3mf", koerper: [platte] });
    const datei = readFileSync(x.pfad);
    expect(datei.length).toBe(x.bytes);
    const modell = strFromU8(unzipSync(datei)["3D/3dmodel.model"]);
    const punkte = [...modell.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
    const abstand = punkte.map(([px, py]) => Math.hypot(px + 70, py + 50));
    expect(abstand.filter((r0) => Math.abs(r0 - ds / 2) < 1e-3).length).toBeGreaterThanOrEqual(16);
    expect(abstand.filter((r0) => r0 < ds / 2 - 1e-3)).toEqual([]);
    expect((modell.match(/<triangle /g) ?? []).length).toBeGreaterThan(12);

    // Offen gelassen: der Nutzer sieht Größe und Maße, Esc beendet ihn, nichts gebohrt
    const v0 = g.volumen;
    const w = await d.rufen("befehl.ausfuehren", { id: "koerper.bohrung", antworten: ["groesse=M4", `@-75,-55,10|${platte}|${oben}`], offenLassen: true });
    expect(w.status).toBe("wartet");
    expect(w.anforderung!.info.find((z) => z.name === "Löcher")?.wert).toBe("1");
    expect(w.anforderung!.gruppen.find((x0) => x0.id === "groesse")!.optionen.find((o) => o.an)?.wert).toBe("M4");
    await expect(a.seite.getByTestId("ferngesteuert")).toHaveText(/ferngesteuert von claude-e2e/);
    await expect(a.seite.getByTestId("hinweis")).toContainText("Bohrung M4");
    await a.seite.locator(".ansicht2-canvas").hover();
    await a.seite.keyboard.press("Escape");
    await expect.poll(laeuft).toBeNull();
    expect((await d.fehler("befehl.antworten", { antworten: ["fertig"] })).data).toMatchObject({ code: "abgebrochen", durch: "nutzer" });
    expect((await d.rufen("objekt.info", { id: platte })).geometrie!.volumen).toBeCloseTo(v0, 6);
  });

  // Der Kleber meldet die Clients im 1-s-Takt und bei jeder Trennung – kommt und geht eine Verbindung zwischen zwei
  // Takten, endet ihr offener Fernbefehl trotzdem gleich (sonst sperrte er die anderen bis zur Frist, 300 s)
  test("Verbindung kommt und geht zwischen zwei Takten: ihr offener Fernbefehl endet sofort", async () => {
    test.setTimeout(60_000);
    const d3 = await Draht.verbinden(a.socket);
    await d3.rufen("hallo", { client: "e2e-kurz", protokoll: FERN_PROTOKOLL });
    expect((await d3.rufen("befehl.ausfuehren", { id: "kurven.kreis", antworten: ["@0,0,0"], offenLassen: true })).status).toBe("wartet");
    d3.schliessen();
    await expect.poll(laeuft, { timeout: 900, intervals: [50] }).toBeNull();
    expect((await d.rufen("befehl.ausfuehren", { id: "kurven.kreis", antworten: ["@0,0,0", "3"] })).neu).toHaveLength(1);
  });

  test("datei.importieren: STEP per Pfad (Export → Import, Volumen gleich), ein Schritt, Pfad/Endung/kaputt geprüft", async () => {
    test.setTimeout(90_000);
    const a6000 = (await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@200,0,0", "20 30", "10"] })).neu[0];
    const a1000 = (await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@240,0,0", "10 10", "10"] })).neu[0];
    const pfad = join(a.ordner, "zwei.step");
    await d.rufen("export.datei", { pfad, ids: [a6000, a1000] });
    const vorher = await d.rufen("szene.lesen");
    const r = await d.rufen("datei.importieren", { pfad: "zwei.step", erwarteterStand: vorher.stand }); // relativ zu cwd aus hallo
    expect(r.pfad).toBe(pfad);
    expect(r.koerper.map((k) => k.name)).toEqual(["zwei 1", "zwei 2"]);
    expect(r.koerper.map((k) => Math.round(k.volumen)).sort((x, y) => x - y)).toEqual([1000, 6000]);
    expect(r.warnungen).toEqual([]);
    const nachher = await d.rufen("szene.lesen");
    expect(nachher.objekte.length).toBe(vorher.objekte.length + 2);
    expect(nachher.auswahl.objekte).toEqual(r.koerper.map((k) => k.id));
    expect(nachher.verlauf.zurueck).toBe("Import zwei.step");
    for (const k of r.koerper) expect((await d.rufen("objekt.info", { id: k.id })).geometrie!.min[2]).toBeCloseTo(0, 6); // auf dem Bett
    expect((await d.rufen("verlauf.rueckgaengig")).ausgefuehrt).toBe(1);
    expect((await d.rufen("szene.lesen")).objekte.length).toBe(vorher.objekte.length);
    // Fehler: falsche Endung, fehlende Datei, kaputte Datei, veralteter Stand – nichts geändert
    writeFileSync(join(a.ordner, "kaputt.step"), "kein STEP");
    expect((await d.fehler("datei.importieren", { pfad: join(a.ordner, "zwei.xyz") })).data.code).toBe("pfad_unzulaessig");
    expect((await d.fehler("datei.importieren", { pfad: join(a.ordner, "fehlt.step") })).data.code).toBe("nicht_gefunden");
    expect((await d.fehler("datei.importieren", { pfad: join(a.ordner, "kaputt.step") })).data).toMatchObject({ code: "befehl_fehler", text: expect.stringContaining("keine STEP-Datei") });
    expect((await d.fehler("datei.importieren", { pfad, erwarteterStand: 1 })).data.code).toBe("stand_veraltet");
    expect((await d.rufen("szene.lesen")).objekte.length).toBe(vorher.objekte.length);
    expect((await d.rufen("befehle.liste", { ids: ["datei.importieren"] })).befehle[0]).toMatchObject({ fern: false, stattdessen: "datei.importieren" });
  });

  test("Über den Socket: Stapel mit $/fortschritt, Verlauf mit Client, objekt.aendern, Export je Objekt, Projekt einfügen, Verlauf im Projekt", async () => {
    test.setTimeout(120_000);
    await d.rufen("projekt.neu", { verwerfen: true });
    d.benachrichtigungen.length = 0;
    const schritte = [
      { befehl: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"], als: "$a" },
      { befehl: "koerper.quader", antworten: ["@20,0,0", "10 10", "5"], als: "$b" },
      { pruefe: { objekt: "$b", min: [20, 0, 0], max: [30, 10, 5], volumen: 500 } },
    ];
    const { id, antwort } = d.anfrage("stapel.ausfuehren", { name: "Zwei Klötze", schritte, ausgabe: "kurz" });
    const r = (await antwort).result as { ok: boolean; schritte: number; neu: { id: string; volumen: number }[]; aliase: Record<string, string>; pruefungen: unknown[] };
    expect([r.ok, r.schritte, r.neu.length]).toEqual([true, 3, 2]);
    expect(r.pruefungen).toEqual([{ index: 2, ok: true }]);
    // Fortschritt des Aufrufs: monoton bis 1, an genau diese Anfrage (Kleber → Transport → Verbindung)
    const f = d.benachrichtigungen.filter((n) => n.method === "$/fortschritt");
    expect(f.length).toBeGreaterThanOrEqual(3);
    expect(f.every((n) => n.params.id === id)).toBe(true);
    const anteile = f.map((n) => n.params.anteil).filter((x): x is number => typeof x === "number");
    expect(anteile.every((x, i) => i === 0 || x >= anteile[i - 1]!)).toBe(true);
    expect(anteile.at(-1)).toBe(1);
    const l = await d.rufen("verlauf.liste", { max: 1 });
    expect([l.schritte[0]!.name, l.schritte[0]!.quelle, l.schritte[0]!.client, l.schritte[0]!.teile]).toEqual(["Zwei Klötze", "fern", "claude-e2e", 2]);
    await d.rufen("objekt.aendern", { ids: [r.aliase.$a], name: "Links" });
    // Export je Objekt: zwei Dateien neben dem Pfad, ohne Auswahl alles Sichtbare
    await d.rufen("auswahl.setzen", { modus: "leeren" });
    const e = await d.rufen("export.datei", { pfad: "klotz.stl", jeObjekt: true });
    expect(e.dateien?.length).toBe(2);
    expect(e.dateien!.some((x) => x.endsWith("/klotz-Links.stl"))).toBe(true);
    for (const x of e.dateien!) expect(statSync(x).size).toBeGreaterThan(84);
    expect(e.objekte?.map((o) => o.id).sort()).toEqual([r.aliase.$a, r.aliase.$b].sort());
    expect(e.objekte?.some((o) => o.name === "Links")).toBe(true);
    // nur ein Teil: die eine Datei unter pfad, dateien nennt sie trotzdem
    const e1 = await d.rufen("export.datei", { pfad: "eins.stl", ids: [r.aliase.$a], jeObjekt: true });
    expect(e1.dateien).toEqual([e1.pfad]);
    expect(e1.pfad.endsWith("/eins.stl")).toBe(true);
    // Speichern (mit Verlauf), einfügen (ein Schritt, neue Ids), öffnen und Rückgängig aus der Datei
    await d.rufen("projekt.speichern", { pfad: "zwei.3mf" });
    const ein = (await d.rufen("projekt.einfuegen", { pfad: "zwei.3mf", ausgabe: "kurz" })) as unknown as { neu: { id: string }[]; schritt: string };
    expect([ein.neu.length, ein.schritt]).toEqual([2, "Einfügen: zwei"]);
    expect((await d.rufen("szene.lesen", { detail: "kurz" })).objekte.length).toBe(4);
    await d.rufen("projekt.oeffnen", { pfad: "zwei.3mf", verwerfen: true });
    const nachOeffnen = await d.rufen("szene.lesen", { ids: [r.aliase.$a] });
    expect(nachOeffnen.objekte[0]!.name).toBe("Links");
    // Der Verlauf aus der Datei: Stapel und Umbenennen mit Quelle und Client, der Stapel bleibt EIN Schritt (danach
    // womöglich noch der Auswahl-Schritt vom Leeren)
    const lo = await d.rufen("verlauf.liste", {});
    const umb = lo.schritte.find((x) => x.name === "Umbenennen: Links")!;
    const st = lo.schritte.find((x) => x.name === "Zwei Klötze")!;
    expect([umb.quelle, umb.client, st.quelle, st.client]).toEqual(["fern", "claude-e2e", "fern", "claude-e2e"]);
    expect(st.index).toBe(umb.index - 1);
    const zurueck = lo.aktuell - umb.index + 1;
    expect((await d.rufen("verlauf.rueckgaengig", { schritte: zurueck })).ausgefuehrt).toBe(zurueck);
    expect((await d.rufen("szene.lesen", { ids: [r.aliase.$a] })).objekte[0]!.name).not.toBe("Links");
    expect((await d.rufen("szene.lesen", {})).objekte.length).toBe(2);
  });

  // Gehäuse E8 (Liste in e2e/gehaeuse.spec.ts): das Gehäuse über den Socket wie aus einem CLI-Skript – erst die Vorgaben 100 × 60 × 40
  // („fertig“ allein: 66 550,35 mm³ mit den Startwerten), dann „110 70 40“ (77 807,05 mm³); Soll analytisch aus dem Plan (plan.ts beispielErwartet)
  test("erzeuger.gehaeuse über den Socket: Vorgaben 66 550,35 mm³, „110 70 40“ 77 807,05 mm³ – Boden + Deckel, je ein Schritt", async () => {
    test.setTimeout(90_000);
    const volumen = async (ids: string[]) => {
      let summe = 0;
      for (const id of ids) {
        const g = (await d.rufen("objekt.info", { id })).geometrie!;
        expect(g.gueltig).toBe(true);
        expect(g.min[2]).toBeCloseTo(0, 6); // Drucklage: beide Teile auf dem Bett
        summe += g.volumen;
      }
      return summe;
    };
    for (const [antworten, abweichung, zahl] of [
      [["fertig"], {}, 66_550.35],
      [["110 70 40", "fertig"], { breite: 110, tiefe: 70 }, 77_807.05],
    ] as const) {
      const soll = beispielErwartet(abweichung);
      expect(soll.volumen).toBeCloseTo(zahl, 2);
      const r = await d.rufen("befehl.ausfuehren", { id: "erzeuger.gehaeuse", antworten: [...antworten] });
      expect(r).toMatchObject({ status: "fertig", befehl: "erzeuger.gehaeuse", lauf: { status: "fertig" }, verbraucht: antworten.length, warnungen: [], geaendert: [], entfernt: [] });
      expect(r.lauf?.schritte).toHaveLength(1);
      expect(r.neu).toHaveLength(2);
      expect(r.objekte.map((o) => o.name)).toEqual([expect.stringMatching(/^Boden /), expect.stringMatching(/^Deckel /)]);
      expect(Math.abs((await volumen(r.neu)) - soll.volumen) / soll.volumen).toBeLessThan(1e-6);
    }
    expect(await laeuft()).toBeNull();
  });
});

// ── Unsichtbare Instanz ──────────────────────────────────────────────────────────────────────────────────
// Ohne Testmodus, wie der CLI sie startet: Nutzerordner über FORMWERK_UNSICHTBAR (nicht über FORMWERK_TEST)
test("FORMWERK_UNSICHTBAR=1: kein sichtbares Fenster, Bild trotzdem, Dialoge gesperrt, endet nach dem letzten Client", async () => {
  test.setTimeout(120_000);
  const a = await starten({ FORMWERK_UNSICHTBAR: "1" }, { testmodus: false });
  const d = await andocken(a, "e2e-unsichtbar");
  try {
    expect(await d.rufen("hallo")).toMatchObject({ unsichtbar: true, testmodus: false, kennung: a.kennung, oberflaeche: 2 });
    expect((await d.rufen("status")).fenster).toMatchObject({ sichtbar: false });
    expect(await a.app.evaluate(({ app }) => app.getPath("userData"))).toBe(a.ordner);
    expect(existsSync(join(a.ordner, "sitzung"))).toBe(true); // Kern-Journal im eigenen Ordner
    expect(existsSync(join(a.ordner, "run", "formwerk"))).toBe(false); // der Standard-Socket-Ordner bleibt unberührt
    expect((await fernHaken(a)).dialogGesperrt).toBe(true);
    expect(JSON.parse(readFileSync(join(a.ordner, "fern.json"), "utf8"))).toMatchObject({ unsichtbar: true, kennung: a.kennung, nutzerdaten: a.ordner });
    const b = await d.rufen("ansicht.bild", { breite: 200, hoehe: 150 });
    pngPruefen(b.png!, 200, 150);
    expect((await pngAnsehen(a.seite, b.png!)).farben).toBeGreaterThan(3); // Bett und Raster, nicht leer
  } finally {
    d.schliessen();
  }
  // Letzter Client weg → nach der Nachfrist (10 s) beendet sie sich und räumt Socket und Sidecar weg
  const prozess = a.app.process();
  await expect.poll(() => prozess.exitCode !== null || prozess.signalCode !== null, { timeout: 40_000, intervals: [500] }).toBe(true);
  expect(existsSync(a.socket)).toBe(false);
  expect(existsSync(join(a.ordner, "fern.json"))).toBe(false);
});

// Ohne eigenen Socket bände sie den Standard-Socket, und andockende Clients landeten bei ihr statt im sichtbaren Fenster
test("FORMWERK_UNSICHTBAR=1 ohne FORMWERK_FERN_SOCKET: Exit 2, der Standard-Socket bleibt frei", async () => {
  test.setTimeout(60_000);
  const o = mkdtempSync(join(tmpdir(), "formwerk-e2e-fern-"));
  ordner.push(o);
  const lauf = laufzeitOrdner(o);
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_UNSICHTBAR: "1", FORMWERK_NUTZERDATEN: join(o, "daten"), XDG_RUNTIME_DIR: lauf };
  for (const k of ["FORMWERK_TEST", "FORMWERK_FERN_SOCKET", "FORMWERK_FERN", "VITE_DEV_SERVER_URL", "FORMWERK_UI", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  const electronPfad = createRequire(import.meta.url)("electron") as string;
  const kind = spawn(electronPfad, ARGS, { cwd, env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  kind.stderr!.setEncoding("utf8");
  kind.stderr!.on("data", (t: string) => (stderr += t));
  try {
    const ende = await Promise.race([new Promise<number | null>((ok) => kind.once("exit", (c) => ok(c))), schlafen(20_000).then(() => "läuft noch" as const)]);
    expect(ende).toBe(2);
    expect(stderr).toContain("FORMWERK_FERN_SOCKET");
    expect(existsSync(join(lauf, "formwerk"))).toBe(false);
    expect(existsSync(join(o, "daten", "sitzung"))).toBe(false); // weder Kernprozess noch Fenster
  } finally {
    if (kind.exitCode === null && kind.signalCode === null) kind.kill("SIGKILL");
  }
});
