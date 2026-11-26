// Durchklicken (Abnahme 0.8.7): je Anordnung × Farbwelt ein Bild mit Gehäuse-Szene, dazu Verlauf zurückspulen, Schnittregler,
// Einstellungen umschalten und Rundung in jeder Anordnung. Bilder + bericht.json nach FORMWERK_BILDER (sonst ../.e2e-ergebnisse/bilder).
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x FORMWERK_BILDER=<ordner> npx playwright test -c e2e/playwright.config.ts e2e/durchklicken.spec.ts
import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);
let s: Sitzung;
const ORDNER = process.env.FORMWERK_BILDER ?? new URL("../.e2e-ergebnisse/bilder", import.meta.url).pathname;
type Szene = { objekte: { id: string; art: string; name: string; handle?: number }[]; auswahl: { objekte: string[] }; befehl: string | null; ansicht: { schnitt?: { z: number | null } } | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const id = (t: string) => s.seite.getByTestId(t);
const bericht: { bilder: string[]; schritte: Record<string, unknown>; ueberlauf: Record<string, string[]> } = { bilder: [], schritte: {}, ueberlauf: {} };
const ANORDNUNGEN = ["werkstatt", "werkbank", "gefuehrt", "klassisch"] as const;
const FARBWELTEN = ["lavendel", "midnight"] as const;

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function befehlStarten(suche: string, befehl: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(suche);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(befehl);
  await ruhig();
}
async function farbwelt(f: string) {
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,");
  await expect(id("einstellungen")).toBeVisible();
  await id("einst-bereich-aussehen").click();
  await id(`einst-farbwelt-${f}`).click();
  await expect.poll(() => s.seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe(f);
  await id("einstellungen-zu").click();
  await expect(id("einstellungen")).toHaveCount(0);
}
const anordnung = async (a: string) => {
  await s.seite.evaluate((a) => window.__fw!.anordnungSetzen(a), a);
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", a);
  await ruhig();
};
async function bild(name: string) {
  await s.seite.mouse.move(5, 5);
  // Hover und Tooltip sind vor der Aufnahme weg: kein Hinweis mehr, laufende Übergänge zu Ende, Ansicht hat die Mausposition gezeichnet
  await expect(id("tooltip")).toHaveCount(0);
  await s.seite.evaluate(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))));
  await ruhig();
  mkdirSync(ORDNER, { recursive: true });
  await s.seite.screenshot({ path: `${ORDNER}/${name}.png` });
  bericht.bilder.push(`${name}.png`);
  // abgeschnittene Texte: sichtbare Elemente, deren Inhalt breiter ist als sie selbst, ohne Auslassungspunkte-Absicht
  const kaputt = await s.seite.evaluate(() => {
    const aus: string[] = [];
    for (const e of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || e.children.length > 0 && !e.matches("button,a,span,label")) continue;
      const t = (e.textContent ?? "").trim();
      if (!t) continue;
      if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible") aus.push(`${e.className || e.tagName}: "${t.slice(0, 40)}" (${e.scrollWidth}>${e.clientWidth})`);
    }
    return aus.slice(0, 20);
  });
  if (kaputt.length) bericht.ueberlauf[name] = kaputt;
}

test.beforeAll(async () => {
  s = await appStarten();
  await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1480, 900));
  await s.seite.waitForFunction(() => window.innerWidth === 1480);
  await ruhig();
});
test.afterAll(async () => {
  writeFileSync(`${ORDNER}/bericht.json`, JSON.stringify(bericht, null, 2));
  await s?.beenden();
});

test("Szene: Quader seitlich, Gehäuse (Boden + Deckel)", async () => {
  await befehlStarten("quader", "koerper.quader");
  await tippen(-90, 0);
  await tippen(20, 20);
  await tippen(20);
  await ruhig();
  await s.seite.keyboard.press("Escape");
  await ruhig();
  await befehlStarten("geh", "erzeuger.gehaeuse");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  const namen = (await szene()).objekte.map((o) => o.name);
  expect(namen).toEqual(expect.arrayContaining(["Boden 1", "Deckel 1"]));
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Home"); // alles zeigen
  await ruhig();
});

for (const f of FARBWELTEN) {
  test(`Bilder in Farbwelt ${f}`, async () => {
    await farbwelt(f);
    for (const a of ANORDNUNGEN) {
      await anordnung(a);
      await bild(`${a}_${f}`);
    }
  });
}

