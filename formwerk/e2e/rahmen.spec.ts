// App-Rahmen in der echten App: Menüleiste per Maus und Tastatur (Alt, Pfeile, Esc), Datei → Neu
// zeigt das Startfenster (Leere Szene, Esc), Einstellungen (Strg+,) wirken sofort – Thema, Einheit in der Statusleiste,
// Tastenkürzel umbelegen – und bleiben über ein Neuladen erhalten. Im Testmodus öffnet sich das Startfenster nicht
// von selbst (sonst stünde es in jedem anderen E2E-Test im Weg).
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

let s: Sitzung;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const id = (x: string) => s.seite.getByTestId(x);
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<{ objekte: unknown[]; befehl: string | null; hinweis: string | null }>;

test.beforeAll(async () => {
  s = await appStarten();
  await s.seite.goto("app://bundle/formwerk2.html");
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Testmodus: kein Startfenster beim Start; Menüleiste mit Datei, Bearbeiten, Ansicht, Hilfe", async () => {
  await expect(id("startfenster")).toHaveCount(0);
  for (const m of ["datei", "bearbeiten", "ansicht", "hilfe"]) await expect(id(`menue-${m}`)).toBeVisible();
});

test("Menü per Maus: Datei zeigt Einträge mit Kürzeln, Hover wechselt das Menü, Klick daneben schließt", async () => {
  await id("menue-datei").click();
  const liste = id("menue-liste-datei");
  await expect(liste).toBeVisible();
  await expect(id("menue-eintrag-datei.speichern")).toContainText("Strg+S");
  await expect(id("menue-eintrag-datei.importieren")).toContainText("Strg+I");
  await expect(id("menue-eintrag-app.einstellungen")).toContainText("Strg+,");
  await id("menue-ansicht").hover();
  await expect(id("menue-liste-ansicht")).toBeVisible();
  await expect(liste).toHaveCount(0);
  await s.seite.mouse.click(700, 500); // in die Ansicht
  await expect(id("menue-liste-ansicht")).toHaveCount(0);
});

test("Menü per Tastatur: Alt öffnet Datei, → wechselt, ↓ + Enter löst aus, Esc schließt", async () => {
  await s.seite.keyboard.press("Alt");
  await expect(id("menue-liste-datei")).toBeVisible();
  await s.seite.keyboard.press("ArrowRight");
  await expect(id("menue-liste-bearbeiten")).toBeVisible();
  await s.seite.keyboard.press("Escape");
  await expect(id("menue-liste-bearbeiten")).toHaveCount(0);
  // Hilfe → „Über Formwerk“ per Tastatur: Alt, ← (rundum zu Hilfe), End, Enter
  await s.seite.keyboard.press("Alt");
  await s.seite.keyboard.press("ArrowLeft");
  await expect(id("menue-liste-hilfe")).toBeVisible();
  await s.seite.keyboard.press("End");
  await s.seite.keyboard.press("Enter");
  await expect(id("ueber-fenster")).toBeVisible();
  // Nativer Kern mit Bau-Kennung (native/kern2/kennung.mjs): „Über“ nennt sie – für Fehlerberichte
  const kennung = await s.seite.evaluate(() => window.formwerkKernKennung ?? null);
  if (kennung) await expect(id("ueber-kern")).toContainText(`Bau ${kennung}`);
  else await expect(id("ueber-kern")).not.toContainText("Bau");
  // „Über“ sagt, ob die Chromium-Sandbox fehlt – so, wie Electron gestartet ist (Playwright hängt unter Linux ohne
  // chromiumSandbox selbst --no-sandbox an)
  const ohneSandbox = await s.app.evaluate(({ app }) => app.commandLine.hasSwitch("no-sandbox") || process.env.ELECTRON_DISABLE_SANDBOX !== undefined);
  if (ohneSandbox) await expect(id("ueber-sandbox")).toContainText("ohne Chromium-Sandbox");
  else await expect(id("ueber-sandbox")).toHaveCount(0);
  await s.seite.keyboard.press("Escape");
  await expect(id("ueber-fenster")).toHaveCount(0);
});

test("Datei → Neu zeigt das Startfenster; Leere Szene leert, Esc gibt ebenfalls die leere Szene", async () => {
  // Ein Quader in der Szene, gespeichert ist nichts – „Nicht speichern“ in der Nachfrage
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  for (const [werte, weiter] of [[["0", "0"], "Gegenecke"], [["20", "20"], "Höhe"], [["10"], ""]] as const) {
    for (const [i, w] of werte.entries()) {
      if (i) await s.seite.keyboard.press("Tab");
      await s.seite.keyboard.type(w);
    }
    await s.seite.keyboard.press("Enter");
    if (weiter) await expect.poll(async () => (await szene()).hinweis ?? "").toContain(weiter);
  }
  await ruhig();
  await expect.poll(async () => (await szene()).objekte.length).toBe(1);
  await id("menue-datei").click();
  await id("menue-eintrag-datei.neu").click();
  await expect(id("startfenster")).toBeVisible();
  for (const v of ["leer", "erzeuger.gehaeuse", "druck.eurorack", "relief.bild"]) await expect(id(`start-vorlage-${v}`)).toBeVisible();
  await id("start-vorlage-leer").click();
  await expect(id("nachfrage")).toBeVisible();
  await id("nachfrage-verwerfen").click();
  await expect(id("startfenster")).toHaveCount(0);
  await expect.poll(async () => (await szene()).objekte.length).toBe(0);
  await expect(id("projektname")).toContainText("Neues Projekt");
  // Strg+N → Startfenster, Esc → leere Szene (nichts zu fragen: leer)
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+n");
  await expect(id("startfenster")).toBeVisible();
  await s.seite.keyboard.press("Escape");
  await expect(id("startfenster")).toHaveCount(0);
});

