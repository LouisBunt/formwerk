// Push/Pull rund und Körpermaße (F11 B3/B6) in der echten App, in allen vier Anordnungen (F14):
//   1. Zylinder r 10 h 10 (Suche „zylinder“), Umschalt+M, Mantel anklicken, Enter → Feld „Durchmesser“ mit 20;
//      „24⏎“ → Hülle x −12 … 12, ein Maß-Objekt, Etikett „Ø 24 mm“.
//   2. Etikett anklicken, „30⏎“ → x −15 … 15; Strg+Z → wieder 24 (ein Schritt aus Geometrie und Maß).
//   K2: Symbol ⌀ im Szenenbaum; m am Mantel → „Durchmesser Ø 24 mm · Radius R 12 mm“, a legt ein Maß an, Strg+Z.
//   3. Körper wählen, den Mantel vorne überfahren → Wandpfeil radial (zeigt nach −Y); 2 mm nach außen ziehen →
//      Ø 28 (x −14 … 14).
// Die Geometrie prüfen scripts/pushpull-test.ts und vertrag-test.ts (beide Kerne); hier geht es um Taste, Klicks,
// Felder, Etikett und Griff.
//   npx vite build --outDir dist-e2e-x && FORMWERK_DIST=dist-e2e-x npx playwright test -c e2e/playwright.config.ts e2e/pushpull.spec.ts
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
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const koerper = async () => (await szene()).objekte.filter((o) => o.art === "koerper");
const masse = async () => (await szene()).objekte.filter((o) => o.art === "mass");
const breite = async () => {
  const o = (await koerper())[0];
  const i = (await s.seite.evaluate(async (h) => window.__fw!.kern!.anfrage("info", { handle: h }), o.handle!)) as { min: V3; max: V3 };
  return [i.min[0] + o.platzierung[12], i.max[0] + o.platzierung[12]];
};
const nahe = (a: readonly number[], b: readonly number[], tol = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) <= tol);
type Ansicht = { direkt?: { wand: V3 | null } };
const wand = async () => ((await szene()) as unknown as { ansicht: Ansicht | null }).ansicht?.direkt?.wand ?? null;

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function befehlSuchen(wort: string, id: string) {
  await canvas().hover({ position: { x: 30, y: 30 } });
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(wort);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(id);
}
async function neueSzene() {
  await canvas().hover({ position: { x: 30, y: 30 } });
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Control+a");
  await s.seite.keyboard.press("Delete");
  await ruhig();
  expect(await koerper()).toHaveLength(0);
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

for (const anordnung of ["werkstatt", "werkbank", "gefuehrt", "klassisch"]) {
  test(`${anordnung}: Umschalt+M am Zylinder Ø 20 → 24, Etikett → 30, Strg+Z; Wandpfeil radial am Mantel → Ø 28`, async () => {
    await s.seite.evaluate((a) => window.__fw!.anordnungSetzen(a), anordnung);
    await s.seite.locator(`.app2[data-anordnung="${anordnung}"]`).waitFor();
    await neueSzene();
    await befehlSuchen("zylinder", "koerper.zylinder");
    await tippen(0, 0);
    await tippen(10);
    await tippen(10);
    await ruhig();
    expect(nahe(await breite(), [-10, 10])).toBe(true);
    // 1. Umschalt+M, Mantel vorne anklicken, Enter → Feld mit Ø 20
    await canvas().hover({ position: { x: 30, y: 30 } });
    await s.seite.keyboard.press("Escape");
    await s.seite.keyboard.press("Shift+M");
    await expect.poll(async () => (await szene()).befehl).toBe("messen.mass");
    const vorne = await bild([0, -10, 5]);
    await s.seite.mouse.click(vorne.x, vorne.y);
    await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Enter");
    await s.seite.keyboard.press("Enter");
    await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Durchmesser Ø 20 mm");
    await tippen(24);
    await ruhig();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    expect(nahe(await breite(), [-12, 12]), JSON.stringify(await breite())).toBe(true);
    const m = await masse();
    expect(m).toHaveLength(1);
    const etikett = s.seite.getByTestId(`koerpermass-${m[0].id}`);
    await expect(etikett).toHaveText("Ø 24 mm");
    // K2: eigenes Symbol im Szenenbaum (Ø) – Werkbank zeigt anfangs keinen Szenenbaum, die anderen drei müssen es
    if (anordnung !== "werkbank") await expect(s.seite.getByTestId(`symbol-${m[0].id}`).first()).toHaveText("⌀");
    // 2. Etikett anklicken, 30⏎ → Ø 30; Strg+Z → 24
    await etikett.click();
    await expect(s.seite.getByTestId("koerpermass-eingabe")).toBeFocused();
    await s.seite.keyboard.type("30");
    await s.seite.keyboard.press("Enter");
    await ruhig();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    expect(nahe(await breite(), [-15, 15])).toBe(true);
    await expect(etikett).toHaveText("Ø 30 mm");
    await canvas().hover({ position: { x: 30, y: 30 } });
    await s.seite.keyboard.press("Control+z");
    await ruhig();
    expect(nahe(await breite(), [-12, 12])).toBe(true);
    await expect(etikett).toHaveText("Ø 24 mm");
    // K2: Messen (m) am Mantel → Ø und Radius, a legt ein zweites Maß an
    await s.seite.keyboard.press("m");
    await expect.poll(async () => (await szene()).befehl).toBe("messen.abstand");
    const mantel = await bild([0, -12, 5]);
    await s.seite.mouse.click(mantel.x, mantel.y);
    await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Durchmesser Ø 24 mm · Radius R 12 mm – a: als Maß behalten");
    await s.seite.keyboard.press("a");
    await ruhig();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    expect(await masse()).toHaveLength(2);
    await s.seite.keyboard.press("Control+z");
    await ruhig();
    expect(await masse()).toHaveLength(1);
    // 3. Körper wählen, Mantel vorne überfahren → Pfeil radial nach −Y; 2 mm nach außen ziehen → Ø 28
    const k = await koerper();
    const p = await bild([0, -12, 5]);
    if (!(await szene()).auswahl.objekte.includes(k[0].id)) await s.seite.mouse.click(p.x, p.y);
    await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([k[0].id]);
    await s.seite.mouse.move(p.x + 1, p.y + 1);
    await s.seite.mouse.move(p.x, p.y);
    await expect.poll(wand).not.toBeNull();
    const pfeil = (await wand())!;
    expect(pfeil[1] < -12 && Math.abs(pfeil[0]) < 0.5, JSON.stringify(pfeil)).toBe(true); // Mitte des Pfeils, radial vor der Zeigerstelle
    const a = await bild(pfeil), b = await bild([pfeil[0], pfeil[1] - 2, pfeil[2]]);
    await s.seite.mouse.move(a.x, a.y);
    await s.seite.mouse.down();
    for (let i = 1; i <= 20; i++) await s.seite.mouse.move(a.x + ((b.x - a.x) * i) / 20, a.y + ((b.y - a.y) * i) / 20);
    await s.seite.mouse.up();
    await ruhig();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    expect(nahe(await breite(), [-14, 14]), JSON.stringify(await breite())).toBe(true);
    expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
  });
}
