// Design „Formwerk Richtungen“ (0.8.7) in der echten App: Farbwelten und Anordnungen ohne Neustart.
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/design.spec.ts
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string; art: string; handle?: number }[]; auswahl: { objekte: string[] }; befehl: string | null; ansicht: { id?: number; leere?: number; farben?: Record<string, number> } | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const kamera = () => fw(s.seite, (f) => f.kamera());
const id = (t: string) => s.seite.getByTestId(t);
const farbwelt = () => s.seite.evaluate(() => document.documentElement.dataset.farbwelt);
const variable = (n: string) => s.seite.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), n);

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
// RGB eines Bildpunkts (Seitenkoordinaten) – der Screenshot wird in der Seite dekodiert
async function pixel(seite: Page, x: number, y: number): Promise<[number, number, number]> {
  const png = await seite.screenshot({ clip: { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1 } });
  return seite.evaluate(async (b64) => {
    const bild = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(1, 1).getContext("2d")!;
    c.drawImage(bild, 0, 0);
    const d = c.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]] as [number, number, number];
  }, png.toString("base64"));
}
const hell = (p: [number, number, number]) => p[0] + p[1] + p[2];
async function einstellungenAussehen() {
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,");
  await expect(id("einstellungen")).toBeVisible();
  await id("einst-bereich-aussehen").click();
}
async function einstellungenZu() {
  await id("einstellungen-zu").click();
  await expect(id("einstellungen")).toHaveCount(0);
}
async function koerperPixel(): Promise<[number, number, number]> {
  const p = (await s.seite.evaluate((p) => window.__fw!.welt2bild(p), [10, 10, 20] as [number, number, number]))!;
  return pixel(s.seite, p.x, p.y);
}

test.beforeAll(async () => {
  s = await appStarten();
  // Maße des Designs: 1480 × 900 (die Fenstergröße im Headless-Betrieb ist sonst Zufall)
  await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1480, 900));
  await s.seite.waitForFunction(() => window.innerWidth === 1480);
  await ruhig();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(20, 20);
  await tippen(20);
  await ruhig();
  await s.seite.keyboard.press("Escape");
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

let ansichtNr: number | undefined;
let hellLavendel = 0;

test("Frischer Nutzerordner: Farbwelt Schwarz & Lavendel, 3D-Fläche schwarz, Speed-Lines da, Logo-Wortmarke", async () => {
  expect(await farbwelt()).toBe("lavendel");
  expect(await variable("--accent")).toBe("#5a4cff");
  expect(await variable("--app")).toBe("#000000");
  const a = (await szene()).ansicht!;
  expect(a.leere).toBe(0x000000);
  expect(a.farben).toMatchObject({ koerper: 0xd7d7ff, kante: 0x353564, auswahl: 0x8f84ff });
  ansichtNr = a.id;
  expect(ansichtNr).toBeGreaterThan(0);
  await expect(s.seite.locator(".speed-line")).toHaveCount(7);
  await expect(id("wortmarke")).toHaveAttribute("data-art", "graffiti");
  await expect(id("wortmarke").locator("img.wm-logo")).toBeVisible();
  await expect(id("wortmarke").locator("img.wm-schrift")).toBeVisible(); // Schriftzug als Vektorbild, keine Schriftdatei
  expect(await id("wortmarke").locator("img.wm-schrift").evaluate((b: HTMLImageElement) => b.naturalWidth)).toBeGreaterThan(0);
  hellLavendel = hell(await koerperPixel());
  expect(hellLavendel).toBeGreaterThan(300); // der Körper ist hell, kein Schwarz
});

