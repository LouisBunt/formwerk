// Drehen und Skalieren (F11 A3) in der echten App, Quader 40 × 20 × 5 ab dem Ursprung (Hüllenmitte (20; 10; 2,5)):
// „R 90⏎“ → exakt 90° um Z (ein Schritt, Rückgängig/Wiederholen), „S 2⏎“ → ×2 um die Unterseitenmitte, Drehring Z
// ziehen (≈ 92° Bildwinkel → 90°, Raster 15°), mit Umschalt in 1°-Schritten (123° → 12°), Klick auf den Ring → Feld
// → „45⏎“, Würfel ziehen → gleichmäßig skaliert auf 0,05 genau, Rechtsklick bricht ab ohne Reste.
// Die Geometrie prüft scripts/drehen-test.ts (beide Kerne); hier geht es um Gizmo, Maus, Tasten und Felder.
//   npx vite build --outDir /tmp/…/dist-f11 && FORMWERK_DIST=/tmp/…/dist-f11 npx playwright test -c e2e/playwright.config.ts e2e/drehen.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

let s: Sitzung;
type V3 = [number, number, number];
type Obj = { id: string; art: string; handle: number | null; platzierung: number[] };
type Szene = { objekte: Obj[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null; gizmo: Record<string, V3> | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
// Hülle in Weltlage: die acht Ecken der lokalen Kern-Hülle unter der Platzierung – exakt für achsentreue Lagen (90°,
// skaliert), die hier geprüft werden. (Ein eingebackenes Handle gehört niemandem – das Aufräumen nach dem Befehl gibt es frei.)
const huelle = async (o: Obj) => {
  const i = (await s.seite.evaluate(async (h) => window.__fw!.kern!.anfrage("info", { handle: h }), o.handle!)) as { min: V3; max: V3 };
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
  return { min, max };
};
const nahe = (a: readonly number[], b: readonly number[], tol = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) <= tol);
const quaderJetzt = async () => (await szene()).objekte.find((o) => o.art === "koerper")!;
const winkelZ = (o: Obj) => (Math.atan2(o.platzierung[1], o.platzierung[0]) * 180) / Math.PI;
const hud = () => s.seite.locator(".zug-hud");
const MITTE: V3 = [20, 10, 2.5];

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function taste(t: string, id: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press(t);
  await expect.poll(async () => (await szene()).befehl).toBe(id);
}
async function zurueck() {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  // Quader-Erzeuger (F13 A3): Platzierung = Rahmen der Zeichenebene an der Grundflächen-Mitte (20, 10, 0)
  expect((await quaderJetzt()).platzierung).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 10, 0, 1]);
}
// Am Ring `art` packen und den Zeiger um `grad` (Bildwinkel, gegen den Uhrzeiger) um den projizierten Drehpunkt führen
async function amRingDrehen(art: "rx" | "ry" | "rz", grad: number, o: { umschalt?: boolean; vorLoslassen?: () => Promise<void> } = {}) {
  const g = (await szene()).gizmo!;
  expect(g).toBeTruthy();
  const a = await bild(g[art]);
  const c = await bild(MITTE);
  const r = Math.hypot(a.x - c.x, a.y - c.y);
  const w0 = Math.atan2(-(a.y - c.y), a.x - c.x);
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.mouse.down();
  if (o.umschalt) await s.seite.keyboard.down("Shift");
  const n = 30;
  for (let i = 1; i <= n; i++) {
    const w = w0 + (((grad * Math.PI) / 180) * i) / n;
    await s.seite.mouse.move(c.x + r * Math.cos(w), c.y - r * Math.sin(w));
  }
  if (o.vorLoslassen) await o.vorLoslassen();
  await s.seite.mouse.up();
  if (o.umschalt) await s.seite.keyboard.up("Shift");
  await ruhig();
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(5);
  await ruhig();
  await s.seite.keyboard.press("f"); // auf den Quader einpassen
  await ruhig();
  expect((await szene()).auswahl.objekte).toHaveLength(1);
});
test.afterAll(async () => {
  await s?.beenden();
});

test("„R 90⏎“ → 90° um Z um die Hüllenmitte, exakt (10,−10,0)–(30,30,5); ein Schritt", async () => {
  await taste("r", "transform.drehen");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Drehen um Z");
  await tippen(90);
  await ruhig();
  const q = await quaderJetzt();
  // 90° um Z durch (20, 10): T(20, 10, 0) · Rz(90°) – der Rahmen dreht sich an seiner Mitte (F13 A3)
  expect(q.platzierung).toEqual([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 20, 10, 0, 1]);
  const h = await huelle(q);
  expect(nahe(h.min, [10, -10, 0], 1e-9) && nahe(h.max, [30, 30, 5], 1e-9), JSON.stringify(h)).toBe(true);
  await zurueck();
  await s.seite.keyboard.press("Control+y");
  await ruhig();
  expect((await quaderJetzt()).platzierung).toEqual(q.platzierung);
  await zurueck();
});

