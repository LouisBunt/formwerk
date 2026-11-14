// Konstruktionsebenen (F11 A2) in der echten App: „Ebene versetzt“ über die Suche an der Oberseite (z = 15, gezeichnet,
// mit Namen, gewählt), darauf ein Rechteck (kurve.ebene = die Ebene), Körper verschieben → die Ebene folgt, das Rechteck
// bleibt als freie Kurve liegen; Doppelklick → Bearbeiten mit vorbelegtem Versatz; mittig zwischen Oberseite und
// rechter Seite, im Winkel an der Vorderkante + darauf zeichnen; Oberseite wegschneiden → verwaist (gestrichelt),
// Undo/Redo; Ansicht → Ebenen blendet aus; Speichern (Strg+S) und Öffnen → Bezug, verwaist und Lage bitgleich; im
// Winkel per Klick mitten auf eine Kante im Körper-Modus (Fang „Mitte“).
// Die Geometrie prüft scripts/ebenen-test.ts (beide Kerne); hier geht es um Ansicht, Maus und Befehle.
//   npx vite build --outDir /tmp/…/dist-f11 && FORMWERK_DIST=/tmp/…/dist-f11 npx playwright test -c e2e/playwright.config.ts e2e/ebenen.spec.ts
import { expect, test } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { appStarten, fw, type Sitzung, skizzenHuelle } from "./app.ts";

let s: Sitzung;
type V3 = [number, number, number];
type Ebene = { ursprung: V3; normale: V3; xRichtung: V3 };
type Obj = { id: string; art: string; name: string; handle: number | null; platzierung: number[]; ebene?: Ebene; modell?: { punkte: { n: number; u: number; v: number }[]; elemente: { art: string; p: number[]; r?: number }[] }; bezug?: { art: string; ziele: { objekt: string; tag?: number }[]; versatz?: number; winkel?: number } | null; verwaist?: boolean };
type Szene = {
  objekte: Obj[];
  auswahl: { objekte: string[]; teile: { objekt: string; art: string; tag: number }[] };
  befehl: string | null;
  hinweis: string | null;
  felder: { name: string; wert: number | null }[];
  ansicht?: { ebenen?: { id: string; ecken: V3[]; verwaist: boolean; sichtbar: boolean }[] } | null;
};
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const nahe = (a: readonly number[], b: readonly number[], tol = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) <= tol);
const ebenen = async () => (await szene()).objekte.filter((o) => o.art === "ebene");
const darstellung = async (id: string) => (await szene()).ansicht?.ebenen?.find((e) => e.id === id);

async function befehl(name: string, id: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(name);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(id);
}
async function klickBei(p: { x: number; y: number }, mod?: "Shift") {
  await s.seite.mouse.move(p.x + 3, p.y + 3);
  await s.seite.mouse.move(p.x, p.y);
  if (mod) await s.seite.keyboard.down(mod);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  if (mod) await s.seite.keyboard.up(mod);
}
async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function quader(x: number, y: number, b: number, t: number, h: number) {
  await befehl("quader", "koerper.quader");
  await tippen(x, y);
  await tippen(b, t);
  await tippen(h);
  await ruhig();
  return (await szene()).objekte.at(-1)!;
}
async function waehlen(id: string) {
  await s.seite.keyboard.press("Escape");
  await s.seite.getByTestId(`outliner-${id}`).click();
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([id]);
}

let a: Obj, oben: Obj;

