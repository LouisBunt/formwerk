// Schieben und Zoomen in der echten App, nah wie fern, in allen Maus-Presets und im Ortho:
//   Schieben um 100 px bewegt den Punkt unter dem Zeiger um 100 px (± 3) – auch 30 mm vor einer Fläche, wenn das
//   Ziel der Kamera (Drehpunkt) 1,5 mm vor ihr hängt (so endete das Heranzoomen bisher: Schieben kroch mit 1/20)
//   Das Rad zoomt zum Zeiger: der Punkt darunter bleibt stehen, fünf Rasten rücken die Kamera spürbar heran
//   Erst weit heranzoomen (Rad), dann schieben: der Punkt geht mit der Maus
// Körper 40 × 40 × 10 ab dem Ursprung; geprüft wird an Punkten seiner Oberseite (z = 10). Testmodus ohne Fenster.
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type V3 = [number, number, number];
type Kamera = { position: V3; ziel: V3; fov: number; ortho: boolean };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<{ befehl: string | null; auswahl: { objekte: string[] } }>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const kamera = () => fw(s.seite, (f) => f.kamera()) as Promise<Kamera>;
const bildVon = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p);
const id = (t: string) => s.seite.getByTestId(t);
const ab = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const laenge = (v: V3) => Math.hypot(...v);

const P: V3 = [20, 20, 10]; // Mitte der Oberseite
const Q: V3 = [30, 26, 10]; // abseits der Bildmitte
const BLICK: V3 = (() => {
  const v: V3 = [0.3, -0.5, 0.8];
  const l = laenge(v);
  return [v[0] / l, v[1] / l, v[2] / l];
})();
const entlang = (p: V3, d: number): V3 => [p[0] + BLICK[0] * d, p[1] + BLICK[1] * d, p[2] + BLICK[2] * d];

async function kameraSetzen(position: V3, ziel: V3) {
  await s.seite.evaluate(([p, z]) => window.__fw!.kameraSetzen(p, z), [position, ziel] as const);
  await ruhig();
}
// Nah: 30 mm über P, das Ziel 1,5 mm vor der Kamera (der alte Endstand nach dem Heranzoomen)
const nahSetzen = () => kameraSetzen(entlang(P, 30), entlang(P, 28.5));
// Fern: 600 mm über P, Ziel am Ursprung (tiefer liegend als die Oberseite wäre ebenso falsch)
const fernSetzen = () => kameraSetzen(entlang(P, 600), [0, 0, 0]);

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

