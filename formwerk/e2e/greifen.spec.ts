// Greifen und Verschieben (entwurf/greifen-anforderungen.md) mit echter Maus: Achsen-Pfeil ziehen (1-mm-Raster),
// Umschalt = Präzision (feiner, 0,1 mm), Körper direkt ziehen, Esc bricht ab, Vereinen per Ein-Klick-Vorschlag,
// Zahl tippen während des Ziehens (exakter Abstand in den Feldern X/Y/Z; nach dem Tippen übernimmt erst Enter oder ein
// Klick, nicht das Loslassen – greifen-synthese §3.4, E5).
// W2-6 (Gr3/Gr4, greifen-synthese §6 E1–E9, E12, E13): Ziehen läuft als Befehl transform.ziehen – ein Schritt samt
// Auswahl, Esc/Rechtsklick lassen nichts zurück, Strg+Z bei gehaltener Maus nimmt nichts zurück, Ansicht-Tasten
// starten während des Zugs nichts, flacher Blick zieht in der senkrechten Achsebene (Vorne: X/Z), Griff-Klick ohne Zug
// = Zahleneingabe, G folgt der Maus, Umschalt+D dupliziert und folgt, c zieht eine Kopie; Leistung bei 50 Körpern.
// A1 (W1-8, greifen-synthese §6 E1/E11/Gr7): Hover meint den ganzen Körper ohne Puffer-Upload (echter Renderer,
// 1000 Flächen – 5000 misst greifen-test.ts an KoerperFaerbung; ein 5000-Flächen-STEP bräuchte im Import Minuten),
// Umriss am Zylinder, F passt auf die Auswahl ein, Taste 1 macht aus Flächen den Körper, D und der Druck-Check-Knopf
// legen aufs Bett. Liest `szene().ansicht` (Ansicht2.diagnose über die Testschnittstelle).
import { expect, test } from "@playwright/test";
import { zeitGrenze } from "../scripts/zeitbudget.ts";
import { appStarten, fw, klassisch, lagebericht, type Sitzung } from "./app.ts";

let s: Sitzung;
type V3 = [number, number, number];
type Diagnose = {
  modus: string;
  hover: { objekt: string; art: "ganz" | "flaeche" | "kante"; tag?: number } | null;
  getoent: Record<string, "hover" | "auswahl">;
  cursor: string;
  farbUploads: number;
  umriss: { aktiv: boolean; hover: number; auswahl: number; bilder: number; gpuMs: number | null };
  gizmo: boolean;
  zug: { anzahl: number; median: number; p95: number; max: number; laeuft: boolean };
  vorschau: { anzahl: number; matrizen: number[][]; stile: string[]; ausgeblendet: string[] };
};
type Szene = { objekte: { id: string; art: string; handle: number | null; platzierung: number[] }[]; auswahl: { objekte: string[]; teile: { objekt: string; art: string; tag: number }[] }; befehl: string | null; hinweis: string | null; modus: string; gizmo: Record<string, V3> | null; ansicht?: Diagnose | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const koerper = async () => (await szene()).objekte.filter((o) => o.art === "koerper");
// Lage der Ecke (0, 0, 0) der Grundfläche: die Quader hier sind 20 × 20 – als Erzeuger (F13 A3) liegen sie im Rahmen
// ihrer Grundflächen-Mitte, lokal also (−10, −10, 0)
const lage = async (id: string) => {
  const m = (await szene()).objekte.find((o) => o.id === id)!.platzierung;
  return [0, 1, 2].map((i) => m[12 + i] - 10 * m[i] - 10 * m[4 + i] + 0);
};
const hud = () => s.seite.locator(".zug-hud");
// Zahl am Cursor („X +10,4 mm  · fein“ → 10,4)
const hudZahl = async () => {
  const t = (await hud().textContent()) ?? "";
  return Number((/[+−][\d.,]+/.exec(t)?.[0] ?? "NaN").replace("−", "-").replace(/\./g, "").replace(",", "."));
};
// Bezugspunkt des Gizmos in X (gizmo.y liegt über dem Ursprung): zeigt, wo die ANZEIGE den Körper hat
const gizmoX = async () => (await szene()).gizmo!.y[0];

async function quader(x: number, y: number) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("quader");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  const p = await bild([x, y, 0]);
  await s.seite.mouse.move(p.x + 2, p.y + 2);
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await s.seite.keyboard.type("20");
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type("20");
  await s.seite.keyboard.press("Enter");
  await s.seite.keyboard.type("10");
  await s.seite.keyboard.press("Enter");
  await ruhig();
}

// Am Griff `art` packen und um `px` Bildschirmpunkte entlang der Bildrichtung von Welt-+X ziehen
// Greifer lesen: er entsteht und wandert erst mit dem nächsten Bild (gizmoAktualisieren läuft je Frame) – darauf warten
// statt einmal lesen. `ruhig()` wartet seit 1.1.1 selbst zwei Bilder ab (Testschnittstelle untaetig).
async function greifer() {
  await expect.poll(async () => !!(await szene()).gizmo).toBe(true).catch(async (e) => {
    throw new Error(`kein Greifer sichtbar – ${await lagebericht(s.seite)}`, { cause: e });
  });
  return (await szene()).gizmo!;
}
async function amGriffZiehen(art: string, px: number, vorLoslassen?: () => Promise<void>) {
  const g = await greifer();
  const a = await bild(g[art]);
  const b = await bild([g[art][0] + 10, g[art][1], g[art][2]]);
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  const r = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= 10; i++) await s.seite.mouse.move(a.x + (r.x * px * i) / 10, a.y + (r.y * px * i) / 10);
  if (vorLoslassen) await vorLoslassen();
  await s.seite.mouse.up();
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

