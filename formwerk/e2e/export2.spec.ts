// Export aller Formate in der echten App, nur mit Tasten:
//   Rechteck 40 × 20, E 10 → Körper (8000 mm³) · Strg+E → Dialog (Format f, Was w, Einheit e, Flach legen l,
//   Feinheit n, Dateien j)
//   f → STL, e → cm, ⏎ → binäres STL in cm: Hülle 4 × 2 × 1, Volumen 8 (cm³), Normalen außen
//   Strg+E erneut → der Dialog merkt sich STL + cm; f f f f → GLB, ⏎ → glTF binär in m, Y oben (Hülle aus dem Accessor)
//   Datei-Menü: „Exportieren …“ startet denselben Dialog
//   Gruppen „Flach legen“ und „Feinheit“; Netzkörper ohne Auswahl im 3MF (neben dem Körper)
// Testmodus: kein Speichern-Dialog, die Datei landet im Test-Nutzerordner (electron/main.cjs „speichern“).
// Mit eigenem Build:
//   npx vite build --outDir /tmp/…/dist-export2 && FORMWERK_DIST=/tmp/…/dist-export2 npx playwright test -c e2e/playwright.config.ts e2e/export2.spec.ts
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string; art: string; handle: number | null }[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
async function klickWelt(p: [number, number, number]) {
  const q = await s.seite.evaluate((p) => window.__fw!.welt2bild(p), p);
  expect(q).toBeTruthy();
  await s.seite.mouse.move(q!.x + 3, q!.y + 3);
  await s.seite.mouse.move(q!.x, q!.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
}
// Pfad aus der Meldung „Gespeichert: …“ (sie verschwindet nach ein paar Sekunden – gleich danach lesen)
async function gespeichert(endung: string): Promise<string> {
  let pfad = "";
  await expect
    .poll(async () => {
      const t = (await s.seite.locator(".meldung2").textContent().catch(() => "")) ?? "";
      pfad = new RegExp(`Gespeichert: (.+?\\${endung})`).exec(t)?.[1] ?? "";
      return pfad;
    })
    .not.toBe("");
  return pfad;
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Körper 40 × 20 × 10 anlegen (Rechteck, E 10)", async () => {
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
});

test("Stückliste: CSV bleibt Vorgabe, JSON enthält die Maße des Quaders", async () => {
  const ordner = await s.app.evaluate(({ app }) => app.getPath("userData"));
  const format = (name: string) => s.seite.getByTestId(`wahl-format-${name}`);
  const oeffnen = async () => {
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Space");
    await s.seite.keyboard.type("stueckliste");
    await s.seite.keyboard.press("Enter");
    await expect(format("csv")).toHaveAttribute("aria-pressed", "true");
  };
  await oeffnen();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await expect.poll(() => existsSync(join(ordner, "stueckliste.csv"))).toBe(true);

  await oeffnen();
  await s.seite.keyboard.press("f");
  await expect(format("markdown")).toHaveAttribute("aria-pressed", "true");
  await s.seite.keyboard.press("f");
  await expect(format("json")).toHaveAttribute("aria-pressed", "true");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const pfad = join(ordner, "stueckliste.json");
  await expect.poll(() => existsSync(pfad)).toBe(true);
  const inhalt = readFileSync(pfad, "utf8");
  const bericht = JSON.parse(inhalt);
  expect(bericht.teileGesamt).toBe(1);
  expect(bericht.volumenGesamtCm3).toBeCloseTo((40 * 20 * 10) / 1000, 4);
  expect(bericht.masseGesamtG).toBeNull();

  // JSON ist nur im Speichern-Dialog der Stückliste erlaubt, nie über einen festen Pfad.
  await expect(s.seite.evaluate((ziel) =>
    window.formwerk!.speichern("stueckliste.json", new Uint8Array(), ziel), pfad)).rejects.toThrow();
  expect(readFileSync(pfad, "utf8")).toBe(inhalt);
});

test("Strg+E → Dialog; f → STL, e → cm, ⏎ → STL in cm (4 × 2 × 1, 8 cm³, Normalen außen)", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+e");
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await expect(s.seite.getByTestId("hinweis")).toContainText("als 3MF");
  await s.seite.keyboard.press("f");
  await expect(s.seite.getByTestId("hinweis")).toContainText("als STL");
  await s.seite.keyboard.press("e");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const d = readFileSync(await gespeichert(".stl"));
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const nT = dv.getUint32(80, true);
  expect(d.byteLength).toBe(84 + 50 * nT);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let v = 0;
  const ecken: number[][] = [];
  for (let i = 0; i < nT; i++) {
    const f = (j: number) => dv.getFloat32(84 + 50 * i + 4 * j, true);
    const p = [3, 6, 9].map((j) => [f(j), f(j + 1), f(j + 2)]);
    ecken.push(p.flat());
    for (const q of p) for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], q[a])), (max[a] = Math.max(max[a], q[a]));
    v += (p[0][0] * (p[1][1] * p[2][2] - p[1][2] * p[2][1]) - p[0][1] * (p[1][0] * p[2][2] - p[1][2] * p[2][0]) + p[0][2] * (p[1][0] * p[2][1] - p[1][1] * p[2][0])) / 6;
  }
  const mass = [0, 1, 2].map((a) => max[a] - min[a]).sort((a, b) => b - a);
  expect(mass[0]).toBeCloseTo(4, 5);
  expect(mass[1]).toBeCloseTo(2, 5);
  expect(mass[2]).toBeCloseTo(1, 5);
  expect(v).toBeCloseTo(8, 4);
  // STL-Normale (aus der Datei) zeigt vom Mittelpunkt weg
  const c = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
  for (let i = 0; i < nT; i++) {
    const n = [0, 1, 2].map((j) => dv.getFloat32(84 + 50 * i + 4 * j, true));
    const s3 = [0, 1, 2].map((a) => (ecken[i][a] + ecken[i][a + 3] + ecken[i][a + 6]) / 3);
    expect(n[0] * (s3[0] - c[0]) + n[1] * (s3[1] - c[1]) + n[2] * (s3[2] - c[2])).toBeGreaterThan(0);
  }
});