test("Speed-Lines bleiben auch in schmalen Ansichten vollständig außerhalb des Lineals", async () => {
  // Normalerweise begrenzt das Fenster die Breite auf 1180 px. Für den Überlappungs-Grenzfall freigeben.
  const minimum = await s.app.evaluate(({ BrowserWindow }) => {
    const f = BrowserWindow.getAllWindows()[0];
    const alt = f.getMinimumSize();
    f.setMinimumSize(0, 0);
    return alt;
  });
  try {
    for (const breite of [1480, 700]) {
      await s.app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0].setContentSize(b, 900), breite);
      await s.seite.waitForFunction((b) => window.innerWidth === b, breite);
      await ruhig();
      const lineal = id("lineal-links");
      await expect(lineal).toBeVisible();
      await s.seite.mouse.move(0, 0);
      if (breite === 1480) {
        const rand = (await id("speed-lines").boundingBox())!;
        const striche = await s.seite.locator(".speed-line").all();
        for (const [i, strich] of striche.entries()) {
          const b = (await strich.boundingBox())!;
          // Die deutschen Datennamen links/rechts müssen als CSS left/right ankommen.
          const soll = [2, 3, 6].includes(i) ? rand.x + rand.width - b.width : rand.x + 23;
          expect(Math.abs(b.x - soll)).toBeLessThanOrEqual(1);
        }
      }
      const mit = await lineal.screenshot();
      await id("speed-lines").evaluate((e) => { e.style.visibility = "hidden"; });
      const ohne = await lineal.screenshot();
      await id("speed-lines").evaluate((e) => { e.style.visibility = ""; });
      await test.info().attach(`lineal-mit-${breite}`, { body: mit, contentType: "image/png" });
      await test.info().attach(`lineal-ohne-${breite}`, { body: ohne, contentType: "image/png" });
      expect(mit.equals(ohne), `Linkes Lineal bei Fensterbreite ${breite}: Speed-Lines scheinen durch`).toBe(true);
    }
  } finally {
    await s.app.evaluate(({ BrowserWindow }, m) => {
      const f = BrowserWindow.getAllWindows()[0];
      f.setMinimumSize(m[0], m[1]);
      f.setContentSize(1480, 900);
    }, minimum);
    await ruhig();
  }
});

test("Farbwelt Violett: ohne Neustart, dieselbe Ansicht, Körper dunkler, keine Speed-Lines, Raute", async () => {
  const kam = await kamera();
  await einstellungenAussehen();
  await id("einst-farbwelt-midnight").click();
  await expect.poll(farbwelt).toBe("midnight");
  await expect.poll(async () => (await szene()).ansicht?.leere).toBe(0x080a0d);
  await expect.poll(() => variable("--accent")).toBe("#a855f7");
  const a = (await szene()).ansicht!;
  expect(a.id).toBe(ansichtNr);
  expect(a.farben).toMatchObject({ koerper: 0xb8bfcc, kante: 0x1a1e24 });
  await expect(s.seite.locator(".speed-line")).toHaveCount(0);
  await expect(id("wortmarke")).toHaveAttribute("data-art", "raute");
  await einstellungenZu();
  await ruhig();
  expect(await kamera()).toEqual(kam);
  expect(hell(await koerperPixel())).toBeLessThan(hellLavendel);
});

test("Zurück auf Schwarz & Lavendel; 3D-Fläche #14123f → Leerfarbe und Bildpunkt in der Ecke; je Farbwelt gemerkt", async () => {
  await einstellungenAussehen();
  await id("einst-farbwelt-lavendel").click();
  await expect.poll(farbwelt).toBe("lavendel");
  await id("einst-flaeche-14123f").click();
  await expect.poll(async () => (await szene()).ansicht?.leere).toBe(0x14123f);
  await einstellungenZu();
  await ruhig();
  const r = await s.seite.locator(".ansicht2-canvas").boundingBox();
  const [rot, gruen, blau] = await pixel(s.seite, r!.x + r!.width - 6, r!.y + r!.height - 6);
  expect([rot, gruen, blau]).toEqual([0x14, 0x12, 0x3f]);
  // Violett hat seine eigene Fläche (Standard), Schwarz & Lavendel behält #14123f
  await einstellungenAussehen();
  await id("einst-farbwelt-midnight").click();
  await expect.poll(async () => (await szene()).ansicht?.leere).toBe(0x080a0d);
  await id("einst-farbwelt-lavendel").click();
  await expect.poll(async () => (await szene()).ansicht?.leere).toBe(0x14123f);
  await id("einst-hintergrund-standard").click();
  await expect.poll(async () => (await szene()).ansicht?.leere).toBe(0x000000);
});

