// TX Text zu Objekt (Plan „Ideen 1–10“ W3-3): echte App, echte Tastatur. Die Schriftliste kommt aus einem Testordner
// (FORMWERK_SCHRIFTORDNER, nur im Testmodus): die Testschrift (src/text/testschrift.ts) und IBM Plex Sans SemiBold
// als WOFF2 aus @fontsource. Geprüft: Taste t, Schriftwahl in der Trefferliste, ein Text voller Befehlsbuchstaben
// löst nichts aus, Enter legt den Text an, fehlende Schriftdatei → Meldung im Panel statt Absturz.
// FORMWERK_DIST=<privater Build> npx playwright test -c e2e/playwright.config.ts e2e/text.spec.ts
import { expect, test } from "@playwright/test";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testTtf } from "../src/text/testschrift.ts";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
let ordner = "";
type Objekt = { id: string; art: string; name: string };
type Szene = { objekte: Objekt[]; befehl: string | null; hinweis: string | null };
type Koerper = Objekt & { erzeuger?: { art: string; parameter: Record<string, unknown> } };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const objekt = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.objekt(id), id) as Promise<Koerper | null>;
const volumen = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.volumen(id), id);
const canvas = () => s.seite.locator(".ansicht2-canvas");
const panel = () => s.seite.getByTestId("befehl-panel");
const PLEX = "IBM Plex Sans SemiBold";
// Fast jede Taste ist ein Befehl (g r s e b c q o m l i p d u h f t, Umschalt+…, Leertaste = Suche, 1–4 Modi, x/y/z)
const TEXT = "Gregs Box: bql mud, hefte; pxyz Tiv 1234 ÄÖÜ";

test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-schriften-"));
  writeFileSync(join(ordner, "FormwerkTest.ttf"), testTtf({ familie: "Formwerk Test", stil: "Regular" }));
  copyFileSync(new URL("../node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2", import.meta.url).pathname, join(ordner, "plex.woff2"));
  process.env.FORMWERK_SCHRIFTORDNER = ordner;
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
  rmSync(ordner, { recursive: true, force: true });
});

test("t öffnet „Text“; die Schriftliste kommt aus den Schriftordnern; Schrift aus der Trefferliste wählen", async () => {
  await canvas().hover();
  await s.seite.keyboard.press("t");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.text");
  await expect(panel()).toBeVisible();
  await expect(panel()).toContainText("2 installiert");
  // Die Startschrift (erste der Liste) war vorgeladen: ihr Satz steht schon in der ersten Frage
  await expect(panel()).toContainText("Formwerk Test Regular · TTF");
  await s.seite.getByTestId("liste-schrift").click();
  await s.seite.getByTestId(`wahl-schrift-${PLEX}`).click();
  await ruhig();
  await expect(s.seite.getByTestId("liste-schrift")).toContainText(PLEX);
});

test("Text voller Befehlsbuchstaben tippen: kein Befehl löst aus, Enter legt den Text an", async () => {
  const feld = s.seite.getByTestId("feld-text");
  await feld.click();
  await feld.press("Control+a");
  await feld.press("Backspace");
  await feld.pressSequentially(TEXT, { delay: 5 });
  await expect(feld).toHaveValue(TEXT);
  const z = await szene();
  expect(z.befehl).toBe("erzeuger.text");
  expect(z.objekte.length).toBe(0);
  await feld.press("Enter");
  await ruhig();
  expect((await szene()).befehl).toBe("erzeuger.text");
  await expect(panel()).toContainText(`${PLEX} · WOFF2`); // Satz-Info der gewählten Schrift
  await expect(panel()).toContainText("Versalhöhe 10 mm");
  // Enter mit unverändertem Text übernimmt (Gleichheitsregel)
  for (let i = 0; i < 3 && (await szene()).befehl; i++) {
    await s.seite.getByTestId("feld-text").press("Enter");
    await ruhig();
  }
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const os = (await szene()).objekte;
  expect(os.length).toBe(1);
  const o = (await objekt(os[0].id))!;
  expect(o.erzeuger?.art).toBe("text");
  expect(o.erzeuger?.parameter.text).toBe(TEXT);
  expect(o.erzeuger?.parameter.schrift).toBe(PLEX);
  expect(o.name.startsWith("Text „Gregs Box")).toBe(true);
  expect(await volumen(os[0].id)).toBeGreaterThan(100);
});

test("Fehlende Schriftdatei → Meldung beim Übernehmen statt Absturz, Esc lässt den Text unverändert", async () => {
  const [o] = (await szene()).objekte;
  const vorher = await volumen(o.id);
  await canvas().hover();
  await s.seite.keyboard.press("Home");
  // Text gewählt (nach dem Anlegen) → t bearbeitet ihn (Einstieg a)
  await s.seite.keyboard.press("t");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.text");
  const datei = s.seite.getByTestId("feld-datei");
  await datei.fill(join(ordner, "gibt-es-nicht.ttf"));
  await datei.press("Enter");
  await ruhig();
  // Übernehmen (Enter mit unverändertem Text) scheitert mit Meldung – der Befehl läuft weiter
  await s.seite.getByTestId("feld-text").press("Enter");
  await ruhig();
  const abgelehnt = s.seite.getByTestId("abgelehnt");
  await expect(abgelehnt).toContainText("gibt-es-nicht.ttf");
  await expect(abgelehnt).toContainText(/existiert nicht|nicht gefunden/);
  expect((await szene()).befehl).toBe("erzeuger.text");
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect(await volumen(o.id)).toBeCloseTo(vorher, 6);
  expect((await objekt(o.id))?.erzeuger?.parameter.datei).toBe("");
});
