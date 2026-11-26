// Auto-Updater (0.96) in der echten App mit Temp-Quellordnern: ohne gewählten Ordner wird nicht gesucht (es gibt keine
// Vorgabe); Ordner in den Einstellungen setzen und suchen → Hinweis „Formwerk 0.96 verfügbar – Neu: …“ → Installieren →
// Bestätigung → der Test-Haken bekommt pkexec pacman -U mit der geprüften Kopie (pkexec wird im Testmodus NIE
// gestartet); falsche Prüfsumme bricht ab; die Suche beim Start (Ordner aus den Einstellungen nach Neuladen) und
// „Überspringen“; Ungespeichertes fragt vor dem Installieren; ein Projekt im Format 4 wird mit klarer Meldung abgelehnt;
// „Zurücksetzen“ führt zurück auf „kein Ordner“.
// Privater Build:
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/updater.spec.ts
import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const id = (x: string) => s.seite.getByTestId(x);
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<{ objekte: unknown[]; befehl: string | null; hinweis: string | null }>;
type Haken = { aufrufe: { befehl: string; args: string[]; hex: string; existiert: boolean }[]; dialoge: { message: string; detail: string }[]; neustarts: number; bestaetigung: boolean };
const haken = () => s.app.evaluate(({ app }) => (app as unknown as { formwerkUpdate: Haken }).formwerkUpdate);
const sha = (d: string) => createHash("sha256").update(d).digest("hex");
const KEIN_ORDNER = "Kein Ordner gewählt"; // Anzeige in den Einstellungen, solange keiner gewählt ist (keine Vorgabe)

const quelle = mkdtempSync(join(tmpdir(), "formwerk-e2e-update-"));
const kaputt = mkdtempSync(join(tmpdir(), "formwerk-e2e-update-kaputt-"));
function version(wurzel: string, v: string, o: { summe?: string; neu?: string } = {}) {
  const d = join(wurzel, `Formwerk ${v}`);
  mkdirSync(d, { recursive: true });
  const paket = `formwerk-${v}-x86_64.pacman`;
  const inhalt = `Paket ${v} ` + "x".repeat(10_000);
  writeFileSync(join(d, paket), inhalt);
  writeFileSync(join(d, "installieren.sh"), `#!/bin/sh\n# Installiert Formwerk ${v}.\n# Neu: Kommentar aus installieren.sh\nsudo pacman -U --noconfirm ${paket}\n`);
  if (o.neu) writeFileSync(join(d, "NEU.txt"), o.neu);
  writeFileSync(join(d, "SHA256SUMS"), `${o.summe ?? sha(inhalt)}  ${paket}\n`);
  return inhalt;
}
version(quelle, "0.9.2");
const inhalt096 = version(quelle, "0.96", { neu: "Auto-Updater mit SHA-256-Prüfung und Projektformat-Meldung\n" });
version(kaputt, "0.97", { summe: "0".repeat(64) });

test.beforeAll(async () => {
  // Die Funde (0.96, 0.97) gelten gegen eine laufende 0.9.2 – unabhängig von der Version in package.json (seit 1.0.0)
  process.env.FORMWERK_TEST_VERSION = "0.9.2";
  s = await appStarten();
  delete process.env.FORMWERK_TEST_VERSION;
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
  rmSync(quelle, { recursive: true, force: true });
  rmSync(kaputt, { recursive: true, force: true });
});

// Den Ordner kennt nur der Hauptprozess: „Ändern …“ öffnet dort den Ordner-Dialog – im Testmodus liefert ihn ein Haken
async function ordnerSetzen(pfad: string, vorher?: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+,");
  const feld = id("einst-update-ordner");
  await expect(feld).toBeVisible();
  if (vorher) await expect(feld).toHaveText(vorher);
  if (vorher === KEIN_ORDNER) await expect(id("einst-update-zuruecksetzen")).toHaveCount(0);
  await s.app.evaluate(({ app }, p) => ((app as unknown as { formwerkUpdate: { ordnerWahl: string } }).formwerkUpdate.ordnerWahl = p), pfad);
  await id("einst-update-waehlen").click();
  await expect(feld).toHaveText(pfad);
  await expect(id("einst-update-zuruecksetzen")).toBeVisible();
}

