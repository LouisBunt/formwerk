// STL-Zerleger (0.95) in der echten App: eine Kugel Ø300 als Dreieckssuppe (wie ein großes STL, ≈ 50 000 Dreiecke) per
// window.__fwNetz anlegen, wählen, Leertaste „zerleger“ → Hinweis „Raster 2 × 2 × 2 · n Dübel“ (Startwerte: Bett
// 250 × 210 × 210, Rand 5), Info mit Schnitten und Loch-Ø, k → keine Kanäle ohne Neustart, Enter = ein Schritt mit
// 8 Netzkörpern in der Gruppe „Kugel zerlegt“, Strg+Z zurück, Esc ohne Schritt; die Hilfe-Beispiele über den echten
// Fernsocket.
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/zerleger.spec.ts
import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FernClient } from "../src/fern/client.ts";
import { ZERLEGER_SKRIPT } from "../src/zerleger/skript.ts";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung, c: FernClient, ordner: string;
type Obj = { id: string; name: string; art: string; platzierung: number[] };
type Szene = { objekte: Obj[]; befehl: string | null; hinweis: string | null; auswahl: { objekte: string[] }; ansicht?: { netzkoerper?: { id: string; dreiecke: number }[] } };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const hinweis = async () => (await szene()).hinweis ?? "";
async function suchen(text: string) {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(text);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("druck.zerleger");
}

// UV-Kugel als Dreieckssuppe (drei Punkte je Dreieck, Windung nach außen)
function kugelSuppe(m: [number, number, number], R: number, nu: number, nv: number): number[] {
  // Pole und Naht exakt gleich (sonst bleibt das Netz offen – die Netzkörper verschweißen nur exakt)
  const p = (j: number, i: number): number[] => {
    if (j === 0 || j === nv) return [m[0], m[1], m[2] + (j === 0 ? -R : R)];
    const th = -Math.PI / 2 + (Math.PI * j) / nv, ph = (2 * Math.PI * (i % nu)) / nu;
    return [m[0] + R * Math.cos(th) * Math.cos(ph), m[1] + R * Math.cos(th) * Math.sin(ph), m[2] + R * Math.sin(th)];
  };
  const aus: number[] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = p(j, i), b = p(j, i + 1), c = p(j + 1, i + 1), d = p(j + 1, i);
      if (j > 0) aus.push(...a, ...b, ...c);
      if (j < nv - 1) aus.push(...a, ...c, ...d);
    }
  return aus;
}

test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "fw-zerleger-e2e-"));
  const socket = join(ordner, "fern.sock"), alt = process.env.FORMWERK_FERN_SOCKET;
  process.env.FORMWERK_FERN_SOCKET = socket;
  try {
    s = await appStarten();
  } finally {
    if (alt === undefined) delete process.env.FORMWERK_FERN_SOCKET;
    else process.env.FORMWERK_FERN_SOCKET = alt;
  }
  await ruhig();
  c = await FernClient.verbinden({ socket, client: "zerleger-e2e", cwd: ordner });
});
test.afterAll(async () => {
  c?.schliessen();
  await s?.beenden();
  if (ordner) rmSync(ordner, { recursive: true, force: true });
});

