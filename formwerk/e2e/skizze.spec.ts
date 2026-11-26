// Skizzen (Rechteck, Bogen, Trimmen) in der echten App: Rechteck mit der Maus auf dem Boden → Skizze 1 im Skizzenmodus
// (Chip „Skizze 1 · 4 Freiheitsgrade · Fertig (Esc)“, Elemente vorn in --ansicht-skizze-frei), Esc verlässt, Doppelklick
// auf ein Element öffnet wieder; Klick wählt ein Element, Entf löscht es samt Bedingung; eine Ecke ziehen (Löser) – die
// Rechteckform bleibt, ein Schritt; Bogen (a): 3-Punkt per Klicks; Trimmen (x): Zeiger hebt das Teilstück in
// --ansicht-fehler hervor, Klick schneidet, Strg+Z im Befehl nimmt es zurück; Chip und Status in allen vier Anordnungen
// und in den Farbwelten Lavendel (dunkel) und Hell. Die Geometrie prüft scripts/skizze-test.ts (beide Kerne).
//   npx vite build --outDir /tmp/…/dist-skizze && FORMWERK_DIST=/tmp/…/dist-skizze npx playwright test -c e2e/playwright.config.ts e2e/skizze.spec.ts
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" }); // die Schritte bauen aufeinander auf
let s: Sitzung;
type V3 = [number, number, number];
type Modell = { punkte: { n: number; u: number; v: number }[]; elemente: { n: number; art: string; p: number[] }[]; bedingungen: { n: number; art: string; refs: number[] }[] };
type Obj = { id: string; art: string; name: string; modell?: Modell; bezug?: unknown };
type Szene = {
  objekte: Obj[];
  auswahl: { objekte: string[]; teile: { objekt: string; art: string; tag: number }[] };
  befehl: string | null;
  hinweis: string | null;
  skizze: string | null;
  skizzenStatus: string | null;
  zeiger: { x: number; y: number; p: V3 | null; fang: { art: string; text: string } | null } | null;
  ansicht?: { skizzen?: { id: string; aktiv: boolean; elemente: number; farben: number[] }[]; trimm?: { punkte: number; stuecke: number; farbe: number } | null; farben?: Record<string, number> } | null;
};
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const id = (t: string) => s.seite.getByTestId(t);
const skizzen = async () => (await szene()).objekte.filter((o) => o.art === "skizze");
const darstellung = async (sid: string) => (await szene()).ansicht?.skizzen?.find((x) => x.id === sid);
const css = (name: string) => s.seite.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const hex = (t: string) => Number.parseInt(t.replace("#", ""), 16);

async function befehl(name: string, bid: string) {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(name);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(bid);
}
async function zeigen(p: { x: number; y: number }) {
  await s.seite.mouse.move(p.x + 3, p.y + 3);
  await s.seite.mouse.move(p.x, p.y);
}
async function klickBei(p: { x: number; y: number }) {
  await zeigen(p);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
}
async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  // Blick von oben, damit Klicks auf dem Boden genau dort landen
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Control+7");
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