test("Speed-Lines aus und wieder an; eigene Akzentfarbe färbt Knopf und 3D-Auswahl", async () => {
  await id("einst-speedlines").setChecked(false, { force: true });
  await expect(s.seite.locator(".speed-line")).toHaveCount(0);
  await id("einst-speedlines").setChecked(true, { force: true });
  await expect(s.seite.locator(".speed-line")).toHaveCount(7);
  await id("einst-akzent").fill("#ff0000");
  await expect.poll(() => variable("--accent")).toBe("#ff0000");
  expect(await variable("--knopf-primaer-grund")).not.toBe("#d7d7ff");
  await expect.poll(async () => (await szene()).ansicht?.farben?.auswahl).toBe(0xff0000);
  await id("einst-akzent-standard").click();
  await expect.poll(() => variable("--accent")).toBe("#5a4cff");
  await einstellungenZu();
});

test("Werkstatt (Standard): Rahmenmaße des Designs (Kopf 36, Reiter 34, Band 84, Verlauf 62, Status 26 · Spalten 260/300 ±2 px), ohne Druckerwörter", async () => {
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkstatt");
  const kasten = async (sel: string) => (await s.seite.locator(sel).first().boundingBox())!;
  const nah = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(2);
  nah((await kasten(".kopf2")).height, 36);
  nah((await kasten(".w-reiter")).height, 34);
  nah((await kasten(".w-band")).height, 84);
  nah((await kasten(".verlauf")).height, 62);
  nah((await kasten(".status2")).height, 26);
  nah((await kasten(".ort-links")).width, 260);
  nah((await kasten(".ort-rechts")).width, 300);
  const html = (await s.seite.evaluate(() => document.documentElement.outerHTML)).toLowerCase();
  for (const w of ["druckzeit", "druckbett", "druck-check", "filament", "slicer", "eingemessen", "bereit zum drucken"]) expect(html).not.toContain(w);
  // Farben der Leitflächen (Schwarz & Lavendel): Fenster schwarz, Band = --panel, erhabener Knopf lavendel
  const farbe = (sel: string, prop: string) => s.seite.locator(sel).first().evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop);
  expect(await farbe("body", "background-color")).toBe("rgb(0, 0, 0)");
  expect(await farbe(".w-band", "background-color")).toBe("rgb(13, 13, 13)");
  expect(await farbe(".knopf-primaer", "background-color")).toBe("rgb(215, 215, 255)");
});