test("„S 2⏎“ → ×2 um die Unterseitenmitte (20, 10, 0): (−20,−10,0)–(60,30,10); Felder zeigen die Hülle", async () => {
  await taste("s", "transform.skalieren");
  const felder = s.seite.locator(".befehlsleiste .feld input");
  await expect(felder).toHaveCount(4);
  await expect(felder.nth(1)).toHaveValue("40");
  await expect(felder.nth(3)).toHaveValue("5");
  await tippen(2);
  await ruhig();
  const h = await huelle(await quaderJetzt());
  expect(nahe(h.min, [-20, -10, 0], 1e-9) && nahe(h.max, [60, 30, 10], 1e-9), JSON.stringify(h)).toBe(true);
  await zurueck();
});

test("Drehring Z ziehen: ≈ 92° Bildwinkel → 90° (Raster 15°), Anzeige „Z +90°“; bleibt auf dem Bett; ein Schritt", async () => {
  await expect.poll(async () => (await szene()).gizmo).not.toBeNull();
  await amRingDrehen("rz", 92, {
    vorLoslassen: async () => {
      expect((await szene()).befehl).toBe("transform.drehen");
      await expect(hud()).toHaveText("Z +90°");
    },
  });
  const q = await quaderJetzt();
  expect(winkelZ(q)).toBeCloseTo(90, 9);
  const h = await huelle(q);
  expect(nahe(h.min, [10, -10, 0], 1e-6) && nahe(h.max, [30, 30, 5], 1e-6), JSON.stringify(h)).toBe(true);
  expect((await szene()).befehl).toBeNull();
  await zurueck();
});

test("Drehring Z mit Umschalt: 1°-Schritte bei 1/10 der Maus (123° → 12°), Anzeige „· fein“", async () => {
  await amRingDrehen("rz", 123, {
    umschalt: true,
    vorLoslassen: async () => {
      await expect(hud()).toContainText("fein");
      await expect(hud()).toContainText("Z +12°");
    },
  });
  expect(winkelZ(await quaderJetzt())).toBeCloseTo(12, 9);
  await zurueck();
});

test("Klick auf den Ring ohne Zug → Feld Winkel mit Fokus → „45⏎“; Rechtsklick beim Ziehen bricht ohne Reste ab", async () => {
  const g = (await szene()).gizmo!;
  const a = await bild(g.rz);
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await expect.poll(async () => (await szene()).befehl).toBe("transform.drehen");
  await expect(s.seite.locator(".befehlsleiste .feld input").first()).toBeFocused();
  await s.seite.keyboard.type("45");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  expect(winkelZ(await quaderJetzt())).toBeCloseTo(45, 9);
  await zurueck();
  // Rechtsklick während des Ziehens: Abbruch, kein Schritt, keine Vorschau
  const vorher = await szene();
  await amRingDrehen("rz", 60, {
    vorLoslassen: async () => {
      await s.seite.mouse.down({ button: "right" });
      await s.seite.mouse.up({ button: "right" });
    },
  });
  expect((await szene()).befehl).toBeNull();
  expect((await quaderJetzt()).platzierung).toEqual(vorher.objekte.find((o) => o.art === "koerper")!.platzierung);
  await expect(hud()).toHaveCount(0);
});

test("Würfel ziehen: gleichmäßig skaliert um die Unterseitenmitte, Faktor auf 0,05 genau; ein Schritt", async () => {
  const g = (await szene()).gizmo!;
  const a = await bild(g.skal);
  const c = await bild([20, 10, 0]); // Bezug: Mitte der Unterseite
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= 20; i++) await s.seite.mouse.move(c.x + (a.x - c.x) * (1 + (0.5 * i) / 20), c.y + (a.y - c.y) * (1 + (0.5 * i) / 20));
  await expect(hud()).toContainText("×1,5");
  await s.seite.mouse.up();
  await ruhig();
  const q = await quaderJetzt();
  const f = Math.hypot(q.platzierung[0], q.platzierung[1], q.platzierung[2]);
  expect(f).toBeCloseTo(1.5, 9);
  const h = await huelle(q);
  expect(nahe(h.min, [20 - 30, 10 - 15, 0], 1e-6) && nahe(h.max, [20 + 30, 10 + 15, 7.5], 1e-6), JSON.stringify(h)).toBe(true);
  await zurueck();
});
