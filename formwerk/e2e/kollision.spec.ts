// Kollisionen prüfen (1.1) in der echten App: drei Würfel 10 × 10 × 10 – A ab 0, B ab 8 (2 mm in A), C ab 18,3 (0,3 neben
// B). Leertaste „kollisionen“, „0,5“ ⇥ Enter → im Worker gerechnet, exakt im Kern: „1 Kollision, 1 zu nah“, die Liste
// im Panel, n blättert, t speichert den Bericht als Text (Testmodus: in den Nutzerordner), Enter beendet – kein
// Verlaufsschritt, keine Fehler der Seite. Dann ein ausgeblendeter Würfel und einer Fläche an Fläche neben C, gewählt:
// „Auswahl gegen Rest“ mit Mindestabstand – der Kontakt ist zu nah (Abstand 0), der Bericht zählt nur, was geprüft
// wurde. Die Geometrie prüft scripts/kollision-test.ts (beide Kerne).
//   npx vite build --outDir dist-e2e-x && FORMWERK_DIST=dist-e2e-x npx playwright test -c e2e/playwright.config.ts e2e/kollision.spec.ts
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Obj = { id: string; art: string; name: string };
type Szene = { objekte: Obj[]; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const meldung = () => s.seite.locator(".meldung2");

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function befehlSuchen(wort: string, id: string, hinweis: string) {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(wort);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(id);
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain(hinweis);
}
async function wuerfel(x: string) {
  await befehlSuchen("quader", "koerper.quader", "");
  await tippen(x, 0);
  await tippen(10, 10);
  await tippen(10);
  await ruhig();
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Kollisionen prüfen: Liste mit Kollision und zu nah, blättern, Bericht als Text, kein Schritt", async () => {
  for (const x of ["0", "8", "18,3"]) await wuerfel(x);
  const koerper = (await szene()).objekte.filter((o) => o.art === "koerper");
  expect(koerper).toHaveLength(3);
  // nichts gewählt: alles gegen alles
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  const schritte = async () => (await s.seite.getByTestId("rueckgaengig").getAttribute("title")) ?? "";
  const vorher = await schritte();

  await befehlSuchen("kollisionen", "messen.kollisionen", "Kollisionen prüfen");
  await tippen("0,5", "0,01");
  await expect.poll(async () => (await szene()).hinweis ?? "", { timeout: 60_000 }).toContain("1 Kollision, 1 zu nah");
  // rechts im Panel: die Liste (gewählt = an) und darunter der gewählte Befund im Einzelnen
  const erster = s.seite.getByTestId("wahl-befund-0"), zweiter = s.seite.getByTestId("wahl-befund-1");
  await expect(erster).toHaveText("1. Kollision „Quader 1“ – „Quader 2“: Volumen 200 mm³ · Tiefe 2 mm");
  await expect(zweiter).toHaveText("2. Zu nah „Quader 2“ – „Quader 3“: Abstand 0,3 mm");
  await expect(erster).toHaveAttribute("aria-pressed", "true");
  await expect(s.seite.getByTestId("befehl-info")).toContainText("Bereich(8; 0; 0) … (10; 10; 10)");
  await ruhig();
  await s.seite.screenshot({ path: test.info().outputPath("kollisionen.png") }); // Bild zur Ansicht des Ergebnisses (.e2e-ergebnisse)

  await canvas().hover();
  await s.seite.keyboard.press("n");
  await expect(zweiter).toHaveAttribute("aria-pressed", "true");
  await expect(s.seite.getByTestId("befehl-info")).toContainText("Punktpaar");
  // Klick in der Liste springt zurück
  await erster.click();
  await expect(erster).toHaveAttribute("aria-pressed", "true");
  await canvas().hover();

  await s.seite.keyboard.press("t");
  await expect(meldung()).toContainText("Bericht gespeichert:");
  const pfad = ((await meldung().textContent()) ?? "").replace(/^.*Bericht gespeichert: /, "").trim();
  const text = readFileSync(pfad, "utf8");
  expect(text).toContain("1 Kollision, 1 zu nah · 3 Teile");
  expect(text).toContain("2. Zu nah „Quader 2“ – „Quader 3“: Abstand 0,3 mm");

  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect(await schritte()).toBe(vorher);
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});

test("Gemerkte Werte, Esc beendet; Mindestabstand 0 → nur die Kollision", async () => {
  await befehlSuchen("kollisionen", "messen.kollisionen", "Kollisionen prüfen");
  // der Mindestabstand von eben ist gemerkt
  const felder = async () => ((await fw(s.seite, (f) => f.szene())) as { felder: { name: string; wert: number | null }[] }).felder;
  expect((await felder()).find((x) => x.name === "Mindestabstand")?.wert).toBe(0.5);
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await befehlSuchen("kollisionen", "messen.kollisionen", "Kollisionen prüfen");
  await tippen("0", "0,01");
  await expect.poll(async () => (await szene()).hinweis ?? "", { timeout: 60_000 }).toContain("1 Kollision ·");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});

test("Auswahl gegen Rest mit Mindestabstand: Fläche an Fläche ist zu nah (Abstand 0), der Bericht zählt nur Geprüftes", async () => {
  // Quader 4 weit weg, ausgeblendet (h); Quader 5 liegt an C (ab 28,3) und bleibt nach dem Bau gewählt
  await wuerfel("60");
  const versteckt = (await szene()).objekte.find((o) => o.name === "Quader 4")!;
  await canvas().hover();
  await s.seite.keyboard.press("h");
  await expect.poll(async () => ((await szene()).objekte as (Obj & { sichtbar?: boolean })[]).find((o) => o.id === versteckt.id)?.sichtbar).toBe(false);
  await wuerfel("28,3");
  const d = (await szene()).objekte.find((o) => o.name === "Quader 5")!;
  expect(((await fw(s.seite, (f) => f.szene())) as { auswahl: { objekte: string[] } }).auswahl.objekte).toEqual([d.id]);

  await befehlSuchen("kollisionen", "messen.kollisionen", "Kollisionen prüfen");
  await tippen("0,5", "0,01");
  await expect.poll(async () => (await szene()).hinweis ?? "", { timeout: 60_000 }).toContain("1 zu nah · 4 Teile, 1 nahes Paar");
  await expect(s.seite.getByTestId("wahl-befund-0")).toHaveText("1. Zu nah „Quader 3“ – „Quader 5“: Abstand 0 mm");
  await expect(s.seite.getByTestId("befehl-info")).toContainText("Punktpaar(28,3; ");
  await canvas().hover();
  await s.seite.keyboard.press("t");
  await expect(meldung()).toContainText("Bericht gespeichert:");
  const pfad = ((await meldung().textContent()) ?? "").replace(/^.*Bericht gespeichert: /, "").trim();
  const text = readFileSync(pfad, "utf8");
  // gegen den Rest: A, B und C – der ausgeblendete Quader 4 zählt nicht mit
  expect(text).toContain("Umfang: 1 gegen 3 Teile · Mindestabstand 0,5 mm");
  expect(text).toContain("1. Zu nah „Quader 3“ – „Quader 5“: Abstand 0 mm");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