// Die Tests bis zu den Kurvenzügen bauen aufeinander auf (der Quader aus dem ersten Test, später der vereinte Körper):
// als Reihe – scheitert einer, laufen die übrigen nicht in einer frischen App ohne Körper ins Leere (CI, 1.1.1: ein
// Fehler zog elf Folgefehler nach sich), und ein Wiederholungslauf beginnt wieder beim ersten.
test.describe.serial("ein Quader, Schritt für Schritt", () => {
  test("gewählter Körper zeigt Achsen-Pfeile; X-Pfeil ziehen verschiebt nur in X, auf ganze mm", async () => {
    await quader(0, 0);
    const [k] = await koerper();
    expect((await szene()).auswahl.objekte).toEqual([k.id]);
    await expect.poll(async () => (await szene()).gizmo).not.toBeNull();
    await amGriffZiehen("x", 80);
    const [x, y, z] = await lage(k.id);
    expect(x).toBeGreaterThan(3);
    expect(Math.abs(x - Math.round(x))).toBeLessThan(1e-9);
    expect(y).toBe(0);
    expect(z).toBe(0);
    // ein Zug = ein Rückgängig-Schritt
    await s.seite.keyboard.press("Control+z");
    await ruhig();
    expect(await lage(k.id)).toEqual([0, 0, 0]);
    await s.seite.keyboard.press("Control+y");
    await ruhig();
    expect((await lage(k.id))[0]).toBeCloseTo(x, 9);
  });

  test("Umschalt beim Ziehen = Präzision: viel kleinerer Weg, 0,1-mm-Schritte", async () => {
    const [k] = await koerper();
    const vorher = (await lage(k.id))[0];
    const g = await greifer();
    const a = await bild(g.x);
    const b = await bild([g.x[0] + 10, g.x[1], g.x[2]]);
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    await s.seite.mouse.move(a.x, a.y);
    await s.seite.mouse.down();
    await s.seite.keyboard.down("Shift");
    for (let i = 1; i <= 10; i++) await s.seite.mouse.move(a.x + ((b.x - a.x) / l) * 8 * i, a.y + ((b.y - a.y) / l) * 8 * i);
    await expect(s.seite.locator(".zug-hud")).toContainText("fein");
    await s.seite.mouse.up();
    await s.seite.keyboard.up("Shift");
    await ruhig();
    const d = (await lage(k.id))[0] - vorher;
    expect(d, `fein gezogen ab Bildpunkt ${JSON.stringify(a)} – ${await lagebericht(s.seite, { griffX: g.x })}`).toBeGreaterThan(0);
    expect(Math.abs(d * 10 - Math.round(d * 10))).toBeLessThan(1e-6); // 0,1-mm-Raster
    // Gegenprobe: dieselbe Mausstrecke ohne Umschalt ergibt etwa das Zehnfache
    const vor2 = (await lage(k.id))[0];
    await amGriffZiehen("x", 80);
    const d2 = (await lage(k.id))[0] - vor2;
    expect(d2).toBeGreaterThan(d * 8); // ab dem Drücken 1/10 – auch die erste Strecke nach dem Umschalten
  });

  test("Esc während des Ziehens bricht ab, nichts ändert sich", async () => {
    const [k] = await koerper();
    const vorher = await lage(k.id);
    await amGriffZiehen("y", 60, async () => {
      await s.seite.keyboard.press("Escape");
    });
    expect(await lage(k.id)).toEqual(vorher);
    expect((await szene()).auswahl.objekte).toEqual([k.id]); // Esc hob nicht die Auswahl auf
  });

  test("Körper direkt anfassen und ziehen (ohne Pfeile, Iso): bewegt sich auf der Bettebene, oben gegriffen bleibt die Höhe (E3)", async () => {
    // Nach dem ersten Körper rastet die Kamera waagrecht ein (camera-controls fitToBox) – dort zöge der Körper in der
    // senkrechten Achsebene (E9). Iso: waagrechte Zugebene durch den Greifpunkt auf der Oberseite.
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Control+0");
    await ruhig();
    const [k] = await koerper();
    const [x0, y0, z0] = await lage(k.id);
    // Am Rand der Oberseite packen – in der Mitte liegt der Z-Pfeil, der hat Vorrang
    const mitte = await bild([x0 + 3, y0 + 3, 10]);
    await s.seite.mouse.move(mitte.x, mitte.y);
    await s.seite.mouse.down();
    for (let i = 1; i <= 10; i++) await s.seite.mouse.move(mitte.x + 6 * i, mitte.y + 3 * i);
    await s.seite.mouse.up();
    await ruhig();
    const [x1, y1, z1] = await lage(k.id);
    expect(Math.hypot(x1 - x0, y1 - y0)).toBeGreaterThan(3);
    expect(z1).toBe(z0);
    await s.seite.screenshot({ path: ".e2e-ergebnisse/greifen.png" });
  });

  test("zwei Körper wählen → Vorschlag „Vereinen“ → ein Körper", async () => {
    const [k] = await koerper();
    const [x, y] = await lage(k.id);
    await quader(x + 30, y); // daneben auf dem Bett (Vereinen geht auch ohne Überlappung: ein Körper)
    const zwei = await koerper();
    expect(zwei).toHaveLength(2);
    // beide ins Bild holen (Pos1 = alles zeigen), dann ersten per Klick wählen, zweiten mit Umschalt dazu
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Home");
    await ruhig();
    const p1 = await bild([x + 4, y + 16, 10]);
    await s.seite.mouse.click(p1.x, p1.y);
    const p2 = await bild([x + 46, y + 16, 10]);
    await s.seite.keyboard.down("Shift");
    await s.seite.mouse.click(p2.x, p2.y);
    await s.seite.keyboard.up("Shift");
    await expect.poll(async () => (await szene()).auswahl.objekte.length).toBe(2);
    await s.seite.evaluate(() => window.__fw!.anordnungSetzen("klassisch")); // Kontextleiste statt Band-Hervorhebung
    await s.seite.locator(".befehlsleiste .vorschlag", { hasText: "Vereinen" }).click();
    await ruhig();
    await expect.poll(async () => (await koerper()).length).toBe(1);
  });

  // ── Funde der Prüfung vom 19.10.2026 ─────────────────────────────────────

  test("Strg+Z bei gehaltener Maus nimmt nichts zurück (E8), der Zug läuft weiter; nach dem Loslassen gehen Strg+Z/Strg+Y wie gewohnt", async () => {
    const [k] = await koerper();
    const x0 = (await lage(k.id))[0];
    await amGriffZiehen("x", 60);
    const x1 = (await lage(k.id))[0];
    expect(x1).toBeGreaterThan(x0);
    const titel = await s.seite.getByTestId("rueckgaengig").getAttribute("title");
    await amGriffZiehen("x", 60, async () => {
      await s.seite.keyboard.press("Control+z");
      await s.seite.waitForTimeout(100);
      expect((await szene()).befehl).toBe("transform.ziehen"); // kein Rückgängig, der Zug läuft
      expect(await s.seite.getByTestId("rueckgaengig").getAttribute("title")).toBe(titel);
      await s.seite.keyboard.press("Escape");
      await expect(hud()).toBeHidden();
    });
    expect((await lage(k.id))[0]).toBeCloseTo(x1, 9); // der erste Zug steht noch
    await s.seite.keyboard.press("Control+z");
    await ruhig();
    expect((await lage(k.id))[0]).toBeCloseTo(x0, 9);
    expect((await szene()).auswahl.objekte).toEqual([k.id]);
    await s.seite.keyboard.press("Control+y");
    await ruhig();
    expect((await lage(k.id))[0]).toBeCloseTo(x1, 9);
  });

  test("Ansicht-Tasten während des Ziehens (g, Pos1) starten nichts: der Zug läuft weiter und übernimmt beim Loslassen", async () => {
    const [k] = await koerper();
    const vorher = await lage(k.id);
    const modus = (await szene()).modus;
    await amGriffZiehen("x", 60, async () => {
      for (const t of ["g", "Home"]) await s.seite.keyboard.press(t);
      await s.seite.waitForTimeout(100);
      expect((await szene()).befehl).toBe("transform.ziehen");
      await expect(hud()).toBeVisible();
    });
    expect((await szene()).befehl).toBeNull();
    expect((await szene()).modus).toBe(modus);
    expect((await lage(k.id))[0]).toBeGreaterThan(vorher[0]);
    expect((await szene()).auswahl.objekte).toEqual([k.id]);
  });

  test("pointercancel oder Fokusverlust während des Ziehens: verworfen, Weiterbewegen mit gedrückter Taste verschiebt nichts", async () => {
    const [k] = await koerper();
    const vorher = await lage(k.id);
    const g0 = await gizmoX();
    for (const ereignis of ["pointercancel", "blur"]) {
      const g = (await szene()).gizmo!;
      const a = await bild(g.x);
      const b = await bild([g.x[0] + 10, g.x[1], g.x[2]]);
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      const r = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
      await s.seite.evaluate(() => {
        const el = document.querySelector(".ansicht2-canvas")!;
        el.addEventListener("pointerdown", (e) => ((window as unknown as { __zeiger: number }).__zeiger = (e as PointerEvent).pointerId), { once: true });
      });
      await s.seite.mouse.move(a.x, a.y);
      await s.seite.mouse.down();
      for (let i = 1; i <= 5; i++) await s.seite.mouse.move(a.x + r.x * 8 * i, a.y + r.y * 8 * i);
      await expect(hud()).toBeVisible();
      await s.seite.evaluate((ereignis) => {
        const id = (window as unknown as { __zeiger: number }).__zeiger;
        if (ereignis === "blur") window.dispatchEvent(new Event("blur"));
        else document.querySelector(".ansicht2-canvas")!.dispatchEvent(new PointerEvent("pointercancel", { pointerId: id, bubbles: true, pointerType: "mouse" }));
      }, ereignis);
      await expect(hud()).toBeHidden();
      await expect.poll(gizmoX).toBeCloseTo(g0, 6);
      for (let i = 6; i <= 10; i++) await s.seite.mouse.move(a.x + r.x * 8 * i, a.y + r.y * 8 * i);
      await expect(hud()).toBeHidden();
      await expect.poll(gizmoX).toBeCloseTo(g0, 6);
      await s.seite.mouse.up();
      await ruhig();
      expect(await lage(k.id)).toEqual(vorher);
      expect((await szene()).auswahl.objekte).toEqual([k.id]); // Loslassen war kein Klick
    }
  });

  test("Umschalt drücken und loslassen mitten im Zug: kein Sprung, „fein“ sofort sichtbar", async () => {
    const [k] = await koerper();
    const x0 = (await lage(k.id))[0];
    const g = (await szene()).gizmo!;
    const a = await bild(g.x);
    const b = await bild([g.x[0] + 10, g.x[1], g.x[2]]);
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    const r = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    await s.seite.mouse.move(a.x, a.y);
    await s.seite.mouse.down();
    for (let i = 1; i <= 10; i++) await s.seite.mouse.move(a.x + r.x * 9.3 * i, a.y + r.y * 9.3 * i); // krummer Rohwert
    const p = { x: a.x + r.x * 93, y: a.y + r.y * 93 };
    const grob = await hudZahl();
    expect(grob).toBeGreaterThan(2);
    await s.seite.keyboard.down("Shift");
    await expect(hud()).toContainText("fein"); // ohne Mausbewegung
    expect(await hudZahl()).toBe(grob);
    await s.seite.mouse.move(p.x - r.y, p.y + r.x); // 1 px quer zur Achse
    expect(await hudZahl()).toBe(grob);
    await s.seite.keyboard.up("Shift");
    await expect(hud()).not.toContainText("fein");
    expect(await hudZahl()).toBe(grob);
    await s.seite.mouse.move(p.x, p.y);
    expect(await hudZahl()).toBe(grob);
    await s.seite.mouse.up();
    await ruhig();
    expect((await lage(k.id))[0] - x0).toBeCloseTo(grob, 9);
  });

  // ── Zahl tippen während des Ziehens (greifen-anforderungen.md, Pflicht) ───────────────────────────────────

  // Griff packen und ein Stück ziehen, ohne loszulassen (Rückgabe: Bildrichtung von Welt-+X)
  async function packen(art: string) {
    const g = (await szene()).gizmo!;
    const a = await bild(g[art]);
    const b = await bild([g[art][0] + 10, g[art][1], g[art][2]]);
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    const r = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    await s.seite.mouse.move(a.x, a.y);
    await s.seite.mouse.down();
    for (let i = 1; i <= 5; i++) await s.seite.mouse.move(a.x + r.x * 9 * i, a.y + r.y * 9 * i);
    await expect(hud()).toBeVisible();
    return { a, r };
  }
  const differenz = async (id: string, vorher: number[]) => (await lage(id)).map((v, i) => Math.round((v - vorher[i]) * 1e9) / 1e9 + 0);

  test("X-Pfeil ziehen, „12,5“ tippen, Enter → genau 12,5 mm, ein Rückgängig-Schritt; „2“ wechselt dabei nicht den Auswahlmodus", async () => {
    const [k] = await koerper();
    const vorher = await lage(k.id);
    const g0 = await gizmoX();
    expect((await szene()).modus).toBe("koerper");
    const { a, r } = await packen("x");
    // „2“ ginge an der Belegung vorbei sonst in den Flächen-Modus
    await s.seite.keyboard.type("2");
    expect((await szene()).modus).toBe("koerper");
    await expect(hud()).toHaveText(/^X 2 mm/);
    await s.seite.keyboard.press("Backspace");
    await s.seite.keyboard.type("12,5");
    await expect(hud()).toContainText("12,5 mm");
    await expect(hud()).toHaveClass(/getippt/);
    // Getipptes ersetzt die Maus: weiterziehen ändert nichts, die Anzeige folgt der Zahl
    await s.seite.mouse.move(a.x + r.x * 140, a.y + r.y * 140);
    await expect(hud()).toHaveText(/^X 12,5 mm/);
    await expect.poll(gizmoX).toBeCloseTo(g0 + 12.5, 6); // die Anzeige steht schon dort
    await s.seite.keyboard.press("Enter");
    await expect(hud()).toBeHidden();
    await s.seite.mouse.up(); // Loslassen nach Enter: kein Klick, keine zweite Übernahme
    await ruhig();
    expect(await differenz(k.id, vorher)).toEqual([12.5, 0, 0]);
    expect((await szene()).modus).toBe("koerper");
    expect((await szene()).auswahl.objekte).toEqual([k.id]);
    await expect(s.seite.getByTestId("rueckgaengig")).toHaveAttribute("title", "Rückgängig: Verschieben 12.5 / 0 / 0");
    await s.seite.keyboard.press("Control+z");
    await ruhig();
    expect(await lage(k.id)).toEqual(vorher);
    await s.seite.keyboard.press("Control+y");
    await ruhig();
    expect(await differenz(k.id, vorher)).toEqual([12.5, 0, 0]);
  });

  test("Ebenen-Griff XY: „59⌫ ⇥ -3“ in den Feldern X/Y; Loslassen nach dem Tippen bleibt offen (E5), Enter übernimmt (5, −3, 0); getippt und Esc: nichts übernommen", async () => {
    const [k] = await koerper();
    const vorher = await lage(k.id);
    // Iso: die XY-Ebene ist greifbar (von vorn sähe man sie von der Kante – dann wäre sie ausgeblendet)
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Control+0");
    await ruhig();
    await packen("xy");
    await s.seite.keyboard.type("59");
    await s.seite.keyboard.press("Backspace");
    await s.seite.keyboard.press("Tab");
    await s.seite.keyboard.type("-3");
    await expect(hud()).toHaveText(/^X 5 mm {2}Y −3 mm/);
    await expect(s.seite.getByTestId("feld-X")).toHaveValue("5");
    await expect(s.seite.getByTestId("feld-Y")).toHaveValue("-3");
    await s.seite.mouse.up();
    await s.seite.waitForTimeout(150);
    expect((await szene()).befehl).toBe("transform.ziehen"); // nach dem Tippen wartet das Loslassen auf Enter
    expect(await lage(k.id)).toEqual(vorher);
    await s.seite.keyboard.press("Enter");
    await ruhig();
    expect((await szene()).befehl).toBeNull();
    expect(await differenz(k.id, vorher)).toEqual([5, -3, 0]);
    expect((await szene()).auswahl.objekte).toEqual([k.id]);

    const nachher = await lage(k.id);
    await packen("x");
    await s.seite.keyboard.type("40");
    await expect(hud()).toHaveText(/^X 40 mm/);
    await s.seite.keyboard.press("Escape");
    await expect(hud()).toBeHidden();
    await s.seite.mouse.up();
    await ruhig();
    expect(await lage(k.id)).toEqual(nachher);
    expect((await szene()).auswahl.objekte).toEqual([k.id]); // Esc hob nicht die Auswahl auf
  });

  test("Ansicht „Oben“: Klick auf die Gizmo-Mitte (Z-Pfeil zeigt zur Kamera) springt nicht zur Kamera", async () => {
    const [k] = await koerper();
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Control+7");
    // Kamerafahrt abwarten: Bildlage des Gizmos steht still
    let alt = { x: NaN, y: NaN };
    await expect
      .poll(async () => {
        const p = await bild((await szene()).gizmo!.z);
        const ruhend = Math.hypot(p.x - alt.x, p.y - alt.y) < 0.01;
        alt = p;
        return ruhend;
      }, { intervals: [200] })
      .toBe(true);
    const vorher = await lage(k.id);
    const p = await bild((await szene()).gizmo!.z);
    await s.seite.mouse.move(p.x, p.y);
    await s.seite.mouse.down();
    for (let i = 1; i <= 5; i++) await s.seite.mouse.move(p.x + i, p.y + i);
    await s.seite.mouse.up();
    await ruhig();
    const nach = await lage(k.id);
    expect(nach[2]).toBe(vorher[2]);
    expect(Math.hypot(nach[0] - vorher[0], nach[1] - vorher[1])).toBeLessThan(10);
  });

  test("Kurvenzüge bei langsamem Kern: Folgezüge kommen an, Rückgängig verwirft den wartenden, Anzeige = Szene", async () => {
    // Einbacken künstlich verzögern – window.__fw.kern ist der rohe Kern hinter zustand.k()
    const verzoegern = (ms: number) =>
      s.seite.evaluate((ms) => {
        const k = window.__fw!.kern!;
        type Roh = (art: string, daten: unknown, opt?: unknown) => Promise<unknown>;
        const w = window as unknown as { __einbackenMs: number; __anfrage?: Roh };
        if (!w.__anfrage) {
          const roh = (w.__anfrage = k.anfrage.bind(k) as unknown as Roh);
          const verzoegert: Roh = (art, daten, opt) =>
            art === "einbacken" && w.__einbackenMs > 0 ? new Promise((r) => setTimeout(r, w.__einbackenMs)).then(() => roh(art, daten, opt)) : roh(art, daten, opt);
          k.anfrage = verzoegert as unknown as typeof k.anfrage;
        }
        w.__einbackenMs = ms;
      }, ms);
    const info = (h: number | null) => s.seite.evaluate((h) => window.__fw!.kern!.anfrage("info", { handle: h! }), h);
    const kurvenHandle = async () => (await szene()).objekte.find((o) => o.art === "kurve")!.handle;
    const kurveMitteX = async () => {
      const i = await info(await kurvenHandle());
      return (i.min[0] + i.max[0]) / 2;
    };
    // Gizmo-X packen und ziehen, ohne auf den Kern zu warten; liefert die Zahl am Cursor
    const ziehen = async (px: number, loslassen = true) => {
      const g = (await szene()).gizmo!;
      const a = await bild(g.x);
      const b = await bild([g.x[0] + 10, g.x[1], g.x[2]]);
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      await s.seite.mouse.move(a.x, a.y);
      await s.seite.mouse.down();
      for (let i = 1; i <= 10; i++) await s.seite.mouse.move(a.x + ((b.x - a.x) / l) * px * i / 10, a.y + ((b.y - a.y) / l) * px * i / 10);
      const d = await hudZahl();
      if (loslassen) await s.seite.mouse.up();
      return d;
    };
    // Rechteck neben dem Körper (Iso, etwas herausgezoomt)
    const [k] = await koerper();
    const kb = await info(k.handle);
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Control+0");
    await ruhig();
    for (let i = 0; i < 4; i++) await s.seite.mouse.wheel(0, 400);
    await ruhig();
    // F11 B1: Zeichnungen sind Skizzen (sie wandern ohne Einbacken) – das Einbacken prüft eine freie Kurve wie aus
    // einem Import, gewählt
    const x00 = kb.min[0] - 40, y00 = kb.min[1];
    const r = await s.seite.evaluate(([x, y]) => window.__fwBearbeiten!.aufbau(async (k, h) => {
      const kurve = (await k.kern.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[x, y, 0], [x + 20, y, 0], [x + 20, y + 10, 0], [x, y + 10, 0]] } })).kurve;
      k.belegen(kurve);
      const sz = h.mitObjekt(k.zustand().szene, { id: "freie-kurve", art: "kurve", name: "Rechteck 1", handle: kurve, ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, platzierung: [...h.EINS], sichtbar: true, gesperrt: false });
      k.uebernehmen("Freie Kurve", { szene: sz, auswahl: { objekte: ["freie-kurve"], teile: [] } });
    }), [x00, y00]);
    expect(r.status).toBe("fertig");
    await ruhig();
    await expect.poll(async () => (await szene()).gizmo).not.toBeNull(); // Kurve gewählt
    const x0 = await kurveMitteX();
    await verzoegern(1500);
    try {
      // 1. Zweiter Zug beginnt, bevor der erste eingebacken ist, und endet danach: läuft auf dem Ergebnis weiter
      const h0 = await kurvenHandle();
      const d1 = await ziehen(60);
      const d2 = await ziehen(40, false);
      await expect.poll(kurvenHandle).not.toBe(h0);
      await s.seite.waitForTimeout(100); // neues Netz angekommen
      await expect(hud()).toBeVisible();
      await s.seite.mouse.up();
      await ruhig();
      const x2 = await kurveMitteX();
      expect(x2 - x0).toBeCloseTo(d1 + d2, 6);
      await expect.poll(gizmoX).toBeCloseTo(x2, 3);
      // 2. Zwei Züge ganz vor dem ersten Ergebnis: beide kommen an, je ein Schritt
      const d3 = await ziehen(30);
      const d4 = await ziehen(30);
      await ruhig();
      const x4 = await kurveMitteX();
      expect(x4 - x2).toBeCloseTo(d3 + d4, 6);
      await expect.poll(gizmoX).toBeCloseTo(x4, 3);
      // 3. Rückgängig, während ein Zug einbackt: der Zug verfällt, die Anzeige folgt der Szene, Wiederholen bleibt
      await ziehen(30);
      await s.seite.keyboard.press("Control+z");
      await ruhig();
      expect(await kurveMitteX()).toBeCloseTo(x2 + d3, 6);
      await expect.poll(gizmoX).toBeCloseTo(x2 + d3, 3);
      await s.seite.keyboard.press("Control+y");
      await ruhig();
      expect(await kurveMitteX()).toBeCloseTo(x4, 6);
      await expect.poll(gizmoX).toBeCloseTo(x4, 3);
    } finally {
      await verzoegern(0);
    }
  });
});

