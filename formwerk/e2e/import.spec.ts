// STEP-Import (Plan „Ideen 1–10“ G19a, Paket W0-6) in der echten App gegen fwkern: Strg+I mit vorgegebener Datei –
// der Testmodus zeigt keinen Dialog (wie Strg+S dort ohne Dialog speichert), window.__fwImportVorgeben ersetzt ihn.
// Volumen analytisch, Ablage auf dem Bett bzw. rechts der Szene, ein Verlaufsschritt (Strg+Z), kaputte Datei →
// Fehlermeldung, Louis' Pi-5-Gehäuse (56 Solids). Privater Build:
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/import.spec.ts
import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { appStarten, fw, type Sitzung } from "./app.ts";

// Die Tests bauen aufeinander auf (Szene, Verlauf): bricht einer, sind die folgenden ohne Aussage
test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Objekt = { id: string; art: string; name: string; handle: number | null; platzierung: number[] };
type Szene = { objekte: Objekt[]; auswahl: { objekte: string[] }; befehl: string | null; darstellung: string[] };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const anzahl = async () => (await szene()).objekte.length;

// Volumen und Welt-Hülle je Objekt aus dem Kern der App (Platzierung beim Import: reine Verschiebung)
async function vermessen(ids: string[]) {
  return s.seite.evaluate(async (ids) => {
    const sz = window.__fw!.szene() as { objekte: { id: string; handle: number; platzierung: number[] }[] };
    const aus = [];
    for (const id of ids) {
      const o = sz.objekte.find((x) => x.id === id)!;
      const i = await window.__fw!.kern!.anfrage("info", { handle: o.handle });
      const t = [o.platzierung[12], o.platzierung[13], o.platzierung[14]];
      aus.push({ id, volumen: i.volumen, min: i.min.map((v, a) => v + t[a]), max: i.max.map((v, a) => v + t[a]) });
    }
    return aus;
  }, ids);
}
const huelle = (b: { min: number[]; max: number[] }[]) => ({ min: [0, 1, 2].map((a) => Math.min(...b.map((x) => x.min[a]))), max: [0, 1, 2].map((a) => Math.max(...b.map((x) => x.max[a]))) });

