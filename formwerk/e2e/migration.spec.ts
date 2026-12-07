// Migration aus 0.8 in der echten App: zoo.3mf (mit 0.8 erzeugt) öffnen → Meldung „Aus 0.8
// übernommen: …“ → Gehäuse mit Umschalt+E auf Breite 120 → das Spiel bleibt 0,25 je Seite (Profil-Schnappschuss von
// damals statt „0 = aus dem Profil“), Boden und Deckel rechnen in einem Schritt mit. Sollwerte von Hand aus dem
// Schnappschuss der Datei (passung.spielGehaeuse 0,25) und den Eingaben (80 × 50 × 30 innen).
// Zweimal, mit beiden Rechenkernen: mit dem nativen Kern (Standard) und mit dem eingebauten (FORMWERK_OHNE_NATIV=1 beim
// Start der App, so rechnet Formwerk ohne Addon, z. B. unter Windows). zoo.3mf trägt BREP binär; beide Kerne lesen es.
// Der Lauf mit dem nativen Kern entfällt, wo es keinen gibt (CI: FORMWERK_OHNE_NATIV=1); der mit dem eingebauten läuft immer.
// Mit eigenem Build:
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/migration.spec.ts
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Objekt = { id: string; art: string; name: string; handle: number | null; platzierung: number[] };
type Szene = { objekte: Objekt[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null; felder: { name: string; wert: number | string | null }[] };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const volumen = (h: number) => s.seite.evaluate(async (h) => (await window.__fw!.kern!.anfrage("info", { handle: h })).volumen, h);
const enter = async () => {
  await s.seite.keyboard.press("Enter");
  await ruhig();
};

for (const rechner of ["nativ", "eingebaut"] as const) {
  test.describe(`Rechenkern ${rechner}`, () => {
    test.describe.configure({ mode: "serial" });
    test.skip(rechner === "nativ" && process.env.FORMWERK_OHNE_NATIV === "1", "nativer Kern nicht gebaut (FORMWERK_OHNE_NATIV=1)");
    test.beforeAll(async () => {
      s = await appStarten(rechner === "eingebaut" ? { env: { FORMWERK_OHNE_NATIV: "1" } } : {});
      await s.seite.waitForFunction(() => window.__fwProjektOeffnen !== undefined && !!window.__fw?.kern, null, { timeout: 60_000 });
      await ruhig();
      // der Lauf rechnet wirklich mit dem Kern, der in seinem Namen steht
      expect(await s.seite.evaluate(async () => (await window.__fw!.kern!.anfrage("status", {})).kern)).toBe(rechner === "eingebaut" ? "wasm" : "nativ");
    });
    test.afterAll(async () => {
      await s?.beenden();
    });

    test("zoo.3mf öffnen: Meldung zählt Erzeuger, Brim-Ohren und Probestücke; keine Ohren mehr in der Szene", async () => {
      const daten = readFileSync(new URL("../scripts/daten/0.8/zoo.3mf", import.meta.url)).toString("base64");
      const anzahl = await s.seite.evaluate(({ d }) => window.__fwProjektOeffnen!("zoo.3mf", d), { d: daten });
      expect(anzahl).toBeGreaterThan(0);
      // Die Meldung verschwindet nach 4 s von selbst (MELDUNG_DAUER): sie gleich lesen, nicht erst nach dem Warten auf
      // die Ruhe – das dauert auf einem langsamen Runner länger
      await expect(s.seite.locator(".meldung2")).toContainText("Aus 0.8 übernommen: 14 Erzeuger umgestellt · 1 Brim-Ohren entfernt · 21 Probestücke flach");
      await ruhig();
      const namen = (await szene()).objekte.map((o) => o.name);
      expect(namen.some((n) => /ohr/i.test(n))).toBe(false);
      expect(namen).toContain("Boden 1");
      expect(namen).toContain("Deckel 1");
    });

    test("Gehäuse: Umschalt+E zeigt Spiel 0,25 (aus dem Profil-Schnappschuss), Breite 120 → Boden und Deckel in einem Schritt, Spiel bleibt", async () => {
      const z = await szene();
      const boden = z.objekte.find((o) => o.name === "Boden 1")!, deckel = z.objekte.find((o) => o.name === "Deckel 1")!;
      const [vb, vd] = [await volumen(boden.handle!), await volumen(deckel.handle!)];
      await s.seite.evaluate((id) => window.__fwNetz!.waehlen([id]), boden.id);
      await ruhig();
      await s.seite.locator(".ansicht2-canvas").hover();
      await s.seite.keyboard.press("Shift+E");
      await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
      await ruhig();
      const spiel = (await szene()).felder.find((f) => f.name === "Spiel je Seite");
      expect(spiel?.wert).toBe(0.25);
      await expect(s.seite.getByTestId("info")).toContainText("Innen 80 × 50 × 30");
      await s.seite.keyboard.type("120");
      await enter();
      await expect(s.seite.getByTestId("info")).toContainText("Innen 120 × 50 × 30");
      await enter(); // unverändert → fertig
      await expect.poll(async () => (await szene()).befehl).toBeNull();
      const n = await szene();
      const b2 = n.objekte.find((o) => o.id === boden.id)!, d2 = n.objekte.find((o) => o.id === deckel.id)!;
      expect(await volumen(b2.handle!)).toBeGreaterThan(vb);
      expect(await volumen(d2.handle!)).toBeGreaterThan(vd);
      // noch einmal öffnen: Spiel weiterhin 0,25, Breite 120
      await s.seite.keyboard.press("Shift+E");
      await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
      await ruhig();
      const f = (await szene()).felder;
      expect(f.find((x) => x.name === "Spiel je Seite")?.wert).toBe(0.25);
      expect(f.find((x) => x.name === "Breite")?.wert).toBe(120);
      await s.seite.keyboard.press("Escape");
      await expect.poll(async () => (await szene()).befehl).toBeNull();
    });
  });
}
