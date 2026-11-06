// F2 Eurorack-Panel v1 (Plan „Ideen 1–10“ §4.3 W2-5; entwurf/funktionen/F02 §12 E2E) in der echten App, nur mit Tasten:
// Grundablauf „euro“, 8 TE, Klinken und Poti per Tasten und Koordinaten, Enter legt EIN Panel „Eurorack-Panel 8 TE“ an.
// Shift+E auf dem gewählten Panel ohne Änderung bleibt ohne Schritt; Strg+Z nimmt die Anlage als einen Schritt zurück,
// Strg+Umschalt+Z stellt sie her. Eine Klinke in der Schienenzone wird mit Grund abgelehnt, Esc bricht ohne Reste ab.
// Die Sollwerte (Volumen, Hülle, Druck-Check, 20 Neubauten) prüft scripts/eurorack-test.ts; hier geht es um Tasten.
// Verlangt die Patch-Zeilen des Integrators (befehle/katalog.ts: druck.eurorack, app/start.tsx: eurorackAnmelden()).
// Privater Build:
//   npx vite build --outDir /tmp/…/dist-eurorack && FORMWERK_DIST=/tmp/…/dist-eurorack npx playwright test -c e2e/playwright.config.ts e2e/eurorack.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Objekt = { id: string; art: string; name: string; handle: number | null };
type Szene = { objekte: Objekt[]; auswahl: { objekte: string[] }; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const panele = async () => (await szene()).objekte.filter((o) => o.name.startsWith("Eurorack-Panel"));
const zeile = (id: string) => s.seite.getByTestId(`outliner-${id}`);

// Eurorack über die Befehlssuche starten: Leertaste, „euro“, Enter, dann 8 TE ⏎ (die Bauteile folgen)
async function panelStarten(te: string) {
  await s.seite.keyboard.press("Escape"); // Auswahl aufheben – sonst bearbeitet der Befehl das gewählte Panel
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("euro");
  await s.seite.keyboard.press("Enter");
  await s.seite.keyboard.type(te);
  await s.seite.keyboard.press("Enter");
  await ruhig();
}

// Koordinaten tippen: X ⇥ Y ⏎ setzt das Bauteil; danach kommt die nächste Eingabe
async function setzen(x: string, y: string) {
  await s.seite.keyboard.type(x);
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type(y);
  await s.seite.keyboard.press("Enter");
  await ruhig();
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});

test.afterAll(async () => {
  await s?.beenden();
});

test("Grundablauf: 8 TE, zwei Klinken und ein Poti per Tasten; EIN Panel; Shift+E ohne Änderung = kein Schritt; Strg+Z und Strg+Umschalt+Z", async () => {
  await panelStarten("8");
  await s.seite.keyboard.press("k"); // Klinke
  await setzen("10,08", "20");
  await setzen("30,2", "20");
  await s.seite.keyboard.press("p"); // Poti 9
  await setzen("20,15", "70");
  await s.seite.keyboard.press("Enter"); // Bauteile fertig
  await s.seite.keyboard.press("Enter"); // Zusammenfassung: fertig
  await ruhig();
  const [panel] = await panele();
  expect((await panele()).map((o) => o.name)).toEqual(["Eurorack-Panel 8 TE"]);
  await expect(zeile(panel.id)).toBeVisible();

  // Das frisch angelegte Panel bleibt gewählt; Shift+E ohne Änderung: 8 TE, Bauteile, Zusammenfassung unverändert
  expect((await szene()).auswahl.objekte).toEqual([panel.id]);
  await s.seite.keyboard.press("Shift+E");
  await ruhig();
  for (let i = 0; i < 3; i++) {
    await s.seite.keyboard.press("Enter");
    await ruhig();
  }
  expect((await panele()).map((o) => o.id)).toEqual([panel.id]); // dasselbe Objekt

  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(await panele()).toHaveLength(0); // der einzige Schritt war die Anlage
  await s.seite.keyboard.press("Control+Shift+z");
  await ruhig();
  expect((await panele()).map((o) => o.name)).toEqual(["Eurorack-Panel 8 TE"]);
});

test("Ablehnung: Klinke in der Schienenzone (y = 5) mit Grund; Esc bricht ohne Reste ab", async () => {
  const vorher = (await szene()).objekte.length;
  await panelStarten("8");
  await s.seite.keyboard.press("k");
  await setzen("20", "5");
  await expect(s.seite.getByTestId("abgelehnt")).toContainText("Schienenzone");
  await s.seite.keyboard.press("Escape");
  await ruhig();
  expect((await szene()).objekte.length).toBe(vorher);
  expect((await szene()).befehl).toBeNull();
});
