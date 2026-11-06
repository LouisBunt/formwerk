// Verlauf der Werkstatt (F14 B4): Chips je Geometrie-Schritt, Marker ziehen / Chip klicken = Zurückspulen, Weiterarbeiten
// verwirft den Rest, viele Schritte scrollen, ein laufender Befehl wird abgebrochen.
//   npx vite build --outDir <scratch>/dist-f14 && FORMWERK_DIST=<scratch>/dist-f14 npx playwright test -c e2e/playwright.config.ts e2e/verlauf.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string; art: string; platzierung: number[] }[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const id = (t: string) => s.seite.getByTestId(t);
const koerper = async () => (await szene()).objekte.filter((o) => o.art === "koerper");
const chips = () => s.seite.locator('[data-testid^="verlauf-chip-"]');

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
// Ein Quader bei x (ein Geometrie-Schritt)
async function quader(x: number) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(x, 0);
  await tippen(10, 10);
  await tippen(10);
  await ruhig();
  await s.seite.keyboard.press("Escape");
  await ruhig();
}
const marker = () => id("verlauf-marker");
const luecke = async () => Number(await marker().getAttribute("aria-valuenow"));
// Mitte der Lücke n (hinter n Chips) in Seitenkoordinaten – zwischen Chip n und Chip n+1 bzw. hinter dem letzten
async function lueckeX(n: number): Promise<number> {
  const k = await chips().evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ l: r.left, r: r.right })));
  if (n === 0) return k[0].l - 4;
  if (n >= k.length) return k[k.length - 1].r + 4;
  return (k[n - 1].r + k[n].l) / 2;
}
async function ziehen(nach: number) {
  const m = (await marker().boundingBox())!;
  const x0 = m.x + m.width / 2;
  const y = m.y + m.height / 2;
  const x1 = await lueckeX(nach);
  await s.seite.mouse.move(x0, y);
  await s.seite.mouse.down();
  const schritte = 8;
  for (let i = 1; i <= schritte; i++) {
    await s.seite.mouse.move(x0 + ((x1 - x0) * i) / schritte, y);
    await s.seite.waitForTimeout(30);
  }
  await s.seite.waitForTimeout(80);
  await s.seite.mouse.up();
}

test.beforeAll(async () => {
  s = await appStarten();
  await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1480, 900));
  await s.seite.waitForFunction(() => window.innerWidth === 1480);
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Fünf Schritte → fünf Chips, der Marker steht hinter dem letzten, Anfang gesperrt bis zum Zurückspulen", async () => {
  await expect(chips()).toHaveCount(0);
  for (let i = 0; i < 5; i++) await quader(i * 20);
  await expect(chips()).toHaveCount(5);
  await expect(chips().nth(4)).toHaveClass(/jetzt/);
  expect(await luecke()).toBe(5);
  expect(await koerper()).toHaveLength(5);
  await expect(id("verlauf-anfang")).toBeEnabled();
});

test("Marker ziehen hinter Chip 2: Szene = Stand 2, Chips 3–5 gedämpft; Strg+Y bewegt den Marker auf 3", async () => {
  await ziehen(2);
  await ruhig();
  await expect.poll(luecke).toBe(2);
  expect(await koerper()).toHaveLength(2);
  for (const nr of [3, 4, 5]) await expect(id(`verlauf-chip-${nr}`)).toHaveClass(/zukunft/);
  for (const nr of [1, 2]) await expect(id(`verlauf-chip-${nr}`)).not.toHaveClass(/zukunft/);
  await s.seite.locator(".ansicht2-canvas").hover();
  // Strg+Y geht wie überall Eintrag für Eintrag (das Abwählen nach dem Quader ist ein eigener Eintrag, kein Chip)
  for (let i = 0; i < 3 && (await luecke()) < 3; i++) {
    await s.seite.keyboard.press("Control+y");
    await ruhig();
  }
  await expect.poll(luecke).toBe(3);
  expect(await koerper()).toHaveLength(3);
});

test("Chip anklicken springt hinter diesen Schritt, „Anfang“ zum Start, Pfeiltasten am Marker bewegen ihn", async () => {
  await id("verlauf-chip-4").click();
  await ruhig();
  await expect.poll(luecke).toBe(4);
  expect(await koerper()).toHaveLength(4);
  await id("verlauf-anfang").click();
  await ruhig();
  await expect.poll(luecke).toBe(0);
  expect(await koerper()).toHaveLength(0);
  await marker().focus();
  await s.seite.keyboard.press("ArrowRight");
  await s.seite.keyboard.press("ArrowRight");
  await ruhig();
  await expect.poll(luecke).toBe(2);
  expect(await koerper()).toHaveLength(2);
  await s.seite.keyboard.press("End");
  await ruhig();
  await expect.poll(luecke).toBe(5);
  expect(await koerper()).toHaveLength(5);
  await s.seite.keyboard.press("Home");
  await ruhig();
  await expect.poll(luecke).toBe(0);
});

test("Weiterarbeiten nach dem Zurückspulen verwirft die späteren Schritte (Chips 4–5 weg)", async () => {
  await ziehen(3);
  await ruhig();
  await expect.poll(luecke).toBe(3);
  await quader(200);
  await expect(chips()).toHaveCount(4);
  expect(await koerper()).toHaveLength(4);
  expect(await luecke()).toBe(4);
  await expect(id("wiederholen")).toBeDisabled();
});

test("Ein laufender Befehl wird beim Chip-Klick abgebrochen, dann wird gesprungen", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await id("verlauf-chip-2").click();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  expect(await luecke()).toBe(2);
  expect(await koerper()).toHaveLength(2);
});

test("35 Schritte: die Leiste scrollt, der Marker bleibt im Bild; Ziehen ans Ende", async () => {
  test.setTimeout(240_000);
  await id("verlauf-marker").focus();
  await s.seite.keyboard.press("End");
  await ruhig();
  for (let i = 0; i < 40 && (await chips().count()) < 35; i++) await quader(300 + i * 12);
  expect(await chips().count()).toBeGreaterThanOrEqual(35);
  const spur = id("verlauf-spur");
  await expect.poll(() => spur.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
  const inBild = async () => {
    const r = (await spur.boundingBox())!;
    const m = (await marker().boundingBox())!;
    return m.x >= r.x - 1 && m.x + m.width <= r.x + r.width + 1;
  };
  expect(await inBild()).toBe(true);
  // Anfang: die Leiste folgt dem Marker nach links
  await id("verlauf-anfang").click();
  await ruhig();
  await expect.poll(() => spur.evaluate((e) => e.scrollLeft)).toBe(0);
  expect(await inBild()).toBe(true);
  // mit der Tastatur ans Ende: scrollt wieder
  await marker().focus();
  await s.seite.keyboard.press("End");
  await ruhig();
  await expect.poll(() => spur.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
  expect(await inBild()).toBe(true);
});

test("keine unbehandelten Fehler", async () => {
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