// Die Tests bauen aufeinander auf: Scheitert einer, läuft beim zweiten Versuch (CI) die ganze Datei neu – nicht nur der
// gescheiterte Test auf einer frischen, leeren App.
test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  a = await quader(0, 0, 20, 20, 10);
  await s.seite.keyboard.press("f"); // auf den Quader einpassen
  await ruhig();
  await s.seite.keyboard.press("Escape");
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Ebene versetzt: Oberseite anklicken, „5 ⏎“ → Ebene bei z = 15, gezeichnet mit Namen, gewählt, ein Schritt", async () => {
  await befehl("ebene versetzt", "ebene.versetzt");
  await klickBei(await bild([10, 10, 10]));
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Versatz");
  await tippen(5);
  await ruhig();
  oben = (await ebenen()).at(-1)!;
  expect(oben.name).toBe("Ebene 1");
  // Ursprung = Lot vom Körper-Ursprung: beim Quader-Erzeuger (F13 A3) die Grundflächen-Mitte (10, 10, 0)
  expect(nahe(oben.ebene!.ursprung, [10, 10, 15]) && nahe(oben.ebene!.normale, [0, 0, 1])).toBe(true);
  expect(oben.bezug).toMatchObject({ art: "flaeche", versatz: 5 });
  expect((await szene()).auswahl.objekte).toEqual([oben.id]);
  const d = await darstellung(oben.id);
  expect(d && d.ecken.every((p) => Math.abs(p[2] - 15) < 1e-9)).toBe(true);
  // 1,2 × Ausdehnung der Oberseite (20 mm) = 24 mm, mittig über dem Schwerpunkt (10, 10)
  expect(nahe(d!.ecken[0], [-2, -2, 15], 1e-6) && nahe(d!.ecken[2], [22, 22, 15], 1e-6), JSON.stringify(d!.ecken)).toBe(true);
  await expect(s.seite.locator(`[data-testid="ebene-name-${oben.id}"]`)).toHaveText("Ebene 1");
  await expect(s.seite.getByTestId("ebene-zustand")).toContainText(`folgt „${a.name}“`);
  // ein Schritt: Strg+Z nimmt die Ebene weg, Strg+Y bringt sie wieder
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(await ebenen()).toHaveLength(0);
  await s.seite.keyboard.press("Control+y");
  await ruhig();
  expect((await ebenen()).map((e) => e.id)).toEqual([oben.id]);
});

test("Auf der Ebene zeichnen: Rechteck „10 ⇥ 6“ → Skizze, skizze.ebene = die Ebene (z = 15), Bezug Ebene", async () => {
  await befehl("rechteck", "kurven.rechteck");
  // ein Punkt der Ebene außerhalb des Quaders (Rahmen oder Füllung – beides ist die Ebene), von oben gesehen: seit der
  // Ansicht ohne Druckbett (F13 A1, engerer Ausschnitt) lag die Stelle hinten links in Iso unter der Modus-Leiste, und
  // vorn oder rechts träfe der Strahl hinter der Ebene den Quader (Körper gehen beim Treffen vor)
  await s.seite.keyboard.press("Control+7");
  await ruhig();
  await klickBei(await bild([-1, 10, 15]));
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Gegenecke");
  await tippen(10, 6);
  await ruhig();
  await s.seite.keyboard.press("Control+0"); // zurück in die Iso-Ansicht der übrigen Schritte
  await ruhig();
  // F11 B1: Rechtecke sind Skizzen; auf einer Konstruktionsebene mit Bezug auf sie
  const r = (await szene()).objekte.at(-1)!;
  expect(r.art).toBe("skizze");
  expect(r.ebene).toEqual(oben.ebene);
  expect(r.bezug).toMatchObject({ art: "ebene", ziele: [{ objekt: oben.id }] });
  await s.seite.keyboard.press("Escape"); // Skizzenmodus verlassen
  const h = skizzenHuelle(r);
  expect(h.min[2]).toBeCloseTo(15, 9);
  expect(h.max[2]).toBeCloseTo(15, 9);
  expect(h.max[0] - h.min[0]).toBeCloseTo(10, 9);
  expect(h.max[1] - h.min[1]).toBeCloseTo(6, 9);
});

test("Körper verschieben (G, „10 ⏎“) → die Ebene folgt im selben Schritt, die Skizze auf ihr auch (F11 B1); Undo/Redo", async () => {
  const r = (await szene()).objekte.find((o) => o.art === "skizze")!;
  const r0 = skizzenHuelle(r);
  await waehlen(a.id);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("g");
  await expect.poll(async () => (await szene()).befehl).toBe("transform.verschieben");
  await s.seite.keyboard.press("x");
  await tippen(10);
  await ruhig();
  const e = (await ebenen()).find((x) => x.id === oben.id)!;
  expect(nahe(e.ebene!.ursprung, [20, 10, 15])).toBe(true);
  expect(nahe((await darstellung(oben.id))!.ecken[0], [8, -2, 15], 1e-6)).toBe(true);
  const r1 = (await szene()).objekte.find((o) => o.id === r.id)!;
  const h1 = skizzenHuelle(r1); // die Skizze folgt ihrer Ebene (+10 in x), ihr Modell bleibt
  expect(nahe(h1.min, [r0.min[0] + 10, r0.min[1], r0.min[2]], 1e-6) && nahe(h1.max, [r0.max[0] + 10, r0.max[1], r0.max[2]], 1e-6)).toBe(true);
  expect(r1.modell).toEqual(r.modell);
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(nahe((await ebenen()).find((x) => x.id === oben.id)!.ebene!.ursprung, [10, 10, 15])).toBe(true);
  await s.seite.keyboard.press("Control+y");
  await ruhig();
  expect(nahe((await ebenen()).find((x) => x.id === oben.id)!.ebene!.ursprung, [20, 10, 15])).toBe(true);
});

