// Brücke Zelle → Erzeuger (docs/plugins.md#bausteine): ein Plugin in seiner Zelle wird geladen und ist danach ein
// Erzeuger wie die eingebauten – Suche, Panel, echte Vorschau, ein Verlaufsschritt, Parameter ändern, Absage am Feld.
// Entladen nimmt den Befehl wieder weg, das Gebaute bleibt. Die Brücke im Einzelnen: scripts/bruecke-test.ts.
import { expect, test } from "@playwright/test";
import type { ZellenTest } from "../src/plugins/wirt.ts";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string; art: string; name: string }[]; befehl: string | null; ansicht?: { vorschau: { anzahl: number } } };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const volumen = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.volumen(id), id);
const objekt = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.objekt(id), id) as Promise<{ erzeuger?: { art: string; version: number; parameter: Record<string, unknown> } }>;
async function wirt<T = unknown>(m: keyof ZellenTest, ...a: unknown[]): Promise<{ wert?: T; fehler?: string }> {
  await s.seite.waitForFunction(() => window.__fw?.kern !== undefined && window.__fwZelle !== undefined, null, { timeout: 60_000 });
  return s.seite.evaluate(async ({ m, a }) => {
    try {
      return { wert: (await (window.__fwZelle![m] as (...x: unknown[]) => unknown)(...a)) as never };
    } catch (e) {
      return { fehler: String((e as Error | null)?.message ?? e) };
    }
  }, { m, a });
}
async function suchen(name: string) {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(name);
  await s.seite.keyboard.press("Enter");
}
async function setzen(feld: string, wert: string) {
  const f = s.seite.getByTestId(`feldzahl-${feld}`);
  await f.fill(wert);
  await f.press("Tab");
  await ruhig();
}
async function fertig() {
  await canvas().hover();
  for (let i = 0; i < 3 && (await szene()).befehl; i++) {
    await s.seite.keyboard.press("Enter");
    await ruhig();
  }
  await expect.poll(async () => (await szene()).befehl).toBeNull();
}

const PLUGIN = `
export default function (fw) {
  fw.erzeuger({
    art: "probe-klotz", version: 2, name: "Probeklotz",
    parameter: {
      breite: fw.mm(20, { min: 1, max: 200, regler: true, name: "Breite" }),
      hoehe: fw.mm(10, { min: 1, max: 100, regler: true, name: "Höhe" }),
      loch: fw.schalter(false, { name: "Loch" }),
    },
    katalog: { suchbegriffe: ["probe"], beschreibung: "Ein Klotz aus einem Plugin" },
    mehrteilVorschau: true, // die Prüfschnittstelle zählt nur die Vorschau-Liste (wie bei der Vase)
    plan(p) {
      if (p.breite > 150) throw fw.fehler("Breiter als 150 mm geht nicht", "breite");
      return { plan: { b: p.breite, h: p.hoehe, loch: p.loch }, info: [{ name: "Grundfläche", wert: p.breite * p.breite + " mm²" }] };
    },
    async bauen(plan, kern) {
      const q = await kern.quader({ ecke: [0, 0, 0], groesse: [plan.b, plan.b, plan.h] });
      if (!plan.loch) return { teile: [{ rolle: "klotz", name: "Probeklotz", handle: q }] };
      const z = await kern.zylinder({ basis: [plan.b / 2, plan.b / 2, 0], achse: [0, 0, 1], radius: 2, hoehe: plan.h });
      return { teile: [{ rolle: "klotz", name: "Probeklotz", handle: await kern.abziehen(q, z) }] };
    },
  });
}`;

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

let id = "";

test("laden meldet den Erzeuger an: Suche, Panel aus der Beschreibung, echte Vorschau", async () => {
  // vor dem Laden kennt die Suche ihn nicht
  await suchen("Probeklotz");
  expect((await szene()).befehl).toBeNull();
  await s.seite.keyboard.press("Escape");

  expect(await wirt("laden", { id: "probe", name: "Probe", code: PLUGIN })).toEqual({ wert: ["erzeuger.probe.probeKlotz"] });
  await suchen("Probeklotz");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.probe.probeKlotz");
  const panel = s.seite.getByTestId("befehl-panel");
  await expect(panel.locator('input[type="range"]')).toHaveCount(2);
  for (const f of ["breite", "hoehe", "loch"]) await expect(s.seite.getByTestId(`feld-${f}`)).toBeAttached();
  await expect(s.seite.getByTestId("feldzahl-breite")).toHaveValue("20");
  await expect(s.seite.getByTestId("befehl-info")).toContainText("400 mm²");
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl, { timeout: 30_000 }).toBe(1);
  expect((await szene()).objekte).toHaveLength(0);
});

