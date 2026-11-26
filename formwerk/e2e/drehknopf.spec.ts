// Drehknopf-Fabrik in der echten App, nur mit Tasten:
// K, „15 ⇥ 16 ⏎“, Enter legt EINEN „Drehknopf 1“ an (Vorschau vorher sichtbar); K auf dem gewählten Knopf
// bearbeitet ihn mit gleicher Id, Strg+Z nimmt Anlage und Nachjustieren zusammen zurück (Regler-Redo); W schaltet die Welle, Esc
// bricht ohne Reste ab. Seit 0.8.6 (druckerfrei) ohne Wellenprobe: die Suche findet sie nicht mehr, die Zugabe steht als
// Feld (Startwert 0,2) im Abschnitt „Zugaben“.
// Sollwerte (Volumen, Hülle, Serie) prüft scripts/drehknopf-test.ts; hier geht es um Tasten.
// Seit 1.2 ist der Drehknopf ein mitgeliefertes Zell-Plugin (plugins/drehknopf): Befehl und Taste K gibt
// es erst, wenn seine Zelle läuft – der Test wartet darauf, bevor er K drückt.
// Mit eigenem Build:
//   npx vite build --outDir /tmp/…/dist-drehknopf && FORMWERK_DIST=/tmp/…/dist-drehknopf npx playwright test -c e2e/playwright.config.ts e2e/drehknopf.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Objekt = { id: string; art: string; name: string; handle: number | null };
type Szene = { objekte: Objekt[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null; darstellung: string[] };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const knoepfe = async () => (await szene()).objekte.filter((o) => o.name.startsWith("Drehknopf"));

test.beforeAll(async () => {
  s = await appStarten();
  await expect.poll(() => s.seite.evaluate(() => !!window.__fwZelle!.zustand("drehknopf")?.verbunden), { timeout: 30_000 }).toBe(true);
  await ruhig();
});

test.afterAll(async () => {
  await s?.beenden();
});

test("K, 15 ⇥ 16 ⏎, Enter: EIN „Drehknopf 1“; K auf dem Knopf bearbeitet ihn (gleiche Id); Strg+Z / Strg+Umschalt+Z", async () => {
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("k");
  await ruhig();
  expect((await szene()).befehl).toBe("bauteile.drehknopf");
  expect((await szene()).hinweis).toContain("Drehknopf");
  await s.seite.keyboard.type("15");
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type("16");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect(s.seite.getByTestId("abgelehnt")).toHaveCount(0);
  await s.seite.keyboard.press("Enter"); // fertig
  await ruhig();
  const [knopf] = await knoepfe();
  expect((await knoepfe()).map((o) => o.name)).toEqual(["Drehknopf 1"]);
  expect((await szene()).befehl).toBeNull();
  expect((await szene()).auswahl.objekte).toEqual([knopf.id]);

  // Einstieg (a): gewählter Knopf + K → bearbeiten, Ø 18
  await s.seite.keyboard.press("k");
  await ruhig();
  expect((await szene()).befehl).toBe("bauteile.drehknopf");
  await s.seite.keyboard.type("18");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const nachher = await knoepfe();
  expect(nachher.map((o) => o.id)).toEqual([knopf.id]);
  expect(nachher[0].handle).not.toBe(knopf.handle);

  // Regler-Redo: das Nachjustieren direkt nach dem Anlegen ersetzt dessen Schritt – EIN Strg+Z nimmt beides
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(await knoepfe()).toHaveLength(0);
  await s.seite.keyboard.press("Control+Shift+z");
  await ruhig();
  expect((await knoepfe()).map((o) => [o.id, o.handle])).toEqual([[knopf.id, nachher[0].handle]]);
});

test("Ablehnung mit Grund (Ø 7 zu klein), W schaltet die Welle, Esc ohne Reste", async () => {
  const vorher = (await szene()).objekte.length;
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("k");
  await ruhig();
  await s.seite.keyboard.type("7");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect(s.seite.getByTestId("abgelehnt")).toContainText("zu klein");
  await s.seite.keyboard.press("w"); // D 6 → Rändel 18
  await ruhig();
  await expect(s.seite.getByTestId("abgelehnt")).toHaveCount(0);
  await s.seite.keyboard.press("Escape");
  await ruhig();
  expect((await szene()).objekte.length).toBe(vorher);
  expect((await szene()).befehl).toBeNull();
});

test("Keine Wellenprobe in der Suche; die Zugabe ist ein Feld mit Startwert 0,2 (Abschnitt „Zugaben“)", async () => {
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("wellenprobe");
  await expect(s.seite.getByTestId("befehlssuche")).toBeVisible();
  await expect(s.seite.getByTestId("befehlssuche").locator(".suche-zeile", { hasText: "Wellenprobe" })).toHaveCount(0);
  await s.seite.keyboard.press("Escape");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("k");
  await expect.poll(async () => (await szene()).befehl).toBe("bauteile.drehknopf");
  await ruhig();
  const klappe = s.seite.getByTestId("abschnitt-klappe-Zugaben");
  if ((await klappe.getAttribute("aria-expanded")) !== "true") await klappe.click();
  await expect(s.seite.getByTestId("startwert-zugabe")).toContainText("Startwert 0,2");
  await s.seite.keyboard.press("Escape");
  await ruhig();
  expect((await szene()).befehl).toBeNull();
});