// ── A1 (W1-8): Hervorhebung, Umriss, F, Taste 1, Aufs Bett ─────────────────
const diagnose = async () => {
  const d = (await szene()).ansicht;
  expect(d, "Testschnittstelle ohne ansicht (Patch-Zeile anmelden2.ts)").toBeTruthy();
  return d!;
};
// Maus auf einen Weltpunkt (mit kleinem Umweg, damit sicher ein pointermove ankommt)
async function zeigen(p: V3) {
  const b = await bild(p);
  await s.seite.mouse.move(b.x + 1, b.y + 1);
  await s.seite.mouse.move(b.x, b.y);
}
async function zylinder(r: number, h: number) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("zylinder");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.zylinder");
  const p = await bild([0, 0, 0]);
  await s.seite.mouse.move(p.x + 2, p.y + 2);
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await expect.poll(async () => (await szene()).hinweis).toContain("Radius");
  await s.seite.keyboard.type(String(r));
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).hinweis).not.toContain("Radius");
  await s.seite.keyboard.type(String(h));
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
}
async function neueSzene() {
  await s.seite.locator(".ansicht2-canvas").hover();
  // Strg+N öffnet seit F0-4 das Startfenster: „Leer“, ungespeicherte Arbeit verwerfen
  await s.seite.keyboard.press("Control+n");
  await s.seite.getByTestId("start-vorlage-leer").click();
  const nachfrage = s.seite.getByTestId("nachfrage-verwerfen");
  if (await nachfrage.isVisible().catch(() => false)) await nachfrage.click();
  else await nachfrage.click({ timeout: 2000 }).catch(() => {});
  await expect(s.seite.getByTestId("startfenster")).toHaveCount(0);
  await expect.poll(async () => (await szene()).objekte.length).toBe(0);
  await ruhig();
}

