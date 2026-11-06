// Frei anordnbare Panels (1.0) in der echten App: Standard wie im Design, Ziehen am Kopf mit Andock-Vorschau (rechts,
// unten, als Reiter), schwebend lösen und Größe ziehen, Dock-Breite, Tastatur (Panel-Menü, Pfeiltasten am Rand),
// Einklappen/Schließen/Öffnen über Ansicht → Panels und die Befehlssuche, Fenster verkleinern (nichts fällt heraus),
// je Anordnung eigenes Layout, Persistenz nach Neustart (gleicher Nutzerordner) und „Panels zurücksetzen“.
//   npx vite build --outDir <scratch>/dist && FORMWERK_DIST=<scratch>/dist npx playwright test -c e2e/playwright.config.ts e2e/panels.spec.ts
import { _electron as electron, type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test.describe.configure({ mode: "serial" });

// Eigener Start mit festem Nutzerordner (e2e/app.ts legt je Start einen neuen an) – für den Neustart mit Einstellungen
const ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-panels-"));
let app: ElectronApplication;
let seite: Page;
async function starten() {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: ordner };
  delete env.VITE_DEV_SERVER_URL;
  delete env.FORMWERK_UI;
  app = await electron.launch({ args: [".", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ozone-platform=headless"], cwd: new URL("..", import.meta.url).pathname, env });
  seite = await app.firstWindow();
  await seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await seite.locator(".app2").waitFor();
  await groesse(1480, 900); // Maße des Designs (headless ist die Fenstergröße sonst Zufall)
}
async function groesse(b: number, h: number) {
  await app.evaluate(({ BrowserWindow }, [b, h]) => BrowserWindow.getAllWindows()[0].setContentSize(b, h), [b, h]);
  await seite.waitForFunction(([b, h]) => innerWidth === b && innerHeight === h, [b, h]);
  await seite.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // neu gezeichnet
}
const id = (t: string) => seite.getByTestId(t);
const kasten = async (sel: string) => (await seite.locator(sel).first().boundingBox())!;
const nah = (a: number, b: number, t = 2) => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThanOrEqual(t);
const gespeichert = () => seite.evaluate(() => JSON.parse(localStorage.getItem("formwerk.einstellungen") ?? "{}").oberflaeche?.layout ?? null);
const bild = (name: string) => seite.screenshot({ path: test.info().outputPath(`${name}.png`) });

// Zieht von (x0,y0) nach (x1,y1) in Schritten; `mitte` läuft kurz vor dem Loslassen (Vorschau prüfen)
async function ziehen(x0: number, y0: number, x1: number, y1: number, mitte?: () => Promise<void>) {
  await seite.mouse.move(x0, y0);
  await seite.mouse.down();
  await seite.mouse.move(x0 + 8, y0 + 4, { steps: 2 });
  await seite.mouse.move(x1, y1, { steps: 12 });
  if (mitte) await mitte();
  await seite.mouse.up();
}
async function kopfZiehen(panel: string, x1: number, y1: number, mitte?: () => Promise<void>) {
  const k = await kasten(`[data-testid="panel-kopf-${panel}"] .pnl-griff`);
  await ziehen(k.x + k.width / 2, k.y + k.height / 2, x1, y1, mitte);
}

test.beforeAll(async () => {
  await starten();
});
test.afterAll(async () => {
  await app?.close();
  rmSync(ordner, { recursive: true, force: true });
});

test("Standard (Werkstatt): Docks mit Köpfen, Maße wie im Design, Kopf zeigt Name und Zahl", async () => {
  await expect(seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkstatt");
  nah((await kasten(".ort-links")).width, 260);
  nah((await kasten(".ort-rechts")).width, 300);
  nah((await kasten(".verlauf")).height, 62);
  for (const p of ["szene", "eigenschaften", "verlauf"]) await expect(id(`panel-kopf-${p}`)).toBeVisible();
  await expect(id("panel-reiter-szene")).toContainText("Szene");
  await expect(id("panel-reiter-szene").locator(".zahl")).toHaveText("0");
  await expect(seite.locator(".sb-titel")).toBeHidden(); // der Kopf trägt den Titel
  expect(await gespeichert()).toBeNull(); // Standard wird nicht gespeichert
  await bild("panels-standard");
});

test("Ziehen: Verlauf an den rechten Rand (Vorschau), dann als Reiter zur Szene; die 3D-Ansicht wächst mit", async () => {
  const ansicht0 = await kasten(".ansicht2");
  await kopfZiehen("verlauf", ansicht0.x + ansicht0.width - 20, ansicht0.y + ansicht0.height / 2, async () => {
    await expect(id("panel-zug")).toHaveAttribute("data-ziel", "dock-rechts");
    await expect(id("panel-vorschau")).toBeVisible();
    await expect(id("panel-zone-links")).toBeAttached();
    await bild("panels-ziehen-vorschau");
  });
  await expect(id("panel-zug")).toHaveCount(0);
  await expect(seite.locator('.ort-rechts [data-testid="panel-verlauf"]')).toBeVisible();
  await expect(seite.locator(".ort-verlauf")).toHaveCount(0); // unten ist nichts mehr: keine Zeile
  await expect.poll(async () => (await kasten(".ansicht2")).height).toBeGreaterThan(ansicht0.height + 50);
  // Reiter: Verlauf auf den Kopf der Szene
  const sz = await kasten('[data-testid="panel-kopf-szene"]');
  const r = await kasten('[data-testid="panel-reiter-verlauf"]');
  await ziehen(r.x + r.width / 2, r.y + r.height / 2, sz.x + sz.width / 2, sz.y + sz.height / 2, async () => {
    await expect(id("panel-zug")).toHaveAttribute("data-ziel", "reiter");
  });
  const gruppe = seite.locator('.ort-links .pnl[data-gruppe="szene verlauf"]');
  await expect(gruppe).toBeVisible();
  await expect(gruppe.locator('[role="tab"]')).toHaveCount(2);
  await expect(id("panel-reiter-verlauf")).toHaveAttribute("aria-selected", "true");
  await expect(gruppe.locator(".verlauf")).toBeVisible();
  await id("panel-reiter-szene").click();
  await expect(id("panel-reiter-szene")).toHaveAttribute("aria-selected", "true");
  await expect(gruppe.locator(".szenenbaum")).toBeVisible();
  await expect(gruppe.locator(".verlauf")).toHaveCount(0);
  // Pfeiltasten wechseln den Reiter
  await id("panel-reiter-szene").focus();
  await seite.keyboard.press("ArrowRight");
  await expect(id("panel-reiter-verlauf")).toHaveAttribute("aria-selected", "true");
  const l = await gespeichert();
  expect(l.v).toBe(3);
  expect(l.daten.panels.werkstatt.links.gruppen[0].panels).toEqual(["szene", "verlauf"]);
  await bild("panels-reiter");
});

test("Unten andocken per Ziehen, Höhe am Rand ziehen; Dock-Breite links mit Maus und Pfeiltasten", async () => {
  // Eigenschaften nach unten
  const a = await kasten(".ansicht2");
  await kopfZiehen("eigenschaften", a.x + a.width / 2, a.y + a.height - 10, async () => {
    await expect(id("panel-zug")).toHaveAttribute("data-ziel", "dock-unten");
  });
  await expect(seite.locator('.ort-verlauf [data-testid="panel-eigenschaften"]')).toBeVisible();
  await expect(seite.locator(".ort-rechts")).toHaveCount(0);
  const h0 = (await kasten(".ort-verlauf")).height;
  nah(h0, 220, 3); // Standardhöhe für andere Panels als den Verlauf
  const g = await kasten('[data-testid="dock-griff-unten"]');
  await ziehen(g.x + g.width / 2, g.y + 2, g.x + g.width / 2, g.y + 2 - 60);
  await expect.poll(async () => (await kasten(".ort-verlauf")).height).toBeGreaterThan(h0 + 50);
  // Breite links: ziehen +80 px, dann zwei Pfeiltasten zurück
  const b0 = (await kasten(".ort-links")).width;
  const gl = await kasten('[data-testid="dock-griff-links"]');
  await ziehen(gl.x + 2, gl.y + 200, gl.x + 2 + 80, gl.y + 200);
  await expect.poll(async () => (await kasten(".ort-links")).width).toBeGreaterThan(b0 + 70);
  const b1 = (await kasten(".ort-links")).width;
  await id("dock-griff-links").focus();
  await seite.keyboard.press("ArrowLeft");
  await seite.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await kasten(".ort-links")).width).toBeLessThan(b1 - 28);
  // Mindestbreite: weit nach links gezogen bleibt die Spalte bei 180 px
  const gl2 = await kasten('[data-testid="dock-griff-links"]');
  await ziehen(gl2.x + 2, gl2.y + 200, 20, gl2.y + 200);
  await expect.poll(async () => (await kasten(".ort-links")).width).toBe(180);
});

test("Schwebend lösen: Panel ins Freie ziehen, an der Ecke größer ziehen, verschieben; Fenster verkleinern – nichts fällt heraus", async () => {
  const a = await kasten(".ansicht2");
  await kopfZiehen("eigenschaften", a.x + a.width / 2, a.y + a.height / 2 - 40, async () => {
    await expect(id("panel-zug")).toHaveAttribute("data-ziel", "schwebend");
  });
  const p = seite.locator('.pnl.schwebend[data-panel="eigenschaften"]');
  await expect(p).toBeVisible();
  await expect(p.locator(".eigenschaften")).toBeVisible();
  const r0 = (await p.boundingBox())!;
  const e = await kasten('[data-testid="pnl-ecke"]');
  await ziehen(e.x + 7, e.y + 7, e.x + 7 + 60, e.y + 7 + 40);
  await expect.poll(async () => (await p.boundingBox())!.width).toBeGreaterThan(r0.width + 50);
  // Weit nach rechts unten verschieben: bleibt im Fenster
  const fb = await seite.evaluate(() => ({ b: innerWidth, h: innerHeight }));
  const k = await kasten('.pnl.schwebend [data-testid="panel-kopf-eigenschaften"] .pnl-griff');
  await ziehen(k.x + 4, k.y + 4, fb.b - 200, fb.h - 140); // außerhalb der Andock-Zonen, das Panel ragte über den Rand
  await expect(p).toBeVisible();
  let r = (await p.boundingBox())!;
  expect(r.x + r.width).toBeLessThanOrEqual(fb.b + 1);
  expect(r.y + r.height).toBeLessThanOrEqual(fb.h + 1);
  // Fenster verkleinern: schwebendes Panel und Docks passen sich an
  await groesse(1180, 700);
  const fk = await seite.evaluate(() => ({ b: innerWidth, h: innerHeight }));
  await expect.poll(async () => { const x = (await p.boundingBox())!; return x.x + x.width <= fk.b + 1 && x.y + x.height <= fk.h + 1 && x.x >= 0 && x.y >= 0; }).toBe(true);
  r = (await p.boundingBox())!;
  const ans = await kasten(".ansicht2");
  expect(ans.width).toBeGreaterThanOrEqual(359);
  await groesse(1480, 900);
  await bild("panels-schwebend");
  void r;
});

test("Tastatur: Panel-Menü im Kopf – nach links/rechts/unten/schwebend, Esc schließt, Fokus bleibt am Panel", async () => {
  await id("panel-menue-knopf-eigenschaften").focus();
  await seite.keyboard.press("Enter");
  await expect(id("panel-menue")).toBeVisible();
  await expect(id("panel-menue-schwebend")).toBeDisabled(); // ist schon schwebend
  await seite.keyboard.press("Escape");
  await expect(id("panel-menue")).toHaveCount(0);
  await expect(id("panel-menue-knopf-eigenschaften")).toBeFocused();
  // Mit Pfeiltasten auf „Nach rechts andocken“
  await seite.keyboard.press("Enter");
  await expect(id("panel-menue-links")).toBeFocused();
  await seite.keyboard.press("ArrowDown");
  await expect(id("panel-menue-rechts")).toBeFocused();
  await seite.keyboard.press("Enter");
  await expect(seite.locator('.ort-rechts [data-testid="panel-eigenschaften"]')).toBeVisible();
  await expect(id("panel-menue-knopf-eigenschaften")).toBeFocused();
  // Szene (mit Verlauf als Reiter): nur das aktive Panel geht – Verlauf nach unten
  await id("panel-reiter-verlauf").click();
  await id("panel-menue-knopf-verlauf").click();
  await id("panel-menue-unten").click();
  await expect(seite.locator('.ort-verlauf [data-testid="panel-verlauf"]')).toBeVisible();
  await expect(seite.locator('.ort-links .pnl[data-gruppe="szene"]')).toBeVisible();
  // Als Reiter über das Menü
  await id("panel-menue-knopf-verlauf").click();
  await id("panel-menue-reiter-eigenschaften").click();
  await expect(seite.locator('.ort-rechts .pnl[data-gruppe="eigenschaften verlauf"]')).toBeVisible();
});

test("Einklappen, Schließen und wieder öffnen über Ansicht → Panels und die Befehlssuche", async () => {
  await id("panel-einklappen-szene").click();
  await expect(seite.locator('.pnl[data-panel="szene"]')).toHaveClass(/eingeklappt/);
  await expect(seite.locator('.pnl[data-panel="szene"] .pnl-inhalt')).toHaveCount(0);
  await id("panel-einklappen-szene").click();
  await expect(seite.locator('.pnl[data-panel="szene"] .szenenbaum')).toBeVisible();
  // Schließen
  await id("panel-schliessen-szene").click();
  await expect(id("panel-szene")).toHaveCount(0);
  await expect(seite.locator(".ort-links")).toHaveCount(0); // Dock leer: die Spalte fällt weg
  // Ansicht → Panels: Haken zeigt den Stand, Klick öffnet wieder (am Standardplatz links)
  await id("menue-ansicht").click();
  await id("menue-eintrag-panels").click();
  await expect(id("menue-eintrag-panel-szene")).toHaveAttribute("aria-checked", "false");
  await expect(id("menue-eintrag-panel-eigenschaften")).toHaveAttribute("aria-checked", "true");
  await id("menue-eintrag-panel-szene").click();
  await expect(seite.locator('.ort-links [data-testid="panel-szene"]')).toBeVisible();
  // Befehlssuche: „verlauf“ blendet den Verlauf aus und wieder ein
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press(" ");
  await expect(id("befehlssuche")).toBeVisible();
  await seite.keyboard.type("panel verlauf");
  await expect(id("suche-panel-verlauf")).toContainText("ausblenden");
  await id("suche-panel-verlauf").click();
  await expect(id("panel-verlauf")).toHaveCount(0);
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press(" ");
  await seite.keyboard.type("verlauf");
  await expect(id("suche-panel-verlauf")).toContainText("einblenden");
  await id("suche-panel-verlauf").click();
  // … am letzten Platz: als Reiter bei Eigenschaften (dorthin hat ihn der Test davor gelegt)
  await expect(seite.locator('.ort-rechts .pnl[data-gruppe="eigenschaften verlauf"]')).toBeVisible();
  // Zurück nach unten, wie die folgenden Tests es erwarten
  await id("panel-reiter-verlauf").click();
  await id("panel-menue-knopf-verlauf").click();
  await id("panel-menue-unten").click();
  await expect(seite.locator('.ort-verlauf [data-testid="panel-verlauf"]')).toBeVisible();
});

test("Je Anordnung ein eigenes Layout: Klassisch startet im Standard, Werkstatt behält seins", async () => {
  await seite.evaluate(() => window.__fw!.anordnungSetzen("klassisch"));
  await expect(seite.locator(".app2")).toHaveAttribute("data-anordnung", "klassisch");
  await expect(seite.locator('.ort-links [data-testid="panel-werkzeuge"]')).toBeVisible();
  await expect(id("panel-verlauf")).toHaveCount(0); // in Klassisch im Standard zu
  await id("menue-ansicht").click();
  await id("menue-eintrag-panels").click();
  await id("menue-eintrag-panel-verlauf").click();
  await expect(seite.locator('.ort-verlauf [data-testid="panel-verlauf"]')).toBeVisible();
  nah((await kasten(".verlauf")).height, 62);
  await bild("panels-klassisch");
  // Geführt: Standard mit den Spalten des Designs (320/340), eigene Köpfe
  await seite.evaluate(() => window.__fw!.anordnungSetzen("gefuehrt"));
  await expect(seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
  nah((await kasten(".ort-links")).width, 320);
  nah((await kasten(".ort-rechts")).width, 340);
  await expect(id("panel-reiter-szene")).toContainText("Deine Teile");
  await expect(id("panel-befehl")).toBeVisible(); // Exportieren steht immer darin
  await bild("panels-gefuehrt");
  await seite.evaluate(() => window.__fw!.anordnungSetzen("werkbank"));
  await expect(seite.locator(".pnl")).toHaveCount(0);
  await seite.evaluate(() => window.__fw!.anordnungSetzen("werkstatt"));
  await expect(seite.locator('.ort-rechts .pnl[data-gruppe="eigenschaften"]')).toBeVisible();
  nah((await kasten(".ort-links")).width, 180); // aus dem Zug an die Mindestbreite
});

test("Persistenz nach Neustart, dann „Panels zurücksetzen“ zurück auf den Standard", async () => {
  const vorher = await gespeichert();
  await app.close();
  await starten();
  expect(await gespeichert()).toEqual(vorher);
  await expect(seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkstatt");
  await expect(seite.locator('.ort-rechts .pnl[data-gruppe="eigenschaften"]')).toBeVisible();
  await expect(seite.locator('.ort-verlauf [data-testid="panel-verlauf"]')).toBeVisible();
  nah((await kasten(".ort-links")).width, 180);
  await bild("panels-nach-neustart");
  await id("menue-ansicht").click();
  await id("menue-eintrag-panels").click();
  await id("menue-eintrag-panels-zuruecksetzen").click();
  nah((await kasten(".ort-links")).width, 260);
  nah((await kasten(".ort-rechts")).width, 300);
  nah((await kasten(".verlauf")).height, 62);
  const l = await gespeichert();
  expect(l.daten.panels.werkstatt).toBeUndefined();
  expect(l.daten.panels.klassisch).toBeTruthy(); // die andere Anordnung behält ihr Layout
  expect(await seite.evaluate(() => window.__fw!.fehler)).toEqual([]);
});

test("Schwebende Gruppe mit Reitern: ein Reiter lässt sich herauslösen; ⋯ schaltet das Menü um; Rechtsklick ändert nichts", async () => {
  // Szene schwebend (Menü), Verlauf als Reiter dazu
  await id("panel-menue-knopf-szene").click();
  await expect(id("panel-menue")).toBeVisible();
  await id("panel-menue-knopf-szene").click(); // zweiter Klick schließt
  await expect(id("panel-menue")).toHaveCount(0);
  await id("panel-menue-knopf-szene").click();
  await id("panel-menue-schwebend").click();
  await expect(seite.locator('.pnl.schwebend[data-gruppe="szene"]')).toBeVisible();
  await id("panel-menue-knopf-verlauf").click();
  await id("panel-menue-reiter-szene").click();
  const gruppe = seite.locator('.pnl.schwebend[data-gruppe="szene verlauf"]');
  await expect(gruppe).toBeVisible();
  // Rechtsklick auf den Kopf: kein Zug, nichts gespeichert
  const vorher = await gespeichert();
  const k = await kasten('.pnl.schwebend .pnl-griff');
  await seite.mouse.click(k.x + 4, k.y + 4, { button: "right" });
  expect(await gespeichert()).toEqual(vorher);
  // Reiter „Verlauf“ herausziehen (ins Freie): nur er wird ein eigenes schwebendes Panel, die Gruppe bleibt stehen
  const g0 = (await gruppe.boundingBox())!;
  const r = await kasten('.pnl.schwebend [data-testid="panel-reiter-verlauf"]');
  const a = await kasten(".ansicht2");
  await ziehen(r.x + r.width / 2, r.y + r.height / 2, a.x + 120, a.y + 120, async () => {
    await expect(id("panel-zug")).toHaveAttribute("data-ziel", "schwebend");
    await expect(id("panel-vorschau")).toBeVisible(); // gestrichelte Landefläche
  });
  await expect(seite.locator(".pnl.schwebend")).toHaveCount(2);
  await expect(seite.locator('.pnl.schwebend[data-gruppe="szene"]')).toBeVisible();
  await expect(seite.locator('.pnl.schwebend[data-gruppe="verlauf"]')).toBeVisible();
  const g1 = (await seite.locator('.pnl.schwebend[data-gruppe="szene"]').boundingBox())!;
  nah(g1.x, g0.x);
  nah(g1.y, g0.y);
  // Zuletzt angefasst liegt oben
  const ebene = (gr: string) => seite.locator(`.pnl.schwebend[data-gruppe="${gr}"]`).evaluate((e) => Number(getComputedStyle(e).zIndex));
  expect(await ebene("verlauf")).toBeGreaterThan(await ebene("szene"));
  const ks = await kasten('.pnl.schwebend[data-gruppe="szene"] .pnl-griff');
  await seite.mouse.click(ks.x + 4, ks.y + 4);
  await expect.poll(async () => (await ebene("szene")) > (await ebene("verlauf"))).toBe(true);
  await bild("panels-zwei-schwebend");
  expect(await seite.evaluate(() => window.__fw!.fehler)).toEqual([]);
});
