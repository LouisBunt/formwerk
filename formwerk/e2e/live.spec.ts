// Live-Modus mit Zeiger in der echten App: der Zeiger fährt zum Knopf bzw. zur Suche (± 4 px), die Zahlen stehen in
// den Feldern, bevor der Befehl sie bekommt, die Schrittleiste listet den Schritt – in allen vier Anordnungen und beiden
// Farbwelten (Tokens) –, Esc bricht ab, Klick pausiert bis „Weiter“, Stopp/Freigabe, Sofort ohne Zeigerweg, „bis hier
// zurück“ in der Leiste, die Fern-Sperre der Verlaufsleiste bleibt, die Übergabe aus der unsichtbaren Instanz und die
// unsichtbare Instanz selbst (kein Zeiger).
// Spricht rohes NDJSON/JSON-RPC wie e2e/fern.spec.ts. Mit eigenem Build:
//   npx vite build --outDir /tmp/…/dist-live && FORMWERK_DIST=/tmp/…/dist-live npx playwright test -c e2e/playwright.config.ts e2e/live.spec.ts
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FERN_PROTOKOLL } from "../src/fern/protokoll.ts";
import { fw } from "./app.ts";

const cwd = new URL("..", import.meta.url).pathname;
const ARGS = [".", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ozone-platform=headless"];

interface Rpc {
  id: number | null;
  result?: unknown;
  error?: { code: number; message: string; data: { code: string; [k: string]: unknown } };
}
class Draht {
  private s: Socket;
  private rest = "";
  private nr = 0;
  private wartend = new Map<number, (r: Rpc) => void>();
  constructor(s: Socket) {
    this.s = s;
    s.setEncoding("utf8");
    s.on("data", (t: string) => {
      this.rest += t;
      for (let i = this.rest.indexOf("\n"); i >= 0; i = this.rest.indexOf("\n")) {
        const zeile = this.rest.slice(0, i);
        this.rest = this.rest.slice(i + 1);
        if (!zeile.trim()) continue;
        const n = JSON.parse(zeile) as Rpc;
        if (typeof n.id === "number") (this.wartend.get(n.id)?.(n), this.wartend.delete(n.id));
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
  roh(method: string, params: unknown = {}): Promise<Rpc> {
    const id = ++this.nr;
    return new Promise((ok) => {
      this.wartend.set(id, ok);
      this.s.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }
  async rufen(m: string, params: Record<string, unknown> = {}): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await this.roh(m, params);
    if (r.error) throw new Error(`${m}: ${r.error.data?.code} – ${r.error.message}`);
    return r.result as Record<string, any>;
  }
  async fehler(m: string, params: Record<string, unknown> = {}) {
    const r = await this.roh(m, params);
    if (!r.error) throw new Error(`${m}: Fehler erwartet`);
    return r.error;
  }
  schliessen() {
    this.s.end();
  }
}

interface Instanz {
  app: ElectronApplication;
  seite: Page;
  ordner: string;
  socket: string;
}
const ordnerListe: string[] = [];
async function starten(extra: Record<string, string> = {}, { testmodus = true } = {}): Promise<Instanz> {
  const o = mkdtempSync(join(tmpdir(), "formwerk-e2e-live-"));
  ordnerListe.push(o);
  const socket = join(o, "fern.sock");
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_NUTZERDATEN: o, FORMWERK_FERN_SOCKET: socket, FORMWERK_FERN_KENNUNG: `e2e-live-${process.pid}-${Date.now()}` };
  for (const k of ["VITE_DEV_SERVER_URL", "FORMWERK_UI", "FORMWERK_FERN", "FORMWERK_UNSICHTBAR", "FORMWERK_TEST", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  if (testmodus) env.FORMWERK_TEST = "1";
  else {
    const lauf = join(o, "run");
    mkdirSync(lauf, { mode: 0o700 });
    env.XDG_RUNTIME_DIR = lauf;
  }
  // Eigener Plugin-Ordner – auch für die unsichtbare Instanz ohne Testmodus: nie das echte ~/Formwerk/Plugins
  env.FORMWERK_PLUGINS = join(o, "Plugins");
  Object.assign(env, extra);
  const app = await electron.launch({ args: ARGS, cwd, env });
  const seite = await app.firstWindow();
  if (testmodus) await seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  return { app, seite, ordner: o, socket };
}
async function andocken(a: Instanz): Promise<Draht> {
  await expect.poll(() => existsSync(a.socket), { timeout: 20_000 }).toBe(true);
  const d = await Draht.verbinden(a.socket);
  await expect.poll(async () => (await d.rufen("hallo", { client: "formwerk-mcp/claude-code", version: "e2e", protokoll: FERN_PROTOKOLL, cwd: a.ordner })).bereit, { timeout: 45_000 }).toBe(true);
  return d;
}
const schlafen = (ms: number) => new Promise((r) => setTimeout(r, ms));

test.afterAll(() => {
  for (const o of ordnerListe) rmSync(o, { recursive: true, force: true });
});
test.describe.configure({ mode: "serial" });

let a: Instanz;
let d: Draht;
let seite: Page;
const id = (t: string) => seite.getByTestId(t);
const objekte = () => fw(seite, (f) => (f.szene() as { objekte: unknown[] }).objekte.length);
const ruhig = () => fw(seite, (f) => f.untaetig());
const anordnung = async (name: string) => {
  await seite.evaluate((n) => window.__fw!.anordnungSetzen(n), name);
  await seite.locator(`.app2[data-anordnung="${name}"]`).waitFor();
};

interface Probe {
  t: number;
  x: number | null;
  y: number | null;
  sichtbar: boolean;
  getippt: string;
  objekte: number;
  uebergang: string;
  sperre: string | null;
  marker: string | null;
}
// Misst in der Seite alle 25 ms: Zeigerziel, Getipptes, Anzahl Objekte, Übergang des Zeigers und die Sperre der Verlaufsleiste
const messenStart = () =>
  seite.evaluate(() => {
    const w = window as unknown as { __proben: unknown[]; __probenUhr?: number };
    w.__proben = [];
    const t0 = performance.now();
    w.__probenUhr = window.setInterval(() => {
      const z = document.querySelector<SVGGElement>('[data-testid="agent-zeiger"]');
      const e = document.querySelector<SVGSVGElement>('[data-testid="agent-ebene"]');
      const m = document.querySelector('[data-testid="verlauf-marker"]');
      w.__proben.push({
        t: Math.round(performance.now() - t0),
        x: z ? Number(z.dataset.x) : null,
        y: z ? Number(z.dataset.y) : null,
        sichtbar: !!z?.classList.contains("sichtbar"),
        getippt: e?.dataset.getippt ?? "",
        objekte: (window.__fw!.szene() as { objekte: unknown[] }).objekte.length,
        uebergang: z ? getComputedStyle(z).transitionProperty : "",
        sperre: m?.getAttribute("aria-disabled") ?? null,
        marker: m ? "da" : null,
      });
    }, 25);
  });
const messenEnde = () =>
  seite.evaluate(() => {
    const w = window as unknown as { __proben: unknown[]; __probenUhr?: number };
    clearInterval(w.__probenUhr);
    return w.__proben;
  }) as Promise<Probe[]>;

const rechteck = (sel: string) =>
  seite.evaluate((s) => {
    for (const el of document.querySelectorAll(s)) {
      const r = el.getBoundingClientRect();
      // wie die App (live/buehne.ts): ein Knopf unterhalb oder oberhalb des Fensters gilt nicht als sichtbar
      if (r.width > 2 && r.height > 2 && r.right > 0 && r.left < window.innerWidth && r.bottom > 0 && r.top < window.innerHeight) return { x: r.left, y: r.top, b: r.width, h: r.height };
    }
    return null;
  }, sel);
const schneiden = (p: { x: number; y: number; b: number; h: number }, q: { x: number; y: number; b: number; h: number }) => p.x < q.x + q.b && q.x < p.x + p.b && p.y < q.y + q.h && q.y < p.y + p.h;

test("Start: sichtbares Fenster mit Live-Modus; live.lesen aktiv, Standardtempo Normal", async () => {
  a = await starten();
  seite = a.seite;
  d = await andocken(a);
  const l = await d.rufen("live.lesen");
  expect(l).toMatchObject({ aktiv: true, tempo: "normal", zeiger: true, pausiert: false, gestoppt: false, schritte: 0 });
  expect((await d.rufen("status")).live).toMatchObject({ aktiv: true });
  const hallo = await d.rufen("hallo", { client: "formwerk-mcp/claude-code", version: "e2e", protokoll: FERN_PROTOKOLL });
  expect(hallo.methoden).toEqual(expect.arrayContaining(["live.lesen", "live.setzen", "live.auftrag", "live.freigeben", "live.uebergabe"]));
  await d.rufen("live.setzen", { tempo: "lernen" }); // langsam genug zum Messen
  await ruhig();
});

for (const [nr, name] of ["werkstatt", "werkbank", "gefuehrt", "klassisch"].entries()) {
  test(`Anordnung ${name}: Zeiger am Knopf bzw. an der Suche (± 4 px), „60 40“ steht im Feld vor dem Übernehmen, die Leiste sitzt sauber`, async () => {
    await anordnung(name);
    await ruhig();
    // Anker im DOM (data-slot="agent", data-befehl-suche, data-befehl): der Platz der Leiste und mindestens ein
    // sichtbares Suchfeld
    await expect(seite.locator('[data-slot="agent"]')).toHaveCount(1);
    const suche = await rechteck("[data-befehl-suche]");
    expect(suche, `${name}: kein sichtbarer [data-befehl-suche]`).toBeTruthy();
    const knopf = await rechteck('[data-befehl="koerper.quader"]');
    const ziel = knopf ?? suche!;
    const vorher = await objekte();
    await messenStart();
    const r = await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: [`@${nr * 40 - 60},0,0`, "60 40", "5"], notiz: `Platte ${name}` });
    expect(r.status).toBe("fertig");
    const proben = await messenEnde();
    expect(await objekte()).toBe(vorher + 1);
    // Zeiger am Rechteck des Knopfes (bzw. der Suche), ± 4 px
    const dran = proben.filter((p) => p.sichtbar && p.x !== null && p.x >= ziel.x - 4 && p.x <= ziel.x + ziel.b + 4 && p.y! >= ziel.y - 4 && p.y! <= ziel.y + ziel.h + 4);
    expect(dran.length, `${name}: Zeiger nie am ${knopf ? "Knopf" : "Suchfeld"} ${JSON.stringify(ziel)}`).toBeGreaterThan(0);
    // die Zahlen stehen im Feld, bevor der Befehl sie hat (die Szene hat noch das alte Objekt)
    const getippt = proben.filter((p) => p.getippt === "60 40");
    expect(getippt.length, `${name}: „60 40“ nie getippt (${proben.map((p) => p.getippt).filter(Boolean).slice(-3).join("|")})`).toBeGreaterThan(0);
    expect(getippt[0]!.objekte).toBe(vorher);
    // Verlaufsleiste: gesperrt, solange ferngesteuert wird (Werkstatt) – das Live-Modus hebelt sie nicht aus
    if (name === "werkstatt") expect(proben.some((p) => p.sperre === "true")).toBe(true);
    // Leiste: da, im Fenster, über der Ansicht, ohne Verlauf/Kopf/Band zu überdecken
    const leiste = id("agent-leiste");
    await expect(leiste).toBeVisible();
    await expect(leiste).toHaveAttribute("data-zustand", "ruht");
    const lr = (await leiste.boundingBox())!;
    const fenster = await seite.evaluate(() => ({ b: window.innerWidth, h: window.innerHeight, scroll: document.documentElement.scrollWidth }));
    expect(lr.x).toBeGreaterThanOrEqual(0);
    expect(lr.x + lr.width).toBeLessThanOrEqual(fenster.b);
    expect(lr.y + lr.height).toBeLessThanOrEqual(fenster.h);
    expect(fenster.scroll).toBeLessThanOrEqual(fenster.b);
    for (const s of ['[data-testid="verlauf"]', ".kopf2", '[data-testid="kopf"]', ".band", ".statusleiste", "footer.status2", ".werkbank-leiste", ".wb-werkzeugleiste"]) {
      const b = await rechteck(s);
      if (b) expect(schneiden({ x: lr.x, y: lr.y, b: lr.width, h: lr.height }, b), `${name}: Leiste überdeckt ${s}`).toBe(false);
    }
    const oben = await seite.evaluate((p) => document.elementFromPoint(p.x, p.y)?.closest('[data-testid="agent-leiste"]') !== null, { x: lr.x + lr.width / 2, y: lr.y + 4 });
    expect(oben, `${name}: Leiste liegt nicht oben`).toBe(true);
    // die Liste zeigt den Schritt mit Notiz
    await id("agent-liste-schalter").click();
    await expect(id("agent-schritte")).toContainText("Quader");
    await expect(id("agent-schritte").getByTestId("agent-notiz").first()).toContainText(`Platte ${name}`);
    await id("agent-liste-schalter").click();
    await id("agent-schliessen").click();
    await expect(id("agent-leiste")).toHaveCount(0);
  });
}

test("Farbwelten: Zeiger und Leiste folgen den Tokens (Schwarz & Lavendel, Hell); Pfeil bleibt Agentenfarbe", async () => {
  await anordnung("werkstatt");
  await d.rufen("live.auftrag", { titel: "Farbtest" });
  await expect(id("agent-leiste")).toBeVisible();
  const farben = () =>
    seite.evaluate(() => {
      const rgb = (v: string) => {
        const t = document.createElement("span");
        t.style.color = `var(${v})`;
        document.body.appendChild(t);
        const c = getComputedStyle(t).color;
        t.remove();
        return c;
      };
      return {
        welt: document.documentElement.dataset.farbwelt,
        kopf: getComputedStyle(document.querySelector('[data-testid="agent-kopf"] b')!).color,
        tokenText: rgb("--agent-text"),
        pfeil: getComputedStyle(document.querySelector(".agent-pfeil")!).fill,
        tokenAgent: rgb("--agent"),
        rand: getComputedStyle(document.querySelector('[data-testid="agent-leiste"]')!).borderTopColor,
        tokenRand: rgb("--agent-rand"),
      };
    });
  const waehlen = async (welt: string) => {
    await seite.mouse.click(700, 500);
    await seite.keyboard.press("Control+,");
    await expect(id("einstellungen")).toBeVisible();
    await id("einst-bereich-aussehen").click();
    await id(`einst-farbwelt-${welt}`).click();
    await expect.poll(() => seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe(welt);
    await seite.keyboard.press("Escape");
    await expect(id("einstellungen")).toHaveCount(0);
  };
  const dunkel = await farben();
  expect(dunkel.welt).toBe("lavendel");
  expect(dunkel.kopf).toBe(dunkel.tokenText);
  expect(dunkel.pfeil).toBe(dunkel.tokenAgent);
  expect(dunkel.rand).toBe(dunkel.tokenRand);
  expect(dunkel.tokenText).toBe("rgb(196, 181, 253)");
  await waehlen("hell");
  const hell = await farben();
  expect(hell.welt).toBe("hell");
  expect(hell.kopf).toBe(hell.tokenText);
  expect(hell.tokenText).toBe("rgb(91, 33, 182)");
  expect(hell.pfeil).toBe("rgb(139, 92, 246)");
  expect(hell.rand).toBe(hell.tokenRand);
  // auch in Hell sitzt die Leiste sauber im Fenster
  const lr = (await id("agent-leiste").boundingBox())!;
  expect(lr.x).toBeGreaterThanOrEqual(0);
  await waehlen("lavendel");
  await id("agent-schliessen").click();
});

test("Sofort: der Zeiger springt (kein Gleiten), die ganze Antwort kommt schnell; Tempo-Wahl in der Leiste gewinnt gegen Claude", async () => {
  await anordnung("klassisch");
  await d.rufen("live.setzen", { tempo: "sofort" });
  await messenStart();
  const t0 = Date.now();
  const r = await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@-100,0,0", "10 10", "5"] });
  const ms = Date.now() - t0;
  expect(r.status).toBe("fertig");
  const proben = await messenEnde();
  expect(ms).toBeLessThan(2500);
  expect(proben.some((p) => p.uebergang.includes("transform"))).toBe(false); // nie ein Gleiten
  // Der Nutzer wählt in der Leiste „Normal“: danach ändert der Client das Tempo nicht mehr
  await id("agent-liste-schalter").waitFor();
  await id("agent-tempo").selectOption("normal");
  const r2 = await d.rufen("live.setzen", { tempo: "lernen" });
  expect(r2.tempo).toBe("normal");
  expect(r2.ignoriert).toEqual([expect.objectContaining({ was: "tempo" })]);
  expect((await d.rufen("live.lesen")).nutzerGewaehlt).toEqual(["tempo"]);
  await id("agent-tempo").selectOption("lernen");
  await id("agent-schliessen").click();
});

test("Esc bricht das Vorspiel ab (nichts übernommen); ein Klick pausiert bis „Weiter“ – auch ohne Änderung; Stopp lehnt ab, bis „Claude darf weiter“", async () => {
  await anordnung("werkstatt");
  await ruhig();
  const vorher = await objekte();
  // Esc
  const lauf = d.roh("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@-60,40,0", "10 10", "5"] });
  await expect(id("agent-leiste")).toHaveAttribute("data-zustand", "arbeitet");
  await expect(id("agent-zeiger")).toHaveClass(/sichtbar/);
  await seite.keyboard.press("Escape");
  const e = await lauf;
  expect(e.error?.data.code).toBe("abgebrochen");
  expect(e.error?.data.durch).toBe("nutzer");
  expect(await objekte()).toBe(vorher);
  // Klick → Pause
  const lauf2 = d.roh("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@-60,40,0", "10 10", "5"] });
  await expect(id("agent-leiste")).toHaveAttribute("data-zustand", "arbeitet");
  await expect(id("agent-zeiger")).toHaveClass(/sichtbar/);
  await seite.mouse.click(600, 420);
  await expect.poll(async () => (await d.rufen("live.lesen")).pausiert).toBe(true);
  expect((await d.rufen("live.lesen")).grund).toBe("auto");
  await expect(id("agent-leiste")).toHaveAttribute("data-zustand", "pausiert");
  await expect(id("agent-pause-text")).toContainText("du bist dran");
  await schlafen(1500); // Das Beobachtungsfenster erfasst ein unerwünschtes Fortsetzen ohne Nutzeraktion.
  expect((await d.rufen("live.lesen")).pausiert).toBe(true);
  expect(await objekte()).toBe(vorher);
  // Der Nutzer ist dran: die Verlaufsleiste ist nicht gesperrt (nichts bedient gerade der Client)
  expect(await id("verlauf-marker").getAttribute("aria-disabled")).toBe("false");
  await id("agent-pause").click(); // „Weiter“
  const fertig = await lauf2;
  expect((fertig.result as { status?: string }).status).toBe("fertig");
  expect(await objekte()).toBe(vorher + 1);
  // Stopp
  const lauf3 = d.roh("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@-60,-40,0", "10 10", "5"] });
  await expect(id("agent-leiste")).toHaveAttribute("data-zustand", "arbeitet");
  await expect(id("agent-zeiger")).toHaveClass(/sichtbar/);
  await id("agent-stopp").click();
  // Stopp (0.9.1): der laufende Aufruf endet `gestoppt`, nichts übernommen
  const e3 = await lauf3;
  expect(e3.error?.data.code).toBe("gestoppt");
  expect(e3.error?.data.ausgang).toBe("abgebrochen");
  expect((await d.fehler("befehl.ausfuehren", { id: "koerper.quader", antworten: [] })).data.code).toBe("gestoppt");
  expect((await d.fehler("auswahl.setzen", { objekte: [] })).data.code).toBe("gestoppt");
  expect(await d.rufen("szene.lesen")).toBeTruthy(); // lesen geht immer
  await expect(id("agent-leiste")).toHaveAttribute("data-zustand", "gestoppt");
  await id("agent-freigeben").click();
  expect((await d.rufen("live.lesen")).gestoppt).toBe(false);
  expect((await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@-60,-40,0", "10 10", "5"] })).status).toBe("fertig");
});

test("Pause-Knopf zwischen zwei Aufrufen: der nächste ändernde Aufruf wartet bis „Weiter“; die Änderung des Nutzers steht im Ergebnis; Stopp ebenso", async () => {
  await anordnung("werkstatt");
  await d.rufen("live.setzen", { tempo: "sofort" });
  await d.rufen("projekt.neu", { verwerfen: true });
  await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"], name: "Platte" });
  await ruhig();
  await id("agent-tempo").selectOption("sofort"); // Wahl in der Leiste (seit dem Tempo-Test gilt sie, nicht live.setzen)
  // zwischen zwei Aufrufen (nichts läuft): Pause und Stopp stehen in der Leiste
  expect((await d.rufen("status")).befehl ?? null).toBeNull();
  await expect(id("agent-pause")).toBeVisible();
  await expect(id("agent-stopp")).toBeVisible();
  await id("agent-pause").click();
  await expect.poll(async () => (await d.rufen("live.lesen")).pausiert).toBe(true);
  let fertig = false;
  const naechster = d.roh("auswahl.setzen", { objekte: [] }).then((r) => ((fertig = true), r));
  await schlafen(800); // Der eingereihte Aufruf muss während der Pause unbeantwortet bleiben.
  expect(fertig, "auswahl.setzen wartet an der Pause").toBe(false);
  // Der Nutzer ändert wirklich etwas: alles wählen, Entf
  await seite.locator("canvas").first().hover();
  await seite.keyboard.press("Control+a");
  await seite.keyboard.press("Delete");
  await expect.poll(objekte).toBe(0);
  expect(fertig).toBe(false);
  await id("agent-pause").click(); // Weiter
  const e = await naechster;
  expect(e.error).toBeUndefined();
  expect((e.result as { warnungen?: string[] }).warnungen?.join(" ")).toMatch(/Der Nutzer hat zwischendurch gearbeitet/);
  // Stopp zwischen zwei Aufrufen: der nächste ändernde Aufruf wird abgelehnt
  await expect(id("agent-stopp")).toBeVisible();
  await id("agent-stopp").click();
  expect((await d.fehler("auswahl.setzen", { objekte: [] })).data.code).toBe("gestoppt");
  await id("agent-freigeben").click();
  expect((await d.rufen("live.lesen")).gestoppt).toBe(false);
});

test("„Bis hier zurück“ hinter einem Schritt des Nutzers: die Rückfrage nennt ihn; „Nein“ lässt alles, „Ja, zurück“ geht zum Stand nach Schritt 1", async () => {
  await anordnung("werkstatt");
  await d.rufen("projekt.neu", { verwerfen: true });
  await ruhig();
  for (const [i, x] of [-40, 0, 40].entries()) await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: [`@${x},0,0`, "10 10", "5"], name: `Teil ${i + 1}` });
  expect(await objekte()).toBe(3);
  // Schritt des Nutzers per Oberfläche: alles wählen, Entf
  await seite.locator("canvas").first().hover();
  await seite.keyboard.press("Control+a");
  await seite.keyboard.press("Delete");
  await expect.poll(objekte).toBe(0);
  const seiner = (await d.rufen("verlauf.liste", { max: 1 })).schritte[0].name as string;
  await id("agent-liste-schalter").click();
  const zeilen = id("agent-schritte").getByTestId("agent-schritt");
  await expect(zeilen).toHaveCount(3);
  await zeilen.nth(2).getByTestId("agent-zurueck").click(); // Schritt 1 (neueste zuerst)
  await expect(id("agent-rueckfrage")).toBeVisible();
  await expect(id("agent-rueckfrage")).toContainText(seiner);
  await id("agent-rueckfrage").getByRole("button", { name: "Nein" }).click();
  await expect(id("agent-rueckfrage")).toHaveCount(0);
  expect(await objekte()).toBe(0);
  await zeilen.nth(2).getByTestId("agent-zurueck").click();
  await id("agent-rueckfrage-ja").click();
  await expect.poll(objekte).toBe(1);
  await expect(id("agent-hinweis")).toContainText("neuer Schritt");
  await id("agent-liste-schalter").click();
});

