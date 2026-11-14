// Fangen (F11 A1) in der echten App mit echter Maus: Symbol und Tooltip am Zeiger für Ecke, Mitte und Kante, ein
// Rechteck von Körperecke zu Körperecke (Hülle exakt), ein Kreis auf den Schnitt zweier Diagonalkurven, Strg hält den
// Fang an, die Ausrichtungslinie durch den Startpunkt einer Polylinie und ein Körper Ecke auf Ecke gezogen (Hülle exakt,
// voll in 3D, ein Schritt, Undo/Redo). Die Logik prüft scripts/fang-test.ts; hier geht es um Ansicht, Maus und Befehle.
//   npx vite build --outDir /tmp/…/dist-f11 && FORMWERK_DIST=/tmp/…/dist-f11 npx playwright test -c e2e/playwright.config.ts e2e/fang.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung, skizzenHuelle } from "./app.ts";

let s: Sitzung;
type V3 = [number, number, number];
type Modell = { punkte: { n: number; u: number; v: number }[]; elemente: { n: number; art: string; p: number[]; r?: number }[] };
type Szene = { objekte: { id: string; art: string; name: string; handle: number | null; platzierung: number[]; ebene?: { ursprung: V3; normale: V3; xRichtung: V3 }; bezug?: unknown; modell?: Modell }[]; befehl: string | null; hinweis: string | null };
// F11 B1: Zeichnungen sind Skizzen – das zuletzt gezeichnete Element der Boden-Skizze (ohne Bezug) bzw. ihre Hülle
async function letztesAufDemBoden() {
  const o = (await szene()).objekte.find((x) => x.art === "skizze" && !x.bezug)!;
  return skizzenHuelle({ ...o, modell: { ...o.modell!, elemente: [o.modell!.elemente.at(-1)!] } });
}
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const symbol = () => s.seite.getByTestId("fang-symbol");
const nahe = (a: readonly number[], b: readonly number[], tol = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) <= tol);

async function befehl(name: string, id: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(name);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(id);
}
async function klickBei(p: { x: number; y: number }) {
  await s.seite.mouse.move(p.x + 3, p.y + 3);
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
}
// Quader mit Ecke (x, y) auf dem Bett, alles getippt (kein Klick: nichts fängt)
async function quader(x: number, y: number, b: number, t: number, h: number) {
  await befehl("quader", "koerper.quader");
  for (const [w, taste] of [[x, "Tab"], [y, "Enter"], [b, "Tab"], [t, "Enter"], [h, "Enter"]] as const) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(taste);
  }
  await ruhig();
  return (await szene()).objekte.at(-1)!;
}
// Polylinie: Start getippt, Ende geklickt (aufs Raster des Betts – dort fängt sonst nichts)
async function strecke(p: V3, q: V3) {
  await befehl("polylinie", "kurven.polylinie");
  await s.seite.keyboard.type(String(p[0]));
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type(String(p[1]));
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).hinweis).toContain("Nächster Punkt");
  await klickBei(await bild(q));
  await s.seite.keyboard.press("Enter");
  await ruhig();
}
// Bildpunkt `px` Pixel von der Ecke `ecke` in Richtung `innen` (auf der Fläche, nahe der Ecke)
async function nebenEcke(ecke: V3, innen: V3, px = 4) {
  const a = await bild(ecke), b = await bild(innen);
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: a.x + ((b.x - a.x) / l) * px, y: a.y + ((b.y - a.y) / l) * px };
}
async function zeigen(p: { x: number; y: number }) {
  await s.seite.mouse.move(p.x + 2, p.y + 1);
  await s.seite.mouse.move(p.x, p.y);
}