test("A1 E1: Hover im Körper-Modus meint den ganzen Körper – Seitenflächen und Oberseite gleich, Cursor grab; Modus 2 → Fläche", async () => {
  await neueSzene();
  await quader(0, 0);
  const [k] = await koerper();
  await s.seite.keyboard.press("Escape"); // Auswahl aufheben: nur der Hover tönt
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([]);
  for (const p of [[10, 0, 5], [10, 10, 10], [20, 10, 5]] as V3[]) {
    await zeigen(p);
    await expect.poll(async () => (await diagnose()).hover).toEqual({ objekt: k.id, art: "ganz" });
    const d = await diagnose();
    expect(d.cursor).toBe("grab");
    expect(d.getoent).toEqual({ [k.id]: "hover" });
    expect(d.umriss).toMatchObject({ aktiv: true, hover: 1, auswahl: 0 });
  }
  await s.seite.keyboard.press("2");
  await zeigen([10, 10, 10]);
  await expect.poll(async () => (await diagnose()).hover?.art).toBe("flaeche");
  const f = await diagnose();
  expect(f.cursor).toBe(""); // im Flächen-Modus wird nicht gezogen
  expect(f.getoent).toEqual({});
  expect(f.umriss.aktiv).toBe(false);
  await s.seite.keyboard.press("1");
  await zeigen([10, 10, 10]);
  await expect.poll(async () => (await diagnose()).hover?.art).toBe("ganz");
  // ins Leere: kein Hover, kein Ton, kein Umriss
  const box = (await s.seite.locator(".ansicht2-canvas").boundingBox())!;
  await s.seite.mouse.move(box.x + 30, box.y + 30);
  await expect.poll(async () => (await diagnose()).hover).toBeNull();
  await expect.poll(async () => (await diagnose()).umriss.aktiv).toBe(false);
  expect((await diagnose()).getoent).toEqual({});
});