test("Band: Reiter aus dem Katalog, Kontext hebt passende Werkzeuge hervor (Kante → Rundung), Klick startet das Werkzeug", async () => {
  await id("werkzeug-reiter-bearbeiten").click();
  await expect(id("band-bearbeiten.rundung")).toBeVisible();
  await expect(id("band-gruppe-Auswahl")).toBeVisible();
  // Quader gewählt (Körper): die Werkzeuge für Kanten sind gedämpft; Auswahl aufheben (Esc): nichts gedämpft
  const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
  await id(`outliner-${q.id}`).click();
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([q.id]);
  await expect(id("band-bearbeiten.rundung")).toHaveClass(/gedaempft/);
  await expect(id("band-bearbeiten.duplizieren")).toHaveClass(/gedaempft/); // kein Kontext-Werkzeug: gedämpft, aber klickbar
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).auswahl.objekte.length).toBe(0);
  await expect(s.seite.locator(".w-bk.gedaempft")).toHaveCount(0);
  // Kante wählen (Kantenmodus, Klick auf die Vorderkante)
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("3");
  const p = (await s.seite.evaluate((p) => window.__fw!.welt2bild(p), [10, 0, 20] as [number, number, number]))!;
  await s.seite.mouse.move(p.x + 2, p.y + 2);
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.click(p.x, p.y);
  await ruhig();
  await expect(id("band-bearbeiten.rundung")).not.toHaveClass(/gedaempft/);
  await expect(id("band-bearbeiten.rundung")).toHaveClass(/passt/);
  await expect(id("band-bearbeiten.duplizieren")).toHaveClass(/gedaempft/);
  await expect(id("werkzeug-reiter-modellieren").locator(".w-reiter-punkt")).toHaveCount(1); // „Ebene im Winkel“ liegt dort
  await id("band-bearbeiten.rundung").click();
  await expect.poll(async () => (await szene()).befehl).toBe("bearbeiten.rundung");
  await expect(id("band-bearbeiten.rundung")).toHaveClass(/an/);
  await expect(id("band-hilfe")).toContainText("Rundung");
  await expect(id("befehlsleiste")).toBeVisible(); // die Karte über der Ansicht
  await expect(s.seite.locator(".befehlsleiste .ok")).toContainText("Anwenden");
  // Anordnungen durchschalten, während der Befehl läuft: Ansicht und Kamera bleiben, der Befehl läuft weiter
  const kam = await kamera();
  const nr = (await szene()).ansicht?.id;
  for (const a of ["klassisch", "werkbank", "gefuehrt", "werkstatt"]) {
    await s.seite.evaluate((a) => window.__fw!.anordnungSetzen(a), a);
    await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", a);
    expect((await szene()).ansicht?.id).toBe(nr);
    expect((await szene()).befehl).toBe("bearbeiten.rundung");
    await expect(id("befehlsleiste")).toBeVisible();
  }
  expect(await kamera()).toEqual(kam);
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});

test("Szenenbaum: gewähltes Objekt aufgeklappt (Erzeuger als Kind), Eigenschaften mit Name, Unterzeile, MASSE; Exportieren öffnet den Export", async () => {
  await s.seite.keyboard.press("1");
  const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
  await id(`outliner-${q.id}`).click();
  await expect(id(`sb-erzeuger-${q.id}`)).toBeVisible();
  await expect(id("eig-name")).toContainText("Quader");
  await expect(id("eig-unter")).toContainText("Erzeuger");
  await expect(id("eig-masse")).toContainText("Volumen");
  await expect(id("eig-masse")).toContainText("8 cm³");
  await id(`sb-pfeil-${q.id}`).click();
  await expect(id(`sb-erzeuger-${q.id}`)).toHaveCount(0);
  await id("export-knopf").click();
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
});

