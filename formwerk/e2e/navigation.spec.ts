// Maus-Navigation „Einfach“ und beschrifteter Würfel in der echten App:
//   Einstellungen → Maus-Navigation „Einfach“; Körper 40 × 20 × 10 am Ursprung (Rechteck, E 10)
//   Ziehen im Leeren dreht die Ansicht (Abstand bleibt, Auswahl bleibt, kein Rechteck) – mit „Formwerk“ nicht
//   Umschalt + Ziehen im Leeren zieht auch in „Einfach“ das Rechteck auf
//   Rad waagrecht (Touchpad) dreht, Mausrad zoomt – mit „Formwerk“ dreht das Rad nie
//   „Geführt“: Würfel mit „Oben“ …, ein Klick dreht die Ansicht dorthin – die Werkstatt hat ihn nicht
// Testmodus ohne sichtbares Fenster (e2e/app.ts).
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type V3 = [number, number, number];
type Kamera = { position: V3; ziel: V3 };
type Szene = { objekte: { id: string; art: string }[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const kamera = () => fw(s.seite, (f) => f.kamera()) as Promise<Kamera>;
const id = (t: string) => s.seite.getByTestId(t);

const ab = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const laenge = (v: V3) => Math.hypot(...v);
const richtung = (k: Kamera): V3 => {
  const v = ab(k.position, k.ziel);
  const l = laenge(v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const abstand = (k: Kamera) => laenge(ab(k.position, k.ziel));
const gleichSinn = (a: Kamera, b: Kamera) => {
  const p = richtung(a), q = richtung(b);
  return p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
};

async function klickWelt(p: V3) {
  const q = await s.seite.evaluate((p) => window.__fw!.welt2bild(p), p);
  expect(q).toBeTruthy();
  await s.seite.mouse.move(q!.x + 3, q!.y + 3);
  await s.seite.mouse.move(q!.x, q!.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
}

async function mausPreset(p: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+,");
  await expect(id("einstellungen")).toBeVisible();
  await id("einst-bereich-aussehen").click();
  await id(`einst-maus-${p}`).click();
  await expect(id(`einst-maus-${p}`)).toHaveAttribute("aria-checked", "true");
  await id("einstellungen-zu").click();
  await expect(id("einstellungen")).toHaveCount(0);
}

// Eine Stelle der Leinwand, an der nichts liegt (kein Körper, keine Insel darüber), mit Platz für 100 px nach rechts
async function leereStelle(): Promise<{ x: number; y: number }> {
  const p = await s.seite.evaluate(() => {
    const c = document.querySelector(".ansicht2-canvas")!.getBoundingClientRect();
    const ecken: [number, number, number][] = [];
    for (const x of [0, 40]) for (const y of [0, 20]) for (const z of [0, 10]) ecken.push([x, y, z]);
    const bild = ecken.map((e) => window.__fw!.welt2bild(e)).filter((q): q is { x: number; y: number } => q !== null);
    const x0 = Math.min(...bild.map((q) => q.x)) - 40, x1 = Math.max(...bild.map((q) => q.x)) + 40;
    const y0 = Math.min(...bild.map((q) => q.y)) - 40, y1 = Math.max(...bild.map((q) => q.y)) + 40;
    const frei = (x: number, y: number) => document.elementFromPoint(x, y)?.classList.contains("ansicht2-canvas") === true;
    for (let fy = 0.15; fy <= 0.85; fy += 0.05)
      for (let fx = 0.05; fx <= 0.75; fx += 0.05) {
        const x = c.left + fx * c.width, y = c.top + fy * c.height;
        const neben = x + 100 < x0 || x > x1 || y + 40 < y0 || y > y1;
        if (neben && [0, 50, 100].every((d) => frei(x + d, y) && frei(x + d, y + 40))) return { x, y };
      }
    return null;
  });
  expect(p, "keine freie Stelle auf der Leinwand").toBeTruthy();
  return p!;
}

// Links drücken, 100 px nach rechts (und 40 nach unten) ziehen, loslassen; zurück: ob das Rechteck unterwegs zu sehen war
async function ziehen(von: { x: number; y: number }, taste?: "Shift"): Promise<boolean> {
  if (taste) await s.seite.keyboard.down(taste);
  await s.seite.mouse.move(von.x, von.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= 10; i++) await s.seite.mouse.move(von.x + 10 * i, von.y + 4 * i);
  const rechteck = await s.seite.evaluate(() => {
    const r = document.querySelector<HTMLElement>(".auswahl-rechteck");
    return !!r && !r.hidden;
  });
  await s.seite.mouse.up();
  if (taste) await s.seite.keyboard.up(taste);
  await ruhig();
  return rechteck;
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Preset „Einfach“ wählen, Körper 40 × 20 × 10 anlegen", async () => {
  await mausPreset("einfach");
  await expect(id("einst-maus-einfach")).toHaveCount(0); // Fenster zu
  await s.seite.locator(".ansicht2-canvas").hover();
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
  await s.seite.keyboard.press("e");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Höhe");
  await s.seite.keyboard.type("10");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  expect((await szene()).objekte.filter((o) => o.art === "koerper")).toHaveLength(1);
  expect((await szene()).befehl).toBeNull();
});

test("Einfach: Ziehen im Leeren dreht die Ansicht – Abstand und Auswahl bleiben, kein Rechteck", async () => {
  const vorher = await kamera();
  const auswahl = (await szene()).auswahl.objekte;
  const rechteck = await ziehen(await leereStelle());
  const nachher = await kamera();
  expect(rechteck).toBe(false);
  expect(gleichSinn(vorher, nachher)).toBeLessThan(0.99); // gedreht (mehr als etwa 8°)
  expect(Math.abs(abstand(nachher) / abstand(vorher) - 1)).toBeLessThan(0.01);
  expect((await szene()).auswahl.objekte).toEqual(auswahl);
});

test("Einfach: Umschalt + Ziehen im Leeren zieht das Rechteck auf, die Ansicht bleibt", async () => {
  const vorher = await kamera();
  const rechteck = await ziehen(await leereStelle(), "Shift");
  expect(rechteck).toBe(true);
  expect(gleichSinn(vorher, await kamera())).toBeGreaterThan(0.99999);
});

test("Einfach: Rad waagrecht (Touchpad) dreht, Mausrad zoomt in derselben Richtung", async () => {
  const p = await leereStelle();
  await s.seite.mouse.move(p.x, p.y);
  const vorher = await kamera();
  await s.seite.mouse.wheel(30, 0);
  await ruhig();
  const gedreht = await kamera();
  expect(gleichSinn(vorher, gedreht)).toBeLessThan(0.999);
  expect(Math.abs(abstand(gedreht) / abstand(vorher) - 1)).toBeLessThan(0.01);
  await s.seite.mouse.wheel(0, -100); // Rad nach vorn: näher heran
  // Das Rad zoomt zum Punkt unter dem Zeiger und legt das Ziel auf dessen Tiefe – gemessen wird darum, wie weit die
  // Kamera entlang der Blickrichtung vorrückt, nicht der Abstand zum Ziel
  const r = richtung(gedreht);
  const vorgerueckt = (k: Kamera) => -ab(k.position, gedreht.position).reduce((summe, x, i) => summe + x * r[i], 0);
  await expect.poll(async () => vorgerueckt(await kamera())).toBeGreaterThan(abstand(gedreht) * 0.01);
  await ruhig();
  expect(gleichSinn(gedreht, await kamera())).toBeGreaterThan(0.999);
});

test("Einfach: Rad über einem Bedienelement im Container scrollt es, die Kamera bleibt; über der Leinwand dreht es wie zuvor", async () => {
  // Eine wirklich scrollbare Liste über der Leinwand (wie eine aufgeklappte Werkzeuggruppe oder die Formatliste)
  await s.seite.evaluate(() => {
    const liste = document.createElement("div");
    liste.id = "test-liste";
    Object.assign(liste.style, { position: "absolute", right: "20px", top: "80px", width: "160px", height: "120px", overflow: "auto", zIndex: "30", background: "#222" });
    for (let i = 0; i < 40; i++) liste.append(Object.assign(document.createElement("div"), { textContent: `Eintrag ${i}`, style: "height:24px" }));
    document.querySelector(".ansicht2")!.append(liste);
    const w = window as unknown as { __radVerhindert: boolean[] };
    w.__radVerhindert = [];
    window.addEventListener("wheel", (e) => w.__radVerhindert.push(e.defaultPrevented));
  });
  const liste = s.seite.locator("#test-liste");
  const vorher = await kamera();
  await liste.hover();
  await s.seite.mouse.wheel(0, 12); // kleiner Schritt in Pixeln: Touchpad
  await expect.poll(() => liste.evaluate((l) => l.scrollTop)).toBeGreaterThan(0);
  await s.seite.mouse.wheel(30, 0);
  await ruhig();
  const gleich = await kamera();
  expect(gleichSinn(vorher, gleich)).toBeGreaterThan(0.99999);
  expect(Math.abs(abstand(gleich) / abstand(vorher) - 1)).toBeLessThan(1e-6);
  expect(await s.seite.evaluate(() => (window as unknown as { __radVerhindert: boolean[] }).__radVerhindert)).toEqual([false, false]);
  await liste.evaluate((l) => l.remove());
  // Gegenstück: dasselbe Ereignis über der Leinwand dreht
  const p = await leereStelle();
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.wheel(30, 0);
  await ruhig();
  expect(gleichSinn(gleich, await kamera())).toBeLessThan(0.999);
});

test("Gegenprobe Formwerk: Ziehen im Leeren zieht das Rechteck auf, das Rad dreht nie", async () => {
  await mausPreset("formwerk");
  const vorher = await kamera();
  const rechteck = await ziehen(await leereStelle());
  expect(rechteck).toBe(true);
  expect(gleichSinn(vorher, await kamera())).toBeGreaterThan(0.99999);
  const p = await leereStelle();
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.wheel(30, 0);
  await ruhig();
  expect(gleichSinn(vorher, await kamera())).toBeGreaterThan(0.99999);
});

test("Geführt: Würfel „Oben“ dreht die Ansicht nach oben; die Werkstatt hat keinen Würfel", async () => {
  await expect(id("wuerfel-oben")).toHaveCount(0); // Werkstatt (Vorgabe)
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("gefuehrt"));
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "gefuehrt");
  await ruhig();
  await expect(id("wuerfel-oben")).toBeVisible();
  await expect(id("wuerfel-oben")).toHaveAttribute("title", "Von oben ansehen");
  // Schräg von vorne rechts oben (Strg+0): Oben, Vorne und Rechts zeigen zum Betrachter
  const schraeg = async () => {
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Control+0");
    await expect.poll(async () => richtung(await kamera())[2]).toBeGreaterThan(0.4);
    await ruhig();
  };
  await schraeg();
  await id("wuerfel-oben").click();
  await expect.poll(async () => richtung(await kamera())[2]).toBeGreaterThan(0.999);
  await schraeg();
  await id("wuerfel-vorne").click();
  await expect.poll(async () => richtung(await kamera())[1]).toBeLessThan(-0.999);
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("werkstatt"));
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkstatt");
  await expect(id("wuerfel-oben")).toHaveCount(0);
});
