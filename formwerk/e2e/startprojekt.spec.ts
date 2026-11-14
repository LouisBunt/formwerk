// Projekt aus der Befehlszeile (1.0, electron/startdatei.cjs + src/app/startprojekt.ts) gegen das echte Electron:
// `formwerk teil.3mf` öffnet das Projekt beim Start; läuft Formwerk schon, geht ein zweiter Start mit Datei an die
// laufende App (second-instance) – Fenster nach vorn, Datei dort öffnen, mit Nachfrage bei Ungespeichertem; relative
// Pfade gelten zum Arbeitsordner des zweiten Starts; Ungültiges gibt eine Meldung und öffnet nichts.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = new URL("..", import.meta.url).pathname;
const ELECTRON = createRequire(import.meta.url)("electron") as string;
const SCHALTER = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ozone-platform=headless"];
const ordner: string[] = [];
const neuerOrdner = () => (ordner.push(mkdtempSync(join(tmpdir(), "formwerk-e2e-start-"))), ordner.at(-1)!);
const daten = (name: string) => new URL(`../scripts/daten/0.8/${name}`, import.meta.url).pathname;

function umgebung(o: string) {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: o };
  delete env.VITE_DEV_SERVER_URL;
  delete env.FORMWERK_UI;
  return env;
}
async function starten(o: string, extra: string[] = []): Promise<{ app: ElectronApplication; seite: Page }> {
  const app = await electron.launch({ args: [".", ...SCHALTER, ...extra], cwd, env: umgebung(o) });
  const seite = await app.firstWindow();
  await seite.waitForFunction(() => !!window.__fw?.kern, null, { timeout: 30_000 });
  return { app, seite };
}
// Zweiter Start wie aus dem Dateimanager – ohne Playwright, damit nichts die Einzelinstanz-Sperre umgeht
const zweiterStart = (o: string, args: string[], arbeitsordner = cwd) =>
  new Promise<number | null>((fertig, fehler) => {
    const p = spawn(ELECTRON, [cwd, ...SCHALTER, ...args], { cwd: arbeitsordner, env: umgebung(o), stdio: "ignore" });
    const t = setTimeout(() => (p.kill("SIGKILL"), fehler(new Error("zweite Instanz beendet sich nicht"))), 20_000);
    p.on("close", (c) => (clearTimeout(t), fertig(c)));
  });
const objekte = (seite: Page) => seite.evaluate(() => (window.__fw!.szene() as { objekte: { id: string; name: string }[] }).objekte);

test.afterAll(() => {
  for (const o of ordner) rmSync(o, { recursive: true, force: true });
});

test("`formwerk teil.3mf`: das Projekt ist nach dem Start offen (Pfad mit Leerzeichen)", async () => {
  test.skip(process.env.FORMWERK_OHNE_NATIV === "1", "die Projektdatei trägt BREP binär – das liest nur der native Kern (FORMWERK_OHNE_NATIV=1)");
  test.setTimeout(120_000);
  const d = neuerOrdner();
  const datei = join(d, "Mein Halter.3mf");
  copyFileSync(daten("handyhalter.3mf"), datei);
  const o = neuerOrdner();
  const { app, seite } = await starten(o, [datei]);
  await expect(seite.locator(".meldung2")).toContainText("Mein Halter.3mf geöffnet", { timeout: 30_000 });
  await expect.poll(async () => (await objekte(seite)).length).toBeGreaterThan(0);
  expect(readFileSync(join(o, "formwerk.log"), "utf8")).toContain(`[start] öffne ${datei}`);
  await app.close();
});

test("Ungültiges beim Start (fehlt) → Meldung, nichts geöffnet; ohne .3mf in argv passiert nichts", async () => {
  test.setTimeout(120_000);
  const o = neuerOrdner();
  const { app, seite } = await starten(o, [join(neuerOrdner(), "gibt-es-nicht.3mf"), "--irgendwas", "bild.png"]);
  await expect(seite.locator(".meldung2")).toContainText("lässt sich nicht öffnen", { timeout: 30_000 });
  await expect(seite.locator(".meldung2")).toContainText("existiert nicht");
  expect(await objekte(seite)).toHaveLength(0);
  expect(readFileSync(join(o, "formwerk.log"), "utf8")).toContain("[start] Projekt abgelehnt");
  await app.close();
});