test("Werkbank: randlose Inseln mit den Maßen des Designs, Werkzeugleiste mit Gruppe, Objektkarte, Szene-Klappe; Rundung über die Karte anwenden", async () => {
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("werkbank"));
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkbank");
  await expect(s.seite.locator(".ort")).toHaveCount(0);
  const kasten = async (sel: string) => (await s.seite.locator(sel).first().boundingBox())!;
  const nah = (a: number, b: number, t = 2) => expect(Math.abs(a - b)).toBeLessThanOrEqual(t);
  const breite = await s.seite.evaluate(() => window.innerWidth);
  nah((await kasten(".ansicht2")).width, breite, 1); // das Modell läuft randlos
  nah((await kasten(".kopf-insel")).height, 38);
  nah((await kasten(".wb-suche")).height, 38);
  nah((await kasten(".insel-om .hud2")).height, 38);
  const om = await kasten(".insel-om .hud2");
  nah(om.x + om.width / 2, breite / 2); // Modus-Insel mittig
  const rechts = await kasten(".insel-or");
  nah(rechts.x + rechts.width, breite - 14); // 14 px Rand rechts
  nah((await kasten('[data-testid="wb-reiter-modellieren"]')).width, 42);
  nah((await kasten('[data-testid="wb-reiter-modellieren"]')).height, 42);
  const html = (await s.seite.evaluate(() => document.documentElement.outerHTML)).toLowerCase();
  for (const w of ["druckzeit", "druckbett", "druck-check", "filament", "slicer", "eingemessen", "bereit zum drucken"]) expect(html).not.toContain(w);
  // Gruppe: Klick auf das Symbol klappt auf (210 px, Zeilen mit Taste), zweiter Klick zu, Esc ohne Befehl schließt
  await id("wb-reiter-bearbeiten").click();
  await expect(id("wb-gruppe-bearbeiten")).toBeVisible();
  nah((await kasten('[data-testid="wb-gruppe-bearbeiten"]')).width, 210);
  await expect(id("wb-bearbeiten.rundung")).toContainText("Rundung");
  await id("wb-reiter-bearbeiten").click();
  await expect(id("wb-gruppe-bearbeiten")).toHaveCount(0);
  await id("wb-reiter-modellieren").click();
  await expect(id("wb-koerper.quader")).toBeVisible();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await expect(id("wb-gruppe-modellieren")).toHaveCount(0);
  // Szene-Klappe: der Szenenbaum, Klick wählt; die Objektkarte zeigt Name, Maße und Volumen
  await id("szene-knopf").click();
  const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
  await id(`outliner-${q.id}`).click();
  await expect(id("objektkarte-name")).toContainText("Quader");
  await expect(id("objektkarte-masse")).toContainText("20");
  await expect(id("objektkarte-volumen")).toContainText("8 cm³");
  await id("szene-knopf").click();
  await expect(id("szene-klappe")).toHaveCount(0);
  // Kontext-Insel ohne Befehl, passend zur Auswahl (Körper → Verschieben …)
  await expect(id("kontextleiste")).toBeVisible();
  // Kante wählen, Gruppe öffnen, Rundung starten: die Karte erscheint unten, Anwenden führt aus
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("3");
  const p = (await s.seite.evaluate((p) => window.__fw!.welt2bild(p), [10, 0, 20] as [number, number, number]))!;
  await s.seite.mouse.move(p.x + 2, p.y + 2);
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.click(p.x, p.y);
  await ruhig();
  await expect(id("objektkarte-name")).toContainText("1 Kante");
  await id("wb-reiter-bearbeiten").click();
  await expect(id("wb-bearbeiten.rundung")).toHaveClass(/passt/);
  await id("wb-bearbeiten.rundung").click();
  await expect.poll(async () => (await szene()).befehl).toBe("bearbeiten.rundung");
  await expect(id("wb-bearbeiten.rundung")).toHaveClass(/an/); // der laufende Befehl ist markiert, die Gruppe bleibt offen
  await expect(s.seite.locator(".befehlsleiste.karte .ok")).toContainText("Anwenden");
  await expect(id("kontextleiste")).toHaveCount(0); // die Karte ersetzt die Kontext-Insel
  await s.seite.locator(".befehlsleiste.karte .ok").click();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await ruhig();
  const koerper = (await szene()).objekte.find((o) => o.art === "koerper")!;
  const volumen = await s.seite.evaluate(async (h) => ((await window.__fw!.kern!.anfrage("info", { handle: h })) as { volumen: number }).volumen, koerper.handle!);
  expect(volumen).toBeLessThan(8000 - 1);
  expect(volumen).toBeGreaterThan(7990);
  // Menü klappt in der Kopf-Insel aus
  await id("kopf-menue").click();
  await expect(id("menue-datei")).toBeVisible();
  await id("menue-datei").click();
  await expect(id("menue-eintrag-datei.exportieren")).toBeVisible();
  await s.seite.keyboard.press("Escape");
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("werkstatt"));
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});

