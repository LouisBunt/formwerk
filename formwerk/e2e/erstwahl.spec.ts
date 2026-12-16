// Erstwahl (docs/plugins.md#erstwahl): ohne Willkommensschritt – nach einem Update mit neuen mitgelieferten Plugins, im
// Test ein frischer Ordner ohne FORMWERK_WILLKOMMEN – eine Häkchenliste der mitgelieferten
// Plugins – abgewählte sind danach aus (fehlen im Katalog, ihre Zelle läuft nicht), gemerkt in plugins.json („aus“ und
// „gesehen“); beim nächsten Start kommt die Liste nicht wieder. Im Testmodus nur mit FORMWERK_ERSTWAHL=1.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

const verbunden = (s: Sitzung, id: string) => s.seite.evaluate((id) => !!window.__fwZelle!.zustand(id)?.verbunden, id);
// Der Start der Plugins ist durch (jedes geladen, abgewählt oder gescheitert) und die Oberfläche ruht
async function startDurch(s: Sitzung) {
  await s.seite.evaluate(() => window.__fwZelle!.gestartet());
  await fw(s.seite, (f) => f.untaetig());
}
// Der Zustand im Regal (Einstellungen → Plugins)
async function regalZustand(s: Sitzung, id: string) {
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,");
  await s.seite.getByTestId("einst-bereich-plugins").click();
  const z = await s.seite.getByTestId(`plugin-${id}`).getAttribute("data-zustand");
  await s.seite.keyboard.press("Escape");
  return z;
}

test("Erstwahl ohne Willkommensschritt (wie nach einem Update): mitgelieferte Plugins zur Wahl; abgewählt = aus; beim nächsten Start nicht wieder", async () => {
  const d = mkdtempSync(join(tmpdir(), "formwerk-e2e-erstwahl-"));
  const nutzer = join(d, "nutzer");
  mkdirSync(nutzer);
  try {
    let s = await appStarten({ ordner: nutzer, env: { FORMWERK_ERSTWAHL: "1" } });
    try {
      const fenster = s.seite.getByTestId("erstwahl");
      await expect(fenster).toBeVisible();
      await expect(fenster).toContainText("Vase");
      await expect(fenster).toContainText("Gridfinity");
      await expect(s.seite.getByTestId("erstwahl-vase")).toBeChecked();
      await expect(s.seite.getByTestId("erstwahl-gridfinity")).toBeChecked();
      await expect(s.seite.getByTestId("erstwahl-drehknopf")).toBeChecked(); // mitgeliefert (früher eingebaut)
      // Modal auch für die Tastatur: globale Kürzel wirken nicht hinter der Liste
      await s.seite.keyboard.press("Control+,");
      await expect(s.seite.getByTestId("einstellungen")).toHaveCount(0);
      await expect(fenster).toBeVisible();
      // Die Vase abwählen: sie lädt nach Gridfinity, der Start hat sie noch nicht erreicht
      await s.seite.getByTestId("erstwahl-vase").uncheck();
      await s.seite.keyboard.press("Enter"); // Enter auf dem Häkchen übernimmt
      await expect(fenster).toHaveCount(0);
      await expect(s.seite.locator(".meldung2")).toContainText(/Gridfinity.* an · Vase aus/);
      // Die Plugins starten nacheinander, auf einem langsamen Runner dauert das länger als jede feste Frist: erst
      // den Start abwarten (jedes geladen, abgewählt oder gescheitert), dann prüfen
      await startDurch(s); // die Vase darf auch danach nicht laden
      expect(await verbunden(s, "gridfinity")).toBe(true);
      expect(await verbunden(s, "vase")).toBe(false);
      expect(await regalZustand(s, "vase")).toBe("aus");
      expect(await regalZustand(s, "gridfinity")).toBe("an");
      const z = JSON.parse(readFileSync(join(nutzer, "plugins.json"), "utf8")) as { aus: string[]; gesehen: string[] };
      expect(z.aus).toEqual(["vase"]);
      expect([...z.gesehen].sort()).toEqual(["cosplay", "deko", "drehknopf", "gridfinity", "kabelclip", "lochwand", "stapelboxen", "vase"]);
    } finally {
      await s.beenden();
    }
    // Zweiter Start: keine Liste mehr, die Vase bleibt aus
    s = await appStarten({ ordner: nutzer, env: { FORMWERK_ERSTWAHL: "1" } });
    try {
      await startDurch(s);
      expect(await verbunden(s, "gridfinity")).toBe(true);
      await expect(s.seite.getByTestId("erstwahl")).toHaveCount(0);
      expect(await verbunden(s, "vase")).toBe(false);
      expect(await regalZustand(s, "vase")).toBe("aus");
    } finally {
      await s.beenden();
    }
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
