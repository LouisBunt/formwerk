// Hilfe, Tooltips, Einführung (1.0) in der echten App: Tooltip erscheint nach 400 ms mit Name, Taste und Beschreibung aus
// dem Katalog und bleibt im Fenster; F1 und „?“ öffnen das Hilfe-Fenster, die Suche findet über alle Abschnitte, F1 bei
// laufendem Werkzeug springt auf dessen Eintrag; die Einführung (im Testmodus nur mit Schalter) lässt sich durchklicken
// und überspringen und kommt nach einem Neustart nicht wieder, über die Hilfe aber jederzeit.
//   npx vite build --outDir /tmp/…/dist && FORMWERK_DIST=/tmp/…/dist npx playwright test -c e2e/playwright.config.ts e2e/hilfe.spec.ts
import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appStarten, fw, lagebericht, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
let ordner: string; // Nutzerdaten über die Neustarts dieser Datei hinweg – angelegt erst in test.beforeAll, siehe dort
const id = (t: string) => s.seite.getByTestId(t);
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<{ befehl: string | null }>;
const bilder = process.env.FORMWERK_E2E_BILDER ?? new URL("../.e2e-ergebnisse/hilfe-bilder/", import.meta.url).pathname; // Screenshots zum Ansehen
const TOUR_SCHALTER = "formwerk.test.einfuehrung"; // app/hilfe/zustand.ts EINFUEHRUNG_TEST
const einstellungen = () => s.seite.evaluate(() => JSON.parse(localStorage.getItem("formwerk.einstellungen") ?? "{}")) as Promise<{ einfuehrung?: boolean }>;

async function starten() {
  s = await appStarten({ ordner });
  await ruhig();
}
// Ins Bild und dort ruhig stehen (die Maus soll über keinem Knopf liegen)
async function mausWeg() {
  await s.seite.mouse.move(700, 520);
}
async function innerhalbFenster(sel: ReturnType<typeof id>) {
  const b = (await sel.boundingBox())!;
  const v = s.seite.viewportSize() ?? (await s.seite.evaluate(() => ({ width: innerWidth, height: innerHeight })));
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(v.width);
  expect(b.y + b.height).toBeLessThanOrEqual(v.height);
}

// Der Ordner entsteht erst hier, nicht beim Laden der Datei: Playwright lädt sie auch im Hauptprozess, um die Tests
// einzusammeln – ein dort angelegter Ordner bliebe nach jedem Lauf in /tmp liegen
test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-hilfe-"));
  await starten();
});
test.afterAll(async () => {
  await s?.beenden();
  if (ordner) rmSync(ordner, { recursive: true, force: true });
});

test("Testmodus: keine Einführung beim Start; die leere Szene nennt die gebundenen Tasten", async () => {
  await expect(id("tour")).toHaveCount(0);
  const leer = id("leer-hinweis");
  await expect(leer).toBeVisible();
  await expect(leer).toContainText("Leertaste / Strg+K Befehl suchen");
  await expect(leer).toContainText("F1 Hilfe");
  // Strg+K öffnet wirklich die Suche
  await mausWeg();
  await s.seite.keyboard.press("Control+k");
  await expect(id("befehlssuche")).toBeVisible();
  await s.seite.keyboard.press("Escape");
  await expect(id("befehlssuche")).toHaveCount(0);
});

test("Tooltip: kommt nach ~400 ms mit Name, Taste und Kurzbeschreibung aus dem Katalog, geht beim Wegfahren; kein natives title dabei", async () => {
  await mausWeg();
  const knopf = id("band-koerper.hochziehen");
  await expect(knopf).toHaveAttribute("title", /Hochziehen/);
  await knopf.hover();
  await s.seite.waitForTimeout(150); // Zweck: Der Hinweis kommt verzögert – nach 150 ms (Verzögerung 400 ms) darf er noch nicht da sein.
  await expect(id("tooltip")).toHaveCount(0); // noch zu früh
  await expect(knopf).not.toHaveAttribute("title", /./); // solange die Maus darüber ist, ohne Browser-Blase
  const t = id("tooltip");
  await expect(t).toBeVisible({ timeout: 2000 });
  await expect(t.locator(".tipp-name")).toHaveText("Hochziehen");
  await expect(t.locator(".tipp-taste")).toHaveText("E");
  await expect(t.locator(".tipp-text")).toContainText("Fläche");
  await innerhalbFenster(t);
  // unter dem Knopf
  const k = (await knopf.boundingBox())!;
  expect((await t.boundingBox())!.y).toBeGreaterThan(k.y + k.height - 1);
  await s.seite.screenshot({ path: join(bilder, "tooltip.png") });
  await mausWeg();
  await expect(t).toHaveCount(0);
  await expect(knopf).toHaveAttribute("title", /Hochziehen/); // wieder da
});