test("Vorspiel: ein deaktivierter Knopf zählt nicht – der Zeiger geht zur Suche; ein Klick des Nutzers friert den Zeiger mitten im Gleiten ein, bis „Weiter“", async () => {
  // eine Anordnung mit sichtbarem Quader-Knopf
  let mitKnopf = "";
  for (const name of ["klassisch", "werkstatt", "werkbank", "gefuehrt"]) {
    await anordnung(name);
    await ruhig();
    if (await rechteck('[data-befehl="koerper.quader"]')) {
      mitKnopf = name;
      break;
    }
  }
  expect(mitKnopf, "keine Anordnung mit sichtbarem Quader-Knopf").not.toBe("");
  await id("agent-tempo").selectOption("normal");
  await seite.evaluate(() => document.querySelectorAll('[data-befehl="koerper.quader"]').forEach((b) => b.setAttribute("disabled", "")));
  const suche = (await rechteck("[data-befehl-suche]"))!;
  expect(suche).toBeTruthy();
  await messenStart();
  const r = await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@-60,40,0", "10 10", "5"] });
  expect(r.status).toBe("fertig");
  const proben = await messenEnde();
  await seite.evaluate(() => document.querySelectorAll('[data-befehl="koerper.quader"]').forEach((b) => b.removeAttribute("disabled")));
  const dran = proben.filter((p) => p.sichtbar && p.x !== null && p.x >= suche.x - 4 && p.x <= suche.x + suche.b + 4 && p.y! >= suche.y - 4 && p.y! <= suche.y + suche.h + 4);
  expect(dran.length, `Zeiger nie an der Suche ${JSON.stringify(suche)}`).toBeGreaterThan(0);
  // Einfrieren: Tempo Lernen, der Nutzer klickt mitten im ersten Gleiten
  await id("agent-tempo").selectOption("lernen");
  await ruhig();
  const ort = () => seite.evaluate(() => {
    const z = document.querySelector('[data-testid="agent-zeiger"]')!;
    const m = new DOMMatrixReadOnly(getComputedStyle(z).transform);
    return [Math.round(m.e), Math.round(m.f)];
  });
  const lauf = d.roh("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@-60,-40,0", "10 10", "5"] });
  await expect(id("agent-leiste")).toHaveAttribute("data-zustand", "arbeitet");
  await expect.poll(() => seite.evaluate(() => document.querySelector('[data-testid="agent-zeiger"]')?.classList.contains("sichtbar") ?? false)).toBe(true);
  const start = await ort();
  await expect.poll(ort).not.toEqual(start);
  await seite.mouse.click(600, 420);
  await expect.poll(async () => (await d.rufen("live.lesen")).pausiert).toBe(true);
  const a1 = await ort();
  await schlafen(700); // Die Zeigerposition muss während der Pause über die Zeit unverändert bleiben.
  expect(await ort(), "der Zeiger bleibt stehen, bis „Weiter“ gedrückt ist").toEqual(a1);
  await id("agent-pause").click(); // Weiter
  expect(((await lauf).result as { status?: string }).status).toBe("fertig");
  await id("agent-tempo").selectOption("sofort");
  await anordnung("werkstatt");
});