test("Einstellungen (Strg+,) wirken sofort: Thema, Einheit/Fangschritt im Tooltip der Statusleiste, Zurücksetzen", async () => {
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,");
  await expect(id("einstellungen")).toBeVisible();
  await id("einst-einheit-zoll").click();
  await id("einst-raster").fill("2,54");
  await expect(s.seite.locator(".status2 .rechts")).toHaveAttribute("title", "Einheit Zoll · Fangschritt 0,1 in");
  await expect(s.seite.locator(".status2")).toContainText("Raster 1 cm · Fang an · Strg = aus");
  await id("einst-bereich-aussehen").click();
  await id("einst-farbwelt-orange").click();
  await expect.poll(() => s.seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe("orange");
  await expect.poll(() => s.seite.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim())).toBe("#ff7a00");
  await id("einst-maus-fusion").click();
  await expect(s.seite.locator(".leer-start2")).toContainText("Mitte schiebt");
  // bleibt über ein Neuladen erhalten
  await s.seite.reload();
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await ruhig();
  await expect.poll(() => s.seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe("orange");
  await expect(s.seite.locator(".status2 .rechts")).toHaveAttribute("title", /^Einheit Zoll/);
  // Zurücksetzen je Bereich
  await s.seite.keyboard.press("Control+,");
  await id("einst-reset-allgemein").click();
  await expect(s.seite.locator(".status2 .rechts")).toHaveAttribute("title", "Einheit mm · Fangschritt 1 mm");
  await id("einst-bereich-aussehen").click();
  await id("einst-reset-aussehen").click();
  await expect.poll(() => s.seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe("lavendel");
  await id("einstellungen-zu").click();
  await expect(id("einstellungen")).toHaveCount(0);
});

test("Esc schließt die Einstellungen auch ohne Fokus im Fenster", async () => {
  await s.seite.keyboard.press("Control+,");
  await expect(id("einstellungen")).toBeVisible();
  // Erst, wenn das Fenster den Fokus genommen hat (useEffect nach dem Zeichnen) – sonst holt es ihn unter Last nach dem blur zurück
  await expect.poll(() => s.seite.evaluate(() => !!document.activeElement?.closest('[data-testid="einstellungen"]'))).toBe(true);
  await s.seite.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect.poll(() => s.seite.evaluate(() => document.activeElement === document.body)).toBe(true);
  await s.seite.keyboard.press("Escape");
  await expect(id("einstellungen")).toHaveCount(0);
});

test("Tastenkürzel umbelegen: Befehlssuche auf F7, Konflikt wird gemeldet, Menü zeigt die neue Taste", async () => {
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,"); // Einstellungen → Tastenkürzel (F1 ist seit 1.0 das Hilfe-Fenster)
  await id("einst-bereich-tasten").click();
  await expect(id("einstellungen")).toBeVisible();
  await id("einst-tasten-suche").fill("Befehlssuche");
  await id("einst-taste-knopf-befehle.suchen").click();
  await s.seite.keyboard.press("F7");
  await expect(id("einst-taste-befehle.suchen")).toContainText("F7");
  // Konflikt: g gehört „Verschieben“
  await id("einst-tasten-suche").fill("Bohrung");
  await id("einst-taste-knopf-koerper.bohrung").click();
  await s.seite.keyboard.press("g");
  await expect(id("einst-konflikt")).toContainText("Verschieben");
  await s.seite.keyboard.press("Escape"); // Fokus im Fenster: schließt es (der Konflikt wird verworfen)
  await expect(id("einstellungen")).toHaveCount(0);
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Space");
  await expect(id("befehlssuche")).toHaveCount(0);
  await s.seite.keyboard.press("F7");
  await expect(id("befehlssuche")).toBeVisible();
  await s.seite.keyboard.press("Escape");
  await id("menue-bearbeiten").click();
  await expect(id("menue-eintrag-befehle.suchen")).toContainText("F7");
  await s.seite.keyboard.press("Escape");
  // Standard zurück
  await s.seite.keyboard.press("Control+,");
  await id("einst-bereich-tasten").click();
  await id("einst-reset-tasten").click();
  await id("einstellungen-zu").click();
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Space");
  await expect(id("befehlssuche")).toBeVisible();
  await s.seite.keyboard.press("Escape");
});
