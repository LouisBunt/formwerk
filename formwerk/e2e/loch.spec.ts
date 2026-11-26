// Rundes Loch in der Anordnung „Geführt“ in der echten App: Quader unter „Fertige Teile“, Ecke auf dem Boden, „40 20“ OK,
// „15“ OK; dann „Rundes Loch bohren“ unter „Was möchtest du tun?“, Oberseite anklicken, „6“ tippen, „Loch bohren“ →
// Volumen 12 000 − π · 9 · 15 = 11 575,9. Gegenproben: ein Klick neben das Teil wird abgelehnt (Volumen bleibt 12 000);
// die Taste L startet weiter den Assistenten für Schraubenlöcher.
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type V3 = [number, number, number];
type Obj = { id: string; art: string; handle: number | null };
type Szene = { objekte: Obj[]; auswahl: { objekte: string[] }; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const canvas = () => s.seite.locator(".ansicht2-canvas");
const id = (t: string) => s.seite.getByTestId(t);
const ok = () => s.seite.locator(".befehlsleiste .ok");
const koerper = async () => (await szene()).objekte.filter((o) => o.art === "koerper");
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
async function klickAuf(p: V3) {
  const b = await bild(p);
  expect(b, `Punkt ${p} im Bild`).not.toBeNull();
  await s.seite.mouse.click(b.x, b.y);
}
// Volumen und Welt-Hülle aus dem Kern der App (8 Ecken nach der Platzierung)
async function vermessen(oid: string) {
  return s.seite.evaluate(async (oid) => {
    const o = (window.__fw!.szene() as { objekte: { id: string; handle: number; platzierung: number[] }[] }).objekte.find((x) => x.id === oid)!;
    const i = (await window.__fw!.kern!.anfrage("info", { handle: o.handle })) as { volumen: number; min: number[]; max: number[] };
    const m = o.platzierung;
    const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map((j) => {
      const p = [j & 1 ? i.max[0] : i.min[0], j & 2 ? i.max[1] : i.min[1], j & 4 ? i.max[2] : i.min[2]];
      return [0, 1, 2].map((a) => m[a] * p[0] + m[4 + a] * p[1] + m[8 + a] * p[2] + m[12 + a]);
    });
    return { volumen: i.volumen, min: [0, 1, 2].map((a) => Math.min(...ecken.map((e) => e[a]))), max: [0, 1, 2].map((a) => Math.max(...ecken.map((e) => e[a]))) };
  }, oid);
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("gefuehrt"));
  await s.seite.locator('.app2[data-anordnung="gefuehrt"]').waitFor();
});
test.afterAll(async () => {
  await s?.beenden();
});

let quaderId = "";
let oben: V3 = [20, 10, 15];
let daneben: V3 = [-30, 10, 0];

test("Quader 40 × 20 × 15 über „Fertige Teile“, nur mit Klicks und Zahlen", async () => {
  await id("fertig-koerper.quader").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await klickAuf([0, 0, 0]);
  await s.seite.keyboard.type("40 20");
  await ok().click();
  await s.seite.keyboard.type("15");
  await ok().click();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  const ks = await koerper();
  expect(ks).toHaveLength(1);
  quaderId = ks[0].id;
  const v = await vermessen(quaderId);
  expect(v.volumen).toBeCloseTo(12000, 1);
  oben = [(v.min[0] + v.max[0]) / 2, (v.min[1] + v.max[1]) / 2, v.max[2]];
  daneben = [v.min[0] - 30, (v.min[1] + v.max[1]) / 2, 0];
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([quaderId]);
});

test("Gegenprobe: Klick neben das Teil wird abgelehnt, nichts gebohrt", async () => {
  await id("gf-koerper.loch").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.loch");
  await expect(id("schritt")).toHaveText("Schritt 1 von 2");
  await expect(id("hinweis")).toHaveText("Klick auf die Fläche, in die das Loch soll");
  await klickAuf(daneben);
  await expect(id("abgelehnt")).toBeVisible();
  await expect(id("schritt")).toHaveText("Schritt 1 von 2");
  expect((await vermessen(quaderId)).volumen).toBeCloseTo(12000, 1);
});