let sk = "";
test("Rechteck → Skizze 1 im Skizzenmodus: Chip, Status, Elemente vorn in der Freiheitsgrad-Farbe; Esc verlässt", async () => {
  await befehl("rechteck", "kurven.rechteck");
  await tippen(0, 0);
  await tippen(40, 20);
  await ruhig();
  const [o] = await skizzen();
  expect(o.name).toBe("Skizze 1");
  sk = o.id;
  expect(o.modell!.elemente.map((e) => e.art)).toEqual(["linie", "linie", "linie", "linie"]);
  expect(o.modell!.bedingungen.map((b) => b.art)).toEqual(["waagrecht", "senkrecht", "waagrecht", "senkrecht"]);
  await expect.poll(async () => (await szene()).skizze).toBe(sk);
  await expect(id("skizzen-chip")).toBeVisible();
  await expect(id("skizzen-chip")).toContainText("Skizze 1");
  await expect.poll(async () => (await szene()).skizzenStatus).toBe("4 Freiheitsgrade");
  await expect(id("skizzen-chip-status")).toHaveText("4 Freiheitsgrade");
  const d = await darstellung(sk);
  expect(d?.aktiv).toBe(true);
  expect(d?.elemente).toBe(4);
  // die neuen Elemente sind gewählt (Auswahlfarbe); ein Klick ins Leere hebt das auf → Farbe „unterbestimmt“
  expect(d?.farben).toEqual([hex(await css("--ansicht-auswahl"))]);
  await klickBei(await bild([-10, 35, 0]));
  await expect.poll(async () => (await szene()).auswahl.teile).toEqual([]);
  await expect.poll(async () => (await darstellung(sk))?.farben).toEqual([hex(await css("--ansicht-skizze-frei"))]);
  expect((await szene()).skizze).toBe(sk); // ein einfacher Klick ins Leere lässt den Modus offen
  // eine Region (800 mm²) zum Hochziehen
  await expect.poll(async () => (await fw(s.seite, (f) => f.szene()) as { regionen: unknown[] }).regionen.length).toBe(1);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await expect(id("skizzen-chip")).toHaveCount(0);
  await expect.poll(async () => (await darstellung(sk))?.aktiv).toBe(false);
});

test("Doppelklick auf ein Element öffnet die Skizze; Klick wählt ein Element, Entf löscht es samt Bedingung", async () => {
  await s.seite.mouse.dblclick(...Object.values(await bild([20, 0, 0])) as [number, number]);
  await expect.poll(async () => (await szene()).skizze).toBe(sk);
  await expect(id("skizzen-chip")).toBeVisible();
  await klickBei(await bild([40, 10, 0]));
  await expect.poll(async () => (await szene()).auswahl.teile).toEqual([{ objekt: sk, art: "element", tag: 6 }]);
  await s.seite.keyboard.press("Delete");
  await ruhig();
  const o = (await skizzen())[0];
  expect(o.modell!.elemente.map((e) => e.n)).toEqual([5, 7, 8]);
  expect(o.modell!.bedingungen.map((b) => b.art)).toEqual(["waagrecht", "waagrecht", "senkrecht"]);
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await skizzen())[0].modell!.elemente.length).toBe(4);
});

test("Ecke ziehen (Löser): das Rechteck bleibt rechtwinklig, ein Schritt „Skizze ziehen“", async () => {
  await expect.poll(async () => (await szene()).skizze).toBe(sk);
  const a = await bild([40, 20, 0]);
  const b = await bild([50, 30, 0]);
  await zeigen(a);
  await s.seite.mouse.down();
  for (let i = 1; i <= 8; i++) await s.seite.mouse.move(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8);
  await s.seite.mouse.up();
  await ruhig();
  const m = (await skizzen())[0].modell!;
  const p = new Map(m.punkte.map((q) => [q.n, [q.u, q.v]]));
  // waagrecht/senkrecht gelten: gegenüberliegende Ecken teilen u bzw. v
  expect(Math.abs(p.get(1)![1] - p.get(2)![1])).toBeLessThan(1e-6);
  expect(Math.abs(p.get(2)![0] - p.get(3)![0])).toBeLessThan(1e-6);
  expect(Math.abs(p.get(3)![1] - p.get(4)![1])).toBeLessThan(1e-6);
  expect(p.get(3)![0]).toBeGreaterThan(41);
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  const zurueck = (await skizzen())[0].modell!.punkte.find((q) => q.n === 3)!;
  expect([zurueck.u, zurueck.v]).toEqual([40, 20]);
});

test("Bogen (a): 3-Punkt per Klicks → ein Bogen in derselben Skizze", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("a");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.bogen");
  await tippen(60, 0);
  await klickBei(await bild([80, 0, 0]));
  await klickBei(await bild([70, 10, 0]));
  await ruhig();
  const o = (await skizzen())[0];
  expect(o.id).toBe(sk);
  const bogen = o.modell!.elemente.find((e) => e.art === "bogen");
  expect(bogen).toBeTruthy();
  const m = o.modell!.punkte.find((q) => q.n === bogen!.p[0])!;
  expect(Math.abs(m.u - 70)).toBeLessThan(0.5);
  expect(Math.abs(m.v)).toBeLessThan(0.5);
});

