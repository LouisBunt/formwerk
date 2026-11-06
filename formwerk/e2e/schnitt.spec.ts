// Schnittregler der Werkstatt (F14 B5): Quader 20 × 20 × 20, Schnitt bei Z = 10 → von oben die Schnittfläche in der
// Schnittfarbe, Klicks über dem Schnitt gehen durch, STL-Export und Fern-Bild bleiben ganz, ganz oben am Regler = aus.
//   npx vite build --outDir <scratch>/dist-f14 && FORMWERK_DIST=<scratch>/dist-f14 npx playwright test -c e2e/playwright.config.ts e2e/schnitt.spec.ts
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Schnitt = { z: number | null; deckel: number; bereich: { zMin: number; zMax: number } | null };
type Szene = { objekte: { id: string; art: string }[]; auswahl: { objekte: string[] }; befehl: string | null; ansicht: { schnitt?: Schnitt } | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const id = (t: string) => s.seite.getByTestId(t);
const schnitt = async () => (await szene()).ansicht!.schnitt!;

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function pixel(seite: Page, x: number, y: number): Promise<[number, number, number]> {
  const png = await seite.screenshot({ clip: { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1 } });
  return seite.evaluate(async (b64) => {
    const bild = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(1, 1).getContext("2d")!;
    c.drawImage(bild, 0, 0);
    const d = c.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]] as [number, number, number];
  }, png.toString("base64"));
}
const welt = (p: [number, number, number]) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p).then((q) => q!);
const abstand = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
async function klickWelt(p: [number, number, number]) {
  const q = await welt(p);
  await s.seite.mouse.move(q.x + 2, q.y + 2);
  await s.seite.mouse.move(q.x, q.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await ruhig();
}

test.beforeAll(async () => {
  s = await appStarten();
  await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1480, 900));
  await s.seite.waitForFunction(() => window.innerWidth === 1480);
  await ruhig();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(20, 20);
  await tippen(20);
  await ruhig();
  await s.seite.keyboard.press("Escape"); // Auswahl weg
  await ruhig();
  await s.seite.keyboard.press("Control+7"); // von oben
  await ruhig();
  await s.seite.waitForTimeout(600);
});
test.afterAll(async () => {
  await s?.beenden();
});

let oben: [number, number, number] = [0, 0, 0];

test("Werkstatt: der Regler steht rechts, Bereich 0 bis 20, ganz oben = aus, kein Etikett", async () => {
  await expect(id("schnittregler")).toBeVisible();
  await expect(id("schnitt-max")).toHaveText("20");
  await expect(id("schnitt-min")).toHaveText("0");
  await expect(id("schnitt-etikett")).toHaveCount(0);
  const sch = await schnitt();
  expect(sch.z).toBeNull();
  expect(sch.bereich).toEqual({ zMin: 0, zMax: 20 });
  const p = await welt([10, 10, 20]);
  oben = await pixel(s.seite, p.x, p.y); // die Oberseite des Quaders
  expect(oben[0] + oben[1] + oben[2]).toBeGreaterThan(300);
});

test("Schnitt bei Z = 10: von oben die Schnittfläche in der Schnittfarbe, Etikett mit dem Wert, ein Deckel", async () => {
  await s.seite.evaluate(() => window.__fw!.schnittSetzen(10));
  await ruhig();
  await expect.poll(async () => (await schnitt()).deckel).toBe(1);
  expect((await schnitt()).z).toBe(10);
  await s.seite.waitForTimeout(300);
  await expect(id("schnitt-etikett")).toContainText("Schnitt bei Z = 10,0 mm");
  const p = await welt([10, 10, 10]);
  const kappe = await pixel(s.seite, p.x, p.y);
  // Runde 2: Schnittfarbe #5a4cff – die Fläche ist blauviolett, deutlich anders als die helle Oberseite
  expect(abstand(kappe, oben)).toBeGreaterThan(60);
  expect(kappe[2]).toBeGreaterThan(kappe[0] + 40);
  // der Regler steht in der Mitte (ein Wert von etwa 500 von 1000)
  const wert = Number(await id("schnitt-regler").inputValue());
  expect(wert).toBeGreaterThan(450);
  expect(wert).toBeLessThan(550);
});

test("Klick auf die Schnittfläche trifft den Körper (Punkt auf der Schnittebene); von der Seite geht ein Klick über dem Schnitt durch", async () => {
  await klickWelt([10, 10, 10]);
  const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([q.id]);
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([]);
  await s.seite.keyboard.press("Control+1"); // von vorne: der obere Teil ist weg
  await ruhig();
  await s.seite.waitForTimeout(800);
  await klickWelt([10, 0, 15]); // über dem Schnitt: leer
  expect((await szene()).auswahl.objekte).toEqual([]);
  await klickWelt([10, 0, 5]); // darunter: der Körper
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([q.id]);
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Control+7");
  await ruhig();
  await s.seite.waitForTimeout(500);
});

