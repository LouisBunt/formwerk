// 1.1 Reste in der echten App: Messen (M) Punkt + Fläche mit echter Maus, das Panel „Messen“ (Messwert, gemerktes Maß,
// frei anordnbar) und die Vorschlagsleiste in „Klassisch“ bei 1280 × 720 (eine Zeile im Fenster, Überlauf hinter „+N“,
// die 3D-Fläche springt beim Befehlsstart nicht). Die Rechnung prüfen scripts/pushpull-test.ts und panels-test.ts.
//   npx vite build --outDir <scratch>/dist && FORMWERK_DIST=<scratch>/dist npx playwright test -c e2e/playwright.config.ts e2e/reste.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, klassisch, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type V3 = [number, number, number];
type Szene = { objekte: { id: string; art: string; name: string }[]; befehl: string | null; hinweis: string | null; auswahl?: { objekte: string[] } };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const id = (t: string) => s.seite.getByTestId(t);

async function befehl(name: string, befehlId: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(name);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(befehlId);
}
// Quader mit Ecke (x, y) auf dem Boden, alles getippt
async function quader(x: number, y: number, b: number, t: number, h: number) {
  await befehl("quader", "koerper.quader");
  for (const [w, taste] of [[x, "Tab"], [y, "Enter"], [b, "Tab"], [t, "Enter"], [h, "Enter"]] as const) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(taste);
  }
  await ruhig();
  return (await szene()).objekte.at(-1)!;
}
async function zeigen(p: { x: number; y: number }) {
  await s.seite.mouse.move(p.x + 2, p.y + 1);
  await s.seite.mouse.move(p.x, p.y);
}
async function klicken(p: { x: number; y: number }) {
  await zeigen(p);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
}
// Bildpunkt `px` Pixel von der Ecke `ecke` in Richtung `innen`
async function nebenEcke(ecke: V3, innen: V3, px = 4) {
  const a = await bild(ecke), b = await bild(innen);
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: a.x + ((b.x - a.x) / l) * px, y: a.y + ((b.y - a.y) / l) * px };
}

let q: Szene["objekte"][number];

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  q = await quader(0, 0, 40, 20, 10);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("f"); // Ansicht auf die Auswahl
  await ruhig();
  await s.seite.keyboard.press("Escape");
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Messen Punkt + Fläche: Ecke (0, 0, 10), dann die rechte Seite → 40 mm; Panel Messen zeigt den Wert, a merkt das Maß im Panel", async () => {
  await expect(id("messen-panel")).toHaveCount(0); // ohne Messwert und ohne Maß belegt es keinen Platz
  await befehl("messen", "messen.abstand");
  await zeigen(await nebenEcke([0, 0, 10], [20, 10, 10]));
  await expect(id("fang-symbol")).toHaveAttribute("data-art", "Ecke");
  await klicken(await nebenEcke([0, 0, 10], [20, 10, 10]));
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Zweiten Punkt oder eine Fläche");
  await klicken(await bild([40, 10, 6]));
  await expect.poll(async () => (await szene()).hinweis ?? "").toMatch(/^Abstand 40 mm\s+·\s+Punkt–Fläche/);
  await expect(id("messen-wert")).toContainText("Abstand 40 mm");
  await expect(id("messen-panel").locator("xpath=ancestor::*[@data-dock]")).toHaveAttribute("data-dock", "rechts");
  await s.seite.keyboard.press("a");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const mass = (await szene()).objekte.find((o) => o.art === "mass")!;
  expect(mass).toBeTruthy();
  const zeile = id(`messen-mass-${mass.id}`);
  await expect(zeile).toContainText("40 mm");
  await zeile.click();
  await expect.poll(async () => (await szene()).auswahl?.objekte ?? []).toEqual([mass.id]);
  await s.seite.screenshot({ path: new URL("../.e2e-ergebnisse/reste-messen-panel.png", import.meta.url).pathname });
  // ausblenden: der Wert geht, das Maß bleibt
  await id("messen-wert-weg").click();
  await expect(id("messen-wert")).toHaveCount(0);
  await expect(zeile).toBeVisible();
});

test("Klassisch 1280 × 720: Vorschläge zur Auswahl bleiben eine Zeile im Fenster, der Rest hinter „+N“; die 3D-Fläche springt beim Befehlsstart nicht", async () => {
  await klassisch(s.seite);
  await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 720));
  await s.seite.waitForFunction(() => window.innerWidth === 1280 && window.innerHeight === 720);
  // den Quader wählen: die Leiste schlägt vor, was zu einem Körper passt
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [q.id]);
  await ruhig();
  const leiste = id("kontextleiste");
  await expect(leiste).toContainText("Passt zur Auswahl");
  const l = (await leiste.boundingBox())!;
  expect(l.x + l.width).toBeLessThanOrEqual(1280);
  for (const k of await leiste.locator(":scope > .vorschlag, :scope > .ausklapp > .vorschlag").all()) {
    const b = (await k.boundingBox())!;
    expect(b.x + b.width, await k.innerText()).toBeLessThanOrEqual(l.x + l.width + 0.5);
    expect(b.y + b.height).toBeLessThanOrEqual(l.y + l.height + 0.5); // eine Zeile
  }
  const ansicht = (await s.seite.locator(".ansicht2-canvas").boundingBox())!;
  await s.seite.screenshot({ path: new URL("../.e2e-ergebnisse/reste-vorschlaege-1280.png", import.meta.url).pathname });
  // ein Vorschlag aus dem Überlauf (falls es ihn gibt), sonst der letzte sichtbare: der Befehl startet, die Ansicht bleibt
  const mehr = id("vorschlaege-mehr");
  if (await mehr.count()) {
    await mehr.click();
    await expect(id("vorschlaege-liste")).toBeVisible();
    const liste = (await id("vorschlaege-liste").boundingBox())!;
    expect(liste.x + liste.width).toBeLessThanOrEqual(1280);
    await s.seite.keyboard.press("Escape"); // Esc schließt zuerst die Liste, die Auswahl bleibt
    await expect(id("vorschlaege-liste")).toHaveCount(0);
    expect((await szene()).auswahl?.objekte).toEqual([q.id]);
    await mehr.click();
    await id("vorschlaege-liste").locator("button:not([disabled])").first().click();
  } else await leiste.locator(":scope > .vorschlag:not([disabled])").last().click();
  await expect.poll(async () => (await szene()).befehl).not.toBeNull();
  await expect.poll(async () => (await s.seite.locator(".ansicht2-canvas").boundingBox())!.y).toBe(ansicht.y);
  expect((await s.seite.locator(".ansicht2-canvas").boundingBox())!.height).toBe(ansicht.height);
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1480, 900));
});