test("Trimmen (x): Hervorhebung in --ansicht-fehler, Klick schneidet am Schnittpunkt, Strg+Z im Befehl nimmt es zurück", async () => {
  // Kreuz: eine Linie quer durch das Rechteck (u = 20, von v −10 bis 30)
  await befehl("polylinie", "kurven.polylinie");
  await tippen(20, -10);
  await klickBei(await bild([20, 30, 0]));
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const vorher = (await skizzen())[0].modell!;
  const quer = vorher.elemente.at(-1)!;
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("x");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.trimmen");
  await zeigen(await bild([20, 26, 0]));
  await expect.poll(async () => (await szene()).ansicht?.trimm?.farbe ?? null).toBe(hex(await css("--ansicht-fehler")));
  await klickBei(await bild([20, 26, 0]));
  await ruhig();
  const nachher = (await skizzen())[0].modell!;
  const l = nachher.elemente.find((e) => e.n === quer.n)!;
  const enden = l.p.map((n) => nachher.punkte.find((q) => q.n === n)!).map((q) => [q.u, q.v]);
  expect(enden).toContainEqual([20, 20]);
  expect(nachher.bedingungen.at(-1)?.art).toBe("punktAufKurve");
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).befehl).toBe("kurven.trimmen");
  expect((await skizzen())[0].modell!.elemente.find((e) => e.n === quer.n)!.p).toEqual(quer.p);
  await s.seite.keyboard.press("Escape");
  await ruhig();
});

test("Chip und Status in allen vier Anordnungen und in Lavendel (dunkel) und Hell; Farben aus den Tokens", async () => {
  await expect.poll(async () => (await szene()).skizze).toBe(sk);
  for (const a of ["werkstatt", "werkbank", "gefuehrt", "klassisch"]) {
    await s.seite.evaluate((a) => window.__fw!.anordnungSetzen(a), a);
    await expect(s.seite.locator(".app2")).toHaveAttribute("data-anordnung", a);
    await expect(id("skizzen-chip")).toBeVisible();
    await expect(id("skizzen-status")).toContainText("Skizze 1");
  }
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("werkstatt"));
  for (const welt of ["hell", "lavendel"]) {
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Control+,");
    await expect(id("einstellungen")).toBeVisible();
    await id("einst-bereich-aussehen").click();
    await id(`einst-farbwelt-${welt}`).click();
    await expect.poll(() => s.seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe(welt);
    await id("einstellungen-zu").click();
    await expect(id("einstellungen")).toHaveCount(0);
    const frei = hex(await css("--ansicht-skizze-frei"));
    await expect.poll(async () => (await darstellung(sk))?.farben.includes(frei)).toBe(true);
    await expect(id("skizzen-chip")).toBeVisible();
  }
  expect(hex(await css("--ansicht-skizze-frei"))).toBe(0x7dd3fc);
});

