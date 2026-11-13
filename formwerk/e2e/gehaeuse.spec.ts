// F5 Gehäuse in der echten App (Plan „Ideen 1–10“ §4.3 W2-4, W2b-3; entwurf/funktionen/F05 §10 „E2E“), nur mit Tasten
// und Klicks wie Louis:
//   E1 „geh“ ⏎ ⏎ → Boden + Deckel in Drucklage, Volumen = Plan-Soll (100 × 60 × 40: 66 550,35 mm³ mit den Startwerten)
//   E4 Strg+E ⏎ → 3MF mit 2 Objekten (prusa-slicer --info: beide dicht, falls installiert)
//   Zug am Körper: die Befehlsleiste bleibt ruhig (kein Umbau auf „Ziehen“ und zurück, kein Höhensprung)
//   E5 Umschalt+E → Breite 120 → beide Teile ändern sich, EIN Strg+Z – auch nach einem Outliner-Klick auf die schon
//      gewählte Zeile (W2b-3 c: der Klick legte einen leeren Auswahl-Schritt an, Strg+Z brauchte zwei Drücke)
//   E2 „110⇥70⇥40⏎“ → die Anforderung bleibt offen (Info 110 × 70 × 40), ⏎ → angelegt (77 807,05 mm³)
//   E3 Öffnungen: Verschraubung, Rückwand, M16, „+ neu“ → Info „ST-M16 · … Wand 2,5 · … handfest“ (Klick auf die Wand
//      gibt es in v1 nicht – Seite und Lage kommen aus der Seitenspalte)
//   E6 Pi-Säulen mit Bund (seit F13 ohne Druckerwahl)
//   E7 Abschnitt „Passung“ (F13 D2): eingeklappt, aufgeklappt Spiel 0,2 (◇ Startwert), 0,3 getippt → Info; keine Gehäuse-Probe
//   E8 (CLI/Fern) steht in e2e/fern.spec.ts („erzeuger.gehaeuse über den Socket“).
// Sollwerte: die analytischen Plan-Volumen (plan.ts beispielErwartet, F5 §10 Test 16/17 – unabhängig vom Kern), dazu
// die Zahlen aus F5 als Literal.
// Privater Build:
//   npx vite build --outDir /tmp/…/dist-gehaeuse && FORMWERK_DIST=/tmp/…/dist-gehaeuse npx playwright test -c e2e/playwright.config.ts e2e/gehaeuse.spec.ts
import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { beispielErwartet } from "../src/erzeuger/gehaeuse/plan.ts";
import { appStarten, fw, klassisch, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type V3 = [number, number, number];
type Objekt = { id: string; art: string; name: string; handle: number | null; platzierung: number[] };
type Szene = { objekte: Objekt[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null; gizmo: Record<string, V3> | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const info = (h: number) => s.seite.evaluate((h) => window.__fw!.kern!.anfrage("info", { handle: h }), h) as Promise<{ volumen: number; min: V3; max: V3 }>;
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const leiste = () => s.seite.locator(".befehlsleiste");
const rueckgaengigTitel = () => s.seite.getByTestId("rueckgaengig").getAttribute("title");
const zeile = (id: string) => s.seite.getByTestId(`outliner-${id}`);

// Boden und Deckel eines Gehäuses (der n-te Satz in Anlage-Reihenfolge)
async function teile(n = 1) {
  const o = (await szene()).objekte;
  const boden = o.find((x) => x.name === `Boden ${n}`)!;
  const deckel = o.find((x) => x.name === `Deckel ${n}`)!;
  expect(boden, `Boden ${n}`).toBeTruthy();
  expect(deckel, `Deckel ${n}`).toBeTruthy();
  return { boden, deckel };
}

// Volumen und Weltlage (Platzierung ist eine reine Verschiebung) beider Teile gegen das Plan-Soll; `neu`: frisch angelegt
// – dann auch die Hülle des Plans (bearbeitet bleibt die Lage des Satzes, F5 §10 Test 14)
async function pruefen(n: number, soll: ReturnType<typeof beispielErwartet>, neu = true) {
  const { boden, deckel } = await teile(n);
  const ib = await info(boden.handle!), id = await info(deckel.handle!);
  const rel = (ist: number, w: number, was: string) => expect(Math.abs(ist - w) / w, `${was}: ist ${ist}, soll ${w}`).toBeLessThan(1e-6);
  rel(ib.volumen, soll.plan.soll.boden, "Boden");
  rel(id.volumen, soll.plan.soll.deckel, "Deckel");
  rel(ib.volumen + id.volumen, soll.volumen, "Summe");
  // Drucklage: beide liegen auf z = 0, zusammen in der Hülle des Plans (Deckel umgedreht daneben)
  const welt = (p: V3, o: Objekt): V3 => [p[0] + o.platzierung[12], p[1] + o.platzierung[13], p[2] + o.platzierung[14]];
  const [bmin, bmax, dmin, dmax] = [welt(ib.min, boden), welt(ib.max, boden), welt(id.min, deckel), welt(id.max, deckel)];
  expect(bmin[2]).toBeCloseTo(0, 6);
  expect(dmin[2]).toBeCloseTo(0, 6);
  for (let a = 0; a < 3 && neu; a++) {
    expect(Math.min(bmin[a], dmin[a]), `min[${a}]`).toBeCloseTo(soll.min[a], 4);
    expect(Math.max(bmax[a], dmax[a]), `max[${a}]`).toBeCloseTo(soll.max[a], 4);
  }
  return { boden, deckel };
}

// Gehäuse über die Befehlssuche starten (Auswahl vorher aufheben – sonst bearbeitet der Befehl das gewählte Teil)
async function gehaeuseStarten(suche = "geh", id = "erzeuger.gehaeuse") {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(suche);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(id);
  await ruhig();
}

async function enter() {
  await s.seite.keyboard.press("Enter");
  await ruhig();
}

test.beforeAll(async () => {
  s = await appStarten();
  await klassisch(s.seite);
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("E1: „geh“ ⏎ ⏎ → Boden + Deckel in Drucklage, 66 550,35 mm³ (Plan-Soll), EIN Schritt", async () => {
  await gehaeuseStarten();
  await expect(s.seite.getByTestId("info")).toContainText("Innen 100 × 60 × 40");
  await enter();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const soll = beispielErwartet({});
  expect(soll.volumen).toBeCloseTo(66_550.35, 2); // Plan-Soll für die Vorgaben 100 × 60 × 40 mit den Startwerten (F13: Spiel 0,2, Boden 2,0, Restboden 0,6)
  const { boden, deckel } = await pruefen(1, soll);
  expect((await szene()).auswahl.objekte).toEqual([boden.id, deckel.id]);
  expect(await rueckgaengigTitel()).toBe("Rückgängig: Gehäuse");
});

test("E4: Strg+E ⏎ → 3MF mit 2 Objekten; PrusaSlicer meldet beide dicht (falls installiert)", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+e");
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await expect(s.seite.getByTestId("hinweis")).toContainText("3MF");
  await enter();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const text = (await s.seite.locator(".meldung2").textContent()) ?? "";
  const pfad = /Gespeichert: (.+?\.3mf)/.exec(text)?.[1];
  expect(pfad, text).toBeTruthy();
  const modell = strFromU8(unzipSync(readFileSync(pfad!))["3D/3dmodel.model"]);
  expect(modell.match(/<object\b/g)).toHaveLength(2);
  expect(modell.match(/<item\b/g), "beide Objekte im <build>").toHaveLength(2); // GPT-Fund: definiert ≠ gedruckt
  // Als Flatpak sieht PrusaSlicer den Temp-Ordner nicht (Sandkasten) und bleibt hängen oder liest nichts – auslassen
  if (spawnSync("sh", ["-c", 'grep -qs flatpak "$(command -v prusa-slicer)"']).status === 0) return test.info().annotations.push({ type: "übersprungen", description: "prusa-slicer läuft als Flatpak (sieht die Datei nicht)" });
  const p = spawnSync("prusa-slicer", ["--info", pfad!], { encoding: "utf8", timeout: 60_000 });
  if ((p.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return test.info().annotations.push({ type: "übersprungen", description: "prusa-slicer nicht installiert" });
  expect(p.error, "prusa-slicer startet").toBeUndefined();
  expect(p.status, p.stderr).toBe(0);
  // Je Objekt ein Block: beide dicht, Volumen des Netzes ≈ Plan-Soll (Sehnenfehler der Tessellierung < 1 %)
  expect(p.stdout.match(/manifold = yes/g)?.length ?? 0, p.stdout).toBe(2);
  expect(p.stdout).not.toMatch(/manifold = no/);
  const soll = beispielErwartet({}).plan.soll;
  const vol = [...p.stdout.matchAll(/volume = ([\d.]+)/g)].map((m) => Number(m[1])).sort((x, y) => y - x);
  expect(vol).toHaveLength(2);
  [soll.boden, soll.deckel].forEach((w, i) => expect(Math.abs(vol[i] - w) / w, `Netzvolumen ${i}: ${vol[i]} ↔ ${w}`).toBeLessThan(0.01));
});

test("Zug am Körper: die Befehlsleiste bleibt ruhig (kein „Ziehen“, keine Höhe ändert sich), der Zug wirkt", async () => {
  const { boden, deckel } = await teile(1);
  const vorher = [boden.platzierung[12], deckel.platzierung[12]];
  const hoehe = (await leiste().boundingBox())!.height;
  // Jede Änderung der Leiste mitschreiben: wird sie je zur Befehlsleiste eines Befehls (ohne „leer“) oder zeigt „Ziehen“?
  await s.seite.evaluate(() => {
    const w = window as unknown as { __leiste: string[] };
    w.__leiste = [];
    const pruefen = () => {
      const l = document.querySelector(".befehlsleiste");
      if (l && (!l.classList.contains("leer") || /Ziehen/.test(l.textContent ?? ""))) w.__leiste.push(`${l.className}: ${(l.textContent ?? "").slice(0, 60)}`);
      w.__leiste.push(`h${Math.round(l?.getBoundingClientRect().height ?? -1)}`);
    };
    new MutationObserver(pruefen).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  // Am Boden packen (Mitte des Innenbodens – von oben gesehen Boden oder Wand, beides derselbe Körper) und nach +X ziehen
  const ib = await info(boden.handle!);
  const mitte: V3 = [(ib.min[0] + ib.max[0]) / 2 + boden.platzierung[12], (ib.min[1] + ib.max[1]) / 2 + boden.platzierung[13], 2.2];
  const a = await bild(mitte);
  const b = await bild([mitte[0] + 10, mitte[1], mitte[2]]);
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= 6; i++) await s.seite.mouse.move(a.x + ((b.x - a.x) / l) * 9 * i, a.y + ((b.y - a.y) / l) * 9 * i);
  await expect(s.seite.locator(".zug-hud")).toBeVisible();
  expect((await szene()).befehl).toBe("transform.ziehen");
  await expect(leiste()).toHaveClass(/leer/);
  await s.seite.mouse.up();
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const protokoll = await s.seite.evaluate(() => (window as unknown as { __leiste: string[] }).__leiste);
  expect(protokoll.filter((x) => !x.startsWith("h")), "Leiste baute auf einen Befehl um").toEqual([]);
  expect([...new Set(protokoll.filter((x) => x.startsWith("h")))], "Höhe der Leiste").toEqual([`h${Math.round(hoehe)}`]);
  const nachher = await teile(1);
  expect(nachher.boden.platzierung[12] - vorher[0]).toBeGreaterThan(1); // Boden und Deckel gingen mit
  expect(nachher.deckel.platzierung[12] - vorher[1]).toBeCloseTo(nachher.boden.platzierung[12] - vorher[0], 9);
  // Der Zug bleibt stehen: so ist der letzte Schritt nicht die Anlage, und „Parameter ändern“ in E5 legt einen eigenen
  // Schritt an (direkt nach der Anlage ersetzte es deren Schritt – W2b-2, Blenders „Adjust Last Operation“)
});

test("E5 + W2b-3 c: Outliner-Klick, Umschalt+E Breite 120 → beide Teile; Klick auf die schon gewählte Zeile legt keinen Schritt an – EIN Strg+Z", async () => {
  const { boden, deckel } = await teile(1);
  await zeile(boden.id).click();
  await ruhig();
  expect((await szene()).auswahl.objekte).toEqual([boden.id]);
  expect(await rueckgaengigTitel()).toBe("Rückgängig: Auswahl");
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Shift+E"); // Bearbeiten-Einstieg (b): erzeuger.bearbeiten mit den Fragen des Gehäuses
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
  await ruhig();
  await s.seite.keyboard.type("120");
  await enter(); // übernimmt, die Anforderung bleibt offen
  await expect(s.seite.getByTestId("info")).toContainText("Innen 120 × 60 × 40");
  await enter(); // unverändert → fertig
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const t = await pruefen(1, beispielErwartet({ breite: 120 }), false);
  expect([t.boden.id, t.deckel.id]).toEqual([boden.id, deckel.id]); // dieselben Objekte
  const schritt = await rueckgaengigTitel();
  expect(schritt).not.toBe("Rückgängig: Auswahl");
  // Klick auf die schon allein gewählte Zeile: gleiche Auswahl → kein Verlaufsschritt
  await zeile(boden.id).click();
  await ruhig();
  expect(await rueckgaengigTitel()).toBe(schritt);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  await pruefen(1, beispielErwartet({}), false); // ein Druck: beide Teile wieder 100 breit
  expect((await szene()).auswahl.objekte).toEqual([boden.id]);
});

test("E2: „110⇥70⇥40⏎“ → Anforderung bleibt offen, ⏎ → angelegt (77 807,05 mm³)", async () => {
  await gehaeuseStarten();
  await s.seite.keyboard.type("110");
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type("70");
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type("40");
  await enter();
  expect((await szene()).befehl).toBe("erzeuger.gehaeuse");
  await expect(s.seite.getByTestId("info")).toContainText("Innen 110 × 70 × 40");
  expect((await teile(1)).boden).toBeTruthy();
  expect((await szene()).objekte.filter((o) => o.name === "Boden 2")).toHaveLength(0); // noch nichts angelegt
  await enter();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const soll = beispielErwartet({ breite: 110, tiefe: 70 });
  expect(soll.volumen).toBeCloseTo(77_807.05, 2);
  await pruefen(2, soll);
});

test("E3: Öffnung Verschraubung · Rückwand · M16 · „+ neu“ → Info „ST-M16 · Wand 2,5 · handfest“; Esc lässt nichts zurück", async () => {
  const vorher = (await szene()).objekte.length;
  await gehaeuseStarten();
  // „zuletzt benutzt“ aus E2: 110 × 70 × 40 (dieselben Werte noch einmal getippt wären ein Enter = Anlegen)
  await expect(s.seite.getByTestId("info")).toContainText("Innen 110 × 70 × 40");
  await s.seite.getByTestId("wahl-typ-verschraubung").click();
  await ruhig();
  await s.seite.getByTestId("wahl-seite-hinten").click();
  await ruhig();
  await s.seite.getByTestId("liste-teil").click();
  await s.seite.getByTestId("wahl-teil-M16").click();
  await ruhig();
  await s.seite.getByTestId("feld-v").fill("18"); // Mitte 18 über dem Innenboden (F5 §11.2: ST-M16 hinten)
  await s.seite.getByTestId("feld-v").press("Enter");
  await ruhig();
  await s.seite.getByTestId("wahl-oeffnung-neu").click();
  await ruhig();
  await expect(s.seite.getByTestId("info")).toContainText(/ST-M16 · .*Wand 2,5.* · handfest/);
  await s.seite.keyboard.press("Escape");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect((await szene()).objekte.length).toBe(vorher);
});

// F13: mit den Startwerten (0,4er) ist das Kernloch M2,5 maßhaltig → Säulen zum Eindrehen, ohne Bund (früher Bear CHT 1,0:
// Einschmelzmutter mit Bund)
test("E6: Pi-Lochbild → 4 Säulen M2,5 zum Eindrehen (ohne Druckerwahl)", async () => {
  await expect(s.seite.locator('[data-testid^="drucker-wahl"]')).toHaveCount(0);
  await gehaeuseStarten();
  await expect(s.seite.getByTestId("info")).toContainText("Spiel 0,2 mm je Seite");
  await s.seite.getByTestId("wahl-lochbild-pi").click();
  await ruhig();
  await expect(s.seite.getByTestId("info")).toContainText(/Raspberry Pi .*4 Säulen M2,5 Ø6 × 5 eingedreht \(Kernloch Ø2,5\)/);
  await s.seite.keyboard.press("Escape");
  await ruhig();
});

test("E7: Abschnitt „Passung“ eingeklappt; aufgeklappt Spiel 0,2 mit Startwert, 0,3 → Info; keine Gehäuse-Probe mehr", async () => {
  await gehaeuseStarten();
  const klappe = s.seite.getByTestId("abschnitt-klappe-Passung");
  await expect(klappe).toHaveAttribute("aria-expanded", "false");
  await expect(s.seite.getByTestId("feld-spiel")).toHaveCount(0);
  await klappe.click();
  await expect(klappe).toHaveAttribute("aria-expanded", "true");
  await expect(s.seite.getByTestId("startwert-spiel")).toContainText("Startwert 0,2");
  await s.seite.getByTestId("feld-spiel").fill("0,3");
  await s.seite.getByTestId("feld-spiel").press("Enter");
  await ruhig();
  await expect(s.seite.getByTestId("info")).toContainText("Spiel 0,3 mm je Seite");
  await klappe.click(); // wieder zu (gemerkt in den Einstellungen)
  await s.seite.keyboard.press("Escape");
  await ruhig();
  // die Rand-/Eck-Probe gibt es nicht mehr: die Suche findet sie nicht
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("gehäuse-probe");
  await expect(s.seite.getByTestId("befehlssuche")).toBeVisible();
  await expect(s.seite.getByTestId("befehlssuche").locator(".suche-zeile", { hasText: "Gehäuse-Probe" })).toHaveCount(0);
  await s.seite.keyboard.press("Escape");
  await ruhig();
});
