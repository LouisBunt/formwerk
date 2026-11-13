// F4 Gridfinity in der echten App (Plan „Ideen 1–10“ W3-4, entwurf/funktionen/F04 §12 „E2E“ und §13 Abnahme), nur mit
// Tasten wie Louis:
//   G1 Umschalt+G → Leiste B/T/H, Fächer-Regler im Panel; „3⇥2⇥6⏎“ M B ⏎ → ein Behälter 3 × 2 × 6 u mit 24 Magneten und
//      Leiste, Hülle analytisch (125,5 × 83,5 × 45,95 mittig, Krone 0,45), EIN Schritt
//   G2 über dem Vorschau-Budget (4 × 4 = 16 Zellen): nur Umriss + „Körper rechnen“ (V); V baut den Körper; Esc → nichts
//   G3 Umschalt+E am Behälter: Höhe 3 → ein Schritt „geändert“, Zelle (0,0) bleibt, ein Strg+Z
//   G4 Grundplatte über die Suche, S Schublade, „300⇥120⏎“ ⏎ → zwei Kacheln (4×2 + 3×2) als Satz in einer Gruppe,
//      jede passt aufs Bett, zusammen 299 × 119 mittig; Strg+E ⏎ → 3MF mit 2 Objekten (PrusaSlicer: dicht, falls da)
// Der WASM-Weg (ohne V keine Körper-Vorschau) ist im Electron-Test unter Linux nicht schaltbar – scripts/gridfinity-test.ts
// prüft ihn in beiden Kernen.
// Privater Build:
//   npx vite build --outDir /tmp/…/dist-gridfinity && FORMWERK_DIST=/tmp/…/dist-gridfinity npx playwright test -c e2e/playwright.config.ts e2e/gridfinity.spec.ts
import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type V3 = [number, number, number];
type Objekt = { id: string; art: string; name: string; handle: number | null; platzierung: number[] };
type Szene = { objekte: Objekt[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null };
type Koerper = Objekt & { gruppe?: string; erzeuger?: { art: string; parameter: Record<string, unknown>; satz?: { rolle: string } } };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const info = (h: number) => s.seite.evaluate((h) => window.__fw!.kern!.anfrage("info", { handle: h }), h) as Promise<{ volumen: number; min: V3; max: V3; gueltig: boolean; koerper: number }>;
const objekt = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.objekt(id), id) as Promise<Koerper | null>;
const canvas = () => s.seite.locator(".ansicht2-canvas");
const panelInfo = () => s.seite.getByTestId("befehl-info");
const rueckgaengigTitel = () => s.seite.getByTestId("rueckgaengig").getAttribute("title");
const nah = (ist: number, soll: number, was: string, tol = 1e-4) => expect(Math.abs(ist - soll), `${was}: ist ${ist}, soll ${soll}`).toBeLessThan(tol);

// Hülle in der Welt (Platzierungen der Erzeuger sind reine Verschiebungen)
async function welt(o: Objekt) {
  const i = await info(o.handle!);
  const t = [o.platzierung[12], o.platzierung[13], o.platzierung[14]];
  return { ...i, min: i.min.map((v, k) => v + t[k]) as V3, max: i.max.map((v, k) => v + t[k]) as V3 };
}
async function tippen(...werte: number[]) {
  await canvas().hover();
  for (const [i, w] of werte.entries()) {
    if (i) await s.seite.keyboard.press("Tab");
    await s.seite.keyboard.type(String(w));
  }
  await s.seite.keyboard.press("Enter");
  await ruhig();
}
async function taste(t: string) {
  await canvas().hover();
  await s.seite.keyboard.press(t);
  await ruhig();
}
const koerper = async () => (await szene()).objekte.filter((o) => o.art === "koerper");

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

