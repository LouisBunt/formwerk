// Ansicht (F13 A1) in der echten App: Strg+5 wechselt auf die Ortho-Kamera (und zurück), Ansicht → Raster blendet die
// Rasterlinien aus (die Achsen bleiben), H blendet den gewählten Quader aus (ein Verlaufsschritt), Alt+H zeigt alles
// wieder, das Lineal zeigt in der Ansicht von oben die Marke „10“ (cm) genau über der Linie x = 100 mm (± 1 px).
// Die Mathe dazu prüft scripts/raster-test.ts (rein).
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/ansicht.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = {
  objekte: { id: string; art: string; sichtbar: boolean }[];
  auswahl: { objekte: string[] };
  befehl: string | null;
  ansicht: { raster?: { linien: boolean; achsen: boolean; schritt: number }; ortho?: boolean } | null;
};
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const kamera = () => fw(s.seite, (f) => f.kamera());
const id = (t: string) => s.seite.getByTestId(t);

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function taste(t: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press(t);
  await ruhig();
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  // Quader 120 × 20 × 5 ab dem Ursprung – x = 100 liegt darin
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(120, 20);
  await tippen(5);
  await ruhig();
  expect((await szene()).auswahl.objekte).toHaveLength(1);
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Strg+5: Ortho an (Ziel bleibt), noch einmal: Perspektive", async () => {
  const vorher = (await kamera())!;
  expect(vorher.ortho).toBe(false);
  await taste("Control+5");
  const k = (await kamera())!;
  expect(k.ortho).toBe(true);
  expect((await szene()).ansicht?.ortho).toBe(true);
  // Ziel und Blickrichtung bleiben; der Maßstab am Ziel auch (gleichwertiger Abstand)
  for (let i = 0; i < 3; i++) expect(Math.abs(k.ziel[i] - vorher.ziel[i])).toBeLessThan(1e-6);
  const d = (p: number[], z: number[]) => Math.hypot(p[0] - z[0], p[1] - z[1], p[2] - z[2]);
  expect(Math.abs(d(k.position, k.ziel) - d(vorher.position, vorher.ziel))).toBeLessThan(1e-6 * d(vorher.position, vorher.ziel));
  await taste("Control+5");
  expect((await kamera())!.ortho).toBe(false);
});

test("Ansicht → Raster: Linien aus, Achsen bleiben; wieder an", async () => {
  expect((await szene()).ansicht?.raster).toMatchObject({ linien: true, achsen: true });
  await id("menue-ansicht").click();
  await id("menue-eintrag-ansicht.raster").click();
  await expect.poll(async () => (await szene()).ansicht?.raster).toMatchObject({ linien: false, achsen: true });
  await id("menue-ansicht").click();
  await id("menue-eintrag-ansicht.raster").click();
  await expect.poll(async () => (await szene()).ansicht?.raster).toMatchObject({ linien: true, achsen: true });
  await expect(id("raster-status")).toContainText(/Raster (1|10) cm|Raster 1 m/);
});

test("H blendet den gewählten Quader aus (ein Schritt, Auswahl weg), Alt+H zeigt ihn wieder", async () => {
  const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
  await taste("h");
  await expect.poll(async () => (await szene()).objekte.find((o) => o.id === q.id)?.sichtbar).toBe(false);
  expect((await szene()).auswahl.objekte).toEqual([]);
  await expect(id("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Ausblenden (1)");
  // Ohne Auswahl: Meldung, kein Schritt
  await taste("h");
  await expect(s.seite.locator(".meldung2")).toContainText("Erst etwas auswählen");
  await expect(id("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Ausblenden (1)");
  await taste("Alt+h");
  await expect.poll(async () => (await szene()).objekte.find((o) => o.id === q.id)?.sichtbar).toBe(true);
  await expect(id("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Alles einblenden");
});

test("Lineal: Ansicht von oben – die Marke „10“ steht über der Linie x = 100 mm (± 1 px)", async () => {
  await taste("Control+7");
  await expect(id("lineal-oben")).toBeVisible();
  expect(await id("lineal-oben").getAttribute("data-achse")).toBe("X");
  const marke = id("lineal-oben").locator('.l-marke[data-v="100"]');
  await expect(marke).toHaveCount(1);
  await expect(marke).toHaveText("10");
  const pos = Number(await marke.getAttribute("data-pos"));
  const links = await s.seite.locator(".ansicht2").evaluate((e) => e.getBoundingClientRect().left);
  const linie = (await s.seite.evaluate(() => window.__fw!.welt2bild([100, 10, 0])))!;
  expect(Math.abs(links + pos - linie.x)).toBeLessThanOrEqual(1);
  await expect(s.seite.locator(".lineal-ecke")).toHaveText("cm");
  // Linkes Lineal: Y
  expect(await id("lineal-links").getAttribute("data-achse")).toBe("Y");
});