test("Läuft schon: zweiter Start mit Datei öffnet sie im vorhandenen Fenster – relativ zum Arbeitsordner, mit Nachfrage bei Ungespeichertem", async () => {
  test.skip(process.env.FORMWERK_OHNE_NATIV === "1", "die Projektdatei trägt BREP binär – das liest nur der native Kern (FORMWERK_OHNE_NATIV=1)");
  test.setTimeout(180_000);
  const d = neuerOrdner();
  copyFileSync(daten("handyhalter.3mf"), join(d, "halter.3mf"));
  copyFileSync(daten("bear_fuss_loch.3mf"), join(d, "fuss.3mf"));
  const o = neuerOrdner();
  const { app, seite } = await starten(o);
  expect(await objekte(seite)).toHaveLength(0);

  // 1. relativ zum Arbeitsordner des zweiten Starts
  expect(await zweiterStart(o, ["halter.3mf"], d)).toBe(0);
  await expect(seite.locator(".meldung2")).toContainText("halter.3mf geöffnet", { timeout: 30_000 });
  const halter = await objekte(seite);
  expect(halter.length).toBeGreaterThan(0);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await expect.poll(() => readFileSync(join(o, "formwerk.log"), "utf8")).toContain(`[zweiter Start] öffne ${join(d, "halter.3mf")}`);

  // 2. Ungespeichertes: ein Objekt löschen, dann fuss.3mf → Nachfrage; Abbrechen lässt alles, wie es ist
  await seite.evaluate((id) => window.__fwNetz!.waehlen([id]), halter[0].id);
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Delete");
  await expect.poll(async () => (await objekte(seite)).length).toBe(halter.length - 1);
  expect(await zweiterStart(o, [join(d, "fuss.3mf")])).toBe(0);
  await expect(seite.getByTestId("nachfrage")).toBeVisible({ timeout: 30_000 });
  await seite.getByTestId("nachfrage-abbrechen").click();
  await expect(seite.getByTestId("nachfrage")).toHaveCount(0);
  expect((await objekte(seite)).length).toBe(halter.length - 1);

  // 3. noch einmal, jetzt verwerfen → fuss.3mf ist offen
  expect(await zweiterStart(o, [join(d, "fuss.3mf")])).toBe(0);
  await expect(seite.getByTestId("nachfrage")).toBeVisible({ timeout: 30_000 });
  await seite.getByTestId("nachfrage-verwerfen").click();
  await expect(seite.locator(".meldung2")).toContainText("fuss.3mf geöffnet", { timeout: 30_000 });
  const fuss = await objekte(seite);
  expect(fuss.map((x) => x.id)).not.toEqual(halter.map((x) => x.id));

  // 4. Ungültiges vom zweiten Start: Meldung, nichts geändert
  expect(await zweiterStart(o, [join(d, "weg.3mf")])).toBe(0);
  await expect(seite.locator(".meldung2")).toContainText("weg.3mf lässt sich nicht öffnen", { timeout: 30_000 });
  expect((await objekte(seite)).map((x) => x.id)).toEqual(fuss.map((x) => x.id));
  await app.close();
});

test("Fremde 3MF (kein Formwerk-Projekt) wird wie Datei → Importieren geholt – beim Start und vom zweiten Start mit Nachfrage", async () => {
  test.skip(process.env.FORMWERK_OHNE_NATIV === "1", "die Projektdatei trägt BREP binär – das liest nur der native Kern (FORMWERK_OHNE_NATIV=1)");
  test.setTimeout(180_000);
  const d = neuerOrdner();
  const fremd = join(d, "aus dem Slicer.3mf");
  copyFileSync(new URL("../scripts/daten/import/zwei-teile.3mf", import.meta.url).pathname, fremd);
  copyFileSync(daten("handyhalter.3mf"), join(d, "halter.3mf"));
  // beim Start
  const o = neuerOrdner();
  const { app, seite } = await starten(o, [fremd]);
  await expect(seite.locator(".meldung2")).toContainText("aus dem Slicer.3mf importiert (kein Formwerk-Projekt)", { timeout: 30_000 });
  const importiert = await objekte(seite);
  expect(importiert.length).toBeGreaterThan(0);
  await app.close();

  // laufende App mit offenem Projekt + Ungespeichertem: Nachfrage, dann neues Projekt mit dem Import
  const o2 = neuerOrdner();
  const b = await starten(o2, [join(d, "halter.3mf")]);
  await expect(b.seite.locator(".meldung2")).toContainText("halter.3mf geöffnet", { timeout: 30_000 });
  const halter = await objekte(b.seite);
  await b.seite.evaluate((id) => window.__fwNetz!.waehlen([id]), halter[0].id);
  await b.seite.locator(".ansicht2-canvas").hover();
  await b.seite.keyboard.press("Delete");
  await expect.poll(async () => (await objekte(b.seite)).length).toBe(halter.length - 1);
  expect(await zweiterStart(o2, [fremd])).toBe(0);
  await expect(b.seite.getByTestId("nachfrage")).toBeVisible({ timeout: 30_000 });
  await b.seite.getByTestId("nachfrage-abbrechen").click();
  await expect(b.seite.getByTestId("nachfrage")).toHaveCount(0);
  expect((await objekte(b.seite)).length).toBe(halter.length - 1); // nichts geändert
  expect(await zweiterStart(o2, [fremd])).toBe(0);
  await expect(b.seite.getByTestId("nachfrage")).toBeVisible({ timeout: 30_000 });
  await b.seite.getByTestId("nachfrage-verwerfen").click();
  await expect(b.seite.locator(".meldung2")).toContainText("importiert (kein Formwerk-Projekt)", { timeout: 30_000 });
  const neu = await objekte(b.seite);
  expect(neu.map((x) => x.name).sort()).toEqual(importiert.map((x) => x.name).sort()); // neues Projekt, nur der Import
  await b.app.close();
});