test("Geführt: Rahmenmaße des Designs, „Loch für M3-Schraube“ im großen Suchfeld startet die Bohrung, Fertige Teile, Alltagsnamen", async () => {
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("gefuehrt"));
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
  const kasten = async (sel: string) => (await s.seite.locator(sel).first().boundingBox())!;
  const nah = (a: number, b: number, t = 2) => expect(Math.abs(a - b)).toBeLessThanOrEqual(t);
  nah((await kasten(".gf-kopf")).height, 56);
  nah((await kasten(".status2")).height, 30);
  nah((await kasten(".ort-links")).width, 320);
  nah((await kasten(".ort-rechts")).width, 340);
  nah((await kasten(".gf-suche")).width, 560);
  const html = (await s.seite.evaluate(() => document.documentElement.outerHTML)).toLowerCase();
  // Nichts vom Drucker selbst. „Slicer“ ist in dieser Anordnung erlaubt: „Für den Slicer speichern“ nennt nur, wohin die
  // Datei als Nächstes geht
  for (const w of ["druckzeit", "druckbett", "druck-check", "filament", "eingemessen", "bereit zum drucken"]) expect(html).not.toContain(w);
  // Quader gewählt: Alltagsnamen („Kanten weicher machen“ erst bei Kanten), Dein Teil mit Maßen
  const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
  await id(`outliner-${q.id}`).click();
  await expect(id("dein-teil-name")).toContainText("Quader");
  await expect(id("dein-teil-masse")).toContainText("20");
  await expect(id("keine-hinweise")).toBeVisible();
  await expect(id("gf-transform.verschieben")).toContainText("Teil verschieben");
  await expect(id("gf-transform.verschieben")).toContainText("Verschieben");
  // Fertige Teile: sechs Chips und „+ N weitere“ (die Suche zeigt dann alle Bausteine)
  await expect(s.seite.locator('[data-testid^="fertig-"]')).toHaveCount(6);
  await id("fertige-mehr").click();
  await expect(id("befehlssuche")).toBeVisible();
  expect(await s.seite.locator(".suche-zeile").count()).toBeGreaterThan(6);
  await s.seite.keyboard.press("Escape");
  await expect(id("befehlssuche")).toHaveCount(0);
  // Das große Suchfeld: Getipptes geht in die Suche, Enter startet die Bohrung
  await id("gf-suche").pressSequentially("Loch für M3-Schraube");
  await expect(id("befehlssuche")).toBeVisible();
  await expect(s.seite.locator(".suche-eingabe")).toHaveValue("Loch für M3-Schraube");
  await expect(s.seite.locator(".suche-zeile").first()).toContainText("Bohrung");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.bohrung");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  // Menü klappt aus
  await id("kopf-menue").click();
  await expect(id("menue-datei")).toBeVisible();
  await s.seite.keyboard.press("Escape");
  await id("kopf-menue").click();
  await expect(id("menue-datei")).toBeHidden();
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});

