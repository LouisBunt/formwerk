// STL → echter Körper (0.96, „netz.umwandeln“) in der echten App: Platte 40 × 30 × 5 mit Bohrung Ø10 als Netz (Körper
// per Fern gebaut, Netz-Boolean), wählen, Leertaste „STL zu Körper“ → Hinweis „100 % erkannt (… eben · … zylindrisch ·
// 0 % facettiert) – Enter wandelt um“, Info mit „Bohrung Ø10“, Vorschau = zwei Einträge (eben im Akzent, Zylinder im
// Ziel-Ton) statt des Netzes; e → nur Ebenen (die Bohrung wird facettiert), e zurück; Enter = ein Schritt, gleiche Id,
// jetzt ein Körper mit Zylinderfläche; Strg+Z bringt das Netz zurück; Esc ohne Schritt; die Hilfe-Beispiele über den
// echten Fernsocket.
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/netzkoerper.spec.ts
import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FernClient } from "../src/fern/client.ts";
import { UMWANDELN_SKRIPT } from "../src/umwandeln/skript.ts";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung, c: FernClient, ordner: string;
type Obj = { id: string; name: string; art: string };
type Szene = { objekte: Obj[]; befehl: string | null; hinweis: string | null; auswahl: { objekte: string[] } };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const hinweis = async () => (await szene()).hinweis ?? "";
const vorschau = () => s.seite.evaluate(() => ({ stile: window.__fwVorschau!.liste.value.map((e) => e.stil ?? "vorschau"), ersetzt: [...window.__fwVorschau!.ersetzt.value] }));
async function suchen(text: string) {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(text);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("netz.umwandeln");
}
async function platteAlsNetz(): Promise<string> {
  await c.aufruf("projekt.neu", { verwerfen: true });
  const q = (await c.aufruf("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "40 30", "5"] })).neu[0];
  const z = (await c.aufruf("befehl.ausfuehren", { id: "koerper.zylinder", antworten: ["@20,15,-1", "5", "7"] })).neu[0];
  const b = await c.aufruf("befehl.ausfuehren", { id: "netz.boolean", antworten: ["abziehen", "fertig"], auswahl: { objekte: [q, z] } });
  expect(b.geaendert).toEqual([q]);
  await ruhig();
  return q;
}

test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "fw-netzkoerper-e2e-"));
  const socket = join(ordner, "fern.sock"), alt = process.env.FORMWERK_FERN_SOCKET;
  process.env.FORMWERK_FERN_SOCKET = socket;
  try {
    s = await appStarten();
  } finally {
    if (alt === undefined) delete process.env.FORMWERK_FERN_SOCKET;
    else process.env.FORMWERK_FERN_SOCKET = alt;
  }
  await ruhig();
  c = await FernClient.verbinden({ socket, client: "netzkoerper-e2e", cwd: ordner });
});
test.afterAll(async () => {
  c?.schliessen();
  await s?.beenden();
  if (ordner) rmSync(ordner, { recursive: true, force: true });
});