test("Tooltip am Fensterrand (Hilfe-Knopf oben rechts) bleibt im Fenster; Klick schließt ihn", async () => {
  const knopf = id("hilfe-knopf");
  await knopf.hover();
  const t = id("tooltip");
  await expect(t).toBeVisible({ timeout: 2000 });
  await expect(t.locator(".tipp-name")).toHaveText("Hilfe");
  await expect(t.locator(".tipp-taste")).toHaveText("F1");
  await innerhalbFenster(t);
  await knopf.click();
  await expect(t).toHaveCount(0);
  await expect(id("hilfe-fenster")).toBeVisible();
  await knopf.click(); // „?“ schaltet wieder zu
  await expect(id("hilfe-fenster")).toHaveCount(0);
});

test("F1 öffnet die Hilfe: Abschnitte, Suche über alle Abschnitte, Tastenkürzel aus der Belegung; Esc schließt", async () => {
  await mausWeg();
  await s.seite.mouse.click(700, 520);
  await s.seite.keyboard.press("F1");
  const h = id("hilfe-fenster");
  await expect(h).toBeVisible();
  await expect(h).toHaveAttribute("data-abschnitt", "erste-schritte");
  await expect(id("hilfe-eintrag-erste:suche")).toContainText("Leertaste");
  await expect(id("hilfe-suche")).toBeFocused();
  await s.seite.keyboard.type("slicer");
  await expect(id("hilfe-treffer")).toContainText("Treffer");
  await expect(id("hilfe-eintrag-drucken:export")).toBeVisible();
  await s.seite.screenshot({ path: join(bilder, "hilfe-suche.png") });
  await id("hilfe-suche").fill("");
  await id("hilfe-abschnitt-tasten").click();
  await expect(id("hilfe-eintrag-taste:ansicht|befehle.suchen")).toContainText("Strg+K");
  await expect(id("hilfe-eintrag-taste:global|hilfe.zeigen")).toContainText("F1");
  await id("hilfe-abschnitt-werkzeuge").click();
  await expect(id("hilfe-eintrag-befehl:bearbeiten.rundung")).toContainText("Rundung");
  await s.seite.keyboard.press("Escape");
  await expect(h).toHaveCount(0);
});

test("Schließen gibt den Fokus zurück: ?-Knopf → Hilfe → Esc → Fokus wieder auf dem Knopf", async () => {
  await mausWeg();
  const knopf = s.seite.locator('[data-testid="hilfe-knopf"]:visible').first();
  await knopf.focus();
  await s.seite.keyboard.press("Enter");
  await expect(id("hilfe-fenster")).toBeVisible();
  await expect(id("hilfe-suche")).toBeFocused();
  await s.seite.keyboard.press("Escape");
  await expect(id("hilfe-fenster")).toHaveCount(0);
  await expect(knopf).toBeFocused().catch(async (e) => {
    const knoepfe = await s.seite.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="hilfe-knopf"]')].map((k) => `${k.closest("[class]")?.parentElement?.className ?? "?"}:${k.offsetParent !== null ? "sichtbar" : "versteckt"}`));
    throw new Error(`Fokus nicht zurück – Knöpfe ${JSON.stringify(knoepfe)} – ${await lagebericht(s.seite)}`, { cause: e });
  });
});

