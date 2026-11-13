// STL → echter Körper (0.96, „netz.umwandeln“) in der echten App: Platte 40 × 30 × 5 mit Bohrung Ø10 als Netz (Körper
// per Fern gebaut, Netz-Boolean), wählen, Leertaste „STL zu Körper“ → Hinweis „100 % erkannt (… eben · … zylindrisch ·
// 0 % facettiert) – Enter wandelt um“, Info mit „Bohrung Ø10“, Vorschau = zwei Einträge (eben im Akzent, Zylinder im
// Ziel-Ton) statt des Netzes; e → nur Ebenen (die Bohrung wird facettiert), e zurück; Enter = ein Schritt, gleiche Id,
// jetzt ein Körper mit Zylinderfläche; Strg+Z bringt das Netz zurück; Esc ohne Schritt; die Hilfe-Beispiele über den
// echten Fernsocket.
// 1.1: Scheibe mit Senkbohrung (Netz aus Dreiecken, analytisch) → Hinweis „… kegelig …“, Info „Senkung 90° Ø6–12“,
// Fortschritt als $/fortschritt, Enter → Körper mit Kegel- und Zylinderfläche, V = 1 044π; UV-Kugel mit ~50 000
// Dreiecken: Fortschritt in der Meldungszeile, Esc während der Analyse beendet sofort, nichts geändert, danach geht
// eine neue Umwandlung; Esc, während der Kern den Körper misst, ebenso (nur mit nativem Kern).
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

// Dreieckssuppe mit Außennormalen: jedes Dreieck so gedreht, dass seine Normale zu `soll` (am Schwerpunkt) zeigt
type P3 = [number, number, number];
function dreieck(aus: number[], a: P3, b: P3, c: P3, soll: (m: P3) => P3) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const s = soll([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]);
  aus.push(...a, ...(n[0] * s[0] + n[1] * s[1] + n[2] * s[2] >= 0 ? [...b, ...c] : [...c, ...b]));
}
// Scheibe r 15 × 5 mit Bohrung Ø6 (z 0…2) und Kegelsenkung Ø6 → Ø12 (z 2…5), 64 Teilungen:
// V = π·15²·5 − (π·3²·2 + π·3/3·(3² + 3·6 + 6²)) = 1 125π − 81π = 1 044π
function senkScheibe(): number[] {
  const N = 64, aus: number[] = [];
  const k = (r: number, i: number, z: number): P3 => [r * Math.cos((2 * Math.PI * (i % N)) / N), r * Math.sin((2 * Math.PI * (i % N)) / N), z];
  const ring = (r1: number, z1: number, r2: number, z2: number, soll: (m: P3) => P3) => {
    for (let i = 0; i < N; i++) {
      dreieck(aus, k(r1, i, z1), k(r1, i + 1, z1), k(r2, i + 1, z2), soll);
      dreieck(aus, k(r1, i, z1), k(r2, i + 1, z2), k(r2, i, z2), soll);
    }
  };
  ring(3, 0, 15, 0, () => [0, 0, -1]); // Boden
  ring(6, 5, 15, 5, () => [0, 0, 1]); // Deckel
  ring(15, 0, 15, 5, (m) => [m[0], m[1], 0]); // Mantel
  ring(3, 0, 3, 2, (m) => [-m[0], -m[1], 0]); // Bohrung
  ring(3, 2, 6, 5, (m) => [-m[0], -m[1], Math.hypot(m[0], m[1])]); // Senkung (Normale nach innen oben)
  return aus;
}
// UV-Kugel r 10 mit nu × nv Teilungen (158 × 158: 49 612 Dreiecke)
function uvKugel(nu: number, nv: number): number[] {
  const p = (j: number, i: number): P3 => {
    if (j === 0 || j === nv) return [0, 0, j === 0 ? -10 : 10];
    const th = -Math.PI / 2 + (Math.PI * j) / nv, ph = (2 * Math.PI * (i % nu)) / nu;
    return [10 * Math.cos(th) * Math.cos(ph), 10 * Math.cos(th) * Math.sin(ph), 10 * Math.sin(th)];
  };
  const aus: number[] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      if (j > 0) dreieck(aus, p(j, i), p(j, i + 1), p(j + 1, i + 1), (m) => m);
      if (j < nv - 1) dreieck(aus, p(j, i), p(j + 1, i + 1), p(j + 1, i), (m) => m);
    }
  return aus;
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