type Griff = { knopf: "middle" | "right"; taste?: "Shift" | "Control" };
// Am Punkt p greifen und 100 px nach rechts ziehen; zurück: wie weit p im Bild mitging
async function ziehen(p: V3, g: Griff, dx = 100, dy = 0) {
  const a = (await bildVon(p))!;
  expect(a).toBeTruthy();
  await s.seite.mouse.move(a.x, a.y);
  if (g.taste) await s.seite.keyboard.down(g.taste);
  await s.seite.mouse.down({ button: g.knopf });
  for (let i = 1; i <= 10; i++) await s.seite.mouse.move(a.x + (dx * i) / 10, a.y + (dy * i) / 10);
  await s.seite.mouse.up({ button: g.knopf });
  if (g.taste) await s.seite.keyboard.up(g.taste);
  await ruhig();
  const b = (await bildVon(p))!;
  return { dx: b.x - a.x, dy: b.y - a.y };
}
// Das Rad am Punkt p drehen (negativ: hinein); zurück: Wanderung von p im Bild und der Abstand Kamera–p vorher/nachher
async function rad(p: V3, rasten: number, mitShift = false) {
  const a = (await bildVon(p))!;
  const k0 = await kamera();
  const d0 = laenge(ab(k0.position, p)), z0 = laenge(ab(k0.position, k0.ziel));
  const c = { x: Math.round(a.x), y: Math.round(a.y) }; // der Zeiger steht auf ganzen Pixeln
  await s.seite.mouse.move(c.x, c.y);
  if (mitShift) await s.seite.keyboard.down("Shift");
  for (let i = 0; i < Math.abs(rasten); i++) {
    await s.seite.mouse.wheel(0, Math.sign(rasten) * 120);
    await s.seite.waitForTimeout(16);
  }
  if (mitShift) await s.seite.keyboard.up("Shift");
  await ruhig();
  const b = (await bildVon(p))!;
  const k = await kamera();
  // massstab: Verhältnis der Abstände Kamera–Ziel (im Ortho der gleichwertige perspektivische, aus dem Maßstab)
  const d1 = laenge(ab(k.position, p)), massstab = laenge(ab(k.position, k.ziel)) / z0;
  // Fest steht der Punkt unter dem Zeiger; p liegt bis zu einem halben Pixel daneben, sein Versatz wächst mit der Vergrößerung
  const m = k.ortho ? 1 / massstab : d0 / d1;
  const soll = { x: c.x + (a.x - c.x) * m, y: c.y + (a.y - c.y) * m };
  return { wandern: Math.hypot(b.x - soll.x, b.y - soll.y), d0, d1, massstab };
}
const mitgegangen = (w: { dx: number; dy: number }, dx = 100, dy = 0) => {
  expect(Math.abs(w.dx - dx), `ging ${w.dx.toFixed(1)} px statt ${dx}`).toBeLessThanOrEqual(3);
  expect(Math.abs(w.dy - dy), `ging ${w.dy.toFixed(1)} px statt ${dy} (senkrecht)`).toBeLessThanOrEqual(3);
};

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  for (const werte of [[0, 0], [40, 40], [10]]) {
    for (const [i, w] of werte.entries()) {
      await s.seite.keyboard.type(String(w));
      await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
    }
  }
  await ruhig();
  await s.seite.keyboard.press("Escape"); // Auswahl weg: kein Gizmo im Weg
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

// Werkstatt-Standard (Formwerk): Umschalt+Mitte schiebt, Strg+Mitte zoomt, Rad zoomt
test("Formwerk: Umschalt+Mitte schiebt 1:1 – nah (Ziel 1,5 mm vor der Kamera) wie fern", async () => {
  await nahSetzen();
  mitgegangen(await ziehen(P, { knopf: "middle", taste: "Shift" }));
  await nahSetzen();
  mitgegangen(await ziehen(Q, { knopf: "middle", taste: "Shift" }, -60, 40), -60, 40);
  await fernSetzen();
  mitgegangen(await ziehen(P, { knopf: "middle", taste: "Shift" }));
});

test("Formwerk: das Rad zoomt zum Zeiger – der Punkt bleibt, fünf Rasten rücken nah wie fern gleich weit", async () => {
  for (const setzen of [nahSetzen, fernSetzen]) {
    await setzen();
    const r = await rad(Q, -5);
    expect(r.wandern, "Punkt unter dem Zeiger wandert").toBeLessThanOrEqual(3);
    // 0,95^20 ≈ 0,36 je fünf Rasten – nicht kriechend (bisher nah: 29,5 von 30 mm)
    expect(r.d1 / r.d0).toBeLessThan(0.45);
    expect(r.d1 / r.d0).toBeGreaterThan(0.28);
    const raus = await rad(Q, 5);
    expect(raus.wandern).toBeLessThanOrEqual(3);
    expect(raus.d1 / raus.d0).toBeGreaterThan(2.2);
  }
});

test("Formwerk: weit heranzoomen (Rad), dann schieben – der Punkt geht mit der Maus, die Kamera steckt nicht im Körper", async () => {
  await fernSetzen();
  const r = await rad(Q, -22); // 600 mm → rund 6 mm
  expect(r.wandern).toBeLessThanOrEqual(3);
  expect(r.d1).toBeLessThan(15);
  expect((await kamera()).position[2]).toBeGreaterThan(10); // über der Oberseite, nicht durch sie hindurch
  mitgegangen(await ziehen(Q, { knopf: "middle", taste: "Shift" }));
  mitgegangen(await ziehen(Q, { knopf: "middle", taste: "Shift" }, -100), -100);
});