test("Strg+E merkt sich STL + cm; f f f f → GLB, ⏎ → glTF binär in m mit Y oben", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+e");
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await expect(s.seite.getByTestId("hinweis")).toContainText("als STL");
  await expect(s.seite.locator(".befehlsleiste")).toContainText("cm");
  for (const f of ["OBJ", "PLY", "AMF", "GLB"]) {
    await s.seite.keyboard.press("f");
    await expect(s.seite.getByTestId("hinweis")).toContainText(`als ${f}`);
  }
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const d = readFileSync(await gespeichert(".glb"));
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  expect(dv.getUint32(0, true)).toBe(0x46546c67);
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(d.subarray(20, 20 + jl))) as { asset: { version: string }; accessors: { min?: number[]; max?: number[] }[] };
  expect(json.asset.version).toBe("2.0");
  const a = json.accessors[0];
  const mass = [0, 1, 2].map((i) => a.max![i] - a.min![i]);
  expect(mass[1]).toBeCloseTo(0.01, 6); // Höhe 10 mm in Y
  expect(Math.max(mass[0], mass[2])).toBeCloseTo(0.04, 6);
  expect(Math.min(mass[0], mass[2])).toBeCloseTo(0.02, 6);
});

test("Datei-Menü: „Exportieren …“ startet denselben Dialog, Esc bricht ab", async () => {
  await s.seite.getByRole("menuitem", { name: "Datei" }).or(s.seite.getByText("Datei", { exact: true })).first().click();
  await s.seite.getByText("Exportieren …").first().click();
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await expect(s.seite.getByTestId("hinweis")).toContainText("als GLB");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("Strg+E zeigt „Flach legen“ (l) und „Feinheit“ (n); l → „flach gelegt“, n → „sehr fein“; Esc", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+e");
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  for (let i = 0; i < 12 && !((await s.seite.getByTestId("hinweis").textContent()) ?? "").includes("als 3MF"); i++) await s.seite.keyboard.press("f");
  await expect(s.seite.getByTestId("hinweis")).toContainText("als 3MF (fein)");
  await expect(s.seite.locator(".befehlsleiste")).toContainText("Flach legen");
  await expect(s.seite.locator(".befehlsleiste")).toContainText("Feinheit");
  await s.seite.keyboard.press("l");
  await expect(s.seite.getByTestId("hinweis")).toContainText("flach gelegt");
  await s.seite.keyboard.press("n");
  await expect(s.seite.getByTestId("hinweis")).toContainText("(sehr fein)");
  await s.seite.keyboard.press("l");
  await s.seite.keyboard.press("n");
  await s.seite.keyboard.press("n");
  await expect(s.seite.getByTestId("hinweis")).toContainText("als 3MF (fein) – Enter");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("Netzkörper ohne Auswahl – Strg+E, ⏎ → 3MF mit Körper und Netzkörper (12 Dreiecke, 20³)", async () => {
  const h = 10;
  const p = [[-h, -h, 0], [h, -h, 0], [h, h, 0], [-h, h, 0], [-h, -h, 2 * h], [h, -h, 2 * h], [h, h, 2 * h], [-h, h, 2 * h]].map((q) => [q[0] + 100, q[1], q[2]]);
  const t = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const suppe = t.flatMap((d) => d.flatMap((i) => p[i]));
  await s.seite.evaluate(() => window.__fwNetz!.befehleAnmelden());
  await s.seite.evaluate((suppe) => window.__fwNetz!.anlegen("Netzwürfel", new Float32Array(suppe)), suppe);
  await s.seite.evaluate(() => window.__fwNetz!.waehlen([]));
  await ruhig();
  expect((await szene()).auswahl.objekte).toEqual([]);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+e");
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  for (let i = 0; i < 12 && !((await s.seite.getByTestId("hinweis").textContent()) ?? "").includes("als 3MF"); i++) await s.seite.keyboard.press("f");
  await expect(s.seite.getByTestId("hinweis")).toContainText("2 Teile exportieren als 3MF");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const xml = strFromU8(unzipSync(new Uint8Array(readFileSync(await gespeichert(".3mf"))))["3D/3dmodel.model"]);
  const namen = [...xml.matchAll(/<object id="\d+" type="model" name="([^"]*)"/g)].map((m) => m[1]);
  expect(namen).toHaveLength(2);
  expect(namen).toContain("Netzwürfel");
  const netz = /name="Netzwürfel"><mesh><vertices>([\s\S]*?)<\/vertices><triangles>([\s\S]*?)<\/triangles>/.exec(xml)!;
  expect((netz[2].match(/<triangle /g) ?? []).length).toBe(12);
  const z = [...netz[1].matchAll(/z="([^"]+)"/g)].map((m) => Number(m[1]));
  expect(Math.max(...z) - Math.min(...z)).toBeCloseTo(20, 5);
});

test("Preload/IPC: zusätzliche Dateien exklusiv, Bestandsdatei bleibt bei parallelem Speichern intakt", async () => {
  const ergebnis = await s.seite.evaluate(async () => {
    const b = window.formwerk!;
    // Testmodus ersetzt den ersten Speichern-Dialog durch den eigenen Nutzerordner des Testlaufs.
    const pfad = await b.speichern("Bestand.stl", new Uint8Array([7, 8, 9]), null);
    if (!pfad) throw new Error("Kein Exportpfad");
    const weitere = await Promise.all(Array.from({ length: 8 }, (_, i) => b.speichernNeu!(pfad, new Uint8Array([i]))));
    return { pfad, weitere };
  });
  expect([...readFileSync(ergebnis.pfad)]).toEqual([7, 8, 9]);
  expect(new Set(ergebnis.weitere).size).toBe(8);
  ergebnis.weitere.forEach((pfad, i) => expect([...readFileSync(pfad)]).toEqual([i]));
});