let behaelterId = "";
test("G1: Umschalt+G, „3⇥2⇥6⏎“ M B ⏎ → Behälter 3 × 2 × 6 u, 24 Magnete, Leiste; Hülle analytisch, EIN Schritt", async () => {
  await taste("Escape");
  await taste("Shift+G");
  await expect.poll(async () => (await szene()).befehl).toBe("gridfinity.behaelter");
  await expect(s.seite.getByTestId("befehl-panel")).toBeVisible();
  await expect(s.seite.getByTestId("pzeile-faecherX")).toBeVisible(); // Regler im Panel
  await expect(panelInfo()).toContainText("83,5 × 41,5 × 24,95"); // Vorgabe 2 × 1 × 3 u
  await tippen(3, 2, 6);
  await expect.poll(async () => (await szene()).befehl, "Werte = Vorschau, die Anforderung bleibt offen").toBe("gridfinity.behaelter");
  await expect(panelInfo()).toContainText("125,5 × 83,5 × 45,95");
  await taste("m"); // Magnete aus → alle
  await taste("b"); // Leiste aus → voll
  await expect(panelInfo()).toContainText("24 × Ø 6,5 × 2,4"); // Startwerte (gridfinity-test: Ø 6,5, Tiefe 2,4)
  await expect(panelInfo()).toContainText("Leiste");
  // 6 Zellen: Körper-Vorschau im nativen Kern (ohne ihn, CI: FORMWERK_OHNE_NATIV=1, darf es beim Umriss bleiben)
  if (process.env.FORMWERK_OHNE_NATIV !== "1") await expect(panelInfo()).not.toContainText("nur Umriss");
  await taste("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const ks = await koerper();
  expect(ks).toHaveLength(1);
  behaelterId = ks[0].id;
  expect(ks[0].name).toBe("Gridfinity 3×2×6 1");
  const w = await welt(ks[0]);
  expect(w.gueltig).toBe(true);
  expect(w.koerper).toBe(1);
  [-62.75, -41.75, 0].forEach((v, k) => nah(w.min[k], v, `min[${k}]`));
  [62.75, 41.75, 6 * 7 + 4.4 - 0.45].forEach((v, k) => nah(w.max[k], v, `max[${k}]`)); // Krone 0,45 (Startwert, F13)
  const o = (await objekt(behaelterId))!;
  expect(o.erzeuger?.art).toBe("gridfinity-behaelter");
  expect(o.erzeuger?.parameter).toMatchObject({ nx: 3, ny: 2, hoehe: 6, einheit: "u", magnete: "alle", leiste: "voll" });
  expect(await rueckgaengigTitel()).toBe("Rückgängig: Gridfinity-Behälter");
});

test("G2: über dem Budget (4 × 4) nur Umriss mit „Körper rechnen“; V baut den Körper; Esc legt nichts an", async () => {
  await taste("Escape");
  await taste("Shift+G");
  await expect.poll(async () => (await szene()).befehl).toBe("gridfinity.behaelter");
  await tippen(4, 4, 3);
  await expect(panelInfo()).toContainText("nur Umriss");
  await expect(s.seite.getByTestId("gruppe-vorschau")).toBeVisible();
  await taste("v");
  await expect(panelInfo()).not.toContainText("nur Umriss");
  await expect(s.seite.getByTestId("gruppe-vorschau")).toHaveCount(0);
  await taste("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect(await koerper()).toHaveLength(1);
});

test("G3: Umschalt+E am Behälter, Höhe 3 → EIN Schritt „geändert“, Zelle (0,0) bleibt; ein Strg+Z", async () => {
  await taste("Escape"); // Auswahl weg: beendet das Nachjustieren des Erzeugen-Schritts (Regler-Redo)
  await s.seite.getByTestId(`outliner-${behaelterId}`).click();
  await ruhig();
  const vorher = (await koerper())[0];
  await taste("Shift+E");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
  await tippen(3, 2, 3);
  await taste("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const nachher = (await koerper())[0];
  expect(nachher.id).toBe(behaelterId);
  expect(nachher.platzierung).toEqual(vorher.platzierung);
  const w = await welt(nachher);
  nah(w.min[0], -62.75, "x-min bleibt");
  nah(w.max[2], 3 * 7 + 4.4 - 0.45, "3 u + Stapelrand");
  expect(await rueckgaengigTitel()).toBe("Rückgängig: Gridfinity-Behälter geändert");
  await taste("Control+z");
  nah((await welt((await koerper())[0])).max[2], 6 * 7 + 4.4 - 0.45, "Strg+Z: wieder 6 u");
});

test("G4: Grundplatte aus der Schublade 300 × 120 → zwei Kacheln als Satz (Kachelung 5 × 4, F13), jede auf dem Boden; 3MF mit 2 Objekten", async () => {
  await taste("Control+a");
  await taste("Delete");
  expect(await koerper()).toHaveLength(0);
  await taste("Escape");
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("grundplatte");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("gridfinity.grundplatte");
  await ruhig();
  await taste("s"); // Größe aus: Schublade
  await expect(s.seite.getByTestId("feld-Schublade B")).toBeVisible();
  await tippen(300, 120);
  await expect(panelInfo()).toContainText("7 × 2 Zellen");
  await expect(panelInfo()).toContainText("2 Stück");
  await expect(panelInfo()).not.toContainText(/Bett|Zaribo|Bear/);
  await taste("Enter"); // 14 Zellen: Umriss – Enter baut die Kacheln
  await expect.poll(async () => (await szene()).befehl, { timeout: 30_000 }).toBeNull();
  const ks = await koerper();
  expect(ks.map((o) => o.name).sort()).toEqual(["Gridfinity-Kachel 3×2 1", "Gridfinity-Kachel 4×2 1"]);
  const os = await Promise.all(ks.map((o) => objekt(o.id)));
  expect(os.map((o) => o!.erzeuger?.satz?.rolle).sort()).toEqual(["kachel-1", "kachel-2"]);
  expect(os[0]!.gruppe).toBeTruthy();
  expect(os[0]!.gruppe).toBe(os[1]!.gruppe);
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const o of ks) {
    const w = await welt(o);
    expect(w.gueltig && w.koerper === 1).toBe(true);
    expect(Math.max(w.max[0] - w.min[0], w.max[1] - w.min[1]), "Kachel höchstens 5 Zellen lang (5 · 42 − 0,5)").toBeLessThanOrEqual(209.5);
    for (let k = 0; k < 3; k++) (min[k] = Math.min(min[k], w.min[k])), (max[k] = Math.max(max[k], w.max[k]));
  }
  [-149.5, -59.5, 0].forEach((v, k) => nah(min[k], v, `min[${k}]`));
  [149.5, 59.5, 5].forEach((v, k) => nah(max[k], v, `max[${k}]`));
  // Export: je Kachel ein Objekt
  await taste("Control+e");
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await expect(s.seite.getByTestId("hinweis")).toContainText("3MF");
  await taste("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const text = (await s.seite.locator(".meldung2").textContent()) ?? "";
  const pfad = /Gespeichert: (.+?\.3mf)/.exec(text)?.[1];
  expect(pfad, text).toBeTruthy();
  const modell = strFromU8(unzipSync(readFileSync(pfad!))["3D/3dmodel.model"]);
  expect(modell.match(/<object\b/g)).toHaveLength(2);
  expect(modell.match(/<item\b/g)).toHaveLength(2);
  // Als Flatpak sieht PrusaSlicer den Temp-Ordner nicht (Sandkasten) und bleibt hängen oder liest nichts – auslassen
  if (spawnSync("sh", ["-c", 'grep -qs flatpak "$(command -v prusa-slicer)"']).status === 0) return test.info().annotations.push({ type: "übersprungen", description: "prusa-slicer läuft als Flatpak (sieht die Datei nicht)" });
  const p = spawnSync("prusa-slicer", ["--info", pfad!], { encoding: "utf8", timeout: 60_000 });
  if ((p.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return test.info().annotations.push({ type: "übersprungen", description: "prusa-slicer nicht installiert" });
  expect(p.status, p.stderr).toBe(0);
  expect(p.stdout.match(/manifold = yes/g)?.length ?? 0, p.stdout).toBe(2);
});