// 1.1.1: Der Fokus-Effekt des Hilfe-Fensters läuft verzögert (nach dem nächsten Bild). Kam Esc davor – in der CI lagen
// 4 ms zwischen Öffnen und Esc –, lief er beim Schließen noch nach, nahm den eben zurückgegebenen Fokus ins verschwindende
// Fenster mit, und der Fokus landete auf <body>. Hier ohne Zeitglück: Öffnen und Esc in einem Zug, ohne ein Bild dazwischen.
test("Schließen gibt den Fokus auch dann zurück, wenn Esc kommt, bevor das Fenster ein Bild lang stand", async () => {
  await mausWeg();
  // ein anderer Abschnitt als beim Öffnen über den Knopf: das Öffnen zeichnet dann zweimal (wie in der CI)
  await s.seite.keyboard.press("F1");
  await id("hilfe-abschnitt-tasten").click();
  await s.seite.keyboard.press("Escape");
  await expect(id("hilfe-fenster")).toHaveCount(0);
  const r = await s.seite.evaluate(async () => {
    const knopf = [...document.querySelectorAll<HTMLElement>('[data-testid="hilfe-knopf"]')].find((k) => k.offsetParent !== null)!;
    knopf.focus();
    knopf.click();
    // nur Mikroaufgaben abwarten (Preact zeichnet darin neu) – kein Bild, kein Timer: der Fokus-Effekt steht noch aus
    let fenster: HTMLElement | null = null;
    for (let i = 0; i < 200 && !fenster; i++) {
      await Promise.resolve();
      fenster = document.querySelector<HTMLElement>('[data-testid="hilfe-fenster"]');
    }
    if (!fenster) return { offen: false, zu: false, fokus: "" };
    for (let i = 0; i < 20; i++) await Promise.resolve(); // zweites Zeichnen (Abschnitt gewechselt)
    fenster = document.querySelector<HTMLElement>('[data-testid="hilfe-fenster"]')!;
    fenster.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await new Promise<void>((f) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(f, 50))));
    const a = document.activeElement as HTMLElement | null;
    return { offen: true, zu: !document.querySelector('[data-testid="hilfe-fenster"]'), fokus: a === knopf ? "knopf" : `${a?.tagName ?? "nichts"}${a?.dataset.testid ? `:${a.dataset.testid}` : ""}` };
  });
  expect(r, await lagebericht(s.seite)).toEqual({ offen: true, zu: true, fokus: "knopf" });
});

test("Kontext-Hilfe: F1 bei laufendem Werkzeug springt auf dessen Eintrag; Esc schließt nur die Hilfe, das Werkzeug läuft weiter", async () => {
  await id("band-kurven.rechteck").click();
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  await s.seite.mouse.move(700, 520);
  await s.seite.keyboard.press("F1");
  const e = id("hilfe-eintrag-befehl:kurven.rechteck");
  await expect(e).toBeVisible();
  await expect(e).toHaveClass(/\ban\b/);
  await expect(id("hilfe-fenster")).toHaveAttribute("data-abschnitt", "werkzeuge");
  await expect(e).toContainText("läuft gerade");
  await s.seite.keyboard.press("Escape");
  await expect(id("hilfe-fenster")).toHaveCount(0);
  expect((await szene()).befehl).toBe("kurven.rechteck");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  // F1 über einem Werkzeug-Knopf (Tooltip steht) öffnet dessen Eintrag
  await id("band-kurven.kreis").hover();
  await expect(id("tooltip")).toBeVisible({ timeout: 2000 });
  await s.seite.keyboard.press("F1");
  await expect(id("hilfe-eintrag-befehl:kurven.kreis")).toHaveClass(/\ban\b/);
  await s.seite.keyboard.press("Escape");
  await expect(id("hilfe-fenster")).toHaveCount(0);
});