// Kleine Fenster: Mindestgröße der App freigeben, damit auch 1024 × 640 geprüft werden kann; danach zurück auf 1480 × 900
async function fensterGroesse(b: number, h: number) {
  await s.app.evaluate(({ BrowserWindow }, [b, h]) => {
    const f = BrowserWindow.getAllWindows()[0];
    f.setMinimumSize(0, 0);
    f.setContentSize(b, h);
  }, [b, h]);
  await s.seite.waitForFunction(([b, h]) => window.innerWidth === b && window.innerHeight === h, [b, h]);
  await ruhig();
}
async function fensterZurueck() {
  await s.app.evaluate(({ BrowserWindow }) => {
    const f = BrowserWindow.getAllWindows()[0];
    f.setMinimumSize(1180, 700);
    f.setContentSize(1480, 900);
  });
  await s.seite.waitForFunction(() => window.innerWidth === 1480 && window.innerHeight === 900);
  await ruhig();
}
const schneiden = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("Geführt, kleine Fenster: Suchfeld läuft nicht unter „Menü“, Befehlsleiste deckt den Würfel nicht, Fertige Teile behalten ihre zweite Reihe, rechts keine leere Fläche", async () => {
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("gefuehrt"));
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
  const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
  await id(`outliner-${q.id}`).click();
  await ruhig();
  const kasten = async (sel: string) => (await s.seite.locator(sel).first().boundingBox())!;
  try {
    // Fertige Teile: bei 1480 × 900 und gewähltem Teil liegt die ganze zweite Chip-Reihe im sichtbaren Teil der linken Spalte
    const ketten = await s.seite.evaluate(() => {
      const spalte = document.querySelector<HTMLElement>('.pnl[data-panel="werkzeuge"] .pnl-inhalt')!.getBoundingClientRect();
      const chips = [...document.querySelectorAll<HTMLElement>('[data-testid="fertige-teile"] .gf-chip')].map((c) => c.getBoundingClientRect());
      return { unten: spalte.bottom, chips: chips.map((c) => c.bottom) };
    });
    expect(ketten.chips.length).toBeGreaterThan(5);
    expect.soft(Math.max(...ketten.chips), "letzte Chip-Reihe ganz sichtbar").toBeLessThanOrEqual(ketten.unten);
    // Rechts: das Panel mit dem Speichern-Knopf ist nur so hoch wie sein Inhalt, keine leere Fläche darüber
    expect.soft((await kasten('.dock-rechts .pnl[data-panel="befehl"]')).height).toBeLessThan(200);
    for (const [b, h] of [[1180, 700], [1024, 640]] as const) {
      await fensterGroesse(b, h);
      // Kopfzeile: das Suchfeld endet links vom Knopf „Menü“
      const suche = await kasten(".gf-suche");
      const menue = await kasten('[data-testid="kopf-menue"]');
      expect.soft(suche.x + suche.width, `Suchfeld endet vor „Menü“ bei ${b}`).toBeLessThanOrEqual(menue.x);
      // Befehlsleiste in der höchsten Form (Export mit „Mehr“): der Würfel bleibt frei
      await id("export-knopf").click();
      await id("mehr").click();
      await expect(s.seite.locator(".befehlsleiste")).toBeVisible();
      await ruhig();
      expect.soft(schneiden(await kasten(".befehlsleiste"), await kasten('[data-testid="wuerfel"]')), `Leiste deckt den Würfel bei ${b}`).toBe(false);
      await s.seite.keyboard.press("Escape");
      await expect.poll(async () => (await szene()).befehl).toBe(null);
    }
  } finally {
    await fensterZurueck();
  }
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});

test("Geführt, leere Szene: der Hinweis liegt bei Mindestgröße ganz in der Ansicht, rechts vom Lineal", async () => {
  const t = await appStarten();
  try {
    await fw(t.seite, (f) => f.untaetig());
    await t.seite.evaluate(() => window.__fw!.anordnungSetzen("gefuehrt"));
    await expect(t.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
    await expect(t.seite.getByTestId("leer-hinweis")).toBeVisible();
    for (const [b, h] of [[1180, 700], [1024, 640]] as const) {
      await t.app.evaluate(({ BrowserWindow }, [b, h]) => {
        const f = BrowserWindow.getAllWindows()[0];
        f.setMinimumSize(0, 0);
        f.setContentSize(b, h);
      }, [b, h]);
      await t.seite.waitForFunction(([b, h]) => window.innerWidth === b && window.innerHeight === h, [b, h]);
      await fw(t.seite, (f) => f.untaetig());
      const m = await t.seite.evaluate(() => {
        const lineal = document.querySelector('[data-testid="lineal-links"]')!.getBoundingClientRect();
        const ansicht = document.querySelector(".ansicht2")!.getBoundingClientRect();
        const r = document.createRange();
        r.selectNodeContents(document.querySelector('[data-testid="leer-hinweis"]')!);
        const z = r.getBoundingClientRect();
        return { links: z.left, rechts: z.right, linealRechts: lineal.right, ansichtRechts: ansicht.right };
      });
      expect(m.links, `Hinweis links vom Lineal verdeckt bei ${b}`).toBeGreaterThanOrEqual(m.linealRechts);
      expect(m.rechts, `Hinweis ragt rechts hinaus bei ${b}`).toBeLessThanOrEqual(m.ansichtRechts);
    }
  } finally {
    await t.beenden();
  }
});

test("Klassisch: Namen in der Werkzeugliste („Lampenschirm“) brechen nicht mitten im Wort um", async () => {
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("klassisch"));
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "klassisch");
  const name = s.seite.locator(".w-name", { hasText: /^Lampenschirm$/ });
  await name.scrollIntoViewIfNeeded();
  const zeilen = await name.evaluate((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)));
  expect(zeilen, "ein Wort, eine Zeile").toBe(1);
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("werkstatt"));
});