// STEP im Kern der App erzeugen und als nächste Import-Datei vorgeben: Quader 20×30×10, Zylinder r 5 h 10, Kugel r 6
async function probeVorgeben(name: string, nurWuerfel = false) {
  await s.seite.evaluate(
    async ({ name, nurWuerfel }) => {
      const k = window.__fw!.kern!;
      const t = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
      const teile = nurWuerfel
        ? [{ def: { art: "quader" as const, ecke: [0, 0, 0] as [number, number, number], groesse: [12, 12, 12] as [number, number, number] }, m: t(0, 0, 0) }]
        : [
            { def: { art: "quader" as const, ecke: [0, 0, 0] as [number, number, number], groesse: [20, 30, 10] as [number, number, number] }, m: t(100, 0, 2) },
            { def: { art: "zylinder" as const, basis: [0, 0, 0] as [number, number, number], achse: [0, 0, 1] as [number, number, number], radius: 5, hoehe: 10 }, m: t(150, 40, 3) },
            { def: { art: "kugel" as const, mitte: [0, 0, 0] as [number, number, number], radius: 6 }, m: t(80, -20, 20) },
          ];
      const handles: number[] = [];
      for (const x of teile) handles.push((await k.anfrage("primitiv", { def: x.def })).koerper);
      const { daten } = await k.anfrage("exportieren", { format: "step", handles, matrizen: teile.map((x) => x.m) });
      window.__fwImportVorgeben!(name, daten);
    },
    { name, nurWuerfel },
  );
}
// Jede gezeigte Meldung mitschreiben (sie verschwindet nach 4–7 s, die Prüfung danach dauert länger)
async function meldungenMitschreiben() {
  await s.seite.evaluate(() => {
    const w = window as unknown as { __meldungen: string[]; __meldungenBeob?: MutationObserver };
    w.__meldungen = [];
    w.__meldungenBeob?.disconnect();
    w.__meldungenBeob = new MutationObserver(() => {
      const t = document.querySelector(".meldung2")?.textContent;
      if (t && w.__meldungen.at(-1) !== t) w.__meldungen.push(t);
    });
    w.__meldungenBeob.observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}
const meldungen = () => s.seite.evaluate(() => (window as unknown as { __meldungen: string[] }).__meldungen);

async function strgI() {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+i");
}

test.beforeAll(async () => {
  s = await appStarten();
  await s.seite.goto("app://bundle/formwerk2.html");
  await s.seite.waitForFunction(() => window.__fw !== undefined && window.__fwImportVorgeben !== undefined, null, { timeout: 30_000 });
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Strg+I importiert ein selbst erzeugtes STEP: 3 Körper, Volumen analytisch, mittig aufs Bett, ausgewählt, gezeichnet", async () => {
  await probeVorgeben("probe.step");
  await strgI();
  await expect.poll(anzahl, { timeout: 20_000 }).toBe(3);
  await ruhig();
  const sz = await szene();
  expect(sz.objekte.map((o) => o.name)).toEqual(["probe 1", "probe 2", "probe 3"]);
  expect(sz.objekte.every((o) => o.art === "koerper")).toBe(true);
  expect(sz.auswahl.objekte).toEqual(sz.objekte.map((o) => o.id));
  const m = await vermessen(sz.objekte.map((o) => o.id));
  const v = m.map((x) => x.volumen).sort((a, b) => a - b);
  // Zylinder 250π < Kugel 288π < Quader 6000
  expect(v[0]).toBeCloseTo(Math.PI * 25 * 10, 4);
  expect(v[1]).toBeCloseTo((4 / 3) * Math.PI * 216, 4);
  expect(v[2]).toBeCloseTo(6000, 4);
  // Gruppe im STEP x 74…155, y −26…45, z 2…26 → mittig auf die Bettmitte (Ursprung), Unterseite auf Z = 0
  const h = huelle(m);
  expect(h.min[2]).toBeCloseTo(0, 5);
  expect((h.min[0] + h.max[0]) / 2).toBeCloseTo(0, 5);
  expect((h.min[1] + h.max[1]) / 2).toBeCloseTo(0, 5);
  expect(h.max[0] - h.min[0]).toBeCloseTo(81, 4);
  await expect(s.seite.locator(".meldung2")).toContainText("importiert – 3 Körper");
  await expect.poll(async () => (await szene()).darstellung.filter((id) => sz.objekte.some((o) => o.id === id)).length).toBe(3);
  await s.seite.screenshot({ path: ".e2e-ergebnisse/import-probe.png" });
});

// Ablage rechts (G8 ablageRechts, F1 §4.11): Lücke 15 mm hinter x_max der Szene, vorn bündig (y_min), z_min 0
test("Zweiter Import landet rechts der Szene (Lücke 15 mm), vorn bündig, auf dem Bett", async () => {
  const vorher = await szene();
  const szeneBox = huelle(await vermessen(vorher.objekte.map((o) => o.id)));
  await probeVorgeben("würfel.step", true);
  await strgI();
  await expect.poll(anzahl).toBe(vorher.objekte.length + 1);
  await ruhig();
  const neu = (await szene()).objekte.at(-1)!;
  expect(neu.name).toBe("würfel");
  const [b] = await vermessen([neu.id]);
  expect(b.volumen).toBeCloseTo(1728, 4);
  expect(b.min[0]).toBeCloseTo(szeneBox.max[0] + 15, 4);
  expect(b.min[1]).toBeCloseTo(szeneBox.min[1], 4);
  expect(b.min[2]).toBeCloseTo(0, 5);
});

test("Strg+Z nimmt den Import als einen Schritt zurück, Strg+Umschalt+Z bringt ihn wieder", async () => {
  const n = await anzahl();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+z");
  await expect.poll(anzahl).toBe(n - 1);
  await s.seite.keyboard.press("Control+z");
  await expect.poll(anzahl).toBe(0);
  await s.seite.keyboard.press("Control+Shift+z");
  await expect.poll(anzahl).toBe(3);
  await s.seite.keyboard.press("Control+Shift+z");
  await expect.poll(anzahl).toBe(n);
});

test("Kaputte Datei: Fehlermeldung, nichts geändert, kein Befehl hängt", async () => {
  const n = await anzahl();
  await s.seite.evaluate(() => window.__fwImportVorgeben!("notiz.step", btoa("hallo, ich bin kein STEP")));
  await strgI();
  await expect(s.seite.locator(".meldung2.fehler")).toContainText("keine STEP-Datei");
  await s.seite.evaluate(() => window.__fwImportVorgeben!("hohl.step", btoa("ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n")));
  await strgI();
  await expect(s.seite.locator(".meldung2.fehler")).toContainText("ließ sich nicht lesen");
  await ruhig();
  expect(await anzahl()).toBe(n);
  expect((await szene()).befehl).toBeNull();
});

// Große STEP-Baugruppe (Pi-5-Gehäuse rpi5-x100-case-v14.step, Fusion-Export, 4,8 MB – nicht im Repo, fremdes Modell):
// nur mit FORMWERK_GROSSE_STEP=<pfad> geprüft, sonst übersprungen. Die Sollwerte gelten für genau diese Datei.
const GROSSE_STEP = process.env.FORMWERK_GROSSE_STEP ?? "";
test("Große STEP-Baugruppe (Pi-5-Gehäuse, Fusion, 4,8 MB): 56 Körper, Volumen ≈ PrusaSlicer, alle gezeichnet", async () => {
  test.skip(!GROSSE_STEP || !existsSync(GROSSE_STEP), "FORMWERK_GROSSE_STEP nicht gesetzt");
  test.setTimeout(180_000);
  const n = await anzahl();
  const b64 = readFileSync(GROSSE_STEP).toString("base64");
  await s.seite.evaluate((b64) => window.__fwImportVorgeben!("rpi5-x100-case-v14.step", b64), b64);
  await meldungenMitschreiben();
  const t0 = Date.now();
  await strgI();
  // 56 = Solids aus dem Baugruppen-Graph des STEP-Texts (scripts/import-test.ts) = PrusaSlicer number_of_parts
  await expect.poll(anzahl, { timeout: 120_000 }).toBe(n + 56);
  console.log(`Pi-5-Gehäuse importiert in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await ruhig();
  const neu = (await szene()).objekte.slice(n);
  expect(neu[0].name).toBe("PCB_for REF 060923 1"); // 1.1: Namen aus den Produkten der Baugruppe
  const m = await vermessen(neu.map((o) => o.id));
  const summe = m.reduce((a, x) => a + x.volumen, 0);
  expect(Math.abs(summe - 65013.746094) / 65013.746094).toBeLessThan(1e-3); // PrusaSlicer --info (Netz)
  expect(huelle(m).min[2]).toBeCloseTo(0, 4);
  // Gezeichnet werden alle 56. Früher lehnte fwkern die zwei USB-Buchsen (2228,41 mm³, 608 Flächen) ab, weil zwei winzige
  // Zylinderflächen kein Dreiecksnetz bekommen (Gutachten W0-6); seit W0 überspringt fwkern solche Flächen wie WASM.
  const unvernetzbar = await s.seite.evaluate(async (hs) => {
    const k = window.__fw!.kern!;
    const aus: { handle: number; text: string }[] = [];
    for (const h of hs) {
      const t = await k.anfrage("tessellieren", { handle: h, qualitaet: "anzeige" }).then(() => null, (e: Error) => e.message);
      if (t !== null) aus.push({ handle: h, text: t });
    }
    return aus;
  }, neu.map((o) => o.handle!));
  expect(unvernetzbar).toEqual([]);
  await expect.poll(async () => (await szene()).darstellung.filter((id) => neu.some((o) => o.id === id)).length, { timeout: 60_000 }).toBe(56);
  expect((await meldungen()).filter((t) => /nicht darstellbar/.test(t))).toEqual([]);
  await s.seite.screenshot({ path: ".e2e-ergebnisse/import-pi5.png" });
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