test("A1: Hover über einen Körper mit 1000 Flächen lädt keinen Farbpuffer hoch – im Flächen-Modus nur bei Flächenwechsel", async () => {
  test.setTimeout(120_000);
  const vorher = (await szene()).objekte.length;
  // Prisma mit 1000 Seitenflächen: Polygon im Kern hochziehen, als STEP über den Import in die Szene
  await s.seite.evaluate(async () => {
    const k = window.__fw!.kern!;
    const n = 1000, r = 15;
    const punkte = Array.from({ length: n }, (_, i): [number, number, number] => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), 0]);
    const { kurve } = await k.anfrage("kurve", { def: { art: "polylinie", punkte, geschlossen: true } });
    const { regionen } = await k.anfrage("regionen", { ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [kurve] });
    const { koerper } = await k.anfrage("hochziehen", { profil: regionen[0], hoehe: 10 });
    const { daten } = await k.anfrage("exportieren", { format: "step", handles: [koerper] });
    window.__fwImportVorgeben!("prisma1000.step", daten);
  });
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+i");
  await expect.poll(async () => (await szene()).objekte.length, { timeout: 90_000 }).toBe(vorher + 1);
  await ruhig();
  const o = (await szene()).objekte[vorher];
  const info = (await s.seite.evaluate((h) => window.__fw!.kern!.anfrage("info", { handle: h }), o.handle!)) as { flaechen: unknown[] };
  expect(info.flaechen.length).toBe(1002);
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Home");
  await ruhig();
  const t = o.platzierung.slice(12, 15);
  const seite = (grad: number): V3 => [t[0] + 15 * Math.cos((grad * Math.PI) / 180), t[1] + 15 * Math.sin((grad * Math.PI) / 180), t[2] + 5];
  await zeigen(seite(-45));
  await expect.poll(async () => (await diagnose()).hover).toEqual({ objekt: o.id, art: "ganz" });
  const u0 = (await diagnose()).farbUploads;
  const b0 = (await diagnose()).umriss.bilder;
  for (let g = -80; g <= -10; g += 7) {
    await zeigen(seite(g)); // je Stelle eine andere der 1000 Flächen
    await expect.poll(async () => (await diagnose()).umriss.bilder).toBeGreaterThan(b0); // mindestens ein Bild gezeichnet
    expect((await diagnose()).hover).toEqual({ objekt: o.id, art: "ganz" });
  }
  expect((await diagnose()).farbUploads).toBe(u0);
  // Gegenprobe: der Zähler zählt echte Uploads – im Flächen-Modus lädt jeder Flächenwechsel (nur die Bereiche)
  await s.seite.keyboard.press("2");
  const flaechen = new Set<number>();
  for (let g = -80; g <= -10; g += 7) {
    await zeigen(seite(g));
    await expect.poll(async () => (await diagnose()).hover?.art).toBe("flaeche");
    flaechen.add((await diagnose()).hover!.tag!);
  }
  expect(flaechen.size).toBeGreaterThan(5);
  await expect.poll(async () => (await diagnose()).farbUploads).toBeGreaterThan(u0);
  await s.seite.keyboard.press("1");
  console.log(`Leistung (SwiftShader, nur protokolliert): ${JSON.stringify(await fw(s.seite, (f) => f.leistung().bildMs))}`);
});

test("A1 Gr7: Umriss am gehoverten Zylinder – außerhalb der Silhouette liegen Pixel in der Umrissfarbe, ohne Hover nicht", async () => {
  await neueSzene();
  await zylinder(12, 30);
  const [z] = await koerper();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Home");
  await ruhig();
  const leinwand = s.seite.locator(".ansicht2-canvas");
  const box = (await leinwand.boundingBox())!;
  await s.seite.mouse.move(box.x + 20, box.y + 20);
  await expect.poll(async () => (await diagnose()).umriss.aktiv).toBe(false);
  const ohne = await leinwand.screenshot();
  await zeigen([0, 0, 15]);
  await expect.poll(async () => (await diagnose()).umriss).toMatchObject({ aktiv: true, hover: 1, auswahl: 0 });
  await s.seite.waitForTimeout(100);
  const mit = await leinwand.screenshot();
  // Zeilen um die halbe Höhe: links und rechts der Mantel-Silhouette (dort ist keine B-Rep-Kante, nur der Umriss). Die
  // Silhouette kommt aus der Projektion des Mantels (r 12 auf halber Höhe) – seit F13 A1 liegt ein Raster statt des
  // dunklen Betts dahinter, die Helligkeit trennt Körper und Grund nicht mehr
  const mitte = await bild([0, 0, 15]);
  const zeilen = [-6, -3, 0, 3, 6].map((d) => Math.round(mitte.y - box.y + d));
  const umfang = await Promise.all(Array.from({ length: 72 }, (_, i) => bild([12 * Math.cos((i * Math.PI) / 36), 12 * Math.sin((i * Math.PI) / 36), 15])));
  const silhouette = { l: Math.floor(Math.min(...umfang.map((p) => p.x)) - box.x), r: Math.ceil(Math.max(...umfang.map((p) => p.x)) - box.x) };
  // Umrissfarbe = Hover-Token der Farbwelt (Runde 2: #afafde, Violett: #c084fc)
  const farbe = await s.seite.evaluate(() => {
    const h = getComputedStyle(document.documentElement).getPropertyValue("--ansicht-hover").trim() || getComputedStyle(document.documentElement).getPropertyValue("--accent-hi").trim();
    return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  });
  const befund = await s.seite.evaluate(
    async ({ ohne, mit, zeilen, silhouette, farbe }) => {
      const pixel = async (b64: string) => {
        const bild = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(bild.width, bild.height);
        const ctx = c.getContext("2d")!;
        ctx.drawImage(bild, 0, 0);
        return { d: ctx.getImageData(0, 0, bild.width, bild.height).data, w: bild.width };
      };
      const a = await pixel(ohne), b = await pixel(mit);
      // außerhalb der Silhouette: im Bild mit Hover Umrissfarbe, ohne Hover nicht
      const umriss = (d: Uint8ClampedArray, i: number) => Math.abs(d[i] - farbe[0]) < 40 && Math.abs(d[i + 1] - farbe[1]) < 40 && Math.abs(d[i + 2] - farbe[2]) < 40;
      return zeilen.map((y) => {
        const { l, r } = silhouette;
        const aussen = (d: Uint8ClampedArray, von: number, schritt: number) => [0, 1, 2, 3, 4, 5, 6].filter((k) => umriss(d, (y * a.w + von + schritt * k) * 4)).length;
        return { l, r, links: l > 7 ? aussen(b.d, l, -1) - aussen(a.d, l, -1) : 0, rechts: r < a.w - 8 ? aussen(b.d, r, 1) - aussen(a.d, r, 1) : 0 };
      });
    },
    { ohne: ohne.toString("base64"), mit: mit.toString("base64"), zeilen, silhouette, farbe },
  );
  const treffer = befund.filter((z) => z.l >= 0 && z.links > 0 && z.rechts > 0);
  expect(treffer.length, JSON.stringify(befund)).toBeGreaterThanOrEqual(3);
  // Auswahl hat ihren eigenen Umriss
  await s.seite.mouse.click(mitte.x, mitte.y);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([z.id]);
  await s.seite.mouse.move(box.x + 20, box.y + 20);
  await expect.poll(async () => (await diagnose()).umriss).toMatchObject({ aktiv: true, hover: 0, auswahl: 1 });
  console.log(`Umriss GPU (Median, nur protokolliert): ${(await diagnose()).umriss.gpuMs ?? "kein Zeitmesser"}`);
});