test("1.1 Esc ohne Fokus in der Hilfe: ohne Werkzeug schließt es die Hilfe; läuft ein Werkzeug, bricht Esc zuerst das Werkzeug ab", async () => {
  await mausWeg();
  await s.seite.keyboard.press("F1");
  const h = id("hilfe-fenster");
  await expect(h).toBeVisible();
  await expect(id("hilfe-suche")).toBeFocused(); // die Hilfe setzt den Fokus verzögert; erst wenn er da ist, wirkt der Klick weg davon
  await s.seite.mouse.click(700, 520); // in die Ansicht: der Fokus verlässt die Hilfe, sie bleibt offen (nicht modal)
  await expect(id("hilfe-suche")).not.toBeFocused();
  await expect(h).toBeVisible();
  await s.seite.keyboard.press("Escape");
  await expect(h).toHaveCount(0);
  // mit laufendem Werkzeug: erst das Werkzeug, dann die Hilfe
  await s.seite.keyboard.press("F1");
  await expect(h).toBeVisible();
  await id("band-kurven.rechteck").click();
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  await s.seite.mouse.move(700, 520);
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await expect(h).toBeVisible();
  await s.seite.keyboard.press("Escape");
  await expect(h).toHaveCount(0);
});

test("Befehlssuche „Hilfe“ öffnet das Hilfe-Fenster", async () => {
  await mausWeg();
  await s.seite.mouse.click(700, 520);
  await s.seite.keyboard.press("Space");
  await expect(id("befehlssuche")).toBeVisible();
  await s.seite.keyboard.type("hilfe");
  await s.seite.keyboard.press("Enter");
  await expect(id("hilfe-fenster")).toBeVisible();
  await s.seite.keyboard.press("Escape");
  await expect(id("hilfe-fenster")).toHaveCount(0);
});

test("Einführung beim ersten Start (Schalter des Tests): sechs Schritte durchklicken, je ein echtes Element hervorgehoben; Fertig speichert", async () => {
  await s.seite.evaluate((k) => localStorage.setItem(k, "an"), TOUR_SCHALTER);
  await s.seite.reload();
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await ruhig();
  const tour = id("tour");
  await expect(tour).toBeVisible();
  await expect(tour).toHaveAttribute("data-schritt", "suche");
  // Der Rahmen liegt um die Suche im Kopf
  const rahmen = (await id("tour-rahmen").boundingBox())!;
  const suche = (await id("kopf-suche").boundingBox())!;
  expect(rahmen.x).toBeLessThanOrEqual(suche.x);
  expect(rahmen.x + rahmen.width).toBeGreaterThanOrEqual(suche.x + suche.width);
  await innerhalbFenster(id("tour-karte"));
  await s.seite.screenshot({ path: join(bilder, "tour-suche.png") });
  // Während der Tour gehört die Tastatur der Tour: Leertaste öffnet keine Suche
  await s.seite.keyboard.press("Space");
  await expect(id("befehlssuche")).toHaveCount(0);
  const folge = ["zeichnen", "hochziehen", "szene", "export", "hilfe"];
  for (const schritt of folge) {
    await id("tour-weiter").click();
    await expect(tour).toHaveAttribute("data-schritt", schritt);
    await expect(id("tour-rahmen")).toBeVisible();
    await innerhalbFenster(id("tour-karte"));
  }
  // Tasten: ← zurück, → bzw. Enter weiter
  await s.seite.keyboard.press("ArrowLeft");
  await expect(tour).toHaveAttribute("data-schritt", "export");
  await s.seite.keyboard.press("ArrowRight");
  await expect(tour).toHaveAttribute("data-schritt", "hilfe");
  const hilfeRahmen = (await id("tour-rahmen").boundingBox())!;
  const knopf = (await id("hilfe-knopf").boundingBox())!;
  expect(hilfeRahmen.x).toBeLessThanOrEqual(knopf.x);
  expect(hilfeRahmen.x + hilfeRahmen.width).toBeGreaterThanOrEqual(knopf.x + knopf.width);
  expect(hilfeRahmen.y).toBeLessThanOrEqual(knopf.y);
  await s.seite.screenshot({ path: join(bilder, "tour-hilfe.png") });
  await expect(id("tour-weiter")).toHaveText("Fertig");
  await s.seite.keyboard.press("Enter");
  await expect(tour).toHaveCount(0);
  expect((await einstellungen()).einfuehrung).toBe(false);
});

