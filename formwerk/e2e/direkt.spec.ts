// Direktes Anfassen in der echten App:
//   Teil 1: Quader mit M (Bezug Mitte) aufziehen – „0 0“, „40 20“, „10“ → Hülle (−20, −10, 0)–(20, 10, 10), ein
//                Erzeuger; Umschalt+E → Breite 60 → Hülle x −30 … 30 (die Mitte bleibt), Strg+Z → wieder 40.
//   Teil 2: Quader 40 × 20 × 10 wählen, die Oberseite überfahren → Wandpfeil; am Pfeil +5 ziehen → Hülle z 0 … 15,
//                ein Schritt; Strg+Z → z 0 … 10.
//   Teil 3: Quader wählen → Etiketten „40 mm“, „20 mm“, „10 mm“; „40“ anklicken, „60⏎“ → Hülle 60 breit, symmetrisch
//                (x −10 … 50), parametrisch; Strg+Z.
//   Teil 4: Kanten-Modus, obere Vorderkante wählen → Raute; 2 mm entlang der Halbierenden ziehen → Rundung r 2
//                (V = 8 000 − (4 − π)·40); Strg+Z; noch einmal mit C während des Ziehens → Fase 2 (V = 8 000 − 80).
// Die Geometrie prüfen scripts/grundkoerper-test.ts, pushpull-test.ts, masse-test.ts und kantengriff-test.ts (beide
// Kerne); hier geht es um Tasten, Felder, Griffe und Etiketten.
//   npx vite build --outDir dist-e2e-x && FORMWERK_DIST=dist-e2e-x npx playwright test -c e2e/playwright.config.ts e2e/direkt.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, klassisch, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type V3 = [number, number, number];
type Obj = { id: string; art: string; name: string; handle: number | null; platzierung: number[] };
type Szene = { objekte: Obj[]; auswahl: { objekte: string[]; teile: { objekt: string; art: string; tag: number }[] }; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const canvas = () => s.seite.locator(".ansicht2-canvas");
// Hülle in Weltlage: die acht Ecken der lokalen Kern-Hülle unter der Platzierung (exakt für achsentreue Lagen)
const huelle = async (o: Obj) => {
  const i = (await s.seite.evaluate(async (h) => window.__fw!.kern!.anfrage("info", { handle: h }), o.handle!)) as { min: V3; max: V3; volumen: number };
  const m = o.platzierung;
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let e = 0; e < 8; e++) {
    const p = [e & 1 ? i.max[0] : i.min[0], e & 2 ? i.max[1] : i.min[1], e & 4 ? i.max[2] : i.min[2]];
    for (let a = 0; a < 3; a++) {
      const w = m[a] * p[0] + m[4 + a] * p[1] + m[8 + a] * p[2] + m[12 + a];
      min[a] = Math.min(min[a], w);
      max[a] = Math.max(max[a], w);
    }
  }
  return { min, max, volumen: i.volumen };
};
const nahe = (a: readonly number[], b: readonly number[], tol = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) <= tol);
const koerper = async () => (await szene()).objekte.filter((o) => o.art === "koerper");

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function befehlSuchen(wort: string, id: string) {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(wort);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(id);
}
type Ansicht = { direkt?: { wand: V3 | null; kante: V3 | null } };
const direkt = async () => ((await fw(s.seite, (f) => f.szene())) as { ansicht: Ansicht | null }).ansicht?.direkt ?? { wand: null, kante: null };
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
// Zug von a nach b (Welt), in Schritten; vorLoslassen z. B. eine Taste
async function ziehen(a: V3, b: V3, vorLoslassen?: () => Promise<void>) {
  const p = await bild(a), q = await bild(b);
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.down();
  const n = 20;
  for (let i = 1; i <= n; i++) await s.seite.mouse.move(p.x + ((q.x - p.x) * i) / n, p.y + ((q.y - p.y) * i) / n);
  if (vorLoslassen) await vorLoslassen();
  await s.seite.mouse.up();
  await ruhig();
}
async function quader40() {
  await befehlSuchen("quader", "koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(10);
  await ruhig();
  return (await koerper()).at(-1)!;
}
async function neueSzene() {
  await canvas().hover();
  await s.seite.keyboard.press("Control+a");
  await s.seite.keyboard.press("Delete");
  await ruhig();
  expect(await koerper()).toHaveLength(0);
}
async function zurueck() {
  await canvas().hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
}

test.beforeAll(async () => {
  s = await appStarten();
  await klassisch(s.seite);
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Teil 1: Quader mit M über die Mitte aufziehen, Umschalt+E → Breite 60, die Mitte bleibt; Strg+Z", async () => {
  await befehlSuchen("quader", "koerper.quader");
  await s.seite.keyboard.press("m"); // Bezug: Mitte
  await expect.poll(async () => (await szene()).hinweis).toContain("Mitte der Grundfläche");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(10);
  await ruhig();
  const [q] = await koerper();
  expect(q.name).toMatch(/^Quader/);
  let h = await huelle(q);
  expect(nahe(h.min, [-20, -10, 0]) && nahe(h.max, [20, 10, 10]), JSON.stringify(h)).toBe(true);
  expect(Math.abs(h.volumen - 8000)).toBeLessThan(1e-6);
  expect((await szene()).auswahl.objekte).toEqual([q.id]);
  // Umschalt+E: Fragen des Quaders, das erste Feld ist die Breite
  await canvas().hover();
  await s.seite.keyboard.press("Shift+E");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
  await expect(s.seite.getByTestId("feld-Breite")).toBeVisible();
  await ruhig();
  await s.seite.keyboard.type("60");
  await s.seite.keyboard.press("Enter"); // übernimmt, die Anforderung bleibt offen
  await ruhig();
  await s.seite.keyboard.press("Enter"); // unverändert → fertig
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const [q2] = await koerper();
  expect(q2.id).toBe(q.id);
  h = await huelle(q2);
  expect(nahe(h.min, [-30, -10, 0]) && nahe(h.max, [30, 10, 10]), JSON.stringify(h)).toBe(true);
  await zurueck();
  h = await huelle((await koerper())[0]);
  expect(nahe(h.min, [-20, -10, 0]) && nahe(h.max, [20, 10, 10]), JSON.stringify(h)).toBe(true);
  // Bezug ist gemerkt: der nächste Quader beginnt mit „Mitte“
  await befehlSuchen("quader", "koerper.quader");
  await expect.poll(async () => (await szene()).hinweis).toContain("Mitte der Grundfläche");
  await s.seite.keyboard.press("m"); // zurück auf Ecke (für die übrigen Specs)
  await expect.poll(async () => (await szene()).hinweis).not.toContain("Mitte der Grundfläche");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("Teil 2: Oberseite überfahren → Wandpfeil; +5 ziehen → Hülle z 0 … 15 (ein Schritt); Strg+Z → z 0 … 10", async () => {
  await neueSzene();
  const q = await quader40();
  expect((await szene()).auswahl.objekte).toEqual([q.id]);
  // Oberseite überfahren: der Pfeil steht in ihrer Mitte (20, 10, 10) und zeigt nach +Z
  const oben = await bild([20, 10, 10]);
  await s.seite.mouse.move(oben.x, oben.y);
  await expect.poll(async () => (await direkt()).wand).not.toBeNull();
  const pfeil = (await direkt()).wand!;
  expect(Math.abs(pfeil[0] - 20) < 1e-6 && Math.abs(pfeil[1] - 10) < 1e-6 && pfeil[2] > 10).toBe(true);
  await ziehen(pfeil, [pfeil[0], pfeil[1], pfeil[2] + 5]);
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  let h = await huelle((await koerper())[0]);
  expect(nahe(h.min, [0, 0, 0]) && nahe(h.max, [40, 20, 15]), JSON.stringify(h)).toBe(true);
  expect(Math.abs(h.volumen - 12000)).toBeLessThan(1e-6);
  await zurueck();
  h = await huelle((await koerper())[0]);
  expect(nahe(h.min, [0, 0, 0]) && nahe(h.max, [40, 20, 10]), JSON.stringify(h)).toBe(true);
});

test("Teil 3: Etikett „40 mm“ anklicken, „60⏎“ → Breite 60 symmetrisch (x −10 … 50); Strg+Z", async () => {
  await neueSzene();
  const q = await quader40();
  expect((await szene()).auswahl.objekte).toEqual([q.id]);
  await expect(s.seite.getByTestId("mass-x")).toHaveText("40 mm");
  await expect(s.seite.getByTestId("mass-y")).toHaveText("20 mm");
  await expect(s.seite.getByTestId("mass-z")).toHaveText("10 mm");
  await s.seite.getByTestId("mass-x").click();
  await expect(s.seite.getByTestId("mass-eingabe")).toBeFocused();
  await s.seite.keyboard.type("60");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  let h = await huelle((await koerper())[0]);
  expect(nahe(h.min, [-10, 0, 0]) && nahe(h.max, [50, 20, 10]), JSON.stringify(h)).toBe(true);
  await expect(s.seite.getByTestId("mass-x")).toHaveText("60 mm");
  await zurueck();
  h = await huelle((await koerper())[0]);
  expect(nahe(h.min, [0, 0, 0]) && nahe(h.max, [40, 20, 10]), JSON.stringify(h)).toBe(true);
});

test("Teil 4: Kante wählen → Raute; 2 mm ziehen → Rundung r 2; mit C während des Ziehens → Fase 2", async () => {
  await neueSzene();
  await quader40();
  await canvas().hover();
  await s.seite.keyboard.press("3"); // Kanten-Modus
  const k = await bild([20, 0, 10]); // obere Vorderkante, Mitte
  await s.seite.mouse.click(k.x, k.y);
  await expect.poll(async () => (await szene()).auswahl.teile.length).toBe(1);
  await expect.poll(async () => (await direkt()).kante).not.toBeNull();
  const raute = (await direkt()).kante!;
  expect(raute.every((x, i) => Math.abs(x - [20, 0, 10][i]) < 1e-6), JSON.stringify(raute)).toBe(true);
  // Halbierende nach innen: (0, 1, −1)/√2 – 2 mm
  const ziel = (d: number): V3 => [20, d * Math.SQRT1_2, 10 - d * Math.SQRT1_2];
  await ziehen(raute, ziel(2));
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  let v = (await huelle((await koerper())[0])).volumen;
  expect(Math.abs(v - (8000 - (4 - Math.PI) * 40)), `V ${v}`).toBeLessThan(1e-3);
  await zurueck();
  await expect.poll(async () => (await direkt()).kante).not.toBeNull();
  await ziehen(raute, ziel(2), () => s.seite.keyboard.press("c"));
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  v = (await huelle((await koerper())[0])).volumen;
  expect(Math.abs(v - (8000 - 80)), `V ${v}`).toBeLessThan(1e-3);
  await zurueck();
  await canvas().hover();
  await s.seite.keyboard.press("1");
});

// Tour und Hilfe sagen „Maße tippen („40 20“) und Enter“. Mehrere Maße in EINEM Feld füllen
// dieses und die folgenden (rahmen.ts zahlenVerteilen) – bisher war „40 20“ im ersten Feld ein Fehler.
test("Maße in einem Feld: „0 0“⏎ „40 20“⏎ „10“⏎ baut den Quader 40 × 20 × 10 – auch „40x20“; zu viele Maße färben das Feld rot", async () => {
  for (const mass of ["40 20", "40x20"]) {
    await neueSzene();
    await befehlSuchen("quader", "koerper.quader");
    for (const t of ["0 0", mass, "10"]) {
      await s.seite.keyboard.type(t);
      await s.seite.keyboard.press("Enter");
    }
    await ruhig();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    const k = await koerper();
    expect(k, mass).toHaveLength(1);
    const h = await huelle(k[0]);
    expect(nahe(h.min, [0, 0, 0]) && nahe(h.max, [40, 20, 10]), `${mass}: ${JSON.stringify(h)}`).toBe(true);
  }
  await neueSzene();
  await befehlSuchen("quader", "koerper.quader");
  await s.seite.keyboard.type("1 2 3 4 5"); // mehr Maße, als der Startpunkt Felder hat
  await s.seite.keyboard.press("Enter");
  await expect(s.seite.locator(".befehlsleiste .feld input.falsch")).toHaveCount(1);
  expect((await szene()).befehl).toBe("koerper.quader");
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect(await koerper()).toHaveLength(0);
});