test("Verlauf zurückspulen (Werkstatt): Chips, Chip klicken, Anfang, Weiterarbeiten verwirft den Rest", async () => {
  await farbwelt("lavendel");
  await anordnung("werkstatt");
  const chips = s.seite.locator('[data-testid^="verlauf-chip-"]');
  const n = await chips.count();
  bericht.schritte.verlaufChips = n;
  expect(n).toBeGreaterThanOrEqual(2);
  const vorher = (await szene()).objekte.length;
  await id("verlauf-chip-1").click();
  await ruhig();
  const zurueck = (await szene()).objekte.length;
  bericht.schritte.objekteVorher = vorher;
  bericht.schritte.objekteNachRueckspulen = zurueck;
  expect(zurueck).toBeLessThan(vorher);
  await bild("verlauf_zurueckgespult_werkstatt_lavendel");
  await id("verlauf-anfang").click();
  await ruhig();
  expect((await szene()).objekte.length).toBe(0);
  // Weiterarbeiten verwirft: neuer Quader, dann gibt es nur noch 1 Chip
  await befehlStarten("quader", "koerper.quader");
  await tippen(0, 0);
  await tippen(10, 10);
  await tippen(10);
  await ruhig();
  await s.seite.keyboard.press("Escape");
  await ruhig();
  expect(await chips.count()).toBe(1);
  await bild("verlauf_nach_weiterarbeiten");
  // Strg+Z / Strg+Y einmal durchspielen
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  await s.seite.keyboard.press("Control+y");
  await ruhig();
  expect((await szene()).objekte.length).toBeGreaterThanOrEqual(1);
});

test("Schnittregler in jeder Anordnung", async () => {
  for (const a of ANORDNUNGEN) {
    await anordnung(a);
    await s.seite.evaluate(() => window.__fw!.schnittSetzen(5));
    await expect.poll(async () => (await szene()).ansicht?.schnitt?.z).toBe(5);
    await ruhig();
    await bild(`schnitt_${a}_lavendel`);
    await s.seite.evaluate(() => window.__fw!.schnittSetzen(null));
    await expect.poll(async () => (await szene()).ansicht?.schnitt?.z ?? null).toBeNull();
  }
});

test("Rundung in jeder Anordnung (Kante wählen, starten, Anwenden, Rückgängig)", async () => {
  // frische Szene: ein Quader bei 0 – Kante vorn oben
  await anordnung("werkstatt");
  for (const a of ANORDNUNGEN) {
    await anordnung(a);
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Escape");
    await s.seite.keyboard.press("Home");
    await ruhig();
    // Kanten wählen: in „Geführt“ über den Knopf (dort schalten Zifferntasten ohne laufenden Befehl nichts um), sonst Taste 3
    if (a === "gefuehrt") await s.seite.locator('[aria-label="Auswahl-Modus"]').getByRole("button", { name: "Kanten", exact: true }).click();
    else await s.seite.keyboard.press("3");
    const p = (await s.seite.evaluate((p) => window.__fw!.welt2bild(p), [5, 0, 10] as [number, number, number]))!;
    await s.seite.mouse.move(p.x + 2, p.y + 2);
    await s.seite.mouse.move(p.x, p.y);
    await s.seite.mouse.click(p.x, p.y);
    await ruhig();
    await befehlStartenMitAuswahl();
    await bild(`rundung_${a}_lavendel`);
    const ok = s.seite.locator(".befehlsleiste .ok").first();
    await ok.click();
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await ruhig();
    const q = (await szene()).objekte.find((o) => o.art === "koerper")!;
    const vol = await s.seite.evaluate(async (h) => ((await window.__fw!.kern!.anfrage("info", { handle: h })) as { volumen: number }).volumen, q.handle!);
    expect(vol, `Rundung in ${a} hat die Kante gerundet`).toBeLessThan(1000 - 0.01);
    bericht.schritte[`rundung_${a}`] = `angewendet, Volumen ${vol.toFixed(2)}`;
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Control+z");
    await ruhig();
    await s.seite.keyboard.press("1");
  }
});
async function befehlStartenMitAuswahl() {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+k");
  await s.seite.keyboard.type("rundung");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("bearbeiten.rundung");
  await ruhig();
}

test("Einstellungen umschalten: Anordnung und Farbwelt getrennt, bleiben nach Neuladen (localStorage)", async () => {
  await s.seite.mouse.click(700, 500);
  await s.seite.keyboard.press("Control+,");
  await expect(id("einstellungen")).toBeVisible();
  await id("einst-bereich-aussehen").click();
  await bild("einstellungen_aussehen");
  const knoepfe = await s.seite.locator('[data-testid^="einst-anordnung-"]').evaluateAll((e) => e.map((x) => x.getAttribute("data-testid")));
  bericht.schritte.anordnungsKnoepfe = knoepfe;
  expect(knoepfe.length).toBe(4);
  await id("einst-anordnung-werkbank").click();
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkbank");
  await id("einst-farbwelt-midnight").click();
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkbank");
  await id("einstellungen-zu").click();
  await s.seite.reload();
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", "werkbank");
  expect(await s.seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe("midnight");
});