test("Kugel Ø300 (≈ 50 000 Dreiecke): Suche „zerleger“, Hinweis/Info, k ohne Neustart, Enter = 8 Netzkörper in einem Schritt, Strg+Z, Esc", async () => {
  test.setTimeout(240_000);
  const suppe = kugelSuppe([0, 0, 150], 150, 224, 112);
  expect(suppe.length / 9).toBeGreaterThan(49_000);
  const id = await s.seite.evaluate((p) => window.__fwNetz!.anlegen("Kugel", new Float32Array(p)), suppe);
  await ruhig();
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [id]);
  await suchen("zerleger");
  // 300³ ins nutzbare Bett 240 × 200 × 210 (1 mm Spielraum): 2 × 2 × 2 Zellen à 150³
  await expect.poll(hinweis, { timeout: 60_000 }).toMatch(/^Raster 2 × 2 × 2 · \d+ Dübel – Enter zerlegt$/);
  const duebel = Number(/· (\d+) Dübel/.exec(await hinweis())![1]);
  expect(duebel).toBeGreaterThanOrEqual(12);
  const info = s.seite.getByTestId("befehl-info");
  await expect(info).toContainText("8,6 stehend (rund) / 8,5 liegend (Tropfen)");
  await expect(info).toContainText("240 × 200 × 210 mm (Rand 5 je Seite)");
  await ruhig();
  await s.seite.screenshot({ path: test.info().outputPath("zerleger-vorschau.png") });
  // k → keine Kanäle, k → wieder Dübel: die Vorschau folgt ohne Neustart
  await canvas().hover();
  await s.seite.keyboard.press("k");
  await expect.poll(hinweis, { timeout: 30_000 }).toBe("Raster 2 × 2 × 2 · 0 Dübel – Enter zerlegt");
  await s.seite.keyboard.press("k");
  await expect.poll(hinweis, { timeout: 30_000 }).toBe(`Raster 2 × 2 × 2 · ${duebel} Dübel – Enter zerlegt`);
  await canvas().hover();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl, { timeout: 120_000 }).toBeNull();
  await ruhig();
  const nach = await szene();
  expect(nach.objekte.map((o) => o.name).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Kugel ${n}`));
  expect(nach.objekte.every((o) => o.art === "netz")).toBe(true);
  expect(nach.auswahl.objekte).toHaveLength(8);
  await expect.poll(async () => ((await szene()).ansicht?.netzkoerper ?? []).length, { timeout: 30_000 }).toBe(8);
  await s.seite.screenshot({ path: test.info().outputPath("zerleger-teile.png") });
  // Strg+Z: die Kugel ist wieder da, ganz
  await canvas().hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  const zurueck = await szene();
  expect(zurueck.objekte.map((o) => [o.id, o.name])).toEqual([[id, "Kugel"]]);
  // Esc bricht ohne Schritt ab
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [id]);
  await suchen("stl zerlegen");
  await expect.poll(hinweis, { timeout: 60_000 }).toContain("Raster 2 × 2 × 2");
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  expect((await szene()).objekte.map((o) => o.id)).toEqual([id]);
});

// Synthetischer Zweihänder (1.1) als Dreieckssuppe: Rauten-Querschnitt 60 × 12, ab x = 1250 zur Spitze auf 1/10
function schwertSuppe(): number[] {
  const raute: [number, number][] = [[-30, -1], [0, -6], [30, -1], [30, 1], [0, 6], [-30, 1]];
  const st: [number, number][] = [[0, 1], [1250, 1], [1400, 0.1]];
  const p = (r: number, k: number) => [st[r][0], raute[k % 6][0] * st[r][1], raute[k % 6][1] * st[r][1]];
  const aus: number[] = [];
  for (let r = 0; r + 1 < st.length; r++) for (let k = 0; k < 6; k++) aus.push(...p(r, k), ...p(r, k + 1), ...p(r + 1, k + 1), ...p(r, k), ...p(r + 1, k + 1), ...p(r + 1, k));
  for (let k = 1; k < 5; k++) aus.push(...p(0, 0), ...p(0, k + 1), ...p(0, k), ...p(2, 0), ...p(2, k), ...p(2, k + 1));
  return aus;
}

test("Zweihänder 1400 × 60 × 12 (1.1): Ø-Stufen in der Info, m = Mittelebene auto (versetzt, 13 Zellen), a = Stab, v = durchgehend, Enter = 13 flache Teile, Strg+Z", async () => {
  test.setTimeout(240_000);
  await c.aufruf("projekt.neu", { verwerfen: true });
  await ruhig();
  const id = await s.seite.evaluate((p) => window.__fwNetz!.anlegen("Schwert", new Float32Array(p)), schwertSuppe());
  await ruhig();
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [id]);
  await suchen("zerleger");
  // Ohne Mittelebene: 1400 / 239 → 6 Zellen; jede Querfläche (Raute, Innenkreis 5,9) bekommt einen CFK Ø3 statt Buche Ø8
  await expect.poll(hinweis, { timeout: 60_000 }).toBe("Raster 6 × 1 × 1 · 5 Dübel – Enter zerlegt");
  const info = s.seite.getByTestId("befehl-info");
  await expect(info).toContainText("5 × Ø3");
  await expect(info).toContainText("5 Flächen quer zu X bekamen CFK-Stab Ø3 statt Buche Ø8");
  // Fugen stehen schon da, aber gesperrt (Prüffund: sonst passte „fugen=…“ vor „mittelebene=…“ nicht)
  await expect(s.seite.getByTestId("wahl-fugen-versetzt")).toHaveAttribute("aria-disabled", "true");
  // m: Mittelebene aus → auto (quer zu Z, dünnste Ausdehnung 12), Fugen versetzt: 6 + 7 Zellen, alles zu dünn für Dübel
  await canvas().hover();
  await s.seite.keyboard.press("m");
  await expect.poll(hinweis, { timeout: 60_000 }).toBe("Raster 6 × 1 × 2 versetzt (13 Zellen) · 0 Dübel – Enter zerlegt");
  await expect(s.seite.getByTestId("wahl-fugen-versetzt")).not.toHaveAttribute("aria-disabled", "true");
  await expect(info).toContainText("quer zu Z bei 0 (dünnste Ausdehnung 12 mm)");
  // a: Stab aus → auto: CFK Ø4 in der Mittelebene
  await s.seite.keyboard.press("a");
  await expect.poll(hinweis, { timeout: 120_000 }).toBe("Raster 6 × 1 × 2 versetzt (13 Zellen) · 0 Dübel · Stab CFK-Stab Ø4 – Enter zerlegt");
  await expect(info).toContainText("in der Mittelebene");
  await ruhig();
  await s.seite.screenshot({ path: test.info().outputPath("zerleger-schwert-vorschau.png") });
  // v: durchgehend (12 Zellen), v: wieder versetzt
  await s.seite.keyboard.press("v");
  await expect.poll(hinweis, { timeout: 60_000 }).toBe("Raster 6 × 1 × 2 · 0 Dübel · Stab CFK-Stab Ø4 – Enter zerlegt");
  await s.seite.keyboard.press("v");
  await expect.poll(hinweis, { timeout: 60_000 }).toContain("versetzt (13 Zellen)");
  await canvas().hover();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl, { timeout: 120_000 }).toBeNull();
  await ruhig();
  const nach = await szene();
  expect(nach.objekte.map((o) => o.name).sort((a, b) => a.localeCompare(b, "de", { numeric: true }))).toEqual(Array.from({ length: 13 }, (_, i) => `Schwert ${i + 1}`));
  // In Drucklage: alle flach auf dem Bett (Höhe ≤ 6, z-min 0) – Hülle des Netzes (zusammengebaut) mit der Platzierung
  // in Weltlage (achsgleiche Drehung: die Ecken genügen)
  let summe = 0;
  for (const o of nach.objekte) {
    const p = (await s.seite.evaluate((id) => window.__fwNetz!.pruefung(id), o.id)) as { min: number[]; max: number[]; volumen: number; geschlossen: boolean };
    expect(p.geschlossen).toBe(true);
    const m = o.platzierung;
    const z = [0, 1, 2, 3, 4, 5, 6, 7].map((b) => {
      const q = [b & 1 ? p.max[0] : p.min[0], b & 2 ? p.max[1] : p.min[1], b & 4 ? p.max[2] : p.min[2]];
      return m[2] * q[0] + m[6] * q[1] + m[10] * q[2] + m[14];
    });
    expect(Math.max(...z) - Math.min(...z)).toBeLessThanOrEqual(6 + 1e-3);
    expect(Math.abs(Math.min(...z))).toBeLessThan(1e-3);
    summe += Math.abs(p.volumen);
  }
  // V(Schwert) = 420·1250 + 420·150·(1 + 0,1 + 0,01)/3 minus Stabkanal (Achteck, Apothem 2,3, mit Längsfase 0,8 am
  // Rinnenmund: + 2 · 0,8² je mm – höchstens 1400 lang)
  const vSchwert = 420 * 1250 + (420 * 150 * 1.11) / 3;
  expect(summe).toBeLessThan(vSchwert);
  expect(summe).toBeGreaterThan(vSchwert - (8 * Math.tan(Math.PI / 8) * 2.3 * 2.3 + 2 * 0.8 * 0.8) * 1400);
  await s.seite.screenshot({ path: test.info().outputPath("zerleger-schwert-teile.png") });
  // die Meldung mit den Warnungen liegt mitten über der Ansicht – an den Rand zeigen
  await canvas().hover({ position: { x: 30, y: 30 } });
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).objekte.map((o) => o.id)).toEqual([id]);
});

test("Gesperrtes Netz (vorgewählt): Hinweis statt Zerlegen, „fertig“ wird abgelehnt, nichts geändert (Review P2)", async () => {
  await c.aufruf("projekt.neu", { verwerfen: true });
  const q = (await c.aufruf("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "400 100", "100"] })).neu[0];
  await c.aufruf("objekt.aendern", { ids: [q], gesperrt: true });
  const fehler = await c.aufruf("befehl.ausfuehren", { id: "druck.zerleger", antworten: ["fertig"], auswahl: { objekte: [q] } }).then(
    () => null,
    (e: Error & { kuerzel?: string }) => e,
  );
  expect(fehler).not.toBeNull();
  await ruhig();
  const z = await szene();
  expect(z.objekte.map((o) => o.id)).toEqual([q]);
  expect(z.befehl).toBeNull();
});

for (const [nr, e] of ZERLEGER_SKRIPT.beispiele.entries())
  test(`Hilfe-Beispiel ${nr + 1} über den echten Fernsocket: ${e.ergebnis}`, async () => {
    await c.aufruf("projekt.neu", { verwerfen: true });
    let gewaehlt: string[] = [];
    for (const a of e.aufbau ?? []) {
      const r = await c.aufruf("befehl.ausfuehren", { id: a.id, antworten: a.antworten, ...(a.auswahl && { auswahl: a.auswahl }) });
      gewaehlt = [...gewaehlt.filter((x) => !r.entfernt.includes(x)), ...[...r.neu, ...r.geaendert].filter((x: string) => !gewaehlt.includes(x))];
    }
    const r = await c.aufruf("befehl.ausfuehren", { id: "druck.zerleger", antworten: e.antworten, auswahl: { objekte: gewaehlt } });
    expect(r.status).toBe("fertig");
    expect(r.neu).toHaveLength(e.erwartet!.neu!);
    expect(r.entfernt).toHaveLength(e.erwartet!.entfernt!);
    // Rückgängig über Fern: das Original ist wieder da
    await c.aufruf("verlauf.rueckgaengig", {});
    const z = await szene();
    expect(z.objekte.map((o) => o.id).sort()).toEqual([...gewaehlt].sort());
  });
