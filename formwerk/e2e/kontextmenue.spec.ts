// Kontextmenü mit den gewohnten Einträgen oben, den Modellier-Einträgen darunter, und Abziehen, das fragt statt zu scheitern, in der echten App: zwei Quader
// überlappend, beide gewählt, Rechtsklick → „A von B abziehen“ (getauscht) zieht das erste vom zweiten ab; bliebe beim
// Abziehen nichts übrig, erscheint die Frage mit „Tauschen“ (Taste T). Die Einträge und ihre Reihenfolge prüft
// scripts/kontextmenue-ui-test.tsx, die Geometrie scripts/abziehen-test.ts; hier Klicks, Menü und Tasten.
//   npx vite build --logLevel error && FW_ADDON_PATH=… npx playwright test -c e2e/playwright.config.ts e2e/kontextmenue.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Obj = { id: string; art: string; name: string; handle: number | null };
type Szene = { objekte: Obj[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const canvas = () => s.seite.locator(".ansicht2-canvas");
const id = (t: string) => s.seite.getByTestId(t);
const koerper = async () => (await szene()).objekte.filter((o) => o.art === "koerper");
const volumen = (o: Obj) => s.seite.evaluate(async (h) => ((await window.__fw!.kern!.anfrage("info", { handle: h })) as { volumen: number }).volumen, o.handle!);

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function befehlSuchen(wort: string, befehl: string) {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(wort);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(befehl);
  await expect.poll(async () => (await szene()).hinweis ?? "").not.toBe("");
}
async function neueSzene() {
  await canvas().hover();
  await s.seite.keyboard.press("Control+a");
  await s.seite.keyboard.press("Delete");
  await ruhig();
  expect(await koerper()).toHaveLength(0);
}
// Quader mit Ecke (x, y, 0), Breite, Tiefe, Höhe; liefert den neuen Körper
async function quader(x: number, y: number, b: number, t: number, h: number): Promise<Obj> {
  const vorher = new Set((await koerper()).map((o) => o.id));
  await befehlSuchen("quader", "koerper.quader");
  await tippen(x, y);
  await tippen(b, t);
  await tippen(h);
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  return (await koerper()).find((o) => !vorher.has(o.id))!;
}
async function beideWaehlen(a: Obj, b: Obj) {
  await id(`outliner-${a.id}`).click();
  await id(`outliner-${b.id}`).click({ modifiers: ["Shift"] });
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([a.id, b.id]);
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Zwei Quader gewählt, Rechtsklick: die gewohnten Einträge oben, darunter Verbinden, beide Abzieh-Richtungen, gemeinsamer Teil; „A von B abziehen“ ergibt zweites minus erstes", async () => {
  await neueSzene();
  const a = await quader(0, 0, 40, 40, 10); // 16 000
  const b = await quader(20, 20, 40, 40, 20); // 32 000, überlappt 20 × 20 × 10 = 4 000
  await beideWaehlen(a, b);
  await id(`outliner-${a.id}`).click({ button: "right" });
  await expect(id("kontextmenue")).toBeVisible();
  const eintraege = await id("kontextmenue").locator("[data-testid^=kontext-]").evaluateAll((l) => l.map((e) => e.getAttribute("data-testid")));
  // Ein Quader ist ein Erzeuger-Teil: „Parameter ändern“ steht wie immer in Zeile 1, dann Sperren bis Löschen, danach die Werkzeuge
  expect(eintraege).toEqual(["kontext-parameter", "kontext-sperren", "kontext-sichtbar", "kontext-duplizieren", "kontext-loeschen", "kontext-werkzeug-koerper.vereinen", "kontext-abziehen", "kontext-abziehen-getauscht", "kontext-werkzeug-koerper.schneiden"]);
  await expect(id("kontext-abziehen-getauscht")).toContainText(`„${a.name}“ von „${b.name}“ abziehen`);
  await id("kontext-abziehen-getauscht").click();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  const rest = await koerper();
  expect(rest.map((o) => o.id)).toEqual([b.id]);
  expect(await volumen(rest[0]!)).toBeCloseTo(32000 - 4000, 0);
});

test("Gegenprobe: „B von A abziehen“ (nicht getauscht) lässt A mit 16 000 − 4 000 übrig", async () => {
  await neueSzene();
  const a = await quader(0, 0, 40, 40, 10);
  const b = await quader(20, 20, 40, 40, 20);
  await beideWaehlen(a, b);
  await id(`outliner-${a.id}`).click({ button: "right" });
  await id("kontext-abziehen").click();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  const rest = await koerper();
  expect(rest.map((o) => o.id)).toEqual([a.id]);
  expect(await volumen(rest[0]!)).toBeCloseTo(16000 - 4000, 0);
});

test("Abziehen, das nichts übrig ließe, fragt „andersherum?“ – T tauscht", async () => {
  await neueSzene();
  const gross = await quader(0, 0, 40, 40, 40);
  const klein = await quader(10, 10, 10, 10, 10);
  await beideWaehlen(klein, gross);
  await id(`outliner-${klein.id}`).click({ button: "right" });
  await id("kontext-abziehen").click(); // „Groß von Klein abziehen“: nichts bliebe übrig
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("nichts übrig – andersherum?");
  await expect(id("wahl-tauschen")).toBeVisible();
  expect(await koerper()).toHaveLength(2);
  await s.seite.keyboard.press("t");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  const rest = await koerper();
  expect(rest.map((o) => o.id)).toEqual([gross.id]);
  expect(await volumen(rest[0]!)).toBeCloseTo(64000 - 1000, 0);
});

test("Gegenprobe: Rechtsklick auf ein einzelnes Teil zeigt kein Abziehen; Sperren bis Löschen stehen oben, Esc schließt", async () => {
  await neueSzene();
  const a = await quader(0, 0, 40, 40, 10);
  await id(`outliner-${a.id}`).click();
  await id(`outliner-${a.id}`).click({ button: "right" });
  const eintraege = await id("kontextmenue").locator("[data-testid^=kontext-]").evaluateAll((l) => l.map((e) => e.getAttribute("data-testid")));
  expect(eintraege.some((e) => e!.startsWith("kontext-abziehen"))).toBe(false);
  expect(eintraege.slice(0, 5)).toEqual(["kontext-parameter", "kontext-sperren", "kontext-sichtbar", "kontext-duplizieren", "kontext-loeschen"]);
  expect(eintraege.slice(5).every((e) => e!.startsWith("kontext-werkzeug-"))).toBe(true);
  await s.seite.keyboard.press("Escape");
  await expect(id("kontextmenue")).toHaveCount(0);
});