test("Formwerk: Strg+Mitte zoomt auf den gegriffenen Punkt", async () => {
  await nahSetzen();
  const a = (await bildVon(Q))!;
  const d0 = laenge(ab((await kamera()).position, Q));
  await ziehen(Q, { knopf: "middle", taste: "Control" }, 0, -80);
  const b = (await bildVon(Q))!;
  expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThanOrEqual(3);
  expect(Math.abs(laenge(ab((await kamera()).position, Q)) / d0 - 1)).toBeGreaterThan(0.2); // spürbar, nicht kriechend
});

test("Formwerk: Strg erst während des Mitte-Zugs – ab da zoomt der Zug; Strg los – ab da dreht er nur noch", async () => {
  await nahSetzen();
  const a = (await bildVon(Q))!;
  const c = { x: Math.round(a.x), y: Math.round(a.y) };
  const z0 = laenge(ab((await kamera()).position, (await kamera()).ziel));
  const d0 = laenge(ab((await kamera()).position, Q));
  await s.seite.mouse.move(c.x, c.y);
  await s.seite.mouse.down({ button: "middle" }); // Mitte allein dreht
  await s.seite.keyboard.down("Control"); // jetzt zoomen
  for (let i = 1; i <= 10; i++) await s.seite.mouse.move(c.x, c.y + 8 * i);
  await ruhig();
  const k1 = await kamera();
  const d1 = laenge(ab(k1.position, Q));
  expect(Math.abs(d1 / d0 - 1), "Strg während des Zugs zoomt nicht").toBeGreaterThan(0.2);
  const b = (await bildVon(Q))!;
  // Der Punkt unter dem Zeiger (beim Drücken von Strg) bleibt; Q liegt bis zu einem halben Pixel daneben
  expect(Math.hypot(b.x - (c.x + (a.x - c.x) * (d0 / d1)), b.y - (c.y + (a.y - c.y) * (d0 / d1)))).toBeLessThanOrEqual(3);
  await s.seite.keyboard.up("Control"); // wieder drehen: der Abstand zum Ziel bleibt
  const z1 = laenge(ab(k1.position, k1.ziel));
  for (let i = 1; i <= 5; i++) await s.seite.mouse.move(c.x, c.y + 80 - 8 * i);
  await s.seite.mouse.up({ button: "middle" });
  await ruhig();
  const k2 = await kamera();
  expect(Math.abs(laenge(ab(k2.position, k2.ziel)) / z1 - 1), "nach Strg los zoomt der Zug weiter").toBeLessThan(0.01);
  expect(z1).not.toBe(z0);
});

test("Formwerk: Schieben mitten in einem Radzoom – beim Drücken springt das Bild nicht ans Ende der Fahrt", async () => {
  await nahSetzen();
  const r = await s.seite.evaluate(async ([P, Q]) => {
    const f = window.__fw!;
    const el = document.querySelector<HTMLCanvasElement>(".ansicht2-canvas")!;
    const bild = () => new Promise((fertig) => requestAnimationFrame(() => requestAnimationFrame(fertig)));
    const p = f.welt2bild(P)!;
    const auf = { clientX: Math.round(p.x), clientY: Math.round(p.y), bubbles: true, cancelable: true };
    for (let i = 0; i < 5; i++) el.dispatchEvent(new WheelEvent("wheel", { ...auf, deltaY: -120, deltaMode: 0 }));
    await bild(); // die Fahrt läuft
    const vor = f.welt2bild(Q)!;
    el.dispatchEvent(new PointerEvent("pointerdown", { ...auf, pointerId: 7, pointerType: "mouse", button: 1, buttons: 4, shiftKey: true }));
    await bild();
    await bild();
    const nach = f.welt2bild(Q)!;
    el.dispatchEvent(new PointerEvent("pointerup", { ...auf, pointerId: 7, pointerType: "mouse", button: 1, buttons: 0, shiftKey: true }));
    return { sprung: Math.hypot(nach.x - vor.x, nach.y - vor.y) };
  }, [P, Q] as const);
  await ruhig();
  expect(r.sprung, "Bild springt beim Drücken").toBeLessThanOrEqual(3);
});

