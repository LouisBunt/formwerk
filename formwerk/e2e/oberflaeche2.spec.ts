// Oberfläche 2.0 (formwerk2.html) gegen fwkern: Abnahme Abschnitt 0 („öffnet die Befehlssuche“) und der
// Tastatur-Ablauf aus Abschnitt A – Rechteck „40⇥20⏎“, Hochziehen „10⏎“, Rundung, G X „15⏎“, Undo/Redo –, dazu
// die Bohrung per Tastatur (L, G, T, Klick, Enter → Volumen analytisch) und Getipptes zwischen zwei Befehlen.
import { expect, test } from "@playwright/test";
import { startZugabe } from "../src/daten/startwerte.ts";
import { lochMasse } from "../src/daten/normteile.ts";
import { appStarten, fw, lagebericht, type Sitzung } from "./app.ts";

let s: Sitzung;
type Szene = {
  objekte: { id: string; art: string; handle: number | null; platzierung: number[] }[];
  auswahl: { objekte: string[]; teile: { objekt: string; art: string; tag: number }[] };
  regionen: { id: string }[];
  befehl: string | null;
  hinweis: string | null;
  darstellung: string[];
};
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const volumen = (h: number) => s.seite.evaluate(async (h) => (await window.__fw!.kern!.anfrage("info", { handle: h })).volumen, h);
async function klickWelt(p: [number, number, number]) {
  const b = await fw(s.seite, (f) => f.welt2bild([0, 0, 0]));
  const q = await s.seite.evaluate((p) => window.__fw!.welt2bild(p), p);
  expect(b && q).toBeTruthy();
  await s.seite.mouse.move(q!.x + 3, q!.y + 3);
  await s.seite.mouse.move(q!.x, q!.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
}

test.beforeAll(async () => {
  s = await appStarten();
  await s.seite.goto("app://bundle/formwerk2.html");
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Leertaste öffnet die Befehlssuche, Escape schließt sie", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await expect(s.seite.getByTestId("befehlssuche")).toBeVisible();
  await s.seite.keyboard.type("fillet");
  await expect(s.seite.locator(".suche-zeile").first()).toContainText("Rundung");
  await s.seite.keyboard.press("Escape");
  await expect(s.seite.getByTestId("befehlssuche")).toHaveCount(0);
});

test("Ruhender Zeiger über der Liste wählt keine Zeile: Enter nimmt den besten Treffer, erst echte Bewegung wählt", async () => {
  // Der Zeiger ruht dort, wo die Suche ihre 5. Zeile zeigt. Öffnet sie darunter bzw. rückt die Liste beim Tippen
  // unter ihm weiter, meldet Chromium Maus-Ereignisse ohne Bewegung – vorher wurde so die Zeile unter dem Zeiger
  // gewählt, und Enter startete sie statt des besten Treffers (ebenen.spec: „Maß getrieben“ statt „Ebene versetzt“)
  const zeilen = s.seite.locator(".suche-zeile");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await expect(s.seite.getByTestId("befehlssuche")).toBeVisible();
  const z = (await zeilen.nth(4).boundingBox())!;
  await s.seite.keyboard.press("Escape");
  await s.seite.mouse.move(z.x + z.width / 2, z.y + z.height / 2);
  await s.seite.keyboard.press("Space");
  await expect(zeilen.nth(4)).toBeVisible();
  await s.seite.waitForTimeout(300); // die Hover-Nachführung des Browsers kommt mit dem nächsten Bild
  await expect(zeilen.first()).toHaveClass(/gewaehlt/);
  await s.seite.keyboard.type("e"); // viele Treffer: unter dem Zeiger steht danach eine andere Zeile
  await expect(s.seite.locator(".suche-eingabe")).toHaveValue("e");
  expect(await zeilen.count()).toBeGreaterThan(5);
  await s.seite.waitForTimeout(300);
  await expect(zeilen.first()).toHaveClass(/gewaehlt/);
  await expect(s.seite.locator(".suche-zeile.gewaehlt")).toHaveCount(1);
  // echte Bewegung wählt weiter die Zeile unter dem Zeiger
  const ziel = (await zeilen.nth(2).boundingBox())!;
  await s.seite.mouse.move(ziel.x + ziel.width / 2, ziel.y + ziel.height / 2, { steps: 3 });
  await expect(zeilen.nth(2)).toHaveClass(/gewaehlt/);
  await s.seite.keyboard.press("Escape");
  await expect(s.seite.getByTestId("befehlssuche")).toHaveCount(0);
  await s.seite.locator(".ansicht2-canvas").hover(); // wie nach dem ersten Test
});

test("Rechteck über die Suche, „40 ⇥ 20 ⏎“ → eine Region", async () => {
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("rechteck");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  await klickWelt([0, 0, 0]);
  await expect.poll(async () => (await szene()).hinweis).toContain("Gegenecke");
  await s.seite.keyboard.type("40");
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type("20");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const sz = await szene();
  expect(sz.befehl).toBeNull();
  expect(sz.objekte.filter((o) => o.art === "skizze")).toHaveLength(1); // F11 B1: Rechteck = Skizze
  expect(sz.regionen).toHaveLength(1);
  expect(sz.darstellung).toContain(sz.regionen[0].id);
});

test("E „10 ⏎“ → Körper mit 8000 mm³, angezeigt und ausgewählt", async () => {
  await s.seite.keyboard.press("e");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Höhe");
  await s.seite.keyboard.type("10");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const sz = await szene();
  const k = sz.objekte.find((o) => o.art === "koerper")!;
  expect(k).toBeTruthy();
  expect(Math.abs((await volumen(k.handle!)) - 8000)).toBeLessThan(0.8);
  expect(sz.auswahl.objekte).toEqual([k.id]);
  await expect.poll(async () => (await szene()).darstellung).toContain(k.id);
  await expect(s.seite.getByTestId("volumen")).toContainText("8");
});

test("Kanten-Modus: obere Kante anklicken, B „2 ⏎“ → gültiger gerundeter Körper", async () => {
  await s.seite.keyboard.press("3");
  // Der Körper muss gezeichnet sein, bevor die Ansicht ihn einpasst (ansicht2 rahmt beim ersten Körper die gerade
  // gezeichneten Teile). Dann feste Iso-Ansicht (Strg+0) und erst danach klicken: Ohne sie lag die Kamera je nach
  // Lauf anders (Diagnose: x = 480 in vier Läufen, 593 in einem) und der Klick traf die Rechteck-Kurve auf z = 0
  // statt die Kante auf z = 10.
  await expect.poll(async () => {
    const z = await szene();
    const k = z.objekte.find((o) => o.art === "koerper");
    return !!k && z.darstellung.includes(k.id);
  }).toBe(true);
  await s.seite.keyboard.press("Control+0");
  await ruhig();
  // Mitte der vorderen oberen Kante (y = 0, z = 10) im Rechteck 0..40 × 0..20
  await klickWelt([20, 0, 10]);
  await expect.poll(async () => (await szene()).auswahl.teile.length).toBe(1).catch(async (e) => {
    const ecken = { klick: [20, 0, 10], a: [0, 0, 10], b: [40, 0, 10], c: [40, 20, 10], d: [0, 20, 10], u: [0, 0, 0] } as Record<string, [number, number, number]>;
    throw new Error(`Kante nicht gewählt – ${await lagebericht(s.seite, ecken)}`, { cause: e });
  });
  await s.seite.keyboard.press("b");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Radius");
  await s.seite.keyboard.press("Control+a"); // Vorgabe im Feld ersetzen
  await s.seite.keyboard.type("2");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const k = (await szene()).objekte.find((o) => o.art === "koerper")!;
  const v = await volumen(k.handle!);
  expect(v).toBeLessThan(8000);
  expect(v).toBeGreaterThan(7900);
});

test("G X „15 ⏎“ verschiebt; Rückgängig/Wiederholen über Strg+Z/Strg+Y", async () => {
  await s.seite.keyboard.press("1");
  await s.seite.keyboard.press("Escape");
  const k0 = (await szene()).objekte.find((o) => o.art === "koerper")!;
  const q = await s.seite.evaluate(() => window.__fw!.welt2bild([20, 10, 10]));
  await s.seite.mouse.click(q!.x, q!.y);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([k0.id]);
  await s.seite.keyboard.press("g");
  await s.seite.keyboard.press("x");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("entlang X");
  await s.seite.keyboard.type("15");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const k1 = (await szene()).objekte.find((o) => o.art === "koerper")!;
  expect(k1.platzierung[12]).toBeCloseTo(15, 6);
  await s.seite.screenshot({ path: ".e2e-ergebnisse/oberflaeche2.png" });
  for (let i = 0; i < 12 && (await szene()).objekte.length > 0; i++) await s.seite.keyboard.press("Control+z");
  expect((await szene()).objekte).toHaveLength(0);
  for (let i = 0; i < 12; i++) await s.seite.keyboard.press("Control+y");
  await ruhig();
  expect((await szene()).objekte.find((o) => o.art === "koerper")!.platzierung[12]).toBeCloseTo(15, 6);
});

test("Verschieben: nur Y tippen (X bleibt leer = 0)", async () => {
  const k0 = (await szene()).objekte.find((o) => o.art === "koerper")!;
  const q = await s.seite.evaluate(() => window.__fw!.welt2bild([35, 10, 10]));
  await s.seite.mouse.click(q!.x, q!.y);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([k0.id]);
  const y0 = k0.platzierung[13];
  await s.seite.keyboard.press("g");
  await expect.poll(async () => (await szene()).befehl).toBe("transform.verschieben");
  await s.seite.getByTestId("feld-Y").click();
  await s.seite.keyboard.type("5");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const k1 = (await szene()).objekte.find((o) => o.art === "koerper")!;
  expect(k1.platzierung[13]).toBeCloseTo(y0 + 5, 6);
  expect(k1.platzierung[12]).toBeCloseTo(k0.platzierung[12], 6);
});

// F13 D1: kein Drucker mehr – die Statusleiste zeigt rechts Raster und Fang, die rechte Spalte nur Befehl und Eigenschaften
test("Druckerfrei: Statusleiste ohne Druckerwahl, rechte Spalte mit genau zwei Reitern (Befehl, Eigenschaften)", async () => {
  await expect(s.seite.locator(".status2")).toContainText("Raster 1 cm · Fang an · Strg = aus");
  await expect(s.seite.locator('[data-testid^="drucker-wahl"]')).toHaveCount(0);
  await expect(s.seite.getByTestId("reiter-druckcheck")).toHaveCount(0);
  await expect(s.seite.locator(".reiter2 [role=tab]")).toHaveText(["Eigenschaften"]);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("gehäuse");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.gehaeuse");
  await expect(s.seite.locator(".reiter2 [role=tab]")).toHaveText(["Befehl", "Eigenschaften"]);
  await s.seite.keyboard.press("Escape");
  await ruhig();
});

test("Strg+S speichert ein Projekt v2 (Testmodus: ohne Dialog), Markierung verschwindet", async () => {
  await expect(s.seite.getByTestId("projektname")).toContainText("●");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+s");
  await expect(s.seite.getByTestId("projektname")).not.toContainText("●", { timeout: 10_000 });
  const ordner = await s.app.evaluate(({ app }) => app.getPath("userData"));
  const { readdirSync, readFileSync } = await import("node:fs");
  const { unzipSync, strFromU8 } = await import("fflate");
  const datei = readdirSync(ordner).find((n) => n.endsWith(".3mf"))!;
  const teile = unzipSync(readFileSync(`${ordner}/${datei}`));
  const projekt = JSON.parse(strFromU8(teile["Metadata/formwerk.json"]));
  expect(projekt.manifest.version).toBe(3); // Projektformat 3 seit F13 (0.8.6)
  expect(projekt.objekte.some((o: { art: string }) => o.art === "koerper")).toBe(true);
  expect(Object.keys(teile).some((n) => n.startsWith("Formwerk/shapes/"))).toBe(true);
});

// Kern-Anfragen einer Art verzögern (window.__fw.kern ist der rohe Kern hinter zustand.k()); 0 = wieder sofort
const kernVerzoegern = (art: string, ms: number) =>
  s.seite.evaluate(
    ({ art, ms }) => {
      const k = window.__fw!.kern!;
      type Roh = (art: string, daten: unknown, opt?: unknown) => Promise<unknown>;
      const w = window as unknown as { __verzoegert: Record<string, number>; __anfrageRoh?: Roh };
      w.__verzoegert ??= {};
      if (!w.__anfrageRoh) {
        const roh = (w.__anfrageRoh = k.anfrage.bind(k) as unknown as Roh);
        const verzoegert: Roh = (a, daten, opt) => ((w.__verzoegert[a] ?? 0) > 0 ? new Promise((r) => setTimeout(r, w.__verzoegert[a])).then(() => roh(a, daten, opt)) : roh(a, daten, opt));
        k.anfrage = verzoegert as unknown as typeof k.anfrage;
      }
      w.__verzoegert[art] = ms;
    },
    { art, ms },
  );
const platte = { min: [-40, 0, 0] as const, mitte: [-30, 10, 10] as [number, number, number] };

test("Bohrung per Tastatur: Platte, L, G (M4), 3× T (Senkkopf), Klick auf die Oberseite, Enter → Volumen analytisch; ein Rückgängig", async () => {
  test.setTimeout(90_000);
  // Platte 20 × 20 × 10 ab (−40, 0) – Ecke getippt, damit die Maße exakt sind
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await s.seite.keyboard.type(String(platte.min[0]));
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type(String(platte.min[1]));
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Gegenecke");
  await s.seite.keyboard.type("20");
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type("20");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Höhe");
  await s.seite.keyboard.type("10");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const id = (await szene()).auswahl.objekte[0];
  const { handle: h0, platzierung: lage0 } = (await szene()).objekte.find((o) => o.id === id)!;
  const handle0 = h0!;
  expect(await volumen(handle0)).toBeCloseTo(4000, 3);
  // Von oben (Strg+7): die Oberseite liegt offen – Pos1 (fitToBox) blickt von vorn, ein Klick träfe die Stirnseite
  await s.seite.keyboard.press("Control+7");
  await ruhig();

  // L startet die Bohrung (Vorgabe M3 Durchgang), G → M4, T ×3 → Durchgang › Zylinderkopf › Linsenkopf › Senkkopf
  await s.seite.keyboard.press("l");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.bohrung");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Bohrung M3 Durchgang");
  await s.seite.keyboard.press("g");
  for (let i = 0; i < 3; i++) await s.seite.keyboard.press("t");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Bohrung M4 Senkkopf: ebene Fläche anklicken");
  await expect(s.seite.getByTestId("befehl-info")).toContainText("Kegelsenkung");
  await expect(s.seite.getByTestId("befehl-info")).not.toContainText("Drucker"); // F13: keine Druckerzeile mehr
  await expect(s.seite.getByTestId("abschnitt-klappe-Zugaben")).toHaveAttribute("aria-expanded", "false"); // Zugaben eingeklappt
  await klickWelt(platte.mitte);
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("weitere Stellen anklicken");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  expect((await szene()).befehl).toBeNull();

  // Erwartung analytisch (Startwerte 0,4er): Schaft durch 10 mm + 90°-Kegel von r_k an der Fläche bis r_s
  const m = lochMasse("M4", "senkkopf", { passung: "normal" }, startZugabe());
  const [rs, rk] = [m.schaft.d / 2, m.kopf!.d / 2];
  expect([m.schaft.d, m.kopf!.d]).toEqual([4.7, 9.43]); // ISO 273 mittel 4,5 + 0,2 · DIN 74 9,18 + 0,25
  const h = rk - rs;
  const weg = Math.PI * rs * rs * 10 + (Math.PI * h * (rk * rk + rk * rs + rs * rs)) / 3 - Math.PI * rs * rs * h;
  const o = (await szene()).objekte.find((x) => x.id === id)!;
  expect(o.handle).not.toBe(handle0);
  expect(Math.abs((await volumen(o.handle!)) - (4000 - weg)) / (4000 - weg)).toBeLessThan(1e-4);
  expect(o.platzierung).toEqual(lage0); // lokal gebohrt, die Platzierung bleibt
  await expect(s.seite.getByTestId("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Bohrung M4 Senkkopf");
  await s.seite.screenshot({ path: ".e2e-ergebnisse/bohrung.png" });

  // ein Schritt: Rückgängig gibt die Platte zurück, Wiederholen das Loch
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).objekte.find((x) => x.id === id)!.handle).toBe(handle0);
  await s.seite.keyboard.press("Control+y");
  await ruhig();
  expect((await szene()).objekte.find((x) => x.id === id)!.handle).toBe(o.handle);
});