test("Hinweise: ein offenes Netz zeigt Nächster Schritt, Hinweis und Pin am Modell; Beheben repariert; in der Werkbank „Ansehen ›“ blendet den Pin ein", async () => {
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("gefuehrt"));
  await s.seite.evaluate(() => window.__fwNetz!.befehleAnmelden());
  // Würfel aus Dreiecken, 2 fehlen → offen
  const netzId = await s.seite.evaluate(() => {
    const m = [60, 0, 10], a = 20, h = a / 2;
    const p = [[-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h], [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]].map((q) => [q[0] + m[0], q[1] + m[1], q[2] + m[2]]);
    const t = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].slice(0, 10);
    return window.__fwNetz!.anlegen("Figur", new Float32Array(t.flatMap((d) => d.flatMap((i) => p[i]))));
  });
  await ruhig();
  await s.seite.mouse.move(420, 760); // ein freier Punkt der Ansicht (die Pin-Karte liegt über der Mitte)
  await s.seite.keyboard.press("Home"); // alles zeigen: das Netz liegt neben dem Quader
  await ruhig();
  await expect(id("naechster-schritt")).toBeVisible();
  await expect(id("naechster-schritt-titel")).toContainText("STL-Teil nicht dicht");
  await expect(id(`hinweis-netz:${netzId}`)).toContainText("offene Kanten");
  await expect(id(`pin-netz:${netzId}`).locator(".pin-karte")).toBeVisible();
  // Werkbank: ohne Auswahl keine Karte; mit Auswahl die Hinweiszeile, der Pin erst nach „Ansehen ›“, Esc blendet ihn aus
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("werkbank"));
  await expect(id(`pin-netz:${netzId}`)).toHaveCount(0);
  await s.seite.evaluate((i) => window.__fwNetz!.waehlen([i]), netzId);
  await expect(id("objektkarte-hinweise")).toContainText("1 Hinweis");
  await id("hinweise-ansehen").click();
  await expect(id(`pin-netz:${netzId}`).locator(".pin-karte")).toBeVisible();
  await s.seite.mouse.move(420, 760);
  await s.seite.keyboard.press("Escape");
  await expect(id(`pin-netz:${netzId}`)).toHaveCount(0);
  // Geführt: Beheben am Nächsten Schritt startet „Netz reparieren“ am Netz; danach ist das Netz dicht und der Hinweis weg
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("gefuehrt"));
  await expect(id("naechster-schritt")).toBeVisible();
  await id("naechster-schritt-knopf").click();
  await expect(id("keine-hinweise")).toBeVisible({ timeout: 20_000 });
  await expect(id("naechster-schritt")).toHaveCount(0);
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("werkstatt"));
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});

test("Farbwelt und 3D-Fläche bleiben über ein Neuladen erhalten; keine Fehler", async () => {
  await einstellungenAussehen();
  await id("einst-farbwelt-hell").click();
  await expect.poll(farbwelt).toBe("hell");
  await einstellungenZu();
  await s.seite.reload();
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await ruhig();
  expect(await farbwelt()).toBe("hell");
  expect(await variable("--app")).toBe("#f4f5f7");
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