test("Doppelklick auf den Rahmen → Bearbeiten, Feld Versatz = 5; „7 ⏎“ → z = 17, ein Schritt „Ebene ändern“", async () => {
  await s.seite.keyboard.press("Escape");
  const p = await bild([20, -2, 15]); // Mitte der Vorderkante des Rahmens (die Ebene sitzt jetzt bei x 8 … 32)
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.dblclick(p.x, p.y);
  await expect.poll(async () => (await szene()).befehl).toBe("ebene.versetzt");
  await expect.poll(async () => (await szene()).felder).toEqual([{ name: "Versatz", wert: 5 }]);
  await tippen(7);
  await ruhig();
  const e = (await ebenen()).find((x) => x.id === oben.id)!;
  expect(nahe(e.ebene!.ursprung, [20, 10, 17])).toBe(true);
  expect(e.bezug?.versatz).toBe(7);
  expect(await s.seite.getByTestId("rueckgaengig").getAttribute("title")).toMatch(/Ebene ändern/);
});

test("Ebene mittig (Oberseite + rechte Seite gewählt) und im Winkel an der Vorderkante (45°), darauf ein Kreis", async () => {
  // eigener Quader B weit links (dort stört keine Ebene), eingepasst
  await s.seite.keyboard.press("Escape");
  const b = await quader(-40, 0, 20, 20, 10);
  await waehlen(b.id);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("f");
  await ruhig();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("2"); // Flächen-Modus
  await klickBei(await bild([-30, 10, 10]));
  await klickBei(await bild([-20, 10, 5]), "Shift");
  await expect.poll(async () => (await szene()).auswahl.teile.length).toBe(2);
  // mit zwei vorgewählten Flächen fragt „Ebene mittig“ nichts – der Befehl kann fertig sein, bevor die Abfrage ihn
  // laufen sieht: geprüft wird die neue Ebene
  const vorherEbenen = (await ebenen()).length;
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("ebene mittig");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await ebenen()).length).toBe(vorherEbenen + 1);
  await ruhig();
  const m = (await ebenen()).at(-1)!;
  expect(m.bezug?.art).toBe("mitte");
  expect(nahe(m.ebene!.normale, [-Math.SQRT1_2, 0, Math.SQRT1_2], 1e-9)).toBe(true);
  for (const y of [0, 20]) expect(Math.abs((-20 - m.ebene!.ursprung[0]) * m.ebene!.normale[0] + (y - m.ebene!.ursprung[1]) * m.ebene!.normale[1] + (10 - m.ebene!.ursprung[2]) * m.ebene!.normale[2])).toBeLessThan(1e-9);
  // Winkel: Kanten-Modus, obere Vorderkante wählen, 45°
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("3");
  await klickBei(await bild([-30, 0, 10]));
  await expect.poll(async () => (await szene()).auswahl.teile.map((t) => t.art)).toEqual(["kante"]);
  await befehl("ebene im winkel", "ebene.winkel");
  await tippen(45);
  await ruhig();
  const w = (await ebenen()).at(-1)!;
  expect(w.bezug).toMatchObject({ art: "winkel", winkel: 45 });
  expect(nahe(w.ebene!.normale, [0, -Math.SQRT1_2, Math.SQRT1_2], 1e-9)).toBe(true);
  // auf die schräge Ebene zeichnen: ein Punkt der Ebene links neben B (x = −41; die Füllung ist nur dort pickbar, wo
  // kein Körper dahinter liegt) – (−41, 5, 15) liegt in der Ebene (y = z − 10) und im Rechteck (x −42 … −18)
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("1");
  await befehl("kreis", "kurven.kreis");
  await klickBei(await bild([-41, 5, 15]));
  await tippen(2);
  await ruhig();
  const k = (await szene()).objekte.at(-1)!;
  expect(k.art).toBe("skizze");
  await s.seite.keyboard.press("Escape");
  expect(nahe(k.ebene!.normale, w.ebene!.normale, 1e-9)).toBe(true);
  expect(nahe(k.ebene!.ursprung, w.ebene!.ursprung, 1e-9)).toBe(true); // Raster in den Koordinaten der Ebene
});