// ══ Teil 2: Bedingungen, Maße, Ecken (Abnahme 0.9.0, Schritte 1 und 4 an der Oberfläche) ═══════════════════════
type Mass = { n: number; art: string; wert: number; getrieben?: boolean; refs: number[] };
const modellVon = async (sid: string) => (await szene()).objekte.find((o) => o.id === sid)!.modell as Modell & { masse: Mass[] };
let platte = "";
test("Halterplatte: Rechteck 60×40, fest + zwei Maße → voll bestimmt; b → Ecken R5 im Lauf; Symbole und Maßzahlen", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Control+a");
  await s.seite.keyboard.press("Delete");
  await ruhig();
  await befehl("rechteck", "kurven.rechteck");
  await tippen(0, 0);
  await tippen(60, 40);
  await ruhig();
  platte = (await skizzen())[0].id;
  await expect(id("skizzen-chip-status")).toHaveText("4 Freiheitsgrade");
  // Ecke (0,0) fest: Bedingung f, Klick nahe der Ecke
  await befehl("bedingung", "skizze.bedingung");
  await s.seite.keyboard.press("f");
  await klickBei(await bild([0.3, 0, 0]));
  await s.seite.keyboard.press("Enter");
  await expect(id("skizzen-chip-status")).toHaveText("2 Freiheitsgrade");
  // Umschalt+M: Länge unten und rechts, Enter mit dem Istwert
  for (const [p, q] of [[[30, 0, 0], [30, -8, 0]], [[60, 20, 0], [68, 20, 0]]] as [V3, V3][]) {
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Shift+M");
    await expect.poll(async () => (await szene()).befehl).toBe("messen.mass");
    await klickBei(await bild(p));
    await klickBei(await bild(q));
    await s.seite.keyboard.press("Enter");
    await s.seite.keyboard.press("Enter");
    await expect.poll(async () => (await szene()).befehl).toBe(null);
  }
  await expect(id("skizzen-chip-status")).toHaveText("voll bestimmt · 0 Freiheitsgrade");
  const m = await modellVon(platte);
  expect(m.masse.map((x) => [x.art, x.wert])).toEqual([["laenge", 60], ["laenge", 40]]);
  await expect(id(`skizzenmass-${m.masse[0].n}`)).toHaveText("60");
  // b leitet im Skizzenmodus zur Ecke weiter
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("b");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.ecke");
  await tippen(5);
  for (const p of [[0.3, 0, 0], [59.7, 0, 0], [60, 39.7, 0], [0.3, 40, 0]] as V3[]) await klickBei(await bild(p));
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await ruhig();
  const r = await modellVon(platte);
  expect(r.elemente.filter((e) => e.art === "bogen")).toHaveLength(4);
  await expect(id("skizzen-chip-status")).toHaveText("voll bestimmt · 0 Freiheitsgrade");
  const gleich = r.bedingungen.filter((b) => b.art === "gleich");
  expect(gleich).toHaveLength(3);
  await expect(id(`bedingung-${gleich[0].n}`).first()).toBeVisible();
  await expect(id(`skizzenmass-${r.masse.find((x) => x.art === "radius")!.n}`)).toHaveText("R 5");
});

test("Doppelklick auf die Maßzahl → Feld, 60 → 70: die Platte wird breiter (ein Schritt)", async () => {
  const m = await modellVon(platte);
  const breite = m.masse.find((x) => x.wert === 60)!;
  await id(`skizzenmass-${breite.n}`).dblclick();
  await expect(id("skizzenmass-eingabe")).toBeVisible();
  await id("skizzenmass-eingabe").fill("70");
  await id("skizzenmass-eingabe").press("Enter");
  await expect.poll(async () => (await modellVon(platte)).masse.find((x) => x.n === breite.n)?.wert).toBe(70);
  const n = await modellVon(platte);
  const xs = n.punkte.map((p) => p.u);
  expect(Math.max(...xs)).toBeCloseTo(70, 6);
  await expect(id("skizzen-chip-status")).toHaveText("voll bestimmt · 0 Freiheitsgrade");
});

test("Bedingung abgelehnt: „senkrecht“ auf die waagrechte untere Linie → Modell bleibt; Symbol „gleich“ wählen, Entf → 1 Freiheitsgrad", async () => {
  const vorher = JSON.stringify(await modellVon(platte));
  await befehl("bedingung", "skizze.bedingung");
  await s.seite.keyboard.press("v");
  await klickBei(await bild([35, 0, 0]));
  await expect(id("abgelehnt")).toContainText("widerspricht ‚waagrecht‘ an Linie");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  expect(JSON.stringify(await modellVon(platte))).toBe(vorher);
  const g = (await modellVon(platte)).bedingungen.find((b) => b.art === "gleich")!;
  await id(`bedingung-${g.n}`).first().click();
  await expect.poll(async () => (await szene()).auswahl.teile.map((t) => t.tag)).toEqual([g.n]);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Delete");
  await expect(id("skizzen-chip-status")).toHaveText("1 Freiheitsgrad");
  expect((await modellVon(platte)).bedingungen.some((b) => b.n === g.n)).toBe(false);
});