test("A1: F passt die Kamera auf die Auswahl ein", async () => {
  const [z] = await koerper();
  expect((await szene()).auswahl.objekte).toEqual([z.id]);
  await s.seite.locator(".ansicht2-canvas").hover();
  for (let i = 0; i < 4; i++) await s.seite.mouse.wheel(0, 400); // weit weg
  await ruhig();
  const box = (await s.seite.locator(".ansicht2-canvas").boundingBox())!;
  const groesse = async () => {
    const a = await bild([0, 0, 0]), b = await bild([0, 0, 30]);
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const klein = await groesse();
  await s.seite.keyboard.press("f");
  await ruhig();
  const m = await bild([0, 0, 15]);
  expect(Math.abs(m.x - (box.x + box.width / 2))).toBeLessThan(box.width * 0.03);
  expect(Math.abs(m.y - (box.y + box.height / 2))).toBeLessThan(box.height * 0.03);
  expect(await groesse()).toBeGreaterThan(Math.max(klein * 2, box.height * 0.4));
});

test("A1: Taste 1 macht aus einer Flächenauswahl den Körper (nur die Auswahl ändert sich)", async () => {
  const [z] = await koerper();
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("2");
  const oben = await bild([0, 0, 30]);
  await s.seite.mouse.click(oben.x, oben.y);
  await expect.poll(async () => (await szene()).auswahl.teile.map((t) => [t.objekt, t.art])).toEqual([[z.id, "flaeche"]]);
  expect((await szene()).auswahl.objekte).toEqual([]);
  const objekte = (await szene()).objekte;
  await s.seite.keyboard.press("1");
  await expect.poll(async () => (await szene()).modus).toBe("koerper");
  expect((await szene()).auswahl).toMatchObject({ objekte: [z.id], teile: [] });
  expect((await szene()).objekte).toEqual(objekte);
  await expect.poll(async () => (await szene()).gizmo).not.toBeNull(); // der Körper ist jetzt greifbar
});

test("A1 E11: Körper auf z = 5 → Taste D legt ihn aufs Bett (den Druck-Check-Knopf gibt es seit F13 nicht mehr)", async () => {
  test.setTimeout(90_000);
  const [z] = await koerper();
  const mitte = await bild([0, 0, 15]);
  await s.seite.mouse.click(mitte.x, mitte.y);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([z.id]);
  const heben = async () => {
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("g");
    await expect.poll(async () => (await szene()).befehl).toBe("transform.verschieben");
    await s.seite.keyboard.press("z");
    await expect.poll(async () => (await szene()).hinweis).toContain("entlang Z");
    await s.seite.keyboard.type("5");
    await s.seite.keyboard.press("Enter");
    await ruhig();
    expect((await lage(z.id))[2]).toBeCloseTo(5, 9);
  };
  for (let i = 0; i < 2; i++) {
    await heben();
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("d");
    await ruhig();
    expect((await lage(z.id))[2]).toBeCloseTo(0, 9);
  }
  await expect(s.seite.getByTestId("reiter-druckcheck")).toHaveCount(0);
});

// ── W2-6 Gr3/Gr4: Zug-Automat im Befehlsrahmen (greifen-synthese §6) ─────────────────────────────────────────

// Körper bei Weltpunkt `von` packen und in `schritte` Schritten zu `nach` ziehen (Bildschirmgerade); `waehrend` läuft
// vor dem Loslassen, `loslassen: false` hält die Taste
async function koerperZiehen(von: V3, nach: V3, o: { schritte?: number; waehrend?: () => Promise<void>; loslassen?: boolean } = {}) {
  const a = await bild(von), b = await bild(nach);
  const n = o.schritte ?? 12;
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= n; i++) await s.seite.mouse.move(a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n);
  if (o.waehrend) await o.waehrend();
  if (o.loslassen !== false) {
    await s.seite.mouse.up();
    await ruhig();
  }
}
const platz = async (id: string) => (await szene()).objekte.find((o) => o.id === id)!.platzierung;
const titel = () => s.seite.getByTestId("rueckgaengig").getAttribute("title");
async function ansicht(taste: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press(taste);
  await ruhig();
}

// Gegriffen wird abseits der eigenen Fangpunkte (F11 A1: ein Greifpunkt im Fangradius einer eigenen Ecke/Mitte wird die
// Basis – das prüft e2e/fang.spec.ts); (19,10,10) läge 1 mm neben der Kantenmitte (20,10,10)
test("E2: ungewählten Körper von (13,7,10) nach (43,7,10) ziehen – genau +30 in X, Auswahl im selben Schritt, Strg+Z setzt beides zurück, kein Rechteck", async () => {
  await neueSzene();
  await quader(0, 0);
  const [k] = await koerper();
  await ansicht("Control+0");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([]);
  const m0 = await platz(k.id);
  await koerperZiehen([13, 7, 10], [43, 7, 10], {
    waehrend: async () => {
      await expect(s.seite.locator(".auswahl-rechteck")).toBeHidden();
      expect((await szene()).befehl).toBe("transform.ziehen");
      expect((await diagnose()).getoent).toEqual({ [k.id]: "auswahl" }); // wirkt schon gewählt
    },
  });
  const m1 = await platz(k.id);
  expect(m1[12] - m0[12]).toBeCloseTo(30, 9);
  expect(m1[13]).toBeCloseTo(m0[13], 9);
  expect(m1[14]).toBeCloseTo(m0[14], 9);
  expect((await szene()).auswahl.objekte).toEqual([k.id]);
  expect(await titel()).toBe("Rückgängig: Verschieben 30 / 0 / 0");
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(await platz(k.id)).toEqual(m0);
  expect((await szene()).auswahl.objekte).toEqual([]); // ein Schritt: Lage und Auswahl
});