test("Nach dem Neustart kommt die Einführung nicht wieder; über die Hilfe startbar, Esc überspringt", async () => {
  await s.beenden();
  await starten();
  expect(await s.seite.evaluate((k) => localStorage.getItem(k), TOUR_SCHALTER)).toBe("an"); // der Schalter des Tests gilt weiter …
  await ruhig();
  await expect(id("tour")).toHaveCount(0); // … aber sie ist schon gesehen
  await s.seite.mouse.click(700, 520);
  await s.seite.keyboard.press("F1");
  await id("hilfe-tour").click();
  await expect(id("hilfe-fenster")).toHaveCount(0);
  await expect(id("tour")).toHaveAttribute("data-schritt", "suche");
  await id("tour-weiter").click();
  await expect(id("tour")).toHaveAttribute("data-schritt", "zeichnen");
  // Enter auf „Zurück“ geht zurück (nicht weiter); Tab bleibt in der Karte
  await id("tour-zurueck").focus();
  await s.seite.keyboard.press("Enter");
  await expect(id("tour")).toHaveAttribute("data-schritt", "suche");
  for (let i = 0; i < 4; i++) {
    await s.seite.keyboard.press("Tab");
    expect(await s.seite.evaluate(() => !!document.activeElement?.closest(".tour-karte"))).toBe(true);
  }
  await s.seite.keyboard.press("Escape");
  await expect(id("tour")).toHaveCount(0);
  // Menü Hilfe → Einführung starten, „Überspringen“
  await id("menue-hilfe").click();
  await id("menue-eintrag-hilfe.einfuehrung").click();
  await expect(id("tour")).toBeVisible();
  await id("tour-ueberspringen").click();
  await expect(id("tour")).toHaveCount(0);
  expect((await einstellungen()).einfuehrung).toBe(false);
});

test("Einstellungen → Einführung „beim nächsten Start zeigen“ bringt sie nach dem Neuladen zurück", async () => {
  await s.seite.mouse.click(700, 520);
  await s.seite.keyboard.press("Control+,");
  await expect(id("einstellungen")).toBeVisible();
  const schalter = id("einst-einfuehrung");
  await expect(schalter).not.toBeChecked();
  await s.seite.locator("label.e-schalter", { has: schalter }).click();
  await expect(schalter).toBeChecked();
  await id("einstellungen-zu").click();
  await s.seite.reload();
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await ruhig();
  await expect(id("tour")).toBeVisible();
  await id("tour-ueberspringen").click();
  await expect(id("tour")).toHaveCount(0);
});

test("Einführung in allen vier Anordnungen: jeder Schritt hebt ein sichtbares Element hervor, die Karte bleibt im Fenster", async () => {
  for (const a of ["werkbank", "gefuehrt", "klassisch", "werkstatt"]) {
    await s.seite.evaluate((x) => window.__fw!.anordnungSetzen(x), a);
    await s.seite.locator(`.app2[data-anordnung="${a}"]`).waitFor();
    await s.seite.mouse.click(700, 520);
    await s.seite.keyboard.press("Control+k");
    await s.seite.keyboard.type("Einführung");
    await s.seite.keyboard.press("Enter");
    const tour = id("tour");
    await expect(tour).toHaveAttribute("data-schritt", "suche");
    for (let i = 0; i < 6; i++) {
      await expect(id("tour-rahmen"), `${a}: Schritt ${i + 1}`).toBeVisible();
      await innerhalbFenster(id("tour-karte"));
      const r = (await id("tour-rahmen").boundingBox())!;
      const k = (await id("tour-karte").boundingBox())!;
      const ueberlapp = r.x < k.x + k.width && k.x < r.x + r.width && r.y < k.y + k.height && k.y < r.y + r.height;
      if (r.width < 600 && r.height < 400) expect(ueberlapp, `${a}: Karte verdeckt das Element in Schritt ${i + 1}`).toBe(false);
      if (a === "werkbank" && i === 1) await s.seite.screenshot({ path: join(bilder, "tour-werkbank.png") });
      if (i < 5) await s.seite.keyboard.press("ArrowRight");
    }
    await s.seite.keyboard.press("Escape");
    await expect(tour).toHaveCount(0);
  }
});