test("„Bis hier zurück“ in der Leiste: neuer Verlaufsschritt mit dem damaligen Zustand (selbst rückgängig); „Alles zurück“ nach fertig", async () => {
  await anordnung("werkstatt");
  await d.rufen("live.setzen", { tempo: "sofort" });
  await d.rufen("projekt.neu", { verwerfen: true });
  await d.rufen("live.auftrag", { titel: "Zurück" });
  await ruhig();
  for (const [i, x] of [-40, 0, 40].entries()) await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: [`@${x},0,0`, "10 10", "5"], name: `Teil ${i + 1}` });
  expect(await objekte()).toBe(3);
  await id("agent-liste-schalter").click();
  const zeilen = id("agent-schritte").getByTestId("agent-schritt");
  await expect(zeilen).toHaveCount(3);
  // neueste zuerst: die letzte Zeile ist Schritt 1
  await zeilen.nth(2).getByTestId("agent-zurueck").click();
  await expect.poll(objekte).toBe(1);
  await expect(id("agent-hinweis")).toContainText("neuer Schritt");
  // selbst rückgängig: Strg+Z bringt die drei zurück
  // (ein Klick aufs Leere kann einen Auswahl-Schritt davor setzen – Strg+Z, bis die drei wieder da sind)
  await seite.mouse.click(700, 500);
  for (let i = 0; i < 3 && (await objekte()) !== 3; i++) await seite.keyboard.press("Control+z");
  await expect.poll(objekte).toBe(3);
  // „Alles zurück“ nach fertig
  await d.rufen("live.auftrag", { fertig: true });
  await expect(id("agent-alles-zurueck")).toBeVisible();
  await id("agent-alles-zurueck").click();
  await expect.poll(objekte).toBe(0);
  await id("agent-schliessen").click();
});