test("E4: Esc bzw. Rechtsklick während des Zugs → Matrix, Verlauf und Auswahl unverändert", async () => {
  const [k] = await koerper();
  for (const abbruch of ["Escape", "rechts"]) {
    const m0 = await platz(k.id), t0 = await titel(), w0 = (await szene()).auswahl;
    await koerperZiehen([10, 10, 10], [30, 0, 10], {
      waehrend: async () => {
        expect((await szene()).befehl).toBe("transform.ziehen");
        if (abbruch === "Escape") await s.seite.keyboard.press("Escape");
        else {
          await s.seite.mouse.down({ button: "right" });
          await s.seite.mouse.up({ button: "right" });
        }
        await expect.poll(async () => (await szene()).befehl).toBeNull();
      },
    });
    expect(await platz(k.id)).toEqual(m0);
    expect(await titel()).toBe(t0);
    expect((await szene()).auswahl).toEqual(w0);
  }
});

test("E5: ziehen, „15“ tippen, loslassen (bleibt offen), Enter → genau 15 entlang der dominanten Achse; mit „x“ entlang X", async () => {
  const [k] = await koerper();
  for (const mitAchse of [false, true]) {
    const m0 = await platz(k.id);
    const [x, y, z] = m0.slice(12, 15); // Grundflächen-Mitte (Quader-Erzeuger, F13 A3) – gegriffen oben in der Mitte
    await koerperZiehen([x, y, z + 10], [x + 14, y + 0.5, z + 10], {
      waehrend: async () => {
        if (mitAchse) {
          await s.seite.keyboard.press("x");
          await expect.poll(async () => (await szene()).hinweis ?? "").toContain("entlang X");
        }
        await s.seite.keyboard.type("15");
        await expect(hud()).toHaveText(/^X 15 mm/);
        await expect(hud()).toHaveClass(/getippt/);
      },
      loslassen: false,
    });
    await s.seite.mouse.up();
    await s.seite.waitForTimeout(150);
    expect((await szene()).befehl).toBe("transform.ziehen"); // Loslassen übernimmt nach dem Tippen nicht
    expect(await platz(k.id)).toEqual(m0);
    await s.seite.keyboard.press("Enter");
    await ruhig();
    const m1 = await platz(k.id);
    expect([m1[12] - m0[12], m1[13] - m0[13], m1[14] - m0[14]].map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([15, 0, 0]);
  }
});

test("E7: Z-Pfeil 60 px hoch → Δz > 0 ganzzahlig; Klick ohne Zug auf den Pfeil → Auswahl bleibt, Feld Z fokussiert, „10 ⏎“ → +10; von oben ist der Z-Pfeil nicht greifbar", async () => {
  const [k] = await koerper();
  const t0 = await lage(k.id);
  const p0 = await bild([t0[0] + 3, t0[1] + 3, t0[2] + 10]); // neben dem Gizmo (der Z-Pfeil steht über der Mitte)
  await s.seite.mouse.click(p0.x, p0.y);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([k.id]);
  await expect.poll(async () => (await szene()).gizmo).not.toBeNull();
  // Ziehen am Z-Pfeil nach oben
  const z0 = (await lage(k.id))[2];
  const g = (await szene()).gizmo!;
  const a = await bild(g.z), b = await bild([g.z[0], g.z[1], g.z[2] + 10]);
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= 10; i++) await s.seite.mouse.move(a.x + ((b.x - a.x) / l) * 6 * i, a.y + ((b.y - a.y) / l) * 6 * i);
  await s.seite.mouse.up();
  await ruhig();
  const z1 = (await lage(k.id))[2];
  expect(z1).toBeGreaterThan(z0);
  expect(Math.abs(z1 - z0 - Math.round(z1 - z0))).toBeLessThan(1e-9);
  // Klick ohne Zug auf den Pfeil: Zahleneingabe, die Auswahl bleibt (K1)
  const g2 = (await szene()).gizmo!;
  const p = await bild(g2.z);
  await s.seite.mouse.click(p.x, p.y);
  await expect.poll(async () => (await szene()).befehl).toBe("transform.ziehen");
  expect((await szene()).auswahl.objekte).toEqual([k.id]);
  await expect(s.seite.getByTestId("feld-Z")).toBeFocused();
  await s.seite.keyboard.type("10");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  expect((await lage(k.id))[2] - z1).toBeCloseTo(10, 9);
  expect((await szene()).auswahl.objekte).toEqual([k.id]);
  // Von oben zeigt der Z-Pfeil zur Kamera: nicht greifbar (ein Zug dort hebt nichts)
  await ansicht("Control+7");
  const z2 = (await lage(k.id))[2];
  const q = await bild((await szene()).gizmo!.z);
  await s.seite.mouse.move(q.x, q.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= 6; i++) await s.seite.mouse.move(q.x + 2 * i, q.y - 5 * i);
  await s.seite.mouse.up();
  await ruhig();
  expect((await lage(k.id))[2]).toBeCloseTo(z2, 9);
});

