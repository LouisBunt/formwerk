// Hauptprozess-Härtung gegen das echte Electron: Startseite 2.0/0.1, Einzelinstanz-Sperre je Nutzerordner
// (zweiter Start → ein Fenster, Journal bleibt), Übernahme der Sitzung samt Journal nach einem Absturz.
// Startet selbst statt über appStarten(): braucht feste Nutzerordner und eine Umgebung ohne FORMWERK_UI.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = new URL("..", import.meta.url).pathname;
const ELECTRON = createRequire(import.meta.url)("electron") as string; // in Node: Pfad zum Programm
const ARGS = [".", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ozone-platform=headless"];
const ordner: string[] = [];
const neuerOrdner = () => (ordner.push(mkdtempSync(join(tmpdir(), "formwerk-e2e-p5-"))), ordner.at(-1)!);
const besitzer = (o: string) => JSON.parse(readFileSync(join(o, "sitzung", "besitzer.json"), "utf8")) as { pid: number };
const lebt = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === "EPERM"; }
};

function umgebung(o: string, extra: Record<string, string> = {}) {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: o };
  delete env.VITE_DEV_SERVER_URL;
  delete env.FORMWERK_UI;
  return { ...env, ...extra };
}

async function starten(o: string, extra: Record<string, string> = {}): Promise<{ app: ElectronApplication; seite: Page }> {
  const app = await electron.launch({ args: ARGS, cwd, env: umgebung(o, extra) });
  const seite = await app.firstWindow();
  await seite.waitForFunction(() => !!window.__fw?.kern, null, { timeout: 30_000 });
  return { app, seite };
}

// Würfel 10³ anlegen und ins Journal sichern; liefert die Handle-Nummer
const wuerfelSichern = (seite: Page) => seite.evaluate(async () => {
  const k = window.__fw!.kern!;
  const h = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 10, 10] } })).koerper;
  await k.anfrage("sichern", { handles: [h] });
  return h;
});
const volumen = (seite: Page, h: number) => seite.evaluate(async (h) => (await window.__fw!.kern!.anfrage("info", { handle: h })).volumen, h);

test.afterAll(() => {
  for (const o of ordner) rmSync(o, { recursive: true, force: true });
});

test("Startseite ist Oberfläche 2.0 – auch mit FORMWERK_UI=1 (die 0.1 ist seit 0.8.6 gelöscht)", async () => {
  test.setTimeout(120_000);
  const a = await starten(neuerOrdner());
  expect(a.seite.url()).toBe("app://bundle/formwerk2.html");
  await a.app.close();
  const b = await starten(neuerOrdner(), { FORMWERK_UI: "1" });
  expect(b.seite.url()).toBe("app://bundle/formwerk2.html");
  await b.app.close();
});

test("zweiter Start mit demselben Nutzerordner: ein Fenster, Journal und Sitzung bleiben", async () => {
  test.skip(process.env.FORMWERK_OHNE_NATIV === "1", "das Kern-Journal schreibt nur der native Kern (FORMWERK_OHNE_NATIV=1)");
  test.setTimeout(120_000);
  const o = neuerOrdner();
  const a = await starten(o);
  const h = await wuerfelSichern(a.seite);
  const pid = await a.app.evaluate(() => process.pid);
  expect(besitzer(o).pid).toBe(pid);
  await a.app.evaluate(({ app }) => {
    const g = globalThis as unknown as { zweite: string[][] };
    g.zweite = [];
    app.on("second-instance", (_e, argv) => g.zweite.push(argv));
  });

  // wie ein zweiter Klick im Startmenü – nur ohne Playwright, damit nichts die Sperre umgeht
  const zweite = await new Promise<{ code: number | null; stderr: string }>((fertig, fehler) => {
    const p = spawn(ELECTRON, ARGS, { cwd, env: umgebung(o), stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    p.stderr!.on("data", (d) => (stderr += d));
    const t = setTimeout(() => (p.kill("SIGKILL"), fehler(new Error("zweite Instanz beendet sich nicht"))), 20_000);
    p.on("close", (c) => (clearTimeout(t), fertig({ code: c, stderr }))); // close: stderr ist dann vollständig
  });
  expect(zweite.code).toBe(0);
  expect(zweite.stderr).toContain(`Formwerk läuft bereits für ${o}`); // kein stiller Abgang
  await expect.poll(() => a.app.evaluate(() => (globalThis as unknown as { zweite: string[][] }).zweite.length)).toBe(1);
  await expect.poll(() => readFileSync(join(o, "formwerk.log"), "utf8")).toContain("[zweiter Start]");
  expect(await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  // Die zweite Instanz hat nichts angefasst: gleicher Besitzer, Journal mit dem Würfel, Kern rechnet weiter
  expect(besitzer(o).pid).toBe(pid);
  const journal = JSON.parse(readFileSync(join(o, "sitzung", "journal.json"), "utf8")) as { shapes: Record<string, string> };
  expect(Object.keys(journal.shapes)).toContain(String(h));
  expect(await volumen(a.seite, h)).toBeCloseTo(1000, 6);

  // Anderer Nutzerordner = eigene Sperre: so laufen E2E-Tests neben einer offenen App des Nutzers
  const c = await starten(neuerOrdner());
  expect(await c.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await c.app.close();

  await a.app.close();
  expect(existsSync(join(o, "sitzung"))).toBe(false);
});

test("Absturz des Hauptprozesses: der nächste Start übernimmt Sitzung samt Journal", async () => {
  test.skip(process.env.FORMWERK_OHNE_NATIV === "1", "das Kern-Journal schreibt nur der native Kern (FORMWERK_OHNE_NATIV=1)");
  test.setTimeout(120_000);
  const o = neuerOrdner();
  const a = await starten(o);
  const h = await wuerfelSichern(a.seite);
  const { haupt, kern } = await a.app.evaluate(({ app }) => ({
    haupt: process.pid,
    kern: (app as unknown as { formwerkKern: { pid: number } }).formwerkKern.pid,
  }));
  process.kill(haupt, "SIGKILL");
  await expect.poll(() => lebt(haupt) || lebt(kern), { timeout: 10_000 }).toBe(false);
  expect(besitzer(o).pid).toBe(haupt); // verwaiste Sperre bleibt liegen
  expect(existsSync(join(o, "sitzung", "journal.json"))).toBe(true);

  const b = await starten(o);
  expect(besitzer(o).pid).toBe(await b.app.evaluate(() => process.pid));
  // kernhost.mjs hat den gesicherten Würfel unter derselben Nummer wiederhergestellt
  expect(await volumen(b.seite, h)).toBeCloseTo(1000, 6);
  await b.app.close();
  expect(existsSync(join(o, "sitzung"))).toBe(false);
});