// ── Skizzen-Bedienung (0.9.2) ──────────────────────────────────────────────────────────────────────────────────
// Sperre an der Skizze setzen (im Befehlsrahmen) bzw. lösen – seit 1.0 entsperrt nur der Nutzer ausdrücklich: das Schloss im Szenenbaum
const sperren = async (sid: string, an: boolean): Promise<{ status: string }> => {
  if (!an) {
    await id(`outliner-${sid}`).hover();
    await id(`schloss-${sid}`).click();
    await expect(id(`schloss-${sid}`)).toHaveAttribute("aria-pressed", "false");
    return { status: "fertig" };
  }
  return s.seite.evaluate(([sid, an]) => window.__fwBearbeiten!.aufbau(async (k, h) => {
    const sz = k.zustand().szene;
    k.uebernehmen("Sperren (Test)", { szene: h.mitObjekt(sz, { ...sz.objekte.get(sid as string)!, gesperrt: an as boolean }), auswahl: k.zustand().auswahl });
  }), [sid, an] as const);
};

test("Sperre: gesperrte Skizze offen – Trimmen, Ziehen und Maß ändern melden die Sperre, Auswählen geht", async () => {
  expect((await sperren(platte, true)).status).toBe("fertig");
  await id(`outliner-${platte}`).dblclick();
  await expect(id("skizzen-chip")).toBeVisible();
  const vorher = JSON.stringify(await modellVon(platte));
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("x");
  await expect(s.seite.locator(".meldung2")).toContainText("ist gesperrt");
  expect((await szene()).befehl).toBe(null);
  // Ziehen an der unteren Linie: nichts bewegt sich
  const p = await bild([35, 0, 0]);
  await zeigen(p);
  await s.seite.mouse.down();
  await s.seite.mouse.move(p.x + 30, p.y + 30, { steps: 5 });
  await s.seite.mouse.up();
  await ruhig();
  await expect(s.seite.locator(".meldung2")).toContainText("ist gesperrt");
  // Doppelklick auf die Maßzahl öffnet kein Feld
  const m = await modellVon(platte);
  await id(`skizzenmass-${m.masse[0].n}`).dblclick();
  await expect(id("skizzenmass-eingabe")).toHaveCount(0);
  await expect(s.seite.locator(".meldung2")).toContainText("ist gesperrt");
  expect(JSON.stringify(await modellVon(platte))).toBe(vorher);
  // Auswählen geht weiter: Klick wählt die Linie
  await klickBei(await bild([35, 0, 0]));
  await expect.poll(async () => (await szene()).auswahl.teile.length).toBe(1);
  expect((await sperren(platte, false)).status).toBe("fertig");
});