test("Ohne gewählten Ordner: kein Hinweis beim Start; Menü Hilfe → Nach Updates suchen meldet „Kein Update-Ordner gewählt“", async () => {
  await expect.poll(() => s.seite.evaluate(() => window.__fwUpdateStart?.abgeschlossen ?? false)).toBe(true);
  await ruhig();
  await expect(id("update-hinweis")).toHaveCount(0);
  await id("menue-hilfe").click();
  await expect(id("menue-eintrag-hilfe.updates")).toBeVisible();
  await id("menue-eintrag-hilfe.updates").click();
  const meldung = s.seite.locator(".meldung2");
  await expect(meldung).toContainText("Kein Update-Ordner gewählt");
  await expect(id("update-hinweis")).toHaveCount(0);
  await meldung.click(); // Fehlermeldungen bleiben stehen – wegklicken
  await expect(meldung).toHaveCount(0);
});

test("Ordner einstellen + suchen: Hinweis „Formwerk 0.96 verfügbar – Neu: …“; Installieren über den Test-Haken mit geprüfter Kopie", async () => {
  await ordnerSetzen(quelle, KEIN_ORDNER); // keine Vorgabe
  await id("einst-update-suchen").click();
  await expect(id("update-hinweis")).toBeVisible();
  await expect(id("update-hinweis-text")).toHaveText("Formwerk 0.96 verfügbar – Neu: Auto-Updater mit SHA-256-Prüfung und Projektformat-Meldung");
  // Einstellungen zu – ohne Fokus darin: „Nach Updates suchen“ war während der Suche gesperrt und hat ihn verloren
  await s.seite.keyboard.press("Escape");
  await expect(id("einstellungen")).toHaveCount(0);
  await id("update-hinweis-installieren").click();
  await expect(id("update-hinweis")).toHaveCount(0);
  const dialog = id("update-dialog");
  await expect(dialog).toHaveAttribute("data-phase", "frage");
  await expect(id("update-dialog-neu")).toContainText("Auto-Updater mit SHA-256-Prüfung");
  await expect(dialog).toContainText("SHA256SUMS");
  await expect(dialog).toContainText("Polkit");
  expect((await haken()).aufrufe).toHaveLength(0); // nichts ohne Bestätigung
  await id("update-installieren").click();
  await expect(dialog).toHaveAttribute("data-phase", "fertig");
  // vor pkexec: der native Bestätigungsdialog des Hauptprozesses (im Testmodus ein Haken) mit Version, Ordner, SHA-256
  const d = (await haken()).dialoge;
  expect(d).toHaveLength(1);
  expect(d[0].message).toBe("Formwerk 0.96 installieren?");
  expect(d[0].detail).toContain(join(quelle, "Formwerk 0.96"));
  expect(d[0].detail).toContain(sha(inhalt096));
  await expect(id("update-fertig")).toContainText("neu starten");
  const h = await haken();
  expect(h.aufrufe).toHaveLength(1);
  expect(h.aufrufe[0].befehl).toBe("/usr/bin/pkexec");
  // pkexec /bin/sh -c ROOT_SKRIPT formwerk-update <kopie> <sha256> /usr/bin/pacman – root kopiert und prüft selbst
  expect(h.aufrufe[0].args.slice(0, 2)).toEqual(["/bin/sh", "-c"]);
  expect(h.aufrufe[0].args[3]).toBe("formwerk-update");
  expect(h.aufrufe[0].args[4]).toMatch(/\/update\/paket-[^/]+\/formwerk-0\.96-x86_64\.pacman$/); // die Kopie im Nutzerordner
  expect(h.aufrufe[0].args[5]).toBe(h.aufrufe[0].hex);
  expect(h.aufrufe[0].args[6]).toBe("/usr/bin/pacman");
  expect(h.aufrufe[0].existiert).toBe(true);
  expect(h.aufrufe[0].hex).toBe(sha(inhalt096));
  await id("update-neustart").click();
  await expect.poll(async () => (await haken()).neustarts).toBe(1);
  await id("update-spaeter").click();
  await expect(dialog).toHaveCount(0);
});

test("Nativer Bestätigungsdialog abgelehnt: nichts installiert, Meldung im Dialog", async () => {
  await s.app.evaluate(({ app }) => ((app as unknown as { formwerkUpdate: Haken }).formwerkUpdate.bestaetigung = false));
  await id("menue-hilfe").click();
  await id("menue-eintrag-hilfe.updates").click();
  await id("update-hinweis-installieren").click();
  await id("update-installieren").click();
  await expect(id("update-dialog")).toHaveAttribute("data-phase", "fehler");
  await expect(id("update-fehler")).toContainText("Installation abgebrochen – nichts geändert");
  expect((await haken()).aufrufe).toHaveLength(1); // nur der Aufruf aus dem Test davor
  await s.app.evaluate(({ app }) => ((app as unknown as { formwerkUpdate: Haken }).formwerkUpdate.bestaetigung = true));
  await id("update-schliessen").click();
});