test("Übergabe aus der unsichtbaren Instanz: die Leiste fragt, „In meine Szene einfügen“ legt die Objekte in EINEM Schritt in die sichtbare Szene; Später lässt die Frage stehen", async () => {
  await d.rufen("live.setzen", { tempo: "sofort" });
  await d.rufen("projekt.neu", { verwerfen: true });
  await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"], name: "Halter" });
  const pfad = join(a.ordner, "uebergabe.3mf");
  await d.rufen("projekt.speichern", { pfad });
  await d.rufen("projekt.neu", { verwerfen: true });
  await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@100,0,0", "10 10", "5"], name: "Meins" });
  const vorher = await objekte();
  // später
  const l1 = d.rufen("live.uebergabe", { pfad, name: "Halter" });
  await expect(id("agent-uebergabe")).toContainText("Von Claude: „Halter“");
  await id("agent-uebergabe-spaeter").click();
  expect((await l1).wahl).toBe("spaeter");
  await expect(id("agent-uebergabe")).toBeVisible(); // bleibt stehen
  expect((await d.rufen("live.lesen")).uebergabe).toMatchObject({ name: "Halter" });
  // einfügen: die Frage steht noch – der Nutzer wählt jetzt
  const l2 = d.rufen("live.uebergabe", { pfad, name: "Halter" });
  await id("agent-uebergabe-einfuegen").click();
  const r = await l2;
  expect(r.wahl).toBe("einfuegen");
  expect(r.neu).toHaveLength(1);
  expect(await objekte()).toBe(vorher + 1);
  await expect(id("agent-uebergabe")).toHaveCount(0);
  const schritte = await d.rufen("verlauf.liste", { max: 3 });
  expect(schritte.schritte[0].name).toBe("Von Claude übernommen: Halter");
  expect(schritte.schritte[0].quelle ?? "nutzer").not.toBe("fern");
  // „Als eigenes Projekt öffnen“, der Nutzer bricht die Nachfrage (Ungespeichertes) ab → nichts geöffnet, die Frage bleibt
  const l3 = d.rufen("live.uebergabe", { pfad, name: "Halter", fristS: 3 });
  await expect(id("agent-uebergabe")).toBeVisible();
  await id("agent-uebergabe-oeffnen").click();
  await expect(id("nachfrage")).toBeVisible();
  await id("nachfrage-abbrechen").click();
  expect((await l3).wahl).toBe("wartet");
  await expect(id("agent-uebergabe")).toBeVisible();
  expect(await objekte()).toBe(vorher + 1);
  await id("agent-uebergabe-einfuegen").click(); // aufräumen: jetzt doch einfügen
  await expect(id("agent-uebergabe")).toHaveCount(0);
  await d.rufen("projekt.neu", { verwerfen: true });
});

