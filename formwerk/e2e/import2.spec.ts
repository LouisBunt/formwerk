// Import aller Formate (Plan „Ideen 1–10“ §11, Paket F0-2) in der echten App: Datei per Ziehen und Ablegen (echtes
// drop-Ereignis mit DataTransfer, Hinweis beim Ziehen) und per Menü Datei → Importieren (Testmodus: Datei vorgegeben,
// sonst wie bei Louis mit dem kurzen Dialog). Dialog: „Ergibt 10 × 10 × 10 mm“, Einheit cm per Klick → 100 mm, Enter
// importiert; zwei Dateien auf einmal (STL + SVG) → je ein Dialog, je ein Verlaufsschritt. Privater Build:
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/import2.spec.ts
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Objekt = { id: string; art: string; name: string };
type Szene = { objekte: Objekt[]; auswahl: { objekte: string[] }; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const id = (x: string) => s.seite.getByTestId(x);
const b64 = (name: string) => readFileSync(new URL(`../scripts/daten/import/${name}`, import.meta.url)).toString("base64");

// Dateien wie aus dem Dateimanager ablegen: dragenter (Hinweis sichtbar), dann drop mit DataTransfer auf die Ansicht
async function ablegen(dateien: { name: string; b64: string }[]) {
  await s.seite.evaluate((dateien) => {
    const dt = new DataTransfer();
    for (const d of dateien) {
      const bin = atob(d.b64);
      const b = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
      dt.items.add(new File([b], d.name));
    }
    const ziel = document.querySelector(".ansicht2-canvas") ?? document.body;
    ziel.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
    (window as unknown as { __hinweis: boolean }).__hinweis = !!document.getElementById("fw-ablegen");
    ziel.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    ziel.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, dateien);
}

test.beforeAll(async () => {
  s = await appStarten();
  await s.seite.goto("app://bundle/formwerk2.html");
  await s.seite.waitForFunction(() => window.__fw !== undefined && window.__fwImportVorgeben !== undefined, null, { timeout: 30_000 });
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Ziehen und Ablegen: Hinweis beim Ziehen, Dialog mit „Ergibt 10 × 10 × 10 mm“, Einheit cm per Klick, Enter → Netzkörper 100 mm", async () => {
  await ablegen([{ name: "wuerfel-binaer.stl", b64: b64("wuerfel-binaer.stl") }]);
  expect(await s.seite.evaluate(() => (window as unknown as { __hinweis: boolean }).__hinweis)).toBe(true);
  await expect(s.seite.locator("#fw-ablegen")).toHaveCount(0); // nach dem Loslassen weg
  await expect(id("hinweis")).toContainText("wuerfel-binaer.stl");
  await expect(id("befehl-info")).toContainText("10 × 10 × 10 mm");
  await id("befehl-panel").getByTestId("liste-einheit").click(); // kompakte Gruppe: Ausklappliste öffnen
  await id("befehl-panel").getByTestId("wahl-einheit-cm").click();
  await expect(id("befehl-info")).toContainText("100 × 100 × 100 mm");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).objekte.length, { timeout: 20_000 }).toBe(1);
  await ruhig();
  const o = (await szene()).objekte[0];
  expect(o.art).toBe("netz");
  expect(o.name).toBe("wuerfel-binaer");
  await expect(s.seite.locator(".meldung2")).toContainText("1 Netzkörper");
  await expect(s.seite.locator(".meldung2")).toContainText("1.000.000 mm³");
  await s.seite.screenshot({ path: ".e2e-ergebnisse/import2-ablegen.png" });
});

test("Zwei Dateien auf einmal (STL + SVG): je Datei ein Dialog, je ein Verlaufsschritt; Strg+Z nimmt nur die SVG-Kurven zurück", async () => {
  const vorher = (await szene()).objekte.length;
  await ablegen([
    { name: "quader-ascii.stl", b64: b64("quader-ascii.stl") },
    { name: "formen.svg", b64: b64("formen.svg") },
  ]);
  await expect(id("hinweis")).toContainText("quader-ascii.stl");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Enter");
  await expect(id("hinweis")).toContainText("formen.svg");
  await expect(id("befehl-info")).toContainText("Kurven");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).objekte.length, { timeout: 20_000 }).toBe(vorher + 1 + 3);
  await ruhig();
  const sz = await szene();
  expect(sz.objekte.filter((o) => o.art === "kurve").length).toBe(3);
  await s.seite.keyboard.press("Control+z");
  await expect.poll(async () => (await szene()).objekte.length).toBe(vorher + 1);
});

test("Menü Datei → Importieren: Dialog, Enter → 3MF mit zwei Teilen als zwei Netzkörper", async () => {
  const vorher = (await szene()).objekte.length;
  await s.seite.evaluate((d) => window.__fwImportVorgeben!("zwei-teile.3mf", d, { dialog: true }), b64("zwei-teile.3mf"));
  await id("menue-datei").click();
  await id("menue-eintrag-datei.importieren").click();
  await expect(id("hinweis")).toContainText("zwei-teile.3mf");
  await expect(id("befehl-info")).toContainText("2 Teile");
  await expect(id("befehl-panel").getByTestId("wahl-teile-einzeln")).toHaveAttribute("aria-pressed", "true");
  await s.seite.screenshot({ path: ".e2e-ergebnisse/import2-dialog.png" });
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).objekte.length, { timeout: 20_000 }).toBe(vorher + 2);
  const neu = (await szene()).objekte.slice(-2);
  expect(neu.map((o) => o.name)).toEqual(["Klein", "Gross"]);
  expect(neu.every((o) => o.art === "netz")).toBe(true);
});

test("Kaputte Datei per Ablegen → Fehlermeldung, nichts geändert", async () => {
  const vorher = (await szene()).objekte.length;
  await ablegen([{ name: "kaputt.obj", b64: Buffer.from("v 0 0 0\n").toString("base64") }]);
  await expect(s.seite.locator(".meldung2")).toContainText("keine Flächen");
  expect((await szene()).objekte.length).toBe(vorher);
});
