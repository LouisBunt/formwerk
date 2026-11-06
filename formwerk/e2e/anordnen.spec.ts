// Spiegeln, Muster, Schale (F13 A7) in der echten App: Spiegeln an X (Standard Kopie) → zwei Körper, mit K → ein
// Körper gespiegelt (det −1); Muster linear „3 ⇥ 20⏎⏎“ → drei Körper; Schale: Oberseite anklicken, „2⏎“ → V 3 392.
// Die Geometrie prüfen scripts/anordnen-test.ts und schale-test.ts (beide Kerne); hier Tasten, Klicks und Felder.
//   npx vite build --outDir dist-e2e-x && FORMWERK_DIST=dist-e2e-x npx playwright test -c e2e/playwright.config.ts e2e/anordnen.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type V3 = [number, number, number];
type Obj = { id: string; art: string; name: string; handle: number | null; platzierung: number[] };
type Szene = { objekte: Obj[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const canvas = () => s.seite.locator(".ansicht2-canvas");
const koerper = async () => (await szene()).objekte.filter((o) => o.art === "koerper");
const volumen = (o: Obj) => s.seite.evaluate(async (h) => ((await window.__fw!.kern!.anfrage("info", { handle: h })) as { volumen: number }).volumen, o.handle!);
const det = (m: number[]) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function befehlSuchen(wort: string, id: string, hinweis?: string) {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(wort);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(id);
  // die erste Frage kommt erst nach der Hülle (Kern) – vorher gedrückte Tasten gingen ins Leere
  if (hinweis) await expect.poll(async () => (await szene()).hinweis ?? "").toContain(hinweis);
}
async function neueSzene() {
  await canvas().hover();
  await s.seite.keyboard.press("Control+a");
  await s.seite.keyboard.press("Delete");
  await ruhig();
  expect(await koerper()).toHaveLength(0);
}
async function quader40() {
  await befehlSuchen("quader", "koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(10);
  await ruhig();
  return (await koerper()).at(-1)!;
}
const fertig = () => expect.poll(async () => (await szene()).befehl).toBeNull();

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Spiegeln an X: Standard Kopie → zwei Körper; mit K an Ort und Stelle → ein Körper, gespiegelt", async () => {
  const q = await quader40();
  await befehlSuchen("spiegeln", "transform.spiegeln", "Spiegeln an");
  await s.seite.keyboard.press("y");
  await expect.poll(async () => (await szene()).hinweis).toContain("Spiegeln an Y");
  await s.seite.keyboard.press("x");
  await expect.poll(async () => (await szene()).hinweis).toContain("Spiegeln an X");
  await s.seite.keyboard.press("Enter");
  await fertig();
  await ruhig();
  let ks = await koerper();
  expect(ks).toHaveLength(2);
  expect(det(ks.find((o) => o.id !== q.id)!.platzierung)).toBeCloseTo(-1, 9);
  await canvas().hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(await koerper()).toHaveLength(1);
  // K: an Ort und Stelle (gemerkt – am Ende zurück auf Kopie)
  await befehlSuchen("spiegeln", "transform.spiegeln", "Spiegeln an");
  await s.seite.keyboard.press("k");
  await expect.poll(async () => (await szene()).hinweis).not.toContain("(Kopie)");
  await s.seite.keyboard.press("Enter");
  await fertig();
  await ruhig();
  ks = await koerper();
  expect(ks).toHaveLength(1);
  expect(det(ks[0].platzierung)).toBeCloseTo(-1, 9);
  expect(Math.abs((await volumen(ks[0])) - 8000)).toBeLessThan(1e-6);
  await befehlSuchen("spiegeln", "transform.spiegeln", "Spiegeln an");
  await s.seite.keyboard.press("k");
  await expect.poll(async () => (await szene()).hinweis).toContain("(Kopie)");
  await s.seite.keyboard.press("Escape");
  await fertig();
});

test("Muster linear „3 ⇥ 20⏎“, Enter → drei Körper", async () => {
  await neueSzene();
  await quader40();
  await befehlSuchen("muster", "transform.muster", "Muster");
  await tippen(3, 20); // setzt Anzahl und Abstand
  await ruhig();
  await s.seite.keyboard.press("Enter"); // unverändert → übernimmt
  await fertig();
  await ruhig();
  expect(await koerper()).toHaveLength(3);
});

test("Schale: Oberseite anklicken, „2⏎“ → V 3 392", async () => {
  await neueSzene();
  const q = await quader40();
  await befehlSuchen("schale", "bearbeiten.schale", "Schale");
  const oben = await bild([20, 10, 10]);
  await s.seite.mouse.click(oben.x, oben.y);
  await expect.poll(async () => (await szene()).hinweis).toContain("Schale 2 mm");
  await ruhig();
  await s.seite.keyboard.type("2");
  await s.seite.keyboard.press("Enter");
  await fertig();
  await ruhig();
  const k = (await koerper()).find((o) => o.id === q.id)!;
  expect(Math.abs((await volumen(k)) - (8000 - 36 * 16 * 8))).toBeLessThan(1e-6);
});