test("Falsche Prüfsumme: Abbruch mit Meldung, pkexec nicht gerufen (Suche über das Hilfe-Menü)", async () => {
  await ordnerSetzen(kaputt);
  await s.seite.keyboard.press("Escape");
  await id("menue-hilfe").click();
  await id("menue-eintrag-hilfe.updates").click();
  await expect(id("update-hinweis-text")).toHaveText("Formwerk 0.97 verfügbar – Neu: Kommentar aus installieren.sh");
  await id("update-hinweis-installieren").click();
  await id("update-installieren").click();
  await expect(id("update-dialog")).toHaveAttribute("data-phase", "fehler");
  await expect(id("update-fehler")).toContainText("Prüfsumme von formwerk-0.97-x86_64.pacman stimmt nicht mit SHA256SUMS überein");
  await expect(id("update-fehler")).toContainText("nichts installiert");
  expect((await haken()).aufrufe).toHaveLength(1); // weiterhin nur der Aufruf aus dem Test davor
  await id("update-schliessen").click();
  await expect(id("update-dialog")).toHaveCount(0);
});

test("Suche beim Start (Ordner aus den Einstellungen, nach Neuladen); ungespeichert → Nachfrage; Abbrechen installiert nichts", async () => {
  await ordnerSetzen(quelle);
  await s.seite.keyboard.press("Escape");
  await s.seite.reload();
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await ruhig();
  await expect(id("update-hinweis")).toBeVisible({ timeout: 15_000 }); // still beim Start gefunden
  // Ein Quader, gespeichert ist nichts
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
  const vorher = (await haken()).aufrufe.length;
  await id("update-hinweis-installieren").click();
  await id("update-installieren").click();
  await expect(id("nachfrage")).toBeVisible();
  await expect(id("nachfrage")).toContainText("Update installieren");
  await s.seite.keyboard.press("Escape"); // Nachfrage abbrechen – der Update-Dialog bleibt stehen
  await expect(id("nachfrage")).toHaveCount(0);
  await expect(id("update-dialog")).toHaveAttribute("data-phase", "frage");
  expect((await haken()).aufrufe.length).toBe(vorher);
  await id("update-abbrechen").click();
  await expect(id("update-dialog")).toHaveCount(0);
});

test("Überspringen: beim nächsten Start kein Hinweis für diese Version; manuell weiter auffindbar", async () => {
  await id("menue-hilfe").click();
  await id("menue-eintrag-hilfe.updates").click();
  await expect(id("update-hinweis")).toBeVisible();
  await id("update-hinweis-ueberspringen").click();
  await expect(id("update-hinweis")).toHaveCount(0);
  await s.seite.reload();
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await ruhig();
  await expect.poll(() => s.seite.evaluate(() => window.__fwUpdateStart?.abgeschlossen ?? false)).toBe(true);
  await ruhig();
  await expect(id("update-hinweis")).toHaveCount(0);
  await id("menue-hilfe").click();
  await id("menue-eintrag-hilfe.updates").click();
  await expect(id("update-hinweis-text")).toContainText("Formwerk 0.96 verfügbar");
});

test("Projektformat: Datei im Format 4 aus einer neueren Version wird mit klarer Meldung abgelehnt", async () => {
  const zeit = "2026-11-04T08:00:00Z";
  const json = { manifest: { format: "formwerk-projekt", version: 4, app: "Formwerk 1.2", kern: "nativ", erstellt: zeit, geaendert: zeit }, objekte: [] };
  const daten = Buffer.from(zipSync({ "Metadata/formwerk.json": strToU8(JSON.stringify(json)) })).toString("base64");
  const text = await s.seite.evaluate(async (d) => {
    try {
      await window.__fwProjektOeffnen!("zukunft.3mf", d);
      return "geöffnet";
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, daten);
  expect(text).toMatch(/^Dieses Projekt ist zu neu: Projektformat 4 aus Formwerk 1\.2, Formwerk [\d.]+ liest Projekte bis Format 3\./);
  expect(text).toContain("Nach Updates suchen");
});

test("Zurücksetzen: wieder kein Ordner – die Einstellungen zeigen das, „Nach Updates suchen“ meldet es", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+,");
  const feld = id("einst-update-ordner");
  await expect(feld).toHaveText(quelle);
  await id("einst-update-zuruecksetzen").click();
  await expect(feld).toHaveText(KEIN_ORDNER);
  await expect(id("einst-update-zuruecksetzen")).toHaveCount(0);
  await id("einst-update-suchen").click();
  await expect(s.seite.locator(".meldung2")).toContainText("Kein Update-Ordner gewählt");
  await s.seite.keyboard.press("Escape");
  await expect(id("einstellungen")).toHaveCount(0);
});