test("fertig: ein Körper mit den Daten des Erzeugers, ein Undo nimmt ihn weg", async () => {
  await setzen("breite", "30");
  await expect(s.seite.getByTestId("befehl-info")).toContainText("900 mm²");
  await fertig();
  const os = (await szene()).objekte;
  expect(os).toHaveLength(1);
  id = os[0].id;
  expect(os[0].name).toBe("Probeklotz 1");
  expect((await objekt(id)).erzeuger).toMatchObject({ art: "probe--probe-klotz", version: 2, parameter: { breite: 30, hoehe: 10, loch: false } });
  expect(await volumen(id)).toBeCloseTo(9000, 3);
  await canvas().hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).objekte).toHaveLength(0);
  await s.seite.keyboard.press("Control+Shift+z");
  await ruhig();
  expect((await szene()).objekte).toHaveLength(1);
});

test("Parameter ändern baut über die Zelle neu; die Absage des Plugins landet am Feld", async () => {
  await s.seite.getByTestId(`outliner-${id}`).click();
  await expect(s.seite.getByTestId("parameter-aendern")).toBeEnabled();
  await canvas().hover();
  await s.seite.keyboard.press("Shift+E");
  await expect(s.seite.getByTestId("feldzahl-breite")).toHaveValue("30");
  await setzen("breite", "40");
  await s.seite.getByTestId("feld-loch").evaluate((el) => (el as HTMLInputElement).click());
  await ruhig();
  await fertig();
  expect((await szene()).objekte.map((o) => o.id)).toEqual([id]);
  expect((await objekt(id)).erzeuger?.parameter).toEqual({ breite: 40, hoehe: 10, loch: true });
  expect(await volumen(id)).toBeCloseTo(16000 - Math.PI * 4 * 10, 1);

  // Das Plugin lehnt ab: das Feld wird rot, die Meldung des Plugins steht daran, nichts ändert sich
  await canvas().hover();
  await s.seite.keyboard.press("Shift+E");
  await setzen("breite", "180");
  await expect(s.seite.getByText("Breiter als 150 mm geht nicht").first()).toBeVisible();
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect(await volumen(id)).toBeCloseTo(16000 - Math.PI * 4 * 10, 1);
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl).toBe(0);
});

test("entladen nimmt Befehl und Zelle weg – das Gebaute bleibt", async () => {
  expect(await wirt("entladen", "probe")).toEqual({});
  expect((await wirt("zustand", "probe")).wert).toBeNull();
  expect(await s.seite.evaluate(() => document.querySelectorAll('iframe[name="zelle-probe"]').length)).toBe(0);
  await suchen("Probeklotz");
  expect((await szene()).befehl).toBeNull();
  await s.seite.keyboard.press("Escape");
  expect((await szene()).objekte.map((o) => o.id)).toEqual([id]);
  expect(await volumen(id)).toBeCloseTo(16000 - Math.PI * 4 * 10, 1);

  // Noch einmal laden: derselbe Befehl, dieselbe Art – nichts ist doppelt angemeldet
  expect(await wirt("laden", { id: "probe", name: "Probe", code: PLUGIN })).toEqual({ wert: ["erzeuger.probe.probeKlotz"] });
  expect(await wirt("laden", { id: "probe", name: "Probe", code: PLUGIN })).toEqual({ wert: ["erzeuger.probe.probeKlotz"] });
  expect(await s.seite.evaluate(() => document.querySelectorAll('iframe[name="zelle-probe"]').length)).toBe(1);
  // Ein fremdes Plugin mit derselben Art bekommt seinen Namensraum (docs/plugins.md#namensraum) – beide laufen nebeneinander
  expect(await wirt("laden", { id: "probe-zwei", name: "Zwei", code: PLUGIN })).toEqual({ wert: ["erzeuger.probeZwei.probeKlotz"] });
  await wirt("entladen", "probe-zwei");
  // Auch mitgelieferte bekommen ihren Namensraum (nur ausgezogene Arten wie „vase“ bleiben, ALT_ARTEN –
  // docs/plugins.md#alte-arten): zwei mit derselben Art laufen nebeneinander
  expect(await wirt("laden", { id: "probe-drei", name: "Drei", code: PLUGIN, mitgeliefert: true })).toEqual({ wert: ["erzeuger.probeDrei.probeKlotz"] });
  expect(await wirt("laden", { id: "probe-zwei", name: "Zwei", code: PLUGIN, mitgeliefert: true })).toEqual({ wert: ["erzeuger.probeZwei.probeKlotz"] });
  await wirt("entladen", "probe-zwei");
  await wirt("entladen", "probe-drei");
  // Ein Plugin, dessen Beschreibung die Brücke abweist, startet nicht
  const liste = PLUGIN.replace("loch: fw.schalter(false, { name: \"Loch\" }),", "loch: fw.liste([]),");
  expect((await wirt("laden", { id: "probe-liste", name: "Liste", code: liste.replace("probe-klotz", "probe-liste") })).fehler).toMatch(/Listen-Parameter gibt es für Plugins noch nicht/);
  expect((await wirt("zustand", "probe-liste")).wert).toBeNull();
  await wirt("entladen", "probe");

  // Verlauf zurück bis leer – auch ohne das Plugin
  await canvas().hover();
  for (let i = 0; i < 4; i++) {
    await s.seite.keyboard.press("Control+z");
    await ruhig();
  }
  expect((await szene()).objekte).toHaveLength(0);
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