let a: Szene["objekte"][number], b: Szene["objekte"][number];

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  // Ohne Druckbett (F13 A1) zeigt die Startansicht nur die Umgebung des Ursprungs: ein Hilfsnetz aus zwei winzigen
  // Dreiecken an den Ecken (−10, −60) und (110, 50), „Alles zeigen“ – dann liegen die Endpunkte der Diagonalen (bis
  // x = 100, y = −50) im Bild, ohne dass ein Klick das Netz trifft; danach kommt es wieder weg
  const hilfe = await s.seite.evaluate(() => window.__fwNetz!.anlegen("Hilfe", new Float32Array([-10, -60, 0, -9, -60, 0, -10, -59, 0, 110, 50, 0, 109, 50, 0, 110, 49, 0])));
  await ruhig();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Home");
  await ruhig();
  // A 40×20×10 an (0,0), B 20×20×5 an (30,25) – Ecken (40,20,10) und (50,25,5); zwei Diagonalkurven y = x − 100 und y = 50 − x (Schnitt (75,−25), Mitten
  // (80,−20) und (80,−30)) – dann alles einpassen, damit der Fangradius (12 px) wenige Millimeter misst
  // erst die Diagonalen (solange die Ansicht noch die leere Szene zeigt), dann die Quader
  await strecke([60, -40, 0], [100, 0, 0]);
  await strecke([60, -10, 0], [100, -50, 0]);
  // F11 B1: beide Diagonalen in derselben Skizze des Bodens
  const boden = (await szene()).objekte.filter((o) => o.art === "skizze");
  expect(boden).toHaveLength(1);
  expect(boden[0].modell!.elemente).toHaveLength(2);
  await s.seite.evaluate((id) => window.__fwNetz!.waehlen([id]), hilfe);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Delete");
  await ruhig();
  expect((await szene()).objekte.some((o) => o.id === hilfe)).toBe(false);
  a = await quader(0, 0, 40, 20, 10);
  // A ist nach dem Anlegen gewählt: Seine Maß-Etiketten können mitten über der Ansicht liegen und das Zeigen abfangen
  await s.seite.keyboard.press("Escape");
  await ruhig();
  b = await quader(30, 25, 20, 20, 5);
  await s.seite.keyboard.press("Control+a");
  await s.seite.keyboard.press("f");
  await ruhig();
  await s.seite.keyboard.press("Escape"); // Auswahl aufheben – der Zug unten nimmt nur A
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Fang am Zeiger: Ecke, Mitte und Kante mit Symbol und Tooltip; Statusleiste „Fang an · Strg = aus“", async () => {
  await expect(s.seite.getByTestId("fang-status")).toHaveText("Fang an · Strg = aus");
  await befehl("rechteck", "kurven.rechteck");
  await zeigen(await nebenEcke([40, 20, 10], [20, 10, 10]));
  await expect(symbol()).toHaveAttribute("data-art", "Ecke");
  await expect(s.seite.getByTestId("fang-text")).toContainText(`Ecke · ‚${a.name}‘`);
  await zeigen(await nebenEcke([20, 0, 10], [20, 10, 10], 3));
  await expect(symbol()).toHaveAttribute("data-art", "Mitte");
  await expect(s.seite.getByTestId("fang-text")).toContainText(`Mitte · Kante von ‚${a.name}‘`);
  // Auf der Vorderkante, weit weg von Ecke und Mitte
  const k0 = await bild([10, 0, 10]), k1 = await bild([10, 1, 10]), e0 = await bild([0, 0, 10]), m0 = await bild([20, 0, 10]);
  expect(Math.min(Math.hypot(k0.x - e0.x, k0.y - e0.y), Math.hypot(k0.x - m0.x, k0.y - m0.y))).toBeGreaterThan(16); // außerhalb des Fangradius
  await zeigen({ x: k0.x + (k1.x - k0.x) * 0.3, y: k0.y + (k1.y - k0.y) * 0.3 });
  await expect(symbol()).toHaveAttribute("data-art", "Kante");
  await s.seite.keyboard.press("Escape");
  await ruhig();
});

test("Rechteck von Körperecke zu Körperecke: Hülle exakt (40,20,10)–(50,25,10)", async () => {
  await befehl("rechteck", "kurven.rechteck");
  await zeigen(await nebenEcke([40, 20, 10], [20, 10, 10]));
  await expect(symbol()).toHaveAttribute("data-art", "Ecke");
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await expect.poll(async () => (await szene()).hinweis).toContain("Gegenecke");
  // Gegenecke: gefangen wird die Ecke (50,25,5) von B; das Rechteck bleibt in der Zeichenebene (Oberseite von A, z = 10).
  // (Die Ecke (30,25,5) läge von hier hinter A – verdeckte Punkte fangen nicht.)
  await zeigen(await nebenEcke([50, 25, 5], [40, 35, 5]));
  await expect(symbol()).toHaveAttribute("data-art", "Ecke");
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await ruhig();
  const r = (await szene()).objekte.at(-1)!;
  expect(r.art).toBe("skizze"); // F11 B1: eigene Skizze auf der Oberseite von A (Bezug Fläche)
  const h = skizzenHuelle(r);
  expect(nahe(h.min, [40, 20, 10]) && nahe(h.max, [50, 25, 10]), JSON.stringify(h)).toBe(true);
});