test("Oberseite wegschneiden → Ebene verwaist (gestrichelt, Zustand), Undo folgt wieder, Redo verwaist", async () => {
  await s.seite.keyboard.press("Escape");
  const werkzeug = await quader(0, -5, 40, 30, 20);
  // getippte Maße gehen nach +x/+y, egal wo die Maus steht (1.1.1: stehender Zeiger hinter der Befehlssuche)
  expect(nahe(werkzeug.platzierung.slice(12, 14), [20, 10])).toBe(true);
  await waehlen(werkzeug.id);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("g");
  await s.seite.keyboard.press("z");
  await tippen(8);
  await ruhig();
  // A zuerst (Ziel), dann das Werkzeug: abziehen
  await waehlen(a.id);
  await s.seite.getByTestId(`outliner-${werkzeug.id}`).click({ modifiers: ["Shift"] });
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([a.id, werkzeug.id]);
  await befehl("abziehen", "koerper.abziehen");
  await ruhig();
  const e = (await ebenen()).find((x) => x.id === oben.id)!;
  expect(e.verwaist).toBe(true);
  expect(nahe(e.ebene!.ursprung, [20, 10, 17])).toBe(true); // eingefroren
  await expect.poll(async () => (await darstellung(oben.id))?.verwaist).toBe(true);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await ebenen()).find((x) => x.id === oben.id)!.verwaist).toBe(false);
  await expect.poll(async () => (await darstellung(oben.id))?.verwaist).toBe(false);
  await s.seite.keyboard.press("Control+y");
  await ruhig();
  expect((await ebenen()).find((x) => x.id === oben.id)!.verwaist).toBe(true);
  await waehlen(oben.id);
  await expect(s.seite.getByTestId("ebene-zustand")).toContainText("verwaist");
});

test("Ansicht → Ebenen blendet alle aus und wieder ein", async () => {
  await s.seite.keyboard.press("Escape");
  await s.seite.getByTestId("menue-ansicht").click();
  await s.seite.getByTestId("menue-eintrag-ansicht.ebenen").click();
  await expect.poll(async () => (await szene()).ansicht?.ebenen?.length ?? 0).toBe(0);
  await expect(s.seite.locator(`[data-testid="ebene-name-${oben.id}"]`)).toHaveCount(0);
  await s.seite.getByTestId("menue-ansicht").click();
  await s.seite.getByTestId("menue-eintrag-ansicht.ebenen").click();
  await expect.poll(async () => (await szene()).ansicht?.ebenen?.length ?? 0).toBe((await ebenen()).length);
});

test("Speichern (Strg+S) und Öffnen: Ebenen mit Bezug, verwaist und Lage bitgleich, wieder gezeichnet", async () => {
  await s.seite.keyboard.press("Escape");
  const vorher = await ebenen();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+s");
  await expect(s.seite.getByTestId("projektname")).not.toContainText("●", { timeout: 15_000 });
  const ordner = await s.app.evaluate(({ app }) => app.getPath("userData"));
  const datei = readdirSync(ordner).find((n) => n.endsWith(".3mf"))!;
  const daten = readFileSync(`${ordner}/${datei}`).toString("base64");
  // die Datei öffnen (ersetzt die Szene, der Verlauf beginnt neu)
  const anzahl = await s.seite.evaluate(({ n, d }) => window.__fwProjektOeffnen!(n, d), { n: datei, d: daten });
  expect(anzahl).toBeGreaterThan(0);
  await ruhig();
  const nachher = await ebenen();
  expect(nachher.map((e) => [e.id, e.bezug, e.verwaist, e.ebene])).toEqual(vorher.map((e) => [e.id, e.bezug, e.verwaist, e.ebene]));
  await expect.poll(async () => (await szene()).ansicht?.ebenen?.length ?? 0).toBe(nachher.length);
  expect((await darstellung(oben.id))?.verwaist).toBe(true);
});