// Fund 6 (Greifen-Prüfung): Zahlen, die getippt werden, während ein Befehl zwischen zwei Fragen rechnet, wartet
// der Tipp-Puffer auf die nächste Frage – aber nur im selben Befehlslauf, sonst bestätigte „5 ⏎“ einen anderen
test("Getipptes gehört dem Befehl, in dem getippt wurde: „5 ⏎“ während der Kern rechnet, Esc, neuer Befehl per Klick → Feld leer, nichts bestätigt", async () => {
  test.setTimeout(60_000);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("rechteck");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  await s.seite.keyboard.press("Control+7"); // von oben: die Oberseite der Platte liegt offen
  await ruhig();
  await kernVerzoegern("info", 2000); // die Ebene der angeklickten Fläche kommt erst nach 2 s
  try {
    await klickWelt([-36, 4, 10]); // Oberseite der Platte, neben der Senkung
    await expect.poll(async () => (await szene()).hinweis, { timeout: 1500 }).toBeNull(); // „rechnet …“
    await s.seite.keyboard.type("5");
    await s.seite.keyboard.press("Enter");
    await s.seite.keyboard.press("Escape");
    await expect.poll(async () => (await szene()).befehl).toBeNull();
  } finally {
    await kernVerzoegern("info", 0);
  }
  await ruhig();
  // Kreis per Klick (F14: im Band „Modellieren › Zeichnen“ der Werkstatt)
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await s.seite.getByTestId("band-kurven.kreis").click();
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Mittelpunkt");
  await s.seite.waitForTimeout(300); // Felder und ein (falscher) Enter nach setTimeout hätten jetzt gegriffen
  await expect(s.seite.getByTestId("feld-X")).toHaveValue("");
  expect((await szene()).befehl).toBe("kurven.kreis");
  expect((await szene()).hinweis).toContain("Mittelpunkt");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("keine unbehandelten Fehler in der Oberfläche 2.0", async () => {
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