test("Unsichtbare Instanz: kein Live-Modus (aktiv: false), kein Zeiger und keine Leiste – die Befehle laufen trotzdem sofort", async () => {
  const u = await starten({ FORMWERK_UNSICHTBAR: "1" }, { testmodus: false });
  try {
    const du = await andocken(u);
    expect(await u.seite.evaluate(() => (window as unknown as { formwerkUnsichtbar?: boolean }).formwerkUnsichtbar)).toBe(true);
    const l = await du.rufen("live.lesen");
    expect(l).toMatchObject({ aktiv: false, pausiert: false, gestoppt: false });
    expect((await du.rufen("hallo", { client: "formwerk-mcp/claude-code", version: "e2e", protokoll: FERN_PROTOKOLL })).unsichtbar).toBe(true);
    const t0 = Date.now();
    const r = await du.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] });
    expect(r.status).toBe("fertig");
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(await u.seite.locator('[data-testid="agent-leiste"], [data-testid="agent-zeiger"].sichtbar').count()).toBe(0);
    du.schliessen();
  } finally {
    await u.app.close().catch(() => {});
  }
});

test("Ende: keine Fehler der Seite", async () => {
  const fehler = await fw(seite, (f) => f.fehler);
  expect(fehler).toEqual([]);
  d.schliessen();
  await a.app.close();
});