test("E8: im Leeren = Rechteck; Umschalt-Ziehen über Körpern = Rechteck hinzufügen; Klick wählt; mittlere Taste dreht ohne Auswahländerung; Würfelklick lässt die Auswahl; im Rechteck-Befehl ist ein Klick mit 6 px Wackeln ein Punkt", async () => {
  await neueSzene();
  await quader(0, 0);
  await ansicht("Control+0"); // nach dem ersten Körper steht die Kamera waagrecht – das Bett sähe man von der Kante
  await quader(40, 0);
  const [k1, k2] = await koerper();
  await ansicht("Control+0");
  await ansicht("Home");
  await ansicht("Control+0");
  const box = (await s.seite.locator(".ansicht2-canvas").boundingBox())!;
  // Klick ohne Bewegung wählt
  const p1 = await bild([3, 3, 10]);
  await s.seite.mouse.click(p1.x, p1.y);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([k1.id]);
  // Ziehen im Leeren: Rechteck (ohne Körper darin → Auswahl leer)
  const leer = { x: box.x + box.width * 0.12, y: box.y + box.height * 0.82 }; // oben links liegt die Modus-Leiste
  expect((await szene()).objekte.length).toBe(2);
  await s.seite.mouse.move(leer.x, leer.y);
  await s.seite.mouse.down();
  for (let i = 1; i <= 5; i++) await s.seite.mouse.move(leer.x + 8 * i, leer.y - 6 * i);
  await expect(s.seite.locator(".auswahl-rechteck")).toBeVisible();
  await s.seite.mouse.up();
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([]);
  // Umschalt-Ziehen über dem zweiten Körper: Rechteck um ihn, zur Auswahl hinzu
  await s.seite.mouse.click(p1.x, p1.y);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([k1.id]);
  // über dem Körper beginnen und nach links ziehen: kreuzendes Rechteck (berührt genügt)
  const start = await bild([43, 3, 10]);
  await s.seite.keyboard.down("Shift");
  await s.seite.mouse.move(start.x, start.y);
  await s.seite.mouse.down();
  await s.seite.mouse.move(start.x - 30, start.y - 20, { steps: 6 });
  await expect(s.seite.locator(".auswahl-rechteck")).toBeVisible();
  await s.seite.mouse.up();
  await s.seite.keyboard.up("Shift");
  await expect.poll(async () => [...(await szene()).auswahl.objekte].sort()).toEqual([k1.id, k2.id].sort());
  // Mittlere Taste dreht die Ansicht, die Auswahl bleibt
  const vorher = (await szene()).auswahl.objekte;
  const kam0 = await bild([0, 0, 0]);
  await s.seite.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await s.seite.mouse.down({ button: "middle" });
  await s.seite.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 10, { steps: 6 });
  await s.seite.mouse.up({ button: "middle" });
  await ruhig();
  expect((await szene()).auswahl.objekte).toEqual(vorher);
  const kam1 = await bild([0, 0, 0]);
  expect(Math.hypot(kam1.x - kam0.x, kam1.y - kam0.y)).toBeGreaterThan(3);
  // Würfelklick (unten rechts) dreht, die Auswahl bleibt (K6)
  await s.seite.mouse.click(box.x + box.width - 64, box.y + box.height - 64);
  await ruhig();
  expect((await szene()).auswahl.objekte).toEqual(vorher);
  // Rechteck-Befehl: 6 px Wackeln beim Klick ist ein Punkt, kein Auswahl-Rechteck (K7)
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("rechteck");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  const q = await bild([20, -30, 0]);
  await s.seite.mouse.move(q.x, q.y);
  await s.seite.mouse.down();
  await s.seite.mouse.move(q.x + 6, q.y + 1, { steps: 3 });
  await s.seite.mouse.up();
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Gegenecke");
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("E9: Vorne (Strg+1) einen Körper nach oben ziehen → Z ändert sich, Y nicht (senkrechte Achsebene bei flachem Blick)", async () => {
  await neueSzene();
  await quader(0, 0);
  const [k] = await koerper();
  await ansicht("Control+1");
  const m0 = await platz(k.id);
  await koerperZiehen([10, 0, 5], [10, 0, 25]);
  const m1 = await platz(k.id);
  expect(m1[14] - m0[14]).toBeGreaterThan(5);
  expect(m1[13]).toBeCloseTo(m0[13], 9);
});

test("Gr4: G folgt der Maus und ein Klick setzt; Umschalt+D dupliziert und folgt (ein Schritt), Esc lässt die Kopie deckungsgleich; c zieht eine Kopie", async () => {
  if ((await koerper()).length === 0) await quader(0, 0); // Wiederholungslauf in frischer App (sonst der Körper aus E9)
  const [k] = await koerper();
  await ansicht("Control+0");
  // G: Maus über dem Körper, G, Maus bewegen (ohne Taste), Klick
  const m0 = await platz(k.id);
  // Ecke der Grundfläche: der 20 × 20-Quader-Erzeuger (F13 A3) liegt im Rahmen seiner Grundflächen-Mitte
  const [x0, y0, z0] = [m0[12] - 10, m0[13] - 10, m0[14]];
  // Maus auf der Oberseite neben dem Gizmo (Basis von G = Mausstelle, waagrechte Zugebene durch sie)
  const a = await bild([x0 + 3, y0 + 3, z0 + 10]), b = await bild([x0 + 23, y0 + 3, z0 + 10]);
  await s.seite.mouse.move(a.x + 2, a.y + 2);
  await s.seite.mouse.move(a.x, a.y);
  await s.seite.waitForTimeout(100);
  await s.seite.keyboard.press("g");
  await expect.poll(async () => (await szene()).befehl).toBe("transform.verschieben");
  for (let i = 1; i <= 8; i++) await s.seite.mouse.move(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8);
  await expect(hud()).toBeVisible();
  await expect.poll(async () => (await szene()).objekte.length).toBe(1);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await ruhig();
  const m1 = await platz(k.id);
  expect(m1[12] - m0[12]).toBeCloseTo(20, 9);
  expect(m1[14]).toBeCloseTo(m0[14], 9);
  expect(await titel()).toBe("Rückgängig: Verschieben 20 / 0 / 0");
  // Umschalt+D: dupliziert, die Kopie folgt der Maus, Klick setzt – ein Rückgängig-Schritt nimmt alles zurück
  const c = await bild([x0 + 23, y0 + 3, z0 + 10]), d = await bild([x0 + 23, y0 + 33, z0 + 10]);
  await s.seite.mouse.move(c.x + 2, c.y + 2);
  await s.seite.mouse.move(c.x, c.y);
  await s.seite.waitForTimeout(100);
  await s.seite.keyboard.press("Shift+D");
  await expect.poll(async () => (await szene()).objekte.length).toBe(2);
  for (let i = 1; i <= 8; i++) await s.seite.mouse.move(c.x + ((d.x - c.x) * i) / 8, c.y + ((d.y - c.y) * i) / 8);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await ruhig();
  const kopie = (await koerper()).find((o) => o.id !== k.id)!;
  const mk = await platz(kopie.id);
  expect(mk[13] - m1[13]).toBeCloseTo(30, 9);
  expect(mk[12]).toBeCloseTo(m1[12], 9);
  expect(await titel()).toMatch(/^Rückgängig: Duplizieren und verschieben 0 \/ 30 \/ 0$/);
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(await koerper()).toHaveLength(1);
  // Umschalt+D, Esc: die Kopie bleibt deckungsgleich liegen
  await s.seite.mouse.click(c.x, c.y);
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([k.id]);
  await s.seite.keyboard.press("Shift+D");
  await expect.poll(async () => (await szene()).objekte.length).toBe(2);
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  const zwei = await koerper();
  expect(zwei).toHaveLength(2);
  expect(await platz(zwei[1].id)).toEqual(await platz(zwei[0].id));
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(await koerper()).toHaveLength(1);
  // c während des Zugs: Kopie am Ziel, das Original bleibt; gewählt ist die Kopie
  const m2 = await platz(k.id);
  await koerperZiehen([x0 + 23, y0 + 3, z0 + 10], [x0 + 23, y0 - 27, z0 + 10], {
    waehrend: async () => {
      await s.seite.keyboard.press("c");
      await expect(hud()).toContainText("Kopie");
    },
  });
  const nach = await koerper();
  expect(nach).toHaveLength(2);
  expect(await platz(k.id)).toEqual(m2);
  const k2 = nach.find((o) => o.id !== k.id)!;
  expect((await platz(k2.id))[13] - m2[13]).toBeCloseTo(-30, 9);
  expect((await szene()).auswahl.objekte).toEqual([k2.id]);
  expect(await titel()).toBe("Rückgängig: Kopie 0 / -30 / 0");
});

test("E12: 50 Quader gewählt, Zug über 60 Schritte → Zug-Auswertung p95 < 4 ms (Bildzeit nur protokolliert)", async () => {
  test.setTimeout(150_000);
  await neueSzene();
  await s.seite.evaluate(async () => {
    const k = window.__fw!.kern!;
    const handles: number[] = [];
    for (let i = 0; i < 50; i++) handles.push((await k.anfrage("primitiv", { def: { art: "quader", ecke: [(i % 10) * 14 - 70, Math.floor(i / 10) * 14 - 35, 0], groesse: [10, 10, 8] } })).koerper);
    const { daten } = await k.anfrage("exportieren", { format: "step", handles });
    window.__fwImportVorgeben!("fuenfzig.step", daten);
  });
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+i");
  await expect.poll(async () => (await szene()).objekte.length, { timeout: 90_000 }).toBe(50);
  await ruhig();
  await ansicht("Control+0");
  await s.seite.keyboard.press("Control+a");
  await expect.poll(async () => (await szene()).auswahl.objekte.length).toBe(50);
  const o = (await szene()).objekte[0];
  const t = o.platzierung.slice(12, 15) as V3;
  await koerperZiehen([t[0] + 5, t[1] + 5, 8], [t[0] + 45, t[1] + 25, 8], { schritte: 60 });
  const zug = (await diagnose()).zug;
  console.log(`Zug-Auswertung (50 Körper, SwiftShader): ${JSON.stringify(zug)} · Bild: ${JSON.stringify(await fw(s.seite, (f) => f.leistung().bildMs))}`);
  expect(zug.anzahl).toBeGreaterThan(10); // Bilder dieses Zugs (die Messung beginnt mit jedem Zug neu)
  expect(zug.p95).toBeLessThan(zeitGrenze(4)); // FORMWERK_ZEITFAKTOR: geteilte CI-Runner (gemessen 4,3 ms)
  expect((await szene()).objekte.every((x) => x.platzierung[12] !== 0 || x.platzierung[13] !== 0)).toBe(true);
});

test("keine unbehandelten Fehler", async () => {
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
