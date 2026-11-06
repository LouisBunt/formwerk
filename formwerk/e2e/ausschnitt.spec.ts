// Ausschnitt (F13 D3, früher Passprobe F1) in der echten App gegen fwkern: P, Klick neben den Lochrand → Box um die
// Bohrung, Enter = ein Schritt „Ausschnitt 1 · loch“ 15 mm rechts neben der Szene, Strg+Z; „20“ Enter in der Leiste;
// Paar in Einbaulage → zwei Stücke in einem Schritt, Strg+Z nimmt beide zurück. Das Paar kommt zuletzt, weil der
// Import die Ansicht auf das Paar einpasst.
// Die Körper kommen als STEP aus dem App-Kern (window.__fwImportVorgeben + Strg+I, wie e2e/import.spec.ts).
// Privater Build:
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/ausschnitt.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type V3 = [number, number, number];
type Objekt = { id: string; art: string; name: string; handle: number | null; platzierung: number[] };
type Szene = { objekte: Objekt[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const info = async () => (await s.seite.getByTestId("info").getAttribute("title")) ?? "";
const stuecke = async () => (await szene()).objekte.filter((o) => o.name.startsWith("Ausschnitt "));

// Volumen und Welt-Hülle je Objekt aus dem Kern der App: Info des gespeicherten Handles, Hülle über die 8 Ecken nach
// der Platzierung (exakt für Stücke: reine Verschiebung). Ohne neue Handles – ein eingebackenes Hilfs-Handle könnte
// das Aufräumen der App zwischen zwei Anfragen freigeben.
async function vermessen(id: string) {
  return s.seite.evaluate(async (id) => {
    const o = (window.__fw!.szene() as { objekte: { id: string; handle: number; platzierung: number[] }[] }).objekte.find((x) => x.id === id)!;
    const i = await window.__fw!.kern!.anfrage("info", { handle: o.handle });
    const m = o.platzierung;
    const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map((j) => {
      const p = [j & 1 ? i.max[0] : i.min[0], j & 2 ? i.max[1] : i.min[1], j & 4 ? i.max[2] : i.min[2]];
      return [0, 1, 2].map((a) => m[a] * p[0] + m[4 + a] * p[1] + m[8 + a] * p[2] + m[12 + a]);
    });
    return { volumen: i.volumen, min: [0, 1, 2].map((a) => Math.min(...ecken.map((e) => e[a]))), max: [0, 1, 2].map((a) => Math.max(...ecken.map((e) => e[a]))) };
  }, id);
}

// Platte 40×40×10 mit Bohrung r 1,75 (Mitte 20, 20) bzw. Schachtel + Deckel in Einbaulage als STEP vorgeben.
// Die Hilfs-Handles gehören niemandem: räumt die App zwischen zwei Anfragen auf (nach Strg+Z o. ä.), sind sie weg –
// dann einfach noch einmal bauen.
async function vorgeben(name: string, was: "loch" | "paar") {
  await ruhig();
  for (let versuch = 1; ; versuch++) {
    try {
      await bauen(name, was);
      break;
    } catch (e) {
      if (versuch >= 3 || !/unbekannt oder freigegeben/.test(String(e))) throw e;
      await ruhig();
    }
  }
  return importieren(was);
}
async function bauen(name: string, was: "loch" | "paar") {
  await s.seite.evaluate(
    async ({ name, was }) => {
      const k = window.__fw!.kern!;
      const q = async (ecke: [number, number, number], groesse: [number, number, number]) => (await k.anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
      const ab = async (ziel: number, w: number) => (await k.anfrage("boolean", { art: "abziehen", ziel, werkzeuge: [w] })).koerper;
      let handles: number[];
      if (was === "loch") {
        const z = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [20, 20, -1], achse: [0, 0, 1], radius: 1.75, hoehe: 12 } })).koerper;
        handles = [await ab(await q([0, 0, 0], [40, 40, 10]), z)];
      } else {
        const schachtel = await ab(await q([0, 0, 0], [40, 40, 20]), await q([2, 2, 2], [36, 36, 19]));
        const ring = await ab(await q([2.2, 2.2, 17], [35.6, 35.6, 3]), await q([4, 4, 16], [32, 32, 5]));
        const deckel = (await k.anfrage("boolean", { art: "vereinen", ziel: await q([0, 0, 20], [40, 40, 2]), werkzeuge: [ring] })).koerper;
        handles = [schachtel, deckel];
      }
      const { daten } = await k.anfrage("exportieren", { format: "step", handles });
      window.__fwImportVorgeben!(name, daten);
    },
    { name, was },
  );
}
async function importieren(was: "loch" | "paar") {
  const vorher = (await szene()).objekte.length;
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+i");
  await expect.poll(async () => (await szene()).objekte.length, { timeout: 20_000 }).toBe(vorher + (was === "loch" ? 1 : 2));
  await ruhig();
  // Der Import passt die Ansicht von vorn ein – iso (Strg+0), damit Deckflächen anklickbar sind
  await s.seite.keyboard.press("Control+0");
  await ruhig();
  return (await szene()).objekte.slice(vorher);
}

