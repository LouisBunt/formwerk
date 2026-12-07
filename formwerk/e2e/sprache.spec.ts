// Sprache (1.3): Formwerk startet auf Englisch, wenn der Hauptprozess Englisch bestimmt (hier FORMWERK_SPRACHE=en –
// auf einem englischen System ohne Angabe ebenso, geprüft in scripts/sprache-test.ts), ohne deutsche Reste im
// Hauptfenster; die Wahl in Einstellungen → Allgemein wird gespeichert und gilt nach dem Neustart. Ohne Angabe bleibt der
// Testmodus deutsch (alle übrigen E2E-Tests prüfen deutsche Texte).
import { expect, test } from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appStarten, fw } from "./app.ts";

// Wörter, die im englischen Hauptfenster nicht vorkommen dürfen (häufige deutsche Wörter der Oberfläche)
const DEUTSCH = /\b(Datei|Bearbeiten|Ansicht|Hilfe|Suche|Szene|Eigenschaften|Verlauf|Rechteck|Kreis|Quader|Zylinder|Hochziehen|Nichts gewählt|Einheit|Raster|Rückgängig|und|oder|nicht|wählen)\b/;

test("Englisch: Hauptfenster, Menü und Einstellungen ohne deutsche Reste", async () => {
  const s = await appStarten({ env: { FORMWERK_SPRACHE: "en" } });
  try {
    await fw(s.seite, (f) => f.untaetig());
    await s.seite.keyboard.press("Escape"); // Startfenster
    await expect(s.seite.getByTestId("menue-datei")).toHaveText(/File/);
    const text = await s.seite.evaluate(() => document.body.innerText);
    expect(text.match(DEUTSCH)?.[0] ?? null, "deutsches Wort im Hauptfenster").toBeNull();
    await s.seite.keyboard.press("Control+,");
    await expect(s.seite.getByTestId("einst-bereich-allgemein")).toContainText("General");
    await expect(s.seite.getByTestId("einst-sprache-system")).toHaveAttribute("aria-checked", "true");
    const einst = await s.seite.locator(".rahmen-fenster").first().innerText();
    expect(einst.match(DEUTSCH)?.[0] ?? null, "deutsches Wort in den Einstellungen").toBeNull();
  } finally {
    await s.beenden();
  }
});

test("Wahl in den Einstellungen gilt nach dem Neustart, Deutsch bleibt ohne Angabe", async () => {
  const ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-sprache-"));
  try {
    let s = await appStarten({ ordner });
    await fw(s.seite, (f) => f.untaetig());
    await expect(s.seite.getByTestId("menue-datei")).toHaveText(/Datei/);
    await s.seite.keyboard.press("Escape");
    await s.seite.keyboard.press("Control+,");
    await s.seite.getByTestId("einst-sprache-en").click();
    await expect(s.seite.getByTestId("einst-sprache-neustart")).toBeVisible();
    expect(JSON.parse(readFileSync(join(ordner, "sprache.json"), "utf8"))).toEqual({ wahl: "en" });
    await s.beenden();
    s = await appStarten({ ordner });
    await fw(s.seite, (f) => f.untaetig());
    await expect(s.seite.getByTestId("menue-datei")).toHaveText(/File/);
    await s.seite.keyboard.press("Escape");
    await s.seite.keyboard.press("Control+,");
    await s.seite.getByTestId("einst-sprache-de").click();
    await expect(s.seite.getByTestId("einst-sprache-neustart")).toBeVisible();
    await s.beenden();
    expect(existsSync(join(ordner, "sprache.json"))).toBe(true);
    s = await appStarten({ ordner });
    await expect(s.seite.getByTestId("menue-datei")).toHaveText(/Datei/);
    await s.beenden();
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
});