test("Trimmen per Ziehen: Strich über drei Stäbe → Vorschau 3 Stücke, ein Schritt; Strg+Z im Befehl nimmt ihn zurück; Esc verwirft einen Strich", async () => {
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Control+a");
  await s.seite.keyboard.press("Delete");
  await ruhig();
  await befehl("rechteck", "kurven.rechteck");
  await tippen(0, 0);
  await tippen(40, 20);
  await ruhig();
  for (const x of [10, 20, 30]) {
    await befehl("polylinie", "kurven.polylinie");
    await tippen(x, -5);
    await klickBei(await bild([x, 25, 0]));
    await s.seite.keyboard.press("Enter");
    await ruhig();
  }
  const sid = (await skizzen())[0].id;
  const vorher = await modellVon(sid);
  expect(vorher.elemente).toHaveLength(7);
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("x");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.trimmen");
  const a = await bild([5, 22.5, 0]);
  const b = await bild([35, 22.5, 0]);
  const strichZiehen = async (abbrechen: boolean) => {
    await zeigen(a);
    await s.seite.mouse.down();
    await s.seite.mouse.move(b.x, b.y, { steps: 12 });
    await expect.poll(async () => (await szene()).ansicht?.trimm?.stuecke ?? 0).toBe(3); // Vorschau aller überstrichenen
    if (abbrechen) {
      await s.seite.keyboard.press("Escape");
      await expect.poll(async () => (await szene()).ansicht?.trimm ?? null).toBe(null);
    }
    await s.seite.mouse.up();
    await ruhig();
  };
  // Esc während des Strichs: nichts getrimmt, das Trimmen läuft weiter
  await strichZiehen(true);
  expect(JSON.stringify(await modellVon(sid))).toBe(JSON.stringify(vorher));
  expect((await szene()).befehl).toBe("kurven.trimmen");
  await strichZiehen(false);
  const nachher = await modellVon(sid);
  const oben = (n: number) => Math.max(...nachher.elemente.find((e) => e.n === n)!.p.map((q) => nachher.punkte.find((x) => x.n === q)!.v));
  for (const e of vorher.elemente.slice(-3)) expect(oben(e.n)).toBeCloseTo(20, 9);
  // Strg+Z im Befehl: der ganze Strich auf einmal zurück, der Befehl läuft weiter
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect(JSON.stringify(await modellVon(sid))).toBe(JSON.stringify(vorher));
  expect((await szene()).befehl).toBe("kurven.trimmen");
  // Enter während des Strichs beendet das Trimmen; das spätere Loslassen trimmt nichts (auch nicht in einem neuen Lauf)
  await zeigen(a);
  await s.seite.mouse.down();
  await s.seite.mouse.move(b.x, b.y, { steps: 12 });
  await expect.poll(async () => (await szene()).ansicht?.trimm?.stuecke ?? 0).toBe(3);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await s.seite.keyboard.press("x");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.trimmen");
  await s.seite.mouse.move(b.x + 5, b.y, { steps: 3 });
  await s.seite.mouse.up();
  await ruhig();
  expect(JSON.stringify(await modellVon(sid))).toBe(JSON.stringify(vorher));
  await s.seite.keyboard.press("Escape");
  await ruhig();
});

test("Hilfslinien-Schnitt: Merkpunkt (40,20) × Linie vom vorigen Punkt → waagrechtPunkte und senkrecht", async () => {
  const sid = (await skizzen())[0].id;
  await befehl("polylinie", "kurven.polylinie");
  await tippen(50, -10);
  // Merkpunkt: auf der Ecke verweilen (≥ 250 ms), dann ein Pixel weiter – der Fang bleibt auf der Ecke
  const ecke = await bild([40, 20, 0]);
  await zeigen(ecke);
  await expect.poll(async () => (await szene()).zeiger?.fang?.art ?? null).not.toBe(null);
  await s.seite.waitForTimeout(400); // Zweck: Verweilen – der Merkpunkt entsteht erst, wenn der Zeiger mindestens 250 ms auf der Ecke stand.
  await s.seite.mouse.move(ecke.x + 1, ecke.y);
  await ruhig();
  await s.seite.mouse.move(ecke.x, ecke.y + 1);
  // Schnitt der u-Linie vom Merkpunkt mit der v-Linie vom Startpunkt: Fang prüfen, dann klicken
  const ziel = await bild([50, 20, 0]);
  await zeigen(ziel);
  await expect.poll(async () => (await szene()).zeiger?.fang?.text ?? "").toContain("Schnitt");
  expect((await szene()).zeiger?.p).toEqual([50, 20, 0]);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await s.seite.keyboard.press("Enter");
  await ruhig();
  const m = await modellVon(sid);
  const l = m.elemente.at(-1)!;
  const nr = (u: number, v: number) => m.punkte.find((p) => p.u === u && p.v === v)?.n;
  const an = m.bedingungen.filter((b) => b.refs.includes(l.n) || b.refs.includes(l.p[1])).map((b) => [b.art, b.refs]);
  expect(an).toContainEqual(["senkrecht", [l.n]]);
  expect(an).toContainEqual(["waagrechtPunkte", [nr(40, 20), l.p[1]]]);
});