async function klicken(p: V3) {
  const b = await bild(p);
  await s.seite.mouse.move(b.x + 3, b.y + 3);
  await s.seite.mouse.move(b.x, b.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
}
async function ausschnittStarten() {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("p");
  await expect.poll(async () => (await szene()).befehl).toBe("bearbeiten.ausschnitt");
}
// Lochrand-Klick: 0,8 mm neben der Bohrung auf die Deckfläche (≤ 1,5 mm → Box um die Bohrung: quer Ø 3,5 + 2 · Rand 4
// = 11,5, längs die Bohrung 0 … 10 ± 4 = 18)
async function amLochrand(platte: Objekt) {
  const [tx, ty] = [platte.platzierung[12], platte.platzierung[13]];
  await klicken([tx + 20 + 1.75 + 0.8, ty + 20, 10]);
  await expect.poll(async () => (await szene()).hinweis).toMatch(/^Ausschnitt 11,5 × 11,5 × 18 mm/);
  await ruhig();
}
// Welt-Hülle der Platte (STEP-Import: nur verschoben)
const platteHuelle = (p: Objekt) => ({ min: [p.platzierung[12], p.platzierung[13], p.platzierung[14]], max: [p.platzierung[12] + 40, p.platzierung[13] + 40, p.platzierung[14] + 10] });
const nurVerschoben = (m: number[]) => [0, 1, 2, 4, 5, 6, 8, 9, 10].every((i) => Math.abs(m[i] - (i % 5 === 0 ? 1 : 0)) < 1e-9);

let platte: Objekt;
test.beforeAll(async () => {
  s = await appStarten();
  await s.seite.goto("app://bundle/formwerk2.html");
  await s.seite.waitForFunction(() => window.__fw !== undefined && window.__fwImportVorgeben !== undefined, null, { timeout: 30_000 });
  await ruhig();
  [platte] = await vorgeben("loch.step", "loch");
});
test.afterAll(async () => {
  await s?.beenden();
});

test("1: P, Klick neben den Lochrand → Box um die Bohrung; Enter = ein Schritt „Ausschnitt 1 · loch“ (V 1226,29) rechts neben der Szene; Strg+Z entfernt ihn", async () => {
  await ausschnittStarten();
  await expect(s.seite.getByTestId("befehlsleiste")).toContainText("Stelle anklicken");
  await amLochrand(platte);
  const t = await info();
  expect(t).toContain("Getroffen: loch");
  expect(t).toContain("loch: 1,23 cm³");
  expect(t).not.toMatch(/Schicht|\d g\b|Bett/);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  const [p] = await stuecke();
  expect(p.name).toBe("Ausschnitt 1 · loch");
  expect(nurVerschoben(p.platzierung)).toBe(true); // Einbaulage
  const m = await vermessen(p.id);
  expect(m.volumen).toBeCloseTo(11.5 * 11.5 * 10 - Math.PI * 1.75 * 1.75 * 10, 2); // 1226,289
  const h = platteHuelle(platte);
  expect(m.min[0]).toBeCloseTo(h.max[0] + 15, 4); // 15 mm rechts neben der Szene
  expect(m.min[1]).toBeCloseTo(h.min[1], 4); // vorn bündig
  expect(m.min[2]).toBeCloseTo(0, 5);
  expect((await szene()).auswahl.objekte).toEqual([p.id]);
  await expect(s.seite.locator(".meldung2")).toContainText("Ausschnitt: 1 Teil · 1,23 cm³");
  await s.seite.keyboard.press("Control+z");
  await expect.poll(async () => (await stuecke()).length).toBe(0);
  expect((await szene()).objekte.map((o) => o.id)).toEqual([platte.id]);
});

test("2: In der Leiste „20“ Enter, dann Enter → Breite 20 übernommen, genau ein Schritt", async () => {
  await ausschnittStarten();
  await amLochrand(platte);
  await s.seite.keyboard.type("20");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).hinweis).toMatch(/^Ausschnitt 20 × 11,5 × 18 mm/);
  await ruhig();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  const ps = await stuecke();
  expect(ps.length).toBe(1);
  const m = await vermessen(ps[0].id);
  expect(m.max[0] - m.min[0]).toBeCloseTo(20, 5);
  expect(m.volumen).toBeCloseTo(20 * 11.5 * 10 - Math.PI * 1.75 * 1.75 * 10, 2);
  // ein Schritt: Strg+Z nimmt genau dieses Stück zurück
  await s.seite.keyboard.press("Control+z");
  await expect.poll(async () => (await stuecke()).length).toBe(0);
});