test("Scheibe mit Senkbohrung als Netz: Hinweis „kegelig“, Info „Senkung 90°“, Fortschritt per Fern, Enter → Kegel + Zylinder, V = 1 044π", async () => {
  test.setTimeout(180_000);
  await c.aufruf("projekt.neu", { verwerfen: true });
  const id = await s.seite.evaluate((p) => window.__fwNetz!.anlegen("Scheibe", new Float32Array(p)), senkScheibe());
  await ruhig();
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [id]);
  await suchen("STL zu Körper");
  await expect.poll(hinweis, { timeout: 60_000 }).toMatch(/^100 % erkannt \(\d+ % eben · \d+ % zylindrisch · \d+ % kegelig · 0 % facettiert\) – Enter wandelt um$/);
  const info = s.seite.getByTestId("befehl-info");
  await expect(info).toContainText("2 eben, 2 Zylinder (1 Bohrung), 1 Kegel (1 Senkung), 0 facettiert");
  await expect(info).toContainText("Senkung 90° Ø6–12");
  await expect.poll(vorschau, { timeout: 30_000 }).toEqual({ stile: ["vorschau", "ziel", "ziel"], ersetzt: [id] });
  await ruhig();
  await s.seite.screenshot({ path: test.info().outputPath("umwandeln-senkung.png") });
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  // Über Fern: Fortschritt als $/fortschritt-Texte, dann der Körper
  const texte: string[] = [];
  const r = await c.aufruf("befehl.ausfuehren", { id: "netz.umwandeln", auswahl: { objekte: [id] }, antworten: ["fertig"] }, { onFortschritt: (_a, t) => texte.push(t) });
  expect(r.status).toBe("fertig");
  expect(texte.some((t) => /^Umwandeln „Scheibe“: .+ … \d+ %/.test(t)), texte.join(" | ")).toBe(true);
  expect(texte.some((t) => /Kern liest und prüft/.test(t)), texte.join(" | ")).toBe(true);
  await ruhig();
  const g = (await c.aufruf("objekt.info", { id, flaechen: true })).geometrie!;
  expect(g.gueltig).toBe(true);
  expect(g.flaechen!.map((f) => f.typ).sort()).toEqual(["eben", "eben", "kegel", "zylinder", "zylinder"]);
  expect(Math.abs(g.volumen - 1044 * Math.PI) / (1044 * Math.PI)).toBeLessThan(1e-5);
  await s.seite.screenshot({ path: test.info().outputPath("umwandeln-senkung-koerper.png") });
});

test("UV-Kugel mit 49 612 Dreiecken: Fortschritt in der Meldungszeile, Esc während der Analyse beendet sofort ohne Schritt", async () => {
  test.setTimeout(180_000);
  await c.aufruf("projekt.neu", { verwerfen: true });
  const id = await s.seite.evaluate((p) => window.__fwNetz!.anlegen("Kugel", new Float32Array(p)), uvKugel(158, 158));
  await ruhig();
  const vorher = (await szene()).objekte.map((o) => [o.id, o.art]);
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [id]);
  await suchen("STL zu Körper");
  const zeile = s.seite.locator(".meldung2");
  await expect(zeile).toContainText(/Umwandeln „Kugel“: .+ … \d+ % – Esc bricht ab/, { timeout: 30_000 });
  await s.seite.screenshot({ path: test.info().outputPath("umwandeln-fortschritt.png") });
  const t0 = Date.now();
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl, { timeout: 5_000 }).toBeNull();
  expect(Date.now() - t0).toBeLessThan(5_000);
  await expect.poll(async () => (await zeile.allTextContents()).join(" ")).not.toContain("Esc bricht ab"); // Meldung weg oder eine andere
  expect((await szene()).objekte.map((o) => [o.id, o.art])).toEqual(vorher);
  expect(await vorschau()).toEqual({ stile: [], ersetzt: [] });
  // Der Netz-Dienst rechnet danach wieder (frischer Worker): kleine Scheibe umwandeln
  const sid = await s.seite.evaluate((p) => window.__fwNetz!.anlegen("Scheibe", new Float32Array(p)), senkScheibe());
  await ruhig();
  const r = await c.aufruf("befehl.ausfuehren", { id: "netz.umwandeln", auswahl: { objekte: [sid] }, antworten: ["fertig"] });
  expect(r.status).toBe("fertig");
  expect((await szene()).objekte.find((o) => o.id === sid)?.art).toBe("koerper");
});

test("UV-Kugel mit 49 612 Dreiecken: Esc, während der Kern den Körper misst, beendet den Befehl sofort ohne Schritt", async () => {
  // Review-Fund: der Abbruch wartete auf „freigeben“, das in der Kern-Reihe hinter der laufenden info stand (9,5 s)
  test.skip(process.env.FORMWERK_OHNE_NATIV === "1", "mit WASM dauert das Prüfen der 31 616 Flächen Minuten");
  test.setTimeout(400_000);
  await c.aufruf("projekt.neu", { verwerfen: true });
  const id = await s.seite.evaluate((p) => window.__fwNetz!.anlegen("Kugel", new Float32Array(p)), uvKugel(158, 158));
  await ruhig();
  const vorher = (await szene()).objekte.map((o) => [o.id, o.art]);
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [id]);
  await suchen("STL zu Körper");
  await expect.poll(hinweis, { timeout: 200_000 }).toMatch(/Enter wandelt um$/);
  const zeile = s.seite.locator(".meldung2");
  await canvas().hover();
  await s.seite.keyboard.press("Enter");
  await expect(zeile).toContainText(/Umwandeln „Kugel“: Kern misst den Körper … \d+ % – Esc bricht ab/, { timeout: 200_000 });
  const t0 = Date.now();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl, { timeout: 5_000, intervals: [50] }).toBeNull();
  expect(Date.now() - t0).toBeLessThan(5_000);
  expect((await szene()).objekte.map((o) => [o.id, o.art])).toEqual(vorher);
  await expect.poll(async () => (await zeile.allTextContents()).join(" ")).not.toContain("Esc bricht ab");
  await fw(s.seite, (f) => f.untaetig(120_000)); // der Kern misst im Hintergrund zu Ende und gibt frei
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
