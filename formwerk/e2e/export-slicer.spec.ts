// „Für den Slicer speichern“ in der echten App, Anordnung „Geführt“:
//   Quader 40 × 20 × 15 per Befehlssuche (Leertaste → „quader“) → Knopf „Für den Slicer speichern“ rechts unten
//   → Karte mit OK „Für den Slicer speichern“ und „Mehr ▾“ (Format, Was, Dateien nur unter „Mehr“)
//   → OK → Meldung „Gespeichert: … .3mf“ im Test-Nutzerordner, 3MF enthält einen Körper mit Volumen 12 000 mm³.
// Gegenprobe Werkstatt: Strg+E zeigt die Gruppen direkt, OK heißt „Anwenden“, kein „Mehr“.
// Testmodus: kein Speichern-Dialog, die Datei landet im Test-Nutzerordner (electron/main.cjs „speichern“).
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { readFileSync } from "node:fs";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { art: string }[]; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const anordnung = (id: "gefuehrt" | "werkstatt") => s.seite.evaluate((x) => window.__fw!.anordnungSetzen(x), id).then(() => s.seite.locator(`.app2[data-anordnung="${id}"]`).waitFor());

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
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
// Volumen eines 3MF-Modells in mm³ (Summe der vorzeichenbehafteten Tetraeder, Windung nach außen)
function volumen3mf(datei: Uint8Array): number {
  const xml = strFromU8(unzipSync(datei)["3D/3dmodel.model"]);
  const netz = /<vertices>([\s\S]*?)<\/vertices><triangles>([\s\S]*?)<\/triangles>/.exec(xml);
  expect(netz).not.toBeNull();
  const p = [...netz![1].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  let v = 0;
  for (const t of netz![2].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)) {
    const [a, b, c] = [p[+t[1]], p[+t[2]], p[+t[3]]];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Geführt: Quader 40 × 20 × 15 anlegen", async () => {
  await anordnung("gefuehrt");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+k"); // in „Geführt“ öffnet die Leertaste die Suche nicht
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(15);
  await ruhig();
  expect((await szene()).objekte.filter((o) => o.art === "koerper")).toHaveLength(1);
});

test("Der Knopf unten rechts öffnet die Karte „Für den Slicer speichern“ mit „Mehr“", async () => {
  await expect(s.seite.getByTestId("export-knopf")).toHaveText(/Für den Slicer speichern/);
  await s.seite.getByTestId("export-knopf").click();
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Dein Teil als 3MF-Datei für den Slicer speichern");
  await expect(s.seite.locator("button.ok")).toHaveText(/Für den Slicer speichern/);
  await expect(s.seite.getByTestId("mehr")).toHaveCount(1);
  // Gegenprobe im Ausgangszustand: keine Gruppe (Format, Was, Dateien) steht offen da, nur „Mehr“
  await expect(s.seite.locator(".b-optionen > :not(.mehr-knopf)")).toHaveCount(0);
});

test("OK speichert eine 3MF-Datei mit Volumen 12 000 mm³", async () => {
  await s.seite.locator("button.ok").click();
  const pfad = await gespeichert(".3mf");
  expect(pfad.endsWith(".3mf")).toBe(true);
  expect(Math.abs(volumen3mf(new Uint8Array(readFileSync(pfad))) - 12000)).toBeLessThan(1);
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("Gegenprobe Werkstatt: Strg+E zeigt die Gruppen, OK heißt „Anwenden“, kein „Mehr“", async () => {
  await anordnung("werkstatt");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+e");
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await expect(s.seite.locator("button.ok")).toHaveText(/Anwenden/);
  await expect(s.seite.getByTestId("mehr")).toHaveCount(0);
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});