test("3: Paar in Einbaulage – Klick auf den Deckel: Box 40 × 40 × 8 trifft beide; Enter → zwei Stücke in einem Schritt, Strg+Z nimmt beide zurück", async () => {
  const [schachtel, deckel] = await vorgeben("paar.step", "paar");
  const [tx, ty] = [deckel.platzierung[12], deckel.platzierung[13]];
  await ausschnittStarten();
  await klicken([tx + 20, ty + 6, 22]); // Deckfläche des Deckels, nahe der Vorderkante: 40 × 40 ± 4 → auf 40 geklemmt
  await expect.poll(async () => (await szene()).hinweis).toMatch(/^Ausschnitt 40 × 40 × 8 mm/);
  await ruhig();
  const t = await info();
  expect(t).toContain(`Getroffen: ${schachtel.name}, ${deckel.name}`);
  expect(t).not.toMatch(/umgedreht|wie modelliert|schwebt|Brim|Elefantenfuß/);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  const ps = await stuecke();
  expect(ps.map((p) => p.name)).toEqual([`Ausschnitt 1 · ${schachtel.name}`, `Ausschnitt 1 · ${deckel.name}`]);
  const [a, b] = [await vermessen(ps[0].id), await vermessen(ps[1].id)];
  for (const p of ps) expect(nurVerschoben(p.platzierung)).toBe(true);
  for (const m of [a, b]) expect(m.min[2]).toBeCloseTo(0, 5);
  expect(a.min[1]).toBeCloseTo(b.min[1], 4); // eine Reihe, vorn bündig
  expect(b.min[0]).toBeCloseTo(a.max[0] + 6, 4); // Abstand 6
  expect((await szene()).auswahl.objekte).toEqual(ps.map((p) => p.id));
  await expect(s.seite.locator(".meldung2")).toContainText(/Ausschnitt: 2 Teile · [\d,]+ cm³/);
  await s.seite.keyboard.press("Control+z");
  await expect.poll(async () => (await stuecke()).length).toBe(0);
  expect((await szene()).objekte.map((o) => o.id)).toEqual([platte.id, schachtel.id, deckel.id]);
});
