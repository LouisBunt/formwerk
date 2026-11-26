// Kontextleiste und Anordnung der Werkzeuge in der echten App: leere Szene → Zeichnen-Werkzeuge (Rechteck …),
// Quader gewählt → Werkzeuge für einen Körper (Verschieben, Spiegeln …), ebene Fläche gewählt → Wand ziehen,
// Bohrung … (Hochziehen erst mit einer gezeichneten, geschlossenen Fläche – auch „Was möchtest du tun?“ in „Geführt“
// bietet es bei einer offenen Linie nicht an, die Taste E endet dann sofort mit einem Satz); Anordnung „Klassisch“ zeigt
// links alle Kategorien (auch „Anordnen“). Listen und Rangfolge prüft scripts/befehle-test.ts (rein).
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/kontext.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung, vorschlaege } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string; art: string }[]; auswahl: { objekte: string[]; teile: unknown[] }; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const id = (t: string) => s.seite.getByTestId(t);
// alle Vorschläge, auch die hinter „+N ▾“ (1.1: die Leiste bleibt eine Zeile)
const leiste = () => vorschlaege(s.seite);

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
  expect(await leiste()).toEqual(["kurven.rechteck", "kurven.kreis", "kurven.polylinie", "kurven.bogen", "ebene.versetzt", "messen.abstand"]); // mit Bogen
  await id("vorschlag-kurven.rechteck").click();
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
});

test("Quader gewählt: „Parameter ändern“ vorn (Quader ist ein Erzeuger), dann Verschieben … Auf den Boden, keine Booleans", async () => {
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

test("Ebene Fläche gewählt: Wand ziehen, Bohrung, Ebene versetzt, Text, Magnettaschen – Hochziehen erst, wenn eine geschlossene Fläche gezeichnet ist", async () => {
  const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
  // Oberseite (z = 10) im Flächen-Modus anklicken
  await s.seite.keyboard.press("2");
  const p = (await s.seite.evaluate((p) => window.__fw!.welt2bild(p), [20, 10, 10] as [number, number, number]))!;
  await s.seite.mouse.click(p.x, p.y);
  await expect.poll(async () => (await szene()).auswahl.teile.length).toBe(1);
  await expect.poll(async () => leiste()).toContain("bearbeiten.versatz");
  const l = await leiste();
  for (const x of ["koerper.bohrung", "ebene.versetzt", "erzeuger.text", "druck.magnet"]) expect(l).toContain(x);
  expect(l).not.toContain("transform.verschieben");
  // Hochziehen zieht eine gezeichnete, geschlossene Fläche hoch – gezeichnet ist hier nichts (die Taste E bleibt)
  expect(l).not.toContain("koerper.hochziehen");
  expect(q.id).toBeTruthy();
  await s.seite.keyboard.press("1");
});

test("Offene Linie gewählt („Geführt“): „Was möchtest du tun?“ ohne „Fläche hochziehen“, die Taste E endet sofort mit einem Satz; mit einem Rechteck daneben steht es da", async () => {
  await fw(s.seite, (f) => f.anordnungSetzen("gefuehrt"));
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
  const ansicht = s.seite.locator(".ansicht2-canvas");
  await ansicht.hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).auswahl.teile.length + (await szene()).auswahl.objekte.length).toBe(0);
  // Linienzug neben dem Quader: Start und Länge getippt, Enter beendet ihn offen
  await id("gf-kurven.polylinie").click();
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.polylinie");
  await tippen(60, 0);
  await tippen(30);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  await expect(id("gf-transform.verschieben")).toBeVisible(); // die Linie ist gewählt
  await expect(id("gf-koerper.hochziehen")).toHaveCount(0);
  // Taste E (wie die Suche): sofort zu Ende, mit dem Satz – keine Frage nach einer Fläche, die es nicht gibt
  await ansicht.hover();
  await s.seite.keyboard.press("e");
  await expect(s.seite.locator(".meldung2")).toContainText("Hochziehen geht nur mit einer geschlossenen Form");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  // Gegenprobe: ein Rechteck daneben – jetzt gibt es eine gezeichnete Fläche, „Fläche hochziehen“ steht zur Wahl
  await ansicht.hover();
  await s.seite.keyboard.press("Escape");
  await id("gf-kurven.rechteck").click();
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  await tippen(60, 10);
  await tippen(30, 20);
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  await expect(id("gf-koerper.hochziehen")).toBeVisible();
  // zurück wie vorher: nichts gewählt, „Klassisch“
  await ansicht.hover();
  await s.seite.keyboard.press("Escape");
  await fw(s.seite, (f) => f.anordnungSetzen("klassisch"));
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "klassisch");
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