test("Schnitt bei z = 5: Schieben und Zoomen meinen die Schnittfläche, nicht das Bett – die Kamera fährt nicht durch sie", async () => {
  await s.seite.evaluate(() => window.__fw!.schnittSetzen(5));
  await ruhig();
  const P5: V3 = [20, 20, 5];
  const Q5: V3 = [30, 26, 5];
  await kameraSetzen(entlang(P5, 30), entlang(P5, 28.5));
  mitgegangen(await ziehen(P5, { knopf: "middle", taste: "Shift" }));
  await kameraSetzen(entlang(P5, 30), entlang(P5, 28.5));
  const r = await rad(Q5, -12); // 30 mm → rund 2,6 mm
  expect(r.wandern).toBeLessThanOrEqual(3);
  expect(r.d1).toBeLessThan(4); // nah an die Schnittfläche heran …
  expect((await kamera()).position[2], "Kamera unter der Schnittfläche").toBeGreaterThan(5); // … aber nicht hindurch
  await s.seite.evaluate(() => window.__fw!.schnittSetzen(null));
  await ruhig();
});

test("Fusion, Einfach, Plasticity: Mitte schiebt 1:1, nah wie fern", async () => {
  for (const p of ["fusion", "einfach", "plasticity"]) {
    await mausPreset(p);
    await nahSetzen();
    mitgegangen(await ziehen(P, { knopf: "middle" }));
    await fernSetzen();
    mitgegangen(await ziehen(P, { knopf: "middle" }));
  }
  // Plasticity: auch Umschalt+Rechts schiebt
  await nahSetzen();
  mitgegangen(await ziehen(P, { knopf: "right", taste: "Shift" }));
});

test("Einfach: Rad zoomt zum Zeiger, Touchpad-Wischen mit Umschalt schiebt 1:1 – nah", async () => {
  await mausPreset("einfach");
  await nahSetzen();
  const r = await rad(Q, -5);
  expect(r.wandern).toBeLessThanOrEqual(3);
  expect(r.d1 / r.d0).toBeLessThan(0.45);
  await nahSetzen();
  const a = (await bildVon(P))!;
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.keyboard.down("Shift");
  for (let i = 0; i < 10; i++) await s.seite.mouse.wheel(10, 0); // waagrechtes Wischen: Touchpad
  await s.seite.keyboard.up("Shift");
  await ruhig();
  const b = (await bildVon(P))!;
  // Wischen nach rechts schiebt die Kamera nach rechts: das Bild wandert nach links
  mitgegangen({ dx: b.x - a.x, dy: b.y - a.y }, -100, 0);
});

test("Ortho: Umschalt+Mitte schiebt 1:1, das Rad zoomt zum Zeiger – nah wie fern", async () => {
  await mausPreset("formwerk");
  await fernSetzen();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+5");
  await ruhig();
  expect((await kamera()).ortho).toBe(true);
  // Im Ortho ist der Abstand Kamera–Ziel der Maßstab: nah heißt hier 30 mm, fern 600 mm
  for (const setzen of [() => kameraSetzen(entlang(P, 30), P), fernSetzen]) {
    await setzen();
    mitgegangen(await ziehen(P, { knopf: "middle", taste: "Shift" }));
    await setzen();
    const r = await rad(Q, -5);
    expect(r.wandern).toBeLessThanOrEqual(3);
    expect(r.massstab).toBeLessThan(0.45);
    expect(r.massstab).toBeGreaterThan(0.28);
  }
  await s.seite.keyboard.press("Control+5");
  await ruhig();
  expect((await kamera()).ortho).toBe(false);
});