test("Überfahren eines Bedingungssymbols: Beteiligte leuchten in --ansicht-hover, Tooltip nennt die Art; Maß mit Pfeilen in --ansicht-mass (Hell und Lavendel)", async () => {
  const sid = (await skizzen())[0].id;
  // Maß an der unteren Linie (links vom ersten Stab), Zahl darunter
  await s.seite.locator(".ansicht2-canvas").hover();
  await s.seite.keyboard.press("Shift+M");
  await expect.poll(async () => (await szene()).befehl).toBe("messen.mass");
  await klickBei(await bild([5, 0, 0]));
  await klickBei(await bild([5, -8, 0]));
  await s.seite.keyboard.press("Enter");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  const m = await modellVon(sid);
  const mass = m.masse.at(-1)!;
  expect(mass.art).toBe("laenge");
  const massbild = id(`skizzenmass-bild-${mass.n}`);
  await expect(massbild.locator("polygon.mass-pfeil")).toHaveCount(2);
  expect(await massbild.locator("line").count()).toBeGreaterThanOrEqual(3); // Maßlinie + zwei Hilfslinien
  const rgb = (t: string) => { const [r, g, b] = t.match(/\d+/g)!.map(Number); return (r << 16) | (g << 8) | b; };
  // Symbol „waagrecht“ der unteren Linie überfahren
  const linie = mass.refs[0];
  const w = m.bedingungen.find((b) => b.art === "waagrecht" && b.refs[0] === linie)!;
  const symbol = id(`bedingung-${w.n}`).first();
  await expect(symbol).toHaveAttribute("title", /‚waagrecht‘/);
  for (const welt of ["hell", "lavendel"]) {
    await s.seite.locator(".ansicht2-canvas").hover();
    await s.seite.keyboard.press("Control+,");
    await id("einst-bereich-aussehen").click();
    await id(`einst-farbwelt-${welt}`).click();
    await expect.poll(() => s.seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe(welt);
    await id("einstellungen-zu").click();
    await expect(id("einstellungen")).toHaveCount(0);
    const farbe = hex(await css("--ansicht-mass"));
    await expect.poll(async () => rgb(await massbild.locator("polygon.mass-pfeil").first().evaluate((p) => getComputedStyle(p).fill))).toBe(farbe);
    expect(rgb(await massbild.locator("line").first().evaluate((l) => getComputedStyle(l).stroke))).toBe(farbe);
    const hover = hex((await css("--ansicht-hover")) || (await css("--accent-hi"))); // wie ansicht/farben.ts: Token, sonst Akzent hell
    await s.seite.mouse.move(15, 450);
    await expect.poll(async () => (await darstellung(sid))?.farben.includes(hover)).toBe(false);
    await symbol.hover();
    await expect.poll(async () => (await darstellung(sid))?.farben.includes(hover)).toBe(true);
    await s.seite.mouse.move(15, 450);
    await expect.poll(async () => (await darstellung(sid))?.farben.includes(hover)).toBe(false);
  }
  // Symbol unter der Maus wählen und mit Entf löschen: kein pointerleave – das Leuchten geht trotzdem
  const hover = hex((await css("--ansicht-hover")) || (await css("--accent-hi")));
  await symbol.hover();
  await expect.poll(async () => (await darstellung(sid))?.farben.includes(hover)).toBe(true);
  await symbol.click();
  await expect.poll(async () => (await szene()).auswahl.teile.map((t) => t.tag)).toEqual([w.n]);
  await s.seite.keyboard.press("Delete");
  await expect(id(`bedingung-${w.n}`)).toHaveCount(0);
  await expect.poll(async () => (await darstellung(sid))?.farben.includes(hover)).toBe(false);
});