test("Platte mit Bohrung als Netz: Suche „STL zu Körper“, Hinweis/Info, Vorschau eingefärbt, e = nur Ebenen, Enter = ein Schritt, Strg+Z, Esc", async () => {
  test.setTimeout(180_000);
  const id = await platteAlsNetz();
  expect((await szene()).objekte.find((o) => o.id === id)?.art).toBe("netz");
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [id]);
  await suchen("STL zu Körper");
  await expect.poll(hinweis, { timeout: 60_000 }).toMatch(/^100 % erkannt \(\d+ % eben · \d+ % zylindrisch · 0 % facettiert\) – Enter wandelt um$/);
  const info = s.seite.getByTestId("befehl-info");
  await expect(info).toContainText("6 eben, 1 Zylinder (1 Bohrung), 0 facettiert");
  await expect(info).toContainText("Bohrung Ø10");
  await expect.poll(vorschau, { timeout: 30_000 }).toEqual({ stile: ["vorschau", "ziel"], ersetzt: [id] });
  await ruhig();
  await s.seite.screenshot({ path: test.info().outputPath("umwandeln-vorschau.png") });
  // e → nur Ebenen: die Bohrung bleibt facettiert (Berührungs-Ton), e → wieder mit Zylindern
  await canvas().hover();
  await s.seite.keyboard.press("e");
  await expect.poll(hinweis, { timeout: 30_000 }).toMatch(/^\d+ % erkannt \(\d+ % eben · 0 % zylindrisch · [1-9]\d* % facettiert\)/);
  await expect.poll(vorschau, { timeout: 30_000 }).toEqual({ stile: ["vorschau", "beruehrung"], ersetzt: [id] });
  await s.seite.screenshot({ path: test.info().outputPath("umwandeln-nur-eben.png") });
  await s.seite.keyboard.press("e");
  await expect.poll(hinweis, { timeout: 30_000 }).toMatch(/^100 % erkannt/);
  // Enter: Körper mit derselben Id, ein Schritt
  await canvas().hover();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl, { timeout: 60_000 }).toBeNull();
  await ruhig();
  const nach = await szene();
  expect(nach.objekte.map((o) => [o.id, o.art])).toEqual([[id, "koerper"]]);
  expect(await s.seite.evaluate(() => window.__fwVorschau!.liste.value.length)).toBe(0);
  const flaechen = await c.aufruf("objekt.info", { id, flaechen: true });
  expect(JSON.stringify(flaechen)).toContain("zylinder");
  await s.seite.screenshot({ path: test.info().outputPath("umwandeln-koerper.png") });
  // Strg+Z: wieder das Netz
  await canvas().hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).objekte.map((o) => [o.id, o.art])).toEqual([[id, "netz"]]);
  // Esc: kein Schritt, Netz wieder sichtbar
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [id]);
  await suchen("in Körper umwandeln");
  await expect.poll(hinweis, { timeout: 60_000 }).toMatch(/erkannt/);
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  expect((await szene()).objekte.map((o) => [o.id, o.art])).toEqual([[id, "netz"]]);
  expect(await vorschau()).toEqual({ stile: [], ersetzt: [] });
});

test("Offenes Netz: Hinweis auf „Netz reparieren“, Enter tut nichts", async () => {
  await c.aufruf("projekt.neu", { verwerfen: true });
  // Würfel ohne ein Dreieck (offen)
  const E = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]];
  const D = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4]];
  const id = await s.seite.evaluate((p) => window.__fwNetz!.anlegen("Offen", new Float32Array(p)), D.flatMap((t) => t.flatMap((i) => E[i])));
  await ruhig();
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [id]);
  await suchen("STL zu Körper");
  await expect.poll(hinweis, { timeout: 30_000 }).toMatch(/^Umwandeln geht so nicht: Das Netz ist nicht geschlossen .*Netz reparieren/);
  await canvas().hover();
  await s.seite.keyboard.press("Enter");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect((await szene()).objekte.map((o) => [o.id, o.art])).toEqual([[id, "netz"]]);
});

for (const [nr, e] of UMWANDELN_SKRIPT.beispiele.entries())
  test(`Hilfe-Beispiel ${nr + 1} über den echten Fernsocket: ${e.ergebnis}`, async () => {
    await c.aufruf("projekt.neu", { verwerfen: true });
    let gewaehlt: string[] = [];
    for (const a of e.aufbau ?? []) {
      const r = await c.aufruf("befehl.ausfuehren", { id: a.id, antworten: a.antworten, ...(a.auswahl && { auswahl: a.auswahl }) });
      gewaehlt = [...gewaehlt.filter((x) => !r.entfernt.includes(x)), ...[...r.neu, ...r.geaendert].filter((x: string) => !gewaehlt.includes(x))];
    }
    const netz = gewaehlt.filter((x) => x === gewaehlt[0]);
    const r = await c.aufruf("befehl.ausfuehren", { id: "netz.umwandeln", antworten: e.antworten, auswahl: { objekte: netz } });
    expect(r.status).toBe("fertig");
    expect(r.geaendert).toHaveLength(e.erwartet!.geaendert!);
    expect((await szene()).objekte.find((o) => o.id === netz[0])?.art).toBe("koerper");
    await c.aufruf("verlauf.rueckgaengig", {});
    await ruhig();
    expect((await szene()).objekte.find((o) => o.id === netz[0])?.art).toBe("netz");
  });