test("Oberseite anklicken, „6“ tippen, „Loch bohren“ → Volumen 11 575,9, das Teil bleibt gewählt", async () => {
  await klickAuf(oben);
  await expect(id("schritt")).toHaveText("Schritt 2 von 2");
  await expect(ok()).toContainText("Loch bohren");
  await s.seite.keyboard.type("6");
  await ok().click();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  await expect.poll(async () => (await vermessen(quaderId)).volumen).toBeGreaterThan(11575.8);
  expect((await vermessen(quaderId)).volumen).toBeLessThan(11576);
  await expect(id("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Loch Ø 6");
  expect((await szene()).auswahl.objekte).toEqual([quaderId]);
});

test("Ein Loch, das größer ist als das Teil, wird abgelehnt: ein Satz, das Teil bleibt wie es war", async () => {
  const vorher = (await vermessen(quaderId)).volumen;
  await id("gf-koerper.loch").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.loch");
  await klickAuf(oben);
  await expect(id("schritt")).toHaveText("Schritt 2 von 2");
  // Der Grund steht in der Befehlsleiste beim Feld (nicht in der Meldungszeile oben) – ganz lesbar und als Tooltip
  const grund = id("abgelehnt");
  await s.seite.keyboard.type("10");
  await ruhig();
  await expect(grund).toHaveCount(0); // Ø 10 passt: kein Grund
  await s.seite.keyboard.type("0");
  // schon beim Tippen: der Grund steht da, noch vor „Loch bohren“
  await expect(grund).toContainText("größer als das Teil");
  await expect(grund).toContainText("kleineren Durchmesser");
  await expect(grund).toHaveAttribute("title", /kleineren Durchmesser/);
  await expect(s.seite.locator(".meldung2")).toHaveCount(0);
  // nicht abgeschnitten: der ganze Satz passt in sein Feld (er bricht um)
  expect(await grund.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), "Grund ganz sichtbar").toBe(true);
  const r = await grund.boundingBox();
  const leiste = await s.seite.locator(".befehlsleiste").boundingBox();
  expect(r && leiste && r.x + r.width <= leiste.x + leiste.width + 1 && r.y + r.height <= leiste.y + leiste.height + 1, "der Grund liegt in der Leiste").toBe(true);
  await s.seite.keyboard.press("Backspace"); // wieder Ø 10: der Grund geht
  await expect(grund).toHaveCount(0);
  await s.seite.keyboard.type("0");
  await expect(grund).toContainText("größer als das Teil");
  await ok().click();
  await expect(id("abgelehnt")).toContainText("größer als das Teil");
  await expect(id("abgelehnt")).toContainText("kleineren Durchmesser");
  expect((await szene()).befehl).toBe("koerper.loch");
  await ruhig();
  expect((await vermessen(quaderId)).volumen).toBeCloseTo(vorher, 3);
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect((await vermessen(quaderId)).volumen).toBeCloseTo(vorher, 3);
  await expect(id("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Loch Ø 6");
});

// Eine Eingabe, die keine Zahl ist: der Satz an der Leiste sagt, was zu tippen ist; Weitertippen nimmt ihn zurück
test("„4o“ und OK: ein Satz „ist keine Zahl“ an der Leiste, das Feld rot; Weitertippen nimmt ihn zurück", async () => {
  const vorher = (await vermessen(quaderId)).volumen;
  await id("gf-koerper.loch").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.loch");
  await klickAuf(oben);
  await expect(id("schritt")).toHaveText("Schritt 2 von 2");
  await s.seite.keyboard.type("4o");
  await ok().click();
  await expect(id("abgelehnt")).toHaveText("✕ „4o“ ist keine Zahl – tipp nur Ziffern, zum Beispiel 15");
  await expect(s.seite.locator(".befehlsleiste .feld input.falsch")).toHaveCount(1);
  await s.seite.keyboard.press("Backspace");
  await expect(id("abgelehnt")).toHaveCount(0);
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect((await vermessen(quaderId)).volumen).toBeCloseTo(vorher, 3);
});

test("Gegenprobe: die Taste L startet weiter die Bohrung (Schraubenlöcher)", async () => {
  await canvas().hover();
  await s.seite.keyboard.press("l");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.bohrung");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});
