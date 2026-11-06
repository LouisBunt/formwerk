// Kontextleiste und Anordnung der Werkzeuge (F13 A2) in der echten App: leere Szene → Zeichnen-Werkzeuge (Rechteck …),
// Quader gewählt → Werkzeuge für einen Körper (Verschieben, Spiegeln …), ebene Fläche gewählt → Wand ziehen,
// Hochziehen …; Anordnung „Klassisch“ zeigt links alle Kategorien (auch „Anordnen“). Listen und Rangfolge prüft scripts/befehle-test.ts (rein).
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/kontext.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string; art: string }[]; auswahl: { objekte: string[]; teile: unknown[] }; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const id = (t: string) => s.seite.getByTestId(t);
const leiste = async () => (await s.seite.locator(".befehlsleiste .vorschlag").evaluateAll((l) => l.map((b) => b.getAttribute("data-testid")!.slice("vorschlag-".length))));

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  await fw(s.seite, (f) => f.anordnungSetzen("klassisch")); // die Kontextleiste (.befehlsleiste .vorschlag) gibt es in Klassisch; die Werkstatt hebt im Band hervor
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Leere Szene: die Leiste zeigt Rechteck, Kreis, Polylinie, Bogen, Ebene versetzt, Messen – und die Suche", async () => {
  await expect(id("kontextleiste")).toBeVisible();
  await expect(id("kontextleiste")).toContainText("⌕ Suche");
  expect(await leiste()).toEqual(["kurven.rechteck", "kurven.kreis", "kurven.polylinie", "kurven.bogen", "ebene.versetzt", "messen.abstand"]); // F11 B4: Bogen
  await id("vorschlag-kurven.rechteck").click();
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
});

test("Quader gewählt: „Parameter ändern“ vorn (Quader ist ein Erzeuger, A3), dann Verschieben … Auf den Boden, keine Booleans", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(10);
  await ruhig();
  expect((await szene()).auswahl.objekte).toHaveLength(1);
  const l = await leiste();
  expect(l[0]).toBe("erzeuger.bearbeiten");
  expect(l[1]).toBe("transform.verschieben");
  expect(l.at(-1)).toBe("transform.aufBett");
  for (const x of ["transform.drehen", "transform.skalieren", "koerper.bohrung", "bearbeiten.ausschnitt"]) expect(l).toContain(x);
  for (const x of ["koerper.vereinen", "koerper.abziehen", "kurven.rechteck"]) expect(l).not.toContain(x);
  expect(l.length).toBeLessThanOrEqual(10);
});

test("Ebene Fläche gewählt: Hochziehen, Bohrung, Ebene versetzt, Text, Magnettaschen", async () => {
  const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
  // Oberseite (z = 10) im Flächen-Modus anklicken
  await s.seite.keyboard.press("2");
  const p = (await s.seite.evaluate((p) => window.__fw!.welt2bild(p), [20, 10, 10] as [number, number, number]))!;
  await s.seite.mouse.click(p.x, p.y);
  await expect.poll(async () => (await szene()).auswahl.teile.length).toBe(1);
  await expect.poll(async () => leiste()).toContain("koerper.hochziehen");
  const l = await leiste();
  for (const x of ["koerper.bohrung", "ebene.versetzt", "erzeuger.text", "druck.magnet"]) expect(l).toContain(x);
  expect(l).not.toContain("transform.verschieben");
  expect(q.id).toBeTruthy();
  await s.seite.keyboard.press("1");
});

test("Anordnung umschalten: Klassisch zeigt links alle Kategorien (auch Anordnen), die Ansicht bleibt dieselbe", async () => {
  const ansicht = async () => ((await szene()) as unknown as { ansicht: { id: number } }).ansicht.id;
  const vorher = await ansicht();
  await expect(id("werkzeuge")).toHaveAttribute("data-variante", "klassisch");
  for (const k of ["grundkoerper", "vorlagen", "zeichnen", "formen", "kanten", "kombinieren", "anordnen", "messen"]) await expect(id(`kategorie-${k}`)).toHaveCount(1);
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,");
  await expect(id("einstellungen")).toBeVisible();
  await id("einst-bereich-aussehen").click();
  await id("einst-anordnung-werkstatt").click();
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkstatt");
  await id("einst-anordnung-klassisch").click();
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "klassisch");
  await expect(id("kategorie-anordnen")).toHaveCount(1);
  expect(await ansicht()).toBe(vorher);
  await id("einstellungen-zu").click();
});