test("Ebene im Winkel im Körper-Modus: Klick mitten auf die Kante (Fang „Mitte“) → an dieser Kante, 30°", async () => {
  // eigener Quader C (die geöffnete Szene bleibt, wie sie ist), eingepasst
  await s.seite.keyboard.press("Escape");
  const c = await quader(60, 0, 20, 20, 10);
  await waehlen(c.id);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("f");
  await ruhig();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("1");
  await befehl("ebene im winkel", "ebene.winkel");
  // knapp hinter der Mitte der oberen Vorderkante: dort fängt „Mitte“, unter dem Zeiger liegt die Oberseite (sie ist
  // dann der Bezug – die Nachbarfläche, die dem Klick am nächsten liegt)
  await ruhig();
  await s.seite.waitForTimeout(300); // Einpassen der Kamera ausklingen lassen (unter Last flackerte der Fang)
  const m = await bild([70, 0.4, 10]);
  await s.seite.mouse.move(m.x + 2, m.y + 1);
  await s.seite.mouse.move(m.x, m.y);
  await expect(s.seite.getByTestId("fang-symbol")).toHaveAttribute("data-art", "Mitte");
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Um die Kante");
  await tippen(30);
  await ruhig();
  const w = (await ebenen()).at(-1)!;
  expect(w.bezug).toMatchObject({ art: "winkel", winkel: 30 });
  expect(nahe(w.ebene!.normale, [0, -0.5, Math.sqrt(3) / 2], 1e-9), JSON.stringify(w.ebene)).toBe(true);
});

test("Zwei Ebenen übereinander: Klick auf die Füllung der vorderen, wo der Rahmen der hinteren durchscheint → Zeichnen auf der vorderen", async () => {
  // eigener Quader D (frei, nichts davor und dahinter), Iso-Sicht, eingepasst
  await s.seite.keyboard.press("Escape");
  await s.seite.locator(".ansichten2").getByText("Iso", { exact: true }).click();
  const d = await quader(0, 60, 20, 20, 10);
  await waehlen(d.id);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("f");
  await ruhig();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("1");
  // P1: Oberseite +5 (z = 15, Rechteck x −2…22, y 58…82); P2: P1 +5 (z = 20), gewählt P1 → ohne Klick
  await befehl("ebene versetzt", "ebene.versetzt");
  await klickBei(await bild([10, 70, 10]));
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Versatz");
  await tippen(5);
  await ruhig();
  const p1 = (await ebenen()).at(-1)!;
  await befehl("ebene versetzt", "ebene.versetzt");
  await tippen(5);
  await ruhig();
  const p2 = (await ebenen()).at(-1)!;
  expect(p2.bezug).toMatchObject({ art: "ebene", ziele: [{ objekt: p1.id }] });
  // Ursprung über der Grundflächen-Mitte (10; 70) – der Quader ist seit F13 A3 ein Erzeuger mit Rahmen dort
  expect(nahe(p2.ebene!.ursprung, [10, 70, 20]) && nahe(p2.ebene!.normale, [0, 0, 1]), JSON.stringify(p2.ebene)).toBe(true);
  const e1 = (await darstellung(p1.id))!.ecken, e2 = (await darstellung(p2.id))!.ecken;
  // Punkt auf dem linken Rahmen von P1 bei y = 72: zur Kamera hin (Iso-Blick aus (1; −1,3; 1)) trifft der Strahl P2 bei
  // (x₁ + 5; 65,5; 20) – mitten in ihrem Rechteck, fern von ihren Rändern
  const x1 = Math.min(...e1.map((p) => p[0]));
  expect(Math.min(...e2.map((p) => p[0])) < x1 + 5 && Math.min(...e2.map((p) => p[1])) < 65.5 && Math.max(...e2.map((p) => p[1])) > 65.5, JSON.stringify(e2)).toBe(true);
  await befehl("rechteck", "kurven.rechteck");
  const p = await bild([x1, 72, 15]);
  await s.seite.mouse.move(p.x + 3, p.y + 3);
  await s.seite.keyboard.down("Control"); // ohne Fang: der reine Treffer zählt
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await s.seite.keyboard.up("Control");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Gegenecke");
  await tippen(4, 4);
  await ruhig();
  const r = (await szene()).objekte.at(-1)!;
  expect(r.art).toBe("skizze");
  await s.seite.keyboard.press("Escape");
  expect(r.ebene).toEqual(p2.ebene); // vorher: der Rahmen von P1 (6 px) ging der Füllung von P2 davor vor
});