test("Fern-Bild/Vorschaubild zeigen nie einen Schnitt; der Schnitt bleibt danach stehen", async () => {
  const bild = await s.seite.evaluate(() => window.__fw!.bildPunkt(200, 150, 400, 300));
  expect(bild).toBeTruthy();
  const p = await welt([10, 10, 10]);
  const kappe = await pixel(s.seite, p.x, p.y);
  // das Bild der Ansicht von oben in der Mitte: die helle Oberseite statt der Schnittfläche
  expect(abstand(bild!, oben)).toBeLessThan(60);
  expect(abstand(bild!, kappe)).toBeGreaterThan(60);
  expect((await schnitt()).z).toBe(10);
  expect((await schnitt()).deckel).toBe(1);
});

test("STL-Export bleibt ganz (8000 mm³), obwohl geschnitten wird", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+e");
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await s.seite.keyboard.press("f");
  await expect(s.seite.getByTestId("hinweis")).toContainText("als STL");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  let pfad = "";
  await expect
    .poll(async () => {
      const t = (await s.seite.locator(".meldung2").textContent().catch(() => "")) ?? "";
      pfad = /Gespeichert: (.+?\.stl)/.exec(t)?.[1] ?? "";
      return pfad;
    })
    .not.toBe("");
  const d = readFileSync(pfad);
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const nT = dv.getUint32(80, true);
  let v = 0;
  let zMax = -Infinity;
  for (let i = 0; i < nT; i++) {
    const f = (j: number) => dv.getFloat32(84 + 50 * i + 4 * j, true);
    const p = [3, 6, 9].map((j) => [f(j), f(j + 1), f(j + 2)]);
    for (const q of p) zMax = Math.max(zMax, q[2]);
    v += (p[0][0] * (p[1][1] * p[2][2] - p[1][2] * p[2][1]) - p[0][1] * (p[1][0] * p[2][2] - p[1][2] * p[2][0]) + p[0][2] * (p[1][0] * p[2][1] - p[1][1] * p[2][0])) / 6;
  }
  expect(v).toBeCloseTo(8000, 2);
  expect(zMax).toBeCloseTo(20, 5);
});

test("Etikett: Wert tippen (Komma), Regler ganz oben = aus, Menü „Schnitt“ schaltet ein und aus", async () => {
  await id("schnitt-etikett").click();
  await id("schnitt-feld").fill("7,5");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await schnitt()).z).toBe(7.5);
  await expect(id("schnitt-etikett")).toContainText("7,5 mm");
  // ganz oben am Regler: aus (range-Eingabe wie ein Ziehen bis zum Anschlag)
  await id("schnitt-regler").evaluate((e: HTMLInputElement) => {
    e.value = "1000";
    e.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect.poll(async () => (await schnitt()).z).toBeNull();
  await expect(id("schnitt-etikett")).toHaveCount(0);
  // die Suche: „Schnitt“ schaltet ihn wieder ein (auf der letzten Höhe, auf den Fangschritt gerastet: 8), noch einmal aus
  for (const erwartet of [8, null]) {
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Space");
    await s.seite.keyboard.type("schnitt");
    const zeile = s.seite.locator(".suche-zeile").filter({ has: s.seite.locator(".s-name", { hasText: /^Schnitt$/ }) });
    await expect(zeile).toBeVisible();
    await zeile.click();
    await expect.poll(async () => (await schnitt()).z).toBe(erwartet);
  }
});

test("Eine andere Anordnung zeigt den Schnitt weiter (der Regler schwebt), ohne Schnitt ist er dort weg", async () => {
  await s.seite.evaluate(() => window.__fw!.schnittSetzen(12));
  await expect.poll(async () => (await schnitt()).z).toBe(12);
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("klassisch"));
  await expect(id("schnittregler")).toBeVisible(); // schwebender Regler bei eingeschaltetem Schnitt
  await expect(id("schnitt-etikett")).toBeVisible();
  expect((await schnitt()).z).toBe(12);
  await s.seite.evaluate(() => window.__fw!.schnittSetzen(null));
  await expect(id("schnittregler")).toHaveCount(0); // Klassisch hat ihn nicht fest
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("werkstatt"));
  await expect(id("schnittregler")).toBeVisible();
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
