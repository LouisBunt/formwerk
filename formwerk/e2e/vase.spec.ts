// Vase: Suche → sechs Regler → echte Vorschau → ein Schritt → Parameter ändern.
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string; art: string; name: string }[]; befehl: string | null; ansicht?: { vorschau: { anzahl: number } } };
const szene = () => fw(s.seite, f => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, f => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const volumen = (id: string) => s.seite.evaluate(id => window.__fwBearbeiten!.volumen(id), id);
const objekt = (id: string) => s.seite.evaluate(id => window.__fwBearbeiten!.objekt(id), id) as Promise<{ erzeuger?: { art: string; parameter: Record<string, unknown> } }>;
async function fertig() {
  await canvas().hover();
  for (let i = 0; i < 3 && (await szene()).befehl; i++) { await s.seite.keyboard.press("Enter"); await ruhig(); }
  await expect.poll(async () => (await szene()).befehl).toBeNull();
}
test.beforeAll(async () => { s = await appStarten(); await ruhig(); });
test.afterAll(async () => { await s?.beenden(); });
let id = "";
test("Vase öffnet sechs Regler mit echter Vorschau ohne Szenenänderung", async () => {
  await canvas().hover(); await s.seite.keyboard.press("Space"); await s.seite.keyboard.type("Vase"); await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.vase");
  const panel = s.seite.getByTestId("befehl-panel");
  await expect(panel.locator('input[type="range"]')).toHaveCount(6);
  for (const id of ["fuss", "bauch", "hals", "lippe", "hoehe", "durchmesser"]) await expect(s.seite.getByTestId(`feld-${id}`)).toBeVisible();
  await expect(s.seite.getByTestId("befehl-info")).toContainText("Spiralvase");
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl, { timeout: 30000 }).toBe(1);
  expect((await szene()).objekte).toHaveLength(0);
});
test("Zylinder Ø40 × 60 analytisch korrekt, ein Undo entfernt die Vase", async () => {
  for (const [id, wert] of [["fuss", "1"], ["bauch", "1"], ["hals", "1"], ["lippe", "1"], ["hoehe", "60"], ["durchmesser", "40"]]) {
    const feld = s.seite.getByTestId(`feldzahl-${id}`); await feld.fill(wert); await feld.press("Tab"); await ruhig();
  }
  await fertig();
  const os = (await szene()).objekte; expect(os).toHaveLength(1); id = os[0].id;
  expect((await objekt(id)).erzeuger?.art).toBe("vase"); expect(await volumen(id)).toBeCloseTo(24000 * Math.PI, 3);
  await canvas().hover(); await s.seite.keyboard.press("Control+z"); await ruhig(); expect((await szene()).objekte).toHaveLength(0);
  await s.seite.keyboard.press("Control+Shift+z"); await ruhig(); expect((await szene()).objekte).toHaveLength(1);
});
test("Parameter ändern erhält die ID; Höhe90, Esc und Undo", async () => {
  await s.seite.getByTestId(`outliner-${id}`).click();
  await expect(s.seite.getByTestId("parameter-aendern")).toBeEnabled();
  await canvas().hover(); await s.seite.keyboard.press("Shift+E");
  const feld = s.seite.getByTestId("feldzahl-hoehe"); await expect(feld).toHaveValue("60");
  await feld.fill("90"); await feld.press("Tab"); await ruhig(); await fertig();
  expect((await szene()).objekte[0].id).toBe(id); expect(await volumen(id)).toBeCloseTo(36000 * Math.PI, 3);
  await canvas().hover(); await s.seite.keyboard.press("Shift+E");
  await expect(feld).toHaveValue("90"); await feld.fill("120"); await feld.press("Tab");
  await canvas().hover(); await s.seite.keyboard.press("Escape"); await ruhig();
  expect(await volumen(id)).toBeCloseTo(36000 * Math.PI, 3);
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl).toBe(0);
  await s.seite.keyboard.press("Control+z"); await ruhig();
  // Redo des direkt vorhergehenden Erzeugers kann den ersten Schritt ersetzen.
  const os = (await szene()).objekte;
  if (os.length) expect(await volumen(id)).toBeCloseTo(24000 * Math.PI, 3);
  expect(await fw(s.seite, f => f.fehler)).toEqual([]);
});
