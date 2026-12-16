// Die mitgelieferten Zell-Plugins Stapelboxen, Lochwand und Deko (docs/plugins.md#mitgelieferte-plugins) in der
// echten App – jede Zelle startet (eine kollidierende Art hätte das ganze Plugin aufgehalten), jeder Erzeuger lässt
// sich über die Suche öffnen, baut mit seinen Vorgaben einen gültigen Körper und steht unter seiner Art mit dem
// Namensraum des Plugins in der Szene.
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { id: string; art: string; name: string }[]; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const volumen = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.volumen(id), id);
const objekt = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.objekt(id), id) as Promise<{ erzeuger?: { art: string; plugin?: { id: string } } }>;

// Suchtext → Befehl, Art (mit Namensraum) und Mindestzahl der neuen Objekte
const ERZEUGER: readonly { plugin: string; suche: string; befehl: string; art: string; neu: number }[] = [
  { plugin: "cosplay", suche: "Cosplay-Gliederpuppe", befehl: "erzeuger.cosplay.figur", art: "cosplay--figur", neu: 29 },
  { plugin: "cosplay", suche: "Cosplay-Rüstungsschale", befehl: "erzeuger.cosplay.schale", art: "cosplay--schale", neu: 1 },
  { plugin: "kabelclip", suche: "Kabelclip", befehl: "erzeuger.kabelclip.kabelclip", art: "kabelclip--kabelclip", neu: 1 },
  { plugin: "stapelboxen", suche: "Stapelbox", befehl: "erzeuger.stapelboxen.stapelbox", art: "stapelboxen--stapelbox", neu: 1 },
  { plugin: "stapelboxen", suche: "Fach-Teiler", befehl: "erzeuger.stapelboxen.einsatz", art: "stapelboxen--einsatz", neu: 1 },
  { plugin: "lochwand", suche: "Lochwand-Platte", befehl: "erzeuger.lochwand.platte", art: "lochwand--platte", neu: 1 },
  { plugin: "lochwand", suche: "Lochwand-Haken", befehl: "erzeuger.lochwand.haken", art: "lochwand--haken", neu: 1 },
  { plugin: "lochwand", suche: "Lochwand-Becher", befehl: "erzeuger.lochwand.becher", art: "lochwand--becher", neu: 1 },
  { plugin: "lochwand", suche: "Lochwand-Ablage", befehl: "erzeuger.lochwand.ablage", art: "lochwand--ablage", neu: 1 },
  { plugin: "deko", suche: "Schneeflocke", befehl: "erzeuger.deko.schneeflocke", art: "deko--schneeflocke", neu: 1 },
  { plugin: "deko", suche: "Stern", befehl: "erzeuger.deko.stern", art: "deko--stern", neu: 1 },
  { plugin: "deko", suche: "Christbaumschmuck", befehl: "erzeuger.deko.christbaumschmuck", art: "deko--christbaumschmuck", neu: 1 },
  { plugin: "deko", suche: "Lampenschirm", befehl: "erzeuger.deko.lampenschirm", art: "deko--lampenschirm", neu: 1 },
  { plugin: "deko", suche: "Windlicht", befehl: "erzeuger.deko.windlicht", art: "deko--windlicht", neu: 1 },
  { plugin: "deko", suche: "Übertopf", befehl: "erzeuger.deko.uebertopf", art: "deko--uebertopf", neu: 1 },
];

test.beforeAll(async () => {
  s = await appStarten();
  const ids = [...new Set(ERZEUGER.map((e) => e.plugin))];
  await expect.poll(() => s.seite.evaluate((ids) => ids.every((id) => !!window.__fwZelle!.zustand(id)?.verbunden), ids), { timeout: 60_000 }).toBe(true);
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

for (const e of ERZEUGER) {
  test(`${e.suche}: über die Suche geöffnet, mit Vorgaben gebaut – Art ${e.art}`, async () => {
    const vorher = (await szene()).objekte.length;
    await canvas().hover();
    await s.seite.keyboard.press("Space");
    await s.seite.keyboard.type(e.suche);
    await s.seite.keyboard.press("Enter");
    await expect.poll(async () => (await szene()).befehl, { timeout: 30_000 }).toBe(e.befehl);
    await ruhig();
    await canvas().hover();
    for (let i = 0; i < 3 && (await szene()).befehl; i++) {
      await s.seite.keyboard.press("Enter");
      await ruhig();
    }
    await expect.poll(async () => (await szene()).befehl, { timeout: 60_000 }).toBeNull();
    const neu = (await szene()).objekte.slice(vorher);
    expect(neu.length).toBeGreaterThanOrEqual(e.neu);
    for (const o of neu) {
      const x = await objekt(o.id);
      expect(x.erzeuger?.art).toBe(e.art);
      expect(x.erzeuger?.plugin?.id).toBe(e.plugin);
      expect(await volumen(o.id)).toBeGreaterThan(0);
    }
    await canvas().hover();
    await s.seite.keyboard.press("Control+z");
    await ruhig();
    expect((await szene()).objekte).toHaveLength(vorher);
  });
}

test("keine Fehler in der Sitzung", async () => {
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