test("Kreis auf den Schnitt zweier Diagonalkurven: Mittelpunkt exakt (75,−25,0)", async () => {
  await befehl("kreis", "kurven.kreis");
  await zeigen(await bild([74.4, -25, 0])); // neben dem Schnitt, von den Mitten weg
  await expect(symbol()).toHaveAttribute("data-art", "Schnitt");
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await s.seite.keyboard.type("5");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const h = await letztesAufDemBoden();
  expect(nahe(h.min, [70, -30, 0], 1e-5) && nahe(h.max, [80, -20, 0], 1e-5), JSON.stringify(h)).toBe(true);
});

test("Strg hält den Fang an; Ausrichtungslinie durch den Startpunkt einer Polylinie", async () => {
  await befehl("polylinie", "kurven.polylinie");
  const ecke = await nebenEcke([40, 20, 10], [20, 10, 10]);
  await zeigen(ecke);
  await expect(symbol()).toHaveAttribute("data-art", "Ecke");
  await s.seite.keyboard.down("Control");
  await s.seite.mouse.move(ecke.x + 1, ecke.y);
  await expect(symbol()).toHaveCount(0);
  await s.seite.keyboard.up("Control");
  await s.seite.mouse.move(ecke.x, ecke.y);
  await expect(symbol()).toHaveAttribute("data-art", "Ecke");
  // Start auf dem Bett (60,10), dann neben der X-Linie durch den Start: der Punkt liegt genau auf ihr
  await klickBei(await bild([60, 10, 0]));
  await zeigen(await bild([75, 10.3, 0]));
  await expect(symbol()).toHaveAttribute("data-art", "Hilfslinie");
  await expect(s.seite.getByTestId("fang-text")).toContainText("X von Basis");
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const h = await letztesAufDemBoden();
  expect(h.min[1]).toBeCloseTo(10, 9);
  expect(h.max[1]).toBeCloseTo(10, 9);
  expect(h.max[0]).toBeGreaterThan(70);
});

test("Körper Ecke auf Ecke gezogen: Ecke (40,0,10) von A landet genau auf (50,25,5) von B – ein Schritt, Undo/Redo", async () => {
  const anzahl = (await szene()).objekte.length;
  // (40,20,10) trägt jetzt das Rechteck von oben – ein Druck dort träfe die Kurve
  const start = await nebenEcke([40, 0, 10], [20, 10, 10]);
  const ziel = await nebenEcke([50, 25, 5], [40, 35, 5]);
  await s.seite.mouse.move(start.x, start.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= 12; i++) await s.seite.mouse.move(start.x + ((ziel.x - start.x) * i) / 12, start.y + ((ziel.y - start.y) * i) / 12);
  await expect(s.seite.getByTestId("zug-hud")).toContainText(`Ecke ‚${b.name}‘`);
  await s.seite.mouse.up();
  await ruhig();
  // Verschiebung von A: Quader-Erzeuger (F13 A3) liegen im Rahmen ihrer Grundflächen-Mitte – A (40 × 20) bei (20, 10, 0)
  const lage = async () => (await szene()).objekte.find((o) => o.id === a.id)!.platzierung.slice(12, 15).map((v, i) => v - [20, 10, 0][i] + 0);
  expect(nahe(await lage(), [10, 25, -5], 1e-9), JSON.stringify(await lage())).toBe(true);
  expect((await szene()).objekte.length).toBe(anzahl);
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(await lage()).toEqual([0, 0, 0]);
  await s.seite.keyboard.press("Control+y");
  await ruhig();
  expect(nahe(await lage(), [10, 25, -5], 1e-9)).toBe(true);
});
