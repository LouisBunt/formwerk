// Rezepte (F12 F) in der echten App: ein Rezept per Socket anlegen (wie der MCP), das Rezept-Regal in allen vier Anordnungen
// und beiden Farbwelten (sichtbar, lesbar, im Fenster), ein weiteres Teil per Klick, das Panel (Umschalt+E, Felder aus den
// Parametern, Wert ändern spielt neu ab), die Aufnahme mit ihrem Kennzeichen und das Regal im Nutzerordner (↥ legt die Datei an,
// ＋ holt eine Kopie). Spricht rohes NDJSON/JSON-RPC wie fern.spec.ts.
//   npx vite build --outDir <scratch>/dist-rezepte && FORMWERK_DIST=<scratch>/dist-rezepte npx playwright test -c e2e/playwright.config.ts e2e/rezepte.spec.ts
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fw } from "./app.ts";

const cwd = new URL("..", import.meta.url).pathname;
const ARGS = [".", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ozone-platform=headless"];

class Draht {
  private rest = "";
  private nr = 0;
  private wartend = new Map<number, (r: { result?: unknown; error?: { message: string; data: { code: string } } }) => void>();
  private s: Socket;
  constructor(s: Socket) {
    this.s = s;
    s.setEncoding("utf8");
    s.on("data", (t: string) => {
      this.rest += t;
      for (let i = this.rest.indexOf("\n"); i >= 0; i = this.rest.indexOf("\n")) {
        const zeile = this.rest.slice(0, i);
        this.rest = this.rest.slice(i + 1);
        if (!zeile.trim()) continue;
        const n = JSON.parse(zeile);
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
  roh(method: string, params: unknown = {}) {
    const id = ++this.nr;
    return new Promise<{ result?: any; error?: { message: string; data: { code: string } } }>((ok) => {
      this.wartend.set(id, ok as never);
      this.s.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }
  async rufen(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const r = await this.roh(method, params);
    if (r.error) throw new Error(`${method}: ${r.error.data?.code} – ${r.error.message}`);
    return r.result;
  }
}

test.describe.configure({ mode: "serial" });
let app: ElectronApplication;
let seite: Page;
let d: Draht;
let ordner: string;
const id = (t: string) => seite.getByTestId(t);
const szene = () => fw(seite, (f) => f.szene()) as Promise<{ objekte: { id: string; name: string; art: string }[] }>;

const DOSE = {
  name: "Dose",
  parameter: { breite: { wert: 30, min: 10, max: 80, einheit: "mm" }, wand: { wert: 2, min: 1, max: 5 } },
  schritte: [
    { befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${breite}", 20, 10] }, als: "$aussen" },
    { befehl: "koerper.quader", parameter: { mitte: [0, 0, "${wand}"], groesse: ["${breite-2*wand}", 16, 10] }, als: "$innen" },
    { befehl: "koerper.abziehen", auswahl: { objekte: ["$aussen", "$innen"] } },
  ],
  ergebnis: ["$aussen"],
  ausgabe: "kurz",
};

test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-rezepte-"));
  const socket = join(ordner, "fern.sock");
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: ordner, FORMWERK_FERN_SOCKET: socket, FORMWERK_FERN_KENNUNG: `e2e-rezepte-${process.pid}` };
  for (const k of ["VITE_DEV_SERVER_URL", "FORMWERK_UI", "FORMWERK_FERN", "FORMWERK_UNSICHTBAR", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  app = await electron.launch({ args: ARGS, cwd, env });
  seite = await app.firstWindow();
  await seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  for (let i = 0; i < 100 && !existsSync(socket); i++) await new Promise((r) => setTimeout(r, 100));
  d = await Draht.verbinden(socket);
  // Kern bereit?
  for (let i = 0; i < 100; i++) {
    const s = await d.rufen("status");
    if (s.bereit) break;
    await new Promise((r) => setTimeout(r, 200));
  }
});
test.afterAll(async () => {
  await app?.close();
  rmSync(ordner, { recursive: true, force: true });
});

test("Per Socket anlegen (wie der MCP): hallo meldet die Methoden, das Rezept ist ein Verlaufsschritt, das Teil ein Rezept-Teil", async () => {
  const h = await d.rufen("hallo");
  for (const m of ["rezept.anlegen", "rezept.setzen", "rezept.aendern", "rezept.lesen", "rezept.aufnehmen", "rezept.beenden", "rezept.ablegen", "rezept.regal", "rezept.loeschen"]) expect(h.methoden).toContain(m);
  expect(h.faehigkeiten).toContain("befehl.ausfuehren.rezept");
  const r = await d.rufen("rezept.anlegen", DOSE);
  expect(r.ok).toBe(true);
  expect(r.objekte[0].name).toBe("Dose");
  expect((await szene()).objekte.map((o) => o.name)).toEqual(["Dose"]);
  expect(r.objekte[0].erzeuger).toBe("rezept");
});

test("Das Regal steht in allen vier Anordnungen und beiden Farbwelten: sichtbar, im Fenster, lesbar", async () => {
  const lesbar = async () =>
    seite.evaluate(() => {
      const lum = (c: string) => {
        const m = c.match(/[\d.]+/g)!.map(Number);
        const v = m.slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
        return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
      };
      const grund = (el: Element): string => {
        for (let e: Element | null = el; e; e = e.parentElement) {
          const c = getComputedStyle(e).backgroundColor;
          const a = c.match(/[\d.]+/g)!;
          if (a.length < 4 || Number(a[3]) > 0.5) return c;
        }
        return "rgb(0,0,0)";
      };
      const kontrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
      const name = document.querySelector<HTMLElement>('[data-testid^="rezept-name-"]')!;
      const meta = document.querySelector<HTMLElement>(".rz-meta")!;
      const regal = document.querySelector<HTMLElement>('[data-testid="rezept-regal"]')!;
      regal.scrollIntoView({ block: "nearest" }); // die Spalten dürfen scrollen – erreichbar muss das Regal sein
      const r = regal.getBoundingClientRect();
      return { name: kontrast(getComputedStyle(name).color, grund(name)), meta: kontrast(getComputedStyle(meta).color, grund(meta)), innen: r.left >= -1 && r.right <= window.innerWidth + 1 && r.top >= -1 && r.bottom <= window.innerHeight + 1, breit: r.width };
    });
  for (const welt of ["lavendel", "midnight"]) {
    await seite.keyboard.press("Control+,");
    await id("einst-bereich-aussehen").click();
    await id(`einst-farbwelt-${welt}`).click();
    await expect.poll(() => seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe(welt);
    await id("einstellungen-zu").click();
    for (const a of ["werkstatt", "werkbank", "gefuehrt", "klassisch"]) {
      await seite.evaluate((a) => window.__fw!.anordnungSetzen(a), a);
      await seite.locator(`.app2[data-anordnung="${a}"]`).waitFor();
      await expect(id("rezept-regal"), `${welt}/${a}`).toBeVisible();
      if (a === "werkbank" && (await id("rezept-regal-kopf").getAttribute("aria-expanded")) !== "true") await id("rezept-regal-kopf").click(); // die Karte klappt auf (und bleibt es beim nächsten Mal)
      await expect(seite.locator('[data-testid^="rezept-name-"]').first(), `${welt}/${a}: Zeile`).toHaveText("Dose");
      const m = await lesbar();
      expect(m.name, `${welt}/${a}: Name`).toBeGreaterThanOrEqual(4.5);
      expect(m.meta, `${welt}/${a}: Meta`).toBeGreaterThanOrEqual(4.5);
      expect(m.innen, `${welt}/${a}: im Fenster`).toBe(true);
      expect(m.breit).toBeGreaterThan(150);
      if (process.env.FORMWERK_E2E_BILDER) await seite.screenshot({ path: join(process.env.FORMWERK_E2E_BILDER, `rezepte-${welt}-${a}.png`) }); // zum Anschauen
    }
  }
  await seite.evaluate(() => window.__fw!.anordnungSetzen("werkstatt"));
});

test("＋ holt ein weiteres Teil, ✎ öffnet das Panel mit den Feldern des Rezepts, ein neuer Wert spielt neu ab (Id bleibt)", async () => {
  const rid = (await d.rufen("rezept.lesen")).rezepte[0].id as string;
  await id(`rezept-neu-${rid}`).click();
  // Das Rezept spielt seine Schritte in der Szene ab (Zwischenstand: „Dose“ und „aussen“, auch schon zwei Objekte) und
  // benennt das Teil erst am Ende – unter Last sah die Zählung sonst den Zwischenstand
  await expect.poll(async () => (await szene()).objekte.map((o) => o.name).sort()).toEqual(["Dose", "Dose 2"]);
  await id(`rezept-aendern-${rid}`).click();
  await expect(id("befehl-panel")).toBeVisible();
  await expect(id("feld-breite")).toHaveValue("30");
  await expect(id("feld-wand")).toHaveValue("2");
  const vorher = (await szene()).objekte[0]!.id;
  await id("feld-breite").fill("50");
  await id("feld-breite").press("Enter");
  await seite.keyboard.press("Enter"); // Enter schließt das Panel: das Teil rechnet neu
  await expect
    .poll(async () => (await d.rufen("objekt.info", { id: vorher, parameter: true })).hülle ?? (await d.rufen("rezept.lesen", { id: vorher })).werte?.breite, { timeout: 15_000 })
    .toBe(50);
  expect((await szene()).objekte.map((o) => o.id)).toContain(vorher);
  expect((await szene()).objekte.length).toBe(2);
});

test("Aufnahme: ● Aufnahme in der Leiste, beenden macht das Rezept; ↥ legt es ins Regal (Datei im Nutzerordner), ＋ holt eine Kopie", async () => {
  await d.rufen("rezept.aufnehmen", { name: "Klotz", parameter: { b: { wert: 20 } } });
  await expect(id("rezept-aufnahme").first()).toBeVisible();
  await expect(id("rezept-aufnahme").first()).toContainText("Klotz");
  await d.rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [100, 0, 0], groesse: ["${b}", 10, 10] }, als: "$k" });
  await expect(id("rezept-aufnahme").first()).toContainText("1");
  const b = await d.rufen("rezept.beenden", { ergebnis: ["$k"] });
  expect(b.ok).toBe(true);
  await expect(id("rezept-aufnahme")).toHaveCount(0);
  const rezepte = (await d.rufen("rezept.lesen")).rezepte as { id: string; name: string }[];
  expect(rezepte.map((r) => r.name).sort()).toEqual(["Dose", "Klotz"]);
  const klotz = rezepte.find((r) => r.name === "Klotz")!;
  await id(`rezept-regal-${klotz.id}`).click();
  await expect.poll(() => existsSync(join(ordner, "rezepte", `${klotz.id}.json`))).toBe(true);
  expect(readdirSync(join(ordner, "rezepte"))).toEqual([`${klotz.id}.json`]);
  expect(JSON.parse(readFileSync(join(ordner, "rezepte", `${klotz.id}.json`), "utf8")).name).toBe("Klotz");
  await expect(id("regal-liste")).toContainText("Klotz");
  // ein zweites Ablegen fragt „Ersetzen?“
  await id(`rezept-regal-${klotz.id}`).click();
  await expect(id(`rezept-ersetzen-${klotz.id}`)).toBeVisible();
  // aus dem Regal holen: gleiches Rezept ist schon im Projekt → nur ein weiteres Teil
  await id(`regal-holen-${klotz.id}`).click();
  await expect.poll(async () => (await szene()).objekte.length).toBe(4);
  expect(((await d.rufen("rezept.lesen")).rezepte as unknown[]).length).toBe(2);
  // per Socket: das Regal und der Fehler beim Überschreiben
  expect((await d.rufen("rezept.regal")).rezepte.map((r: { name: string }) => r.name)).toEqual(["Klotz"]);
  expect((await d.roh("rezept.ablegen", { id: "Klotz" })).error?.data.code).toBe("datei_existiert");
  expect(await seite.evaluate(() => window.__fw!.fehler)).toEqual([]);
});
